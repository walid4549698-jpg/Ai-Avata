// public/display/stt.js
// ถอดเสียงด้วย Web Speech API (SpeechRecognition) ภาษาไทย
// เครื่องแสดงไม่ตัดสินด่านเปิดหูเอง ส่งทุกประโยคที่ถอดได้ไปให้เซิร์ฟเวอร์ตัดสิน (ข้อ 9.5)

const SpeechRecognitionImpl =
  window.SpeechRecognition || window.webkitSpeechRecognition || null;

const FILLERS = new Set(["อือ", "อ่า", "เอ่อ", "เอ้อ", "อ้อ", "เอ่", "อืม", "เออ"]);

function isFillerOnly(text) {
  const stripped = text.replace(/[\s.,!?๚๛…]/g, "");
  return FILLERS.has(stripped);
}

let recognition = null;
let active = false;
let shouldRun = false;
let handlers = {};
let restartTimer = null;
let errorFallbackTimer = null;
let endGeneration = 0; // เพิ่มทุกครั้งที่ onend ยิงจริง ใช้เช็คว่า onend มาแล้วหรือยัง

export function isSupported() {
  return !!SpeechRecognitionImpl;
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

  recognition.onresult = (event) => {
    // ถ้าถูกขอให้หยุดฟังไปแล้ว (เช่นเข้า thinking/speaking) ผลลัพธ์ที่มาช้าต้องถูกทิ้ง ไม่ส่งเป็น user_text
    if (!shouldRun) return;
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const text = (result[0] && result[0].transcript ? result[0].transcript : "").trim();
      if (!text) continue;
      if (result.isFinal) {
        if (text.length < 2 || isFillerOnly(text)) continue;
        handlers.onFinal && handlers.onFinal(text);
      } else {
        handlers.onInterim && handlers.onInterim(text);
      }
    }
  };

  recognition.onend = () => {
    // เครื่องถอดเสียงหยุดจริงแล้ว (ยืนยันจาก onend) ค่อยเริ่มใหม่ตรงนี้
    endGeneration++;
    clearTimeout(errorFallbackTimer);
    active = false;
    if (shouldRun) attemptStart();
  };

  recognition.onerror = (event) => {
    const err = event && event.error;
    if (err === "not-allowed" || err === "service-not-allowed") {
      shouldRun = false;
      active = false;
      handlers.onBlocked && handlers.onBlocked();
      return;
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
  } catch (e) {
    if (e && e.name === "InvalidStateError") {
      // เบราว์เซอร์บอกว่ากำลังรันอยู่แล้วจริง ๆ ถือว่าเริ่มสำเร็จ ไม่ต้อง retry วน
      active = true;
      return;
    }
    // อาจยังไม่พร้อม (เครื่องเดิมยังไม่หยุดจริง) ลองใหม่แบบมีเวลาหน่วง
    scheduleRestart();
  }
}

function scheduleRestart() {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    attemptStart();
  }, 300);
}

function scheduleErrorFallback() {
  const genAtSchedule = endGeneration;
  clearTimeout(errorFallbackTimer);
  errorFallbackTimer = setTimeout(() => {
    if (endGeneration !== genAtSchedule) return; // onend มายืนยันเรียบร้อยแล้ว ไม่ต้องทำซ้ำ
    // onend ยังไม่มาหลังรอ (บางเบราว์เซอร์ไม่ส่ง onend ตามหลัง error) บังคับถือว่าหยุดแล้วแล้วเริ่มใหม่
    active = false;
    attemptStart();
  }, 300);
}

export function start() {
  shouldRun = true;
  attemptStart();
}

export function stop() {
  shouldRun = false;
  clearTimeout(restartTimer);
  clearTimeout(errorFallbackTimer);
  if (recognition && active) {
    try {
      recognition.stop();
    } catch (e) {
      /* ไม่ต้องทำอะไร */
    }
  }
  // ไม่ตั้ง active=false ตรงนี้ทันที ปล่อยให้ onend ยืนยันว่าเครื่องถอดเสียงหยุดจริงก่อน
  // เพื่อให้การเริ่มใหม่ครั้งถัดไป (start()) รอ onend ของตัวเดิมเสมอ ไม่ชนกับ instance เดิมที่ยังไม่หยุด
}

export function isActive() {
  return active;
}
