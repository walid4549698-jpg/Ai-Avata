import { test } from "node:test";
import assert from "node:assert/strict";

// ไม่ตั้ง VISION_URL (ค่าเริ่มต้นของ config คือ "") → vision ต้องถือว่าใช้งานไม่ได้เสมอ
delete process.env.VISION_URL;

const presence = await import("../src/presence.js");

test("ไม่ได้ตั้ง VISION_URL -> getPresence คืน visionOk:false หลังส่งเฟรม", async () => {
  const displayId = "presence-test-1";
  presence.reset(displayId);
  const buf = Buffer.from([0xff, 0xd8, 0xff]); // เนื้อหาไม่สำคัญ เพราะไม่มี VISION_URL อยู่แล้ว
  const result = await presence.handleFrame(displayId, buf, { presenceMinFace: 0.15, presenceOnSec: 1, presenceOffSec: 5 }, false);
  assert.ok(result);
  assert.equal(result.visionOk, false);
  assert.equal(presence.getPresence(displayId).visionOk, false);
});

test("visionOk:false ไม่ทำให้ present เป็น true ลอยๆ", async () => {
  const displayId = "presence-test-2";
  presence.reset(displayId);
  const buf = Buffer.from([0xff, 0xd8, 0xff]);
  await presence.handleFrame(displayId, buf, { presenceMinFace: 0.15 }, false);
  assert.equal(presence.getPresence(displayId).present, false);
});
