// จัดการการเชื่อมต่อ display / operator, กระจายข้อความ (ข้อ 6, 15.3)
import { plainEnding } from "./heard.js";
import { v4 as uuid } from "uuid";
import config from "./config.js";
import * as gate from "./gate.js";
import { detectWakeWord, usesName } from "./wakeword.js";
import { nameWasDropped } from "./name-sound.js";
import * as presenceMod from "./presence.js";
import * as memory from "./memory.js";
import * as brain from "./brain.js";
import * as quiz from "./quiz.js";
import * as guard from "./guard.js";
import { readScript } from "./store/scripts.js";
import { saveSettings, validatePartialSettings, EMOTIONS } from "./store/settings.js";
import { logEvent } from "./logger.js";
import { audioFor } from "./tts.js";
import { createCareAlerts } from "./care-alerts.js";
import { pinGuard } from "./pin-guard.js";

const MAX_TEXT_BYTES = 64 * 1024;
const MAX_FRAME_BYTES = 64 * 1024;
const MAX_INTERIMS = 30; // ชื่ออยู่ต้นหรือท้ายประโยค เก็บแค่พอหาชื่อ
const MAX_USER_TEXT_CHARS = 500;
const URGENT_HOLD_MS = 12 * 1000; // กำลังพูดเรื่องด่วน คำทักทายอัตโนมัติห้ามแทรก
const DISPLAY_GRACE_MS = 15 * 1000; // จอหลุดนานเท่านี้ = จบเกมที่ค้าง
const REMIND_MS = 10 * 1000; // เตือนซ้ำทุกเท่านี้จนกว่าครูจะกดรับทราบ
const MAX_DISPLAYS = 50; // เกินนี้ลืมจอที่ออฟไลน์นานสุด
const MAX_DISPLAY_ID = 40;
const QUIZ_SPEAK_MIN_MS = 700;
const VALID_DISPLAY_STATES = ["connecting", "idle", "listening", "thinking", "speaking", "error"];

function needsPresence(mode) {
  return mode === "presence" || mode === "presence+wakeword";
}

