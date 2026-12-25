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

// ตัวถอดเสียงเขียน "น้องบอท" ได้หลายแบบ รวมภาษาอังกฤษ — ใช้เพิ่มให้เองเมื่อคำเรียกมี "น้องบอท" (ไม่ต้องไปตั้งค่า)
const SOUND_ALIKE = {
  น้องบอท: ["น้องbot", "น้องbots", "น้องbolt", "น้องboss", "น้องball", "น้องbott", "น้องโบ๊ท", "น้องบ๊อท", "น้องบ๊อบ", "น้องบอต", "น้องบอร์ด", "น้องปอด", "น้องปอต", "น้องพอท", "น้องวอท", "นองบอท", "ลองบอท", "nongbot", "nongbob"],
};

function withSoundAlike(wakeWords) {
  const extra = wakeWords.flatMap((w) => SOUND_ALIKE[normalize(String(w))] || []);
  return extra.length ? [...wakeWords, ...extra] : wakeWords;
}

// เสียงใกล้ "น้องบอท" แต่เป็นคำอื่นแน่ ๆ เช่น "น้องบอกว่า" "น้องบอย" "น้องปอ" (ตรวจเฉพาะตอนเทียบแบบใกล้เคียง)
const NOT_WAKE = /(?:น้อง|ลอง|ของ|ต้อง)บอ(?:ก|ย|ม)|น้องปอ(?![ดตท])|ของบอ/;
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
  const wakeWords = withSoundAlike(configuredWords);
  const { norm, map } = normalizeWithMap(text);
  if (!norm) return { matched: false };

  let best = null; // {idx, len, exact, score}

  for (const w of wakeWords) {
    const nw = normalize(w);
    if (!nw) continue;
    const idx = norm.indexOf(nw); // ตรงตัว: อยู่ตรงไหนของประโยคก็ได้ เช่น "ห้องน้ำอยู่ไหนครับน้องบอท"
    // เจอหลายแบบ ใช้ตัวที่ยาวสุด ("น้องbots" ไม่เหลือ s ค้าง)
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
        // คะแนนเท่ากัน เลือกช่วงที่ขึ้นต้นเหมือนคำเรียก ไม่อย่างนั้นจะตัดเลื่อนไปกินตัวอักษรของคำก่อนหน้า ("ไหน น้องบอล")
        const aligned = window.slice(0, 2) === nw.slice(0, 2);
        if (!best || score > best.score || (score === best.score && aligned && !best.aligned)) {
          best = { idx: i, len: window.length, exact: false, score, aligned };
        }
      }
    }
    if (!best || best.score < wakeMatch) return { matched: false };
    if (NOT_WAKE.test(norm.slice(Math.max(0, best.idx - 2), best.idx + best.len + 1))) return { matched: false };
  }

  const startOrig = map[best.idx];
  const endNormIdx = best.idx + best.len - 1;
  const endOrig =
    endNormIdx < map.length ? map[endNormIdx] + 1 : text.length;

  let remainder = (text.slice(0, startOrig) + text.slice(endOrig)).trim();
  // ตะโกนเรียกซ้ำ ๆ "น้องบอทน้องบอทน้องบอท" → ตัดชื่อออกให้หมด
  const again = remainder ? detectWakeWord(remainder, configuredWords, 1) : null;
  if (again?.matched && again.exact) remainder = again.remainder;
  const bare = remainder.replace(CALL_ONLY, "").length === 0;

  return {
    matched: true,
    exact: best.exact,
    score: best.score,
    bare,
    remainder,
  };
}

export const _internal = { normalize, diceCoefficient };

export default { detectWakeWord };
