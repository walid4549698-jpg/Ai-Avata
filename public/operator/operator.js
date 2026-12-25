// public/operator/operator.js
// แผงผู้ควบคุม (ข้อ 6.3, 7, 11, 15.3, 15.4)

import { getPin, setPin, clearPin, apiJson, ApiError } from "../shared/api.js";

const pinScreen = document.getElementById("pin-screen");
const pinForm = document.getElementById("pin-form");
const pinInput = document.getElementById("pin-input");
const pinError = document.getElementById("pin-error");
const appEl = document.getElementById("app");

const healthLlm = document.getElementById("health-llm");
const healthVision = document.getElementById("health-vision");
const healthIndex = document.getElementById("health-index");
const logoutBtn = document.getElementById("logout-btn");

const displaysTableBody = document.querySelector("#displays-table tbody");
const transcriptEl = document.getElementById("transcript");
const retrievalView = document.getElementById("retrieval-view");

const settingsForm = document.getElementById("settings-form");
const settingsError = document.getElementById("settings-error");
const settingsSaved = document.getElementById("settings-saved");
const voiceSelect = document.getElementById("voice-select");
const wakeWordsList = document.getElementById("wake-words-list");
const wakeWordInput = document.getElementById("wake-word-input");
const addWakeWordBtn = document.getElementById("add-wake-word-btn");

const targetDisplaySelect = document.getElementById("target-display");
const stopBtn = document.getElementById("stop-btn");
const resetMemoryBtn = document.getElementById("reset-memory-btn");
const listeningToggle = document.getElementById("listening-toggle");

const freeTextInput = document.getElementById("free-text-input");
const freeTextEmotion = document.getElementById("free-text-emotion");
const freeTextSend = document.getElementById("free-text-send");

const scriptSearch = document.getElementById("script-search");
const scriptEntriesEl = document.getElementById("script-entries");

const wakeTrainingToggle = document.getElementById("wake-training-toggle");
const wakeTrainingCountdown = document.getElementById("wake-training-countdown");
const rawHeardList = document.getElementById("raw-heard-list");

let ws = null;
let settings = null;
let displays = {}; // displayId -> info
let wakeWords = [];
let scriptData = null;
let wakeTrainingUntil = 0;
let wakeTrainingTimer = null;

// ---------- PIN ----------

const offlineBanner = document.getElementById("offline-banner");

function showPinScreen(message) {
  pinScreen.hidden = false;
  appEl.hidden = true;
  if (message) {
    pinError.textContent = message;
    pinError.hidden = false;
  } else {
    pinError.hidden = true;
  }
}

function showApp() {
  pinScreen.hidden = true;
  appEl.hidden = false;
}

pinForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const pin = pinInput.value.trim();
  if (!pin) return;
  setPin(pin);
  connectWs();
});

logoutBtn.addEventListener("click", () => {
  clearPin();
  if (ws) ws.close();
  showPinScreen();
});

// ---------- WebSocket ----------

function connectWs() {
  const pin = getPin();
  if (!pin) {
    showPinScreen();
    return;
  }
  const wsUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
  ws = new WebSocket(wsUrl);
  ws.addEventListener("open", () => {
    ws.send(JSON.stringify({ type: "hello", role: "operator", pin }));
  });
  ws.addEventListener("message", (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch (e) {
      return;
    }
    handleWsMessage(msg);
  });
  ws.addEventListener("close", (event) => {
    if (event.code === 4001) {
      clearPin();
      showPinScreen("รหัส PIN ไม่ถูกต้อง");
    } else {
      // เชื่อมต่อหลุดด้วยเหตุอื่น ลองใหม่
      offlineBanner.hidden = appEl.hidden;
      setTimeout(() => {
        if (getPin()) connectWs();
      }, 2000);
    }
  });
}

