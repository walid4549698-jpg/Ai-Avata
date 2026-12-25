// เปิดเซิร์ฟเวอร์ HTTP + WebSocket, เสิร์ฟ public/ (ข้อ 15.1)
import express from "express";
import { handleRequest as handleTtsRequest, pruneCache as pruneTtsCache, warmUp as warmUpTts } from "./tts.js";
import http from "node:http";
import { WebSocketServer } from "ws";
import fs from "node:fs";
import path from "node:path";

import config from "./config.js";
import { phrases as quizPhrases } from "./quiz.js";
import { phrases as guardPhrases } from "./guard.js";
import { phrases as quickPhrases } from "./quick.js";
import { createHub } from "./ws-hub.js";
import {
  loadSettings,
  saveSettings,
  validatePartialSettings,
} from "./store/settings.js";
import {
  listScripts,
  readScript,
  writeScript,
  deleteScript,
  validateScript,
  isValidName,
} from "./store/scripts.js";
import {
  listKnowledge,
  readKnowledge,
  writeKnowledge,
  deleteKnowledge,
  validateKnowledgeInput,
  parseExtQuery,
} from "./store/knowledge.js";
import { buildIndex } from "./rag/indexer.js";
import { loadIndex } from "./rag/vector-store.js";
import { checkHealth } from "./llm.js";
import { answerQuestion } from "./brain.js";
import { cleanupOldLogs } from "./logger.js";
import { pinGuard } from "./pin-guard.js";

// ตั้งค่าในหน่วยความจำ (เปลี่ยนได้ผ่าน REST/WS แล้วบันทึกลงดิสก์)
let settings = loadSettings();

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(path.join(config.dataDir, "index"), { recursive: true });
fs.mkdirSync(path.join(config.dataDir, "logs"), { recursive: true });
cleanupOldLogs(30);

const hub = createHub({
  getSettings: () => settings,
  setSettings: (s) => {
    settings = s;
  },
});

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.text({ type: "text/plain", limit: "1.5mb" }));

// / -> redirect ไปหน้าเครื่องแสดง
app.get("/", (req, res) => res.redirect(302, "/display/"));

// ไฟล์เสียงพูดที่สร้างฝั่งเครื่องประมวลผล (ดู tts.js)
app.get("/tts/:file", handleTtsRequest);

function errorBody(error, message, details) {
  const body = { error, message };
  if (details) body.details = details;
  return body;
}

function requirePin(req, res, next) {
  const pin = req.header("X-Operator-Pin");
  if (pinGuard.blocked(req.ip)) return res.status(429).json(errorBody("too_many_tries", "ใส่รหัสผิดหลายครั้ง รอ 1 นาทีแล้วลองใหม่"));
  if (!pinGuard.check(req.ip, pin)) {
    return res.status(401).json(errorBody("unauthorized", "รหัส PIN ไม่ถูกต้องหรือไม่ได้ส่งมา"));
  }
  next();
}

const api = express.Router();

api.get("/health", async (req, res) => {
  const llm = await checkHealth();
  const index = loadIndex();
  let visionReachable = false;
  if (config.visionUrl) {
    try {
      const r = await fetch(`${config.visionUrl}/health`, { signal: AbortSignal.timeout(2000) });
      visionReachable = r.ok;
    } catch {
      visionReachable = false;
    }
  }
  res.json({
    ok: true,
    llm,
    vision: { reachable: visionReachable },
    index: { chunks: (index.items || []).length, builtAt: index.builtAt },
  });
});

api.use(requirePin);

api.get("/settings", (req, res) => res.json(settings));

api.put("/settings", (req, res) => {
  const partial = req.body;
  const { errors } = validatePartialSettings(partial);
  if (errors.length > 0) {
    return res.status(400).json(errorBody("invalid_settings", "ค่าที่ส่งมาไม่ถูกต้อง", errors));
  }
  settings = { ...settings, ...partial };
  saveSettings(settings);
  hub.broadcastSettingsChanged();
  res.json(settings);
});

api.get("/scripts", (req, res) => res.json(listScripts()));

api.get("/scripts/:name", (req, res) => {
  const { name } = req.params;
  if (!isValidName(name)) return res.status(400).json(errorBody("invalid_name", "ชื่อไฟล์ไม่ถูกต้อง"));
  const data = readScript(name);
  if (!data) return res.status(404).json(errorBody("not_found", "ไม่พบสคริปต์นี้"));
  res.json(data);
});

api.put("/scripts/:name", async (req, res) => {
  const { name } = req.params;
  if (!isValidName(name)) return res.status(400).json(errorBody("invalid_name", "ชื่อไฟล์ไม่ถูกต้อง"));
  const errors = validateScript(req.body);
  if (errors.length > 0) {
    return res.status(400).json(errorBody("invalid_script", "สคริปต์ไม่ถูกต้อง", errors));
  }
  writeScript(name, req.body);
  try {
    await buildIndex();
  } catch {
    // สร้างดัชนีไม่สำเร็จ ไม่ทำให้บันทึกล้มเหลว
  }
  res.json(req.body);
});

api.delete("/scripts/:name", (req, res) => {
  const { name } = req.params;
  if (!isValidName(name)) return res.status(400).json(errorBody("invalid_name", "ชื่อไฟล์ไม่ถูกต้อง"));
  const ok = deleteScript(name);
  if (!ok) return res.status(404).json(errorBody("not_found", "ไม่พบสคริปต์นี้"));
  res.json({ ok: true });
});

