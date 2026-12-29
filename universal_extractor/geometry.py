"""
Universal Geometric Primitives & CAD-to-PDF Decoders (Encodings A, B, C, D + Arrows + Circles).
Zero drawing/city/layer hardcoding — pure computational geometry.
"""
import math
import re
from collections import namedtuple
from functools import lru_cache

import numpy as np

XY = namedtuple("XY", "x y")


class PagePaths:
    """
    The vector paths of a page as page.get_drawings(extended=True) gives them, made one at a time while they are looked
    through: a town plan has some 400,000 paths, which take more than a gigabyte when all of them stand ready at once.
    """

    def __init__(self, page):
        self._raw = page.get_cdrawings(extended=True)

    def __len__(self):
        return len(self._raw)

    def __iter__(self):
        import pymupdf
        for raw in self._raw:
            d = dict(raw)
            for key in ("rect", "scissor"):
                if d.get(key) is not None:
                    d[key] = pymupdf.Rect(d[key])
            if d.get("items"):
                d["items"] = [("re", pymupdf.Rect(it[1]).normalize(), *it[2:]) if it[0] == "re"
                              else ("qu", pymupdf.Quad(it[1])) if it[0] == "qu"
                              else (it[0], *[XY(*p) for p in it[1:]]) for it in d["items"]]
            yield d


def rgb_hex(c):
    """Normalize PyMuPDF color tuple/float/None to lowercase '#rrggbb' or 'none'."""
    return _rgb_hex(tuple(c) if isinstance(c, list) else c)


@lru_cache(maxsize=4096)
def _rgb_hex(c):
    if not c:
        return "none"
    if isinstance(c, (int, float)):
        v = max(0, min(255, round(c * 255)))
        return f"#{v:02x}{v:02x}{v:02x}"
    r, g, b = [max(0, min(255, round(x * 255))) for x in c[:3]]
    return f"#{r:02x}{g:02x}{b:02x}"


def poly_len(pts):
    """Total Euclidean length of a polyline [(x, y), ...]."""
    total = 0.0
    for i in range(len(pts) - 1):
        total += math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
    return total


def poly_midpoint_and_tangent(pts):
    """Exact arc-length midpoint (mx, my) and unit tangent (tx, ty) along a polyline."""
    L = poly_len(pts)
    if L < 1e-9:
        return pts[0], (1.0, 0.0)
    half = L * 0.5
    acc = 0.0
    for i in range(len(pts) - 1):
        dx = pts[i + 1][0] - pts[i][0]
        dy = pts[i + 1][1] - pts[i][1]
        d = math.hypot(dx, dy)
        if acc + d >= half and d > 1e-9:
            f = (half - acc) / d
            return (pts[i][0] + f * dx, pts[i][1] + f * dy), (dx / d, dy / d)
        acc += d
    dx = pts[-1][0] - pts[0][0]
    dy = pts[-1][1] - pts[0][1]
    d = math.hypot(dx, dy) or 1.0
    return pts[len(pts) // 2], (dx / d, dy / d)


def poly_midpoint(pts):
    return poly_midpoint_and_tangent(pts)[0]


def pt_to_seg_dist_and_ang(px, py, ax, ay, bx, by):
    """Distance from point (px, py) to segment (a, b) and segment angle in radians."""
    dx, dy = bx - ax, by - ay
    l2 = dx * dx + dy * dy
    if l2 < 1e-12:
        return math.hypot(px - ax, py - ay), 0.0
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / l2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy)), math.atan2(dy, dx)


def pt_to_poly_dist_and_ang(px, py, pts):
    """Minimum distance from point (px, py) to polyline and local segment angle."""
    best_d = 1e18
    best_ang = 0.0
    for i in range(len(pts) - 1):
        d, ang = pt_to_seg_dist_and_ang(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1])
        if d < best_d:
            best_d = d
            best_ang = ang
    return best_d, best_ang


