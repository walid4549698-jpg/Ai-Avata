// เกมตอบคำถามชิงรางวัล — ถามจากคลังที่เตรียมไว้ (data/quiz/*.json มีตัวเลือก)
// ถ้ายังไม่มีคลัง เอไอตั้งคำถามเองจากไฟล์ความรู้ (data/knowledge/*.md) แล้วตรวจคำตอบ
// เริ่มเมื่อมีคนพูดขอเล่น (คำใน quizStartWords) ระหว่างเกมยังคุยเรื่องอื่นได้ แล้วจะกลับมาถามข้อเดิม
// ตอบสิ่งที่ไม่มีในตัวเลือก (เช่น "ลิโดเคน") = ตอบผิด เฉลยแล้วไปข้อถัดไป ไม่ใช่คำถามใหม่
// ฟังไม่ออกว่าตอบอะไร ให้ตอบใหม่ได้ 1 ครั้ง แล้วเฉลยและไปข้อถัดไป (เกมต้องเดินต่อเสมอ)
// ตอบถูกครบตามเกณฑ์ = ชนะ → แจ้งผู้ควบคุมให้นำรางวัลมาให้
import { listKnowledge, readKnowledgeAnyExt, chunkText, isPersona } from "./store/knowledge.js";
import { askJSON, sanitizeReply } from "./llm.js";
import { politeMale } from "./guard.js";
import { coreAnswer } from "./thai-sound.js";
import { loadBank, spokenChoices, spokenAnswer, pickedChoice, pickedMany, isKnownWrong, outOfRange } from "./quiz-bank.js";
import {
  quizRules,
  roundOutcome,
  describeRules,
  fillTemplate,
  quickMatch,
  isStartRequest as matchesStartWords,
  isQuitText,
  isRepeatText,
  isGiveUpText,
  looksLikeQuestion,
  isHesitation,
  asksMeaning,
  QUIZ_DEFAULTS,
} from "./quiz-rules.js";

const IDLE_MS = 90 * 1000; // ไม่มีใครตอบนานเกินนี้ = เกมจบเอง (ผู้เล่นเดินไปแล้ว)
const MIN_CHUNK_CHARS = 40;
// ต่อคำถามหนึ่งข้อ
const MAX_MISSES = 2; // ฟังไม่ออก ครบเท่านี้ = นับว่าไม่ถูก เฉลยแล้วไปต่อ
const MAX_ASIDES = 2; // คุยเรื่องอื่นแล้วกลับมาถามข้อเดิม เกินนี้ = จบเกม
const MAX_REPEATS = 3; // ขอฟังคำถามซ้ำ เกินนี้ = นับเหมือนฟังไม่ออก
const SHORT_ANSWER = 30; // ข้อความสั้นไม่เกินกี่ตัวอักษร จึงถือว่าเป็นคำตอบ แม้เอไอจะบอกว่าไม่ใช่

// ทดสอบแทนที่ได้ (ไม่ต้องมี LM Studio จริง)
const deps = { askJSON, now: () => Date.now(), random: Math.random };
export function _setDeps(patch) {
  Object.assign(deps, patch);
}

const games = new Map(); // displayId -> game
const recentSources = []; // ท่อนข้อมูลที่เพิ่งใช้ตั้งคำถาม (กันถามซ้ำ ๆ ข้ามผู้เล่น)

function getGame(displayId) {
  const g = games.get(displayId);
  if (!g) return null;
  if (deps.now() - g.lastAt > IDLE_MS) {
    games.delete(displayId);
    return null;
  }
  return g;
}

export function isActive(displayId) {
  return !!getGame(displayId);
}

/** ถามไปแล้วและกำลังรอคำตอบ (ใช้ตัดสินว่าจะเปิดหูรอคำตอบนานแค่ไหน) */
export function isAwaitingAnswer(displayId) {
  return !!getGame(displayId)?.current;
}

export function end(displayId) {
  return games.delete(displayId);
}

