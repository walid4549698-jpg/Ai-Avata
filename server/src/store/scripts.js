// อ่าน/เขียน/ตรวจไฟล์สคริปต์ (ข้อ 8.1)
import fs from "node:fs";
import path from "node:path";
import config from "../config.js";
import { EMOTIONS } from "./settings.js";

const NAME_RE = /^[a-z0-9-]{1,40}$/;
export { NAME_RE };

export function isValidName(name) {
  return typeof name === "string" && NAME_RE.test(name);
}

function scriptsDir() {
  return path.join(config.dataDir, "scripts");
}

export function scriptPath(name) {
  return path.join(scriptsDir(), `${name}.json`);
}

/** ตรวจโครงสร้างสคริปต์ คืนลิสต์ error (ว่าง = ผ่าน) */
export function validateScript(obj) {
  const errors = [];
  if (typeof obj !== "object" || obj === null) {
    return ["รูปแบบสคริปต์ไม่ถูกต้อง"];
  }
  if (obj.format !== "ai-avatar-script") errors.push("format ต้องเป็น ai-avatar-script");
  if (obj.version !== 1) errors.push("version ต้องเป็น 1");
  if (typeof obj.title !== "string" || !obj.title.trim()) errors.push("ต้องมี title");
  if (
    typeof obj.fallback !== "object" ||
    obj.fallback === null ||
    typeof obj.fallback.reply !== "string" ||
    !obj.fallback.reply.trim() ||
    !EMOTIONS.includes(obj.fallback.emotion)
  ) {
    errors.push("fallback ต้องมี reply และ emotion ที่ถูกต้อง");
  }
  if (!Array.isArray(obj.entries) || obj.entries.length === 0) {
    errors.push("ต้องมี entries อย่างน้อย 1 รายการ");
  } else {
    const ids = new Set();
    obj.entries.forEach((entry, i) => {
      const prefix = `entries[${i}]`;
      if (typeof entry.id !== "string" || !entry.id.trim()) {
        errors.push(`${prefix}.id ต้องเป็นข้อความ`);
      } else if (ids.has(entry.id)) {
        errors.push(`${prefix}.id ซ้ำ: ${entry.id}`);
      } else {
        ids.add(entry.id);
      }
      if (typeof entry.category !== "string" || !entry.category.trim()) {
        errors.push(`${prefix}.category ต้องเป็นข้อความ`);
      }
      if (!Array.isArray(entry.questions) || entry.questions.length === 0 ||
        entry.questions.some((q) => typeof q !== "string" || !q.trim())) {
        errors.push(`${prefix}.questions ต้องมีอย่างน้อย 1 ข้อ`);
      }
      if (!Array.isArray(entry.answers) || entry.answers.length === 0 ||
        entry.answers.some((a) => typeof a !== "string" || !a.trim())) {
        errors.push(`${prefix}.answers ต้องมีอย่างน้อย 1 ข้อ`);
      }
      if (!EMOTIONS.includes(entry.emotion)) {
        errors.push(`${prefix}.emotion ต้องเป็นหนึ่งใน ${EMOTIONS.join(", ")}`);
      }
      if (entry.mode !== "exact" && entry.mode !== "guide") {
        errors.push(`${prefix}.mode ต้องเป็น exact หรือ guide`);
      }
    });
  }
  return errors;
}

export function listScripts() {
  const dir = scriptsDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const name = f.replace(/\.json$/, "");
      try {
        const data = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
        return { name, title: data.title || name, entryCount: (data.entries || []).length };
      } catch {
        return { name, title: name, entryCount: 0 };
      }
    });
}

export function readScript(name) {
  const file = scriptPath(name);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function writeScript(name, data) {
  fs.mkdirSync(scriptsDir(), { recursive: true });
  fs.writeFileSync(scriptPath(name), JSON.stringify(data, null, 2), "utf8");
  return data;
}

export function deleteScript(name) {
  const file = scriptPath(name);
  if (!fs.existsSync(file)) return false;
  fs.unlinkSync(file);
  return true;
}

export default {
  isValidName,
  validateScript,
  listScripts,
  readScript,
  writeScript,
  deleteScript,
  scriptPath,
};
