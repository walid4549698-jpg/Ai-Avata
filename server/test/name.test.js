// ตัวการ์ตูนชื่อ "ชลจิ" — ถามชื่อต้องตอบถูก และต้องไม่มีชื่อเดิมหลงเหลือ
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { quickReply, phrases as quickPhrases } from "../src/quick.js";
import { check, cleanReply, phrases as guardPhrases } from "../src/guard.js";
import { isStartRequest } from "../src/quiz-rules.js";
import { DEFAULT_SETTINGS } from "../src/store/settings.js";
import { splitForTts } from "../src/tts.js";

test("ถามชื่อ/เป็นใคร -> ตอบว่าชลจิทันที", () => {
  for (const q of ["ชื่ออะไร", "ชื่ออะไรครับ", "ชื่อไรอ่ะ", "คุณชื่ออะไร", "เธอชื่ออะไรเหรอ", "น้องชื่ออะไรคะ", "นายเป็นใคร", "คุณคือใครครับ", "แนะนำตัวหน่อย", "ช่วยแนะนำตัวเองหน่อยครับ", "เป็นใคร", "มีชื่อไหม".replace("ไหม", "อะไร"), "ชลจิเป็นใคร"])
    assert.match(quickReply(q)?.reply || "", /^ชื่อชลจิฮะ/, q);
});

test("ถามชื่อคนอื่นหรือสิ่งอื่น -> ไม่ตอบชื่อตัวเอง", () => {
  for (const q of ["ผอ.ชื่ออะไร", "ผู้อำนวยการชื่ออะไร", "คุณครูชื่ออะไร", "โรงเรียนชื่ออะไร", "แล้วเขาชื่ออะไร", "ใครเป็นผู้อำนวยการ", "ผอ.คือใคร", "ครูประจำชั้นเป็นใคร", "แล้วชื่ออะไร", "โครงงานชื่ออะไร", "น้องชายผมชื่ออะไร", "แนะนำตัวละครในโครงงานหน่อย"])
    assert.doesNotMatch(quickReply(q)?.reply || "", /ชื่อชลจิ/, q);
});

test("คำพูดตายตัวทั้งหมดผ่านตัวกรองแล้วไม่เปลี่ยน และไม่มีชื่อเดิม", () => {
  const all = [...quickPhrases(), ...guardPhrases(), DEFAULT_SETTINGS.greeting, DEFAULT_SETTINGS.idleHint, DEFAULT_SETTINGS.quizIdleHint];
  assert.ok(all.some((t) => t.includes("ชลจิ")));
  for (const t of all) assert.doesNotMatch(t, /น้องบอท|น้องชลจิ|ชนจิ/, t);
  for (const t of quickPhrases()) assert.equal(cleanReply(t), t);
  for (const t of all) assert.equal(splitForTts(t).join(" "), t.trim().split(/\s+/).join(" "));
});

test("ด่า ชวนเล่น จีบ ด้วยชื่อใหม่ ยังจับได้เหมือนเดิม", () => {
  for (const t of ["ชลจิโง่", "ไอ้ชลจิกาก", "ชลจิเป็นควาย"]) assert.equal(check(t)?.kind, "rude", t);
  for (const t of ["ชลจิ เล่นเกม", "น้องชลจิ เล่นเกมหน่อย", "ชลจิอยากเล่นเกมครับ"]) assert.equal(isStartRequest(t), true, t);
  assert.match(quickReply("ชลจิเป็นแฟนกันไหม").reply, /ชลจิเป็นเพื่อนกับทุกคน/);
  assert.match(quickReply("สวัสดีครับชลจิ").reply, /ให้พี่ชลจิช่วย/);
  assert.match(quickReply("ชลจิมีเกมอะไรเล่นบ้าง").reply, /เกมตอบคำถาม/);
});

test("ไม่มีคำว่าน้องบอทเหลือในไฟล์ของโปรเจกต์ (ยกเว้นส่วนที่แปลงค่าเก่า)", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  let files;
  try {
    files = execFileSync("git", ["-c", "core.quotepath=off", "ls-files", "-co", "--exclude-standard"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
  } catch {
    return; // ดาวน์โหลดมาเป็น zip ไม่มี git
  }
  // requirements.txt: ข้อความในไฟล์เป็นลายนิ้วมือของชุดเสียง แก้แม้แต่คอมเมนต์ ทุกเครื่องจะต้องติดตั้งใหม่
  const allowed = new Set(["tts-service/requirements.txt", "server/src/store/settings.js", "server/src/guard.js", "server/test/settings-upgrade.test.js", "server/test/guard.test.js", "server/test/wakeword.test.js", "server/test/name.test.js"]);
  const left = files.filter((f) => !allowed.has(f) && fs.existsSync(path.join(root, f)) && /น้องบอ[ทตด]/.test(fs.readFileSync(path.join(root, f), "utf8")));
  assert.deepEqual(left, []);
});
