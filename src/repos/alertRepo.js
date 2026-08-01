'use strict';

const { getDb } = require('../db');
const { ALERT_OPEN_STATUS } = require('../config');

const nowIso = () => new Date().toISOString();
const OPEN_PLACEHOLDERS = ALERT_OPEN_STATUS.map(() => '?').join(', ');

module.exports = {
  findBySource(sourceType, sourceId) {
    return getDb()
      .prepare('SELECT * FROM alerts WHERE source_type = ? AND source_id = ?')
      .get(sourceType, sourceId);
  },

  findById(id) {
    return getDb().prepare('SELECT * FROM alerts WHERE id = ?').get(id);
  },

  /**
   * 幂等沉淀：同一来源单据存在则刷新到期/关联信息（保留人工状态），否则新建。
   */
  upsert(a) {
    const db = getDb();
    const existing = this.findBySource(a.source_type, a.source_id);
    const ts = nowIso();
    if (existing) {
      db.prepare(
        `UPDATE alerts SET device_id = ?, area = ?, owner = ?, due_at = ?, message = ?, updated_at = ?
         WHERE id = ?`
      ).run(a.device_id ?? null, a.area ?? null, a.owner ?? null, a.due_at, a.message, ts, existing.id);
      return this.findById(existing.id);
    }
    const info = db
      .prepare(
        `INSERT INTO alerts (source_type, source_id, device_id, area, owner, due_at, message, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        a.source_type,
        a.source_id,
        a.device_id ?? null,
        a.area ?? null,
        a.owner ?? null,
        a.due_at,
        a.message,
        a.status || 'unread',
        ts,
        ts
      );
    return this.findById(Number(info.lastInsertRowid));
  },

  updateStatus(id, status) {
    getDb()
      .prepare('UPDATE alerts SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, nowIso(), id);
    return this.findById(id);
  },

  /**
   * 来源单据办结后移除对应提醒，避免状态腐化。
   */
  removeBySource(sourceType, sourceId) {
    getDb()
      .prepare('DELETE FROM alerts WHERE source_type = ? AND source_id = ?')
      .run(sourceType, sourceId);
  },

  /**
   * 按区域 / 设备 / 负责人 / 状态筛选（均可选）。
   */
  search({ area, deviceId, owner, status } = {}) {
    const where = [];
    const params = [];
    if (area) {
      where.push('area = ?');
      params.push(area);
    }
    if (deviceId) {
      where.push('device_id = ?');
      params.push(deviceId);
    }
    if (owner) {
      where.push('owner = ?');
      params.push(owner);
    }
    if (status) {
      where.push('status = ?');
      params.push(status);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    return getDb()
      .prepare(`SELECT * FROM alerts ${clause} ORDER BY due_at ASC, id ASC`)
      .all(...params);
  },

  /**
   * 某区域待办（未处理）提醒数量。
   */
  pendingCountByArea(area) {
    const row = getDb()
      .prepare(
        `SELECT COUNT(*) AS c FROM alerts WHERE area = ? AND status IN (${OPEN_PLACEHOLDERS})`
      )
      .get(area, ...ALERT_OPEN_STATUS);
    return row.c;
  },
};
