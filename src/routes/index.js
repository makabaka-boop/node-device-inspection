const { Router } = require('express');

/** 包装同步 handler，把抛出的错误交给错误处理中间件 */
const h = (fn) => (req, res, next) => {
  try {
    fn(req, res);
  } catch (err) {
    next(err);
  }
};

module.exports = function routes(services) {
  const r = Router();

  // 设备台账
  r.post('/devices', h((req, res) => res.status(201).json({ data: services.devices.createDevice(req.body) })));
  r.patch('/devices/:id/disable', h((req, res) => res.json({ data: services.devices.disableDevice(Number(req.params.id)) })));
  r.get('/devices/:id/rounds', h((req, res) => {
    const limit = req.query.limit ? Number(req.query.limit) : 10;
    res.json({ data: services.rounds.recentByDevice(Number(req.params.id), limit) });
  }));

  // 巡检清单
  r.post('/checklists', h((req, res) => res.status(201).json({ data: services.checklists.createChecklist(req.body) })));
  r.post('/checklists/:id/copy', h((req, res) => res.status(201).json({ data: services.checklists.copyChecklist(Number(req.params.id), req.body) })));
  r.get('/checklists/:id', h((req, res) => res.json({ data: services.checklists.getChecklist(Number(req.params.id)) })));

  // 计划轮次 / 执行结果 / 异常复核
  r.post('/devices/:id/rounds', h((req, res) => res.status(201).json({ data: services.rounds.createRound(Number(req.params.id), req.body) })));
  r.post('/rounds/:id/start', h((req, res) => res.json({ data: services.rounds.startRound(Number(req.params.id)) })));
  r.post('/rounds/:id/results', h((req, res) => res.json({ data: services.rounds.submitResults(Number(req.params.id), req.body) })));
  r.post('/rounds/:id/reviews', h((req, res) => res.status(201).json({ data: services.rounds.submitReview(Number(req.params.id), req.body) })));
  r.post('/rounds/:id/close', h((req, res) => res.json({ data: services.rounds.closeRound(Number(req.params.id)) })));
  r.get('/rounds', h((req, res) => res.json({ data: services.rounds.openByArea(req.query.area) })));
  r.get('/rounds/:id/rectifications', h((req, res) => res.json({ data: services.rectifications.byRound(Number(req.params.id)) })));

  // 异常整改跟踪
  r.post('/rectifications', h((req, res) => res.status(201).json({ data: services.rectifications.create(req.body) })));
  r.patch('/rectifications/:id/status', h((req, res) => res.json({ data: services.rectifications.updateStatus(Number(req.params.id), req.body) })));
  r.get('/rectifications', h((req, res) => res.json({ data: services.rectifications.filter(req.query) })));

  // 超期预警与催办提醒
  r.get('/alerts', h((req, res) => res.json({ data: services.alerts.list(req.query) })));
  r.patch('/alerts/:id/read', h((req, res) => res.json({ data: services.alerts.mark(Number(req.params.id), 'read') })));
  r.patch('/alerts/:id/handle', h((req, res) => res.json({ data: services.alerts.mark(Number(req.params.id), 'handled') })));

  // 异常筛选与统计
  r.get('/results/abnormal', h((req, res) => res.json({ data: services.stats.abnormalByRisk(req.query.risk_level) })));
  r.get('/stats/pending-faults', h((req, res) => res.json({ data: services.stats.pendingFaultCount(req.query.area) })));
  r.get('/stats/rectifications', h((req, res) => res.json({ data: services.stats.rectificationOverview(req.query.area) })));

  return r;
};
