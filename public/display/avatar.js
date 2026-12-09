// public/display/avatar.js
// โหลดภาพ 9 สถานะ (4 อารมณ์ x ปากเปิด/ปิด + thinking) จาก /images/*.png
// ถ้าโหลดไม่สำเร็จ ใช้ภาพสำรอง SVG (shared/svg-avatar.js) แทนโดยอัตโนมัติ
// ไม่มีการ fade ระหว่างสลับภาพ (ตามข้อ 10/15.5)

import { allKeys, fallbackForKey } from "../shared/svg-avatar.js";

const KEYS = allKeys();
const sources = {};
let imgEl = null;
let lastKey = "";

function realPath(key) {
  return `/images/${key}.png`;
}

function loadOne(key) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      sources[key] = realPath(key);
      resolve();
    };
    img.onerror = () => {
      sources[key] = fallbackForKey(key);
      resolve();
    };
    img.src = realPath(key);
  });
}

export async function preload() {
  await Promise.all(KEYS.map(loadOne));
}

export function init(imageElement) {
  imgEl = imageElement;
}

export function imageFor(key) {
  return sources[key] || fallbackForKey(key);
}

export function showKey(key) {
  if (!imgEl) return;
  if (lastKey === key) return;
  imgEl.src = imageFor(key);
  lastKey = key;
}

export function hasRealImages() {
  return KEYS.every((k) => (sources[k] || "").startsWith("/images/"));
}
