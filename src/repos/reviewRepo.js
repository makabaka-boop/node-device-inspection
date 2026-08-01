'use strict';

const { getDb } = require('../db');

const nowIso = () => new Date().toISOString();

module.exports = {
  create(rv) {
    const db = getDb();
    const info = db
      .prepare(
        `INSERT INTO reviews (result_id, reviewer, conclusion, handle_note, need_rectification, reviewed_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        rv.result_id,
        rv.reviewer,
        rv.conclusion,
        rv.handle_note ?? null,
        rv.need_rectification ? 1 : 0,
        rv.reviewed_at || nowIso()
      );
    return this.findById(Number(info.lastInsertRowid));
  },

  findById(id) {
    return getDb().prepare('SELECT * FROM reviews WHERE id = ?').get(id);
  },

  byResult(resultId) {
    return getDb().prepare('SELECT * FROM reviews WHERE result_id = ?').all(resultId);
  },

  hasReview(resultId) {
    const row = getDb()
      .prepare('SELECT COUNT(*) AS c FROM reviews WHERE result_id = ?')
      .get(resultId);
    return row.c > 0;
  },

  /**
   * 该结果是否存在“需要整改”的复核结论。
   */
  needsRectification(resultId) {
    const row = getDb()
      .prepare(
        'SELECT COUNT(*) AS c FROM reviews WHERE result_id = ? AND need_rectification = 1'
      )
      .get(resultId);
    return row.c > 0;
  },

  /**
   * 统计某区域待处理异常数量：result = fault 且无复核记录。
   */
  pendingFaultCountByArea(area) {
    const row = getDb()
      .prepare(
        `SELECT COUNT(*) AS c
         FROM results res
         JOIN rounds r ON r.id = res.round_id
         JOIN devices d ON d.id = r.device_id
         WHERE d.area = ? AND res.result = 'fault'
           AND NOT EXISTS (SELECT 1 FROM reviews rv WHERE rv.result_id = res.id)`
      )
      .get(area);
    return row.c;
  },
};
