const { badRequest, notFound, conflict } = require('../utils/errors');
const v = require('../validators/validate');
const { canTransition, TIME_FIELD } = require('./roundStateMachine');

module.exports = function roundService({ roundRepo, resultRepo, reviewRepo, rectificationRepo, alertRepo, deviceRepo, checklistRepo, db }) {
  function mustGetRound(id) {
    const round = roundRepo.findById(id);
    if (!round) throw notFound(`轮次 ${id} 不存在`);
    return round;
  }

  function transition(round, to) {
    if (!canTransition(round.status, to)) {
      throw conflict(`轮次状态不允许从 ${round.status} 流转到 ${to}`);
    }
    return roundRepo.updateStatus(round.id, to, TIME_FIELD[to]);
  }

  return {
    /** 为设备生成计划轮次 */
    createRound(deviceId, body) {
      const device = deviceRepo.findById(deviceId);
      if (!device) throw notFound(`设备 ${deviceId} 不存在`);
      if (device.status !== 'active') throw conflict(`设备 ${deviceId} 已停用，不能生成轮次`);

      const checklistId = v.requirePositiveInt(body.checklist_id, '清单 checklist_id');
      const checklist = checklistRepo.findById(checklistId);
      if (!checklist) throw notFound(`清单 ${checklistId} 不存在`);
      if (checklist.device_type !== device.type) {
        throw badRequest(
          `清单「${checklist.name}」适用于 ${checklist.device_type}，与设备类型 ${device.type} 不匹配`
        );
      }

      const plannedStart = v.requireDateTime(body.planned_start, '计划开始时间 planned_start');
      const plannedEnd = v.requireDateTime(body.planned_end, '计划截止时间 planned_end');
      if (plannedEnd < plannedStart) {
        throw badRequest('计划截止时间不能早于计划开始时间');
      }

      const owner = v.requireString(body.owner, '负责人 owner');
      const round = roundRepo.insert({
        checklist_id: checklistId,
        device_id: deviceId,
        planned_start: plannedStart,
        planned_end: plannedEnd,
        owner,
      });
      // 沉淀轮次超期提醒项
      alertRepo.insert({
        type: 'round',
        ref_id: round.id,
        device_id: deviceId,
        owner,
        due_at: plannedEnd,
      });
      return round;
    },

    /** 开始巡检：scheduled -> in_progress */
    startRound(id) {
      return transition(mustGetRound(id), 'in_progress');
    },

    /** 提交执行结果：校验检查项数量与取值，in_progress -> submitted */
    submitResults(id, body) {
      const round = mustGetRound(id);
      if (round.status !== 'in_progress') {
        throw conflict(`轮次当前状态为 ${round.status}，只有 in_progress 才能提交执行结果`);
      }
      const checklist = checklistRepo.findById(round.checklist_id);
      const items = JSON.parse(checklist.items);

      if (!Array.isArray(body.results) || body.results.length !== items.length) {
        throw badRequest(`检查项数量必须与清单一致（应为 ${items.length} 项）`);
      }
      const results = body.results.map((r, i) => ({
        result: v.requireEnum(r && r.result, `results[${i}].result`, v.RESULT_VALUES),
        note: v.optionalString(r && r.note, `results[${i}].note`),
      }));

      db.exec('BEGIN');
      try {
        resultRepo.insertMany(round.id, items, results);
        const updated = roundRepo.updateStatus(round.id, 'submitted', TIME_FIELD.submitted);
        db.exec('COMMIT');
        return { round: updated, results: resultRepo.byRound(round.id) };
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    /** 提交异常复核：仅允许对 submitted 轮次中的 fault/attention 结果复核 */
    submitReview(id, body) {
      const round = mustGetRound(id);
      if (round.status !== 'submitted') {
        throw conflict(`轮次当前状态为 ${round.status}，只有 submitted 才能提交异常复核`);
      }
      const resultId = v.requirePositiveInt(body.result_id, '结果 result_id');
      const result = resultRepo.findById(resultId);
      if (!result || result.round_id !== round.id) {
        throw badRequest(`结果 ${resultId} 不属于轮次 ${id}`);
      }
      if (!['fault', 'attention'].includes(result.result)) {
        throw badRequest(`结果 ${resultId} 为 ${result.result}，无需异常复核`);
      }
      return reviewRepo.insert({
        round_id: round.id,
        result_id: resultId,
        reviewer: v.requireString(body.reviewer, '复核人 reviewer'),
        conclusion: v.requireString(body.conclusion, '复核结论 conclusion'),
        need_rectification: body.need_rectification === true,
        note: v.optionalString(body.note, '处理说明 note'),
      });
    },

    /** 关闭轮次：submitted -> closed；所有 fault 必须已复核，要求整改的 fault 必须已建整改且无未完成整改 */
    closeRound(id) {
      const round = mustGetRound(id);
      const results = resultRepo.byRound(round.id);
      const reviews = reviewRepo.byRound(round.id);
      const rectifications = rectificationRepo.byRound(round.id);

      // 1. 要求整改（need_rectification）的 fault 结果必须已创建整改记录
      const rectifiedResultIds = new Set(rectifications.map((r) => r.result_id));
      const needRectFaultIds = new Set(
        reviews.filter((rv) => rv.need_rectification).map((rv) => rv.result_id)
      );
      const missingRect = results.filter(
        (r) => r.result === 'fault' && needRectFaultIds.has(r.id) && !rectifiedResultIds.has(r.id)
      );
      if (missingRect.length > 0) {
        throw conflict(
          `存在要求整改但未创建整改记录的 fault 结果，不允许关闭轮次（结果 id：${missingRect
            .map((r) => r.id)
            .join(', ')}）`
        );
      }

      // 2. 存在未完成的 fault 整改时不允许关闭
      const unfinishedRect = rectificationRepo.unfinishedFaultByRound(round.id);
      if (unfinishedRect.length > 0) {
        throw conflict(
          `存在未完成的 fault 整改，不允许关闭轮次（整改 id：${unfinishedRect
            .map((r) => r.id)
            .join(', ')}）`
        );
      }

      // 3. 所有 fault 结果必须已复核
      const unhandled = results.filter((r) => r.result === 'fault');
      if (unhandled.length > 0) {
        const reviewedIds = new Set(reviews.map((rv) => rv.result_id));
        const missing = unhandled.filter((r) => !reviewedIds.has(r.id));
        if (missing.length > 0) {
          throw conflict(
            `关闭轮次前必须处理所有 fault 结果，仍有 ${missing.length} 项未复核（结果 id：${missing
              .map((r) => r.id)
              .join(', ')}）`
          );
        }
      }
      return transition(round, 'closed');
    },

    /** 查询某设备最近 N 次巡检轮次（默认 10 次） */
    recentByDevice(deviceId, limit = 10) {
      if (!deviceRepo.findById(deviceId)) throw notFound(`设备 ${deviceId} 不存在`);
      const n = v.requirePositiveInt(limit, 'limit');
      return roundRepo.recentByDevice(deviceId, n);
    },

    /** 按区域查询未关闭轮次，附带超期预警标识 */
    openByArea(area) {
      const rows = roundRepo.openByArea(area ? v.requireString(area, '区域 area') : undefined);
      const overdueIds = new Set(alertRepo.overdueRefIds('round', new Date().toISOString()));
      return rows.map((r) => ({ ...r, overdue: overdueIds.has(r.id) }));
    },
  };
};
