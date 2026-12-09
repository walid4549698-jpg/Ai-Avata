// บั๊ก 3: ค้นแบบเวกเตอร์ไม่ได้ผล ต้องถอยไปค้นด้วยคำ ไม่คืนผลว่าง
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

let embedCalls = 0;
let embedReply = [1, 0, 0];
const mockServer = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    embedCalls++;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ data: [{ embedding: embedReply }] }));
  });
});
await new Promise((resolve) => mockServer.listen(0, resolve));

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "avatar-retr-fb-"));
process.env.DATA_DIR = tmpDir;
process.env.LLM_BASE_URL = `http://127.0.0.1:${mockServer.address().port}/v1`;
process.env.LLM_TIMEOUT_MS = "5000";
fs.mkdirSync(path.join(tmpDir, "index"), { recursive: true });

const { saveIndex } = await import("../src/rag/vector-store.js");
const { retrieveTopK } = await import("../src/rag/retriever.js");

const NURSE = "ห้องพยาบาลอยู่ใกล้ห้องประชาสัมพันธ์ อาคาร 1";
const PHONE = "โทรติดต่อโรงเรียน 02-123-4567";
const SPORT = "งานกีฬาสีจัดทุกปลายปีการศึกษา";
const item = (source, text, vector) => ({ source, text, preview: text, kind: "knowledge", vector });

test("usedEmbeddings แต่เวกเตอร์เป็น null ทั้งหมด -> ค้นด้วยคำ ได้ผล", async () => {
  embedCalls = 0;
  saveIndex({
    builtAt: null,
    usedEmbeddings: true,
    items: [item("k#0", NURSE, null), item("k#1", PHONE, null)],
  });
  const r = await retrieveTopK("ห้องพยาบาลอยู่ไหน", 4);
  assert.ok(r.length > 0);
  assert.equal(r[0].source, "k#0");
  assert.equal(embedCalls, 0, "ไม่มีเวกเตอร์ให้เทียบ ไม่ต้องเรียก embed");
});

test("มีเวกเตอร์บางส่วน -> ผลรวมทั้งแบบเวกเตอร์และแบบคำ", async () => {
  saveIndex({
    builtAt: null,
    usedEmbeddings: true,
    items: [
      item("v#0", PHONE, [1, 0, 0]),
      item("v#1", SPORT, [0.9, 0.1, 0]),
      item("v#2", "ข้อความอื่น", [0.8, 0.2, 0]),
      item("n#0", NURSE, null),
    ],
  });
  const r = await retrieveTopK("ห้องพยาบาลอยู่ไหน", 4);
  const sources = r.map((x) => x.source);
  assert.ok(sources.includes("n#0"), "ท่อนที่ไม่มีเวกเตอร์ต้องค้นเจอด้วยคำ");
  assert.ok(sources.some((s) => s.startsWith("v#")));
  assert.ok(r.length <= 4);
});

test("query embedding ผิดรูป -> ค้นด้วยคำทั้งหมด", async () => {
  embedReply = [];
  saveIndex({
    builtAt: null,
    usedEmbeddings: true,
    items: [item("v#0", PHONE, [1, 0, 0]), item("v#1", NURSE, [0, 1, 0])],
  });
  const r = await retrieveTopK("ห้องพยาบาลอยู่ไหน", 4);
  assert.equal(r[0].source, "v#1");
  embedReply = [1, 0, 0];
});

test("ไม่มีท่อนไหนไม่มีเวกเตอร์ -> ใช้ผลเวกเตอร์ล้วนเหมือนเดิม", async () => {
  saveIndex({
    builtAt: null,
    usedEmbeddings: true,
    items: [item("v#0", PHONE, [1, 0, 0]), item("v#1", NURSE, [0, 1, 0])],
  });
  const r = await retrieveTopK("ห้องพยาบาลอยู่ไหน", 1);
  assert.deepEqual(r.map((x) => x.source), ["v#0"]);
});

test("cleanup", () => {
  mockServer.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
