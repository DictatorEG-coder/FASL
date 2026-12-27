-- One shared quote selection per Cairo day, plus no-repeat history across the whole library.
CREATE TABLE IF NOT EXISTS daily_quote_selections (
  date_key TEXT PRIMARY KEY,
  quote_key TEXT NOT NULL,
  quote_text TEXT NOT NULL,
  attribution TEXT NOT NULL,
  source_label TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS daily_quote_history (
  quote_key TEXT PRIMARY KEY,
  used_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
