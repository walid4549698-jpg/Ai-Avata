# เตรียมข้อความก่อนส่งให้โมเดลเสียง — โมเดลอ่านตัวเลข/สัญลักษณ์ไม่ค่อยถูก จึงแปลงเป็นคำอ่านภาษาไทยก่อน
import re

DIGITS = ["ศูนย์", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า"]
UNITS = ["", "สิบ", "ร้อย", "พัน", "หมื่น", "แสน"]


def _below_million(n: int) -> str:
    """อ่านจำนวน 1..999999 แบบไทย (เอ็ด/ยี่สิบ)"""
    s = str(n)
    out = []
    length = len(s)
    for i, ch in enumerate(s):
        d = int(ch)
        pos = length - i - 1
        if d == 0:
            continue
        if pos == 0 and d == 1 and length > 1:
            out.append("เอ็ด")
        elif pos == 1 and d == 2:
            out.append("ยี่สิบ")
        elif pos == 1 and d == 1:
            out.append("สิบ")
        else:
            out.append(DIGITS[d] + UNITS[pos])
    return "".join(out)


def number_to_thai(n: int) -> str:
    if n == 0:
        return DIGITS[0]
    if n < 0:
        return "ลบ" + number_to_thai(-n)
    parts = []
    millions = n // 1_000_000
    rest = n % 1_000_000
    if millions:
        parts.append(number_to_thai(millions) + "ล้าน")
    if rest:
        parts.append(_below_million(rest))
    return "".join(parts)


def read_digits(s: str) -> str:
    """อ่านทีละตัว (เบอร์โทร/รหัส) เช่น 02 → ศูนย์ สอง"""
    return " ".join(DIGITS[int(c)] for c in s if c.isdigit())


_PHONE = re.compile(r"\d[\d\-\s]{6,}\d")  # เบอร์โทร/รหัสยาว ๆ ที่มีขีดหรือเว้นวรรค
_TIME = re.compile(r"\b(\d{1,2})[:.](\d{2})\s*น\.?")  # 7.30 น. / 07:30 น.
_DECIMAL = re.compile(r"(\d+)\.(\d+)")
_NUMBER = re.compile(r"\d+")


# ชื่อเฉพาะภาษาอังกฤษ → คำอ่าน (โมเดลเสียงอ่านภาษาอังกฤษไม่ค่อยถูก)
READINGS = {
    "Aerofogponics": "แอโรฟ็อกโพนิกส์",
    "Blue Beacon": "บลูบีคอน",
    "OraHeal": "ออราฮีล",
    "STEAM": "สตีม",
    "GIS": "จีไอเอส",
    "UV": "ยูวี",
    "FeverFree": "ฟีเวอร์ฟรี",
    "CO-IRON": "โคไอรอน",
    "DuriBot": "ดูริบอต",
    "Baby Boomer Bag": "เบบี้บูมเมอร์แบ็ก",
    "Green Tech Against Dust": "กรีนเทคอะเกนสต์ดัสต์",
    "Dam Inspection Robot": "แดมอินสเปกชันโรบอต",
    "YOLOv11": "โยโล่เวอร์ชันสิบเอ็ด",
    "PM2.5": "พีเอ็มสองจุดห้า",
    "SLAM": "สแลม",
}
_READING = re.compile(r"(?<![A-Za-z])(" + "|".join(map(re.escape, READINGS)) + r")(?![A-Za-z])", re.IGNORECASE)
_READING_BY_LOWER = {k.lower(): v for k, v in READINGS.items()}


def normalize(text: str) -> str:
    t = _READING.sub(lambda m: _READING_BY_LOWER[m.group(1).lower()], str(text or "").strip())
    if not t:
        return t
    t = _PHONE.sub(lambda m: " " + read_digits(m.group(0)) + " ", t)
    t = _TIME.sub(
        lambda m: f"{number_to_thai(int(m.group(1)))} นาฬิกา"
        + ("" if int(m.group(2)) == 0 else f" {number_to_thai(int(m.group(2)))} นาที"),
        t,
    )
    t = _DECIMAL.sub(lambda m: f"{number_to_thai(int(m.group(1)))} จุด {read_digits(m.group(2))}", t)
    t = _NUMBER.sub(
        lambda m: read_digits(m.group(0)) if len(m.group(0)) > 9 or m.group(0).startswith("0") and len(m.group(0)) > 1
        else number_to_thai(int(m.group(0))),
        t,
    )
    t = t.replace("%", " เปอร์เซ็นต์").replace("&", " และ ").replace("ๆ", "ๆ")
    t = re.sub(r"[*#_~`\"“”]", "", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t


if __name__ == "__main__":
    for s in ["โทร 02-123-4567 ในเวลาราชการ", "เปิด 7.30 น. เข้าแถว 8.00 น.", "มีนักเรียน 1250 คน", "ห้อง 21", "อุณหภูมิ 36.5 องศา", "ส่วนลด 15%"]:
        print(s, "->", normalize(s))
