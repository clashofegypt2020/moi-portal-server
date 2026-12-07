'use strict';
/**
 * طبقة قاعدة البيانات — SQLite عبر node:sqlite (مدمج في Node 22.5+)
 * لا حاجة لمكتبات أصلية (native) ولا ترجمة عند النشر.
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

let db = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT    NOT NULL UNIQUE,
  name          TEXT    NOT NULL,
  phone         TEXT    NOT NULL DEFAULT '',
  password_hash TEXT    NOT NULL,
  role          TEXT    NOT NULL DEFAULT 'customer',   -- customer | staff | admin
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  last_login_at INTEGER,
  is_active     INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash   TEXT    PRIMARY KEY,
  user_id      INTEGER NOT NULL,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  user_agent   TEXT    NOT NULL DEFAULT '',
  ip           TEXT    NOT NULL DEFAULT '',
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_exp  ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS requests (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  request_no     TEXT    NOT NULL UNIQUE,
  user_id        INTEGER NOT NULL,
  company_type   TEXT    NOT NULL,
  operation      TEXT    NOT NULL,
  company_name_ar TEXT   NOT NULL,
  company_name_en TEXT   NOT NULL DEFAULT '',
  amount         REAL    NOT NULL DEFAULT 0,
  currency       TEXT    NOT NULL DEFAULT 'EGP',
  recipient      TEXT    NOT NULL,
  id_number      TEXT    NOT NULL,
  id_type        TEXT    NOT NULL DEFAULT 'national', -- national | passport
  notes          TEXT    NOT NULL DEFAULT '',
  status         TEXT    NOT NULL DEFAULT 'pending',  -- pending | issued | cancelled
  source         TEXT    NOT NULL DEFAULT 'web',      -- web | manual
  staff_note     TEXT    NOT NULL DEFAULT '',
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_requests_user   ON requests(user_id);
CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status);
CREATE INDEX IF NOT EXISTS idx_requests_created ON requests(created_at);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor      TEXT    NOT NULL DEFAULT '',
  action     TEXT    NOT NULL,
  target     TEXT    NOT NULL DEFAULT '',
  detail     TEXT    NOT NULL DEFAULT '',
  ip         TEXT    NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
`;

function init() {
  if (db) return db;

  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  db = new DatabaseSync(config.dbPath);

  // تحسينات الأداء والسلامة
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);

  return db;
}

function get() {
  return db || init();
}

function close() {
  if (db) {
    try { db.close(); } catch (e) { /* ignore */ }
    db = null;
  }
}

/** تسجيل عملية في سجل التدقيق */
function audit({ actor = '', action = '', target = '', detail = '', ip = '' }) {
  try {
    get()
      .prepare(
        'INSERT INTO audit_log (actor, action, target, detail, ip, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(actor, action, target, detail, ip, Date.now());
  } catch (e) {
    console.warn('تعذّر تسجيل العملية:', e.message);
  }
}

module.exports = { init, get, close, audit };
