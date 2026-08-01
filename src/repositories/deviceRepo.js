/** 设备台账数据访问 */
module.exports = function deviceRepo(db) {
  return {
    insert({ code, name, area, type, risk_level, remark }) {
      const r = db
        .prepare(
          `INSERT INTO devices (code, name, area, type, risk_level, remark)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(code, name, area, type, risk_level, remark);
      return this.findById(r.lastInsertRowid);
    },
    findById(id) {
      return db.prepare('SELECT * FROM devices WHERE id = ?').get(id);
    },
    findByCode(code) {
      return db.prepare('SELECT * FROM devices WHERE code = ?').get(code);
    },
    disable(id) {
      db.prepare(`UPDATE devices SET status = 'disabled' WHERE id = ?`).run(id);
      return this.findById(id);
    },
  };
};
