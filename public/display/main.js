// public/display/main.js
// state machine หลักของหน้าเครื่องแสดง (ข้อ 5, 6.1, 6.2, 9.5, 10, 15.1, 15.3, 15.5)
// หน้านี้ไม่มีปุ่มควบคุมใด ๆ ทั้งหมดถูกสั่งมาจากเครื่องทำงาน

import * as ws from "./ws-client.js";
import * as stt from "./stt.js";
import * as tts from "./tts.js";
import * as avatar from "./avatar.js";
import * as camera from "./camera.js";
import { EMOTIONS } from "../shared/svg-avatar.js";

const params = new URLSearchParams(location.search);
const displayId = params.get("id") || "display-1";

const avatarEl = document.getElementById("avatar");
const subtitleEl = document.getElementById("subtitle");
const alarmTitleEl = document.getElementById("alarm-title");
const idleHintEl = document.getElementById("idle-hint");
const quizHintEl = document.getElementById("quiz-hint");
const sttProblem = document.getElementById("stt-problem");
const quizPanel = document.getElementById("quiz-panel");
const quizPanelQuestion = document.getElementById("quiz-panel-question");
const quizPanelChoices = document.getElementById("quiz-panel-choices");
const glowEl = document.getElementById("glow");
const connectingBanner = document.getElementById("connecting");
const listeningOffBanner = document.getElementById("listening-off");
const voiceWarning = document.getElementById("voice-warning");
const tapOverlay = document.getElementById("tap-overlay");

avatar.init(avatarEl);

function uuid() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function normalizeEmotion(e) {
  return EMOTIONS.includes(e) ? e : "neutral";
}

let config = {
  voiceName: "",
  rate: 1,
  pitch: 1,
  greeting: "",
  greetingEmotion: "neutral",
  listenGate: "wakeword",
  idleHint: 'เรียก "ชลจิ" แล้วถามได้เลยฮะ',
  quizHint: "",
};

let phase = "connecting"; // connecting | idle | listening | thinking | speaking | error
let listeningEnabled = true;
let attentionOn = false;
let currentEmotion = "neutral";
let mouthOpen = false;
let micBusy = false;

let resumeTimer = null;
let emotionHoldTimer = null;
let errorTimer = null;

function render() {
  avatar.show(phase, currentEmotion, mouthOpen);
  avatarEl.classList.toggle("faded", phase === "connecting");
  glowEl.hidden = phase !== "listening";
  idleHintEl.hidden = phase !== "idle";
  quizHintEl.hidden = phase !== "idle" || !config.quizHint || !quizPanel.hidden;
  quizHintEl.textContent = config.quizHint || "";
  idleHintEl.textContent = config.idleHint || "";
  connectingBanner.hidden = phase !== "connecting";
}

function setMouth(open) {
  mouthOpen = open;
  if (phase === "speaking" || phase === "error") render();
}

function updateMic() {
  if (!listeningEnabled) {
    stt.stop();
    listeningOffBanner.hidden = false;
    return;
  }
  listeningOffBanner.hidden = true;
  // ตอนคิดยังเปิดไมค์ไว้ (ชลจิเงียบอยู่) เซิร์ฟเวอร์รับเฉพาะเรื่องด่วน — ตอนพูดต้องปิด ไม่อย่างนั้นได้ยินเสียงตัวเอง
  if (phase === "speaking" || micBusy) {
    stt.stop();
  } else {
    stt.start();
  }
}

function setPhase(next) {
  const changed = phase !== next;
  if (phase === "thinking" && next === "speaking") {
    // กำลังมีคนพูดค้างอยู่ตอนชลจิเริ่มพูด: ส่งเท่าที่ได้ยินไปก่อนปิดไมค์ เผื่อเป็นเรื่องด่วน
    const heard = stt.unsent();
    if (heard) ws.send({ type: "user_text", id: uuid(), text: heard, busy: true });
  }
  phase = next;
  updateMic();
  render();
  if (changed && ws.isOpen()) {
    ws.send({ type: "state", state: next });
  }
}

