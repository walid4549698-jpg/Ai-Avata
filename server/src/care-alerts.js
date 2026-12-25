// เหตุด่วนที่ยังไม่มีครูกดรับทราบ — เก็บฝั่งเซิร์ฟเวอร์ แผงที่เปิดทีหลัง รีเฟรช หรือเซิร์ฟเวอร์เปิดใหม่ ก็ยังเห็นครบ
// เก็บแค่หมวดของเรื่อง ไม่เก็บสิ่งที่เด็กพูด
import fs from "node:fs";
import path from "node:path";
import { v4 as uuid } from "uuid";
import config from "./config.js";

const MAX_PENDING = 200;
const file = () => path.join(config.dataDir, "logs", "pending-alerts.json");

export function createCareAlerts() {
  let pending = [];
  try {
    const saved = JSON.parse(fs.readFileSync(file(), "utf8"));
    if (Array.isArray(saved)) pending = saved.filter((a) => a && typeof a.id === "string" && typeof a.displayId === "string" && typeof a.label === "string");
  } catch {
    // ยังไม่มีเหตุค้าง
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(file()), { recursive: true });
      fs.writeFileSync(file(), JSON.stringify(pending), "utf8");
    } catch {
      // บันทึกไม่ได้ก็ยังเตือนได้ตามปกติ
    }
  }

  return {
    list: () => pending,
    /** เรื่องเดิมจากจอเดิมที่ครูยังไม่รับทราบ = นับเพิ่ม / รับทราบไปแล้ว = เหตุใหม่ */
    raise(displayId, kind, label) {
      const at = Date.now();
      let alert = pending.find((a) => a.displayId === displayId && a.kind === kind);
      const repeat = !!alert;
      if (alert) Object.assign(alert, { lastAt: at, count: alert.count + 1 });
      else pending.push((alert = { id: uuid(), displayId, kind, label, at, lastAt: at, count: 1 }));
      if (pending.length > MAX_PENDING) pending.shift();
      save();
      return { ...alert, repeat };
    },
    ack(id) {
      const i = pending.findIndex((a) => a.id === id);
      if (i === -1) return null;
      const [alert] = pending.splice(i, 1);
      save();
      return alert;
    },
  };
}
