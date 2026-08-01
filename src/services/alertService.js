'use strict';

const alertRepo = require('../repos/alertRepo');
const roundRepo = require('../repos/roundRepo');
const rectificationRepo = require('../repos/rectificationRepo');
const deviceRepo = require('../repos/deviceRepo');
const {
  ALERT_SOURCE,
  ALERT_STATUS,
  RECTIFICATION_OPEN_STATUS,
} = require('../config');
const { notFound } = require('../errors');
const { assertAlertTransit } = require('../stateMachine');
const v = require('../validators');

const STATUS_VALUES = Object.values(ALERT_STATUS);

/** 到期判定：due 存在且已过当前时间。 */
function isOverdue(dueAt, nowTs) {
  if (!dueAt) return false;
  const ts = Date.parse(dueAt);
  if (Number.isNaN(ts)) return false;
  return ts < Date.parse(nowTs);
}

const service = {
  isOverdue,

  /**
   * 同步某轮次的提醒：未关闭且已过 planned_due -> 沉淀；否则移除。
   * 返回该轮次当前是否处于超期预警。
   */
  syncRound(round, nowTs = new Date().toISOString()) {
    if (!round) return false;
    const active = round.status !== 'closed';
    if (active && isOverdue(round.planned_due, nowTs)) {
      const device = deviceRepo.findById(round.device_id);
      alertRepo.upsert({
        source_type: ALERT_SOURCE.ROUND,
        source_id: round.id,
        device_id: round.device_id,
        area: device ? device.area : null,
        owner: round.owner,
        due_at: round.planned_due,
        message: `巡检轮次 #${round.id} 已超期未关闭，请尽快处理`,
      });
      return true;
    }
    alertRepo.removeBySource(ALERT_SOURCE.ROUND, round.id);
    return false;
  },

  /**
   * 同步某整改的提醒：未办结且已过 planned_done_at -> 沉淀；否则移除。
   */
  syncRectification(rect, nowTs = new Date().toISOString()) {
    if (!rect) return false;
    const open = RECTIFICATION_OPEN_STATUS.includes(rect.status);
    if (open && isOverdue(rect.planned_done_at, nowTs)) {
      const device = deviceRepo.findById(rect.device_id);
      alertRepo.upsert({
        source_type: ALERT_SOURCE.RECTIFICATION,
        source_id: rect.id,
        device_id: rect.device_id,
        area: device ? device.area : null,
        owner: rect.owner,
        due_at: rect.planned_done_at,
        message: `整改 #${rect.id} 已超过计划完成时间，请尽快办结`,
      });
      return true;
    }
    alertRepo.removeBySource(ALERT_SOURCE.RECTIFICATION, rect.id);
    return false;
  },

  /**
   * 服务启动时的存量回填：扫描所有轮次与整改，重建提醒。
   */
  backfill() {
    const nowTs = new Date().toISOString();
    const rounds = roundRepo.all();
    for (const r of rounds) service.syncRound(r, nowTs);
    const rects = rectificationRepo.all();
    for (const rec of rects) service.syncRectification(rec, nowTs);
    return { rounds: rounds.length, rectifications: rects.length };
  },

  /**
   * 按区域 / 设备 / 负责人 / 状态查询提醒。
   */
  search(query = {}) {
    const filters = {};
    if (query.area !== undefined) filters.area = v.requireNonEmptyString(query.area, 'area');
    if (query.device_id !== undefined) {
      filters.deviceId = v.requirePositiveInt(query.device_id, 'device_id');
    }
    if (query.owner !== undefined) filters.owner = v.requireNonEmptyString(query.owner, 'owner');
    if (query.status !== undefined) {
      filters.status = v.requireIn(query.status, 'status', STATUS_VALUES);
    }
    return alertRepo.search(filters);
  },

  /**
   * 标记提醒状态（受控流转 unread -> read -> handled）。
   */
  mark(id, status) {
    const alert = alertRepo.findById(id);
    if (!alert) throw notFound(`提醒不存在：${id}`);
    const target = v.requireIn(status, 'status', STATUS_VALUES);
    if (target !== alert.status) {
      assertAlertTransit(alert.status, target);
    }
    return alertRepo.updateStatus(id, target);
  },
};

module.exports = service;
