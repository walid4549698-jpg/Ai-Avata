// กติกาเกมตอบคำถาม — ค่าเริ่มต้นและฟังก์ชันล้วน (ไม่อ่านไฟล์ ไม่เรียก AI)
// ใช้ร่วมกันทั้งเซิร์ฟเวอร์ (quiz.js, store/settings.js) และหน้าต่างตั้งค่า (tools/start-server.mjs)

export const QUIZ_DEFAULTS = {
  quizEnabled: true,
  quizQuestions: 3, // ถามกี่ข้อต่อรอบ
  quizWinAt: 2, // ตอบถูกกี่ข้อจึงได้รางวัล
  quizAnswerSec: 20, // หลังถามจบ เปิดหูรอคำตอบกี่วินาที (ไม่ต้องเรียกชื่อน้องบอทก่อนตอบ)
  quizStartWords: ["เล่นเกม", "เกมตอบคำถาม", "ตอบคำถามชิงรางวัล", "ทายปัญหา", "ควิซ", "ถามผมหน่อย", "ถามหนูหน่อย", "ถามฉันหน่อย"],
  quizWinMessage: "ยินดีด้วยครับ ตอบถูก {correct} จาก {total} ข้อ ได้รางวัลแล้ว รอเจ้าหน้าที่นำรางวัลมาให้สักครู่นะครับ",
};

export const QUIZ_LIMITS = { questionsMax: 10, answerSecMin: 5, answerSecMax: 120 };

/** จำนวนข้อและเกณฑ์ชนะที่ใช้จริง (เกณฑ์ชนะไม่เกินจำนวนข้อ) */
export function quizRules(s = {}) {
  const total = clampInt(s.quizQuestions ?? QUIZ_DEFAULTS.quizQuestions, 1, QUIZ_LIMITS.questionsMax);
  const need = clampInt(s.quizWinAt ?? QUIZ_DEFAULTS.quizWinAt, 1, total);
  return { total, need };
}

function clampInt(v, min, max) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

/** หลังตอบแต่ละข้อ: ชนะแล้ว / แพ้แน่แล้ว / ถามต่อ */
export function roundOutcome({ correct, asked, total, need }) {
  if (correct >= need) return "win";
  if (correct + (total - asked) < need) return "lose";
  if (asked >= total) return "lose";
  return "continue";
}

/** คำอธิบายกติกาสั้น ๆ (ใช้ตอนเริ่มเกมและในหน้าต่างตั้งค่า) */
export function describeRules(s) {
  const { total, need } = quizRules(s);
  if (total === 1) return "ถาม 1 ข้อ ตอบถูกได้รางวัล";
  if (need === total) return `ถาม ${total} ข้อ ต้องตอบถูกทุกข้อจึงได้รางวัล`;
  return `ถาม ${total} ข้อ ตอบถูก ${need} ข้อขึ้นไปได้รางวัล`;
}

/** เติมค่าในข้อความ เช่น {correct} {total} {need} */
export function fillTemplate(text, vars) {
  return String(text || "").replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

const SPACES = /[\s​.,!?'"“”‘’()\-–—:;]+/g;
const POLITE = /(ครับผม|ครับ|ค่ะ|คะ|คับ|นะ|จ้ะ|จ้า|ค่า)+$/;

/** ทำข้อความให้เทียบกันง่าย: ตัวเล็ก ตัดช่องว่าง/เครื่องหมาย/คำลงท้าย */
export function normalizeAnswer(text) {
  return String(text || "")
    .toLowerCase()
    .replace(SPACES, "")
    .replace(POLITE, "");
}

/** ผู้เล่นพูดคำตอบที่ถูก (หรือคำตอบที่ยอมรับ) ออกมาตรง ๆ ไหม — ไม่ต้องถาม AI */
export function quickMatch(userText, answers) {
  const u = normalizeAnswer(userText);
  if (!u) return false;
  return answers.some((a) => {
    const n = normalizeAnswer(a);
    return n.length >= 2 && u.includes(n);
  });
}

/** ข้อความนี้ขอเริ่มเกมไหม */
export function isStartRequest(text, words = QUIZ_DEFAULTS.quizStartWords) {
  const t = normalizeAnswer(text);
  return words.some((w) => {
    const n = normalizeAnswer(w);
    return n && t.includes(n);
  });
}

const QUIT = ["เลิกเล่น", "ไม่เล่นแล้ว", "หยุดเล่น", "หยุดเกม", "จบเกม", "ออกจากเกม", "พอแล้ว"];
const REPEAT = ["ถามอีกที", "ถามอีกครั้ง", "ทวนคำถาม", "พูดอีกที", "พูดอีกครั้ง", "ว่าไงนะ", "ไม่ได้ยิน", "อะไรนะ"];

export function isQuitText(text) {
  const t = normalizeAnswer(text);
  return QUIT.some((w) => t.includes(w));
}

export function isRepeatText(text) {
  const t = normalizeAnswer(text);
  return REPEAT.some((w) => t.includes(w));
}
