// แหล่งสร้างเสียงพูดของน้องบอท — ทุกแหล่งรับข้อความ แล้วคืนไฟล์ WAV (Buffer) แบบเดียวกัน
// ใช้ร่วมกันทั้งเซิร์ฟเวอร์ (server/src/tts.js) และหน้าต่างตั้งค่า (tools/start-server.mjs)
// ไฟล์นี้ไม่อ่านค่าเอง — ผู้เรียกส่งค่าตั้ง (settings) เข้ามา จะได้ใช้ค่าล่าสุดเสมอ
//
// เพิ่มแหล่งเสียงใหม่: เพิ่มรายการใน PROVIDERS + ฟังก์ชันสร้างเสียงใน SYNTH + ค่าที่ต้องมีใน missingSettings()

const SAMPLE_RATE = 24000;

/** แหล่งเสียงทั้งหมด (คีย์เก็บใน .env เป็น TTS_VOICE) */
export const PROVIDERS = {
  local: { server: true, label: "เสียงน้องบอท (โมเดลในเครื่อง)" },
  browser: { server: false, label: "เสียง Windows ในเครื่องแสดงผล" },
  gemini: { server: true, cloud: true, label: "Google Gemini (API)" },
  azure: { server: true, cloud: true, label: "Microsoft Azure Speech (API)" },
  elevenlabs: { server: true, cloud: true, label: "ElevenLabs (API)" },
  custom: { server: true, label: "บริการเสียงอื่น (ที่อยู่ URL)" },
};
export const DEFAULT_PROVIDER = "local";

export const DEFAULTS = {
  geminiModel: "gemini-3.8-flash-tts",
  geminiVoice: "Puck",
  azureRegion: "southeastasia",
  azureVoice: "th-TH-NiwatNeural",
  elevenlabsModel: "eleven_v4",
};

/** ตัวเลือกที่ใช้ในเมนูตั้งค่า (พิมพ์ชื่ออื่นเองได้เสมอ) */
export const CHOICES = {
  geminiModels: [
    { id: "gemini-3.8-flash-tts", label: "รุ่นหลัก รองรับภาษาไทย (แนะนำ)" },
    { id: "gemini-3.1-flash-tts-preview", label: "รุ่นทดลองก่อนหน้า" },
  ],
  geminiVoices: [
    { id: "Puck", label: "ผู้ชาย ร่าเริง" },
    { id: "Fenrir", label: "ผู้ชาย ตื่นเต้น มีพลัง" },
    { id: "Achird", label: "ผู้ชาย เป็นมิตร" },
    { id: "Zephyr", label: "ผู้หญิง สดใส" },
    { id: "Kore", label: "ผู้หญิง หนักแน่น" },
    { id: "Leda", label: "ผู้หญิง อ่อนเยาว์" },
  ],
  azureVoices: [
    { id: "th-TH-NiwatNeural", label: "Niwat ผู้ชาย" },
    { id: "th-TH-PremwadeeNeural", label: "Premwadee ผู้หญิง" },
  ],
  elevenlabsModels: [
    { id: "eleven_v4", label: "แสดงอารมณ์ได้ดีที่สุด รองรับภาษาไทย (แนะนำ)" },
    { id: "eleven_v4_turbo", label: "เร็ว รองรับภาษาไทย" },
    { id: "eleven_v3", label: "รุ่นก่อนหน้า รองรับภาษาไทย" },
  ],
};

const trimSlash = (s) => String(s || "").trim().replace(/\/+$/, "");
const clampSpeed = (n) => Math.min(1.5, Math.max(0.5, Number(n) || 1));

