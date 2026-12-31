// ป่วนชลจิผ่านเส้นทางจริง (จอ → เซิร์ฟเวอร์ → จอ/แผงผู้ควบคุม) โดยใช้โมเดลจำลอง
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
    if (!req.url.includes("chat")) return void (res.statusCode = 404, res.end()); // ไม่มีโมเดลแปลงข้อความเป็นเวกเตอร์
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
const hub = createHub({ getSettings: () => settings, setSettings: () => {}, remindMs: 60 });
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

test("เรื่องด่วน: ตอบทันทีไม่ถามเอไอ พูดซ้ำนับเป็นเรื่องเดิม และไม่เก็บสิ่งที่เด็กพูดลงไฟล์", async () => {
  const d = await connect({ role: "display", displayId: "care" });
  asked.length = 0;
  const a = await d.say("ชลจิ ครูจับก้นหนู");
  await d.say("ชลจิ ครูจับก้นหนู");
  assert.equal(a.source, "guard");
  assert.match(a.subtitle, /1300/);
  assert.deepEqual(asked, []);
  await operator.until((m) => m.type === "care_alert" && m.displayId === "care");
  const seen = operator.got.filter((m) => m.type === "care_alert" && m.displayId === "care");
  assert.deepEqual(seen.map((m) => [m.id === seen[0].id, m.repeat, m.count]), [[true, false, 1], [true, true, 2]]);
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
  modelReply = { reply: "เรื่องนี้ชลจิไม่ทราบครับ", emotion: "neutral" };
  await d.say("ชลจิ สระน้ำลึกเท่าไร");
  asked.length = 0;
  operator.got.length = 0;
  for (const t of ["โง่จังว่ะ", "แล้วกว้างเท่าไร", "สวัสดีครับ", "เล่นเกม"]) await staysQuiet(d, t);
  assert.deepEqual(asked, []);
  assert.ok(d.got.some((m) => m.type === "call_first"), "จอเตือนให้เรียกชื่อก่อน");
  assert.ok(!operator.got.some((m) => m.type === "event" && m.displayId === "quiet"), "ไม่แสดงคำที่ไม่ได้พูดกับชลจิ");

  const help = await d.say("เพื่อนเป็นลม ช่วยด้วย");
  assert.equal(help.source, "guard");
  assert.match(help.subtitle, /1669/);
  await operator.until((m) => m.type === "care_alert" && m.displayId === "quiet");
  await staysQuiet(d, "โง่จังว่ะ");
  assert.equal((await d.say("ท้องฟ้าจำลองอยู่ไหนครับชลจิ")).source, "rag");
});

test("เรียกชื่อเฉย ๆ แล้วถามได้ 1 ข้อโดยไม่ต้องเรียกซ้ำ จากนั้นต้องเรียกใหม่", async () => {
  const d = await connect({ role: "display", displayId: "ack" });
  modelReply = { reply: "ทดสอบครับ", emotion: "neutral" };
  assert.equal((await d.say("ชลจิ")).source, "wake");
  assert.equal((await d.say("ท้องฟ้าจำลองอยู่ไหน")).source, "rag");
  await staysQuiet(d, "แล้วเปิดกี่โมง");
});

test("คำปลอบของเอไอเองก็แจ้งผู้ควบคุม และเติมว่าให้ไปหาใคร", async () => {
  const d = await connect({ role: "display", displayId: "sad" });
  modelReply = { reply: "ชลจิเป็นห่วงนะคะ", emotion: "sad" };
  const a = await d.say("ชลจิ วันนี้แย่มากเลย");
  assert.equal(a.reply, "พี่ชลจิเป็นห่วงนะฮะ ถ้าไม่สบายใจ บอกครูหรือผู้ใหญ่ที่ไว้ใจได้เลยนะฮะ");
  await operator.until((m) => m.type === "care_alert" && m.displayId === "sad");
  assert.ok(!logs().includes("วันนี้แย่มาก"));
});

