# บริการสร้างเสียงพูดภาษาไทยในเครื่องประมวลผล (F5-TTS-THAI) — เปิดรับเฉพาะในเครื่อง (127.0.0.1)
# เซิร์ฟเวอร์น้องบอท (Node) เรียก POST /synthesize แล้วได้ไฟล์ WAV กลับไป
# เสียงต้นแบบ: data/voice/ref.<นามสกุล> + data/voice/ref.txt (ข้อความในคลิป)
#              ถ้ายังไม่ได้ตั้ง ใช้ default-voice/ (เสียงตัวอย่างที่มากับโมเดล ดู default-voice/ที่มา.md)
import hashlib
import io
import os
import sys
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

from leak_guard import LEAK_THRESHOLD, REF_PAD_SEC, leak_score, pace_for, tail_fingerprint
from thai_text import normalize

HERE = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.abspath(os.environ.get("DATA_DIR") or os.path.join(HERE, "..", "data"))
VOICE_DIR = os.path.join(DATA_DIR, "voice")
DEFAULT_VOICE_DIR = os.path.join(HERE, "default-voice")
PORT = int(os.environ.get("TTS_PORT") or 8020)
HF_HOME = os.environ.get("HF_HOME")
# ความละเอียดตัวเลขของโมเดล: auto = ลอง fp16 ก่อน ถ้าการ์ดให้ผลเสีย (เช่น GTX 16xx ได้ NaN) สลับเป็น fp32 เอง
PRECISION = (os.environ.get("TTS_PRECISION") or "auto").lower()
SAMPLE_RATE = 24000
MAX_CHARS = 400


def _nfe_from_env() -> int:
    """จำนวนขั้นการสร้างเสียง: มาก = เสียงชัดกว่าแต่ช้ากว่า (ตั้งจากเมนูทดสอบความเร็วในหน้าต่างเปิดระบบ)"""
    try:
        n = int(os.environ.get("TTS_NFE_STEP") or 32)
    except ValueError:
        n = 32
    return min(64, max(8, n))


NFE_STEP = _nfe_from_env()
CFG = 2.0

app = FastAPI()
_lock = threading.Lock()
_state = {"tts": None, "device": None, "error": None, "loading": True, "precision": None}
_ref_cache = {"id": None, "audio": None, "text": None, "tmp": None, "tail": None, "last_word": ""}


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


def last_word(text: str) -> str:
    """คำสุดท้ายในคลิปต้นแบบ — ถ้าข้อความที่จะพูดมีคำนี้อยู่จริง ไม่ถือว่าหลุด"""
    from pythainlp.tokenize import word_tokenize

    words = [w for w in word_tokenize(text, keep_whitespace=False) if any(c.isalnum() for c in w)]
    return words[-1] if words else ""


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
    # จำลายเสียงท้ายคลิปไว้ตรวจคำหลุด แล้วต่อช่วงเงียบท้ายคลิป
    clip, clip_sr = sf.read(audio, dtype="float32", always_2d=True)
    clip = clip.mean(axis=1)
    tail = tail_fingerprint(clip, clip_sr)
    sf.write(audio, np.concatenate([clip, np.zeros(int(clip_sr * REF_PAD_SEC), dtype=np.float32)]), clip_sr, subtype="PCM_16")
    _ref_cache.update(id=rid, audio=audio, text=ref_text, tmp=audio, tail=tail, last_word=last_word(text))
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
        with _lock:
            choose_precision()
            leak_score(np.random.default_rng(0).normal(0, 0.1, SAMPLE_RATE), _ref_cache["tail"])  # อุ่นเครื่องตัวตรวจ (ครั้งแรกช้า)
        log(f"โหลดโมเดลเสียงเสร็จใน {time.time() - t0:.0f} วินาที พร้อมใช้งาน (โหมด {_state['precision']})")
    except Exception as e:  # noqa: BLE001 — แสดงให้ผู้ใช้เห็นในหน้าต่าง แล้วให้ Node ใช้เสียงสำรอง
        _state["tts"] = None
        _state["error"] = str(e)
        log(f"โหลดโมเดลเสียงไม่สำเร็จ: {e}")
    finally:
        _state["loading"] = False


