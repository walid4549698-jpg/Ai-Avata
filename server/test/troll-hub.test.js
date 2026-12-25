// ป่วนน้องบอทผ่านเส้นทางจริง (จอ → เซิร์ฟเวอร์ → จอ/แผงผู้ควบคุม) โดยใช้โมเดลจำลอง
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket } from "ws";

const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "data");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "avatar-troll-"));
for (const d of ["scripts", "knowledge", "quiz"]) fs.cpSync(path.join(dataDir, d), path.join(tmp, d), { recursive: true });

// โมเดลจำลอง: จดว่าได้รับข้อความอะไร แล้วตอบตาม modelReply
let modelReply = { reply: "ทดสอบค่ะ", emotion: "neutral" };
const asked = [];
const llm = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    asked.push(JSON.parse(body).messages.at(-1).content);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(modelReply) } }] }));
  });
});
await new Promise((r) => llm.listen(0, r));
Object.assign(process.env, { DATA_DIR: tmp, TTS_VOICE: "browser", OPERATOR_PIN: "0000", LLM_BASE_URL: `http://localhost:${llm.address().port}/v1` });

const { createHub } = await import("../src/ws-hub.js");
const { DEFAULT_SETTINGS } = await import("../src/store/settings.js");
const quiz = await import("../src/quiz.js");
const { loadBank } = await import("../src/quiz-bank.js");

const settings = { ...DEFAULT_SETTINGS, listenGate: "wakeword" };
const hub = createHub({ getSettings: () => settings, setSettings: () => {} });
const server = http.createServer();
const wss = new WebSocketServer({ server, path: "/ws" });
hub.attach(wss);
await new Promise((r) => server.listen(0, r));

async function connect(hello) {
  const ws = new WebSocket(`ws://localhost:${server.address().port}/ws`);
  const got = [];
  ws.on("message", (m) => got.push(JSON.parse(m)));
  await new Promise((r) => ws.on("open", r));
  ws.send(JSON.stringify({ type: "hello", ...hello }));
  const until = async (find, ms = 3000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 10))) {
      const hit = got.find(find);
      if (hit) return hit;
    }
    throw new Error("รอข้อความนานเกินไป");
  };
  return { ws, got, until, say: async (text) => {
    got.length = 0;
    ws.send(JSON.stringify({ type: "user_text", text }));
    const d = await until((m) => m.type === "say" || m.type === "error");
    ws.send(JSON.stringify({ type: "speech_done" }));
    await until((m) => m.type === "attention");
    return d;
  } };
}
const operator = await connect({ role: "operator", pin: "0000" });
await operator.until((m) => m.type === "hello_ok");

after(() => {
  for (const c of wss.clients) c.terminate();
  server.close();
  llm.close();
  llm.closeAllConnections();
  fs.rmSync(tmp, { recursive: true, force: true });
});
const logs = () => fs.readdirSync(path.join(tmp, "logs")).map((f) => fs.readFileSync(path.join(tmp, "logs", f), "utf8")).join("");

test("เรื่องด่วน: ตอบทันทีไม่ถามเอไอ แจ้งผู้ควบคุมครั้งเดียวแม้พูดซ้ำ และไม่เก็บสิ่งที่เด็กพูดลงไฟล์", async () => {
  const d = await connect({ role: "display", displayId: "care" });
  asked.length = 0;
  const a = await d.say("น้องบอท ครูจับก้นหนู");
  await d.say("น้องบอท ครูจับก้นหนู");
  assert.equal(a.source, "guard");
  assert.match(a.subtitle, /1300/);
  assert.deepEqual(asked, []);
  await operator.until((m) => m.type === "care_alert" && m.displayId === "care");
  assert.equal(operator.got.filter((m) => m.type === "care_alert" && m.displayId === "care").length, 1);
  assert.ok(!logs().includes("จับก้น"));
});

/** พูดแล้วต้องเงียบ: ไม่มีคำตอบ ไม่ขึ้นท่าคิด */
async function staysQuiet(d, text) {
  d.got.length = 0;
  d.ws.send(JSON.stringify({ type: "user_text", text }));
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(d.got.filter((m) => ["say", "thinking", "error"].includes(m.type)), [], text);
}

