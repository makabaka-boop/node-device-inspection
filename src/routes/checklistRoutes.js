'use strict';

const express = require('express');
const checklistService = require('../services/checklistService');
const { handle } = require('../middleware/handle');
const v = require('../validators');

const router = express.Router();

// 创建巡检清单
router.post('/', handle((req) => checklistService.createChecklist(req.body || {}), 201));

// 复制清单版本
router.post('/:id/copy', handle((req) =>
  checklistService.copyVersion(v.requirePositiveInt(req.params.id, 'id'), req.body || {}), 201
));

module.exports = router;
