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
import atexit
import base64
import io
import json
import math
import os
import re
import secrets
import socket
import subprocess
import time
import urllib.request

from PIL import Image

Image.MAX_IMAGE_PIXELS = 150_000_000
_NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


PACK_BASE_FILES = {
    "ocr_det": "ch_PP-OCRv4_det_server_infer.onnx",
    "ocr_rec": "ch_PP-OCRv4_rec_server_infer.onnx",
    "llama_server": os.path.join("llama", "llama-server.exe"),
}

# Ordered catalog of supported local Qwen VL tiers (all run on bundled llama.cpp b13435)
VISION_MODEL_CATALOG = [
    {
        "id": "qwen3-4b",
        "label": "Qwen3-VL-4B-Instruct",
        "model": "Qwen3VL-4B-Instruct-Q4_K_M.gguf",
        "mmproj": "mmproj-Qwen3VL-4B-Instruct-F16.gguf",
        "is_qwen3": True,
    },
    {
        "id": "qwen3-8b",
        "label": "Qwen3-VL-8B-Instruct",
        "model": "Qwen3VL-8B-Instruct-Q4_K_M.gguf",
        "mmproj": "mmproj-Qwen3VL-8B-Instruct-Q8_0.gguf",
        "is_qwen3": True,
    },
    {
        "id": "qwen25-3b",
        "label": "Qwen2.5-VL-3B-Instruct",
        "model": "Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf",
        "mmproj": "mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf",
        "is_qwen3": False,
    },
]
_MODEL_BY_ID = {m["id"]: m for m in VISION_MODEL_CATALOG}


def default_vision_pack_dir():
    env_dir = os.environ.get("WATERLITE_VISION_PACK_DIR", "").strip()
    if env_dir:
        return os.path.abspath(env_dir)
    local_app = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
    return os.path.abspath(os.path.join(local_app, "WaterLite", "vision_pack"))


def _file_valid(path, min_bytes=1024):
    return os.path.isfile(path) and os.path.getsize(path) >= min_bytes


