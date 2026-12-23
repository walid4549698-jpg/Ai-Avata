// เกมตอบคำถามชิงรางวัล — กติกา การตั้งคำถาม/ตรวจคำตอบ (AI จำลอง) และการเล่นผ่าน WebSocket จริง
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocketServer, WebSocket } from "ws";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "avatar-quiz-"));
for (const d of ["scripts", "knowledge", "logs"]) fs.mkdirSync(path.join(tmpDir, d), { recursive: true });
fs.writeFileSync(path.join(tmpDir, "knowledge", "persona.md"), "# บุคลิก\nน้องบอทเป็นตัวการ์ตูนต้อนรับ พูดสุภาพ ห้ามเอาไปตั้งคำถาม");
fs.writeFileSync(
  path.join(tmpDir, "knowledge", "game-data.md"),
  "# ข้อมูลเกม\nเมืองหลวงของประเทศฝรั่งเศสคือกรุงปารีส มีหอไอเฟลเป็นสัญลักษณ์ที่มีชื่อเสียงไปทั่วโลก\n\n" +
    "# ห้องสมุด\nห้องสมุดของโรงเรียนอยู่ที่อาคาร 2 ชั้น 3 เปิดทุกวันตั้งแต่แปดโมงเช้าถึงสี่โมงเย็น"
);
process.env.DATA_DIR = tmpDir;
process.env.OPERATOR_PIN = "9876";
delete process.env.VISION_URL;

const rules = await import("../src/quiz-rules.js");
const quiz = await import("../src/quiz.js");
const { DEFAULT_SETTINGS, validatePartialSettings } = await import("../src/store/settings.js");

// ---------- AI จำลอง ----------
let questions = [];
let judgeReply = { kind: "answer", correct: false };
let llmDown = false;
const calls = [];
quiz._setDeps({
  random: () => 0,
  askJSON: async (req) => {
    calls.push(req);
    if (llmDown) return { ok: false, errorKey: "unreachable" };
    if (req.name === "quiz_question") return { ok: true, data: questions.shift() };
    return { ok: true, data: judgeReply };
  },
});
const Q_PARIS = { question: "เมืองหลวงของฝรั่งเศสคือเมืองอะไรครับ", answer: "ปารีส", accept: ["paris"] };
const Q_LIB = { question: "ห้องสมุดอยู่อาคารไหนครับ", answer: "อาคาร 2", accept: ["อาคารสอง"] };
const Q_HOURS = { question: "ห้องสมุดเปิดกี่โมงครับ", answer: "แปดโมงเช้า", accept: ["8 โมง"] };
const S = (over = {}) => ({ ...DEFAULT_SETTINGS, ...over });

function reset() {
  quiz._resetAll();
  calls.length = 0;
  llmDown = false;
  judgeReply = { kind: "answer", correct: false };
}

// ---------- กติกา ----------
test("quizRules: เกณฑ์ชนะไม่เกินจำนวนข้อ และค่าแปลก ๆ ถูกบีบให้อยู่ในช่วง", () => {
  assert.deepEqual(rules.quizRules({ quizQuestions: 3, quizWinAt: 2 }), { total: 3, need: 2 });
  assert.deepEqual(rules.quizRules({ quizQuestions: 2, quizWinAt: 5 }), { total: 2, need: 2 });
  assert.deepEqual(rules.quizRules({ quizQuestions: 99, quizWinAt: 0 }), { total: 10, need: 1 });
  assert.deepEqual(rules.quizRules({}), { total: 3, need: 2 });
});

test("roundOutcome: ชนะเร็ว / แพ้แน่แล้ว / ถามต่อ", () => {
  assert.equal(rules.roundOutcome({ correct: 2, asked: 2, total: 3, need: 2 }), "win");
  assert.equal(rules.roundOutcome({ correct: 0, asked: 2, total: 3, need: 2 }), "lose");
  assert.equal(rules.roundOutcome({ correct: 1, asked: 2, total: 3, need: 2 }), "continue");
  assert.equal(rules.roundOutcome({ correct: 0, asked: 1, total: 1, need: 1 }), "lose");
  assert.equal(rules.roundOutcome({ correct: 2, asked: 3, total: 3, need: 3 }), "lose");
});

