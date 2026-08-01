const express = require('express');
const buildServices = require('./services');
const routes = require('./routes');
const errorHandler = require('./middleware/errorHandler');

/** 由数据库实例组装 Express 应用（测试可注入内存库） */
module.exports = function createApp(db) {
  const app = express();
  app.use(express.json());
  app.get('/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/api', routes(buildServices(db)));
  app.use((req, res) => res.status(404).json({ error: { message: '接口不存在' } }));
  app.use(errorHandler);
  return app;
};
