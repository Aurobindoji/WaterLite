"""
WaterLite Universal v4.6 — Scanned Raster PDF Network Extractor (Tier 1 Built-In + Tier 2 Optional Vision AI).
Handles BOTH:
  - Color Scanned Engineering Maps (e.g., 300–600 DPI A0 drum scans with colored pipes, paper folds,
    handwritten pencil notes, trees, ponds, and title blocks)
  - Black & White Photocopy Scans (illumination-normalized adaptive ink corridor tracing)

Pipeline:
  Stage S0: Safe Pyramidal Rasterization (<= 4200 px working buffer, < 180 MB RAM even on 575 MP scans)
  Stage S1: Local Percentile Illumination Normalization (erases paper folds & uneven scanner lighting)
  Stage S2: Dual-Mode Pipe-Corridor Masking (Color HSV/Chroma + Brown/Blue Mains OR B&W Adaptive Ink),
            4-sided Title/Border Auto-Masking, EDT Solid-Blob Rejection (trees/logos), Hatch-Box Rejection
  Stage S3: Vectorized Zhang-Suen 1-Pixel Thinning -> Junction Cluster Centroids -> RDP Polyline Tracing
            -> Spur Pruning -> Directional Collinear Gap Bridging -> Degree-2 Collinear Chain Merging
            -> Dominant Pipe-Color Tagging
  Stage S4: Optical Readability Probe + Multi-Orientation (0°/180°) Title/Scale & Tile OCR
            (Built-in RapidOCR Mobile OR Optional PP-OCRv4 Server High-Accuracy ONNX when installed)
  Stage S5: Optional Heavy Vision AI Boost (`Qwen2.5-VL-3B-Instruct` via local `llama-server.exe` when
            enabled & downloaded) for Scale, Color->Dia Legend Mapping, OHT/ESR, and Degraded Text Recovery
  Stage S6: Canonical v4 North-UP Meters Output + Honest `scannedDiagnostics` Recommendation Payload
"""
import math
import os
import re
import time
from collections import Counter, defaultdict

import numpy as np
import pymupdf
from PIL import Image
from scipy import ndimage
from scipy.spatial import cKDTree

from .geometry import poly_len
from .matching import compute_components
from .ocr_fallback import check_ocr_status
from .planar_graph import inspect_scanned_raster_pdf
from .schema import build_canonical_network
from .vision_ai import (
    LocalQwenVLSession,
    _create_server_ocr_engine,
    analyze_network_crop_vlm,
    analyze_title_and_legend_vlm,
    inspect_vision_pack,
)

# =============================================================================
# STAGE S1–S3 CORE PRIMITIVES (PURE NUMPY + SCIPY.NDIMAGE — ZERO EXTRA BLOAT)
# =============================================================================

def _zhang_suen_thin(binary, max_iters=36):
    """Fast vectorized Zhang-Suen 1-pixel topological skeletonization."""
    img = (binary > 0).astype(np.uint8)
    p = np.pad(img, 1, mode="constant", constant_values=0)
    for _ in range(max_iters):
        changed = False
        for step in (0, 1):
            p2 = p[:-2, 1:-1]
            p3 = p[:-2, 2:]
            p4 = p[1:-1, 2:]
            p5 = p[2:, 2:]
            p6 = p[2:, 1:-1]
            p7 = p[2:, :-2]
            p8 = p[1:-1, :-2]
            p9 = p[:-2, :-2]
            c = p[1:-1, 1:-1]

            nb = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9
            tr = (
                ((p2 == 0) & (p3 == 1)).astype(np.uint8)
                + ((p3 == 0) & (p4 == 1)).astype(np.uint8)
                + ((p4 == 0) & (p5 == 1)).astype(np.uint8)
                + ((p5 == 0) & (p6 == 1)).astype(np.uint8)
                + ((p6 == 0) & (p7 == 1)).astype(np.uint8)
                + ((p7 == 0) & (p8 == 1)).astype(np.uint8)
                + ((p8 == 0) & (p9 == 1)).astype(np.uint8)
                + ((p9 == 0) & (p2 == 1)).astype(np.uint8)
            )
            if step == 0:
                cond = (
                    (c == 1) & (nb >= 2) & (nb <= 6) & (tr == 1)
                    & ((p2 * p4 * p6) == 0) & ((p4 * p6 * p8) == 0)
                )
            else:
                cond = (
                    (c == 1) & (nb >= 2) & (nb <= 6) & (tr == 1)
                    & ((p2 * p4 * p8) == 0) & ((p2 * p6 * p8) == 0)
                )
            if np.any(cond):
                p[1:-1, 1:-1][cond] = 0
                changed = True
        if not changed:
            break
    return p[1:-1, 1:-1]


def _rdp_simplify(pts, eps):
    """Iterative Ramer-Douglas-Peucker simplification (prevents RecursionError on long contours)."""
    n = len(pts)
    if n <= 2:
        return pts
    keep = [False] * n
    keep[0] = True
    keep[n - 1] = True
    stack = [(0, n - 1)]
    while stack:
        s_idx, e_idx = stack.pop()
        if e_idx <= s_idx + 1:
            continue
        x0, y0 = pts[s_idx]
        x1, y1 = pts[e_idx]
        dx, dy = x1 - x0, y1 - y0
        seg_l2 = dx * dx + dy * dy
        max_d = -1.0
        far_i = -1
        for i in range(s_idx + 1, e_idx):
            px, py = pts[i]
            if seg_l2 < 1e-9:
                d = math.hypot(px - x0, py - y0)
            else:
                t = max(0.0, min(1.0, ((px - x0) * dx + (py - y0) * dy) / seg_l2))
                d = math.hypot(px - (x0 + t * dx), py - (y0 + t * dy))
            if d > max_d:
                max_d = d
                far_i = i
        if max_d > eps and far_i > s_idx:
            keep[far_i] = True
            stack.append((s_idx, far_i))
            stack.append((far_i, e_idx))
    return [pts[i] for i in range(n) if keep[i]]


def _normalize_illumination(rgb):
    """Divide out smooth local paper brightness (88th percentile) to erase folds & scanner vignette."""
    h, w = rgb.shape[:2]
    ds = max(4, min(10, int(max(h, w) / 480)))
    small = rgb[::ds, ::ds, :].astype(np.float32) / 255.0
    bg_small = np.stack(
        [ndimage.percentile_filter(small[:, :, ch], percentile=88, size=15) for ch in range(3)],
        axis=-1,
    )
    bg = ndimage.zoom(bg_small, (h / float(bg_small.shape[0]), w / float(bg_small.shape[1]), 1), order=1)
    bg = bg[:h, :w, :]
    return np.clip((rgb.astype(np.float32) / 255.0) / np.maximum(bg, 0.35), 0.0, 1.0)