def inspect_vision_pack(pack_dir=None):
    """Inspect whether the optional Heavy Vision AI Pack (Qwen3-VL-4B / 8B / Qwen2.5-VL-3B) is installed locally."""
    pdir = os.path.abspath(pack_dir) if pack_dir else default_vision_pack_dir()
    base_paths = {k: os.path.join(pdir, rel) for k, rel in PACK_BASE_FILES.items()}
    ocr_server_ready = _file_valid(base_paths["ocr_det"], 10_000_000) and _file_valid(base_paths["ocr_rec"], 10_000_000)
    llama_ok = _file_valid(base_paths["llama_server"], 4096) and (
        _file_valid(os.path.join(pdir, "llama", "llama.dll"), 100_000)
        or _file_valid(os.path.join(pdir, "llama", "llama-server-impl.dll"), 100_000)
    )

    installed_models = []
    for m in VISION_MODEL_CATALOG:
        mp = os.path.join(pdir, m["model"])
        mm = os.path.join(pdir, m["mmproj"])
        if llama_ok and _file_valid(mp, 500_000_000) and _file_valid(mm, 200_000_000):
            installed_models.append(m["id"])

    # Honor explicit active_model.txt selection if installed; else pick strongest installed tier
    active_spec = None
    act_file = os.path.join(pdir, "active_model.txt")
    if os.path.isfile(act_file):
        try:
            pref_id = open(act_file, "r", encoding="utf-8").read().strip().lower()
            if pref_id in installed_models:
                active_spec = _MODEL_BY_ID[pref_id]
        except Exception:
            pass
    if active_spec is None:
        for pref_id in ("qwen3-8b", "qwen3-4b", "qwen25-3b"):
            if pref_id in installed_models:
                active_spec = _MODEL_BY_ID[pref_id]
                break

    paths = dict(base_paths)
    if active_spec is not None:
        paths["vlm_model"] = os.path.join(pdir, active_spec["model"])
        paths["vlm_mmproj"] = os.path.join(pdir, active_spec["mmproj"])
    else:
        default_spec = _MODEL_BY_ID["qwen3-4b"]
        paths["vlm_model"] = os.path.join(pdir, default_spec["model"])
        paths["vlm_mmproj"] = os.path.join(pdir, default_spec["mmproj"])

    vlm_ready = active_spec is not None
    exists = {k: _file_valid(p, 1024) for k, p in paths.items()}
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
        "activeModel": active_spec["id"] if active_spec else None,
        "activeModelLabel": active_spec["label"] if active_spec else None,
        "installedModels": installed_models,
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
            det_limit_side_len=960,
            det_thresh=0.25,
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
        self.model_id = (pack_info or {}).get("activeModel") or "qwen3-4b"
        self.model_label = (pack_info or {}).get("activeModelLabel") or "Qwen3-VL-4B-Instruct"
        self.api_key = secrets.token_hex(24)
        self.last_transport_error = False
        self.ready = False
        self.error = None

    def __enter__(self):
        if not self.pack_info or not self.pack_info.get("vlmReady"):
            self.error = "Qwen Vision Pack files not installed."
            return self
        exe = os.path.abspath(self.pack_info["paths"]["llama_server"])
        model = os.path.abspath(self.pack_info["paths"]["vlm_model"])
        mmproj = os.path.abspath(self.pack_info["paths"]["vlm_mmproj"])
        self.port = _pick_free_port()
        self.base_url = f"http://127.0.0.1:{self.port}"
        threads = max(2, min(8, (os.cpu_count() or 4) // 2))
        cmd = [
            exe,
            "-m", model,
            "--mmproj", mmproj,
            "--jinja",
            "--host", "127.0.0.1",
            "--port", str(self.port),
            "--api-key", self.api_key,
            "--no-webui",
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
            atexit.register(self.close)
        except Exception as e:
            self.error = f"Failed to launch llama-server: {e}"
            return self

        deadline = time.time() + self.startup_timeout_s
        while time.time() < deadline:
            if self.proc.poll() is not None:
                self.error = f"llama-server exited early (code {self.proc.returncode})"
                return self
            try:
                req = urllib.request.Request(
                    f"{self.base_url}/health",
                    headers={"Authorization": f"Bearer {self.api_key}"},
                )
                with _NO_PROXY_OPENER.open(req, timeout=2.0) as resp:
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

    def ask_json(self, pil_img, prompt, max_tokens=512, timeout_s=120.0, max_side=768):
        self.last_transport_error = False
        if not self.ready or not self.base_url:
            self.last_transport_error = True
            return None
        data_url = _pil_to_jpeg_data_url(pil_img, max_side=max_side, quality=86)
        payload = {
            "model": self.model_id,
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
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self.api_key}",
            },
            method="POST",
        )
        try:
            with _NO_PROXY_OPENER.open(req, timeout=timeout_s) as resp:
                raw = json.loads(resp.read().decode("utf-8", errors="ignore"))
            content = raw["choices"][0]["message"]["content"]
            return _parse_json_object(content)
        except Exception:
            self.last_transport_error = True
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
    """
    Read drawing title, scale (1:xxxx), orientation, domain & color-diameter legend from the title block.
    The scale and the legend diameters are kept only when the text copied from the drawing contains them.
    """
    prompt = (
        "This image is the title block / legend of a water supply or sewer engineering drawing. "
        "Report only what is printed in the image. If something is not printed or not readable, leave it null: null is a correct answer, a guess is not.\n"
        "Return ONLY valid JSON in this form:\n"
        "{\n"
        '  "title": null,\n'
        '  "domain": null,\n'
        '  "scale_text": null,\n'
        '  "scale_denom": null,\n'
        '  "upside_down": false,\n'
        '  "legend_text": null,\n'
        '  "color_legend": {}\n'
        "}\n"
        "- title: the project title exactly as printed.\n"
        "- domain: \"sewer\" for a sewerage/manhole/drainage drawing, \"water\" for a water supply drawing.\n"
        "- scale_text: the printed scale, copied character by character.\n"
        "- scale_denom: the number after \"1:\" in scale_text, as an integer.\n"
        "- upside_down: true if the printed text in this image is upside-down.\n"
        "- legend_text: the rows of a pipe color / diameter legend table, copied exactly as printed.\n"
        "- color_legend: color name -> diameter in mm, only for rows copied into legend_text."
    )
    ans = vlm_session.ask_json(title_img, prompt, max_tokens=480, timeout_s=120.0, max_side=1440)
    if not isinstance(ans, dict):
        return None
    ans = dict(ans)
    if not _verify_scale_in_evidence(ans.get("scale_text"), ans.get("scale_denom")):
        ans["scale_denom"] = None
    legend = ans.get("color_legend")
    ans["color_legend"] = {
        color: dia for color, dia in legend.items() if _number_in_text(dia, ans.get("legend_text"))
    } if isinstance(legend, dict) else {}
    return ans


def analyze_network_crop_vlm(vlm_session, crop_img, domain="water"):
    """
    Read labels from a scan crop. The model only copies printed text and says where it is; the values are parsed
    from that text here. Positions are fractions of the crop (0..1 from its top-left corner):
      {"gls": [(gl, fx, fy)], "tanks": [(name, fx, fy)], "dias": [mm]}
    """
    safe_dom = "sewer" if domain == "sewer" else "water supply"
    w, h = crop_img.size
    shrink = min(1.0, 576.0 / max(w, h, 1))
    im = crop_img.resize((max(32, int(w * shrink)), max(32, int(h * shrink))), Image.LANCZOS) if shrink < 1.0 else crop_img
    # Qwen3-VL gives points on a 0-1000 grid, Qwen2.5-VL in pixels of the image it was sent
    on_grid = _MODEL_BY_ID.get(getattr(vlm_session, "model_id", None), {}).get("is_qwen3", True)
    span_x, span_y = (1000.0, 1000.0) if on_grid else (float(im.width), float(im.height))
    where = "on a 0-1000 grid" if on_grid else f"in pixels of this {im.width}x{im.height} image"
    prompt = (
        f"This image is one part of a scanned {safe_dom} network map. Copy the printed labels you can read clearly. "
        "Copy each label character by character and skip any label with a character you cannot read: a skipped label is fine, a guessed one is not.\n"
        "Return ONLY valid JSON in this form, with empty lists when nothing is readable:\n"
        '{"junctions": [], "tanks": [], "pipes": []}\n'
        "Every list item is {\"text\": \"...\", \"point_2d\": [x, y]}, where point_2d is the center of that text "
        f"{where}, x from the left edge and y from the top edge.\n"
        "- junctions: a junction or manhole ID together with the ground level printed beside or below it (at most 15).\n"
        "- tanks: the name of an overhead tank or reservoir (at most 3).\n"
        "- pipes: a pipe size label, with its material or unit as printed (at most 6)."
    )
    ans = vlm_session.ask_json(im, prompt, max_tokens=720, timeout_s=180.0, max_side=576)
    found = {"gls": [], "tanks": [], "dias": []}
    if not isinstance(ans, dict):
        return found

    items = [(kind, it) for kind in ("junctions", "tanks", "pipes") if isinstance(ans.get(kind), list)
             for it in ans[kind] if isinstance(it, dict) and isinstance(it.get("text"), str)]
    points = [_point_fraction(it.get("point_2d"), span_x, span_y) for _, it in items]
    for (kind, it), pt in zip(items, points):
        text = it["text"]
        if kind == "pipes":
            dias = _dia_numbers(text)
            if len(dias) == 1:
                found["dias"].append(dias[0])
            continue
        # A label without a place of its own cannot be tied to a junction
        if pt is None or points.count(pt) > 1:
            continue
        if kind == "junctions":
            gl = _gl_from_scan_label(text)
            if gl is not None:
                found["gls"].append((gl, pt[0], pt[1]))
        elif _TANK_NAME_RE.search(text):
            found["tanks"].append((text, pt[0], pt[1]))
    return found


_STANDARD_PIPE_DIAS = {
    63, 75, 80, 90, 100, 110, 125, 140, 150, 160, 180, 200, 225, 250, 280,
    300, 315, 350, 355, 400, 450, 500, 560, 600, 630, 700, 750, 800, 900,
    1000, 1100, 1200, 1400, 1500, 1600, 1800, 2000,
}
_VALID_MATERIALS = {"HDPE", "DI", "PVC", "UPVC", "CI", "GI", "MS", "RCC", "SW", "AC", "PSC"}


def _normalize_material(raw_mat):
    if not raw_mat:
        return ""
    s = str(raw_mat).strip().upper()
    if s in ("HD", "HDPE", "PE", "PE100", "PE80"):
        return "HDPE"
    if s in ("DI", "DI-K7", "DI-K9", "DI K7", "DI K9", "DUCTILE"):
        return "DI"
    if s in ("PVC", "UPVC", "U-PVC"):
        return "PVC"
    for k in _VALID_MATERIALS:
        if s == k or s.startswith(k + " ") or s.startswith(k + "-"):
            return k
    return ""


def _hazen_c_for_mat(mat):
    m = (mat or "").upper()
    if m in ("HDPE", "PVC", "UPVC"):
        return 145
    if m == "DI":
        return 140
    if m in ("MS", "RCC", "PSC"):
        return 130
    if m in ("CI", "GI"):
        return 110
    return 140


# =============================================================================
# EVIDENCE CHECKS: a value is used only when the text the model copied from the drawing contains it
# =============================================================================

_GL_TAG_RE = re.compile(r"\b[FN]?(?:GL|RL|EL)\s*[-:=.]*\s*(\d{1,4}(?:\.\d{1,4})?)(?!\d|\.\d)", re.I)
_IL_TAG_RE = re.compile(r"\b(?:I\.?L|INV(?:ERT)?)\.?\s*[-:=.]*\s*(\d{1,4}(?:\.\d{1,4})?)(?!\d|\.\d)", re.I)
_LEN_TAG_RE = re.compile(r"\bL\s*[-:=]*\s*(\d+(?:\.\d+)?)|(?<![\d.])(\d+(?:\.\d+)?)\s*M\b", re.I)
_ID_LEN_DIA_RE = re.compile(
    r"\b(?:J|JN|MH|N|T|OHT|ESR|P|CO|L|HD|HDPE|DI|CI|GI|PVC|UPVC|RCC|MS|DIA|DN)\s*[-:=]?\s*\d+(?:\.\d+)?\s*M?\b"
    r"|[ØΦ⌀]\s*\d+|\b\d+(?:\.\d+)?\s*MM\b",
    re.I,
)
_BARE_NUMBER_RE = re.compile(r"(?<![A-Za-z0-9.])(\d{1,4}(?:\.\d{1,4})?)(?![A-Za-z0-9.])")
_NODE_ID_RE = re.compile(r"\b(?:J|JN|MH|N)\s*[-_]?\s*\d{1,5}\b", re.I)
_TANK_NAME_RE = re.compile(r"\b(?:OHT|ESR|OHSR|GSR|UGR|CWR|TANK|RESERVOIR)(?![A-Za-z])|^\s*T\s*[-_]?\s*\d{1,3}\s*$", re.I)
_PIPE_TAG = r"(?:[ØΦ⌀]|(?<![A-Za-z])(?:DIA|DN|NB|OD|HDPE|HD|UPVC|PVC|RCC|PSC|DI|CI|GI|MS|AC|SW))"


def _gl_numbers(text):
    """Numbers in `text` that can be a ground level: those marked GL/RL, else those not marked as anything else."""
    if not isinstance(text, str):
        return []
    tagged = _GL_TAG_RE.findall(text)
    if not tagged:
        tagged = _BARE_NUMBER_RE.findall(_ID_LEN_DIA_RE.sub(" ", _IL_TAG_RE.sub(" ", text)))
    return [float(v) for v in tagged]


def _verify_gl_in_evidence(evidence_text, gl_val):
    """True when the GL is printed in the copied text as a level (not as an ID, IL, pipe length or diameter)."""
    return any(abs(v - float(gl_val)) <= 0.01 for v in _gl_numbers(evidence_text))


def _verify_il_in_evidence(evidence_text, il_val):
    """True when the copied text marks this number as the invert level."""
    if not isinstance(evidence_text, str):
        return False
    return any(abs(float(v) - float(il_val)) <= 0.01 for v in _IL_TAG_RE.findall(evidence_text))


def _verify_len_in_evidence(evidence_text, len_val):
    """True when the copied text marks this number as a length (L:50 or 50M)."""
    if not isinstance(evidence_text, str):
        return False
    return any(abs(float(a or b) - float(len_val)) <= 0.01 for a, b in _LEN_TAG_RE.findall(evidence_text))


def _dia_numbers(text):
    """Diameters in `text`: numbers in mm, else those after a size/material mark (HD-110, Ø150), else those before one (110 DI)."""
    if not isinstance(text, str):
        return []
    cleaned = re.sub(r"\b(?:P|J|JN|MH|CO)\s*[-:=]?\s*\d+\b", " ", text, flags=re.I)
    cleaned = re.sub(r"\bL\s*[:=]?\s*\d+(?:\.\d+)?\s*M?\b", " ", cleaned, flags=re.I)
    # PE100, K9 and PN10 are the pipe's grade, class and pressure rating
    cleaned = re.sub(r"\bPE[\s-]?(?:63|80|100)\b|\bK[\s-]?[79]\b|\bPN[\s-]?\d+(?:\.\d+)?\b", " ", cleaned, flags=re.I)
    for pattern in (
        r"(?<![\d.])(\d{2,4})\s*MM\b",
        _PIPE_TAG + r"[\s:=.()\-]*(\d{2,4})(?!\d|\.\d|\s*M\b)",
        r"(?<![\d.])(\d{2,4})\s*-?\s*" + _PIPE_TAG,
    ):
        hits = re.findall(pattern, cleaned, flags=re.I)
        if hits:
            return sorted({int(v) for v in hits})
    return []


def _verify_dia_in_evidence(evidence_text, dia_val):
    """True when the diameter is printed in the copied text as a pipe size (not as a pipe ID or length)."""
    return int(dia_val) in _dia_numbers(evidence_text)


def _number_in_text(value, text):
    if isinstance(value, bool) or not isinstance(text, str):
        return False
    try:
        return re.search(rf"(?<![\d.]){int(value)}(?!\d|\.\d)", text) is not None
    except (TypeError, ValueError):
        return False


def _verify_scale_in_evidence(scale_text, denom):
    """True when the copied scale text reads 1:denom."""
    if not isinstance(scale_text, str) or isinstance(denom, bool) or not isinstance(denom, (int, float)):
        return False
    m = re.search(r"(?<!\d)1\s*[:/]\s*(\d[\d,]*)", scale_text)
    return bool(m) and int(m.group(1).replace(",", "")) == int(denom)


def _label_in_text(label, text):
    """True when `text` carries this label as a word of its own (J-15 is not in "J-157"; spaces and dashes may differ)."""
    parts = re.findall(r"[^\W\d_]+|\d+", str(label or ""))
    if not parts or not isinstance(text, str):
        return False
    return re.search(r"(?<!\w)(?<!\d\.)" + r"[\W_]*".join(parts) + r"(?!\w|\.\d)", text, re.I) is not None


def _evidence_is_for(evidence_text, item, visible_items):
    """
    True when the copied text belongs to `item`: it carries the item's own name if one is printed on the drawing,
    and no name of another item in the same crop. This is what stops a neighbour's value from being used.
    """
    own = str(item.get("label") or "")
    if item.get("labelSource") != "auto":
        # A pipe split at a junction is P-89a / P-89b here but P-89 on the drawing
        if not (_label_in_text(own, evidence_text) or _label_in_text(re.sub(r"(?<=\d)[a-d]$", "", own), evidence_text)):
            return False
    elif not isinstance(evidence_text, str) or not evidence_text.strip():
        return False
    others = {str(o.get("label") or "") for o in visible_items if o is not item and o.get("labelSource") != "auto"}
    return not any(_label_in_text(o, evidence_text) for o in others - {own})


def _is_neighbours_gl(gl_val, node, visible_nodes):
    """True when another junction in the crop already has this very GL. Whole numbers and one decimal do repeat, so they pass."""
    if abs(gl_val * 10 - round(gl_val * 10)) < 1e-6:
        return False
    return any(o is not node and o.get("_rawGl") is not None and abs(float(o["_rawGl"]) - gl_val) < 5e-4 for o in visible_nodes)


def _gl_from_scan_label(text):
    """The one ground level in a label copied from a scan. A bare whole number counts only beside a junction ID."""
    levels = _gl_numbers(text)
    if len(levels) != 1 or not (5.0 <= levels[0] <= 2500.0):
        return None
    if _GL_TAG_RE.search(text) or _NODE_ID_RE.search(text) or re.search(r"\d\.\d", text):
        return levels[0]
    return None


def _point_fraction(point, span_x, span_y):
    """A model's [x, y] as fractions of the image, or None when it is missing or outside the image."""
    if not isinstance(point, (list, tuple)) or len(point) != 2:
        return None
    if any(isinstance(v, bool) or not isinstance(v, (int, float)) for v in point):
        return None
    fx, fy = point[0] / span_x, point[1] / span_y
    return (fx, fy) if 0.0 <= fx <= 1.0 and 0.0 <= fy <= 1.0 else None


# The prompts below never state the item's name or the levels expected on the sheet: a model that is told the answer
# repeats it. The name is compared with the copied text afterwards (`_evidence_is_for`).

def analyze_missing_node_crop_vlm(vlm_session, crop_img, domain="water"):
    """Ask local Qwen-VL for the ID and GL printed beside the red-ringed junction, with the text it copied them from."""
    safe_dom = "sewer" if domain == "sewer" else "water supply"
    prompt = (
        f"This image is a small part of a {safe_dom} network drawing. A RED ring with a crosshair marks one junction. "
        "Other junctions may also be visible; their text does not count.\n"
        "1. Into evidence_text, copy character by character the text printed for the RED-ringed junction: its ID and every number beside or below it. "
        "If no text is printed for it, use \"\".\n"
        "2. Fill the other fields only from evidence_text:\n"
        "- label: the junction ID.\n"
        "- gl: the ground level, a number printed alone or after GL or RL. Numbers after L, HD, DI, IL or in a pipe ID are not ground levels.\n"
        "- il: the invert level, only if it is marked IL or INV.\n"
        "Use null for anything that is not printed, not fully readable, or may belong to another junction. "
        "Null is a correct answer; a guess is not.\n"
        "Return ONLY valid JSON in this form:\n"
        '{"evidence_text": "", "label": null, "gl": null, "il": null}'
    )
    return vlm_session.ask_json(crop_img, prompt, max_tokens=200, timeout_s=60.0)


def analyze_missing_pipe_crop_vlm(vlm_session, crop_img, domain="water"):
    """Ask local Qwen-VL for the size, material & length printed along the magenta pipe, with the text it copied them from."""
    safe_dom = "sewer" if domain == "sewer" else "water supply"
    prompt = (
        f"This image is a small part of a {safe_dom} network drawing. A MAGENTA highlight marks one pipe. "
        "Other pipes may cross it or run beside it; their text does not count.\n"
        "1. Into evidence_text, copy character by character the text printed along the MAGENTA pipe: its ID, length and size label. "
        "If no text is printed along it, use \"\".\n"
        "2. Fill the other fields only from evidence_text:\n"
        "- dia_mm: the diameter in mm, the number printed with a material (HDPE, HD, DI, PVC, RCC, CI, GI), with a diameter sign or with mm. "
        "The number in the pipe ID and the length are not diameters.\n"
        "- material: the material printed with that diameter.\n"
        "- length_m: the length, a number printed after L or before M.\n"
        "Use null for anything that is not printed, not fully readable, or may belong to another pipe. "
        "Null is a correct answer; a guess is not.\n"
        "Return ONLY valid JSON in this form:\n"
        '{"evidence_text": "", "dia_mm": null, "material": null, "length_m": null}'
    )
    return vlm_session.ask_json(crop_img, prompt, max_tokens=200, timeout_s=60.0)


def _select_balanced_recovery_tasks(missing_nodes, missing_pipes, cap):
    """
    Build a balanced, proportionally interleaved recovery batch of `(kind, item)` tuples.
    Guarantees missing Dia pipes are NEVER starved behind long lists of missing GL nodes,
    and interleaves both types so even early user cancellation recovers both GL and Dia!
    """
    cap = max(1, int(cap or 60))
    n_cnt, p_cnt = len(missing_nodes), len(missing_pipes)
    if n_cnt + p_cnt <= cap:
        sel_nodes, sel_pipes = list(missing_nodes), list(missing_pipes)
    elif n_cnt == 0:
        sel_nodes, sel_pipes = [], list(missing_pipes[:cap])
    elif p_cnt == 0:
        sel_nodes, sel_pipes = list(missing_nodes[:cap]), []
    else:
        min_pipe_share = min(p_cnt, max(1, cap // 3))
        prop_pipe_share = int(round(cap * p_cnt / float(n_cnt + p_cnt)))
        pipe_quota = min(p_cnt, max(min_pipe_share, prop_pipe_share))
        node_quota = min(n_cnt, cap - pipe_quota)
        rem = cap - (node_quota + pipe_quota)
        if rem > 0 and p_cnt > pipe_quota:
            add_p = min(rem, p_cnt - pipe_quota)
            pipe_quota += add_p
            rem -= add_p
        if rem > 0 and n_cnt > node_quota:
            node_quota += min(rem, n_cnt - node_quota)
        sel_nodes = list(missing_nodes[:node_quota])
        sel_pipes = list(missing_pipes[:pipe_quota])

    selected = []
    ni, pi = 0, 0
    sn, sp = len(sel_nodes), len(sel_pipes)
    while ni < sn or pi < sp:
        if ni < sn and (pi >= sp or (ni * max(sp, 1)) <= (pi * max(sn, 1))):
            selected.append(("node", sel_nodes[ni]))
            ni += 1
        elif pi < sp:
            selected.append(("pipe", sel_pipes[pi]))
            pi += 1
    return selected


def recover_missing_elements_with_vlm(
    pdf_path,
    wl_ext,
    page_index=0,
    vision_pack_dir=None,
    max_items=60,
    cancel_flag_path=None,
    progress_cb=None,
):
    """
    Surgical Qwen2.5-VL-3B recovery for missing direct GL nodes & missing Dia pipes on a Vector/Scanned PDF.
    Draws exact visual grounding markers (red crosshair ring / magenta pipe highlight) on high-DPI crops,
    validates every returned value against hydraulic neighborhood physics, and updates `wl_ext` in place.
    """
    import math
    from collections import defaultdict
    import numpy as np
    import pymupdf
    from PIL import ImageDraw

    pack_info = inspect_vision_pack(vision_pack_dir)
    if not pack_info.get("vlmReady"):
        return {"ok": False, "error": "Heavy Vision AI Pack (Qwen2.5-VL-3B) is not installed."}

    nodes = wl_ext.get("nodes") or []
    links = wl_ext.get("links") or []
    domain = wl_ext.get("domain") or "water"
    sc = float(wl_ext.get("scaleMetersPerUnit") or 1.0)
    metrics = wl_ext.get("metrics") or {}
    if sc <= 1e-9:
        sc = 1.0

    doc = pymupdf.open(pdf_path)
    pidx = page_index if 0 <= page_index < len(doc) else 0
    page = doc[pidx]
    pdf_w = float(metrics.get("pageWidthPt") or page.rect.width)
    pdf_h = float(metrics.get("pageHeightPt") or page.rect.height)

    # Build adjacency & compute valid hydraulic GL statistics for anti-hallucination guard
    node_by_id = {n["id"]: n for n in nodes}
    adj = defaultdict(list)
    pipe_lens_pt = []
    for l in links:
        adj[l["from"]].append(l["to"])
        adj[l["to"]].append(l["from"])
        pts = l.get("pts") or []
        if len(pts) >= 2:
            lp = sum(math.hypot(pts[i + 1]["x"] - pts[i]["x"], pts[i + 1]["y"] - pts[i]["y"]) / sc for i in range(len(pts) - 1))
            if lp > 1.0:
                pipe_lens_pt.append(lp)

    med_pipe_pt = float(np.median(pipe_lens_pt)) if pipe_lens_pt else 28.0
    crop_half_x = max(20.0, min(46.0, med_pipe_pt * 1.05))
    crop_half_y = crop_half_x * 0.80

    known_gls = [float(n["_rawGl"]) for n in nodes if n.get("_rawGl") is not None]
    if len(known_gls) >= 5:
        q01, q99 = float(np.percentile(known_gls, 1)), float(np.percentile(known_gls, 99))
        gl_lo, gl_hi = max(0.0, q01 - 12.0), q99 + 12.0
    else:
        gl_lo, gl_hi = 5.0, 2500.0

    # Where every junction and pipe sits on the page, to know whose text the model could have copied by mistake
    node_box = {}
    for n in nodes:
        nx, ny = float(n["x"]) / sc, pdf_h - float(n["y"]) / sc
        node_box[id(n)] = (nx, ny, nx, ny)
    link_box = {}
    for l in links:
        lxs = [float(p["x"]) / sc for p in (l.get("pts") or [])]
        lys = [pdf_h - float(p["y"]) / sc for p in (l.get("pts") or [])]
        if lxs:
            link_box[id(l)] = (min(lxs), min(lys), max(lxs), max(lys))

    def _visible(items, boxes, rx0, ry0, rx1, ry1, margin=10.0):
        # The margin covers labels that reach into the crop from an item just outside it
        out = []
        for it in items:
            b = boxes.get(id(it))
            if b and b[0] <= rx1 + margin and b[2] >= rx0 - margin and b[1] <= ry1 + margin and b[3] >= ry0 - margin:
                out.append(it)
        return out

    # Compute dominant text reading angle on the upright page (so upside-down CAD text rotates 180° upright for VLM!)
    rot_m = page.rotation_matrix if page.rotation else None
    text_dirs = []
    try:
        td = page.get_text("dict")
        for blk in td.get("blocks", []):
            if blk.get("type") != 0:
                continue
            for ln in blk.get("lines", []):
                dv = ln.get("dir", (1.0, 0.0))
                if rot_m is not None:
                    dx = float(dv[0]) * float(rot_m.a) + float(dv[1]) * float(rot_m.c)
                    dy = float(dv[0]) * float(rot_m.b) + float(dv[1]) * float(rot_m.d)
                else:
                    dx, dy = float(dv[0]), float(dv[1])
                ang = math.degrees(math.atan2(dy, dx))
                # Snap to nearest 90-degree bucket (0, 90, 180, -90)
                if -45.0 <= ang <= 45.0:
                    text_dirs.append(0)
                elif 45.0 < ang <= 135.0:
                    text_dirs.append(90)
                elif -135.0 <= ang < -45.0:
                    text_dirs.append(270)
                else:
                    text_dirs.append(180)
    except Exception:
        pass
    dom_text_rot = 0
    if text_dirs:
        from collections import Counter
        top_rot, top_cnt = Counter(text_dirs).most_common(1)[0]
        if top_rot == 180 and top_cnt >= len(text_dirs) * 0.35:
            dom_text_rot = 180

    # Gather ONLY unchecked missing targets so repeated runs never waste time re-checking empty crops!
    missing_nodes = [n for n in nodes if n.get("_rawGl") is None and not n.get("_qwenChecked")]
    missing_pipes = [l for l in links if l.get("_rawDia") is None and not l.get("_qwenChecked")]
    missing_nodes.sort(key=lambda n: (0 if n.get("labelSource") != "auto" else 1, n.get("component", 99), -int(n.get("degree", 0))))
    missing_pipes.sort(key=lambda l: (0 if not str(l.get("label", "")).startswith("P-AUTO") else 1, l.get("component", 99), -float(l.get("length", 0))))

    total_missing = len(missing_nodes) + len(missing_pipes)
    cap = max(1, min(int(max_items or 60), 120))
    selected_tasks = _select_balanced_recovery_tasks(missing_nodes, missing_pipes, cap)
    prev_qr = wl_ext.get("qwenRecovery") if isinstance(wl_ext.get("qwenRecovery"), dict) else {}
    if not selected_tasks:
        doc.close()
        rem_gl = sum(1 for n in nodes if n.get("_rawGl") is None and not n.get("_qwenChecked"))
        rem_dia = sum(1 for l in links if l.get("_rawDia") is None and not l.get("_qwenChecked"))
        wl_ext["qwenRecovery"] = {
            "ran": True,
            "checked": int(prev_qr.get("checked") or 0),
            "batchChecked": 0,
            "totalMissing": 0,
            "recoveredGl": int(prev_qr.get("recoveredGl") or 0),
            "recoveredDia": int(prev_qr.get("recoveredDia") or 0),
            "recoveredLabels": int(prev_qr.get("recoveredLabels") or 0),
            "rejected": int(prev_qr.get("rejected") or 0),
            "batchRecoveredGl": 0,
            "batchRecoveredDia": 0,
            "remainingUncheckedGl": rem_gl,
            "remainingUncheckedDia": rem_dia,
            "allChecked": (rem_gl == 0 and rem_dia == 0),
            "cancelled": False,
            "elapsedSec": float(prev_qr.get("elapsedSec") or 0.0),
        }
        return {
            "ok": True,
            "checked": 0,
            "totalChecked": int(prev_qr.get("checked") or 0),
            "totalMissing": 0,
            "recoveredGl": 0,
            "recoveredDia": 0,
            "recoveredLabels": 0,
            "remainingUncheckedGl": rem_gl,
            "remainingUncheckedDia": rem_dia,
            "allChecked": (rem_gl == 0 and rem_dia == 0),
            "cancelled": False,
        }

    rec_gl = 0
    rec_dia = 0
    rec_lbl = 0
    rejected = 0
    checked = 0
    cancelled = False
    t0 = time.time()

    with LocalQwenVLSession(pack_info, startup_timeout_s=90.0) as vlm:
        if not vlm.ready:
            doc.close()
            return {"ok": False, "error": vlm.error or "Failed starting local Qwen2.5-VL server"}

        for idx, (kind, item) in enumerate(selected_tasks, start=1):
            if cancel_flag_path and os.path.exists(cancel_flag_path):
                cancelled = True
                break

            item_recovered = False
            answer_rejected = False
            detail_msg = ""

            if kind == "node":
                n = item
                nx_pt = float(n["x"]) / sc
                ny_pt = pdf_h - (float(n["y"]) / sc)
                rx0 = max(0.0, nx_pt - crop_half_x)
                ry0 = max(0.0, ny_pt - crop_half_y)
                rx1 = min(pdf_w, nx_pt + crop_half_x)
                ry1 = min(pdf_h, ny_pt + crop_half_y)
                if (rx1 - rx0) > 2.0 and (ry1 - ry0) > 2.0:
                    clip = pymupdf.Rect(rx0, ry0, rx1, ry1)
                    zoom = min(448.0 / max(clip.width, clip.height, 1.0), 18.0)
                    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=clip, alpha=False)
                    im = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                    px = (nx_pt - rx0) * (im.width / clip.width)
                    py = (ny_pt - ry0) * (im.height / clip.height)
                    dr = ImageDraw.Draw(im)
                    dr.ellipse((px - 11, py - 11, px + 11, py + 11), outline=(235, 25, 25), width=2)
                    dr.line((px - 18, py, px - 12, py), fill=(235, 25, 25), width=2)
                    dr.line((px + 12, py, px + 18, py), fill=(235, 25, 25), width=2)
                    dr.line((px, py - 18, px, py - 12), fill=(235, 25, 25), width=2)
                    dr.line((px, py + 12, px, py + 18), fill=(235, 25, 25), width=2)
                    if dom_text_rot == 180:
                        im = im.rotate(180)

                    ans = analyze_missing_node_crop_vlm(vlm, im, domain=domain)
                    if isinstance(ans, dict):
                        near = _visible(nodes, node_box, rx0, ry0, rx1, ry1)
                        raw_g = ans.get("gl")
                        ev_txt = ans.get("evidence_text")
                        ev_ok = _evidence_is_for(ev_txt, n, near)
                        accepted_gl = None
                        if isinstance(raw_g, (int, float)) and not isinstance(raw_g, bool):
                            gv = float(raw_g)
                            # Neighborhood hydraulic sanity check (prevents copying pipe lengths / diameters!)
                            nbr_gls = [
                                float(node_by_id[nb]["_rawGl"])
                                for nb in adj.get(n["id"], [])
                                if nb in node_by_id and node_by_id[nb].get("_rawGl") is not None
                            ]
                            nbr_ok = True
                            if nbr_gls:
                                nbr_med = float(np.median(nbr_gls))
                                if abs(gv - nbr_med) > 12.0:
                                    nbr_ok = False
                            if (
                                ev_ok
                                and _verify_gl_in_evidence(ev_txt, gv)
                                and gl_lo <= gv <= gl_hi
                                and nbr_ok
                                and not _is_neighbours_gl(gv, n, near)
                            ):
                                accepted_gl = round(gv, 3)
                                n["_rawGl"] = accepted_gl
                                n["gl"] = accepted_gl
                                n["_rawGlSrc"] = "vision_ai"
                                n["glSource"] = "vision_ai"
                                rec_gl += 1
                                item_recovered = True
                                detail_msg = f"GL={gv:.2f}m"
                            else:
                                answer_rejected = True
                        if domain == "sewer" and accepted_gl is not None and n.get("_rawIl") is None:
                            raw_il = ans.get("il")
                            if isinstance(raw_il, (int, float)) and not isinstance(raw_il, bool):
                                ilv = float(raw_il)
                                if _verify_il_in_evidence(ev_txt, ilv) and (accepted_gl - 12.0) <= ilv <= (accepted_gl - 0.3):
                                    n["_rawIl"] = round(ilv, 3)
                                    n["il"] = round(ilv, 3)
                                    n["_rawDepth"] = round(accepted_gl - ilv, 3)
                                    n["depth"] = round(accepted_gl - ilv, 3)
                        raw_lbl = ans.get("label")
                        if isinstance(raw_lbl, str):
                            clean_l = raw_lbl.strip()
                            if (
                                clean_l
                                and n.get("labelSource") == "auto"
                                and ev_ok
                                and _label_in_text(clean_l, ev_txt)
                                and not any(_label_in_text(clean_l, str(o.get("label") or "")) for o in nodes if o is not n)
                                and re.match(r"^(?:J|JN|MH|N|T|OHT|ESR)[-_]?\d{1,5}$", clean_l, re.I)
                            ):
                                n["label"] = clean_l
                                n["_rawLabel"] = clean_l
                                n["labelSource"] = "vision_ai"
                                rec_lbl += 1
                                detail_msg = (detail_msg + " " if detail_msg else "") + f"ID={clean_l}"
                if not getattr(vlm, "last_transport_error", False):
                    n["_qwenChecked"] = True
            else:
                l = item
                pts_m = l.get("pts") or []
                if len(pts_m) >= 2:
                    pts_pt = [(float(p["x"]) / sc, pdf_h - (float(p["y"]) / sc)) for p in pts_m]
                    xs_p = [p[0] for p in pts_pt]
                    ys_p = [p[1] for p in pts_pt]
                    pad = max(14.0, min(34.0, med_pipe_pt * 0.80))
                    rx0 = max(0.0, min(xs_p) - pad)
                    ry0 = max(0.0, min(ys_p) - pad)
                    rx1 = min(pdf_w, max(xs_p) + pad)
                    ry1 = min(pdf_h, max(ys_p) + pad)
                    if (rx1 - rx0) > 2.0 and (ry1 - ry0) > 2.0:
                        clip = pymupdf.Rect(rx0, ry0, rx1, ry1)
                        zoom = min(460.0 / max(clip.width, clip.height, 1.0), 18.0)
                        pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=clip, alpha=False)
                        base_im = Image.frombytes("RGB", [pix.width, pix.height], pix.samples).convert("RGBA")
                        ov = Image.new("RGBA", base_im.size, (0, 0, 0, 0))
                        dr = ImageDraw.Draw(ov)
                        spts = [((px - rx0) * (base_im.width / clip.width), (py - ry0) * (base_im.height / clip.height)) for px, py in pts_pt]
                        dr.line(spts, fill=(225, 0, 190, 115), width=6)
                        im = Image.alpha_composite(base_im, ov).convert("RGB")
                        if dom_text_rot == 180:
                            im = im.rotate(180)

                        ans = analyze_missing_pipe_crop_vlm(vlm, im, domain=domain)
                        if isinstance(ans, dict):
                            raw_d = ans.get("dia_mm")
                            ev_txt = ans.get("evidence_text")
                            ev_ok = _evidence_is_for(ev_txt, l, _visible(links, link_box, rx0, ry0, rx1, ry1))
                            if isinstance(raw_d, (int, float)) and not isinstance(raw_d, bool):
                                dv = int(round(float(raw_d)))
                                if ev_ok and _verify_dia_in_evidence(ev_txt, dv) and dv in _STANDARD_PIPE_DIAS:
                                    l["_rawDia"] = dv
                                    l["diameter"] = dv
                                    l["diaSource"] = "vision_ai"
                                    mat = _normalize_material(ans.get("material"))
                                    if mat and mat in {_normalize_material(w) for w in re.findall(r"[A-Za-z]+", ev_txt)}:
                                        l["_rawMaterial"] = mat
                                        l["material"] = mat
                                        l["roughness"] = _hazen_c_for_mat(mat)
                                    rec_dia += 1
                                    item_recovered = True
                                    detail_msg = f"Ø{dv}mm" + (f" {mat}" if mat else "")
                                else:
                                    answer_rejected = True
                            raw_len = ans.get("length_m")
                            # A length already read from the drawing is never replaced
                            if l.get("textLength") is None and ev_ok and isinstance(raw_len, (int, float)) and not isinstance(raw_len, bool):
                                lv = float(raw_len)
                                glen = float(l.get("geomLength") or 0.0)
                                if math.isfinite(lv) and _verify_len_in_evidence(ev_txt, lv) and 0.5 <= lv <= 50000.0 and (glen <= 0.5 or abs(lv - glen) / max(glen, 2.0) <= 0.35):
                                    l["textLength"] = round(lv, 2)
                                    l["length"] = round(lv, 2)
                if not getattr(vlm, "last_transport_error", False):
                    l["_qwenChecked"] = True

            checked = idx
            rejected += int(answer_rejected)
            if callable(progress_cb):
                progress_cb({
                    "progress": True,
                    "done": idx,
                    "total": len(selected_tasks),
                    "totalMissing": total_missing,
                    "kind": kind,
                    "label": item.get("label", item.get("id", "")),
                    "recovered": item_recovered,
                    "detail": detail_msg,
                    "recoveredGl": rec_gl,
                    "recoveredDia": rec_dia,
                })

    doc.close()

    elapsed_batch = round(time.time() - t0, 1)
    cum_checked = int(prev_qr.get("checked") or 0) + checked
    cum_gl = int(prev_qr.get("recoveredGl") or 0) + rec_gl
    cum_dia = int(prev_qr.get("recoveredDia") or 0) + rec_dia
    cum_lbl = int(prev_qr.get("recoveredLabels") or 0) + rec_lbl
    cum_elapsed = round(float(prev_qr.get("elapsedSec") or 0.0) + elapsed_batch, 1)
    rem_gl = sum(1 for n in nodes if n.get("_rawGl") is None and not n.get("_qwenChecked"))
    rem_dia = sum(1 for l in links if l.get("_rawDia") is None and not l.get("_qwenChecked"))
    all_checked = (rem_gl == 0 and rem_dia == 0)

    # Refresh _rawMeta & certification G2 / G5 counts cleanly
    raw_meta = wl_ext.get("_rawMeta")
    if isinstance(raw_meta, dict):
        raw_meta["directGlCount"] = sum(1 for n in nodes if n.get("_rawGl") is not None)
        raw_meta["diaMatched"] = sum(1 for l in links if l.get("_rawDia") is not None)
        raw_meta["materialMatched"] = sum(1 for l in links if l.get("_rawMaterial"))
    cert = wl_ext.get("certification")
    if isinstance(cert, dict) and isinstance(cert.get("gates"), list):
        direct_gl_now = sum(1 for n in nodes if n.get("_rawGl") is not None)
        dia_now = sum(1 for l in links if l.get("_rawDia") is not None)
        tlen_now = sum(1 for l in links if l.get("textLength") is not None)
        gl_pct = (100.0 * direct_gl_now / max(len(nodes), 1))
        for g in cert["gates"]:
            if g.get("id") == "G2":
                vlm_tag = pack_info.get("activeModelLabel") or "Qwen-VL"
                g["detail"] = f"Direct GL {direct_gl_now}/{len(nodes)} ({gl_pct:.2f}%), Pipe Dia {dia_now}/{len(links)}, Pipe Len {tlen_now}/{len(links)} (+{vlm_tag}: +{cum_gl} GL, +{cum_dia} Dia)"
                if gl_pct >= 95.0 and dia_now >= len(links) * 0.95:
                    g["passed"] = True
            elif g.get("id") == "G5" and isinstance(g.get("detail"), str):
                g["detail"] = re.sub(r"out of \d+ elevations", f"out of {direct_gl_now} elevations", g["detail"])
        if isinstance(cert.get("summary"), dict):
            cert["summary"]["directGlPct"] = round(gl_pct, 2)
            cert["summary"]["diaCoveragePct"] = round(100.0 * dia_now / max(len(links), 1), 2)

    wl_ext["qwenRecovery"] = {
        "ran": True,
        "modelId": pack_info.get("activeModel"),
        "modelLabel": pack_info.get("activeModelLabel") or "Qwen-VL",
        "checked": cum_checked,
        "batchChecked": checked,
        "totalMissing": total_missing,
        "recoveredGl": cum_gl,
        "recoveredDia": cum_dia,
        "recoveredLabels": cum_lbl,
        "rejected": int(prev_qr.get("rejected") or 0) + rejected,
        "batchRecoveredGl": rec_gl,
        "batchRecoveredDia": rec_dia,
        "remainingUncheckedGl": rem_gl,
        "remainingUncheckedDia": rem_dia,
        "allChecked": all_checked,
        "cancelled": cancelled,
        "elapsedSec": cum_elapsed,
    }

    return {
        "ok": True,
        "modelId": pack_info.get("activeModel"),
        "modelLabel": pack_info.get("activeModelLabel") or "Qwen-VL",
        "checked": checked,
        "totalChecked": cum_checked,
        "totalMissing": total_missing,
        "recoveredGl": rec_gl,
        "recoveredDia": rec_dia,
        "recoveredLabels": rec_lbl,
        "rejected": rejected,
        "cumRecoveredGl": cum_gl,
        "cumRecoveredDia": cum_dia,
        "remainingUncheckedGl": rem_gl,
        "remainingUncheckedDia": rem_dia,
        "allChecked": all_checked,
        "cancelled": cancelled,
        "elapsedSec": elapsed_batch,
    }