/** จากข้อความที่ตัวถอดเสียงเดามาหลายแบบ เลือกแบบที่ตรงกับตัวเลือกของคำถามตอนนี้ (ไม่มี = null) */
export function bestHeard(displayId, candidates) {
  const q = getGame(displayId)?.current;
  if (!q?.bank) return null;
  // ตรงตัวสะกดก่อน แล้วค่อยเทียบเสียง
  return candidates.find((t) => pickedChoice(t, q.bank, { exact: true })) || candidates.find((t) => pickedChoice(t, q.bank)) || null;
}

/** คำถามที่กำลังรอคำตอบ สำหรับเอากลับขึ้นจอที่หลุดไป */
export function currentPanel(displayId) {
  const q = getGame(displayId)?.current;
  return q?.bank ? { question: q.question, choices: q.bank.choices } : null;
}

/** พูดแค่คำตอบของข้อนี้ ไม่มีเรื่องอื่นปน ("ไฟไหม้" ใช่ แต่ "ช่วยด้วย ไฟไหม้" ไม่ใช่) */
export function isPlainAnswer(displayId, text) {
  const q = getGame(displayId)?.current;
  if (!q) return false;
  const words = q.bank ? [...q.bank.choices, ...q.bank.accept, ...(q.bank.reject || [])] : [q.answer, ...q.accept];
  let rest = String(text).toLowerCase().replace(/[\s.,!?]/g, "");
  const before = rest;
  for (const w of words.map((w) => String(w).toLowerCase().replace(/\s/g, "")).filter(Boolean).sort((a, b) => b.length - a.length)) rest = rest.replaceAll(w, "");
  return rest !== before && /^(?:ตอบ|คำตอบ|คือ|ว่า|ข้อ|ที่|[0-9๐-๙]|หนึ่ง|สอง|สาม|สี่|น่าจะ|เป็น|ใช่|ไหม|มั้ย|มั้ง|เรื่อง|ก็|อ่ะ|นะ|ชลจิ|ครับ|คับ|ค่ะ|คะ|ผม|หนู|ฉัน|เลือก|เอา|เอ่อ|อืม)*$/.test(rest);
}

export function status(displayId) {
  const g = getGame(displayId);
  if (!g) return null;
  return { asked: g.asked, correct: g.correct, total: g.total, need: g.need, question: g.current?.question || null };
}

export function isStartRequest(text, settings) {
  if (settings?.quizEnabled === false) return false;
  return matchesStartWords(text, settings?.quizStartWords || QUIZ_DEFAULTS.quizStartWords);
}

// ---------------------------------------------------------------------------
// ตั้งคำถามจากไฟล์ความรู้
// ---------------------------------------------------------------------------
export function knowledgeChunks() {
  const out = [];
  for (const { name } of listKnowledge()) {
    if (isPersona(name)) continue;
    chunkText(readKnowledgeAnyExt(name) || "").forEach((text, i) => {
      if (text.replace(/\s/g, "").length >= MIN_CHUNK_CHARS) out.push({ source: `${name}#${i}`, text });
    });
  }
  return out;
}

function pickChunk(chunks, avoid) {
  const fresh = chunks.filter((c) => !avoid.has(c.source));
  const pool = fresh.length ? fresh : chunks;
  return pool[Math.floor(deps.random() * pool.length)];
}

const QUESTION_SCHEMA = {
  type: "object",
  properties: {
    question: { type: "string" },
    answer: { type: "string" },
    accept: { type: "array", items: { type: "string" } },
  },
  required: ["question", "answer", "accept"],
  additionalProperties: false,
};

const QUESTION_PROMPT =
  "คุณคือผู้ตั้งคำถามเกมตอบคำถามชิงรางวัลของพี่ชลจิ ตัวการ์ตูนต้อนรับของโรงเรียน\n" +
  "ตั้งคำถาม 1 ข้อจาก [ข้อมูล] ที่ให้มาเท่านั้น ห้ามใช้ความรู้อื่น\n" +
  "- คำถามภาษาไทย สุภาพ สั้น ไม่เกิน 2 ประโยค ลงท้ายด้วยฮะ เหมาะให้คนฟังแล้วตอบด้วยเสียง\n" +
  "- คำตอบที่ถูกต้องมีคำตอบเดียวที่ชัดเจน สั้น (คำหรือวลีสั้น ๆ) และพบในข้อมูล\n" +
  "- ห้ามบอกใบ้คำตอบในคำถาม ห้ามถามเรื่องส่วนตัวของบุคคล ห้ามใช้อีโมจิ * หรือ #\n" +
  "- accept คือรูปแบบอื่นของคำตอบที่ถูก เช่น คำพ้อง ชื่อย่อ ตัวเลขเขียนเป็นคำอ่านภาษาไทย (2 → สอง)\n" +
  "- ห้ามซ้ำกับคำถามที่เคยถามแล้ว";