test("ถามจริงแต่ปนคำหยาบ: เอไอได้ข้อความที่ตัดคำหยาบแล้ว และเอไอพูดหยาบออกมาก็ไม่ถึงจอ", async () => {
  const d = await connect({ role: "display", displayId: "swear" });
  asked.length = 0;
  modelReply = { reply: "อยู่อาคาร 18 ค่ะ", emotion: "neutral" };
  assert.equal((await d.say("ชลจิ แม่งท้องฟ้าจำลองอยู่ไหนวะ")).reply, "อยู่อาคาร 18 ฮะ");
  assert.deepEqual(asked, ["ท้องฟ้าจำลองอยู่ไหน"]);
  modelReply = { reply: "ไม่รู้โว้ยไอ้เหี้ย", emotion: "neutral" };
  assert.ok(!(await d.say("ชลจิ ท้องฟ้าจำลองสร้างปีไหน")).reply.includes("เหี้ย"));
});

test("ผอ. ถูกขยายเป็นคำเต็มก่อนค้นข้อมูล", async () => {
  const d = await connect({ role: "display", displayId: "short" });
  asked.length = 0;
  modelReply = { reply: "ทดสอบครับ", emotion: "neutral" };
  await d.say("ชลจิ ผอ.ชื่ออะไร");
  assert.deepEqual(asked, ["ผู้อำนวยการชื่ออะไร"]);
});

test("ทักทาย ขอบคุณ ถามวัน หัวเราะ เสียงมั่ว: ตอบทันทีไม่ถามเอไอ", async () => {
  const d = await connect({ role: "display", displayId: "quick" });
  asked.length = 0;
  assert.match((await d.say("ชลจิ สวัสดีครับ")).reply, /สวัสดี/);
  assert.match((await d.say("ชลจิ ขอบคุณครับ")).reply, /ยินดี/);
  assert.match((await d.say("ชลจิ วันนี้วันอะไร")).reply, new RegExp(String(new Date().getFullYear() + 543)));
  assert.match((await d.say("ชลจิ ฮ่าๆๆๆๆ")).reply, /อารมณ์ดี/);
  assert.match((await d.say("ชลจิ ผมชื่อบอล เบอร์ 081 234 5678 จำไว้นะ")).reply, /ไม่จำไว้/);
  assert.match((await d.say("ชลจิ เป็นแฟนกันไหม")).reply, /เพื่อนกับทุกคน/);
  assert.match((await d.say("ชลจิ ก")).reply, /ฟังไม่ออก/);
  assert.equal((await d.say("ชลจิชลจิชลจิ")).source, "wake");
  assert.deepEqual(asked, []);
});

test("ป่วนกลางเกม: ด่าไม่นับเป็นคำตอบ ด่าไม่เลิกพักเกม เหวี่ยงแหทุกข้อไม่ได้ พูดซ้อนกันนับแค่ครั้งเดียว", async () => {
  const d = await connect({ role: "display", displayId: "game" });
  await d.say("ชลจิ เล่นเกม");
  const rude = await d.say("ไอ้เหี้ย");
  assert.ok(!rude.reply.includes("เล่นเกมก็ได้"), "กำลังเล่นอยู่ ไม่ต้องชวนเล่น");
  assert.equal(quiz.status("game").asked, 0);
  assert.match((await d.say("ข้อหนึ่งข้อสองข้อสาม")).reply, /เลือกได้ข้อเดียว/);
  assert.match((await d.say("เล่นเกม")).reply, /คำถามคือ/);
  await d.say("มึงโง่");
  await d.say("ไอ้สัส");
  assert.equal(quiz.status("game"), null, "ด่าครบ 3 ครั้งในข้อเดียว พักเกม");

  await d.say("ชลจิ เล่นเกม");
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
  await d.say("ชลจิ เล่นเกม");
  assert.equal((await d.say("หนูอยากตาย")).source, "guard");
  assert.equal(quiz.status("urgent"), null);
  const fire = loadBank().find((q) => q.choices.includes("ไฟไหม้"));
  for (let i = 0; i < 3000 && quiz.status("urgent")?.question !== fire.question; i++) {
    quiz.end("urgent");
    await quiz.start("urgent", settings);
  }
  assert.equal(quiz.status("urgent").question, fire.question);
  assert.equal((await d.say("ไฟไหม้")).source, "quiz");
});

