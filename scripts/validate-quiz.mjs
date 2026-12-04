import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/quiz.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { QUIZ_QUESTIONS: questions } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
assert.equal(questions.length, 120, "quiz bank must contain 120 questions for varied retries");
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
console.log("Quiz validation passed: 120 sourced questions across five difficulty tiers; each round can select 15 with four choices per question.");