/** เลือกข้อจากคลัง: ไม่ซ้ำในเกมเดียวกัน เลี่ยงข้อที่เพิ่งถามคนก่อน และสลับโครงงาน */
function questionFromBank(game, bank) {
  const left = bank.filter((q) => !game.usedSources.has(q.id));
  if (!left.length) return null;
  const fresh = left.filter((q) => !recentSources.includes(q.id));
  const pool = fresh.length ? fresh : left;
  const usedProjects = new Set(game.history.map((h) => h.project));
  const other = pool.filter((q) => !usedProjects.has(q.project));
  const from = other.length ? other : pool;
  const q = from[Math.floor(deps.random() * from.length)];
  game.usedSources.add(q.id);
  recentSources.push(q.id);
  while (recentSources.length > Math.floor(bank.length / 2)) recentSources.shift();
  return { ...q, answerNo: q.answer, answer: q.choices[q.answer - 1], bank: q, source: q.id };
}

async function generateQuestion(game) {
  const bank = loadBank();
  if (bank.length) {
    const q = questionFromBank(game, bank);
    return q ? { ok: true, q } : { ok: false, why: "bank_used_up" };
  }
  const chunks = knowledgeChunks();
  if (!chunks.length) return { ok: false, why: "no_data" };
  const avoid = new Set([...recentSources, ...game.usedSources]);
  for (let attempt = 0; attempt < 2; attempt++) {
    const chunk = pickChunk(chunks, avoid);
    avoid.add(chunk.source);
    const asked = game.history.map((h) => `- ${h.question}`).join("\n") || "(ยังไม่มี)";
    const r = await deps.askJSON({
      systemPrompt: QUESTION_PROMPT,
      userText: `[ข้อมูล]\n${chunk.text}\n\n[คำถามที่เคยถามแล้ว]\n${asked}`,
      name: "quiz_question",
      schema: QUESTION_SCHEMA,
      temperature: 0.8,
      maxTokens: 1000,
    });
    if (!r.ok) {
      if (r.errorKey !== "empty") return { ok: false, why: r.errorKey };
      continue;
    }
    const question = politeMale(sanitizeReply(r.data.question || ""));
    const answer = String(r.data.answer || "").trim();
    if (!question || !answer) continue;
    const accept = (Array.isArray(r.data.accept) ? r.data.accept : []).map((a) => String(a).trim()).filter(Boolean);
    game.usedSources.add(chunk.source);
    recentSources.push(chunk.source);
    while (recentSources.length > Math.min(10, Math.floor(chunks.length / 2))) recentSources.shift();
    return { ok: true, q: { question, answer, accept, source: chunk.source } };
  }
  return { ok: false, why: "empty" };
}

// ---------------------------------------------------------------------------
// ตรวจคำตอบ
// ---------------------------------------------------------------------------
const JUDGE_SCHEMA = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["answer", "chat", "repeat", "quit"] },
    correct: { type: "boolean" },
  },
  required: ["kind", "correct"],
  additionalProperties: false,
};

const JUDGE_PROMPT =
  "คุณคือกรรมการเกมตอบคำถาม ข้อความของผู้เล่นมาจากระบบถอดเสียงพูด อาจสะกดผิดหรือเพี้ยนเสียง ให้ตัดสินตามความหมาย\n" +
  "kind:\n" +
  "- answer = ผู้เล่นพยายามตอบคำถาม (รวมถึงตอบว่าไม่รู้ หรือขอข้าม)\n" +
  "- repeat = ขอให้ถามซ้ำหรือพูดคำถามอีกครั้ง\n" +
  "- quit = ไม่อยากเล่นต่อ\n" +
  "- chat = ถามหรือคุยเรื่องอื่นที่ไม่ใช่คำตอบของคำถามนี้\n" +
  "correct = true เฉพาะเมื่อ kind เป็น answer และความหมายตรงกับคำตอบที่ถูกต้อง (คำพ้องหรือเสียงใกล้เคียงถือว่าถูก) นอกนั้น false";

