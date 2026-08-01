const { notFound, conflict } = require('../utils/errors');
const v = require('../validators/validate');

/** 提醒状态机：未读 -> 已读 -> 已处理；未读可直接标记已处理 */
const TRANSITIONS = {
  unread: ['read', 'handled'],
  read: ['handled'],
  handled: [],
};

/** 到期判定：due_at 已过且来源单据未办结（轮次未关闭 / 整改未完成未取消） */
function isOverdue(type, refStatus, dueAt, nowIso) {
  if (dueAt >= nowIso) return false;
  return type === 'round'
    ? refStatus !== 'closed'
    : !['completed', 'cancelled'].includes(refStatus);
}

module.exports = function alertService({ alertRepo }) {
  return {
    /** 按区域 / 设备 / 负责人 / 状态查询提醒，附带超期标识 */
    list(query) {
      const rows = alertRepo.filter({
        area: query.area ? v.requireString(query.area, '区域 area') : undefined,
        device_id: query.device_id
          ? v.requirePositiveInt(query.device_id, '设备 device_id')
          : undefined,
        owner: query.owner ? v.requireString(query.owner, '负责人 owner') : undefined,
        status: query.status
          ? v.requireEnum(query.status, '提醒状态 status', v.ALERT_STATUS)
          : undefined,
      });
      const nowIso = new Date().toISOString();
      return rows.map((r) => ({
        ...r,
        overdue: isOverdue(r.type, r.ref_status, r.due_at, nowIso),
      }));
    },

    /** 标记提醒状态：read（已读）或 handled（已处理） */
    mark(id, to) {
      const alert = alertRepo.findById(id);
      if (!alert) throw notFound(`提醒 ${id} 不存在`);
      if (!TRANSITIONS[alert.status].includes(to)) {
        throw conflict(`提醒状态不允许从 ${alert.status} 流转到 ${to}`);
      }
      return alertRepo.updateStatus(alert.id, to);
    },
  };
};
