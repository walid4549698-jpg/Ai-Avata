// ความจำบทสนทนาก่อนหน้า (ข้อ 9.4) — เก็บในหน่วยความจำเท่านั้น ไม่เขียนลงไฟล์
// จำคำถาม+คำตอบล่าสุด (memoryTurns ข้อ) แล้วส่งให้เอไอดูพร้อมคำถามใหม่ เพื่อให้ถามต่อได้ เช่น "แล้ว ม.5 ล่ะ"
// เริ่มคุยใหม่เมื่อเกินเวลา (memoryWindowSec) หรือผู้พูดแนะนำตัวว่าเป็นคนใหม่ — การเรียกชื่อน้องบอทซ้ำไม่ล้างความจำ
import { extractNames, scrub, scrubWithNames, MASK } from "./privacy.js";

const ME = "(?:ผม|หนู|ดิฉัน|ฉัน|เรา|เค้า|กู)";
// แนะนำตัว: "ผมชื่อ..." (ไม่ใช่ "ผมชื่ออะไร"), "หนูเป็นคนใหม่", "คนละคนกับเมื่อกี้" — ไม่รวมการถามถึงคนอื่น เช่น "ผอ. คนใหม่ชื่ออะไร"
const NEW_PERSON = [
  new RegExp(`${ME}ชื่อ(?!อะไร|ไร|ว่าอะไร)`),
  /ชื่อ(?:ของ)?(?:ผม|หนู|ฉัน|เรา)คือ(?!อะไร|ไร)/,
  /^(?:สวัสดี|หวัดดี)?(?:ครับ|ค่ะ|คะ)?ชื่อ(?!.*(?:อะไร|ไหน|ใคร|ไร|ไหม|มั้ย|เท่าไ|ยังไง|อย่างไร))/,
  new RegExp(`${ME}(?:เป็น|คือ|ก็)*(?:คน|เด็ก|นักเรียน|ครู)ใหม่`),
  /^(?:เป็น)?(?:คน|เด็ก|นักเรียน|ครู)ใหม่(?:ครับ|คับ|ค่ะ|คะ|นะ|จ้า)*$/,
  new RegExp(`${ME}(?:เพิ่ง|พึ่ง)(?:มา|เข้ามา|เดินมา)`),
  /คนละคน|ไม่ใช่คน(?:เดิม|เมื่อกี้|เดียวกัน)|เปลี่ยนคน(?:แล้ว|ถาม)/,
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

/** ผู้พูดแนะนำตัวว่าเป็นคนใหม่ไหม */
export function introducesNewPerson(text) {
  const t = String(text || "").replace(/[\s.,!?]+/g, "");
  return NEW_PERSON.some((re) => re.test(t));
}

/**
 * บทสนทนาก่อนหน้าที่ใช้กับข้อความนี้ได้ [{ question, answer }] — ว่าง = เริ่มคุยใหม่ (ล้างความจำแล้ว)
 * @param askedAt เวลาที่เริ่มพูดคำถามนี้ (พูดทันเวลาแต่พูดยาวจนเลยเวลา ยังนับว่าถามต่อ)
 */
export function recall(displayId, text, settings, { askedAt = Date.now() } = {}) {
  const turns = turnsOf(displayId);
  const last = turns.at(-1);
  const count = settings?.memoryTurns ?? 1;
  const windowMs = (settings?.memoryWindowSec ?? 10) * 1000;
  const expired = last && askedAt - (last.spokenAt ?? last.at) > windowMs;
  if (!last || count < 1 || expired || introducesNewPerson(text)) {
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

export default { reset, noteSpeechDone, introducesNewPerson, recall, commitTurn, getTurns };
