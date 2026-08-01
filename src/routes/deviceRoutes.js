'use strict';

const express = require('express');
const deviceService = require('../services/deviceService');
const roundService = require('../services/roundService');
const { handle } = require('../middleware/handle');
const v = require('../validators');

const router = express.Router();

// 创建设备
router.post('/', handle((req) => deviceService.createDevice(req.body || {}), 201));

// 停用设备
router.post('/:id/disable', handle((req) =>
  deviceService.disableDevice(v.requirePositiveInt(req.params.id, 'id'))
));

// 某设备最近 N 次巡检轮次（默认 10）
router.get('/:id/rounds', handle((req) =>
  roundService.recentByDevice(
    v.requirePositiveInt(req.params.id, 'id'),
    req.query.limit
  )
));

module.exports = router;
