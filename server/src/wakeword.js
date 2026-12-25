// จับคำเรียกจากข้อความ (ข้อ 9.5 ก.)
// ปรับข้อความ: ตัดช่องว่าง เครื่องหมาย ก่อนเทียบ แล้วรักษาตำแหน่งเดิมไว้เพื่อตัดคำเรียกออกจากข้อความจริง

function normalizeWithMap(text) {
  const chars = [];
  const map = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (/[฀-๿a-zA-Z0-9]/.test(ch)) {
      chars.push(ch.toLowerCase());
      map.push(i);
    }
  }
  return { norm: chars.join(""), map };
}

function normalize(text) {
  return normalizeWithMap(text).norm;
}

function bigrams(s) {
  const grams = [];
  for (let i = 0; i < s.length - 1; i++) grams.push(s.slice(i, i + 2));
  return grams;
}

function diceCoefficient(a, b) {
  if (a.length === 0 && b.length === 0) return 1;
  const ga = bigrams(a);
  const gb = bigrams(b);
  if (ga.length === 0 || gb.length === 0) return a === b ? 1 : 0;
  const mapB = new Map();
  for (const g of gb) mapB.set(g, (mapB.get(g) || 0) + 1);
  let matches = 0;
  for (const g of ga) {
    const c = mapB.get(g);
    if (c > 0) {
      matches++;
      mapB.set(g, c - 1);
    }
  }
  return (2 * matches) / (ga.length + gb.length);
}

const WAKE_PREFIX_WINDOW = 12; // แบบใกล้เคียง (ไม่ตรงตัว) หาเฉพาะต้นและท้ายประโยค
const WAKE_SUFFIX_WINDOW = 8;

// ---------- ชื่อ "ชลจิ" ----------
// ตัวถอดเสียงเขียนชื่อนี้ได้หลายแบบ (ชนจิ ชลจี ชลจิต ฉลจิ chonji ...) และชื่อสั้น จึงไปซ้อนอยู่ในคำอื่นได้
// เช่น "ชุมชนจิตอาสา" "ประชาชนจีน" "รถชนจิ้งจก" — ต้องดูตัวอักษรรอบ ๆ ด้วย ไม่ใช่แค่มีตัวหนังสือตรงกัน
// ใช้ให้เองเมื่อคำเรียกในการตั้งค่ามี "ชลจิ"
const NAME = "ชลจิ";
const MARK = "[ะ-ฺๅ็-๎]"; // สระ/วรรณยุกต์ที่ต้องเกาะตัวหน้า
const END = "(?=$|[^ก-๎]|ๆ)";
// ตัวถัดไปขึ้นพยางค์ใหม่ (คำถัดไป) ไม่ใช่ตัวสะกดของชื่อ: "ชนจิ|นี่" ใช่ แต่ "ชนจีน" "ชนจิบ" ไม่ใช่
const NEXT_WORD = `(?=[เแโไใ]|[ขคฉชซฝฟผพถทธยรลศสหอฮ]|ดนตรี|[กงจดตนบปมว](?:${MARK}|[อรล]))`;
const REAL_WORD = "(?!จิต(?:อาสา|สำ|ใจ|ใต้|วิท|รกร|สาธาร|แพทย์|เวช|เภท|ศึกษา|ผิด)|จีนกลาง)";
// "ชลจิต ห้องน้ำ" ต เป็นส่วนของชื่อ แต่ "ชลจิตอนนี้" "ชลจิตรงไหน" "ชลจิตก" ต เป็นของคำถัดไป
const FINAL_T = `ต(?:ต์|์|ร${END}|${END}|(?=[เแโไใ]|[ขคฉชซฝฟผพถทธยศสหฮ](?!์)|[กงจดนบปมว](?:${MARK}|อ)))`;
const JI = `จิ(?:${FINAL_T}|(?!${MARK}))`;
const JI_LOOSE = `จ[ิี][่-๋]?(?:${END}|${NEXT_WORD})|ช[ิี][่-๋]?${END}`;
const COMPOUND = "(?<!ประชา|เยาว|ชุม|มวล|เอก|ธารณ|ปวง|ฝูง|หมู่|สามัญ|ปุถุ|อารย|อริย|ทุร|บรรพ|วัย|วรรณ|รถ|โดน|ถูก|เดิน|วิ่ง|พุ่ง|ขับ|ขี่)";
const NAME_RE = new RegExp(
  "(?:(?:น้อง|นอง|ลอง|พี่|คุณ)\\s*)?(?:" +
    `(?:ชล(?:ละ|ะ)?|ชะละ)\\s*${REAL_WORD}(?:${JI}|${JI_LOOSE})|` +
    `${COMPOUND}(?:ชน|ชอน|โชน|ชุน|ฉล|ฉน|ซน|ซล)\\s?${REAL_WORD}(?:จิ${FINAL_T}|จ[ิี](?:${END}|${NEXT_WORD})|จ[ิี][่-๋]${END})|` +
    "\\b(?:ch|sh|j)oh?[ln][\\s-]*(?:jee|jie|ji|chi|gi)t?\\b)",
  "i"
);

