// ค้นแบบตัวอักษรภาษาไทย (สำรองเมื่อไม่มี embedding) — ข้อ 9.1
const POLITE_PARTICLES = ["ครับ", "ค่ะ", "คะ", "นะ", "จ้ะ", "หน่อย"];

export function normalizeThai(text) {
  if (!text) return "";
  let out = text.replace(/\s+/g, "");
  out = out.replace(/[.,!?"'`()\[\]{}:;ๆฯ]/g, "");
  for (const p of POLITE_PARTICLES) {
    out = out.split(p).join("");
  }
  return out.toLowerCase();
}

let segmenter = null;
function getSegmenter() {
  if (segmenter) return segmenter;
  try {
    segmenter = new Intl.Segmenter("th", { granularity: "word" });
  } catch {
    segmenter = null;
  }
  return segmenter;
}

export function keywords(text) {
  const norm = normalizeThai(text);
  const seg = getSegmenter();
  if (!seg) return [norm];
  const words = [];
  for (const { segment, isWordLike } of seg.segment(text)) {
    if (isWordLike === false) continue;
    const w = normalizeThai(segment);
    if (w) words.push(w);
  }
  return words.length ? words : [norm];
}

function bigrams(s) {
  const grams = [];
  for (let i = 0; i < s.length - 1; i++) grams.push(s.slice(i, i + 2));
  if (grams.length === 0 && s.length > 0) grams.push(s);
  return grams;
}

export function bigramDice(a, b) {
  const na = normalizeThai(a);
  const nb = normalizeThai(b);
  if (!na && !nb) return 1;
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ga = bigrams(na);
  const gb = bigrams(nb);
  const mapB = new Map();
  for (const g of gb) mapB.set(g, (mapB.get(g) || 0) + 1);
  let matches = 0;
  for (const g of ga) {
    const c = mapB.get(g);
    if (c > 0) {
      matches++;
      mapB.set(g, c - 1);
    }
  }
  return (2 * matches) / (ga.length + gb.length);
}

function wordOverlap(a, b) {
  const wa = new Set(keywords(a));
  const wb = new Set(keywords(b));
  if (wa.size === 0 && wb.size === 0) return 1;
  if (wa.size === 0 || wb.size === 0) return 0;
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  return (2 * inter) / (wa.size + wb.size);
}

/** คะแนนความคล้ายระหว่างข้อความ 0..1 */
export function similarity(a, b) {
  const dice = bigramDice(a, b);
  const overlap = wordOverlap(a, b);
  return 0.5 * dice + 0.5 * overlap;
}

/** สัดส่วนของคำถามที่พบในข้อความ ถ่วงน้ำหนักให้ชิ้นที่หายาก (terms ของแต่ละข้อความเป็น Set) */
function coverage(queryTerms, docs) {
  const terms = [...new Set(queryTerms)];
  const weight = terms.map((t) => {
    const df = docs.reduce((n, d) => n + (d.has(t) ? 1 : 0), 0);
    return Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
  });
  const total = weight.reduce((a, b) => a + b, 0) || 1;
  return docs.map((d) => terms.reduce((sum, t, i) => sum + (d.has(t) ? weight[i] : 0), 0) / total);
}

/**
 * คะแนนค้นข้อมูล 0..1 ของคำถามกับข้อความหลายท่อน — ดูว่าท่อนไหนมีคำในคำถามครบกว่า
 * ไม่หักคะแนนท่อนยาว (ต่างจาก similarity) และคำที่มีแทบทุกท่อน เช่น "โรงเรียน" มีผลน้อย
 */
export function rankTexts(query, texts) {
  const byWord = coverage(keywords(query), texts.map((t) => new Set(keywords(t))));
  const byGram = coverage(bigrams(normalizeThai(query)), texts.map((t) => new Set(bigrams(normalizeThai(t)))));
  return texts.map((_, i) => 0.5 * byWord[i] + 0.5 * byGram[i]);
}

/** หาข้อความที่คล้ายที่สุดใน candidates: [{text, ...}] คืน {item, score} หรือ null */
export function bestMatch(query, candidates, getText) {
  let best = null;
  for (const item of candidates) {
    const text = getText ? getText(item) : item.text;
    const score = similarity(query, text);
    if (!best || score > best.score) best = { item, score };
  }
  return best;
}

export default { normalizeThai, keywords, bigramDice, similarity, rankTexts, bestMatch };
