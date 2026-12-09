// public/display/avatar.js
// ตัวการ์ตูนหน้าเครื่องแสดง = น้องบีเวอร์ CPW (shared/beaver.js — SVG เคลื่อนไหวได้)
// main.js สั่งผ่าน show(phase, emotion, mouthOpen) แล้วไฟล์นี้แปลงเป็นท่าทางของบีเวอร์
// ถ้าโหลด beaver.js ไม่ได้ ถอยไปใช้ภาพสำรอง SVG แบบเดิม (shared/svg-avatar.js)

import { fallbackForKey } from "../shared/svg-avatar.js";

// ความอ้าปากตอน TTS สลับ "เปิด" (0..1) — ไม่อ้าสุดเพื่อให้ดูเป็นธรรมชาติ
const MOUTH_OPEN = 0.75;

let beaver = null;
let fallbackImg = null;
let lastKey = "";

/** container = กล่องที่จะใส่ตัวการ์ตูน (div#avatar) */
export function init(container) {
  if (window.BeaverAvatar && typeof window.BeaverAvatar.create === "function") {
    try {
      beaver = window.BeaverAvatar.create(container, { background: false });
      return;
    } catch {
      beaver = null;
    }
  }
  fallbackImg = document.createElement("img");
  fallbackImg.className = "avatar-fallback";
  fallbackImg.alt = "";
  container.appendChild(fallbackImg);
}

/** เผื่อไว้ให้ main.js เรียกแบบเดิม — บีเวอร์ไม่ต้องโหลดภาพล่วงหน้า */
export async function preload() {}

/** อารมณ์ที่ใช้จริงในแต่ละช่วงของ state machine (ข้อ 10) */
function emotionFor(phase, emotion) {
  switch (phase) {
    case "thinking":
      return "thinking";
    case "idle":
    case "speaking":
      return emotion;
    case "error":
      return "sad";
    default:
      return "neutral"; // connecting / listening
  }
}

export function show(phase, emotion, mouthOpen) {
  const emo = emotionFor(phase, emotion);
  const talking = phase === "speaking" || phase === "error";
  const open = talking && !!mouthOpen;
  const key = `${emo}|${talking}|${open}`;
  if (key === lastKey) return;
  lastKey = key;

  if (beaver) {
    beaver.setEmotion(emo);
    beaver.setSpeaking(phase === "speaking");
    beaver.setMouth(open ? MOUTH_OPEN : 0);
    return;
  }
  if (fallbackImg) {
    const fbKey = emo === "thinking" ? "thinking" : `${emo}_${open ? "open" : "closed"}`;
    fallbackImg.src = fallbackForKey(fbKey);
  }
}

export function usingBeaver() {
  return !!beaver;
}
