"""
Local Offline OCR Module (RapidOCR / PP-OCRv4 ONNX) for:
  1. Full-Page Tiled High-DPI OCR on Scanned or SHX Vector-Stroked PDFs (when embedded text spans are absent).
  2. Surgical Tight-Crop Verification for individual nodes/pipes missing GL, IL, Dia, or Label.
Works 100% offline with zero cloud APIs. Gracefully reports unavailable if `rapidocr-onnxruntime` is not installed.
"""
import math
import re
import numpy as np

from .geometry import pipe_size

_OCR_ENGINE = None
_OCR_CHECKED = False
_OCR_AVAILABLE = False
_OCR_BACKEND = None


def check_ocr_status():
    """Return dict describing local RapidOCR availability."""
    global _OCR_CHECKED, _OCR_AVAILABLE, _OCR_BACKEND
    if not _OCR_CHECKED:
        _OCR_CHECKED = True
        for mod_name in ("rapidocr_onnxruntime", "rapidocr"):
            try:
                __import__(mod_name)
                _OCR_AVAILABLE = True
                _OCR_BACKEND = mod_name
                break
            except Exception:
                continue
    return {
        "available": _OCR_AVAILABLE,
        "backend": _OCR_BACKEND,
        "installHint": "pip install rapidocr-onnxruntime" if not _OCR_AVAILABLE else None,
    }


def _get_engine():
    global _OCR_ENGINE
    st = check_ocr_status()
    if not st["available"]:
        return None
    if _OCR_ENGINE is None:
        import contextlib
        import sys
        with contextlib.redirect_stdout(sys.stderr):
            if _OCR_BACKEND == "rapidocr_onnxruntime":
                from rapidocr_onnxruntime import RapidOCR
                _OCR_ENGINE = RapidOCR()
            else:
                from rapidocr import RapidOCR
                _OCR_ENGINE = RapidOCR()
    return _OCR_ENGINE


def _run_ocr_on_rgb(img_rgb):
    """Run RapidOCR on an HxWx3 uint8 numpy array -> list of (text, score, box_4pts)."""
    eng = _get_engine()
    if eng is None:
        return []
    import contextlib
    import sys
    with contextlib.redirect_stdout(sys.stderr):
        res = eng(img_rgb)
    # RapidOCR v1 returns (list_of_[box, text, score], elapse); v2+ returns RapidOCROutput object
    out = []
    if isinstance(res, tuple):
        items = res[0] or []
        for it in items:
            if len(it) >= 3:
                box, txt, sc = it[0], str(it[1]).strip(), float(it[2])
                if txt and sc >= 0.45:
                    out.append((txt, sc, box))
    elif hasattr(res, "txts") and res.txts:
        boxes = getattr(res, "boxes", []) or []
        scores = getattr(res, "scores", []) or []
        for i, txt in enumerate(res.txts):
            t = str(txt).strip()
            sc = float(scores[i]) if i < len(scores) else 0.7
            bx = boxes[i] if i < len(boxes) else None
            if t and sc >= 0.45 and bx is not None:
                out.append((t, sc, bx))
    return out


class PageView:
    """Pictures of parts of a page. page.get_pixmap() prepares the whole page anew for each of them (0.7 s on a town plan)."""

    def __init__(self, page):
        self._page, self._list = page, None

    def crop(self, scale, clip):
        import pymupdf
        if self._list is None:
            self._list = self._page.get_displaylist()
        return self._list.get_pixmap(matrix=pymupdf.Matrix(scale, scale), clip=clip, alpha=False)


def tiled_page_ocr(page, dpi=220, tile_pt=450.0, overlap_pt=40.0):
    """
    Full-page tiled offline OCR for SHX-stroked or scanned PDFs lacking embedded PDF text.
    Maps OCR boxes accurately back into PDF page coordinate space (pt).
    """
    if not check_ocr_status()["available"]:
        return []
    import pymupdf

    rect = page.rect
    scale = dpi / 72.0
    spans = []
    seen = set()
    max_tiles = 64
    tiles_run = 0
    view = PageView(page)

    y = rect.y0
    while y < rect.y1 and tiles_run < max_tiles:
        y_end = min(y + tile_pt, rect.y1)
        x = rect.x0
        while x < rect.x1 and tiles_run < max_tiles:
            tiles_run += 1
            x_end = min(x + tile_pt, rect.x1)
            clip = pymupdf.Rect(x, y, x_end, y_end)
            pix = view.crop(scale, clip)
            arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
            for txt, sc, box in _run_ocr_on_rgb(arr):
                xs = [p[0] / scale + x for p in box]
                ys = [p[1] / scale + y for p in box]
                bx0, bx1 = min(xs), max(xs)
                by0, by1 = min(ys), max(ys)
                cx, cy = (bx0 + bx1) * 0.5, (by0 + by1) * 0.5
                key = (txt, round(cx, 0), round(cy, 0))
                if key in seen:
                    continue
                seen.add(key)
                ang = math.atan2(box[1][1] - box[0][1], box[1][0] - box[0][0])
                spans.append({
                    "text": txt,
                    "x": cx,
                    "y": cy,
                    "bbox": (bx0, by0, bx1, by1),
                    "size": max(1.0, min(by1 - by0, bx1 - bx0)),
                    "ang": ang,
                    "color": "#000000",
                    "from_ocr": True,
                    "ocr_conf": sc,
                })
            if x_end >= rect.x1:
                break
            x += tile_pt - overlap_pt
        if y_end >= rect.y1:
            break
        y += tile_pt - overlap_pt
    return spans


