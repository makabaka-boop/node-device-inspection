'use strict';

const express = require('express');
const rectificationService = require('../services/rectificationService');
const { handle } = require('../middleware/handle');
const v = require('../validators');

const router = express.Router();

// 创建整改记录
router.post('/', handle((req) => rectificationService.create(req.body || {}), 201));

// 按区域 / 负责人 / 状态筛选整改记录
router.get('/', handle((req) => rectificationService.search(req.query || {})));

// 更新整改状态
router.patch('/:id/status', handle((req) =>
  rectificationService.updateStatus(v.requirePositiveInt(req.params.id, 'id'), req.body || {})
));

module.exports = router;
