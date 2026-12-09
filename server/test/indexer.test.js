// บั๊ก 2: ดัชนีต้องไม่จำเวกเตอร์ว่างไว้ตลอด และล้มกลางทางต้องเก็บส่วนที่สำเร็จไว้
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

let failFromCall = Infinity; // เรียก embed ครั้งที่เท่านี้ขึ้นไปให้ล้ม
let calls = 0;
let embeddedTexts = [];
let sameVector = false; // จำลองโมเดลที่ไม่รู้จักภาษาไทย (ทุกข้อความได้เวกเตอร์เดียวกัน)
// เวกเตอร์ปลอมที่ต่างกันตามข้อความ (ข้อความต่างกัน -> cosine ต่ำ)
function fakeVector(t) {
  const v = new Array(16).fill(0);
  let h = 0;
  for (const ch of t) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  v[h % 16] = 1;
  v[(h >>> 8) % 16] += 0.5;
  return v;
}
const mockServer = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    calls++;
    if (calls >= failFromCall) {
      res.statusCode = 500;
      return res.end("{}");
    }
    const { input } = JSON.parse(body);
    embeddedTexts.push(...input);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ data: input.map((t) => ({ embedding: sameVector ? [1, 2, 3] : fakeVector(t) })) }));
  });
});
await new Promise((resolve) => mockServer.listen(0, resolve));

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "avatar-indexer-"));
process.env.DATA_DIR = tmpDir;
process.env.LLM_BASE_URL = `http://127.0.0.1:${mockServer.address().port}/v1`;
process.env.LLM_TIMEOUT_MS = "5000";
fs.mkdirSync(path.join(tmpDir, "index"), { recursive: true });
fs.mkdirSync(path.join(tmpDir, "scripts"), { recursive: true });
fs.mkdirSync(path.join(tmpDir, "knowledge"), { recursive: true });
fs.writeFileSync(path.join(tmpDir, "knowledge", "school.md"), "ห้องพยาบาลอยู่ใกล้ห้องประชาสัมพันธ์", "utf8");

const { buildIndex } = await import("../src/rag/indexer.js");
const { loadIndex, saveIndex, hashContent } = await import("../src/rag/vector-store.js");

function reset() {
  calls = 0;
  embeddedTexts = [];
  failFromCall = Infinity;
  sameVector = false;
}

test("ดัชนีเก่าที่เวกเตอร์เป็น null ถูกสร้างใหม่", async () => {
  reset();
  // จำลองไฟล์ดัชนีจากรอบที่ embed ล้มเหลว
  failFromCall = 1;
  const first = await buildIndex();
  assert.equal(first.usedEmbeddings, false);
  assert.ok(loadIndex().items.every((it) => it.vector === null));

  reset();
  const second = await buildIndex();
  assert.equal(second.usedEmbeddings, true);
  assert.equal(second.missingVectors, 0);
  assert.ok(loadIndex().items.every((it) => Array.isArray(it.vector)));
  assert.ok(embeddedTexts.length > 0);
});

test("เวกเตอร์ที่มีอยู่แล้วไม่ถูกสร้างซ้ำ (เรียกแค่ตัวตรวจภาษาไทย 1 ครั้ง)", async () => {
  reset();
  await buildIndex();
  assert.equal(calls, 1);
  assert.equal(embeddedTexts.length, 2);
});

test("ล้มกลางทาง เก็บเวกเตอร์ชุดแรกไว้", async () => {
  reset();
  // ท่อนความรู้เยอะพอให้เกิน 1 batch (32)
  const lines = Array.from({ length: 40 }, (_, i) => `ข้อมูลหัวข้อที่ ${i} `.repeat(30)).join("\n\n");
  fs.writeFileSync(path.join(tmpDir, "knowledge", "many.md"), lines, "utf8");
  failFromCall = 3; // ครั้งที่ 1 = ตัวตรวจภาษาไทย, ครั้งที่ 2 = batch แรก, ครั้งที่ 3 = ล้ม
  // ล้างเวกเตอร์เดิมเพื่อให้ต้องสร้างใหม่ทั้งหมด
  saveIndex({ builtAt: null, usedEmbeddings: false, items: [] });
  const r = await buildIndex();
  const items = loadIndex().items;
  const withVec = items.filter((it) => Array.isArray(it.vector)).length;
  assert.ok(withVec > 0, "ต้องมีเวกเตอร์ที่ได้จาก batch แรก");
  assert.ok(r.missingVectors > 0, "batch ที่ล้มต้องเป็น null");
  assert.equal(r.usedEmbeddings, true);
  assert.equal(withVec + r.missingVectors, items.length);
});

test("เวกเตอร์ผิดรูปจาก server ถือว่าไม่มี", async () => {
  reset();
  saveIndex({
    builtAt: null,
    usedEmbeddings: true,
    items: [{ hash: hashContent("x"), vector: [] }],
  });
  fs.rmSync(path.join(tmpDir, "knowledge", "many.md"));
  const r = await buildIndex();
  assert.equal(r.missingVectors, 0);
});

test("โมเดลที่แยกภาษาไทยไม่ได้ -> ไม่ใช้เวกเตอร์เลย", async () => {
  reset();
  await buildIndex(); // มีเวกเตอร์ดีอยู่ก่อน
  reset();
  sameVector = true;
  const r = await buildIndex();
  assert.equal(r.embeddingUnsupported, true);
  assert.equal(r.usedEmbeddings, false);
  assert.ok(loadIndex().items.every((it) => it.vector === null));
  assert.equal(calls, 1, "ตรวจแล้วไม่ผ่าน ไม่ต้องสร้างเวกเตอร์ต่อ");
});

test("cleanup", () => {
  mockServer.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
