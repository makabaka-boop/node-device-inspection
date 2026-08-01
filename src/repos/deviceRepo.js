'use strict';

const { getDb } = require('../db');

const nowIso = () => new Date().toISOString();

module.exports = {
  create(d) {
    const db = getDb();
    const ts = nowIso();
    const info = db
      .prepare(
        `INSERT INTO devices (code, name, area, device_type, risk_level, enabled, maintain_note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        d.code,
        d.name,
        d.area,
        d.device_type,
        d.risk_level,
        d.enabled ? 1 : 0,
        d.maintain_note ?? null,
        ts,
        ts
      );
    return this.findById(Number(info.lastInsertRowid));
  },

  findById(id) {
    return getDb().prepare('SELECT * FROM devices WHERE id = ?').get(id);
  },

  findByCode(code) {
    return getDb().prepare('SELECT * FROM devices WHERE code = ?').get(code);
  },

  disable(id) {
    const db = getDb();
    db.prepare('UPDATE devices SET enabled = 0, updated_at = ? WHERE id = ?').run(nowIso(), id);
    return this.findById(id);
  },
};
