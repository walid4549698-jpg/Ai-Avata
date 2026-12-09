// รวมผลค้นหา (สคริปต์ + ความรู้) — ข้อ 9.2
import { loadIndex, searchVectors } from "./vector-store.js";
import { similarity } from "./lexical.js";
import { embedTexts } from "../llm.js";

/** หาคำถามในสคริปต์ที่ตรงที่สุด คืน {entryId, score, entry} หรือ null */
export function matchScript(query, scriptData) {
  if (!scriptData || !Array.isArray(scriptData.entries)) return null;
  let best = null;
  for (const entry of scriptData.entries) {
    for (const q of entry.questions || []) {
      const score = similarity(query, q);
      if (!best || score > best.score) best = { entryId: entry.id, score, entry };
    }
  }
  return best;
}

/** ค้น top-k ท่อนความรู้/สคริปต์แบบ guide สำหรับโหมด rag/hybrid */
export async function retrieveTopK(query, topK) {
  const index = loadIndex();
  const candidates = (index.items || []).filter(
    (it) => it.kind === "knowledge" || it.entryMode === "guide"
  );
  if (candidates.length === 0) return [];

  if (index.usedEmbeddings) {
    try {
      const [queryVector] = await embedTexts([query]);
      const scored = searchVectors(candidates, queryVector, topK);
      return scored.map(({ item, score }) => ({ source: item.source, text: item.text, preview: item.preview, score }));
    } catch {
      // fallback ไปใช้ lexical ด้านล่าง
    }
  }

  const scored = candidates
    .map((item) => ({ item, score: similarity(query, item.text) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
  return scored.map(({ item, score }) => ({ source: item.source, text: item.text, preview: item.preview, score }));
}

export default { matchScript, retrieveTopK };
