// ความจำบทสนทนาก่อนหน้า: ทดสอบกฎ และทดสอบผ่าน WebSocket ว่าเอไอได้เห็นบทสนทนาที่ถูกต้อง
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { WebSocketServer, WebSocket } from "ws";

const asked = []; // messages ที่ส่งให้เอไอแต่ละครั้ง (ไม่นับ system)
let systemPrompt = "";
const llm = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.setHeader("Content-Type", "application/json");
    if (!req.url.endsWith("/chat/completions")) return res.end("{}");
    const { messages } = JSON.parse(body);
    systemPrompt = messages[0].content;
    asked.push(messages.slice(1).map((m) => m.content));
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ reply: `คำตอบที่ ${asked.length} ครับ`, emotion: "happy" }) } }] }));
  });
});
await new Promise((r) => llm.listen(0, r));
process.env.LLM_BASE_URL = `http://127.0.0.1:${llm.address().port}/v1`;
process.env.TTS_VOICE = "browser";
delete process.env.VISION_URL;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "avatar-memory-"));
for (const d of ["scripts", "knowledge", "logs", "index"]) fs.mkdirSync(path.join(tmp, d));
process.env.DATA_DIR = tmp;

const memory = await import("../src/memory.js");
const { createHub } = await import("../src/ws-hub.js");
const { DEFAULT_SETTINGS } = await import("../src/store/settings.js");

const S = { memoryTurns: 1, memoryWindowSec: 25 };
const turn = (question, answer = "ตอบครับ") => ({ question, answer, entryId: null });

test("ถามต่อภายในเวลา -> ได้คำถาม+คำตอบล่าสุด 1 ข้อ", () => {
  memory.reset("a");
  memory.commitTurn("a", turn("ข้อเก่า"), S);
  memory.commitTurn("a", turn("แผน ITP คืออะไร", "แผนบูรณาการครับ"), S);
  memory.noteSpeechDone("a");
  assert.deepEqual(memory.recall("a", "รับเข้าชั้นไหนบ้าง", S), [{ question: "แผน ITP คืออะไร", answer: "แผนบูรณาการครับ" }]);
});

test("ยังไม่เคยคุย / ตั้ง memoryTurns 0 -> ไม่มีความจำ", () => {
  memory.reset("b");
  assert.deepEqual(memory.recall("b", "แล้ว ม.5 ล่ะ", S), []);
  memory.commitTurn("b", turn("ก"), { ...S, memoryTurns: 0 });
  assert.deepEqual(memory.recall("b", "แล้ว ม.5 ล่ะ", { ...S, memoryTurns: 0 }), []);
});

test("เกินเวลา -> ล้างความจำ และคำตอบรับไม่ต่อเวลาให้", async () => {
  const short = { ...S, memoryWindowSec: 0.05 };
  memory.reset("c");
  memory.commitTurn("c", turn("ก"), short);
  memory.noteSpeechDone("c");
  await new Promise((r) => setTimeout(r, 90));
  memory.noteSpeechDone("c"); // พูดคำตอบรับ "ครับ ว่ายังไงครับ" จบ
  assert.deepEqual(memory.recall("c", "แล้ว ม.5 ล่ะ", short), []);
  assert.equal(memory.getTurns("c").length, 0);
});

test("เรียกชื่อซ้ำยังจำข้อก่อนหน้า ล้างเฉพาะเมื่อแนะนำตัวว่าเป็นคนใหม่", () => {
  const sameTalk = ["รับเข้าชั้นไหนบ้าง", "แล้ว ม.5 ล่ะ", "ผอ. คนใหม่ชื่ออะไร", "ผมชื่ออะไร", "จำชื่อผมได้ไหม", "ชื่อเต็มคืออะไร", "ครูใหม่ชื่ออะไร", "มีนักเรียนใหม่กี่คน"];
  const newPerson = ["ผมชื่อบอล", "สวัสดีครับ หนูชื่อฟ้าค่ะ ห้องน้ำอยู่ไหน", "ชื่อบอลครับ", "ผมเป็นคนใหม่", "หนูเป็นนักเรียนใหม่ค่ะ", "คนใหม่ครับ", "ผมเพิ่งมา", "คนละคนกับเมื่อกี้"];
  for (const [texts, want] of [[sameTalk, 1], [newPerson, 0]]) {
    for (const text of texts) {
      memory.reset("d");
      memory.commitTurn("d", turn("ก"), S);
      memory.noteSpeechDone("d");
      assert.equal(memory.recall("d", text, S).length, want, text);
    }
  }
});

