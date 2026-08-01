/** 超期预警 / 催办提醒数据访问 */
module.exports = function alertRepo(db) {
  return {
    /** 沉淀提醒项（同一来源唯一，重复创建自动忽略） */
    insert({ type, ref_id, device_id, owner, due_at }) {
      db.prepare(
        `INSERT OR IGNORE INTO alerts (type, ref_id, device_id, owner, due_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(type, ref_id, device_id, owner, due_at);
    },
    /** 为存量轮次与整改记录回填提醒（幂等，服务启动时执行一次） */
    backfill() {
      db.exec(`
        INSERT OR IGNORE INTO alerts (type, ref_id, device_id, owner, due_at)
        SELECT 'round', id, device_id, owner, planned_end FROM rounds;
        INSERT OR IGNORE INTO alerts (type, ref_id, device_id, owner, due_at)
        SELECT 'rectification', id, device_id, assignee, planned_finish_at FROM rectifications;
      `);
    },
    findById(id) {
      return db.prepare('SELECT * FROM alerts WHERE id = ?').get(id);
    },
    updateStatus(id, status) {
      db.prepare('UPDATE alerts SET status = ? WHERE id = ?').run(status, id);
      return this.findById(id);
    },
    /** 按区域 / 设备 / 负责人 / 状态筛选，联表带出设备信息与来源单据状态 */
    filter({ area, device_id, owner, status }) {
      const conds = [];
      const params = [];
      if (area) { conds.push('d.area = ?'); params.push(area); }
      if (device_id) { conds.push('a.device_id = ?'); params.push(device_id); }
      if (owner) { conds.push('a.owner = ?'); params.push(owner); }
      if (status) { conds.push('a.status = ?'); params.push(status); }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      return db
        .prepare(
          `SELECT a.*, d.code AS device_code, d.name AS device_name, d.area, d.risk_level,
                  CASE a.type
                    WHEN 'round' THEN (SELECT status FROM rounds WHERE id = a.ref_id)
                    ELSE (SELECT status FROM rectifications WHERE id = a.ref_id)
                  END AS ref_status
           FROM alerts a JOIN devices d ON d.id = a.device_id
           ${where}
           ORDER BY a.due_at, a.id`
        )
        .all(...params);
    },
    /** 某类来源中已超期且未办结的 ref_id 列表（到期判定，随来源状态联动） */
    overdueRefIds(type, nowIso) {
      const sql =
        type === 'round'
          ? `SELECT a.ref_id FROM alerts a JOIN rounds r ON r.id = a.ref_id
             WHERE a.type = 'round' AND a.due_at < ? AND r.status != 'closed'`
          : `SELECT a.ref_id FROM alerts a JOIN rectifications rec ON rec.id = a.ref_id
             WHERE a.type = 'rectification' AND a.due_at < ?
               AND rec.status NOT IN ('completed','cancelled')`;
      return db.prepare(sql).all(nowIso).map((r) => r.ref_id);
    },
    /** 某区域待办提醒数量（未标记为已处理） */
    pendingCountByArea(area) {
      return db
        .prepare(
          `SELECT COUNT(*) AS c FROM alerts a JOIN devices d ON d.id = a.device_id
           WHERE d.area = ? AND a.status != 'handled'`
        )
        .get(area).c;
    },
  };
};
