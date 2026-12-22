// ตัวติดตั้งชุดเสียง (ติดตั้งเสียง.bat) — ตรวจสิ่งที่ทำให้แต่ละเครื่องได้ชุดไม่เหมือนกัน
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

test("โปรแกรมเสียงล็อกเลขรุ่นครบทุกตัว", () => {
  const lines = read("tts-service", "requirements.txt").split(/\r?\n/).filter((l) => l && !l.startsWith("#"));
  assert.ok(lines.length > 50);
  for (const l of lines) assert.match(l, /^[A-Za-z0-9_.-]+==[^=\s]+$/);
  assert.ok(lines.some((l) => l.startsWith("f5-tts-th==")));
  assert.ok(!lines.some((l) => /^torch(audio)?==/.test(l)), "PyTorch ลงแยกจาก TORCH_PKGS");
});

test("ไฟล์ .bat มีแต่ตัวอักษรอังกฤษ (ภาษาไทยข้างในทำให้ CMD ค้าง)", () => {
  const bats = fs.readdirSync(ROOT).filter((f) => f.endsWith(".bat"));
  assert.ok(bats.includes("ติดตั้งเสียง.bat"));
  for (const f of bats) assert.match(read(f), /^[\x00-\x7f]*$/, f);
});

test("ติดตั้งเสียง.bat เรียกโหมดติดตั้งเสียง", () => {
  assert.match(read("ติดตั้งเสียง.bat"), /start-server\.ps1" -InstallVoice/);
  assert.match(read("tools", "start-server.ps1"), /--install-voice/);
  assert.match(read("tools", "start-server.mjs"), /--install-voice/);
});
