'use strict';

/**
 * 全局配置。端口固定为 18102；SQLite 数据文件生成逻辑集中在这里。
 */
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');

module.exports = {
  PORT: process.env.PORT ? Number(process.env.PORT) : 18102,
  DATA_DIR,
  // 生产/开发使用磁盘文件；测试通过 DB_FILE=':memory:' 使用内存库。
  DB_FILE: process.env.DB_FILE || path.join(DATA_DIR, 'inspection.db'),

  // 轮次状态机：受控流转，禁止跳跃（例如 scheduled 不能直达 closed）。
  ROUND_STATUS: {
    SCHEDULED: 'scheduled',
    IN_PROGRESS: 'in_progress',
    SUBMITTED: 'submitted',
    CLOSED: 'closed',
  },
  ROUND_TRANSITIONS: {
    scheduled: ['in_progress'],
    in_progress: ['submitted'],
    submitted: ['closed'],
    closed: [],
  },

  // 执行结果的合法取值。
  RESULT_VALUES: ['normal', 'attention', 'fault', 'skipped'],

  // 设备风险等级。
  RISK_LEVELS: ['low', 'medium', 'high'],

  // 整改记录状态：待处理/处理中/已完成/已取消。
  RECTIFICATION_STATUS: {
    PENDING: 'pending',
    PROCESSING: 'processing',
    COMPLETED: 'completed',
    CANCELLED: 'cancelled',
  },
  // 整改状态机：pending/processing 可流转到彼此或终态；completed/cancelled 为终态。
  RECTIFICATION_TRANSITIONS: {
    pending: ['processing', 'completed', 'cancelled'],
    processing: ['completed', 'cancelled'],
    completed: [],
    cancelled: [],
  },
  // 未完成整改（未办结）的状态集合，用于关闭轮次与统计。
  RECTIFICATION_OPEN_STATUS: ['pending', 'processing'],

  // 超期预警提醒来源类型。
  ALERT_SOURCE: {
    ROUND: 'round',
    RECTIFICATION: 'rectification',
  },
  // 提醒状态：未读 -> 已读 -> 已处理；unread 可直接 handled，handled 为终态。
  ALERT_STATUS: {
    UNREAD: 'unread',
    READ: 'read',
    HANDLED: 'handled',
  },
  ALERT_TRANSITIONS: {
    unread: ['read', 'handled'],
    read: ['handled'],
    handled: [],
  },
  // 未办结（待办）提醒状态集合，用于待办计数。
  ALERT_OPEN_STATUS: ['unread', 'read'],
};
