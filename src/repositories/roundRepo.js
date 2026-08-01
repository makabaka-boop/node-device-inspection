/** 计划轮次数据访问 */
module.exports = function roundRepo(db) {
  return {
    insert({ checklist_id, device_id, planned_start, planned_end, owner }) {
      const r = db
        .prepare(
          `INSERT INTO rounds (checklist_id, device_id, planned_start, planned_end, owner)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(checklist_id, device_id, planned_start, planned_end, owner);
      return this.findById(r.lastInsertRowid);
    },
    findById(id) {
      return db.prepare('SELECT * FROM rounds WHERE id = ?').get(id);
    },
    /** 更新状态并写入对应时间戳字段（started_at / submitted_at / closed_at） */
    updateStatus(id, status, timeField) {
      const sets = timeField ? `, ${timeField} = datetime('now')` : '';
      db.prepare(`UPDATE rounds SET status = ?${sets} WHERE id = ?`).run(status, id);
      return this.findById(id);
    },
    recentByDevice(deviceId, limit = 10) {
      return db
        .prepare(
          `SELECT * FROM rounds WHERE device_id = ?
           ORDER BY created_at DESC, id DESC LIMIT ?`
        )
        .all(deviceId, limit);
    },
    /** 未关闭轮次（status != closed），可按区域过滤，联表带出设备信息 */
    openByArea(area) {
      const sql = `
        SELECT r.*, d.code AS device_code, d.name AS device_name, d.area, d.risk_level
        FROM rounds r JOIN devices d ON d.id = r.device_id
        WHERE r.status != 'closed' ${area ? 'AND d.area = ?' : ''}
        ORDER BY r.created_at DESC, r.id DESC`;
      return area ? db.prepare(sql).all(area) : db.prepare(sql).all();
    },
  };
};