test("ข้อความกติกา และเติมค่าในข้อความชนะ", () => {
  assert.equal(rules.describeRules({ quizQuestions: 1, quizWinAt: 1 }), "ถาม 1 ข้อ ตอบถูกได้รางวัล");
  assert.equal(rules.describeRules({ quizQuestions: 3, quizWinAt: 3 }), "ถาม 3 ข้อ ต้องตอบถูกทุกข้อจึงได้รางวัล");
  assert.equal(rules.describeRules({ quizQuestions: 5, quizWinAt: 3 }), "ถาม 5 ข้อ ตอบถูก 3 ข้อขึ้นไปได้รางวัล");
  assert.equal(rules.fillTemplate("ถูก {correct} จาก {total} {x}", { correct: 2, total: 3 }), "ถูก 2 จาก 3 {x}");
});

test("quickMatch: ไม่สนช่องว่าง คำลงท้าย ตัวพิมพ์ใหญ่", () => {
  assert.ok(rules.quickMatch("ปารีสครับ", ["ปารีส"]));
  assert.ok(rules.quickMatch("น่าจะเป็น อาคาร 2 ครับ", ["อาคาร 2"]));
  assert.ok(rules.quickMatch("PARIS", ["paris"]));
  assert.ok(!rules.quickMatch("ลอนดอน", ["ปารีส"]));
  assert.ok(!rules.quickMatch("อะไรก็ได้", ["ก"]), "คำตอบสั้นเกิน 1 ตัวอักษรไม่ใช้เทียบตรง ๆ");
});

test("คำขอเริ่มเกม / เลิกเล่น / ถามซ้ำ", () => {
  assert.ok(rules.isStartRequest("อยากเล่นเกมครับ"));
  assert.ok(rules.isStartRequest("ขอ เล่น เกม หน่อย"));
  assert.ok(!rules.isStartRequest("ห้องน้ำอยู่ไหน"));
  assert.ok(!quiz.isStartRequest("เล่นเกม", S({ quizEnabled: false })), "ปิดเกมแล้วไม่เริ่ม");
  assert.ok(rules.isQuitText("พอแล้วครับ ไม่เล่นแล้ว"));
  assert.ok(rules.isRepeatText("ถามอีกทีได้ไหม"));
});

test("ประโยคคำถาม/ปฏิเสธที่มีคำว่าเล่นเกม ไม่เริ่มเกม แต่คำขอแบบสุภาพเริ่ม", () => {
  for (const t of ["เล่นเกมในห้องเรียนได้ไหม", "ห้ามเล่นเกมหรือเปล่า", "มีชมรมเล่นเกมไหมครับ", "ไม่อยากเล่นเกม", "ควิซคืออะไร", "ทำไมนักเรียนชอบเล่นเกม", "ห้องไหนเล่นเกมได้"])
    assert.ok(!rules.isStartRequest(t), t);
  for (const t of ["เล่นเกม", "ขอเล่นเกมได้ไหมครับ", "มาเล่นเกมกันไหม", "อยากเล่นเกมชิงรางวัล", "เล่นเกมสตีมหน่อย", "ขอตอบคำถามโครงงานได้ไหม", "เล่นเกมอีกรอบได้มั้ย", "ถามผมหน่อยได้ไหม", "ผมกับเพื่อนอยากเล่นเกม"])
    assert.ok(rules.isStartRequest(t), t);
});

test("ค่าตั้งของเกมถูกตรวจ (นอกช่วงถูกปฏิเสธ)", () => {
  assert.deepEqual(validatePartialSettings({ quizQuestions: 5, quizWinAt: 3, quizEnabled: false, quizAnswerSec: 30 }).errors, []);
  assert.ok(validatePartialSettings({ quizQuestions: 0 }).errors.length > 0);
  assert.ok(validatePartialSettings({ quizQuestions: 11 }).errors.length > 0);
  assert.ok(validatePartialSettings({ quizAnswerSec: 1 }).errors.length > 0);
  assert.ok(validatePartialSettings({ quizStartWords: [] }).errors.length > 0);
});

