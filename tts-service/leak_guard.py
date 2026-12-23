# กันคำท้ายคลิปเสียงต้นแบบหลุดเข้ามาในเสียงที่สร้าง (เช่น "เย็นสบาย" จากเสียงต้นแบบเริ่มต้น)
# สาเหตุ: เผื่อเวลาพูดยาวเกินข้อความ โมเดลจึงเอาท้ายคลิปต้นแบบมาถมตรงต้นท่อน — เจอบ่อยกับท่อนยาว
import numpy as np

SAMPLE_RATE = 24000
HOP = 256
TAIL_SEC = 0.85  # ความยาวท้ายคลิปที่ใช้เทียบ
REF_PAD_SEC = 0.6  # ช่วงเงียบที่ต่อท้ายคลิปต้นแบบ ให้โมเดลรู้ว่าคลิปจบแล้ว
# ระยะห่างของเสียง (0 = เหมือนกัน): วัดกับเสียงต้นแบบเริ่มต้น คำหลุดได้ 0.11–0.27, ประโยคปกติ 0.29 ขึ้นไป
LEAK_THRESHOLD = 0.28


def pace_for(est_sec: float) -> float:
    """ตัวคูณความเร็วตามความยาวที่โมเดลเผื่อไว้: ท่อนสั้นใช้จังหวะเดิม ท่อนยาวลดเวลาที่เผื่อเกิน (สูงสุด 1.25 เท่า)"""
    return 1.0 + 0.25 * min(1.0, max(0.0, (est_sec - 3.0) / 2.0))


def _mfcc(y):
    import librosa

    return librosa.feature.mfcc(y=np.asarray(y, dtype=np.float32), sr=SAMPLE_RATE, n_mfcc=20, n_fft=1024, hop_length=HOP, n_mels=80)[1:]


def _normed(f):
    return (f - f.mean(axis=1, keepdims=True)) / (f.std(axis=1, keepdims=True) + 1e-6)


def tail_fingerprint(ref_audio, sr: int):
    """ลายเสียงของท้ายคลิปต้นแบบ (ก่อนต่อช่วงเงียบ)"""
    import librosa

    y = np.asarray(ref_audio, dtype=np.float32).reshape(-1)
    if sr != SAMPLE_RATE:
        y = librosa.resample(y, orig_sr=sr, target_sr=SAMPLE_RATE)
    return _normed(_mfcc(y))[:, -int(TAIL_SEC * SAMPLE_RATE / HOP):]


def leak_score(wav, fingerprint) -> float:
    """ยิ่งต่ำยิ่งเหมือนมีท้ายคลิปต้นแบบอยู่ในเสียงนี้"""
    import librosa

    f = _normed(_mfcc(np.asarray(wav).reshape(-1)))
    n = fingerprint.shape[1]
    if f.shape[1] <= n // 2 + 1:
        return 1.0  # เสียงสั้นเกินกว่าจะมีคำหลุดทั้งคำ
    steps = np.array([[1, 1], [1, 2], [2, 1]])
    cost = librosa.sequence.dtw(fingerprint, f, metric="cosine", subseq=True, step_sizes_sigma=steps, backtrack=False)
    return float(np.min(cost[-1]) / n)
