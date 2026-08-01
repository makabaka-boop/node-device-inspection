const { notFound, conflict } = require('../utils/errors');
const v = require('../validators/validate');

function parse(row) {
  return row ? { ...row, items: JSON.parse(row.items) } : row;
}

module.exports = function checklistService({ checklistRepo }) {
  return {
    createChecklist(body) {
      const data = {
        name: v.requireString(body.name, '清单名称 name'),
        device_type: v.requireString(body.device_type, '适用设备类型 device_type'),
        items: v.requireItemsArray(body.items),
        default_period_days: v.requirePositiveInt(
          body.default_period_days,
          '默认周期天数 default_period_days'
        ),
        version: body.version === undefined ? 1 : v.requirePositiveInt(body.version, '版本号 version'),
      };
      const existing = checklistRepo.maxVersionByName(data.name);
      if (data.version <= existing) {
        throw conflict(`清单「${data.name}」已存在版本 ${existing}，新版本号必须更大`);
      }
      return parse(checklistRepo.insert(data));
    },

    /** 复制清单版本：以指定清单为蓝本生成 version+1 的新版本，可在 body 中覆盖字段 */
    copyChecklist(id, body = {}) {
      const src = checklistRepo.findById(id);
      if (!src) throw notFound(`清单 ${id} 不存在`);
      const data = {
        name: src.name,
        device_type:
          body.device_type !== undefined
            ? v.requireString(body.device_type, '适用设备类型 device_type')
            : src.device_type,
        items: body.items !== undefined ? v.requireItemsArray(body.items) : JSON.parse(src.items),
        default_period_days:
          body.default_period_days !== undefined
            ? v.requirePositiveInt(body.default_period_days, '默认周期天数 default_period_days')
            : src.default_period_days,
        version: checklistRepo.maxVersionByName(src.name) + 1,
      };
      return parse(checklistRepo.insert(data));
    },

    getChecklist(id) {
      const row = checklistRepo.findById(id);
      if (!row) throw notFound(`清单 ${id} 不存在`);
      return parse(row);
    },
  };
};
