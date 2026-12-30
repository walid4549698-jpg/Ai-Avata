// คลังคำถามเกมที่เตรียมไว้ล่วงหน้า (data/quiz/*.json) — มีคลังแล้วเกมไม่ต้องให้เอไอตั้งคำถามสด
import fs from "node:fs";
import path from "node:path";
import config from "./config.js";
import { normalizeAnswer } from "./quiz-rules.js";
import { sound, soundDiff, coreAnswer } from "./thai-sound.js";

const isText = (v) => typeof v === "string" && v.trim().length > 0;

/** ตรวจคำถามหนึ่งข้อ คืนข้อความปัญหา หรือ "" ถ้าใช้ได้ */
export function questionProblem(q) {
  if (!q || !isText(q.id) || !isText(q.question)) return "ไม่มี id หรือคำถาม";
  if (!Array.isArray(q.choices) || q.choices.length < 2 || q.choices.length > 4 || !q.choices.every(isText)) return "ต้องมีตัวเลือก 2-4 ข้อ";
  if (!Number.isInteger(q.answer) || q.answer < 1 || q.answer > q.choices.length) return "เฉลยต้องเป็นเลขข้อ";
  if (q.accept !== undefined && (!Array.isArray(q.accept) || !q.accept.every(isText))) return "accept ต้องเป็นรายการข้อความ";
  if (q.reject !== undefined && (!Array.isArray(q.reject) || !q.reject.every(isText))) return "reject ต้องเป็นรายการข้อความ";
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
      out.push({ ...q, accept: q.accept || [], reject: q.reject || [], explain: q.explain || "", project: q.project || f });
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
const NUM = "(1|2|3|4|หนึ่ง|นึง|แรก|กลาง|สอง|สาม|สี่|สุดท้าย)";
const NAMED_RE = new RegExp(`(?:ข้อ|ขอ|เบอร์|หมายเลข|เลข|ตัวเลือก|อัน)(?:ที่)?(?:ตรง)?${NUM}(?!มิติ)`, "g");
const BARE_RE = new RegExp(`^(?:ที่)?${NUM}$`);

const NOT_THIS_RE = new RegExp(`(?:ไม่ใช่|ไม่เอา|ไม่เลือก|ไม่ตอบ)(?:ข้อ|เบอร์|หมายเลข)(?:ที่)?${NUM}`, "g");
const RUN_RE = new RegExp(`^(?:ตอบ|เอา|เลือก)?(?:ข้อ|เบอร์|หมายเลข)?(?:ที่)?${NUM}(?:(?:และ|กับ|หรือ|ข้อ|เบอร์|หมายเลข|ที่)*${NUM})+$`);
const CHANGED_RE = /เอ้ย|เอ๊ย|ไม่สิ|ไม่ใช่|เปลี่ยน|ดีกว่า|ไม่ๆ|ไม่เอา/; // เปลี่ยนใจ ใช้ข้อที่พูดหลังสุด

/** เหวี่ยงแห พูดหลายข้อหรือทุกข้อพร้อมกัน เช่น "ข้อหนึ่งข้อสองข้อสาม" */
export function pickedMany(text, q) {
  const t = normalizeAnswer(text);
  if (CHANGED_RE.test(t)) return false;
  if (/ทุกข้อ|ถูกหมด|ทั้งหมด|ทั้งสามข้อ|ข้อไหนก็ได้/.test(t)) return true;
  if (RUN_RE.test(t) || new Set([...t.matchAll(NAMED_RE)].map((m) => NUMBER[m[1]])).size > 1) return true;
  return q.choices.filter((c) => t.includes(normalizeAnswer(c))).length > 1;
}

/** พูดหมายเลขข้อที่ไม่มีในตัวเลือก เช่น "ข้อ 4" */
export function outOfRange(text, q) {
  return pickedChoice(text, q) === null && /(?:ข้อ|เบอร์|หมายเลข|ตัวเลือก)(?:ที่)?(?:\d|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ)/.test(normalizeAnswer(text));
}

// "ข้อ 2" ที่ถอดเสียงเพี้ยน เช่น "ขอสอง" "ค้อซอง" "ข้อสาน" (เทียบเสียงทั้งประโยค)
const HEARD_NUMBER = [[/^(?:1|นืง|นีง|แลค)$/, 1], [/^(?:2|สอง|สอน|ทู)$/, 2], [/^(?:3|สาม|สาน|สาล|ทลี)$/, 3], [/^(?:4|สี)$/, 4]];
const HEARD_NAMED_RE = /^(?:คอ|กอ|โค|เบอ|เบอล|มายเลค|นามเบอ)(?:ที|ทู(?=.))?(.+)$/;
function heardNumber(text) {
  const m = HEARD_NAMED_RE.exec(sound(coreAnswer(text)));
  return m ? HEARD_NUMBER.find(([re]) => re.test(m[1]))?.[1] ?? null : null;
}

/** คำที่รู้แน่ว่าผิดแต่เสียงคล้ายเฉลย เช่น "ออนไลน์" กับ "ออฟไลน์" */
export function isKnownWrong(text, q) {
  const t = normalizeAnswer(text);
  return (q.reject || []).some((r) => t.includes(normalizeAnswer(r)));
}

/** เสียงใกล้ตัวเลือกไหนที่สุด — ใกล้หลายข้อเท่ากัน = null */
function nearestChoice(text, q) {
  if (normalizeAnswer(text).includes("ไม่ใช่")) return null;
  const near = q.choices
    .map((c, i) => {
      const diffs = (i === q.answer - 1 ? [c, ...q.accept] : [c]).map((a) => soundDiff(text, a)).filter((d) => d !== null);
      return { n: i + 1, diff: diffs.length ? Math.min(...diffs) : null };
    })
    .filter((x) => x.diff !== null)
    .sort((a, b) => a.diff - b.diff);
  if (!near.length || (near.length > 1 && near[1].diff - near[0].diff < 0.1)) return null;
  return near[0].n;
}

/**
 * ผู้เล่นเลือกข้อไหน (1..n) — null = ฟังไม่ออกว่าเลือกข้อไหน
 * exact = รับเฉพาะที่ตรงตัวสะกด (ไม่เทียบเสียง)
 */
export function pickedChoice(text, q, { exact = false } = {}) {
  const full = normalizeAnswer(text).replace(/[๐-๙]/g, (d) => "๐๑๒๓๔๕๖๗๘๙".indexOf(d));
  const t = full.replace(NOT_THIS_RE, "");
  if (full && !t) return null; // "ไม่ใช่ข้อหนึ่ง" ไม่ได้เลือกข้อไหน
  if (pickedMany(text, q)) return null;
  const toIndex = (word) => (word === "สุดท้าย" ? q.choices.length : word === "กลาง" ? (q.choices.length === 3 ? 2 : 0) : NUMBER[word]);
  const valid = (n) => (n >= 1 && n <= q.choices.length ? n : null);
  const named = [...t.matchAll(NAMED_RE)].at(-1); // "ไม่ใช่ข้อ 1 ข้อ 2" → ข้อหลังสุด
  if (named) return valid(toIndex(named[1]));
  // คำที่ผิดแต่มีคำที่ยอมรับอยู่ข้างใน เช่น "กระเจี๊ยบแดง" กับ "กระเจี๊ยบ" ต้องดูก่อน
  const right = [q.choices[q.answer - 1], ...q.accept].map(normalizeAnswer);
  if ((q.reject || []).map(normalizeAnswer).some((r) => t.includes(r) && right.some((a) => r.includes(a)))) return null;
  const says = (a) => t.replaceAll(`ไม่ใช่${a}`, "").includes(a); // "ไม่ใช่กานพลู" ไม่ใช่การเลือกกานพลู
  const hits = q.choices
    .map((c, i) => (i === q.answer - 1 ? [c, ...q.accept] : [c]).some((a) => says(normalizeAnswer(a))) ? i + 1 : 0)
    .filter(Boolean);
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) return null;
  const bare = BARE_RE.exec(t);
  if (bare) return valid(toIndex(bare[1]));
  if (isKnownWrong(text, q)) return null;
  // พูดคำตอบมาแค่บางส่วน เช่น "ดาวเทียม" — นับเมื่อตรงกับตัวเลือกเดียว
  const core = coreAnswer(text);
  const partial = core.length >= 4 ? q.choices.map((c, i) => (normalizeAnswer(c).includes(core) ? i + 1 : 0)).filter(Boolean) : [];
  if (partial.length === 1) return partial[0];
  if (exact) return null;
  const heard = heardNumber(text);
  if (heard) return valid(heard);
  return nearestChoice(text, q);
}

export default { loadBank, questionProblem, spokenChoices, spokenAnswer, pickedChoice, isKnownWrong, outOfRange, pickedMany };
