'use strict';

const express = require('express');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');

const deviceRoutes = require('./routes/deviceRoutes');
const checklistRoutes = require('./routes/checklistRoutes');
const roundRoutes = require('./routes/roundRoutes');
const reviewRoutes = require('./routes/reviewRoutes');
const rectificationRoutes = require('./routes/rectificationRoutes');
const alertRoutes = require('./routes/alertRoutes');

/**
 * 构建 Express 应用。数据库连接由调用方（server.js / 测试）在此之前完成。
 */
function createApp() {
  const app = express();
  app.use(express.json());

  app.get('/health', (req, res) => res.json({ ok: true, data: { status: 'up' } }));

  app.use('/api/devices', deviceRoutes);
  app.use('/api/checklists', checklistRoutes);
  app.use('/api/rounds', roundRoutes);
  app.use('/api/rectifications', rectificationRoutes);
  app.use('/api/alerts', alertRoutes);
  app.use('/api', reviewRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
