// public/display/stt.js
// ถอดเสียงด้วย Web Speech API (SpeechRecognition) ภาษาไทย
// เครื่องแสดงไม่ตัดสินด่านเปิดหูเอง ส่งทุกประโยคที่ถอดได้ไปให้เซิร์ฟเวอร์ตัดสิน (ข้อ 9.5)
//
// กันประโยคหาย:
// - Chrome ไม่ยืนยันว่าจบประโยค (เสียงรบกวน / ตัดรอบเอง / เน็ตสะดุด) → ข้อความนิ่งครบ STABLE_MS หรือรอบจบ ส่งข้อความที่ได้แล้วไปเลย
// - เรียกชื่อแล้วหยุดนิดหนึ่งก่อนถาม → รอประโยคต่อ CALL_HOLD_MS แล้วส่งรวมกัน
// - เริ่มฟังใหม่ไม่สำเร็จ / เน็ตหรือไมค์มีปัญหา → ลองใหม่แบบเว้นระยะ และแจ้งขึ้นจอ

const SpeechRecognitionImpl =
  window.SpeechRecognition || window.webkitSpeechRecognition || null;

const STABLE_MS = 1500; // ข้อความไม่เปลี่ยนนานเท่านี้ = พูดจบแล้ว
const CALL_HOLD_MS = 900; // เรียกชื่ออย่างเดียว รอฟังคำถามต่อก่อนส่ง
const WATCHDOG_MS = 90 * 1000; // ไม่มีสัญญาณอะไรจากตัวถอดเสียงนานเท่านี้ = ค้าง เริ่มใหม่
const MAX_ALTERNATIVES = 3;
const PROBLEM_AFTER = 2; // ผิดพลาดติดกันกี่ครั้งจึงแจ้งขึ้นจอ

const FILLERS = new Set(["อือ", "อ่า", "เอ่อ", "เอ้อ", "อ้อ", "เอ่", "อืม", "เออ"]);
const compact = (text) => text.replace(/[\s.,!?๚๛…]/g, "");

function isFillerOnly(text) {
  return FILLERS.has(compact(text));
}

/** ชื่อ "ชลจิ" แบบหลวม ๆ (รวมที่ถอดเสียงเพี้ยน เช่น จุนจิ จนถึง ชนที่) — ใช้แค่ตัดสินว่าจะรอฟังต่อไหม เซิร์ฟเวอร์เป็นคนตัดสินจริง */
const NAME_LIKE = new RegExp(
  "(?:น้อง|นอง|ลอง|พี่|คุณ)?(?:" +
    "(?:ชะละ|ชล(?:ละ|ะ)?|โชน|ชอน|ชวน|ช[ุ]?้?น|ฉล|ฉนวน|ฉวน|ฉ[ุ]?้?น|ฉง|ซ[ุ]?น|ซล|จ[ุู]?้?น|จุ๋ม|จง|จัน|ช่วง|ส่?วน|สม|คน)" +
    "(?:[จชฉ][ิีึื][่-๋]?อ?(?:ตร์?|ต์?|[นบ])?|จริง|ที่?|ธี|สิ|ถึง|จะ|กิน|G)|" +
    "จู้จี้|เจ้าจี้|^จุ้?น$|^จ้น$|" +
    "(?:ch|sh|j)[ou]h?[ln]e?-?(?:jee|jie|ji|chi|gi))",
  "gi"
);
const CALL_EXTRA = 5; // เรียกแบบมีคำแถมสั้น ๆ ได้ เช่น "ชลจิครับ"

/** เรียกชื่ออย่างเดียว ยังไม่มีคำถาม */
function isCallOnly(text) {
  const t = compact(text);
  const rest = t.replace(NAME_LIKE, "");
  return rest !== t && rest.length <= CALL_EXTRA;
}

let recognition = null;
let active = false;
let shouldRun = false;
let handlers = {};
let restartTimer = null;
let errorFallbackTimer = null;
let stableTimer = null;
let holdTimer = null;
let watchdogTimer = null;
let endGeneration = 0; // เพิ่มทุกครั้งที่ onend ยิงจริง ใช้เช็คว่า onend มาแล้วหรือยัง
let pending = ""; // ข้อความที่ถอดได้แล้วแต่ Chrome ยังไม่ยืนยันว่าจบ
let held = null; // { text, alts } เรียกชื่อแล้ว รอประโยคต่อ
let errorCount = 0;
let problem = null;

