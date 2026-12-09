import { test } from "node:test";
import assert from "node:assert/strict";
import { validatePartialSettings } from "../src/store/settings.js";

test("ค่าที่ถูกต้องผ่านการตรวจ", () => {
  const { errors } = validatePartialSettings({ mode: "hybrid", ragTopK: 4, wakeMatch: 0.75 });
  assert.deepEqual(errors, []);
});

test("ช่องที่ไม่รู้จักถูกปฏิเสธ", () => {
  const { errors } = validatePartialSettings({ unknownField: 1 });
  assert.ok(errors.length > 0);
});

test("ชนิดข้อมูลผิด (ragTopK เป็น string) ถูกปฏิเสธ", () => {
  const { errors } = validatePartialSettings({ ragTopK: "four" });
  assert.ok(errors.length > 0);
});

test("ค่าเกินช่วงที่กำหนด (scriptDirectThreshold > 1) ถูกปฏิเสธ", () => {
  const { errors } = validatePartialSettings({ scriptDirectThreshold: 1.5 });
  assert.ok(errors.length > 0);
});

test("enum ผิด (mode ไม่ใช่ script/rag/hybrid) ถูกปฏิเสธ", () => {
  const { errors } = validatePartialSettings({ mode: "foo" });
  assert.ok(errors.length > 0);
});

test("activeScript รูปแบบผิด (มีตัวพิมพ์ใหญ่) ถูกปฏิเสธ", () => {
  const { errors } = validatePartialSettings({ activeScript: "Default" });
  assert.ok(errors.length > 0);
});
