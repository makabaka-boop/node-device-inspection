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

test('健康检查', async () => {
  const res = await fetch(`${base.replace('/api', '')}/health`);
  assert.equal(res.status, 200);
});

test('创建设备：编码为空返回 400', async () => {
  const r = await api('POST', '/devices', {
    code: '  ', name: '泵', area: 'A区', type: 'pump', risk_level: 'high',
  });
  assert.equal(r.status, 400);
});

test('创建设备成功，重复编码返回 409', async () => {
  const ok = await api('POST', '/devices', {
    code: 'PUMP-001', name: '1号泵', area: 'A区', type: 'pump', risk_level: 'high', remark: '关键设备',
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.data.status, 'active');

  const dup = await api('POST', '/devices', {
    code: 'PUMP-001', name: 'x', area: 'A区', type: 'pump', risk_level: 'low',
  });
  assert.equal(dup.status, 409);
});

test('停用设备', async () => {
  const created = await api('POST', '/devices', {
    code: 'FAN-001', name: '风机', area: 'B区', type: 'fan', risk_level: 'low',
  });
  const r = await api('PATCH', `/devices/${created.body.data.id}/disable`);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.status, 'disabled');

  const again = await api('PATCH', `/devices/${created.body.data.id}/disable`);
  assert.equal(again.status, 409);
});

test('创建巡检清单：items 以 JSON 数组存储；同名低版本冲突', async () => {
  const ok = await api('POST', '/checklists', {
    name: '泵月度巡检', device_type: 'pump',
    items: ['轴承温度', '密封泄漏', '振动值'], default_period_days: 30,
  });
  assert.equal(ok.status, 201);
  assert.deepEqual(ok.body.data.items, ['轴承温度', '密封泄漏', '振动值']);
  assert.equal(ok.body.data.version, 1);

  const conflict = await api('POST', '/checklists', {
    name: '泵月度巡检', device_type: 'pump', items: ['x'], default_period_days: 30, version: 1,
  });
  assert.equal(conflict.status, 409);
});

test('复制清单版本：版本号自动 +1，可覆盖检查项', async () => {
  const src = await api('POST', '/checklists', {
    name: '风机巡检', device_type: 'fan', items: ['皮带'], default_period_days: 15,
  });
  const copy = await api('POST', `/checklists/${src.body.data.id}/copy`, {
    items: ['皮带', '异响'],
  });
  assert.equal(copy.status, 201);
  assert.equal(copy.body.data.version, 2);
  assert.deepEqual(copy.body.data.items, ['皮带', '异响']);
});

async function setupDeviceAndRound() {
  const device = await api('POST', '/devices', {
    code: `PUMP-${Math.random().toString(36).slice(2, 8)}`,
    name: '泵', area: 'A区', type: 'pump', risk_level: 'high',
  });
  const checklist = await api('POST', '/checklists', {
    name: `清单-${Math.random().toString(36).slice(2, 8)}`,
    device_type: 'pump', items: ['轴承温度', '密封泄漏'], default_period_days: 30,
  });
  const round = await api('POST', `/devices/${device.body.data.id}/rounds`, {
    checklist_id: checklist.body.data.id,
    planned_start: '2026-08-01T09:00:00Z',
    planned_end: '2026-08-02T09:00:00Z',
    owner: '张三',
  });
  return { device: device.body.data, checklist: checklist.body.data, round: round.body.data };
}

test('生成轮次：截止时间早于开始时间返回 400', async () => {
  const device = await api('POST', '/devices', {
    code: 'PUMP-T1', name: '泵', area: 'A区', type: 'pump', risk_level: 'medium',
  });
  const checklist = await api('POST', '/checklists', {
    name: '泵月度巡检-T1', device_type: 'pump', items: ['a'], default_period_days: 30,
  });
  const r = await api('POST', `/devices/${device.body.data.id}/rounds`, {
    checklist_id: checklist.body.data.id,
    planned_start: '2026-08-02T00:00:00Z',
    planned_end: '2026-08-01T00:00:00Z',
    owner: '张三',
  });
  assert.equal(r.status, 400);
});

test('生成轮次：清单设备类型不匹配返回 400', async () => {
  const device = await api('POST', '/devices', {
    code: 'PUMP-T2', name: '泵', area: 'A区', type: 'pump', risk_level: 'medium',
  });
  const checklist = await api('POST', '/checklists', {
    name: '风机清单-T2', device_type: 'fan', items: ['a'], default_period_days: 30,
  });
  const r = await api('POST', `/devices/${device.body.data.id}/rounds`, {
    checklist_id: checklist.body.data.id,
    planned_start: '2026-08-01T00:00:00Z',
    planned_end: '2026-08-02T00:00:00Z',
    owner: '张三',
  });
  assert.equal(r.status, 400);
});

