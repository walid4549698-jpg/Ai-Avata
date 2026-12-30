// กติกาเกมตอบคำถาม — ค่าเริ่มต้นและฟังก์ชันล้วน (ไม่อ่านไฟล์ ไม่เรียก AI)
// ใช้ร่วมกันทั้งเซิร์ฟเวอร์ (quiz.js, store/settings.js) และหน้าต่างตั้งค่า (tools/start-server.mjs)

export const QUIZ_DEFAULTS = {
  quizEnabled: true,
  quizQuestions: 3, // ถามกี่ข้อต่อรอบ
  quizWinAt: 2, // ตอบถูกกี่ข้อจึงได้รางวัล
  quizAnswerSec: 20, // หลังถามจบ เปิดหูรอคำตอบกี่วินาที (ไม่ต้องเรียกชื่อชลจิก่อนตอบ)
  quizStartWords: ["เล่นเกม", "เริ่มเกม", "เกมตอบคำถาม", "ตอบคำถามชิงรางวัล", "ทายปัญหา", "ควิซ", "ถามผมหน่อย", "ถามหนูหน่อย", "ถามฉันหน่อย", "เกมสตีม", "ตอบคำถามโครงงาน"],
  quizIdleHint: "พูดว่า 'ชลจิ เล่นเกม' เพื่อตอบคำถามลุ้นรางวัล", // ชวนเล่นบนจอตอนว่าง (ว่าง = ไม่แสดง)
  quizWinMessage: "ยินดีด้วยฮะ ตอบถูก {correct} จาก {total} ข้อ ได้รางวัลแล้ว รอเจ้าหน้าที่นำรางวัลมาให้สักครู่นะฮะ",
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

// คำที่มากับการขอเล่น ไม่ได้ทำให้ความหมายเปลี่ยน (รวมคำขอแบบสุภาพ เช่น "ขอเล่นเกมได้ไหมครับ")
const REQUEST_FILLER = [
  "ขอ", "อยาก", "อยากจะ", "ช่วย", "มา", "ลอง", "ให้", "เริ่ม", "เปิด", "หน่อย", "ด้วย", "กัน", "กันเถอะ", "เถอะ", "เลย", "สิ", "ซิ", "ที", "นะ",
  "ได้ไหม", "ได้มั้ย", "ได้ไม๊", "ได้หรือเปล่า", "ได้ป่าว", "ไหม", "มั้ย", "อีก", "รอบ", "ครั้ง", "ตา", "สัก", "หนึ่ง", "1", "ใหม่", "ตอนนี้", "จะ", "แล้ว",
  "น้องชลจิ", "ชลจิ", "มึง", "กู", "วะ", "เว้ย", "ดิ", "ป่ะ", "ปะ", "ส์", "ผม", "หนู", "ฉัน", "เรา", "พวกเรา", "พี่", "สวัสดี", "หวัดดี", "ครับ", "ฮะ", "ฮ่ะ", "ฮับ", "ค่ะ", "คะ", "คับ",
  "เกม", "ตอบคำถาม", "ชิงรางวัล", "ลุ้นรางวัล", "รางวัล", "สตีม", "steam", "โครงงาน", "กับ", "ของ", "และ", "เล่น",
].sort((a, b) => b.length - a.length);
const FILLER_RE = new RegExp(REQUEST_FILLER.join("|"), "g");
// มีคำพวกนี้พร้อมเนื้อหาอื่น = กำลังถาม/ปฏิเสธ ไม่ได้ขอเล่น เช่น "เล่นเกมในห้องเรียนได้ไหม" "ไม่อยากเล่นเกม"
// พูดถึงการเล่นเกม แต่ไม่ได้ขอเล่น เช่น "เลิกเล่นเกม" "แม่ด่าเพราะเล่นเกม"
const NOT_NOW_RE = /เลิก|หยุด|เพราะ|ด่า|เก่ง|เบื่อ|ติดเกม|เมื่อวาน|กำลังเล่น|ชอบเล่น|ชนะ|แพ้/;
const ASKING_RE = /ไหม|มั้ย|ไม๊|หรือ|ป่าว|ยังไง|อย่างไร|ทำไม|เมื่อไ|ไหน|อะไร|กี่|เท่าไ|ใคร|ห้าม|ไม่|ผิด/;

/** ข้อความนี้ขอเริ่มเกมไหม (ประโยคคำถามที่บังเอิญมีคำว่าเล่นเกม ไม่นับ) */
export function isStartRequest(text, words = QUIZ_DEFAULTS.quizStartWords) {
  const t = normalizeAnswer(text);
  const hit = words.map(normalizeAnswer).filter((n) => n && t.includes(n)).sort((a, b) => b.length - a.length)[0];
  if (!hit || NOT_NOW_RE.test(t)) return false;
  const rest = t.split(hit).map((part) => part.replace(FILLER_RE, "")).join("");
  return !rest || !ASKING_RE.test(rest + t.split(hit).join(""));
}

const QUIT = ["เลิกเล่น", "ไม่เล่นแล้ว", "หยุดเล่น", "หยุดเกม", "จบเกม", "ออกจากเกม", "พอแล้ว", "ไม่อยากเล่น", "ไม่เล่นต่อ", "ขอเลิก", "เลิกเกม", "ออกเกม", "เบื่อแล้ว", "ไม่เอาแล้ว"];
const REPEAT = ["ถามอีกที", "ถามอีกครั้ง", "ทวนคำถาม", "พูดอีกที", "พูดอีกครั้ง", "ว่าไงนะ", "ไม่ได้ยิน", "อะไรนะ"];

const GIVE_UP = ["ไม่รู้", "ไม่ทราบ", "ขอข้าม", "ข้ามข้อ", "ข้ามไป", "ยอมแพ้", "นึกไม่ออก", "ตอบไม่ได้", "เฉลย", "บอกคำตอบ", "ขอคำตอบ", "คำตอบคืออะไร", "ตอบเอง", "ตอบให้", "ไม่ตอบ"];
// ถามเรื่องอื่นจริง ๆ เช่น "ห้องน้ำอยู่ไหน" — ไม่นับคำตอบแบบไม่แน่ใจ เช่น "มะเขือเทศใช่ไหม" "ข้อไหนก็ได้"
const OTHER_QUESTION_RE = /ไหน|อะไร|กี่|ยังไง|อย่างไร|ทำไม|เมื่อไ|เท่าไ|ใคร|(?:ได้|มี|เปิด|ปิด|อยู่).*(?:ไหม|มั้ย|ไม๊)/;

// ห้ามใส่คำที่ต่อกันแล้วเป็นอีกคำในรายการ (เช่น "ยากจัง" กับ "ยาก"+"จัง") — พูดซ้ำยาว ๆ แล้วเซิร์ฟเวอร์จะค้างทั้งระบบ
// ยังไม่ได้ตอบอะไร: ลังเล ทักทาย หรือเสียงรับคำ (ถอดเสียงได้ทั้งประโยคเป็นคำพวกนี้)
const NO_ANSWER_RE = /^(?:เอ่อ+|อืม+|อือ+|เออ+|อ๋อ+|เอ๊ะ|เอ|อ่า+|แป๊บ|เดี๋ยว|ก่อน|ขอ|คิด|ดู|รอ|สักครู่|นึง|ไม่แน่ใจ|ยังไงดี|อะไรดี|ข้อไหนดี|ยาก|จัง|เลย|นะ|แล้ว|ฮัลโหล|ฮัลโล|สวัสดี|หวัดดี|โอเค|ขอบคุณ|ได้|จ้า|ใช่|ชลจิ|ครับ|คับ|ค่ะ|คะ)+$/;
// หัวเราะหรือทำเสียงแกล้ง
const LAUGH_RE = /^(?:ฮ่า+|ฮะ+|ฮิ+|หึ+|คิ+|อิ+|5{3,}|ปู๊ด+|แบร่+|แว้+|บลา+|ลา+|เย้+|อ้าก+|กรี๊ด+)+$/;
/** ตัด ๆ และตัวอักษรที่ลากยาวให้เหลือ 3 ตัว ("5555555555" → "555") กฎด้านล่างจึงไม่ต้องลองแบ่งเป็นล้านแบบ */
const shortRuns = (text) => normalizeAnswer(text).replace(/ๆ/g, "").replace(/(.)\1{3,}/g, "$1$1$1");
export function isLaugh(text) {
  return LAUGH_RE.test(shortRuns(text));
}

export function isHesitation(text) {
  const t = shortRuns(text);
  return !t || NO_ANSWER_RE.test(t) || isLaugh(text);
}

/** ผู้เล่นบอกว่าไม่รู้หรือขอข้าม */
export function isGiveUpText(text) {
  const t = normalizeAnswer(text);
  return t === "ข้าม" || GIVE_UP.some((w) => t.includes(w));
}

/** ถามความหมาย เช่น "ลิโดเคนคืออะไร" — เป็นคำถามแน่ ไม่ใช่คำตอบ */
export function asksMeaning(text) {
  return /(?:คืออะไร|คือใคร|แปลว่าอะไร|หมายความว่า|หมายถึงอะไร)$/.test(normalizeAnswer(text));
}

/** ข้อความหน้าตาเป็นคำถามเรื่องอื่น (ใช้คู่กับที่เอไอตัดสินว่าเป็นการคุย) */
export function looksLikeQuestion(text) {
  const t = normalizeAnswer(text);
  return !t.includes("ก็ได้") && OTHER_QUESTION_RE.test(t);
}

export function isQuitText(text) {
  const t = normalizeAnswer(text);
  return QUIT.some((w) => t.includes(w));
}

export function isRepeatText(text) {
  const t = normalizeAnswer(text);
  return REPEAT.some((w) => t.includes(w));
}
