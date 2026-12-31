// public/display/tts.js
// พูดได้ 2 แบบ:
//  1) มีลิงก์เสียงจากเครื่องประมวลผล (opts.audio) → เล่นไฟล์เสียง ปากขยับตามความดังจริง
//     ถ้าเล่นไม่ได้/ช้าเกิน → ถอยไปแบบที่ 2 เอง (ชลจิไม่เงียบ)
//  2) SpeechSynthesis ของ Windows ตาม voiceName/rate/pitch จาก config
//     ตัดข้อความเป็นท่อน <=150 ตัวอักษร, ขยับปากตาม onstart/onboundary/onend (ข้อ 9.2/10)

function refreshVoices() {
  return window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
}

export function getVoices() {
  return refreshVoices();
}

export function waitForVoices(timeoutMs = 1500) {
  return new Promise((resolve) => {
    if (!window.speechSynthesis) return resolve([]);
    const existing = refreshVoices();
    if (existing.length) return resolve(existing);
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      resolve(refreshVoices());
    }, timeoutMs);
    window.speechSynthesis.addEventListener(
      "voiceschanged",
      () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(refreshVoices());
      },
      { once: true }
    );
  });
}

export function hasThaiVoice() {
  return refreshVoices().some((v) => v.lang && v.lang.toLowerCase().startsWith("th"));
}

function pickVoice(voiceName) {
  const voices = refreshVoices();
  if (voiceName) {
    const exact = voices.find((v) => v.name === voiceName);
    if (exact) return exact;
  }
  const thai = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith("th"));
  return thai || voices[0] || null;
}

const BREAK_CHARS = /[\s,..!?ฯๆ…]/;

