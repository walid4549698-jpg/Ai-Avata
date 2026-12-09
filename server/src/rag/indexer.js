// สร้างดัชนี embedding (ข้อ 9.1)
import { listScripts, readScript } from "../store/scripts.js";
import { listKnowledge, readKnowledgeAnyExt, chunkText, isPersona } from "../store/knowledge.js";
import { hashContent, loadIndex, saveIndex } from "./vector-store.js";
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

export async function buildIndex() {
  const items = collectItems();
  const prev = loadIndex();
  const prevByHash = new Map();
  for (const it of prev.items || []) prevByHash.set(it.hash, it.vector);

  const withHash = items.map((it) => ({ ...it, hash: hashContent(it.text) }));
  const toEmbed = withHash.filter((it) => !prevByHash.has(it.hash));

  let usedEmbeddings = true;
  if (toEmbed.length > 0) {
    try {
      for (let i = 0; i < toEmbed.length; i += BATCH_SIZE) {
        const batch = toEmbed.slice(i, i + BATCH_SIZE);
        const vectors = await embedTexts(batch.map((b) => b.text));
        batch.forEach((b, j) => {
          prevByHash.set(b.hash, vectors[j]);
        });
      }
    } catch {
      usedEmbeddings = false;
    }
  }

  const finalItems = withHash.map((it) => ({
    ...it,
    vector: usedEmbeddings ? prevByHash.get(it.hash) || null : null,
  }));

  const builtAt = new Date().toISOString();
  saveIndex({ builtAt, usedEmbeddings, items: finalItems });
  return { chunks: finalItems.length, builtAt, usedEmbeddings };
}

export default { buildIndex, collectItems };