export function createHub({ getSettings, setSettings, remindMs = REMIND_MS }) {
  const displays = new Map(); // displayId -> doc
  const operators = new Set();
  const care = createCareAlerts();
  const abortControllers = new Map(); // displayId -> AbortController (ไม่ได้ใช้ fetch abort จริงจัง แต่ไว้ตัดการประมวลผลค้าง)
  const wakeTraining = { enabled: false, timer: null, until: null };

  function settings() {
    return getSettings();
  }

  function send(ws, type, data) {
    if (!ws || ws.readyState !== ws.OPEN) return;
    try {
      ws.send(JSON.stringify({ type, ...data }));
    } catch {
      // เชื่อมต่อหลุดไปแล้ว
    }
  }

  function broadcastOperators(type, data) {
    for (const ws of operators) send(ws, type, data);
  }

  function attentionPayload(gateState, explicitOn) {
    const on = explicitOn !== undefined ? explicitOn : gate.isEarOpen(gateState);
    if (!on) return { on: false, until: null, ms: 0 };
    const until = gateState.openUntil && gateState.openUntil > Date.now() ? gateState.openUntil : Date.now();
    // ms = ฟังต่ออีกกี่มิลลิวินาที (นาฬิกาสองเครื่องอาจไม่ตรงกัน จอจึงใช้ค่านี้ ไม่ใช้ until)
    return { on: true, until, ms: gate.remainingMs(gateState) || 8000 };
  }

  function displaysSummary() {
    return [...displays.values()].map((d) => ({
      displayId: d.displayId,
      online: d.ws.readyState === d.ws.OPEN,
      state: d.state,
      voices: d.voices,
      attention: attentionPayload(d.gateState),
      presence: needsPresence(settings().listenGate) ? presenceMod.getPresence(d.displayId) : null,
      ignoredCount: d.gateState.ignoredCount,
      visionOk: presenceMod.getPresence(d.displayId).visionOk,
    }));
  }

  function broadcastDisplays() {
    broadcastOperators("displays", { displays: displaysSummary() });
  }

  function configPayload(s) {
    return {
      voiceName: s.voiceName,
      rate: s.rate,
      pitch: s.pitch,
      greeting: s.greeting,
      greetingEmotion: s.greetingEmotion,
      listenGate: s.listenGate,
      idleHint: s.idleHint,
      quizHint: s.quizEnabled === false ? "" : s.quizIdleHint || "",
    };
  }

  function cameraPayload(s) {
    return { enabled: needsPresence(s.listenGate), fps: 2, width: 320, height: 240, quality: 0.6 };
  }

  function sendInitialToDisplay(doc) {
    const s = settings();
    send(doc.ws, "config", configPayload(s));
    send(doc.ws, "camera", cameraPayload(s));
    send(doc.ws, "attention", attentionPayload(doc.gateState));
    send(doc.ws, "listening", { enabled: doc.listening !== false });
    // จอหลุดกลางเกมแล้วกลับมา: เอาคำถามกลับขึ้นจอ ไม่มีเกมแล้วก็เอาตัวเลือกที่ค้างออก
    const panel = quiz.currentPanel(doc.displayId);
    if (panel) {
      gate.openEar(doc.gateState, (s.quizAnswerSec ?? 20) * 1000);
      send(doc.ws, "quiz_panel", panel);
      send(doc.ws, "attention", attentionPayload(doc.gateState));
    } else send(doc.ws, "quiz_clear", {});
  }

  /** จอออฟไลน์ที่ค้างอยู่ไม่ให้สะสมไม่รู้จบ */
  function pruneDisplays() {
    for (const [id, d] of displays) {
      if (displays.size <= MAX_DISPLAYS) return;
      if (d.sockets.size === 0) displays.delete(id);
    }
  }

  /** ทิ้งงานที่กำลังคิดค้างอยู่ (คำตอบทั่วไปและตาของเกม) ไม่ให้พูดตามมาทีหลัง */
  function dropPending(doc) {
    const prev = abortControllers.get(doc.displayId);
    if (prev) prev.aborted = true;
    doc.turn = (doc.turn || 0) + 1;
    doc.quizBusy = false;
  }

  /** เรียกจาก REST เมื่อ settings เปลี่ยน: กระจาย config/camera/attention/settings ใหม่ */
  function broadcastSettingsChanged() {
    const s = settings();
    for (const doc of displays.values()) {
      send(doc.ws, "config", configPayload(s));
      send(doc.ws, "camera", cameraPayload(s));
      send(doc.ws, "attention", attentionPayload(doc.gateState));
    }
    broadcastOperators("settings", s);
    broadcastDisplays();
  }

  function getOrCreateDisplay(ws, displayId, voices) {
    let doc = displays.get(displayId);
    if (!doc) {
      doc = {
        displayId,
        ws,
        voices: voices || [],
        state: "idle",
        gateState: gate.createGateState(),
        listening: true,
        speaking: false,
        sockets: new Set(),
        lastVisionOk: presenceMod.getPresence(displayId).visionOk,
      };
      displays.set(displayId, doc);
    } else {
      doc.ws = ws;
      if (voices) doc.voices = voices;
    }
    doc.sockets.add(ws);
    clearTimeout(doc.graceTimer);
    pruneDisplays();
    return doc;
  }

  function targetDisplays(displayId) {
    if (displayId) {
      const d = displays.get(displayId);
      return d ? [d] : [];
    }
    return [...displays.values()];
  }

  /**
   * ตั้งค่าที่ใช้จริงสำหรับด่านเปิดหูของเครื่องแสดงนี้: ถ้าโหมดต้องใช้ presence
   * (presence หรือ presence+wakeword) แต่ vision ใช้งานไม่ได้ (ไม่ได้ตั้ง VISION_URL
   * หรือเรียกไม่ติด) ให้ถอยไปทำงานแบบ wakeword ล้วนๆ ชั่วคราว (ข้อ 9.5 ข., 15.2)
   */
  function effectiveSettingsFor(displayId) {
    const s = settings();
    if (needsPresence(s.listenGate) && !presenceMod.getPresence(displayId).visionOk) {
      return { ...s, listenGate: "wakeword" };
    }
    return s;
  }

  async function handleQuestion(doc, id, text, { askedAt } = {}) {
    const s = settings();
    send(doc.ws, "attention", attentionPayload(doc.gateState, true));
    broadcastOperators("event", { displayId: doc.displayId, kind: "user_text", text, at: Date.now() });
    send(doc.ws, "thinking", { id });

    const controller = { aborted: false };
    const prev = abortControllers.get(doc.displayId);
    if (prev) prev.aborted = true;
    abortControllers.set(doc.displayId, controller);

    try {
      // เกมตอบคำถาม: กำลังเล่นอยู่ หรือผู้เล่นขอเริ่มเกม
      const playing = quiz.isActive(doc.displayId);
      const starting = !playing && quiz.isStartRequest(text, s);
      // คำตอบที่ตรงตัวเลือก (เช่น "ไฟไหม้") และคำขอเริ่มเกม ไม่ต้องผ่านด่านกันเกรียน
      const g = starting || quiz.bestHeard(doc.displayId, [text]) ? null : guard.check(text, { game: s.quizEnabled !== false, playing });
      if (g && (g.urgent || !playing)) {
        sayGuard(doc, id, text, g);
        return;
      }
      if (playing || starting) {
        await handleQuiz(doc, id, text, s, g?.reply);
        return;
      }
      const history = memory.recall(doc.displayId, text, s, { askedAt });
      if (history.length > 0) {
        broadcastOperators("event", {
          displayId: doc.displayId,
          kind: "memory_used",
          text: history.map((h) => h.question).join(" / "),
          at: Date.now(),
        });
      }
      await new Promise(setImmediate); // ข้อความมารัว ๆ ตอบเฉพาะอันล่าสุด ไม่ส่งทุกอันให้เอไอคิด
      if (controller.aborted) return;
      const result = await brain.answerQuestion({ text, settings: s, history });
      if (controller.aborted) return;
      if (!result.error) memory.commitTurn(doc.displayId, { question: text, answer: result.reply, entryId: result.entryId }, s);

      send(doc.ws, "say", { id, reply: result.reply, emotion: result.emotion, source: result.source, audio: audioFor(result.reply) });
      broadcastOperators("event", {
        displayId: doc.displayId,
        kind: result.error ? "error" : "say",
        text: result.reply,
        emotion: result.emotion,
        source: result.source,
        at: Date.now(),
      });
      broadcastOperators("retrieval", { displayId: doc.displayId, id, ...result.retrieval });
      const worried = result.source === "rag" && guard.soundsWorried(result.reply);
      if (worried) careAlert(doc, "worried", "ชลจิได้ยินเรื่องที่น่าเป็นห่วง");
      logEvent({
        displayId: doc.displayId,
        kind: "say",
        text: worried ? "(เรื่องที่น่าเป็นห่วง)" : text, // เรื่องที่เด็กเล่าไม่เก็บลงไฟล์
        reply: result.reply,
        source: result.source,
      });
    } catch (err) {
      if (!controller.aborted) {
        {
          const message = "เกิดข้อผิดพลาดในการตอบ ลองใหม่อีกครั้งนะฮะ";
          send(doc.ws, "error", { id, message, audio: audioFor(message) });
        }
      }
    }
  }

  /**
   * เรื่องฉุกเฉิน (เจ็บป่วย ไฟไหม้ ถูกทำร้าย ฯลฯ) มาก่อนทุกอย่าง: ตอบได้แม้ไม่ได้เรียกชื่อ กำลังเล่นเกม หรือกำลังคิดอยู่
   * ดูทุกแบบที่ตัวถอดเสียงเดามา — คืน true ถ้าตอบแล้ว
   */
  function answeredUrgent(doc, id, heard, s, busy) {
    const playing = quiz.isActive(doc.displayId);
    let g = null;
    const text = heard.find((t) => {
      if (playing && quiz.isPlainAnswer(doc.displayId, t)) return false; // คำตอบของเกมที่บังเอิญเป็นคำอันตราย เช่น "ไฟไหม้"
      g = guard.check(t, { game: s.quizEnabled !== false, playing });
      return !!g?.urgent;
    });
    if (text === undefined) return false;
    // ร้องซ้ำระหว่างที่คำเตือนกำลังจะพูด: แจ้งครูเพิ่ม แต่ไม่เริ่มพูดใหม่ ไม่อย่างนั้นพูดไม่จบสักที
    if (busy && doc.urgentKind === g.kind && Date.now() < (doc.urgentUntil || 0)) {
      careAlert(doc, g.kind, g.label);
      return true;
    }
    doc.urgentKind = g.kind;
    dropPending(doc);
    doc.calledAt = 0;
    doc.awaitingAsk = false;
    doc.heardAt = 0;
    doc.interims = [];
    doc.urgentUntil = Date.now() + URGENT_HOLD_MS;
    if (gate.needsWakeword(effectiveSettingsFor(doc.displayId).listenGate)) gate.rest(doc.gateState);
    broadcastOperators("event", { displayId: doc.displayId, kind: "user_text", text, at: Date.now() });
    sayGuard(doc, id, text, g);
    return true;
  }

  /** ตอบด้วยประโยคที่เขียนไว้ (ด่า ลามก เรื่องอันตราย ฯลฯ) — เรื่องด่วนแจ้งผู้ควบคุมให้ไปดูแลด้วย */
  function sayGuard(doc, id, text, g) {
    if (g.urgent && quiz.end(doc.displayId)) broadcastQuiz(doc.displayId, "urgent"); // เรื่องด่วนสำคัญกว่าเกม
    send(doc.ws, "say", { id, reply: g.reply, subtitle: g.subtitle, emotion: g.emotion, source: "guard", alarm: g.alarm, urgent: !!g.urgent, audio: audioFor(g.reply) });
    broadcastOperators("event", { displayId: doc.displayId, kind: "say", text: g.subtitle, emotion: g.emotion, source: `guard:${g.kind}`, at: Date.now() });
    // เรื่องที่เด็กเล่าให้ฟังไม่เก็บลงไฟล์ บันทึกแค่หมวด
    logEvent({ displayId: doc.displayId, kind: "guard", text: g.urgent ? `(${g.label})` : text, reply: g.subtitle, source: `guard:${g.kind}` });
    if (g.urgent) careAlert(doc, g.kind, g.label);
  }

  /** แจ้งแผงผู้ควบคุมและหน้าต่างเปิดระบบ ให้คนไปดูแล */
  function careAlert(doc, kind, label) {
    const alert = care.raise(doc.displayId, kind, label);
    broadcastOperators("care_alert", alert);
    if (alert.repeat) return; // เรื่องเดิมที่ยังไม่มีใครรับทราบ: แผงนับเพิ่มและเตือนซ้ำเอง
    broadcastOperators("event", { displayId: doc.displayId, kind: "care_alert", text: `${label} — ช่วยไปดูที่จอนี้ด้วย`, at: Date.now() });
    console.log(`\x07\n  [แจ้งเตือน] *** จอ ${doc.displayId}: ${label} — ช่วยไปดูด้วย ***\n`);
  }

  function broadcastQuiz(displayId, outcome) {
    if (outcome === "stopped" || outcome === "left" || outcome === "urgent") {
      const d = displays.get(displayId);
      if (d) send(d.ws, "quiz_clear", {});
    }
    broadcastOperators("quiz", { displayId, outcome, status: quiz.status(displayId), at: Date.now() });
  }

  /** ผู้เล่นชนะ: แจ้งแผงผู้ควบคุม และหน้าต่างเปิดระบบ (มีเสียงเตือน) ให้คนนำรางวัลไปให้ */
  function announceWinner(doc, result) {
    const text = `ผู้เล่นตอบถูก ${result.correct} จาก ${result.total} ข้อ — นำรางวัลไปให้ที่จอนี้`;
    broadcastOperators("event", { displayId: doc.displayId, kind: "quiz_win", text, at: Date.now() });
    broadcastOperators("quiz_win", { displayId: doc.displayId, correct: result.correct, total: result.total, at: Date.now() });
    console.log(`\x07\n  [เกม] *** มีผู้ชนะที่จอ ${doc.displayId} (ตอบถูก ${result.correct} จาก ${result.total} ข้อ) — นำรางวัลไปให้ได้เลย ***\n`);
  }

  /**
   * หนึ่งตาของเกมตอบคำถาม (เริ่มเกม หรือรับคำตอบ)
   * ไม่ยกเลิกกลางคันแม้มีข้อความใหม่เข้ามา — ไม่อย่างนั้นเกมจะเดินไปข้อถัดไปโดยที่ผู้เล่นไม่ได้ยินคำถาม
   */
  async function handleQuiz(doc, id, text, s, aside) {
    if (doc.quizBusy) return; // พูดรัวซ้อนกันระหว่างตรวจคำตอบ — ไม่นับเป็นคำตอบของสองข้อ
    doc.quizBusy = true;
    const turn = (doc.turn = (doc.turn || 0) + 1);
    try {
      await playQuizTurn(doc, id, text, s, aside, turn);
    } finally {
      if (doc.turn === turn) doc.quizBusy = false;
    }
  }

  async function playQuizTurn(doc, id, text, s, aside, turn) {
    const answerChat = async (t) => (await brain.answerQuestion({ text: t, settings: s })).reply;
    const result = quiz.isActive(doc.displayId)
      ? await quiz.handle(doc.displayId, text, s, { answerChat, aside })
      : await quiz.start(doc.displayId, s);
    if (doc.turn !== turn) {
      // ระหว่างที่เอไอคิด เกิดเหตุด่วนหรือเกมถูกสั่งจบ — ห้ามพูดทับ และห้ามเริ่มเกมค้างไว้
      if (result?.outcome === "start" && !doc.quizBusy) quiz.end(doc.displayId);
      return;
    }
    if (!result) return;
    doc.quizSaidAt = Date.now();
    send(doc.ws, "say", { id, reply: result.reply, emotion: result.emotion, source: "quiz", subtitle: result.subtitle, quiz: result.panel, audio: audioFor(result.segments ?? result.reply) });
    broadcastOperators("event", {
      displayId: doc.displayId,
      kind: "say",
      text: result.reply,
      emotion: result.emotion,
      source: `quiz:${result.outcome}`,
      at: Date.now(),
    });
    broadcastQuiz(doc.displayId, result.outcome);
    logEvent({ displayId: doc.displayId, kind: "quiz", text, reply: result.reply, source: `quiz:${result.outcome}`, nameSource: text });
    if (result.outcome === "win") announceWinner(doc, result);
  }

  /** ผู้ควบคุมกดเริ่มเกมให้ (ไม่ต้องรอเสียงผู้เล่น) */
  async function startQuizFor(doc, s) {
    if (doc.quizStarting) return; // กดซ้ำระหว่างเอไอกำลังตั้งคำถาม
    doc.quizStarting = true;
    const prev = abortControllers.get(doc.displayId);
    if (prev) prev.aborted = true; // ทิ้งคำตอบที่กำลังคิดค้างอยู่ ไม่ให้พูดแทรกเกม
    const id = uuid();
    send(doc.ws, "stop", {});
    send(doc.ws, "attention", attentionPayload(doc.gateState, true));
    send(doc.ws, "thinking", { id });
    try {
      await handleQuiz(doc, id, "", s);
    } finally {
      doc.quizStarting = false;
    }
  }

  /** ตัวถอดเสียงเดามาหลายแบบ: เลือกแบบที่ตรงตัวเลือกเกม หรือแบบที่มีคำเรียก (หูปิดอยู่) ไม่มีก็ใช้แบบแรก */
  function chooseHeard(doc, text, alts, s) {
    const all = [text, ...alts];
    const forQuiz = quiz.bestHeard(doc.displayId, all);
    if (forQuiz && gate.isEarOpen(doc.gateState)) return forQuiz;
    if (gate.isEarOpen(doc.gateState)) return text;
    return all.find((t) => detectWakeWord(t, s.wakeWords, s.wakeMatch).matched) || text;
  }

  function handleUserText(doc, data) {
    const clip = (t) => (typeof t === "string" ? plainEnding(t.slice(0, MAX_USER_TEXT_CHARS)) : "");
    const first = clip(data.text);
    if (!first.trim()) return;
    const alts = (Array.isArray(data.alts) ? data.alts : []).slice(0, 5).map(clip).filter((t) => t.trim());
    let text = chooseHeard(doc, first, alts, settings());
    const id = typeof data.id === "string" && data.id ? data.id : uuid();
    const s = settings();

    if (wakeTraining.enabled) {
      broadcastOperators("raw_heard", { displayId: doc.displayId, text, at: Date.now() });
    }

    if (answeredUrgent(doc, id, [plainEnding(String(data.text).slice(0, 4000)), ...alts], s, !!data.busy)) return broadcastDisplays();
    if (data.busy) return; // ชลจิกำลังคิดอยู่ ช่วงนี้รับเฉพาะเรื่องด่วน
    // คำถามใหม่เพิ่งเริ่มพูด ยังไม่มีใครตอบทัน = เศษของคำตอบก่อนหน้า
    if (quiz.isActive(doc.displayId) && Date.now() - (doc.quizSaidAt || 0) < QUIZ_SPEAK_MIN_MS) return;

    const startedAt = heardSince(doc);
    // ได้ยินชื่อระหว่างพูด แต่ตัวถอดเสียงตัดชื่อทิ้งตอนสรุปประโยค — ใส่ชื่อคืน ไม่อย่างนั้นเรียกแล้วเงียบ
    if (doc.heardAt && !gate.isEarOpen(doc.gateState) && usesName(s.wakeWords) && !detectWakeWord(text, s.wakeWords, s.wakeMatch).matched && nameWasDropped(doc.interims || [], text)) {
      text = `ชลจิ ${text}`;
    }
    doc.heardAt = 0;
    doc.interims = [];
    const present = presenceMod.getPresence(doc.displayId).present;
    const gateSettings = effectiveSettingsFor(doc.displayId);
    const decision = gate.decide(doc.gateState, { text, isFinal: true, settings: gateSettings, present });
    broadcastDisplays();

    if (decision.action === "discard") {
      // เพิ่งคุยกันแต่ประโยคนี้ไม่ได้เรียกชื่อ — ไม่ตอบ แค่บอกบนจอให้เรียกชื่อก่อน
      if (gate.closedRecently(doc.gateState)) send(doc.ws, "call_first", {});
      return;
    }

    if (decision.action === "wake_ack") {
      doc.calledAt = startedAt; // คำถามที่ตามมานับเวลาจากตอนที่เรียก
      doc.awaitingAsk = true; // พูดตอบรับจบแล้วเปิดหูรอคำถาม
      gate.openBareAckWindow(doc.gateState);
      send(doc.ws, "attention", attentionPayload(doc.gateState));
      send(doc.ws, "say", { id, reply: s.wakeAck, emotion: "happy", source: "wake", audio: audioFor(s.wakeAck) });
      broadcastOperators("event", { displayId: doc.displayId, kind: "say", text: s.wakeAck, emotion: "happy", source: "wake", at: Date.now() });
      return;
    }

    // action === 'question'
    const askedAt = decision.calledByName ? startedAt : doc.calledAt || startedAt;
    doc.calledAt = 0;
    doc.awaitingAsk = false;
    // ถามหนึ่งข้อต่อการเรียกหนึ่งครั้ง (ยกเว้นระหว่างเกม)
    if (gate.needsWakeword(gateSettings.listenGate) && !quiz.isActive(doc.displayId)) gate.rest(doc.gateState);
    handleQuestion(doc, id, decision.text, { askedAt });
  }

  /** เวลาที่เริ่มพูดประโยคนี้ (จากข้อความระหว่างถอดเสียง) ไม่มีข้อมูลก็ใช้เวลาตอนนี้ */
  function heardSince(doc) {
    const now = Date.now();
    return doc.heardAt && now - doc.heardLast < 4000 ? doc.heardAt : now;
  }

  function handleInterim(doc, data) {
    const text = typeof data.text === "string" ? plainEnding(data.text) : "";
    if (!text || data.busy) return;
    const since = heardSince(doc);
    if (since !== doc.heardAt) doc.interims = []; // เริ่มประโยคใหม่
    doc.heardAt = since;
    doc.heardLast = Date.now();
    if (doc.interims.length < MAX_INTERIMS) doc.interims.push(text.slice(0, 60));
    const present = presenceMod.getPresence(doc.displayId).present;
    const decision = gate.decide(doc.gateState, { text, isFinal: false, settings: effectiveSettingsFor(doc.displayId), present });
    if (decision.action !== "discard") {
      gate.keepOpenWhileTalking(doc.gateState); // เริ่มพูดก่อนหมดเวลา ต้องได้พูดจนจบ
      send(doc.ws, "attention", attentionPayload(doc.gateState, true));
    }
    if (gate.isEarOpen(doc.gateState)) {
      broadcastOperators("event", { displayId: doc.displayId, kind: "interim", text, at: Date.now() });
    }
  }

  async function handleBinaryFrame(doc, buffer) {
    if (buffer.length > MAX_FRAME_BYTES) return;
    const s = settings();
    if (!needsPresence(s.listenGate)) return;
    const result = await presenceMod.handleFrame(doc.displayId, buffer, s, doc.speaking);
    if (!result) return;
    if (result.changed) {
      if (result.present) {
        if (s.presenceGreet && Date.now() > (doc.urgentUntil || 0)) {
          const id = uuid();
          send(doc.ws, "say", { id, reply: s.greeting, emotion: s.greetingEmotion, source: "greeting", audio: audioFor(s.greeting) });
          broadcastOperators("event", { displayId: doc.displayId, kind: "say", text: s.greeting, emotion: s.greetingEmotion, source: "greeting", at: Date.now() });
        }
      } else {
        gate.closeEar(doc.gateState);
        memory.reset(doc.displayId);
        if (quiz.end(doc.displayId)) broadcastQuiz(doc.displayId, "left"); // ผู้เล่นเดินออกไป = จบเกม
        broadcastOperators("event", { displayId: doc.displayId, kind: "memory_reset", at: Date.now() });
      }
      broadcastDisplays();
    }
  }

  function handleOperatorMessage(ws, data) {
    switch (data.type) {
      case "manual_say": {
        const s = settings();
        let reply, emotion;
        if (data.entryId) {
          const script = readScript(s.activeScript);
          const entry = script?.entries?.find((e) => e.id === data.entryId);
          if (!entry) {
            send(ws, "error", { message: "ไม่พบรายการสคริปต์นี้" });
            return;
          }
          reply = entry.answers[Math.floor(Math.random() * entry.answers.length)];
          emotion = entry.emotion;
        } else {
          reply = String(data.text || "").slice(0, 400).trim();
          emotion = data.emotion === undefined ? "neutral" : data.emotion;
          if (!EMOTIONS.includes(emotion)) {
            send(ws, "error", { message: "emotion ไม่ถูกต้อง" });
            return;
          }
          if (!reply) {
            send(ws, "error", { message: "ต้องระบุข้อความที่จะพูด" });
            return;
          }
        }
        for (const doc of targetDisplays(data.displayId)) {
          const id = uuid();
          send(doc.ws, "say", { id, reply, emotion, source: "manual", audio: audioFor(reply) });
          broadcastOperators("event", { displayId: doc.displayId, kind: "say", text: reply, emotion, source: "manual", at: Date.now() });
        }
        break;
      }
      case "stop":
        for (const doc of targetDisplays(data.displayId)) {
          if (!quiz.isActive(doc.displayId)) dropPending(doc); // ไม่ให้คำตอบที่กำลังคิดอยู่พูดตามมาหลังกดหยุด
          send(doc.ws, "stop", {});
        }
        break;
      case "set_listening":
        for (const doc of targetDisplays(data.displayId)) {
          doc.listening = !!data.enabled;
          send(doc.ws, "listening", { enabled: doc.listening });
        }
        break;
      case "reset_memory":
        for (const doc of targetDisplays(data.displayId)) {
          memory.reset(doc.displayId);
          broadcastOperators("event", { displayId: doc.displayId, kind: "memory_reset", at: Date.now() });
        }
        break;
      case "set_mode": {
        const { errors } = validatePartialSettings({ mode: data.mode });
        if (errors.length > 0) {
          send(ws, "error", { message: "โหมดไม่ถูกต้อง" });
          break;
        }
        const s = { ...settings(), mode: data.mode };
        setSettings(s);
        try {
          saveSettings(s);
        } catch {
          send(ws, "error", { message: "เปลี่ยนโหมดแล้ว แต่บันทึกลงเครื่องไม่ได้ เปิดระบบใหม่ค่าจะกลับเป็นเดิม" });
        }
        broadcastSettingsChanged();
        break;
      }
      case "quiz_start": {
        const s = settings();
        const targets = targetDisplays(data.displayId);
        const problem = s.quizEnabled === false
          ? "เกมปิดอยู่ — เปิดได้ในแท็บตั้งค่า"
          : targets.length === 0
            ? "ยังไม่มีจอแสดงผลเชื่อมต่อ"
            : targets.every((d) => quiz.isActive(d.displayId) || d.quizStarting)
              ? "กำลังเล่นเกมอยู่แล้ว"
              : "";
        if (problem) {
          send(ws, "quiz_notice", { message: problem }); // ไม่ใช้ "error" — แผงผู้ควบคุมถือว่ารหัส PIN ผิด
          break;
        }
        for (const doc of targets) {
          if (!quiz.isActive(doc.displayId)) startQuizFor(doc, s).catch(() => send(ws, "quiz_notice", { message: "เริ่มเกมไม่สำเร็จ ลองใหม่อีกครั้ง" }));
        }
        break;
      }
      case "quiz_stop":
        for (const doc of targetDisplays(data.displayId)) {
          if (!quiz.end(doc.displayId) && !doc.quizBusy) continue;
          if (doc.quizBusy) send(doc.ws, "stop", {}); // เอไอกำลังตรวจคำตอบอยู่ — ไม่ให้จอค้างท่าคิด
          dropPending(doc);
          broadcastQuiz(doc.displayId, "stopped");
        }
        break;
      case "care_ack": {
        const alert = care.ack(data.id);
        if (alert) {
          broadcastOperators("event", { displayId: alert.displayId, kind: "care_done", text: alert.label, at: Date.now() });
          const d = displays.get(alert.displayId);
          if (d && !care.list().some((a) => a.displayId === alert.displayId)) send(d.ws, "alarm_clear", {}); // ครูมาแล้ว เลิกจอแดง
        }
        broadcastOperators("care_list", { alerts: care.list() }); // ทุกแผงเห็นตรงกันว่ามีคนรับเรื่องแล้ว
        break;
      }
      case "wake_training": {
        wakeTraining.enabled = !!data.enabled;
        if (wakeTraining.timer) clearTimeout(wakeTraining.timer);
        if (wakeTraining.enabled) {
          wakeTraining.until = Date.now() + 120000;
          wakeTraining.timer = setTimeout(() => {
            wakeTraining.enabled = false;
            wakeTraining.until = null;
            broadcastOperators("wake_training", { enabled: false, until: null });
          }, 120000);
        } else {
          wakeTraining.until = null;
        }
        broadcastOperators("wake_training", { enabled: wakeTraining.enabled, until: wakeTraining.until });
        break;
      }
      default:
        break;
    }
  }

  function attach(wss) {
    wss.on("error", () => {});
    wss.on("connection", (ws, req) => {
      ws.ip = req?.socket?.remoteAddress || "";
      ws.on("error", () => {}); // เฟรมเสียจากเน็ตหรือคนแกล้ง: ปิดเฉพาะเครื่องนั้น (ไม่ดักไว้ เซิร์ฟเวอร์ล้มทั้งระบบ)
      ws.on("message", (raw, isBinary) => {
        try {
          onMessage(raw, isBinary);
        } catch (err) {
          console.error("  [ข้อความผิดรูปแบบ]", err?.message);
        }
      });
      const onMessage = (raw, isBinary) => {
        if (isBinary) {
          if (ws.role === "display" && ws.displayId) {
            const doc = displays.get(ws.displayId);
            if (doc) handleBinaryFrame(doc, raw).catch(() => {});
          }
          return;
        }
        if (raw.length > MAX_TEXT_BYTES) return;
        let data;
        try {
          data = JSON.parse(raw.toString("utf8"));
        } catch {
          return;
        }
        if (!data || typeof data.type !== "string") return;

        if (data.type === "hello") {
          if (data.role === "display") {
            const displayId = (typeof data.displayId === "string" && data.displayId.slice(0, MAX_DISPLAY_ID)) || "display-1";
            if (ws.displayId && ws.displayId !== displayId) displays.get(ws.displayId)?.sockets.delete(ws);
            ws.role = "display";
            ws.displayId = displayId;
            const doc = getOrCreateDisplay(ws, displayId, Array.isArray(data.voices) ? data.voices.slice(0, 300) : []);
            sendInitialToDisplay(doc);
            broadcastDisplays();
          } else if (data.role === "operator") {
            if (!pinGuard.check(ws.ip, data.pin)) {
              send(ws, "error", { message: pinGuard.blocked(ws.ip) ? "ใส่รหัสผิดหลายครั้ง รอ 1 นาทีแล้วลองใหม่" : "รหัส PIN ไม่ถูกต้อง" });
              ws.close(4001, "invalid pin");
              return;
            }
            ws.role = "operator";
            operators.add(ws);
            send(ws, "hello_ok", { settings: settings() });
            send(ws, "displays", { displays: displaysSummary() });
            send(ws, "care_list", { alerts: care.list() }); // เหตุที่ยังไม่มีใครรับทราบ
          }
          return;
        }

        if (ws.role === "display" && ws.displayId) {
          const doc = displays.get(ws.displayId);
          if (!doc) return;
          doc.ws = ws; // เปิดจอชื่อเดียวกันสองเครื่อง: ตอบเครื่องที่กำลังพูด
          switch (data.type) {
            case "state":
              if (!VALID_DISPLAY_STATES.includes(data.state)) break;
              doc.state = data.state;
              doc.speaking = data.state === "speaking";
              broadcastDisplays();
              break;
            case "stt_interim":
              handleInterim(doc, data);
              break;
            case "user_text":
              handleUserText(doc, data);
              break;
            case "speech_error":
              broadcastOperators("event", { displayId: doc.displayId, kind: "error", text: String(data.message ?? "").slice(0, 300), at: Date.now() });
            // เสียงพูดมีปัญหาก็ต้องเดินต่อเหมือนพูดจบ ไม่อย่างนั้นเกมค้างไม่เปิดหูรอคำตอบ
            // falls through
            case "speech_done":
              memory.noteSpeechDone(doc.displayId);
              doc.quizSaidAt = 0;
              // ระหว่างเกม เปิดหูรอคำตอบนานขึ้น ผู้เล่นตอบได้เลยโดยไม่ต้องเรียกชื่อชลจิก่อน
              if (quiz.isAwaitingAnswer(doc.displayId)) gate.openEar(doc.gateState, (settings().quizAnswerSec ?? 20) * 1000);
              else if (doc.awaitingAsk) gate.openBareAckWindow(doc.gateState); // เพิ่งตอบรับการเรียก รอฟังคำถาม
              else if (gate.needsWakeword(effectiveSettingsFor(doc.displayId).listenGate)) gate.rest(doc.gateState); // ข้อถัดไปต้องเรียกชื่อ
              else gate.openEar(doc.gateState, 10000); // โหมดที่ไม่ต้องเรียกชื่อ: แสดงบนจอว่ากำลังฟัง
              doc.awaitingAsk = false;
              send(doc.ws, "attention", attentionPayload(doc.gateState));
              broadcastDisplays();
              break;
            case "stt_problem":
              if (data.problem) {
                const why = { network: "ต่ออินเทอร์เน็ตไม่ได้", mic: "ไม่พบไมโครโฟน" }[data.problem] || "ระบบฟังเสียงมีปัญหา";
                broadcastOperators("event", { displayId: doc.displayId, kind: "error", text: `จอนี้รับเสียงไม่ได้: ${why}`, at: Date.now() });
                console.warn(`  [จอ ${doc.displayId}] รับเสียงไม่ได้: ${why}`);
              }
              break;
            default:
              break;
          }
          return;
        }

        if (ws.role === "operator") {
          handleOperatorMessage(ws, data);
        }
      };

      ws.on("close", () => {
        operators.delete(ws);
        if (ws.role === "display" && ws.displayId) {
          const doc = displays.get(ws.displayId);
          if (doc) displayClosed(doc, ws);
          broadcastDisplays();
        }
      });
    });
  }

  function displayClosed(doc, ws) {
    doc.sockets.delete(ws);
    if (doc.sockets.size > 0) {
      if (doc.ws === ws) doc.ws = [...doc.sockets].at(-1);
      return;
    }
    clearTimeout(doc.graceTimer);
    doc.graceTimer = setTimeout(() => {
      if (doc.sockets.size === 0 && quiz.end(doc.displayId)) {
        dropPending(doc);
        broadcastQuiz(doc.displayId, "left");
      }
    }, DISPLAY_GRACE_MS);
    doc.graceTimer.unref?.();
    pruneDisplays();
  }

  // เตือนซ้ำจนกว่าครูจะกดรับทราบ — สั่งจากเซิร์ฟเวอร์ เพราะ Chrome หน่วงตัวจับเวลาของแท็บที่ไม่ได้เปิดดูอยู่
  const remindTimer = setInterval(() => {
    const waiting = care.list().length;
    if (!waiting) return;
    broadcastOperators("care_remind", { waiting, at: Date.now() });
    process.stdout.write("\x07"); // เสียงเตือนที่หน้าต่างเปิดระบบ
  }, remindMs);
  remindTimer.unref?.();

  // ตรวจทุก ~2 วิว่า visionOk ของแต่ละเครื่องแสดงเปลี่ยนไปหรือไม่ (เช่น ไม่มีเฟรมส่งมาเกิน 5 วิ
  // ทำให้ค่า visionOk เปลี่ยนจาก true -> false โดยไม่มี event อื่นมากระตุ้นการ broadcast)
  // จำเป็นเพราะ visionOk คำนวณจากเวลาปัจจุบันเทียบกับเวลาตรวจสำเร็จล่าสุด (presence.js)
  const visionWatchTimer = setInterval(() => {
    const mode = settings().listenGate;
    if (!needsPresence(mode)) return;
    let anyChanged = false;
    for (const doc of displays.values()) {
      const visionOk = presenceMod.getPresence(doc.displayId).visionOk;
      if (doc.lastVisionOk !== visionOk) {
        doc.lastVisionOk = visionOk;
        anyChanged = true;
      }
    }
    if (anyChanged) broadcastDisplays();
  }, 2000);
  // ไม่ให้ timer นี้ถ่วงไม่ให้โปรเซสจบ (สำคัญตอนรันเทส/สคริปต์สั้นๆ)
  if (typeof visionWatchTimer.unref === "function") visionWatchTimer.unref();

  return { attach, broadcastSettingsChanged, displaysSummary };
}

export default { createHub };