// ---------- การเล่น (AI จำลอง) ----------
test("ตั้งคำถามจากไฟล์ความรู้เท่านั้น ไม่ใช้ persona", () => {
  const chunks = quiz.knowledgeChunks();
  assert.ok(chunks.length >= 1);
  assert.ok(chunks.every((c) => c.source.startsWith("game-data#")));
});

test("ถาม 1 ข้อ ตอบถูก → ชนะ ได้ข้อความชนะ และเกมจบ", async () => {
  reset();
  questions = [Q_PARIS];
  const s = S({ quizQuestions: 1, quizWinAt: 1 });
  const st = await quiz.start("d1", s);
  assert.equal(st.outcome, "start");
  assert.match(st.reply, /ถาม 1 ข้อ ตอบถูกได้รางวัล/);
  assert.ok(st.reply.includes(Q_PARIS.question));
  assert.ok(calls[0].userText.includes("ปารีส"), "ส่งเนื้อหาไฟล์ความรู้ให้ AI ตั้งคำถาม");
  assert.ok(!calls[0].userText.includes("บุคลิก"));
  assert.ok(quiz.isAwaitingAnswer("d1"));
  const r = await quiz.handle("d1", "ปารีสครับ", s);
  assert.equal(r.outcome, "win");
  assert.match(r.reply, /ถูกต้องครับ/);
  assert.match(r.reply, /ยินดีด้วยครับ ตอบถูก 1 จาก 1 ข้อ/);
  assert.equal(calls.filter((c) => c.name === "quiz_judge").length, 0, "พูดคำตอบตรง ๆ ไม่ต้องถาม AI");
  assert.ok(!quiz.isActive("d1"));
});

test("ถาม 3 ถูก 2: ผิด-ถูก-ถูก → ชนะ (คำตอบเพี้ยนเสียงให้ AI ตัดสิน)", async () => {
  reset();
  questions = [Q_PARIS, Q_LIB, Q_HOURS];
  const s = S({ quizQuestions: 3, quizWinAt: 2 });
  await quiz.start("d2", s);
  judgeReply = { kind: "answer", correct: false };
  const r1 = await quiz.handle("d2", "ลอนดอน", s);
  assert.equal(r1.outcome, "wrong");
  assert.match(r1.reply, /คำตอบที่ถูกคือ ปารีส/);
  assert.ok(r1.reply.includes(`ข้อที่ 2 ครับ ${Q_LIB.question}`));
  judgeReply = { kind: "answer", correct: true };
  const r2 = await quiz.handle("d2", "อาคานสอง", s); // ถอดเสียงเพี้ยน
  assert.equal(r2.outcome, "correct");
  assert.equal(r2.correct, 1);
  const r3 = await quiz.handle("d2", "แปดโมงเช้าครับ", s);
  assert.equal(r3.outcome, "win");
  assert.equal(r3.correct, 2);
  assert.equal(r3.total, 3);
});

test("ถาม 3 ถูก 3: ผิดข้อแรก → แพ้ทันที ไม่ต้องถามต่อ", async () => {
  reset();
  questions = [Q_PARIS, Q_LIB];
  const s = S({ quizQuestions: 3, quizWinAt: 3 });
  await quiz.start("d3", s);
  const r = await quiz.handle("d3", "ไม่รู้ครับ", s);
  assert.equal(r.outcome, "lose");
  assert.match(r.reply, /เสียดายจังครับ รอบนี้ตอบถูก 0 จาก 1 ข้อ/);
  assert.ok(!quiz.isActive("d3"));
});

