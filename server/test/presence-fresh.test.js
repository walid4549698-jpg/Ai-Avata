import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

// mock vision server ที่ตอบ /detect เร็วๆ (ไม่มีใบหน้า) เพื่อทดสอบว่า visionOk จะหมดอายุ
// ถ้าไม่มีการตรวจสำเร็จใหม่ภายใน 5 วินาที (ข้อ 9.5 ข., 15.2)
const mockVision = http.createServer((req, res) => {
  let chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ faces: [], width: 320, height: 240, ms: 1 }));
  });
});
await new Promise((resolve) => mockVision.listen(0, resolve));
const port = mockVision.address().port;
process.env.VISION_URL = `http://127.0.0.1:${port}`;

const presence = await import("../src/presence.js");

test("ยังไม่เคยตรวจสำเร็จเลย -> visionOk false ตั้งแต่สถานะเริ่มต้น", () => {
  const displayId = "presence-fresh-initial";
  presence.reset(displayId);
  assert.equal(presence.getPresence(displayId).visionOk, false);
});

test("ตรวจสำเร็จ -> visionOk true ทันที แล้วถ้าไม่มีเฟรมใหม่เกิน 5 วิ -> กลับเป็น false", async (t) => {
  const displayId = "presence-fresh-timeout";
  presence.reset(displayId);
  const buf = Buffer.from([0xff, 0xd8, 0xff]);

  await presence.handleFrame(displayId, buf, { presenceMinFace: 0.15 }, false);
  assert.equal(presence.getPresence(displayId).visionOk, true);

  await new Promise((resolve) => setTimeout(resolve, 5200));
  assert.equal(presence.getPresence(displayId).visionOk, false);

  t.after(() => mockVision.close());
});
