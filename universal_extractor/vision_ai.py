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


def _sanitize_prompt_label(raw, max_len=28):
    s = re.sub(r"[^A-Za-z0-9._/\-\s]", "", str(raw or "")).strip()
    return s[:max_len] if s else "UNKNOWN"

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
    return vlm_session.ask_json(title_img, prompt, max_tokens=320, timeout_s=90.0, max_side=1440)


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
    return vlm_session.ask_json(crop_img, prompt, max_tokens=320, timeout_s=90.0, max_side=576)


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


def _verify_gl_in_evidence(evidence_text, gl_val):
    """Verify the VLM's returned GL literally appears in its verbatim `evidence_text` (not an ID, pipe length, or prompt echo)."""
    if not isinstance(evidence_text, str) or not evidence_text.strip():
        return False
    cleaned = re.sub(
        r"\b(?:J|JN|MH|P|CO|L|HD|HDPE|DI|CI|GI|PVC|UPVC|RCC|MS)\s*[-:=]?\s*\d+(?:\.\d+)?\s*M?\b",
        " ",
        evidence_text,
        flags=re.I,
    )
    for m in re.finditer(r"(?<![A-Za-z0-9.])(\d{1,4}(?:\.\d{1,4})?)(?![A-Za-z0-9.])", cleaned):
        try:
            if abs(float(m.group(1)) - float(gl_val)) <= 0.01:
                return True
        except ValueError:
            pass
    return False


def _verify_dia_in_evidence(evidence_text, dia_val):
    """Verify the VLM's returned diameter literally appears in its verbatim `evidence_text` (not a pipe ID or length tag)."""
    if not isinstance(evidence_text, str) or not evidence_text.strip():
        return False
    cleaned = re.sub(r"\b(?:P|J|JN|MH|CO)\s*[-:=]?\s*\d+\b", " ", evidence_text, flags=re.I)
    cleaned = re.sub(r"\bL\s*[:=]?\s*\d+(?:\.\d+)?\s*M?\b", " ", cleaned, flags=re.I)
    return bool(re.search(rf"(?<!\d){int(dia_val)}(?!\d)", cleaned))


def analyze_missing_node_crop_vlm(vlm_session, crop_img, node_label, domain="water", gl_hint_range=None):
    """Ask local Qwen-VL to read ONLY the GL & junction ID printed directly beside the red-circled junction, with verbatim evidence verification."""
    safe_lbl = _sanitize_prompt_label(node_label)
    safe_dom = "sewer" if domain == "sewer" else "water"
    hint = ""
    if gl_hint_range:
        mid_m = int(round((float(gl_hint_range[0]) + float(gl_hint_range[1])) * 0.5))
        hint = f" Ground levels on this sheet are around ~{mid_m} m (printed either as a whole integer or decimal number — do NOT confuse pipe length or diameter with GL)."
    prompt = (
        f"A RED target ring and crosshair mark ONE specific junction (named {safe_lbl}) in this {safe_dom} CAD drawing crop.{hint} "
        "First copy the EXACT text printed immediately adjacent to the RED ring (including both junction ID and any Ground Level number beside/below it) into `evidence_text`. "
        "ONLY if a Ground Level elevation number is literally printed right next to the RED-marked junction, put that exact numeric value in `gl`; otherwise return null. "
        "NEVER copy an elevation from a distant neighboring junction or guess.\n"
        "Return ONLY valid JSON matching this exact schema:\n"
        '{"evidence_text": "", "label": null, "gl": null, "il": null}'
    )
    return vlm_session.ask_json(crop_img, prompt, max_tokens=150, timeout_s=60.0)