function onSpeechEnded() {
  micBusy = true;
  clearTimeout(resumeTimer);
  resumeTimer = setTimeout(() => {
    micBusy = false;
    updateMic();
  }, 300); // กันเสียงก้องท้ายประโยคของชลจิเอง — สั้นไว้ คนมักตอบทันทีที่พูดจบ
}

function scheduleEmotionReset() {
  clearTimeout(emotionHoldTimer);
  emotionHoldTimer = setTimeout(() => {
    currentEmotion = "neutral";
    render();
  }, 2000);
}

function applyConfig() {
  idleHintEl.textContent = config.idleHint || "";
  voiceWarning.hidden = tts.hasThaiVoice();
  render();
}

// ---------- ตัวเลือกของเกมตอบคำถาม ----------
const QUIZ_PANEL_MS = 95 * 1000; // เกมจบเองเมื่อไม่มีใครตอบ 90 วินาที
let quizPanelTimer = null;

function hideQuizPanel() {
  clearTimeout(quizPanelTimer);
  quizPanel.hidden = true;
  document.body.classList.remove("quiz-on");
  render();
}

function showQuizPanel(quiz) {
  quizPanelQuestion.textContent = quiz.question || "";
  quizPanelChoices.replaceChildren(
    ...quiz.choices.map((text, i) => {
      const li = document.createElement("li");
      const no = document.createElement("span");
      no.className = "quiz-choice-no";
      no.textContent = String(i + 1);
      const label = document.createElement("span");
      label.textContent = text;
      li.append(no, label);
      return li;
    })
  );
  quizPanel.hidden = false;
  document.body.classList.add("quiz-on");
  render();
}

/** ชลจิพูดจบแล้ว เริ่มนับเวลารอคำตอบ */
function armQuizPanelTimer() {
  clearTimeout(quizPanelTimer);
  if (!quizPanel.hidden) quizPanelTimer = setTimeout(hideQuizPanel, QUIZ_PANEL_MS);
}

// ---------- บอกผู้ใช้ว่าได้ยินอะไร / รับเสียงไม่ได้เพราะอะไร ----------
const STT_PROBLEM = {
  network: "ระบบฟังเสียงต่ออินเทอร์เน็ตไม่ได้ — ตรวจเน็ตของเครื่องนี้",
  mic: "ไม่พบไมโครโฟน — ตรวจว่าเสียบไมค์และเลือกเป็นไมค์หลักของ Windows แล้ว",
  other: "ระบบฟังเสียงมีปัญหา กำลังลองใหม่",
};
let callFirstTimer = null;

/** แสดงข้อความที่กำลังได้ยิน เฉพาะตอนกำลังคุยกับชลจิ (ไม่แสดงเสียงคนเดินผ่าน) */
function showHeard(text) {
  if (attentionOn && phase === "listening" && !isAlarm()) subtitleEl.textContent = `“${text}”`;
}

let attentionTimer = null;

/** หมดเวลาฟัง → เลิกแสดงวงแสง "กำลังฟัง" ให้ตรงกับเซิร์ฟเวอร์ (ไม่อย่างนั้นคนพูดต่อแต่ข้อความถูกทิ้ง) */
function armAttentionTimer(ms) {
  clearTimeout(attentionTimer);
  if (!attentionOn || !(ms > 0)) return;
  attentionTimer = setTimeout(() => {
    attentionOn = false;
    if (phase !== "listening") return;
    if (!isAlarm()) subtitleEl.textContent = "";
    setPhase("idle");
  }, ms);
}

/** เพิ่งคุยกันแล้วหมดเวลาฟัง — บอกให้เรียกชื่อก่อน แทนการเงียบไปเฉย ๆ */
function showCallFirst() {
  idleHintEl.classList.add("attention-hint");
  clearTimeout(callFirstTimer);
  callFirstTimer = setTimeout(() => idleHintEl.classList.remove("attention-hint"), 5000);
}

