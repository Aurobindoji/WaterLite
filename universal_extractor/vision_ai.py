"""
Optional Heavy Offline Vision AI Engine for WaterLite Universal v4.6.
Integrates TWO optional user-downloaded local AI components stored in
`%LOCALAPPDATA%/WaterLite/vision_pack/` (zero bloat in the base installer!):
  1. PP-OCRv4 Server High-Accuracy ONNX (`ch_PP-OCRv4_det_server_infer.onnx` + `ch_PP-OCRv4_rec_server_infer.onnx`)
     — runs directly on WaterLite's already-bundled `onnxruntime` for dense sheet-wide OCR on scans.
  2. Qwen2.5-VL-3B-Instruct GGUF (`Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf` + `mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf`)
     via portable local `llama-server.exe` (127.0.0.1 ephemeral port, pure C++, zero GPU/Python setup)
     — reads rotated/degraded title blocks, exact drawing scale (1:xxxx), color-to-diameter legends,
       OHT/ESR tanks, and low-confidence junction/GL/pipe crops with true multimodal comprehension.
"""
import base64
import io
import json
import os
import re
import socket
import subprocess
import time
import urllib.request

from PIL import Image

PACK_FILES = {
    "ocr_det": "ch_PP-OCRv4_det_server_infer.onnx",
    "ocr_rec": "ch_PP-OCRv4_rec_server_infer.onnx",
    "vlm_model": "Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf",
    "vlm_mmproj": "mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf",
    "llama_server": os.path.join("llama", "llama-server.exe"),
}


def default_vision_pack_dir():
    env_dir = os.environ.get("WATERLITE_VISION_PACK_DIR", "").strip()
    if env_dir:
        return env_dir
    local_app = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
    return os.path.join(local_app, "WaterLite", "vision_pack")


def inspect_vision_pack(pack_dir=None):
    """Inspect whether the optional Heavy Vision AI Pack is installed locally."""
    pdir = pack_dir or default_vision_pack_dir()
    paths = {k: os.path.join(pdir, rel) for k, rel in PACK_FILES.items()}
    exists = {k: os.path.isfile(p) and os.path.getsize(p) > 1024 for k, p in paths.items()}
    ocr_server_ready = bool(exists["ocr_det"] and exists["ocr_rec"])
    vlm_ready = bool(exists["vlm_model"] and exists["vlm_mmproj"] and exists["llama_server"])
    total_bytes = 0
    if os.path.isdir(pdir):
        for root_d, _, files in os.walk(pdir):
            for fn in files:
                try:
                    total_bytes += os.path.getsize(os.path.join(root_d, fn))
                except OSError:
                    pass
    return {
        "dir": pdir,
        "installed": bool(ocr_server_ready and vlm_ready),
        "ocrServerReady": ocr_server_ready,
        "vlmReady": vlm_ready,
        "totalBytes": total_bytes,
        "totalMb": round(total_bytes / (1024 * 1024), 1),
        "files": exists,
        "paths": paths,
    }


def _create_server_ocr_engine(pack_info):
    """Instantiate RapidOCR with the heavier PP-OCRv4 Server ONNX models."""
    if not pack_info or not pack_info.get("ocrServerReady"):
        return None
    try:
        from rapidocr_onnxruntime import RapidOCR
        return RapidOCR(
            det_model_path=pack_info["paths"]["ocr_det"],
            rec_model_path=pack_info["paths"]["ocr_rec"],
            det_limit_side_len=1920,
            det_thresh=0.22,
            det_box_thresh=0.35,
            rec_score_thresh=0.35,
        )
    except Exception:
        return None


def _pick_free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _pil_to_jpeg_data_url(pil_img, max_side=1120, quality=88):
    im = pil_img.convert("RGB")
    w, h = im.size
    if max(w, h) > max_side:
        sc = max_side / float(max(w, h))
        im = im.resize((max(32, int(w * sc)), max(32, int(h * sc))), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=quality)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def _parse_json_object(raw_text):
    if not raw_text:
        return None
    txt = str(raw_text).strip()
    # Strip markdown code fences if model wrapped JSON
    m = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", txt, re.S | re.I)
    if m:
        txt = m.group(1)
    else:
        i0 = txt.find("{")
        i1 = txt.rfind("}")
        if i0 >= 0 and i1 > i0:
            txt = txt[i0 : i1 + 1]
    try:
        obj = json.loads(txt)
        return obj if isinstance(obj, dict) else None
    except Exception:
        return None


