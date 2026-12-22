PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  username TEXT PRIMARY KEY,
  scopes TEXT NOT NULL,
  password_hash TEXT,
  password_salt TEXT,
  invite_hash TEXT UNIQUE,
  invite_expires INTEGER,
  token_version TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  hash TEXT PRIMARY KEY,
  username TEXT NOT NULL REFERENCES users(username) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(username);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
CREATE TABLE IF NOT EXISTS throttles (
  key TEXT PRIMARY KEY,
  bucket INTEGER NOT NULL,
  count INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS monthly_usage (
  source TEXT NOT NULL,
  period TEXT NOT NULL,
  meter TEXT NOT NULL,
  upload_bytes INTEGER NOT NULL CHECK(upload_bytes >= 0),
  download_bytes INTEGER NOT NULL CHECK(download_bytes >= 0),
  started_at INTEGER NOT NULL,
  observed_at INTEGER NOT NULL,
  has_gap INTEGER NOT NULL DEFAULT 0 CHECK(has_gap IN (0, 1)),
  sequence INTEGER NOT NULL,
  PRIMARY KEY(source, period, meter)
);
CREATE TABLE IF NOT EXISTS usage_generations (
  source TEXT NOT NULL,
  period TEXT NOT NULL,
  generation TEXT NOT NULL,
  PRIMARY KEY(source, period)
);
-- Provider snapshots are independent of the personal UTC-month ledger.
CREATE TABLE IF NOT EXISTS provider_usage (
  provider TEXT NOT NULL,
  service_id TEXT NOT NULL,
  used_bytes INTEGER NOT NULL CHECK(used_bytes >= 0),
  quota_bytes INTEGER NOT NULL CHECK(quota_bytes > 0),
  reset_at INTEGER NOT NULL,
  observed_at INTEGER NOT NULL,
  PRIMARY KEY(provider, service_id)
);
CREATE TABLE IF NOT EXISTS account_usage (
  source TEXT NOT NULL, service_id TEXT NOT NULL, reset_at INTEGER NOT NULL,
  account TEXT NOT NULL, upload_bytes INTEGER NOT NULL, download_bytes INTEGER NOT NULL,
  cycle_start INTEGER, started_at INTEGER NOT NULL, observed_at INTEGER NOT NULL,
  has_gap INTEGER NOT NULL, sequence INTEGER NOT NULL,
  PRIMARY KEY(source, service_id, reset_at, account)
);
CREATE TABLE IF NOT EXISTS account_generations (
  source TEXT NOT NULL, service_id TEXT NOT NULL, reset_at INTEGER NOT NULL,
  generation TEXT NOT NULL, PRIMARY KEY(source, service_id, reset_at)
);

-- Administrator-maintained inventory. This table is independent of node routing.
CREATE TABLE IF NOT EXISTS egress_inventory (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  revision INTEGER NOT NULL CHECK(revision > 0),
  entries TEXT NOT NULL CHECK(json_valid(entries)),
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
);

-- Stored separately from drafts. Only an explicit publish creates a job.
CREATE TABLE IF NOT EXISTS egress_jobs (
  line TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','applying','applied','failed')),
  saved_by TEXT NOT NULL,
  updated INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  active TEXT
);
CREATE TABLE IF NOT EXISTS travel_meta (
  id INTEGER PRIMARY KEY CHECK (id=1),
  commit_id TEXT NOT NULL,
  updated INTEGER NOT NULL,
  payload TEXT NOT NULL
);
