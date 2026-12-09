// public/editor/editor.js
// หน้าแก้สคริปต์และความรู้ (ข้อ 7, 8, 11, 15.4)

import { getPin, setPin, clearPin, apiJson, apiText, ApiError } from "../shared/api.js";
import { EMOTIONS, fallbackForKey } from "../shared/svg-avatar.js";

const pinScreen = document.getElementById("pin-screen");
const pinForm = document.getElementById("pin-form");
const pinInput = document.getElementById("pin-input");
const pinError = document.getElementById("pin-error");
const appEl = document.getElementById("app");
const logoutBtn = document.getElementById("logout-btn");
const healthPill = document.getElementById("health-pill");

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
  });
});

// ---------- PIN ----------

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

pinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const pin = pinInput.value.trim();
  if (!pin) return;
  setPin(pin);
  try {
    await apiJson("/api/scripts");
    showApp();
    boot();
  } catch (err) {
    showPinScreen("รหัส PIN ไม่ถูกต้อง");
  }
});

logoutBtn.addEventListener("click", () => {
  clearPin();
  showPinScreen();
});

function handleAuthError(err) {
  if (err instanceof ApiError && err.status === 401) {
    showPinScreen("ต้องใส่รหัส PIN ใหม่");
    return true;
  }
  return false;
}

// ---------- สุขภาพระบบ ----------

async function pollHealth() {
  try {
    const health = await apiJson("/api/health");
    const ok = health.llm && health.llm.reachable;
    healthPill.className = ok ? "pill pill-ok" : "pill pill-bad";
    healthPill.textContent = `LLM: ${ok ? "พร้อม" : "ไม่พร้อม"} / ดัชนี ${health.index ? health.index.chunks : 0} ท่อน`;
  } catch (err) {
    handleAuthError(err);
  }
}

// =====================================================================
// แท็บสคริปต์
// =====================================================================

const scriptListSelect = document.getElementById("script-list");
const newScriptBtn = document.getElementById("new-script-btn");
const deleteScriptBtn = document.getElementById("delete-script-btn");
const importScriptBtn = document.getElementById("import-script-btn");
const importScriptFile = document.getElementById("import-script-file");
const exportScriptBtn = document.getElementById("export-script-btn");

const scriptNameInput = document.getElementById("script-name");
const scriptTitleInput = document.getElementById("script-title");
const scriptFallbackReply = document.getElementById("script-fallback-reply");
const scriptFallbackEmotion = document.getElementById("script-fallback-emotion");

const addEntryBtn = document.getElementById("add-entry-btn");
const entriesListEl = document.getElementById("entries-list");
const scriptErrorEl = document.getElementById("script-error");
const scriptSavedEl = document.getElementById("script-saved");
const saveScriptBtn = document.getElementById("save-script-btn");

let currentScriptName = "";
let entries = []; // [{id, category, questions, answers, emotion, mode}]
let entrySeq = 0;

function draftKey(name) {
  return `editorDraft:script:${name}`;
}

function currentFormAsScript() {
  return {
    format: "ai-avatar-script",
    version: 1,
    title: scriptTitleInput.value,
    fallback: {
      reply: scriptFallbackReply.value,
      emotion: scriptFallbackEmotion.value,
    },
    entries: entries.map((e) => ({
      id: e.id,
      category: e.category,
      questions: e.questions.split("\n").map((s) => s.trim()).filter(Boolean),
      answers: e.answers.split("\n").map((s) => s.trim()).filter(Boolean),
      emotion: e.emotion,
      mode: e.mode,
    })),
  };
}

function saveDraft() {
  if (!currentScriptName) return;
  try {
    localStorage.setItem(draftKey(currentScriptName), JSON.stringify(currentFormAsScript()));
  } catch (e) {
    /* เก็บไม่ได้ก็ไม่เป็นไร */
  }
}

let draftTimer = null;
function scheduleDraftSave() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 500);
}

