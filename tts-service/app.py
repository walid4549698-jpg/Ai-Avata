# บริการสร้างเสียงพูดภาษาไทยในเครื่องประมวลผล (F5-TTS-THAI) — เปิดรับเฉพาะในเครื่อง (127.0.0.1)
# เซิร์ฟเวอร์น้องบอท (Node) เรียก POST /synthesize แล้วได้ไฟล์ WAV กลับไป
# เสียงต้นแบบ: data/voice/ref.<นามสกุล> + data/voice/ref.txt (ข้อความในคลิป)
#              ถ้ายังไม่ได้ตั้ง ใช้ default-voice/ (เสียงตัวอย่างที่มากับโมเดล ดู default-voice/ที่มา.md)
import io
import os
import glob
import time
import tempfile
import threading
import contextlib

import numpy as np
import soundfile as sf
import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

from thai_text import normalize

HERE = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.abspath(os.environ.get("DATA_DIR") or os.path.join(HERE, "..", "data"))
VOICE_DIR = os.path.join(DATA_DIR, "voice")
DEFAULT_VOICE_DIR = os.path.join(HERE, "default-voice")
PORT = int(os.environ.get("TTS_PORT") or 8020)
HF_HOME = os.environ.get("HF_HOME")  # ที่เก็บตัวโมเดล (ตั้งจากหน้าต่างเปิดระบบ ให้อยู่ไดรฟ์เดียวกับที่ติดตั้ง)
SAMPLE_RATE = 24000
MAX_CHARS = 400
NFE_STEP = 32
CFG = 2.0

app = FastAPI()
_lock = threading.Lock()
_state = {"tts": None, "device": None, "error": None, "loading": True}
_ref_cache = {"id": None, "audio": None, "text": None, "tmp": None}


def log(msg: str) -> None:
    print(f"  [เสียง] {msg}", flush=True)


def find_reference():
    """คืน (ไฟล์เสียง, ข้อความ, ที่มา) ของเสียงต้นแบบ"""
    txt = os.path.join(VOICE_DIR, "ref.txt")
    if os.path.exists(txt):
        for f in sorted(glob.glob(os.path.join(VOICE_DIR, "ref.*"))):
            if f.lower().endswith(".txt"):
                continue
            with open(txt, encoding="utf-8") as fh:
                text = fh.read().strip()
            if text:
                return f, text, "custom"
    wav = os.path.join(DEFAULT_VOICE_DIR, "ref.wav")
    with open(os.path.join(DEFAULT_VOICE_DIR, "ref.txt"), encoding="utf-8") as fh:
        return wav, fh.read().strip(), "default"


def prepared_reference():
    """เตรียมเสียงต้นแบบครั้งเดียวต่อไฟล์ (แปลงเป็น WAV โมโน + ตัดเงียบ) แล้วใช้ซ้ำทุกประโยค"""
    from f5_tts_th.utils_infer import preprocess_ref_audio_text

    path, text, _ = find_reference()
    st = os.stat(path)
    rid = f"{path}|{st.st_size}|{st.st_mtime}|{text}"
    if _ref_cache["id"] == rid:
        return _ref_cache["audio"], _ref_cache["text"]
    # อ่านด้วย soundfile (รองรับ wav/flac/ogg/mp3) แล้วเขียนเป็น WAV — ไม่ต้องพึ่ง ffmpeg
    data, sr = sf.read(path, dtype="float32", always_2d=True)
    mono = data.mean(axis=1)
    fd, tmp_wav = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    sf.write(tmp_wav, mono, sr, subtype="PCM_16")
    try:
        audio, ref_text = preprocess_ref_audio_text(tmp_wav, text, show_info=lambda *_: None)
    finally:
        os.remove(tmp_wav)
    if _ref_cache["tmp"] and os.path.exists(_ref_cache["tmp"]):
        os.remove(_ref_cache["tmp"])
    _ref_cache.update(id=rid, audio=audio, text=ref_text, tmp=audio)
    return audio, ref_text


def load_model():
    try:
        import torch
        from f5_tts_th.tts import TTS

        _state["device"] = "cuda" if torch.cuda.is_available() else "cpu"
        where = "การ์ดจอ" if _state["device"] == "cuda" else "ซีพียู (ช้า)"
        log(f"กำลังโหลดโมเดลเสียง (ใช้{where}) ครั้งแรกจะดาวน์โหลดโมเดลราว 1.4 GB...")
        t0 = time.time()
        cache = os.path.join(HF_HOME, "hub") if HF_HOME else None
        # ข้อความภาษาอังกฤษของโมเดลตอนโหลด เก็บเงียบไว้ (แถบดาวน์โหลดครั้งแรกยังแสดงตามปกติ)
        with contextlib.redirect_stdout(io.StringIO()):
            _state["tts"] = TTS(model="v1", hf_cache_dir=cache)
            prepared_reference()
        log(f"โหลดโมเดลเสียงเสร็จใน {time.time() - t0:.0f} วินาที พร้อมใช้งาน")
    except Exception as e:  # noqa: BLE001 — แสดงให้ผู้ใช้เห็นในหน้าต่าง แล้วให้ Node ใช้เสียงสำรอง
        _state["error"] = str(e)
        log(f"โหลดโมเดลเสียงไม่สำเร็จ: {e}")
    finally:
        _state["loading"] = False


class SynthRequest(BaseModel):
    text: str
    speed: float = 1.0


@app.get("/health")
def health():
    _, _, source = find_reference()
    return {
        "ok": _state["tts"] is not None,
        "loading": _state["loading"],
        "device": _state["device"],
        "error": _state["error"],
        "voice": source,
    }


@app.post("/synthesize")
def synthesize(req: SynthRequest):
    tts = _state["tts"]
    if tts is None:
        raise HTTPException(503, "model not ready")
    text = normalize(req.text)[:MAX_CHARS]
    if not text:
        raise HTTPException(400, "empty text")
    speed = min(1.5, max(0.5, float(req.speed or 1.0)))
    from f5_tts_th.utils_infer import infer_process

    with _lock:  # การ์ดจอใบเดียว ทำทีละประโยค
        try:
            ref_audio, ref_text = prepared_reference()
            # โมเดลพิมพ์ข้อความ/แถบความคืบหน้าทุกประโยค — เก็บเงียบไว้ ไม่ให้รกหน้าต่างเปิดระบบ
            quiet = io.StringIO()
            with contextlib.redirect_stdout(quiet), contextlib.redirect_stderr(quiet):
                wav, sr, _ = infer_process(
                    ref_audio,
                    ref_text,
                    text,
                    tts.f5_model,
                    tts.vocoder,
                    mel_spec_type=tts.vocoder_name,
                    show_info=lambda *_: None,
                    nfe_step=NFE_STEP,
                    cfg_strength=CFG,
                    speed=speed,
                    set_max_chars=100,
                    use_ipa=False,
                )
        except Exception as e:  # noqa: BLE001
            log(f"สร้างเสียงไม่สำเร็จ: {e}")
            raise HTTPException(500, "synthesis failed") from e
    wav = np.asarray(wav, dtype=np.float32).reshape(-1)
    buf = io.BytesIO()
    sf.write(buf, wav, sr or SAMPLE_RATE, format="WAV", subtype="PCM_16")
    return Response(content=buf.getvalue(), media_type="audio/wav")


if __name__ == "__main__":
    threading.Thread(target=load_model, daemon=True).start()
    log(f"บริการเสียงเปิดที่ http://127.0.0.1:{PORT}")
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")
