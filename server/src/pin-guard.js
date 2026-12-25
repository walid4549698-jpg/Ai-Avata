// กันเดารหัส PIN รัว ๆ (รหัส 4 หลักเดาหมดได้ในไม่กี่นาทีถ้าไม่หน่วง)
import config from "./config.js";

const MAX_WRONG = 15;
const LOCK_MS = 60 * 1000;
const wrong = new Map(); // ที่อยู่เครื่อง -> { count, until }

const entry = (ip) => {
  const e = wrong.get(ip);
  if (e && Date.now() > e.until) wrong.delete(ip);
  return wrong.get(ip);
};

export const pinGuard = {
  blocked: (ip) => (entry(ip)?.count ?? 0) >= MAX_WRONG,
  /** รหัสถูกและเครื่องนี้ไม่ได้ถูกพักอยู่ */
  check(ip, pin) {
    if (this.blocked(ip)) return false;
    if (pin === config.operatorPin) {
      wrong.delete(ip);
      return true;
    }
    if (pin === undefined || pin === "") return false; // ยังไม่ได้ใส่รหัส ไม่นับว่าเดา
    if (wrong.size > 5000) wrong.clear();
    wrong.set(ip, { count: (entry(ip)?.count ?? 0) + 1, until: Date.now() + LOCK_MS });
    return false;
  },
};
