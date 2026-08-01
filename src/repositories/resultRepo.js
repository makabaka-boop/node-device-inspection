/** 执行结果与异常复核数据访问 */
module.exports = function resultRepo(db) {
  return {
    insertMany(roundId, items, results) {
      const stmt = db.prepare(
        `INSERT INTO results (round_id, item_index, item_name, result, note)
         VALUES (?, ?, ?, ?, ?)`
      );
      results.forEach((r, i) => {
        stmt.run(roundId, i, items[i], r.result, r.note || '');
      });
    },
    byRound(roundId) {
      return db
        .prepare('SELECT * FROM results WHERE round_id = ? ORDER BY item_index')
        .all(roundId);
    },
    findById(id) {
      return db.prepare('SELECT * FROM results WHERE id = ?').get(id);
    },
    /** 异常结果（attention / fault），可按设备风险等级过滤 */
    abnormalByRisk(riskLevel) {
      const sql = `
        SELECT rs.*, d.code AS device_code, d.name AS device_name, d.area, d.risk_level,
               r.status AS round_status,
               EXISTS (SELECT 1 FROM reviews v WHERE v.result_id = rs.id) AS reviewed
        FROM results rs
        JOIN rounds r ON r.id = rs.round_id
        JOIN devices d ON d.id = r.device_id
        WHERE rs.result IN ('attention','fault') ${riskLevel ? 'AND d.risk_level = ?' : ''}
        ORDER BY rs.id DESC`;
      return riskLevel ? db.prepare(sql).all(riskLevel) : db.prepare(sql).all();
    },
    /** 某区域待处理异常数量：fault 且尚无复核记录 */
    pendingFaultCountByArea(area) {
      const row = db
        .prepare(
          `SELECT COUNT(*) AS count
           FROM results rs
           JOIN rounds r ON r.id = rs.round_id
           JOIN devices d ON d.id = r.device_id
           WHERE d.area = ? AND rs.result = 'fault'
             AND NOT EXISTS (SELECT 1 FROM reviews v WHERE v.result_id = rs.id)`
        )
        .get(area);
      return row.count;
    },
  };
};
