'use strict';

const resultRepo = require('../repos/resultRepo');
const reviewRepo = require('../repos/reviewRepo');
const rectificationRepo = require('../repos/rectificationRepo');
const alertRepo = require('../repos/alertRepo');
const { RISK_LEVELS } = require('../config');
const v = require('../validators');

module.exports = {
  /**
   * 按风险等级筛选异常结果（fault）。
   */
  faultsByRiskLevel(riskLevel) {
    const level = v.requireIn(riskLevel, 'risk_level', RISK_LEVELS);
    return resultRepo.faultsByRiskLevel(level);
  },

  /**
   * 统计某区域待处理异常数量（fault 且无复核记录）。
   * 同时返回整改概览：待整改数量、超期数量、按风险等级分组。
   */
  pendingByArea(area) {
    const a = v.requireNonEmptyString(area, 'area');
    const nowTs = new Date().toISOString();

    const overviewRows = rectificationRepo.overviewByRisk(a);
    const byRisk = {};
    for (const level of RISK_LEVELS) byRisk[level] = 0;
    for (const row of overviewRows) {
      byRisk[row.risk_level] = row.total;
    }

    return {
      area: a,
      pending_fault_count: reviewRepo.pendingFaultCountByArea(a),
      pending_alert_count: alertRepo.pendingCountByArea(a),
      rectification: {
        pending_count: rectificationRepo.pendingCountByArea(a),
        overdue_count: rectificationRepo.overdueCountByArea(a, nowTs),
        by_risk_level: byRisk,
      },
    };
  },
};
