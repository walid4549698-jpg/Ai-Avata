// เสียงพูดของน้องบอท — สร้างในเครื่องประมวลผลด้วยบริการเสียง F5-TTS-THAI (โฟลเดอร์ tts-service/)
//   หรือ API เสียงภายนอก (Gemini / Azure / ElevenLabs / บริการอื่น) ตาม TTS_VOICE — ดู tts-providers.js
// - ws-hub แนบลิงก์เสียง (/tts/<key>.wav) ทีละท่อนไปกับข้อความ say → จอขอไฟล์เสียงจากลิงก์นั้น
// - สร้างเสียงตอนจอขอ แล้วเก็บแคชไว้ใช้ซ้ำ + สร้างประโยคที่ใช้บ่อยไว้ล่วงหน้าตอนเปิดระบบ
// - ถ้าบริการเสียงยังไม่พร้อม/ล่ม ตอบ error → จอถอยไปใช้เสียง Windows ในเครื่องแสดงผลเอง
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import config from "./config.js";
import {
  PROVIDERS,
  DEFAULT_PROVIDER,
  providerKey,
  missingSettings,
  cacheIdentity,
  synthesizeWith,
  providerHealth,
} from "./tts-providers.js";

/** เสียงที่เลือกได้ (คีย์นี้เก็บใน .env เป็น TTS_VOICE) */
export const VOICE_PRESETS = PROVIDERS;
export const DEFAULT_PRESET = DEFAULT_PROVIDER;
const CLOUD_TIMEOUT_MS = 60000;

const SYNTH_TIMEOUT_MS = 180000; // การ์ดจอเล็ก/ซีพียูช้ามาก — ปล่อยให้สร้างเสร็จแล้วเก็บแคชไว้ (จอใช้เสียง Windows ไปก่อนแล้ว)
// เพิ่มเลขเมื่อแก้วิธีสร้างเสียงในเครื่อง — เสียงเก่าในแคช (เช่นที่มีคำหลุด) จะไม่ถูกใช้อีก
const LOCAL_VOICE_REV = 2;
const MAX_PENDING = 500;
const MIN_CHUNK = 12; // ท่อนเสียงสั้นกว่านี้ให้รวมกับท่อนข้าง ๆ
const MAX_CACHE_FILES = 1000;

export function presetKey(key = config.ttsVoice) {
  return providerKey(key);
}

/** ค่าตั้งของแหล่งเสียงที่ใช้ตอนนี้ */
function voiceSettings() {
  return { ...config.ttsApi, speed: config.ttsSpeed, url: config.ttsUrl };
}

/** true = ให้เครื่องประมวลผลสร้างเสียง, false = ให้จอใช้เสียง Windows ของตัวเอง
 *  (เลือก API ไว้แต่ยังไม่ได้ใส่คีย์ = ให้จอใช้เสียง Windows ไปเลย ไม่ต้องรอให้ล้มก่อน) */
export function serverVoiceEnabled() {
  const p = presetKey();
  return VOICE_PRESETS[p].server && missingSettings(p, voiceSettings()).length === 0;
}

function cacheDir() {
  return path.join(config.dataDir, "tts-cache");
}

function voiceDir() {
  return path.join(config.dataDir, "voice");
}

/** รหัสของเสียงต้นแบบที่ใช้อยู่ — เปลี่ยนเสียงต้นแบบแล้วแคชเก่าจะไม่ถูกใช้ */
export function voiceId() {
  try {
    const dir = voiceDir();
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^ref\./i.test(f)).sort() : [];
    if (files.length === 0) return "default";
    const h = crypto.createHash("sha256");
    for (const f of files) {
      const st = fs.statSync(path.join(dir, f));
      h.update(`${f}:${st.size}:${st.mtimeMs}|`);
    }
    return h.digest("hex").slice(0, 12);
  } catch {
    return "default";
  }
}

export function keyFor(text, preset = presetKey()) {
  return crypto
    .createHash("sha256")
    .update(
      preset === "local"
        ? `${preset}|v${LOCAL_VOICE_REV}|${voiceId()}|${config.ttsSpeed}|${config.ttsNfe}|${text}`
        : `${preset}|${cacheIdentity(preset, voiceSettings())}|${config.ttsSpeed}|${text}`,
      "utf8"
    )
    .digest("hex")
    .slice(0, 32);
}

