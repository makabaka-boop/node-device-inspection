'use strict';

const { getDb } = require('../db');
const { RECTIFICATION_OPEN_STATUS } = require('../config');

const nowIso = () => new Date().toISOString();

// 未办结状态占位符，用于 IN (...) 查询。
const OPEN_PLACEHOLDERS = RECTIFICATION_OPEN_STATUS.map(() => '?').join(', ');

module.exports = {
  create(r) {
    const db = getDb();
    const ts = nowIso();
    const info = db
      .prepare(
        `INSERT INTO rectifications
           (result_id, round_id, device_id, owner, requirement, planned_done_at, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        r.result_id,
        r.round_id,
        r.device_id,
        r.owner,
        r.requirement,
        r.planned_done_at ?? null,
        r.status,
        ts,
        ts
      );
    return this.findById(Number(info.lastInsertRowid));
  },

  findById(id) {
    return getDb().prepare('SELECT * FROM rectifications WHERE id = ?').get(id);
  },

  all() {
    return getDb().prepare('SELECT * FROM rectifications').all();
  },

  /**
   * 该结果下是否存在“有效”整改（非已取消）。用于避免重复创建。
   */
  activeByResult(resultId) {
    return getDb()
      .prepare("SELECT * FROM rectifications WHERE result_id = ? AND status != 'cancelled'")
      .get(resultId);
  },

  update(id, fields) {
    const db = getDb();
    db.prepare(
      `UPDATE rectifications
       SET status = ?, done_note = ?, done_at = ?, planned_done_at = ?, owner = ?, requirement = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      fields.status,
      fields.done_note ?? null,
      fields.done_at ?? null,
      fields.planned_done_at ?? null,
      fields.owner,
      fields.requirement,
      nowIso(),
      id
    );
    return this.findById(id);
  },

  /**
   * 某轮次的整改列表（连带设备信息）。
   */
  byRound(roundId) {
    return getDb()
      .prepare(
        `SELECT rec.*, d.code AS device_code, d.name AS device_name,
                d.area AS device_area, d.risk_level AS device_risk_level
         FROM rectifications rec
         JOIN devices d ON d.id = rec.device_id
         WHERE rec.round_id = ?
         ORDER BY rec.created_at DESC, rec.id DESC`
      )
      .all(roundId);
  },

  /**
   * 按区域 / 负责人 / 状态筛选整改记录（均为可选条件）。
   */
  search({ area, owner, status } = {}) {
    const where = [];
    const params = [];
    if (area) {
      where.push('d.area = ?');
      params.push(area);
    }
    if (owner) {
      where.push('rec.owner = ?');
      params.push(owner);
    }
    if (status) {
      where.push('rec.status = ?');
      params.push(status);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    return getDb()
      .prepare(
        `SELECT rec.*, d.code AS device_code, d.name AS device_name,
                d.area AS device_area, d.risk_level AS device_risk_level
         FROM rectifications rec
         JOIN devices d ON d.id = rec.device_id
         ${clause}
         ORDER BY rec.created_at DESC, rec.id DESC`
      )
      .all(...params);
  },

  /**
   * 某轮次是否存在未办结的 fault 整改（pending/processing）。
   */
  openFaultsByRound(roundId) {
    return getDb()
      .prepare(
        `SELECT rec.* FROM rectifications rec
         JOIN results res ON res.id = rec.result_id
         WHERE rec.round_id = ? AND res.result = 'fault'
           AND rec.status IN (${OPEN_PLACEHOLDERS})`
      )
      .all(roundId, ...RECTIFICATION_OPEN_STATUS);
  },

  /**
   * 某区域待整改数量（未办结）。
   */
  pendingCountByArea(area) {
    const row = getDb()
      .prepare(
        `SELECT COUNT(*) AS c FROM rectifications rec
         JOIN devices d ON d.id = rec.device_id
         WHERE d.area = ? AND rec.status IN (${OPEN_PLACEHOLDERS})`
      )
      .get(area, ...RECTIFICATION_OPEN_STATUS);
    return row.c;
  },

  /**
   * 某区域超期数量：未办结且计划完成时间已过。
   */
  overdueCountByArea(area, nowTs) {
    const row = getDb()
      .prepare(
        `SELECT COUNT(*) AS c FROM rectifications rec
         JOIN devices d ON d.id = rec.device_id
         WHERE d.area = ? AND rec.status IN (${OPEN_PLACEHOLDERS})
           AND rec.planned_done_at IS NOT NULL AND rec.planned_done_at < ?`
      )
      .get(area, ...RECTIFICATION_OPEN_STATUS, nowTs);
    return row.c;
  },

  /**
   * 某区域按风险等级分组的整改概览（各风险等级的整改总数）。
   */
  overviewByRisk(area) {
    return getDb()
      .prepare(
        `SELECT d.risk_level AS risk_level, COUNT(*) AS total
         FROM rectifications rec
         JOIN devices d ON d.id = rec.device_id
         WHERE d.area = ?
         GROUP BY d.risk_level`
      )
      .all(area);
  },
};
