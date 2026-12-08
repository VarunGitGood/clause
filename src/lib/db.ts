import Database from 'better-sqlite3-multiple-ciphers';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS contracts (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,              -- Contract JSON (see contract.ts)
  status TEXT NOT NULL DEFAULT 'draft', -- draft | active
  pdf BLOB,                        -- the signed contract, attached to PayPal as COPY_OF_CONTRACT
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS milestones (
  contract_id TEXT NOT NULL,
  id TEXT NOT NULL,
  invoice_id TEXT,
  status TEXT NOT NULL DEFAULT 'planned', -- planned | drafted | sent | paid | cancelled
  delivered_at TEXT,
  proof_url TEXT,
  PRIMARY KEY (contract_id, id)
);
CREATE TABLE IF NOT EXISTS timeline (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  kind TEXT NOT NULL,              -- signed | invoice_sent | delivered | paid | reminder | note | upload
  summary TEXT NOT NULL,
  ref TEXT                         -- PayPal id, URL, upload id
);
CREATE TABLE IF NOT EXISTS uploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id TEXT,
  dispute_id TEXT,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  text TEXT,                       -- plain text, or Claude's description of a file, for the gatherer
  data BLOB,                       -- photo/PDF bytes, attached to PayPal on FIGHT
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS disputes (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,              -- latest PayPal dispute JSON
  contract_id TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS court_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dispute_id TEXT NOT NULL,
  status TEXT NOT NULL,            -- running | awaiting_approval | executing | executed | failed | rejected
  log TEXT NOT NULL DEFAULT '[]',  -- progress events for the UI
  case_file TEXT, defense TEXT, claimant TEXT, verdict TEXT,
  decision TEXT,                   -- what the human approved (JSON)
  error TEXT,
  usage TEXT,                      -- tokens, cost and time per agent call and for the whole run (JSON)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,            -- e.g. telegram_chat_id: the one chat allowed to approve from Telegram
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  actor TEXT NOT NULL,             -- human | executor | agent
  action TEXT NOT NULL,
  detail TEXT
);
-- What the poller saw, append-only and hash-chained (src/lib/tracking/snapshots.ts).
CREATE TABLE IF NOT EXISTS evidence_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL,
  milestone_id TEXT,               -- the milestone it maps to, when known
  source TEXT NOT NULL,            -- github | gmail | calendar
  kind TEXT NOT NULL,              -- repo | pull_request | release | email | event
  ref TEXT NOT NULL,               -- what it is about: PR number, release tag, message id, event id
  raw TEXT NOT NULL,               -- the record as fetched (JSON)
  fetched_at TEXT NOT NULL,
  sha256 TEXT NOT NULL,            -- sha256(raw)
  prev_hash TEXT NOT NULL,         -- the previous row's hash ('' for the first row)
  hash TEXT NOT NULL               -- sha256 over prev_hash and this row: the chain
);
CREATE INDEX IF NOT EXISTS evidence_snapshots_project ON evidence_snapshots (project_id, source, kind, ref);
CREATE TRIGGER IF NOT EXISTS evidence_snapshots_no_update BEFORE UPDATE ON evidence_snapshots
  BEGIN SELECT RAISE(ABORT, 'evidence_snapshots is append-only'); END;
CREATE TRIGGER IF NOT EXISTS evidence_snapshots_no_delete BEFORE DELETE ON evidence_snapshots
  BEGIN SELECT RAISE(ABORT, 'evidence_snapshots is append-only'); END;
-- When each source was last polled for a project, and the ETags GitHub gave (conditional requests).
CREATE TABLE IF NOT EXISTS poll_state (
  project_id TEXT NOT NULL,
  key TEXT NOT NULL,               -- github | mail | a GitHub URL (its ETag)
  value TEXT NOT NULL,             -- last poll time, or the ETag
  PRIMARY KEY (project_id, key)
);
-- PayPal webhook events already processed: a replayed event id is acknowledged and ignored.
CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

let db: Database.Database | undefined;

const readable = (d: Database.Database) => {
  try { d.prepare('SELECT count(*) FROM sqlite_master').get(); return true; } catch { return false; }
};
const quote = (s: string) => `'${s.replaceAll("'", "''")}'`;

/**
 * Opens the database. With a key it is encrypted at rest (SQLite3 Multiple Ciphers, ChaCha20-Poly1305 by default);
 * a plaintext database from before encryption is encrypted in place the first time a key is given.
 */
export function openDb(path: string, key: string) {
  mkdirSync(dirname(path), { recursive: true });
  let d = new Database(path);
  if (key) {
    d.pragma(`key=${quote(key)}`);
    if (!readable(d)) {
      // Unreadable with the key: a plaintext file from before, or the wrong key.
      d.close();
      const plain = new Database(path);
      if (!readable(plain)) { plain.close(); throw new Error(`Cannot open ${path}: DB_KEY does not match`); }
      plain.pragma('journal_mode = DELETE'); // rekey does not work in WAL mode
      plain.pragma(`rekey=${quote(key)}`);
      plain.close();
      d = new Database(path);
      d.pragma(`key=${quote(key)}`);
    }
  }
  d.pragma('journal_mode = WAL');
  return d;
}

export function getDb() {
  if (!db) {
    if (!config.dbKey) console.warn(`[db] DB_KEY is not set: ${config.dbPath} is stored unencrypted`);
    db = openDb(config.dbPath, config.dbKey);
    db.exec(SCHEMA);
    // Columns added after the first release.
    for (const [table, col, type] of [['contracts', 'pdf', 'BLOB'], ['uploads', 'data', 'BLOB'], ['court_runs', 'usage', 'TEXT'], ['court_runs', 'notified_at', 'TEXT'],
      ['court_runs', 'gmail_scope', 'TEXT'], ['court_runs', 'notices', 'TEXT'], ['contracts', 'calendar', 'INTEGER NOT NULL DEFAULT 1'], ['contracts', 'repo_node_id', 'TEXT'],
      ['contracts', 'client_emails', 'TEXT'], ['contracts', 'gmail_scope', 'TEXT'], ['contracts', 'client_github', 'TEXT'],
      ['contracts', 'labels', 'TEXT'], ['milestones', 'label_node_id', 'TEXT'],
      ['milestones', 'state', "TEXT NOT NULL DEFAULT 'open'"], ['milestones', 'state_ref', 'TEXT'], ['milestones', 'state_at', 'TEXT'],
      ['disputes', 'invoice_id', 'TEXT']]) {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
      if (!cols.some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
    }
  }
  return db;
}

export const getSetting = (key: string) =>
  (getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;

export function setSetting(key: string, value: string) {
  getDb().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

export function audit(actor: string, action: string, detail?: unknown) {
  getDb().prepare('INSERT INTO audit (actor, action, detail) VALUES (?, ?, ?)')
    .run(actor, action, detail === undefined ? null : JSON.stringify(detail));
}