// ข้อความที่รอให้จอมาขอเสียง (กันไม่ให้ใครใช้ /tts สร้างเสียงข้อความอะไรก็ได้)
const pending = new Map(); // key -> { text, at }

/**
 * แบ่งข้อความเป็นท่อนตามช่องว่าง — ท่อนแรกสั้น (สร้างเสียงเสร็จเร็ว จอเริ่มพูดได้ไว)
 * ระหว่างที่จอพูดท่อนแรก เครื่องประมวลผลสร้างท่อนถัดไปต่อ
 */
export function splitForTts(text, firstMax = 40, restMax = 90) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  const chunks = [];
  let cur = "";
  for (const w of words) {
    const limit = chunks.length === 0 ? firstMax : restMax;
    const next = cur ? `${cur} ${w}` : w;
    // ท่อนแรกสั้นจิ๋ว (เช่น "ครับ") ไม่ตัดแยก — พูดจบก่อนท่อนถัดไปสร้างเสร็จ แล้วจะเงียบค้างกลางประโยค
    const tinyFirst = chunks.length === 0 && cur.length < MIN_CHUNK;
    if (cur && !tinyFirst && next.length > limit) {
      chunks.push(cur);
      cur = w;
    } else {
      cur = next;
    }
  }
  if (cur) chunks.push(cur);
  // ท่อนสุดท้ายสั้นมาก ๆ ให้รวมกับท่อนก่อนหน้า (กันเสียงขาดเป็นห้วง ๆ)
  if (chunks.length > 1 && chunks[chunks.length - 1].length < MIN_CHUNK) {
    const last = chunks.pop();
    chunks[chunks.length - 1] += ` ${last}`;
  }
  return chunks;
}

/** ลิงก์เสียงทีละท่อน [{ url, text }] หรือ null ถ้าไม่ได้ใช้เสียงจากเครื่องประมวลผล */
export function audioFor(text) {
  if (!serverVoiceEnabled()) return null;
  // รับเป็นหลายท่อนได้ (เช่นเกม) — แบ่งเสียงแยกกัน จะได้ใช้เสียงที่เตรียมไว้ล่วงหน้า
  const parts = [].concat(text).flatMap((t) => splitForTts(t))
    .map((t) => ({ url: audioUrlFor(t), text: t }))
    .filter((p) => p.url);
  return parts.length ? parts : null;
}

/** คืนลิงก์เสียงสำหรับข้อความนี้ (ท่อนเดียว) หรือ null ถ้าไม่ได้ใช้เสียงจากเครื่องประมวลผล */
export function audioUrlFor(text) {
  const clean = typeof text === "string" ? text.trim() : "";
  if (!clean || !serverVoiceEnabled()) return null;
  const key = keyFor(clean);
  pending.delete(key);
  pending.set(key, { text: clean, at: Date.now() });
  while (pending.size > MAX_PENDING) pending.delete(pending.keys().next().value);
  return `/tts/${key}.wav`;
}

// ---------- คุยกับบริการเสียงในเครื่อง ----------
export async function serviceHealth(timeoutMs = 2000) {
  return providerHealth(presetKey(), voiceSettings(), timeoutMs);
}

/** สร้างเสียงหนึ่งท่อน คืน Buffer (WAV) — จากบริการเสียงในเครื่อง หรือ API ที่เลือกไว้ */
export async function synthesize(text) {
  const p = presetKey();
  const timeoutMs = VOICE_PRESETS[p].cloud ? CLOUD_TIMEOUT_MS : SYNTH_TIMEOUT_MS;
  return synthesizeWith(p, text, voiceSettings(), { timeoutMs });
}

// แจ้งในหน้าต่างเปิดระบบเมื่อสร้างเสียงไม่สำเร็จ (ไม่เกินนาทีละครั้ง ไม่ให้รก)
let lastWarnAt = 0;
function warnSynthFailed(err) {
  if (Date.now() - lastWarnAt < 60000) return;
  lastWarnAt = Date.now();
  console.warn(`  [เสียง] สร้างเสียงจาก ${VOICE_PRESETS[presetKey()].label} ไม่สำเร็จ: ${err?.message || err} — จอใช้เสียง Windows แทน`);
}

