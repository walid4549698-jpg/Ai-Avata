import { test } from "node:test";
import assert from "node:assert/strict";
import { detectWakeWord } from "../src/wakeword.js";

const wakeWords = ["น้องบอท", "น้องบอด", "น้องบอส", "น้องบ็อท"];

test("จับคำเรียกตรงตัวต้นประโยค และตัดคำเรียกออก", () => {
  const r = detectWakeWord("น้องบอท ห้องน้ำอยู่ไหน", wakeWords, 0.75);
  assert.equal(r.matched, true);
  assert.equal(r.bare, false);
  assert.equal(r.remainder, "ห้องน้ำอยู่ไหน");
});

test("จับคำเรียกที่อยู่กลางประโยคต้น (สวัสดีน้องบอท...)", () => {
  const r = detectWakeWord("สวัสดีน้องบอทโรงอาหารอยู่ไหน", wakeWords, 0.75);
  assert.equal(r.matched, true);
  assert.ok(r.remainder.includes("โรงอาหาร"));
});

test("คำเรียกคำเดียว (bare) ถือว่า bare=true", () => {
  const r = detectWakeWord("น้องบอท", wakeWords, 0.75);
  assert.equal(r.matched, true);
  assert.equal(r.bare, true);
});

test("คำที่ถอดเสียงเพี้ยนแต่ตรงกับ wakeWords โดยตรง (น้องบอด)", () => {
  const r = detectWakeWord("น้องบอด ห้องสมุดอยู่ไหน", wakeWords, 0.75);
  assert.equal(r.matched, true);
  assert.ok(r.remainder.includes("ห้องสมุด"));
});

test("เสียงคุยกันทั่วไปไม่มีคำเรียก -> ไม่จับ", () => {
  const r = detectWakeWord("วันนี้อากาศร้อนมากเลยนะ", wakeWords, 0.75);
  assert.equal(r.matched, false);
});

test("คำเรียกเพี้ยนมากเกินไป (ไม่ผ่าน wakeMatch) -> ไม่จับ", () => {
  const r = detectWakeWord("ปลาทูทอด", wakeWords, 0.75);
  assert.equal(r.matched, false);
});
