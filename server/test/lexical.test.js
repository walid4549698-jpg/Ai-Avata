import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeThai, similarity } from "../src/rag/lexical.js";

test("normalizeThai ตัดช่องว่างและคำลงท้ายสุภาพ", () => {
  assert.equal(normalizeThai("โรงเรียน เปิด กี่ โมง ครับ"), "โรงเรียนเปิดกี่โมง");
  assert.equal(normalizeThai("ห้องน้ำอยู่ไหนคะ"), "ห้องน้ำอยู่ไหน");
});

test("similarity ให้คะแนนสูงกับประโยคที่ใกล้เคียงกันมาก", () => {
  const score = similarity("โรงเรียนเปิดกี่โมง", "โรงเรียนเปิดกี่โมงครับ");
  assert.ok(score >= 0.8, `score=${score}`);
});

test("similarity ให้คะแนนต่ำกับประโยคที่ไม่เกี่ยวข้อง", () => {
  const score = similarity("โรงเรียนเปิดกี่โมง", "อยากกินข้าวที่ไหนดี");
  assert.ok(score < 0.5, `score=${score}`);
});