// คำถามที่มีตัวเลือก: ให้เอไอบอกว่าผู้เล่นหมายถึงข้อไหน (ไม่บอกเฉลย จะได้ไม่เอนเอียง)
const CHOICE_SCHEMA = {
  type: "object",
  properties: { kind: { type: "string", enum: ["answer", "chat", "noise"] }, choice: { type: "integer" } },
  required: ["kind", "choice"],
  additionalProperties: false,
};

const CHOICE_PROMPT =
  "คุณเป็นกรรมการเกมตอบคำถาม พี่ชลจิเพิ่งถามคำถามไป ข้อความของผู้เล่นคือสิ่งที่พูดต่อจากคำถามนั้น มาจากระบบถอดเสียงพูด อาจสะกดผิดหรือเพี้ยนเสียง\n" +
  "kind:\n" +
  "- answer = ผู้เล่นตอบคำถาม ไม่ว่าถูกหรือผิด และไม่จำเป็นต้องมีในตัวเลือก ชื่อสิ่งของ อาหาร ยา คน สถานที่ คำทับศัพท์ หรือคำสั้น ๆ คำเดียว ให้ถือว่าเป็นคำตอบเสมอ เช่น ถามว่าสมุนไพรใดทำให้ชา ตอบว่า ลิโดเคน\n" +
  "- chat = ผู้เล่นถามคำถามใหม่ หรือชวนคุยเรื่องอื่นเป็นประโยค เช่น ห้องน้ำอยู่ไหน\n" +
  "- noise = อ่านแล้วไม่เป็นคำที่มีความหมายเลย หรือเป็นเสียงคนอื่นคุยกัน\n" +
  "choice = หมายเลขตัวเลือกที่ผู้เล่นพูดถึง เมื่อเป็นคำเดียวกันที่สะกดต่างหรือเสียงเพี้ยน หรือความหมายเดียวกัน\n" +
  "choice = 0 ถ้าผู้เล่นพูดถึงสิ่งอื่นที่ไม่มีในตัวเลือก ห้ามเลือกข้อที่ใกล้เคียงที่สุดให้";

/** คืน { kind: answer|chat|repeat|quit|unclear, correct, gaveUp? } — unclear = มีตัวเลือกแต่ฟังไม่ออกว่าตอบอะไร */
async function judge(q, text, aside) {
  if (isQuitText(text)) return { kind: "quit", correct: false };
  if (q.bank) {
    const n = pickedChoice(text, q.bank);
    if (n) return { kind: "answer", correct: n === q.answerNo };
  } else if (quickMatch(text, [q.answer, ...q.accept])) return { kind: "answer", correct: true };
  if (q.bank && pickedMany(text, q.bank)) return { kind: "unclear", correct: false, many: true };
  if (isRepeatText(text) || matchesStartWords(text)) return { kind: "repeat", correct: false };
  if (isGiveUpText(text)) return { kind: "answer", correct: false, gaveUp: true };
  if (q.bank && isKnownWrong(text, q.bank)) return { kind: "answer", correct: false };
  if (aside) return { kind: "chat", correct: false }; // ด่าน guard.js มีคำตอบให้แล้ว (ด่า ลามก ฯลฯ) ไม่นับเป็นคำตอบของเกม
  if (q.bank && (outOfRange(text, q.bank) || isHesitation(text))) return { kind: "unclear", correct: false };
  if (q.bank && asksMeaning(text)) return { kind: "chat", correct: false };
  const r = await deps.askJSON({
    systemPrompt: q.bank ? CHOICE_PROMPT : JUDGE_PROMPT,
    userText: q.bank
      ? `คำถาม: ${q.question}\nตัวเลือก:\n${q.bank.choices.map((c, i) => `${i + 1}. ${c}`).join("\n")}\nข้อความของผู้เล่น: ${text}`
      : `คำถาม: ${q.question}\nคำตอบที่ถูกต้อง: ${q.answer}${q.accept.length ? `\nคำตอบที่ยอมรับ: ${q.accept.join(", ")}` : ""}\nข้อความของผู้เล่น: ${text}`,
    name: q.bank ? "quiz_choice" : "quiz_judge",
    schema: q.bank ? CHOICE_SCHEMA : JUDGE_SCHEMA,
    temperature: 0,
    maxTokens: 800, // โมเดลที่คิดก่อนตอบ (เช่น Gemma) ใช้ราว 400 โทเคนก่อนเริ่มตอบ
  });
  const missed = { kind: q.bank ? "unclear" : "answer", correct: false };
  if (!r.ok) return missed; // ตรวจด้วยเอไอไม่ได้
  if (q.bank) return bankVerdict(q, text, r.data);
  if (r.data.kind === "answer" && r.data.correct === true) return { kind: "answer", correct: true };
  if (r.data.kind === "chat" && looksLikeQuestion(text)) return { kind: "chat", correct: false };
  if (r.data.kind === "quit") return { kind: "quit", correct: false };
  return missed;
}