test('状态机：scheduled 不能直接关闭或提交结果', async () => {
  const { round } = await setupDeviceAndRound();
  assert.equal(round.status, 'scheduled');

  const close = await api('POST', `/rounds/${round.id}/close`);
  assert.equal(close.status, 409);

  const submit = await api('POST', `/rounds/${round.id}/results`, {
    results: [{ result: 'normal' }, { result: 'normal' }],
  });
  assert.equal(submit.status, 409);
});

test('提交执行结果：数量与清单不一致返回 400，非法取值返回 400', async () => {
  const { round } = await setupDeviceAndRound();
  await api('POST', `/rounds/${round.id}/start`);

  const fewer = await api('POST', `/rounds/${round.id}/results`, { results: [{ result: 'normal' }] });
  assert.equal(fewer.status, 400);

  const bad = await api('POST', `/rounds/${round.id}/results`, {
    results: [{ result: 'normal' }, { result: 'broken' }],
  });
  assert.equal(bad.status, 400);
});

test('完整流程：开始巡检 -> 提交异常结果 -> 复核 -> 关闭', async () => {
  const { device, round } = await setupDeviceAndRound();

  const started = await api('POST', `/rounds/${round.id}/start`);
  assert.equal(started.body.data.status, 'in_progress');

  const submitted = await api('POST', `/rounds/${round.id}/results`, {
    results: [
      { result: 'fault', note: '轴承温度超标' },
      { result: 'normal' },
    ],
  });
  assert.equal(submitted.body.data.round.status, 'submitted');
  const faultResult = submitted.body.data.results.find((r) => r.result === 'fault');

  // 未复核 fault 前不能关闭
  const early = await api('POST', `/rounds/${round.id}/close`);
  assert.equal(early.status, 409);

  const review = await api('POST', `/rounds/${round.id}/reviews`, {
    result_id: faultResult.id, reviewer: '李四', conclusion: '属实', note: '已安排更换轴承',
  });
  assert.equal(review.status, 201);

  const closed = await api('POST', `/rounds/${round.id}/close`);
  assert.equal(closed.body.data.status, 'closed');

  // 最近轮次查询
  const recent = await api('GET', `/devices/${device.id}/rounds`);
  assert.equal(recent.status, 200);
  assert.ok(recent.body.data.length >= 1);
  assert.equal(recent.body.data[0].status, 'closed');
});

test('最近轮次查询：limit 必须为正整数，limit=-1 返回 400', async () => {
  const { device } = await setupDeviceAndRound();
  const bad = await api('GET', `/devices/${device.id}/rounds?limit=-1`);
  assert.equal(bad.status, 400);

  const nan = await api('GET', `/devices/${device.id}/rounds?limit=abc`);
  assert.equal(nan.status, 400);

  const ok = await api('GET', `/devices/${device.id}/rounds?limit=1`);
  assert.equal(ok.status, 200);
  assert.ok(ok.body.data.length <= 1);
});

test('按区域查询未关闭轮次', async () => {
  const { round } = await setupDeviceAndRound(); // A区，scheduled 未关闭
  const open = await api('GET', '/rounds?area=A区');
  assert.equal(open.status, 200);
  assert.ok(open.body.data.some((r) => r.id === round.id));
  assert.ok(open.body.data.every((r) => r.status !== 'closed'));

  const none = await api('GET', '/rounds?area=不存在的区域');
  assert.equal(none.body.data.length, 0);
});

test('按风险等级筛选异常结果 + 统计区域待处理异常数量', async () => {
  const { round } = await setupDeviceAndRound(); // high 风险设备，A区
  await api('POST', `/rounds/${round.id}/start`);
  const submitted = await api('POST', `/rounds/${round.id}/results`, {
    results: [{ result: 'fault', note: '泄漏' }, { result: 'attention' }],
  });
  const faultId = submitted.body.data.results.find((r) => r.result === 'fault').id;

  const before0 = await api('GET', '/stats/pending-faults?area=A区');
  const baseCount = before0.body.data.pending_fault_count;
  assert.ok(baseCount >= 1);

  const highs = await api('GET', '/results/abnormal?risk_level=high');
  assert.equal(highs.status, 200);
  assert.ok(highs.body.data.every((r) => r.risk_level === 'high'));
  assert.ok(highs.body.data.some((r) => r.id === faultId));

  await api('POST', `/rounds/${round.id}/reviews`, {
    result_id: faultId, reviewer: '王五', conclusion: '属实', note: '已处理',
  });
  const after1 = await api('GET', '/stats/pending-faults?area=A区');
  assert.equal(after1.body.data.pending_fault_count, baseCount - 1);

  const invalid = await api('GET', '/results/abnormal?risk_level=critical');
  assert.equal(invalid.status, 400);
});
