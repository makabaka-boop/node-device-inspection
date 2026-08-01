'use strict';

const { connect } = require('./db');
const { createApp } = require('./app');
const alertService = require('./services/alertService');
const { PORT, DB_FILE } = require('./config');

// 启动入口：先连接并初始化 SQLite（自动生成数据文件），再启动 HTTP 服务。
connect(DB_FILE);
// 存量回填：根据现有轮次/整改的到期情况重建超期预警提醒。
const filled = alertService.backfill();
const app = createApp();

app.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(
    `设备巡检 API 已启动，监听端口 ${PORT}，数据文件：${DB_FILE}；` +
      `提醒回填：轮次 ${filled.rounds} / 整改 ${filled.rectifications}`
  );
});
