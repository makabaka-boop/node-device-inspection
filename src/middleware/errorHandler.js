const { AppError } = require('../utils/errors');

/** 统一错误处理：AppError 按业务状态码返回，其余按 500 处理 */
// eslint-disable-next-line no-unused-vars
module.exports = function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { message: err.message } });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { message: '请求体不是合法 JSON' } });
  }
  console.error(err);
  return res.status(500).json({ error: { message: '服务器内部错误' } });
};