function handleWsMessage(msg) {
  switch (msg.type) {
    case "hello_ok":
      offlineBanner.hidden = true;
      readySound();
      settings = msg.settings;
      showApp();
      fillSettingsForm();
      loadScripts();
      break;
    case "error":
      if (appEl.hidden) showPinScreen(msg.message || "รหัส PIN ไม่ถูกต้อง");
      else addTranscriptEvent({ kind: "error", displayId: "แผง", text: msg.message }); // สั่งงานผิดพลาด ไม่ใช่รหัสผิด — ห้ามเด้งครูออก
      break;
    case "quiz_notice":
      quizStatusEl.textContent = msg.message || "";
      break;
    case "displays":
      updateDisplays(msg);
      break;
    case "event":
      addTranscriptEvent(msg);
      break;
    case "retrieval":
      showRetrieval(msg);
      break;
    case "settings":
      settings = msg;
      fillSettingsForm();
      break;
    case "wake_training":
      wakeTrainingUntil = msg.enabled ? msg.until || 0 : 0;
      updateWakeTrainingUi(msg.enabled);
      break;
    case "raw_heard":
      addRawHeard(msg);
      break;
    case "quiz":
      updateQuizStatus(msg);
      break;
    case "care_alert":
      showCareAlert(msg);
      break;
    case "care_remind": // ยังไม่มีใครกดรับทราบ เตือนซ้ำ
      if (careAlerts.length) beep();
      break;
    case "care_list":
      setCareAlerts(msg.alerts || []);
      break;
    case "quiz_win":
      showQuizWinner(msg);
      break;
    default:
      break;
  }
}

// ---------- แท็บ ----------

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
  });
});

// ---------- เครื่องแสดง / สถานะ ----------

function ensureTargetOption(displayId) {
  if (!displayId) return;
  const exists = Array.from(targetDisplaySelect.options).some((o) => o.value === displayId);
  if (!exists) {
    const opt = document.createElement("option");
    opt.value = displayId;
    opt.textContent = displayId;
    targetDisplaySelect.appendChild(opt);
  }
}

function remainingSeconds(until) {
  if (!until) return 0;
  const diff = Math.round((until - Date.now()) / 1000);
  return diff > 0 ? diff : 0;
}

function updateDisplays(list) {
  displays = {};
  (list.displays || list || []).forEach((d) => {
    displays[d.displayId] = d;
    ensureTargetOption(d.displayId);
  });
  renderDisplaysTable();
}

let tickTimer = setInterval(renderDisplaysTable, 1000);

function renderDisplaysTable() {
  displaysTableBody.textContent = "";
  Object.values(displays).forEach((d) => {
    const tr = document.createElement("tr");

    const cells = [
      d.displayId,
      d.state || "-",
      d.online ? "ออนไลน์" : "ออฟไลน์",
      d.attention && d.attention.on ? `เปิด (${remainingSeconds(d.attention.until)} วิ)` : "ปิด",
      d.presence ? (d.presence.present ? "มีคน" : "ไม่มีคน") : "-",
      d.presence && typeof d.presence.faceRatio === "number" ? d.presence.faceRatio.toFixed(2) : "-",
      typeof d.ignoredCount === "number" ? String(d.ignoredCount) : "-",
      d.visionOk === false ? "ขัดข้อง" : d.visionOk === true ? "ปกติ" : "-",
    ];
    cells.forEach((text) => {
      const td = document.createElement("td");
      td.textContent = text;
      tr.appendChild(td);
    });

    const controlTd = document.createElement("td");
    const stopOne = document.createElement("button");
    stopOne.type = "button";
    stopOne.textContent = "หยุด";
    stopOne.addEventListener("click", () => sendWs({ type: "stop", displayId: d.displayId }));
    controlTd.appendChild(stopOne);
    tr.appendChild(controlTd);

    displaysTableBody.appendChild(tr);
  });
}

// ---------- บทสนทนาสด ----------

const KIND_LABEL = {
  interim: "กำลังถอดเสียง",
  user_text: "ได้ยิน",
  memory_used: "จำได้ว่าถามก่อนหน้า",
  say: "ตอบ",
  error: "ผิดพลาด",
  memory_reset: "ล้างความจำ",
  quiz_win: "ผู้ชนะเกม",
  care_alert: "ต้องไปดูแล",
  care_done: "ครูรับทราบแล้ว",
};

// ---------- เกมตอบคำถาม ----------

const quizStatusEl = document.getElementById("quiz-status");
const quizAlert = document.getElementById("quiz-alert");
const quizAlertText = document.getElementById("quiz-alert-text");
const quizWinnersEl = document.getElementById("quiz-winners");
const quizGames = {}; // displayId -> ข้อความสถานะ
let quizWinners = 0;

const QUIZ_OUTCOME = {
  start: "เริ่มเกม",
  correct: "ตอบถูก",
  wrong: "ตอบผิด",
  chat: "คุยเรื่องอื่น",
  repeat: "ขอฟังคำถามซ้ำ",
  unclear: "ฟังไม่ออกว่าตอบข้อไหน ให้ตอบใหม่",
  quit: "เลิกเล่น",
  win: "ชนะ",
  lose: "ไม่ได้รางวัล",
  left: "ผู้เล่นเดินออกไป",
  stopped: "ผู้ควบคุมจบเกม",
  urgent: "หยุดเพราะมีเหตุด่วน",
  unavailable: "ตั้งคำถามไม่ได้",
  error: "ตั้งคำถามข้อต่อไปไม่ได้",
};

