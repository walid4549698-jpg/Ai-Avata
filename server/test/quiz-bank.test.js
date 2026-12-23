// คลังคำถามเกม (data/quiz/*.json): ไฟล์จริงใช้ได้ทุกข้อ, ฟังคำตอบถูกข้อ, เล่นจบได้โดยไม่ต้องใช้เอไอ
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REAL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "data", "quiz");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "avatar-bank-"));
fs.cpSync(REAL, path.join(tmp, "quiz"), { recursive: true });
process.env.DATA_DIR = tmp;

const bank = await import("../src/quiz-bank.js");
const quiz = await import("../src/quiz.js");
const { DEFAULT_SETTINGS } = await import("../src/store/settings.js");
const S = { ...DEFAULT_SETTINGS };
let aiCalls = 0;
quiz._setDeps({ askJSON: async () => (aiCalls++, { ok: false, errorKey: "unreachable" }) });
beforeEach(() => {
  quiz._resetAll();
  aiCalls = 0;
});

test("คลังจริงใช้ได้ทุกข้อ และทุกคำตอบที่ยอมรับถูกฟังเป็นข้อที่ถูก", () => {
  const raw = fs.readdirSync(REAL).flatMap((f) => JSON.parse(fs.readFileSync(path.join(REAL, f), "utf8")).questions);
  const qs = bank.loadBank();
  assert.equal(qs.length, raw.length);
  for (const q of qs) {
    for (const a of [q.choices[q.answer - 1], ...q.accept]) assert.equal(bank.pickedChoice(`${a}ครับ`, q), q.answer, `${q.id}: ${a}`);
    q.choices.forEach((c, i) => assert.equal(bank.pickedChoice(c, q), i + 1, `${q.id}: ${c}`));
  }
});

test("ตอบเป็นหมายเลขข้อได้หลายแบบ ฟังไม่ออกคืน null", () => {
  const q = { choices: ["กล้องจุลทรรศน์", "ระบบแผนที่ GIS", "เครื่องพิมพ์สามมิติ"], answer: 2, accept: ["แผนที่"] };
  for (const [t, want] of [
    ["ข้อ 2", 2], ["ข้อสองครับ", 2], ["ตอบข้อที่ 3 ค่ะ", 3], ["2", 2], ["สอง", 2], ["เบอร์หนึ่ง", 1], ["ข้อแรก", 1], ["ข้อสุดท้าย", 3],
    ["ไม่ใช่ข้อ 1 เอาข้อ 2", 2], ["แผนที่", 2], ["เครื่องพิมพ์สามมิติ", 3], ["จุลทรรศน์", 1],
    ["ข้อ 4", null], ["ไม่รู้", null], ["ห้องน้ำอยู่ไหน", null],
  ]) assert.equal(bank.pickedChoice(t, q), want, t);
});

test("คำถามที่ใช้ไม่ได้ถูกข้าม ไม่ทำให้เกมล้ม", () => {
  const ok = { id: "x", question: "ถาม", choices: ["ก1", "ข2"], answer: 1 };
  assert.equal(bank.questionProblem(ok), "");
  for (const bad of [null, { ...ok, id: "" }, { ...ok, choices: ["ก"] }, { ...ok, answer: 3 }, { ...ok, answer: 0 }, { ...ok, choices: ["ใบ", "ใบบัวบก"] }, { ...ok, accept: ["ข2"] }])
    assert.notEqual(bank.questionProblem(bad), "");
});

test("เล่นจบได้โดยไม่ใช้เอไอ: คำถามไม่ซ้ำ สลับโครงงาน มีตัวเลือกขึ้นจอ คำบรรยายไม่อ่านตัวเลือกซ้ำ", async () => {
  const settings = { ...S, quizQuestions: 3, quizWinAt: 3 };
  let r = await quiz.start("d", settings);
  const seen = [];
  for (let i = 1; i <= 3; i++) {
    const q = r.question;
    seen.push(q);
    assert.equal(r.panel.choices.length, 3);
    assert.ok(r.reply.includes("ข้อ 1 ") && !r.subtitle.includes(`ข้อ 1 ${r.panel.choices[0]}`));
    assert.equal(r.segments.join(" "), r.reply);
    r = await quiz.handle("d", `ข้อ ${q.answerNo}`, settings);
    assert.match(r.reply, /ถูกต้องครับ/);
  }
  assert.equal(r.outcome, "win");
  assert.equal(r.panel, undefined);
  assert.equal(new Set(seen.map((q) => q.source)).size, 3);
  assert.equal(new Set(seen.map((q) => q.project)).size, 3);
  assert.equal(aiCalls, 0);
});

test("ตอบผิดเฉลยให้ / ฟังไม่ออกและเอไอไม่พร้อม -> ถามซ้ำ ไม่นับว่าผิด", async () => {
  const r = await quiz.start("e", S);
  const again = await quiz.handle("e", "อืมไม่แน่ใจเลย", S);
  assert.equal(again.outcome, "repeat");
  assert.deepEqual(again.panel, r.panel);
  assert.equal(quiz.status("e").asked, 0);
  const wrong = await quiz.handle("e", `ข้อ ${(r.question.answerNo % 3) + 1}`, S);
  assert.match(wrong.reply, /^ยังไม่ถูกครับ คำตอบคือ /);
  assert.ok(wrong.reply.includes(r.question.answer));
});

test("ประโยคที่เตรียมเสียงไว้ตรงกับท่อนที่พูดจริง", async () => {
  const ready = new Set(quiz.phrases(S));
  const r = await quiz.start("f", S);
  for (const s of r.segments) assert.ok(ready.has(s), s);
  const next = await quiz.handle("f", `ข้อ ${r.question.answerNo}`, S);
  for (const s of next.segments) assert.ok(ready.has(s), s);
  assert.deepEqual(quiz.phrases({ ...S, quizEnabled: false }), []);
});

after(() => fs.rmSync(tmp, { recursive: true, force: true }));