function makeEntryCard(entry) {
  const card = document.createElement("div");
  card.className = "entry-card";
  card.dataset.key = entry.key;

  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "remove-entry";
  removeBtn.textContent = "ลบ";
  removeBtn.addEventListener("click", () => {
    entries = entries.filter((e) => e.key !== entry.key);
    renderEntries();
    scheduleDraftSave();
  });
  card.appendChild(removeBtn);

  const row1 = document.createElement("div");
  row1.className = "entry-row";

  function field(labelText, inputEl) {
    const wrap = document.createElement("div");
    const label = document.createElement("label");
    label.textContent = labelText;
    wrap.appendChild(label);
    wrap.appendChild(inputEl);
    return wrap;
  }

  const idInput = document.createElement("input");
  idInput.type = "text";
  idInput.value = entry.id;
  idInput.addEventListener("input", () => {
    entry.id = idInput.value;
    scheduleDraftSave();
  });
  row1.appendChild(field("id (ห้ามซ้ำ)", idInput));

  const catInput = document.createElement("input");
  catInput.type = "text";
  catInput.value = entry.category;
  catInput.addEventListener("input", () => {
    entry.category = catInput.value;
    scheduleDraftSave();
  });
  row1.appendChild(field("หมวด (category)", catInput));

  const modeSelect = document.createElement("select");
  ["exact", "guide"].forEach((m) => {
    const opt = document.createElement("option");
    opt.value = m;
    opt.textContent = m;
    if (m === entry.mode) opt.selected = true;
    modeSelect.appendChild(opt);
  });
  modeSelect.addEventListener("change", () => {
    entry.mode = modeSelect.value;
    scheduleDraftSave();
  });
  row1.appendChild(field("โหมด", modeSelect));

  const emotionWrap = document.createElement("div");
  const emotionLabel = document.createElement("label");
  emotionLabel.textContent = "อารมณ์";
  emotionWrap.appendChild(emotionLabel);
  const emotionRow = document.createElement("div");
  emotionRow.style.display = "flex";
  emotionRow.style.gap = "0.4rem";
  emotionRow.style.alignItems = "center";
  const emotionSelect = document.createElement("select");
  EMOTIONS.forEach((em) => {
    const opt = document.createElement("option");
    opt.value = em;
    opt.textContent = em;
    if (em === entry.emotion) opt.selected = true;
    emotionSelect.appendChild(opt);
  });
  const previewImg = document.createElement("img");
  previewImg.className = "entry-preview";
  previewImg.alt = `ตัวอย่างอารมณ์ ${entry.emotion}`;
  previewImg.src = fallbackForKey(`${entry.emotion}_closed`);
  emotionSelect.addEventListener("change", () => {
    entry.emotion = emotionSelect.value;
    previewImg.src = fallbackForKey(`${entry.emotion}_closed`);
    previewImg.alt = `ตัวอย่างอารมณ์ ${entry.emotion}`;
    scheduleDraftSave();
  });
  emotionRow.appendChild(emotionSelect);
  emotionRow.appendChild(previewImg);
  emotionWrap.appendChild(emotionRow);
  row1.appendChild(emotionWrap);

  card.appendChild(row1);

  const row2 = document.createElement("div");
  row2.className = "entry-row";

  const questionsArea = document.createElement("textarea");
  questionsArea.rows = 3;
  questionsArea.value = entry.questions;
  questionsArea.placeholder = "หนึ่งบรรทัดต่อหนึ่งคำถาม";
  questionsArea.addEventListener("input", () => {
    entry.questions = questionsArea.value;
    scheduleDraftSave();
  });
  row2.appendChild(field("คำถาม (questions)", questionsArea));

  const answersArea = document.createElement("textarea");
  answersArea.rows = 3;
  answersArea.value = entry.answers;
  answersArea.placeholder = "หนึ่งบรรทัดต่อหนึ่งคำตอบ (สุ่มเลือกตอบ)";
  answersArea.addEventListener("input", () => {
    entry.answers = answersArea.value;
    scheduleDraftSave();
  });
  row2.appendChild(field("คำตอบ (answers)", answersArea));

  card.appendChild(row2);

  return card;
}

function renderEntries() {
  entriesListEl.textContent = "";
  entries.forEach((entry) => {
    entriesListEl.appendChild(makeEntryCard(entry));
  });
}

addEntryBtn.addEventListener("click", () => {
  entries.push({
    key: `e${entrySeq++}`,
    id: "",
    category: "",
    questions: "",
    answers: "",
    emotion: "neutral",
    mode: "exact",
  });
  renderEntries();
  scheduleDraftSave();
});

