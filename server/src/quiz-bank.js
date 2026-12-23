// คลังคำถามเกมที่เตรียมไว้ล่วงหน้า (data/quiz/*.json) — มีคลังแล้วเกมไม่ต้องให้เอไอตั้งคำถามสด
import fs from "node:fs";
import path from "node:path";
import config from "./config.js";
import { normalizeAnswer } from "./quiz-rules.js";

const isText = (v) => typeof v === "string" && v.trim().length > 0;

/** ตรวจคำถามหนึ่งข้อ คืนข้อความปัญหา หรือ "" ถ้าใช้ได้ */
export function questionProblem(q) {
  if (!q || !isText(q.id) || !isText(q.question)) return "ไม่มี id หรือคำถาม";
  if (!Array.isArray(q.choices) || q.choices.length < 2 || q.choices.length > 4 || !q.choices.every(isText)) return "ต้องมีตัวเลือก 2-4 ข้อ";
  if (!Number.isInteger(q.answer) || q.answer < 1 || q.answer > q.choices.length) return "เฉลยต้องเป็นเลขข้อ";
  if (q.accept !== undefined && (!Array.isArray(q.accept) || !q.accept.every(isText))) return "accept ต้องเป็นรายการข้อความ";
  // ตัวเลือกที่ซ้อนกัน (เช่น "ใบ" กับ "ใบบัวบก") จะตรวจคำตอบที่พูดมาไม่ได้
  const right = [q.choices[q.answer - 1], ...(q.accept || [])].map(normalizeAnswer);
  const wrong = q.choices.filter((_, i) => i !== q.answer - 1).map(normalizeAnswer);
  if (new Set(q.choices.map(normalizeAnswer)).size !== q.choices.length) return "ตัวเลือกซ้ำกัน";
  for (const w of wrong) if (right.some((r) => r.includes(w) || w.includes(r))) return "ตัวเลือกผิดมีข้อความซ้อนกับเฉลย";
  return "";
}

let warned = "";

/** คำถามที่ใช้ได้ทั้งหมด (อ่านไฟล์ทุกครั้ง — แก้ไฟล์แล้วมีผลกับข้อถัดไปทันที) */
export function loadBank() {
  const dir = path.join(config.dataDir, "quiz");
  const out = [];
  const problems = [];
  const ids = new Set();
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return out; // ยังไม่มีคลัง
  }
  for (const f of files) {
    let list;
    try {
      list = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).questions;
      if (!Array.isArray(list)) throw new Error("ไม่มี questions");
    } catch (e) {
      problems.push(`${f}: ${e.message}`);
      continue;
    }
    for (const q of list) {
      const p = questionProblem(q) || (ids.has(q.id) ? "id ซ้ำ" : "");
      if (p) {
        problems.push(`${f} ${q?.id || "?"}: ${p}`);
        continue;
      }
      ids.add(q.id);
      out.push({ ...q, accept: q.accept || [], explain: q.explain || "", project: q.project || f });
    }
  }
  const msg = problems.join(" | ");
  if (msg && msg !== warned) console.warn(`  [เกม] ข้ามคำถามที่ใช้ไม่ได้: ${msg}`);
  warned = msg;
  return out;
}

/** ตัวเลือกแบบพูดออกเสียง */
export function spokenChoices(q) {
  return q.choices.map((c, i) => `ข้อ ${i + 1} ${c}`).join(" ");
}

/** ข้อความเฉลย (พูดแยกท่อน จะได้เตรียมเสียงไว้ล่วงหน้าได้) */
export function spokenAnswer(q) {
  return `คำตอบคือ ${q.choices[q.answer - 1]} ${q.explain}`.trim();
}

const NUMBER = { 1: 1, หนึ่ง: 1, นึง: 1, แรก: 1, 2: 2, สอง: 2, 3: 3, สาม: 3, 4: 4, สี่: 4 };
const NUM = "(1|2|3|4|หนึ่ง|นึง|แรก|สอง|สาม|สี่|สุดท้าย)";
const NAMED_RE = new RegExp(`(?:ข้อ|ขอ|เบอร์|หมายเลข|ตัวเลือก|อัน)(?:ที่)?${NUM}(?!มิติ)`, "g");
const BARE_RE = new RegExp(`^(?:ที่)?${NUM}$`);

/** ผู้เล่นเลือกข้อไหน (1..n) — null = ฟังไม่ออกว่าเลือกข้อไหน */
export function pickedChoice(text, q) {
  const t = normalizeAnswer(text);
  const toIndex = (word) => (word === "สุดท้าย" ? q.choices.length : NUMBER[word]);
  const valid = (n) => (n >= 1 && n <= q.choices.length ? n : null);
  const named = [...t.matchAll(NAMED_RE)].at(-1); // "ไม่ใช่ข้อ 1 ข้อ 2" → ข้อหลังสุด
  if (named) return valid(toIndex(named[1]));
  const hits = q.choices
    .map((c, i) => (i === q.answer - 1 ? [c, ...q.accept] : [c]).some((a) => t.includes(normalizeAnswer(a))) ? i + 1 : 0)
    .filter(Boolean);
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) return null;
  const bare = BARE_RE.exec(t);
  if (bare) return valid(toIndex(bare[1]));
  // พูดคำตอบมาแค่บางส่วน เช่น "ดาวเทียม" — นับเมื่อตรงกับตัวเลือกเดียว
  const partial = t.length >= 4 ? q.choices.map((c, i) => (normalizeAnswer(c).includes(t) ? i + 1 : 0)).filter(Boolean) : [];
  return partial.length === 1 ? partial[0] : null;
}

export default { loadBank, questionProblem, spokenChoices, spokenAnswer, pickedChoice };
