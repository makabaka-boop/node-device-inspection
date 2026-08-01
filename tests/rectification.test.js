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
/** 构造设备 + 清单 + 轮次并提交一条 fault 结果，返回 { device, round, faultResult } */
async function setupFault({ area = 'A区', risk = 'high', plannedEnd } = {}) {
  seq += 1;
  const device = (
    await api('POST', '/devices', {
      code: `RECT-D${seq}`, name: '泵', area, type: 'pump', risk_level: risk,
    })
  ).body.data;
  const checklist = (
    await api('POST', '/checklists', {
      name: `RECT-C${seq}`, device_type: 'pump', items: ['轴承温度'], default_period_days: 30,
    })
  ).body.data;
  const round = (
    await api('POST', `/devices/${device.id}/rounds`, {
      checklist_id: checklist.id,
      planned_start: '2026-08-01T09:00:00Z',
      planned_end: plannedEnd || '2026-08-02T09:00:00Z',
      owner: '张三',
    })
  ).body.data;
  await api('POST', `/rounds/${round.id}/start`);
  const submitted = (
    await api('POST', `/rounds/${round.id}/results`, {
      results: [{ result: 'fault', note: '轴承温度超标' }],
    })
  ).body.data;
  return { device, round, faultResult: submitted.results[0] };
}

async function reviewFault(roundId, resultId, needRectification) {
  return api('POST', `/rounds/${roundId}/reviews`, {
    result_id: resultId,
    reviewer: '李四',
    conclusion: needRectification ? '属实，需要整改' : '属实',
    need_rectification: needRectification,
    note: '尽快处理',
  });
}

test('创建整改：无“需要整改”复核结论时返回 409', async () => {
  const { round, faultResult } = await setupFault();
  const r = await api('POST', '/rectifications', {
    result_id: faultResult.id,
    assignee: '王五',
    requirement: '更换轴承',
    planned_finish_at: '2026-08-10T00:00:00Z',
  });
  assert.equal(r.status, 409);

  // 复核但不要求整改，仍不能创建
  await reviewFault(round.id, faultResult.id, false);
  const r2 = await api('POST', '/rectifications', {
    result_id: faultResult.id,
    assignee: '王五',
    requirement: '更换轴承',
    planned_finish_at: '2026-08-10T00:00:00Z',
  });
  assert.equal(r2.status, 409);
});

test('创建整改成功：字段完整、关联设备信息；重复创建未完成整改返回 409', async () => {
  const { device, round, faultResult } = await setupFault();
  await reviewFault(round.id, faultResult.id, true);

  const rec = await api('POST', '/rectifications', {
    result_id: faultResult.id,
    assignee: '王五',
    requirement: '更换轴承',
    planned_finish_at: '2026-08-10T00:00:00Z',
  });
  assert.equal(rec.status, 201);
  assert.equal(rec.body.data.status, 'pending');
  assert.equal(rec.body.data.device_id, device.id);
  assert.equal(rec.body.data.round_id, round.id);

  const dup = await api('POST', '/rectifications', {
    result_id: faultResult.id,
    assignee: '赵六',
    requirement: '再次更换',
    planned_finish_at: '2026-08-11T00:00:00Z',
  });
  assert.equal(dup.status, 409);
});

test('整改状态机：不允许 pending 直接 completed，完成必须填写完成说明', async () => {
  const { round, faultResult } = await setupFault();
  await reviewFault(round.id, faultResult.id, true);
  const rec = (
    await api('POST', '/rectifications', {
      result_id: faultResult.id, assignee: '王五',
      requirement: '更换轴承', planned_finish_at: '2026-08-10T00:00:00Z',
    })
  ).body.data;

  const jump = await api('PATCH', `/rectifications/${rec.id}/status`, { status: 'completed', finish_note: 'x' });
  assert.equal(jump.status, 409);

  const processing = await api('PATCH', `/rectifications/${rec.id}/status`, { status: 'processing' });
  assert.equal(processing.body.data.status, 'processing');

  const noNote = await api('PATCH', `/rectifications/${rec.id}/status`, { status: 'completed' });
  assert.equal(noNote.status, 400);

  const done = await api('PATCH', `/rectifications/${rec.id}/status`, {
    status: 'completed', finish_note: '已更换轴承并复测正常',
  });
  assert.equal(done.body.data.status, 'completed');
  assert.ok(done.body.data.finished_at);

  const again = await api('PATCH', `/rectifications/${rec.id}/status`, { status: 'cancelled' });
  assert.equal(again.status, 409);
});