function loadEntriesIntoForm(script) {
  scriptTitleInput.value = script.title || "";
  scriptFallbackReply.value = (script.fallback && script.fallback.reply) || "";
  scriptFallbackEmotion.value = (script.fallback && script.fallback.emotion) || "neutral";
  entries = (script.entries || []).map((e) => ({
    key: `e${entrySeq++}`,
    id: e.id || "",
    category: e.category || "",
    questions: (e.questions || []).join("\n"),
    answers: (e.answers || []).join("\n"),
    emotion: EMOTIONS.includes(e.emotion) ? e.emotion : "neutral",
    mode: e.mode === "guide" ? "guide" : "exact",
  }));
  renderEntries();
}

async function refreshScriptList(selectName) {
  try {
    const list = await apiJson("/api/scripts");
    scriptListSelect.textContent = "";
    list.forEach((s) => {
      const opt = document.createElement("option");
      opt.value = s.name;
      opt.textContent = `${s.name} (${s.title || ""})`;
      scriptListSelect.appendChild(opt);
    });
    if (selectName) scriptListSelect.value = selectName;
    if (scriptListSelect.value) await loadScript(scriptListSelect.value);
  } catch (err) {
    handleAuthError(err);
  }
}

async function loadScript(name) {
  currentScriptName = name;
  scriptNameInput.value = name;
  scriptErrorEl.hidden = true;
  scriptSavedEl.hidden = true;
  try {
    const script = await apiJson(`/api/scripts/${name}`);
    const draftRaw = localStorage.getItem(draftKey(name));
    if (draftRaw) {
      let draft = null;
      try {
        draft = JSON.parse(draftRaw);
      } catch (e) {
        draft = null;
      }
      if (draft && window.confirm("พบข้อมูลที่ยังไม่บันทึกของสคริปต์นี้ (ร่างอัตโนมัติ) ต้องการเรียกคืนหรือไม่?")) {
        loadEntriesIntoForm(draft);
        return;
      }
      localStorage.removeItem(draftKey(name));
    }
    loadEntriesIntoForm(script);
  } catch (err) {
    if (!handleAuthError(err)) {
      scriptErrorEl.textContent = err.message || "โหลดสคริปต์ไม่สำเร็จ";
      scriptErrorEl.hidden = false;
    }
  }
}

scriptListSelect.addEventListener("change", () => loadScript(scriptListSelect.value));

