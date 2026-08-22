import Database from 'better-sqlite3';

// The schema DDL. Single source of truth (Spec §4.1) — no separate schema.sql copy, so
// there is nothing to fall out of sync with. Inlined as a string (rather than read from
// disk) so the compiled dist/ output has no separate asset-copy dependency.
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  created_at_tick INTEGER NOT NULL,
  scenario_id TEXT NOT NULL,
  seed TEXT NOT NULL,
  config_json TEXT NOT NULL,
  status TEXT NOT NULL,
  token_ceiling INTEGER,
  -- Task 9 (Spec §A2.3/§A2.4): additive column, nullable. Set alongside status
  -- 'stalled' ('auth' | 'quota' | 'model-error') or 'paused' ('cost-ceiling');
  -- cleared (NULL) whenever status moves back to 'active'.
  stalled_cause TEXT
);

CREATE TABLE IF NOT EXISTS branches (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id),
  parent_branch_id TEXT REFERENCES branches(id),
  fork_tick INTEGER NOT NULL,
  name TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_branches_run ON branches(run_id);

CREATE TABLE IF NOT EXISTS events (
  run_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  tick INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL,
  actor TEXT,
  target TEXT,
  location TEXT,
  visibility TEXT NOT NULL,
  payload TEXT NOT NULL,
  intervention INTEGER NOT NULL,
  PRIMARY KEY (run_id, branch_id, tick, seq),
  FOREIGN KEY (run_id) REFERENCES runs(id),
  FOREIGN KEY (branch_id) REFERENCES branches(id)
);

CREATE TABLE IF NOT EXISTS snapshots (
  run_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  name TEXT NOT NULL,
  tick INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (run_id, branch_id, name, tick)
);

CREATE TABLE IF NOT EXISTS model_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  tick INTEGER NOT NULL,
  agent TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL,
  prompt_path TEXT NOT NULL,
  response_path TEXT NOT NULL,
  status TEXT NOT NULL,
  error TEXT
);

CREATE INDEX IF NOT EXISTS idx_model_calls_run ON model_calls(run_id);
CREATE INDEX IF NOT EXISTS idx_model_calls_run_branch_tick ON model_calls(run_id, branch_id, tick);

CREATE TABLE IF NOT EXISTS tick_state (
  run_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  tick INTEGER NOT NULL,
  phase TEXT NOT NULL,
  PRIMARY KEY (run_id, branch_id)
);

-- Task 12 (small T3 amendment, additive migration): narration is stored in its own table,
-- never as an event — the golden event-log fixture stays untouched regardless of whether/when
-- narration lands. Keyed (run_id, branch_id, tick); idempotent (INSERT OR REPLACE) so a
-- retried/backfilled narration for the same tick simply replaces the prior row.
CREATE TABLE IF NOT EXISTS narrations (
  run_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  tick INTEGER NOT NULL,
  title TEXT NOT NULL,
  prose TEXT NOT NULL,
  event_seqs TEXT NOT NULL,
  PRIMARY KEY (run_id, branch_id, tick)
);
`;

/**
 * Opens a better-sqlite3 database at `dbPath` (or `:memory:`), applies the required
 * pragmas (Spec §4), and runs the (idempotent) schema migration.
 *
 * WAL is skipped for `:memory:` databases: SQLite does not support WAL for in-memory
 * databases and reports `journal_mode = memory` regardless of what is requested.
 */
export function openDb(dbPath: string | ':memory:'): Database.Database {
  const db = new Database(dbPath);
  if (dbPath !== ':memory:') {
    db.pragma('journal_mode = WAL');
  }
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(SCHEMA_SQL);
  return db;
}
