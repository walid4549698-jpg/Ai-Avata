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
