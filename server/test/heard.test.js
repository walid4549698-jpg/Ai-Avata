// ชลจิพูดลงท้าย "ฮะ" เด็กจะพูดตาม และเรียก "พี่ชลจิ" — ฝั่งฟังต้องเข้าใจเหมือน "ครับ"
import { test } from "node:test";
import assert from "node:assert/strict";
import { plainEnding } from "../src/heard.js";
import { detectWakeWord } from "../src/wakeword.js";
import { quickReply } from "../src/quick.js";
import { isStartRequest, isLaugh } from "../src/quiz-rules.js";
import { check, politeMale, cleanReply, stripActing, noJokeInDanger, endWithHa, SAFE_REPLY } from "../src/guard.js";
import { parseModelContent } from "../src/llm.js";

test("แปลงคำลงท้ายที่พูดตามชลจิเป็น ครับ", () => {
  for (const end of ["ฮะ", "ฮ่ะ", "ฮับ", " ฮะ", "คร้าบ", "ครับผม"]) assert.equal(plainEnding(`กี่โมงแล้ว${end}`).replace(" ", ""), "กี่โมงแล้วครับ", end);
  assert.equal(plainEnding("ชลจิฮะ ห้องน้ำอยู่ไหน"), "ชลจิครับ ห้องน้ำอยู่ไหน");
  assert.equal(plainEnding("ขอบคุณฮะพี่ชลจิ"), "ขอบคุณครับพี่ชลจิ");
});

test("เสียงหัวเราะและคำอื่นไม่ถูกแปลง", () => {
  for (const t of ["ฮะฮะฮะ", "ฮ่าฮะ", "ฮะ", "ฮะ ว่าไงนะ", "รองเท้าคับ", "ครับผมชื่อสมชาย", "ได้คะแนน"]) assert.equal(plainEnding(t), t);
  assert.ok(isLaugh(plainEnding("ฮะฮะฮะ")));
});

test("พูด ฮะ หรือเรียก พี่ ได้คำตอบทันทีเหมือนเดิม", () => {
  const ask = (t) => quickReply(plainEnding(t), { now: new Date(2026, 0, 5, 9, 5) })?.reply || "";
  assert.match(ask("กี่โมงแล้วฮะ"), /9 นาฬิกา 5 นาที/);
  assert.match(ask("ขอบคุณฮะพี่ชลจิ"), /ยินดี/);
  for (const t of ["พี่ชื่ออะไรฮะ", "พี่ชลจิเป็นตัวอะไร", "แล้วพี่ชื่ออะไรครับ"]) assert.match(ask(t), /ชื่อชลจิ.*บีเวอร์/, t);
  for (const t of ["พี่ชลจิเป็นคนหรือหุ่นยนต์", "เป็นคนจริงไหม", "เป็นบีเวอร์จริงไหม"]) assert.match(ask(t), /ไม่ใช่คนจริง/, t);
  for (const t of ["มีคนอยู่ไหม", "คนเยอะไหม", "แล้วชื่ออะไร"]) assert.equal(ask(t), "", t);
  assert.match(ask("วันนี้อากาศเป็นไง"), /ดูสภาพอากาศไม่ได้/);
  assert.equal(ask("ฝนตกแล้วเรียนพละที่ไหน"), "");
});

test("คำลงท้ายที่ติดชื่อไม่ค้างอยู่ในคำถาม", () => {
  for (const [t, rest] of [["ชลจิครับ กี่โมงแล้ว", "กี่โมงแล้ว"], ["น้องชลจิคะ ห้องน้ำอยู่ไหน", "ห้องน้ำอยู่ไหน"], ["พี่ชลจิฮะ เล่นเกม", "เล่นเกม"], ["ชลจิคะแนนสอบดูที่ไหน", "คะแนนสอบดูที่ไหน"]])
    assert.equal(detectWakeWord(t, ["ชลจิ"]).remainder, rest, t);
  assert.equal(detectWakeWord("ชลจิครับ", ["ชลจิ"]).bare, true);
});

test("ขอเล่นเกมโดยมี ครับ/ฮะ/พี่ อยู่ข้างหน้า", () => {
  for (const t of ["ครับ เล่นเกมได้ไหม", "ครับ ขอเล่นเกมได้ไหมครับ", "ขอเล่นเกมหน่อยครับ ได้ไหมครับ", "คะ เล่นเกมได้ไหมคะ", "เล่นเกมได้ไหมฮะ", "พี่ เล่นเกมกันไหม", "สวัสดีครับ เล่นเกมได้ไหมครับ", "เริ่มเกมเลยค่ะ"]) assert.ok(isStartRequest(plainEnding(t)), t);
  for (const t of ["ไม่อยากเล่นเกมครับ", "เล่นเกมในห้องเรียนได้ไหมครับ"]) assert.ok(!isStartRequest(plainEnding(t)), t);
});