def extract_open_polyline(items):
    """Encoding A: Standard stroked open polyline ('s', all 'l'). Rejects zero-area A->B->A flecks."""
    pts = []
    for it in items:
        if it[0] == "l":
            p0 = (it[1].x, it[1].y)
            p1 = (it[2].x, it[2].y)
            if not pts or math.hypot(pts[-1][0] - p0[0], pts[-1][1] - p0[1]) > 1e-4:
                pts.append(p0)
            if math.hypot(pts[-1][0] - p1[0], pts[-1][1] - p1[1]) > 1e-4:
                pts.append(p1)
    if len(pts) == 3 and math.hypot(pts[0][0] - pts[2][0], pts[0][1] - pts[2][1]) < 1e-3:
        return []
    return pts


def check_concave_dart_4pts(pts, color):
    """Detect concave dart / flow-arrow chevron (3 same-sign turns + 1 reflex turn)."""
    crosses = []
    for i in range(4):
        a, b, c = pts[(i - 1) % 4], pts[i], pts[(i + 1) % 4]
        crosses.append((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]))
    pos = [i for i, v in enumerate(crosses) if v > 1e-6]
    neg = [i for i, v in enumerate(crosses) if v < -1e-6]
    if (len(pos) == 3 and len(neg) == 1) or (len(neg) == 3 and len(pos) == 1):
        notch_idx = neg[0] if len(neg) == 1 else pos[0]
        tip_idx = (notch_idx + 2) % 4
        cx = sum(p[0] for p in pts) * 0.25
        cy = sum(p[1] for p in pts) * 0.25
        tx, ty = pts[tip_idx]
        nx, ny = pts[notch_idx]
        vx, vy = tx - nx, ty - ny
        vn = math.hypot(vx, vy) or 1.0
        perim = sum(math.hypot(pts[(i + 1) % 4][0] - pts[i][0], pts[(i + 1) % 4][1] - pts[i][1]) for i in range(4))
        if perim <= 15.0:
            return {"cx": cx, "cy": cy, "dx": vx / vn, "dy": vy / vn, "perim": perim, "color": color}
    return None


def detect_flow_chevron(d):
    """Detects BOTH AutoCAD ('qu', 1) AND BricsCAD ('l','l','l','l') concave dart flow chevrons."""
    items = d.get("items", [])
    col = rgb_hex(d.get("color") or d.get("fill"))
    if len(items) == 1 and items[0][0] == "qu":
        q = items[0][1]
        pts = [(q.ul.x, q.ul.y), (q.ur.x, q.ur.y), (q.lr.x, q.lr.y), (q.ll.x, q.ll.y)]
        return check_concave_dart_4pts(pts, col)
    if len(items) == 4 and all(it[0] == "l" for it in items) and d.get("type") == "s":
        r = d["rect"]
        if r.width < 6.0 and r.height < 6.0:
            p0 = (items[0][1].x, items[0][1].y)
            p_end = (items[3][2].x, items[3][2].y)
            if math.hypot(p0[0] - p_end[0], p0[1] - p_end[1]) < 0.05:
                pts = [(it[1].x, it[1].y) for it in items]
                return check_concave_dart_4pts(pts, col)
    return None


def check_regular_polygon_circle(items, rect):
    """
    Node Anchor Encoding 2: Polygonized circles (6-gon, 8-gon, 12..40-gon from Microsoft Print to PDF / CAD).
    Returns (cx, cy, radius, n_sides) or None.
    """
    n = len(items)
    if n < 6 or n > 40 or not all(it[0] == "l" for it in items):
        return None
    bw, bh = rect.width, rect.height
    if bw < 0.12 or bw > 12.0 or bh < 0.12 or bh > 12.0:
        return None
    if abs(bw - bh) > max(bw, bh) * 0.25:
        return None
    p0 = (items[0][1].x, items[0][1].y)
    pe = (items[-1][2].x, items[-1][2].y)
    if math.hypot(p0[0] - pe[0], p0[1] - pe[1]) > 0.05:
        return None
    cx, cy = (rect.x0 + rect.x1) * 0.5, (rect.y0 + rect.y1) * 0.5
    rs = [math.hypot(it[1].x - cx, it[1].y - cy) for it in items]
    rm = sum(rs) / len(rs)
    if rm < 0.05:
        return None
    if max(abs(r - rm) for r in rs) / rm > 0.25:
        return None
    return cx, cy, rm, n


