const { createDb, DEFAULT_DB_FILE } = require('./db/connection');
const createApp = require('./app');

const PORT = Number(process.env.PORT) || 18102;

const db = createDb();
const app = createApp(db);

app.listen(PORT, () => {
  console.log(`设备巡检服务已启动: http://localhost:${PORT}`);
  console.log(`SQLite 数据文件: ${DEFAULT_DB_FILE}`);
});
