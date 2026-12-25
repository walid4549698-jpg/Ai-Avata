// การตั้งค่า (เก็บใน data/settings.json) — ข้อ 7 / 15.4
import fs from "node:fs";
import path from "node:path";
import config from "../config.js";
import { QUIZ_DEFAULTS, QUIZ_LIMITS } from "../quiz-rules.js";

export const EMOTIONS = ["neutral", "happy", "surprised", "sad"];
export const LISTEN_GATES = ["wakeword", "presence", "presence+wakeword", "always"];
export const MODES = ["script", "rag", "hybrid"];

export const DEFAULT_SETTINGS = {
  mode: "hybrid",
  activeScript: "default",
  scriptDirectThreshold: 0.8,
  ragTopK: 4,
  memoryTurns: 1, // จำคำถาม+คำตอบก่อนหน้ากี่ข้อ
  memoryWindowSec: 10, // จำข้อก่อนหน้าไว้กี่วินาทีหลังพูดจบ
  listenGate: config.listenGate || "wakeword",
  presenceMinFace: 0.15,
  presenceOnSec: 1,
  presenceOffSec: 5,
  presenceGreet: true,
  wakeWords: ["ชลจิ"], // แบบที่ถอดเสียงเพี้ยน (ชนจิ ชลจี chonji ...) wakeword.js รู้จักเอง
  wakeMatch: 0.75,
  wakeAck: "ครับ ว่ายังไงครับ",
  idleHint: "เรียก 'ชลจิ' แล้วถามได้เลยครับ",
  temperature: 0.6,
  voiceName: "",
  rate: 1,
  pitch: 1,
  greeting: "สวัสดีครับ มีอะไรให้ชลจิช่วยไหมครับ",
  greetingEmotion: "happy",
  // เกมตอบคำถามชิงรางวัล (ดู quiz.js)
  ...QUIZ_DEFAULTS,
};

const FIELD_SPECS = {
  mode: { type: "enum", values: MODES },
  activeScript: { type: "string", pattern: /^[a-z0-9-]{1,40}$/ },
  scriptDirectThreshold: { type: "number", min: 0, max: 1 },
  ragTopK: { type: "integer", min: 1, max: 20 },
  memoryTurns: { type: "integer", min: 0, max: 10 },
  memoryWindowSec: { type: "number", min: 1, max: 600 },
  listenGate: { type: "enum", values: LISTEN_GATES },
  presenceMinFace: { type: "number", min: 0, max: 1 },
  presenceOnSec: { type: "number", min: 0, max: 60 },
  presenceOffSec: { type: "number", min: 0, max: 120 },
  presenceGreet: { type: "boolean" },
  wakeWords: { type: "stringArray", min: 1, max: 20 },
  wakeMatch: { type: "number", min: 0, max: 1 },
  wakeAck: { type: "string", maxLen: 200 },
  idleHint: { type: "string", maxLen: 200 },
  temperature: { type: "number", min: 0, max: 2 },
  voiceName: { type: "string", maxLen: 200, allowEmpty: true },
  rate: { type: "number", min: 0.1, max: 3 },
  pitch: { type: "number", min: 0, max: 2 },
  greeting: { type: "string", maxLen: 300 },
  greetingEmotion: { type: "enum", values: EMOTIONS },
  quizEnabled: { type: "boolean" },
  quizQuestions: { type: "integer", min: 1, max: QUIZ_LIMITS.questionsMax },
  quizWinAt: { type: "integer", min: 1, max: QUIZ_LIMITS.questionsMax },
  quizAnswerSec: { type: "number", min: QUIZ_LIMITS.answerSecMin, max: QUIZ_LIMITS.answerSecMax },
  quizStartWords: { type: "stringArray", min: 1, max: 30 },
  quizWinMessage: { type: "string", maxLen: 300 },
  quizIdleHint: { type: "string", maxLen: 200, allowEmpty: true },
};

