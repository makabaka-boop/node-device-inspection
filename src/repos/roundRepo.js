'use strict';

const { getDb } = require('../db');

const nowIso = () => new Date().toISOString();

module.exports = {
  create(r) {
    const db = getDb();
    const ts = nowIso();
    const info = db
      .prepare(
        `INSERT INTO rounds (checklist_id, device_id, planned_start, planned_due, status, owner, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(r.checklist_id, r.device_id, r.planned_start, r.planned_due, r.status, r.owner, ts, ts);
    return this.findById(Number(info.lastInsertRowid));
  },

  findById(id) {
    return getDb().prepare('SELECT * FROM rounds WHERE id = ?').get(id);
  },

  all() {
    return getDb().prepare('SELECT * FROM rounds').all();
  },

  updateStatus(id, status) {
    const db = getDb();
    db.prepare('UPDATE rounds SET status = ?, updated_at = ? WHERE id = ?').run(
      status,
      nowIso(),
      id
    );
    return this.findById(id);
  },

  /**
   * 某设备最近 N 次巡检轮次（按创建时间倒序）。
   */
  recentByDevice(deviceId, limit) {
    return getDb()
      .prepare('SELECT * FROM rounds WHERE device_id = ? ORDER BY created_at DESC, id DESC LIMIT ?')
      .all(deviceId, limit);
  },

  /**
   * 按区域查询未关闭轮次（status != closed）。
   */
  openByArea(area) {
    return getDb()
      .prepare(
        `SELECT r.*, d.code AS device_code, d.name AS device_name, d.area AS device_area
         FROM rounds r
         JOIN devices d ON d.id = r.device_id
         WHERE d.area = ? AND r.status != 'closed'
         ORDER BY r.planned_due ASC`
      )
      .all(area);
  },
};