function splitChunks(text, maxLen = 150) {
  const clean = (text || "").trim();
  if (!clean) return [];
  const chunks = [];
  let rest = clean;
  while (rest.length > maxLen) {
    let cut = -1;
    for (let i = Math.min(maxLen, rest.length - 1); i > 0; i--) {
      if (BREAK_CHARS.test(rest[i])) {
        cut = i;
        break;
      }
    }
    if (cut === -1) cut = maxLen;
    chunks.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter((c) => c.length > 0);
}

let currentSession = null;
let currentAudio = null; // { el, stopMouth }

// ---------- เล่นไฟล์เสียงจากเครื่องประมวลผล ----------
// แต่ละท่อนรอเสียงได้นานเท่านี้ ก่อนใช้เสียง Windows แทน (การ์ดจอเล็กสร้างท่อนแรกช้าสุดที่วัดได้ 22 วินาที)
const AUDIO_START_TIMEOUT_MS = 30000;
const URGENT_START_TIMEOUT_MS = 9000; // เหตุฉุกเฉินต้องพูดให้เร็ว รอนานไม่ได้
let audioCtx = null;

/** เรียกตอนผู้ใช้แตะจอครั้งแรก — ปลดล็อกเสียงของเบราว์เซอร์ */
export function unlock() {
  try {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  } catch (e) {
    audioCtx = null;
  }
}

/** ต่อตัววัดความดัง (ถ้าทำได้) — ต่อเฉพาะตอน AudioContext ทำงานอยู่ ไม่อย่างนั้นเสียงจะเงียบ */
function attachAnalyser(el) {
  unlock();
  if (!audioCtx || audioCtx.state !== "running") return null;
  try {
    const src = audioCtx.createMediaElementSource(el);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 1024;
    src.connect(analyser);
    analyser.connect(audioCtx.destination);
    return analyser;
  } catch (e) {
    return null;
  }
}

function startMouth(analyser, onMouth) {
  if (!onMouth) return () => {};
  if (analyser) {
    const buf = new Float32Array(analyser.fftSize);
    let raf = 0;
    let level = 0;
    const tick = () => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      const target = Math.max(0, Math.min(1, (rms - 0.015) * 7));
      level += (target - level) * 0.5; // นุ่มขึ้นนิดหน่อย ไม่กระตุก
      onMouth(Math.round(level * 20) / 20);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }
  // ไม่มีตัววัดความดัง — เปิด/ปิดปากสลับแบบเดิม
  let open = false;
  let timer = 0;
  const toggle = () => {
    open = !open;
    onMouth(open);
    timer = setTimeout(toggle, 110 + Math.random() * 60);
  };
  toggle();
  return () => clearTimeout(timer);
}

function stopAudio() {
  if (!currentAudio) return;
  const a = currentAudio;
  currentAudio = null;
  a.stopMouth();
  for (const el of a.els) {
    try {
      el.pause();
      el.removeAttribute("src");
      el.load();
    } catch (e) {
      /* noop */
    }
  }
}

/** รับได้ทั้งลิงก์เดียว (string) หรือรายการท่อน [{ url, text }] */
function normalizeParts(audio, text) {
  if (typeof audio === "string") return [{ url: audio, text }];
  if (Array.isArray(audio)) return audio.filter((p) => p && typeof p.url === "string");
  return [];
}

/**
 * เล่นเสียงทีละท่อน — สร้าง <audio> ทุกท่อนตั้งแต่แรก เพื่อให้เครื่องประมวลผลสร้างท่อนถัดไปไปพร้อมกัน
 * ท่อนไหนเล่นไม่ได้ → ท่อนที่เหลือพูดด้วยเสียง Windows แทน
 */
function speakAudio(id, text, opts, callbacks) {
  const { onMouth } = opts;
  const waitMs = opts.urgent ? URGENT_START_TIMEOUT_MS : AUDIO_START_TIMEOUT_MS;
  const parts = normalizeParts(opts.audio, text);
  const session = { id, cancelled: false };
  currentSession = session;

  const els = parts.map((part) => {
    const el = new Audio();
    el.preload = "auto";
    el.src = part.url;
    return el;
  });
  const entry = { els, stopMouth: () => {} };
  currentAudio = entry;

  let idx = 0;
  let anyStarted = false;
  let finished = false;
  let startTimer = 0;

  function cleanup() {
    clearTimeout(startTimer);
    entry.stopMouth();
    entry.stopMouth = () => {};
    onMouth && onMouth(false);
  }
  function fallbackFrom(i) {
    if (finished || session.cancelled) return;
    finished = true;
    cleanup();
    if (currentAudio === entry) stopAudio();
    const rest = parts.slice(i).map((p) => p.text).join(" ").trim() || (i === 0 ? text : "");
    if (!anyStarted) callbacks.onStart && callbacks.onStart(id);
    if (!rest) {
      currentSession = null;
      callbacks.onDone && callbacks.onDone(id);
      return;
    }
    // พูดส่วนที่เหลือด้วยเสียง Windows — ตัด audio ออกเพื่อไม่ให้วนกลับมา
    speakSynth(id, rest, { ...opts, audio: null }, callbacks);
  }
  function done() {
    if (finished || session.cancelled) return;
    finished = true;
    cleanup();
    if (currentAudio === entry) stopAudio();
    currentSession = null;
    callbacks.onDone && callbacks.onDone(id);
  }

  function playIndex(i) {
    if (finished || session.cancelled) return;
    if (i >= els.length) return done();
    idx = i;
    const el = els[i];
    let started = false;
    const analyser = attachAnalyser(el);
    clearTimeout(startTimer);
    startTimer = setTimeout(() => fallbackFrom(i), waitMs);

    el.onplaying = () => {
      if (started || session.cancelled) return;
      started = true;
      clearTimeout(startTimer);
      if (!anyStarted) {
        anyStarted = true;
        callbacks.onStart && callbacks.onStart(id);
      }
      entry.stopMouth();
      entry.stopMouth = startMouth(analyser, onMouth);
    };
    el.onended = () => {
      if (idx !== i) return;
      entry.stopMouth();
      entry.stopMouth = () => {};
      playIndex(i + 1);
    };
    el.onerror = () => {
      if (idx !== i) return;
      if (started) playIndex(i + 1);
      else fallbackFrom(i);
    };
    const p = el.play();
    if (p && typeof p.catch === "function") p.catch(() => fallbackFrom(i));
  }

  if (els.length === 0) return speakSynth(id, text, { ...opts, audio: null }, callbacks);
  playIndex(0);
}

export function stop() {
  stopAudio();
  if (window.speechSynthesis) {
    try {
      window.speechSynthesis.cancel();
    } catch (e) {
      /* noop */
    }
  }
  if (currentSession) currentSession.cancelled = true;
  currentSession = null;
}

export function speak(id, text, opts = {}, callbacks = {}) {
  stop();
  if (opts.audio && (text || "").trim()) {
    speakAudio(id, text, opts, callbacks);
    return;
  }
  speakSynth(id, text, opts, callbacks);
}

function speakSynth(id, text, opts = {}, callbacks = {}) {
  const { voiceName, rate, pitch, onMouth } = opts;
  callbacks.onStart && callbacks.onStart(id);
  const session = { id, cancelled: false };
  currentSession = session;

  const chunks = splitChunks(text);
  if (!chunks.length) {
    currentSession = null;
    callbacks.onDone && callbacks.onDone(id);
    return;
  }
  const voice = pickVoice(voiceName);
  let idx = 0;

  function speakNext() {
    if (session.cancelled) return;
    if (idx >= chunks.length) {
      currentSession = null;
      callbacks.onDone && callbacks.onDone(id);
      return;
    }
    const chunkText = chunks[idx++];
    const utter = new SpeechSynthesisUtterance(chunkText);
    if (voice) utter.voice = voice;
    utter.lang = voice ? voice.lang : "th-TH";
    utter.rate = rate || 1;
    utter.pitch = pitch || 1;

    let mouthTimer = null;
    let safetyTimer = null;
    let mouthOpen = false;
    let timedOut = false; // true = ท่อนนี้ถูกตัดโดย safety timeout ไม่ใช่ error จริง ให้ไปท่อนถัดไปเงียบ ๆ

    function scheduleToggle() {
      if (session.cancelled) return;
      mouthOpen = !mouthOpen;
      onMouth && onMouth(mouthOpen);
      const delay = 110 + Math.random() * 60;
      mouthTimer = setTimeout(scheduleToggle, delay);
    }

    function cleanupTimers() {
      clearTimeout(mouthTimer);
      clearTimeout(safetyTimer);
      mouthTimer = null;
      safetyTimer = null;
    }

    utter.onstart = () => {
      scheduleToggle();
      safetyTimer = setTimeout(() => {
        timedOut = true;
        cleanupTimers();
        onMouth && onMouth(false);
        try {
          window.speechSynthesis.cancel();
        } catch (e) {
          /* noop */
        }
      }, chunkText.length * 250 + 3000);
    };

    utter.onboundary = () => {
      onMouth && onMouth(true);
    };

    utter.onend = () => {
      cleanupTimers();
      onMouth && onMouth(false);
      if (session.cancelled) return;
      speakNext();
    };

    utter.onerror = (event) => {
      cleanupTimers();
      onMouth && onMouth(false);
      if (session.cancelled) return;
      if (timedOut) {
        // เกิดจากการยกเลิกท่อนเองเพราะเกินเวลาปลอดภัย (ไม่ใช่ error จริง) ไปท่อนถัดไปเงียบ ๆ
        speakNext();
        return;
      }
      currentSession = null;
      callbacks.onError && callbacks.onError(id, (event && event.error) || "speech_error");
    };

    try {
      window.speechSynthesis.speak(utter);
    } catch (e) {
      cleanupTimers();
      currentSession = null;
      callbacks.onError && callbacks.onError(id, "speech_error");
    }
  }

  speakNext();
}
