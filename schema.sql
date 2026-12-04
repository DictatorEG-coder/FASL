PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  telegram_id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL DEFAULT '',
  username TEXT,
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS chats (
  chat_id TEXT PRIMARY KEY,
  chat_type TEXT NOT NULL,
  title TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS stories (
  story_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  genre TEXT NOT NULL DEFAULT 'مغامرة',
  estimated_minutes INTEGER NOT NULL DEFAULT 15,
  content_json TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  story_id TEXT NOT NULL,
  scene_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  mode TEXT NOT NULL CHECK(mode IN ('private','group')),
  poll_id TEXT,
  poll_message_id INTEGER,
  pending_poll_scene TEXT,
  poll_due_at INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(story_id) REFERENCES stories(story_id)
);

CREATE TABLE IF NOT EXISTS votes (
  poll_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  option_ids TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(poll_id,user_id)
);

CREATE TABLE IF NOT EXISTS processed_updates (
  update_id INTEGER PRIMARY KEY,
  processed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stats (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_sessions_due ON sessions(status,poll_due_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_live_session_per_chat ON sessions(chat_id) WHERE status IN ('active','waiting_poll','publishing_poll','polling');
CREATE INDEX IF NOT EXISTS idx_users_seen ON users(last_seen_at);

CREATE TABLE IF NOT EXISTS ratings (
  session_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(session_id,user_id)
);

 
CREATE TABLE IF NOT EXISTS session_clues (
  session_id TEXT NOT NULL,
  clue_id TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  collected_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(session_id, clue_id),
  FOREIGN KEY(session_id) REFERENCES sessions(session_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_session_clues_session ON session_clues(session_id);

CREATE TABLE IF NOT EXISTS session_interrogations (
  session_id TEXT NOT NULL,
  suspect_id TEXT NOT NULL,
  question_key TEXT NOT NULL,
  asked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(session_id, question_key),
  FOREIGN KEY(session_id) REFERENCES sessions(session_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_session_interrogations_session ON session_interrogations(session_id);

CREATE TABLE IF NOT EXISTS quiz_sessions (
  session_id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  question_index INTEGER NOT NULL DEFAULT 0 CHECK(question_index BETWEEN 0 AND 15),
  question_order_json TEXT NOT NULL,
  answers_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL CHECK(status IN ('active','completed','abandoned')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_one_active_per_player
ON quiz_sessions(chat_id,user_id) WHERE status='active';
CREATE INDEX IF NOT EXISTS idx_quiz_sessions_user ON quiz_sessions(user_id,created_at);

CREATE TABLE IF NOT EXISTS daily_quote_deliveries (
  slot_key TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  delivered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(slot_key,chat_id)
);
CREATE INDEX IF NOT EXISTS idx_daily_quote_deliveries_date ON daily_quote_deliveries(delivered_at);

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


CREATE TABLE IF NOT EXISTS manual_quote_usage (
  user_id TEXT PRIMARY KEY,
  local_date TEXT NOT NULL,
  used_count INTEGER NOT NULL DEFAULT 0 CHECK(used_count BETWEEN 0 AND 2),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_manual_quote_usage_date ON manual_quote_usage(local_date);
