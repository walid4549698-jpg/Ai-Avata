import { test } from "node:test";
import assert from "node:assert/strict";
import * as gate from "../src/gate.js";

const settings = { listenGate: "wakeword", wakeWords: ["น้องบอท"], wakeMatch: 0.75, wakeWindowSec: 10 };

test("หูเปิดอยู่แล้ว + ประโยคมีคำเรียกซ้ำ -> ตัดคำเรียกออกจากคำถามด้วย", () => {
  const state = gate.createGateState();
  gate.openWakeWindow(state, settings);
  const result = gate.decide(state, { text: "น้องบอท ห้องสมุดอยู่ไหน", isFinal: true, settings, present: true });
  assert.equal(result.action, "question");
  assert.equal(result.text, "ห้องสมุดอยู่ไหน");
});

test("หูเปิดอยู่แล้ว + ประโยคไม่มีคำเรียก -> ใช้ข้อความเดิมทั้งหมด", () => {
  const state = gate.createGateState();
  gate.openWakeWindow(state, settings);
  const result = gate.decide(state, { text: "แล้ววันเสาร์ล่ะ", isFinal: true, settings, present: true });
  assert.equal(result.action, "question");
  assert.equal(result.text, "แล้ววันเสาร์ล่ะ");
});

test("หูเปิดอยู่แล้ว + พูดคำเรียกอย่างเดียว (ไม่มีคำถามตามมา) -> wake_ack ไม่ใช่ question ข้อความว่าง", () => {
  const state = gate.createGateState();
  gate.openWakeWindow(state, settings);
  const result = gate.decide(state, { text: "น้องบอท", isFinal: true, settings, present: true });
  assert.equal(result.action, "wake_ack");
});
