// เสียงพูดฝั่งเครื่องประมวลผล — ทดสอบลิงก์เสียง แคช การกันคำขอแปลกปลอม และการคุยกับบริการเสียง (จำลอง)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

// บริการเสียงจำลอง (แทน tts-service ที่เป็น Python)
let synthCalls = [];
let failSynth = false;
const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.url === "/health") {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ ok: true, loading: false }));
    }
    if (req.url === "/synthesize") {
      synthCalls.push(JSON.parse(body));
      if (failSynth) { res.statusCode = 503; return res.end(); }
      res.setHeader("Content-Type", "audio/wav");
      return res.end(Buffer.alloc(2000, 1));
    }
    res.statusCode = 404;
    res.end();
  });
});
await new Promise((r) => mock.listen(0, r));
process.env.TTS_URL = `http://127.0.0.1:${mock.address().port}`;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "avatar-tts-"));
process.env.DATA_DIR = tmpDir;
delete process.env.TTS_VOICE;

const tts = await import("../src/tts.js");
const config = (await import("../src/config.js")).default;

function fakeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    sentFile: null,
    ended: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    type(t) { this.headers["content-type"] = t; return this; },
    send(b) { this.body = b; this.ended = true; return this; },
    sendFile(f) { this.sentFile = f; this.ended = true; },
    write() {},
    end() { this.ended = true; },
    destroy() { this.ended = true; },
  };
  return res;
}

test("ค่าเริ่มต้นคือเสียงจากโมเดลในเครื่อง และคีย์แปลก ๆ ถูกปัดเป็นค่าเริ่มต้น", () => {
  assert.equal(tts.presetKey(), "local");
  assert.equal(tts.presetKey("ไม่มีจริง"), "local");
  assert.equal(tts.serverVoiceEnabled(), true);
});

test("audioUrlFor คืนลิงก์ /tts/<32 hex>.wav และข้อความเดิมได้ลิงก์เดิม", () => {
  const a = tts.audioUrlFor("สวัสดีครับ");
  const b = tts.audioUrlFor("สวัสดีครับ");
  assert.match(a, /^\/tts\/[0-9a-f]{32}\.wav$/);
  assert.equal(a, b);
  assert.notEqual(a, tts.audioUrlFor("ลาก่อนครับ"));
  assert.equal(tts.audioUrlFor(""), null);
  assert.equal(tts.audioUrlFor("   "), null);
});

test("เลือกเสียง Windows (browser) → ไม่แนบลิงก์เสียง ให้จอพูดเอง", () => {
  const old = config.ttsVoice;
  config.ttsVoice = "browser";
  try {
    assert.equal(tts.serverVoiceEnabled(), false);
    assert.equal(tts.audioUrlFor("สวัสดีครับ"), null);
  } finally {
    config.ttsVoice = old;
  }
});

test("ขอไฟล์เสียงที่ไม่ได้ออกลิงก์ไว้ → 404 (ใช้ /tts สร้างเสียงข้อความอะไรก็ได้ไม่ได้)", async () => {
  const res = fakeRes();
  await tts.handleRequest({ params: { file: "0123456789abcdef0123456789abcdef.wav" } }, res);
  assert.equal(res.statusCode, 404);
  const bad = fakeRes();
  await tts.handleRequest({ params: { file: "../../etc/passwd" } }, bad);
  assert.equal(bad.statusCode, 404);
});

test("มีไฟล์ในแคชแล้ว → ส่งไฟล์จากแคชทันที ไม่ต้องสร้างใหม่", async () => {
  const url = tts.audioUrlFor("คำตอบที่เคยสร้างแล้ว");
  const key = url.match(/([0-9a-f]{32})/)[1];
  fs.mkdirSync(path.join(tmpDir, "tts-cache"), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, "tts-cache", `${key}.wav`), Buffer.from("fake-wav"));
  const res = fakeRes();
  await tts.handleRequest({ params: { file: `${key}.wav` } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["content-type"], "audio/wav");
  assert.ok(res.sentFile.endsWith(`${key}.wav`));
});