test("ระหว่างเกมคุยเรื่องอื่นได้ แล้ววนกลับมาถามข้อเดิม (ไม่นับเป็นการตอบ)", async () => {
  reset();
  questions = [Q_PARIS];
  const s = S({ quizQuestions: 1, quizWinAt: 1 });
  await quiz.start("d4", s);
  judgeReply = { kind: "chat", correct: false };
  let asked = null;
  const r = await quiz.handle("d4", "ห้องน้ำอยู่ไหน", s, { answerChat: async (t) => ((asked = t), "ห้องน้ำอยู่ทางขวาครับ") });
  assert.equal(asked, "ห้องน้ำอยู่ไหน");
  assert.equal(r.outcome, "chat");
  assert.equal(r.reply, `ห้องน้ำอยู่ทางขวาครับ กลับมาที่คำถามนะครับ ${Q_PARIS.question}`);
  assert.equal(quiz.status("d4").asked, 0);
  const rep = await quiz.handle("d4", "ถามอีกทีครับ", s);
  assert.equal(rep.outcome, "repeat");
  assert.equal(rep.reply, `คำถามคือ ${Q_PARIS.question}`);
  const q = await quiz.handle("d4", "ไม่เล่นแล้ว", s);
  assert.equal(q.outcome, "quit");
  assert.match(q.reply, /คำตอบข้อนี้คือ ปารีส/);
  assert.ok(!quiz.isActive("d4"));
});

test("AI ใช้ไม่ได้ / ไม่มีไฟล์ความรู้ → บอกว่าตั้งคำถามไม่ได้ และไม่ค้างอยู่ในเกม", async () => {
  reset();
  llmDown = true;
  const r = await quiz.start("d5", S());
  assert.equal(r.outcome, "unavailable");
  assert.ok(!quiz.isActive("d5"));
});

test("ไม่มีใครตอบนานเกิน 90 วินาที → เกมจบเอง", async () => {
  reset();
  questions = [Q_PARIS];
  let now = 1_000_000;
  quiz._setDeps({ now: () => now });
  try {
    await quiz.start("d6", S());
    assert.ok(quiz.isActive("d6"));
    now += 91_000;
    assert.ok(!quiz.isActive("d6"));
  } finally {
    quiz._setDeps({ now: () => Date.now() });
  }
});

