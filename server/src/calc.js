// คิดเลขจากคำพูด เช่น "สองคูณสามบวกสี่เท่ากับเท่าไหร่" — โมเดลเล็กคิดเลขผิด (เคยตอบว่า 15) จึงคำนวณเอง
const DIGIT = { ศูนย์: 0, หนึ่ง: 1, นึง: 1, เอ็ด: 1, สอง: 2, ยี่: 2, สาม: 3, สี่: 4, ห้า: 5, หก: 6, เจ็ด: 7, แปด: 8, เก้า: 9 };
const PLACE = { สิบ: 10, ร้อย: 100, พัน: 1000, หมื่น: 10000, แสน: 100000, ล้าน: 1000000 };
const WORD = "ศูนย์|หนึ่ง|นึง|เอ็ด|สอง|ยี่|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ร้อย|พัน|หมื่น|แสน|ล้าน";
const NUM = `(?:\\d+(?:\\.\\d+)?|(?:${WORD})+)`;
const OP = "(?:บวก(?:กับ)?|ลบ(?:ด้วย)?|คูณ(?:ด้วย|กับ)?|หาร(?:ด้วย)?|[+*x×÷/−-])";
const ASK = "(?:(?:เท่ากับ|เป็น|ได้|คือ|=)*(?:เท่าไห?ร่?่?|เท่าไหร่|เท่าไร|อะไร|กี่)?)";
const SUM = new RegExp(`^(?:แล้ว|ช่วย|คิดเลข|คิด|ถ้า|เอา)*(${NUM}(?:${OP}${NUM}){1,6})(${ASK})(?:ครับ|คับ|ค่ะ|คะ|นะ|หน่อย)*$`);

/** "สองร้อยห้าสิบเอ็ด" → 251 (อ่านไม่ออก = null) */
export function thaiNumber(text) {
  if (/^\d/.test(text)) return Number(text);
  let total = 0;
  let digit = null;
  for (const w of text.match(new RegExp(WORD, "g")) || []) {
    if (w in DIGIT) {
      if (digit !== null) return null; // "สองสาม" ไม่ใช่จำนวน
      digit = DIGIT[w];
    } else if (w === "ล้าน") {
      total = (total + (digit ?? 0) || 1) * PLACE[w];
      digit = null;
    } else {
      total += (digit ?? 1) * PLACE[w];
      digit = null;
    }
  }
  return total + (digit ?? 0);
}

const kind = (op) => (/^(?:บวก|\+)/.test(op) ? "+" : /^(?:คูณ|[*x×])/.test(op) ? "*" : /^(?:หาร|[÷/])/.test(op) ? "/" : "-");

/** คำตอบ หรือ null ถ้าไม่ใช่โจทย์เลข */
export function answerSum(text) {
  const t = String(text || "").toLowerCase().replace(/[๐-๙]/g, (d) => "๐๑๒๓๔๕๖๗๘๙".indexOf(d)).replace(/(\d),(?=\d{3})/g, "$1").replace(/[\s,!?ๆ]+/g, "");
  const m = SUM.exec(t);
  // "02-583-4047" "1/2" เป็นเบอร์โทรหรือวันที่ก็ได้ ต้องถามว่าเท่าไรด้วยจึงนับเป็นโจทย์
  if (!m || (/[-/]/.test(m[1]) && !m[2])) return null;
  const nums = m[1].split(new RegExp(OP)).map(thaiNumber);
  const ops = m[1].match(new RegExp(OP, "g")).map(kind);
  if (nums.some((n) => n === null || !Number.isFinite(n))) return null;
  // คูณหารก่อนบวกลบ
  const terms = [nums[0]];
  const signs = [];
  for (const [i, op] of ops.entries()) {
    const n = nums[i + 1];
    if (op === "/" && n === 0) return "หารด้วยศูนย์ไม่ได้ฮะ";
    if (op === "*") terms.push(terms.pop() * n);
    else if (op === "/") terms.push(terms.pop() / n);
    else {
      signs.push(op);
      terms.push(n);
    }
  }
  const v = terms.reduce((sum, n, i) => (i === 0 ? n : signs[i - 1] === "+" ? sum + n : sum - n), 0);
  if (Math.abs(v) >= 1e9) return "เลขใหญ่มากเลยฮะ ข้อนี้ลองใช้เครื่องคิดเลขนะฮะ";
  const round = Math.round(v * 100) / 100;
  return `${Math.abs(round - v) > 1e-9 ? "ประมาณ" : "เท่ากับ"} ${round < 0 ? "ลบ " : ""}${Math.abs(round)} ฮะ`;
}

export default { answerSum, thaiNumber };
