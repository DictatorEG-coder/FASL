import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const quoteSource=readFileSync("src/dictator-quotes.ts","utf8");
const match=quoteSource.match(/export const DICTATOR_SIGNATURE_QUOTES = \[([\s\S]*?)\] as const;/);
assert.ok(match,"DICTATOR_SIGNATURE_QUOTES must exist");
const quotes=[...match[1].matchAll(/^\s*"((?:[^"\\]|\\.)*)",?\s*$/gm)].map(x=>x[1]);
assert.ok(quotes.length>=190,`Expected at least 190 signed quotes, got ${quotes.length}`);
assert.equal(new Set(quotes).size,quotes.length,"Signed quote library must not contain duplicates");
assert.ok(quotes.every(q=>q.trim().length>=20),"Quotes must be substantive, not empty or trivial");
for(const required of [
  "أصبحنا نعتذر عن حزننا، وكأننا نحن من أفسدنا مزاج العالم.",
  "أصبحنا نشتري لأنفسنا الأشياء التي حُرمنا منها صغارًا، لكننا لم نعد نملك أعمارًا صغيرة لنفرح بها."
]) assert.ok(quotes.includes(required),`Missing signed selection: ${required}`);

const userSource=readFileSync("src/daily-content.ts","utf8");
const userStart=userSource.indexOf("export const USER_QUOTES = [");
assert.notEqual(userStart,-1,"USER_QUOTES must exist separately");
const userEnd=userSource.indexOf("] as const;",userStart);
assert.notEqual(userEnd,-1,"USER_QUOTES array must close");
const userBlock=userSource.slice(userStart,userEnd);
const userQuotes=userBlock.split("\n").map(line=>line.trim()).filter(line=>line.startsWith("\"")).map(line=>line.slice(1).replace(/\",?$/, ""));
for(const required of [
  "قل للرياح تفعل ما تشاء، فما عادت سفينتنا تخشى الغرق.",
  "انطفأ شيء في أرواحنا يوم أدركنا أن بائعة الكبريت لم تكن نائمة، بل ماتت من البرد وحيدة.",
  "أصبحنا كأقلام الرصاص؛ كلما انكسرنا، أعادوا بَرْيَنا ليواصلوا الكتابة بنا، من حيث انكسرنا."
]) assert.ok(userQuotes.includes(required),`Missing user-authored quote: ${required}`);

const index=readFileSync("src/index.ts","utf8");
assert.match(index,/import \\{ DAILY_QUOTES, USER_QUOTES, DICTATOR_STYLE_QUOTES, FASL_REPLIES \\} from "\\.\\/daily-content";/);
assert.match(index,/import \\{ DICTATOR_SIGNATURE_QUOTES \\} from "\\.\\/dictator-quotes";/);
assert.match(index,/USER_QUOTES\\.forEach/);
assert.match(index,/DICTATOR_STYLE_QUOTES\\.forEach/);
assert.match(index,/DAILY_QUOTES\\.forEach/);
assert.match(index,/DICTATOR_SIGNATURE_QUOTES\\.forEach/);
assert.match(index,/FROM book_quotes WHERE active=1/);
assert.match(index,/FROM daily_quote_history/);
assert.match(index,/DELETE FROM daily_quote_history/);
assert.match(index,/daily_quote_selections WHERE date_key=\\?/);
assert.match(index,/hour!==15\\|\\|minute>4/);
assert.match(index,/— الديكتاتور 🥀/);
assert.doesNotMatch(index,/\\[15,23\\]\\.includes\\(hour\\)/);
assert.doesNotMatch(index,/slotNumber%5/);
console.log(`Validated ${quotes.length} unique signed quotes and full-library daily rotation wiring.`);
