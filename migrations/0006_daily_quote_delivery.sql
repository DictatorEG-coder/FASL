CREATE TABLE IF NOT EXISTS daily_quote_deliveries (
  slot_key TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  delivered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(slot_key,chat_id)
);
CREATE INDEX IF NOT EXISTS idx_daily_quote_deliveries_date ON daily_quote_deliveries(delivered_at);
