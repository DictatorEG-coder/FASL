import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const transpile = source => ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
}).outputText;
const extraSource = await readFile(new URL("../src/quiz-extra.ts", import.meta.url), "utf8");
const extraJs = transpile(extraSource);
const { EXTRA_QUIZ_QUESTIONS: extraQuestions } = await import("data:text/javascript;base64," + Buffer.from(extraJs).toString("base64"));
const source = await readFile(new URL("../src/quiz.ts", import.meta.url), "utf8");
const bundledSource = source.replace(
  /import \{ EXTRA_QUIZ_QUESTIONS \} from "\.\/quiz-extra";/,
  "const EXTRA_QUIZ_QUESTIONS = " + JSON.stringify(extraQuestions) + ";"
);
assert.notEqual(bundledSource, source, "quiz bank must explicitly include the expanded question module");
const js = transpile(bundledSource);
const { QUIZ_QUESTIONS: questions } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
assert.equal(questions.length, 120, "quiz bank must contain 120 questions");
const expected = ["سهل","متوسط","صعب","صعب جدًا","خبير"];
for (let tier=0;tier<5;tier++) {
  assert.equal(questions.filter(q=>q.difficulty===expected[tier]).length,24,`tier ${expected[tier]} must contain 24 bank questions`);
}
const ids = new Set();
for (const q of questions) {
  assert.ok(q.id && !ids.has(q.id), "question IDs must be unique");
  ids.add(q.id);
  assert.equal(q.options.length,4,`${q.id}: must have four choices`);
  assert.ok(Number.isInteger(q.correctIndex) && q.correctIndex>=0 && q.correctIndex<4,`${q.id}: invalid correct answer`);
  assert.ok(q.explanation.length>20,`${q.id}: explanation is required`);
  assert.ok(/^https:\/\//.test(q.sourceUrl),`${q.id}: HTTPS source is required`);
}
const indexSource = await readFile(new URL("../src/index.ts", import.meta.url), "utf8");
assert.match(indexSource,/async function ensureQuizSchema\(/,"quiz schema guard must exist");
assert.match(indexSource,/callback acknowledgement failed/,"callback acknowledgement failures must not block quiz handling");
assert.match(indexSource,/quiz start failed/,"quiz start failures must be logged and reported to the player");
console.log("Quiz validation passed: 120 sourced questions, 24 per difficulty tier, unique IDs, four options, explanations, and resilient callback/schema paths.");
