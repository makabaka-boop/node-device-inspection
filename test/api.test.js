'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

// 使用内存数据库运行测试，避免污染磁盘数据文件。
process.env.DB_FILE = ':memory:';

const { connect } = require('../src/db');
const { createApp } = require('../src/app');

connect(':memory:');
const app = createApp();
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

test.after(() => server.close());

/** 简单的 JSON HTTP 请求辅助函数。 */
function request(method, path, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request(
      `${base}${path}`,
      {
        method,
        headers: { 'Content-Type': 'application/json' },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          resolve({ status: res.statusCode, body: raw ? JSON.parse(raw) : null });
        });
      }
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

// ---------- 主流程：创建清单 -> 生成轮次 -> 提交异常结果 -> 复核 -> 查询未关闭 ----------

test('主流程：设备/清单/轮次/异常结果/复核/关闭 完整闭环', async () => {
  // 创建设备
  const device = await request('POST', '/api/devices', {
    code: 'DEV-A-001',
    name: '空压机A',
    area: 'A区',
    device_type: 'compressor',
    risk_level: 'high',
  });
  assert.strictEqual(device.status, 201);
  const deviceId = device.body.data.id;

  // 创建巡检清单（检查项 JSON 数组）
  const checklist = await request('POST', '/api/checklists', {
    name: '空压机日常巡检',
    device_type: 'compressor',
    check_items: [{ item_name: '油位检查' }, { item_name: '压力检查' }],
    default_cycle: 7,
  });
  assert.strictEqual(checklist.status, 201);
  assert.ok(Array.isArray(checklist.body.data.check_items));
  const checklistId = checklist.body.data.id;

  // 生成轮次
  const round = await request('POST', '/api/rounds', {
    device_id: deviceId,
    checklist_id: checklistId,
    planned_start: '2026-08-01T08:00:00Z',
    planned_due: '2026-08-02T08:00:00Z',
    owner: '张三',
  });
  assert.strictEqual(round.status, 201);
  assert.strictEqual(round.body.data.status, 'scheduled');
  const roundId = round.body.data.id;

  // 开始巡检
  const started = await request('POST', `/api/rounds/${roundId}/start`);
  assert.strictEqual(started.body.data.status, 'in_progress');

  // 提交执行结果（含 fault 异常）
  const submitted = await request('POST', `/api/rounds/${roundId}/results`, {
    results: [
      { item_name: '油位检查', result: 'normal' },
      { item_name: '压力检查', result: 'fault', remark: '压力过低' },
    ],
  });
  assert.strictEqual(submitted.status, 200);
  assert.strictEqual(submitted.body.data.round.status, 'submitted');
  const faultResult = submitted.body.data.results.find((r) => r.result === 'fault');

  // 未复核时不能关闭
  const closeFail = await request('POST', `/api/rounds/${roundId}/close`);
  assert.strictEqual(closeFail.status, 409);

  // 提交异常复核
  const review = await request('POST', '/api/reviews', {
    result_id: faultResult.id,
    reviewer: '李四',
    conclusion: '已修复',
    handle_note: '更换阀门',
  });
  assert.strictEqual(review.status, 201);

  // 查询未关闭轮次（此时仍是 submitted）
  const open = await request('GET', '/api/rounds/open?area=A区');
  assert.strictEqual(open.status, 200);
  assert.strictEqual(open.body.data.length, 1);

  // 复核后可关闭
  const closeOk = await request('POST', `/api/rounds/${roundId}/close`);
  assert.strictEqual(closeOk.status, 200);
  assert.strictEqual(closeOk.body.data.status, 'closed');

  // 关闭后不再出现在未关闭列表
  const openAfter = await request('GET', '/api/rounds/open?area=A区');
  assert.strictEqual(openAfter.body.data.length, 0);
});

// ---------- 状态机：禁止跳跃 ----------

