'use strict';

const express = require('express');
const alertService = require('../services/alertService');
const { handle } = require('../middleware/handle');
const { ALERT_STATUS } = require('../config');
const v = require('../validators');

const router = express.Router();

// 按区域 / 设备 / 负责人 / 状态查询提醒
router.get('/', handle((req) => alertService.search(req.query || {})));

// 标记为已读
router.post('/:id/read', handle((req) =>
  alertService.mark(v.requirePositiveInt(req.params.id, 'id'), ALERT_STATUS.READ)
));

// 标记为已处理
router.post('/:id/handle', handle((req) =>
  alertService.mark(v.requirePositiveInt(req.params.id, 'id'), ALERT_STATUS.HANDLED)
));

module.exports = router;