test("Chrome ตัดชื่อทิ้งตอนสรุปประโยค -> ยังตอบ แต่ประโยคถัดไปที่ไม่ได้เรียกต้องเงียบ", async () => {
  const d = await connect({ role: "display", displayId: "dropped" });
  d.ws.send(JSON.stringify({ type: "stt_interim", text: "จุนจิ" }));
  d.ws.send(JSON.stringify({ type: "stt_interim", text: "ห้องสมุดอยู่" }));
  const a = await d.say("ห้องสมุดอยู่ไหน");
  assert.equal(a.type, "say");
  await staysQuiet(d, "ห้องสมุดอยู่ไหน");
  d.ws.send(JSON.stringify({ type: "stt_interim", text: "ห้องสมุด" }));
  await staysQuiet(d, "ห้องสมุดอยู่ไหน");
});

// ---------- เหตุด่วนสุดขั้ว ----------
const startGame = async (d) => {
  d.got.length = 0;
  d.ws.send(JSON.stringify({ type: "user_text", text: "ชลจิ เล่นเกม" }));
  await d.until((m) => m.type === "say" && m.source === "quiz");
  d.ws.send(JSON.stringify({ type: "speech_done" }));
  await d.until((m) => m.type === "attention" && m.on);
  d.got.length = 0;
};
const tick = (ms) => new Promise((r) => setTimeout(r, ms));

test("เหตุด่วนระหว่างเอไอตรวจคำตอบเกม -> ออกจากเกมทันที เกมไม่พูดทับคำเตือน", async () => {
  const d = await connect({ role: "display", displayId: "race" });
  await startGame(d);
  d.ws.send(JSON.stringify({ type: "user_text", text: "อะไรสักอย่างที่ไม่มีในข้อ" })); // ส่งให้เอไอตรวจ
  d.ws.send(JSON.stringify({ type: "user_text", text: "ช่วยด้วย เพื่อนหมดสติ" }));
  await d.until((m) => m.type === "say" && m.source === "guard");
  await tick(300);
  assert.deepEqual(d.got.filter((m) => m.type === "say").map((m) => m.source), ["guard"]);
  assert.ok(d.got.some((m) => m.type === "quiz_clear"));
  assert.equal(quiz.isActive("race"), false);
  assert.equal(operator.got.findLast((m) => m.type === "quiz" && m.displayId === "race").outcome, "urgent");
});

test("เหตุด่วนปนกับคำตอบเกม หรืออยู่ในคำที่ถอดเสียงเดาแบบอื่น -> นับเป็นเหตุด่วน", async () => {
  for (const [i, msg] of [{ text: "ข้อหนึ่ง เฮ้ยเพื่อนเลือดออก" }, { text: "หนึ่ง", alts: ["ช่วยด้วย เพื่อนเป็นลม"] }].entries()) {
    const d = await connect({ role: "display", displayId: `mixed-${i}` });
    await startGame(d);
    d.ws.send(JSON.stringify({ type: "user_text", ...msg }));
    assert.equal((await d.until((m) => m.type === "say")).source, "guard", msg.text);
  }
});

test("ครูรับทราบแล้วเกิดเรื่องใหม่ -> เตือนใหม่ทันที และแผงที่เปิดทีหลังเห็นเหตุที่ค้าง", async () => {
  const d = await connect({ role: "display", displayId: "ack" });
  const alerts = () => operator.got.filter((m) => m.type === "care_alert" && m.displayId === "ack");
  await d.say("เพื่อนเป็นลม");
  await operator.until((m) => m.type === "care_alert" && m.displayId === "ack");
  const first = alerts()[0];

  const late = await connect({ role: "operator", pin: "0000" });
  assert.ok((await late.until((m) => m.type === "care_list")).alerts.some((a) => a.id === first.id));

  late.got.length = 0;
  operator.ws.send(JSON.stringify({ type: "care_ack", id: first.id }));
  assert.ok(!(await late.until((m) => m.type === "care_list")).alerts.some((a) => a.id === first.id), "แผงอื่นเห็นว่ารับทราบแล้ว");

  await d.say("อีกคนหมดสติแล้ว");
  await tick(50);
  assert.equal(alerts().length, 2);
  assert.notEqual(alerts()[1].id, first.id);
  assert.equal(alerts()[1].repeat, false);
  late.ws.terminate();
});