test("เริ่มพูดทันเวลาแต่พูดยาวจนเลยเวลา ยังนับว่าถามต่อ", async () => {
  const short = { ...S, memoryWindowSec: 0.05 };
  memory.reset("late");
  memory.commitTurn("late", turn("ก"), short);
  memory.noteSpeechDone("late");
  const askedAt = Date.now();
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(memory.recall("late", "แล้ว ม.5 ล่ะ", short, { askedAt }).length, 1);
});

test("ไม่เก็บชื่อ/เบอร์โทรของผู้ถาม ทั้งในคำถามและคำตอบ", () => {
  memory.reset("e");
  memory.commitTurn("e", turn("ผมชื่อสมชายครับ เบอร์ 0812345678", "สวัสดีครับคุณสมชาย เบอร์ 0812345678 นะครับ"), S);
  const saved = JSON.stringify(memory.getTurns("e"));
  assert.ok(!saved.includes("สมชาย") && !saved.includes("0812345678"));
  assert.ok(!memory.getTurns("e")[0].answer.includes("[ข้อมูลส่วนตัว]"));
});

test("ผ่านจอจริง: เรียกชื่อแล้วถามต่อเห็นข้อก่อนหน้า (รวมเรียกชื่อเฉย ๆ แล้วค่อยถาม) แนะนำตัวใหม่ไม่เห็น", async () => {
  const settings = { ...DEFAULT_SETTINGS, mode: "rag", listenGate: "wakeword", quizEnabled: false };
  const hub = createHub({ getSettings: () => settings, setSettings: () => {} });
  const server = http.createServer();
  hub.attach(new WebSocketServer({ server, path: "/ws" }));
  await new Promise((r) => server.listen(0, r));
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/ws`);
  const waiting = [];
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    const i = waiting.findIndex((w) => w.type === m.type);
    if (i >= 0) waiting.splice(i, 1)[0].resolve(m);
  });
  const next = (type) => new Promise((resolve) => waiting.push({ type, resolve }));
  await new Promise((r) => ws.on("open", r));
  let p = next("listening");
  ws.send(JSON.stringify({ type: "hello", role: "display", displayId: "mem-e2e", voices: [] }));
  await p;
  const say = async (text) => {
    p = next("say");
    ws.send(JSON.stringify({ type: "user_text", text }));
    const m = await p;
    p = next("attention"); // รอให้เซิร์ฟเวอร์รับรู้ว่าพูดจบและเปิดหูแล้ว
    ws.send(JSON.stringify({ type: "speech_done", id: m.id }));
    await p;
    return m;
  };

  await say("น้องบอท แผน ITP คืออะไร");
  assert.deepEqual(asked.at(-1), ["แผน ITP คืออะไร"]);
  await say("น้องบอท รับเข้าชั้นไหนบ้าง");
  assert.deepEqual(asked.at(-1), ["แผน ITP คืออะไร", JSON.stringify({ reply: "คำตอบที่ 1 ครับ", emotion: "neutral" }), "รับเข้าชั้นไหนบ้าง"]);
  assert.match(systemPrompt, /ถามต่อจากบทสนทนาก่อนหน้า/);
  await say("น้องบอท ผมเป็นคนใหม่ โรงอาหารอยู่ตรงไหน");
  assert.deepEqual(asked.at(-1), ["ผมเป็นคนใหม่ โรงอาหารอยู่ตรงไหน"]);
  assert.doesNotMatch(systemPrompt, /ถามต่อจากบทสนทนาก่อนหน้า/);
  assert.equal((await say("น้องบอท")).source, "wake");
  await say("มีสระว่ายน้ำไหม");
  assert.deepEqual(asked.at(-1), ["ผมเป็นคนใหม่ โรงอาหารอยู่ตรงไหน", JSON.stringify({ reply: "คำตอบที่ 3 ครับ", emotion: "neutral" }), "มีสระว่ายน้ำไหม"]);

  ws.close();
  server.close();
});

after(() => {
  llm.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
