'use strict';

const { getDb } = require('../db');

const nowIso = () => new Date().toISOString();

module.exports = {
  /**
   * 批量写入某轮次的执行结果（调用方负责放入事务）。
   */
  insertMany(roundId, items) {
    const db = getDb();
    const stmt = db.prepare(
      'INSERT INTO results (round_id, item_name, result, remark, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    const ts = nowIso();
    for (const it of items) {
      stmt.run(roundId, it.item_name, it.result, it.remark ?? null, ts);
    }
  },

  byRound(roundId) {
    return getDb().prepare('SELECT * FROM results WHERE round_id = ?').all(roundId);
  },

  findById(id) {
    return getDb().prepare('SELECT * FROM results WHERE id = ?').get(id);
  },

  /**
   * 某轮次内所有 fault 结果。
   */
  faultsByRound(roundId) {
    return getDb()
      .prepare("SELECT * FROM results WHERE round_id = ? AND result = 'fault'")
      .all(roundId);
  },

  /**
   * 按风险等级筛选异常结果（result = fault），连带设备信息。
   */
  faultsByRiskLevel(riskLevel) {
    return getDb()
      .prepare(
        `SELECT res.*, d.code AS device_code, d.name AS device_name,
                d.area AS device_area, d.risk_level AS device_risk_level
         FROM results res
         JOIN rounds r ON r.id = res.round_id
         JOIN devices d ON d.id = r.device_id
         WHERE res.result = 'fault' AND d.risk_level = ?
         ORDER BY res.created_at DESC`
      )
      .all(riskLevel);
  },
};