test('状态机：scheduled 不能直接 close', async () => {
  const device = await request('POST', '/api/devices', {
    code: 'DEV-B-001',
    name: '泵B',
    area: 'B区',
    device_type: 'pump',
    risk_level: 'medium',
  });
  const checklist = await request('POST', '/api/checklists', {
    name: '泵巡检',
    device_type: 'pump',
    check_items: ['温度'],
    default_cycle: 3,
  });
  const round = await request('POST', '/api/rounds', {
    device_id: device.body.data.id,
    checklist_id: checklist.body.data.id,
    planned_start: '2026-08-01T08:00:00Z',
    planned_due: '2026-08-02T08:00:00Z',
    owner: '王五',
  });
  const res = await request('POST', `/api/rounds/${round.body.data.id}/close`);
  assert.strictEqual(res.status, 409);
});

// ---------- 校验：截止时间不能早于开始时间 ----------

test('校验：planned_due 早于 planned_start 返回 400', async () => {
  const device = await request('POST', '/api/devices', {
    code: 'DEV-C-001',
    name: '风机C',
    area: 'C区',
    device_type: 'fan',
    risk_level: 'low',
  });
  const checklist = await request('POST', '/api/checklists', {
    name: '风机巡检',
    device_type: 'fan',
    check_items: ['噪音'],
    default_cycle: 5,
  });
  const res = await request('POST', '/api/rounds', {
    device_id: device.body.data.id,
    checklist_id: checklist.body.data.id,
    planned_start: '2026-08-02T08:00:00Z',
    planned_due: '2026-08-01T08:00:00Z',
    owner: '赵六',
  });
  assert.strictEqual(res.status, 400);
});

// ---------- 校验：设备编码不能为空 ----------

test('校验：设备编码为空返回 400', async () => {
  const res = await request('POST', '/api/devices', {
    code: '  ',
    name: 'x',
    area: 'A区',
    device_type: 'pump',
    risk_level: 'low',
  });
  assert.strictEqual(res.status, 400);
});

// ---------- 校验：结果数量必须与清单一致 ----------

test('校验：提交结果数量与清单不一致返回 400', async () => {
  const device = await request('POST', '/api/devices', {
    code: 'DEV-D-001',
    name: '机D',
    area: 'D区',
    device_type: 'motor',
    risk_level: 'medium',
  });
  const checklist = await request('POST', '/api/checklists', {
    name: '电机巡检',
    device_type: 'motor',
    check_items: ['a', 'b'],
    default_cycle: 7,
  });
  const round = await request('POST', '/api/rounds', {
    device_id: device.body.data.id,
    checklist_id: checklist.body.data.id,
    planned_start: '2026-08-01T08:00:00Z',
    planned_due: '2026-08-02T08:00:00Z',
    owner: '钱七',
  });
  await request('POST', `/api/rounds/${round.body.data.id}/start`);
  const res = await request('POST', `/api/rounds/${round.body.data.id}/results`, {
    results: [{ item_name: 'a', result: 'normal' }],
  });
  assert.strictEqual(res.status, 400);
});

// ---------- 复制清单版本 ----------

test('复制清单版本：版本号自增', async () => {
  const c1 = await request('POST', '/api/checklists', {
    name: '版本测试清单',
    device_type: 'valve',
    check_items: ['x'],
    default_cycle: 10,
  });
  assert.strictEqual(c1.body.data.version, 1);
  const c2 = await request('POST', `/api/checklists/${c1.body.data.id}/copy`, {});
  assert.strictEqual(c2.status, 201);
  assert.strictEqual(c2.body.data.version, 2);
});

// ---------- 同名同版本清单重复创建 ----------

test('同名同版本清单重复创建返回 409（而非 500）', async () => {
  const first = await request('POST', '/api/checklists', {
    name: '重复版本清单',
    device_type: 'valve',
    check_items: ['x'],
    default_cycle: 7,
  });
  assert.strictEqual(first.status, 201);
  const dup = await request('POST', '/api/checklists', {
    name: '重复版本清单',
    device_type: 'valve',
    check_items: ['x'],
    default_cycle: 7,
  });
  assert.strictEqual(dup.status, 409);
});

