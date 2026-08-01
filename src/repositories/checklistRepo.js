/** 巡检清单数据访问。items 以 JSON 字符串原样存取，解析在服务层完成。 */
module.exports = function checklistRepo(db) {
  return {
    insert({ name, device_type, items, default_period_days, version }) {
      const r = db
        .prepare(
          `INSERT INTO checklists (name, device_type, items, default_period_days, version)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(name, device_type, JSON.stringify(items), default_period_days, version);
      return this.findById(r.lastInsertRowid);
    },
    findById(id) {
      return db.prepare('SELECT * FROM checklists WHERE id = ?').get(id);
    },
    maxVersionByName(name) {
      const row = db
        .prepare('SELECT MAX(version) AS v FROM checklists WHERE name = ?')
        .get(name);
      return row && row.v !== null ? row.v : 0;
    },
  };
};
