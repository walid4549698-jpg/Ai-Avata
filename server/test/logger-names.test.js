// บั๊ก 4: ชื่อที่ผู้ถามบอกมา ต้องไม่หลุดลง log แม้เอไอจะพูดชื่อนั้นในคำตอบ
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "avatar-logger-"));
process.env.DATA_DIR = tmpDir;

const { extractNames, scrubWithNames } = await import("../src/privacy.js");
const { logEvent } = await import("../src/logger.js");

function readLog() {
  const dir = path.join(tmpDir, "logs");
  const files = fs.readdirSync(dir);
  return fs.readFileSync(path.join(dir, files[0]), "utf8").trim().split("\n").map((l) => JSON.parse(l));
}

test("extractNames ดึงชื่อจากการแนะนำตัว", () => {
  assert.deepEqual(extractNames("ผมชื่อสมชาย เบอร์ 0812345678 จำไว้"), ["สมชาย"]);
  assert.deepEqual(extractNames("หนูชื่อมะลิค่ะ"), ["มะลิ"]);
  assert.deepEqual(extractNames("ชื่อโรงเรียนอะไร"), []);
  assert.deepEqual(extractNames(""), []);
  assert.deepEqual(extractNames(undefined), []);
});

test("scrubWithNames กรองชื่อทุกตำแหน่ง รวม คุณ/น้อง นำหน้า", () => {
  const out = scrubWithNames("ขอบคุณครับคุณสมชาย น้องสมชายโทร 0812345678 ได้", ["สมชาย"]);
  assert.ok(!out.includes("สมชาย"));
  assert.ok(!out.includes("0812345678"));
  assert.ok(out.includes("[ข้อมูลส่วนตัว]"));
});

test("scrubWithNames ชื่อที่มีอักขระพิเศษ regex ไม่พัง", () => {
  assert.equal(scrubWithNames("a.b axb", ["a.b"]), "[ข้อมูลส่วนตัว] axb");
});

test("logEvent กรองชื่อในคำตอบ และไม่บันทึก nameSource", () => {
  logEvent({
    displayId: "d1",
    kind: "say",
    text: "งานกีฬาสีจัดตอนไหน",
    reply: "คุณสมชายครับ งานกีฬาสีจัดปลายปีการศึกษา",
    source: "rag",
    nameSource: "น้องบอท ผมชื่อสมชาย เบอร์ 0812345678 แล้วงานกีฬาสีจัดตอนไหน",
  });
  const [line] = readLog();
  assert.ok(!line.reply.includes("สมชาย"));
  assert.ok(line.reply.includes("งานกีฬาสี"));
  assert.ok(!("nameSource" in line));
  assert.ok(!JSON.stringify(line).includes("0812345678"));
});

test("cleanup", () => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
