import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const migration = await readFile(new URL("../migrations/0008_manual_quote_usage.sql", import.meta.url), "utf8");
const db = new DatabaseSync(":memory:");
db.exec(migration);
const claim = db.prepare("INSERT INTO manual_quote_usage(user_id,local_date,used_count) VALUES(?,?,1) ON CONFLICT(user_id) DO UPDATE SET local_date=excluded.local_date,used_count=CASE WHEN manual_quote_usage.local_date=excluded.local_date THEN manual_quote_usage.used_count+1 ELSE 1 END WHERE manual_quote_usage.local_date!=excluded.local_date OR manual_quote_usage.used_count<2");
assert.equal(claim.run("user-1","2026-12-04").changes,1,"first request should be accepted");
assert.equal(claim.run("user-1","2026-12-04").changes,1,"second request should be accepted");
assert.equal(claim.run("user-1","2026-12-04").changes,0,"third request should be rejected");
assert.equal(db.prepare("SELECT used_count FROM manual_quote_usage WHERE user_id=?").get("user-1").used_count,2);
assert.equal(claim.run("user-1","2026-12-05").changes,1,"quota must reset on the next Cairo-local date");
assert.equal(db.prepare("SELECT used_count FROM manual_quote_usage WHERE user_id=?").get("user-1").used_count,1);
assert.equal(claim.run("user-2","2026-12-04").changes,1,"another Telegram user must have an independent quota");
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM manual_quote_usage").get().n,2,"quota is keyed by user, not chat or group");
db.close();
console.log("Manual quote quota tests passed: two requests, third-request denial, per-user isolation and date rollover.");
