// เปิดระบบฝั่ง "เครื่องประมวลผล" (เรียกจาก เปิดระบบ.bat) — จุดเดียวที่ตั้งค่าทุกอย่าง ผู้ใช้ไม่ต้องเปิดไฟล์
// ครั้งแรก: พาตั้งค่าทีละขั้น (LM Studio → โมเดล → รหัสผู้ควบคุม) แล้วเปิดระบบ
// ครั้งต่อไป: หน้าสรุปค่า + เมนู [Enter = เปิดระบบ]
// ระหว่างระบบทำงาน: พิมพ์ m แล้ว Enter (หรือกด Ctrl+C) = หยุดระบบแล้วกลับเมนู
// ค่าทั้งหมดเก็บใน .env ให้อัตโนมัติ — ใช้แค่โมดูลในตัวของ Node ไม่ต้องติดตั้งอะไรเพิ่ม
import fs from "node:fs";
import os from "node:os";
import net from "node:net";
import path from "node:path";
import readline from "node:readline/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENV_PATH = path.join(ROOT, ".env");
const ENV_EXAMPLE = path.join(ROOT, ".env.example");
const SERVER_DIR = path.join(ROOT, "server");
const DEFAULT_LM = "http://localhost:1234/v1";
const DEFAULT_PIN = "1234";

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
  if (re.test(text)) return text.replace(re, `${key}=${value}`);
  return text.replace(/\s*$/, "\n") + `${key}=${value}\n`;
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
    ttsVoice: getEnv(t, "TTS_VOICE") === "browser" ? "browser" : "local",
    ttsSpeed: Math.min(1.5, Math.max(0.5, Number(getEnv(t, "TTS_SPEED")) || 1)),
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
    ttsHome: "TTS_HOME",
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
      if (r.ids.length === 0) line("  ! แต่ยังไม่มีโมเดลใน LM Studio — โหลดโมเดลก่อน น้องบอทถึงจะคิดคำตอบได้");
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
const TORCH_INDEX = "https://download.pytorch.org/whl/cu124";
const TORCH_PKGS = ["torch==2.4.0+cu124", "torchaudio==2.4.0+cu124"];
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

