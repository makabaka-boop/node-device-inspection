const { badRequest, notFound, conflict } = require('../utils/errors');
const v = require('../validators/validate');

module.exports = function deviceService({ deviceRepo }) {
  return {
    createDevice(body) {
      const data = {
        code: v.requireString(body.code, '设备编码 code'),
        name: v.requireString(body.name, '设备名称 name'),
        area: v.requireString(body.area, '所在区域 area'),
        type: v.requireString(body.type, '设备类型 type'),
        risk_level: v.requireEnum(body.risk_level, '风险等级 risk_level', v.RISK_LEVELS),
        remark: v.optionalString(body.remark, '维护备注 remark'),
      };
      if (deviceRepo.findByCode(data.code)) {
        throw conflict(`设备编码 ${data.code} 已存在`);
      }
      return deviceRepo.insert(data);
    },

    disableDevice(id) {
      const device = deviceRepo.findById(id);
      if (!device) throw notFound(`设备 ${id} 不存在`);
      if (device.status === 'disabled') throw conflict(`设备 ${id} 已处于停用状态`);
      return deviceRepo.disable(id);
    },
  };
};
