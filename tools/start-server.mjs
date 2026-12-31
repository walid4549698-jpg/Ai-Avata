// เปิดระบบฝั่ง "เครื่องประมวลผล" (เรียกจาก เปิดระบบ.bat) — จุดเดียวที่ตั้งค่าทุกอย่าง ผู้ใช้ไม่ต้องเปิดไฟล์
// ครั้งแรก: พาตั้งค่าทีละขั้น (LM Studio → โมเดล → รหัสผู้ควบคุม) แล้วเปิดระบบ
// ครั้งต่อไป: หน้าสรุปค่า + เมนู [Enter = เปิดระบบ]
// ระหว่างระบบทำงาน: พิมพ์ m แล้ว Enter (หรือกด Ctrl+C) = หยุดระบบแล้วกลับเมนู
// เรียกด้วย --install-voice (จาก ติดตั้งเสียง.bat) = ติดตั้งชุดเสียง ตั้งค่าเสียงมาตรฐาน แล้วลองเสียงให้ฟัง
// ค่าทั้งหมดเก็บใน .env ให้อัตโนมัติ — ใช้แค่โมดูลในตัวของ Node ไม่ต้องติดตั้งอะไรเพิ่ม
import fs from "node:fs";
import os from "node:os";
import net from "node:net";
import path from "node:path";
import readline from "node:readline/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  PROVIDERS,
  CHOICES,
  DEFAULTS,
  providerKey,
  settingsFromEnv,
  missingSettings,
  describeVoice,
  maskKey,
  synthesizeWith,
} from "../server/src/tts-providers.js";
import { QUIZ_DEFAULTS, QUIZ_LIMITS, quizRules, describeRules } from "../server/src/quiz-rules.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENV_PATH = path.join(ROOT, ".env");
const ENV_EXAMPLE = path.join(ROOT, ".env.example");
const SERVER_DIR = path.join(ROOT, "server");
const DEFAULT_LM = "http://localhost:1234/v1";
const DEFAULT_PIN = "1234";
const INSTALL_VOICE_MODE = process.argv.includes("--install-voice");
const ENTRY_BAT = INSTALL_VOICE_MODE ? "ติดตั้งเสียง.bat" : "เปิดระบบ.bat"; // ไฟล์ที่ผู้ใช้เปิดอยู่ (ใช้ในข้อความแนะนำ)

let rl = null;
const line = (s = "") => console.log(s);
const ask = async (q) => ((await rl.question(q)) ?? "").trim();

// =====================================================================
// .env (ผู้ใช้ไม่ต้องเห็น — สคริปต์นี้อ่าน/เขียนให้)
// =====================================================================
function loadEnvText() {
  if (!fs.existsSync(ENV_PATH)) {
    const base = fs.existsSync(ENV_EXAMPLE) ? fs.readFileSync(ENV_EXAMPLE, "utf8") : "";
    // ค่าตัวอย่างชี้ไปที่ Docker — รันตรง ๆ ต้องใช้ค่าในเครื่อง
    const fixed = base
      .replace(/^VISION_URL=.*$/m, "VISION_URL=")
      .replace(/^LLM_BASE_URL=.*$/m, `LLM_BASE_URL=${DEFAULT_LM}`);
    fs.writeFileSync(ENV_PATH, fixed, "utf8");
  }
  return fs.readFileSync(ENV_PATH, "utf8");
}

export function getEnv(text, key) {
  const m = text.match(new RegExp(`^${key}=(.*)$`, "m"));
  return m ? m[1].trim() : "";
}

export function setEnv(text, key, value) {
  const re = new RegExp(`^${key}=.*$`, "m");
  const entry = `${key}=${String(value ?? "").replace(/[\r\n]+/g, " ").trim()}`;
  // ใช้ฟังก์ชันแทนข้อความ — ค่าที่มี $ (เช่นในคีย์ API) จะได้ไม่ถูกตีความเป็นรูปแบบพิเศษ
  if (re.test(text)) return text.replace(re, () => entry);
  return text.replace(/\s*$/, "\n") + `${entry}\n`;
}

/** บันทึกค่าลง .env ตามชื่อตัวแปรตรง ๆ (ใช้กับค่าของ API เสียง) */
function saveEnvVars(vars) {
  let t = loadEnvText();
  for (const [k, v] of Object.entries(vars)) t = setEnv(t, k, v);
  fs.writeFileSync(ENV_PATH, t, "utf8");
}

/** ค่าของแหล่งเสียงทั้งหมดจาก .env (คีย์ รุ่น เสียง) */
function apiSettings() {
  const t = loadEnvText();
  return { ...settingsFromEnv((k) => getEnv(t, k)), url: `http://127.0.0.1:${TTS_PORT}` };
}

/** อ่านค่าที่ผู้ใช้ตั้งได้ทั้งหมด */
function readSettings() {
  const t = loadEnvText();
  return {
    lmUrl: getEnv(t, "LLM_BASE_URL") || DEFAULT_LM,
    chatModel: getEnv(t, "LLM_CHAT_MODEL"),
    embedModel: getEnv(t, "LLM_EMBED_MODEL"),
    pin: getEnv(t, "OPERATOR_PIN") || DEFAULT_PIN,
    port: Number(getEnv(t, "PORT")) || 8080,
    setupDone: getEnv(t, "SETUP_DONE") === "1",
    ttsVoice: providerKey(getEnv(t, "TTS_VOICE")),
    ttsSpeed: Math.min(1.5, Math.max(0.5, Number(getEnv(t, "TTS_SPEED")) || 1)),
    ttsNfe: Math.min(64, Math.max(8, Number(getEnv(t, "TTS_NFE")) || 32)),
    voiceSkip: getEnv(t, "TTS_SKIP_INSTALL") === "1", // ผู้ใช้เลือกแล้วว่าใช้เสียง Windows ไม่ต้องถามติดตั้งอีก
  };
}

function saveSettings(patch) {
  let t = loadEnvText();
  const map = {
    lmUrl: "LLM_BASE_URL",
    chatModel: "LLM_CHAT_MODEL",
    embedModel: "LLM_EMBED_MODEL",
    pin: "OPERATOR_PIN",
    port: "PORT",
    setupDone: "SETUP_DONE",
    ttsVoice: "TTS_VOICE",
    ttsSpeed: "TTS_SPEED",
    ttsNfe: "TTS_NFE",
    ttsHome: "TTS_HOME",
    voiceSkip: "TTS_SKIP_INSTALL",
  };
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in map)) continue;
    const val = k === "setupDone" ? (v ? "1" : "0") : String(v ?? "");
    t = setEnv(t, map[k], val);
  }
  fs.writeFileSync(ENV_PATH, t, "utf8");
}

// =====================================================================
// LM Studio
// =====================================================================
/** รับได้หลายแบบ: 1234 / localhost:1234 / 192.168.1.5:1234 / http://x:1234/v1 → http://host:port/v1 */
export function normalizeLmUrl(input) {
  let s = String(input || "").trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) s = `localhost:${s}`;
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (!u.hostname) return null;
  if (!u.port && u.protocol === "http:") u.port = "1234";
  let p = u.pathname.replace(/\/+$/, "");
  if (!p.endsWith("/v1")) p = `${p}/v1`;
  return `${u.protocol}//${u.host}${p}`;
}

const shortLm = (url) => url.replace(/\/v1\/?$/, "");

async function probeLm(baseUrl, timeoutMs = 4000) {
  try {
    const res = await fetch(`${baseUrl}/models`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { ok: false, why: `LM Studio ตอบกลับรหัส ${res.status}` };
    const json = await res.json();
    return { ok: true, ids: (json.data || []).map((m) => m.id).filter(Boolean) };
  } catch (err) {
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return { ok: false, why: "รอนานเกินไป ไม่มีการตอบกลับ" };
    }
    return { ok: false, why: "เชื่อมต่อไม่ได้ (ยังไม่ได้กด Start Server ใน LM Studio หรือเลขผิด)" };
  }
}

export const isEmbedModel = (id) => /embed|bge|e5-|gte-|minilm/i.test(id);

// =====================================================================
// ขั้นตั้งค่าแต่ละอย่าง (คืน true เมื่อบันทึกแล้ว)
// =====================================================================
async function stepLmUrl() {
  const s = readSettings();
  for (;;) {
    line("  ใส่ที่อยู่ LM Studio (ดูได้ในแท็บ Developer ของ LM Studio)");
    line("  เช่น  1234   หรือ   localhost:1234   หรือ   192.168.1.5:1234");
    const ans = await ask(`  ที่อยู่ LM Studio [กด Enter = ${shortLm(s.lmUrl)}]: `);
    const url = normalizeLmUrl(ans || s.lmUrl);
    if (!url) {
      line("  ✗ รูปแบบไม่ถูกต้อง ลองใหม่อีกครั้ง\n");
      continue;
    }
    line(`  กำลังลองเชื่อมต่อ ${shortLm(url)} ...`);
    const r = await probeLm(url);
    if (r.ok) {
      saveSettings({ lmUrl: url });
      line("  ✓ เชื่อมต่อ LM Studio ได้แล้ว");
      if (r.ids.length === 0) line("  ! แต่ยังไม่มีโมเดลใน LM Studio — โหลดโมเดลก่อน ชลจิถึงจะคิดคำตอบได้");
      return true;
    }
    line(`  ✗ ${r.why}`);
    line("    1) ใส่ใหม่");
    line("    2) ใช้ที่อยู่นี้ไปก่อน (ตอนนี้ตอบได้เฉพาะคำถามในสคริปต์)");
    const c = await ask("  เลือก [1]: ");
    if (c === "2") {
      saveSettings({ lmUrl: url });
      return true;
    }
    line();
  }
}

async function chooseFrom(title, options, currentIndex) {
  line(`  ${title}`);
  options.forEach((o, i) => line(`    ${i + 1}) ${o.label}${i === currentIndex ? "  ← ใช้อยู่" : ""}`));
  const def = currentIndex >= 0 ? currentIndex + 1 : 1;
  for (;;) {
    const a = await ask(`  พิมพ์เลข แล้วกด Enter [${def}]: `);
    const n = a ? Number(a) : def;
    if (Number.isInteger(n) && n >= 1 && n <= options.length) return options[n - 1].value;
    line("  ✗ ไม่มีเลขนี้ในรายการ");
  }
}