export function isSupported() {
  return !!SpeechRecognitionImpl;
}

function setProblem(next) {
  if (next === problem) return;
  problem = next;
  handlers.onProblem && handlers.onProblem(next); // null = หายแล้ว
}

function clearText() {
  clearTimeout(stableTimer);
  clearTimeout(holdTimer);
  pending = "";
  held = null;
}

function flushHeld() {
  clearTimeout(holdTimer);
  const h = held;
  held = null;
  if (h && handlers.onFinal) handlers.onFinal(h.text, h.alts);
}

/** ได้ประโยคหนึ่งแล้ว: ส่งเลย หรือถ้าเป็นแค่คำเรียกให้รอฟังต่อ */
function deliver(text, alts = []) {
  clearTimeout(stableTimer);
  pending = "";
  if (compact(text).length === 0 || isFillerOnly(text)) return;
  if (held) {
    // คำเรียกที่รออยู่ + ประโยคนี้ = ประโยคเดียวกัน
    const call = held.text;
    held = { text: `${call} ${text}`, alts: alts.map((a) => `${call} ${a}`) };
    flushHeld();
    return;
  }
  if (isCallOnly(text)) {
    held = { text, alts };
    clearTimeout(holdTimer);
    holdTimer = setTimeout(flushHeld, CALL_HOLD_MS);
    return;
  }
  handlers.onFinal && handlers.onFinal(text, alts);
}

/** Chrome ไม่ยืนยันว่าจบประโยคสักที — ใช้ข้อความที่ได้แล้ว และเริ่มรอบใหม่ (กันส่งซ้ำเมื่อ Chrome ยืนยันทีหลัง) */
function takePending() {
  if (!pending) return;
  const text = pending;
  deliver(text);
  if (shouldRun && active) abortSession();
}

function abortSession() {
  try {
    recognition.abort();
  } catch (e) {
    /* noop */
  }
}

function kickWatchdog() {
  clearTimeout(watchdogTimer);
  if (!shouldRun) return;
  watchdogTimer = setTimeout(() => {
    if (!shouldRun) return;
    abortSession();
    scheduleErrorFallback();
  }, WATCHDOG_MS);
}

export function init(cb) {
  handlers = cb || {};
  if (!SpeechRecognitionImpl) {
    handlers.onUnsupported && handlers.onUnsupported();
    return false;
  }
  recognition = new SpeechRecognitionImpl();
  recognition.lang = "th-TH";
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = MAX_ALTERNATIVES;

  recognition.onresult = (event) => {
    // ถ้าถูกขอให้หยุดฟังไปแล้ว (เช่นเข้า thinking/speaking) ผลลัพธ์ที่มาช้าต้องถูกทิ้ง ไม่ส่งเป็น user_text
    if (!shouldRun) return;
    errorCount = 0;
    setProblem(null);
    kickWatchdog();
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const texts = [];
      for (let k = 0; k < (result.length || 1); k++) {
        const t = ((result[k] && result[k].transcript) || "").trim();
        if (t && !texts.includes(t)) texts.push(t);
      }
      if (!texts.length) continue;
      if (result.isFinal) deliver(texts[0], texts.slice(1));
      else interim += (interim ? " " : "") + texts[0];
      if (!shouldRun) return; // ส่งไปแล้วเข้าโหมดคิด
    }
    if (!interim) return;
    clearTimeout(holdTimer); // กำลังพูดต่อจากคำเรียก รอให้จบประโยค
    if (interim !== pending) {
      pending = interim;
      clearTimeout(stableTimer);
      stableTimer = setTimeout(takePending, STABLE_MS);
    }
    handlers.onInterim && handlers.onInterim(held ? `${held.text} ${interim}` : interim);
  };

  recognition.onaudiostart = () => kickWatchdog();
  recognition.onspeechstart = () => kickWatchdog();

  recognition.onend = () => {
    // เครื่องถอดเสียงหยุดจริงแล้ว (ยืนยันจาก onend) ค่อยเริ่มใหม่ตรงนี้
    endGeneration++;
    clearTimeout(errorFallbackTimer);
    active = false;
    if (!shouldRun) return;
    if (pending) deliver(pending); // รอบจบก่อนยืนยันประโยค — ไม่ทิ้งข้อความที่ได้แล้ว
    else if (held) {
      clearTimeout(holdTimer);
      holdTimer = setTimeout(flushHeld, CALL_HOLD_MS);
    }
    if (!shouldRun) return;
    if (errorCount > 0) scheduleRestart(Math.min(5000, 300 * 2 ** (errorCount - 1)));
    else attemptStart();
  };

  recognition.onerror = (event) => {
    const err = event && event.error;
    if (err === "not-allowed" || err === "service-not-allowed") {
      shouldRun = false;
      active = false;
      clearText();
      handlers.onBlocked && handlers.onBlocked();
      return;
    }
    // no-speech / aborted เป็นเรื่องปกติ ที่เหลือ (network, audio-capture ฯลฯ) คือรับเสียงไม่ได้จริง
    if (err !== "no-speech" && err !== "aborted") {
      errorCount++;
      if (errorCount >= PROBLEM_AFTER) setProblem(err === "audio-capture" ? "mic" : err === "network" ? "network" : "other");
    }
    // ปกติ onend จะตามมาเสมอหลัง onerror แล้วค่อยเริ่มใหม่ที่นั่น
    // ตั้ง fallback ไว้เผื่อบางเบราว์เซอร์ไม่ส่ง onend ตามหลัง error
    if (shouldRun) scheduleErrorFallback();
  };

  return true;
}