/** ตำแหน่งชื่อ "ชลจิ" (รวมแบบถอดเสียงเพี้ยน) ในข้อความ — { start, end } หรือ null */
export function findName(text) {
  const m = NAME_RE.exec(text);
  return m && { start: m.index, end: m.index + m[0].length };
}

const isNameForm = (word) => {
  const hit = findName(word);
  return !!hit && hit.start === 0 && hit.end === word.length;
};
const ATTACHED = new RegExp(`^${MARK}`);

// พูดแค่คำพวกนี้นอกจากชื่อ = เรียกเฉย ๆ ยังไม่ได้ถาม
const CALL_ONLY = /ๆ|เฮ้ย|เฮ้|เว้ย|โว้ย|วะ|ฮัลโหล|ฮัลโล|ไอ้|นี่|จ๋า|จ้า|จ้ะ|ครับ|คับ|ค่ะ|คะ|[\s.,!?ฯ]/g;

/**
 * ตรวจว่าข้อความมีคำเรียกอยู่หรือไม่
 * @returns {{matched:false}|{matched:true, exact:boolean, score:number, bare:boolean, remainder:string}}
 */
export function detectWakeWord(text, configuredWords, wakeMatch = 0.75) {
  if (!text || !Array.isArray(configuredWords) || configuredWords.length === 0) {
    return { matched: false };
  }
  text = text.replace(/[\u200b-\u200f\u2060\ufeff]/g, "");
  const { norm, map } = normalizeWithMap(text);
  if (!norm) return { matched: false };

  const words = configuredWords.map((w) => String(w).trim());
  if (words.some((w) => normalize(w) === NAME)) {
    const hit = findName(text);
    if (hit) return called(text, hit.start, hit.end, { exact: true, score: 1 }, configuredWords);
  }
  // คำที่เป็นชื่อแบบเพี้ยนอยู่แล้ว (เช่นเพิ่มจากโหมดฝึกคำเรียก) ใช้กฎด้านบนอย่างเดียว ไม่อย่างนั้น "ชุมชนจิตอาสา" จะปลุก
  const wakeWords = words.some((w) => normalize(w) === NAME) ? words.filter((w) => !isNameForm(w)) : words;

  let best = null; // {idx, len, exact, score}

  for (const w of wakeWords) {
    const nw = normalize(w);
    if (!nw) continue;
    const idx = norm.indexOf(nw); // ตรงตัว: อยู่ตรงไหนของประโยคก็ได้
    if (idx !== -1 && ATTACHED.test(norm.slice(idx + nw.length))) continue; // คำอื่นที่ขึ้นต้นเหมือนกัน
    // เจอหลายแบบ ใช้ตัวที่ยาวสุด
    if (idx !== -1 && (!best || nw.length > best.len)) {
      best = { idx, len: nw.length, exact: true, score: 1 };
    }
  }

  if (!best) {
    const limit = Math.min(norm.length, WAKE_PREFIX_WINDOW + 6);
    for (const w of wakeWords) {
      const nw = normalize(w);
      if (!nw) continue;
      const tail = norm.length - nw.length - WAKE_SUFFIX_WINDOW;
      for (let i = 0; i < norm.length; i++) {
        if (i > limit && i < tail) continue;
        const window = norm.slice(i, i + nw.length);
        if (window.length < Math.ceil(nw.length * 0.6)) continue;
        const score = diceCoefficient(window, nw);
        // คะแนนเท่ากัน เลือกช่วงที่ขึ้นต้นเหมือนคำเรียก ไม่อย่างนั้นจะตัดเลื่อนไปกินตัวอักษรของคำก่อนหน้า
        const aligned = window.slice(0, 2) === nw.slice(0, 2);
        if (!best || score > best.score || (score === best.score && aligned && !best.aligned)) {
          best = { idx: i, len: window.length, exact: false, score, aligned };
        }
      }
    }
    if (!best || best.score < wakeMatch) return { matched: false };
  }

  const startOrig = map[best.idx];
  const endNormIdx = best.idx + best.len - 1;
  const endOrig =
    endNormIdx < map.length ? map[endNormIdx] + 1 : text.length;

  return called(text, startOrig, endOrig, best, configuredWords);
}

/** ตัดชื่อออกจากประโยค เหลือแต่คำถาม */
function called(text, start, end, { exact, score }, configuredWords) {
  let remainder = (text.slice(0, start) + text.slice(end)).trim();
  // ตะโกนเรียกซ้ำ ๆ "ชลจิชลจิชลจิ" → ตัดชื่อออกให้หมด
  const again = remainder ? detectWakeWord(remainder, configuredWords, 1) : null;
  if (again?.matched && again.exact) remainder = again.remainder;
  const bare = remainder.replace(CALL_ONLY, "").length === 0;

  return {
    matched: true,
    exact,
    score,
    bare,
    remainder,
  };
}

export const _internal = { normalize, diceCoefficient };

export default { detectWakeWord, findName };
