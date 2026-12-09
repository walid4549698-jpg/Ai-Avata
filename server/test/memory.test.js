import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

const mockServer = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const parsed = JSON.parse(body);
    const userMsg = parsed.messages.find((m) => m.role === "user").content;
    // จำลองการเขียนคำถามใหม่แบบง่ายๆ: ต่อหัวข้อจากคำถามก่อนหน้าเข้ากับ "วันเสาร์"
    const standalone = userMsg.includes("วันเสาร์ล่ะ") ? "ห้องสมุดเปิดวันเสาร์กี่โมง" : userMsg;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ standalone }) } }] } ));
  });
});
await new Promise((resolve) => mockServer.listen(0, resolve));
const port = mockServer.address().port;
process.env.LLM_BASE_URL = `http://127.0.0.1:${port}/v1`;

const memory = await import("../src/memory.js");

test("isFollowUpCandidate: ข้อความสั้นหรือมีคำชี้ย้อนถือเป็นคำถามต่อ", () => {
  assert.equal(memory.isFollowUpCandidate("แล้ววันเสาร์ล่ะ"), true);
  assert.equal(memory.isFollowUpCandidate("โรงเรียนเปิดกี่โมงครับ"), false);
});

test("ด่านเวลา: ยังไม่มี speech_done มาก่อน -> คำถามเดี่ยว", async () => {
  const displayId = "test-display-1";
  memory.reset(displayId);
  const r = await memory.resolveQuestion(displayId, "ห้องสมุดเปิดกี่โมง", { memoryWindowSec: 25, memoryTurns: 2 });
  assert.equal(r.standalone, "ห้องสมุดเปิดกี่โมง");
  assert.equal(r.usedMemory, false);
});

test("ถามต่อภายในเวลา -> เขียนคำถามใหม่โดยใช้หัวข้อก่อนหน้า", async () => {
  const displayId = "test-display-2";
  memory.reset(displayId);
  const settings = { memoryWindowSec: 25, memoryTurns: 2 };
  const first = await memory.resolveQuestion(displayId, "ห้องสมุดเปิดกี่โมง", settings);
  memory.commitTurn(displayId, first.standalone, "library-hours", settings);
  memory.noteSpeechDone(displayId);

  const second = await memory.resolveQuestion(displayId, "แล้ววันเสาร์ล่ะ", settings);
  assert.equal(second.usedMemory, true);
  assert.equal(second.standalone, "ห้องสมุดเปิดวันเสาร์กี่โมง");
});

test("รอเกิน memoryWindowSec -> ไม่เขียนคำถามใหม่ (ล้างความจำ)", async () => {
  const displayId = "test-display-3";
  memory.reset(displayId);
  const settings = { memoryWindowSec: 0.05, memoryTurns: 2 }; // 50ms เพื่อให้เทสต์เร็ว
  const first = await memory.resolveQuestion(displayId, "ห้องสมุดเปิดกี่โมง", settings);
  memory.commitTurn(displayId, first.standalone, "library-hours", settings);
  memory.noteSpeechDone(displayId);

  await new Promise((r) => setTimeout(r, 150));

  const second = await memory.resolveQuestion(displayId, "แล้ววันเสาร์ล่ะ", settings);
  assert.equal(second.usedMemory, false);
  assert.equal(second.standalone, "แล้ววันเสาร์ล่ะ");
});

test("คำถามใหม่ไม่เกี่ยวกัน (ไม่ผ่านด่าน ②) -> ตอบแบบเดี่ยว", async () => {
  const displayId = "test-display-4";
  memory.reset(displayId);
  const settings = { memoryWindowSec: 25, memoryTurns: 2 };
  const first = await memory.resolveQuestion(displayId, "ห้องสมุดเปิดกี่โมง", settings);
  memory.commitTurn(displayId, first.standalone, "library-hours", settings);
  memory.noteSpeechDone(displayId);

  const second = await memory.resolveQuestion(displayId, "โรงอาหารอยู่ตรงไหน", settings);
  assert.equal(second.usedMemory, false);
  assert.equal(second.standalone, "โรงอาหารอยู่ตรงไหน");
});

test("commitTurn ไม่เก็บชื่อ/เบอร์โทรที่หลุดมา (ถูก scrub ก่อนเก็บ)", () => {
  const displayId = "test-display-5";
  memory.reset(displayId);
  memory.commitTurn(displayId, "ผมชื่อสมชายครับ เบอร์ 0812345678", null, { memoryTurns: 2 });
  const turns = memory.getTurns(displayId);
  assert.ok(!turns[0].question.includes("สมชาย"));
  assert.ok(!turns[0].question.includes("0812345678"));
});

test("cleanup mock server", (t) => {
  mockServer.close();
});
