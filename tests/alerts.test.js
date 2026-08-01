const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createDb } = require('../src/db/connection');
const createApp = require('../src/app');

let server;
let base;

async function api(method, path, body) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  const app = createApp(createDb(':memory:'));
  await new Promise((resolve) => {
    server = app.listen(0, () => resolve());
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => server.close());

let seq = 0;
/** 构造设备 + 清单 + 轮次；plannedEnd 可传过去的时间制造超期 */
async function setupRound({ area = '预警区', risk = 'medium', plannedEnd = '2020-01-02T00:00:00Z' } = {}) {
  seq += 1;
  const device = (
    await api('POST', '/devices', {
      code: `ALERT-D${seq}`, name: '风机', area, type: 'fan', risk_level: risk,
    })
  ).body.data;
  const checklist = (
    await api('POST', '/checklists', {
      name: `ALERT-C${seq}`, device_type: 'fan', items: ['皮带'], default_period_days: 15,
    })
  ).body.data;
  const round = (
    await api('POST', `/devices/${device.id}/rounds`, {
      checklist_id: checklist.id,
      planned_start: '2020-01-01T00:00:00Z',
      planned_end: plannedEnd,
      owner: `负责人${seq}`,
    })
  ).body.data;
  return { device, checklist, round };
}

/** 走完整流程创建一条整改记录（planned_finish_at 在过去 → 超期） */
async function setupRectification({ area = '预警区', plannedFinish = '2020-06-01T00:00:00Z' } = {}) {
  const { device, round } = await setupRound({ area, plannedEnd: '2030-01-02T00:00:00Z' });
  await api('POST', `/rounds/${round.id}/start`);
  const submitted = (
    await api('POST', `/rounds/${round.id}/results`, { results: [{ result: 'fault' }] })
  ).body.data;
  const fault = submitted.results[0];
  await api('POST', `/rounds/${round.id}/reviews`, {
    result_id: fault.id, reviewer: '李四', conclusion: '属实', need_rectification: true,
  });
  const rec = (
    await api('POST', '/rectifications', {
      result_id: fault.id, assignee: `整改人${seq}`,
      requirement: '更换皮带', planned_finish_at: plannedFinish,
    })
  ).body.data;
  return { device, round, fault, rec };
}

test('创建轮次自动沉淀提醒项，可按负责人/状态/区域/设备筛选', async () => {
  const { device, round } = await setupRound({ plannedEnd: '2030-01-02T00:00:00Z' });

  const byOwner = await api('GET', `/alerts?owner=${encodeURIComponent(`负责人${seq}`)}`);
  assert.equal(byOwner.body.data.length, 1);
  const alert = byOwner.body.data[0];
  assert.equal(alert.type, 'round');
  assert.equal(alert.ref_id, round.id);
  assert.equal(alert.status, 'unread');
  assert.equal(alert.overdue, false); // 未到期

  const byDevice = await api('GET', `/alerts?device_id=${device.id}`);
  assert.equal(byDevice.body.data.length, 1);

  const byArea = await api('GET', `/alerts?area=${encodeURIComponent('预警区')}`);
  assert.ok(byArea.body.data.length >= 1);

  const byStatus = await api('GET', '/alerts?status=unread');
  assert.ok(byStatus.body.data.every((a) => a.status === 'unread'));

  const badStatus = await api('GET', '/alerts?status=done');
  assert.equal(badStatus.status, 400);
});

test('超期判定：轮次 planned_end 已过且未关闭 → overdue=true，关闭后联动为 false', async () => {
  const { round } = await setupRound(); // planned_end 在 2020 年

  const list = await api('GET', `/alerts?owner=${encodeURIComponent(`负责人${seq}`)}`);
  assert.equal(list.body.data[0].overdue, true);
  assert.equal(list.body.data[0].ref_status, 'scheduled');

  // 轮次列表联动超期标识
  const open = await api('GET', `/rounds?area=${encodeURIComponent('预警区')}`);
  const row = open.body.data.find((r) => r.id === round.id);
  assert.equal(row.overdue, true);

  // 走流程关闭轮次（无 fault，可直接关）
  await api('POST', `/rounds/${round.id}/start`);
  await api('POST', `/rounds/${round.id}/results`, { results: [{ result: 'normal' }] });
  await api('POST', `/rounds/${round.id}/close`);

  const after = await api('GET', `/alerts?owner=${encodeURIComponent(`负责人${seq}`)}`);
  assert.equal(after.body.data[0].ref_status, 'closed');
  assert.equal(after.body.data[0].overdue, false);
});

test('创建整改自动沉淀催办提醒，整改列表联动超期标识，完成后不再超期', async () => {
  const { rec } = await setupRectification();

  const alerts = await api('GET', `/alerts?owner=${encodeURIComponent(`整改人${seq}`)}`);
  const alert = alerts.body.data.find((a) => a.type === 'rectification');
  assert.ok(alert);
  assert.equal(alert.ref_id, rec.id);
  assert.equal(alert.due_at, rec.planned_finish_at);
  assert.equal(alert.overdue, true); // planned_finish_at 在过去且未完成

  const rectList = await api('GET', `/rectifications?assignee=${encodeURIComponent(`整改人${seq}`)}`);
  assert.equal(rectList.body.data.find((r) => r.id === rec.id).overdue, true);

  // 完成整改后联动消除超期
  await api('PATCH', `/rectifications/${rec.id}/status`, { status: 'processing' });
  await api('PATCH', `/rectifications/${rec.id}/status`, {
    status: 'completed', finish_note: '已更换皮带',
  });
  const after = await api('GET', `/alerts?owner=${encodeURIComponent(`整改人${seq}`)}`);
  assert.equal(after.body.data.find((a) => a.type === 'rectification').overdue, false);
});

test('标记已读 / 已处理，非法流转返回 409', async () => {
  await setupRound();
  const alert = (
    await api('GET', `/alerts?owner=${encodeURIComponent(`负责人${seq}`)}`)
  ).body.data[0];

  const read = await api('PATCH', `/alerts/${alert.id}/read`);
  assert.equal(read.body.data.status, 'read');

  const readAgain = await api('PATCH', `/alerts/${alert.id}/read`);
  assert.equal(readAgain.status, 409);

  const handled = await api('PATCH', `/alerts/${alert.id}/handle`);
  assert.equal(handled.body.data.status, 'handled');

  const back = await api('PATCH', `/alerts/${alert.id}/read`);
  assert.equal(back.status, 409);

  const missing = await api('PATCH', '/alerts/999999/read');
  assert.equal(missing.status, 404);
});

test('统计接口附带区域待办提醒数量，处理后减少', async () => {
  const area = '统计区';
  await setupRound({ area });
  const owner = `负责人${seq}`;

  const before0 = await api('GET', `/stats/pending-faults?area=${encodeURIComponent(area)}`);
  assert.ok(before0.body.data.pending_alert_count >= 1);

  const overview = await api('GET', `/stats/rectifications?area=${encodeURIComponent(area)}`);
  assert.equal(overview.body.data.pending_alert_count, before0.body.data.pending_alert_count);

  // 标记已处理后待办减少
  const alert = (
    await api('GET', `/alerts?owner=${encodeURIComponent(owner)}`)
  ).body.data[0];
  await api('PATCH', `/alerts/${alert.id}/handle`);
  const after1 = await api('GET', `/stats/pending-faults?area=${encodeURIComponent(area)}`);
  assert.equal(after1.body.data.pending_alert_count, before0.body.data.pending_alert_count - 1);
});