def _classify_color_family(r, g, b):
    """Map an RGB triple (0..1) to a clean human-readable pipe color family."""
    cmax = max(r, g, b)
    cmin = min(r, g, b)
    delta = cmax - cmin
    if delta < 0.075:
        return "black" if cmax < 0.45 else "gray"
    if cmax == r:
        hue = 60.0 * (((g - b) / delta) % 6.0)
    elif cmax == g:
        hue = 60.0 * (((b - r) / delta) + 2.0)
    else:
        hue = 60.0 * (((r - g) / delta) + 4.0)
    if hue < 18 or hue >= 345:
        return "brown" if cmax < 0.62 else "red"
    if hue < 45:
        return "brown" if cmax < 0.68 else "orange"
    if hue < 85:
        return "olive"
    if hue < 155:
        return "green"
    if hue < 205:
        return "cyan"
    if hue < 275:
        return "blue"
    return "pink"


def _detect_border_cuts(val, h, w):
    """Auto-detect outer scanner frame lines and top/bottom title strips (handles ~1° scanner skew!)."""
    dark_any = val < 0.72
    # Banded dilation along perpendicular axis catches slightly tilted (~1°) sheet divider bars
    h_band = ndimage.maximum_filter(dark_any, size=(9, 1))
    v_band = ndimage.maximum_filter(dark_any, size=(1, 9))
    row_fill = h_band.mean(axis=1)
    col_fill = v_band.mean(axis=0)

    top_cut = max(12, int(h * 0.018))
    bot_cut = h - max(12, int(h * 0.018))
    left_cut = max(12, int(w * 0.018))
    right_cut = w - max(12, int(w * 0.018))

    top_lines = np.where(row_fill[: int(h * 0.14)] > 0.38)[0]
    if len(top_lines) > 0:
        top_cut = max(top_cut, int(top_lines[-1]) + 8)
    bot_lines = np.where(row_fill[int(h * 0.88) :] > 0.38)[0]
    if len(bot_lines) > 0:
        bot_cut = min(bot_cut, int(h * 0.88) + int(bot_lines[0]) - 8)

    left_lines = np.where(col_fill[: int(w * 0.065)] > 0.38)[0]
    if len(left_lines) > 0:
        left_cut = max(left_cut, int(left_lines[-1]) + 8)
    right_lines = np.where(col_fill[int(w * 0.935) :] > 0.38)[0]
    if len(right_lines) > 0:
        right_cut = min(right_cut, int(w * 0.935) + int(right_lines[0]) - 8)

    return top_cut, bot_cut, left_cut, right_cut


def _extract_pipe_mask(norm_rgb, is_color_scan):
    """Build clean binary pipe-corridor mask for either Color Scans or B&W Photocopies."""
    h, w = norm_rgb.shape[:2]
    r, g, b = norm_rgb[:, :, 0], norm_rgb[:, :, 1], norm_rgb[:, :, 2]
    cmax = np.maximum(np.maximum(r, g), b)
    cmin = np.minimum(np.minimum(r, g), b)
    chroma = cmax - cmin
    val = cmax

    # Auto-check color ink presence on normalized image (don't trust JPEG RGB header alone!)
    sat_ratio = float(((chroma >= 0.14) & (val <= 0.92)).mean())
    use_color_mode = bool(is_color_scan and sat_ratio >= 0.0012)

    if use_color_mode:
        # Captures pink/magenta, olive-gold, red, orange, green, cyan, dark brown arterial mains,
        # AND pale blue-violet printed pipes while rejecting gray paper folds & pencil notes!
        pipe_raw = (
            ((chroma >= 0.14) & (val <= 0.94))
            | ((chroma >= 0.075) & (val <= 0.62))
            | ((b > r + 0.055) & (val <= 0.88) & (chroma >= 0.082))
        )
    else:
        # B&W Photocopy mode: dark ink on normalized paper (folds already divided out in Stage S1!)
        lum = 0.299 * r + 0.587 * g + 0.114 * b
        # Adaptive threshold: stay conservative so light scanner grain doesn't turn into ink
        dark_vals = lum[lum < 0.88]
        if len(dark_vals) > 200:
            thresh = float(np.clip(np.percentile(dark_vals, 58) + 0.08, 0.45, 0.78))
        else:
            thresh = 0.68
        pipe_raw = lum < thresh

    # Apply 4-sided title-block & sheet-border frame masking
    top_cut, bot_cut, left_cut, right_cut = _detect_border_cuts(val, h, w)
    pipe_raw[:top_cut, :] = False
    pipe_raw[bot_cut:, :] = False
    pipe_raw[:, :left_cut] = False
    pipe_raw[:, right_cut:] = False

    # Reject thick solid filled blobs (trees, logos, solid tanks, heavy title blocks) via EDT
    dist_tf = ndimage.distance_transform_edt(pipe_raw)
    max_pipe_half_w = 5.5 if use_color_mode else 4.8
    thick_core = dist_tf > max_pipe_half_w
    if np.any(thick_core):
        thick_blob = ndimage.binary_dilation(thick_core, iterations=7)
        pipe_raw[thick_blob] = False

    # Close 1-2px halftone/toner pinholes along continuous strokes
    pipe_closed = ndimage.binary_closing(pipe_raw, structure=np.ones((3, 3), dtype=bool))

    # Connected component filtering: drop small text characters, speckles & compact pond/building hatches
    lbl, n_cc = ndimage.label(pipe_closed, structure=np.ones((3, 3), dtype=int))
    slices = ndimage.find_objects(lbl)
    areas = np.bincount(lbl.ravel())
    min_span = 14 if use_color_mode else 18
    min_area = 18 if use_color_mode else 24

    keep = np.zeros(n_cc + 1, dtype=bool)
    for cid in range(1, n_cc + 1):
        sl = slices[cid - 1]
        if sl is None:
            continue
        bh = sl[0].stop - sl[0].start
        bw = sl[1].stop - sl[1].start
        span = max(bh, bw)
        area = int(areas[cid])
        if span < min_span or area < min_area:
            continue
        fill_ratio = area / float(max(1, bh * bw))
        # Reject compact filled/hatched rectangles (pond hatch, school icon, title boxes)
        if span < 120 and min(bh, bw) > 14 and fill_ratio > 0.36:
            continue
        # In B&W mode, also reject short blocky text clusters
        if not use_color_mode and span < 42 and fill_ratio > 0.28 and min(bh, bw) >= 10:
            continue
        keep[cid] = True

    pipe_clean = keep[lbl]
    return pipe_clean, use_color_mode, (top_cut, bot_cut, left_cut, right_cut)


