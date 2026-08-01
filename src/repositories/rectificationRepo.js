/** 异常整改记录数据访问 */
module.exports = function rectificationRepo(db) {
  return {
    insert({ result_id, round_id, device_id, assignee, requirement, planned_finish_at }) {
      const r = db
        .prepare(
          `INSERT INTO rectifications
             (result_id, round_id, device_id, assignee, requirement, planned_finish_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(result_id, round_id, device_id, assignee, requirement, planned_finish_at);
      return this.findById(r.lastInsertRowid);
    },
    findById(id) {
      return db.prepare('SELECT * FROM rectifications WHERE id = ?').get(id);
    },
    updateStatus(id, status, finishNote) {
      const completed = status === 'completed';
      db.prepare(
        `UPDATE rectifications
         SET status = ?, finish_note = ?, finished_at = ${completed ? "datetime('now')" : 'NULL'}
         WHERE id = ?`
      ).run(status, finishNote, id);
      return this.findById(id);
    },
    byRound(roundId) {
      return db
        .prepare(
          `SELECT rec.*, d.code AS device_code, d.name AS device_name, d.area, d.risk_level
           FROM rectifications rec
           JOIN devices d ON d.id = rec.device_id
           WHERE rec.round_id = ?
           ORDER BY rec.id`
        )
        .all(roundId);
    },
    /** 某结果是否已有有效（未取消）的整改记录 */
    activeByResult(resultId) {
      return db
        .prepare(
          `SELECT * FROM rectifications
           WHERE result_id = ? AND status != 'cancelled'`
        )
        .get(resultId);
    },
    /** 某轮次中 fault 结果的未完成整改（关闭轮次校验用） */
    unfinishedFaultByRound(roundId) {
      return db
        .prepare(
          `SELECT rec.* FROM rectifications rec
           JOIN results rs ON rs.id = rec.result_id
           WHERE rec.round_id = ? AND rs.result = 'fault'
             AND rec.status IN ('pending','processing')`
        )
        .all(roundId);
    },
    /** 按区域 / 负责人 / 状态筛选，联表带出设备信息 */
    filter({ area, assignee, status }) {
      const conds = [];
      const params = [];
      if (area) { conds.push('d.area = ?'); params.push(area); }
      if (assignee) { conds.push('rec.assignee = ?'); params.push(assignee); }
      if (status) { conds.push('rec.status = ?'); params.push(status); }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      return db
        .prepare(
          `SELECT rec.*, d.code AS device_code, d.name AS device_name, d.area, d.risk_level
           FROM rectifications rec
           JOIN devices d ON d.id = rec.device_id
           ${where}
           ORDER BY rec.id DESC`
        )
        .all(...params);
    },
    /** 区域整改统计：待整改数量、超期数量、按风险等级分组概览 */
    statsByArea(area, nowIso) {
      const base = `
        FROM rectifications rec JOIN devices d ON d.id = rec.device_id
        WHERE d.area = ?`;
      const pending = db
        .prepare(`SELECT COUNT(*) AS c ${base} AND rec.status IN ('pending','processing')`)
        .get(area).c;
      const overdue = db
        .prepare(
          `SELECT COUNT(*) AS c ${base}
           AND rec.status IN ('pending','processing') AND rec.planned_finish_at < ?`
        )
        .get(area, nowIso).c;
      const byRisk = db
        .prepare(
          `SELECT d.risk_level,
                  COUNT(*) AS total,
                  SUM(CASE WHEN rec.status IN ('pending','processing') THEN 1 ELSE 0 END) AS unfinished,
                  SUM(CASE WHEN rec.status IN ('pending','processing')
                            AND rec.planned_finish_at < ? THEN 1 ELSE 0 END) AS overdue
           ${base}
           GROUP BY d.risk_level
           ORDER BY d.risk_level`
        )
        .all(nowIso, area);
      return { pending_count: pending, overdue_count: overdue, by_risk_level: byRisk };
    },
  };
};