function validateField(key, value) {
  const spec = FIELD_SPECS[key];
  if (!spec) return `ไม่รู้จักช่อง ${key}`;
  switch (spec.type) {
    case "enum":
      if (typeof value !== "string" || !spec.values.includes(value)) {
        return `${key} ต้องเป็นหนึ่งใน ${spec.values.join(", ")}`;
      }
      break;
    case "string":
      if (typeof value !== "string") return `${key} ต้องเป็นข้อความ`;
      if (!spec.allowEmpty && value.length === 0) return `${key} ต้องไม่เป็นค่าว่าง`;
      if (spec.maxLen && value.length > spec.maxLen) return `${key} ยาวเกินไป`;
      if (spec.pattern && !spec.pattern.test(value)) return `${key} รูปแบบไม่ถูกต้อง`;
      break;
    case "number":
      if (typeof value !== "number" || Number.isNaN(value)) return `${key} ต้องเป็นตัวเลข`;
      if (value < spec.min || value > spec.max) return `${key} ต้องอยู่ระหว่าง ${spec.min}-${spec.max}`;
      break;
    case "integer":
      if (typeof value !== "number" || !Number.isInteger(value)) return `${key} ต้องเป็นจำนวนเต็ม`;
      if (value < spec.min || value > spec.max) return `${key} ต้องอยู่ระหว่าง ${spec.min}-${spec.max}`;
      break;
    case "boolean":
      if (typeof value !== "boolean") return `${key} ต้องเป็น true/false`;
      break;
    case "stringArray":
      if (!Array.isArray(value) || value.some((v) => typeof v !== "string" || !v.trim())) {
        return `${key} ต้องเป็นลิสต์ข้อความ`;
      }
      if (value.length < spec.min || value.length > spec.max) {
        return `${key} ต้องมี ${spec.min}-${spec.max} รายการ`;
      }
      break;
    default:
      return `${key} ไม่ถูกต้อง`;
  }
  return null;
}

/** ตรวจ partial settings: คืน {errors:string[]} ช่องไม่รู้จัก/ผิดชนิด/นอกช่วง จะถูกรวบรวมไว้ */
export function validatePartialSettings(partial) {
  const errors = [];
  if (typeof partial !== "object" || partial === null || Array.isArray(partial)) {
    return { errors: ["รูปแบบข้อมูลไม่ถูกต้อง"] };
  }
  for (const key of Object.keys(partial)) {
    if (!(key in FIELD_SPECS)) {
      errors.push(`ไม่รู้จักช่อง ${key}`);
      continue;
    }
    const err = validateField(key, partial[key]);
    if (err) errors.push(err);
  }
  return { errors };
}

function settingsPath() {
  return path.join(config.dataDir, "settings.json");
}

export function loadSettings() {
  const file = settingsPath();
  let loaded = {};
  try {
    if (fs.existsSync(file)) {
      loaded = JSON.parse(fs.readFileSync(file, "utf8"));
    }
  } catch {
    loaded = {};
  }
  // ไฟล์จากรุ่นเก่า (ยังมีช่วงถามต่อโดยไม่เรียกชื่อ): ช่องนั้นเลิกใช้แล้ว และเวลาจำเดิม 25 วินาทีเปลี่ยนเป็นค่าใหม่
  if (typeof loaded !== "object" || Array.isArray(loaded)) loaded = {};
  if (loaded && "wakeWindowSec" in loaded) {
    delete loaded.wakeWindowSec;
    if (loaded.memoryWindowSec === 25) delete loaded.memoryWindowSec;
  }
  return { ...DEFAULT_SETTINGS, ...renamed(loaded) };
}

const OLD_NAME = /น้องบอท/g;
const OLD_NAME_HEARD = /^(?:น้อง|นอง|ลอง|nong)\s*(?:บอ[ทดสตล]|บอร์ด|บ็อท|บ๊อ[ทบ]|โบ๊ท|ปอ[ดต]|พอท|วอท|bo\w{1,3}|ball)$/i;
/** ค่าที่บันทึกไว้ตอนยังชื่อ "น้องบอท" → "ชลจิ" (ทำเฉพาะไฟล์ที่คำเรียกยังไม่มีชื่อใหม่ คำเรียกที่ตั้งเองอยู่ครบ) */
function renamed(loaded) {
  if (!loaded || typeof loaded !== "object" || Array.isArray(loaded)) return {};
  if ("wakeWords" in loaded && !Array.isArray(loaded.wakeWords)) delete loaded.wakeWords;
  const words = loaded.wakeWords;
  if (words?.some((w) => String(w).includes("ชลจิ"))) return loaded;
  const out = {};
  for (const [key, value] of Object.entries(loaded)) out[key] = typeof value === "string" ? value.replace(OLD_NAME, "ชลจิ") : value;
  if (words?.some((w) => /น้องบอท/.test(w))) {
    // แบบเพี้ยนของชื่อเดิม (น้องบอด น้อง bot ลองบอท ...) ไม่ใช้แล้ว
    out.wakeWords = ["ชลจิ", ...words.filter((w) => !OLD_NAME_HEARD.test(String(w).trim()))].slice(0, 20);
  }
  return out;
}

export function saveSettings(settings) {
  const dir = config.dataDir;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), "utf8");
  return settings;
}

export default { DEFAULT_SETTINGS, validatePartialSettings, loadSettings, saveSettings };
