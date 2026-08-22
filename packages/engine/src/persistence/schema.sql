-- Theogony engine persistence schema (Spec §4.1).
--
-- Canonical reference copy of the schema; `db.ts` embeds the same statements as an
-- inline string so the compiled `dist/` output does not depend on a separate asset
-- copy step. Keep the two in sync.

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  created_at_tick INTEGER NOT NULL,
  scenario_id TEXT NOT NULL,
  seed TEXT NOT NULL,
  config_json TEXT NOT NULL,
  status TEXT NOT NULL,
  token_ceiling INTEGER
);

CREATE TABLE IF NOT EXISTS branches (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id),
  parent_branch_id TEXT REFERENCES branches(id),
  fork_tick INTEGER NOT NULL,
  name TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_branches_run ON branches(run_id);

-- Append-only. Never UPDATE or DELETE a row in this table.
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
  PRIMARY KEY (run_id, branch_id, tick, seq)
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

-- Single-row-per-branch persisted tick/phase state machine (Spec §A3.1).
CREATE TABLE IF NOT EXISTS tick_state (
  run_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  tick INTEGER NOT NULL,
  phase TEXT NOT NULL,
  PRIMARY KEY (run_id, branch_id)
);
