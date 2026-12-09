import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket } from "ws";

// ไม่ตั้ง VISION_URL เลย เพื่อจำลองกรณี "ไม่มีเฟรมส่งมาเลย/ไม่มีกล้อง" ใน presence+wakeword
delete process.env.VISION_URL;

// ใช้ DATA_DIR ชั่วคราว (คัดลอกสคริปต์ตัวอย่างมา) กัน log ของเทสนี้ไปปนกับ data/logs จริง
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "avatar-ws-hub-"));
fs.mkdirSync(path.join(tmpDir, "scripts"), { recursive: true });
fs.mkdirSync(path.join(tmpDir, "knowledge"), { recursive: true });
fs.mkdirSync(path.join(tmpDir, "logs"), { recursive: true });
fs.copyFileSync(
  path.join(__dirname, "..", "..", "data", "scripts", "default.json"),
  path.join(tmpDir, "scripts", "default.json")
);
process.env.DATA_DIR = tmpDir;

const { createHub } = await import("../src/ws-hub.js");
const { DEFAULT_SETTINGS } = await import("../src/store/settings.js");

let settings = {
  ...DEFAULT_SETTINGS,
  mode: "hybrid",
  activeScript: "default",
  listenGate: "presence+wakeword",
};

const hub = createHub({
  getSettings: () => settings,
  setSettings: (s) => {
    settings = s;
  },
});

const httpServer = http.createServer();
const wss = new WebSocketServer({ server: httpServer, path: "/ws" });
hub.attach(wss);
await new Promise((resolve) => httpServer.listen(0, resolve));
const port = httpServer.address().port;

function waitForType(ws, type, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), timeoutMs);
    function onMessage(raw) {
      const msg = JSON.parse(raw.toString());
      if (msg.type === type) {
        clearTimeout(timer);
        ws.off("message", onMessage);
        resolve(msg);
      }
    }
    ws.on("message", onMessage);
  });
}

test("presence+wakeword, ไม่มี VISION_URL/ไม่มีเฟรมเลย -> ยังตอบคำถามที่เรียกชื่อได้ (ถอยไปทำงานแบบ wakeword)", async (t) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise((resolve) => ws.on("open", resolve));
  ws.send(JSON.stringify({ type: "hello", role: "display", displayId: "ws-hub-test-1", voices: [] }));

  // รอให้ตั้งค่าเริ่มต้น (config/camera/attention/listening) ส่งมาก่อน
  await waitForType(ws, "listening");

  ws.send(JSON.stringify({ type: "user_text", id: "q1", text: "น้องบอท โรงเรียนเปิดกี่โมง" }));
  const say = await waitForType(ws, "say");
  assert.equal(say.source, "script");
  assert.ok(say.reply.includes("เจ็ดโมงครึ่ง"));

  ws.close();
  t.after(() => httpServer.close());
});

test("cleanup", () => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