/** อ่านค่าตั้งของแหล่งเสียงจากตัวอ่านค่า get(ชื่อ) → string (ใช้ได้ทั้ง process.env และไฟล์ .env) */
export function settingsFromEnv(get) {
  const g = (k) => String(get(k) ?? "").trim();
  return {
    speed: clampSpeed(g("TTS_SPEED")),
    url: trimSlash(g("TTS_URL") || "http://127.0.0.1:8020"),
    customUrl: trimSlash(g("TTS_CUSTOM_URL")),
    gemini: {
      key: g("GEMINI_API_KEY"),
      model: g("GEMINI_TTS_MODEL") || DEFAULTS.geminiModel,
      voice: g("GEMINI_TTS_VOICE") || DEFAULTS.geminiVoice,
      style: g("GEMINI_TTS_STYLE"),
      base: trimSlash(g("GEMINI_API_BASE") || "https://generativelanguage.googleapis.com/v1beta"),
    },
    azure: {
      key: g("AZURE_SPEECH_KEY"),
      region: g("AZURE_SPEECH_REGION") || DEFAULTS.azureRegion,
      voice: g("AZURE_TTS_VOICE") || DEFAULTS.azureVoice,
      endpoint: trimSlash(g("AZURE_TTS_ENDPOINT")),
    },
    elevenlabs: {
      key: g("ELEVENLABS_API_KEY"),
      voiceId: g("ELEVENLABS_VOICE_ID"),
      model: g("ELEVENLABS_MODEL") || DEFAULTS.elevenlabsModel,
      base: trimSlash(g("ELEVENLABS_API_BASE") || "https://api.elevenlabs.io"),
    },
  };
}

export function providerKey(key) {
  return Object.prototype.hasOwnProperty.call(PROVIDERS, key) ? key : DEFAULT_PROVIDER;
}

/** ค่าที่ยังขาด (ชื่อภาษาไทย) — ว่าง = พร้อมใช้ */
export function missingSettings(provider, s) {
  const out = [];
  if (provider === "gemini" && !s.gemini.key) out.push("API key ของ Gemini");
  if (provider === "azure") {
    if (!s.azure.key) out.push("คีย์ของ Azure Speech");
    if (!s.azure.region && !s.azure.endpoint) out.push("ภูมิภาค (region) ของ Azure");
  }
  if (provider === "elevenlabs") {
    if (!s.elevenlabs.key) out.push("API key ของ ElevenLabs");
    if (!s.elevenlabs.voiceId) out.push("Voice ID ของ ElevenLabs");
  }
  if (provider === "custom" && !s.customUrl) out.push("ที่อยู่ URL ของบริการเสียง");
  return out;
}

/** ตัวระบุเสียงที่ใช้อยู่ — เปลี่ยนเสียง/รุ่นแล้วไฟล์เสียงที่เก็บไว้ของเสียงเดิมจะไม่ถูกใช้ */
export function cacheIdentity(provider, s) {
  if (provider === "gemini") return `gemini|${s.gemini.model}|${s.gemini.voice}|${s.gemini.style}`;
  if (provider === "azure") return `azure|${s.azure.voice}`;
  if (provider === "elevenlabs") return `elevenlabs|${s.elevenlabs.model}|${s.elevenlabs.voiceId}`;
  if (provider === "custom") return `custom|${s.customUrl}`;
  return provider;
}

/** ชื่อเสียงที่ใช้อยู่ (ไว้แสดงในเมนู) */
export function describeVoice(provider, s) {
  if (provider === "gemini") return `${s.gemini.model} · เสียง ${s.gemini.voice}${s.gemini.style ? ` · สไตล์ "${s.gemini.style}"` : ""}`;
  if (provider === "azure") return `${s.azure.voice} · ${s.azure.endpoint || s.azure.region}`;
  if (provider === "elevenlabs") return `${s.elevenlabs.model} · Voice ID ${s.elevenlabs.voiceId || "(ยังไม่ได้ใส่)"}`;
  if (provider === "custom") return s.customUrl || "(ยังไม่ได้ใส่ที่อยู่)";
  return "";
}

