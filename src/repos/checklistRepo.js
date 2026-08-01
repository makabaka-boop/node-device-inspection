'use strict';

const { getDb } = require('../db');

const nowIso = () => new Date().toISOString();

/**
 * 将数据库行的 check_items（JSON 字符串）解析为数组返回。
 */
function hydrate(row) {
  if (!row) return row;
  return { ...row, check_items: JSON.parse(row.check_items) };
}

module.exports = {
  create(c) {
    const db = getDb();
    const info = db
      .prepare(
        `INSERT INTO checklists (name, device_type, check_items, default_cycle, version, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        c.name,
        c.device_type,
        JSON.stringify(c.check_items), // 以 JSON 数组入库
        c.default_cycle,
        c.version,
        nowIso()
      );
    return this.findById(Number(info.lastInsertRowid));
  },

  findById(id) {
    return hydrate(getDb().prepare('SELECT * FROM checklists WHERE id = ?').get(id));
  },

  /**
   * 取同名清单当前最大版本号，用于复制版本时 +1。
   */
  maxVersionByName(name) {
    const row = getDb()
      .prepare('SELECT MAX(version) AS v FROM checklists WHERE name = ?')
      .get(name);
    return row && row.v ? Number(row.v) : 0;
  },

  findByNameVersion(name, version) {
    return getDb()
      .prepare('SELECT * FROM checklists WHERE name = ? AND version = ?')
      .get(name, version);
  },
};
