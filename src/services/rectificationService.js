'use strict';

const rectificationRepo = require('../repos/rectificationRepo');
const resultRepo = require('../repos/resultRepo');
const reviewRepo = require('../repos/reviewRepo');
const roundRepo = require('../repos/roundRepo');
const alertService = require('./alertService');
const { RECTIFICATION_STATUS, RECTIFICATION_OPEN_STATUS } = require('../config');
const { badRequest, notFound, conflict } = require('../errors');
const { assertRectTransit } = require('../stateMachine');
const v = require('../validators');

const STATUS_VALUES = Object.values(RECTIFICATION_STATUS);

module.exports = {
  /**
   * 创建整改记录。
   * 前置条件：
   *  - 目标结果存在且为 fault 或 attention；
   *  - 该结果已有“需要整改”的复核结论（need_rectification = 1）；
   *  - 所在轮次未关闭；
   *  - 该结果尚无有效整改（避免重复创建）。
   */
  create(body) {
    const resultId = v.requirePositiveInt(body.result_id, 'result_id');
    const owner = v.requireNonEmptyString(body.owner, 'owner');
    const requirement = v.requireNonEmptyString(body.requirement, 'requirement');

    const result = resultRepo.findById(resultId);
    if (!result) throw notFound(`执行结果不存在：${resultId}`);
    if (result.result !== 'fault' && result.result !== 'attention') {
      throw badRequest('仅允许对 fault 或 attention 结果创建整改');
    }
    if (!reviewRepo.needsRectification(resultId)) {
      throw badRequest('该结果缺少“需要整改”的复核结论，无法创建整改');
    }

    const round = roundRepo.findById(result.round_id);
    if (!round) throw notFound(`巡检轮次不存在：${result.round_id}`);
    if (round.status === 'closed') {
      throw conflict('轮次已关闭，不能创建整改');
    }

    if (rectificationRepo.activeByResult(resultId)) {
      throw conflict('该异常结果已存在有效整改记录，不能重复创建');
    }

    let plannedDoneAt;
    if (body.planned_done_at !== undefined) {
      plannedDoneAt = v.requireIsoTimestamp(body.planned_done_at, 'planned_done_at');
    }

    const created = rectificationRepo.create({
      result_id: resultId,
      round_id: round.id,
      device_id: round.device_id,
      owner,
      requirement,
      planned_done_at: plannedDoneAt,
      status: RECTIFICATION_STATUS.PENDING,
    });
    // 联动沉淀/消除超期提醒（如计划完成时间已过则立即预警）。
    alertService.syncRectification(created);
    return created;
  },

  /**
   * 更新整改状态（受控流转）。流转到 completed 时记录完成时间。
   * 也允许在流转的同时更新负责人 / 要求 / 计划完成时间。
   */
  updateStatus(id, body) {
    const rect = rectificationRepo.findById(id);
    if (!rect) throw notFound(`整改记录不存在：${id}`);

    const target = v.requireIn(body.status, 'status', STATUS_VALUES);
    if (target !== rect.status) {
      assertRectTransit(rect.status, target);
    }

    const isCompleting = target === RECTIFICATION_STATUS.COMPLETED;
    let doneAt = rect.done_at;
    let doneNote = rect.done_note;
    if (isCompleting) {
      doneNote = v.requireNonEmptyString(body.done_note, 'done_note');
      doneAt =
        body.done_at !== undefined
          ? v.requireIsoTimestamp(body.done_at, 'done_at')
          : new Date().toISOString();
    }

    let plannedDoneAt = rect.planned_done_at;
    if (body.planned_done_at !== undefined) {
      plannedDoneAt = v.requireIsoTimestamp(body.planned_done_at, 'planned_done_at');
    }

    const updated = rectificationRepo.update(id, {
      status: target,
      done_note: doneNote,
      done_at: doneAt,
      planned_done_at: plannedDoneAt,
      owner: body.owner ? v.requireNonEmptyString(body.owner, 'owner') : rect.owner,
      requirement: body.requirement
        ? v.requireNonEmptyString(body.requirement, 'requirement')
        : rect.requirement,
    });
    // 状态/计划时间变化后联动更新提醒（办结则消除，仍未办结且超期则刷新）。
    alertService.syncRectification(updated);
    return updated;
  },

  /**
   * 某轮次整改列表，联动展示 overdue 预警标识。
   */
  listByRound(roundId) {
    const round = roundRepo.findById(roundId);
    if (!round) throw notFound(`巡检轮次不存在：${roundId}`);
    return withOverdue(rectificationRepo.byRound(roundId));
  },

  /**
   * 按区域 / 负责人 / 状态筛选整改记录，联动展示 overdue 预警标识。
   */
  search(query = {}) {
    const filters = {};
    if (query.area !== undefined) filters.area = v.requireNonEmptyString(query.area, 'area');
    if (query.owner !== undefined) filters.owner = v.requireNonEmptyString(query.owner, 'owner');
    if (query.status !== undefined) {
      filters.status = v.requireIn(query.status, 'status', STATUS_VALUES);
    }
    return withOverdue(rectificationRepo.search(filters));
  },
};

/** 为整改记录附加 overdue 标识：未办结且计划完成时间已过。 */
function withOverdue(rows) {
  const nowTs = new Date().toISOString();
  return rows.map((r) => ({
    ...r,
    overdue:
      RECTIFICATION_OPEN_STATUS.includes(r.status) &&
      alertService.isOverdue(r.planned_done_at, nowTs),
  }));
}
