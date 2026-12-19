// แหล่งเสียงจาก API ภายนอก — ทดสอบกับเซิร์ฟเวอร์จำลอง (ไม่เรียก API จริง ไม่ต้องมีคีย์)
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  settingsFromEnv,
  missingSettings,
  cacheIdentity,
  maskKey,
  isWav,
  pcmToWav,
  buildAzureSsml,
  buildGeminiBody,
  findGeminiAudio,
  synthesizeWith,
  providerHealth,
} from "../src/tts-providers.js";

const PCM = Buffer.alloc(4800, 7); // เสียงดิบ 0.1 วินาที (24 kHz 16 บิต)
const WAV = pcmToWav(PCM);

// เซิร์ฟเวอร์จำลอง: จำคำขอล่าสุด แล้วตอบตามที่ตั้งไว้ใน reply
let last = null;
let reply = null;
const mock = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    last = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString("utf8") };
    const r = reply(last);
    res.statusCode = r.status || 200;
    if (r.type) res.setHeader("Content-Type", r.type);
    res.end(r.body);
  });
});
await new Promise((r) => mock.listen(0, r));
const BASE = `http://127.0.0.1:${mock.address().port}`;

function settings(extra = {}) {
  return settingsFromEnv((k) => ({
    GEMINI_API_KEY: "g-key-123456",
    GEMINI_API_BASE: `${BASE}/v1beta`,
    AZURE_SPEECH_KEY: "az-key",
    AZURE_TTS_ENDPOINT: `${BASE}/azure/v1`,
    ELEVENLABS_API_KEY: "el-key",
    ELEVENLABS_VOICE_ID: "voice/abc",
    ELEVENLABS_API_BASE: BASE,
    TTS_CUSTOM_URL: `${BASE}/custom/`,
    ...extra,
  })[k]);
}

test("pcmToWav ใส่หัวไฟล์ WAV ที่ถูกต้อง (24 kHz โมโน 16 บิต)", () => {
  assert.ok(isWav(WAV));
  assert.equal(WAV.length, 44 + PCM.length);
  assert.equal(WAV.readUInt32LE(24), 24000);
  assert.equal(WAV.readUInt16LE(22), 1);
  assert.equal(WAV.readUInt16LE(34), 16);
  assert.equal(WAV.readUInt32LE(40), PCM.length);
  assert.ok(!isWav(PCM));
});

test("ค่าเริ่มต้นของแต่ละแหล่งเสียง และตัดเครื่องหมาย / ท้ายที่อยู่", () => {
  const s = settingsFromEnv(() => "");
  assert.equal(s.gemini.model, "gemini-3.8-flash-tts");
  assert.equal(s.gemini.voice, "Puck");
  assert.equal(s.azure.voice, "th-TH-NiwatNeural");
  assert.equal(s.elevenlabs.model, "eleven_v4");
  assert.equal(s.speed, 1);
  assert.equal(settings().customUrl, `${BASE}/custom`);
});

test("missingSettings บอกค่าที่ยังขาด", () => {
  const empty = settingsFromEnv(() => "");
  assert.deepEqual(missingSettings("local", empty), []);
  assert.deepEqual(missingSettings("browser", empty), []);
  assert.equal(missingSettings("gemini", empty).length, 1);
  assert.equal(missingSettings("azure", empty).length, 1); // ภูมิภาคมีค่าเริ่มต้น ขาดแค่คีย์
  assert.equal(missingSettings("elevenlabs", empty).length, 2);
  assert.equal(missingSettings("custom", empty).length, 1);
  for (const p of ["gemini", "azure", "elevenlabs", "custom"]) assert.deepEqual(missingSettings(p, settings()), []);
});

test("เปลี่ยนเสียงหรือรุ่นแล้วตัวระบุแคชเปลี่ยน", () => {
  const a = cacheIdentity("gemini", settings());
  const b = cacheIdentity("gemini", settings({ GEMINI_TTS_VOICE: "Kore" }));
  const c = cacheIdentity("gemini", settings({ GEMINI_TTS_STYLE: "ร่าเริง" }));
  assert.notEqual(a, b);
  assert.notEqual(a, c);
  assert.ok(!a.includes("g-key"), "ไม่เอาคีย์ไปปนในตัวระบุ");
});