function updateQuizStatus(msg) {
  const s = msg.status;
  quizGames[msg.displayId] = s
    ? `[${msg.displayId}] กำลังเล่น ข้อ ${Math.min(s.asked + 1, s.total)} จาก ${s.total} · ถูก ${s.correct} (ต้องถูก ${s.need}) · ล่าสุด: ${QUIZ_OUTCOME[msg.outcome] || msg.outcome}`
    : null;
  const lines = Object.values(quizGames).filter(Boolean);
  quizStatusEl.textContent = lines.length ? lines.join("\n") : `ยังไม่มีใครเล่น (ล่าสุด: ${QUIZ_OUTCOME[msg.outcome] || msg.outcome})`;
}

let beepCtx = null;
const soundBanner = document.getElementById("sound-banner");

/** Chrome ไม่ให้หน้าเว็บมีเสียงจนกว่าจะคลิกครั้งแรก (เช่นหลังรีเฟรช) — บอกครูไว้ ไม่อย่างนั้นเตือนแบบไม่มีเสียง */
function readySound() {
  try {
    beepCtx ??= new (window.AudioContext || window.webkitAudioContext)();
    const show = () => (soundBanner.hidden = beepCtx.state === "running");
    beepCtx.onstatechange = show;
    beepCtx.resume();
    show();
  } catch {
    /* เบราว์เซอร์ไม่มีเสียง — ยังเห็นแถบแจ้งเตือน */
  }
}
window.addEventListener("pointerdown", () => beepCtx?.resume());
window.addEventListener("keydown", () => beepCtx?.resume());

function beep() {
  try {
    const ctx = (beepCtx ??= new (window.AudioContext || window.webkitAudioContext)());
    ctx.resume();
    [0, 0.25].forEach((t) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      g.gain.value = 0.2;
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.15);
    });
  } catch {
    /* เบราว์เซอร์ไม่ให้เล่นเสียง — ยังเห็นแถบแจ้งเตือน */
  }
}

function showQuizWinner(msg) {
  quizWinners += 1;
  quizWinnersEl.textContent = `ผู้ชนะวันนี้: ${quizWinners} คน`;
  const time = new Date(msg.at || Date.now()).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
  quizAlertText.textContent = `มีผู้ชนะที่จอ ${msg.displayId} (ตอบถูก ${msg.correct} จาก ${msg.total} ข้อ เวลา ${time}) — นำรางวัลไปให้ได้เลย`;
  quizAlert.hidden = false;
  beep();
}

document.getElementById("quiz-alert-done").addEventListener("click", () => {
  quizAlert.hidden = true;
});

// ---------- เหตุด่วน (เจ็บ ถูกทำร้าย อยากทำร้ายตัวเอง ฯลฯ) ----------
// แต่ละเหตุมีปุ่มรับทราบของตัวเอง เหตุใหม่ไม่ทับเหตุเก่า และทุกแผงเห็นตรงกัน
const careAlertsEl = document.getElementById("care-alerts");
const PAGE_TITLE = document.title;
const BEEP_GAP_MS = 5000; // เรื่องเดิมถูกพูดรัว เตือนซ้ำไม่ถี่กว่านี้
let careAlerts = [];
let lastRepeatBeep = 0;

function showCareAlert(alert) {
  const i = careAlerts.findIndex((a) => a.id === alert.id);
  if (i === -1) careAlerts.unshift(alert);
  else careAlerts[i] = alert;
  renderCareAlerts();
  if (!alert.repeat) beep();
  else if (Date.now() - lastRepeatBeep > BEEP_GAP_MS) {
    lastRepeatBeep = Date.now();
    beep();
  }
}

/** รายการล่าสุดจากเซิร์ฟเวอร์ (เปิดแผง ต่อใหม่ หรือมีครูคนอื่นรับทราบ) */
function setCareAlerts(list) {
  const known = new Set(careAlerts.map((a) => a.id));
  const isNew = list.some((a) => !known.has(a.id));
  careAlerts = [...list].reverse();
  renderCareAlerts();
  if (isNew) beep();
}

