/** 异常复核记录数据访问 */
module.exports = function reviewRepo(db) {
  return {
    insert({ round_id, result_id, reviewer, conclusion, need_rectification, note }) {
      const r = db
        .prepare(
          `INSERT INTO reviews (round_id, result_id, reviewer, conclusion, need_rectification, note)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(round_id, result_id, reviewer, conclusion, need_rectification ? 1 : 0, note);
      return db.prepare('SELECT * FROM reviews WHERE id = ?').get(r.lastInsertRowid);
    },
    byRound(roundId) {
      return db.prepare('SELECT * FROM reviews WHERE round_id = ?').all(roundId);
    },
  };
};