async function stepModels() {
  const s = readSettings();
  line("  กำลังดึงรายชื่อโมเดลจาก LM Studio ...");
  const r = await probeLm(s.lmUrl);
  if (!r.ok) {
    line(`  ✗ ${r.why}`);
    line("    เปิด LM Studio แล้วกด Start Server ก่อน หรือแก้ที่อยู่ในเมนู 1");
    return false;
  }
  const chatIds = r.ids.filter((id) => !isEmbedModel(id));
  const embedIds = r.ids.filter(isEmbedModel);
  if (chatIds.length === 0) {
    line("  ✗ ยังไม่มีโมเดลแชตใน LM Studio — โหลดโมเดลใน LM Studio ก่อน");
    return false;
  }
  const chat = await chooseFrom(
    "เลือกโมเดลแชต (สมองที่ใช้คิดคำตอบ):",
    chatIds.map((id) => ({ label: id, value: id })),
    chatIds.indexOf(s.chatModel)
  );
  let embed = "";
  if (embedIds.length > 0) {
    const opts = [
      ...embedIds.map((id) => ({ label: id, value: id })),
      { label: "ไม่ใช้ (ค้นข้อมูลด้วยคำแทน)", value: "" },
    ];
    const cur = s.embedModel ? embedIds.indexOf(s.embedModel) : opts.length - 1;
    embed = await chooseFrom("เลือกโมเดลค้นข้อมูล (แนะนำ bge-m3 ถ้ามี):", opts, cur >= 0 ? cur : 0);
  }
  saveSettings({ chatModel: chat, embedModel: embed });
  line(`  ✓ บันทึกแล้ว — โมเดลแชต: ${chat} / โมเดลค้นข้อมูล: ${embed || "ไม่ใช้"}`);
  return true;
}

export function validatePin(pin) {
  if (!pin) return "ยังไม่ได้ใส่รหัส";
  if (/\s/.test(pin)) return "ห้ามมีช่องว่าง";
  if (pin.length < 4 || pin.length > 12) return "ต้องยาว 4–12 ตัว";
  if (pin === DEFAULT_PIN) return "ห้ามใช้ 1234 (เป็นรหัสตัวอย่างที่ใครก็รู้)";
  return null;
}

async function stepPin({ allowSkip }) {
  line("  ตั้งรหัสผู้ควบคุม (ใช้เข้าแผงผู้ควบคุมและหน้าแก้สคริปต์) ยาว 4–12 ตัว");
  for (;;) {
    const pin = await ask(allowSkip ? "  รหัสใหม่ [กด Enter = ไม่เปลี่ยน]: " : "  รหัสใหม่: ");
    if (!pin && allowSkip) return false;
    const err = validatePin(pin);
    if (err) {
      line(`  ✗ ${err}`);
      continue;
    }
    const again = await ask("  พิมพ์รหัสเดิมอีกครั้งเพื่อยืนยัน: ");
    if (again !== pin) {
      line("  ✗ สองครั้งไม่ตรงกัน ลองใหม่");
      continue;
    }
    saveSettings({ pin });
    line("  ✓ ตั้งรหัสผู้ควบคุมแล้ว");
    return true;
  }
}

async function stepPort() {
  const s = readSettings();
  for (;;) {
    const a = await ask(`  พอร์ตของระบบ (1024–65535) [กด Enter = ${s.port}]: `);
    if (!a) return false;
    const n = Number(a);
    if (!Number.isInteger(n) || n < 1024 || n > 65535) {
      line("  ✗ ต้องเป็นตัวเลข 1024–65535");
      continue;
    }
    if (n !== s.port && (await portInUse(n))) {
      line(`  ✗ พอร์ต ${n} มีโปรแกรมอื่นใช้อยู่ เลือกเลขอื่น`);
      continue;
    }
    saveSettings({ port: n });
    line(`  ✓ เปลี่ยนพอร์ตเป็น ${n} แล้ว (เครื่องแสดงผลต้องใส่ :${n} ต่อท้าย IP)`);
    return true;
  }
}

// ---------- เสียงพูด (บริการเสียง F5-TTS-THAI ใน tts-service/) ----------
// ติดตั้งไว้นอกโฟลเดอร์โปรเจกต์ (กันไฟล์หลาย GB ไปอยู่ใน OneDrive/โฟลเดอร์ที่ซิงก์)
// ที่ติดตั้งเลือกได้ตอนติดตั้ง (เช่น D:\nongbot) เก็บใน .env เป็น TTS_HOME
const VOICE_NEED_GB = 9; // โปรแกรม ~5 GB + โมเดล ~1.4 GB + เผื่อไฟล์ชั่วคราว
const voiceHome = () => getEnv(loadEnvText(), "TTS_HOME");
const venvDir = () => path.join(voiceHome() || path.join(os.homedir(), "nongbot"), "tts-venv");
const venvPy = () => path.join(venvDir(), "Scripts", "python.exe");
const readyMark = () => path.join(venvDir(), ".nongbot-ready");
const SERVICE_DIR = path.join(ROOT, "tts-service");
const REQUIREMENTS = path.join(SERVICE_DIR, "requirements.txt");
// CUDA 12.8 รองรับทั้งการ์ดรุ่นใหม่ (RTX 50 / Blackwell) และรุ่นเก่า (GTX 16 / RTX 20–40) — รุ่น cu124 ใช้กับ RTX 50 ไม่ได้
const TORCH_INDEX = "https://download.pytorch.org/whl/cu128";
const TORCH_PKGS = ["torch==2.7.1+cu128", "torchaudio==2.7.1+cu128"];
const TTS_PORT = 8020;
// เน็ตหลุดกลางทางบ่อยกับไฟล์ใหญ่ — ให้ pip ลองใหม่และดาวน์โหลดต่อจากเดิม และไม่เก็บไฟล์ดาวน์โหลดไว้ในไดรฟ์ C:
const PIP_NET = ["--no-cache-dir", "--retries", "10", "--timeout", "120", "--resume-retries", "10"];

/** ไดรฟ์ทั้งหมดในเครื่องพร้อมที่ว่าง (GB) */
export function listDrives() {
  const out = [];
  for (const letter of "CDEFGHIJKLMNOPQRSTUVWXYZ") {
    const root = `${letter}:\\`;
    try {
      if (!fs.existsSync(root)) continue;
      const st = fs.statfsSync(root);
      out.push({ letter, freeGb: (st.bavail * st.bsize) / 1024 ** 3 });
    } catch {
      /* ไดรฟ์ที่อ่านไม่ได้ (เช่นช่องการ์ดว่าง) ข้าม */
    }
  }
  return out;
}

/** ไดรฟ์ที่มีชุดเสียงอยู่แล้ว (เช่น D:\nongbot) — ใช้ต่อได้ ไม่ต้องดาวน์โหลดใหม่ */
const hasVoiceSet = (letter) => fs.existsSync(path.join(`${letter}:\\nongbot`, "tts-venv", "Scripts", "python.exe"));

/** ให้เลือกไดรฟ์ที่จะติดตั้งเสียง — คืนโฟลเดอร์ (เช่น D:\nongbot) หรือ null */
async function chooseVoiceHome() {
  const drives = listDrives().map((d) => ({ ...d, existing: hasVoiceSet(d.letter) }));
  if (drives.length === 0) return path.join(os.homedir(), "nongbot");
  const usable = (d) => d.existing || d.freeGb >= VOICE_NEED_GB;
  const enough = drives.filter(usable);
  if (enough.length === 0) {
    line(`  ✗ ไม่มีไดรฟ์ไหนว่างพอ (ต้องการราว ${VOICE_NEED_GB} GB)`);
    drives.forEach((d) => line(`    ${d.letter}:  ว่าง ${d.freeGb.toFixed(1)} GB`));
    return null;
  }
  const best = enough.find((d) => d.existing) || enough.reduce((a, b) => (b.freeGb > a.freeGb ? b : a));
  const note = (d) => (d.existing ? "  ✓ มีชุดเสียงอยู่แล้ว (ใช้ต่อได้เลย)" : usable(d) ? "" : "  ✗ ไม่พอ");
  line(`  เลือกไดรฟ์ที่จะติดตั้งเสียง (ต้องการที่ว่างราว ${VOICE_NEED_GB} GB):`);
  drives.forEach((d, i) => line(`    ${i + 1}) ${d.letter}:  ว่าง ${d.freeGb.toFixed(1)} GB${note(d)}`));
  const def = drives.indexOf(best) + 1;
  for (;;) {
    const a = await ask(`  พิมพ์เลข แล้วกด Enter [${def}]: `);
    const n = a ? Number(a) : def;
    const d = drives[n - 1];
    if (!Number.isInteger(n) || !d) {
      line("  ✗ ไม่มีเลขนี้ในรายการ");
      continue;
    }
    if (!usable(d)) {
      line(`  ✗ ไดรฟ์ ${d.letter}: ว่างไม่พอ เลือกไดรฟ์อื่น`);
      continue;
    }
    return `${d.letter}:\\nongbot`;
  }
}
const VOICE_EXTS = [".wav", ".mp3", ".flac", ".ogg"];

function dataDir() {
  return path.resolve(SERVER_DIR, getEnv(loadEnvText(), "DATA_DIR") || "../data");
}
const voiceDir = () => path.join(dataDir(), "voice");

function requirementsStamp() {
  try {
    // ตัดความต่างของการขึ้นบรรทัด (Git บน Windows แปลงให้) — ไม่อย่างนั้นจะดูเหมือนยังไม่ได้ติดตั้ง
    return fs.readFileSync(REQUIREMENTS, "utf8").replace(/\r/g, "").trim() + "|" + TORCH_PKGS.join(",");
  } catch {
    return "";
  }
}

export function voiceInstalled() {
  try {
    return !!voiceHome() && fs.existsSync(venvPy()) && fs.readFileSync(readyMark(), "utf8") === requirementsStamp();
  } catch {
    return false;
  }
}