def extract_quad_ribbon_segment(d):
    """
    Encoding B: BricsCAD / QGIS / Civil3D filled quad or rect ribbon segment ('fs'/'f', 4 lines or 're').
    Returns (p0, p1, width, length) or None.
    """
    items = d.get("items", [])
    if len(items) == 4 and all(it[0] == "l" for it in items):
        lens = [math.hypot(it[2].x - it[1].x, it[2].y - it[1].y) for it in items]
        s02 = (lens[0] + lens[2]) * 0.5
        s13 = (lens[1] + lens[3]) * 0.5
        w = min(s02, s13)
        L = max(s02, s13)
        if w < 1e-5 or w > 0.45 or L < 0.03:
            return None
        if s02 < s13:
            if abs(lens[0] - lens[2]) > max(w * 0.8, 0.08):
                return None
            p0 = ((items[0][1].x + items[0][2].x) * 0.5, (items[0][1].y + items[0][2].y) * 0.5)
            p1 = ((items[2][1].x + items[2][2].x) * 0.5, (items[2][1].y + items[2][2].y) * 0.5)
        else:
            if abs(lens[1] - lens[3]) > max(w * 0.8, 0.08):
                return None
            p0 = ((items[1][1].x + items[1][2].x) * 0.5, (items[1][1].y + items[1][2].y) * 0.5)
            p1 = ((items[3][1].x + items[3][2].x) * 0.5, (items[3][1].y + items[3][2].y) * 0.5)
        return p0, p1, w, L
    if len(items) == 1 and items[0][0] == "re":
        rc = items[0][1]
        w = min(rc.width, rc.height)
        L = max(rc.width, rc.height)
        if w < 1e-5 or w > 0.45 or L < 0.03:
            return None
        if rc.width < rc.height:
            p0 = ((rc.x0 + rc.x1) * 0.5, rc.y0)
            p1 = ((rc.x0 + rc.x1) * 0.5, rc.y1)
        else:
            p0 = (rc.x0, (rc.y0 + rc.y1) * 0.5)
            p1 = (rc.x1, (rc.y0 + rc.y1) * 0.5)
        return p0, p1, w, L
    return None


def extract_triangulated_ribbon_polyline(items):
    """
    Encoding C: AutoCAD pdfplot thick LWPOLYLINE tessellated as 2*k consecutive triangles (6*k lines) in 1 path.
    Returns (centerline_pts, median_width) or None.
    """
    n = len(items)
    if n < 6 or n % 6 != 0 or not all(it[0] == "l" for it in items):
        return None
    pts_center = []
    widths = []
    for k in range(0, n, 6):
        t1 = [(items[k + i][1].x, items[k + i][1].y) for i in range(3)]
        t1_end = (items[k + 2][2].x, items[k + 2][2].y)
        if math.hypot(t1[0][0] - t1_end[0], t1[0][1] - t1_end[1]) > 0.05:
            return None
        t2 = [(items[k + 3 + i][1].x, items[k + 3 + i][1].y) for i in range(3)]
        t2_end = (items[k + 5][2].x, items[k + 5][2].y)
        if math.hypot(t2[0][0] - t2_end[0], t2[0][1] - t2_end[1]) > 0.05:
            return None
        e1 = [(t1[i], t1[(i + 1) % 3], math.hypot(t1[(i + 1) % 3][0] - t1[i][0], t1[(i + 1) % 3][1] - t1[i][1])) for i in range(3)]
        e2 = [(t2[i], t2[(i + 1) % 3], math.hypot(t2[(i + 1) % 3][0] - t2[i][0], t2[(i + 1) % 3][1] - t2[i][1])) for i in range(3)]
        cap0 = min(e1, key=lambda x: x[2])
        cap1 = min(e2, key=lambda x: x[2])
        if cap0[2] > 4.0 or cap1[2] > 4.0:
            return None
        m0 = ((cap0[0][0] + cap0[1][0]) * 0.5, (cap0[0][1] + cap0[1][1]) * 0.5)
        m1 = ((cap1[0][0] + cap1[1][0]) * 0.5, (cap1[0][1] + cap1[1][1]) * 0.5)
        widths.append((cap0[2] + cap1[2]) * 0.5)
        if not pts_center:
            pts_center.append(m0)
        elif math.hypot(pts_center[-1][0] - m0[0], pts_center[-1][1] - m0[1]) > 0.3:
            pts_center.append(m0)
        pts_center.append(m1)
    if len(pts_center) < 2:
        return None
    L = poly_len(pts_center)
    w_med = float(np.median(widths))
    if L < w_med * 1.2:
        return None
    return pts_center, w_med