newScriptBtn.addEventListener("click", async () => {
  const name = window.prompt("ชื่อไฟล์สคริปต์ใหม่ (a-z 0-9 - เท่านั้น):");
  if (!name) return;
  if (!/^[a-z0-9-]{1,40}$/.test(name)) {
    window.alert("ชื่อไฟล์ไม่ถูกต้อง: ใช้ได้เฉพาะ a-z 0-9 และ - ยาว 1-40 ตัวอักษร");
    return;
  }
  const blank = {
    format: "ai-avatar-script",
    version: 1,
    title: "สคริปต์ใหม่",
    fallback: { reply: "ขอโทษครับ เรื่องนี้น้องบอทยังไม่ทราบ", emotion: "sad" },
    entries: [],
  };
  try {
    await apiJson(`/api/scripts/${name}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(blank),
    });
    await refreshScriptList(name);
  } catch (err) {
    if (!handleAuthError(err)) window.alert(err.message || "สร้างสคริปต์ไม่สำเร็จ");
  }
});

deleteScriptBtn.addEventListener("click", async () => {
  if (!currentScriptName) return;
  if (!window.confirm(`ลบสคริปต์ "${currentScriptName}" ใช่หรือไม่?`)) return;
  try {
    await apiJson(`/api/scripts/${currentScriptName}`, { method: "DELETE" });
    localStorage.removeItem(draftKey(currentScriptName));
    await refreshScriptList();
  } catch (err) {
    if (!handleAuthError(err)) window.alert(err.message || "ลบไม่สำเร็จ");
  }
});

importScriptBtn.addEventListener("click", () => importScriptFile.click());
importScriptFile.addEventListener("change", async () => {
  const file = importScriptFile.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    loadEntriesIntoForm(data);
    scheduleDraftSave();
    window.alert("นำเข้าแล้ว กรุณาตรวจสอบและกดบันทึกสคริปต์เพื่อเขียนลงเซิร์ฟเวอร์");
  } catch (err) {
    window.alert("ไฟล์ไม่ถูกต้อง: " + err.message);
  } finally {
    importScriptFile.value = "";
  }
});

exportScriptBtn.addEventListener("click", () => {
  const data = currentFormAsScript();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${currentScriptName || "script"}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

function validateScript(script) {
  const errors = [];
  if (!script.title || !script.title.trim()) {
    errors.push("กรุณาใส่ชื่อหัวเรื่อง (title)");
  }
  if (!EMOTIONS.includes(script.fallback.emotion)) {
    errors.push("อารมณ์คำตอบสำรองไม่ถูกต้อง");
  }
  if (!script.fallback.reply || !script.fallback.reply.trim()) {
    errors.push("กรุณาใส่คำตอบสำรอง (fallback.reply)");
  }
  const seenIds = new Set();
  script.entries.forEach((entry, idx) => {
    const n = idx + 1;
    if (!entry.id || !entry.id.trim()) {
      errors.push(`รายการที่ ${n}: ต้องมี id`);
    } else if (seenIds.has(entry.id)) {
      errors.push(`รายการที่ ${n}: id "${entry.id}" ซ้ำกับรายการอื่น`);
    } else {
      seenIds.add(entry.id);
    }
    if (!entry.questions.length) {
      errors.push(`รายการที่ ${n} (${entry.id || "?"}): ต้องมีคำถามอย่างน้อย 1 ข้อ`);
    }
    if (!entry.answers.length) {
      errors.push(`รายการที่ ${n} (${entry.id || "?"}): ต้องมีคำตอบอย่างน้อย 1 ข้อ`);
    }
    if (!EMOTIONS.includes(entry.emotion)) {
      errors.push(`รายการที่ ${n} (${entry.id || "?"}): อารมณ์ไม่ถูกต้อง`);
    }
    if (entry.mode !== "exact" && entry.mode !== "guide") {
      errors.push(`รายการที่ ${n} (${entry.id || "?"}): โหมดต้องเป็น exact หรือ guide`);
    }
  });
  return errors;
}

saveScriptBtn.addEventListener("click", async () => {
  scriptErrorEl.hidden = true;
  scriptSavedEl.hidden = true;
  const name = scriptNameInput.value.trim();
  if (!/^[a-z0-9-]{1,40}$/.test(name)) {
    scriptErrorEl.textContent = "ชื่อไฟล์ไม่ถูกต้อง: ใช้ได้เฉพาะ a-z 0-9 และ - ยาว 1-40 ตัวอักษร";
    scriptErrorEl.hidden = false;
    return;
  }
  const script = currentFormAsScript();
  const errors = validateScript(script);
  if (errors.length) {
    scriptErrorEl.textContent = errors.join(" / ");
    scriptErrorEl.hidden = false;
    return;
  }
  try {
    await apiJson(`/api/scripts/${name}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(script),
    });
    localStorage.removeItem(draftKey(currentScriptName));
    currentScriptName = name;
    scriptSavedEl.hidden = false;
    setTimeout(() => (scriptSavedEl.hidden = true), 2500);
    await refreshScriptList(name);
  } catch (err) {
    if (handleAuthError(err)) return;
    const details = err.body && err.body.details ? err.body.details.join(" / ") : "";
    scriptErrorEl.textContent = (err.message || "บันทึกไม่สำเร็จ") + (details ? ` — ${details}` : "");
    scriptErrorEl.hidden = false;
  }
});

[scriptTitleInput, scriptFallbackReply, scriptFallbackEmotion].forEach((el) => {
  el.addEventListener("input", scheduleDraftSave);
  el.addEventListener("change", scheduleDraftSave);
});

// =====================================================================
// แท็บความรู้
// =====================================================================

const knowledgeListSelect = document.getElementById("knowledge-list");
const newKnowledgeBtn = document.getElementById("new-knowledge-btn");
const deleteKnowledgeBtn = document.getElementById("delete-knowledge-btn");
const knowledgeUpload = document.getElementById("knowledge-upload");
const knowledgeNameInput = document.getElementById("knowledge-name");
const knowledgeExtSelect = document.getElementById("knowledge-ext");
const knowledgeContentArea = document.getElementById("knowledge-content");
const knowledgeErrorEl = document.getElementById("knowledge-error");
const knowledgeSavedEl = document.getElementById("knowledge-saved");
const saveKnowledgeBtn = document.getElementById("save-knowledge-btn");
const reindexBtn = document.getElementById("reindex-btn");
const reindexStatus = document.getElementById("reindex-status");