function handleThinking() {
  if (!isAlarm()) subtitleEl.textContent = "";
  setPhase("thinking");
}

// ---------- จอแดงเหตุฉุกเฉิน ----------
const ALARM_MS = 60 * 1000; // ไม่มีครูกดรับทราบ อยู่ต่อเท่านี้หลังพูดจบ
let alarmTimer = null;

function showAlarm(text) {
  clearTimeout(alarmTimer);
  hideQuizPanel();
  document.body.classList.add("alarm-on");
  alarmTitleEl.hidden = false;
  subtitleEl.textContent = text; // ขึ้นข้อความทันที ไม่รอเสียง
}

function hideAlarm() {
  clearTimeout(alarmTimer);
  if (!isAlarm()) return;
  document.body.classList.remove("alarm-on");
  alarmTitleEl.hidden = true;
  if (phase !== "speaking") subtitleEl.textContent = "";
}

const isAlarm = () => document.body.classList.contains("alarm-on");

function armAlarmTimer() {
  clearTimeout(alarmTimer);
  if (isAlarm()) alarmTimer = setTimeout(hideAlarm, ALARM_MS);
}

function handleSay(msg) {
  if (msg.alarm) showAlarm(msg.subtitle || msg.reply || "");
  else hideAlarm();
  currentEmotion = normalizeEmotion(msg.emotion);
  const startSpeaking = () => {
    subtitleEl.textContent = msg.subtitle || msg.reply || "";
    setPhase("speaking");
    // ตัวเลือกขึ้นพร้อมเสียง ส่วนข้อความอื่นที่ไม่ใช่คำถามเกมให้เอาตัวเลือกออก
    if (msg.quiz && Array.isArray(msg.quiz.choices)) showQuizPanel(msg.quiz);
    else if (msg.source !== "wake") hideQuizPanel();
  };
  // มีเสียงจากเครื่องประมวลผล → คงท่าคิดไว้จนเสียงเริ่มจริง (คำบรรยายกับเสียงจะได้มาพร้อมกัน)
  if (msg.audio) setPhase("thinking");
  else startSpeaking();
  tts.speak(
    msg.id,
    msg.reply || "",
    { voiceName: config.voiceName, rate: config.rate, pitch: config.pitch, onMouth: setMouth, audio: msg.audio || null, urgent: !!msg.urgent },
    {
      onStart: () => {
        if (phase !== "speaking") startSpeaking();
      },
      onDone: (id) => {
        ws.send({ type: "speech_done", id });
        armQuizPanelTimer();
        armAlarmTimer();
        setMouth(false);
        setPhase(attentionOn ? "listening" : "idle");
        onSpeechEnded();
        scheduleEmotionReset();
      },
      onError: (id, message) => {
        ws.send({ type: "speech_error", id, message });
        armQuizPanelTimer();
        armAlarmTimer();
        setMouth(false);
        setPhase(attentionOn ? "listening" : "idle");
        onSpeechEnded();
        scheduleEmotionReset();
      },
    }
  );
}

function handleStop() {
  tts.stop();
  hideAlarm();
  subtitleEl.textContent = "";
  setMouth(false);
  onSpeechEnded();
  setPhase(attentionOn ? "listening" : "idle");
}

function finishError() {
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => {
    currentEmotion = "neutral";
    setPhase(attentionOn ? "listening" : "idle");
  }, 500);
}

function handleError(msg) {
  currentEmotion = "sad";
  subtitleEl.textContent = msg.message || "";
  setPhase("error");

  const text = msg.message || "";
  if (text) {
    tts.speak(
      msg.id || uuid(),
      text,
      { voiceName: config.voiceName, rate: config.rate, pitch: config.pitch, onMouth: setMouth, audio: msg.audio || null },
      {
        onDone: () => {
          setMouth(false);
          onSpeechEnded();
          finishError();
        },
        onError: () => {
          setMouth(false);
          onSpeechEnded();
          finishError();
        },
      }
    );
  } else {
    setTimeout(finishError, 3000);
  }
}

