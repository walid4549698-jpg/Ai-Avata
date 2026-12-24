// คลังคำถามเกม (data/quiz/*.json): ไฟล์จริงใช้ได้ทุกข้อ, ฟังคำตอบถูกข้อ, เล่นจบได้โดยไม่ต้องใช้เอไอ
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REAL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "data", "quiz");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "avatar-bank-"));
fs.cpSync(REAL, path.join(tmp, "quiz"), { recursive: true });
process.env.DATA_DIR = tmp;

const bank = await import("../src/quiz-bank.js");
const quiz = await import("../src/quiz.js");
const { DEFAULT_SETTINGS } = await import("../src/store/settings.js");
const S = { ...DEFAULT_SETTINGS };
let aiCalls = 0;
quiz._setDeps({ askJSON: async () => (aiCalls++, { ok: false, errorKey: "unreachable" }) });
beforeEach(() => {
  quiz._resetAll();
  aiCalls = 0;
});

test("คลังจริงใช้ได้ทุกข้อ และทุกคำตอบที่ยอมรับถูกฟังเป็นข้อที่ถูก", () => {
  const raw = fs.readdirSync(REAL).flatMap((f) => JSON.parse(fs.readFileSync(path.join(REAL, f), "utf8")).questions);
  const qs = bank.loadBank();
  assert.equal(qs.length, raw.length);
  for (const q of qs) {
    for (const a of [q.choices[q.answer - 1], ...q.accept]) assert.equal(bank.pickedChoice(`${a}ครับ`, q), q.answer, `${q.id}: ${a}`);
    q.choices.forEach((c, i) => assert.equal(bank.pickedChoice(c, q), i + 1, `${q.id}: ${c}`));
  }
});

test("ตอบเป็นหมายเลขข้อได้หลายแบบ ฟังไม่ออกคืน null", () => {
  const q = { choices: ["กล้องจุลทรรศน์", "ระบบแผนที่ GIS", "เครื่องพิมพ์สามมิติ"], answer: 2, accept: ["แผนที่"] };
  for (const [t, want] of [
    ["ข้อ 2", 2], ["ข้อสองครับ", 2], ["ตอบข้อที่ 3 ค่ะ", 3], ["2", 2], ["สอง", 2], ["เบอร์หนึ่ง", 1], ["ข้อแรก", 1], ["ข้อสุดท้าย", 3],
    ["ไม่ใช่ข้อ 1 เอาข้อ 2", 2], ["แผนที่", 2], ["เครื่องพิมพ์สามมิติ", 3], ["จุลทรรศน์", 1],
    ["ข้อ 4", null], ["ไม่รู้", null], ["ห้องน้ำอยู่ไหน", null],
  ]) assert.equal(bank.pickedChoice(t, q), want, t);
});

