// บั๊ก 1: โมเดลตอบว่าง (คิดจนหมดโควตา) ต้องไม่ถูกนับว่าสำเร็จ + ส่ง reasoning_effort ไปปิดการคิด
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

let nextContent = "";
let queue = []; // คำตอบตามลำดับ (หมดแล้วใช้ nextContent)
let calls = 0;
let lastBody = null;
const mockServer = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    lastBody = JSON.parse(body);
    calls++;
    const content = queue.length ? queue.shift() : nextContent;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
});
await new Promise((resolve) => mockServer.listen(0, resolve));
process.env.LLM_BASE_URL = `http://127.0.0.1:${mockServer.address().port}/v1`;
process.env.LLM_TIMEOUT_MS = "5000";
delete process.env.LLM_REASONING_EFFORT;

const { askLLM, rewriteStandalone, withReasoning, sanitizeReply, ERROR_MESSAGES } = await import("../src/llm.js");

test("content ว่าง -> ok:false errorKey empty", async () => {
  nextContent = "";
  const r = await askLLM({ systemPrompt: "s", userText: "u" });
  assert.deepEqual(r, { ok: false, errorKey: "empty" });
  assert.ok(ERROR_MESSAGES.empty);
});

test("content null -> empty (ไม่ใช่คำว่า null)", async () => {
  nextContent = null;
  const r = await askLLM({ systemPrompt: "s", userText: "u" });
  assert.equal(r.errorKey, "empty");
});

test("มีแต่ <think> -> empty", async () => {
  nextContent = "<think>กำลังคิด</think>";
  assert.equal((await askLLM({ systemPrompt: "s", userText: "u" })).errorKey, "empty");
  nextContent = "<think>คิดค้างไม่มีแท็กปิด";
  assert.equal((await askLLM({ systemPrompt: "s", userText: "u" })).errorKey, "empty");
});

test("JSON ที่ reply ว่าง -> empty", async () => {
  nextContent = '{"reply":"   ","emotion":"happy"}';
  assert.equal((await askLLM({ systemPrompt: "s", userText: "u" })).errorKey, "empty");
});

test("คำขอส่ง reasoning_effort none และ max_tokens พอสำหรับโมเดลที่คิดก่อนตอบ", async () => {
  nextContent = '{"reply":"สวัสดีครับ","emotion":"happy"}';
  const r = await askLLM({ systemPrompt: "s", userText: "u" });
  assert.equal(r.ok, true);
  assert.equal(lastBody.reasoning_effort, "none");
  assert.ok(lastBody.max_tokens >= 1000);
});

test("rewriteStandalone ก็ส่ง reasoning_effort และ max_tokens 200", async () => {
  nextContent = '{"standalone":"วันเสาร์โรงเรียนเปิดไหม"}';
  const r = await rewriteStandalone({ history: ["โรงเรียนเปิดกี่โมง"], newText: "แล้ววันเสาร์ล่ะ" });
  assert.equal(r.ok, true);
  assert.equal(lastBody.reasoning_effort, "none");
  assert.equal(lastBody.max_tokens, 200);
});

test("withReasoning ค่าว่าง -> ไม่ใส่ฟิลด์", () => {
  assert.ok(!("reasoning_effort" in withReasoning({}, "")));
  assert.ok(!("reasoning_effort" in withReasoning({}, "  ")));
  assert.equal(withReasoning({}, "low").reasoning_effort, "low");
});

test("sanitizeReply ตัด <think> ที่ไม่มีแท็กปิด แต่เก็บข้อความก่อนหน้า", () => {
  assert.equal(sanitizeReply("สวัสดีครับ<think>คิดต่อ..."), "สวัสดีครับ");
});


test("คำตอบแรกถูกตัดจนใช้ไม่ได้ -> ถามซ้ำหนึ่งครั้งแล้วได้คำตอบ", async () => {
  calls = 0;
  queue = ['{ "reply": "โรงเรียนเปิดสอนถึงมัธยมศึกษาปี'];
  nextContent = '{"reply":"เปิดสอนถึงมัธยมปลายครับ","emotion":"happy"}';
  const r = await askLLM({ systemPrompt: "s", userText: "u" });
  assert.deepEqual(r, { ok: true, reply: "เปิดสอนถึงมัธยมปลายครับ", emotion: "happy" });
  assert.equal(calls, 2);
});

test("ถูกตัดทั้งสองครั้ง -> empty ไม่ถามวนไม่จบ และไม่คืน JSON ดิบ", async () => {
  calls = 0;
  nextContent = '{ "reply": "โรงเรียนเปิดสอนถึงมัธยมศึกษาปี';
  assert.deepEqual(await askLLM({ systemPrompt: "s", userText: "u" }), { ok: false, errorKey: "empty" });
  assert.equal(calls, 2);
});

test("ปิด mock", () => mockServer.close());
