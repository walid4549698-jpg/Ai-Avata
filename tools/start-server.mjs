// เปิดระบบฝั่ง "เครื่องประมวลผล" (เรียกจาก เปิดระบบ.bat)
// 1) ถามที่อยู่ LM Studio  2) ลองเชื่อมต่อ  3) บันทึกลง .env  4) เปิดเซิร์ฟเวอร์ + โชว์ IP ให้เครื่องแสดงผล
// ใช้แค่โมดูลในตัวของ Node ไม่ต้องติดตั้งอะไรเพิ่ม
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
const DEFAULT_LM = "http://localhost:1234";

let rl = null;
const line = (s = "") => console.log(s);

// ---------- .env ----------
function readEnv() {
  if (!fs.existsSync(ENV_PATH)) {
    const base = fs.existsSync(ENV_EXAMPLE) ? fs.readFileSync(ENV_EXAMPLE, "utf8") : "";
    // ค่าตัวอย่างชี้ไปที่ Docker — รันตรง ๆ ต้องใช้ค่าในเครื่อง
    const fixed = base
      .replace(/^VISION_URL=.*$/m, "VISION_URL=")
      .replace(/^LLM_BASE_URL=.*$/m, `LLM_BASE_URL=${DEFAULT_LM}/v1`);
    fs.writeFileSync(ENV_PATH, fixed, "utf8");
    line("  สร้างไฟล์ตั้งค่า .env ใหม่จากตัวอย่างแล้ว");
  }
  return fs.readFileSync(ENV_PATH, "utf8");
}

function getEnv(text, key) {
  const m = text.match(new RegExp(`^${key}=(.*)$`, "m"));
  return m ? m[1].trim() : "";
}

function setEnv(text, key, value) {
  const re = new RegExp(`^${key}=.*$`, "m");
  if (re.test(text)) return text.replace(re, `${key}=${value}`);
  return text.replace(/\s*$/, "\n") + `${key}=${value}\n`;
}

// ---------- ที่อยู่ LM Studio ----------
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

async function probeLm(baseUrl) {
  try {
    const res = await fetch(`${baseUrl}/models`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return { ok: false, why: `LM Studio ตอบกลับรหัส ${res.status}` };
    const json = await res.json();
    const ids = (json.data || []).map((m) => m.id).filter(Boolean);
    return { ok: true, ids };
  } catch (err) {
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return { ok: false, why: "รอนานเกินไป ไม่มีการตอบกลับ" };
    }
    return { ok: false, why: "เชื่อมต่อไม่ได้ (ยังไม่ได้เปิด Server ใน LM Studio หรือเลขผิด)" };
  }
}

const isEmbed = (id) => /embed|bge|e5-|gte-|minilm/i.test(id);

async function pickChatModel(chatIds, current) {
  if (chatIds.length === 0) return "";
  if (chatIds.length === 1) return chatIds[0];
  line("  เจอโมเดลแชตหลายตัว เลือกตัวที่จะใช้:");
  chatIds.forEach((id, i) => line(`    ${i + 1}) ${id}${id === current ? "  (ใช้อยู่)" : ""}`));
  const def = Math.max(0, chatIds.indexOf(current)) + 1;
  const ans = (await rl.question(`  พิมพ์เลข แล้วกด Enter [${def}]: `)).trim();
  const n = ans ? Number(ans) : def;
  return chatIds[(Number.isInteger(n) && n >= 1 && n <= chatIds.length ? n : def) - 1];
}

// ---------- เครือข่าย ----------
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

function banner(lines) {
  const width = 64;
  line("  " + "=".repeat(width));
  for (const l of lines) line("   " + l);
  line("  " + "=".repeat(width));
}

