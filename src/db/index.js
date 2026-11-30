'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const config = require('../config');

let db;

function open(file = config.dbFile) {
  if (db) return db;
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  migrate(db);
  return db;
}

/** Adds columns introduced after version 2 to existing databases. Safe to run every start. */
const COLUMNS = {
  // Supplier portal (v4): the application becomes the supplier's account
  suppliers: {
    password_hash: "TEXT NOT NULL DEFAULT ''",
    last_login_at: 'TEXT',
    approved_at: "TEXT NOT NULL DEFAULT ''",
  },
  // Compliance vault (v4): dates, and which version is current
  supplier_documents: {
    issued_on: "TEXT NOT NULL DEFAULT ''",
    expires_on: "TEXT NOT NULL DEFAULT ''",
    replaced_at: 'TEXT',
    reminded: "TEXT NOT NULL DEFAULT ''",
  },
  quotes: {
    supplier_id: 'INTEGER',
  },
  opportunities: {
    estimate: 'REAL',
    accepts_online: 'INTEGER NOT NULL DEFAULT 1',
    strivora_evaluation_id: "TEXT NOT NULL DEFAULT ''",
    strivora_url: "TEXT NOT NULL DEFAULT ''",
    strivora_snapshot: "TEXT NOT NULL DEFAULT ''",
    strivora_synced_at: "TEXT NOT NULL DEFAULT ''",
    awarded_quote_id: 'INTEGER',
    awarded_at: "TEXT NOT NULL DEFAULT ''",
    award_note: "TEXT NOT NULL DEFAULT ''",
  },
};
function migrate(database) {
  for (const [table, cols] of Object.entries(COLUMNS)) {
    const have = new Set(database.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    for (const [name, type] of Object.entries(cols)) {
      if (!have.has(name)) database.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    }
  }
}

function get() {
  return db || open();
}

function close() {
  if (db) db.close();
  db = undefined;
}

/** Next reference number, e.g. nextReference('Q') -> 'MDG-Q-2026-0007'. */
function nextReference(kind) {
  const year = new Date().getFullYear();
  const key = `${kind}-${year}`;
  const row = get()
    .prepare(`INSERT INTO counters (key, value) VALUES (?, 1)
              ON CONFLICT(key) DO UPDATE SET value = value + 1
              RETURNING value`)
    .get(key);
  return `MDG-${kind}-${year}-${String(row.value).padStart(4, '0')}`;
}

module.exports = { open, get, close, nextReference };