def _skeleton_to_planar_graph(skel, norm_rgb, use_color_mode):
    """
    Convert 1-pixel topological skeleton into a clean planar graph with:
      1. Junction cluster centroids
      2. RDP simplified polyline edges
      3. Short dead-end spur pruning (< 12 px)
      4. Directional collinear gap bridging (heals text/fold breaks along straight streets!)
      5. Close-node welding & degree-2 collinear chain merging
      6. Dominant pipe color family sampling per edge
    """
    h, w = skel.shape
    kernel = np.array([[1, 1, 1], [1, 0, 1], [1, 1, 1]], dtype=np.uint8)
    nbr_cnt = ndimage.convolve(skel.astype(np.uint8), kernel, mode="constant", cval=0) * skel
    node_mask = (skel > 0) & ((nbr_cnt >= 3) | (nbr_cnt == 1))

    node_lbl, n_nodes_raw = ndimage.label(node_mask, structure=np.ones((3, 3), dtype=int))
    node_slices = ndimage.find_objects(node_lbl)
    node_xy = {}
    for nid in range(1, n_nodes_raw + 1):
        sl = node_slices[nid - 1]
        ys, xs = np.where(node_lbl[sl] == nid)
        node_xy[nid] = (float(sl[1].start + xs.mean()), float(sl[0].start + ys.mean()))

    branch_mask = (skel > 0) & (node_lbl == 0)
    br_lbl, n_br = ndimage.label(branch_mask, structure=np.ones((3, 3), dtype=int))
    br_slices = ndimage.find_objects(br_lbl)
    nbr_offs = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]

    raw_edges = []
    for bid in range(1, n_br + 1):
        sl = br_slices[bid - 1]
        if sl is None:
            continue
        ys, xs = np.where(br_lbl[sl] == bid)
        if len(ys) < 2:
            continue
        y0, x0 = sl[0].start, sl[1].start
        pix_set = set(zip((ys + y0).tolist(), (xs + x0).tolist()))

        touched = {}
        for py, px in pix_set:
            for dy, dx in nbr_offs:
                ny, nx = py + dy, px + dx
                if 0 <= ny < h and 0 <= nx < w:
                    nl = int(node_lbl[ny, nx])
                    if nl > 0:
                        touched.setdefault(nl, []).append((py, px))
        t_nids = list(touched.keys())
        if len(t_nids) < 2:
            continue

        start_nid, end_nid = t_nids[0], t_nids[1]
        cur = touched[start_nid][0]
        ordered = [cur]
        visited = {cur}
        while True:
            nxt = None
            for dy, dx in nbr_offs:
                cand = (cur[0] + dy, cur[1] + dx)
                if cand in pix_set and cand not in visited:
                    nxt = cand
                    break
            if nxt is None:
                break
            visited.add(nxt)
            ordered.append(nxt)
            cur = nxt

        # Sample dominant color family along the traced stroke pixels
        col_family = "neutral"
        if use_color_mode and len(ordered) >= 3:
            step = max(1, len(ordered) // 12)
            sample_cols = [norm_rgb[py, px] for py, px in ordered[::step]]
            med_rgb = np.median(np.array(sample_cols, dtype=np.float32), axis=0)
            col_family = _classify_color_family(float(med_rgb[0]), float(med_rgb[1]), float(med_rgb[2]))

        pts = [node_xy[start_nid]] + [(float(px), float(py)) for py, px in ordered] + [node_xy[end_nid]]
        simp = _rdp_simplify(pts, 1.8)
        plen = poly_len(simp)
        raw_edges.append({"u": start_nid, "v": end_nid, "pts": simp, "len_px": plen, "color_family": col_family})

    # 1. Iterative short dead-end spur pruning (< 12 px)
    edges = raw_edges
    for _ in range(2):
        deg = Counter()
        for e in edges:
            deg[e["u"]] += 1
            deg[e["v"]] += 1
        edges = [
            e for e in edges
            if not (e["len_px"] < 12.0 and (deg[e["u"]] == 1 or deg[e["v"]] == 1))
        ]

    # 2. Directional Collinear Gap Bridging (connect aligned degree-1 tips across <= 16 px text/fold breaks)
    deg = Counter()
    inc_edge = defaultdict(list)
    for idx, e in enumerate(edges):
        deg[e["u"]] += 1
        deg[e["v"]] += 1
        inc_edge[e["u"]].append(idx)
        inc_edge[e["v"]].append(idx)

    tips = [nid for nid, d in deg.items() if d == 1 and nid in node_xy]
    gaps_bridged = 0
    if len(tips) >= 2:
        tip_coords = np.array([node_xy[nid] for nid in tips], dtype=np.float64)
        tree = cKDTree(tip_coords)
        # Compute outward unit tangent vector for each tip
        tip_dir = {}
        for nid in tips:
            e = edges[inc_edge[nid][0]]
            pts = e["pts"]
            if e["u"] == nid:
                p_tip, p_in = pts[0], pts[min(1, len(pts) - 1)]
            else:
                p_tip, p_in = pts[-1], pts[max(0, len(pts) - 2)]
            vx, vy = p_tip[0] - p_in[0], p_tip[1] - p_in[1]
            mag = math.hypot(vx, vy)
            if mag > 1e-4:
                tip_dir[nid] = (vx / mag, vy / mag)

        used_tips = set()
        cand_pairs = []
        for i, nid_a in enumerate(tips):
            if nid_a not in tip_dir:
                continue
            xa, ya = node_xy[nid_a]
            dax, day = tip_dir[nid_a]
            for j in tree.query_ball_point((xa, ya), 16.0):
                if j <= i:
                    continue
                nid_b = tips[j]
                if nid_b not in tip_dir:
                    continue
                xb, yb = node_xy[nid_b]
                dx, dy = xb - xa, yb - ya
                dist = math.hypot(dx, dy)
                if dist < 1.5 or dist > 16.0:
                    continue
                ux, uy = dx / dist, dy / dist
                dbx, dby = tip_dir[nid_b]
                # Both tips should point roughly toward each other (cos >= 0.88 => <= 28 deg)
                dot_a = dax * ux + day * uy
                dot_b = -(dbx * ux + dby * uy)
                if dot_a >= 0.88 and dot_b >= 0.88:
                    ea = edges[inc_edge[nid_a][0]]
                    eb = edges[inc_edge[nid_b][0]]
                    same_col = (ea["color_family"] == eb["color_family"])
                    score = dist - (3.0 if same_col else 0.0)
                    cand_pairs.append((score, dist, nid_a, nid_b, ea["color_family"]))

        cand_pairs.sort(key=lambda t: t[0])
        for _, dist, nid_a, nid_b, col_f in cand_pairs:
            if nid_a in used_tips or nid_b in used_tips:
                continue
            used_tips.add(nid_a)
            used_tips.add(nid_b)
            edges.append({
                "u": nid_a,
                "v": nid_b,
                "pts": [node_xy[nid_a], node_xy[nid_b]],
                "len_px": dist,
                "color_family": col_f,
            })
            gaps_bridged += 1

    # 3. Degree-2 Collinear Chain Merging (merges segmented straight pipes into single clean pipes!)
    edges = _merge_degree2_chains(edges, node_xy)

    # 3B. Reject tilted outer sheet-border frame lines hugging the page perimeter!
    edges = _prune_outer_border_frame_edges(edges, node_xy, w, h)

    # 4. Reindex active nodes & deduplicate parallel micro-edges
    active_nids = sorted({nid for e in edges for nid in (e["u"], e["v"])})
    nid_to_idx = {nid: idx for idx, nid in enumerate(active_nids)}
    nodes_out = []
    for idx, nid in enumerate(active_nids):
        x, y = node_xy[nid]
        nodes_out.append({"idx": idx, "px": x, "py": y})

    seen_pair = set()
    edges_out = []
    for e in edges:
        iu = nid_to_idx[e["u"]]
        iv = nid_to_idx[e["v"]]
        if iu == iv or e["len_px"] < 2.5:
            continue
        key = (min(iu, iv), max(iu, iv), round(e["len_px"], 1))
        if key in seen_pair:
            continue
        seen_pair.add(key)
        edges_out.append({
            "u": iu,
            "v": iv,
            "pts_px": e["pts"],
            "len_px": e["len_px"],
            "color_family": e["color_family"],
        })

    return nodes_out, edges_out, gaps_bridged


def _merge_degree2_chains(edges, node_xy):
    """Merge degree-2 intermediate nodes so straight/smooth streets become single clean pipes."""
    adj = defaultdict(list)
    active = {}
    for i, e in enumerate(edges):
        active[i] = e
        adj[e["u"]].append(i)
        adj[e["v"]].append(i)

    next_eid = len(edges)
    merged_any = True
    while merged_any:
        merged_any = False
        for nid in list(adj.keys()):
            inc = [eid for eid in adj[nid] if eid in active]
            if len(inc) != 2:
                continue
            e1 = active[inc[0]]
            e2 = active[inc[1]]
            if e1["u"] == e1["v"] or e2["u"] == e2["v"]:
                continue
            # Only merge chains of matching color family when total length stays reasonable (< 420 px)
            if e1["color_family"] != e2["color_family"]:
                continue
            if (e1["len_px"] + e2["len_px"]) > 420.0:
                continue

            other1 = e1["v"] if e1["u"] == nid else e1["u"]
            other2 = e2["v"] if e2["u"] == nid else e2["u"]
            if other1 == other2:
                continue

            p1 = list(e1["pts"]) if e1["v"] == nid else list(reversed(e1["pts"]))
            p2 = list(e2["pts"]) if e2["u"] == nid else list(reversed(e2["pts"]))
            comb_pts = _rdp_simplify(p1 + p2[1:], 1.8)
            del active[inc[0]]
            del active[inc[1]]
            adj[nid] = []
            ne = {
                "u": other1,
                "v": other2,
                "pts": comb_pts,
                "len_px": poly_len(comb_pts),
                "color_family": e1["color_family"],
            }
            active[next_eid] = ne
            adj[other1].append(next_eid)
            adj[other2].append(next_eid)
            next_eid += 1
            merged_any = True

    return list(active.values())


def _prune_outer_border_frame_edges(edges, node_xy, w, h):
    """Reject tilted outer sheet-border frame lines & detached title-margin fragments hugging page edges."""
    if not edges:
        return edges
    mx = w * 0.065
    my = h * 0.085
    min_frame_len = min(w, h) * 0.06

    def _is_frame_edge(e):
        pts = e["pts"]
        if len(pts) < 2:
            return False
        x0, y0 = pts[0]
        x1, y1 = pts[-1]
        dx = abs(x1 - x0)
        dy = abs(y1 - y0)
        chord = math.hypot(dx, dy)
        straight = chord / max(e["len_px"], 1e-6)
        if e["len_px"] >= min_frame_len and straight >= 0.93:
            # Nearly vertical line hugging left or right sheet edge
            if dx <= dy * 0.12 and ((x0 < mx and x1 < mx) or (x0 > w - mx and x1 > w - mx)):
                return True
            # Nearly horizontal line hugging top or bottom sheet/title edge
            if dy <= dx * 0.12 and ((y0 < my and y1 < my) or (y0 > h - my and y1 > h - my)):
                return True
        return False

    kept = [e for e in edges if not _is_frame_edge(e)]

    # Also drop tiny disconnected border-margin fragments (<= 4 edges all sitting inside outer 6% strip)
    adj = defaultdict(list)
    for i, e in enumerate(kept):
        adj[e["u"]].append((e["v"], i))
        adj[e["v"]].append((e["u"], i))
    visited = set()
    drop_eids = set()
    for i, e in enumerate(kept):
        if e["u"] in visited:
            continue
        stack = [e["u"]]
        comp_nodes = set()
        comp_eids = set()
        while stack:
            cur = stack.pop()
            if cur in comp_nodes:
                continue
            comp_nodes.add(cur)
            visited.add(cur)
            for nb, eid in adj[cur]:
                comp_eids.add(eid)
                if nb not in comp_nodes:
                    stack.append(nb)
        if len(comp_eids) <= 4:
            all_in_margin = all(
                (node_xy[n][0] < mx or node_xy[n][0] > w - mx or node_xy[n][1] < my or node_xy[n][1] > h - my)
                for n in comp_nodes
                if n in node_xy
            )
            if all_in_margin:
                drop_eids.update(comp_eids)

    return [e for i, e in enumerate(kept) if i not in drop_eids]


# =============================================================================
# STAGE S4–S5: MULTI-ORIENTATION OCR + OPTIONAL HEAVY VISION AI (QWEN2.5-VL)
# =============================================================================

_SCALE_RE = re.compile(r"(?:SCALE\s*[:=\-]?\s*)?1\s*[:/]\s*(\d{3,5})\b", re.I)
_GL_RE = re.compile(r"(?:GL|RL|EL)?\s*[:=\-]?\s*(\d{2,3}\.\d{1,3})\b", re.I)
_JUNC_RE = re.compile(r"\b(?:J|JN|MH|N)[-_]?\d{1,4}\b", re.I)
_DIA_RE = re.compile(r"(?:Ø|DIA|HD|HDPE|DI|PVC|RCC|CI|GI)[-_:\s]*(\d{2,4})\b|\b(\d{2,4})\s*MM\b", re.I)
_OHT_RE = re.compile(r"\b(?:OHT|ESR|OHSR|CWR|TANK|T)[-_]?\d{0,3}\b", re.I)


def _get_ocr_engine_for_scan(pack_info, prefer_server=False):
    """
    Use fast built-in RapidOCR Mobile (~0.5s/tile) by default so scanned PDFs open in ~20s!
    Only instantiate heavy 194 MB PP-OCRv4 Server ONNX when explicitly requested (`prefer_server=True`).
    """
    if prefer_server and pack_info and pack_info.get("ocrServerReady"):
        srv = _create_server_ocr_engine(pack_info)
        if srv is not None:
            return srv, "vision-pack-server-hq"
    st = check_ocr_status()
    if st.get("available"):
        try:
            from .ocr_fallback import _get_engine
            eng = _get_engine()
            if eng is not None:
                return eng, "builtin-rapidocr-mobile"
        except Exception:
            pass
    return None, "none"


def _run_ocr_on_pil(engine, pil_img):
    """Run RapidOCR (v1 tuple or v2+ result object) on a PIL image and return (text, score, box_h_px, cx, cy)."""
    if engine is None:
        return []
    arr = np.asarray(pil_img.convert("RGB"))
    try:
        raw = engine(arr)
    except Exception:
        return []
    out = []
    if not raw:
        return out
    # Support both RapidOCR v1 `(res_list, elapse)` and v2+ `RapidOCROutput(boxes, txts, scores)`
    if isinstance(raw, tuple):
        res = raw[0] or []
        for item in res:
            box, txt, score = item[0], str(item[1]).strip(), float(item[2])
            if not txt or score < 0.35:
                continue
            xs = [float(pt[0]) for pt in box]
            ys = [float(pt[1]) for pt in box]
            out.append((txt, score, min(max(ys) - min(ys), max(xs) - min(xs)), 0.5 * (min(xs) + max(xs)), 0.5 * (min(ys) + max(ys))))
    elif hasattr(raw, "txts") and raw.txts is not None:
        boxes = getattr(raw, "boxes", None) or []
        scores = getattr(raw, "scores", None) or []
        for box, txt, score in zip(boxes, raw.txts, scores):
            t = str(txt).strip()
            sc = float(score)
            if not t or sc < 0.35:
                continue
            xs = [float(pt[0]) for pt in box]
            ys = [float(pt[1]) for pt in box]
            out.append((t, sc, min(max(ys) - min(ys), max(xs) - min(xs)), 0.5 * (min(xs) + max(xs)), 0.5 * (min(ys) + max(ys))))
    return out


def _probe_title_and_tiles_ocr(page, engine, w_pt, h_pt, cuts_norm, active_nodes_pdf, for_vlm=False):
    """
    Fast title block probe (0° & 180° auto-flip detection!) + representative high-DPI network crops.
    When `for_vlm=True`, skips redundant heavy tile OCR because Qwen2.5-VL reads the 4 crops directly (~40s total!).
    """
    top_f, bot_f = cuts_norm[0], cuts_norm[1]
    if top_f > 0.03:
        title_rect = pymupdf.Rect(0, 0, w_pt, h_pt * min(0.14, top_f + 0.02))
    elif bot_f < 0.96:
        title_rect = pymupdf.Rect(0, h_pt * max(0.85, bot_f - 0.02), w_pt, h_pt)
    else:
        title_rect = pymupdf.Rect(w_pt * 0.55, h_pt * 0.80, w_pt, h_pt)

    sc_t = min(1536.0 / max(title_rect.width, 1.0), 720.0 / max(title_rect.height, 1.0), 3.0)
    pix_t = page.get_pixmap(matrix=pymupdf.Matrix(sc_t, sc_t), clip=title_rect, alpha=False)
    title_img = Image.frombytes("RGB", [pix_t.width, pix_t.height], pix_t.samples)

    upside_down = False
    scale_denom = None
    domain_hint = None
    title_texts = []

    if engine is not None:
        toks_0 = _run_ocr_on_pil(engine, title_img)
        toks_180 = _run_ocr_on_pil(engine, title_img.rotate(180))
        score_0 = sum(s * len(t) for t, s, _, _, _ in toks_0)
        score_180 = sum(s * len(t) for t, s, _, _, _ in toks_180)
        if score_180 > score_0 * 1.15 and score_180 > 8.0:
            upside_down = True
            title_img = title_img.rotate(180)
            chosen_t = toks_180
        else:
            chosen_t = toks_0
        title_texts = [t for t, _, _, _, _ in chosen_t]
        joined_t = " ".join(title_texts)
        m_sc = _SCALE_RE.search(joined_t)
        if m_sc:
            val_d = int(m_sc.group(1))
            if 100 <= val_d <= 25000:
                scale_denom = val_d
        if re.search(r"\b(SEWER|SEWERAGE|MANHOLE|DRAINAGE|STP)\b", joined_t, re.I):
            domain_hint = "sewer"
        elif re.search(r"\b(WATER\s*SUPPLY|OHT|DMA|DISTRIBUTION|ZONING|INDEX\s*PLAN)\b", joined_t, re.I):
            domain_hint = "water"

    # Select representative high-density crops across active network nodes (2 quick tiles for fast pass, 4 for VLM)
    sample_crops = []
    text_heights = []
    found_juncs = []
    found_gls = []
    found_dias = []
    found_ohts = []

    if active_nodes_pdf:
        xs = np.array([p[0] for p in active_nodes_pdf], dtype=np.float64)
        ys = np.array([p[1] for p in active_nodes_pdf], dtype=np.float64)
        n_tiles = 4 if for_vlm else 2
        q_pts = [
            (float(np.percentile(xs, qx)), float(np.percentile(ys, qy)))
            for qx in (25, 50, 75)
            for qy in (25, 55, 80)
        ]
        tree = cKDTree(np.column_stack([xs, ys]))
        tile_span_pt = max(140.0, min(w_pt, h_pt) * 0.14)
        scored_tiles = []
        for cx, cy in q_pts:
            cnt = len(tree.query_ball_point((cx, cy), tile_span_pt * 0.5))
            if cnt > 0:
                scored_tiles.append((cnt, cx, cy))
        scored_tiles.sort(reverse=True)

        tile_max_px = 768.0 if for_vlm else 900.0
        for _, cx, cy in scored_tiles[:n_tiles]:
            rx0 = max(0.0, cx - tile_span_pt * 0.5)
            ry0 = max(0.0, cy - tile_span_pt * 0.5)
            rx1 = min(w_pt, cx + tile_span_pt * 0.5)
            ry1 = min(h_pt, cy + tile_span_pt * 0.5)
            rect = pymupdf.Rect(rx0, ry0, rx1, ry1)
            sc_c = min(tile_max_px / max(rect.width, 1.0), tile_max_px / max(rect.height, 1.0), 4.0)
            pix_c = page.get_pixmap(matrix=pymupdf.Matrix(sc_c, sc_c), clip=rect, alpha=False)
            cim = Image.frombytes("RGB", [pix_c.width, pix_c.height], pix_c.samples)
            if upside_down:
                cim = cim.rotate(180)
            sample_crops.append((rect, cim, sc_c))

            if engine is not None and not for_vlm:
                toks = _run_ocr_on_pil(engine, cim)
                for txt, _, bh, tx, ty in toks:
                    text_heights.append(bh)
                    if _JUNC_RE.search(txt):
                        found_juncs.append(txt)
                    m_gl = _GL_RE.search(txt)
                    if m_gl:
                        v = float(m_gl.group(1))
                        if 5.0 <= v <= 2500.0:
                            found_gls.append((v, rx0 + (rect.width - tx / sc_c if upside_down else tx / sc_c), ry0 + (rect.height - ty / sc_c if upside_down else ty / sc_c)))
                    m_d = _DIA_RE.search(txt)
                    if m_d:
                        dv = int(m_d.group(1) or m_d.group(2))
                        if 50 <= dv <= 2000:
                            found_dias.append(dv)
                    if _OHT_RE.search(txt):
                        found_ohts.append((txt, rx0 + (rect.width - tx / sc_c if upside_down else tx / sc_c), ry0 + (rect.height - ty / sc_c if upside_down else ty / sc_c)))

    med_txt_h = round(float(np.median(text_heights)), 1) if text_heights else 0.0
    return {
        "scale_denom": scale_denom,
        "upside_down": upside_down,
        "domain_hint": domain_hint,
        "title_texts": title_texts[:12],
        "median_text_h_px": med_txt_h,
        "found_juncs": found_juncs,
        "found_gls": found_gls,
        "found_dias": found_dias,
        "found_ohts": found_ohts,
        "title_img": title_img,
        "sample_crops": sample_crops,
    }


# =============================================================================
# PUBLIC ENTRY POINT: EXTRACT SCANNED RASTER PDF NETWORK
# =============================================================================

def extract_scanned_pdf_network(
    pdf_path,
    page_index=0,
    domain_override=None,
    vision_pack_dir=None,
    use_vision_ai=False,
    ocr_mode="auto",
):
    """
    Extract a planar hydraulic network from a scanned image-only PDF:
      1. Runs built-in zero-download Color-Corridor / B&W Illumination-Normalized Tracer FIRST.
      2. Runs bundled RapidOCR (or PP-OCRv4 Server ONNX when Vision Pack is installed) on title/scale & tiles.
      3. When `use_vision_ai=True` and Qwen2.5-VL-3B Vision Pack is installed, runs local multimodal AI
         on title/legend & dense crops to recover scale, color->dia legend, OHTs, and degraded text.
      4. Returns full Canonical v4 Network + honest `scannedDiagnostics` for WaterLite UI!
    """
    t0 = time.time()
    doc = pymupdf.open(pdf_path)
    if doc.is_encrypted:
        doc.close()
        raise ValueError("PDF is password-protected / encrypted and cannot be extracted.")
    if len(doc) == 0:
        doc.close()
        raise ValueError("PDF contains 0 pages.")
    if page_index < 0 or page_index >= len(doc):
        page_index = 0
    page = doc[page_index]
    page_count = len(doc)
    w_pt, h_pt = float(page.rect.width), float(page.rect.height)

    scan_meta = inspect_scanned_raster_pdf(doc, page, 0, 0) or {
        "imageWidth": int(w_pt * 2),
        "imageHeight": int(h_pt * 2),
        "megapixels": round((w_pt * h_pt * 4) / 1e6, 1),
        "effectiveDpi": 150.0,
        "isColor": True,
    }
    pack_info = inspect_vision_pack(vision_pack_dir)

    # Stage S0: Safe Pyramidal Rasterization (max 4000 px long side -> fast & < 180 MB RAM!)
    work_long = min(4000.0, float(max(scan_meta["imageWidth"], scan_meta["imageHeight"], 1600)))
    work_scale = work_long / max(w_pt, h_pt, 1.0)
    pix = page.get_pixmap(matrix=pymupdf.Matrix(work_scale, work_scale), alpha=False)
    rgb = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
    h_px, w_px = rgb.shape[:2]

    # Stage S1 & S2: Illumination Normalization + Pipe Corridor Masking
    norm_rgb = _normalize_illumination(rgb)
    pipe_clean, use_color_mode, cuts = _extract_pipe_mask(norm_rgb, scan_meta.get("isColor", True))

    # Stage S3: 1-Pixel Topological Skeleton -> Clean Planar Graph
    skel = _zhang_suen_thin(pipe_clean)
    raw_nodes, raw_edges, gaps_bridged = _skeleton_to_planar_graph(skel, norm_rgb, use_color_mode)

    # Convert pixel coords to upright PDF points
    px_to_pt_x = w_pt / float(w_px)
    px_to_pt_y = h_pt / float(h_px)
    active_nodes_pdf = [(n["px"] * px_to_pt_x, n["py"] * px_to_pt_y) for n in raw_nodes]

    # Stage S4: Fast Multi-Orientation Local OCR (Built-in RapidOCR Mobile ~1-2s; never blocks 10+ min on Server ONNX!)
    ocr_engine, ocr_backend_lbl = (None, "none")
    if ocr_mode != "off":
        ocr_engine, ocr_backend_lbl = _get_ocr_engine_for_scan(pack_info, prefer_server=False)

    cuts_norm = (cuts[0] / float(h_px), cuts[1] / float(h_px))
    ocr_probe = _probe_title_and_tiles_ocr(
        page,
        ocr_engine,
        w_pt,
        h_pt,
        cuts_norm,
        active_nodes_pdf,
        for_vlm=bool(use_vision_ai and pack_info.get("vlmReady")),
    )

    scale_denom = ocr_probe["scale_denom"]
    upside_down = ocr_probe["upside_down"]
    domain = domain_override if domain_override in ("water", "sewer") else (ocr_probe["domain_hint"] or "water")
    color_legend_dia = {}
    vlm_used = False
    vlm_status = "not_requested"
    vlm_title = None
    vlm_extra_juncs = 0
    vlm_extra_ohts = []

    # Stage S5: Optional Heavy Vision AI Boost (`Qwen2.5-VL-3B-Instruct` via local `llama-server.exe`)
    if use_vision_ai and pack_info.get("vlmReady"):
        with LocalQwenVLSession(pack_info) as vlm:
            if vlm.ready:
                vlm_used = True
                vlm_status = f"{pack_info.get('activeModel') or 'qwen3-4b'}-local"
                t_res = analyze_title_and_legend_vlm(vlm, ocr_probe["title_img"])
                # If sheet wasn't already flipped by OCR, also check 180-deg upright title to catch upside-down scans!
                vlm_flipped_crops = False
                if not upside_down:
                    t0_title = str((t_res or {}).get("title") or "")
                    t0_scale = (t_res or {}).get("scale_denom")
                    if (t_res or {}).get("upside_down") or not t0_scale or len(t0_title) < 20:
                        t_res_180 = analyze_title_and_legend_vlm(vlm, ocr_probe["title_img"].rotate(180))
                        t180_title = str((t_res_180 or {}).get("title") or "")
                        t180_scale = (t_res_180 or {}).get("scale_denom")
                        score_0 = len(t0_title) + (30 if t0_scale else 0)
                        score_180 = len(t180_title) + (30 if t180_scale else 0)
                        if score_180 > score_0 + 6:
                            t_res = t_res_180
                            upside_down = True
                            vlm_flipped_crops = True
                if t_res:
                    raw_t = t_res.get("title")
                    if isinstance(raw_t, str):
                        vlm_title = re.sub(r"[<>\"'\r\n\t]+", " ", raw_t).strip()[:160] or None
                    if isinstance(t_res.get("scale_denom"), (int, float)) and 100 <= int(t_res["scale_denom"]) <= 25000:
                        scale_denom = int(t_res["scale_denom"])
                    if domain_override not in ("water", "sewer") and t_res.get("domain") in ("water", "sewer"):
                        domain = t_res["domain"]
                    if isinstance(t_res.get("upside_down"), bool) and t_res["upside_down"]:
                        upside_down = True
                    if isinstance(t_res.get("color_legend"), dict):
                        for ck, dv in t_res["color_legend"].items():
                            try:
                                d_int = int(dv)
                                clean_ck = re.sub(r"[^a-z0-9_\- ]", "", str(ck).strip().lower())[:20]
                                if clean_ck and 50 <= d_int <= 2000:
                                    color_legend_dia[clean_ck] = d_int
                            except Exception:
                                pass

                # Analyze top 3 dense network crops with Qwen2.5-VL for degraded labels / OHTs (~55s total!)
                for rect, cim, _ in ocr_probe["sample_crops"][:3]:
                    crop_for_vlm = cim.rotate(180) if vlm_flipped_crops else cim
                    c_res = analyze_network_crop_vlm(vlm, crop_for_vlm, domain=domain)
                    if not c_res:
                        continue
                    for oht_name in (c_res.get("oht_tanks") or []):
                        if oht_name:
                            clean_oht = re.sub(r"[^A-Za-z0-9._/\-\s]", "", str(oht_name)).strip()[:18]
                            if clean_oht:
                                vlm_extra_ohts.append((clean_oht, 0.5 * (rect.x0 + rect.x1), 0.5 * (rect.y0 + rect.y1)))
                    for j_obj in (c_res.get("junctions") or []):
                        if isinstance(j_obj, dict) and j_obj.get("gl") is not None:
                            try:
                                gv = float(j_obj["gl"])
                                if 5.0 <= gv <= 2500.0:
                                    vlm_extra_juncs += 1
                                    ocr_probe["found_gls"].append((gv, 0.5 * (rect.x0 + rect.x1), 0.5 * (rect.y0 + rect.y1)))
                            except Exception:
                                pass
                    for p_obj in (c_res.get("pipes") or []):
                        if isinstance(p_obj, dict) and p_obj.get("dia_mm") is not None:
                            try:
                                dv = int(p_obj["dia_mm"])
                                if 50 <= dv <= 2000:
                                    ocr_probe["found_dias"].append(dv)
                            except Exception:
                                pass
            else:
                vlm_status = f"error: {vlm.error or 'startup_failed'}"
    elif use_vision_ai and not pack_info.get("vlmReady"):
        vlm_status = "pack_not_installed"

    # Compute real-world meters per PDF point (from detected 1:xxxx engineering scale OR sensible A0 default)
    if scale_denom:
        # 1 PDF pt = 1/72 inch = 0.0254/72 m on paper; multiply by scale denominator!
        scale_m_per_pt = (float(scale_denom) / 72.0) * 0.0254
    else:
        # Uncalibrated fallback (~1:1500 typical A0 sheet; user can calibrate exact 2-point scale in Studio!)
        scale_m_per_pt = (1500.0 / 72.0) * 0.0254

    # Stage S6: Build Canonical v4 Nodes & Edges in North-UP Cartesian Meters
    prefix_n = "MH-" if domain == "sewer" else "J-"
    prefix_p = "CO-" if domain == "sewer" else "P-"
    default_dia = int(Counter(ocr_probe["found_dias"]).most_common(1)[0][0]) if ocr_probe["found_dias"] else (200 if domain == "sewer" else 110)

    nodes = []
    for i, n in enumerate(raw_nodes):
        pdf_x = n["px"] * px_to_pt_x
        pdf_y = n["py"] * px_to_pt_y
        nodes.append({
            "id": f"N{i + 1}",
            "type": "manhole" if domain == "sewer" else "junction",
            "label": f"{prefix_n}{i + 1}",
            "cad_label": "",
            "label_source": "auto",
            "x": round(pdf_x * scale_m_per_pt, 4),
            "y": round((h_pt - pdf_y) * scale_m_per_pt, 4),
            "pdf_x": round(pdf_x, 3),
            "pdf_y": round(pdf_y, 3),
            "gl": None,
            "gl_source": "missing",
            "il": None,
            "depth": None,
        })

    # Attach any OCR/VLM-recovered GLs & OHT tanks to nearest traced node
    gl_attached = 0
    oht_attached = 0
    if nodes:
        n_pdf_arr = np.array([(n["pdf_x"], n["pdf_y"]) for n in nodes], dtype=np.float64)
        ntree = cKDTree(n_pdf_arr)
        snap_r = max(25.0, min(w_pt, h_pt) * 0.025)
        for gv, gx, gy in ocr_probe["found_gls"]:
            dist, ni = ntree.query((gx, gy))
            if dist <= snap_r and nodes[ni]["gl"] is None:
                nodes[ni]["gl"] = round(float(gv), 2)
                nodes[ni]["gl_source"] = "vision_ai" if vlm_used else "ocr"
                gl_attached += 1
        all_ohts = list(ocr_probe["found_ohts"]) + vlm_extra_ohts
        for oht_lbl, ox, oy in all_ohts:
            dist, ni = ntree.query((ox, oy))
            if dist <= snap_r * 2.0 and nodes[ni]["type"] != "tank":
                nodes[ni]["type"] = "tank"
                nodes[ni]["label"] = oht_lbl[:18]
                nodes[ni]["label_source"] = "vision_ai" if vlm_used else "ocr"
                oht_attached += 1

    color_counts = Counter()
    edges = []
    for i, e in enumerate(raw_edges):
        pdf_pts = [(px * px_to_pt_x, py * px_to_pt_y) for px, py in e["pts_px"]]
        m_pts = [(round(px * scale_m_per_pt, 4), round((h_pt - py) * scale_m_per_pt, 4)) for px, py in pdf_pts]
        len_m = round(max(0.5, poly_len(m_pts)), 3)
        cf = e["color_family"]
        color_counts[cf] += 1
        dia_mm = color_legend_dia.get(cf, default_dia)
        mat = "RCC" if domain == "sewer" else ("DI" if dia_mm > 200 else "HDPE")
        edges.append({
            "id": f"P{i + 1}",
            "u": e["u"],
            "v": e["v"],
            "label": f"{prefix_p}{i + 1}",
            "label_source": "auto",
            "pts": m_pts,
            "pdf_pts": [(round(px, 3), round(py, 3)) for px, py in pdf_pts],
            "geom_len_m": len_m,
            "length_m": len_m,
            "text_len_m": None,
            "dia_mm": dia_mm,
            "material": mat,
            "slope": None,
            "layer": f"SCAN_{cf.upper()}",
        })

    components = compute_components(nodes, edges)
    doc.close()

    # Build Honest `scannedDiagnostics` + Proactive Optional Vision AI Pack Recommendation
    total_km = round(sum(e["length_m"] for e in edges) / 1000.0, 2)
    readable_cnt = len(ocr_probe["found_juncs"]) + len(ocr_probe["found_gls"]) + len(ocr_probe["found_dias"])
    med_h_px = ocr_probe["median_text_h_px"]
    tiny_blur_text = (med_h_px > 0 and med_h_px < 9.0) or (readable_cnt < 5 and scan_meta["megapixels"] > 80.0)
    recommend_pack = (not pack_info["installed"]) and (readable_cnt < 25 or not scale_denom or not use_color_mode or upside_down)

    active_vlm_lbl = pack_info.get("activeModelLabel") or "Qwen3-VL-4B-Instruct"
    if pack_info["installed"] and vlm_used:
        reason_hi = f"{active_vlm_lbl} स्थानीय Vision AI सक्रिय रूप से चला — {len(nodes):,} नोड्स, {len(edges):,} पाइप ({total_km} km), स्केल={'1:' + str(scale_denom) if scale_denom else 'अनुमानित'}।"
        reason_en = f"Local {active_vlm_lbl} Vision AI ran locally — {len(nodes):,} nodes, {len(edges):,} pipes ({total_km} km), scale={'1:' + str(scale_denom) if scale_denom else 'estimated'}."
    elif pack_info["installed"] and not vlm_used:
        reason_hi = f"आपका स्थानीय Vision AI ({active_vlm_lbl}) ऑफ़लाइन तैयार है — धुंधले टेक्स्ट, स्केल, लेजेंड रंग→डाया मैपिंग व OHT पहचान के लिए नीचे '{active_vlm_lbl} से निकालें' दबाएँ।"
        reason_en = f"Your local Vision AI ({active_vlm_lbl}) is installed offline — click 'Extract with {active_vlm_lbl}' below for scale, legend color-to-diameter mapping, OHTs & degraded text."
    elif tiny_blur_text:
        reason_hi = (
            f"बिल्ट-इन स्कैन इंजन ने {len(nodes):,} नोड्स व {len(edges):,} पाइप ({total_km} km) निकाल लिए हैं। "
            "चूँकि इस बड़ी स्कैन शीट में छोटे लेबल बहुत सूक्ष्म/धुंधले हैं, बेहतर स्केल, लेजेंड व धुंधले टेक्स्ट पढ़ने के लिए "
            "वैकल्पिक Heavy Vision AI Pack (~2.8 GB — एक बार डाउनलोड, फिर 100% ऑफ़लाइन) उपयोग करें, या GL के लिए सिंगल-ज़ोन स्कैन / GL CSV जोड़ें।"
        )
        reason_en = (
            f"Built-in Scan Engine traced {len(nodes):,} nodes & {len(edges):,} pipes ({total_km} km). "
            "Small labels on this large sheet are faint/tiny — download the optional Heavy Vision AI Pack (~2.8 GB, 1-time download, 100% offline thereafter) "
            "for scale/legend/degraded label reading, or attach a Single-Zone scan / GL CSV for elevations."
        )
    else:
        reason_hi = (
            f"बिल्ट-इन स्कैन इंजन ने {len(nodes):,} नोड्स व {len(edges):,} पाइप ({total_km} km) ट्रेस किए। "
            "तिरछे/फोटोकॉपी टेक्स्ट, लेजेंड रंग→डाया मैपिंग और उच्च OCR शुद्धता के लिए वैकल्पिक Heavy Vision AI Pack (~2.8 GB) डाउनलोड कर सकते हैं।"
        )
        reason_en = (
            f"Built-in Scan Engine traced {len(nodes):,} nodes & {len(edges):,} pipes ({total_km} km). "
            "For tilted/photocopied text, legend color-to-diameter mapping & higher OCR accuracy, you can optionally download the Heavy Vision AI Pack (~2.8 GB)."
        )

    scanned_diag = {
        "isScanned": True,
        "mode": "color_corridor" if use_color_mode else "bw_photocopy",
        "isColor": bool(use_color_mode),
        "imageWidth": int(scan_meta["imageWidth"]),
        "imageHeight": int(scan_meta["imageHeight"]),
        "megapixels": float(scan_meta["megapixels"]),
        "effectiveDpi": float(scan_meta["effectiveDpi"]),
        "workWidth": int(w_px),
        "workHeight": int(h_px),
        "tracedNodes": len(nodes),
        "tracedLinks": len(edges),
        "totalLengthKm": total_km,
        "gapsBridged": gaps_bridged,
        "componentsCount": len(components),
        "detectedScale": f"1:{scale_denom}" if scale_denom else None,
        "upsideDownDetected": bool(upside_down),
        "colorFamilies": dict(color_counts.most_common(6)),
        "colorLegendApplied": color_legend_dia,
        "ocrEngineUsed": ocr_backend_lbl,
        "vlmUsed": vlm_used,
        "vlmStatus": vlm_status,
        "vlmModel": pack_info.get("activeModel"),
        "vlmModelLabel": pack_info.get("activeModelLabel"),
        "vlmTitle": vlm_title,
        "medianTextHeightPx": med_h_px,
        "readableLabelsCount": readable_cnt,
        "glRecoveredCount": gl_attached,
        "ohtRecoveredCount": oht_attached,
        "tinyBlurText": bool(tiny_blur_text),
        "visionPackInstalled": bool(pack_info["installed"]),
        "visionPackOcrReady": bool(pack_info["ocrServerReady"]),
        "visionPackVlmReady": bool(pack_info["vlmReady"]),
        "recommendVisionPack": bool(recommend_pack),
        "recommendationReasonHi": reason_hi,
        "recommendationReasonEn": reason_en,
    }

    metrics = {
        "extractionMode": "scanned_vision_ai" if vlm_used else "scanned_builtin_tracer",
        "pageWidthPt": round(w_pt, 2),
        "pageHeightPt": round(h_pt, 2),
        "pageIndex": page_index,
        "pageCount": page_count,
        "gapsBridged": gaps_bridged,
        "scannedDiagnostics": scanned_diag,
    }
    ocr_info = {
        "available": ocr_engine is not None,
        "backend": ocr_backend_lbl,
        "used": ocr_engine is not None or vlm_used,
        "mode": "scanned_vlm_plus_ocr" if vlm_used else "scanned_tile_ocr",
        "recoveredNodes": gl_attached + oht_attached + vlm_extra_juncs,
        "recoveredPipes": len(color_legend_dia),
        "cropsRun": len(ocr_probe["sample_crops"]),
    }

    return build_canonical_network(
        source_file=os.path.basename(pdf_path),
        source_kind="pdf",
        domain=domain,
        nodes=nodes,
        edges=edges,
        components=components,
        scale_m_per_unit=scale_m_per_pt,
        elapsed_s=time.time() - t0,
        metrics=metrics,
        zones=[],
        ocr_info=ocr_info,
    )