function runCmd(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    // stdin ไม่ส่งต่อ: Python/pip ที่เรียกจากหน้าต่างนี้ค้างตอนเริ่มได้ถ้ารับ stdin ต่อมา (คำสั่งติดตั้งทั้งหมดไม่ต้องถามอะไร)
    const child = spawn(cmd, args, { stdio: opts.quiet ? "ignore" : ["ignore", "inherit", "inherit"], ...opts });
    child.on("exit", (code) => resolve(code === 0));
    child.on("error", () => resolve(false));
  });
}

function capture(cmd, args) {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "ignore"] });
    child.stdout.on("data", (d) => (out += d));
    child.on("exit", (code) => resolve(code === 0 ? out.trim() : ""));
    child.on("error", () => resolve(""));
  });
}

const PY_VERSION = "3.12"; // เลขรุ่นใน requirements.txt ล็อกไว้กับ Python รุ่นนี้
const pythonVersion = (cmd, pre = []) => capture(cmd, [...pre, "-c", "import sys;print('%d.%d' % sys.version_info[:2])"]);

/** หา Python 3.12 ในเครื่อง (มีรุ่นอื่นอยู่ด้วยก็ไม่เป็นไร ลงคู่กันได้) */
async function findPython() {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const pf = process.env.ProgramFiles || "C:\\Program Files";
  const candidates = [
    ["py", [`-${PY_VERSION}`]],
    ["python", []],
    // ที่ติดตั้งปกติ (เพิ่งลงด้วย winget ยังไม่อยู่ใน PATH ของหน้าต่างนี้)
    [path.join(local, "Programs", "Python", "Python312", "python.exe"), []],
    [path.join(pf, "Python312", "python.exe"), []],
  ];
  for (const [cmd, pre] of candidates) {
    if (path.isAbsolute(cmd) && !fs.existsSync(cmd)) continue;
    if ((await pythonVersion(cmd, pre)) === PY_VERSION) return { cmd, pre, version: PY_VERSION };
  }
  return null;
}

/** มี Python แล้วคืนตัวนั้น ไม่มีก็ลงให้ด้วย winget (ลงเฉพาะผู้ใช้นี้ ไม่ต้องใช้สิทธิ์ผู้ดูแล) */
async function ensurePython() {
  let py = await findPython();
  if (py) return py;
  line("      ไม่พบ Python 3.12 — กำลังติดตั้งให้...");
  const ok = await runCmd("winget", [
    "install", "-e", "--id", "Python.Python.3.12", "--scope", "user", "--silent",
    "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity",
  ]);
  py = await findPython();
  if (!py) {
    line(ok ? "      ✗ ติดตั้งแล้วแต่ยังหา Python ไม่เจอ" : "      ✗ ติดตั้ง Python ให้อัตโนมัติไม่สำเร็จ");
    line("        ติดตั้งเองจาก https://www.python.org/downloads/ (รุ่น 3.12, ติ๊ก Add python.exe to PATH)");
    line(`        แล้วเปิดไฟล์ ${ENTRY_BAT} ใหม่`);
  }
  return py;
}

const modelMark = () => path.join(voiceHome() || "", "hf-cache", ".nongbot-model-ready");
export function modelReady() {
  try {
    return !!voiceHome() && fs.existsSync(modelMark());
  } catch {
    return false;
  }
}

function voiceEnv() {
  const home = voiceHome();
  return {
    ...process.env,
    DATA_DIR: dataDir(),
    TTS_PORT: String(TTS_PORT),
    TTS_NFE_STEP: String(readSettings().ttsNfe),
    HF_HOME: path.join(home, "hf-cache"), // ตัวโมเดลอยู่ไดรฟ์ที่ติดตั้ง
    TMP: path.join(home, "tmp"),
    TEMP: path.join(home, "tmp"),
    PYTHONUTF8: "1",
    PYTHONIOENCODING: "utf-8",
    TRANSFORMERS_VERBOSITY: "error",
    HF_HUB_VERBOSITY: "error",
    PYTHONWARNINGS: "ignore",
  };
}

/** ติดตั้งโปรแกรมเสียง (สร้างพื้นที่ + PyTorch + โมเดลเสียงไทย) — ขั้นที่เสร็จแล้ว pip จะข้ามให้เอง */
async function installVoiceProgram(py) {
  const home = voiceHome();
  fs.mkdirSync(path.join(home, "tmp"), { recursive: true });
  // ไฟล์ชั่วคราวระหว่างติดตั้งไปไว้ไดรฟ์เดียวกับที่ติดตั้ง (ไม่ใช่ไดรฟ์ C:)
  const pipEnv = { env: { ...process.env, TMP: path.join(home, "tmp"), TEMP: path.join(home, "tmp") } };
  if (fs.existsSync(venvDir()) && (await pythonVersion(venvPy())) !== PY_VERSION) {
    line("      พื้นที่ติดตั้งเดิมใช้ไม่ได้หรือเป็น Python คนละรุ่น — สร้างใหม่...");
    fs.rmSync(venvDir(), { recursive: true, force: true });
  }
  if (!fs.existsSync(venvPy())) {
    line("      สร้างพื้นที่ติดตั้ง...");
    if (!(await runCmd(py.cmd, [...py.pre, "-m", "venv", venvDir()]))) {
      line("      ✗ สร้างพื้นที่ติดตั้งไม่สำเร็จ");
      return false;
    }
  }
  await runCmd(venvPy(), ["-m", "pip", "install", "--no-cache-dir", "--upgrade", "pip", "-q"], pipEnv);
  line("      PyTorch สำหรับการ์ดจอ (ไฟล์ใหญ่ราว 3.4 GB — ขั้นนี้นานที่สุด)...");
  if (!(await runCmd(venvPy(), ["-m", "pip", "install", ...PIP_NET, ...TORCH_PKGS, "--extra-index-url", TORCH_INDEX], pipEnv))) {
    line("      ✗ ติดตั้ง PyTorch ไม่สำเร็จ");
    return false;
  }
  line("      โปรแกรมเสียงไทย...");
  if (!(await runCmd(venvPy(), ["-m", "pip", "install", ...PIP_NET, "-r", REQUIREMENTS, "--extra-index-url", TORCH_INDEX], pipEnv))) {
    line("      ✗ ติดตั้งโปรแกรมเสียงไม่สำเร็จ");
    return false;
  }
  fs.writeFileSync(readyMark(), requirementsStamp(), "utf8");
  return true;
}

/** ดาวน์โหลดตัวโมเดลเสียงไว้ล่วงหน้า (~1.4 GB) */
async function downloadVoiceModel() {
  const ok = await runCmd(venvPy(), [path.join(SERVICE_DIR, "app.py"), "--download"], { cwd: SERVICE_DIR, env: voiceEnv() });
  if (ok) {
    fs.mkdirSync(path.dirname(modelMark()), { recursive: true });
    fs.writeFileSync(modelMark(), new Date().toISOString(), "utf8");
  }
  return ok;
}

const MIN_DRIVER = 570; // ไดรเวอร์ต่ำกว่านี้ใช้กับ PyTorch CUDA 12.8 ไม่ได้

/** บอกให้รู้ก่อนดาวน์โหลด ถ้าการ์ดจอหรือไดรเวอร์จะทำให้เสียงช้า/ใช้ไม่ได้ (ไม่ห้ามติดตั้ง) */
async function checkGpu() {
  const out = await capture("nvidia-smi", ["--query-gpu=name,driver_version", "--format=csv,noheader"]);
  const [name, driver] = (out.split(/\r?\n/)[0] || "").split(",").map((x) => x.trim());
  if (!name) line("  ! ไม่พบการ์ดจอ NVIDIA — ติดตั้งได้ แต่สร้างเสียงช้ามาก จอจะใช้เสียง Windows แทนเกือบตลอด");
  else if (Number.parseInt(driver, 10) < MIN_DRIVER)
    line(`  ! การ์ดจอ ${name} ใช้ไดรเวอร์ ${driver} — ต้องอัปเดตเป็น ${MIN_DRIVER} ขึ้นไป (nvidia.com/drivers) ไม่อย่างนั้นเสียงจะใช้การ์ดจอไม่ได้`);
  else line(`  ✓ การ์ดจอ ${name} (ไดรเวอร์ ${driver})`);
}

/** ทุกอย่างพร้อมแล้วหรือยัง (ไม่ต้องติดตั้งเพิ่ม) */
export function allInstalled() {
  return voiceInstalled() && modelReady();
}

/**
 * ติดตั้งทุกอย่างในครั้งเดียว (5 ขั้น) — ถามแค่ไดรฟ์ตอนเริ่ม แล้วปล่อยไว้ได้จนเสร็จ
 * เน็ตหลุดกลางทาง: เปิดใหม่จะทำต่อจากขั้นที่ค้าง (ขั้นที่เสร็จแล้วข้าม)
 * คืน true เมื่อเสียงชลจิพร้อมใช้
 */
