'use strict';

/**
 * 将 service 返回值包装为统一响应，并把同步抛出的 AppError 交给 next。
 */
function handle(fn, status = 200) {
  return (req, res, next) => {
    try {
      const data = fn(req);
      res.status(status).json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  };
}

module.exports = { handle };