test('关闭轮次：要求整改的 fault 未建整改 / 整改未完成时返回 409，完成后可关闭', async () => {
  const { round, faultResult } = await setupFault();
  await reviewFault(round.id, faultResult.id, true);

  // 要求整改但未创建整改记录，不允许关闭
  const noRect = await api('POST', `/rounds/${round.id}/close`);
  assert.equal(noRect.status, 409);
  assert.match(noRect.body.error.message, /未创建整改记录/);

  const rec = (
    await api('POST', '/rectifications', {
      result_id: faultResult.id, assignee: '王五',
      requirement: '更换轴承', planned_finish_at: '2026-08-10T00:00:00Z',
    })
  ).body.data;

  // 整改未完成，仍不允许关闭
  const blocked = await api('POST', `/rounds/${round.id}/close`);
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.error.message, /整改/);

  await api('PATCH', `/rectifications/${rec.id}/status`, { status: 'processing' });
  await api('PATCH', `/rectifications/${rec.id}/status`, {
    status: 'completed', finish_note: '已完成',
  });
  const closed = await api('POST', `/rounds/${round.id}/close`);
  assert.equal(closed.body.data.status, 'closed');
});

test('查询某轮次整改列表 & 按区域/负责人/状态筛选', async () => {
  const { round, faultResult } = await setupFault({ area: 'C区' });
  await reviewFault(round.id, faultResult.id, true);
  await api('POST', '/rectifications', {
    result_id: faultResult.id, assignee: '孙七',
    requirement: '更换轴承', planned_finish_at: '2026-08-10T00:00:00Z',
  });

  const list = await api('GET', `/rounds/${round.id}/rectifications`);
  assert.equal(list.body.data.length, 1);
  assert.equal(list.body.data[0].assignee, '孙七');
  // 联表带出设备信息
  assert.equal(list.body.data[0].device_code, `RECT-D${seq}`);
  assert.equal(list.body.data[0].area, 'C区');
  assert.equal(list.body.data[0].risk_level, 'high');
  assert.ok(list.body.data[0].device_name);

  const byArea = await api('GET', '/rectifications?area=C区');
  assert.ok(byArea.body.data.every((r) => r.area === 'C区'));

  const byAssignee = await api('GET', '/rectifications?assignee=孙七');
  assert.ok(byAssignee.body.data.every((r) => r.assignee === '孙七'));

  const byStatus = await api('GET', '/rectifications?status=pending');
  assert.ok(byStatus.body.data.every((r) => r.status === 'pending'));

  const badStatus = await api('GET', '/rectifications?status=done');
  assert.equal(badStatus.status, 400);
});

test('重复创建整改：已完成的异常不能重复建整改，取消后允许重建', async () => {
  const { round, faultResult } = await setupFault();
  await reviewFault(round.id, faultResult.id, true);
  const body = {
    result_id: faultResult.id, assignee: '王五',
    requirement: '更换轴承', planned_finish_at: '2026-08-10T00:00:00Z',
  };
  const rec = (await api('POST', '/rectifications', body)).body.data;
  await api('PATCH', `/rectifications/${rec.id}/status`, { status: 'processing' });
  await api('PATCH', `/rectifications/${rec.id}/status`, {
    status: 'completed', finish_note: '已完成',
  });

  // 已完成仍属于“有效整改记录”，不允许重复创建
  const dup = await api('POST', '/rectifications', body);
  assert.equal(dup.status, 409);
  assert.match(dup.body.error.message, /重复/);
});

