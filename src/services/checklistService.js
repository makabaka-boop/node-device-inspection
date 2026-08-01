'use strict';

const checklistRepo = require('../repos/checklistRepo');
const { notFound, conflict } = require('../errors');
const v = require('../validators');

/**
 * 规范化检查项数组：每项包含 item_name，可选 method/standard。
 * 支持传入字符串数组或对象数组。
 */
function normalizeItems(rawItems) {
  const items = v.requireArray(rawItems, 'check_items', { minLength: 1 });
  return items.map((it, idx) => {
    if (typeof it === 'string') {
      const name = v.requireNonEmptyString(it, `check_items[${idx}]`);
      return { item_name: name };
    }
    if (it && typeof it === 'object') {
      const name = v.requireNonEmptyString(it.item_name, `check_items[${idx}].item_name`);
      const out = { item_name: name };
      if (it.method !== undefined) out.method = it.method;
      if (it.standard !== undefined) out.standard = it.standard;
      return out;
    }
    throw v.requireNonEmptyString(undefined, `check_items[${idx}]`);
  });
}

module.exports = {
  normalizeItems,

  /**
   * 创建巡检清单。检查项以 JSON 数组入库。
   */
  createChecklist(body) {
    const name = v.requireNonEmptyString(body.name, 'name');
    const deviceType = v.requireNonEmptyString(body.device_type, 'device_type');
    const items = normalizeItems(body.check_items);
    const defaultCycle = v.requirePositiveInt(body.default_cycle, 'default_cycle');
    const version = body.version === undefined ? 1 : v.requirePositiveInt(body.version, 'version');

    if (checklistRepo.findByNameVersion(name, version)) {
      throw conflict(`同名清单已存在相同版本：${name} v${version}`);
    }

    return checklistRepo.create({
      name,
      device_type: deviceType,
      check_items: items,
      default_cycle: defaultCycle,
      version,
    });
  },

  /**
   * 复制清单版本：基于已有清单，版本号取同名清单 MAX(version)+1。
   * 允许在复制时覆盖检查项与周期。
   */
  copyVersion(sourceId, body = {}) {
    const source = checklistRepo.findById(sourceId);
    if (!source) {
      throw notFound(`巡检清单不存在：${sourceId}`);
    }
    const nextVersion = checklistRepo.maxVersionByName(source.name) + 1;
    const items = body.check_items ? normalizeItems(body.check_items) : source.check_items;
    const defaultCycle =
      body.default_cycle === undefined
        ? source.default_cycle
        : v.requirePositiveInt(body.default_cycle, 'default_cycle');

    return checklistRepo.create({
      name: source.name,
      device_type: source.device_type,
      check_items: items,
      default_cycle: defaultCycle,
      version: nextVersion,
    });
  },
};