def analyze_missing_pipe_crop_vlm(vlm_session, crop_img, pipe_label, domain="water"):
    """Ask local Qwen-VL to read ONLY the Diameter, Material & Length directly along the magenta-highlighted pipe, with verbatim evidence verification."""
    safe_lbl = _sanitize_prompt_label(pipe_label)
    safe_dom = "sewer" if domain == "sewer" else "water"
    prompt = (
        f"A MAGENTA translucent highlight line marks ONE specific pipe segment (named {safe_lbl}) in this {safe_dom} CAD drawing crop. "
        "First copy the EXACT diameter/material tag printed directly parallel to and touching the MAGENTA segment (for example HD-110 or DI-200) into `evidence_text`, "
        "or \"\" if ONLY the pipe ID/length is printed with NO diameter tag on the magenta pipe itself. "
        "ONLY if a diameter tag is literally printed directly on the MAGENTA segment itself (NOT on a crossing/perpendicular or neighboring pipe), "
        "fill `dia_mm` (integer mm) and `material` (HDPE, DI, PVC, RCC, CI, GI); otherwise return null.\n"
        "Return ONLY valid JSON matching this exact schema:\n"
        '{"evidence_text": "", "dia_mm": null, "material": null, "length_m": null}'
    )
    return vlm_session.ask_json(crop_img, prompt, max_tokens=150, timeout_s=60.0)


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
        gl_hint = (q01, q99)
    else:
        gl_lo, gl_hi = 5.0, 2500.0
        gl_hint = None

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

                    ans = analyze_missing_node_crop_vlm(vlm, im, n.get("label", n["id"]), domain=domain, gl_hint_range=gl_hint)
                    if isinstance(ans, dict):
                        raw_g = ans.get("gl")
                        ev_txt = ans.get("evidence_text")
                        accepted_gl = None
                        if isinstance(raw_g, (int, float)) and not isinstance(raw_g, bool):
                            gv = float(raw_g)
                            ev_ok = (ev_txt is None) or _verify_gl_in_evidence(ev_txt, gv)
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
                            if ev_ok and gl_lo <= gv <= gl_hi and nbr_ok:
                                accepted_gl = round(gv, 3)
                                n["_rawGl"] = accepted_gl
                                n["gl"] = accepted_gl
                                n["_rawGlSrc"] = "vision_ai"
                                n["glSource"] = "vision_ai"
                                rec_gl += 1
                                item_recovered = True
                                detail_msg = f"GL={gv:.2f}m"
                        if domain == "sewer" and accepted_gl is not None and n.get("_rawIl") is None:
                            raw_il = ans.get("il")
                            if isinstance(raw_il, (int, float)) and not isinstance(raw_il, bool):
                                ilv = float(raw_il)
                                if (accepted_gl - 12.0) <= ilv <= (accepted_gl - 0.3):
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

                        ans = analyze_missing_pipe_crop_vlm(vlm, im, l.get("label", l["id"]), domain=domain)
                        if isinstance(ans, dict):
                            raw_d = ans.get("dia_mm")
                            ev_txt = ans.get("evidence_text")
                            if isinstance(raw_d, (int, float)) and not isinstance(raw_d, bool):
                                dv = int(round(float(raw_d)))
                                ev_ok = (ev_txt is None) or _verify_dia_in_evidence(ev_txt, dv)
                                if ev_ok and dv in _STANDARD_PIPE_DIAS:
                                    l["_rawDia"] = dv
                                    l["diameter"] = dv
                                    l["diaSource"] = "vision_ai"
                                    mat = _normalize_material(ans.get("material"))
                                    if mat:
                                        l["_rawMaterial"] = mat
                                        l["material"] = mat
                                        l["roughness"] = _hazen_c_for_mat(mat)
                                    rec_dia += 1
                                    item_recovered = True
                                    detail_msg = f"Ø{dv}mm" + (f" {mat}" if mat else "")
                            raw_len = ans.get("length_m")
                            if isinstance(raw_len, (int, float)) and not isinstance(raw_len, bool):
                                lv = float(raw_len)
                                glen = float(l.get("geomLength") or 0.0)
                                if math.isfinite(lv) and 0.5 <= lv <= 50000.0 and (glen <= 0.5 or abs(lv - glen) / max(glen, 2.0) <= 0.35):
                                    l["textLength"] = round(lv, 2)
                                    l["length"] = round(lv, 2)
                if not getattr(vlm, "last_transport_error", False):
                    l["_qwenChecked"] = True

            checked = idx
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
        "cumRecoveredGl": cum_gl,
        "cumRecoveredDia": cum_dia,
        "remainingUncheckedGl": rem_gl,
        "remainingUncheckedDia": rem_dia,
        "allChecked": all_checked,
        "cancelled": cancelled,
        "elapsedSec": elapsed_batch,
    }

