// เก็บเวกเตอร์ในไฟล์ JSON + ค้นด้วย cosine (ข้อ 9.1)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import config from "../config.js";

function indexPath() {
  return path.join(config.dataDir, "index", "vectors.json");
}

export function hashContent(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

export function loadIndex() {
  const file = indexPath();
  if (!fs.existsSync(file)) return { builtAt: null, items: [] };
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return { builtAt: null, items: [] };
  }
}

export function saveIndex(indexData) {
  const dir = path.join(config.dataDir, "index");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(indexPath(), JSON.stringify(indexData), "utf8");
}

export function cosineSimilarity(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** ค้น top-k จาก items ที่มี vector โดยเทียบกับ queryVector */
export function searchVectors(items, queryVector, topK) {
  const scored = items
    .filter((it) => Array.isArray(it.vector))
    .map((it) => ({ item: it, score: cosineSimilarity(it.vector, queryVector) }));
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

export default { hashContent, loadIndex, saveIndex, cosineSimilarity, searchVectors };
