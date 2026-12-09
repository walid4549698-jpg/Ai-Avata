// บันทึกบทสนทนา data/logs/YYYY-MM-DD.jsonl (กรองข้อมูลส่วนตัวแล้ว) — ข้อ 4.1 / 12
import fs from "node:fs";
import path from "node:path";
import config from "./config.js";
import { scrub } from "./privacy.js";

function logsDir() {
  return path.join(config.dataDir, "logs");
}

function todayFile() {
  const d = new Date();
  const name = d.toISOString().slice(0, 10) + ".jsonl";
  return path.join(logsDir(), name);
}

export function logEvent(event) {
  try {
    fs.mkdirSync(logsDir(), { recursive: true });
    const safe = { ...event, at: event.at || new Date().toISOString() };
    if (typeof safe.text === "string") safe.text = scrub(safe.text);
    if (typeof safe.reply === "string") safe.reply = scrub(safe.reply);
    fs.appendFileSync(todayFile(), JSON.stringify(safe) + "\n", "utf8");
  } catch {
    // ไม่ให้การบันทึก log ทำให้ระบบหลักล้ม
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function cleanupOldLogs(maxAgeDays = 30) {
  const dir = logsDir();
  if (!fs.existsSync(dir)) return;
  const now = Date.now();
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(".jsonl")) continue;
    const m = f.match(/^(\d{4}-\d{2}-\d{2})\.jsonl$/);
    if (!m) continue;
    const fileDate = new Date(m[1]).getTime();
    if (Number.isNaN(fileDate)) continue;
    if (now - fileDate > maxAgeDays * DAY_MS) {
      try {
        fs.unlinkSync(path.join(dir, f));
      } catch {
        // ข้ามไฟล์ที่ลบไม่ได้
      }
    }
  }
}

export default { logEvent, cleanupOldLogs };
