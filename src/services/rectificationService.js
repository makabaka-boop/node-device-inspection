const { badRequest, notFound, conflict } = require('../utils/errors');
const v = require('../validators/validate');

/** 整改状态机：待处理 -> 处理中 -> 已完成；待处理/处理中可取消 */
const TRANSITIONS = {
  pending: ['processing', 'cancelled'],
  processing: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

module.exports = function rectificationService({ rectificationRepo, resultRepo, reviewRepo, roundRepo, alertRepo }) {
  function mustGet(id) {
    const rec = rectificationRepo.findById(id);
    if (!rec) throw notFound(`整改记录 ${id} 不存在`);
    return rec;
  }

  return {
    /** 创建整改：结果须为 fault/attention，且已有“需要整改”的复核结论 */
    create(body) {
      const resultId = v.requirePositiveInt(body.result_id, '结果 result_id');
      const result = resultRepo.findById(resultId);
      if (!result) throw notFound(`结果 ${resultId} 不存在`);
      if (!['fault', 'attention'].includes(result.result)) {
        throw badRequest(`结果 ${resultId} 为 ${result.result}，无需整改`);
      }
      const reviews = reviewRepo
        .byRound(result.round_id)
        .filter((rv) => rv.result_id === resultId);
      if (!reviews.some((rv) => rv.need_rectification)) {
        throw conflict(`结果 ${resultId} 尚无要求整改的复核结论，不能创建整改`);
      }
      if (rectificationRepo.activeByResult(resultId)) {
        throw conflict(`结果 ${resultId} 已存在整改记录，不能重复创建`);
      }
      const round = roundRepo.findById(result.round_id);
      if (round.status === 'closed') {
        throw conflict(`轮次 ${round.id} 已关闭，不能再创建整改`);
      }
      const rec = rectificationRepo.insert({
        result_id: resultId,
        round_id: result.round_id,
        device_id: round.device_id,
        assignee: v.requireString(body.assignee, '整改负责人 assignee'),
        requirement: v.requireString(body.requirement, '整改要求 requirement'),
        planned_finish_at: v.requireDateTime(body.planned_finish_at, '计划完成时间 planned_finish_at'),
      });
      // 沉淀整改催办提醒项
      alertRepo.insert({
        type: 'rectification',
        ref_id: rec.id,
        device_id: rec.device_id,
        owner: rec.assignee,
        due_at: rec.planned_finish_at,
      });
      return rec;
    },

    /** 更新整改状态：pending -> processing -> completed，或取消；完成时必须填写完成说明 */
    updateStatus(id, body) {
      const rec = mustGet(id);
      const to = v.requireEnum(body.status, '整改状态 status', v.RECTIFICATION_STATUS);
      if (!TRANSITIONS[rec.status].includes(to)) {
        throw conflict(`整改状态不允许从 ${rec.status} 流转到 ${to}`);
      }
      const finishNote = v.optionalString(body.finish_note, '完成说明 finish_note');
      if (to === 'completed' && finishNote === '') {
        throw badRequest('完成整改时必须填写完成说明 finish_note');
      }
      return rectificationRepo.updateStatus(rec.id, to, finishNote);
    },

    /** 查询某轮次的整改列表 */
    byRound(roundId) {
      if (!roundRepo.findById(roundId)) throw notFound(`轮次 ${roundId} 不存在`);
      return rectificationRepo.byRound(roundId);
    },

    /** 按区域 / 负责人 / 状态筛选，附带超期预警标识 */
    filter(query) {
      const rows = rectificationRepo.filter({
        area: query.area ? v.requireString(query.area, '区域 area') : undefined,
        assignee: query.assignee ? v.requireString(query.assignee, '负责人 assignee') : undefined,
        status: query.status
          ? v.requireEnum(query.status, '整改状态 status', v.RECTIFICATION_STATUS)
          : undefined,
      });
      const overdueIds = new Set(
        alertRepo.overdueRefIds('rectification', new Date().toISOString())
      );
      return rows.map((r) => ({ ...r, overdue: overdueIds.has(r.id) }));
    },
  };
};