/** แปลผลจากเอไอของคำถามที่มีตัวเลือก — ตรงข้อไหนเกมเทียบเฉลยเอง */
function bankVerdict(q, text, { kind, choice }) {
  const asking = looksLikeQuestion(text);
  if (kind === "answer" && choice >= 1 && choice <= q.bank.choices.length) return { kind: "answer", correct: choice === q.answerNo };
  // เอไอมักมองคำตอบนอกตัวเลือก (เช่น "ลิโดเคน") เป็นการคุยเรื่องอื่น — เชื่อเฉพาะเมื่อเป็นประโยคคำถามจริง
  if (kind === "chat" && asking) return { kind: "chat", correct: false };
  // ตอบสิ่งที่ไม่มีในตัวเลือก = ตอบผิด (โมเดลเล็กชอบบอกว่าคำปกติอย่าง "ยาสีฟัน" ฟังไม่รู้เรื่อง จึงไม่เชื่อเมื่อเป็นข้อความสั้น)
  if (!asking && (kind === "answer" || coreAnswer(text).length <= SHORT_ANSWER)) return { kind: "answer", correct: false };
  return { kind: "unclear", correct: false };
}

// ---------------------------------------------------------------------------
// ขั้นตอนเกม
// ---------------------------------------------------------------------------
const NO_QUESTION = {
  no_data: "ตอนนี้ยังไม่มีข้อมูลให้พี่ชลจิตั้งคำถามเลยฮะ ไว้เล่นกันครั้งหน้านะฮะ",
  default: "ขอโทษฮะ ตอนนี้พี่ชลจิยังตั้งคำถามไม่ได้ ลองพูดว่าเล่นเกมอีกครั้งนะฮะ",
};

/** ท่อนที่ใช้ถามคำถามนี้ (คลัง: คำถาม + ตัวเลือก) */
const askSegments = (q) => (q.bank ? [q.question, spokenChoices(q.bank)] : [q.question]);

/**
 * รวมผลหนึ่งตา: segments = ท่อนที่พูด (แยกไว้ให้เตรียมเสียงล่วงหน้าได้), panel = ตัวเลือกที่ขึ้นจอ
 * subtitle = คำบรรยายที่ไม่อ่านตัวเลือกซ้ำกับที่ขึ้นจออยู่แล้ว
 */
function turnResult(segments, q, rest) {
  const parts = segments.filter(Boolean);
  const out = { reply: parts.join(" "), segments: parts, ...rest };
  if (!q?.bank) return out;
  const choices = spokenChoices(q.bank);
  return { ...out, subtitle: parts.filter((p) => p !== choices).join(" "), panel: { question: q.question, choices: q.bank.choices } };
}

