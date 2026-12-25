// คำตอบทันทีที่ไม่ต้องใช้เอไอ: วันเวลา ทักทาย ขอบคุณ ลา และเสียงที่ไม่เป็นคำ
// (โมเดลเล็กตอบเรื่องพวกนี้เพี้ยน เช่น "ขอบคุณครับ" → "ยินดีด้วยครับ" และเดาวันที่จากไฟล์ความรู้)
import { isLaugh, looksLikeQuestion } from "./quiz-rules.js";
import { scrub } from "./privacy.js";

const DAYS = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
const MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const OFFSET = { เมื่อวาน: -1, วันนี้: 0, พรุ่งนี้: 1, มะรืน: 2 };

const END = "(?:แล้ว|อ่ะ|เหรอ|หรอ|นะ|ครับ|คับ|ค่ะ|คะ)*$";
const DATE_RE = new RegExp(`^(?:แล้ว)?(เมื่อวาน|วันนี้|พรุ่งนี้|มะรืน)(?:นี้)?(?:เป็น|คือ|ตรงกับ)?(?:วันอะไร|วันที่เท่าไ[รห](?:ร่|่)?|วันที่อะไร|วันไหน)${END}`);
const TIME_RE = new RegExp(`^(?:ตอนนี้|ขณะนี้|นี่)?(?:มัน)?(?:กี่โมง|เวลาเท่าไ[รห](?:ร่|่)?|เวลากี่โมง|บอกเวลา)${END}`);

export function answerClock(text, now = new Date()) {
  const t = String(text || "").replace(/[\s.,!?]+/g, "");
  if (TIME_RE.test(t)) {
    const m = now.getMinutes();
    return `ตอนนี้ ${now.getHours()} นาฬิกา${m ? ` ${m} นาที` : "ตรง"}ครับ`;
  }
  const d = DATE_RE.exec(t);
  if (!d) return null;
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + OFFSET[d[1]]);
  return `${d[1]}เป็นวัน${DAYS[day.getDay()]}ที่ ${day.getDate()} ${MONTHS[day.getMonth()]} ${day.getFullYear() + 543} ครับ`;
}