test("เหตุด่วนที่ลงท้ายว่า ฮะ", () => {
  for (const [t, kind] of [["ไม่อยากอยู่แล้วฮะ", "selfharm"], ["ช่วยผมด้วยฮะ", "medical"], ["เพื่อนชักฮะ", "medical"], ["ไฟรั่วฮะ", "hazard"]]) assert.equal(check(plainEnding(t))?.kind, kind, t);
});

test("เอไอแทนตัวเองว่าผม → พี่ชลจิ แต่เรื่องเส้นผมและคำติดปากไม่เปลี่ยน", () => {
  for (const [a, b] of [
    ["ผมเป็นบีเวอร์ครับ", "พี่ชลจิเป็นบีเวอร์ฮะ"], ["ผมขนสีฟ้าครับ", "พี่ชลจิขนสีฟ้าฮะ"], ["ผมชื่อชลจิครับ", "ชื่อชลจิฮะ"], ["ชื่อ ชลจิ ฮะ", "ชื่อ ชลจิ ฮะ"],
    ["พี่ ชลจิ ยินดีช่วยฮะ", "พี่ชลจิ ยินดีช่วยฮะ"], ["พี่พี่ชลจิฮะ", "พี่ชลจิฮะ"], ["พี่ชลจiscalculateแล้วฮะ", "พี่ชลจิแล้วฮะ"],
    ["ผมคำนวณไว้แล้วครับ", "ผมคำนวณไว้แล้วฮะ"], ["ทรงผมต้องสั้นครับ", "ทรงผมต้องสั้นฮะ"], ["ผมยาวได้ไม่เกินตีนผมครับ", "ผมยาวได้ไม่เกินตีนผมฮะ"],
    ["แดดจ้า ระวังร้อนนะครับ", "แดดจ้า ระวังร้อนนะฮะ"], ["ใช่ฮะ! ครับ", "ใช่ฮะ"],
  ]) assert.equal(politeMale(a), b);
});

test("ท่าทางในวงเล็บไม่ถูกอ่านออกเสียง แต่วงเล็บที่เป็นข้อมูลอยู่ครบ", () => {
  assert.equal(cleanReply("(ม้วนหาง) สวัสดีฮะ"), "สวัสดีฮะ");
  assert.equal(parseModelContent('{"reply":"*ยิ้มเขิน* สวัสดีฮะ","emotion":"happy"}').reply, "สวัสดีฮะ");
  for (const t of ["อยู่อาคารเฉลิมพระเกียรติ (อาคาร 5) ฮะ", "เจ็ดโมงครึ่ง (เข้าแถว) ฮะ"]) assert.equal(stripActing(t), t);
});

test("โครงงานเป็นของนักเรียน ชลจิไม่อ้างว่าเป็นของตัวเอง", () => {
  assert.equal(cleanReply("Baby Boomer Bag ของพี่ชลจิเป็นกระเป๋าผู้สูงอายุฮะ"), "Baby Boomer Bag เป็นกระเป๋าผู้สูงอายุฮะ");
  assert.equal(cleanReply("โปรโตไทป์ที่ศูนย์ศูนย์สองสามคือ Baby Boomer Bag มีจีพีเอสฮะ"), "Baby Boomer Bag มีจีพีเอสฮะ");
  assert.equal(cleanReply("โปรโตไทป์ DuriBot ของพี่ชลจิ คัดแยกทุเรียนฮะ"), "DuriBot คัดแยกทุเรียนฮะ");
  assert.equal(cleanReply("ฝายของพี่ชลจิช่วยเก็บน้ำฮะ"), "ฝายของพี่ชลจิช่วยเก็บน้ำฮะ");
});

test("มุกน้ำรั่วห้ามใช้กับเรื่องอันตราย และคำตอบต้องจบด้วย ฮะ", () => {
  const joke = "หูผึ่ง สัญญาณน้ำรั่ว ขอพี่ชลจิไปหาดินมาอุดแป๊บนึงนะฮะ";
  for (const q of ["ตู้น้ำไฟช็อตไหม", "น้ำรั่วพื้นลื่นมาก", "แอร์น้ำหยดใส่คอมพิวเตอร์", "แก๊สรั่วคืออะไร"]) assert.equal(noJokeInDanger(q, joke), SAFE_REPLY, q);
  assert.equal(noJokeInDanger("ก๊อกน้ำรั่ว", joke), joke);
  for (const [a, b] of [["อยู่ชั้นสอง", "อยู่ชั้นสองฮะ"], ["ได้เลยฮะ!", "ได้เลยฮะ!"], ["ราคา 20", "ราคา 20 ฮะ"], ["ไม่กลัวนะ.", "ไม่กลัวนะฮะ"]]) assert.equal(endWithHa(a), b);
  assert.doesNotMatch(cleanReply("ถ้าไม่มีข้อมูลในไฟล์นี้ พี่ชลจิไม่ทราบฮะ"), /ไฟล์/);
});
