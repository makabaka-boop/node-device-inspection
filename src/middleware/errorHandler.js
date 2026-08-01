'use strict';

const { AppError } = require('../errors');

/**
 * 统一错误处理中间件。区分领域错误（AppError）与未预期错误。
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    return res.status(err.status).json({
      ok: false,
      error: { message: err.message, details: err.details },
    });
  }

  // JSON 解析错误
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ ok: false, error: { message: '请求体不是合法 JSON' } });
  }

  // eslint-disable-next-line no-console
  console.error('[UNEXPECTED ERROR]', err);
  return res.status(500).json({ ok: false, error: { message: '服务器内部错误' } });
}

function notFoundHandler(req, res) {
  res.status(404).json({ ok: false, error: { message: `未找到路由：${req.method} ${req.path}` } });
}

module.exports = { errorHandler, notFoundHandler };
