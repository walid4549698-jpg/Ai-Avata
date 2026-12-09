// public/shared/api.js
// ช่วยจัดการ PIN ผู้ควบคุม (sessionStorage) และเรียก REST API แบบใส่ header X-Operator-Pin ให้อัตโนมัติ
// ใช้ร่วมกันระหว่าง public/operator และ public/editor

export const EMOTIONS = ["neutral", "happy", "surprised", "sad"];
export const EMOTION_LABELS = {
  neutral: "ปกติ",
  happy: "ดีใจ",
  surprised: "ตกใจ",
  sad: "เสียใจ",
};

const PIN_KEY = "operatorPin";

export function getPin() {
  return sessionStorage.getItem(PIN_KEY) || "";
}

export function setPin(pin) {
  sessionStorage.setItem(PIN_KEY, pin);
}

export function clearPin() {
  sessionStorage.removeItem(PIN_KEY);
}

export class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const pin = getPin();
  if (pin) headers.set("X-Operator-Pin", pin);
  const res = await fetch(path, { ...options, headers });
  if (res.status === 401) {
    clearPin();
    throw new ApiError("ต้องใส่รหัส PIN ใหม่", 401, null);
  }
  return res;
}

export async function apiJson(path, options = {}) {
  const res = await apiFetch(path, options);
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    throw new ApiError((body && body.message) || `เรียก API ล้มเหลว (${res.status})`, res.status, body);
  }
  return body;
}

export async function apiText(path, options = {}) {
  const res = await apiFetch(path, options);
  const body = await res.text();
  if (!res.ok) {
    throw new ApiError(`เรียก API ล้มเหลว (${res.status})`, res.status, body);
  }
  return body;
}
