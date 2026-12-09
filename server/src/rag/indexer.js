// สร้างดัชนี embedding (ข้อ 9.1)
import { listScripts, readScript } from "../store/scripts.js";
import { listKnowledge, readKnowledgeAnyExt, chunkText, isPersona } from "../store/knowledge.js";
import { hashContent, loadIndex, saveIndex, cosineSimilarity } from "./vector-store.js";
import { embedTexts } from "../llm.js";

const BATCH_SIZE = 32;

/** รวบรวมรายการที่ต้องฝัง embedding: questions ของสคริปต์ (ทุก entry) + ท่อนความรู้ (ไม่รวม persona) */
export function collectItems() {
  const items = [];
  for (const { name } of listScripts()) {
    const data = readScript(name);
    if (!data) continue;
    for (const entry of data.entries || []) {
      for (const q of entry.questions || []) {
        items.push({
          source: `script:${name}:${entry.id}`,
          text: q,
          preview: (entry.answers || [])[0] || q,
          kind: "script",
          scriptName: name,
          entryId: entry.id,
          entryMode: entry.mode,
        });
      }
    }
  }
  for (const { name } of listKnowledge()) {
    if (isPersona(name)) continue;
    const text = readKnowledgeAnyExt(name) || "";
    const chunks = chunkText(text);
    chunks.forEach((chunk, i) => {
      items.push({
        source: `knowledge:${name}#${i}`,
        text: chunk,
        preview: chunk.slice(0, 160),
        kind: "knowledge",
        knowledgeName: name,
      });
    });
  }
  return items;
}

function isValidVector(v) {
  return Array.isArray(v) && v.length > 0;
}

// ประโยคไทยสองประโยคที่ความหมายต่างกันชัดเจน ใช้ตรวจว่าโมเดล embedding แยกภาษาไทยได้ไหม
const THAI_PROBE = ["ห้องพยาบาลอยู่ที่ไหน", "วันนี้อากาศร้อนมาก"];
const SAME_VECTOR_THRESHOLD = 0.995;

/**
 * โมเดลที่ไม่รู้จักตัวอักษรไทย (เช่น nomic-embed-text) แปลงทุกประโยคไทยเป็นเวกเตอร์เดียวกัน
 * ทำให้ค้นแบบเวกเตอร์ได้ผลมั่ว — คืน false ถ้าโมเดลแยกสองประโยคข้างบนไม่ออก (โยน error ถ้าเรียกไม่ได้)
 */
export async function embedderSupportsThai() {
  const [a, b] = await embedTexts(THAI_PROBE);
  if (!isValidVector(a) || !isValidVector(b)) return false;
  return cosineSimilarity(a, b) < SAME_VECTOR_THRESHOLD;
}

export async function buildIndex() {
  const items = collectItems();
  const prev = loadIndex();
  // จำเฉพาะเวกเตอร์ที่สร้างสำเร็จจริง — ค่าว่าง (null) จากรอบที่ล้มเหลวจะได้ถูกสร้างใหม่
  const prevByHash = new Map();
  for (const it of prev.items || []) {
    if (isValidVector(it.vector)) prevByHash.set(it.hash, it.vector);
  }

  const withHash = items.map((it) => ({ ...it, hash: hashContent(it.text) }));
  const seen = new Set();
  const toEmbed = withHash.filter((it) => {
    if (prevByHash.has(it.hash) || seen.has(it.hash)) return false;
    seen.add(it.hash);
    return true;
  });

  let embeddingUnsupported = false;
  if (withHash.length > 0) {
    try {
      embeddingUnsupported = !(await embedderSupportsThai());
    } catch {
      // เรียก embedding ไม่ได้ — ข้ามการสร้างเวกเตอร์ใหม่รอบนี้ (เก็บของเดิมที่ใช้ได้ไว้)
      toEmbed.length = 0;
    }
  }
  if (embeddingUnsupported) {
    // โมเดลใช้กับภาษาไทยไม่ได้ ทิ้งเวกเตอร์ทั้งหมด ให้ระบบค้นด้วยคำแทน
    prevByHash.clear();
    toEmbed.length = 0;
  }

  if (toEmbed.length > 0) {
    try {
      for (let i = 0; i < toEmbed.length; i += BATCH_SIZE) {
        const batch = toEmbed.slice(i, i + BATCH_SIZE);
        const vectors = await embedTexts(batch.map((b) => b.text));
        batch.forEach((b, j) => {
          const v = Array.isArray(vectors) ? vectors[j] : null;
          if (isValidVector(v)) prevByHash.set(b.hash, v);
        });
      }
    } catch {
      // ล้มเหลวกลางทาง — เก็บเวกเตอร์ที่ได้มาแล้วไว้ ส่วนที่เหลือเป็น null แล้วรอบหน้าค่อยสร้างใหม่
    }
  }

  const finalItems = withHash.map((it) => ({
    ...it,
    vector: prevByHash.get(it.hash) || null,
  }));
  const missingVectors = finalItems.filter((it) => !it.vector).length;
  const usedEmbeddings = finalItems.length > 0 && missingVectors < finalItems.length;

  const builtAt = new Date().toISOString();
  saveIndex({ builtAt, usedEmbeddings, embeddingUnsupported, items: finalItems });
  return { chunks: finalItems.length, builtAt, usedEmbeddings, missingVectors, embeddingUnsupported };
}

export default { buildIndex, collectItems, embedderSupportsThai };