def audio_is_valid(wav) -> bool:
    """เสียงใช้ได้จริง: ไม่มี NaN/inf และไม่ใช่สัญญาณค้างเป็นเส้นตรง (ซึ่งเล่นแล้วเงียบ)"""
    a = np.asarray(wav, dtype=np.float32).reshape(-1)
    if a.size == 0 or not np.isfinite(a).all():
        return False
    return float(a.std()) > 1e-3 and float(np.abs(a).max()) < 1.5


def run_infer(text: str, speed: float):
    from f5_tts_th.utils_infer import infer_process

    tts = _state["tts"]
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
    return wav, sr


def speak(text: str, speed: float):
    """สร้างเสียงโดยไม่ให้คำท้ายคลิปต้นแบบหลุดเข้ามา — ตรวจเจอจะสร้างใหม่หนึ่งครั้ง แล้วใช้อันที่ดีกว่า"""
    from f5_tts_th.utils_infer import th_to_g2p

    est_sec = len(th_to_g2p(text)) * 5 / (SAMPLE_RATE / 256) / speed  # สูตรเดียวกับที่โมเดลใช้เผื่อเวลา
    pace = speed * pace_for(est_sec)
    wav, sr = run_infer(text, pace)
    if not audio_is_valid(wav) or (_ref_cache["last_word"] and _ref_cache["last_word"] in text):
        return wav, sr
    score = leak_score(wav, _ref_cache["tail"])
    if score < LEAK_THRESHOLD:
        wav2, sr2 = run_infer(text, pace * 1.1)
        if audio_is_valid(wav2) and leak_score(wav2, _ref_cache["tail"]) > score:
            return wav2, sr2
    return wav, sr


def use_fp32():
    _state["tts"].f5_model = _state["tts"].f5_model.float()
    _state["precision"] = "fp32"


def use_fp16():
    _state["tts"].f5_model = _state["tts"].f5_model.half()
    _state["precision"] = "fp16"


def timed_test():
    """สร้างเสียงทดสอบสั้น ๆ คืน (เสียงใช้ได้ไหม, วินาทีที่ใช้)"""
    t0 = time.time()
    wav, _ = run_infer("ทดสอบเสียง", 1.0)
    return audio_is_valid(wav), time.time() - t0


def choose_precision():
    """เลือกโหมดที่ทั้งเสียงถูกและเร็วกว่า
    - การ์ดบางรุ่น (GTX 16xx กับ PyTorch บางรุ่น) โหมดเร็ว fp16 ได้เสียงเสีย
    - บางรุ่นได้เสียงถูกแต่ fp16 กลับช้ากว่า fp32 หลายเท่า (ไม่มี Tensor Core)
    - การ์ด RTX ส่วนใหญ่ fp16 เร็วกว่าและกินหน่วยความจำน้อยกว่า"""
    if PRECISION == "fp32" or _state["device"] != "cuda":
        use_fp32()
        return
    _state["precision"] = "fp16"
    if PRECISION == "fp16":
        return
    ok16, _ = timed_test()  # ครั้งแรกรวมเวลาอุ่นเครื่อง — ใช้ดูแค่ว่าเสียงถูกไหม
    if not ok16:
        log("การ์ดจอนี้ใช้โหมดเร็ว (fp16) แล้วเสียงเสีย — สลับเป็นโหมดละเอียด (fp32) ให้อัตโนมัติ")
        use_fp32()
        ok32, _ = timed_test()
        if not ok32:
            raise RuntimeError("สร้างเสียงทดสอบไม่สำเร็จทั้งสองโหมด")
        return
    _, t16 = timed_test()
    use_fp32()
    ok32, t32 = timed_test()
    if ok32 and t32 < t16 * 0.8:
        log(f"การ์ดจอนี้โหมด fp32 เร็วกว่า ({t32:.1f} กับ {t16:.1f} วินาที) — ใช้ fp32")
        return
    use_fp16()


class SynthRequest(BaseModel):
    text: str
    speed: float = 1.0


@app.get("/health")
def health():
    _, _, source = find_reference()
    return {
        "ok": _state["tts"] is not None and not _state["loading"],
        "loading": _state["loading"],
        "device": _state["device"],
        "error": _state["error"],
        "voice": source,
        "precision": _state["precision"],
        "nfe": NFE_STEP,
    }


