// เรียก LM Studio (chat + embeddings) — ข้อ 9.3
import config from "./config.js";

export const EMOTIONS = ["neutral", "happy", "surprised", "sad"];

export const ERROR_MESSAGES = {
  unreachable: "ตอนนี้สมองของน้องบอทยังไม่พร้อม รอสักครู่นะครับ",
  timeout: "ขอโทษครับ คิดนานไปหน่อย ลองถามใหม่อีกครั้งนะครับ",
  no_model: "ยังไม่ได้เปิดสมองของน้องบอทเลยครับ",
  empty: "ขอโทษครับ น้องบอทยังตอบข้อนี้ไม่ได้ ลองถามใหม่อีกครั้งนะครับ",
};

/** ใส่ reasoning_effort ลงในคำขอ (ถ้าตั้งค่าไว้) เพื่อไม่ให้โมเดลใช้โควตาโทเคนไปกับการคิดจนไม่เหลือคำตอบ */
export function withReasoning(body, effort = config.llmReasoningEffort) {
  if (typeof effort === "string" && effort.trim()) body.reasoning_effort = effort.trim();
  return body;
}

async function postJson(url, body, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/** ลบแท็ก <think>, อีโมจิ, *, # และตัดความยาว ไม่เกิน 400 ตัวอักษร */
export function sanitizeReply(text) {
  let out = typeof text === "string" ? text : String(text ?? "");
  out = out.replace(/<think>[\s\S]*?<\/think>/gi, "");
  // <think> ที่ไม่มีแท็กปิด (คำตอบถูกตัดกลางความคิด) — ตัดทิ้งตั้งแต่ <think> ไปจนจบ
  out = out.replace(/<think>[\s\S]*$/i, "");
  out = out.replace(/[*#]/g, "");
  // รายการเป็นข้อ ๆ / ขึ้นบรรทัดใหม่ → ประโยคต่อเนื่อง (ใช้พูด ไม่ใช่อ่าน)
  out = out.replace(/^[ \t]*[-•][ \t]+/gm, "");
  out = out.replace(/\s+/g, " ");
  // ลบอีโมจิ (ช่วง unicode ของสัญลักษณ์รูปภาพทั่วไป)
  out = out.replace(
    /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/gu,
    ""
  );
  out = out.trim();
  if (out.length > 400) out = out.slice(0, 400);
  return out;
}

/** แปลงข้อความในเครื่องหมายคำพูดของ JSON ที่ไม่สมบูรณ์ให้เป็นข้อความปกติ (\n \" \u0e01 ฯลฯ) */
function unescapeJson(raw) {
  return raw
    .replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\[nrt]/g, " ")
    .replace(/\\(["\\/])/g, "$1")
    .replace(/\\(u[0-9a-f]{0,3})?$/i, ""); // รหัสที่ถูกตัดค้างท้ายข้อความ
}

/** ตัดประโยคที่พูดค้างทิ้ง เหลือถึงคำลงท้ายสุดท้าย — ไม่มีประโยคที่จบเลยคืน "" */
function keepFinished(text) {
  const ends = [...text.matchAll(/(?:ครับ|ค่ะ|คะ|[.!?])(?=\s|$)/g)];
  const last = ends[ends.length - 1];
  return last ? text.slice(0, last.index + last[0].length) : "";
}

/** แกะคำตอบจาก JSON ที่พัง (ถูกตัดกลางทาง / มีเครื่องหมายคำพูดหรือขึ้นบรรทัดดิบข้างใน) */
function salvageReply(content) {
  const head = /["']?reply["']?\s*:\s*"/i.exec(content);
  // ไม่มีช่อง reply: ข้อความธรรมดาใช้ได้เลย แต่เศษ JSON ห้ามหลุดไปถึงจอ
  if (!head) return /^\s*(?:```|[{[])/.test(content) ? "" : content;
  const rest = content.slice(head.index + head[0].length);
  const end = /"\s*(?:,\s*["']?emotion["']?\s*:|\}\s*(?:```\s*)?$)/i.exec(rest);
  return end ? unescapeJson(rest.slice(0, end.index)) : keepFinished(unescapeJson(rest));
}

function parseObject(text) {
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

/** แกะคำตอบของโมเดล — reply ว่าง = ใช้ไม่ได้ (จะไม่คืนโครง JSON ดิบออกไปให้จอพูด) */
export function parseModelContent(content) {
  const text = String(content ?? "").replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "");
  const parsed = parseObject(text) || parseObject(text.match(/\{[\s\S]*\}/)?.[0] ?? "");
  let reply;
  let emotion;
  if (parsed) {
    reply = typeof parsed.reply === "string" ? parsed.reply : "";
    emotion = parsed.emotion;
    if (/^\s*\{\s*"reply"/.test(reply)) reply = salvageReply(reply); // โมเดลใส่ JSON ซ้อนมาในคำตอบ
  } else {
    reply = salvageReply(text);
    emotion = /["']?emotion["']?\s*:\s*"(\w+)"/i.exec(text)?.[1];
  }
  if (!EMOTIONS.includes(emotion)) emotion = "neutral";
  return { reply: sanitizeReply(reply), emotion };
}

const SCHEMA = {
  type: "json_schema",
  json_schema: {
    name: "avatar_reply",
    strict: true,
    schema: {
      type: "object",
      properties: {
        reply: { type: "string" },
        emotion: { type: "string", enum: EMOTIONS },
      },
      required: ["reply", "emotion"],
      additionalProperties: false,
    },
  },
};

// บางโมเดล (เช่น Gemma) คิดก่อนตอบราว 400 โทเคนแม้สั่งปิด — 600 ไม่พอ คำตอบจะขาดกลางประโยค
// โมเดลที่ตอบเลยใช้แค่ราว 50–150 จึงไม่ช้าลง
const REPLY_MAX_TOKENS = 1200;

// แจ้งในหน้าต่างเปิดระบบเมื่อคำตอบใช้ไม่ได้ (ไม่เกินนาทีละครั้ง) — ไม่พิมพ์เนื้อหาคำตอบ
let lastBadReplyWarnAt = 0;
function warnBadReply(json) {
  if (Date.now() - lastBadReplyWarnAt < 60000) return;
  lastBadReplyWarnAt = Date.now();
  const thinking = json?.usage?.completion_tokens_details?.reasoning_tokens || 0;
  const why = thinking > 100
    ? `โมเดล ${json?.model || ""} คิดก่อนตอบจนโควตาหมด — ปิดโหมดคิด (Thinking) ใน LM Studio หรือเลือกโมเดลอื่นที่เมนู 2`
    : json?.choices?.[0]?.finish_reason === "length"
      ? "คำตอบถูกตัดกลางทาง"
      : "โมเดลตอบผิดรูปแบบ";
  console.warn(`  [เอไอ] ${why}`);
}

/**
 * ถาม LM Studio ด้วย system+user message เดียว ไม่มีประวัติ
 */
export async function askLLM({ systemPrompt, userText, temperature = 0.6 }) {
  const body = {
    model: config.llmChatModel || undefined,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userText },
    ],
    response_format: SCHEMA,
    temperature,
    max_tokens: REPLY_MAX_TOKENS,
    stream: false,
  };
  withReasoning(body);
  const deadline = Date.now() + config.llmTimeoutMs;
  let last = { ok: false, errorKey: "empty" };
  // คำตอบถูกตัด/ผิดรูปแบบจนใช้ไม่ได้ ถามซ้ำหนึ่งครั้งในเวลาที่เหลือ
  for (let attempt = 0; attempt < 2 && deadline - Date.now() > 0; attempt++) {
    const result = await requestReply(body, deadline - Date.now());
    if (result.ok) return result;
    if (result.errorKey !== "empty") return attempt === 0 ? result : last;
    last = result;
  }
  // ใช้คำตอบไม่ได้ (เช่นคิดจนหมดโควตา) — ให้ระบบพูดประโยคสำรองแทนการเงียบหรืออ่านข้อมูลดิบ
  return last;
}

async function requestReply(body, timeoutMs) {
  let res;
  try {
    res = await postJson(`${config.llmBaseUrl}/chat/completions`, body, timeoutMs);
  } catch (err) {
    return { ok: false, errorKey: err.name === "AbortError" ? "timeout" : "unreachable" };
  }
  if (res.status === 404 || res.status === 503) return { ok: false, errorKey: "no_model" };
  if (!res.ok) return { ok: false, errorKey: "unreachable" };
  let json;
  try {
    json = await res.json();
  } catch {
    return { ok: false, errorKey: "unreachable" };
  }
  const content = json?.choices?.[0]?.message?.content;
  if (content === undefined) return { ok: false, errorKey: "no_model" };
  const { reply, emotion } = parseModelContent(content);
  if (!reply) {
    warnBadReply(json);
    return { ok: false, errorKey: "empty" };
  }
  return { ok: true, reply, emotion };
}

/**
 * ถาม LM Studio แล้วขอคำตอบเป็น JSON ตามโครงที่กำหนด (ใช้กับงานอื่นนอกจากตอบคำถาม เช่น ตั้งคำถามเกม/ตรวจคำตอบ)
 * @returns {Promise<{ok:true, data:object}|{ok:false, errorKey:string}>}
 */
export async function askJSON({ systemPrompt, userText, name, schema, temperature = 0.3, maxTokens = 400, timeoutMs = config.llmTimeoutMs }) {
  const body = {
    model: config.llmChatModel || undefined,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userText },
    ],
    response_format: { type: "json_schema", json_schema: { name, strict: true, schema } },
    temperature,
    max_tokens: maxTokens,
    stream: false,
  };
  withReasoning(body);
  let res;
  try {
    res = await postJson(`${config.llmBaseUrl}/chat/completions`, body, timeoutMs);
  } catch (err) {
    return { ok: false, errorKey: err.name === "AbortError" ? "timeout" : "unreachable" };
  }
  if (res.status === 404 || res.status === 503) return { ok: false, errorKey: "no_model" };
  if (!res.ok) return { ok: false, errorKey: "unreachable" };
  try {
    const json = await res.json();
    let content = String(json?.choices?.[0]?.message?.content ?? "");
    content = content.replace(/<think>[\s\S]*?<\/think>/gi, "");
    const m = content.match(/\{[\s\S]*\}/);
    const data = JSON.parse(m ? m[0] : content);
    return data && typeof data === "object" ? { ok: true, data } : { ok: false, errorKey: "empty" };
  } catch {
    return { ok: false, errorKey: "empty" };
  }
}

/** เรียกเขียนคำถามใหม่ (ข้อ 9.4) temperature 0, max_tokens 200, timeout 5s */
export async function rewriteStandalone({ history, newText }) {
  const schema = {
    type: "json_schema",
    json_schema: {
      name: "standalone_question",
      strict: true,
      schema: {
        type: "object",
        properties: { standalone: { type: "string" } },
        required: ["standalone"],
        additionalProperties: false,
      },
    },
  };
  const historyText = history.map((h, i) => `${i + 1}) ${h}`).join("\n");
  const body = {
    model: config.llmChatModel || undefined,
    messages: [
      {
        role: "system",
        content:
          "เขียนข้อความใหม่ให้เป็นคำถามที่เข้าใจได้ในตัวเอง ใช้หัวข้อจากคำถามก่อนหน้าเฉพาะเมื่อจำเป็น ห้ามเพิ่มข้อมูลอื่น ถ้าไม่เกี่ยวกันให้คืนข้อความเดิม",
      },
      {
        role: "user",
        content: `คำถามก่อนหน้า:\n${historyText}\n\nข้อความใหม่: ${newText}`,
      },
    ],
    response_format: schema,
    temperature: 0,
    max_tokens: 200,
    stream: false,
  };
  withReasoning(body);
  try {
    const res = await postJson(`${config.llmBaseUrl}/chat/completions`, body, 5000);
    if (!res.ok) return { ok: false };
    const json = await res.json();
    const content = json?.choices?.[0]?.message?.content;
    const parsed = JSON.parse(content);
    if (typeof parsed.standalone === "string" && parsed.standalone.trim()) {
      return { ok: true, standalone: parsed.standalone.trim() };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

export async function embedTexts(texts) {
  const body = { model: config.llmEmbedModel || undefined, input: texts };
  const res = await postJson(`${config.llmBaseUrl}/embeddings`, body, config.llmTimeoutMs);
  if (!res.ok) throw new Error(`embeddings failed: ${res.status}`);
  const json = await res.json();
  return json.data.map((d) => d.embedding);
}

export async function checkHealth() {
  const result = { reachable: false, chatModel: null, embedModel: null };
  try {
    const res = await fetch(`${config.llmBaseUrl}/models`, { signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const json = await res.json();
      result.reachable = true;
      const models = (json.data || []).map((m) => m.id);
      result.chatModel = config.llmChatModel || models[0] || null;
      result.embedModel = config.llmEmbedModel || null;
    }
  } catch {
    result.reachable = false;
  }
  return result;
}

export default { askLLM, askJSON, rewriteStandalone, embedTexts, checkHealth, sanitizeReply, parseModelContent, withReasoning, ERROR_MESSAGES };