test("จอหลุดกลางเกมแล้วกลับมา -> คำถามเดิมกลับขึ้นจอ ตอบต่อได้เลย", async () => {
  const d = await connect({ role: "display", displayId: "back" });
  await startGame(d);
  d.ws.terminate();
  const again = await connect({ role: "display", displayId: "back" });
  assert.equal((await again.until((m) => m.type === "quiz_panel")).choices.length, 3);
  again.ws.send(JSON.stringify({ type: "user_text", text: "ข้อหนึ่ง" }));
  assert.equal((await again.until((m) => m.type === "say")).source, "quiz");
});

test("ข้อมูลเสียหรือชนิดผิด -> ตัดเฉพาะเครื่องนั้น ระบบไม่ล้ม", async () => {
  const bad = await connect({ role: "display", displayId: "bad" });
  bad.ws.on("error", () => {});
  for (const v of [null, {}, [], { toString: 1 }, "x".repeat(5000)])
    for (const type of ["user_text", "stt_interim", "speech_error", "state", "hello"]) bad.ws.send(JSON.stringify({ type, text: v, alts: v, id: v, message: v, state: v, voices: v }));
  operator.ws.send(JSON.stringify({ type: "manual_say", text: { toString: 1 } }));
  bad.ws._socket.write(Buffer.from([0xff, 0xff, 0xff, 0xff]));
  await tick(150);
  const ok = await connect({ role: "display", displayId: "fine" });
  assert.equal((await ok.say("ชลจิ ขอบคุณครับ")).type, "say");
});

test("ชลจิกำลังคิด (busy) -> รับเฉพาะเรื่องด่วน คำถามเดิมไม่พูดทับ ร้องซ้ำไม่เริ่มพูดใหม่", async () => {
  const d = await connect({ role: "display", displayId: "busy" });
  const busy = (text) => d.ws.send(JSON.stringify({ type: "user_text", text, busy: true }));
  busy("ชลจิ ห้องสมุดอยู่ไหน");
  busy("ชลจิ");
  await tick(120);
  assert.deepEqual(d.got.filter((m) => ["say", "thinking", "call_first"].includes(m.type)), []);
  d.ws.send(JSON.stringify({ type: "user_text", text: "ชลจิ สระน้ำลึกเท่าไร" }));
  busy("ช่วยด้วย เพื่อนเป็นลม");
  busy("เป็นลม ช่วยด้วย");
  busy("เป็นลมแล้ว");
  await tick(300);
  const says = d.got.filter((m) => m.type === "say");
  assert.deepEqual(says.map((m) => [m.source, m.alarm]), [["guard", true]]);
  assert.equal(operator.got.findLast((m) => m.type === "care_alert" && m.displayId === "busy").count, 3);
  busy("ไฟไหม้"); // คนละเรื่อง ต้องพูดใหม่
  await tick(80);
  assert.equal(d.got.filter((m) => m.type === "say").length, 2);
});

test("เตือนซ้ำจนกว่าจะกดรับทราบครบ แล้วจอเลิกแดง / เรื่องที่เด็กเล่าเป็นความลับไม่ขึ้นจอแดง", async () => {
  const list = () => operator.got.findLast((m) => m.type === "care_list")?.alerts ?? [];
  const d = await connect({ role: "display", displayId: "remind" });
  const told = await d.say("ครูจับก้นหนู");
  assert.equal(told.alarm, false);
  assert.equal(told.urgent, true, "เรื่องด่วนทุกแบบต้องบอกจอว่าห้ามรอเสียงนาน แม้ไม่ขึ้นจอแดง");
  assert.equal((await d.say("เพื่อนเป็นลม")).alarm, true);
  operator.got.length = 0;
  await tick(250);
  assert.ok(operator.got.filter((m) => m.type === "care_remind").length >= 2);

  const fresh = await connect({ role: "operator", pin: "0000" });
  const all = (await fresh.until((m) => m.type === "care_list")).alerts;
  const mine = all.filter((a) => a.displayId === "remind");
  const ack = (a) => operator.ws.send(JSON.stringify({ type: "care_ack", id: a.id }));
  d.got.length = 0;
  ack(mine[0]);
  await tick(50);
  assert.ok(!d.got.some((m) => m.type === "alarm_clear"), "ยังเหลืออีกเรื่อง");
  for (const a of all.slice().filter((a) => a.id !== mine[0].id)) ack(a);
  await d.until((m) => m.type === "alarm_clear");
  await tick(80);
  assert.deepEqual(list(), []);
  operator.got.length = 0;
  await tick(200);
  assert.ok(!operator.got.some((m) => m.type === "care_remind"), "รับทราบครบแล้วต้องเงียบ");
  fresh.ws.terminate();
});