/** ให้เลือกไดรฟ์ที่จะติดตั้งเสียง — คืนโฟลเดอร์ (เช่น D:\nongbot) หรือ null */
async function chooseVoiceHome() {
  const drives = listDrives();
  if (drives.length === 0) return path.join(os.homedir(), "nongbot");
  const enough = drives.filter((d) => d.freeGb >= VOICE_NEED_GB);
  if (enough.length === 0) {
    line(`  ✗ ไม่มีไดรฟ์ไหนว่างพอ (ต้องการราว ${VOICE_NEED_GB} GB)`);
    drives.forEach((d) => line(`    ${d.letter}:  ว่าง ${d.freeGb.toFixed(1)} GB`));
    return null;
  }
  const best = enough.reduce((a, b) => (b.freeGb > a.freeGb ? b : a));
  line(`  เลือกไดรฟ์ที่จะติดตั้งเสียง (ต้องการที่ว่างราว ${VOICE_NEED_GB} GB):`);
  drives.forEach((d, i) =>
    line(`    ${i + 1}) ${d.letter}:  ว่าง ${d.freeGb.toFixed(1)} GB${d.freeGb < VOICE_NEED_GB ? "  ✗ ไม่พอ" : ""}`)
  );
  const def = drives.indexOf(best) + 1;
  for (;;) {
    const a = await ask(`  พิมพ์เลข แล้วกด Enter [${def}]: `);
    const n = a ? Number(a) : def;
    const d = drives[n - 1];
    if (!Number.isInteger(n) || !d) {
      line("  ✗ ไม่มีเลขนี้ในรายการ");
      continue;
    }
    if (d.freeGb < VOICE_NEED_GB) {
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
    return fs.readFileSync(REQUIREMENTS, "utf8").trim() + "|" + TORCH_PKGS.join(",");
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
    const child = spawn(cmd, args, { stdio: opts.quiet ? "ignore" : "inherit", ...opts });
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

/** หา Python 3.10–3.12 ในเครื่อง (PyTorch รุ่นที่ใช้ยังไม่รองรับ 3.13) */
async function findPython() {
  const candidates = [
    ["py", ["-3.12"]],
    ["py", ["-3.11"]],
    ["py", ["-3.10"]],
    ["python", []],
  ];
  for (const [cmd, pre] of candidates) {
    const v = await capture(cmd, [...pre, "-c", "import sys;print('%d.%d' % sys.version_info[:2])"]);
    if (["3.10", "3.11", "3.12"].includes(v)) return { cmd, pre, version: v };
  }
  return null;
}

/** ติดตั้งบริการเสียง (ครั้งแรกครั้งเดียว) — คืน true เมื่อพร้อมใช้ */
async function installVoice() {
  line("  ติดตั้งเสียงน้องบอท: ดาวน์โหลดราว 3–4 GB ใช้เวลาตามความเร็วเน็ต (ทำครั้งเดียว)");
  const py = await findPython();
  if (!py) {
    line("  ✗ ไม่พบ Python รุ่น 3.10–3.12 ในเครื่องนี้");
    line("    ติดตั้ง Python 3.12 จาก https://www.python.org/downloads/ (ติ๊ก Add python.exe to PATH)");
    line("    แล้วกลับมาเลือกเมนู 5 อีกครั้ง — ระหว่างนี้ใช้เสียง Windows ไปก่อน");
    return false;
  }
  line(`  พบ Python ${py.version}`);
  if (!voiceHome() || !fs.existsSync(venvPy())) {
    const home = await chooseVoiceHome();
    if (!home) return false;
    saveSettings({ ttsHome: home });
  }
  const home = voiceHome();
  fs.mkdirSync(path.join(home, "tmp"), { recursive: true });
  // ไฟล์ชั่วคราวระหว่างติดตั้งไปไว้ไดรฟ์เดียวกับที่ติดตั้ง (ไม่ใช่ไดรฟ์ C:)
  const pipEnv = { env: { ...process.env, TMP: path.join(home, "tmp"), TEMP: path.join(home, "tmp") } };
  line(`  ติดตั้งที่ ${home}`);
  if (!fs.existsSync(venvPy())) {
    line("  [1/4] สร้างพื้นที่ติดตั้ง...");
    if (!(await runCmd(py.cmd, [...py.pre, "-m", "venv", venvDir()]))) {
      line("  ✗ สร้างพื้นที่ติดตั้งไม่สำเร็จ");
      return false;
    }
  }
  line("  [2/4] อัปเดตตัวติดตั้ง...");
  await runCmd(venvPy(), ["-m", "pip", "install", "--no-cache-dir", "--upgrade", "pip", "-q"], pipEnv);
  line("  [3/4] ติดตั้ง PyTorch สำหรับการ์ดจอ (ไฟล์ใหญ่ราว 2.5 GB)...");
  if (!(await runCmd(venvPy(), ["-m", "pip", "install", ...PIP_NET, ...TORCH_PKGS, "--extra-index-url", TORCH_INDEX], pipEnv))) {
    line("  ✗ ติดตั้ง PyTorch ไม่สำเร็จ — ตรวจอินเทอร์เน็ตแล้วลองใหม่ที่เมนู 5");
    return false;
  }
  line("  [4/4] ติดตั้งโมเดลเสียงไทย...");
  if (!(await runCmd(venvPy(), ["-m", "pip", "install", ...PIP_NET, "-r", REQUIREMENTS, "--extra-index-url", TORCH_INDEX], pipEnv))) {
    line("  ✗ ติดตั้งโมเดลเสียงไม่สำเร็จ — ตรวจอินเทอร์เน็ตแล้วลองใหม่ที่เมนู 5");
    return false;
  }
  fs.writeFileSync(readyMark(), requirementsStamp(), "utf8");
  line("  ✓ ติดตั้งเสียงน้องบอทเสร็จแล้ว (ตอนเปิดระบบครั้งแรกจะดาวน์โหลดตัวโมเดลอีกราว 1.4 GB)");
  return true;
}

/** เปิดบริการเสียง คืน child process */
function startVoiceService() {
  const home = voiceHome();
  return spawn(venvPy(), [path.join(SERVICE_DIR, "app.py")], {
    cwd: SERVICE_DIR,
    stdio: ["ignore", "inherit", "inherit"],
    env: {
      ...process.env,
      DATA_DIR: dataDir(),
      TTS_PORT: String(TTS_PORT),
      HF_HOME: path.join(home, "hf-cache"), // ตัวโมเดลดาวน์โหลดไปไว้ไดรฟ์ที่ติดตั้ง
      TMP: path.join(home, "tmp"),
      TEMP: path.join(home, "tmp"),
      PYTHONUTF8: "1",
      PYTHONIOENCODING: "utf-8",
      TRANSFORMERS_VERBOSITY: "error",
      HF_HUB_VERBOSITY: "error",
      PYTHONWARNINGS: "ignore",
    },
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

const SAMPLE_TEXT = "สวัสดีครับ น้องบอทยินดีต้อนรับทุกคนนะครับ มีอะไรให้ช่วยถามได้เลยครับ";

async function listenSample() {
  if (!voiceInstalled()) {
    line("  ✗ ยังไม่ได้ติดตั้งเสียงน้องบอท (เลือกข้อ 1 ก่อน)");
    return;
  }
  const s = readSettings();
  let child = null;
  if (!(await voiceHealth())?.ok) {
    line("  เปิดบริการเสียงชั่วคราวเพื่อลองฟัง (โหลดโมเดลอาจใช้เวลาสักครู่)...");
    child = startVoiceService();
    if (!(await waitVoiceReady(child))) {
      line("  ✗ เปิดบริการเสียงไม่สำเร็จ — ดูข้อความด้านบน");
      child.kill();
      return;
    }
  }
  try {
    line("  กำลังสร้างเสียงตัวอย่าง...");
    const r = await fetch(`http://127.0.0.1:${TTS_PORT}/synthesize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: SAMPLE_TEXT, speed: s.ttsSpeed }),
      signal: AbortSignal.timeout(120000),
    });
    if (!r.ok) throw new Error(String(r.status));
    const file = path.join(os.tmpdir(), `nongbot-voice-sample-${process.pid}.wav`);
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    line("  ▶ กำลังเล่น...");
    await playFile(file);
    fs.rmSync(file, { force: true });
  } catch {
    line("  ✗ สร้างเสียงไม่สำเร็จ — ดูข้อความด้านบน");
  } finally {
    if (child) child.kill();
  }
}

async function setReferenceVoice() {
  line("  เสียงต้นแบบ = คลิปเสียงพูดชัด ๆ ยาว 2–8 วินาที ไม่มีเสียงรบกวน (เสียงน้องบอทจะออกมาคล้ายคลิปนี้)");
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

async function stepVoice() {
  for (;;) {
    const s = readSettings();
    line();
    line("  เสียงพูดของน้องบอท");
    line(`    ตอนนี้ใช้   : ${voiceLabel(s.ttsVoice)}`);
    line(`    เสียงต้นแบบ : ${hasCustomVoice() ? "เสียงที่ตั้งเอง" : "เสียงตัวอย่างที่มากับโปรแกรม"}`);
    line(`    ความเร็วพูด : ${s.ttsSpeed}`);
    line(`    ติดตั้งแล้ว  : ${voiceInstalled() ? `✓ (${voiceHome()})` : "✗ ยังไม่ได้ติดตั้ง"}`);
    line("    1) ใช้เสียงน้องบอท (โมเดลเสียงในเครื่องประมวลผล)");
    line("    2) ใช้เสียง Windows ในเครื่องแสดงผล");
    line("    3) เปลี่ยนเสียงต้นแบบ");
    line("    4) กลับไปใช้เสียงตัวอย่าง");
    line("    5) ปรับความเร็วพูด");
    line("    6) ลองฟัง");
    line("    0) กลับ");
    const c = await ask("  เลือก: ");
    if (c === "1") {
      if (!voiceInstalled()) {
        const ok = await installVoice();
        if (!ok) continue;
      }
      saveSettings({ ttsVoice: "local" });
      line("  ✓ ใช้เสียงน้องบอท — ถ้าบริการเสียงมีปัญหา จอจะใช้เสียง Windows แทนเอง");
    } else if (c === "2") {
      saveSettings({ ttsVoice: "browser" });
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
    else if (c === "0" || c === "") return;
    else line("  ✗ ไม่มีตัวเลือกนี้");
  }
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
  return key === "browser" ? "เสียง Windows ในเครื่องแสดงผล" : "เสียงน้องบอท (โมเดลในเครื่อง)";
}

async function showSummary() {
  const s = readSettings();
  const r = await probeLm(s.lmUrl, 2500);
  const lmState = r.ok ? "✓ เชื่อมได้" : "✗ ยังเชื่อมไม่ได้";
  line();
  banner(["น้องบอท — เครื่องประมวลผล"]);
  line("  ค่าปัจจุบัน");
  line(`    LM Studio      : ${shortLm(s.lmUrl)}   ${lmState}`);
  line(`    โมเดลแชต       : ${s.chatModel || "(ยังไม่ได้เลือก)"}`);
  line(`    โมเดลค้นข้อมูล : ${s.embedModel || "(ไม่ใช้ — ค้นด้วยคำ)"}`);
  line(`    รหัสผู้ควบคุม  : ${s.pin === DEFAULT_PIN ? "✗ ยังเป็นค่าตัวอย่าง 1234 (ควรเปลี่ยน — เมนู 3)" : "ตั้งแล้ว"}`);
  line(`    พอร์ต          : ${s.port}`);
  line(`    เสียงพูด       : ${voiceLabel(s.ttsVoice)}${s.ttsVoice !== "browser" && !voiceInstalled() ? "  ✗ ยังไม่ได้ติดตั้ง (เมนู 5)" : ""}`);
  line();
  line("  [Enter] เปิดระบบ");
  line("    1) เปลี่ยนที่อยู่ LM Studio");
  line("    2) เลือกโมเดลใหม่");
  line("    3) เปลี่ยนรหัสผู้ควบคุม");
  line("    4) เปลี่ยนพอร์ต");
  line("    5) เสียงพูด");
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
    `แผงผู้ควบคุม:        http://localhost:${s.port}/operator`,
    `แก้สคริปต์/ความรู้:  http://localhost:${s.port}/editor`,
  ]);
  line("  ถ้า Windows เด้งถามเรื่อง Firewall ให้ติ๊กทั้ง Private และ Public แล้วกด Allow");
  line("  พิมพ์ m แล้วกด Enter (หรือกด Ctrl+C) = หยุดระบบ กลับไปหน้าตั้งค่า");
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
      line("  ! ยังไม่ได้ติดตั้งเสียงน้องบอท — รอบนี้ใช้เสียง Windows (ติดตั้งได้ที่เมนู 5)");
    }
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
    const onLine = (l) => {
      if (l.trim().toLowerCase() === "m") stop();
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
async function firstRunWizard() {
  line();
  banner(["น้องบอท — ตั้งค่าครั้งแรก (4 ขั้น)"]);
  line();
  line("  ขั้นที่ 1/4: เชื่อม LM Studio");
  await stepLmUrl();
  line();
  line("  ขั้นที่ 2/4: เลือกโมเดล");
  const ok = await stepModels();
  if (!ok) line("  (ข้ามไปก่อนได้ — เลือกทีหลังที่เมนู 2)");
  line();
  line("  ขั้นที่ 3/4: ตั้งรหัสผู้ควบคุม");
  await stepPin({ allowSkip: false });
  line();
  line("  ขั้นที่ 4/4: เสียงพูด");
  if (voiceInstalled()) {
    line("  ✓ ติดตั้งเสียงน้องบอทไว้แล้ว");
    saveSettings({ ttsVoice: "local" });
  } else {
    const a = await ask("  ติดตั้งเสียงน้องบอทตอนนี้ไหม? ดาวน์โหลดราว 3–4 GB (Enter = ติดตั้ง, n = ใช้เสียง Windows ไปก่อน): ");
    const installed = a.toLowerCase() !== "n" && (await installVoice());
    saveSettings({ ttsVoice: installed ? "local" : "browser" });
    if (!installed) line("  ใช้เสียง Windows ไปก่อน — ติดตั้งทีหลังได้ที่เมนู 5");
  }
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
    if (c === "") await runServer();
    else if (c === "1") await stepLmUrl();
    else if (c === "2") await stepModels();
    else if (c === "3") await stepPin({ allowSkip: true });
    else if (c === "4") await stepPort();
    else if (c === "5") await stepVoice();
    else if (c === "0" || c === "q") break;
    else line("  ✗ ไม่มีตัวเลือกนี้");
  }
  rl.close();
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    // ปิดหน้าต่าง/สตรีมจบ (เช่นกด Ctrl+Z) — จบเงียบ ๆ
    if (err?.code === "ABORT_ERR" || /closed/i.test(err?.message || "")) return;
    console.error("  เกิดข้อผิดพลาด:", err?.message || err);
    process.exitCode = 1;
  });
}