// สะกดผิดหรือถอดเสียงเพี้ยนจากเฉลย — ต้องนับว่าถูกโดยไม่ถามเอไอ
const MISSPELLED = { // สะกดผิด/เสียงเพี้ยนของเฉลย
"aero-1":["มันฝะหรั่ง","มันฟรั่ง","มันฝลั่ง","มันฝรั่งค่ะ","น่าจะเป็นมันฝรังมั้งครับ","มันฝารัง","มั่นฝรั่ง","มันฝัง"],
"aero-2":["หลอดยูวี่","หลอด ยูบี","ลอดยูวี","หลอดยูวีซี","UV","หลอด uv ครับ","ยูวี่"],
"aero-3":["ลาก","ราค","รากครับ","ที่ราก","ตอบราก","หราก","รากของพืช","ราก ๆ"],
"aero-4":["โซล่าเซล","โซลาเซล","โซร่าเซลล์","โซล่าเซ","โซลาร์เซล","โซ่ล่าเซลล์","โชล่าเซลล์","โซล่าร์เซลส์"],
"aero-5":["ขาดต้นพันคุณภาพดี","ขาดต้นพันธ์คุณภาพดี","ขาดต้นพัน","ขาดต้นพันทุ์","ขาดหัวพัน"],
"ora-1":["ในช่องปาค","ในช้องปาก","ช่องปลาก","ในช่องปลาก","ในปากครับ","นัยช่องปาก"],
"ora-2":["การพูล","กานพู","กานพลูครับ","ก้านพลู","การพรู","กาญพลู","กานพรู","กัญพลู","คานพลู","กานปลู"],
"ora-3":["สะเตียรอย","สเตรอยด์","สเตียลอยด์","เตียรอยด์","สเตียรอยครับ","สะเตรอย","ยาสะเตียรอยด์"],
"ora-4":["ลำใย","รำไย","ลำไยครับ","ลำใยค่ะ","ลัมไย","ลำไญ"],
"ora-5":["ลดรง","ลดลงครับ","รถลง","ลดหลง","ลดลงใช่ไหม","มันลดลง"],
"blue-1":["น้ำถ้วม","น้ำทวม","นำท่วม","น้ำท่วน","นั้มท่วม","น้ำท่วมครับ"],
"blue-2":["ผู้สูงอายุ","ผู้สุงอายุ","ผู้สูงวัย","คนเเก่","คนแก่ครับ","ผู้ป่วยติดเตียง","พูสูงอายุ","ผู้ป่วยติดเตี้ยง"],
"blue-3":["ออฟลาย","ออฟไล","อ๊อฟไลน์","ใช้แบบออฟไลได้","ใช้ออฟไลน์","อ๊อบไลน์","off line"],
"blue-4":["แผนที","แผ่นที่","ระบบแผนที่จีไอเอส","จีไอเอด","ระบบแผนที่","จี ไอ เอส"],
"blue-5":["ภาคไต้","พากใต้","ภาคใต้ครับ","ปากใต้","ภาคใต","ทางใต้"]};
// คำตอบอื่นที่คนอาจตอบ — ห้ามนับว่าถูก
const OTHER_ANSWERS = { // คำตอบอื่น ห้ามนับว่าถูก
"aero-1":["มันเทศ","มันสำปะหลัง","มันแกว","มะเขือเทศ","ข้าวโพด","แครอท","หัวหอม","หอมแดง"],
"aero-2":["แอลกอฮอล์","คอรีน","ต้มน้ำ","น้ำเดือด","โอโซน","สบู่"],
"aero-3":["ใบ","ลำต้น","ดอก","ผล","ผลไม้","ดิน","เมล็ด","ผม"],
"aero-4":["ลม","น้ำ","ถ่านหิน","น้ำมัน","นิวเคลียร์","แบตเตอรี่","ไฟฟ้า"],
"aero-5":["คนไทยชอบกิน","ไม่มีคนปลูก","ฝนตกน้อย","ดินไม่ดี","ราคาถูก","ปลูกไม่เป็น"],
"ora-1":["ที่ฝ่ามือ","ที่หัวเข่า","ที่เท้า","ผิวหนัง","ที่จมูก","ที่หู","บนหน้า"],
"ora-2":["ลิโดเคน","ใบบัวบก","ยาชา","ชะเอมเทศ","ใบกะเพรา","ขมิ้น","พริก","เมล็ดลำใย","ฟ้าทะลายโจร","กัญชา","กานดา"],
"ora-3":["พาราเซตามอล","ไทรอยด์","วิตามินซี","ยาแก้แพ้","ยาปฏิชีวนะ","แอสไพริน"],
"ora-4":["ลิ้นจี่","เงาะ","มะม่วง","ทุเรียน","ละมุด","แตงโม","ลูกพลับ"],
"ora-5":["เพิ่มขึ้น","เท่าเดิม","มากขึ้น","ปวดกว่าเดิม","ไม่เปลี่ยน"],
"blue-1":["ไฟไหม้","แผ่นดินไหว","พายุ","สึนามิ","น้ำแข็ง","ดินถล่ม","น้ำมัน"],
"blue-2":["นักเรียน","เด็ก","นักกีฬา","นักท่องเที่ยว","ผู้พิการ","คุณครู","ผู้หญิง","หมอ"],
"blue-3":["ออนไลน์","ใช้แบบออนไลน์ได้","มีไวไฟ","ห้าจี","ดาวเทียม","ใช้ได้เร็ว"],
"blue-4":["จีพีเอส","GPS","บลูทูธ","โดรน","กล้อง","เอไอ","หุ่นยนต์"],
"blue-5":["ภาคกลาง","ภาคเหนือ","ภาคอีสาน","ภาคตะวันออก","ภาคตะวันตก","กรุงเทพ"]};

