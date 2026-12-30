// คำตอบทันทีที่ไม่ต้องใช้เอไอ: วันเวลา ทักทาย ขอบคุณ ลา และเสียงที่ไม่เป็นคำ
// (โมเดลเล็กตอบเรื่องพวกนี้เพี้ยน เช่น "ขอบคุณครับ" → "ยินดีด้วยครับ" และเดาวันที่จากไฟล์ความรู้)
import { isLaugh, looksLikeQuestion } from "./quiz-rules.js";
import { scrub } from "./privacy.js";
import { answerSum } from "./calc.js";

const DAYS = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
const MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const OFFSET = { เมื่อวาน: -1, วันนี้: 0, พรุ่งนี้: 1, มะรืน: 2 };

const END = "(?:แล้ว|อ่ะ|เหรอ|หรอ|นะ|ครับ|คับ|ค่ะ|คะ)*$";
const DATE_RE = new RegExp(`^(?:แล้ว)?(เมื่อวาน|วันนี้|พรุ่งนี้|มะรืน)(?:นี้)?(?:เป็น|คือ|ตรงกับ)?(?:วันอะไร|วันที่เท่าไ[รห](?:ร่|่)?|วันที่อะไร|วันไหน)${END}`);
const TIME_RE = new RegExp(`^(?:ตอนนี้|ขณะนี้|นี่)?(?:มัน)?(?:กี่โมง|เวลาเท่าไ[รห](?:ร่|่)?|เวลากี่โมง|บอกเวลา)${END}`);

const YEAR_RE = new RegExp(`^(?:แล้ว)?(ปีนี้|ตอนนี้ปี|นี่ปี|ปีหน้า|ปีที่แล้ว|ปีก่อน)(?:เป็น|คือ|มัน)?(?:ปี)?(?:พศ|คศ|พุทธศักราช|คริสต์ศักราช)?(?:ที่)?(?:อะไร|เท่าไ[รห](?:ร่|่)?)${END}`);
const MONTH_RE = new RegExp(`^(?:แล้ว)?(?:เดือนนี้|ตอนนี้)(?:เป็น|คือ)?เดือน(?:อะไร|ไหน)${END}`);

export function answerClock(text, now = new Date()) {
  const t = String(text || "").replace(/[\s.,!?]+/g, "");
  if (TIME_RE.test(t)) {
    const m = now.getMinutes();
    return `ตอนนี้ ${now.getHours()} นาฬิกา${m ? ` ${m} นาที` : "ตรง"}ฮะ`;
  }
  const y = YEAR_RE.exec(t);
  if (y) {
    const word = /หน้า|แล้ว|ก่อน/.test(y[1]) ? y[1] : "ปีนี้";
    const year = now.getFullYear() + (word === "ปีหน้า" ? 1 : word === "ปีนี้" ? 0 : -1);
    return /คศ|คริสต์/.test(t) ? `${word}คริสต์ศักราช ${year} ฮะ` : `${word}พุทธศักราช ${year + 543} ฮะ`;
  }
  if (MONTH_RE.test(t)) return `เดือนนี้เดือน${MONTHS[now.getMonth()]}ฮะ`;
  const d = DATE_RE.exec(t);
  if (!d) return null;
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + OFFSET[d[1]]);
  return `${d[1]}เป็นวัน${DAYS[day.getDay()]}ที่ ${day.getDate()} ${MONTHS[day.getMonth()]} ${day.getFullYear() + 543} ฮะ`;
}

