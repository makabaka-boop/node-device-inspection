'use strict';

/**
 * 领域错误：携带 HTTP 状态码，供统一错误处理中间件识别。
 */
class AppError extends Error {
  constructor(status, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.details = details;
  }
}

const badRequest = (msg, details) => new AppError(400, msg, details);
const notFound = (msg) => new AppError(404, msg);
const conflict = (msg, details) => new AppError(409, msg, details);

module.exports = { AppError, badRequest, notFound, conflict };