test("สะกดผิด/เสียงเพี้ยนครบทุกข้อยังนับว่าถูก และคำตอบอื่นไม่ถูกนับว่าถูก", () => {
  const qs = Object.fromEntries(bank.loadBank().map((q) => [q.id, q]));
  assert.deepEqual(Object.keys(MISSPELLED).sort(), Object.keys(qs).sort(), "ข้อใหม่ในคลังต้องมีตัวอย่างคำสะกดผิดด้วย");
  for (const [id, list] of Object.entries(MISSPELLED)) for (const t of list) assert.equal(bank.pickedChoice(t, qs[id]), qs[id].answer, `${id}: ${t}`);
  for (const [id, list] of Object.entries(OTHER_ANSWERS)) for (const t of list) assert.notEqual(bank.pickedChoice(t, qs[id]), qs[id].answer, `${id}: ${t}`);
});

test("เลขข้อที่ถอดเสียงเพี้ยนยังรู้ว่าเลือกข้อไหน", () => {
  const q = { choices: ["คลอรีน", "หลอด UV", "น้ำเดือด"], answer: 2, accept: [] };
  for (const [t, want] of [["ขอสอง", 2], ["ค้อซอง", 2], ["ข้อสาน", 3], ["ข้อ ๒", 2], ["ข้อนึง", 1], ["ก้อสาม", 3], ["ตอบขอสองครับ", 2], ["ซ้ำ", null], ["ขอสี่", null], ["ข้อมูล", null]])
    assert.equal(bank.pickedChoice(t, q), want, t);
});

test("ตัวถอดเสียงเดามาหลายแบบ: เลือกแบบที่ตรงตัวสะกดก่อนแบบที่แค่เสียงคล้าย", async () => {
  const r = await quiz.start("alts", S);
  assert.equal(quiz.bestHeard("alts", ["ค้อซอง", "พูดอะไร", r.question.answer]), r.question.answer);
  assert.equal(quiz.bestHeard("alts", ["พูดอะไร", "ค้อซอง"]), "ค้อซอง");
});

test("คำถามที่ใช้ไม่ได้ถูกข้าม ไม่ทำให้เกมล้ม", () => {
  const ok = { id: "x", question: "ถาม", choices: ["ก1", "ข2"], answer: 1 };
  assert.equal(bank.questionProblem(ok), "");
  for (const bad of [null, { ...ok, id: "" }, { ...ok, choices: ["ก"] }, { ...ok, answer: 3 }, { ...ok, answer: 0 }, { ...ok, choices: ["ใบ", "ใบบัวบก"] }, { ...ok, accept: ["ข2"] }])
    assert.notEqual(bank.questionProblem(bad), "");
});

test("เล่นจบได้โดยไม่ใช้เอไอ: คำถามไม่ซ้ำ สลับโครงงาน มีตัวเลือกขึ้นจอ คำบรรยายไม่อ่านตัวเลือกซ้ำ", async () => {
  const settings = { ...S, quizQuestions: 3, quizWinAt: 3 };
  let r = await quiz.start("d", settings);
  const seen = [];
  for (let i = 1; i <= 3; i++) {
    const q = r.question;
    seen.push(q);
    assert.equal(r.panel.choices.length, 3);
    assert.ok(r.reply.includes("ข้อ 1 ") && !r.subtitle.includes(`ข้อ 1 ${r.panel.choices[0]}`));
    assert.equal(r.segments.join(" "), r.reply);
    r = await quiz.handle("d", `ข้อ ${q.answerNo}`, settings);
    assert.match(r.reply, /ถูกต้องครับ/);
  }
  assert.equal(r.outcome, "win");
  assert.equal(r.panel, undefined);
  assert.equal(new Set(seen.map((q) => q.source)).size, 3);
  assert.equal(new Set(seen.map((q) => q.project)).size, 3);
  assert.equal(aiCalls, 0);
});

test("ตอบผิดเฉลยให้ / ฟังไม่ออกครั้งแรกให้เลือกใหม่ ยังไม่นับว่าผิด", async () => {
  const r = await quiz.start("e", S);
  const again = await quiz.handle("e", "อืมไม่แน่ใจเลย", S);
  assert.equal(again.outcome, "unclear");
  assert.ok(!again.reply.includes(r.question.question), "ไม่อ่านคำถามเดิมซ้ำทั้งข้อ");
  assert.deepEqual(again.panel, r.panel);
  assert.equal(quiz.status("e").asked, 0);
  const wrong = await quiz.handle("e", `ข้อ ${(r.question.answerNo % 3) + 1}`, S);
  assert.match(wrong.reply, /^ยังไม่ถูกครับ คำตอบคือ /);
  assert.ok(wrong.reply.includes(r.question.answer));
});