// ค่าของ <option> เก็บเป็น "name::ext" เพราะ name ไม่มีนามสกุลในตัวเองและอาจชนกันได้ (school-info.md / school-info.txt)
function knowledgeOptionValue(name, ext) {
  return `${name}::${ext}`;
}

function parseKnowledgeOptionValue(value) {
  const idx = value.lastIndexOf("::");
  if (idx === -1) return { name: value, ext: "md" };
  return { name: value.slice(0, idx), ext: value.slice(idx + 2) };
}

async function refreshKnowledgeList(selectName, selectExt) {
  try {
    const list = await apiJson("/api/knowledge");
    knowledgeListSelect.textContent = "";
    list.forEach((f) => {
      const ext = f.ext === "txt" ? "txt" : "md";
      const opt = document.createElement("option");
      opt.value = knowledgeOptionValue(f.name, ext);
      opt.textContent = `${f.name}.${ext} (${f.size} bytes)`;
      knowledgeListSelect.appendChild(opt);
    });
    if (selectName) {
      const target = knowledgeOptionValue(selectName, selectExt || "md");
      if (Array.from(knowledgeListSelect.options).some((o) => o.value === target)) {
        knowledgeListSelect.value = target;
      }
    }
    if (knowledgeListSelect.value) {
      const { name, ext } = parseKnowledgeOptionValue(knowledgeListSelect.value);
      await loadKnowledge(name, ext);
    }
  } catch (err) {
    handleAuthError(err);
  }
}

async function loadKnowledge(name, ext) {
  knowledgeErrorEl.hidden = true;
  knowledgeSavedEl.hidden = true;
  knowledgeNameInput.value = name;
  knowledgeExtSelect.value = ext === "txt" ? "txt" : "md";
  try {
    const text = await apiText(`/api/knowledge/${name}?ext=${knowledgeExtSelect.value}`);
    knowledgeContentArea.value = text;
  } catch (err) {
    if (!handleAuthError(err)) {
      knowledgeErrorEl.textContent = err.message || "โหลดไฟล์ไม่สำเร็จ";
      knowledgeErrorEl.hidden = false;
    }
  }
}

knowledgeListSelect.addEventListener("change", () => {
  const { name, ext } = parseKnowledgeOptionValue(knowledgeListSelect.value);
  loadKnowledge(name, ext);
});

newKnowledgeBtn.addEventListener("click", () => {
  knowledgeNameInput.value = "";
  knowledgeExtSelect.value = "md";
  knowledgeContentArea.value = "";
  knowledgeErrorEl.hidden = true;
  knowledgeSavedEl.hidden = true;
});

deleteKnowledgeBtn.addEventListener("click", async () => {
  if (!knowledgeListSelect.value) return;
  const { name, ext } = parseKnowledgeOptionValue(knowledgeListSelect.value);
  if (!window.confirm(`ลบไฟล์ความรู้ "${name}.${ext}" ใช่หรือไม่?`)) return;
  try {
    await apiJson(`/api/knowledge/${name}?ext=${ext}`, { method: "DELETE" });
    await refreshKnowledgeList();
  } catch (err) {
    if (!handleAuthError(err)) window.alert(err.message || "ลบไม่สำเร็จ");
  }
});

knowledgeUpload.addEventListener("change", async () => {
  const file = knowledgeUpload.files[0];
  if (!file) return;
  const match = /^([^.]+)\.(md|txt)$/i.exec(file.name);
  if (!match) {
    window.alert("รับไฟล์เฉพาะ .md หรือ .txt");
    knowledgeUpload.value = "";
    return;
  }
  const baseName = match[1].toLowerCase();
  const ext = match[2].toLowerCase();
  if (!/^[a-z0-9-]{1,40}$/.test(baseName)) {
    window.alert("ชื่อไฟล์ไม่ถูกต้อง: ใช้ได้เฉพาะ a-z 0-9 และ - ยาว 1-40 ตัวอักษร");
    knowledgeUpload.value = "";
    return;
  }
  if (file.size > 1024 * 1024) {
    window.alert("ไฟล์ใหญ่เกิน 1 MB");
    knowledgeUpload.value = "";
    return;
  }
  const text = await file.text();
  knowledgeNameInput.value = baseName;
  knowledgeExtSelect.value = ext;
  knowledgeContentArea.value = text;
  knowledgeUpload.value = "";
});