def pair_two_triangles_to_ribbon(v1, v2, expected_w=0.24):
    """
    Encoding D: Microsoft Print to PDF / GDI separate 3-line 'f' triangles sharing a diagonal (dA, dB).
    Reconstructs cyclic quad [u1, dA, u2, dB] and picks the opposite edge pair closest to expected_w,
    handling ultra-short conduits (even L < w) accurately.
    Returns (m0, m1, width, length) or None.
    """
    s1, s2 = set(v1), set(v2)
    shared = list(s1 & s2)
    if len(shared) != 2:
        return None
    u1_list = list(s1 - s2)
    u2_list = list(s2 - s1)
    if len(u1_list) != 1 or len(u2_list) != 1:
        return None
    dA, dB = shared[0], shared[1]
    u1, u2 = u1_list[0], u2_list[0]
    e_a1 = math.hypot(dA[0] - u1[0], dA[1] - u1[1])
    e_a2 = math.hypot(dB[0] - u2[0], dB[1] - u2[1])
    e_b1 = math.hypot(u2[0] - dA[0], u2[1] - dA[1])
    e_b2 = math.hypot(u1[0] - dB[0], u1[1] - dB[1])
    wA = (e_a1 + e_a2) * 0.5
    wB = (e_b1 + e_b2) * 0.5
    if abs(wA - expected_w) <= abs(wB - expected_w):
        m0 = ((u1[0] + dA[0]) * 0.5, (u1[1] + dA[1]) * 0.5)
        m1 = ((u2[0] + dB[0]) * 0.5, (u2[1] + dB[1]) * 0.5)
        return m0, m1, wA, wB
    m0 = ((dA[0] + u2[0]) * 0.5, (dA[1] + u2[1]) * 0.5)
    m1 = ((dB[0] + u1[0]) * 0.5, (dB[1] + u1[1]) * 0.5)
    return m0, m1, wB, wA


def normalize_diameter_mm(raw_val, domain="water"):
    """Normalize known HDPE inner-dia CAD truncations (99->110, 126->140, 144->160) for water."""
    if domain == "water":
        if 98.0 <= raw_val <= 101.0:
            return 110
        if 125.0 <= raw_val <= 127.0:
            return 140
        if 143.0 <= raw_val <= 146.0:
            return 160
    return int(round(raw_val))


