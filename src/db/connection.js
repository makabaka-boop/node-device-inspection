const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_DB_FILE = path.join(__dirname, '..', '..', 'data', 'inspection.db');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS devices (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  area        TEXT NOT NULL,
  type        TEXT NOT NULL,
  risk_level  TEXT NOT NULL CHECK (risk_level IN ('low','medium','high')),
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  remark      TEXT DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS checklists (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  name                TEXT NOT NULL,
  device_type         TEXT NOT NULL,
  items               TEXT NOT NULL,              -- JSON 数组
  default_period_days INTEGER NOT NULL CHECK (default_period_days > 0),
  version             INTEGER NOT NULL CHECK (version >= 1),
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (name, version)
);

CREATE TABLE IF NOT EXISTS rounds (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  checklist_id  INTEGER NOT NULL REFERENCES checklists(id),
  device_id     INTEGER NOT NULL REFERENCES devices(id),
  planned_start TEXT NOT NULL,
  planned_end   TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'scheduled'
                CHECK (status IN ('scheduled','in_progress','submitted','closed')),
  owner         TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  started_at    TEXT,
  submitted_at  TEXT,
  closed_at     TEXT,
  CHECK (planned_end >= planned_start)
);

CREATE TABLE IF NOT EXISTS results (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id   INTEGER NOT NULL REFERENCES rounds(id),
  item_index INTEGER NOT NULL,
  item_name  TEXT NOT NULL,
  result     TEXT NOT NULL CHECK (result IN ('normal','attention','fault','skipped')),
  note       TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (round_id, item_index)
);

CREATE TABLE IF NOT EXISTS reviews (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id    INTEGER NOT NULL REFERENCES rounds(id),
  result_id   INTEGER NOT NULL REFERENCES results(id),
  reviewer    TEXT NOT NULL,
  conclusion  TEXT NOT NULL,
  need_rectification INTEGER NOT NULL DEFAULT 0,  -- 复核结论是否要求整改
  note        TEXT DEFAULT '',
  reviewed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS rectifications (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  result_id         INTEGER NOT NULL REFERENCES results(id),
  round_id          INTEGER NOT NULL REFERENCES rounds(id),
  device_id         INTEGER NOT NULL REFERENCES devices(id),
  assignee          TEXT NOT NULL,                -- 整改负责人
  requirement       TEXT NOT NULL,                -- 整改要求
  planned_finish_at TEXT NOT NULL,                -- 计划完成时间
  status            TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','processing','completed','cancelled')),
  finish_note       TEXT DEFAULT '',              -- 完成说明
  finished_at       TEXT,                         -- 完成时间
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS alerts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  type       TEXT NOT NULL CHECK (type IN ('round','rectification')),  -- 提醒来源：轮次 / 整改
  ref_id     INTEGER NOT NULL,                 -- 关联的轮次 id 或整改 id
  device_id  INTEGER NOT NULL REFERENCES devices(id),
  owner      TEXT NOT NULL,                    -- 负责人（轮次 owner / 整改 assignee）
  due_at     TEXT NOT NULL,                    -- 到期时间（planned_end / planned_finish_at）
  status     TEXT NOT NULL DEFAULT 'unread'
             CHECK (status IN ('unread','read','handled')),  -- 未读 / 已读 / 已处理
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (type, ref_id)
);

CREATE INDEX IF NOT EXISTS idx_rounds_device ON rounds(device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rounds_status ON rounds(status);
CREATE INDEX IF NOT EXISTS idx_results_round ON results(round_id);
CREATE INDEX IF NOT EXISTS idx_reviews_result ON reviews(result_id);
CREATE INDEX IF NOT EXISTS idx_rect_result ON rectifications(result_id);
CREATE INDEX IF NOT EXISTS idx_rect_round ON rectifications(round_id);
CREATE INDEX IF NOT EXISTS idx_rect_status ON rectifications(status);
CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status);
CREATE INDEX IF NOT EXISTS idx_alerts_owner ON alerts(owner);
`;

/**
 * 打开（必要时创建）SQLite 数据库并初始化表结构。
 * @param {string} [file] 数据文件路径，传 ':memory:' 用于测试。
 * @returns {DatabaseSync}
 */
function createDb(file = process.env.DB_FILE || DEFAULT_DB_FILE) {
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/** 轻量迁移：为旧版本数据文件补充 reviews.need_rectification 列 */
function migrate(db) {
  const cols = db.prepare('PRAGMA table_info(reviews)').all().map((c) => c.name);
  if (!cols.includes('need_rectification')) {
    db.exec('ALTER TABLE reviews ADD COLUMN need_rectification INTEGER NOT NULL DEFAULT 0');
  }
}

module.exports = { createDb, DEFAULT_DB_FILE };
