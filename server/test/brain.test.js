import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSystemPrompt } from "../src/brain.js";

test("buildSystemPrompt ใช้เนื้อหาเต็มของ chunk ไม่ใช่แค่ preview 160 ตัวอักษร", () => {
  const longText = "ก".repeat(480) + "คำท้ายสุดของท่อนความรู้ที่ควรเห็นในพรอมป์";
  const preview = longText.slice(0, 160);
  const chunk = { source: "knowledge:test#0", text: longText, preview, score: 0.9 };

  const prompt = buildSystemPrompt([chunk]);
  assert.ok(prompt.includes("คำท้ายสุดของท่อนความรู้ที่ควรเห็นในพรอมป์"));
  assert.ok(prompt.includes(longText));
});

test("buildSystemPrompt ไม่มีข้อมูลที่เกี่ยวข้องเมื่อไม่มี chunks", () => {
  const prompt = buildSystemPrompt([]);
  assert.ok(prompt.includes("ไม่มีข้อมูลที่เกี่ยวข้อง"));
});