// ---------- 停用设备后不能生成轮次 ----------

test('停用设备后不能生成轮次', async () => {
  const device = await request('POST', '/api/devices', {
    code: 'DEV-E-001',
    name: '机E',
    area: 'E区',
    device_type: 'pump',
    risk_level: 'low',
  });
  const checklist = await request('POST', '/api/checklists', {
    name: 'E清单',
    device_type: 'pump',
    check_items: ['x'],
    default_cycle: 7,
  });
  const disable = await request('POST', `/api/devices/${device.body.data.id}/disable`);
  assert.strictEqual(disable.body.data.enabled, 0);
  const res = await request('POST', '/api/rounds', {
    device_id: device.body.data.id,
    checklist_id: checklist.body.data.id,
    planned_start: '2026-08-01T08:00:00Z',
    planned_due: '2026-08-02T08:00:00Z',
    owner: '孙八',
  });
  assert.strictEqual(res.status, 400);
});

// ---------- 按风险等级筛选异常 + 区域待处理统计 ----------

test('按风险等级筛选异常与区域待处理统计', async () => {
  const device = await request('POST', '/api/devices', {
    code: 'DEV-F-001',
    name: '机F',
    area: 'F区',
    device_type: 'boiler',
    risk_level: 'high',
  });
  const checklist = await request('POST', '/api/checklists', {
    name: 'F清单',
    device_type: 'boiler',
    check_items: ['温度', '压力'],
    default_cycle: 7,
  });
  const round = await request('POST', '/api/rounds', {
    device_id: device.body.data.id,
    checklist_id: checklist.body.data.id,
    planned_start: '2026-08-01T08:00:00Z',
    planned_due: '2026-08-02T08:00:00Z',
    owner: '周九',
  });
  await request('POST', `/api/rounds/${round.body.data.id}/start`);
  await request('POST', `/api/rounds/${round.body.data.id}/results`, {
    results: [
      { item_name: '温度', result: 'fault' },
      { item_name: '压力', result: 'attention' },
    ],
  });

  const faults = await request('GET', '/api/results/faults?risk_level=high');
  assert.ok(faults.body.data.some((f) => f.device_area === 'F区'));

  const pending = await request('GET', '/api/stats/pending?area=F区');
  assert.strictEqual(pending.body.data.pending_fault_count, 1);
});

// ---------- 最近 10 次轮次：limit 校验 ----------

test('查询最近轮次：limit 非正整数返回 400', async () => {
  const device = await request('POST', '/api/devices', {
    code: 'DEV-G-001',
    name: '机G',
    area: 'G区',
    device_type: 'pump',
    risk_level: 'low',
  });
  const res = await request('GET', `/api/devices/${device.body.data.id}/rounds?limit=-1`);
  assert.strictEqual(res.status, 400);
});

// ---------- 执行结果取值校验 ----------

test('校验：非法结果取值返回 400', async () => {
  const device = await request('POST', '/api/devices', {
    code: 'DEV-H-001',
    name: '机H',
    area: 'H区',
    device_type: 'pump',
    risk_level: 'low',
  });
  const checklist = await request('POST', '/api/checklists', {
    name: 'H清单',
    device_type: 'pump',
    check_items: ['x'],
    default_cycle: 7,
  });
  const round = await request('POST', '/api/rounds', {
    device_id: device.body.data.id,
    checklist_id: checklist.body.data.id,
    planned_start: '2026-08-01T08:00:00Z',
    planned_due: '2026-08-02T08:00:00Z',
    owner: 'op',
  });
  await request('POST', `/api/rounds/${round.body.data.id}/start`);
  const res = await request('POST', `/api/rounds/${round.body.data.id}/results`, {
    results: [{ item_name: 'x', result: 'broken' }],
  });
  assert.strictEqual(res.status, 400);
});

// ==================== 异常整改跟踪模块 ====================

/**
 * 构建一个已提交、含 fault 结果的轮次，并返回相关 id。
 */
