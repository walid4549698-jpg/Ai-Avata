// public/display/tts.js
// พูดด้วย SpeechSynthesis ตาม voiceName/rate/pitch จาก config
// ตัดข้อความเป็นท่อน <=150 ตัวอักษร, ขยับปากตาม onstart/onboundary/onend (ข้อ 9.2/10)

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

export function stop() {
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
  const { voiceName, rate, pitch, onMouth } = opts;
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