class LocalQwenVLSession:
    """
    Managed local `llama-server.exe` session for Qwen2.5-VL-3B-Instruct (127.0.0.1 only).
    Always shuts down cleanly via context manager (`with LocalQwenVLSession(...) as vlm:`).
    """

    def __init__(self, pack_info, startup_timeout_s=90.0):
        self.pack_info = pack_info
        self.startup_timeout_s = startup_timeout_s
        self.proc = None
        self.port = None
        self.base_url = None
        self.ready = False
        self.error = None

    def __enter__(self):
        if not self.pack_info or not self.pack_info.get("vlmReady"):
            self.error = "Qwen2.5-VL Vision Pack files not installed."
            return self
        exe = self.pack_info["paths"]["llama_server"]
        model = self.pack_info["paths"]["vlm_model"]
        mmproj = self.pack_info["paths"]["vlm_mmproj"]
        self.port = _pick_free_port()
        self.base_url = f"http://127.0.0.1:{self.port}"
        threads = max(2, min(8, (os.cpu_count() or 4) // 2))
        cmd = [
            exe,
            "-m", model,
            "--mmproj", mmproj,
            "--host", "127.0.0.1",
            "--port", str(self.port),
            "-c", "4096",
            "-t", str(threads),
            "--parallel", "1",
        ]
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            self.proc = subprocess.Popen(
                cmd,
                cwd=os.path.dirname(exe),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=creationflags,
            )
        except Exception as e:
            self.error = f"Failed to launch llama-server: {e}"
            return self

        deadline = time.time() + self.startup_timeout_s
        while time.time() < deadline:
            if self.proc.poll() is not None:
                self.error = f"llama-server exited early (code {self.proc.returncode})"
                return self
            try:
                req = urllib.request.Request(f"{self.base_url}/health")
                with urllib.request.urlopen(req, timeout=2.0) as resp:
                    if resp.status == 200:
                        body = resp.read().decode("utf-8", errors="ignore")
                        if '"ok"' in body or "ok" in body.lower():
                            self.ready = True
                            return self
            except Exception:
                pass
            time.sleep(0.5)

        self.error = "Timed out waiting for local Qwen2.5-VL server startup."
        self.close()
        return self

    def ask_json(self, pil_img, prompt, max_tokens=512, timeout_s=120.0):
        if not self.ready or not self.base_url:
            return None
        data_url = _pil_to_jpeg_data_url(pil_img, max_side=1024, quality=88)
        payload = {
            "model": "qwen2.5-vl-3b",
            "temperature": 0.0,
            "max_tokens": int(max_tokens),
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt},
                        {"type": "image_url", "image_url": {"url": data_url}},
                    ],
                }
            ],
        }
        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            f"{self.base_url}/v1/chat/completions",
            data=data,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout_s) as resp:
                raw = json.loads(resp.read().decode("utf-8", errors="ignore"))
            content = raw["choices"][0]["message"]["content"]
            return _parse_json_object(content)
        except Exception:
            return None

    def close(self):
        if self.proc is not None:
            try:
                self.proc.terminate()
                self.proc.wait(timeout=4.0)
            except Exception:
                try:
                    self.proc.kill()
                except Exception:
                    pass
            self.proc = None
        self.ready = False

    def __exit__(self, exc_type, exc_val, exc_tb):
        self.close()
        return False


def analyze_title_and_legend_vlm(vlm_session, title_img):
    """Use Qwen2.5-VL-3B to read drawing title, scale (1:xxxx), orientation, domain & color-diameter legend."""
    prompt = (
        "Inspect this cropped Title Block / Legend from a municipal water supply or sewer engineering drawing. "
        "Read ONLY text actually visible in the image. Never invent or guess values. "
        "Return ONLY valid JSON matching this exact schema:\n"
        "{\n"
        '  "title": null,\n'
        '  "domain": "water",\n'
        '  "scale_denom": null,\n'
        '  "upside_down": false,\n'
        '  "color_legend": {}\n'
        "}\n"
        "Rules:\n"
        "- title: exact short project title string read from image, or null if unreadable.\n"
        "- domain: \"sewer\" if sewerage/manhole/drainage drawing, else \"water\".\n"
        "- scale_denom: integer denominator ONLY if an explicit scale like 1:1000 or 1:2000 is printed, else null.\n"
        "- upside_down: true if the printed text in this crop is upside-down (180 degrees rotated), else false.\n"
        "- color_legend: JSON map of color name to integer diameter in mm ONLY if an explicit pipe color-vs-diameter legend table is visible in this image; otherwise return {}."
    )
    return vlm_session.ask_json(title_img, prompt, max_tokens=360, timeout_s=90.0)


def analyze_network_crop_vlm(vlm_session, crop_img, domain="water"):
    """Use Qwen2.5-VL-3B to recover readable junction IDs, GLs, diameters, lengths & OHT/ESR tanks from a scan crop."""
    prompt = (
        f"Inspect this cropped section of a scanned {domain} supply/sewer engineering network map. "
        "Transcribe ONLY clearly legible labels actually printed in this crop. Do NOT invent or guess any values. "
        "Return ONLY valid JSON matching this exact schema (leave arrays empty [] when nothing is clearly readable):\n"
        "{\n"
        '  "oht_tanks": [],\n'
        '  "zones": [],\n'
        '  "junctions": [],\n'
        '  "pipes": [],\n'
        '  "text_readable": false\n'
        "}\n"
        "Item formats when visible: oht_tanks=[\"string\"], zones=[\"string\"], "
        "junctions=[{\"label\":\"string\",\"gl\":number}], pipes=[{\"label\":\"string\",\"dia_mm\":integer,\"length_m\":number,\"material\":\"string\"}]."
    )
    return vlm_session.ask_json(crop_img, prompt, max_tokens=512, timeout_s=110.0)