@app.post("/synthesize")
def synthesize(req: SynthRequest):
    if _state["tts"] is None or _state["loading"]:
        raise HTTPException(503, "model not ready")
    text = normalize(req.text)[:MAX_CHARS]
    if not text:
        raise HTTPException(400, "empty text")
    speed = min(1.5, max(0.5, float(req.speed or 1.0)))
    with _lock:  # การ์ดจอใบเดียว ทำทีละประโยค
        try:
            wav, sr = speak(text, speed)
        except Exception as e:  # noqa: BLE001
            log(f"สร้างเสียงไม่สำเร็จ: {e}")
            raise HTTPException(500, "synthesis failed") from e
    if not audio_is_valid(wav):
        # ไม่ส่งเสียงเสียไปให้จอ — จอจะใช้เสียง Windows แทน
        log("สร้างเสียงได้ผลเสีย (ไม่มีเสียงพูด) — ให้จอใช้เสียงสำรองแทน")
        raise HTTPException(500, "invalid audio")
    wav = np.asarray(wav, dtype=np.float32).reshape(-1)
    buf = io.BytesIO()
    sf.write(buf, wav, sr or SAMPLE_RATE, format="WAV", subtype="PCM_16")
    return Response(content=buf.getvalue(), media_type="audio/wav")


# ลายนิ้วมือ (sha256) ของไฟล์โมเดลที่ทดสอบแล้ว — ใช้ยืนยันว่าทุกเครื่องได้โมเดลตัวเดียวกัน
MODEL_SHA256 = {
    "model_1000000.pt": "304db1ac0ff1d0a92f3cc14951ee053e52e25ae13abfdb5dc339cdb9b3bebc62",
    "vocab.txt": "88200c1e2121226fb9b7a12f5d8bab399b856bb7538b1e6b39a220ee9475187c",
    "config.yaml": "da9033922f969a47f0c160010226919e59f27761fd5066f3828d46de6650b0fc",
    "pytorch_model.bin": "97ec976ad1fd67a33ab2682d29c0ac7df85234fae875aefcc5fb215681a91b2a",
}


def same_as_tested(path, name) -> bool:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest() == MODEL_SHA256[name]


def download_models() -> None:
    """ดาวน์โหลดไฟล์โมเดลไว้ล่วงหน้า (ตอนติดตั้ง) — ที่เดียวกับที่ load_model ใช้ ตอนเปิดระบบจะได้ไม่ต้องรอดาวน์โหลด"""
    from cached_path import cached_path
    from huggingface_hub import hf_hub_download

    cache = os.path.join(HF_HOME, "hub") if HF_HOME else None
    got = {}
    for name in ("model_1000000.pt", "vocab.txt"):
        log(f"ดาวน์โหลด {name} ...")
        got[name] = cached_path(f"hf://VIZINTZOR/F5-TTS-THAI/{name}", cache_dir=cache)
    # ตัวแปลงเสียง (vocoder) — โมเดลโหลดจากที่เก็บเริ่มต้นของ HF_HOME
    for name in ("config.yaml", "pytorch_model.bin"):
        log(f"ดาวน์โหลดตัวแปลงเสียง {name} ...")
        got[name] = hf_hub_download(repo_id="charactr/vocos-mel-24khz", filename=name)
    log("ดาวน์โหลดโมเดลเสียงครบแล้ว กำลังตรวจไฟล์...")
    changed = [name for name, path in got.items() if not same_as_tested(path, name)]
    if changed:
        log(f"! ไฟล์ {', '.join(changed)} ไม่ตรงกับตัวที่ทดสอบไว้ (ต้นทางอาจอัปเดต) — เสียงอาจต่างจากเครื่องอื่น")
    else:
        log("ไฟล์โมเดลตรงกับตัวที่ทดสอบไว้ทุกไฟล์")


if __name__ == "__main__":
    if "--download" in sys.argv:
        try:
            download_models()
        except Exception as e:  # noqa: BLE001
            log(f"ดาวน์โหลดโมเดลไม่สำเร็จ: {e}")
            sys.exit(1)
        sys.exit(0)
    threading.Thread(target=load_model, daemon=True).start()
    log(f"บริการเสียงเปิดที่ http://127.0.0.1:{PORT}")
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")