test("maskKey ซ่อนคีย์เหลือ 4 ตัวท้าย", () => {
  assert.equal(maskKey("abcdefgh1234"), "****1234");
  assert.equal(maskKey(""), "(ยังไม่ได้ใส่)");
  assert.equal(maskKey("abc"), "****");
});

test("SSML ของ Azure: กันอักขระพิเศษ และแปลงความเร็วเป็นเปอร์เซ็นต์", () => {
  const x = buildAzureSsml('A&B <ครับ> "x"', "th-TH-PremwadeeNeural", 1.2);
  assert.match(x, /A&amp;B &lt;ครับ&gt; &quot;x&quot;/);
  assert.match(x, /rate="\+20%"/);
  assert.match(x, /xml:lang="th-TH"/);
  assert.match(buildAzureSsml("x", "th-TH-NiwatNeural", 0.8), /rate="-20%"/);
});

test("คำขอของ Gemini: ใส่สไตล์เฉพาะเมื่อตั้งไว้", () => {
  const s = settings();
  const plain = buildGeminiBody("สวัสดีครับ", s.gemini);
  assert.equal(plain.model, "gemini-3.8-flash-tts");
  assert.equal(plain.input[0].content[0].text, "สวัสดีครับ");
  assert.equal(plain.input[0].content[0].annotations, undefined);
  assert.deepEqual(plain.generation_config.speech_config, [{ voice: "Puck" }]);
  const styled = buildGeminiBody("สวัสดีครับ", settings({ GEMINI_TTS_STYLE: "ร่าเริง" }).gemini);
  assert.deepEqual(styled.input[0].content[0].annotations, [{ type: "speech_metadata", style: "ร่าเริง" }]);
});

test("หาเสียงในคำตอบ Gemini ได้ทั้งรูปแบบใหม่และแบบเดิม", () => {
  const steps = { steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "text", text: "x" }, { type: "audio", data: "QUJD" }] }] };
  assert.equal(findGeminiAudio(steps).data, "QUJD");
  const legacy = { candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/L16;rate=24000", data: "REVG" } }] } }] };
  assert.deepEqual(findGeminiAudio(legacy), { data: "REVG", mime: "audio/L16;rate=24000" });
  assert.equal(findGeminiAudio({}), null);
});

test("Gemini: ส่งคีย์ทางส่วนหัว ได้ WAV กลับมาใช้ได้เลย", async () => {
  reply = () => ({ type: "application/json", body: JSON.stringify({ steps: [{ type: "model_output", content: [{ type: "audio", data: WAV.toString("base64") }] }] }) });
  const out = await synthesizeWith("gemini", "สวัสดีครับ", settings());
  assert.equal(last.url, "/v1beta/interactions");
  assert.equal(last.headers["x-goog-api-key"], "g-key-123456");
  assert.equal(JSON.parse(last.body).input[0].content[0].text, "สวัสดีครับ");
  assert.ok(out.equals(WAV));
});

test("Gemini: ได้เสียงดิบ (L16) → ใส่หัวไฟล์ WAV ให้", async () => {
  reply = () => ({ type: "application/json", body: JSON.stringify({ steps: [{ type: "model_output", content: [{ type: "audio", mime_type: "audio/l16;rate=24000", data: PCM.toString("base64") }] }] }) });
  const out = await synthesizeWith("gemini", "x", settings());
  assert.ok(isWav(out));
  assert.equal(out.length, PCM.length + 44);
});

test("Azure: ส่ง SSML พร้อมคีย์และขอรูปแบบ WAV 24 kHz", async () => {
  reply = () => ({ type: "audio/wav", body: WAV });
  const out = await synthesizeWith("azure", "สวัสดีครับ", settings());
  assert.equal(last.url, "/azure/v1");
  assert.equal(last.headers["ocp-apim-subscription-key"], "az-key");
  assert.equal(last.headers["x-microsoft-outputformat"], "riff-24khz-16bit-mono-pcm");
  assert.match(last.body, /<voice name="th-TH-NiwatNeural">/);
  assert.ok(out.equals(WAV));
});

