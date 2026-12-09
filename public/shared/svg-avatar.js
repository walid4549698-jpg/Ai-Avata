// public/shared/svg-avatar.js
// สร้างภาพตัวการ์ตูนสำรองด้วย SVG (ใช้เมื่อยังไม่มีไฟล์ภาพจริงใน /images)
// ใช้ร่วมกันระหว่าง public/display/avatar.js และ public/editor (ตัวอย่างอารมณ์)

export const EMOTIONS = ["neutral", "happy", "surprised", "sad"];

const FACE = {
  neutral: { eye: "normal", mouth: "line" },
  happy: { eye: "normal", mouth: "smile" },
  surprised: { eye: "wide", mouth: "o" },
  sad: { eye: "sad", mouth: "frown" },
};

function eyesMarkup(kind) {
  switch (kind) {
    case "wide":
      return '<circle cx="78" cy="95" r="12" fill="#2b2b2b"/><circle cx="142" cy="95" r="12" fill="#2b2b2b"/>';
    case "sad":
      return '<path d="M66 92 Q78 84 90 92" stroke="#2b2b2b" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M130 92 Q142 84 154 92" stroke="#2b2b2b" stroke-width="5" fill="none" stroke-linecap="round"/>';
    default:
      return '<circle cx="78" cy="95" r="9" fill="#2b2b2b"/><circle cx="142" cy="95" r="9" fill="#2b2b2b"/>';
  }
}

function mouthMarkup(kind, open) {
  if (open) {
    return '<ellipse cx="110" cy="150" rx="22" ry="18" fill="#7a2e2e"/><ellipse cx="110" cy="145" rx="15" ry="9" fill="#ffffff"/>';
  }
  switch (kind) {
    case "smile":
      return '<path d="M80 140 Q110 172 140 140" stroke="#7a2e2e" stroke-width="7" fill="none" stroke-linecap="round"/>';
    case "frown":
      return '<path d="M80 156 Q110 130 140 156" stroke="#7a2e2e" stroke-width="7" fill="none" stroke-linecap="round"/>';
    case "o":
      return '<ellipse cx="110" cy="148" rx="14" ry="14" fill="#7a2e2e"/>';
    default:
      return '<path d="M85 145 L135 145" stroke="#7a2e2e" stroke-width="7" stroke-linecap="round"/>';
  }
}

export function buildAvatarSVG(emotion, mouthOpen) {
  const face = FACE[emotion] || FACE.neutral;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220">
    <circle cx="110" cy="110" r="100" fill="#ffe9c7" stroke="#e0a95b" stroke-width="4"/>
    <circle cx="110" cy="118" r="80" fill="#ffd9a8"/>
    <path d="M40 70 Q110 10 180 70 Q180 40 110 30 Q40 40 40 70 Z" fill="#5a3b24"/>
    ${eyesMarkup(face.eye)}
    ${mouthMarkup(face.mouth, mouthOpen)}
    <circle cx="70" cy="128" r="10" fill="#ffb199" opacity="0.5"/>
    <circle cx="150" cy="128" r="10" fill="#ffb199" opacity="0.5"/>
  </svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

export function buildThinkingSVG() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220">
    <circle cx="110" cy="110" r="100" fill="#ffe9c7" stroke="#e0a95b" stroke-width="4"/>
    <circle cx="110" cy="118" r="80" fill="#ffd9a8"/>
    <path d="M40 70 Q110 10 180 70 Q180 40 110 30 Q40 40 40 70 Z" fill="#5a3b24"/>
    <circle cx="78" cy="95" r="9" fill="#2b2b2b"/>
    <path d="M130 90 Q142 82 154 90" stroke="#2b2b2b" stroke-width="5" fill="none" stroke-linecap="round"/>
    <path d="M85 148 L135 148" stroke="#7a2e2e" stroke-width="7" stroke-linecap="round"/>
    <circle cx="165" cy="55" r="6" fill="#ffffff" opacity="0.9"/>
    <circle cx="178" cy="40" r="9" fill="#ffffff" opacity="0.9"/>
    <circle cx="196" cy="24" r="13" fill="#ffffff" opacity="0.9"/>
  </svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

export function fallbackForKey(key) {
  if (key === "thinking") return buildThinkingSVG();
  const [emotion, mouth] = key.split("_");
  return buildAvatarSVG(emotion, mouth === "open");
}

export function allKeys() {
  const keys = [];
  for (const e of EMOTIONS) {
    keys.push(`${e}_closed`);
    keys.push(`${e}_open`);
  }
  keys.push("thinking");
  return keys;
}
