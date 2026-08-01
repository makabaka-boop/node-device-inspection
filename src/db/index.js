'use strict';

/**
 * SQLite 连接与建表。
 *
 * 数据文件生成逻辑：
 *  - 使用 Node.js 内置的 node:sqlite（无外部数据库依赖）。
 *  - 首次启动时，如果 data 目录不存在则自动创建；
 *  - DatabaseSync 打开一个不存在的文件时会自动创建该 .db 文件；
 *  - 随后 initSchema() 用 CREATE TABLE IF NOT EXISTS 幂等建表。
 *  - 测试可通过环境变量 DB_FILE=':memory:' 使用内存库。
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const config = require('../config');

let db;

function connect(dbFile = config.DB_FILE) {
  if (dbFile !== ':memory:') {
    const dir = path.dirname(dbFile);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  db = new DatabaseSync(dbFile);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema();
  return db;
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS devices (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      code          TEXT NOT NULL UNIQUE,
      name          TEXT NOT NULL,
      area          TEXT NOT NULL,
      device_type   TEXT NOT NULL,
      risk_level    TEXT NOT NULL,
      enabled       INTEGER NOT NULL DEFAULT 1,
      maintain_note TEXT,
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS checklists (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      name           TEXT NOT NULL,
      device_type    TEXT NOT NULL,
      -- 检查项以 JSON 数组存储，禁止逗号拼接字符串。
      check_items    TEXT NOT NULL,
      default_cycle  INTEGER NOT NULL,
      version        INTEGER NOT NULL DEFAULT 1,
      created_at     TEXT NOT NULL,
      UNIQUE(name, version)
    );

    CREATE TABLE IF NOT EXISTS rounds (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      checklist_id INTEGER NOT NULL,
      device_id    INTEGER NOT NULL,
      planned_start TEXT NOT NULL,
      planned_due   TEXT NOT NULL,
      status       TEXT NOT NULL DEFAULT 'scheduled',
      owner        TEXT NOT NULL,
      created_at   TEXT NOT NULL,
      updated_at   TEXT NOT NULL,
      FOREIGN KEY (checklist_id) REFERENCES checklists(id),
      FOREIGN KEY (device_id) REFERENCES devices(id)
    );

    CREATE TABLE IF NOT EXISTS results (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      round_id    INTEGER NOT NULL,
      item_name   TEXT NOT NULL,
      result      TEXT NOT NULL,
      remark      TEXT,
      created_at  TEXT NOT NULL,
      FOREIGN KEY (round_id) REFERENCES rounds(id)
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      result_id   INTEGER NOT NULL,
      reviewer    TEXT NOT NULL,
      conclusion  TEXT NOT NULL,
      handle_note TEXT,
      -- 复核结论是否需要整改（1 需要 / 0 不需要）。
      need_rectification INTEGER NOT NULL DEFAULT 0,
      reviewed_at TEXT NOT NULL,
      FOREIGN KEY (result_id) REFERENCES results(id)
    );

    CREATE TABLE IF NOT EXISTS rectifications (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      result_id    INTEGER NOT NULL,
      round_id     INTEGER NOT NULL,
      device_id    INTEGER NOT NULL,
      owner        TEXT NOT NULL,
      requirement  TEXT NOT NULL,
      planned_done_at TEXT,
      status       TEXT NOT NULL DEFAULT 'pending',
      done_note    TEXT,
      done_at      TEXT,
      created_at   TEXT NOT NULL,
      updated_at   TEXT NOT NULL,
      FOREIGN KEY (result_id) REFERENCES results(id),
      FOREIGN KEY (round_id) REFERENCES rounds(id),
      FOREIGN KEY (device_id) REFERENCES devices(id)
    );

    -- 超期预警提醒：由轮次 planned_due / 整改 planned_done_at 自动沉淀。
    -- (source_type, source_id) 唯一，保证同一来源单据只有一条提醒（幂等 upsert）。
    CREATE TABLE IF NOT EXISTS alerts (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      source_type  TEXT NOT NULL,
      source_id    INTEGER NOT NULL,
      device_id    INTEGER,
      area         TEXT,
      owner        TEXT,
      due_at       TEXT NOT NULL,
      message      TEXT NOT NULL,
      status       TEXT NOT NULL DEFAULT 'unread',
      created_at   TEXT NOT NULL,
      updated_at   TEXT NOT NULL,
      UNIQUE(source_type, source_id)
    );

    CREATE INDEX IF NOT EXISTS idx_rounds_device ON rounds(device_id);
    CREATE INDEX IF NOT EXISTS idx_rounds_status ON rounds(status);
    CREATE INDEX IF NOT EXISTS idx_results_round ON results(round_id);
    CREATE INDEX IF NOT EXISTS idx_results_result ON results(result);
    CREATE INDEX IF NOT EXISTS idx_reviews_result ON reviews(result_id);
    CREATE INDEX IF NOT EXISTS idx_rect_round ON rectifications(round_id);
    CREATE INDEX IF NOT EXISTS idx_rect_result ON rectifications(result_id);
    CREATE INDEX IF NOT EXISTS idx_rect_device ON rectifications(device_id);
    CREATE INDEX IF NOT EXISTS idx_rect_status ON rectifications(status);
    CREATE INDEX IF NOT EXISTS idx_rect_owner ON rectifications(owner);
    CREATE INDEX IF NOT EXISTS idx_alerts_area ON alerts(area);
    CREATE INDEX IF NOT EXISTS idx_alerts_device ON alerts(device_id);
    CREATE INDEX IF NOT EXISTS idx_alerts_owner ON alerts(owner);
    CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status);
  `);

  migrate();
}

/**
 * 轻量迁移：为旧数据库补齐新增列，保证平滑升级。
 */
function migrate() {
  const cols = db.prepare("PRAGMA table_info('reviews')").all();
  if (!cols.some((c) => c.name === 'need_rectification')) {
    db.exec('ALTER TABLE reviews ADD COLUMN need_rectification INTEGER NOT NULL DEFAULT 0;');
  }
}

function getDb() {
  if (!db) {
    throw new Error('数据库尚未初始化，请先调用 connect()');
  }
  return db;
}

module.exports = { connect, getDb };
