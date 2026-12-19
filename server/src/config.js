// อ่านค่าตั้งต้นจาก .env (ไม่ใช้ dotenv package เพื่อลด dependency — โหลดไฟล์ .env เองถ้ามี)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { settingsFromEnv } from "./tts-providers.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..", "..");

function loadDotEnv() {
  const envPath = path.join(rootDir, ".env");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const idx = line.indexOf("=");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv();

export const config = {
  port: Number(process.env.PORT) || 8080,
  llmBaseUrl: process.env.LLM_BASE_URL || "http://localhost:1234/v1",
  llmChatModel: process.env.LLM_CHAT_MODEL || "",
  llmEmbedModel: process.env.LLM_EMBED_MODEL || "",
  llmTimeoutMs: Number(process.env.LLM_TIMEOUT_MS) || 30000,
  // ปิดโหมด "คิดก่อนตอบ" ของโมเดลแนว reasoning (เช่น Qwen3.5) ตั้งเป็นค่าว่างถ้าไม่ต้องการส่งค่านี้
  llmReasoningEffort: process.env.LLM_REASONING_EFFORT ?? "none",
  // เสียงพูด: "local" = บริการเสียงในเครื่อง (tts-service), "browser" = เสียง Windows ในเครื่องแสดงผล
  // หรือ API ภายนอก "gemini" / "azure" / "elevenlabs" / "custom" (ดู tts-providers.js)
  ttsVoice: process.env.TTS_VOICE || "local",
  // ค่าของ API เสียงภายนอก (คีย์ รุ่น เสียง) — อ่านจาก .env
  ttsApi: settingsFromEnv((k) => process.env[k]),
  ttsUrl: (process.env.TTS_URL || "http://127.0.0.1:8020").replace(/\/+$/, ""),
  ttsSpeed: Math.min(1.5, Math.max(0.5, Number(process.env.TTS_SPEED) || 1)),
  // ขั้นการสร้างเสียงของบริการเสียง (ใช้แยกไฟล์เสียงที่เก็บไว้ เมื่อเปลี่ยนค่าจะได้สร้างใหม่)
  ttsNfe: Math.min(64, Math.max(8, Number(process.env.TTS_NFE) || 32)),
  operatorPin: process.env.OPERATOR_PIN || "1234",
  listenGate: process.env.LISTEN_GATE || "wakeword",
  visionUrl: process.env.VISION_URL || "",
  dataDir: path.resolve(path.join(rootDir, "server"), process.env.DATA_DIR || "../data"),
  publicDir: path.resolve(path.join(rootDir, "server"), process.env.PUBLIC_DIR || "../public"),
};

export default config;
