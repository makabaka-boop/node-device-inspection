'use strict';

const express = require('express');
const reviewService = require('../services/reviewService');
const statsService = require('../services/statsService');
const { handle } = require('../middleware/handle');

const router = express.Router();

// 提交异常复核
router.post('/reviews', handle((req) => reviewService.submitReview(req.body || {}), 201));

// 按风险等级筛选异常结果
router.get('/results/faults', handle((req) =>
  statsService.faultsByRiskLevel(req.query.risk_level)
));

// 统计某区域待处理异常数量
router.get('/stats/pending', handle((req) => statsService.pendingByArea(req.query.area)));

module.exports = router;
