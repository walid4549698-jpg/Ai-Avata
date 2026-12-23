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

test("พูดคร่อมเวลาหมด: ต่อเวลาระหว่างพูด ไม่ย่นเวลาเดิม และไม่เปิดหูที่ปิดแล้ว", () => {
  const st = gate.createGateState();
  gate.keepOpenWhileTalking(st);
  assert.equal(gate.isEarOpen(st), false);
  gate.openEar(st, 100);
  gate.keepOpenWhileTalking(st);
  assert.ok(gate.remainingMs(st) > 5000);
  gate.openEar(st, 20000);
  gate.keepOpenWhileTalking(st);
  assert.ok(gate.remainingMs(st) > 15000);
});

test("closedRecently: เพิ่งหมดเวลาเท่านั้น", () => {
  const st = gate.createGateState();
  assert.equal(gate.closedRecently(st), false, "ไม่เคยคุย");
  st.earOpen = true;
  st.openUntil = Date.now() - 1000;
  assert.equal(gate.closedRecently(st), true);
  st.openUntil = Date.now() - 60000;
  assert.equal(gate.closedRecently(st), false);
});