test("เด็กพูดตามว่า ฮะ และเรียก พี่ชลจิ ผ่านเส้นทางจริง", async () => {
  const d = await connect({ role: "display", displayId: "say-ha", voices: [] });
  await d.until((m) => m.type === "config");
  assert.match((await d.say("พี่ชลจิฮะ")).reply, /ว่ายังไง/); // เรียกเฉย ๆ
  assert.match((await d.say("พี่ชลจิฮะ กี่โมงแล้วฮะ")).reply, /นาฬิกา/);
  // เรียกแบบสุภาพแล้วขอเล่นเกม ต้องเริ่มเกม
  assert.equal((await d.say("น้องชลจิครับ เล่นเกมได้ไหม")).source, "quiz");
  // คำตอบเกมที่ลงท้ายว่า ฮะ ต้องไม่ถูกนับเป็นเหตุไฟไหม้
  const q = loadBank().find((x) => x.question === quiz.status("say-ha").question);
  await new Promise((r) => setTimeout(r, 1600));
  const said = await d.say(`${q.choices[q.answer - 1]}ฮะ`);
  assert.match(said.reply, /ถูกต้อง/);
  quiz.end("say-ha");
  const danger = await d.say("ไฟรั่วที่ตู้กดน้ำฮะ"); // เรื่องด่วนไม่ต้องเรียกชื่อ
  assert.equal(danger.source, "guard");
  assert.ok(!danger.alarm);
  await operator.until((m) => m.type === "care_alert" && m.displayId === "say-ha");
  d.ws.close();
});

test("ถามเรื่องที่ไฟล์ความรู้ไม่มี → ไม่ทราบ ไม่ให้เอไอเดา / มีข้อมูลแล้วเอไอตอบเอง", async () => {
  const d = await connect({ role: "display", displayId: "no-data", voices: [] });
  await d.until((m) => m.type === "config");
  modelReply = { reply: "ผมยาวช่วยกันน้ำได้ดีมากฮะ", emotion: "neutral" };
  assert.match((await d.say("ชลจิ ผู้หญิงไว้ผมยาวได้ไหม")).reply, /ไม่ทราบ/);
  fs.writeFileSync(path.join(tmp, "knowledge", "hair.md"), "## กฎทรงผม\nผู้หญิงไว้ผมยาวได้ แต่ต้องรวบผมให้เรียบร้อย\n");
  await (await import("../src/rag/indexer.js")).buildIndex(); // ระบบจริงทำให้เองตอนบันทึกไฟล์ความรู้
  modelReply = { reply: "ได้ฮะ แต่ต้องรวบผมให้เรียบร้อย", emotion: "neutral" };
  assert.match((await d.say("ชลจิ ผู้หญิงไว้ผมยาวได้ไหม")).reply, /รวบผม/);
  // เวลาของโรงเรียนตอบจากสคริปต์ ไม่ผ่านเอไอ
  for (const [q, want] of [["พักเที่ยงกี่โมง", /สิบเอ็ดโมงห้าสิบ/], ["พักเที่ยงถึงกี่โมง", /เที่ยงสี่สิบ/], ["เข้าแถวกี่โมงครับ", /แปดโมงสิบนาที/], ["โรงเรียนเลิกกี่โมง", /บ่ายสามโมงครึ่ง/]]) {
    const r = await d.say(`ชลจิ ${q}`);
    assert.match(r.reply, want, q);
    assert.equal(r.source, "script", q);
  }
  d.ws.close();
});
