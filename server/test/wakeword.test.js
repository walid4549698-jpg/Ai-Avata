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

test("ตัวถอดเสียงเขียนชื่อเป็นแบบอื่น (รวมภาษาอังกฤษ) -> จับได้ และเหลือแต่คำถาม", () => {
  for (const name of ["น้อง bot", "น้อง Bot", "น้อง boss", "น้องบอล", "น้องปอด", "ลองบอท", "นองบอท", "Nong Bot", "น้องบ๊อบ"]) {
    const r = detectWakeWord(`${name} ห้องน้ำอยู่ไหน`, wakeWords, 0.75);
    assert.equal(r.matched, true, name);
    assert.equal(r.remainder, "ห้องน้ำอยู่ไหน", name);
  }
  for (const t of ["น้องไปไหนมา", "น้องสาวผมเรียนที่นี่", "ห้องน้ำอยู่ไหน", "boss อยู่ไหน"]) assert.equal(detectWakeWord(t, wakeWords, 0.75).matched, false, t);
});

test("คำที่เสียงคล้ายแต่ไม่ใช่การเรียกน้องบอท ไม่ปลุก และตะโกนเรียกซ้ำ ๆ นับเป็นการเรียกเฉย ๆ", () => {
  const words = ["น้องบอท", "น้องบอด", "น้องบอส", "น้องบ็อท"];
  for (const t of ["น้องบอกว่าอยากกลับบ้าน", "น้องบอกแม่แล้ว", "น้องบอย มานี่", "น้องบอมกินข้าว", "น้องปอ", "ลองบอกหน่อย", "ของบอลอยู่ไหน"]) assert.equal(detectWakeWord(t, words, 0.75).matched, false, t);
  for (const t of ["น้องบอทน้องบอทน้องบอท", "เฮ้ย น้องบอทเว้ย", "น้องบอทจ๋า", "น้องบอทๆๆ"]) assert.equal(detectWakeWord(t, words, 0.75).bare, true, t);
  assert.equal(detectWakeWord("น้องบอท น้องบอท ห้องน้ำอยู่ไหน", words, 0.75).remainder, "ห้องน้ำอยู่ไหน");
});

test("ชื่ออยู่ตรงไหนของประโยคก็ได้ รวมแบบเสียงเพี้ยน", () => {
  for (const [text, want] of [
    ["ห้องสมุดของโรงเรียนอยู่ที่ไหน น้องบอท", "ห้องสมุดของโรงเรียนอยู่ที่ไหน"],
    ["อยากรู้ว่าโรงอาหารเปิดกี่โมงน้อง bot", "อยากรู้ว่าโรงอาหารเปิดกี่โมง"],
    ["ห้องสมุดของโรงเรียนอยู่ที่ไหน น้องบอล", "ห้องสมุดของโรงเรียนอยู่ที่ไหน"],
  ]) assert.equal(detectWakeWord(text, wakeWords, 0.75).remainder, want, text);
  assert.match(detectWakeWord("วันนี้อยากรู้จังเลยน้องบอทว่าโรงอาหารอยู่ไหน", wakeWords, 0.75).remainder, /โรงอาหารอยู่ไหน/);
  for (const t of ["เมื่อวานไปกินข้าวกับแม่แล้วน้องบอกว่าอร่อย", "เดี๋ยวไปหาครูที่ห้องก่อนแล้วต้องบอกเพื่อนด้วย", "เมื่อวานผมไปเที่ยวทะเลกับน้องบอย"])
    assert.equal(detectWakeWord(t, wakeWords, 0.75).matched, false, t);
});
