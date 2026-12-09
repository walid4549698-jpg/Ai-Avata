import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

// ตั้งค่า LLM_BASE_URL ให้ชี้ไป mock server ก่อน import src/llm.js (config.js อ่าน env ครั้งแรกที่ import)
const mockServer = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        choices: [{ message: { content: '{"reply":"สวัสดีครับ","emotion":"happy"}' } }],
      })
    );
  });
});
await new Promise((resolve) => mockServer.listen(0, resolve));
const mockPort = mockServer.address().port;
process.env.LLM_BASE_URL = `http://127.0.0.1:${mockPort}/v1`;
process.env.LLM_TIMEOUT_MS = "5000";

const { sanitizeReply, parseModelContent, askLLM } = await import("../src/llm.js");

test("sanitizeReply ลบ think/emoji/*/# และตัด 400 ตัวอักษร", () => {
  const input = "<think>คิดก่อน</think>สวัสดี*ครับ#😀 " + "ก".repeat(500);
  const out = sanitizeReply(input);
  assert.ok(!out.includes("<think>"));
  assert.ok(!out.includes("*"));
  assert.ok(!out.includes("#"));
  assert.ok(!out.includes("😀"));
  assert.ok(out.length <= 400);
});

test("parseModelContent รับ JSON ปกติ", () => {
  const r = parseModelContent('{"reply":"สวัสดีครับ","emotion":"happy"}');
  assert.equal(r.reply, "สวัสดีครับ");
  assert.equal(r.emotion, "happy");
});

test("parseModelContent emotion ผิด -> neutral", () => {
  const r = parseModelContent('{"reply":"สวัสดีครับ","emotion":"angry"}');
  assert.equal(r.emotion, "neutral");
});

test("parseModelContent JSON พัง แต่มี {...} แทรกอยู่ -> ดึงมาได้", () => {
  const r = parseModelContent('นี่คือคำตอบ {"reply":"สวัสดีครับ","emotion":"neutral"} จบ');
  assert.equal(r.reply, "สวัสดีครับ");
});

test("parseModelContent พังหมด -> ใช้ข้อความดิบเป็น reply, emotion neutral", () => {
  const r = parseModelContent("ข้อความดิบไม่ใช่ json");
  assert.equal(r.reply, "ข้อความดิบไม่ใช่ json");
  assert.equal(r.emotion, "neutral");
});

test("askLLM เรียก mock LM Studio แล้ว parse คำตอบได้", async (t) => {
  const result = await askLLM({ systemPrompt: "sys", userText: "สวัสดี", temperature: 0.5 });
  assert.equal(result.ok, true);
  assert.equal(result.reply, "สวัสดีครับ");
  assert.equal(result.emotion, "happy");
  t.after(() => mockServer.close());
});