function cachePath(key) {
  return path.join(cacheDir(), `${key}.wav`);
}

function saveCache(key, buf) {
  try {
    fs.mkdirSync(cacheDir(), { recursive: true });
    const tmp = `${cachePath(key)}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, cachePath(key));
  } catch {
    /* แคชพลาดไม่เป็นไร รอบหน้าค่อยสร้างใหม่ */
  }
}

/** ลบไฟล์แคชเก่าสุดเมื่อเกินจำนวน (เรียกตอนเริ่มเซิร์ฟเวอร์) */
export function pruneCache(max = MAX_CACHE_FILES) {
  try {
    const dir = cacheDir();
    if (!fs.existsSync(dir)) return;
    const all = fs.readdirSync(dir);
    // ไฟล์ค้าง (.tmp) และไฟล์จากระบบเสียงรุ่นเก่า (.mp3) ลบทิ้ง
    for (const f of all) if (!f.endsWith(".wav")) fs.rmSync(path.join(dir, f), { force: true });
    const wavs = all
      .filter((f) => f.endsWith(".wav"))
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const { f } of wavs.slice(max)) fs.rmSync(path.join(dir, f), { force: true });
  } catch {
    /* noop */
  }
}

/**
 * สร้างเสียงประโยคที่ใช้บ่อยเก็บไว้ล่วงหน้า (คำตอบรับ คำทักทาย คำตอบในสคริปต์) — เรียกตอนเริ่มเซิร์ฟเวอร์
 * รอให้บริการเสียงโหลดโมเดลเสร็จก่อน (สูงสุด waitMs) แล้วทำทีละท่อน ข้ามที่มีแคชแล้ว
 */
export async function warmUp(texts, { waitMs = 10 * 60 * 1000, pollMs = 3000 } = {}) {
  if (!serverVoiceEnabled()) return { made: 0 };
  const until = Date.now() + waitMs;
  for (;;) {
    const h = await serviceHealth();
    if (h.ok) break;
    if ((h.reachable && !h.loading) || Date.now() > until) return { made: 0 }; // โหลดโมเดลไม่สำเร็จ/รอนานเกิน
    await new Promise((r) => setTimeout(r, pollMs));
  }
  const chunks = [...new Set(texts.flatMap((t) => splitForTts(t)))];
  let made = 0;
  for (const chunk of chunks) {
    const key = keyFor(chunk);
    if (fs.existsSync(cachePath(key))) continue;
    // คำตอบสดของนักเรียนได้ก่อนเสมอ — รอจนไม่มีงานสร้างเสียงสดค้างอยู่
    while (inflight.size > 0) await new Promise((r) => setTimeout(r, 200));
    try {
      saveCache(key, await synthesize(chunk));
      made++;
    } catch (err) {
      warnSynthFailed(err);
      break;
    }
  }
  return { made };
}

// งานสร้างเสียงที่กำลังทำ (กันสร้างซ้ำเมื่อมีคำขอเดียวกันพร้อมกัน)
const inflight = new Map(); // key -> Promise<Buffer>

/** express handler: GET /tts/:file */
export async function handleRequest(req, res) {
  const m = /^([0-9a-f]{32})\.wav$/.exec(req.params.file || "");
  if (!m) return res.status(404).end();
  const key = m[1];
  res.setHeader("Cache-Control", "no-store");

  const file = cachePath(key);
  if (fs.existsSync(file)) {
    res.type("audio/wav");
    return res.sendFile(file);
  }

  let job = inflight.get(key);
  if (!job) {
    const item = pending.get(key);
    if (!item) return res.status(404).end();
    job = synthesize(item.text);
    inflight.set(key, job);
    job
      .then((buf) => saveCache(key, buf))
      .catch(warnSynthFailed)
      .finally(() => inflight.delete(key));
  }
  try {
    const buf = await job;
    return res.type("audio/wav").send(buf);
  } catch {
    return res.status(502).end();
  }
}

export default {
  VOICE_PRESETS,
  DEFAULT_PRESET,
  presetKey,
  serverVoiceEnabled,
  voiceId,
  audioUrlFor,
  audioFor,
  splitForTts,
  serviceHealth,
  warmUp,
  synthesize,
  handleRequest,
  pruneCache,
  keyFor,
};