/** ให้เอไอจำลองตัดสินตามที่กำหนด แล้วคืนค่าเดิม */
async function withJudge(data, fn) {
  quiz._setDeps({ askJSON: async () => ({ ok: true, data }) });
  try {
    await fn();
  } finally {
    quiz._setDeps({ askJSON: async () => (aiCalls++, { ok: false, errorKey: "unreachable" }) });
  }
}

test("ตอบสิ่งที่ไม่มีในตัวเลือก (เช่น ลิโดเคน) = ตอบผิด บอกว่าผิด เฉลย แล้วไปข้อถัดไป ไม่ใช่คำถามใหม่", async () => {
  // เอไอบอกว่าเป็นคำตอบ การคุย หรือฟังไม่รู้เรื่อง ผลต้องเหมือนกัน
  for (const kind of ["answer", "chat", "noise"]) {
    await withJudge({ kind, choice: 0 }, async () => {
      quiz._resetAll();
      let chats = 0;
      const said = (t) => quiz.handle("w", t, S, { answerChat: async () => (chats++, "คุย") });
      const first = await quiz.start("w", S);
      const r = await said("ลิโดเคนครับ");
      assert.equal(r.outcome, "wrong", kind);
      assert.ok(r.reply.startsWith(`ยังไม่ถูกครับ คำตอบคือ ${first.question.answer}`));
      assert.notEqual(r.panel.question, first.panel.question);
      assert.equal((await said("ลิโดเคนใช่ไหมครับ")).outcome, "lose", kind);
      assert.equal(chats, 0, "คำตอบไม่ใช่การคุยเรื่องอื่น");
    });
  }
});

test("ถามความหมายของคำ (ลิโดเคนคืออะไร) เป็นคำถาม ไม่ใช่คำตอบผิด", async () => {
  await quiz.start("q", S);
  const r = await quiz.handle("q", "ลิโดเคนคืออะไรครับ", S, { answerChat: async () => "เป็นยาชาครับ" });
  assert.equal(r.outcome, "chat");
  assert.match(r.reply, /^เป็นยาชาครับ กลับมาที่คำถามนะครับ/);
  assert.equal(quiz.status("q").asked, 0);
});

test("ฟังไม่ออกไม่วนข้อเดิม: ให้ตอบใหม่ 1 ครั้ง แล้วเฉลยไปข้อถัดไป จนจบเกม", async () => {
  const LONG = "วันนี้ไปกินข้าวกับแม่ที่ตลาดแล้วค่อยกลับบ้านนะ"; // คนข้าง ๆ คุยกัน
  for (const kind of ["noise", "chat"]) {
    await withJudge({ kind, choice: 0 }, async () => {
      quiz._resetAll();
      let chats = 0;
      const said = (t) => quiz.handle("g", t, S, { answerChat: async () => (chats++, "คุย") });
      const first = await quiz.start("g", S);
      assert.equal((await said(LONG)).outcome, "unclear", kind);
      const second = await said(LONG);
      assert.equal(second.outcome, "wrong", kind);
      assert.ok(second.reply.includes(`คำตอบคือ ${first.question.answer}`));
      assert.notEqual(second.panel.question, first.panel.question);
      assert.equal((await said("ข้อ 4")).outcome, "unclear", kind);
      assert.equal((await said(LONG)).outcome, "lose", kind);
      assert.equal(quiz.isActive("g"), false);
      assert.equal(chats, 0);
    });
  }
});

test("เลือกใหม่แล้วตอบถูกได้คะแนน และโอกาสนับใหม่ทุกข้อ", async () => {
  const r = await quiz.start("h", S);
  await quiz.handle("h", "มะเขือเทศ", S);
  const ok = await quiz.handle("h", `ข้อ ${r.question.answerNo}`, S);
  assert.equal(ok.outcome, "correct");
  assert.equal((await quiz.handle("h", "มะเขือเทศ", S)).outcome, "unclear");
});

test("เสียงเพี้ยนจากตัวเลือก: เอไอบอกเลขข้อ แล้วเกมเทียบเฉลยเอง (ไม่มีในตัวเลือก = ตอบผิด)", async () => {
  const outcomeFor = async (pick) => {
    quiz._resetAll();
    const r = await quiz.start("m", S);
    let out;
    await withJudge({ kind: "answer", choice: pick(r.question.answerNo) }, async () => (out = await quiz.handle("m", "คำเพี้ยน", S)));
    return out.outcome;
  };
  assert.equal(await outcomeFor((n) => n), "correct");
  assert.equal(await outcomeFor((n) => (n % 3) + 1), "wrong");
  assert.equal(await outcomeFor(() => 0), "wrong");
  assert.equal(await outcomeFor(() => 9), "wrong");
});

