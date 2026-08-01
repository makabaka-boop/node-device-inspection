'use strict';

/**
 * 基础输入校验工具。所有校验失败均抛出 400 AppError。
 */
const { badRequest } = require('./errors');

function requireNonEmptyString(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw badRequest(`${field} 不能为空`);
  }
  return value.trim();
}

function requirePositiveInt(value, field) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw badRequest(`${field} 必须为正整数`);
  }
  return n;
}

function requireIn(value, field, allowed) {
  if (!allowed.includes(value)) {
    throw badRequest(`${field} 取值非法，仅允许：${allowed.join(', ')}`);
  }
  return value;
}

function requireArray(value, field, { minLength = 1 } = {}) {
  if (!Array.isArray(value)) {
    throw badRequest(`${field} 必须是数组`);
  }
  if (value.length < minLength) {
    throw badRequest(`${field} 至少需要 ${minLength} 项`);
  }
  return value;
}

/**
 * 校验时间字段可被解析，返回时间戳（epoch ms）。
 */
function requireTimestamp(value, field) {
  requireNonEmptyString(value, field);
  const ts = Date.parse(value);
  if (Number.isNaN(ts)) {
    throw badRequest(`${field} 不是合法的时间格式`);
  }
  return ts;
}

/**
 * 校验并把时间字段规范化为 ISO-8601 UTC 字符串（形如 2026-08-05T10:00:00.000Z）。
 * 统一格式后，字符串比较等价于时间先后比较，避免时区/格式差异导致误判。
 */
function requireIsoTimestamp(value, field) {
  const ts = requireTimestamp(value, field);
  return new Date(ts).toISOString();
}

/**
 * 宽松布尔解析：正确处理字符串 "false"/"0"/"" 与数字 0。
 * 直接用 Boolean("false") 会误判为 true，故单独处理。
 */
function parseBool(value, defaultValue = false) {
  if (value === undefined || value === null) return defaultValue;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (['false', '0', 'no', 'off', ''].includes(v)) return false;
    if (['true', '1', 'yes', 'on'].includes(v)) return true;
  }
  return Boolean(value);
}

/**
 * 校验截止时间不早于开始时间。
 */
function requireDueNotBeforeStart(start, due) {
  const startTs = requireTimestamp(start, 'planned_start');
  const dueTs = requireTimestamp(due, 'planned_due');
  if (dueTs < startTs) {
    throw badRequest('planned_due 不能早于 planned_start');
  }
}

module.exports = {
  requireNonEmptyString,
  requirePositiveInt,
  requireIn,
  requireArray,
  requireTimestamp,
  requireIsoTimestamp,
  parseBool,
  requireDueNotBeforeStart,
};