// ทั้งประโยคต้องเป็นคำพวกนี้เท่านั้น ("สวัสดีครับ ห้องน้ำอยู่ไหน" ต้องไปถึงเอไอ)
const TAIL = "(?:ครับ|คับ|ค่ะ|คะ|จ้า|จ้ะ|นะ|ค่า|ชลจิ|ทุกคน|มาก|ๆ)*$";
const SMALL_TALK = [
  [new RegExp(`^(?:สวัสดี|หวัดดี|ดี(?=ครับ|ค่ะ|จ้า|จ้ะ)|ฮัลโหล|ฮัลโล|ไฮ|hello|hi|อันยองฮาเซโย|หนีห่าว|นีฮ่าว|คอนนิจิวะ|อรุณสวัสดิ์)${TAIL}`), "สวัสดีครับ มีอะไรให้ชลจิช่วยไหมครับ"],
  [new RegExp(`^(?:ขอบคุณ|ขอบใจ|แต๊ง(?:กิ้ว|ค์กิ้ว)?|แทงกิ้ว|thankyou|thanks)${TAIL}`), "ด้วยความยินดีครับ"],
  [new RegExp(`^(?:บ๊าย?บาย|บาย|ลาก่อน|ไปแล้วนะ|ไปก่อนนะ|ไปละ|เจอกันใหม่|bye|byebye)${TAIL}`), "แล้วเจอกันใหม่นะครับ เดินทางปลอดภัยครับ"],
  [new RegExp(`^ขอโทษ${TAIL}`), "ไม่เป็นไรเลยครับ"],
  [/^(?:มา|ชลจิ|นาย|เธอ)*(?:เป็นแฟน|รัก|ชอบ|แต่งงาน)(?:กับ|กัน|ผม|หนู|ฉัน|เรา|กู|ชลจิ|นาย|เธอ)*(?:นะ|ไหม|มั้ย|ป่ะ|ปะ|หรือเปล่า|ครับ|ค่ะ|คะ|จัง|ได้)*$/, "ชลจิเป็นเพื่อนกับทุกคนครับ"],
];
const ASK_NAME = /^(?:(?:ช่วย|ลอง|ขอ)*แนะนำตัว(?:เอง)?(?:หน่อย|ที|สิ|ด้วย|ได้ไหม)*|(?:ชลจิ|คุณ|นาย|เธอ|แก|หนู|น้อง|ตัวเอง|ตัวการ์ตูนนี้?|นี่)*(?:มี)?ชื่อ(?:ว่า|จริง|เล่น)?(?:อะไร|ไร)|(?:ชลจิ|คุณ|นาย|เธอ|แก|น้อง|นี่)*(?:เป็น|คือ)(?:ใคร|ตัวอะไร))(?:เหรอ|หรอ|อ่ะ|นะ|ครับ|คับ|ค่ะ|คะ)*$/;
const NAME_REPLY = "ชื่อชลจิครับ เป็นตัวการ์ตูนต้อนรับของโรงเรียน อยากรู้อะไรถามชลจิได้เลยครับ";
const ASK_GAME = /^(?:ที่นี่|ชลจิ|แล้ว)?มี(?:เกม|อะไร)(?:อะไร)?(?:ให้|สนุกๆ)?เล่น(?:บ้าง|ไหม|มั้ย|ด้วย)*(?:ครับ|คับ|ค่ะ|คะ)?$/;
const PERSONAL_REPLY = "ยินดีที่ได้รู้จักครับ แต่อย่าบอกชื่อหรือเบอร์โทรกับชลจินะครับ ชลจิไม่จำไว้ครับ";
const LAUGH_REPLY = "อารมณ์ดีจังเลยครับ มีอะไรอยากถามชลจิไหมครับ";
export const NOT_HEARD_REPLY = "ชลจิฟังไม่ออกครับ ลองพูดอีกครั้งนะครับ";

/** ประโยคตายตัว (ไม่รวมวันเวลา) — ใช้เตรียมเสียงไว้ล่วงหน้า */
export const phrases = () => [...SMALL_TALK.map(([, reply]) => reply), NAME_REPLY, LAUGH_REPLY, PERSONAL_REPLY, NOT_HEARD_REPLY];

/** คำตอบทันที { reply, emotion } หรือ null ถ้าต้องถามเอไอ */
export function quickReply(text, { now, game = true } = {}) {
  const clock = answerClock(text, now);
  if (clock) return { reply: clock, emotion: "neutral" };
  const t = String(text || "").toLowerCase().replace(/[\s.,!?'"\u200b-\u200f]+/g, "");
  const hit = SMALL_TALK.find(([re]) => re.test(t));
  if (hit) return { reply: hit[1], emotion: "happy" };
  if (ASK_NAME.test(t)) return { reply: NAME_REPLY, emotion: "happy" };
  if (game && ASK_GAME.test(t)) return { reply: "มีเกมตอบคำถามชิงรางวัลครับ พูดว่าเล่นเกมได้เลยครับ", emotion: "happy" };
  if (scrub(text) !== text && !looksLikeQuestion(text)) return { reply: PERSONAL_REPLY, emotion: "happy" }; // แนะนำตัวหรือบอกเบอร์เฉย ๆ
  if (isLaugh(text)) return { reply: LAUGH_REPLY, emotion: "happy" };
  // ไม่มีตัวอักษรเลย ตัวเดียวโดด ๆ แป้นพิมพ์มั่ว หรือคำลงท้ายรัว ๆ
  if (!/[ก-ฮa-z0-9๐-๙\u3400-\u9fff]/.test(t) || /^[ก-ฮa-z]$/.test(t) || /^[bcdfghjklmnpqrstvwxz]{5,}$/.test(t) || /^asdf|^qwer/.test(t) || /^(?:ครับ|คับ|ค่ะ|คะ){2,}$/.test(t))
    return { reply: NOT_HEARD_REPLY, emotion: "neutral" };
  return null;
}

export default { answerClock, quickReply };
