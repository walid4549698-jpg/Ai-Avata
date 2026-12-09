// ความจำแบบเป็นกลาง + เขียนคำถามใหม่ (ข้อ 9.4)
import { rewriteStandalone } from "./llm.js";
import { scrub } from "./privacy.js";

const REFERENTIAL_WORDS = [
  "แล้ว", "ล่ะ", "อันนั้น", "ที่ว่า", "เมื่อกี้", "ตรงนั้น", "ที่นั่น",
  "เขา", "มัน", "อีกอัน", "ด้วยไหม", "ยังไงต่อ",
];

const stateByDisplay = new Map();

function getState(displayId) {
  let s = stateByDisplay.get(displayId);
  if (!s) {
    s = { turns: [], lastSpeechDoneAt: null };
    stateByDisplay.set(displayId, s);
  }
  return s;
}

export function reset(displayId) {
  stateByDisplay.set(displayId, { turns: [], lastSpeechDoneAt: null });
}

export function noteSpeechDone(displayId) {
  getState(displayId).lastSpeechDoneAt = Date.now();
}

function stripEnding(text) {
  return text.replace(/(ครับ|ค่ะ|คะ|นะ|จ้ะ|หน่อย|\s)+$/g, "");
}

/** กฎข้อ ② ดูเหมือนถามต่อไหม (ไม่ใช้ AI) */
export function isFollowUpCandidate(text) {
  const stripped = stripEnding(text.trim());
  if (stripped.length > 0 && stripped.length < 12) return true;
  return REFERENTIAL_WORDS.some((w) => text.includes(w));
}

/**
 * ตัดสินคำถามฉบับสมบูรณ์สำหรับข้อความใหม่
 * คืน {standalone, rewritten, usedMemory}
 */
export async function resolveQuestion(displayId, text, settings) {
  const state = getState(displayId);
  const memoryWindowMs = (settings?.memoryWindowSec ?? 25) * 1000;
  const now = Date.now();

  const timeGatePassed =
    state.lastSpeechDoneAt !== null && now - state.lastSpeechDoneAt <= memoryWindowMs;

  if (!timeGatePassed) {
    reset(displayId);
    return { standalone: text, rewritten: null, usedMemory: false };
  }

  if (state.turns.length === 0) {
    return { standalone: text, rewritten: null, usedMemory: false };
  }

  if (!isFollowUpCandidate(text)) {
    return { standalone: text, rewritten: null, usedMemory: false };
  }

  const memoryTurns = settings?.memoryTurns ?? 2;
  const history = state.turns.slice(-memoryTurns).map((t) => t.question);

  const result = await rewriteStandalone({ history, newText: text });
  if (result.ok && result.standalone) {
    return { standalone: result.standalone, rewritten: result.standalone, usedMemory: true };
  }
  return { standalone: text, rewritten: null, usedMemory: false };
}

/** เก็บคำถามฉบับสมบูรณ์ + entryId ลงความจำ (ไม่เก็บคำตอบเต็ม) */
export function commitTurn(displayId, question, entryId, settings) {
  const state = getState(displayId);
  const memoryTurns = settings?.memoryTurns ?? 2;
  state.turns.push({ question: scrub(question), entryId: entryId ?? null, at: Date.now() });
  if (state.turns.length > memoryTurns) {
    state.turns.splice(0, state.turns.length - memoryTurns);
  }
}

export function getTurns(displayId) {
  return getState(displayId).turns.slice();
}

export default { reset, noteSpeechDone, isFollowUpCandidate, resolveQuestion, commitTurn, getTurns };
