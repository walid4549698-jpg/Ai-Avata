// เลือกโหมด: script / rag / hybrid (ข้อ 9.2)
import { readScript } from "./store/scripts.js";
import { readKnowledgeAnyExt } from "./store/knowledge.js";
import { matchScript, retrieveTopK } from "./rag/retriever.js";
import { askLLM, ERROR_MESSAGES } from "./llm.js";

const lastAnswerIndex = new Map(); // entryId -> index ที่ใช้ล่าสุด

function pickAnswer(entry) {
  const answers = entry.answers || [];
  if (answers.length === 1) return answers[0];
  const lastIdx = lastAnswerIndex.get(entry.id);
  let idx = Math.floor(Math.random() * answers.length);
  if (answers.length > 1 && idx === lastIdx) {
    idx = (idx + 1) % answers.length;
  }
  lastAnswerIndex.set(entry.id, idx);
  return answers[idx];
}

/** ค้นด้วยบทสนทนาก่อนหน้า+คำถามใหม่ และคำถามใหม่อย่างเดียว สลับกันทีละอันดับ
 *  — ถามต่อก็เจอเรื่องเดิม (ขึ้นก่อน โมเดลเล็กเชื่อท่อนแรก ๆ) ถามเรื่องใหม่ก็ยังเจอเรื่องใหม่ */
async function retrieveWithHistory(text, history, topK) {
  const own = await retrieveTopK(text, topK);
  if (history.length === 0) return own;
  const joined = await retrieveTopK([...history.flatMap((h) => [h.question, h.answer]), text].join(" "), topK);
  const merged = new Map();
  for (let i = 0; i < topK; i++) {
    for (const c of [joined[i], own[i]]) if (c && !merged.has(c.text)) merged.set(c.text, c);
  }
  return [...merged.values()].slice(0, topK + 1);
}

function buildSystemPrompt(chunks, { followUp = false } = {}) {
  const persona = readKnowledgeAnyExt("persona") || "";
  // ใช้เนื้อหาเต็มของท่อน (ไม่ใช่ preview ที่ตัดไว้แค่ 160 ตัวอักษร) ให้ LLM เห็นข้อมูลครบ
  const refs = chunks.length
    ? chunks.map((c, i) => `${i + 1}) ${c.text ?? c.preview}`).join("\n")
    : "(ไม่มีข้อมูลที่เกี่ยวข้อง)";
  return (
    `${persona}\n\n` +
    "ตอบโดยอ้างอิงข้อมูลด้านล่างเท่านั้น ถ้าข้อมูลไม่พอให้บอกว่าไม่ทราบ ห้ามแต่งข้อมูลเอง\n" +
    "ตอบสั้น 1-3 ประโยค ห้ามมีอีโมจิ ห้ามมี * หรือ #\n" +
    "ห้ามเรียกชื่อผู้ถาม และห้ามทวนชื่อ เบอร์โทร หรือข้อมูลส่วนตัวที่ผู้ถามบอกมา\n" +
    (followUp
      ? "คำถามล่าสุดอาจถามต่อจากบทสนทนาก่อนหน้า ให้ใช้บทสนทนานั้นดูว่ากำลังถามถึงเรื่องอะไร " +
        "ถ้าเป็นเรื่องใหม่ให้ตอบเฉพาะเรื่องใหม่ และห้ามพูดว่าผู้ถามเคยถามอะไรมา\n"
      : "") +
    `\n[ข้อมูลอ้างอิง]\n${refs}`
  );
}

/** ตัดฟิลด์ text (เนื้อหาเต็ม) ออกจาก chunks ก่อนส่งให้ผู้ควบคุม/API — แสดงแค่ preview */
function toPublicChunks(chunks) {
  return chunks.map(({ source, preview, score }) => ({ source, preview, score }));
}

/**
 * ตอบคำถามตามโหมดที่ตั้งไว้ — history = บทสนทนาก่อนหน้า (จาก memory.recall)
 * @returns {Promise<{reply, emotion, source, retrieval, error?:boolean}>}
 */
export async function answerQuestion({ text, settings, history = [] }) {
  const started = Date.now();
  const scriptData = readScript(settings.activeScript);
  const scriptMatchResult = scriptData ? matchScript(text, scriptData) : null;
  const scriptMatch = scriptMatchResult
    ? { entryId: scriptMatchResult.entryId, score: scriptMatchResult.score }
    : null;

  if (settings.mode === "script" || settings.mode === "hybrid") {
    if (
      scriptMatchResult &&
      scriptMatchResult.score >= settings.scriptDirectThreshold &&
      scriptMatchResult.entry.mode === "exact"
    ) {
      const entry = scriptMatchResult.entry;
      return {
        reply: pickAnswer(entry),
        emotion: entry.emotion,
        source: "script",
        entryId: entry.id,
        retrieval: { scriptMatch, chunks: [], ms: Date.now() - started },
      };
    }
  }

  if (settings.mode === "script") {
    const fallback = scriptData?.fallback || { reply: "ขอโทษครับ น้องบอทยังไม่ทราบเรื่องนี้ครับ", emotion: "sad" };
    return {
      reply: fallback.reply,
      emotion: fallback.emotion,
      source: "fallback",
      entryId: null,
      retrieval: { scriptMatch, chunks: [], ms: Date.now() - started },
    };
  }

  // rag / hybrid
  const chunks = await retrieveWithHistory(text, history, settings.ragTopK ?? 4);
  const systemPrompt = buildSystemPrompt(chunks, { followUp: history.length > 0 });
  // ถามต่อ: ลดความสุ่มลง โมเดลเล็กจะยึดเรื่องที่คุยอยู่มากขึ้น (ทดลองแล้วตอบถูกเรื่องมากกว่าที่ 0.6)
  const temperature = settings.temperature ?? 0.6;
  const result = await askLLM({ systemPrompt, userText: text, history, temperature: history.length ? Math.min(temperature, 0.2) : temperature });
  const ms = Date.now() - started;

  if (!result.ok) {
    return {
      reply: ERROR_MESSAGES[result.errorKey] || ERROR_MESSAGES.unreachable,
      emotion: "sad",
      source: "fallback",
      entryId: null,
      error: true,
      retrieval: { scriptMatch, chunks: toPublicChunks(chunks), ms },
    };
  }

  return {
    reply: result.reply,
    emotion: result.emotion,
    source: "rag",
    entryId: null,
    retrieval: { scriptMatch, chunks: toPublicChunks(chunks), ms },
  };
}

export { buildSystemPrompt };
export default { answerQuestion, buildSystemPrompt };