function attemptStart() {
  if (!shouldRun || !recognition || active) return;
  try {
    recognition.start();
    active = true;
    kickWatchdog();
  } catch (e) {
    if (e && e.name === "InvalidStateError") {
      // เบราว์เซอร์บอกว่ากำลังรันอยู่แล้วจริง ๆ ถือว่าเริ่มสำเร็จ ไม่ต้อง retry วน
      active = true;
      kickWatchdog();
      return;
    }
    // อาจยังไม่พร้อม (เครื่องเดิมยังไม่หยุดจริง) ลองใหม่แบบมีเวลาหน่วง
    scheduleRestart();
  }
}

function scheduleRestart(ms = 300) {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    attemptStart();
  }, ms);
}

function scheduleErrorFallback() {
  const genAtSchedule = endGeneration;
  clearTimeout(errorFallbackTimer);
  errorFallbackTimer = setTimeout(() => {
    if (endGeneration !== genAtSchedule) return; // onend มายืนยันเรียบร้อยแล้ว ไม่ต้องทำซ้ำ
    // onend ยังไม่มาหลังรอ (บางเบราว์เซอร์ไม่ส่ง onend ตามหลัง error) บังคับถือว่าหยุดแล้วแล้วเริ่มใหม่
    active = false;
    attemptStart();
  }, 1000);
}

export function start() {
  shouldRun = true;
  attemptStart();
}

export function stop() {
  shouldRun = false;
  clearTimeout(restartTimer);
  clearTimeout(errorFallbackTimer);
  clearTimeout(watchdogTimer);
  clearText();
  // abort ไม่ใช่ stop: ไม่ต้องรอ Chrome สรุปประโยค ไมค์จึงพร้อมเปิดใหม่เร็วกว่า (ผลที่ค้างอยู่ไม่ใช้อยู่แล้ว)
  if (recognition && active) abortSession();
  // ไม่ตั้ง active=false ตรงนี้ทันที ปล่อยให้ onend ยืนยันว่าเครื่องถอดเสียงหยุดจริงก่อน
  // เพื่อให้การเริ่มใหม่ครั้งถัดไป (start()) รอ onend ของตัวเดิมเสมอ ไม่ชนกับ instance เดิมที่ยังไม่หยุด
}

/** ข้อความที่ได้ยินแล้วแต่ยังไม่ได้ส่ง (พูดยังไม่จบ) */
export function unsent() {
  return [held && held.text, pending].filter(Boolean).join(" ");
}

export function isActive() {
  return active;
}
