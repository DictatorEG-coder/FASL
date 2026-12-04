import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const content = readFileSync(new URL("../src/daily-content.ts", import.meta.url), "utf8");
const index = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
const match = content.match(/export const FASL_REPLIES = \[([\s\S]*?)\] as const;/);
assert.ok(match, "FASL_REPLIES must exist");

const replies = [...match[1].matchAll(/^\s*("(?:\\\\.|[^"\\\\])*")\s*,?\s*$/gm)]
  .map((item) => JSON.parse(item[1]));

assert.ok(replies.length >= 40, `Expected at least 40 replies, got ${replies.length}`);
assert.equal(new Set(replies).size, replies.length, "Replies must not contain duplicates");
assert.ok(replies.every((reply) => reply.trim().length >= 12), "Every reply must contain meaningful text");
assert.ok(replies.includes("أنت تنير مثل الشمس، وما أجمل غروبك!"), "Missing user-requested sunlight reply");
assert.ok(replies.includes("دائمًا كانت الحكمة تلاحقك، لكنك كنت أسرع منها."), "Missing user-requested wisdom reply");
assert.ok(replies.some((reply) => reply.includes("كثرة الإلحاح")), "Missing insistence-themed reply");
assert.match(index, /m\.chat\.type!==\"private\"&&\/\^فصل\[؟?!\.,،…\]\*\$\/u\.test\(text\)/, "The standalone group trigger must remain intact");
assert.match(index, /UPDATE settings SET value=\? WHERE key=\? AND value=\?/, "Previous reply must be updated with an atomic compare-and-set");

console.log(`FASL reply validation passed: ${replies.length} unique replies; trigger and anti-repeat guards preserved.`);