function handleMessage(msg) {
  if (!msg || typeof msg.type !== "string") return;
  switch (msg.type) {
    case "config":
      config = { ...config, ...msg };
      delete config.type;
      applyConfig();
      break;
    case "camera":
      if (msg.enabled) {
        camera.enable(msg, (blob) => ws.sendBinary(blob));
      } else {
        camera.disable();
      }
      break;
    case "attention":
      attentionOn = !!msg.on;
      armAttentionTimer(msg.ms);
      if (phase !== "thinking" && phase !== "speaking" && phase !== "error") {
        setPhase(attentionOn ? "listening" : "idle");
      } else {
        render();
      }
      break;
    case "thinking":
      handleThinking();
      break;
    case "say":
      handleSay(msg);
      break;
    case "stop":
      handleStop();
      break;
    case "call_first":
      showCallFirst();
      break;
    case "quiz_panel": // จอหลุดกลางเกมแล้วกลับมา: เอาคำถามเดิมขึ้นให้ตอบต่อ
      if (Array.isArray(msg.choices)) {
        showQuizPanel(msg);
        armQuizPanelTimer();
      }
      break;
    case "alarm_clear": // ครูกดรับทราบแล้ว
      hideAlarm();
      break;
    case "quiz_clear":
      hideQuizPanel();
      break;
    case "listening":
      listeningEnabled = !!msg.enabled;
      updateMic();
      break;
    case "error":
      handleError(msg);
      break;
    default:
      break;
  }
}

function connectWs() {
  const wsUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
  ws.connect(wsUrl, {
    onOpen: async () => {
      connectingBanner.hidden = true;
      await tts.waitForVoices(1500);
      const voices = tts.getVoices().map((v) => ({ name: v.name, lang: v.lang }));
      ws.send({ type: "hello", role: "display", displayId, voices });
      voiceWarning.hidden = tts.hasThaiVoice();
      phase = attentionOn ? "listening" : "idle";
      render();
      ws.send({ type: "state", state: phase });
      updateMic();
    },
    onMessage: handleMessage,
    onClose: () => {
      phase = "connecting";
      stt.stop();
      render();
      connectingBanner.hidden = false;
    },
    onReconnecting: () => {
      connectingBanner.hidden = false;
    },
  });
}

let booted = false;
function boot() {
  if (booted) return;
  booted = true;

  stt.init({
    onFinal: (text, alts) => {
      showHeard(text);
      ws.send({ type: "user_text", id: uuid(), text, alts, busy: phase === "thinking" });
    },
    onInterim: (text) => {
      showHeard(text);
      ws.send({ type: "stt_interim", text, busy: phase === "thinking" });
    },
    onProblem: (kind) => {
      sttProblem.hidden = !kind;
      sttProblem.textContent = STT_PROBLEM[kind] || "";
      ws.send({ type: "stt_problem", problem: kind });
    },
    onBlocked: () => {
      tapOverlay.hidden = false;
    },
    onUnsupported: () => {
      tapOverlay.hidden = false;
    },
  });

  avatar.preload().then(render);
  stt.start();
  connectWs();
}

tapOverlay.addEventListener("click", () => {
  tts.unlock();
  tapOverlay.hidden = true;
  try {
    const unlock = new SpeechSynthesisUtterance("");
    window.speechSynthesis.speak(unlock);
  } catch (e) {
    /* noop */
  }
  stt.start();
  updateMic();
});

// แตะจอครั้งไหนก็ได้ = ปลดล็อกเสียงของเบราว์เซอร์ (เผื่อเครื่องที่ไม่ได้เปิดผ่านไฟล์ เปิดจอ.bat)
window.addEventListener("pointerdown", () => tts.unlock(), { passive: true });
boot();
