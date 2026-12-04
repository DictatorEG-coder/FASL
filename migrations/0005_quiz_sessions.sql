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
