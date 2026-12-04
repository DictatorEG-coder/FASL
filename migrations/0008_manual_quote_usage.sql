CREATE TABLE IF NOT EXISTS manual_quote_usage (
  user_id TEXT PRIMARY KEY,
  local_date TEXT NOT NULL,
  used_count INTEGER NOT NULL DEFAULT 0 CHECK(used_count BETWEEN 0 AND 2),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_manual_quote_usage_date ON manual_quote_usage(local_date);