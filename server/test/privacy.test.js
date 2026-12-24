import { test } from "node:test";
import assert from "node:assert/strict";
import { scrub } from "../src/privacy.js";

test("กรองเบอร์โทรศัพท์", () => {
  const out = scrub("โทรหาฉันที่ 0812345678 นะครับ");
  assert.ok(out.includes("[ข้อมูลส่วนตัว]"));
  assert.ok(!out.includes("0812345678"));
});

test("กรองเลขบัตรประชาชน 13 หลัก", () => {
  const out = scrub("เลขบัตรประชาชนฉันคือ 1234567890123");
  assert.ok(out.includes("[ข้อมูลส่วนตัว]"));
  assert.ok(!out.includes("1234567890123"));
});

test("กรองอีเมล", () => {
  const out = scrub("ติดต่อ somchai@example.com ได้เลย");
  assert.ok(out.includes("[ข้อมูลส่วนตัว]"));
  assert.ok(!out.includes("somchai@example.com"));
});

test('กรองข้อความ "ผมชื่อ..."', () => {
  const out = scrub("ผมชื่อสมชายครับ ห้องสมุดเปิดกี่โมง");
  assert.ok(out.includes("[ข้อมูลส่วนตัว]"));
  assert.ok(!out.includes("สมชาย"));
  assert.ok(out.includes("ห้องสมุดเปิดกี่โมง"));
});

test('กรองเฉพาะชื่อ ไม่กินส่วนอื่นของประโยค (หนูชื่อ.../ฉันชื่อ...)', () => {
  const out1 = scrub("หนูชื่อมะลิค่ะ อยากถามเรื่องห้องน้ำ");
  assert.ok(out1.includes("[ข้อมูลส่วนตัว]"));
  assert.ok(!out1.includes("มะลิ"));
  assert.ok(out1.includes("อยากถามเรื่องห้องน้ำ"));

  const out2 = scrub("ฉันชื่อแอนนะ โรงอาหารอยู่ไหน");
  assert.ok(out2.includes("[ข้อมูลส่วนตัว]"));
  assert.ok(!out2.includes("แอน"));
  assert.ok(out2.includes("โรงอาหารอยู่ไหน"));
});

test("คำถามทั่วไปที่มีคำว่า \"ชื่อ\" แต่ไม่ใช่การแนะนำตัว ต้องไม่ถูกกรอง", () => {
  const out1 = scrub("ชื่อโรงเรียนอะไร");
  assert.equal(out1, "ชื่อโรงเรียนอะไร");

  const out2 = scrub("โรงเรียนนี้ชื่อว่าอะไรครับ");
  assert.equal(out2, "โรงเรียนนี้ชื่อว่าอะไรครับ");

  const out3 = scrub("ชื่อกิจกรรมนี้คืออะไร");
  assert.equal(out3, "ชื่อกิจกรรมนี้คืออะไร");
});

test("เบอร์และเลขบัตรที่เว้นวรรค ใส่ขีด หรือถอดเสียงเป็นคำอ่าน ถูกกรอง แต่จำนวนปกติไม่โดน", () => {
  for (const t of ["เบอร์ 081 234 5678", "เบอร์ 0-8-1-2-3-4-5-6-7-8", "เบอร์ 081-2345678", "บัตร 1 1037 01234 56 7", "เบอร์ศูนย์แปดหนึ่งสองสามสี่ห้าหกเจ็ดแปด"]) assert.match(scrub(t), /^(?:เบอร์|บัตร) ?\[ข้อมูลส่วนตัว\]$/, t);
  for (const t of ["มีนักเรียน 4,394 คน", "เปิดปี 2498 ถึง 2569", "ข้อหนึ่งข้อสองข้อสาม"]) assert.equal(scrub(t), t);
});