/** ซ่อนคีย์ให้เหลือ 4 ตัวท้าย */
export function maskKey(key) {
  const k = String(key || "");
  if (!k) return "(ยังไม่ได้ใส่)";
  return k.length <= 4 ? "****" : `****${k.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// WAV
// ---------------------------------------------------------------------------
export function isWav(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 44 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE";
}

/** ใส่หัวไฟล์ WAV ให้เสียงดิบ (PCM 16 บิต little-endian) */
export function pcmToWav(pcm, sampleRate = SAMPLE_RATE, channels = 1) {
  const h = Buffer.alloc(44);
  const byteRate = sampleRate * channels * 2;
  h.write("RIFF", 0, "ascii");
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVE", 8, "ascii");
  h.write("fmt ", 12, "ascii");
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(byteRate, 28);
  h.writeUInt16LE(channels * 2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36, "ascii");
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

/** ได้ WAV อยู่แล้วคืนเลย ถ้าเป็นเสียงดิบใส่หัวไฟล์ให้ ถ้าเป็นรูปแบบอื่น (เช่น MP3) ใช้ไม่ได้ */
function asWav(buf, sampleRate, who) {
  if (isWav(buf)) return buf;
  const head = buf.subarray(0, 3);
  if (head.toString("ascii") === "ID3" || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) || head.toString("ascii") === "Ogg") {
    throw new Error(`${who} ส่งเสียงกลับมาเป็นรูปแบบที่ไม่ใช่ WAV`);
  }
  if (buf.length < 100) throw new Error(`${who} ส่งเสียงกลับมาว่างเปล่า`);
  return pcmToWav(buf, sampleRate);
}

// ---------------------------------------------------------------------------
// คุยกับผู้ให้บริการ
// ---------------------------------------------------------------------------
async function failure(who, res) {
  let detail = "";
  try {
    const t = (await res.text()).replace(/\s+/g, " ").trim();
    detail = t ? ` — ${t.slice(0, 200)}` : "";
  } catch {
    /* noop */
  }
  const hint =
    res.status === 401 || res.status === 403
      ? " (คีย์ไม่ถูกต้องหรือไม่มีสิทธิ์)"
      : res.status === 429
        ? " (ใช้เกินโควตา/ถี่เกินไป)"
        : res.status === 404
          ? " (ไม่พบรุ่นหรือเสียงที่ตั้งไว้)"
          : "";
  return new Error(`${who} ตอบกลับรหัส ${res.status}${hint}${detail}`);
}

async function post(url, init, timeoutMs) {
  try {
    return await fetch(url, { method: "POST", ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    if (e?.name === "TimeoutError" || e?.name === "AbortError") throw new Error("รอนานเกินไป ไม่มีการตอบกลับ");
    throw new Error(`เชื่อมต่อไม่ได้ (${e?.cause?.code || e?.message || "network"})`);
  }
}

/** บริการเสียงแบบเดียวกับ tts-service: POST /synthesize { text, speed } → WAV */
async function synthService(base, text, s, timeoutMs, who) {
  const res = await post(`${base}/synthesize`, {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, speed: s.speed }),
  }, timeoutMs);
  if (!res.ok) throw await failure(who, res);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 100) throw new Error(`${who} ส่งเสียงกลับมาว่างเปล่า`);
  return buf;
}

export function buildGeminiBody(text, g) {
  const content = { type: "text", text };
  if (g.style) content.annotations = [{ type: "speech_metadata", style: g.style }];
  return {
    model: g.model,
    input: [{ type: "user_input", content: [content] }],
    response_format: { type: "audio" },
    generation_config: { speech_config: [{ voice: g.voice }] },
  };
}

/** หาเสียง (base64) ในคำตอบของ Gemini — คืน { data, mime } หรือ null */
export function findGeminiAudio(json) {
  let found = null;
  for (const step of json?.steps || []) {
    if (step?.type && step.type !== "model_output") continue;
    for (const c of step?.content || []) if (c?.type === "audio" && typeof c.data === "string") found = { data: c.data, mime: c.mime_type || c.mimeType || "" };
  }
  if (found) return found;
  if (typeof json?.output_audio?.data === "string") return { data: json.output_audio.data, mime: json.output_audio.mime_type || "" };
  // รูปแบบเดิมของ generateContent (candidates[].content.parts[].inlineData)
  for (const cand of json?.candidates || []) {
    for (const p of cand?.content?.parts || []) {
      const d = p?.inlineData || p?.inline_data;
      if (typeof d?.data === "string") return { data: d.data, mime: d.mimeType || d.mime_type || "" };
    }
  }
  return null;
}

async function synthGemini(text, s, timeoutMs) {
  const g = s.gemini;
  const res = await post(`${g.base}/interactions`, {
    headers: { "Content-Type": "application/json", "x-goog-api-key": g.key },
    body: JSON.stringify(buildGeminiBody(text, g)),
  }, timeoutMs);
  if (!res.ok) throw await failure("Gemini", res);
  const audio = findGeminiAudio(await res.json());
  if (!audio) throw new Error("Gemini ไม่ได้ส่งเสียงกลับมา");
  const rate = Number(/rate=(\d+)/i.exec(audio.mime)?.[1]) || SAMPLE_RATE;
  return asWav(Buffer.from(audio.data, "base64"), rate, "Gemini");
}

const escXml = (t) => String(t).replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]);

export function buildAzureSsml(text, voice, speed = 1) {
  const pct = Math.round((clampSpeed(speed) - 1) * 100);
  const rate = `${pct >= 0 ? "+" : ""}${pct}%`;
  const lang = /^[a-z]{2}-[A-Z]{2}/.exec(voice)?.[0] || "th-TH";
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${lang}"><voice name="${escXml(voice)}"><prosody rate="${rate}">${escXml(text)}</prosody></voice></speak>`;
}