// ---------- เล่นผ่าน WebSocket จริง ----------
test("ผ่านจอจริง: เรียกชื่อแล้วขอเล่น → ถาม → ตอบได้เลยไม่ต้องเรียกชื่อ → ชนะ → ผู้ควบคุมได้รับแจ้ง", async (t) => {
  reset();
  questions = [Q_PARIS];
  const { createHub } = await import("../src/ws-hub.js");
  let settings = S({ listenGate: "wakeword", quizQuestions: 1, quizWinAt: 1 });
  const hub = createHub({ getSettings: () => settings, setSettings: (x) => (settings = x) });
  const server = http.createServer();
  const wss = new WebSocketServer({ server, path: "/ws" });
  hub.attach(wss);
  await new Promise((r) => server.listen(0, r));
  const url = `ws://127.0.0.1:${server.address().port}/ws`;

  const inbox = (ws) => {
    const msgs = [];
    ws.on("message", (raw) => msgs.push(JSON.parse(raw.toString())));
    return (type, pred = () => true, timeoutMs = 4000) =>
      new Promise((resolve, reject) => {
        const until = Date.now() + timeoutMs;
        const tick = () => {
          const i = msgs.findIndex((m) => m.type === type && pred(m));
          if (i >= 0) return resolve(msgs.splice(i, 1)[0]);
          if (Date.now() > until) return reject(new Error(`timeout waiting for ${type}`));
          setTimeout(tick, 20);
        };
        tick();
      });
  };

  const display = new WebSocket(url);
  const op = new WebSocket(url);
  await Promise.all([display, op].map((w) => new Promise((r) => w.on("open", r))));
  t.after(() => {
    display.terminate();
    op.terminate();
    wss.close();
    server.close();
  });
  const fromDisplay = inbox(display);
  const fromOp = inbox(op);
  op.send(JSON.stringify({ type: "hello", role: "operator", pin: "9876" }));
  await fromOp("hello_ok");
  display.send(JSON.stringify({ type: "hello", role: "display", displayId: "quiz-screen", voices: [] }));
  await fromDisplay("listening");

  display.send(JSON.stringify({ type: "user_text", id: "a", text: "น้องบอท เล่นเกมหน่อย" }));
  const ask = await fromDisplay("say", (m) => m.id === "a");
  assert.equal(ask.source, "quiz");
  assert.ok(ask.reply.includes(Q_PARIS.question));

  // พูดจบ → เปิดหูรอคำตอบตาม quizAnswerSec
  display.send(JSON.stringify({ type: "speech_done", id: "a" }));
  // หูเปิดรอคำตอบนานกว่าปกติ (quizAnswerSec 20 วินาที เทียบกับ wakeWindowSec 10 วินาที)
  const att = await fromDisplay("attention", (m) => m.on && m.until - Date.now() > 15000);
  assert.ok(att.until - Date.now() <= 20000);

  display.send(JSON.stringify({ type: "user_text", id: "b", text: "ปารีส" })); // ไม่มีคำเรียก
  const win = await fromDisplay("say", (m) => m.id === "b");
  assert.equal(win.source, "quiz");
  assert.match(win.reply, /ยินดีด้วยครับ/);
  const alert = await fromOp("quiz_win");
  assert.equal(alert.displayId, "quiz-screen");
  assert.equal(alert.correct, 1);
  const ev = await fromOp("event", (m) => m.kind === "quiz_win");
  assert.match(ev.text, /นำรางวัลไปให้/);

  // ผู้ควบคุมกดเริ่มเกมให้: กดซ้ำไม่เริ่มซ้อน และผู้เล่นตอบได้เลยโดยไม่ต้องเรียกชื่อ
  questions = [Q_LIB];
  op.send(JSON.stringify({ type: "quiz_start", displayId: "quiz-screen" }));
  op.send(JSON.stringify({ type: "quiz_start", displayId: "quiz-screen" }));
  assert.match((await fromOp("quiz_notice")).message, /กำลังเล่นเกมอยู่แล้ว/);
  const byOp = await fromDisplay("say");
  assert.ok(byOp.reply.includes(Q_LIB.question));
  display.send(JSON.stringify({ type: "speech_done", id: byOp.id }));
  display.send(JSON.stringify({ type: "user_text", id: "c", text: "อาคารสอง" }));
  assert.match((await fromDisplay("say", (m) => m.id === "c")).reply, /ถูกต้องครับ/);

  // ตัวถอดเสียงเดาผิดในแบบแรก แต่แบบอื่นมีคำเรียก -> ใช้แบบที่มีคำเรียก
  const other = new WebSocket(url);
  await new Promise((r) => other.on("open", r));
  const fromOther = inbox(other);
  other.send(JSON.stringify({ type: "hello", role: "display", displayId: "other-screen", voices: [] }));
  await fromOther("listening");
  other.send(JSON.stringify({ type: "user_text", id: "d0", text: "คุยกันเองไม่ได้เรียก", alts: ["คุยกันเอง"] })); // ไม่มีคำเรียก ต้องเงียบ
  other.send(JSON.stringify({ type: "user_text", id: "d", text: "ลองกบ", alts: ["น้องบอท"] }));
  assert.equal((await fromOther("say")).id, "d");
  const on = await fromOther("attention", (m) => m.on);
  assert.ok(on.ms > 0 && on.ms <= 8000, "บอกจอว่าฟังต่ออีกนานเท่าไร");
  other.terminate();

  // ปิดเกมไว้ / ไม่มีจอ → บอกผู้ควบคุม ไม่เริ่ม
  op.send(JSON.stringify({ type: "quiz_start", displayId: "no-such-screen" }));
  assert.match((await fromOp("quiz_notice")).message, /ไม่มีจอ/);
  settings = { ...settings, quizEnabled: false };
  op.send(JSON.stringify({ type: "quiz_start" }));
  assert.match((await fromOp("quiz_notice")).message, /เกมปิดอยู่/);

});

test("cleanup", () => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
