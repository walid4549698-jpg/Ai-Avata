import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// ตั้ง DATA_DIR เป็นโฟลเดอร์ชั่วคราวก่อน import config.js (อ่าน env ครั้งแรกที่ import)
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "avatar-knowledge-"));
process.env.DATA_DIR = tmpDir;
fs.mkdirSync(path.join(tmpDir, "knowledge"), { recursive: true });

const knowledge = await import("../src/store/knowledge.js");

test("parseExtQuery: ไม่ใส่ = md, md/txt ผ่าน, อื่นๆ = null", () => {
  assert.equal(knowledge.parseExtQuery(undefined), ".md");
  assert.equal(knowledge.parseExtQuery(""), ".md");
  assert.equal(knowledge.parseExtQuery("md"), ".md");
  assert.equal(knowledge.parseExtQuery("txt"), ".txt");
  assert.equal(knowledge.parseExtQuery("pdf"), null);
});

test("writeKnowledge + readKnowledge: name ไม่มีนามสกุล, อ่านตาม ext ที่ระบุ", () => {
  knowledge.writeKnowledge("test-note", ".md", "สวัสดีครับ");
  assert.equal(knowledge.readKnowledge("test-note", ".md"), "สวัสดีครับ");
  assert.equal(knowledge.readKnowledge("test-note", ".txt"), null);
});

test("ไฟล์ชื่อเดียวกันแต่นามสกุลต่างกันอยู่ได้พร้อมกัน", () => {
  knowledge.writeKnowledge("dual", ".md", "เนื้อหา md");
  knowledge.writeKnowledge("dual", ".txt", "เนื้อหา txt");
  assert.equal(knowledge.readKnowledge("dual", ".md"), "เนื้อหา md");
  assert.equal(knowledge.readKnowledge("dual", ".txt"), "เนื้อหา txt");
});

test("listKnowledge คืน {name, ext, size, updatedAt} โดย name ไม่มีนามสกุล", () => {
  knowledge.writeKnowledge("list-check", ".txt", "abc");
  const list = knowledge.listKnowledge();
  const item = list.find((i) => i.name === "list-check");
  assert.ok(item);
  assert.equal(item.ext, "txt");
  assert.equal(typeof item.size, "number");
  assert.ok(item.updatedAt);
});

test("validateKnowledgeInput: ext ไม่ถูกต้อง (null จาก parseExtQuery) ถูกปฏิเสธ", () => {
  const errors = knowledge.validateKnowledgeInput("test-note", null, "เนื้อหา");
  assert.ok(errors.length > 0);
});

test("deleteKnowledge ลบตามนามสกุลที่ระบุเท่านั้น", () => {
  knowledge.writeKnowledge("del-check", ".md", "a");
  knowledge.writeKnowledge("del-check", ".txt", "b");
  assert.equal(knowledge.deleteKnowledge("del-check", ".md"), true);
  assert.equal(knowledge.readKnowledge("del-check", ".md"), null);
  assert.equal(knowledge.readKnowledge("del-check", ".txt"), "b");
  assert.equal(knowledge.deleteKnowledge("del-check", ".md"), false);
});

test("cleanup", () => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("ท่อนที่หลุดจากหัวข้อได้หัวข้อนำหน้า และไม่ใส่ซ้ำ", async () => {
  const { chunkText } = await import("../src/store/knowledge.js");
  const long = "ก".repeat(300);
  const chunks = chunkText(`# เรื่อง\r\n\r\n## อาคาร\r\n${long}\r\n\r\nมีห้องดนตรี ${long}`);
  assert.equal(chunks.length, 2);
  assert.ok(chunks[1].startsWith("## อาคาร\nมีห้องดนตรี"));
  for (const c of chunks) assert.equal(c.split("## อาคาร").length - 1, 1);
});
