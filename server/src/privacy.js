// กรองข้อมูลส่วนตัวก่อนเก็บความจำ/บันทึก (ข้อ 9.4)
export const MASK = "[ข้อมูลส่วนตัว]";

const PHONE_RE = /0(?:[\s-]?\d){8,9}(?!\d)/g; // เบอร์โทร 9–10 หลัก เว้นวรรคหรือขีดตรงไหนก็ได้ เช่น 081 234 5678
const ID13_RE = /\d(?:[\s-]?\d){12}/g; // เลขบัตรประชาชน เขียนแบบ 1 2345 67890 12 3 ก็ได้
// ตัวเลขที่ถอดเสียงมาเป็นคำอ่านติดกันตั้งแต่ 9 ตัว
const SPOKEN_DIGITS_RE = /(?:(?:ศูนย์|หนึ่ง|นึง|สอง|โท|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า)[\s-]*){9,}/g;
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
// เฉพาะการแนะนำตัวเอง (ผมชื่อ/หนูชื่อ/ฉันชื่อ/ดิฉันชื่อ/เราชื่อ/ชื่อของผม.../ชื่อของฉัน...)
// กรองแค่ "ส่วนชื่อ" ที่ตามมา (จนถึงช่องว่าง/เครื่องหมาย/คำลงท้ายสุภาพ) ไม่แตะคำถามทั่วไปเช่น "ชื่อโรงเรียนอะไร"
const SELF_INTRO_PREFIXES = [
  "ดิฉันชื่อ",
  "ผมชื่อ",
  "หนูชื่อ",
  "ฉันชื่อ",
  "เราชื่อ",
  "ชื่อของผมคือ",
  "ชื่อของฉันคือ",
  "ชื่อของผม",
  "ชื่อของฉัน",
].sort((a, b) => b.length - a.length);

const POLITE_TRAILING = ["ครับ", "คับ", "ค่ะ", "คะ", "นะ", "จ้ะ"];

const NAME_RE = new RegExp(`(${SELF_INTRO_PREFIXES.join("|")})([^\\s,.!?]+)`, "g");

function stripTrailingParticle(nameToken) {
  for (const p of POLITE_TRAILING) {
    if (nameToken.length > p.length && nameToken.endsWith(p)) {
      return { core: nameToken.slice(0, -p.length), particle: p };
    }
  }
  return { core: nameToken, particle: "" };
}

export function scrub(text) {
  if (typeof text !== "string" || !text) return text;
  let out = text;
  out = out.replace(NAME_RE, (match, prefix, nameToken) => {
    const { particle } = stripTrailingParticle(nameToken);
    return `${prefix}${MASK}${particle}`;
  });
  out = out.replace(EMAIL_RE, MASK);
  out = out.replace(ID13_RE, MASK);
  out = out.replace(PHONE_RE, MASK);
  out = out.replace(SPOKEN_DIGITS_RE, MASK);
  return out;
}

/** ดึง "ชื่อ" ที่ผู้ถามแนะนำตัวไว้ (เช่น "ผมชื่อสมชาย" → ["สมชาย"]) ใช้กรองชื่อเดียวกันที่โผล่ในข้อความอื่น */
export function extractNames(text) {
  if (typeof text !== "string" || !text) return [];
  const names = new Set();
  for (const m of text.matchAll(NAME_RE)) {
    const { core } = stripTrailingParticle(m[2]);
    if (core.length >= 2) names.add(core);
  }
  return [...names];
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * scrub ตามปกติ แล้วกรองชื่อที่รู้อยู่แล้วทุกตำแหน่ง (ภาษาไทยไม่เว้นวรรคระหว่างคำ จึงแทนแบบ substring
 * ซึ่งครอบคลุม "คุณสมชาย" "น้องสมชาย" ด้วย)
 */
export function scrubWithNames(text, names) {
  let out = scrub(text);
  if (typeof out !== "string" || !out || !Array.isArray(names)) return out;
  const list = [...new Set(names.filter((n) => typeof n === "string" && n.length >= 2))]
    .sort((a, b) => b.length - a.length);
  for (const name of list) {
    out = out.replace(new RegExp(escapeRegExp(name), "g"), MASK);
  }
  return out;
}

export default { scrub, extractNames, scrubWithNames };