// ทั้งประโยคต้องเป็นคำพวกนี้เท่านั้น ("สวัสดีครับ ห้องน้ำอยู่ไหน" ต้องไปถึงเอไอ)
const TAIL = "(?:ครับ|คับ|ค่ะ|คะ|จ้า|จ้ะ|นะ|ค่า|พี่ชลจิ|ชลจิ|ทุกคน|มาก|ๆ)*$";
const SMALL_TALK = [
  [new RegExp(`^(?:สวัสดี|หวัดดี|ดี(?=ครับ|ค่ะ|จ้า|จ้ะ)|ฮัลโหล|ฮัลโล|ไฮ|hello|hi|อันยองฮาเซโย|หนีห่าว|นีฮ่าว|คอนนิจิวะ|อรุณสวัสดิ์)${TAIL}`), "สวัสดีฮะ มีอะไรให้พี่ชลจิช่วยไหมฮะ"],
  [new RegExp(`^(?:ขอบคุณ|ขอบใจ|แต๊ง(?:กิ้ว|ค์กิ้ว)?|แทงกิ้ว|thankyou|thanks)${TAIL}`), "ด้วยความยินดีฮะ"],
  [new RegExp(`^(?:บ๊าย?บาย|บาย|ลาก่อน|ไปแล้วนะ|ไปก่อนนะ|ไปละ|เจอกันใหม่|bye|byebye)${TAIL}`), "แล้วเจอกันใหม่นะฮะ เดินทางปลอดภัยฮะ"],
  [new RegExp(`^ขอโทษ${TAIL}`), "ไม่เป็นไรเลยฮะ"],
  [/^(?:มา|พี่|ชลจิ|นาย|เธอ|ผม|หนู)*(?:เป็นแฟน|รัก|ชอบ|แต่งงาน)(?:กับ|กัน|ผม|หนู|ฉัน|เรา|กู|พี่|ชลจิ|นาย|เธอ)*(?:นะ|ไหม|มั้ย|ป่ะ|ปะ|หรือเปล่า|ครับ|ค่ะ|คะ|จัง|ได้)*$/, "พี่ชลจิเป็นเพื่อนกับทุกคนฮะ"],
];
const ASK_NAME = /^(?:(?:ช่วย|ลอง|ขอ)*แนะนำตัว(?:เอง)?(?:หน่อย|ที|สิ|ด้วย|ได้ไหม)*|(?:แล้ว(?=พี่|ชลจิ)|พี่|ชลจิ|คุณ|นาย|เธอ|แก|หนู|น้อง|ตัวเอง|ตัวการ์ตูนนี้?|นี่)*(?:มี)?ชื่อ(?:ว่า|จริง|เล่น)?(?:อะไร|ไร)|(?:แล้ว(?=พี่|ชลจิ)|พี่|ชลจิ|คุณ|นาย|เธอ|แก|น้อง|นี่)*(?:เป็น|คือ)(?:ใคร|ตัวอะไร))(?:เหรอ|หรอ|อ่ะ|นะ|ครับ|คับ|ค่ะ|คะ)*$/;
const NAME_REPLY = "ชื่อชลจิฮะ เป็นบีเวอร์น้อยขนสีฟ้า คอยต้อนรับทุกคนที่โรงเรียน อยากรู้อะไรถามพี่ชลจิได้เลยฮะ";
const ASK_GAME = /^(?:ที่นี่|พี่|ชลจิ|แล้ว)?มี(?:เกม|อะไร)(?:อะไร)?(?:ให้|สนุกๆ)?เล่น(?:บ้าง|ไหม|มั้ย|ด้วย)*(?:ครับ|คับ|ค่ะ|คะ)?$/;
const PERSONAL_REPLY = "ยินดีที่ได้รู้จักฮะ แต่อย่าบอกชื่อหรือเบอร์โทรกับพี่ชลจินะฮะ พี่ชลจิไม่จำไว้ฮะ";
// ไม่มีข้อมูลสภาพอากาศ (เอไอเคยเดาว่า "วันนี้ร้อนหน่อย รู้สึกถึงความร้อนด้วย")
const ASK_WEATHER = new RegExp(`^(?:แล้ว)?(?:วันนี้|ตอนนี้|พรุ่งนี้)?(?:สภาพ)?(?:อากาศ(?:ข้างนอก|วันนี้|ตอนนี้|พรุ่งนี้)?(?:เป็น)?(?:ไง|ยังไง|อย่างไร|(?:ร้อน|หนาว|ดี)(?:ไหม|มั้ย)|กี่องศา)|ฝน(?:จะ)?ตก(?:ไหม|มั้ย)|(?:จะ)?(?:ร้อน|หนาว)(?:ไหม|มั้ย))(?:บ้าง)?${END}`);
const WEATHER_REPLY = "พี่ชลจิดูสภาพอากาศไม่ได้ฮะ ลองดูในแอปพยากรณ์อากาศนะฮะ";
// ถามว่าเป็นคนจริงไหม ต้องตอบตามจริง (เอไอเคยตอบว่า "เป็นบีเวอร์ตัวจริง")
const ASK_REAL = new RegExp(`^(?:แล้ว)?(?:พี่|ชลจิ|คุณ|นาย|เธอ|แก|นี่)*(?:เป็น|คือ|ใช่|มี)?(?:คน|มนุษย์|หุ่นยนต์|เอไอ|ai|บอท|บีเวอร์|ตัว|ชีวิต)(?:จริงๆ|จริง|ตัวจริง)?(?:(?:หรือ|รึ)(?:ว่า)?(?:เป็น)?(?:คน|มนุษย์|หุ่นยนต์|เอไอ|ai|บอท|การ์ตูน|เปล่า|ป่าว)|ใช่ไหม|ไหม|มั้ย|ป่ะ|ปะ)(?:จริงๆ|จริง)?${END}`);
const REAL_REPLY = "พี่ชลจิเป็นตัวการ์ตูนที่ใช้เอไอช่วยคิดคำตอบฮะ ไม่ใช่คนจริงฮะ แต่ตั้งใจตอบทุกคำถามเลยฮะ";
const LAUGH_REPLY = "อารมณ์ดีจังเลยฮะ มีอะไรอยากถามพี่ชลจิไหมฮะ";
export const NOT_HEARD_REPLY = "พี่ชลจิฟังไม่ออกฮะ ลองพูดอีกครั้งนะฮะ";