async function synthAzure(text, s, timeoutMs) {
  const a = s.azure;
  const url = a.endpoint || `https://${a.region}.tts.speech.microsoft.com/cognitiveservices/v1`;
  const res = await post(url, {
    headers: {
      "Ocp-Apim-Subscription-Key": a.key,
      "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": "riff-24khz-16bit-mono-pcm",
      "User-Agent": "nongbot",
    },
    body: buildAzureSsml(text, a.voice, s.speed),
  }, timeoutMs);
  if (!res.ok) throw await failure("Azure Speech", res);
  return asWav(Buffer.from(await res.arrayBuffer()), SAMPLE_RATE, "Azure Speech");
}

async function synthElevenLabs(text, s, timeoutMs) {
  const e = s.elevenlabs;
  const body = { text, model_id: e.model, language_code: "th" };
  if (s.speed !== 1) body.voice_settings = { speed: Math.min(1.2, Math.max(0.7, s.speed)) }; // ElevenLabs รับได้ 0.7–1.2
  const res = await post(`${e.base}/v1/text-to-speech/${encodeURIComponent(e.voiceId)}?output_format=wav_24000`, {
    headers: { "Content-Type": "application/json", "xi-api-key": e.key, Accept: "audio/wav" },
    body: JSON.stringify(body),
  }, timeoutMs);
  if (!res.ok) throw await failure("ElevenLabs", res);
  return asWav(Buffer.from(await res.arrayBuffer()), SAMPLE_RATE, "ElevenLabs");
}

/**
 * สร้างเสียงหนึ่งท่อน คืน Buffer (WAV)
 * @param {string} provider คีย์ใน PROVIDERS
 * @param {string} text ข้อความ
 * @param {object} s ค่าตั้งจาก settingsFromEnv()
 */
export async function synthesizeWith(provider, text, s, { timeoutMs = 60000 } = {}) {
  const missing = missingSettings(provider, s);
  if (missing.length) throw new Error(`ยังไม่ได้ตั้ง ${missing.join(", ")}`);
  if (provider === "local") return synthService(s.url, text, s, timeoutMs, "บริการเสียงในเครื่อง");
  if (provider === "custom") return synthService(s.customUrl, text, s, timeoutMs, "บริการเสียง");
  if (provider === "gemini") return synthGemini(text, s, timeoutMs);
  if (provider === "azure") return synthAzure(text, s, timeoutMs);
  if (provider === "elevenlabs") return synthElevenLabs(text, s, timeoutMs);
  throw new Error(`แหล่งเสียง ${provider} สร้างเสียงฝั่งเครื่องประมวลผลไม่ได้`);
}

/** พร้อมสร้างเสียงไหม: { reachable, ok, loading } */
export async function providerHealth(provider, s, timeoutMs = 2000) {
  const base = provider === "local" ? s.url : provider === "custom" ? s.customUrl : null;
  if (!base) return { reachable: true, ok: missingSettings(provider, s).length === 0, loading: false };
  try {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { reachable: true, ok: false };
    return { reachable: true, ...(await res.json()) };
  } catch {
    return { reachable: false, ok: false };
  }
}