function renderCareAlerts() {
  const clock = (t) => new Date(t).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
  careAlertsEl.hidden = careAlerts.length === 0;
  document.title = careAlerts.length ? `⚠ เหตุด่วน ${careAlerts.length} เรื่อง — ${PAGE_TITLE}` : PAGE_TITLE;
  careAlertsEl.replaceChildren(
    ...careAlerts.map((a) => {
      const row = document.createElement("div");
      row.className = "quiz-alert care-alert";
      const text = document.createElement("strong");
      text.textContent = `จอ ${a.displayId} เวลา ${clock(a.at)}: ${a.label} — ช่วยไปดูด้วย${a.count > 1 ? ` (แจ้งซ้ำ ${a.count} ครั้ง ล่าสุด ${clock(a.lastAt)})` : ""}`;
      const done = document.createElement("button");
      done.type = "button";
      done.textContent = "รับทราบ ดูแลแล้ว";
      done.addEventListener("click", () => sendWs({ type: "care_ack", id: a.id }));
      row.append(text, done);
      return row;
    })
  );
}

document.getElementById("quiz-start-btn").addEventListener("click", () => {
  const payload = { type: "quiz_start" };
  const id = currentTargetDisplayId();
  if (id) payload.displayId = id;
  sendWs(payload);
});
document.getElementById("quiz-stop-btn").addEventListener("click", () => sendWs({ type: "quiz_stop" }));

function addTranscriptEvent(evt) {
  if (evt.kind === "memory_reset") {
    const div = document.createElement("div");
    div.className = "transcript-divider";
    div.textContent = `— ล้างความจำ (${evt.reason || ""}) —`;
    transcriptEl.appendChild(div);
  } else {
    const div = document.createElement("div");
    div.className = `transcript-item kind-${evt.kind}`;
    const label = KIND_LABEL[evt.kind] || evt.kind;
    let line = `[${evt.displayId || ""}] ${label}: ${evt.text || ""}`;
    div.textContent = line;
    if (evt.emotion) {
      const b = document.createElement("span");
      b.className = "badge";
      b.textContent = evt.emotion;
      div.appendChild(b);
    }
    if (evt.source) {
      const b = document.createElement("span");
      b.className = "badge";
      b.textContent = evt.source;
      div.appendChild(b);
    }
    transcriptEl.appendChild(div);
  }
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
  while (transcriptEl.children.length > 300) {
    transcriptEl.removeChild(transcriptEl.firstChild);
  }
}

function showRetrieval(msg) {
  const lines = [];
  lines.push(`เครื่อง: ${msg.displayId}  เวลา: ${msg.ms} ms`);
  if (msg.scriptMatch) {
    lines.push(`ตรงสคริปต์: ${msg.scriptMatch.entryId} (คะแนน ${msg.scriptMatch.score.toFixed(2)})`);
  } else {
    lines.push("ไม่ตรงสคริปต์โดยตรง");
  }
  if (msg.chunks && msg.chunks.length) {
    lines.push("ท่อนความรู้ที่ใช้:");
    msg.chunks.forEach((c) => {
      lines.push(`  - [${c.source}] (${c.score.toFixed(2)}) ${c.preview}`);
    });
  }
  retrievalView.textContent = lines.join("\n");
}

// ---------- ส่งคำสั่ง ----------