_MAT = r"(?:HDPE|HD|U-?PVC|PVC|DWC|DI|CI|GI|MS|RCC|SWG|SW|AC|PE)"
_SIGN = r"(?:DIA(?:METER)?|DN|NB|OD|[Ø⌀∅Φϕ]|%%C)"
_METRES = r"\s*(?:METERS?|METRES?|MTRS?|MTS?|M)(?![A-Z0-9/])"
_PIPE_CLASS = re.compile(r"(?<![A-Z0-9])(?:PN[-\s]?\d+(?:\.\d+)?|PE[-\s]?(?:80|100)|K[-_\s]?[79]|NP[-\s]?[234]|CLASS[-\s]?[A-Z0-9]+|SDR[-\s]?\d+(?:\.\d+)?|IS[-:\s]*\d{3,5})(?![A-Z0-9])", re.I)
# What a line of a pipe or junction label can hold: (pattern, how the reader wants it written by itself)
_LABEL_PARTS = [(re.compile(rx, re.I), form) for rx, form in (
    (r"(?<![A-Z0-9])((?:P|CO|FM|RM|J|MH|SMH|DMH)[-_]\d+[A-Z]?)(?![A-Z0-9])", lambda m: m.group(1)),
    (r"(?<![A-Z0-9])((?:GL|RL|IL)[-:=\s]*\d{1,4}\.\d+)\s*(?:M(?![A-Z]))?", lambda m: m.group(1)),
    (r"(?<![\d.])1\s*[:/]\s*(\d[\d,]*)(?![\d.])", lambda m: f"1:{m.group(1)}"),
    (r"(\d[\d,]*)\s*1/S(?![A-Z])", lambda m: f"1:{m.group(1)}"),
    (rf"(?<![A-Z0-9])({_MAT})[-_:\s]*(?:{_SIGN}|D)?[-_:\s]*(\d{{2,4}})(?![\d.])(?!{_METRES})\s*(?:MM)?\s*{_SIGN}?", lambda m: f"{m.group(1).replace('-', '')}-{m.group(2)}"),
    (rf"(?<![A-Z0-9.])(\d{{2,4}})\s*(?:MM)?\s*{_SIGN}?[-_\s]*({_MAT})(?![A-Z0-9])", lambda m: f"{m.group(2).replace('-', '')}-{m.group(1)}"),
    (rf"(?<![A-Z0-9])(?:{_SIGN}|D)[-:=.\s]*(\d{{2,4}})(?![\d.])(?!{_METRES})\s*(?:MM)?", lambda m: f"{m.group(1)} mm"),
    (rf"(?<![A-Z0-9.])(\d{{2,4}})\s*(?:MM\s*{_SIGN}?|{_SIGN})(?![A-Z0-9])", lambda m: f"{m.group(1)} mm"),
    (r"(?<![A-Z0-9])L(?:EN(?:GTH)?)?[-:=.\s]*(\d[\d,]*(?:\.\d+)?)\s*(?:MTRS?|MTS?|M)?(?![A-Z0-9])", lambda m: f"L-{m.group(1)} m"),
    (r"(?<![A-Z0-9.])(\d[\d,]*(?:\.\d+)?)\s*(?:MTRS?|MTS?|M)(?![A-Z0-9/])", lambda m: f"L-{m.group(1)} m"),
    (r"(?<![A-Z0-9])V[-:=\s]*\d+(?:\.\d+)?\s*(?:M/S)?(?![A-Z0-9])", lambda m: ""),
)]


# What stands in a pipe's label besides its size: names, levels, slope, length, flow, velocity
_NOT_A_SIZE = re.compile(
    r"(?<![A-Z0-9])(?:(?:PIPE|NODE|JN|ND|LN|CO|FM|RM|SMH|DMH|MH|[PJNC])[-_]\d+[A-Z]?(?!\s*MM)|[PJ]\d+|(?:GL|RL|IL|EL|E)[-:=\s]*\d{1,4}\.\d+"
    r"|L(?:EN(?:GTH)?)?[-:=.\s]*\d[\d,]*(?:\.\d+)?(?:\s*(?:METERS?|METRES?|MTRS?|MTS?|M))?|[VQHSC]F?\s*[:=]\s*\d+(?:\.\d+)?(?:\s*(?:M/S(?:EC)?|M/KM|LPS|LPM|MLD|KLD?|M))?)(?![A-Z0-9])"
    r"|(?<![\d.])1\s*[:/]\s*\d[\d,]*(?![\d.])|\d[\d,]*\s*1/S(?![A-Z])"
    r"|(?<![\d.])\d[\d,]*(?:\.\d+)?\s*(?:METERS?|METRES?|MTRS?|MTS?|M/S(?:EC)?|M|LPS|LPM|MLD|KLD?|KGF?/(?:CM2?|SQ\.?\s*CM))(?![A-Z0-9/])", re.I)