test("ElevenLabs: เรียกตาม Voice ID ขอ wav_24000 ภาษาไทย ได้เสียงดิบก็ใส่หัวไฟล์ให้", async () => {
  reply = () => ({ type: "application/octet-stream", body: PCM });
  const out = await synthesizeWith("elevenlabs", "สวัสดีครับ", { ...settings(), speed: 1.4 });
  assert.equal(last.url, "/v1/text-to-speech/voice%2Fabc?output_format=wav_24000");
  assert.equal(last.headers["xi-api-key"], "el-key");
  const body = JSON.parse(last.body);
  assert.equal(body.model_id, "eleven_v4");
  assert.equal(body.language_code, "th");
  assert.equal(body.voice_settings.speed, 1.2, "ความเร็วถูกบีบให้อยู่ในช่วงที่ ElevenLabs รับได้");
  assert.ok(isWav(out));
});

test("ได้ไฟล์ MP3 กลับมา → แจ้งว่าใช้ไม่ได้ (ระบบใช้ WAV)", async () => {
  reply = () => ({ type: "audio/mpeg", body: Buffer.concat([Buffer.from("ID3"), Buffer.alloc(500)]) });
  await assert.rejects(synthesizeWith("elevenlabs", "x", settings()), /ไม่ใช่ WAV/);
});

test("บริการเสียงอื่น (custom): POST /synthesize แบบเดียวกับบริการในเครื่อง", async () => {
  reply = (r) => (r.url === "/custom/health" ? { type: "application/json", body: '{"ok":true}' } : { type: "audio/wav", body: WAV });
  const out = await synthesizeWith("custom", "สวัสดีครับ", { ...settings(), speed: 0.9 });
  assert.equal(last.url, "/custom/synthesize");
  assert.deepEqual(JSON.parse(last.body), { text: "สวัสดีครับ", speed: 0.9 });
  assert.ok(out.equals(WAV));
  assert.equal((await providerHealth("custom", settings())).ok, true);
});

test("คีย์ผิด (401) → ข้อความบอกสาเหตุเป็นภาษาไทย", async () => {
  reply = () => ({ status: 401, type: "application/json", body: '{"error":"bad key"}' });
  await assert.rejects(synthesizeWith("gemini", "x", settings()), /รหัส 401 \(คีย์ไม่ถูกต้องหรือไม่มีสิทธิ์\)/);
});

test("ยังไม่ได้ใส่คีย์ → ไม่เรียก API และบอกว่าขาดอะไร", async () => {
  last = null;
  await assert.rejects(synthesizeWith("gemini", "x", settings({ GEMINI_API_KEY: "" })), /ยังไม่ได้ตั้ง API key ของ Gemini/);
  assert.equal(last, null);
  assert.equal((await providerHealth("gemini", settings({ GEMINI_API_KEY: "" }))).ok, false);
  assert.equal((await providerHealth("gemini", settings())).ok, true);
});

test("เซิร์ฟเวอร์เลือก API ไว้แต่ยังไม่ใส่คีย์ → ไม่แนบลิงก์เสียง (จอใช้เสียง Windows ทันที)", async () => {
  const config = (await import("../src/config.js")).default;
  const tts = await import("../src/tts.js");
  const old = { voice: config.ttsVoice, api: config.ttsApi };
  try {
    config.ttsVoice = "gemini";
    config.ttsApi = settings({ GEMINI_API_KEY: "" });
    assert.equal(tts.serverVoiceEnabled(), false);
    assert.equal(tts.audioUrlFor("สวัสดีครับ"), null);
    config.ttsApi = settings();
    assert.equal(tts.serverVoiceEnabled(), true);
    const gem = tts.audioUrlFor("สวัสดีครับ");
    config.ttsVoice = "local";
    assert.notEqual(gem, tts.audioUrlFor("สวัสดีครับ"), "เสียงคนละแหล่งไม่ใช้ไฟล์เสียงร่วมกัน");
  } finally {
    config.ttsVoice = old.voice;
    config.ttsApi = old.api;
  }
});

test("cleanup", () => {
  mock.close();
});
