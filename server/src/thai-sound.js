// เทียบคำไทยตาม "เสียงอ่าน" แทนตัวสะกด — ใช้จับคำตอบเกมที่สะกดผิดหรือถูกถอดเสียงเพี้ยน (ไม่ใช้เอไอ)
import { normalizeAnswer } from "./quiz-rules.js";

// ตัวอักษรที่อ่านเสียงเดียวกัน ให้เหลือตัวเดียว
const SAME = {};
for (const [to, from] of Object.entries({
  ค: "ขฃฅฆ", ช: "ฉฌ", ส: "ซศษ", ด: "ฎ", ต: "ฏ", ท: "ฐถธฑฒ", น: "ณ", พ: "ผภ", ฟ: "ฝ", ย: "ญ", ล: "รฬ", ห: "ฮ",
  า: "ะั", "ี": "ิ", "ื": "ึ", "ู": "ุ", ไ: "ใ",
})) for (const c of from) SAME[c] = to;

/** ข้อความ → เสียงอ่านแบบย่อ (ไม่สนวรรณยุกต์ การันต์ สระสั้นยาว) */
export function sound(text) {
  return normalizeAnswer(text)
    .replace(/เเ/g, "แ")
    .replace(/[๐-๙]/g, (d) => "๐๑๒๓๔๕๖๗๘๙".indexOf(d))
    .replace(/[ก-ฮ][ิุ]?์/g, "")
    .replace(/[็่-๋ํ๎ฺๆฯ]/g, "")
    .replace(/รร/g, "า")
    .replace(/ำ/g, "าม")
    .replace(/ัย|ไย/g, "ไ")
    .replace(/ห(?=[งญณนมยรลฬว])/g, "")
    .replace(/[ก-ู]|[เ-ไ]/g, (c) => SAME[c] || c);
}

// เสียงที่ตัวถอดเสียงสับกันบ่อย คิดเป็นผิดครึ่งเดียว
const NEAR = ["กค", "ดตท", "จชส", "นล", "มนง", "บปพ", "พฟ", "เแ", "โอ", "ีืเ", "vb"];
const isNear = (a, b) => NEAR.some((g) => g.includes(a) && g.includes(b));
const swapCost = (a, b) => (a === b ? 0 : isNear(a, b) ? 0.5 : 1);
const dropCost = (c) => ("ลวาีืู".includes(c) ? 0.5 : 1); // ควบกล้ำหรือสระหาย เช่น "กานพู"
const EXTRA_COST = 0.35; // พูดเกินคำตอบมาหนึ่งตัวอักษร เช่น "ภาคตะวันตก" ไม่ใช่ "ภาคใต้"

/** ระยะต่างของ word กับช่วงที่ใกล้ที่สุดใน text (0 = เสียงตรงกัน) */
function distanceWithin(word, text) {
  let prev = new Array(text.length + 1).fill(0);
  for (const w of word) {
    const row = [prev[0] + dropCost(w)];
    for (let j = 1; j <= text.length; j++)
      row[j] = Math.min(prev[j - 1] + swapCost(w, text[j - 1]), prev[j] + dropCost(w), row[j - 1] + 1);
    prev = row;
  }
  return Math.min(...prev);
}

// คำเกริ่น/คำลงท้ายที่ไม่ใช่เนื้อคำตอบ
const LEAD = /^(?:เอ่อ+|อืม+|อ๋อ|เอ|คำตอบ|ตอบว่า|ตอบ|น่าจะ|คิดว่า|ผมว่า|หนูว่า|ผม|หนู|ฉัน|ก็|คือ|เป็น|ต้อง|ใช่|มัน(?=คือ|เป็น|น่าจะ)|เอา|ขอ(?=ตอบ))/;
const TAIL = /(?:ใช่ไหม|ใช่มั้ย|ใช่ป่าว|ใช่ปะ|หรือเปล่า|หรือป่าว|รึเปล่า|ไหม|มั้ย|มั้ง|แหละ|แน่เลย|แน่นอน|ถูกไหม|นะ|ครับ|คับ|ค่ะ|คะ)$/;

/** เหลือแต่เนื้อคำตอบ เช่น "น่าจะเป็นกานพลูมั้งครับ" → "กานพลู" */
export function coreAnswer(text) {
  let t = normalizeAnswer(text);
  for (let prev = ""; prev !== t; ) {
    prev = t;
    t = t.replace(LEAD, "").replace(TAIL, "") || t;
  }
  return t;
}

const MAX_DIFF = 0.24; // ต่างได้ไม่ถึงหนึ่งในสี่ของความยาวคำ
const SHORT = 3; // คำสั้นต้องเสียงตรงแทบทั้งคำ (เช่น "ผล" "ราก") ไม่งั้นไปชนคำอื่น

/** ต่างกันแค่ไหน 0..1 (null = ไม่ใกล้พอ) */
export function soundDiff(text, word) {
  const t = sound(coreAnswer(text));
  const w = sound(word);
  if (!t || !w) return null;
  if (t === w) return 0;
  if (w.length <= SHORT) return t.length === w.length && distanceWithin(w, t) <= 0.5 ? 0.5 / w.length : null;
  if (t.includes(w)) return 0;
  const diff = (distanceWithin(w, t) + EXTRA_COST * Math.max(0, t.length - w.length)) / w.length;
  return diff <= MAX_DIFF ? diff : null;
}

export default { sound, soundDiff, coreAnswer };
