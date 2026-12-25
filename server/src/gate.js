// ด่านเปิดหู: เลือกโหมด + สถานะหูต่อเครื่องแสดง (ข้อ 9.5)
import { detectWakeWord } from "./wakeword.js";

export function createGateState() {
  return { earOpen: false, openUntil: 0, ignoredCount: 0 };
}

export function isEarOpen(state) {
  return state.earOpen && Date.now() < state.openUntil;
}

export function openEar(state, ms) {
  state.earOpen = true;
  state.openUntil = Date.now() + ms;
}

export function closeEar(state) {
  state.earOpen = false;
  state.openUntil = 0;
}

export function remainingMs(state) {
  return Math.max(0, state.openUntil - Date.now());
}

function needsPresence(mode) {
  return mode === "presence" || mode === "presence+wakeword";
}

export function needsWakeword(mode) {
  return mode === "wakeword" || mode === "presence+wakeword";
}

/**
 * ตัดสินว่าข้อความที่ได้ยินควรทำอะไร
 * @returns {{action:"discard"|"attention_only"|"wake_ack"|"question", text?:string, calledByName?:boolean}}
 */
export function decide(state, { text, isFinal, settings, present }) {
  const mode = settings?.listenGate || "wakeword";
  const wakeWords = settings?.wakeWords || [];
  const wakeMatch = settings?.wakeMatch ?? 0.75;

  if (mode === "always") {
    return isFinal ? { action: "question", text } : { action: "attention_only" };
  }

  if (needsPresence(mode) && !present) {
    if (isFinal) state.ignoredCount++;
    return { action: "discard" };
  }

  if (!needsWakeword(mode)) {
    // presence เพียวๆ และมีคนอยู่แล้ว
    return isFinal ? { action: "question", text } : { action: "attention_only" };
  }

  if (isEarOpen(state)) {
    if (!isFinal) return { action: "attention_only" };
    // หูเปิดอยู่แล้ว แต่ประโยคยังขึ้นต้นด้วยคำเรียก (เช่น เรียกซ้ำระหว่างถามต่อ) → ตัดคำเรียกออกด้วย
    const stillHasWake = detectWakeWord(text, wakeWords, wakeMatch);
    if (stillHasWake.matched && stillHasWake.bare) {
      // เรียกชื่ออย่างเดียว ไม่มีคำถามตามมา → ตอบรับแบบ wake_ack เหมือนกรณีหูปิด
      return { action: "wake_ack" };
    }
    return stillHasWake.matched
      ? { action: "question", text: stillHasWake.remainder, calledByName: true }
      : { action: "question", text };
  }

  const result = detectWakeWord(text, wakeWords, wakeMatch);
  if (!result.matched) {
    if (isFinal) state.ignoredCount++;
    return { action: "discard" };
  }
  if (!isFinal) {
    return { action: "attention_only" };
  }
  if (result.bare) {
    return { action: "wake_ack" };
  }
  return { action: "question", text: result.remainder, calledByName: true };
}

/** กำลังพูดอยู่ตอนใกล้หมดเวลา — ต่อเวลาให้พูดจบประโยค (ไม่ย่นเวลาที่เหลืออยู่) */
export function keepOpenWhileTalking(state, ms = 6000) {
  if (isEarOpen(state)) state.openUntil = Math.max(state.openUntil, Date.now() + ms);
}

/** หูเพิ่งปิดไปไม่นาน (ผู้ใช้น่าจะยังนึกว่าคุยอยู่) */
export function closedRecently(state, ms = 20000) {
  return !isEarOpen(state) && state.openUntil > 0 && Date.now() - state.openUntil <= ms;
}

/** คุยจบหนึ่งข้อ — ปิดหู ประโยคถัดไปต้องเรียกชื่ออีกครั้ง (จำเวลาไว้ให้จอเตือนว่าต้องเรียกชื่อ) */
export function rest(state) {
  state.earOpen = false;
  state.openUntil = Date.now();
}

export function openBareAckWindow(state) {
  openEar(state, 8000);
}

export default {
  createGateState,
  isEarOpen,
  openEar,
  closeEar,
  remainingMs,
  decide,
  keepOpenWhileTalking,
  closedRecently,
  rest,
  needsWakeword,
  openBareAckWindow,
};