test("pruneCache เก็บแค่ไฟล์ใหม่สุดตามจำนวนที่กำหนด", () => {
  const dir = path.join(tmpDir, "tts-cache");
  for (let i = 0; i < 5; i++) {
    const f = path.join(dir, `${String(i).repeat(32).slice(0, 32)}.wav`);
    fs.writeFileSync(f, "x");
    const t = new Date(Date.now() - (10 - i) * 60000);
    fs.utimesSync(f, t, t);
  }
  fs.writeFileSync(path.join(dir, "old.mp3"), "x");
  tts.pruneCache(2);
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith(".wav")).length, 2);
  assert.ok(!fs.existsSync(path.join(dir, "old.mp3")), "ไฟล์ระบบเสียงรุ่นเก่าถูกลบ");
});

test("ยังไม่มีแคช → ขอบริการเสียงในเครื่อง ส่งเสียงกลับ และเก็บแคช", async () => {
  synthCalls = [];
  const url = tts.audioUrlFor("ประโยคใหม่ที่ไม่เคยพูด");
  const key = url.match(/([0-9a-f]{32})/)[1];
  const res = fakeRes();
  await tts.handleRequest({ params: { file: `${key}.wav` } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["content-type"], "audio/wav");
  assert.equal(synthCalls.length, 1);
  assert.equal(synthCalls[0].text, "ประโยคใหม่ที่ไม่เคยพูด");
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(fs.existsSync(path.join(tmpDir, "tts-cache", `${key}.wav`)));
});

test("บริการเสียงล่ม → ตอบ 502 (จอจะใช้เสียง Windows แทน)", async () => {
  failSynth = true;
  try {
    const url = tts.audioUrlFor("ประโยคที่บริการเสียงล่ม");
    const res = fakeRes();
    await tts.handleRequest({ params: { file: url.slice(5) } }, res);
    assert.equal(res.statusCode, 502);
  } finally {
    failSynth = false;
  }
});

test("เปลี่ยนเสียงต้นแบบ → ลิงก์เสียงเปลี่ยน (ไม่ใช้แคชของเสียงเก่า)", () => {
  const before = tts.audioUrlFor("ทดสอบเปลี่ยนเสียง");
  fs.mkdirSync(path.join(tmpDir, "voice"), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, "voice", "ref.wav"), "voice");
  fs.writeFileSync(path.join(tmpDir, "voice", "ref.txt"), "สวัสดี");
  const after = tts.audioUrlFor("ทดสอบเปลี่ยนเสียง");
  assert.notEqual(before, after);
});

test("warmUp สร้างเสียงประโยคที่ใช้บ่อยเก็บไว้ล่วงหน้า และข้ามที่มีแล้ว", async () => {
  synthCalls = [];
  const r1 = await tts.warmUp(["ครับ ว่ายังไงครับ", "สวัสดีครับ"], { pollMs: 10 });
  assert.equal(r1.made, 2);
  const r2 = await tts.warmUp(["ครับ ว่ายังไงครับ"], { pollMs: 10 });
  assert.equal(r2.made, 0);
});

test("cleanup", () => {
  mock.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("ท่อนแรกสั้นจิ๋วรวมกับท่อนถัดไป ไม่ให้เงียบค้างกลางประโยค", () => {
  const long = "โรงเรียนชลประทานวิทยาเป็นโรงเรียนเอกชนในระบบที่เปิดสอนตั้งแต่ระดับเตรียมอนุบาล";
  const parts = tts.splitForTts(`ครับ ${long} ถึงมัธยมศึกษาปีที่หกนะครับ`);
  assert.ok(parts[0].startsWith("ครับ โรงเรียน"));
  assert.equal(parts.join(" "), `ครับ ${long} ถึงมัธยมศึกษาปีที่หกนะครับ`);
});
