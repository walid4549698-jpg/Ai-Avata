// public/display/camera.js
// เปิด/ปิดกล้องตามคำสั่ง camera{enabled,fps,width,height,quality} จากเซิร์ฟเวอร์
// ย่อภาพเป็น canvas แล้วส่ง JPEG เป็น binary ทาง WebSocket ทีละภาพ (ไม่สะสมคิว)

let stream = null;
let track = null;
let timer = null;
let sending = false;
let video = null;
let canvas = null;
let ctx = null;

function ensureElements() {
  if (!video) {
    video = document.createElement("video");
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    video.style.display = "none";
    document.body.appendChild(video);
  }
  if (!canvas) {
    canvas = document.createElement("canvas");
    ctx = canvas.getContext("2d");
  }
}

export async function enable(config, sendBlob) {
  ensureElements();
  disable();
  const width = (config && config.width) || 320;
  const height = (config && config.height) || 240;
  const fps = (config && config.fps) || 2;
  const quality = (config && config.quality) || 0.6;

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: width }, height: { ideal: height } },
      audio: false,
    });
  } catch (e) {
    stream = null;
    return false;
  }

  track = stream.getVideoTracks()[0] || null;
  video.srcObject = stream;
  try {
    await video.play();
  } catch (e) {
    /* noop */
  }

  canvas.width = width;
  canvas.height = height;
  const interval = Math.max(200, Math.round(1000 / fps));

  timer = setInterval(() => {
    if (sending) return; // มีภาพค้างส่งอยู่ ทิ้งเฟรมนี้ไม่สะสมคิว
    if (!video.videoWidth) return;
    try {
      ctx.drawImage(video, 0, 0, width, height);
    } catch (e) {
      return;
    }
    sending = true;
    canvas.toBlob(
      (blob) => {
        sending = false;
        if (blob) sendBlob(blob);
      },
      "image/jpeg",
      quality
    );
  }, interval);

  return true;
}

export function disable() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (track) {
    try {
      track.stop();
    } catch (e) {
      /* noop */
    }
    track = null;
  }
  if (stream) {
    stream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch (e) {
        /* noop */
      }
    });
    stream = null;
  }
  if (video) video.srcObject = null;
  sending = false;
}

export function isEnabled() {
  return !!stream;
}
