// ตัวรับเสียงฝั่งจอ (public/display/stt.js) กับตัวถอดเสียงจำลอง — ประโยคที่พูดแล้วต้องไม่หาย
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { detectWakeWord } from "../src/wakeword.js";

let rec = null; // ตัวถอดเสียงจำลองตัวล่าสุด
class FakeRecognition {
  constructor() {
    rec = this;
    this.starts = 0;
    this.running = false;
  }
  start() {
    if (this.running) throw Object.assign(new Error("running"), { name: "InvalidStateError" });
    this.running = true;
    this.starts++;
  }
  abort() {
    if (!this.running) return;
    this.running = false;
    queueMicrotask(() => this.onend());
  }
  stop() {
    this.abort();
  }
  /** Chrome จบรอบเอง */
  end() {
    this.running = false;
    this.onend();
  }
  say(texts, isFinal) {
    const list = [].concat(texts);
    const result = Object.assign(list.map((transcript) => ({ transcript })), { isFinal });
    this.onresult({ resultIndex: 0, results: [result] });
  }
}
globalThis.window = { webkitSpeechRecognition: FakeRecognition };
const stt = await import("../../public/display/stt.js");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let finals = [];
let alts = [];
let problems = [];
beforeEach(() => {
  stt.stop();
  finals = [];
  alts = [];
  problems = [];
  stt.init({ onFinal: (t, a) => (finals.push(t), alts.push(a)), onInterim: () => {}, onProblem: (p) => problems.push(p) });
  rec.running = false;
  rec.onend(); // เริ่มจากสถานะหยุด
  stt.start();
});
after(() => stt.stop());

test("Chrome ยืนยันจบประโยค -> ส่งทันที พร้อมข้อความที่เดาแบบอื่น", () => {
  rec.say(["ข้อสอง", "ขอสอง"], true);
  assert.deepEqual(finals, ["ข้อสอง"]);
  assert.deepEqual(alts, [["ขอสอง"]]);
});

test("รอบจบก่อนยืนยันประโยค -> ไม่ทิ้งข้อความที่ได้แล้ว และเริ่มฟังใหม่", () => {
  rec.say("ห้องสมุดอยู่อาคารไหน", false);
  const before = rec.starts;
  rec.end();
  assert.deepEqual(finals, ["ห้องสมุดอยู่อาคารไหน"]);
  assert.equal(rec.starts, before + 1);
});

test("Chrome ไม่ยืนยันสักที -> ข้อความนิ่ง 1.5 วินาทีแล้วส่ง ครั้งเดียวไม่ซ้ำ", async () => {
  rec.say("โรงเรียนเปิด", false);
  await wait(900);
  rec.say("โรงเรียนเปิดกี่โมง", false); // ยังพูดไม่จบ นับเวลาใหม่
  await wait(900);
  assert.deepEqual(finals, []);
  await wait(800);
  assert.deepEqual(finals, ["โรงเรียนเปิดกี่โมง"]);
  assert.equal(rec.running, true, "เริ่มฟังรอบใหม่แล้ว");
  await wait(100);
  assert.equal(finals.length, 1);
});

test("เรียกชื่อ หยุดนิดหนึ่ง แล้วถาม -> ส่งรวมเป็นประโยคเดียว", async () => {
  rec.say("ชลจิ", true);
  await wait(400);
  assert.deepEqual(finals, []);
  rec.say("ห้องน้ำอยู่ไหน", false);
  await wait(700); // เกินเวลารอแล้ว แต่กำลังพูดอยู่ ต้องรอให้จบ
  assert.deepEqual(finals, []);
  rec.say("ห้องน้ำอยู่ไหน", true);
  assert.deepEqual(finals, ["ชลจิ ห้องน้ำอยู่ไหน"]);
});

test("เรียกชื่ออย่างเดียว -> ส่งคำเรียกหลังรอสั้น ๆ", async () => {
  rec.say("ชลจิ", true);
  await wait(1000);
  assert.deepEqual(finals, ["ชลจิ"]);
});

test("สั่งหยุดฟังแล้ว (ชลจิกำลังพูด) -> ข้อความค้างไม่ถูกส่ง", async () => {
  rec.say("เสียงของชลจิเอง", false);
  stt.stop();
  rec.say("เสียงของชลจิเอง", true);
  await wait(1700);
  assert.deepEqual(finals, []);
});

test("เสียงอืม ๆ ไม่ส่ง / เน็ตมีปัญหาซ้ำ -> แจ้งขึ้นจอ แล้วหายเมื่อได้ยินอีกครั้ง", async () => {
  rec.say("อืม", true);
  assert.deepEqual(finals, []);
  for (let i = 0; i < 2; i++) {
    rec.onerror({ error: "network" });
    rec.end();
    await wait(700);
  }
  assert.deepEqual(problems, ["network"]);
  assert.equal(rec.running, true, "ยังลองฟังต่อ");
  rec.say("ข้อหนึ่ง", true);
  assert.deepEqual(problems, ["network", null]);
});

test("ชื่อที่ถอดเสียงเพี้ยนก็รอฟังคำถามต่อ แต่ประโยคที่ถามมาแล้วส่งทันที", () => {
  for (const name of ["ชนจิ", "น้องชลจิ", "ชลจี", "ชลจิต", "ชลจิครับ", "Chonji", "ชล จิ"]) {
    finals = [];
    rec.say(name, true);
    assert.deepEqual(finals, [], name);
    rec.say("ห้องน้ำอยู่ไหน", true);
    assert.deepEqual(finals, [`${name} ห้องน้ำอยู่ไหน`]);
  }
  for (const t of ["ชลจิ ห้องน้ำอยู่ไหน", "ห้องน้ำอยู่ไหนครับชลจิ", "ข้อหนึ่ง", "น้องไปไหน"]) {
    finals = [];
    rec.say(t, true);
    assert.deepEqual(finals, [t]);
  }
});

test("ชื่อเพี้ยนทุกแบบที่ Chrome เคยถอดได้ เมื่อเรียกเฉย ๆ -> รอฟังคำถามต่อ", () => {
  const { called } = JSON.parse(fs.readFileSync(new URL("./fixtures/chrome-heard.json", import.meta.url), "utf8"));
  const bare = called.filter((t) => detectWakeWord(t, ["ชลจิ"], 0.75).bare);
  assert.ok(bare.length > 40);
  for (const name of [...bare, "จนถึง", "ชนที่", "ชวนที่"]) {
    finals = [];
    rec.say(name, true);
    assert.deepEqual(finals, [], name);
    rec.say("ห้องน้ำอยู่ไหน", true);
    assert.deepEqual(finals, [`${name} ห้องน้ำอยู่ไหน`]);
  }
});
