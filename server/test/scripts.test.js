import { test } from "node:test";
import assert from "node:assert/strict";
import { validateScript, isValidName } from "../src/store/scripts.js";

function validScript() {
  return {
    format: "ai-avatar-script",
    version: 1,
    title: "ทดสอบ",
    fallback: { reply: "ไม่ทราบครับ", emotion: "sad" },
    entries: [
      {
        id: "a1",
        category: "ทั่วไป",
        questions: ["สวัสดี"],
        answers: ["สวัสดีครับ"],
        emotion: "happy",
        mode: "exact",
      },
    ],
  };
}

test("สคริปต์ถูกต้องผ่านการตรวจ", () => {
  assert.deepEqual(validateScript(validScript()), []);
});

test("format ผิดถูกปฏิเสธ", () => {
  const s = validScript();
  s.format = "wrong";
  assert.ok(validateScript(s).length > 0);
});

test("id ซ้ำถูกปฏิเสธ", () => {
  const s = validScript();
  s.entries.push({ ...s.entries[0] });
  assert.ok(validateScript(s).length > 0);
});

test("emotion ไม่ถูกต้องถูกปฏิเสธ", () => {
  const s = validScript();
  s.entries[0].emotion = "angry";
  assert.ok(validateScript(s).length > 0);
});

test("mode ไม่ใช่ exact/guide ถูกปฏิเสธ", () => {
  const s = validScript();
  s.entries[0].mode = "something";
  assert.ok(validateScript(s).length > 0);
});

test("questions ว่างถูกปฏิเสธ", () => {
  const s = validScript();
  s.entries[0].questions = [];
  assert.ok(validateScript(s).length > 0);
});

test("isValidName: กันชื่อไฟล์นอกโฟลเดอร์", () => {
  assert.equal(isValidName("default"), true);
  assert.equal(isValidName("../x"), false);
  assert.equal(isValidName("Upper"), false);
  assert.equal(isValidName(""), false);
});
