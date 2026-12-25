// เครื่องที่เคยบันทึกค่าไว้จากรุ่นก่อน ต้องได้เวลาจำค่าใหม่ และค่าอื่นไม่หาย
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "avatar-settings-"));
process.env.DATA_DIR = tmp;
const { loadSettings, saveSettings } = await import("../src/store/settings.js");
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const old = (v) => fs.writeFileSync(path.join(tmp, "settings.json"), JSON.stringify(v));

test("ไฟล์รุ่นเก่า: เวลาจำ 25 (ค่าเดิม) เป็น 10 เอาช่องที่เลิกใช้ออก ค่าที่ตั้งเองอยู่ครบ", () => {
  old({ wakeWindowSec: 10, memoryWindowSec: 25, quizQuestions: 7 });
  const s = loadSettings();
  assert.deepEqual([s.memoryWindowSec, "wakeWindowSec" in s, s.quizQuestions], [10, false, 7]);
  old({ wakeWindowSec: 10, memoryWindowSec: 40 });
  assert.equal(loadSettings().memoryWindowSec, 40);
  saveSettings({ ...loadSettings(), memoryWindowSec: 25 }); // ตั้ง 25 เองในรุ่นใหม่
  assert.equal(loadSettings().memoryWindowSec, 25);
});

test("ไฟล์ที่บันทึกไว้ตอนยังชื่อน้องบอท -> ชื่อใหม่ทุกช่อง คำเรียกที่ตั้งเองอยู่ครบ", () => {
  old({
    wakeWords: ["น้องบอท", "น้องบอด", "น้องบอส", "น้องบ็อท", "น้อง bot", "ลองบอท", "น้องบีเวอร์", "บีเวอร์"],
    idleHint: "เรียก 'น้องบอท' แล้วถามได้เลยครับ", greeting: "สวัสดีครับ น้องบอทเองครับ น้องบอทช่วยได้",
    quizIdleHint: "พูดว่า 'น้องบอท เล่นเกม' เพื่อตอบคำถามลุ้นรางวัล", quizQuestions: 7,
  });
  const s = loadSettings();
  assert.ok(!JSON.stringify(s).includes("น้องบอท"));
  assert.deepEqual(s.wakeWords, ["ชลจิ", "น้องบีเวอร์", "บีเวอร์"]);
  assert.equal(s.greeting, "สวัสดีครับ ชลจิเองครับ ชลจิช่วยได้");
  assert.equal(s.quizQuestions, 7);
  saveSettings(s);
  assert.deepEqual(loadSettings(), s, "โหลดซ้ำได้ค่าเดิม");
});

test("ค่าที่ตั้งเองหลังเปลี่ยนชื่อแล้ว ไม่ถูกแก้ และไฟล์เสียไม่ทำให้ล้ม", () => {
  old({ wakeWords: ["ชลจิ", "น้องบอท"], greeting: "เดิมชื่อน้องบอทครับ" });
  assert.deepEqual([loadSettings().wakeWords, loadSettings().greeting], [["ชลจิ", "น้องบอท"], "เดิมชื่อน้องบอทครับ"]);
  old({ wakeWords: ["หุ่นยนต์"] });
  assert.deepEqual(loadSettings().wakeWords, ["หุ่นยนต์"]);
  for (const bad of [null, [], "x", 5, { wakeWords: "น้องบอท" }]) {
    old(bad);
    assert.doesNotThrow(loadSettings, JSON.stringify(bad));
    assert.ok(Array.isArray(loadSettings().wakeWords), JSON.stringify(bad));
  }
});
