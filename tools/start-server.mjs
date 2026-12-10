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
  line();
  line("  [Enter] เปิดระบบ");
  line("    1) เปลี่ยนที่อยู่ LM Studio");
  line("    2) เลือกโมเดลใหม่");
  line("    3) เปลี่ยนรหัสผู้ควบคุม");
  line("    4) เปลี่ยนพอร์ต");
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
    },
  });

  await new Promise((resolve) => {
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      line("\n  กำลังหยุดระบบ...");
      child.kill();
    };
    const onLine = (l) => {
      if (l.trim().toLowerCase() === "m") stop();
    };
    rl.on("line", onLine);
    rl.on("SIGINT", stop);
    child.on("exit", (code) => {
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
  banner(["น้องบอท — ตั้งค่าครั้งแรก (3 ขั้น)"]);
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
    if (c === "") await runServer();
    else if (c === "1") await stepLmUrl();
    else if (c === "2") await stepModels();
    else if (c === "3") await stepPin({ allowSkip: true });
    else if (c === "4") await stepPort();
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
