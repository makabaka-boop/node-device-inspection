const { badRequest } = require('../utils/errors');

const RESULT_VALUES = ['normal', 'attention', 'fault', 'skipped'];
const RISK_LEVELS = ['low', 'medium', 'high'];
/** 整改状态：待处理 / 处理中 / 已完成 / 已取消 */
const RECTIFICATION_STATUS = ['pending', 'processing', 'completed', 'cancelled'];
/** 提醒状态：未读 / 已读 / 已处理 */
const ALERT_STATUS = ['unread', 'read', 'handled'];

function requireString(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw badRequest(`${field} 不能为空`);
  }
  return value.trim();
}

function optionalString(value, field) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw badRequest(`${field} 必须是字符串`);
  return value.trim();
}

function requireEnum(value, field, allowed) {
  if (!allowed.includes(value)) {
    throw badRequest(`${field} 必须是 ${allowed.join(' / ')} 之一`);
  }
  return value;
}

function requirePositiveInt(value, field) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw badRequest(`${field} 必须是正整数`);
  return n;
}

function requireDateTime(value, field) {
  requireString(value, field);
  const t = Date.parse(value);
  if (Number.isNaN(t)) throw badRequest(`${field} 不是合法时间`);
  return new Date(t).toISOString();
}

function requireItemsArray(value, field = 'items') {
  if (!Array.isArray(value) || value.length === 0) {
    throw badRequest(`${field} 必须是非空 JSON 数组`);
  }
  return value.map((item, i) => {
    if (typeof item !== 'string' || item.trim() === '') {
      throw badRequest(`${field}[${i}] 必须是非空字符串`);
    }
    return item.trim();
  });
}

module.exports = {
  RESULT_VALUES,
  RISK_LEVELS,
  RECTIFICATION_STATUS,
  ALERT_STATUS,
  requireString,
  optionalString,
  requireEnum,
  requirePositiveInt,
  requireDateTime,
  requireItemsArray,
};