function sendWs(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

function currentTargetDisplayId() {
  return targetDisplaySelect.value || undefined;
}

stopBtn.addEventListener("click", () => {
  const payload = { type: "stop" };
  const id = currentTargetDisplayId();
  if (id) payload.displayId = id;
  sendWs(payload);
});

resetMemoryBtn.addEventListener("click", () => {
  const payload = { type: "reset_memory" };
  const id = currentTargetDisplayId();
  if (id) payload.displayId = id;
  sendWs(payload);
});

listeningToggle.addEventListener("change", () => {
  const payload = { type: "set_listening", enabled: listeningToggle.checked };
  const id = currentTargetDisplayId();
  if (id) payload.displayId = id;
  sendWs(payload);
});

document.querySelectorAll('input[name="mode"]').forEach((radio) => {
  radio.addEventListener("change", () => {
    if (radio.checked) sendWs({ type: "set_mode", mode: radio.value });
  });
});

freeTextSend.addEventListener("click", () => {
  const text = freeTextInput.value.trim();
  if (!text) return;
  const payload = { type: "manual_say", text, emotion: freeTextEmotion.value };
  const id = currentTargetDisplayId();
  if (id) payload.displayId = id;
  sendWs(payload);
});

// ---------- ตั้งค่า ----------

function fillSettingsForm() {
  if (!settings) return;
  const form = settingsForm;
  Object.entries(settings).forEach(([key, value]) => {
    const field = form.elements.namedItem(key);
    if (!field) return;
    if (field.type === "checkbox") {
      field.checked = !!value;
    } else {
      field.value = value;
    }
  });
  document.querySelectorAll('input[name="mode"]').forEach((radio) => {
    radio.checked = radio.value === settings.mode;
  });
  wakeWords = Array.isArray(settings.wakeWords) ? [...settings.wakeWords] : [];
  renderWakeWords();
  document.getElementById("quiz-start-words").value = (settings.quizStartWords || []).join(", ");
  renderVoiceOptions();
}

function renderWakeWords() {
  wakeWordsList.textContent = "";
  wakeWords.forEach((w, idx) => {
    const chip = document.createElement("span");
    chip.className = "wake-word-chip";
    const span = document.createElement("span");
    span.textContent = w;
    chip.appendChild(span);
    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.textContent = "×";
    removeBtn.setAttribute("aria-label", `ลบคำเรียก ${w}`);
    removeBtn.addEventListener("click", () => {
      wakeWords.splice(idx, 1);
      renderWakeWords();
    });
    chip.appendChild(removeBtn);
    wakeWordsList.appendChild(chip);
  });
}

addWakeWordBtn.addEventListener("click", () => {
  const value = wakeWordInput.value.trim();
  if (!value) return;
  if (!wakeWords.includes(value)) wakeWords.push(value);
  wakeWordInput.value = "";
  renderWakeWords();
});

function renderVoiceOptions() {
  const current = settings ? settings.voiceName : "";
  const voiceSet = new Set();
  Object.values(displays).forEach((d) => {
    (d.voices || []).forEach((v) => voiceSet.add(v.name));
  });
  voiceSelect.textContent = "";
  const blank = document.createElement("option");
  blank.value = "";
  blank.textContent = "(เสียงเริ่มต้นของระบบ)";
  voiceSelect.appendChild(blank);
  voiceSet.forEach((name) => {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    voiceSelect.appendChild(opt);
  });
  if (current) voiceSelect.value = current;
}

settingsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  settingsError.hidden = true;
  settingsSaved.hidden = true;
  const formData = new FormData(settingsForm);
  const payload = {};
  for (const [key, value] of formData.entries()) {
    const field = settingsForm.elements.namedItem(key);
    if (field.type === "number") {
      if (value === "") continue; // ห้ามส่งช่องว่าง/null
      const num = Number(value);
      if (Number.isNaN(num)) continue; // ห้ามส่ง NaN
      payload[key] = num;
    } else if (field.type === "checkbox") {
      payload[key] = field.checked;
    } else {
      if (value === "") continue; // ห้ามส่งช่องว่าง
      payload[key] = value;
    }
  }
  payload.presenceGreet = settingsForm.elements.namedItem("presenceGreet").checked;
  payload.quizIdleHint = settingsForm.elements.namedItem("quizIdleHint").value.trim(); // เว้นว่างได้ = ไม่แสดง
  payload.quizEnabled = settingsForm.elements.namedItem("quizEnabled").checked;
  if (wakeWords.length) payload.wakeWords = wakeWords;
  const startWords = document
    .getElementById("quiz-start-words")
    .value.split(/[,，]/)
    .map((w) => w.trim())
    .filter(Boolean);
  if (startWords.length) payload.quizStartWords = startWords;
  if (payload.quizWinAt > payload.quizQuestions) {
    settingsError.textContent = "จำนวนข้อที่ต้องตอบถูก ต้องไม่มากกว่าจำนวนข้อที่ถาม";
    settingsError.hidden = false;
    return;
  }

  try {
    const updated = await apiJson("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    settings = updated;
    fillSettingsForm();
    settingsSaved.hidden = false;
    setTimeout(() => (settingsSaved.hidden = true), 2500);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      showPinScreen("ต้องใส่รหัส PIN ใหม่");
      return;
    }
    const details = err.body && err.body.details ? ` (${err.body.details.join(", ")})` : "";
    settingsError.textContent = (err.message || "บันทึกไม่สำเร็จ") + details;
    settingsError.hidden = false;
  }
});

// ---------- สคริปต์ ----------

async function loadScripts() {
  if (!settings || !settings.activeScript) return;
  try {
    scriptData = await apiJson(`/api/scripts/${settings.activeScript}`);
    renderScriptEntries();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) showPinScreen("ต้องใส่รหัส PIN ใหม่");
  }
}