test('取消整改后允许重新创建', async () => {
  const { round, faultResult } = await setupFault();
  await reviewFault(round.id, faultResult.id, true);
  const body = {
    result_id: faultResult.id, assignee: '王五',
    requirement: '更换轴承', planned_finish_at: '2026-08-10T00:00:00Z',
  };
  const rec = (await api('POST', '/rectifications', body)).body.data;
  await api('PATCH', `/rectifications/${rec.id}/status`, { status: 'cancelled' });

  const recreated = await api('POST', '/rectifications', body);
  assert.equal(recreated.status, 201);
  assert.equal(recreated.body.data.status, 'pending');
});

test('轮次关闭后不能再创建整改', async () => {
  // 两项检查：fault（建整改并完成）+ attention（复核要求整改但先不建整改，attention 不阻止关闭）
  seq += 1;
  const device = (
    await api('POST', '/devices', {
      code: `RECT-D${seq}`, name: '泵', area: 'A区', type: 'pump', risk_level: 'medium',
    })
  ).body.data;
  const checklist = (
    await api('POST', '/checklists', {
      name: `RECT-C${seq}`, device_type: 'pump', items: ['轴承温度', '振动值'], default_period_days: 30,
    })
  ).body.data;
  const round = (
    await api('POST', `/devices/${device.id}/rounds`, {
      checklist_id: checklist.id,
      planned_start: '2026-08-01T09:00:00Z',
      planned_end: '2026-08-02T09:00:00Z',
      owner: '张三',
    })
  ).body.data;
  await api('POST', `/rounds/${round.id}/start`);
  const submitted = (
    await api('POST', `/rounds/${round.id}/results`, {
      results: [{ result: 'fault' }, { result: 'attention' }],
    })
  ).body.data;
  const fault = submitted.results.find((r) => r.result === 'fault');
  const attention = submitted.results.find((r) => r.result === 'attention');

  await reviewFault(round.id, fault.id, true);
  const rec = (
    await api('POST', '/rectifications', {
      result_id: fault.id, assignee: '王五',
      requirement: '更换轴承', planned_finish_at: '2026-08-10T00:00:00Z',
    })
  ).body.data;
  await api('PATCH', `/rectifications/${rec.id}/status`, { status: 'processing' });
  await api('PATCH', `/rectifications/${rec.id}/status`, {
    status: 'completed', finish_note: '已完成',
  });
  await reviewFault(round.id, attention.id, true);

  const closed = await api('POST', `/rounds/${round.id}/close`);
  assert.equal(closed.body.data.status, 'closed');

  // 已关闭轮次不能再挂整改
  const after = await api('POST', '/rectifications', {
    result_id: attention.id, assignee: '王五',
    requirement: '复测振动', planned_finish_at: '2026-08-12T00:00:00Z',
  });
  assert.equal(after.status, 409);
  assert.match(after.body.error.message, /已关闭/);
});

test('区域整改统计：待整改数量、超期数量、按风险等级分组', async () => {
  // D区：一条超期整改（计划完成时间在过去）
  const { round, faultResult } = await setupFault({ area: 'D区', risk: 'high' });
  await reviewFault(round.id, faultResult.id, true);
  await api('POST', '/rectifications', {
    result_id: faultResult.id, assignee: '王五',
    requirement: '更换轴承', planned_finish_at: '2020-01-01T00:00:00Z',
  });

  const stats = await api('GET', '/stats/rectifications?area=D区');
  assert.equal(stats.status, 200);
  assert.equal(stats.body.data.pending_count, 1);
  assert.equal(stats.body.data.overdue_count, 1);
  const high = stats.body.data.by_risk_level.find((g) => g.risk_level === 'high');
  assert.equal(high.total, 1);
  assert.equal(high.unfinished, 1);
  assert.equal(high.overdue, 1);

  const noArea = await api('GET', '/stats/rectifications');
  assert.equal(noArea.status, 400);
});
