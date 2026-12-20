# =====================================================================
# Stage 1: แปลง best.pt -> best.onnx ด้วย PyTorch CPU-only (ทิ้งหลัง build)
# =====================================================================
FROM python:3.11-slim-bookworm AS exporter

WORKDIR /build

RUN apt-get update \
    && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

# ใช้ torch เวอร์ชัน CPU-only (เล็กกว่า CUDA ~10 เท่า) + ultralytics + onnx
RUN pip install --no-cache-dir \
    --extra-index-url https://download.pytorch.org/whl/cpu \
    torch torchvision \
    ultralytics==8.4.90 \
    onnx \
    onnxslim

COPY best.pt export_onnx.py ./
RUN python export_onnx.py

# =====================================================================
# Stage 2: Runtime image เบามาก (ไม่มี PyTorch / OpenCV — กิน RAM ~200MB)
# =====================================================================
FROM python:3.11-slim-bookworm AS runtime

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MODEL_PATH=/app/best.onnx \
    META_PATH=/app/model_meta.json \
    IMG_SIZE=800 \
    CONF_THRESHOLD=0.35 \
    ORT_THREADS=1 \
    OMP_NUM_THREADS=1

COPY requirements.onnx.txt ./
RUN pip install --no-cache-dir -r requirements.onnx.txt

COPY --from=exporter /build/best.onnx /app/best.onnx
COPY --from=exporter /build/model_meta.json /app/model_meta.json
COPY main.py upload_limits.py ./

# ทดสอบโหลดโมเดล ONNX ตั้งแต่ตอน build ให้ชัวร์ว่าไม่มี error
RUN python -c "import main; print('Health check OK:', main.health())"

EXPOSE 8000

CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}"]
