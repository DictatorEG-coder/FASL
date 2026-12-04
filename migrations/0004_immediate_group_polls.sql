DROP INDEX IF EXISTS idx_one_live_session_per_chat;
CREATE UNIQUE INDEX idx_one_live_session_per_chat ON sessions(chat_id) WHERE status IN ('active','waiting_poll','publishing_poll','polling');
