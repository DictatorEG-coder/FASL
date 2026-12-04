CREATE TABLE IF NOT EXISTS book_quotes (
  id TEXT PRIMARY KEY,
  quote_text TEXT NOT NULL CHECK(length(quote_text) BETWEEN 1 AND 3000),
  book_title TEXT NOT NULL,
  author TEXT NOT NULL,
  license_reference TEXT NOT NULL,
  license_scope TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_book_quotes_rotation
ON book_quotes(active,last_sent_at,created_at);

CREATE TABLE IF NOT EXISTS daily_quote_slots (
  slot_key TEXT PRIMARY KEY,
  quote_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(quote_id) REFERENCES book_quotes(id)
);