async function buildFaultRound(opts) {
  const device = await request('POST', '/api/devices', {
    code: opts.code,
    name: '设备',
    area: opts.area,
    device_type: 'pump',
    risk_level: opts.riskLevel || 'high',
  });
  const deviceId = device.body.data.id;
  const checklist = await request('POST', '/api/checklists', {
    name: `清单-${opts.code}`,
    device_type: 'pump',
    check_items: ['压力', '温度'],
    default_cycle: 7,
  });
  const round = await request('POST', '/api/rounds', {
    device_id: deviceId,
    checklist_id: checklist.body.data.id,
    planned_start: '2026-08-01T08:00:00Z',
    planned_due: '2026-08-02T08:00:00Z',
    owner: '巡检员',
  });
  const roundId = round.body.data.id;
  await request('POST', `/api/rounds/${roundId}/start`);
  const submitted = await request('POST', `/api/rounds/${roundId}/results`, {
    results: [
      { item_name: '压力', result: 'fault', remark: '压力异常' },
      { item_name: '温度', result: 'normal' },
    ],
  });
  const faultResult = submitted.body.data.results.find((r) => r.result === 'fault');
  let review;
  if (opts.review) {
    review = await request('POST', '/api/reviews', {
      result_id: faultResult.id,
      reviewer: '复核员',
      conclusion: '需整改',
      need_rectification: true,
    });
  }
  return { deviceId, roundId, faultResultId: faultResult.id, review };
}

test('整改闭环：需整改复核 -> 创建整改 -> 完成整改 -> 关闭轮次', async () => {
  const ctx = await buildFaultRound({ code: 'REC-A-001', area: 'RA区', review: true });

  const rect = await request('POST', '/api/rectifications', {
    result_id: ctx.faultResultId,
    owner: '维修工',
    requirement: '更换压力阀',
    planned_done_at: '2026-08-05T08:00:00Z',
  });
  assert.strictEqual(rect.status, 201);
  assert.strictEqual(rect.body.data.status, 'pending');
  assert.strictEqual(rect.body.data.round_id, ctx.roundId);
  const rectId = rect.body.data.id;

  // 未完成整改时不能关闭轮次
  const closeFail = await request('POST', `/api/rounds/${ctx.roundId}/close`);
  assert.strictEqual(closeFail.status, 409);

  const proc = await request('PATCH', `/api/rectifications/${rectId}/status`, {
    status: 'processing',
  });
  assert.strictEqual(proc.body.data.status, 'processing');

  const done = await request('PATCH', `/api/rectifications/${rectId}/status`, {
    status: 'completed',
    done_note: '已更换并测试',
  });
  assert.strictEqual(done.status, 200);
  assert.strictEqual(done.body.data.status, 'completed');
  assert.ok(done.body.data.done_at);

  const closeOk = await request('POST', `/api/rounds/${ctx.roundId}/close`);
  assert.strictEqual(closeOk.status, 200);
  assert.strictEqual(closeOk.body.data.status, 'closed');
});

test('整改校验：缺少需整改复核结论不能创建', async () => {
  const ctx = await buildFaultRound({ code: 'REC-B-001', area: 'RB区', review: false });
  await request('POST', '/api/reviews', {
    result_id: ctx.faultResultId,
    reviewer: '复核员',
    conclusion: '仅观察',
  });
  const rect = await request('POST', '/api/rectifications', {
    result_id: ctx.faultResultId,
    owner: '维修工',
    requirement: '观察',
  });
  assert.strictEqual(rect.status, 400);
});

test('整改校验：同一结果不能重复创建有效整改', async () => {
  const ctx = await buildFaultRound({ code: 'REC-C-001', area: 'RC区', review: true });
  const first = await request('POST', '/api/rectifications', {
    result_id: ctx.faultResultId,
    owner: 'a',
    requirement: 'r',
  });
  assert.strictEqual(first.status, 201);
  const dup = await request('POST', '/api/rectifications', {
    result_id: ctx.faultResultId,
    owner: 'b',
    requirement: 'r2',
  });
  assert.strictEqual(dup.status, 409);
});

