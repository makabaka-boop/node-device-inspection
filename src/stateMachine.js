'use strict';

/**
 * 轮次状态机：集中管理受控流转规则。
 * 只允许 scheduled -> in_progress -> submitted -> closed 的相邻流转，
 * 禁止跳跃（例如 scheduled 直达 closed）。
 */
const { ROUND_TRANSITIONS, RECTIFICATION_TRANSITIONS, ALERT_TRANSITIONS } = require('./config');
const { conflict } = require('./errors');

function canTransit(from, to) {
  const allowed = ROUND_TRANSITIONS[from] || [];
  return allowed.includes(to);
}

function assertTransit(from, to) {
  if (!canTransit(from, to)) {
    throw conflict(`轮次状态不能从 ${from} 流转到 ${to}`);
  }
}

function assertRectTransit(from, to) {
  const allowed = RECTIFICATION_TRANSITIONS[from] || [];
  if (!allowed.includes(to)) {
    throw conflict(`整改状态不能从 ${from} 流转到 ${to}`);
  }
}

function assertAlertTransit(from, to) {
  const allowed = ALERT_TRANSITIONS[from] || [];
  if (!allowed.includes(to)) {
    throw conflict(`提醒状态不能从 ${from} 流转到 ${to}`);
  }
}

module.exports = { canTransit, assertTransit, assertRectTransit, assertAlertTransit };