function renderScriptEntries() {
  scriptEntriesEl.textContent = "";
  if (!scriptData || !Array.isArray(scriptData.entries)) return;
  const query = scriptSearch.value.trim().toLowerCase();
  const byCategory = {};
  scriptData.entries.forEach((entry) => {
    const matches =
      !query ||
      (entry.category || "").toLowerCase().includes(query) ||
      (entry.questions || []).some((q) => q.toLowerCase().includes(query));
    if (!matches) return;
    const cat = entry.category || "ไม่มีหมวด";
    if (!byCategory[cat]) byCategory[cat] = [];
    byCategory[cat].push(entry);
  });
  Object.entries(byCategory).forEach(([cat, entries]) => {
    const catEl = document.createElement("div");
    catEl.className = "script-category";
    catEl.textContent = cat;
    scriptEntriesEl.appendChild(catEl);
    entries.forEach((entry) => {
      const row = document.createElement("div");
      row.className = "script-entry";
      const q = document.createElement("span");
      q.className = "q";
      q.textContent = (entry.questions || [])[0] || entry.id;
      row.appendChild(q);
      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.textContent = "▶";
      playBtn.addEventListener("click", () => {
        const payload = { type: "manual_say", entryId: entry.id };
        const id = currentTargetDisplayId();
        if (id) payload.displayId = id;
        sendWs(payload);
      });
      row.appendChild(playBtn);
      scriptEntriesEl.appendChild(row);
    });
  });
}

scriptSearch.addEventListener("input", renderScriptEntries);

// ---------- ฝึกคำเรียก ----------

function updateWakeTrainingUi(enabled) {
  wakeTrainingToggle.textContent = enabled ? "ปิดโหมดฝึกคำเรียก" : "เปิดโหมดฝึกคำเรียก";
  clearInterval(wakeTrainingTimer);
  if (enabled) {
    wakeTrainingTimer = setInterval(() => {
      const left = remainingSeconds(wakeTrainingUntil);
      wakeTrainingCountdown.textContent = left > 0 ? `เหลือเวลา ${left} วินาที` : "";
      if (left <= 0) clearInterval(wakeTrainingTimer);
    }, 500);
  } else {
    wakeTrainingCountdown.textContent = "";
  }
}

let wakeTrainingEnabled = false;
wakeTrainingToggle.addEventListener("click", () => {
  wakeTrainingEnabled = !wakeTrainingEnabled;
  sendWs({ type: "wake_training", enabled: wakeTrainingEnabled });
  if (wakeTrainingEnabled) rawHeardList.textContent = "";
});

function addRawHeard(msg) {
  const row = document.createElement("div");
  row.className = "raw-heard-item";
  const span = document.createElement("span");
  span.textContent = `[${msg.displayId}] ${msg.text}`;
  row.appendChild(span);
  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.textContent = "เพิ่มเป็นคำเรียก";
  addBtn.addEventListener("click", () => {
    if (!wakeWords.includes(msg.text)) {
      wakeWords.push(msg.text);
      renderWakeWords();
    }
  });
  row.appendChild(addBtn);
  rawHeardList.appendChild(row);
  while (rawHeardList.children.length > 100) {
    rawHeardList.removeChild(rawHeardList.firstChild);
  }
}

// ---------- สุขภาพระบบ ----------

function pillClass(ok) {
  return ok ? "pill pill-ok" : "pill pill-bad";
}

async function pollHealth() {
  try {
    const health = await apiJson("/api/health");
    healthLlm.className = pillClass(health.llm && health.llm.reachable);
    healthLlm.textContent = `LLM: ${health.llm && health.llm.reachable ? "พร้อม" : "ไม่พร้อม"}`;
    const visionOk = health.vision ? health.vision.reachable : null;
    healthVision.className = visionOk === null ? "pill pill-unknown" : pillClass(visionOk);
    healthVision.textContent = `กล้องตรวจใบหน้า: ${visionOk === null ? "-" : visionOk ? "ปกติ" : "ขัดข้อง"}`;
    healthIndex.className = "pill pill-ok";
    healthIndex.textContent = `ดัชนี: ${health.index ? health.index.chunks : 0} ท่อน`;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      showPinScreen("ต้องใส่รหัส PIN ใหม่");
    }
  }
}

// ---------- เริ่มทำงาน ----------

if (getPin()) {
  connectWs();
  pollHealth();
} else {
  showPinScreen();
}
setInterval(pollHealth, 10000);