test('整改状态机：completed 为终态不可再流转', async () => {
  const ctx = await buildFaultRound({ code: 'REC-D-001', area: 'RD区', review: true });
  const rect = await request('POST', '/api/rectifications', {
    result_id: ctx.faultResultId,
    owner: 'a',
    requirement: 'r',
  });
  await request('PATCH', `/api/rectifications/${rect.body.data.id}/status`, {
    status: 'completed',
    done_note: 'done',
  });
  const res = await request('PATCH', `/api/rectifications/${rect.body.data.id}/status`, {
    status: 'processing',
  });
  assert.strictEqual(res.status, 409);
});

test('整改查询：按轮次列表与按区域/负责人/状态筛选', async () => {
  const ctx = await buildFaultRound({ code: 'REC-E-001', area: 'RE区', review: true });
  await request('POST', '/api/rectifications', {
    result_id: ctx.faultResultId,
    owner: '王工',
    requirement: 'r',
  });

  const byRound = await request('GET', `/api/rounds/${ctx.roundId}/rectifications`);
  assert.strictEqual(byRound.body.data.length, 1);
  assert.strictEqual(byRound.body.data[0].device_area, 'RE区');

  const byArea = await request('GET', '/api/rectifications?area=RE区&status=pending');
  assert.strictEqual(byArea.body.data.length, 1);

  const byOwner = await request('GET', '/api/rectifications?owner=王工');
  assert.strictEqual(byOwner.body.data.length, 1);

  const none = await request('GET', '/api/rectifications?owner=不存在的人');
  assert.strictEqual(none.body.data.length, 0);
});

test('整改统计：区域待整改/超期/按风险等级概览', async () => {
  const ctx = await buildFaultRound({
    code: 'REC-F-001',
    area: 'RF区',
    riskLevel: 'high',
    review: true,
  });
  await request('POST', '/api/rectifications', {
    result_id: ctx.faultResultId,
    owner: '工',
    requirement: 'r',
    planned_done_at: '2020-01-01T00:00:00Z', // 已过期
  });

  const stats = await request('GET', '/api/stats/pending?area=RF区');
  assert.strictEqual(stats.status, 200);
  assert.strictEqual(stats.body.data.rectification.pending_count, 1);
  assert.strictEqual(stats.body.data.rectification.overdue_count, 1);
  assert.strictEqual(stats.body.data.rectification.by_risk_level.high, 1);
});

test('复核：允许对 attention 结果复核', async () => {
  const device = await request('POST', '/api/devices', {
    code: 'REC-G-001',
    name: 'g',
    area: 'RG区',
    device_type: 'pump',
    risk_level: 'medium',
  });
  const checklist = await request('POST', '/api/checklists', {
    name: 'G清单',
    device_type: 'pump',
    check_items: ['x'],
    default_cycle: 7,
  });
  const round = await request('POST', '/api/rounds', {
    device_id: device.body.data.id,
    checklist_id: checklist.body.data.id,
    planned_start: '2026-08-01T08:00:00Z',
    planned_due: '2026-08-02T08:00:00Z',
    owner: 'op',
  });
  await request('POST', `/api/rounds/${round.body.data.id}/start`);
  const submitted = await request('POST', `/api/rounds/${round.body.data.id}/results`, {
    results: [{ item_name: 'x', result: 'attention' }],
  });
  const attentionResult = submitted.body.data.results[0];
  const review = await request('POST', '/api/reviews', {
    result_id: attentionResult.id,
    reviewer: 'r',
    conclusion: '需整改',
    need_rectification: true,
  });
  assert.strictEqual(review.status, 201);
});

// ---------- 回归：字符串 "false" 不应被当作 true ----------

