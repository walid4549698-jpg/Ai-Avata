// อ่านไฟล์ความรู้ + แบ่งท่อน (ข้อ 8.2)
import fs from "node:fs";
import path from "node:path";
import config from "../config.js";
import { isValidName } from "./scripts.js";

export { isValidName };

const MAX_SIZE = 1024 * 1024; // 1MB
const CHUNK_SIZE = 500;

function knowledgeDir() {
  return path.join(config.dataDir, "knowledge");
}

export function knowledgeFile(name, ext) {
  return path.join(knowledgeDir(), `${name}${ext}`);
}

/** แปลงค่า query ?ext=md|txt เป็นนามสกุลไฟล์ (".md"/".txt") หรือ null ถ้าไม่ถูกต้อง (ไม่ใส่ = md) */
export function parseExtQuery(extQuery) {
  if (extQuery === undefined || extQuery === null || extQuery === "") return ".md";
  if (extQuery === "md") return ".md";
  if (extQuery === "txt") return ".txt";
  return null;
}

function findFile(name) {
  const dir = knowledgeDir();
  for (const ext of [".md", ".txt"]) {
    const p = path.join(dir, `${name}${ext}`);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function listKnowledge() {
  const dir = knowledgeDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md") || f.endsWith(".txt"))
    .map((f) => {
      const stat = fs.statSync(path.join(dir, f));
      const ext = f.endsWith(".md") ? "md" : "txt";
      return { name: f.replace(/\.(md|txt)$/, ""), ext, size: stat.size, updatedAt: stat.mtime.toISOString() };
    });
}

/** อ่านไฟล์ความรู้ตามนามสกุลที่ระบุ (ext = ".md"/".txt") คืน null ถ้าไม่พบ */
export function readKnowledge(name, ext = ".md") {
  const file = path.join(knowledgeDir(), `${name}${ext}`);
  if (!fs.existsSync(file)) return null;
  return fs.readFileSync(file, "utf8");
}

/** อ่านไฟล์ความรู้โดยไม่สนนามสกุล (ใช้ภายใน เช่น ตอนสร้างดัชนี/หา persona) */
export function readKnowledgeAnyExt(name) {
  const file = findFile(name);
  if (!file) return null;
  return fs.readFileSync(file, "utf8");
}

export function isPersona(name) {
  return name === "persona";
}

export function validateKnowledgeInput(name, ext, text) {
  const errors = [];
  if (!isValidName(name)) errors.push("ชื่อไฟล์ไม่ถูกต้อง");
  if (ext === null || ![".md", ".txt"].includes(ext)) errors.push("รับเฉพาะไฟล์ .md หรือ .txt");
  if (typeof text !== "string") errors.push("เนื้อหาต้องเป็นข้อความ");
  else if (Buffer.byteLength(text, "utf8") > MAX_SIZE) errors.push("ไฟล์ใหญ่เกิน 1MB");
  return errors;
}

export function writeKnowledge(name, ext, text) {
  fs.mkdirSync(knowledgeDir(), { recursive: true });
  fs.writeFileSync(path.join(knowledgeDir(), `${name}${ext}`), text, "utf8");
}

/** ลบไฟล์ความรู้ตามนามสกุลที่ระบุ คืน false ถ้าไม่พบไฟล์นั้น */
export function deleteKnowledge(name, ext = ".md") {
  const file = path.join(knowledgeDir(), `${name}${ext}`);
  if (!fs.existsSync(file)) return false;
  fs.unlinkSync(file);
  return true;
}

/**
 * แบ่งข้อความความรู้เป็นท่อนละ ~500 ตัวอักษร ตัดตามหัวข้อ/ย่อหน้าก่อน
 * ท่อนที่ไม่ได้ขึ้นต้นด้วยหัวข้อจะใส่หัวข้อของมันนำหน้า — ไม่อย่างนั้นเอไออ่านต่อจากท่อนอื่นแล้วเข้าใจผิดเรื่อง
 */
export function chunkText(text, size = CHUNK_SIZE) {
  const paragraphs = text.split(/\r?\n(?=#)|(?:\r?\n){2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks = [];
  let heading = "";
  let buf = "";
  const flush = () => {
    if (buf) chunks.push(buf);
    buf = "";
  };
  for (const para of paragraphs) {
    const own = /^#+\s.*/.exec(para);
    if (own) heading = own[0].trim();
    const prefix = own || !heading ? "" : `${heading}\n`;
    if (para.length > size) {
      flush();
      for (let i = 0; i < para.length; i += size) {
        chunks.push((i === 0 ? prefix : heading ? `${heading}\n` : "") + para.slice(i, i + size));
      }
      continue;
    }
    if (buf && (buf + "\n" + para).length > size) flush();
    buf = buf ? buf + "\n" + para : prefix + para;
  }
  flush();
  return chunks.filter((c) => c.trim().length > 0);
}

export default {
  listKnowledge,
  readKnowledge,
  readKnowledgeAnyExt,
  parseExtQuery,
  isPersona,
  validateKnowledgeInput,
  writeKnowledge,
  deleteKnowledge,
  chunkText,
};
