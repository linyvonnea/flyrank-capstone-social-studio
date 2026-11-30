const { DatabaseSync } = require("node:sqlite");
const { mkdirSync } = require("node:fs");
const path = require("node:path");

function openDatabase(filename = path.resolve(__dirname, "..", process.env.DATABASE_PATH || "data/studio.db")) {
  if (filename !== ":memory:") mkdirSync(path.dirname(filename), { recursive: true });
  const database = new DatabaseSync(filename, { timeout: 5000 });
  database.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      markdown TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS variants (
      id TEXT PRIMARY KEY NOT NULL,
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      profile TEXT NOT NULL CHECK (profile IN ('mastodon', 'x', 'linkedin')),
      text TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
      approved_revision INTEGER,
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'approved', 'rejected', 'published')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (post_id, profile)
    );
    CREATE TABLE IF NOT EXISTS slots (
      id TEXT PRIMARY KEY NOT NULL,
      variant_id TEXT NOT NULL REFERENCES variants(id),
      due_at TEXT NOT NULL,
      approved_revision INTEGER NOT NULL,
      profile TEXT NOT NULL,
      text TEXT NOT NULL,
      publisher TEXT NOT NULL,
      target TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      state TEXT NOT NULL DEFAULT 'queued'
        CHECK (state IN ('queued', 'claimed', 'published', 'failed', 'needs_reconciliation', 'cancelled')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      cancelled_at TEXT,
      UNIQUE (variant_id, due_at)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_slot_per_variant
      ON slots(variant_id)
      WHERE state IN ('queued', 'claimed', 'needs_reconciliation');
    CREATE TABLE IF NOT EXISTS mock_posts (
      id TEXT PRIMARY KEY NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      publisher TEXT NOT NULL,
      target TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS publish_attempts (
      id TEXT PRIMARY KEY NOT NULL,
      slot_id TEXT NOT NULL REFERENCES slots(id),
      attempt_number INTEGER NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      outcome TEXT NOT NULL CHECK (outcome IN ('started', 'success', 'reused', 'blocked', 'retryable_failure', 'permanent_failure', 'uncertain', 'interrupted')),
      error_code TEXT,
      external_id TEXT,
      url TEXT,
      UNIQUE (slot_id, attempt_number)
    );
    CREATE TABLE IF NOT EXISTS publish_receipts (
      idempotency_key TEXT PRIMARY KEY NOT NULL,
      slot_id TEXT NOT NULL UNIQUE REFERENCES slots(id),
      publisher TEXT NOT NULL,
      target TEXT NOT NULL,
      external_id TEXT NOT NULL,
      url TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (publisher, target, external_id)
    );
    CREATE TABLE IF NOT EXISTS reconciliations (
      slot_id TEXT PRIMARY KEY NOT NULL REFERENCES slots(id),
      external_id TEXT NOT NULL,
      url TEXT NOT NULL,
      note TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS due_slots ON slots(state, due_at);
  `);
  // Additive migration for databases created in Phases 2-3.
  inTransaction(database, () => {
    const columns = new Set(database.prepare("PRAGMA table_info(slots)").all().map((column) => column.name));
    for (const column of ["lease_owner", "lease_expires_at", "first_attempt_at", "next_attempt_at"]) {
      if (!columns.has(column)) database.exec(`ALTER TABLE slots ADD COLUMN ${column} TEXT`);
    }
  });
  return database;
}

function inTransaction(database, operation) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

module.exports = { openDatabase, inTransaction };
