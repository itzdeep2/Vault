PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS members (
  slack_id TEXT PRIMARY KEY,
  username TEXT,
  display_name TEXT,
  real_name TEXT,
  email TEXT,
  avatar_url TEXT,
  bio TEXT,
  hca_status TEXT DEFAULT 'Uncategorised',
  hackatime_trust TEXT DEFAULT 'Uncategorised',
  nda_status TEXT DEFAULT 'Uncategorised',
  channels_seen_json TEXT DEFAULT '[]',
  profile_links_json TEXT DEFAULT '{}',
  social_accounts_json TEXT DEFAULT '{}',
  github_username TEXT,
  github_stats_json TEXT DEFAULT '{}',
  consent_granted INTEGER DEFAULT 1,
  source_updated_at INTEGER DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS status_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  field_name TEXT NOT NULL,
  raw_value TEXT NOT NULL,
  category_name TEXT NOT NULL DEFAULT 'Uncategorised',
  UNIQUE(field_name, raw_value)
);

CREATE TABLE IF NOT EXISTS ships_projects (
  entry_id TEXT PRIMARY KEY,
  slack_id TEXT,
  github_username TEXT,
  ysws TEXT,
  description TEXT,
  code_url TEXT,
  demo_url TEXT,
  screenshot_url TEXT,
  hours REAL DEFAULT 0,
  country TEXT,
  approved_at INTEGER
);

CREATE TABLE IF NOT EXISTS import_jobs (
  id TEXT PRIMARY KEY,
  from_date_ist TEXT NOT NULL,
  to_date_ist TEXT NOT NULL,
  status TEXT NOT NULL,
  cursor TEXT,
  total_estimated INTEGER DEFAULT 0,
  processed_count INTEGER DEFAULT 0,
  inserted_count INTEGER DEFAULT 0,
  updated_count INTEGER DEFAULT 0,
  skipped_count INTEGER DEFAULT 0,
  failed_count INTEGER DEFAULT 0,
  eta_seconds INTEGER DEFAULT 0,
  error_log_json TEXT DEFAULT '[]',
  created_by TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER
);

CREATE TABLE IF NOT EXISTS sync_state (
  source TEXT PRIMARY KEY,
  last_success_at INTEGER,
  next_scheduled_at INTEGER,
  pending_count INTEGER DEFAULT 0,
  failed_count INTEGER DEFAULT 0,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS field_permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slack_id TEXT UNIQUE,
  email TEXT UNIQUE,
  can_view_directory INTEGER DEFAULT 1,
  can_view_email INTEGER DEFAULT 0,
  can_view_channels INTEGER DEFAULT 1,
  can_view_ships INTEGER DEFAULT 1,
  can_view_github INTEGER DEFAULT 1,
  can_run_imports INTEGER DEFAULT 0,
  can_manage_categories INTEGER DEFAULT 0,
  can_manage_access INTEGER DEFAULT 0,
  can_delete_members INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO system_settings (key, value, updated_at)
VALUES ('retention_days', '365', strftime('%s','now') * 1000);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_slack_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_id TEXT,
  details_json TEXT DEFAULT '{}',
  created_at INTEGER NOT NULL
);
