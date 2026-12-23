// ค้นข้อมูลด้วยคำในไฟล์ความรู้ยาว ๆ — ท่อนที่มีคำตอบต้องอยู่ในอันดับที่ส่งให้เอไอ
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { rankTexts } from "../src/rag/lexical.js";
import { chunkText } from "../src/store/knowledge.js";

const chunks = chunkText(fs.readFileSync(new URL("../../data/knowledge/school-info.md", import.meta.url), "utf8"));
const top = (q, k = 4) => {
  const s = rankTexts(q, chunks);
  return chunks.map((text, i) => ({ text, score: s[i] })).sort((a, b) => b.score - a.score).slice(0, k);
};

test("คำถามที่ถามบ่อยค้นเจอท่อนที่มีคำตอบ", () => {
  for (const [q, want] of [
    ["เบอร์โทรโรงเรียนอะไร", "โทร "],
    ["รางวัลที่โรงเรียนได้รับ", "รางวัล"],
    ["วันสถาปนาโรงเรียนวันไหน", "วันสถาปนา"],
    ["ห้องพยาบาลอยู่ไหน", "ห้องพยาบาล"],
  ]) assert.ok(top(q).some((c) => c.text.includes(want)), q);
});

test("คะแนนอยู่ในช่วง 0..1 และคำที่ไม่มีในข้อมูลได้คะแนนต่ำกว่า", () => {
  for (const c of top("เบอร์โทรโรงเรียนอะไร", 99)) assert.ok(c.score >= 0 && c.score <= 1);
  assert.deepEqual(rankTexts("xyz", ["กขค", "งจฉ"]), [0, 0]);
});