_NUM = r"(?<![\d.,])(?<!\d[/X×*])(\d{1,2},\d{3}|\d{2,4})(?:\.(\d*))?(?!,?\d)(?!\s*[/X×*]\s*\d)"
_IN_MM = re.compile(rf"{_NUM}\s*MM(?=[^A-Z0-9]|{_SIGN}|{_MAT}|$)", re.I)
_AFTER_A_MARK = re.compile(rf"(?<![A-Z0-9])({_MAT}|D|{_SIGN})(?:[-_:=.()\s]*{_SIGN})?[-_:=.()\s]*{_NUM}(?!\s*MM[A-Z0-9])", re.I)
# "209HD-110", the end of a name read together with the size: the 209 is then not the only number beside the mark
_AFTER_A_GLUED_MARK = re.compile(rf"(?<=\d)(?!PE[-:=\s]*(?:80|100)(?!\d)){_MAT}\s*[-:=]\s*{_NUM}", re.I)
_BEFORE_A_MARK = re.compile(rf"(?<![A-Z]){_NUM}\s*[-_(]?\s*(?:{_SIGN}|{_MAT})(?![A-Z0-9])", re.I)
_A_MARK = re.compile(rf"(?<![A-Z])(?:{_MAT}|{_SIGN}|D|MM)(?![A-Z])", re.I)
_MATERIAL = re.compile(rf"(?<![A-Z])({_MAT})(?![A-Z])", re.I)
_LABEL_WORDS = re.compile(r"(?<![A-Z])(?:PIPES?|(?:PIPE)?LINES?|MAINS?|WATER|SUPPLY|RISING|GRAVITY|DISTRIBUTION|DIST|FEEDER|SEWERS?|PROPOSED|PROP|NEW|SIZE|NOMINAL|CLASS|TYPE)(?![A-Z])", re.I)
_MAY_HOLD_A_SIZE = re.compile(rf"MM|{_SIGN}|{_MAT}|(?<![A-Z0-9])D(?![A-Z])", re.I)
PIPE_SIZES = {40, 50, 63, 75, 80, 90, 100, 110, 125, 140, 150, 160, 180, 200, 225, 250, 280, 300, 315, 350, 355, 375, 400, 450, 500, 560, 600, 630, 700,
              710, 750, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 2000, 2200, 2400}


def _without_class(text):
    """D.I. as DI, and no class or standard of the pipe (PN6, K9, NP3, IS 4984). PE100 names the material where no other word does."""
    text = re.sub(r"(?<![A-Z0-9])(?:[A-Z]\.){1,4}[A-Z](?![A-Z])\.?", lambda m: m.group(0).replace(".", ""), text, flags=re.I)
    named = _MATERIAL.search(re.sub(r"PE[-\s]?(?:80|100)", " ", text, flags=re.I))
    if not named:
        text = re.sub(r"(?<![A-Z0-9])PE[-\s]?(?:80|100)(?![A-Z0-9])(?!\s*MM)", " HDPE ", text, flags=re.I)
    return _PIPE_CLASS.sub(" ", text)


