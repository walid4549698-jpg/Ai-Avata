// รับภาพจากเครื่องแสดง → ส่งให้ vision → ตัดสินมี/ไม่มีคน (ข้อ 9.5 ข.)
import config from "./config.js";

const stateByDisplay = new Map();

// vision ถือว่า "ใช้งานได้" เฉพาะเมื่อตรวจสำเร็จจริงภายในช่วงเวลานี้ล่าสุด
// (ครอบคลุมทั้งกรณี VISION_URL ไม่ได้ตั้ง, เรียกไม่ติด, และ "ไม่มีเฟรมส่งมาเลย"
// เช่น ยังไม่เปิดกล้อง/ผู้ใช้ไม่อนุญาตกล้อง/เพิ่งต่อใหม่)
const VISION_FRESH_MS = 5000;

function getState(displayId) {
  let st = stateByDisplay.get(displayId);
  if (!st) {
    st = {
      present: false,
      faceRatio: 0,
      onSince: null,
      offSince: null,
      busy: false,
      pending: null,
      lastOkAt: null, // เวลาตรวจสำเร็จล่าสุด (null = ยังไม่เคยสำเร็จ)
    };
    stateByDisplay.set(displayId, st);
  }
  return st;
}

function isVisionFresh(st) {
  if (!config.visionUrl) return false;
  if (st.lastOkAt === null) return false;
  return Date.now() - st.lastOkAt <= VISION_FRESH_MS;
}

export function getPresence(displayId) {
  const st = getState(displayId);
  return { present: st.present, faceRatio: st.faceRatio, visionOk: isVisionFresh(st) };
}

export function reset(displayId) {
  stateByDisplay.delete(displayId);
}

async function detectFrame(buffer) {
  if (!config.visionUrl) {
    // ไม่ได้ตั้ง VISION_URL → ถือว่า vision ใช้งานไม่ได้ (ข้อ 15.2)
    throw new Error("VISION_URL is not configured");
  }
  const res = await fetch(`${config.visionUrl}/detect`, {
    method: "POST",
    headers: { "Content-Type": "image/jpeg" },
    body: buffer,
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`vision status ${res.status}`);
  return res.json();
}

function applyResult(st, result, settings, isSpeaking) {
  const now = Date.now();
  let faceRatio = 0;
  if (result && Array.isArray(result.faces) && result.faces.length > 0 && result.width) {
    for (const f of result.faces) {
      if (f.score >= 0.7) {
        const ratio = f.w / result.width;
        if (ratio > faceRatio) faceRatio = ratio;
      }
    }
  }
  st.faceRatio = faceRatio;
  const passed = faceRatio >= (settings?.presenceMinFace ?? 0.15);
  const onSec = settings?.presenceOnSec ?? 1;
  const offSec = settings?.presenceOffSec ?? 5;

  let changed = false;
  if (passed) {
    if (!st.onSince) st.onSince = now;
    st.offSince = null;
    if (!st.present && now - st.onSince >= onSec * 1000) {
      st.present = true;
      changed = true;
    }
  } else if (!isSpeaking) {
    if (!st.offSince) st.offSince = now;
    st.onSince = null;
    if (st.present && now - st.offSince >= offSec * 1000) {
      st.present = false;
      changed = true;
    }
  }
  return changed;
}

/**
 * ประมวลผลภาพใหม่สำหรับเครื่องแสดง (ทิ้งภาพเก่าที่ยังรอ ใช้ล่าสุดเสมอ)
 * @returns {Promise<null|{present, faceRatio, changed, visionOk}>}
 */
export async function handleFrame(displayId, buffer, settings, isSpeaking) {
  const st = getState(displayId);
  st.pending = buffer;
  if (st.busy) return null;
  st.busy = true;
  let aggregatedChanged = false;
  let lastOut = null;
  try {
    while (st.pending) {
      const frame = st.pending;
      st.pending = null;
      try {
        const result = await detectFrame(frame);
        st.lastOkAt = Date.now();
        const changed = applyResult(st, result, settings, isSpeaking);
        aggregatedChanged = aggregatedChanged || changed;
        lastOut = { present: st.present, faceRatio: st.faceRatio, changed: aggregatedChanged, visionOk: true };
      } catch {
        lastOut = { present: st.present, faceRatio: st.faceRatio, changed: aggregatedChanged, visionOk: isVisionFresh(st) };
      }
    }
  } finally {
    st.busy = false;
  }
  return lastOut;
}

export default { getPresence, reset, handleFrame };
