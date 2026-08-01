'use strict';

const express = require('express');
const roundService = require('../services/roundService');
const rectificationService = require('../services/rectificationService');
const { handle } = require('../middleware/handle');
const v = require('../validators');

const router = express.Router();

// 为设备生成计划轮次
router.post('/', handle((req) => roundService.generateRound(req.body || {}), 201));

// 按区域查询未关闭轮次
router.get('/open', handle((req) => roundService.openByArea(req.query.area)));

// 开始巡检
router.post('/:id/start', handle((req) =>
  roundService.startRound(v.requirePositiveInt(req.params.id, 'id'))
));

// 提交执行结果
router.post('/:id/results', handle((req) =>
  roundService.submitResults(v.requirePositiveInt(req.params.id, 'id'), req.body || {})
));

// 关闭轮次
router.post('/:id/close', handle((req) =>
  roundService.closeRound(v.requirePositiveInt(req.params.id, 'id'))
));

// 查询某轮次整改列表
router.get('/:id/rectifications', handle((req) =>
  rectificationService.listByRound(v.requirePositiveInt(req.params.id, 'id'))
));

module.exports = router;
