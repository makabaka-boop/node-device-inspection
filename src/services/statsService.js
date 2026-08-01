const v = require('../validators/validate');

module.exports = function statsService({ resultRepo, rectificationRepo, alertRepo }) {
  return {
    /** 按风险等级筛选异常结果（attention / fault） */
    abnormalByRisk(riskLevel) {
      return resultRepo.abnormalByRisk(
        riskLevel ? v.requireEnum(riskLevel, '风险等级 risk_level', v.RISK_LEVELS) : undefined
      );
    },
    /** 统计某区域待处理异常数量（fault 且未复核），附带待办提醒数量 */
    pendingFaultCount(area) {
      const a = v.requireString(area, '区域 area');
      return {
        area: a,
        pending_fault_count: resultRepo.pendingFaultCountByArea(a),
        pending_alert_count: alertRepo.pendingCountByArea(a),
      };
    },
    /** 区域整改概览：待整改数量、超期数量、按风险等级分组，附带待办提醒数量 */
    rectificationOverview(area) {
      const a = v.requireString(area, '区域 area');
      return {
        area: a,
        ...rectificationRepo.statsByArea(a, new Date().toISOString()),
        pending_alert_count: alertRepo.pendingCountByArea(a),
      };
    },
  };
};
