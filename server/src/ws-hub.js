// จัดการการเชื่อมต่อ display / operator, กระจายข้อความ (ข้อ 6, 15.3)
import { v4 as uuid } from "uuid";
import config from "./config.js";
import * as gate from "./gate.js";
import { detectWakeWord } from "./wakeword.js";
import * as presenceMod from "./presence.js";
import * as memory from "./memory.js";
import * as brain from "./brain.js";
import * as quiz from "./quiz.js";
import * as guard from "./guard.js";
import { readScript } from "./store/scripts.js";
import { saveSettings, validatePartialSettings, EMOTIONS } from "./store/settings.js";
import { logEvent } from "./logger.js";
import { audioFor } from "./tts.js";

const MAX_TEXT_BYTES = 64 * 1024;
const MAX_FRAME_BYTES = 64 * 1024;
const MAX_USER_TEXT_CHARS = 500;
const ALERT_GAP_MS = 60 * 1000; // เรื่องเดิมจากจอเดิมไม่แจ้งผู้ควบคุมซ้ำถี่กว่านี้ (กันคนแกล้งพูดรัว)
const VALID_DISPLAY_STATES = ["connecting", "idle", "listening", "thinking", "speaking", "error"];

function needsPresence(mode) {
  return mode === "presence" || mode === "presence+wakeword";
}

