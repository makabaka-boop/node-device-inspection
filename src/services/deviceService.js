'use strict';

const deviceRepo = require('../repos/deviceRepo');
const { RISK_LEVELS } = require('../config');
const { badRequest, notFound, conflict } = require('../errors');
const v = require('../validators');

module.exports = {
  /**
   * 创建设备台账。
   */
  createDevice(body) {
    const code = v.requireNonEmptyString(body.code, 'code');
    const name = v.requireNonEmptyString(body.name, 'name');
    const area = v.requireNonEmptyString(body.area, 'area');
    const deviceType = v.requireNonEmptyString(body.device_type, 'device_type');
    const riskLevel = v.requireIn(body.risk_level, 'risk_level', RISK_LEVELS);

    if (deviceRepo.findByCode(code)) {
      throw conflict(`设备编码已存在：${code}`);
    }

    return deviceRepo.create({
      code,
      name,
      area,
      device_type: deviceType,
      risk_level: riskLevel,
      enabled: v.parseBool(body.enabled, true),
      maintain_note: body.maintain_note,
    });
  },

  /**
   * 停用设备。
   */
  disableDevice(id) {
    const device = deviceRepo.findById(id);
    if (!device) {
      throw notFound(`设备不存在：${id}`);
    }
    if (!device.enabled) {
      throw badRequest('设备已处于停用状态');
    }
    return deviceRepo.disable(id);
  },
};
