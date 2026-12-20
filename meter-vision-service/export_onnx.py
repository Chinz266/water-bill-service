"""
สคริปต์แปลง best.pt -> best.onnx และบันทึก metadata (model_meta.json)
ใช้ใน Docker build Stage 1 เพื่อตัด PyTorch/Ultralytics ออกจาก runtime image
"""

import json
import os
from pathlib import Path
from ultralytics import YOLO

IMG_SIZE = int(os.getenv("IMG_SIZE", "800"))
MODEL_PT = os.getenv("MODEL_PT", "best.pt")

print(f"Loading {MODEL_PT} ...")
model = YOLO(MODEL_PT)

names = {int(k): str(v) for k, v in model.names.items()}
Path("model_meta.json").write_text(
    json.dumps({"names": names, "imgsz": IMG_SIZE}, ensure_ascii=False, indent=2),
    encoding="utf-8",
)
print(f"Saved model_meta.json with {len(names)} classes: {names}")

print(f"Exporting {MODEL_PT} to ONNX (imgsz={IMG_SIZE}) ...")
try:
    exported_path = model.export(format="onnx", imgsz=IMG_SIZE, simplify=True)
except Exception as err:
    print(f"simplify=True failed ({err}); retrying with simplify=False ...")
    exported_path = model.export(format="onnx", imgsz=IMG_SIZE, simplify=False)
print(f"Exported ONNX to: {exported_path}")