test("ไม่เรียกชื่อ = เงียบ แม้เพิ่งตอบจบ แต่เรื่องฉุกเฉินตอบได้เลย", async () => {
  const d = await connect({ role: "display", displayId: "quiet" });
  await staysQuiet(d, "โง่จังว่ะ");
  modelReply = { reply: "เรื่องนี้น้องบอทไม่ทราบครับ", emotion: "neutral" };
  await d.say("น้องบอท สระน้ำลึกเท่าไร");
  asked.length = 0;
  operator.got.length = 0;
  for (const t of ["โง่จังว่ะ", "แล้วกว้างเท่าไร", "สวัสดีครับ", "เล่นเกม"]) await staysQuiet(d, t);
  assert.deepEqual(asked, []);
  assert.ok(d.got.some((m) => m.type === "call_first"), "จอเตือนให้เรียกชื่อก่อน");
  assert.ok(!operator.got.some((m) => m.type === "event" && m.displayId === "quiet"), "ไม่แสดงคำที่ไม่ได้พูดกับน้องบอท");

  const help = await d.say("เพื่อนเป็นลม ช่วยด้วย");
  assert.equal(help.source, "guard");
  assert.match(help.subtitle, /1669/);
  await operator.until((m) => m.type === "care_alert" && m.displayId === "quiet");
  await staysQuiet(d, "โง่จังว่ะ");
  assert.equal((await d.say("ท้องฟ้าจำลองอยู่ไหนครับน้องบอท")).source, "rag");
});

test("เรียกชื่อเฉย ๆ แล้วถามได้ 1 ข้อโดยไม่ต้องเรียกซ้ำ จากนั้นต้องเรียกใหม่", async () => {
  const d = await connect({ role: "display", displayId: "ack" });
  modelReply = { reply: "ทดสอบครับ", emotion: "neutral" };
  assert.equal((await d.say("น้องบอท")).source, "wake");
  assert.equal((await d.say("ท้องฟ้าจำลองอยู่ไหน")).source, "rag");
  await staysQuiet(d, "แล้วเปิดกี่โมง");
});

test("คำปลอบของเอไอเองก็แจ้งผู้ควบคุม และเติมว่าให้ไปหาใคร", async () => {
  const d = await connect({ role: "display", displayId: "sad" });
  modelReply = { reply: "น้องบอทเป็นห่วงนะคะ", emotion: "sad" };
  const a = await d.say("น้องบอท วันนี้แย่มากเลย");
  assert.equal(a.reply, "น้องบอทเป็นห่วงนะครับ ถ้าไม่สบายใจ บอกครูหรือผู้ใหญ่ที่ไว้ใจได้เลยนะครับ");
  await operator.until((m) => m.type === "care_alert" && m.displayId === "sad");
  assert.ok(!logs().includes("วันนี้แย่มาก"));
});

test("ถามจริงแต่ปนคำหยาบ: เอไอได้ข้อความที่ตัดคำหยาบแล้ว และเอไอพูดหยาบออกมาก็ไม่ถึงจอ", async () => {
  const d = await connect({ role: "display", displayId: "swear" });
  asked.length = 0;
  modelReply = { reply: "อยู่อาคาร 18 ค่ะ", emotion: "neutral" };
  assert.equal((await d.say("น้องบอท แม่งท้องฟ้าจำลองอยู่ไหนวะ")).reply, "อยู่อาคาร 18 ครับ");
  assert.deepEqual(asked, ["ท้องฟ้าจำลองอยู่ไหน"]);
  modelReply = { reply: "ไม่รู้โว้ยไอ้เหี้ย", emotion: "neutral" };
  assert.ok(!(await d.say("น้องบอท ท้องฟ้าจำลองสร้างปีไหน")).reply.includes("เหี้ย"));
});

