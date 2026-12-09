"""บริการตรวจใบหน้า (ข้อ 9.5 ข., 15)
POST /detect  body: image/jpeg (<=64KB) -> {faces:[{x,y,w,h,score}], width, height, ms}
GET  /health  -> {ok:true}
"""
import os
import time

import cv2
import numpy as np
from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse

app = FastAPI()

MAX_BYTES = 64 * 1024
MODEL_PATH = os.path.join(os.path.dirname(__file__), "models", "face_detection_yunet_2023mar.onnx")

_yunet = None
_haar = None


def get_yunet():
    global _yunet
    if _yunet is None and os.path.exists(MODEL_PATH):
        try:
            _yunet = cv2.FaceDetectorYN.create(MODEL_PATH, "", (320, 320))
        except Exception:
            _yunet = None
    return _yunet


def get_haar():
    global _haar
    if _haar is None:
        cascade_path = os.path.join(cv2.data.haarcascades, "haarcascade_frontalface_default.xml")
        _haar = cv2.CascadeClassifier(cascade_path)
    return _haar


def detect_faces(img):
    h, w = img.shape[:2]
    yunet = get_yunet()
    if yunet is not None:
        yunet.setInputSize((w, h))
        _, faces = yunet.detect(img)
        results = []
        if faces is not None:
            for f in faces:
                x, y, fw, fh, score = f[0], f[1], f[2], f[3], f[14]
                results.append({"x": float(x), "y": float(y), "w": float(fw), "h": float(fh), "score": float(score)})
        return results
    # สำรอง: Haar cascade (ไม่มีคะแนนจริง ใช้ 1.0)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    haar = get_haar()
    rects = haar.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=(30, 30))
    return [{"x": float(x), "y": float(y), "w": float(fw), "h": float(fh), "score": 1.0} for (x, y, fw, fh) in rects]


@app.get("/health")
async def health():
    return {"ok": True}


@app.post("/detect")
async def detect(request: Request):
    body = await request.body()
    if len(body) > MAX_BYTES:
        return JSONResponse(status_code=413, content={"error": "too_large", "message": "ภาพใหญ่เกิน 64KB"})
    if len(body) == 0:
        return JSONResponse(status_code=400, content={"error": "bad_image", "message": "ไม่มีข้อมูลภาพ"})

    arr = np.frombuffer(body, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        return JSONResponse(status_code=400, content={"error": "bad_image", "message": "ไฟล์ภาพเสีย"})

    started = time.time()
    faces = detect_faces(img)
    ms = (time.time() - started) * 1000
    h, w = img.shape[:2]
    return {"faces": faces, "width": w, "height": h, "ms": ms}
