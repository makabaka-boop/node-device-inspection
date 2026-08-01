'use strict';

const { getDb } = require('../db');
const roundRepo = require('../repos/roundRepo');
const deviceRepo = require('../repos/deviceRepo');
const checklistRepo = require('../repos/checklistRepo');
const resultRepo = require('../repos/resultRepo');
const reviewRepo = require('../repos/reviewRepo');
const rectificationRepo = require('../repos/rectificationRepo');
const alertService = require('./alertService');
const { ROUND_STATUS, RESULT_VALUES } = require('../config');
const { badRequest, notFound, conflict } = require('../errors');
const { assertTransit } = require('../stateMachine');
const v = require('../validators');

module.exports = {
  /**
   * 为设备生成计划轮次（由清单生成）。
   */
  generateRound(body) {
    const deviceId = v.requirePositiveInt(body.device_id, 'device_id');
    const checklistId = v.requirePositiveInt(body.checklist_id, 'checklist_id');
    const owner = v.requireNonEmptyString(body.owner, 'owner');
    v.requireDueNotBeforeStart(body.planned_start, body.planned_due);

    const device = deviceRepo.findById(deviceId);
    if (!device) throw notFound(`设备不存在：${deviceId}`);
    if (!device.enabled) throw badRequest('设备已停用，无法生成巡检轮次');

    const checklist = checklistRepo.findById(checklistId);
    if (!checklist) throw notFound(`巡检清单不存在：${checklistId}`);
    if (checklist.device_type !== device.device_type) {
      throw badRequest(
        `清单适用设备类型(${checklist.device_type})与设备类型(${device.device_type})不一致`
      );
    }

    const round = roundRepo.create({
      checklist_id: checklistId,
      device_id: deviceId,
      planned_start: body.planned_start,
      planned_due: body.planned_due,
      status: ROUND_STATUS.SCHEDULED,
      owner,
    });
    // 若计划截止时间已过，立即沉淀超期预警。
    alertService.syncRound(round);
    return round;
  },

  /**
   * 开始巡检：scheduled -> in_progress。
   */
  startRound(id) {
    const round = roundRepo.findById(id);
    if (!round) throw notFound(`巡检轮次不存在：${id}`);
    assertTransit(round.status, ROUND_STATUS.IN_PROGRESS);
    return roundRepo.updateStatus(id, ROUND_STATUS.IN_PROGRESS);
  },

  /**
   * 提交执行结果：in_progress -> submitted。
   * 校验：检查项数量必须与清单一致；每个结果取值合法。
   * 使用事务确保结果写入与状态更新的一致性。
   */
  submitResults(id, body) {
    const round = roundRepo.findById(id);
    if (!round) throw notFound(`巡检轮次不存在：${id}`);
    assertTransit(round.status, ROUND_STATUS.SUBMITTED);

    const checklist = checklistRepo.findById(round.checklist_id);
    const results = v.requireArray(body.results, 'results', { minLength: 1 });

    if (results.length !== checklist.check_items.length) {
      throw badRequest(
        `提交结果数量(${results.length})必须与清单检查项数量(${checklist.check_items.length})一致`
      );
    }

    const validItemNames = new Set(checklist.check_items.map((it) => it.item_name));
    const seen = new Set();
    const normalized = results.map((r, idx) => {
      const itemName = v.requireNonEmptyString(r.item_name, `results[${idx}].item_name`);
      if (!validItemNames.has(itemName)) {
        throw badRequest(`检查项不在清单中：${itemName}`);
      }
      if (seen.has(itemName)) {
        throw badRequest(`检查项结果重复提交：${itemName}`);
      }
      seen.add(itemName);
      const result = v.requireIn(r.result, `results[${idx}].result`, RESULT_VALUES);
      return { item_name: itemName, result, remark: r.remark };
    });

    const db = getDb();
    db.exec('BEGIN');
    try {
      resultRepo.insertMany(id, normalized);
      const updated = roundRepo.updateStatus(id, ROUND_STATUS.SUBMITTED);
      db.exec('COMMIT');
      return { round: updated, results: resultRepo.byRound(id) };
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  },

  /**
   * 关闭轮次：submitted -> closed。
   * 前置校验：
   *  1. 所有 fault 结果必须已完成异常复核；
   *  2. 不存在未完成（pending/processing）的 fault 整改。
   */
  closeRound(id) {
    const round = roundRepo.findById(id);
    if (!round) throw notFound(`巡检轮次不存在：${id}`);
    assertTransit(round.status, ROUND_STATUS.CLOSED);

    const faults = resultRepo.faultsByRound(id);
    const unreviewed = faults.filter((f) => !reviewRepo.hasReview(f.id));
    if (unreviewed.length > 0) {
      throw conflict('存在未复核的 fault 结果，关闭前必须完成异常复核', {
        unreviewed_result_ids: unreviewed.map((f) => f.id),
      });
    }

    const openFaultRects = rectificationRepo.openFaultsByRound(id);
    if (openFaultRects.length > 0) {
      throw conflict('存在未完成的 fault 整改，关闭前必须先办结整改', {
        open_rectification_ids: openFaultRects.map((r) => r.id),
      });
    }

    const closed = roundRepo.updateStatus(id, ROUND_STATUS.CLOSED);
    // 轮次办结后消除其超期提醒，避免状态腐化。
    alertService.syncRound(closed);
    return closed;
  },

  /**
   * 某设备最近 N 次巡检轮次（默认 10），联动展示 overdue 预警标识。
   */
  recentByDevice(deviceId, limit) {
    const device = deviceRepo.findById(deviceId);
    if (!device) throw notFound(`设备不存在：${deviceId}`);
    const n = limit === undefined ? 10 : v.requirePositiveInt(limit, 'limit');
    const nowTs = new Date().toISOString();
    return roundRepo.recentByDevice(deviceId, n).map((r) => ({
      ...r,
      overdue: r.status !== 'closed' && alertService.isOverdue(r.planned_due, nowTs),
    }));
  },

  /**
   * 按区域查询未关闭轮次，联动展示 overdue 预警标识。
   */
  openByArea(area) {
    const a = v.requireNonEmptyString(area, 'area');
    const nowTs = new Date().toISOString();
    return roundRepo.openByArea(a).map((r) => ({
      ...r,
      overdue: alertService.isOverdue(r.planned_due, nowTs),
    }));
  },
};