saveKnowledgeBtn.addEventListener("click", async () => {
  knowledgeErrorEl.hidden = true;
  knowledgeSavedEl.hidden = true;
  const name = knowledgeNameInput.value.trim().toLowerCase();
  const ext = knowledgeExtSelect.value === "txt" ? "txt" : "md";
  if (!/^[a-z0-9-]{1,40}$/.test(name)) {
    knowledgeErrorEl.textContent = "ชื่อไฟล์ไม่ถูกต้อง: ใช้ได้เฉพาะ a-z 0-9 และ - ยาว 1-40 ตัวอักษร";
    knowledgeErrorEl.hidden = false;
    return;
  }
  try {
    await apiJson(`/api/knowledge/${name}?ext=${ext}`, {
      method: "PUT",
      headers: { "Content-Type": "text/plain" },
      body: knowledgeContentArea.value,
    });
    knowledgeSavedEl.hidden = false;
    setTimeout(() => (knowledgeSavedEl.hidden = true), 2500);
    await refreshKnowledgeList(name, ext);
  } catch (err) {
    if (!handleAuthError(err)) {
      knowledgeErrorEl.textContent = err.message || "บันทึกไม่สำเร็จ";
      knowledgeErrorEl.hidden = false;
    }
  }
});

reindexBtn.addEventListener("click", async () => {
  reindexStatus.textContent = "กำลังสร้างดัชนี…";
  try {
    const result = await apiJson("/api/reindex", { method: "POST" });
    reindexStatus.textContent = `สร้างดัชนีเสร็จ: ${result.chunks} ท่อน (${result.ms} ms)`;
  } catch (err) {
    if (!handleAuthError(err)) {
      reindexStatus.textContent = err.message || "สร้างดัชนีไม่สำเร็จ (LM Studio อาจไม่ตอบ)";
    }
  }
});

// =====================================================================
// แท็บทดสอบ
// =====================================================================

const testInput = document.getElementById("test-input");
const testAskBtn = document.getElementById("test-ask-btn");
const testResultEl = document.getElementById("test-result");

testAskBtn.addEventListener("click", async () => {
  const text = testInput.value.trim();
  if (!text) return;
  testResultEl.textContent = "กำลังถาม…";
  try {
    const result = await apiJson("/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    const lines = [
      `คำตอบ: ${result.reply}`,
      `อารมณ์: ${result.emotion}`,
      `แหล่งที่มา: ${result.source}`,
      `คำถามที่เขียนใหม่: ${result.rewritten || "(ไม่มี)"}`,
    ];
    if (result.retrieval) {
      lines.push(`เวลาที่ใช้: ${result.retrieval.ms} ms`);
      if (result.retrieval.scriptMatch) {
        lines.push(
          `ตรงสคริปต์: ${result.retrieval.scriptMatch.entryId} (คะแนน ${result.retrieval.scriptMatch.score})`
        );
      }
      if (result.retrieval.chunks && result.retrieval.chunks.length) {
        lines.push("ท่อนความรู้:");
        result.retrieval.chunks.forEach((c) => {
          lines.push(`  - [${c.source}] (${c.score}) ${c.preview}`);
        });
      }
    }
    testResultEl.textContent = lines.join("\n");
  } catch (err) {
    if (!handleAuthError(err)) {
      testResultEl.textContent = err.message || "ถามไม่สำเร็จ";
    }
  }
});

// =====================================================================
// เริ่มทำงาน
// =====================================================================

let booted = false;
function boot() {
  if (booted) return;
  booted = true;
  refreshScriptList();
  refreshKnowledgeList();
  pollHealth();
  setInterval(pollHealth, 10000);
}

if (getPin()) {
  apiJson("/api/scripts")
    .then(() => {
      showApp();
      boot();
    })
    .catch(() => {
      showPinScreen();
    });
} else {
  showPinScreen();
}