/** ประโยคของเกมที่พูดซ้ำบ่อย — ใช้เตรียมเสียงไว้ล่วงหน้าตอนเปิดระบบ */
export function phrases(settings) {
  if (settings?.quizEnabled === false) return [];
  const bank = loadBank();
  if (!bank.length) return [];
  const { total } = quizRules(settings);
  return [
    introText(settings, true), "ข้อแรกฮะ", CORRECT_TEXT, WRONG_TEXT, RETRY_TEXT, ONE_ONLY_TEXT, MISSED_TEXT, GAVE_UP_TEXT, REPEAT_TEXT, BACK_TEXT,
    ...Array.from({ length: total - 1 }, (_, i) => nextText(i + 2)),
    ...bank.flatMap((q) => [q.question, spokenChoices(q), spokenAnswer(q)]),
  ];
}

const CORRECT_TEXT = "ถูกต้องฮะ เก่งมาก";
const WRONG_TEXT = "ยังไม่ถูกฮะ";
const RETRY_TEXT = "พี่ชลจิยังฟังไม่ออกว่าข้อไหนฮะ ลองพูดเลขข้ออีกครั้งนะฮะ";
const ONE_ONLY_TEXT = "เลือกได้ข้อเดียวนะฮะ";
const MISSED_TEXT = "ยังฟังไม่ออกฮะ ขอเฉลยข้อนี้เลยนะฮะ";
const GAVE_UP_TEXT = "ไม่เป็นไรฮะ";
const REPEAT_TEXT = "คำถามคือ";
const BACK_TEXT = "กลับมาที่คำถามนะฮะ";
const nextText = (n) => `ข้อที่ ${n} ฮะ`;
const introText = (settings, withChoices) =>
  `ได้เลยฮะ มาเล่นเกมตอบคำถามกัน ${describeRules(settings)}${withChoices ? " ตอบเป็นหมายเลขข้อหรือพูดคำตอบก็ได้ฮะ" : ""}`;
const feedbackSegments = (q, correct, wrongText = WRONG_TEXT) =>
  q.bank
    ? [correct ? CORRECT_TEXT : wrongText, spokenAnswer(q.bank)]
    : [correct ? `ถูกต้องฮะ คำตอบคือ ${q.answer}` : `ยังไม่ถูกฮะ คำตอบที่ถูกคือ ${q.answer}`];

/**
 * เริ่มเกมใหม่ คืน { reply, emotion, outcome:"start"|"unavailable" }
 */
export async function start(displayId, settings) {
  const { total, need } = quizRules(settings);
  const game = { total, need, asked: 0, correct: 0, current: null, history: [], usedSources: new Set(), lastAt: deps.now() };
  const r = await generateQuestion(game);
  if (!r.ok) {
    games.delete(displayId);
    return { reply: NO_QUESTION[r.why] || NO_QUESTION.default, emotion: "sad", outcome: "unavailable" };
  }
  game.current = r.q;
  game.lastAt = deps.now();
  games.set(displayId, game);
  const segments = [introText(settings, !!r.q.bank), total > 1 ? "ข้อแรกฮะ" : "", ...askSegments(r.q)];
  return turnResult(segments, r.q, { emotion: "happy", outcome: "start", question: r.q });
}

/**
 * รับข้อความของผู้เล่นระหว่างเกม
 * @param {(text:string)=>Promise<string>} answerChat ตอบเรื่องอื่นแบบปกติ (ใช้เมื่อผู้เล่นคุยเรื่องอื่น)
 * @param {string} aside คำตอบจากด่านกันเกรียน (มี = ข้อความนี้ไม่ใช่คำตอบของเกม)
 * @returns {Promise<{reply, emotion, outcome:"correct"|"wrong"|"unclear"|"chat"|"repeat"|"quit"|"win"|"lose"|"error", correct?, total?, need?}>}
 */
