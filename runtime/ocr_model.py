"""CPU inference for tightly cropped task lines. Images are never persisted."""

import base64
import io
import math
import os
import threading

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps


def create_recognizer(model_path):
    """Load one model session; serialize inference across concurrent local requests."""
    options = ort.SessionOptions()
    options.intra_op_num_threads = min(4, os.cpu_count() or 2)
    options.inter_op_num_threads = 1
    options.enable_mem_pattern = False
    try:
        session = ort.InferenceSession(str(model_path), sess_options=options, providers=["CPUExecutionProvider"])
        characters = [""] + session.get_modelmeta().custom_metadata_map["character"].split("\n") + [" "]
    except Exception as error:
        raise RuntimeError("Incompatible ONNX model; use the documented PP-OCRv6 model") from error
    input_name = session.get_inputs()[0].name
    guard = threading.Lock()

    def recognize(png):
        if len(png) > 200_000:
            raise ValueError("line too large")
        data = base64.b64decode(png, validate=True)
        if len(data) > 150_000:
            raise ValueError("line too large")
        with Image.open(io.BytesIO(data), formats=["PNG"]) as original:
            width, height = original.size
            if not (4 <= width <= 1200 and 4 <= height <= 100):
                raise ValueError("bad dimensions")
            image = original.convert("RGB")
            # Sample the padding color from this line, not adjacent rows.
            image = ImageOps.expand(image, border=(2, 2, 2, 2), fill=image.getpixel((width - 1, 0)))
            width = max(8, min(960, math.ceil(image.width * 48 / image.height)))
            bgr = np.asarray(image.resize((width, 48), Image.Resampling.BICUBIC), dtype=np.float32)[:, :, ::-1]
        tensor = np.zeros((1, 3, 48, max(320, (width + 7) // 8 * 8)), np.float32)
        tensor[0, :, :, :width] = (bgr / 127.5 - 1).transpose(2, 0, 1)
        with guard:
            try:
                probabilities = session.run(None, {input_name: tensor})[0][0]
            except Exception as error:
                raise RuntimeError("Local inference failed") from error
        if probabilities.shape[-1] != len(characters):
            raise RuntimeError("Model/charset mismatch")
        ids = probabilities.argmax(axis=1)
        keep = (ids != 0) & np.r_[True, ids[1:] != ids[:-1]]
        sequence = ids[keep]
        scores = probabilities[keep, sequence]
        return {"text": "".join(characters[i] for i in sequence),
                "confidence": round(float(scores.mean()), 3) if len(sequence) else 0}

    return recognize