test("ผอ. ถูกขยายเป็นคำเต็มก่อนค้นข้อมูล", async () => {
  const d = await connect({ role: "display", displayId: "short" });
  asked.length = 0;
  modelReply = { reply: "ทดสอบครับ", emotion: "neutral" };
  await d.say("น้องบอท ผอ.ชื่ออะไร");
  assert.deepEqual(asked, ["ผู้อำนวยการชื่ออะไร"]);
});

test("ทักทาย ขอบคุณ ถามวัน หัวเราะ เสียงมั่ว: ตอบทันทีไม่ถามเอไอ", async () => {
  const d = await connect({ role: "display", displayId: "quick" });
  asked.length = 0;
  assert.match((await d.say("น้องบอท สวัสดีครับ")).reply, /สวัสดี/);
  assert.match((await d.say("น้องบอท ขอบคุณครับ")).reply, /ยินดี/);
  assert.match((await d.say("น้องบอท วันนี้วันอะไร")).reply, new RegExp(String(new Date().getFullYear() + 543)));
  assert.match((await d.say("น้องบอท ฮ่าๆๆๆๆ")).reply, /อารมณ์ดี/);
  assert.match((await d.say("น้องบอท ผมชื่อบอล เบอร์ 081 234 5678 จำไว้นะ")).reply, /ไม่จำไว้/);
  assert.match((await d.say("น้องบอท เป็นแฟนกันไหม")).reply, /เพื่อนกับทุกคน/);
  assert.match((await d.say("น้องบอท ก")).reply, /ฟังไม่ออก/);
  assert.equal((await d.say("น้องบอทน้องบอทน้องบอท")).source, "wake");
  assert.deepEqual(asked, []);
});

test("ป่วนกลางเกม: ด่าไม่นับเป็นคำตอบ ด่าไม่เลิกพักเกม เหวี่ยงแหทุกข้อไม่ได้ พูดซ้อนกันนับแค่ครั้งเดียว", async () => {
  const d = await connect({ role: "display", displayId: "game" });
  await d.say("น้องบอท เล่นเกม");
  const rude = await d.say("ไอ้เหี้ย");
  assert.ok(!rude.reply.includes("เล่นเกมก็ได้"), "กำลังเล่นอยู่ ไม่ต้องชวนเล่น");
  assert.equal(quiz.status("game").asked, 0);
  assert.match((await d.say("ข้อหนึ่งข้อสองข้อสาม")).reply, /เลือกได้ข้อเดียว/);
  assert.match((await d.say("เล่นเกม")).reply, /คำถามคือ/);
  await d.say("มึงโง่");
  await d.say("ไอ้สัส");
  assert.equal(quiz.status("game"), null, "ด่าครบ 3 ครั้งในข้อเดียว พักเกม");

  await d.say("น้องบอท เล่นเกม");
  modelReply = { kind: "answer", choice: 0 };
  d.got.length = 0;
  for (const t of ["ลิโดเคน", "แฮมเบอร์เกอร์", "ยาสีฟัน"]) d.ws.send(JSON.stringify({ type: "user_text", text: t }));
  await d.until((m) => m.type === "say");
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(d.got.filter((m) => m.type === "say").length, 1);
  assert.equal(quiz.status("game").asked, 1);
});

test("เรื่องด่วนกลางเกม: หยุดเกมแล้วตอบเรื่องนั้น แต่คำตอบของเกมที่บังเอิญเป็นคำอันตราย (ไฟไหม้) ยังนับเป็นคำตอบ", async () => {
  const d = await connect({ role: "display", displayId: "urgent" });
  await d.say("น้องบอท เล่นเกม");
  assert.equal((await d.say("หนูอยากตาย")).source, "guard");
  assert.equal(quiz.status("urgent"), null);
  const fire = loadBank().find((q) => q.choices.includes("ไฟไหม้"));
  for (let i = 0; i < 60 && quiz.status("urgent")?.question !== fire.question; i++) {
    quiz.end("urgent");
    await quiz.start("urgent", settings);
  }
  assert.equal(quiz.status("urgent").question, fire.question);
  assert.equal((await d.say("ไฟไหม้")).source, "quiz");
});