export async function handle(displayId, text, settings, { answerChat, aside } = {}) {
  const game = getGame(displayId);
  if (!game || !game.current) return null;
  game.lastAt = deps.now();
  const q = game.current;
  const verdict = await judge(q, text, aside);
  game.lastAt = deps.now();

  if (verdict.kind === "quit") {
    games.delete(displayId);
    return { reply: `ได้เลยฮะ จบเกมแล้ว คำตอบข้อนี้คือ ${q.answer} ไว้มาเล่นใหม่นะฮะ`, emotion: "neutral", outcome: "quit" };
  }
  if (verdict.kind === "repeat" && (q.repeats = (q.repeats || 0) + 1) > MAX_REPEATS) verdict.kind = "unclear";
  if (verdict.kind === "repeat") {
    return turnResult([q.bank ? REPEAT_TEXT : `คำถามคือ ${q.question}`, ...(q.bank ? askSegments(q) : [])], q, { emotion: "neutral", outcome: "repeat" });
  }
  if (verdict.kind === "chat") {
    const other = aside || !answerChat ? aside || "" : await answerChat(text);
    game.lastAt = deps.now();
    q.asides = (q.asides || 0) + 1;
    if (q.asides > MAX_ASIDES) {
      games.delete(displayId);
      return turnResult([other, "ขอพักเกมไว้ก่อนนะฮะ อยากเล่นต่อพูดว่าเล่นเกมได้เลยฮะ"], null, { emotion: "neutral", outcome: "quit" });
    }
    return turnResult([other, BACK_TEXT, ...askSegments(q)], q, { emotion: "neutral", outcome: "chat" });
  }

  if (verdict.kind === "unclear") {
    q.misses = (q.misses || 0) + 1;
    if (q.bank && q.misses < MAX_MISSES) return turnResult([verdict.many ? ONE_ONLY_TEXT : RETRY_TEXT, spokenChoices(q.bank)], q, { emotion: "neutral", outcome: "unclear" });
  }

  // ตอบแล้ว (ถูกหรือผิด) หรือฟังไม่ออกครบจำนวนครั้ง
  game.asked += 1;
  if (verdict.correct) game.correct += 1;
  game.history.push({ question: q.question, answer: q.answer, said: text, correct: verdict.correct, project: q.project });
  const feedback = feedbackSegments(q, verdict.correct, verdict.gaveUp ? GAVE_UP_TEXT : verdict.kind === "unclear" ? MISSED_TEXT : WRONG_TEXT);
  const state = { correct: game.correct, asked: game.asked, total: game.total, need: game.need };
  const outcome = roundOutcome(state);

  if (outcome === "win") {
    games.delete(displayId);
    const msg = fillTemplate(settings?.quizWinMessage || QUIZ_DEFAULTS.quizWinMessage, { correct: game.correct, total: game.asked, need: game.need });
    return turnResult([...feedback, msg], null, { emotion: "happy", outcome: "win", correct: game.correct, total: game.asked, need: game.need });
  }
  if (outcome === "lose") {
    games.delete(displayId);
    const msg = `เสียดายจังฮะ รอบนี้ตอบถูก ${game.correct} จาก ${game.asked} ข้อ ถ้าอยากลองใหม่ พูดว่าเล่นเกมได้เลยนะฮะ`;
    return turnResult([...feedback, msg], null, {
      emotion: "sad",
      outcome: "lose",
      correct: game.correct,
      total: game.asked,
      need: game.need,
    });
  }

  // ถามข้อต่อไป
  game.current = null;
  const next = await generateQuestion(game);
  game.lastAt = deps.now();
  if (!next.ok) {
    games.delete(displayId);
    return turnResult([...feedback, "ขอโทษฮะ พี่ชลจิตั้งคำถามข้อต่อไปไม่ได้ ขอจบเกมไว้ตรงนี้นะฮะ"], null, { emotion: "sad", outcome: "error" });
  }
  game.current = next.q;
  return turnResult([...feedback, nextText(game.asked + 1), ...askSegments(next.q)], next.q, {
    emotion: verdict.correct ? "happy" : "neutral",
    outcome: verdict.correct ? "correct" : "wrong",
    correct: game.correct,
    total: game.total,
    need: game.need,
    question: next.q,
  });
}

export function _resetAll() {
  games.clear();
  recentSources.length = 0;
}

export default { isActive, isAwaitingAnswer, isStartRequest, start, handle, end, status, knowledgeChunks, phrases, bestHeard, currentPanel, isPlainAnswer };