/** ประโยคตายตัว (ไม่รวมวันเวลา) — ใช้เตรียมเสียงไว้ล่วงหน้า */
export const phrases = () => [...SMALL_TALK.map(([, reply]) => reply), NAME_REPLY, LAUGH_REPLY, PERSONAL_REPLY, NOT_HEARD_REPLY, WEATHER_REPLY, REAL_REPLY];

/** คำตอบทันที { reply, emotion } หรือ null ถ้าต้องถามเอไอ */
export function quickReply(text, { now, game = true } = {}) {
  const clock = answerClock(text, now);
  if (clock) return { reply: clock, emotion: "neutral" };
  const sum = answerSum(text);
  if (sum) return { reply: sum, emotion: "happy" };
  const t = String(text || "").toLowerCase().replace(/[\s.,!?'"\u200b-\u200f]+/g, "");
  const hit = SMALL_TALK.find(([re]) => re.test(t));
  if (hit) return { reply: hit[1], emotion: "happy" };
  if (ASK_NAME.test(t)) return { reply: NAME_REPLY, emotion: "happy" };
  if (ASK_REAL.test(t)) return { reply: REAL_REPLY, emotion: "happy" };
  if (ASK_WEATHER.test(t)) return { reply: WEATHER_REPLY, emotion: "neutral" };
  if (game && ASK_GAME.test(t)) return { reply: "มีเกมตอบคำถามชิงรางวัลฮะ พูดว่าเล่นเกมได้เลยฮะ", emotion: "happy" };
  if (scrub(text) !== text && !looksLikeQuestion(text)) return { reply: PERSONAL_REPLY, emotion: "happy" }; // แนะนำตัวหรือบอกเบอร์เฉย ๆ
  if (isLaugh(text)) return { reply: LAUGH_REPLY, emotion: "happy" };
  // ไม่มีตัวอักษรเลย ตัวเดียวโดด ๆ แป้นพิมพ์มั่ว หรือคำลงท้ายรัว ๆ
  if (!/[ก-ฮa-z0-9๐-๙\u3400-\u9fff]/.test(t) || /^[ก-ฮa-z]$/.test(t) || /^[bcdfghjklmnpqrstvwxz]{5,}$/.test(t) || /^asdf|^qwer/.test(t) || /^(?:ครับ|คับ|ค่ะ|คะ){2,}$/.test(t))
    return { reply: NOT_HEARD_REPLY, emotion: "neutral" };
  return null;
}

export default { answerClock, quickReply };