api.get("/knowledge", (req, res) => res.json(listKnowledge()));

api.get("/knowledge/:name", (req, res) => {
  const { name } = req.params;
  const ext = parseExtQuery(req.query.ext);
  if (!isValidName(name)) return res.status(400).json(errorBody("invalid_name", "ชื่อไฟล์ไม่ถูกต้อง"));
  if (ext === null) return res.status(400).json(errorBody("invalid_knowledge", "ต้องระบุ ?ext=md หรือ txt"));
  const text = readKnowledge(name, ext);
  if (text === null) return res.status(404).json(errorBody("not_found", "ไม่พบไฟล์นี้"));
  res.type("text/plain").send(text);
});

api.put("/knowledge/:name", async (req, res) => {
  const { name } = req.params;
  const ext = parseExtQuery(req.query.ext);
  const text = typeof req.body === "string" ? req.body : "";
  const errors = validateKnowledgeInput(name, ext, text);
  if (errors.length > 0) {
    return res.status(400).json(errorBody("invalid_knowledge", "ไฟล์ไม่ถูกต้อง", errors));
  }
  writeKnowledge(name, ext, text);
  try {
    await buildIndex();
  } catch {
    // สร้างดัชนีไม่สำเร็จ ไม่ทำให้บันทึกล้มเหลว
  }
  res.json({ ok: true });
});

api.delete("/knowledge/:name", (req, res) => {
  const { name } = req.params;
  const ext = parseExtQuery(req.query.ext);
  if (!isValidName(name)) return res.status(400).json(errorBody("invalid_name", "ชื่อไฟล์ไม่ถูกต้อง"));
  if (ext === null) return res.status(400).json(errorBody("invalid_knowledge", "ต้องระบุ ?ext=md หรือ txt"));
  const ok = deleteKnowledge(name, ext);
  if (!ok) return res.status(404).json(errorBody("not_found", "ไม่พบไฟล์นี้"));
  res.json({ ok: true });
});

api.post("/reindex", async (req, res) => {
  try {
    const result = await buildIndex();
    res.json({ chunks: result.chunks, ms: Date.now() - Date.parse(result.builtAt) });
  } catch {
    res.status(503).json(errorBody("llm_unreachable", "เรียก LM Studio ไม่สำเร็จ"));
  }
});

api.post("/ask", async (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.slice(0, 500) : "";
  if (!text.trim()) {
    return res.status(400).json(errorBody("invalid_request", "ต้องส่งข้อความคำถาม"));
  }
  const mode = req.body.mode && ["script", "rag", "hybrid"].includes(req.body.mode) ? req.body.mode : settings.mode;
  try {
    const result = await answerQuestion({ text, settings: { ...settings, mode } });
    res.json({
      reply: result.reply,
      emotion: result.emotion,
      source: result.source,
      rewritten: null,
      retrieval: result.retrieval,
    });
  } catch {
    res.status(503).json(errorBody("llm_unreachable", "เรียก LM Studio ไม่สำเร็จ"));
  }
});

app.use("/api", api);

app.use(express.static(config.publicDir));

app.use((req, res) => {
  res.status(404).json(errorBody("not_found", "ไม่พบเส้นทางนี้"));
});

// ข้อมูลเสียหรือเขียนไฟล์ไม่ได้: ตอบสั้น ๆ ไม่ส่งที่อยู่ไฟล์ในเครื่องออกไป
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const bad = err.status >= 400 && err.status < 500;
  if (!bad) console.error("  [ผิดพลาด]", err.message);
  res.status(bad ? err.status : 500).json(bad ? errorBody("invalid_request", "ข้อมูลที่ส่งมาไม่ถูกต้อง") : errorBody("server_error", "เครื่องเซิร์ฟเวอร์ทำรายการนี้ไม่สำเร็จ"));
});

// ข้อผิดพลาดที่ไม่มีใครดัก: จดไว้แล้วทำงานต่อ ชลจิต้องไม่หายไปทั้งจอเพราะข้อความเดียว (เปิดพอร์ตไม่ได้ = จบจริง)
process.on("uncaughtException", (err) => {
  console.error("  [ผิดพลาดที่ไม่คาดคิด]", err);
  if (err?.syscall === "listen") process.exit(1);
});
process.on("unhandledRejection", (err) => console.error("  [ผิดพลาดที่ไม่คาดคิด]", err));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 256 * 1024 });
hub.attach(wss);

server.listen(config.port, () => {
  console.log(`avatar-server ฟังอยู่ที่พอร์ต ${config.port}`);
});

// สร้างดัชนีตอนเริ่มเซิร์ฟเวอร์ (ไม่บล็อกการเปิดเซิร์ฟเวอร์)
buildIndex().catch(() => {});
pruneTtsCache();
// สร้างเสียงประโยคที่ใช้บ่อยไว้ล่วงหน้า ให้คำตอบรับ/คำทักทาย/คำตอบในสคริปต์พูดได้ทันที
setTimeout(() => {
  const texts = [settings.wakeAck, settings.greeting];
  for (const { name } of listScripts()) {
    for (const entry of readScript(name)?.entries || []) texts.push(...(entry.answers || []));
  }
  texts.push(...quickPhrases(), ...guardPhrases(), ...quizPhrases(settings));
  warmUpTts(texts.filter((t) => typeof t === "string" && t.trim())).catch(() => {});
}, 1000);

// ลบ log เก่าทุกวัน
setInterval(() => cleanupOldLogs(30), 24 * 60 * 60 * 1000);

export default app;
