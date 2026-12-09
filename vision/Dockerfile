FROM python:3.11-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    curl \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py .

RUN mkdir -p models && \
    (curl -fL -o models/face_detection_yunet_2023mar.onnx \
      https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx \
      && echo "[vision build] ดาวน์โหลดโมเดล YuNet สำเร็จ" \
    ) || echo "[vision build] WARNING: ดาวน์โหลดโมเดล YuNet ไม่สำเร็จ — จะใช้ Haar cascade สำรองตอนรันไทม์ (คะแนนใบหน้า = 1.0 เสมอ)"

EXPOSE 8000
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