test('回归：need_rectification 传字符串 "false" 时不能创建整改', async () => {
  const ctx = await buildFaultRound({ code: 'REC-H-001', area: 'RH区', review: false });
  // 复核时显式传字符串 "false"，应被解析为 false（不需要整改）
  const review = await request('POST', '/api/reviews', {
    result_id: ctx.faultResultId,
    reviewer: '复核员',
    conclusion: '观察',
    need_rectification: 'false',
  });
  assert.strictEqual(review.status, 201);
  assert.strictEqual(review.body.data.need_rectification, 0);

  // 因为没有“需整改”结论，创建整改应被拒绝（400）
  const rect = await request('POST', '/api/rectifications', {
    result_id: ctx.faultResultId,
    owner: '维修工',
    requirement: 'r',
  });
  assert.strictEqual(rect.status, 400);
});

// ---------- 回归：超期判定按时间而非字符串字面量比较 ----------

test('回归：不同格式/时区的计划完成时间也能正确判定超期', async () => {
  const ctx = await buildFaultRound({
    code: 'REC-I-001',
    area: 'RI区',
    riskLevel: 'medium',
    review: true,
  });
  // 传入带 +08:00 时区且无毫秒的过去时间；若按字符串字面量与 toISOString() 比较会误判
  const rect = await request('POST', '/api/rectifications', {
    result_id: ctx.faultResultId,
    owner: '工',
    requirement: 'r',
    planned_done_at: '2020-01-01T08:00:00+08:00',
  });
  assert.strictEqual(rect.status, 201);
  // 入库应被规范化为 ISO-UTC（以 Z 结尾）
  assert.ok(String(rect.body.data.planned_done_at).endsWith('Z'));

  const stats = await request('GET', '/api/stats/pending?area=RI区');
  assert.strictEqual(stats.body.data.rectification.overdue_count, 1);
});

test('回归：未来的计划完成时间不应判定为超期', async () => {
  const ctx = await buildFaultRound({
    code: 'REC-J-001',
    area: 'RJ区',
    riskLevel: 'low',
    review: true,
  });
  await request('POST', '/api/rectifications', {
    result_id: ctx.faultResultId,
    owner: '工',
    requirement: 'r',
    planned_done_at: '2099-12-31T00:00:00Z',
  });
  const stats = await request('GET', '/api/stats/pending?area=RJ区');
  assert.strictEqual(stats.body.data.rectification.pending_count, 1);
  assert.strictEqual(stats.body.data.rectification.overdue_count, 0);
});

// ==================== 超期预警与催办提醒模块 ====================

/** 构建一个超期未关闭的轮次（planned_due 已过）。 */
async function buildOverdueRound(opts) {
  const device = await request('POST', '/api/devices', {
    code: opts.code,
    name: '设备',
    area: opts.area,
    device_type: 'pump',
    risk_level: opts.riskLevel || 'high',
  });
  const checklist = await request('POST', '/api/checklists', {
    name: `清单-${opts.code}`,
    device_type: 'pump',
    check_items: ['x'],
    default_cycle: 7,
  });
  const round = await request('POST', '/api/rounds', {
    device_id: device.body.data.id,
    checklist_id: checklist.body.data.id,
    planned_start: '2019-01-01T00:00:00Z',
    planned_due: '2020-01-01T00:00:00Z', // 已过期
    owner: opts.owner || '巡检员',
  });
  return { deviceId: device.body.data.id, roundId: round.body.data.id };
}

test('超期轮次生成后可在提醒列表查询到（按区域/设备/负责人）', async () => {
  const ctx = await buildOverdueRound({ code: 'ALT-A-001', area: 'ALA区', owner: '老李' });

  const byArea = await request('GET', '/api/alerts?area=ALA区');
  assert.strictEqual(byArea.status, 200);
  assert.strictEqual(byArea.body.data.length, 1);
  assert.strictEqual(byArea.body.data[0].source_type, 'round');
  assert.strictEqual(byArea.body.data[0].source_id, ctx.roundId);

  const byDevice = await request('GET', `/api/alerts?device_id=${ctx.deviceId}`);
  assert.strictEqual(byDevice.body.data.length, 1);

  const byOwner = await request('GET', '/api/alerts?owner=老李');
  assert.strictEqual(byOwner.body.data.length, 1);
});