// ---------- ลำดับหลัก ----------
async function main() {
  rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  line();
  banner(["น้องบอท — เปิดระบบเครื่องประมวลผล"]);
  line();

  let envText = readEnv();
  const port = Number(getEnv(envText, "PORT")) || 8080;
  const savedLm = (getEnv(envText, "LLM_BASE_URL") || `${DEFAULT_LM}/v1`).replace(/\/v1\/?$/, "");

  let lmUrl = "";
  let models = [];
  for (;;) {
    line("  ใส่ที่อยู่ LM Studio (ดูได้ในแท็บ Developer ของ LM Studio)");
    line("  เช่น  1234   หรือ   localhost:1234   หรือ   192.168.1.5:1234");
    const ans = await rl.question(`  ที่อยู่ LM Studio [กด Enter = ${savedLm}]: `);
    const url = normalizeLmUrl(ans.trim() || savedLm);
    if (!url) {
      line("  ✗ รูปแบบไม่ถูกต้อง ลองใหม่อีกครั้ง");
      line();
      continue;
    }
    line(`  กำลังลองเชื่อมต่อ ${url} ...`);
    const r = await probeLm(url);
    if (r.ok) {
      lmUrl = url;
      models = r.ids;
      line(`  ✓ เชื่อมต่อ LM Studio ได้แล้ว`);
      if (models.length === 0) line("  ! แต่ยังไม่ได้โหลดโมเดลใน LM Studio — โหลดโมเดลก่อน น้องบอทถึงจะคิดคำตอบได้");
      break;
    }
    line(`  ✗ ${r.why}`);
    line("    1) ใส่ใหม่");
    line("    2) เปิดระบบต่อแบบไม่มีเอไอ (ตอบได้เฉพาะคำถามในสคริปต์)");
    const c = (await rl.question("  เลือก [1]: ")).trim();
    if (c === "2") {
      lmUrl = url;
      models = [];
      break;
    }
    line();
  }

  const chatIds = models.filter((id) => !isEmbed(id));
  const embedIds = models.filter(isEmbed);
  if (models.length > 0) {
    if (chatIds.length === 0) line("  ! ยังไม่ได้โหลดโมเดลแชตใน LM Studio — น้องบอทจะตอบได้เฉพาะสคริปต์");
    const chat = await pickChatModel(chatIds, getEnv(envText, "LLM_CHAT_MODEL"));
    const embed = embedIds[0] || "";
    envText = setEnv(envText, "LLM_CHAT_MODEL", chat);
    envText = setEnv(envText, "LLM_EMBED_MODEL", embed);
    if (chat) line(`  โมเดลแชต: ${chat}`);
    line(`  โมเดลค้นข้อมูล: ${embed || "(ไม่มี — ใช้ค้นด้วยคำแทน)"}`);
  }
  envText = setEnv(envText, "LLM_BASE_URL", lmUrl);
  fs.writeFileSync(ENV_PATH, envText, "utf8");
  line("  บันทึกค่าไว้แล้ว ครั้งหน้ากด Enter ได้เลย");
  line();

  if (getEnv(envText, "OPERATOR_PIN") === "1234") {
    line("  ! รหัสผู้ควบคุมยังเป็น 1234 (ค่าตัวอย่าง) ควรเปลี่ยนที่ OPERATOR_PIN ในไฟล์ .env");
    line();
  }

  if (await portInUse(port)) {
    line(`  ✗ พอร์ต ${port} ถูกใช้อยู่ — น่าจะเปิดระบบค้างไว้อีกหน้าต่างหนึ่งแล้ว`);
    line("    ปิดหน้าต่างเก่าก่อน แล้วค่อยเปิดใหม่");
    rl.close();
    process.exitCode = 1;
    return;
  }
  rl.close();

  const ips = lanAddresses();
  const urls = ips.map((ip) => `http://${ip.address}:${port}   (${ip.name})`);
  banner([
    "ให้เครื่องแสดงผลใส่ที่อยู่นี้ (ในไฟล์ เปิดจอ.bat):",
    "",
    ...(urls.length ? urls.map((u) => `      ${u}`) : ["      (ไม่พบสายแลน/Wi-Fi — ต่อเครือข่ายก่อน)"]),
    "",
    `แผงผู้ควบคุม:  http://localhost:${port}/operator`,
    `แก้สคริปต์/ความรู้:  http://localhost:${port}/editor`,
  ]);
  line();
  line("  ถ้า Windows เด้งถามเรื่อง Firewall ให้ติ๊กทั้ง Private และ Public แล้วกด Allow");
  line("  ปิดหน้าต่างนี้ = ปิดระบบ");
  line();

  const child = spawn(process.execPath, ["src/index.js"], {
    cwd: SERVER_DIR,
    stdio: "inherit",
    env: { ...process.env, LLM_BASE_URL: lmUrl },
  });
  const stop = () => child.kill();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  child.on("exit", (code) => {
    line();
    line(`  ระบบหยุดทำงานแล้ว (รหัส ${code ?? "-"})`);
    process.exitCode = code ?? 0;
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error("  เกิดข้อผิดพลาด:", err?.message || err);
    process.exitCode = 1;
  });
}
