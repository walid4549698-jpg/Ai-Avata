import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "avatar-retriever-"));
process.env.DATA_DIR = tmpDir;
fs.mkdirSync(path.join(tmpDir, "index"), { recursive: true });

const { saveIndex } = await import("../src/rag/vector-store.js");
const { retrieveTopK } = await import("../src/rag/retriever.js");

test("retrieveTopK คืนทั้ง text (เนื้อหาเต็ม) และ preview", async () => {
  const longText = "ข้อมูลโรงเรียน ".repeat(40); // ยาวกว่า preview 160 ตัวอักษรแน่นอน
  saveIndex({
    builtAt: new Date().toISOString(),
    usedEmbeddings: false,
    items: [
      {
        source: "knowledge:school-info#0",
        text: longText,
        preview: longText.slice(0, 160),
        kind: "knowledge",
      },
    ],
  });

  const chunks = await retrieveTopK("ข้อมูลโรงเรียน", 4);
  assert.ok(chunks.length > 0);
  assert.equal(chunks[0].text, longText);
  assert.ok(chunks[0].text.length > chunks[0].preview.length);
});

test("cleanup", () => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