@lru_cache(maxsize=65536)
def pipe_size(text, anywhere=False):
    """
    (diameter in mm, material or None) that a text tells of a pipe, else None: "HDPE 110", "110 mm dia D.I. K9", "Ø110", "DN 110", "D-110",
    "110 mm", alone or in a label with name, length and slope. A number in metres is never a size, two different sizes are none, and
    neither is a size among other words ("SV 100 mm", "150 mm PCC") - unless `anywhere`, and its material or D stands before it.
    """
    if len(text) > 160 or not re.search(r"\d", text):  # a note is no label
        return None
    plain = _without_class(text)
    if not _MAY_HOLD_A_SIZE.search(plain):
        return None
    plain = _NOT_A_SIZE.sub(" ", plain)
    value = lambda whole, part: float(f"{whole.replace(',', '')}.{part or 0}")
    marked = list(_AFTER_A_MARK.finditer(plain))
    named_first = any(not re.fullmatch(_SIGN, m.group(1), re.I) for m in marked) or bool(_AFTER_A_GLUED_MARK.search(plain))
    found = {value(*m.groups()) for m in _IN_MM.finditer(plain)}
    if not found:
        found = {value(*m.groups()[1:]) for m in marked} | {value(*m.groups()) for rx in (_BEFORE_A_MARK, _AFTER_A_GLUED_MARK) for m in rx.finditer(plain)}
    found = {v for v in found if 20.0 <= v <= 3000.0}
    if len(found) > 1:
        found = {v for v in found if v in PIPE_SIZES}
    if len(found) != 1:
        return None
    if not (anywhere and named_first) and re.search(r"[^\W\d_]|@", _LABEL_WORDS.sub(" ", _A_MARK.sub(" ", plain))):
        return None
    mat = _MATERIAL.search(plain)
    return found.pop(), mat.group(1).replace("-", "").upper() if mat else None


def split_label(text):
    """
    A line that holds several facts ("P-12 D110 1:500", "110 mm HDPE L=33 m", "J-7 GL 78.40") as one text for each, written
    the way the reader knows them singly. None when it holds fewer than two, or anything besides.
    """
    rest, parts = _without_class(text), []
    for rx, form in _LABEL_PARTS:
        hit = rx.search(rest)
        if hit:
            parts.append(form(hit))
            rest = rest[:hit.start()] + " " + rest[hit.end():]
    if len(parts) < 2 or re.sub(r"[\s,;:/|()\[\]@=.-]+", "", rest):
        return None
    return [p for p in parts if p]


def size_from_layer(layer):
    """(diameter in mm, material or None) told by the name of a layer: DI_400, 110HDPE, W_PIPE_DI_K_7_200, PIPE200; else (None, None)."""
    s = _PIPE_CLASS.sub(" ", str(layer or "").replace("_", " "))
    m = re.search(rf"(?<![A-Z0-9])({_MAT})[\s-]*(\d{{2,4}})(?![0-9])", s, re.I)
    mat, dia = (m.group(1), m.group(2)) if m else (None, None)
    if not m:
        m = re.search(rf"(?<![0-9])(\d{{2,4}})\s*(?:MM)?[\s-]*({_MAT})(?![A-Z0-9])", s, re.I)
        dia, mat = (m.group(1), m.group(2)) if m else (None, None)
    if not m:
        m = re.search(r"(?:PIPE|SEWER|DIA|DN|MAIN|LINE)[\s-]*(\d{2,4})\s*(?:MM)?(?![A-Z0-9])", s, re.I) or re.search(r"(?<![0-9])(\d{2,4})\s*MM(?![A-Z0-9])", s, re.I)
        dia = m.group(1) if m else None
    return (int(dia), mat.replace("-", "") if mat else None) if dia and 25 <= int(dia) <= 3000 else (None, None)


def infer_material(dia_mm, raw_mat=None, domain="water"):
    """Normalize pipe material code cleanly for Water or Gravity Sewer."""
    if raw_mat:
        m = raw_mat.upper().strip()
        if m in ("HD", "HDPE", "PE"):
            return "HDPE"
        if m in ("DI", "D.I.", "DUCTILE"):
            return "DI"
        if m in ("CI", "C.I."):
            return "CI"
        if m in ("PVC", "UPVC", "U-PVC"):
            return "uPVC" if "U" in m else "PVC"
        if m in ("MS", "M.S."):
            return "MS"
        if m in ("RCC", "NP2", "NP3", "NP4"):
            return "RCC"
        if m in ("DWC", "SWG", "SW"):
            return m
        return m
    if domain == "sewer":
        if dia_mm is None:
            return "RCC"
        return "HDPE" if dia_mm <= 200 else "RCC"
    if dia_mm is None:
        return "HDPE"
    return "HDPE" if dia_mm <= 160 else "DI"
