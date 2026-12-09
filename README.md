# AI Avatar — ตัวการ์ตูนถาม-ตอบด้วยเสียง (2 เครื่อง + Local LLM)

แบบระบบฉบับเต็มอยู่ใน [DESIGN.md](DESIGN.md)

## โครงสร้าง

| โฟลเดอร์ | คืออะไร |
|---|---|
| `server/` | เซิร์ฟเวอร์กลาง (Node.js) — RAG, ความจำ, ด่านเปิดหู, WebSocket, API |
| `vision/` | บริการตรวจใบหน้า (ใช้เฉพาะโหมดที่มีกล้อง) |
| `public/display/` | หน้าเครื่องแสดง (ตัวการ์ตูน) |
| `public/operator/` | แผงผู้ควบคุม |
| `public/editor/` | หน้าแก้สคริปต์และความรู้ |
| `public/shared/beaver.js` | ตัวการ์ตูนน้องบีเวอร์ CPW (SVG เคลื่อนไหว) ที่หน้าเครื่องแสดงใช้ — ถ้าโหลดไม่ได้จะใช้ภาพสำรองอัตโนมัติ |
| `model/` | หน้าทดลองตัวการ์ตูนเดี่ยว (ปุ่มอารมณ์/ปาก, `?trace=1` ซ้อนภาพต้นแบบ) + ภาพต้นแบบ + วิดีโอตัวอย่าง |
| `data/` | สคริปต์, ไฟล์ความรู้, การตั้งค่า, บันทึก |

## เครื่องทำงาน — วิธีที่ 1: รันตรงๆ (ไม่ใช้ Docker, เหมาะกับทดสอบ)

ต้องมี Node.js 20 ขึ้นไป

1. คัดลอก `.env.example` เป็น `.env` แล้วแก้
   - `LLM_BASE_URL=http://localhost:1234/v1` (LM Studio บนเครื่องเดียวกัน)
   - `VISION_URL=` เว้นว่าง (ไม่มีบริการตรวจใบหน้า → ใช้การเรียกชื่ออย่างเดียว)
   - `OPERATOR_PIN=` ตั้งรหัสใหม่ อย่าใช้ 1234
2. ติดตั้งและเปิดเซิร์ฟเวอร์

```powershell
cd server; npm install; npm start
```

3. เปิด
   - ตัวการ์ตูน: `http://localhost:8080/`
   - แผงผู้ควบคุม: `http://localhost:8080/operator`
   - แก้สคริปต์/ความรู้: `http://localhost:8080/editor`

รันชุดทดสอบ:

```powershell
cd server; npm test
```

## เครื่องทำงาน — วิธีที่ 2: Docker

1. คัดลอก `.env.example` เป็น `.env` (ค่า `LLM_BASE_URL=http://host.docker.internal:1234/v1` และ `VISION_URL=http://vision:8000` ใช้ได้เลย) แล้วเปลี่ยน `OPERATOR_PIN`
2. เปิด

```powershell
docker compose up -d --build
```

## LM Studio (เครื่องทำงาน)

1. โหลดโมเดลแชตที่เก่งภาษาไทย + โมเดล embedding (เช่น bge-m3)
2. เปิด Local Server พอร์ต 1234 (ไม่ต้องเปิด Serve on Local Network)
3. ถ้า LM Studio ยังไม่พร้อม: ระบบยังตอบจากสคริปต์ได้ (คำถามที่ตรงกับรายการแบบ `exact`)

## เครื่องแสดง (ตั้งครั้งเดียว)

1. Chrome → `chrome://flags/#unsafely-treat-insecure-origin-as-secure` → ใส่ `http://<IP เครื่องทำงาน>:8080` → Enabled → รีสตาร์ต Chrome
2. ติดตั้งเสียงภาษาไทยของ Windows (Settings → Time & language → Speech → Add voices → Thai)
3. สร้างชอร์ตคัต: `chrome.exe --kiosk --autoplay-policy=no-user-gesture-required http://<IP เครื่องทำงาน>:8080/`
4. ครั้งแรกกดอนุญาตไมค์ (และกล้อง ถ้าใช้โหมดกล้อง)

## วิธีใช้งาน

- ค่าเริ่มต้น: ผู้ใช้พูด **"น้องบอท"** ตามด้วยคำถาม หลังตอบเสร็จถามต่อได้ 10 วินาทีโดยไม่ต้องเรียกชื่อ
- เปลี่ยนโหมดด่านเปิดหู (`wakeword` / `presence` / `presence+wakeword` / `always`) ได้ที่แผงผู้ควบคุม
- ปรับคำเรียกที่ระบบถอดเสียงเพี้ยนได้ด้วย "โหมดฝึกคำเรียก" ในแผงผู้ควบคุม
- ติดป้ายแจ้งว่า "จุดนี้มีระบบรับเสียงอัตโนมัติ" (ระบบถอดเสียงของ Chrome ส่งเสียงไปถอดที่ Google)