test('提醒状态流转：unread -> read -> handled，且非法跳转被拒', async () => {
  await buildOverdueRound({ code: 'ALT-B-001', area: 'ALB区' });
  const list = await request('GET', '/api/alerts?area=ALB区');
  const alertId = list.body.data[0].id;
  assert.strictEqual(list.body.data[0].status, 'unread');

  const read = await request('POST', `/api/alerts/${alertId}/read`);
  assert.strictEqual(read.body.data.status, 'read');

  const handled = await request('POST', `/api/alerts/${alertId}/handle`);
  assert.strictEqual(handled.body.data.status, 'handled');

  // handled 为终态，再标记 read 应 409
  const again = await request('POST', `/api/alerts/${alertId}/read`);
  assert.strictEqual(again.status, 409);
});

test('轮次列表联动展示 overdue 标识', async () => {
  const ctx = await buildOverdueRound({ code: 'ALT-C-001', area: 'ALC区' });
  const open = await request('GET', '/api/rounds/open?area=ALC区');
  assert.strictEqual(open.body.data[0].overdue, true);

  const recent = await request('GET', `/api/devices/${ctx.deviceId}/rounds`);
  assert.strictEqual(recent.body.data[0].overdue, true);
});

test('轮次关闭后其超期提醒被消除', async () => {
  const ctx = await buildOverdueRound({ code: 'ALT-D-001', area: 'ALD区' });
  // 推进到可关闭：start -> submit(normal) -> close
  await request('POST', `/api/rounds/${ctx.roundId}/start`);
  await request('POST', `/api/rounds/${ctx.roundId}/results`, {
    results: [{ item_name: 'x', result: 'normal' }],
  });
  const before = await request('GET', '/api/alerts?area=ALD区');
  assert.strictEqual(before.body.data.length, 1);

  const closed = await request('POST', `/api/rounds/${ctx.roundId}/close`);
  assert.strictEqual(closed.body.data.status, 'closed');

  const after = await request('GET', '/api/alerts?area=ALD区');
  assert.strictEqual(after.body.data.length, 0);
});

test('整改超期沉淀提醒，办结后消除，统计含 pending_alert_count', async () => {
  const ctx = await buildFaultRound({ code: 'ALT-E-001', area: 'ALE区', review: true });
  const rect = await request('POST', '/api/rectifications', {
    result_id: ctx.faultResultId,
    owner: '维修工',
    requirement: 'r',
    planned_done_at: '2020-01-01T00:00:00Z', // 已过期 -> 立即预警
  });
  const rectId = rect.body.data.id;

  const alerts = await request('GET', '/api/alerts?area=ALE区&status=unread');
  assert.strictEqual(alerts.body.data.some((a) => a.source_type === 'rectification'), true);

  const stats = await request('GET', '/api/stats/pending?area=ALE区');
  assert.ok(stats.body.data.pending_alert_count >= 1);

  // 整改办结后提醒消除
  await request('PATCH', `/api/rectifications/${rectId}/status`, {
    status: 'completed',
    done_note: '已处理',
  });
  const after = await request('GET', '/api/alerts?area=ALE区');
  assert.strictEqual(after.body.data.some((a) => a.source_type === 'rectification'), false);
});

test('未超期的轮次不产生提醒', async () => {
  const device = await request('POST', '/api/devices', {
    code: 'ALT-F-001',
    name: 'f',
    area: 'ALF区',
    device_type: 'pump',
    risk_level: 'low',
  });
  const checklist = await request('POST', '/api/checklists', {
    name: 'F提醒清单',
    device_type: 'pump',
    check_items: ['x'],
    default_cycle: 7,
  });
  await request('POST', '/api/rounds', {
    device_id: device.body.data.id,
    checklist_id: checklist.body.data.id,
    planned_start: '2099-01-01T00:00:00Z',
    planned_due: '2099-12-31T00:00:00Z',
    owner: 'op',
  });
  const alerts = await request('GET', '/api/alerts?area=ALF区');
  assert.strictEqual(alerts.body.data.length, 0);
});