async function installAll({ repair = false, title = "" } = {}) {
  line();
  banner([title || (repair ? "ชลจิ — ติดตั้งใหม่ / ซ่อมการติดตั้ง" : "ชลจิ — ติดตั้งครั้งแรก")]);
  line(`  ต้องต่อเน็ต ดาวน์โหลดรวมราว 5 GB ใช้เวลาตามความเร็วเน็ต — ระหว่างติดตั้งปล่อยไว้ได้เลย`);
  line();
  await checkGpu();
  // ---- เลือกที่ติดตั้ง (ถามครั้งเดียว) ----
  const cur = voiceHome();
  let keep = !!cur && fs.existsSync(venvPy());
  if (keep && repair) {
    const a = await ask(`  ติดตั้งที่เดิม (${cur}) [Enter] หรือย้ายไปไดรฟ์อื่น (พิมพ์ y): `);
    if (/^y/i.test(a)) keep = false;
  }
  if (!keep) {
    const home = await chooseVoiceHome();
    if (!home) return false;
    if (cur && cur.toLowerCase() !== home.toLowerCase() && fs.existsSync(cur))
      line(`  (ที่ติดตั้งเดิม ${cur} ยังอยู่ — ลบทิ้งเองได้ถ้าไม่ใช้แล้ว)`);
    saveSettings({ ttsHome: home });
  }
  line(`  ติดตั้งที่ ${voiceHome()}`);
  if (repair) {
    fs.rmSync(readyMark(), { force: true });
    fs.rmSync(modelMark(), { force: true });
  }
  line();
  const step = (n, label) => line(`  [${n}/5] ${label}`);
  const fail = () => {
    line();
    line("  ✗ ติดตั้งไม่ครบ — ตรวจอินเทอร์เน็ต แล้วเปิดไฟล์ " + ENTRY_BAT + " ใหม่ จะทำต่อจากขั้นที่ค้าง");
    line("    ระหว่างนี้ชลจิใช้เสียง Windows ไปก่อนได้");
    return false;
  };

  step(1, `Node.js ............ ✓ ${process.version}`);
  const py = await (async () => {
    step(2, "Python ............. กำลังตรวจ...");
    return ensurePython();
  })();
  if (!py) return fail();
  line(`      ✓ Python ${py.version}`);
  step(3, "ส่วนประกอบเซิร์ฟเวอร์ ✓");
  if (voiceInstalled()) step(4, "โปรแกรมเสียง ....... ✓ ติดตั้งไว้แล้ว");
  else {
    step(4, "โปรแกรมเสียง ....... กำลังติดตั้ง");
    if (!(await installVoiceProgram(py))) return fail();
    line("      ✓ โปรแกรมเสียงพร้อม");
  }
  if (modelReady()) step(5, "ตัวโมเดลเสียง ...... ✓ ดาวน์โหลดไว้แล้ว");
  else {
    step(5, "ตัวโมเดลเสียง ...... กำลังดาวน์โหลด (~1.4 GB)");
    if (!(await downloadVoiceModel())) return fail();
    line("      ✓ ตัวโมเดลเสียงพร้อม");
  }
  line();
  line("  ✓ ติดตั้งเสร็จครบ");
  return true;
}

/** ติดตั้งเสียง (เรียกจากเมนูเสียง) */
async function installVoice() {
  return installAll();
}

/** เปิดบริการเสียง คืน child process */
function startVoiceService() {
  return spawn(venvPy(), [path.join(SERVICE_DIR, "app.py")], {
    cwd: SERVICE_DIR,
    stdio: ["ignore", "inherit", "inherit"],
    env: voiceEnv(),
  });
}