export function createHub({ getSettings, setSettings }) {
  const displays = new Map(); // displayId -> doc
  const operators = new Set();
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
        lastVisionOk: presenceMod.getPresence(displayId).visionOk,
      };
      displays.set(displayId, doc);
    } else {
      doc.ws = ws;
      if (voices) doc.voices = voices;
    }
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
      if (worried) careAlert(doc, "worried", "น้องบอทได้ยินเรื่องที่น่าเป็นห่วง");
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
          const message = "เกิดข้อผิดพลาดในการตอบ ลองใหม่อีกครั้งนะครับ";
          send(doc.ws, "error", { id, message, audio: audioFor(message) });
        }
      }
    }
  }

  /** เรื่องฉุกเฉินที่กำหนดไว้ (เจ็บป่วย ไฟไหม้ ถูกทำร้าย ฯลฯ) ตอบได้แม้ไม่ได้เรียกชื่อ — คืน true ถ้าตอบแล้ว */
  function answeredUrgent(doc, id, text, s) {
    if (quiz.bestHeard(doc.displayId, [text])) return false; // คำตอบของเกมที่บังเอิญเป็นคำอันตราย เช่น "ไฟไหม้"
    const g = guard.check(text, { game: s.quizEnabled !== false, playing: quiz.isActive(doc.displayId) });
    if (!g?.urgent) return false;
    const prev = abortControllers.get(doc.displayId);
    if (prev) prev.aborted = true;
    broadcastOperators("event", { displayId: doc.displayId, kind: "user_text", text, at: Date.now() });
    sayGuard(doc, id, text, g);
    return true;
  }

  /** ตอบด้วยประโยคที่เขียนไว้ (ด่า ลามก เรื่องอันตราย ฯลฯ) — เรื่องด่วนแจ้งผู้ควบคุมให้ไปดูแลด้วย */
  function sayGuard(doc, id, text, g) {
    if (g.urgent && quiz.end(doc.displayId)) broadcastQuiz(doc.displayId, "stopped"); // เรื่องด่วนสำคัญกว่าเกม
    send(doc.ws, "say", { id, reply: g.reply, subtitle: g.subtitle, emotion: g.emotion, source: "guard", audio: audioFor(g.reply) });
    broadcastOperators("event", { displayId: doc.displayId, kind: "say", text: g.subtitle, emotion: g.emotion, source: `guard:${g.kind}`, at: Date.now() });
    // เรื่องที่เด็กเล่าให้ฟังไม่เก็บลงไฟล์ บันทึกแค่หมวด
    logEvent({ displayId: doc.displayId, kind: "guard", text: g.urgent ? `(${g.label})` : text, reply: g.subtitle, source: `guard:${g.kind}` });
    if (g.urgent) careAlert(doc, g.kind, g.label);
  }

  /** แจ้งแผงผู้ควบคุมและหน้าต่างเปิดระบบ ให้คนไปดูแล */
  function careAlert(doc, kind, label) {
    const alerts = (doc.alerts ??= {});
    if (Date.now() - (alerts[kind] ?? 0) < ALERT_GAP_MS) return;
    alerts[kind] = Date.now();
    broadcastOperators("event", { displayId: doc.displayId, kind: "care_alert", text: `${label} — ช่วยไปดูที่จอนี้ด้วย`, at: Date.now() });
    broadcastOperators("care_alert", { displayId: doc.displayId, label, at: Date.now() });
    console.log(`\x07\n  [แจ้งเตือน] *** จอ ${doc.displayId}: ${label} — ช่วยไปดูด้วย ***\n`);
  }

  function broadcastQuiz(displayId, outcome) {
    if (outcome === "stopped" || outcome === "left") {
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
    try {
      await playQuizTurn(doc, id, text, s, aside);
    } finally {
      doc.quizBusy = false;
    }
  }

  async function playQuizTurn(doc, id, text, s, aside) {
    const answerChat = async (t) => (await brain.answerQuestion({ text: t, settings: s })).reply;
    const result = quiz.isActive(doc.displayId)
      ? await quiz.handle(doc.displayId, text, s, { answerChat, aside })
      : await quiz.start(doc.displayId, s);
    if (!result) return;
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
    const clip = (t) => (typeof t === "string" ? t.slice(0, MAX_USER_TEXT_CHARS) : "");
    const first = clip(data.text);
    if (!first.trim()) return;
    const alts = (Array.isArray(data.alts) ? data.alts : []).slice(0, 5).map(clip).filter((t) => t.trim());
    const text = chooseHeard(doc, first, alts, settings());
    const id = data.id || uuid();
    const s = settings();

    if (wakeTraining.enabled) {
      broadcastOperators("raw_heard", { displayId: doc.displayId, text, at: Date.now() });
    }

    const startedAt = heardSince(doc);
    doc.heardAt = 0;
    const present = presenceMod.getPresence(doc.displayId).present;
    const gateSettings = effectiveSettingsFor(doc.displayId);
    const decision = gate.decide(doc.gateState, { text, isFinal: true, settings: gateSettings, present });
    broadcastDisplays();

    if (decision.action === "discard") {
      if (answeredUrgent(doc, id, text, s)) return;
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
    const text = typeof data.text === "string" ? data.text : "";
    if (!text) return;
    doc.heardAt = heardSince(doc);
    doc.heardLast = Date.now();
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
        if (s.presenceGreet) {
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
        for (const doc of targetDisplays(data.displayId)) send(doc.ws, "stop", {});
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
        saveSettings(s);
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
          if (quiz.end(doc.displayId)) broadcastQuiz(doc.displayId, "stopped");
        }
        break;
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
    wss.on("connection", (ws) => {
      ws.isAlive = true;
      ws.on("message", (raw, isBinary) => {
        if (isBinary) {
          if (ws.role === "display" && ws.displayId) {
            const doc = displays.get(ws.displayId);
            if (doc) handleBinaryFrame(doc, raw);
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
            const displayId = typeof data.displayId === "string" && data.displayId ? data.displayId : "display-1";
            ws.role = "display";
            ws.displayId = displayId;
            const doc = getOrCreateDisplay(ws, displayId, data.voices);
            sendInitialToDisplay(doc);
            broadcastDisplays();
          } else if (data.role === "operator") {
            if (data.pin !== config.operatorPin) {
              send(ws, "error", { message: "รหัส PIN ไม่ถูกต้อง" });
              ws.close(4001, "invalid pin");
              return;
            }
            ws.role = "operator";
            operators.add(ws);
            send(ws, "hello_ok", { settings: settings() });
            send(ws, "displays", { displays: displaysSummary() });
          }
          return;
        }

        if (ws.role === "display" && ws.displayId) {
          const doc = displays.get(ws.displayId);
          if (!doc) return;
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
            case "speech_done":
              memory.noteSpeechDone(doc.displayId);
              // ระหว่างเกม เปิดหูรอคำตอบนานขึ้น ผู้เล่นตอบได้เลยโดยไม่ต้องเรียกชื่อน้องบอทก่อน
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
            case "speech_error":
              broadcastOperators("event", { displayId: doc.displayId, kind: "error", text: data.message, at: Date.now() });
              break;
            default:
              break;
          }
          return;
        }

        if (ws.role === "operator") {
          handleOperatorMessage(ws, data);
        }
      });

      ws.on("close", () => {
        operators.delete(ws);
        if (ws.role === "display" && ws.displayId) {
          broadcastDisplays();
        }
      });
    });
  }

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