test("ไม่รู้/ขอข้าม -> เฉลยแล้วไปต่อทันทีโดยไม่ถามเอไอ", async () => {
  const r = await quiz.start("i", S);
  const next = await quiz.handle("i", "ไม่รู้เหมือนกันครับ", S);
  assert.equal(next.outcome, "wrong");
  assert.match(next.reply, /^ไม่เป็นไรครับ คำตอบคือ /);
  assert.notEqual(next.panel.question, r.panel.question);
  assert.equal(aiCalls, 0);
});

test("ถามเรื่องอื่นหรือขอฟังซ้ำได้ แต่ไม่วนไม่รู้จบ", async () => {
  await withJudge({ kind: "chat", correct: false }, async () => {
    await quiz.start("j", S);
    const ask = () => quiz.handle("j", "ห้องน้ำอยู่ไหนครับ", S, { answerChat: async () => "อยู่ทางขวาครับ" });
    assert.equal((await ask()).outcome, "chat");
    assert.equal((await ask()).outcome, "chat");
    const end = await ask();
    assert.equal(end.outcome, "quit");
    assert.match(end.reply, /^อยู่ทางขวาครับ ขอพักเกม/);
    assert.equal(end.panel, undefined);
    assert.equal(quiz.isActive("j"), false);
  });
  await quiz.start("k", S);
  const said = [];
  for (let i = 0; i < 5; i++) said.push((await quiz.handle("k", "ถามอีกทีครับ", S)).outcome);
  assert.deepEqual(said, ["repeat", "repeat", "repeat", "unclear", "wrong"]);
});

test("ประโยคที่เตรียมเสียงไว้ตรงกับท่อนที่พูดจริง", async () => {
  const ready = new Set(quiz.phrases(S));
  const r = await quiz.start("f", S);
  for (const s of r.segments) assert.ok(ready.has(s), s);
  for (const t of ["มะเขือเทศ", "ถามอีกทีครับ"]) for (const s of (await quiz.handle("f", t, S)).segments) assert.ok(ready.has(s), s);
  const next = await quiz.handle("f", `ข้อ ${r.question.answerNo}`, S);
  for (const s of next.segments) assert.ok(ready.has(s), s);
  assert.deepEqual(quiz.phrases({ ...S, quizEnabled: false }), []);
});

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test("เหวี่ยงแหหลายข้อ ปฏิเสธข้อ และประโยคที่พูดถึงเกมแต่ไม่ได้ขอเล่น", async () => {
  const { pickedMany, loadBank, pickedChoice } = await import("../src/quiz-bank.js");
  const { isStartRequest, isGiveUpText, isHesitation } = await import("../src/quiz-rules.js");
  const q = loadBank().find((x) => x.id === "ora-2");
  for (const t of ["ข้อหนึ่งข้อสองข้อสาม", "ข้อ 1 2 3", "หนึ่งสองสาม", "ทุกข้อ", "ข้อ 1 หรือข้อ 2", "กานพลู ใบบัวบก เมล็ดลำไย"]) {
    assert.equal(pickedMany(t, q), true, t);
    assert.equal(pickedChoice(t, q), null, t);
  }
  assert.equal(pickedChoice("ไม่ใช่ข้อหนึ่ง", q), null);
  assert.equal(pickedChoice("ข้อหนึ่ง เอ้ย ข้อสาม", q), 3);
  assert.equal(pickedChoice("ไม่เอาข้อหนึ่ง เอาข้อสอง", q), 2);
  for (const t of ["เลิกเล่นเกม", "แม่ด่าเพราะเล่นเกม", "เพื่อนผมเล่นเกมเก่ง"]) assert.equal(isStartRequest(t), false, t);
  for (const t of ["เล่นเกมกันไหมมึง", "เล่นเกมหน่อยดิวะ", "เล่นเกมส์"]) assert.equal(isStartRequest(t), true, t);
  for (const t of ["กูไม่รู้โว้ย", "มึงตอบเองดิ", "บอกคำตอบมาเลย"]) assert.equal(isGiveUpText(t), true, t);
  for (const t of ["ฮ่าๆๆๆ", "5555"]) assert.equal(isHesitation(t), true, t);
});