def surgical_node_pipe_ocr(page, nodes, edges, domain="water", main_font_sz=3.0, max_crops=120, dpi=300, scale_m_per_pt=None):
    """
    Surgical high-DPI local OCR recovery ONLY on nodes/edges that still lack GL/Dia/Label
    after vector matching (e.g., an SHX-stroked label or rotated text skipped by PDF font table).
    """
    st = check_ocr_status()
    info = {
        "available": st["available"],
        "backend": st["backend"],
        "used": False,
        "recoveredNodes": 0,
        "recoveredPipes": 0,
        "cropsRun": 0,
    }
    if not st["available"]:
        return info

    import pymupdf
    scale = dpi / 72.0
    pad_n = max(12.0, main_font_sz * 5.0)
    pad_e = max(14.0, main_font_sz * 6.0)
    rect = page.rect

    taken = {n["label"] for n in nodes if n.get("label")}
    view = PageView(page)

    # 1. Recover missing direct GL / Node labels (Stage 0 already normalized _pdf_xy to upright page.rect space!)
    missing_nodes = [n for n in nodes if n.get("_pdf_xy") and (n.get("gl") is None or n.get("label") is None)]
    for nd in missing_nodes[: max_crops // 2]:
        px, py = nd["_pdf_xy"]
        clip = pymupdf.Rect(max(rect.x0, px - pad_n), max(rect.y0, py - pad_n), min(rect.x1, px + pad_n), min(rect.y1, py + pad_n))
        if clip.width < 2 or clip.height < 2:
            continue
        pix = view.crop(scale, clip)
        if pix.width < 2 or pix.height < 2:
            continue
        arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
        info["used"] = True
        info["cropsRun"] += 1
        rec = False
        for txt, sc, _ in _run_ocr_on_rgb(arr):
            if nd.get("label") is None:
                m = re.search(r"\b((?:MH|J)[-_]?\d+)\b", txt, re.I)
                if m and m.group(1).upper() not in taken:  # a crop also shows the neighbours' labels
                    nd["label"] = m.group(1).upper()
                    taken.add(nd["label"])
                    nd["label_source"] = "ocr"
                    rec = True
            if nd.get("gl") is None:
                m = re.search(r"(?:GL|E|RL)[-:=_\s]*(\d{2,3}\.\d{1,3})", txt, re.I)
                if m:
                    val = float(m.group(1))
                    if 1.0 <= val <= 5000.0:
                        nd["gl"] = val
                        nd["gl_source"] = "ocr"
                        rec = True
            if domain == "sewer" and nd.get("il") is None:
                m = re.search(r"IL[-:=_\s]*(\d{2,3}\.\d{1,3})", txt, re.I)
                if m:
                    nd["il"] = float(m.group(1))
                    rec = True
        if rec:
            info["recoveredNodes"] += 1

    # 2. Recover missing Pipe Dia / Length
    missing_edges = [e for e in edges if e.get("_pdf_mid") and (e.get("dia_mm") is None or e.get("text_len_m") is None)]
    for ed in missing_edges[: max_crops - info["cropsRun"]]:
        px, py = ed["_pdf_mid"]
        clip = pymupdf.Rect(max(rect.x0, px - pad_e), max(rect.y0, py - pad_e), min(rect.x1, px + pad_e), min(rect.y1, py + pad_e))
        if clip.width < 2 or clip.height < 2:
            continue
        pix = view.crop(scale, clip)
        if pix.width < 2 or pix.height < 2:
            continue
        arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
        info["used"] = True
        info["cropsRun"] += 1
        rec = False
        for txt, sc, _ in _run_ocr_on_rgb(arr):
            if ed.get("dia_mm") is None:
                of_pipe = pipe_size(txt, anywhere=True)
                m = None if of_pipe else re.search(r"(?:D|HD|DI|CI|PVC|RCC)[-:=_\s]*(\d{2,4})(?:\.\d)?(?!\d|\s*M(?!M))", txt, re.I)
                if of_pipe or m:
                    val = int(round(of_pipe[0] if of_pipe else float(m.group(1))))
                    if 50 <= val <= 3000:
                        ed["dia_mm"] = val
                        rec = True
            if ed.get("text_len_m") is None:
                m = re.search(r"\bL[-:=_\s]*(\d[\d,]*(?:\.\d+)?)\s*m?\b", txt, re.I)
                if m:
                    val = float(m.group(1).replace(",", ""))
                    drawn = ed["len_pt"] * scale_m_per_pt if scale_m_per_pt and ed.get("len_pt") else None
                    if drawn is None or abs(val - drawn) <= max(3.0, 0.35 * drawn):  # else it is a neighbour's length
                        ed["text_len_m"] = val
                        rec = True
        if rec:
            info["recoveredPipes"] += 1

    return info
