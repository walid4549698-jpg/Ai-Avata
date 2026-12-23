// รวมผลค้นหา (สคริปต์ + ความรู้) — ข้อ 9.2
import { loadIndex, searchVectors } from "./vector-store.js";
import { similarity, rankTexts } from "./lexical.js";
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

function toResult({ item, score }) {
  return { source: item.source, text: item.text, preview: item.preview, score };
}

function lexicalSearch(items, query, topK) {
  const scores = rankTexts(query, items.map((it) => it.text));
  return items
    .map((item, i) => ({ item, score: scores[i] }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

/** ค้น top-k ท่อนความรู้/สคริปต์แบบ guide สำหรับโหมด rag/hybrid */
export async function retrieveTopK(query, topK) {
  const index = loadIndex();
  const candidates = (index.items || []).filter(
    (it) => it.kind === "knowledge" || it.entryMode === "guide"
  );
  if (candidates.length === 0) return [];

  const withVec = candidates.filter((it) => Array.isArray(it.vector) && it.vector.length > 0);
  const noVec = candidates.filter((it) => !(Array.isArray(it.vector) && it.vector.length > 0));

  if (index.usedEmbeddings && withVec.length > 0) {
    let queryVector = null;
    try {
      [queryVector] = await embedTexts([query]);
    } catch {
      queryVector = null;
    }
    if (Array.isArray(queryVector) && queryVector.length > 0) {
      const byVector = searchVectors(withVec, queryVector, topK);
      if (byVector.length > 0) {
        // ท่อนที่ยังไม่มีเวกเตอร์ใช้ค้นด้วยคำแทน คะแนนคนละสเกลจึงไม่เอามาเรียงรวมกัน
        // แต่กันที่ไว้ให้ไม่เกินครึ่งหนึ่ง (อย่างน้อย 1) เพื่อไม่ให้ข้อมูลส่วนนั้นหายไปจากการค้นเลย
        const lexHits = lexicalSearch(noVec, query, topK).filter((r) => r.score > 0);
        const lexSlots = topK >= 2 ? Math.min(lexHits.length, Math.floor(topK / 2)) : 0;
        const vecSlots = Math.max(0, topK - lexSlots);
        return [...byVector.slice(0, vecSlots), ...lexHits.slice(0, lexSlots)].map(toResult);
      }
    }
  }

  // ไม่มีเวกเตอร์ใช้ได้ / ฝังคำถามไม่สำเร็จ / ค้นแบบเวกเตอร์ไม่ได้ผล — ค้นด้วยคำทั้งหมด
  return lexicalSearch(candidates, query, topK).map(toResult);
}

export default { matchScript, retrieveTopK };