async function voiceHealth() {
  try {
    const r = await fetch(`http://127.0.0.1:${TTS_PORT}/health`, { signal: AbortSignal.timeout(2000) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

/** รอให้บริการเสียงโหลดโมเดลเสร็จ (ครั้งแรกรวมเวลาดาวน์โหลดโมเดล) */
async function waitVoiceReady(child, maxMs = 15 * 60 * 1000) {
  const until = Date.now() + maxMs;
  let exited = false;
  child.once("exit", () => (exited = true));
  while (Date.now() < until && !exited) {
    const h = await voiceHealth();
    if (h?.ok) return true;
    if (h && !h.loading && h.error) return false;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

/** เล่นไฟล์เสียงผ่านลำโพงเครื่องนี้ (ใช้ PowerShell ที่มากับ Windows) */
function playFile(file) {
  return new Promise((resolve) => {
    const ps = [
      "Add-Type -AssemblyName PresentationCore",
      "$p = New-Object System.Windows.Media.MediaPlayer",
      `$p.Open([uri]'${file.replace(/'/g, "''")}')`,
      "$p.Play()",
      "$n = 0; while (-not $p.NaturalDuration.HasTimeSpan -and $n -lt 50) { Start-Sleep -Milliseconds 100; $n++ }",
      "if ($p.NaturalDuration.HasTimeSpan) { Start-Sleep -Milliseconds ([int]$p.NaturalDuration.TimeSpan.TotalMilliseconds + 200) }",
      "$p.Close()",
    ].join("; ");
    const child = spawn("powershell.exe", ["-NoProfile", "-Command", ps], { stdio: "ignore" });
    const timer = setTimeout(() => child.kill(), 60000);
    child.on("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

const SAMPLE_TEXT = "สวัสดีฮะ ชลจิยินดีต้อนรับทุกคนนะฮะ มีอะไรให้ช่วยถามได้เลยฮะ";

/** เปิดบริการเสียงชั่วคราว (ถ้ายังไม่เปิด) แล้วเรียก fn — ปิดให้เองเมื่อเสร็จ */
async function withVoiceService(purpose, fn) {
  if (!voiceInstalled()) {
    line("  ✗ ยังไม่ได้ติดตั้งเสียงชลจิ (เลือกข้อ 1 ก่อน)");
    return;
  }
  let child = null;
  if (!(await voiceHealth())?.ok) {
    line(`  เปิดบริการเสียงชั่วคราวเพื่อ${purpose} (โหลดโมเดลอาจใช้เวลาสักครู่)...`);
    child = startVoiceService();
    if (!(await waitVoiceReady(child))) {
      line("  ✗ เปิดบริการเสียงไม่สำเร็จ — ดูข้อความด้านบน");
      child.kill();
      return;
    }
  }
  try {
    await fn();
  } finally {
    if (child) child.kill();
  }
}

/** ขอเสียงจากบริการเสียง คืน { wav, ms } */
async function synthOnce(text, speed, timeoutMs = 180000) {
  const t0 = Date.now();
  const r = await fetch(`http://127.0.0.1:${TTS_PORT}/synthesize`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, speed }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const wav = Buffer.from(await r.arrayBuffer());
  return { wav, ms: Date.now() - t0 };
}

/** ความยาวไฟล์ WAV เป็นวินาที (อ่านจากหัวไฟล์) */
export function wavSeconds(buf) {
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF") return 0;
  const byteRate = buf.readUInt32LE(28);
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === "data") return byteRate ? Math.min(size, buf.length - off - 8) / byteRate : 0;
    off += 8 + size + (size % 2);
  }
  return 0;
}

/** ขอเสียงตัวอย่างจาก API ที่เลือก แล้วเล่นให้ฟัง — คืน true ถ้าได้เสียง */
async function playApiSample(provider, text = SAMPLE_TEXT) {
  const label = PROVIDERS[provider].label;
  line(`  กำลังขอเสียงจาก ${label} ...`);
  try {
    const t0 = Date.now();
    const wav = await synthesizeWith(provider, text, { ...apiSettings(), speed: readSettings().ttsSpeed });
    line(`  ✓ ได้เสียงใน ${((Date.now() - t0) / 1000).toFixed(1)} วินาที (เสียงยาว ${wavSeconds(wav).toFixed(1)} วินาที)`);
    const file = path.join(os.tmpdir(), `nongbot-voice-sample-${process.pid}.wav`);
    fs.writeFileSync(file, wav);
    line("  ▶ กำลังเล่น...");
    await playFile(file);
    fs.rmSync(file, { force: true });
    return true;
  } catch (e) {
    line(`  ✗ ${e.message}`);
    return false;
  }
}

async function listenSample() {
  const s = readSettings();
  if (s.ttsVoice === "browser") {
    line("  เสียง Windows เล่นที่เครื่องแสดงผล ลองฟังจากหน้าต่างนี้ไม่ได้");
    return;
  }
  if (s.ttsVoice !== "local") {
    await playApiSample(s.ttsVoice);
    return;
  }
  await withVoiceService("ลองฟัง", async () => {
    try {
      line("  กำลังสร้างเสียงตัวอย่าง...");
      const { wav } = await synthOnce(SAMPLE_TEXT, s.ttsSpeed, 120000);
      const file = path.join(os.tmpdir(), `nongbot-voice-sample-${process.pid}.wav`);
      fs.writeFileSync(file, wav);
      line("  ▶ กำลังเล่น...");
      await playFile(file);
      fs.rmSync(file, { force: true });
    } catch {
      line("  ✗ สร้างเสียงไม่สำเร็จ — ดูข้อความด้านบน");
    }
  });
}

// ประโยคยาวแบบคำตอบจริง (ระบบแบ่งคำตอบเป็นท่อนละไม่เกินราว 90 ตัวอักษร ท่อนแรกต้องสร้างทันก่อนจอรอไม่ไหว)
const SPEED_TEXTS = [
  "ฮะ ว่ายังไงฮะ",
  "โรงเรียนเปิดเจ็ดโมงครึ่ง และเข้าแถวแปดโมงสิบนาทีฮะ",
  "ห้องพยาบาลอยู่ชั้นล่างของอาคารหนึ่ง ใกล้กับห้องประชาสัมพันธ์ เดินตรงไปแล้วเลี้ยวซ้ายได้เลยฮะ",
];
const DISPLAY_WAIT_SEC = 30; // จอรอเสียงแต่ละท่อนได้นานเท่านี้ ก่อนเปลี่ยนไปใช้เสียง Windows (ตรงกับ public/display/tts.js — เหตุฉุกเฉินรอแค่ 9)
export const NFE_CHOICES = [
  { n: 16, label: "สร้างเสียงเร็วขึ้นราวเท่าตัว เสียงอาจด้อยลงนิดหน่อย" },
  { n: 32, label: "เสียงชัดที่สุด แต่ช้ากว่า (ค่าเริ่มต้น)" },
];

/** สรุปผลจากเวลาที่ช้าที่สุด (วินาที) */
export function speedVerdict(worstSec) {
  if (worstSec <= 3) return { level: "good", text: "✓ เร็วพอ — เสียงเริ่มพูดได้ภายในไม่กี่วินาทีหลังเอไอตอบ" };
  if (worstSec <= DISPLAY_WAIT_SEC - 1)
    return { level: "ok", text: "△ ใช้ได้ แต่ผู้ฟังต้องรอนานหน่อย — ลองลดขั้นการสร้างเสียงลงจะเร็วขึ้น" };
  return {
    level: "slow",
    text: `✗ ช้าเกิน — จอรอได้ราว ${DISPLAY_WAIT_SEC} วินาที แล้วจะพูดด้วยเสียง Windows แทน ควรลดขั้นการสร้างเสียงลง`,
  };
}

async function gpuMemory() {
  const out = await capture("nvidia-smi", ["--query-gpu=name,memory.used,memory.total", "--format=csv,noheader,nounits"]);
  const first = out.split(/\r?\n/)[0];
  const m = first && first.split(",").map((x) => x.trim());
  return m && m.length >= 3 ? { name: m[0], used: Number(m[1]) / 1024, total: Number(m[2]) / 1024 } : null;
}

async function stepNfe() {
  const s = readSettings();
  line(`  ความละเอียดเสียงชลจิ — ตอนนี้ ${s.ttsNfe} ขั้น`);
  NFE_CHOICES.forEach((c, i) => line(`    ${i + 1}) ${c.n} ขั้น — ${c.label}${c.n === s.ttsNfe ? "  ← ใช้อยู่" : ""}`));
  for (;;) {
    const a = await ask("  เลือก [กด Enter = ไม่เปลี่ยน]: ");
    if (!a) return false;
    // พิมพ์เลขข้อ (1/2) หรือพิมพ์จำนวนขั้น (16/32) ก็ได้
    const c = NFE_CHOICES.find((x, i) => a === String(i + 1) || a === String(x.n));
    if (!c) {
      line("  ✗ พิมพ์ 1 หรือ 2");
      continue;
    }
    if (c.n === s.ttsNfe) {
      line(`  ใช้ ${c.n} ขั้นอยู่แล้ว`);
      return false;
    }
    saveSettings({ ttsNfe: c.n });
    line(`  ✓ ตั้งเป็น ${c.n} ขั้น (มีผลตอนเปิดระบบครั้งถัดไป)`);
    return true;
  }
}

/** วัดเวลาที่ API ใช้สร้างเสียง (รวมเวลาเดินทางทางอินเทอร์เน็ต) */
async function apiSpeedTest(provider) {
  const s = readSettings();
  line(`  วัดเวลาสร้างเสียงจาก ${PROVIDERS[provider].label} (รวมเวลาเดินทางทางอินเทอร์เน็ต)`);
  let worst = 0;
  for (const [i, text] of SPEED_TEXTS.entries()) {
    try {
      const t0 = Date.now();
      const wav = await synthesizeWith(provider, text, { ...apiSettings(), speed: s.ttsSpeed });
      const sec = (Date.now() - t0) / 1000;
      worst = Math.max(worst, sec);
      line(`    ประโยค ${i + 1} (${text.length} ตัวอักษร): ${sec.toFixed(1)} วินาที → ได้เสียงยาว ${wavSeconds(wav).toFixed(1)} วินาที`);
    } catch (e) {
      line(`  ✗ ทดสอบไม่สำเร็จ: ${e.message}`);
      return;
    }
  }
  if (worst <= 3) line("  ✓ เร็วพอ — เสียงเริ่มพูดได้ภายในไม่กี่วินาทีหลังเอไอตอบ");
  else if (worst <= DISPLAY_WAIT_SEC - 1) line("  △ ใช้ได้ แต่ผู้ฟังต้องรอนานหน่อย");
  else line(`  ✗ ช้าเกิน — จอรอได้ราว ${DISPLAY_WAIT_SEC} วินาที แล้วจะพูดด้วยเสียง Windows แทน`);
}

async function speedTest() {
  const s = readSettings();
  if (s.ttsVoice === "browser") {
    line("  เสียง Windows สร้างที่เครื่องแสดงผล ไม่ต้องทดสอบความเร็ว");
    return;
  }
  if (s.ttsVoice !== "local") return apiSpeedTest(s.ttsVoice);
  line("  วัดเวลาสร้างเสียงจริงในเครื่องนี้");
  line("  เคล็ดลับ: เปิด LM Studio และโหลดโมเดลแชตไว้ก่อน ผลจะตรงกับตอนใช้งานจริง (การ์ดจอใบเดียวใช้ร่วมกัน)");
  let again = false;
  await withVoiceService("ทดสอบความเร็ว", async () => {
    const h = await voiceHealth();
    if (h?.nfe && h.nfe !== s.ttsNfe) line(`  ! บริการเสียงที่เปิดอยู่ใช้ ${h.nfe} ขั้น (ไม่ตรงกับค่าที่ตั้ง ${s.ttsNfe}) — ผลนี้เป็นของ ${h.nfe} ขั้น`);
    line(`  อุปกรณ์: ${h?.device === "cuda" ? "การ์ดจอ" : h?.device || "?"}  โหมด: ${h?.precision || "?"}  ขั้นการสร้างเสียง: ${h?.nfe || s.ttsNfe}`);
    try {
      line("  อุ่นเครื่อง...");
      await synthOnce("ทดสอบ", s.ttsSpeed);
      let worst = 0;
      for (const [i, text] of SPEED_TEXTS.entries()) {
        const { wav, ms } = await synthOnce(text, s.ttsSpeed);
        const sec = ms / 1000;
        worst = Math.max(worst, sec);
        line(`    ประโยค ${i + 1} (${text.length} ตัวอักษร): สร้าง ${sec.toFixed(1)} วินาที → ได้เสียงยาว ${wavSeconds(wav).toFixed(1)} วินาที`);
      }
      const g = await gpuMemory();
      if (g) line(`  การ์ดจอ ${g.name}: ใช้ไป ${g.used.toFixed(1)} จาก ${g.total.toFixed(1)} GB`);
      line(`  ${speedVerdict(worst).text}`);
    } catch (e) {
      line(`  ✗ ทดสอบไม่สำเร็จ (${e.message}) — ดูข้อความด้านบน`);
      return;
    }
    line();
    if (await stepNfe()) {
      const a = await ask("  ทดสอบอีกครั้งด้วยค่าใหม่ไหม (y/n) [Enter = y]: ");
      again = a === "" || /^y/i.test(a);
    }
  });
  if (again) await speedTest();
}

async function setReferenceVoice() {
  line("  เสียงต้นแบบ = คลิปเสียงพูดชัด ๆ ยาว 2–8 วินาที ไม่มีเสียงรบกวน (เสียงชลจิจะออกมาคล้ายคลิปนี้)");
  line(`  รองรับไฟล์ ${VOICE_EXTS.join(" ")} (แนะนำ .wav)`);
  const raw = await ask("  ลากไฟล์เสียงมาวางในหน้าต่างนี้ แล้วกด Enter [Enter เปล่า = ยกเลิก]: ");
  const file = raw.replace(/^["']|["']$/g, "").trim();
  if (!file) return false;
  const ext = path.extname(file).toLowerCase();
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    line("  ✗ ไม่พบไฟล์นี้");
    return false;
  }
  if (!VOICE_EXTS.includes(ext)) {
    line(`  ✗ ไม่รองรับไฟล์ ${ext || "(ไม่มีนามสกุล)"}`);
    return false;
  }
  const text = await ask("  พิมพ์ข้อความที่พูดในคลิปนั้นให้ตรงที่สุด: ");
  if (!text) {
    line("  ✗ ต้องพิมพ์ข้อความในคลิปด้วย (โมเดลใช้คู่กับเสียง)");
    return false;
  }
  fs.mkdirSync(voiceDir(), { recursive: true });
  for (const f of fs.readdirSync(voiceDir())) if (/^ref\./i.test(f)) fs.rmSync(path.join(voiceDir(), f), { force: true });
  fs.copyFileSync(file, path.join(voiceDir(), `ref${ext}`));
  fs.writeFileSync(path.join(voiceDir(), "ref.txt"), text, "utf8");
  line("  ✓ ตั้งเสียงต้นแบบแล้ว (เสียงที่เคยสร้างไว้จะถูกสร้างใหม่ด้วยเสียงนี้)");
  return true;
}

function hasCustomVoice() {
  try {
    return fs.readdirSync(voiceDir()).some((f) => /^ref\./i.test(f) && !/\.txt$/i.test(f));
  } catch {
    return false;
  }
}

async function stepSpeed() {
  const s = readSettings();
  const a = await ask(`  ความเร็วพูด 0.5–1.5 (1 = ปกติ, 0.8 = ช้าลง) [กด Enter = ${s.ttsSpeed}]: `);
  if (!a) return;
  const n = Number(a);
  if (!Number.isFinite(n) || n < 0.5 || n > 1.5) {
    line("  ✗ ต้องเป็นตัวเลข 0.5–1.5");
    return;
  }
  saveSettings({ ttsSpeed: n });
  line(`  ✓ ความเร็วพูด ${n}`);
}

// ---------- เสียงจาก API ภายนอก ----------
const API_PROVIDERS = ["gemini", "azure", "elevenlabs", "custom"];

/** ถามค่า: Enter = ใช้ค่าเดิม, พิมพ์ - = ลบค่า */
async function askValue(label, current, { secret = false, clearable = false } = {}) {
  const show = secret ? maskKey(current) : current || "(ว่าง)";
  const a = (await ask(`  ${label} [Enter = ${show}${clearable && current ? ", พิมพ์ - = ลบ" : ""}]: `)).replace(/^["']|["']$/g, "").trim();
  if (!a) return current;
  if (clearable && a === "-") return "";
  return a;
}

/** เลือกจากรายการ หรือพิมพ์ชื่อเอง */
async function pickChoice(title, choices, current) {
  line(`  ${title}`);
  choices.forEach((c, i) => line(`    ${i + 1}) ${c.id} — ${c.label}${c.id === current ? "  ← ใช้อยู่" : ""}`));
  const a = await ask(`  พิมพ์เลข หรือพิมพ์ชื่ออื่นเอง [Enter = ${current}]: `);
  if (!a) return current;
  const n = Number(a);
  if (Number.isInteger(n) && choices[n - 1]) return choices[n - 1].id;
  return a.trim();
}

async function configureGemini() {
  const g = apiSettings().gemini;
  line("  Google Gemini — สร้าง API key ได้ที่ https://aistudio.google.com/apikey");
  line("  (ตั้งความเร็วพูดกับ Gemini ไม่ได้ ใช้ \"สไตล์การพูด\" บอกแทน เช่น พูดช้า ๆ ชัด ๆ)");
  const key = await askValue("API key", g.key, { secret: true });
  const model = await pickChoice("รุ่นโมเดลเสียง:", CHOICES.geminiModels, g.model);
  const voice = await pickChoice("เสียง:", CHOICES.geminiVoices, g.voice);
  line("  สไตล์การพูด = บอกน้ำเสียงเป็นคำพูด เช่น ร่าเริง น่ารัก สดใส เหมือนเด็กผู้ชายตัวการ์ตูน");
  const style = await askValue("สไตล์การพูด", g.style, { clearable: true });
  saveEnvVars({ GEMINI_API_KEY: key, GEMINI_TTS_MODEL: model, GEMINI_TTS_VOICE: voice, GEMINI_TTS_STYLE: style });
}

async function configureAzure() {
  const a = apiSettings().azure;
  line("  Microsoft Azure Speech — สร้าง Speech service ใน https://portal.azure.com แล้วดูคีย์และภูมิภาคที่หน้า Keys and Endpoint");
  const key = await askValue("คีย์ (Key 1 หรือ Key 2)", a.key, { secret: true });
  const region = await askValue("ภูมิภาค (region) เช่น southeastasia, eastasia, eastus", a.region || DEFAULTS.azureRegion);
  const voice = await pickChoice("เสียง:", CHOICES.azureVoices, a.voice);
  saveEnvVars({ AZURE_SPEECH_KEY: key, AZURE_SPEECH_REGION: region, AZURE_TTS_VOICE: voice });
}

async function configureElevenLabs() {
  const e = apiSettings().elevenlabs;
  line("  ElevenLabs — สร้าง API key ที่ https://elevenlabs.io/app/settings/api-keys");
  line("  Voice ID ดูได้ที่หน้า Voices → เลือกเสียง → คัดลอก ID (เสียงที่ออกแบบเองด้วย Voice Design ก็ใช้ได้)");
  const key = await askValue("API key", e.key, { secret: true });
  const voiceId = await askValue("Voice ID", e.voiceId);
  const model = await pickChoice("รุ่นโมเดล (ต้องเป็นรุ่นที่รองรับภาษาไทย):", CHOICES.elevenlabsModels, e.model);
  saveEnvVars({ ELEVENLABS_API_KEY: key, ELEVENLABS_VOICE_ID: voiceId, ELEVENLABS_MODEL: model });
}

async function configureCustom() {
  const cur = apiSettings().customUrl;
  line("  บริการเสียงอื่น — ต้องรับคำขอแบบเดียวกับบริการเสียงในเครื่อง:");
  line("    POST <ที่อยู่>/synthesize  ส่ง { \"text\": \"...\", \"speed\": 1 }  ได้ไฟล์ WAV กลับ");
  line("    GET  <ที่อยู่>/health      ตอบ { \"ok\": true } เมื่อพร้อม");
  let url = await askValue("ที่อยู่ เช่น http://192.168.1.20:8020", cur);
  if (url && !/^https?:\/\//i.test(url)) url = `http://${url}`;
  saveEnvVars({ TTS_CUSTOM_URL: url.replace(/\/+$/, "") });
}

const CONFIGURE = { gemini: configureGemini, azure: configureAzure, elevenlabs: configureElevenLabs, custom: configureCustom };

async function stepApiVoice() {
  for (;;) {
    const s = readSettings();
    const api = apiSettings();
    line();
    line("  เสียงจาก API ภายนอก");
    line("  ! ต้องต่อเน็ตตลอดเวลาใช้งาน ข้อความคำตอบของชลจิจะถูกส่งไปที่ผู้ให้บริการ และอาจมีค่าใช้จ่ายตามแพ็กเกจของผู้ให้บริการ");
    line("    ถ้า API มีปัญหาตอนใช้งาน จอจะใช้เสียง Windows แทนเอง");
    API_PROVIDERS.forEach((p, i) => {
      const miss = missingSettings(p, api);
      const state = miss.length ? "✗ ยังตั้งไม่ครบ" : `✓ ${describeVoice(p, api)}`;
      line(`    ${i + 1}) ${PROVIDERS[p].label}   ${state}${s.ttsVoice === p ? "  ← ใช้อยู่" : ""}`);
    });
    line("    0) กลับ");
    const c = await ask("  เลือก: ");
    if (c === "0" || c === "") return;
    const p = API_PROVIDERS[Number(c) - 1];
    if (!p) {
      line("  ✗ ไม่มีตัวเลือกนี้");
      continue;
    }
    line();
    await CONFIGURE[p]();
    const miss = missingSettings(p, apiSettings());
    if (miss.length) {
      line(`  ✗ ยังขาด ${miss.join(", ")} — ยังไม่เปลี่ยนไปใช้แหล่งนี้`);
      continue;
    }
    line();
    const ok = await playApiSample(p);
    let use = ok;
    if (!ok) {
      const a = await ask("  ทดลองไม่สำเร็จ ยังจะเลือกใช้แหล่งนี้ไหม (y/n) [Enter = n]: ");
      use = /^y/i.test(a);
    }
    if (use) {
      saveSettings({ ttsVoice: p });
      line(`  ✓ ใช้เสียงจาก ${PROVIDERS[p].label} แล้ว (มีผลตอนเปิดระบบครั้งถัดไป)`);
    } else line("  ยังใช้เสียงเดิมอยู่");
  }
}

async function stepVoice() {
  for (;;) {
    const s = readSettings();
    line();
    line("  เสียงพูดของชลจิ");
    line(`    ตอนนี้ใช้   : ${voiceLabel(s.ttsVoice)}`);
    if (API_PROVIDERS.includes(s.ttsVoice)) {
      const api = apiSettings();
      const miss = missingSettings(s.ttsVoice, api);
      line(`    รายละเอียด  : ${miss.length ? `✗ ยังขาด ${miss.join(", ")}` : describeVoice(s.ttsVoice, api)}`);
    }
    line(`    เสียงต้นแบบ : ${hasCustomVoice() ? "เสียงที่ตั้งเอง" : "เสียงตัวอย่างที่มากับโปรแกรม"}`);
    line(`    ความเร็วพูด : ${s.ttsSpeed}`);
    line(`    ความละเอียดเสียง : ${s.ttsNfe} ขั้น (เปลี่ยนที่หน้าแรก เมนู 8)`);
    line(`    ติดตั้งแล้ว  : ${voiceInstalled() ? `✓ (${voiceHome()})` : "✗ ยังไม่ได้ติดตั้ง"}`);
    line("    1) ใช้เสียงชลจิ (โมเดลเสียงในเครื่องประมวลผล)");
    line("    2) ใช้เสียง Windows ในเครื่องแสดงผล");
    line("    3) เปลี่ยนเสียงต้นแบบ (ของเสียงชลจิในเครื่อง)");
    line("    4) กลับไปใช้เสียงตัวอย่าง");
    line("    5) ปรับความเร็วพูด");
    line("    6) ลองฟัง");
    line("    7) ทดสอบความเร็วการสร้างเสียง");
    line("    8) ใช้เสียงจาก API ภายนอก (Gemini / Azure / ElevenLabs / บริการอื่น)");
    line("    0) กลับ");
    const c = await ask("  เลือก: ");
    if (c === "1") {
      if (!voiceInstalled()) {
        const ok = await installVoice();
        if (!ok) continue;
      }
      saveSettings({ ttsVoice: "local", voiceSkip: "" });
      line("  ✓ ใช้เสียงชลจิ — ถ้าบริการเสียงมีปัญหา จอจะใช้เสียง Windows แทนเอง");
    } else if (c === "2") {
      saveSettings({ ttsVoice: "browser", voiceSkip: "1" }); // เลือกเอง — ไม่ต้องถามติดตั้งตอนเปิดระบบอีก
      line("  ✓ ใช้เสียง Windows ในเครื่องแสดงผล");
    } else if (c === "3") await setReferenceVoice();
    else if (c === "4") {
      try {
        for (const f of fs.readdirSync(voiceDir())) if (/^ref\./i.test(f)) fs.rmSync(path.join(voiceDir(), f), { force: true });
      } catch {
        /* ไม่มีโฟลเดอร์ก็ไม่เป็นไร */
      }
      line("  ✓ กลับไปใช้เสียงตัวอย่างแล้ว");
    } else if (c === "5") await stepSpeed();
    else if (c === "6") await listenSample();
    else if (c === "7") await speedTest();
    else if (c === "8") await stepApiVoice();
    else if (c === "0" || c === "") return;
    else line("  ✗ ไม่มีตัวเลือกนี้");
  }
}

// =====================================================================
// เกมตอบคำถาม (ค่าอยู่ใน data/settings.json ไฟล์เดียวกับที่แผงผู้ควบคุมแก้)
// =====================================================================
const settingsFile = () => path.join(dataDir(), "settings.json");

function readJsonSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
  } catch {
    return {};
  }
}

function readQuizSettings(from = readJsonSettings()) {
  const out = { ...QUIZ_DEFAULTS };
  for (const k of Object.keys(QUIZ_DEFAULTS)) if (from[k] !== undefined) out[k] = from[k];
  return out;
}

function quizSummary(q) {
  return q.quizEnabled ? `เปิด · ${describeRules(q)}` : "ปิด";
}

async function askInt(label, def, min, max) {
  for (;;) {
    const a = await ask(`  ${label} [Enter = ${def}]: `);
    if (!a) return def;
    const n = Number(a);
    if (Number.isInteger(n) && n >= min && n <= max) return n;
    line(`  ✗ ต้องเป็นจำนวนเต็ม ${min}–${max}`);
  }
}

/** ถามกติกาเกม คืนค่าที่จะบันทึก */
async function askQuizRules(cur) {
  line(`  เกมตอบคำถาม: ${quizSummary(cur)}`);
  line("  (เริ่มเกมเมื่อมีคนพูดขอเล่น เช่น \"เล่นเกม\" — ชลจิตั้งคำถามเองจากไฟล์ความรู้ใน data/knowledge)");
  const en = await ask(`  เปิดให้เล่นเกมไหม (y/n) [Enter = ${cur.quizEnabled ? "y" : "n"}]: `);
  const enabled = en ? /^y/i.test(en) : cur.quizEnabled;
  if (!enabled) return { quizEnabled: false };
  const r = quizRules(cur);
  const total = await askInt(`ถามกี่ข้อต่อรอบ (1–${QUIZ_LIMITS.questionsMax})`, r.total, 1, QUIZ_LIMITS.questionsMax);
  const need = await askInt(`ตอบถูกกี่ข้อจึงได้รางวัล (1–${total})`, Math.min(r.need, total), 1, total);
  return { quizEnabled: true, quizQuestions: total, quizWinAt: need };
}

/** เมนูเกม (ตอนระบบยังไม่เปิด) — เขียนลง data/settings.json */
async function stepQuiz() {
  const patch = await askQuizRules(readQuizSettings());
  const all = { ...readJsonSettings(), ...patch };
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(all, null, 2), "utf8");
  line(`  ✓ บันทึกแล้ว — เกมตอบคำถาม: ${quizSummary(readQuizSettings(all))}`);
}

/** ปรับกติกาเกมระหว่างระบบทำงาน — ส่งให้เซิร์ฟเวอร์ที่เปิดอยู่ มีผลทันที (เกมรอบใหม่) */
async function adjustQuizLive(s) {
  const base = `http://127.0.0.1:${s.port}/api/settings`;
  const headers = { "X-Operator-Pin": s.pin, "Content-Type": "application/json" };
  let cur;
  try {
    const r = await fetch(base, { headers, signal: AbortSignal.timeout(3000) });
    if (!r.ok) throw new Error(`รหัส ${r.status}`);
    cur = readQuizSettings(await r.json());
  } catch (e) {
    line(`  ✗ ติดต่อระบบที่เปิดอยู่ไม่ได้ (${e.message})`);
    return;
  }
  line();
  const patch = await askQuizRules(cur);
  try {
    const r = await fetch(base, { method: "PUT", headers, body: JSON.stringify(patch), signal: AbortSignal.timeout(3000) });
    if (!r.ok) throw new Error(`รหัส ${r.status}`);
    line(`  ✓ ใช้กติกาใหม่แล้ว (เริ่มใช้ตั้งแต่เกมรอบถัดไป) — ${quizSummary(readQuizSettings(await r.json()))}`);
  } catch (e) {
    line(`  ✗ บันทึกไม่สำเร็จ (${e.message})`);
  }
  line();
}

// =====================================================================
// เครือข่าย
// =====================================================================
export function lanAddresses() {
  const out = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== "IPv4" || a.internal) continue;
      if (a.address.startsWith("169.254.")) continue; // ยังไม่ได้ IP จริง
      // ข้ามการ์ดเสมือน/VPN ที่เครื่องแสดงผลในวงแลนเข้าไม่ถึง
      if (/vEthernet|VirtualBox|VMware|WSL|Hyper-V|Loopback|Radmin|Hamachi|ZeroTier|Tailscale|WireGuard|OpenVPN|TAP-/i.test(name)) continue;
      if (a.address.startsWith("192.168.56.")) continue; // VirtualBox host-only (ค่าเริ่มต้น)
      out.push({ name, address: a.address });
    }
  }
  return out;
}

function portInUse(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(true));
    srv.once("listening", () => srv.close(() => resolve(false)));
    srv.listen(port, "0.0.0.0");
  });
}

// =====================================================================
// หน้าจอ
// =====================================================================
const RULE = "  " + "=".repeat(64);
function banner(lines) {
  line(RULE);
  for (const l of lines) line("   " + l);
  line(RULE);
}

function voiceLabel(key) {
  return PROVIDERS[providerKey(key)].label;
}

/** ข้อความเตือนต่อท้ายบรรทัดเสียงพูดในหน้าสรุป */
function voiceWarning(key) {
  if (key === "local") return voiceInstalled() ? "" : "  ✗ ยังไม่ได้ติดตั้ง (เมนู 6)";
  if (API_PROVIDERS.includes(key) && missingSettings(key, apiSettings()).length) return "  ✗ ยังตั้งไม่ครบ (เมนู 5 → 8)";
  return "";
}

async function showSummary() {
  const s = readSettings();
  const r = await probeLm(s.lmUrl, 2500);
  const lmState = r.ok ? "✓ เชื่อมได้" : "✗ ยังเชื่อมไม่ได้";
  line();
  banner(["ชลจิ — เครื่องประมวลผล"]);
  line("  ค่าปัจจุบัน");
  line(`    LM Studio      : ${shortLm(s.lmUrl)}   ${lmState}`);
  line(`    โมเดลแชต       : ${s.chatModel || "(ยังไม่ได้เลือก)"}`);
  line(`    โมเดลค้นข้อมูล : ${s.embedModel || "(ไม่ใช้ — ค้นด้วยคำ)"}`);
  line(`    รหัสผู้ควบคุม  : ${s.pin === DEFAULT_PIN ? "✗ ยังเป็นค่าตัวอย่าง 1234 (ควรเปลี่ยน — เมนู 3)" : "ตั้งแล้ว"}`);
  line(`    พอร์ต          : ${s.port}`);
  line(`    เสียงพูด       : ${voiceLabel(s.ttsVoice)}${voiceWarning(s.ttsVoice)}`);
  if (s.ttsVoice === "local") line(`    ความละเอียดเสียง: ${s.ttsNfe} ขั้น`);
  line(`    เกมตอบคำถาม    : ${quizSummary(readQuizSettings())}`);
  line();
  line("  [Enter] เปิดระบบ");
  line("    1) เปลี่ยนที่อยู่ LM Studio");
  line("    2) เลือกโมเดลใหม่");
  line("    3) เปลี่ยนรหัสผู้ควบคุม");
  line("    4) เปลี่ยนพอร์ต");
  line("    5) เสียงพูด");
  line("    6) ติดตั้งใหม่ / ซ่อมการติดตั้ง");
  line("    7) เกมตอบคำถาม (จำนวนข้อ / ตอบถูกกี่ข้อได้รางวัล)");
  line("    8) ความละเอียดเสียงชลจิ (16 ขั้น = เร็ว / 32 ขั้น = ชัด)");
  line("    0) ออก");
}

// =====================================================================
// เปิดเซิร์ฟเวอร์ — คืนค่าเมื่อหยุด (ผู้ใช้สั่งหยุด หรือเซิร์ฟเวอร์ล้ม)
// =====================================================================
async function runServer() {
  const s = readSettings();
  if (await portInUse(s.port)) {
    line(`  ✗ พอร์ต ${s.port} ถูกใช้อยู่ — อาจเปิดระบบค้างไว้อีกหน้าต่างหนึ่ง ปิดหน้าต่างนั้นก่อน หรือเปลี่ยนพอร์ต (เมนู 4)`);
    return;
  }

  const ips = lanAddresses();
  line();
  banner([
    "ให้เครื่องแสดงผลใส่ IP นี้ (ในหน้าต่าง เปิดจอ.bat):",
    "",
    ...(ips.length
      ? ips.map((ip) => `      ${ip.address}${s.port === 8080 ? "" : ":" + s.port}   (${ip.name})`)
      : ["      (ไม่พบสายแลน/Wi-Fi — ต่อเครือข่ายก่อน)"]),
    "",
    `หน้าควบคุม:          ดับเบิลคลิก เปิดหน้าควบคุม.bat  (หรือ http://localhost:${s.port}/operator)`,
    `แก้สคริปต์/ความรู้:  http://localhost:${s.port}/editor`,
  ]);
  line("  ถ้า Windows เด้งถามเรื่อง Firewall ให้ติ๊กทั้ง Private และ Public แล้วกด Allow");
  line("  พิมพ์ m แล้วกด Enter (หรือกด Ctrl+C) = หยุดระบบ กลับไปหน้าตั้งค่า");
  line(`  พิมพ์ g แล้วกด Enter = ปรับกติกาเกมตอบคำถาม (ตอนนี้: ${quizSummary(readQuizSettings())}) มีผลทันทีไม่ต้องปิดระบบ`);
  line("  ปิดหน้าต่างนี้ = ปิดระบบ");
  line();

  // บริการเสียง: เปิดคู่กับเซิร์ฟเวอร์ (ยังไม่ได้ติดตั้ง = ใช้เสียง Windows ไปก่อน)
  let voiceMode = s.ttsVoice;
  let voiceChild = null;
  if (voiceMode === "local") {
    if (voiceInstalled()) {
      voiceChild = startVoiceService();
      line("  เปิดบริการเสียงแล้ว — ระหว่างโหลดโมเดลเสียง จอจะใช้เสียง Windows ไปก่อน");
    } else {
      voiceMode = "browser";
      line("  ! ยังไม่ได้ติดตั้งเสียงชลจิ — รอบนี้ใช้เสียง Windows (ติดตั้งได้ด้วย ติดตั้งเสียง.bat หรือเมนู 6)");
    }
    line();
  } else if (API_PROVIDERS.includes(voiceMode)) {
    const miss = missingSettings(voiceMode, apiSettings());
    if (miss.length) {
      line(`  ! ${voiceLabel(voiceMode)} ยังขาด ${miss.join(", ")} — รอบนี้ใช้เสียง Windows (ตั้งได้ที่เมนู 5 → 8)`);
      voiceMode = "browser";
    } else line(`  ใช้เสียงจาก ${voiceLabel(voiceMode)} — ถ้า API มีปัญหา จอจะใช้เสียง Windows แทนเอง`);
    line();
  }

  // ส่งค่าผ่าน env ตรง ๆ ด้วย (config.js ให้ env ชนะค่าใน .env) — ให้ตรงกับที่เพิ่งตั้งแน่นอน
  const child = spawn(process.execPath, ["src/index.js"], {
    cwd: SERVER_DIR,
    stdio: ["ignore", "inherit", "inherit"],
    env: {
      ...process.env,
      PORT: String(s.port),
      LLM_BASE_URL: s.lmUrl,
      LLM_CHAT_MODEL: s.chatModel,
      LLM_EMBED_MODEL: s.embedModel,
      OPERATOR_PIN: s.pin,
      TTS_VOICE: voiceMode,
      TTS_SPEED: String(s.ttsSpeed),
      TTS_NFE: String(s.ttsNfe),
      TTS_URL: `http://127.0.0.1:${TTS_PORT}`,
      DATA_DIR: dataDir(),
    },
  });

  await new Promise((resolve) => {
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      line("\n  กำลังหยุดระบบ...");
      child.kill();
      if (voiceChild) voiceChild.kill();
    };
    let adjusting = false; // กำลังถามกติกาเกมอยู่ — บรรทัดที่พิมพ์เป็นคำตอบ ไม่ใช่คำสั่ง
    const onLine = (l) => {
      if (adjusting) return;
      const cmd = l.trim().toLowerCase();
      if (cmd === "m") stop();
      else if (cmd === "g") {
        adjusting = true;
        adjustQuizLive(s).finally(() => (adjusting = false));
      }
    };
    rl.on("line", onLine);
    rl.on("SIGINT", stop);
    child.on("exit", (code) => {
      if (voiceChild) voiceChild.kill();
      rl.off("line", onLine);
      rl.off("SIGINT", stop);
      if (!stopping) line(`\n  ✗ ระบบหยุดเอง (รหัส ${code ?? "-"}) — ดูข้อความด้านบนว่าเกิดอะไรขึ้น`);
      else line("  หยุดระบบแล้ว");
      resolve();
    });
  });
}

// =====================================================================
// ลำดับหลัก
// =====================================================================
// ค่าเสียงมาตรฐานของชลจิ — ทุกเครื่องที่เปิด ติดตั้งเสียง.bat จะได้ค่านี้เหมือนกัน
const VOICE_STANDARD = { ttsVoice: "local", ttsSpeed: 1, ttsNfe: 32, voiceSkip: "" };

/** เก็บเสียงต้นแบบที่ตั้งเองไว้ในโฟลเดอร์ย่อย (ไม่ลบ) เพื่อกลับไปใช้เสียงมาตรฐาน — คืนโฟลเดอร์ที่เก็บ หรือ "" */
function shelveCustomVoice() {
  if (!hasCustomVoice()) return "";
  const dest = path.join(voiceDir(), `เก็บไว้-${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}`);
  fs.mkdirSync(dest, { recursive: true });
  for (const f of fs.readdirSync(voiceDir())) if (/^ref\./i.test(f)) fs.renameSync(path.join(voiceDir(), f), path.join(dest, f));
  return dest;
}

/** สร้างเสียงจริง เปิดให้ฟัง แล้วบอกเวลา — คืน "good" | "ok" | "slow" หรือ "" ถ้าสร้างไม่ได้ */
async function proveVoice() {
  let level = "";
  await withVoiceService("ลองเสียง", async () => {
    const h = await voiceHealth();
    if (h?.device && h.device !== "cuda") line("  ! เสียงทำงานบนซีพียู ไม่ได้ใช้การ์ดจอ — จะช้ามาก ตรวจไดรเวอร์การ์ดจอ NVIDIA");
    try {
      const speed = readSettings().ttsSpeed;
      line("  กำลังสร้างเสียงจริง...");
      await synthOnce("ทดสอบ", speed); // อุ่นเครื่อง
      const { wav, ms } = await synthOnce(SAMPLE_TEXT, speed);
      line(`  ✓ สร้างเสียงได้: ใช้ ${(ms / 1000).toFixed(1)} วินาที ได้เสียงยาว ${wavSeconds(wav).toFixed(1)} วินาที`);
      const v = speedVerdict(ms / 1000);
      level = v.level;
      line(`  ${v.text}`);
      if (v.level !== "good") line("    เลือกแบบเร็ว (16 ขั้น) ได้ที่ เปิดระบบ.bat → เมนู 8");
      const file = path.join(os.tmpdir(), `nongbot-voice-sample-${process.pid}.wav`);
      fs.writeFileSync(file, wav);
      line("  ▶ กำลังเล่นออกลำโพง...");
      await playFile(file);
      fs.rmSync(file, { force: true });
    } catch (e) {
      if (!level) line(`  ✗ สร้างเสียงไม่สำเร็จ (${e.message}) — ดูข้อความด้านบน`);
    }
  });
  return level;
}

/** ติดตั้งเสียง.bat: ติดตั้งชุดเสียง → ตั้งค่ามาตรฐาน → ลองเสียง (ไม่แตะรหัสผู้ควบคุมและค่า LM Studio) */
async function installVoiceMain() {
  rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let level = "";
  if (await portInUse(TTS_PORT)) {
    line("  ✗ ชลจิเปิดอยู่ — ปิดหน้าต่าง เปิดระบบ.bat ก่อน แล้วเปิดไฟล์นี้ใหม่");
  } else if (await installAll({ title: "ชลจิ — ติดตั้งชุดเสียง" })) {
    const shelved = shelveCustomVoice();
    saveSettings(VOICE_STANDARD);
    line(`  ✓ ตั้งค่าเสียงมาตรฐานแล้ว: เสียงชลจิ ความเร็ว ${VOICE_STANDARD.ttsSpeed} ความละเอียด ${VOICE_STANDARD.ttsNfe}`);
    if (shelved) line(`    (เสียงต้นแบบที่เคยตั้งเองเก็บไว้ที่ ${shelved})`);
    line();
    level = await proveVoice();
  }
  line();
  if (!level) line("  ✗ เสียงยังไม่พร้อม — แก้ตามข้อความด้านบน แล้วเปิด ติดตั้งเสียง.bat ใหม่");
  else {
    if (level === "slow") line("  ✓ ติดตั้งครบและสร้างเสียงได้ แต่การ์ดจอเครื่องนี้ช้า คำตอบสดส่วนใหญ่จอจะพูดด้วยเสียง Windows");
    else line("  ✓ เสียงพร้อมใช้");
    line("    ปิดหน้าต่างนี้ แล้วเปิด เปิดระบบ.bat ได้เลย");
  }
  await ask("  กด Enter เพื่อปิดหน้าต่าง: ");
  rl.close();
}

/** ก่อนเปิดระบบ: ยังไม่มีชุดเสียง = ถามก่อน (ไม่ใช้เสียง Windows ไปเงียบ ๆ) */
async function offerVoiceInstall() {
  const s = readSettings();
  if (s.voiceSkip || allInstalled() || API_PROVIDERS.includes(s.ttsVoice)) return;
  line("  ! เครื่องนี้ยังไม่มีชุดเสียงชลจิ (หรือเป็นรุ่นเก่า) — ถ้าไม่ติดตั้ง จอจะพูดด้วยเสียง Windows");
  line("    1) ติดตั้งตอนนี้ (ดาวน์โหลดราว 5 GB)");
  line("    2) รอบนี้ใช้เสียง Windows ไปก่อน");
  line("    3) ใช้เสียง Windows ตลอด ไม่ต้องถามอีก");
  for (;;) {
    const c = await ask("  เลือก 1–3: ");
    if (c === "1") {
      if (await installAll()) saveSettings({ ttsVoice: "local", voiceSkip: "" });
      return;
    }
    if (c === "2") return;
    if (c === "3") return saveSettings({ ttsVoice: "browser", voiceSkip: "1" });
    line("  ✗ พิมพ์ 1, 2 หรือ 3");
  }
}

async function firstRunWizard() {
  // ติดตั้งก่อน (ปล่อยไว้ได้ยาว ๆ) แล้วค่อยตั้งค่าที่ต้องตอบเอง
  if (!allInstalled()) {
    const installed = await installAll();
    saveSettings({ ttsVoice: installed ? "local" : "browser" });
  } else saveSettings({ ttsVoice: "local" });
  line();
  banner(["ชลจิ — ตั้งค่าครั้งแรก (3 ขั้น)"]);
  line("  ต้องมี LM Studio ในเครื่องนี้: ลงจาก https://lmstudio.ai → โหลดโมเดลแชต (เช่น Qwen3.5 4B)");
  line("  → แท็บ Developer → เปิด Start Server (พอร์ต 1234)");
  line();
  line("  ขั้นที่ 1/3: เชื่อม LM Studio");
  await stepLmUrl();
  line();
  line("  ขั้นที่ 2/3: เลือกโมเดล");
  const ok = await stepModels();
  if (!ok) line("  (ข้ามไปก่อนได้ — เลือกทีหลังที่เมนู 2)");
  line();
  line("  ขั้นที่ 3/3: ตั้งรหัสผู้ควบคุม");
  await stepPin({ allowSkip: false });
  saveSettings({ setupDone: true });
  line();
  line("  ✓ ตั้งค่าเสร็จแล้ว ครั้งต่อไปเปิดไฟล์นี้แล้วกด Enter ได้เลย");
}

async function main() {
  rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.on("SIGINT", () => {}); // Ctrl+C ที่หน้าเมนูไม่ปิดหน้าต่างทันที (ใช้ 0 เพื่อออก)

  if (!readSettings().setupDone) {
    await firstRunWizard();
    await runServer();
  }

  for (;;) {
    await showSummary();
    const c = (await ask("  เลือก: ")).toLowerCase();
    line();
    if (c === "") {
      await offerVoiceInstall();
      await runServer();
    }
    else if (c === "1") await stepLmUrl();
    else if (c === "2") await stepModels();
    else if (c === "3") await stepPin({ allowSkip: true });
    else if (c === "4") await stepPort();
    else if (c === "5") await stepVoice();
    else if (c === "7") await stepQuiz();
    else if (c === "8") await stepNfe();
    else if (c === "6") {
      if (await installAll({ repair: true })) saveSettings({ ttsVoice: "local" });
    } else if (c === "0" || c === "q") break;
    else line("  ✗ ไม่มีตัวเลือกนี้");
  }
  rl.close();
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  (INSTALL_VOICE_MODE ? installVoiceMain() : main()).catch((err) => {
    // ปิดหน้าต่าง/สตรีมจบ (เช่นกด Ctrl+Z) — จบเงียบ ๆ
    if (err?.code === "ABORT_ERR" || /closed/i.test(err?.message || "")) return;
    console.error("  เกิดข้อผิดพลาด:", err?.message || err);
    process.exitCode = 1;
  });
}
