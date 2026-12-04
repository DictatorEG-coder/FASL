import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const migration = await readFile(new URL("../migrations/0005_quiz_sessions.sql", import.meta.url), "utf8");
const quoteMigration = await readFile(new URL("../migrations/0007_licensed_book_quotes.sql", import.meta.url), "utf8");
const db = new DatabaseSync(":memory:");
// Reproduce the idempotent runtime guard used before processing every webhook update.
db.exec(`CREATE TABLE IF NOT EXISTS quiz_sessions (
  session_id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, user_id TEXT NOT NULL,
  question_index INTEGER NOT NULL DEFAULT 0 CHECK(question_index BETWEEN 0 AND 15),
  question_order_json TEXT NOT NULL, answers_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL CHECK(status IN ('active','completed','abandoned')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, finished_at TEXT
)`);
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_one_active_per_player ON quiz_sessions(chat_id,user_id) WHERE status='active'");
db.exec("CREATE INDEX IF NOT EXISTS idx_quiz_sessions_user ON quiz_sessions(user_id,created_at)");
// The migration must remain safe when the runtime guard already created the table.
db.exec(migration);
db.exec(quoteMigration);
const insert = db.prepare("INSERT INTO quiz_sessions(session_id,chat_id,user_id,question_index,question_order_json,answers_json,status) VALUES(?,?,?,0,?,'[]','active')");
insert.run("s1","group-1","user-1",JSON.stringify(Array.from({length:15},(_,i)=>i)));
assert.throws(() => insert.run("s2","group-1","user-1","[]"), /UNIQUE constraint failed/, "one active session per player/chat must be enforced");
insert.run("s3","group-1","user-2","[]");
insert.run("s4","private-1","user-1","[]");
const advance = db.prepare("UPDATE quiz_sessions SET question_index=1,answers_json='[2]' WHERE session_id=? AND chat_id=? AND user_id=? AND status='active' AND question_index=?");
assert.equal(advance.run("s1","group-1","user-1",0).changes, 1, "first answer should advance the session");
assert.equal(advance.run("s1","group-1","user-1",0).changes, 0, "stale duplicate answer must not advance twice");
db.prepare("UPDATE quiz_sessions SET status='completed' WHERE session_id='s1'").run();
insert.run("s5","group-1","user-1","[]");
const count = db.prepare("SELECT COUNT(*) AS n FROM quiz_sessions").get().n;
assert.equal(count,4);
const addQuote=db.prepare("INSERT INTO book_quotes(id,quote_text,book_title,author,license_reference,license_scope) VALUES(?,?,?,?,?,?)");
addQuote.run("q1","نص تجريبي مرخّص","كتاب تجريبي","مؤلف تجريبي","LIC-001","إعادة النشر داخل بوت Telegram");
addQuote.run("q2","نص آخر","كتاب آخر","مؤلف آخر","LIC-002","إعادة النشر داخل بوت Telegram");
const slot=db.prepare("INSERT OR IGNORE INTO daily_quote_slots(slot_key,quote_id) SELECT ?,id FROM book_quotes WHERE active=1 ORDER BY COALESCE(last_sent_at,'') ASC, RANDOM() LIMIT 1");
assert.equal(slot.run("2026-12-04:15").changes,1,"a quote must be selected once per daily slot");
assert.equal(slot.run("2026-12-04:15").changes,0,"the same slot must not be reassigned on cron retries");
const chosen=db.prepare("SELECT quote_id FROM daily_quote_slots WHERE slot_key=?").get("2026-12-04:15").quote_id;
assert.ok(["q1","q2"].includes(chosen),"daily slot must point to an active licensed quote");
db.prepare("UPDATE book_quotes SET active=0 WHERE id=?").run(chosen);
assert.equal(db.prepare("SELECT active FROM book_quotes WHERE id=?").get(chosen).active,0,"owner must be able to deactivate a licensed quote");
db.close();
console.log("Quiz and licensed-quote database tests passed: player isolation, stale-answer protection, retry, quote storage, slot idempotency and deactivation.");
