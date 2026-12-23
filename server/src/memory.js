// ความจำบทสนทนาก่อนหน้า (ข้อ 9.4) — เก็บในหน่วยความจำเท่านั้น ไม่เขียนลงไฟล์
// จำคำถาม+คำตอบล่าสุด (memoryTurns ข้อ) แล้วส่งให้เอไอดูพร้อมคำถามใหม่ เพื่อให้ถามต่อได้ เช่น "แล้ว ม.5 ล่ะ"
// แยกคนใหม่ด้วยเวลา (memoryWindowSec) และการเรียกชื่อน้องบอทใหม่
import { extractNames, scrub, scrubWithNames, MASK } from "./privacy.js";

const REFERENTIAL_WORDS = [
  "แล้ว", "ล่ะ", "อันนั้น", "ที่ว่า", "เมื่อกี้", "ตรงนั้น", "ที่นั่น",
  "เขา", "มัน", "อีกอัน", "ด้วยไหม", "ยังไงต่อ",
];

const turnsByDisplay = new Map(); // displayId -> [{ question, answer, entryId, at, spokenAt }]

function turnsOf(displayId) {
  let t = turnsByDisplay.get(displayId);
  if (!t) turnsByDisplay.set(displayId, (t = []));
  return t;
}

export function reset(displayId) {
  turnsByDisplay.set(displayId, []);
}

/** น้องบอทพูดคำตอบล่าสุดจบแล้ว — เริ่มนับเวลาความจำ (คำพูดอื่นหลังจากนั้น เช่นคำตอบรับ ไม่ต่อเวลา) */
export function noteSpeechDone(displayId) {
  const last = turnsOf(displayId).at(-1);
  if (last && !last.spokenAt) last.spokenAt = Date.now();
}

/** มีคำที่บอกว่ากำลังถามต่อจากเรื่องเดิมไหม */
export function hasReferentialWord(text) {
  return REFERENTIAL_WORDS.some((w) => text.includes(w));
}

/**
 * บทสนทนาก่อนหน้าที่ใช้กับข้อความนี้ได้ [{ question, answer }] — ว่าง = เริ่มคุยใหม่ (ล้างความจำแล้ว)
 * @param calledByName เรียกชื่อน้องบอทก่อนถาม = น่าจะเป็นคนใหม่ เว้นแต่ข้อความบอกชัดว่าถามต่อ
 */
export function recall(displayId, text, settings, { calledByName = false } = {}) {
  const turns = turnsOf(displayId);
  const last = turns.at(-1);
  const count = settings?.memoryTurns ?? 1;
  const windowMs = (settings?.memoryWindowSec ?? 25) * 1000;
  const expired = last && Date.now() - (last.spokenAt ?? last.at) > windowMs;
  if (!last || count < 1 || expired || (calledByName && !hasReferentialWord(text))) {
    reset(displayId);
    return [];
  }
  return turns.slice(-count).map(({ question, answer }) => ({ question, answer }));
}

/** เก็บคำถาม+คำตอบล่าสุด โดยกรองข้อมูลส่วนตัวของผู้ถามออกก่อน */
export function commitTurn(displayId, { question, answer, entryId }, settings) {
  const turns = turnsOf(displayId);
  turns.push({
    question: scrub(question),
    // ในคำตอบตัดทิ้งเลย ไม่ใส่ป้ายแทน — เอไอจะได้ไม่พูดป้ายตาม
    answer: scrubWithNames(answer ?? "", extractNames(question)).split(MASK).join(""),
    entryId: entryId ?? null,
    at: Date.now(),
    spokenAt: null,
  });
  const count = Math.max(0, settings?.memoryTurns ?? 1);
  turns.splice(0, Math.max(0, turns.length - count));
}

export function getTurns(displayId) {
  return turnsOf(displayId).slice();
}

export default { reset, noteSpeechDone, hasReferentialWord, recall, commitTurn, getTurns };
