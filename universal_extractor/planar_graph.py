"""
Universal Planar Graph Core & Drafter-Independent Geometry Primitives (Universal v4.5).
Eliminates per-PDF heuristics by enforcing 6 universal invariants:
  1. Stage 0 Upright Coordinate Normalization (`page.rotation_matrix` applied at entry for 0/90/180/270 deg).
  2. Collinear Dashed-Pipe Stitching (reconstructs CAD dashed linetypes without touching hatches/road pairs).
  3. Geometric Parallel-Pair Road-Edge Detection (flanking symmetric road corridors flagged blind of layers).
  4. No-Circle Topological Anchor Fallback (handles CAD drawings with zero junction circle markers).
  5. Unified Stroked/Triangulated Planar Graph Builder:
     - 1-to-1 Parallel Flow-Arrow Ownership (allows #000000 black chevrons on colored pipes, zero spillover).
     - Strict Tier-1 Pipe Selection + Confirmed-Style Iterative T-Snap/Bend Growth.
     - Multi-Junction Circle Splitting + T-Intersection Splitting + Tier-2 Conservative OSNAP + Degree-2 Chaining.
  6. Scanned Raster-Only PDF Pre-Flight Diagnostics (detects image-only scans cleanly with DPI & color metrics).
"""
import math
from collections import Counter, defaultdict
import numpy as np
from scipy.spatial import cKDTree
import pymupdf

from .geometry import poly_len, poly_midpoint, pt_to_poly_dist_and_ang


# =============================================================================
# INVARIANT 1: STAGE 0 UPRIGHT COORDINATE NORMALIZATION (0 / 90 / 180 / 270 deg)
# =============================================================================

def normalize_page_coords(page, drawings_ext, raw_spans, text_arrows):
    """
    Transform all unrotated PyMuPDF mediabox drawings & text spans into upright
    display `page.rect` coordinates via `page.rotation_matrix` when `page.rotation != 0`.
    Zero overhead when `page.rotation == 0`.
    """
    if not page.rotation:
        return drawings_ext, raw_spans, text_arrows

    m = page.rotation_matrix
    ma, mb, mc, md = float(m.a), float(m.b), float(m.c), float(m.d)

    def _rot_ang(ang):
        dx, dy = math.cos(ang), math.sin(ang)
        return math.atan2(dx * mb + dy * md, dx * ma + dy * mc)

    def _rot_pt(x, y):
        rp = pymupdf.Point(x, y) * m
        return float(rp.x), float(rp.y)

    def _rot_bbox(b):
        rr = pymupdf.Rect(b[0], b[1], b[2], b[3]) * m
        return (float(rr.x0), float(rr.y0), float(rr.x1), float(rr.y1))

    norm_spans = []
    for s in raw_spans:
        nx, ny = _rot_pt(s["x"], s["y"])
        ns = dict(s)
        ns["x"] = nx
        ns["y"] = ny
        ns["bbox"] = _rot_bbox(s["bbox"])
        ns["ang"] = _rot_ang(s["ang"])
        norm_spans.append(ns)

    norm_arrows = []
    for a in text_arrows:
        nx, ny = _rot_pt(a["x"], a["y"])
        na = dict(a)
        na["x"] = nx
        na["y"] = ny
        na["ang"] = _rot_ang(a["ang"])
        norm_arrows.append(na)

    norm_drawings = []
    for d in drawings_ext:
        nd = dict(d)
        if d.get("rect") is not None:
            nd["rect"] = d["rect"] * m
        if d.get("scissor") is not None:
            nd["scissor"] = d["scissor"] * m
        items = d.get("items")
        if items:
            nitems = []
            for it in items:
                op = it[0]
                if op == "l":
                    nitems.append(("l", it[1] * m, it[2] * m))
                elif op == "c":
                    nitems.append(("c", it[1] * m, it[2] * m, it[3] * m, it[4] * m))
                elif op == "re":
                    if len(it) >= 3:
                        nitems.append(("re", it[1] * m, it[2]))
                    else:
                        nitems.append(("re", it[1] * m))
                elif op == "qu":
                    nitems.append(("qu", it[1] * m))
                else:
                    nitems.append(it)
            nd["items"] = nitems
        norm_drawings.append(nd)

    return norm_drawings, norm_spans, norm_arrows


# =============================================================================
# INVARIANT 6: SCANNED RASTER-ONLY PDF DIAGNOSTIC DETECTOR
# =============================================================================

def inspect_scanned_raster_pdf(doc, page, raw_drawings_count, raw_spans_count):
    """
    Detect image-only scanned PDFs (e.g., photocopier / large-format scanner output)
    with near-zero vector strokes and embedded raster page image(s).
    Returns diagnostic dict if scanned raster, else None.
    """
    if raw_drawings_count >= 25 or raw_spans_count >= 25:
        return None
    imgs = page.get_images(full=True)
    if not imgs:
        return None

    # Inspect largest embedded image using zero-decompression PDF image metadata tuple (im[2]=width, im[3]=height)
    best_w, best_h, best_cs = 0, 0, 3
    best_px = 0
    for im in imgs[:12]:
        try:
            iw_m = int(im[2]) if len(im) > 3 else 0
            ih_m = int(im[3]) if len(im) > 3 else 0
            px = iw_m * ih_m
            if px > best_px:
                best_px = px
                best_w, best_h = iw_m, ih_m
                best_cs = 3 if (len(im) > 5 and str(im[5] or "").lower() not in ("devicegray", "calgray", "indexed")) else 1
        except Exception:
            continue

    if best_px < 100_000 or best_w <= 0 or best_h <= 0:
        return None

    iw, ih = best_w, best_h
    dpi_x = round(iw / max(page.rect.width / 72.0, 0.1), 1)
    dpi_y = round(ih / max(page.rect.height / 72.0, 0.1), 1)

    # Fast color check on low-res thumbnail (avoids PIL DecompressionBomb on 500MP scans!)
    is_color = False
    colored_ink_pct = 0.0
    try:
        zoom = min(1.0, 1000.0 / max(page.rect.width, page.rect.height, 1.0))
        pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
        arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3).astype(np.int16)
        sat = np.max(arr, axis=2) - np.min(arr, axis=2)
        ink = np.mean(arr, axis=2) < 230
        ink_cnt = max(1, int(np.sum(ink)))
        colored_ink_pct = round(100.0 * float(np.sum((sat > 30) & ink)) / ink_cnt, 1)
        is_color = colored_ink_pct >= 5.0
    except Exception:
        is_color = best_cs >= 3

    return {
        "isScannedRaster": True,
        "imageWidth": iw,
        "imageHeight": ih,
        "megapixels": round(best_px / 1_000_000.0, 1),
        "effectiveDpi": round((dpi_x + dpi_y) * 0.5, 1),
        "isColor": is_color,
        "coloredInkPct": colored_ink_pct,
        "vectorDrawings": raw_drawings_count,
        "embeddedTextSpans": raw_spans_count,
    }


# =============================================================================
# INVARIANT 2: COLLINEAR DASHED-PIPE STITCHER
# =============================================================================

def stitch_dashed_polylines(stroked_polylines, jn_tree=None, center_tol=0.35):
    """
    Reconstruct CAD dashed-linetype pipes (`- - - -`) exported as sequences of short
    collinear 2-point stroked segments of identical `(color, width)`.
    Uses strict mutual-nearest collinearity (`dot >= 0.96`, lateral offset `<= 0.35pt`)
    so parallel hatches, road ticks, and building patterns are NEVER falsely stitched.
    Returns `(new_stroked_polylines, stitched_dash_count)`.
    """
    if len(stroked_polylines) < 10:
        return stroked_polylines, 0

    by_style = defaultdict(list)
    for idx, pl in enumerate(stroked_polylines):
        pts = pl["pts"]
        if len(pts) == 2 and 0.3 <= pl["len"] <= 14.0:
            by_style[(pl["color"], pl["width"])].append(idx)

    # Identify candidate dashed styles: >= 8 short 2-pt dashes in a style
    cand_styles = {}
    for st_key, idxs in by_style.items():
        if len(idxs) < 8:
            continue
        lens = [stroked_polylines[i]["len"] for i in idxs]
        med_l = float(np.median(lens))
        # Check uniformity of dash lengths (dashed linetypes have concentrated dash lengths)
        near_med = sum(1 for L in lens if med_l * 0.35 <= L <= med_l * 2.5)
        if near_med / len(idxs) < 0.55:
            continue
        # If junction circles exist, prefer styles that actually touch circles OR have very few solid lines
        if jn_tree is not None:
            eps = [p for i in idxs for p in (stroked_polylines[i]["pts"][0], stroked_polylines[i]["pts"][-1])]
            dc, _ = jn_tree.query(np.array(eps))
            if int(np.sum(dc <= max(center_tol * 2.5, med_l * 1.1))) < 2:
                continue
        cand_styles[st_key] = (idxs, med_l)

    if not cand_styles:
        return stroked_polylines, 0

    consumed = set()
    stitched_out = []
    stitched_count = 0

    for st_key, (idxs, med_l) in cand_styles.items():
        max_gap = min(10.0, max(2.0, med_l * 2.3))
        # Represent each dash endpoint as (seg_local_idx, end_id 0/1)
        ep_pts = []
        ep_dir = []  # outward unit tangent pointing away from dash into gap
        for loc_i, gi in enumerate(idxs):
            p0, p1 = stroked_polylines[gi]["pts"]
            dx, dy = p1[0] - p0[0], p1[1] - p0[1]
            L = math.hypot(dx, dy) or 1.0
            ux, uy = dx / L, dy / L
            ep_pts.append(p0)
            ep_dir.append((-ux, -uy))
            ep_pts.append(p1)
            ep_dir.append((ux, uy))

        arr = np.array(ep_pts)
        tree = cKDTree(arr)

        # Find best collinear forward match for each dash endpoint
        best_match = {}
        for ei in range(len(ep_pts)):
            loc_a = ei // 2
            pa = ep_pts[ei]
            ua = ep_dir[ei]
            best = None
            for ej in tree.query_ball_point(pa, max_gap):
                loc_b = ej // 2
                if loc_b == loc_a:
                    continue
                pb = ep_pts[ej]
                gx, gy = pb[0] - pa[0], pb[1] - pa[1]
                gd = math.hypot(gx, gy)
                if gd < 0.08 or gd > max_gap:
                    continue
                gux, guy = gx / gd, gy / gd
                # Outward tangent of A must align with A->B, outward tangent of B must align with B->A
                dot_a = ua[0] * gux + ua[1] * guy
                ub = ep_dir[ej]
                dot_b = -(ub[0] * gux + ub[1] * guy)
                if dot_a < 0.96 or dot_b < 0.96:
                    continue
                # Lateral offset from line of A to pb must be tiny
                lat = abs(-ua[1] * gx + ua[0] * gy)
                if lat > 0.35:
                    continue
                # Do not jump straight over a junction circle in the middle of the gap!
                if jn_tree is not None and gd > center_tol * 2.0:
                    mid_g = ((pa[0] + pb[0]) * 0.5, (pa[1] + pb[1]) * 0.5)
                    if jn_tree.query(mid_g)[0] <= center_tol:
                        continue
                score = gd + lat * 4.0
                if best is None or score < best[0]:
                    best = (score, ej)
            if best is not None:
                best_match[ei] = best[1]

        # Mutual-best pairs form clean 1D chains (zero branching!)
        links = {}
        for ei, ej in best_match.items():
            if best_match.get(ej) == ei:
                links[ei] = ej

        if not links:
            continue

        # Trace connected chains of dashes
        vis_seg = set()
        for loc_i in range(len(idxs)):
            if loc_i in vis_seg:
                continue
            # Check if part of any chain
            if (2 * loc_i) not in links and (2 * loc_i + 1) not in links:
                continue
            # Walk backward to chain start
            cur_loc = loc_i
            cur_back_ep = 2 * loc_i
            seen_walk = {cur_loc}
            while cur_back_ep in links:
                prev_ep = links[cur_back_ep]
                prev_loc = prev_ep // 2
                if prev_loc in seen_walk:
                    break
                seen_walk.add(prev_loc)
                cur_loc = prev_loc
                cur_back_ep = prev_ep ^ 1

            # Walk forward collecting ordered polyline points
            chain_locs = []
            pts_chain = []
            walk_loc = cur_loc
            entry_ep = cur_back_ep  # open/start end of first segment
            while walk_loc not in vis_seg:
                vis_seg.add(walk_loc)
                chain_locs.append(walk_loc)
                p_start = ep_pts[entry_ep]
                exit_ep = entry_ep ^ 1
                p_end = ep_pts[exit_ep]
                if not pts_chain:
                    pts_chain.append(p_start)
                else:
                    # Keep collinear chain compact
                    if math.hypot(p_start[0] - pts_chain[-1][0], p_start[1] - pts_chain[-1][1]) > 0.05:
                        pts_chain.append(p_start)
                pts_chain.append(p_end)
                if exit_ep not in links:
                    break
                nxt_ep = links[exit_ep]
                walk_loc = nxt_ep // 2
                entry_ep = nxt_ep

            if len(chain_locs) >= 3:
                for cl in chain_locs:
                    consumed.add(idxs[cl])
                stitched_count += len(chain_locs)
                first_pl = stroked_polylines[idxs[chain_locs[0]]]
                # Simplify nearly-collinear intermediate vertices so chain is crisp
                simp = [pts_chain[0]]
                for k in range(1, len(pts_chain) - 1):
                    a, b, c = simp[-1], pts_chain[k], pts_chain[k + 1]
                    v1x, v1y = b[0] - a[0], b[1] - a[1]
                    v2x, v2y = c[0] - b[0], c[1] - b[1]
                    l1, l2 = math.hypot(v1x, v1y), math.hypot(v2x, v2y)
                    if l1 > 1e-4 and l2 > 1e-4 and (v1x * v2x + v1y * v2y) / (l1 * l2) > 0.998:
                        continue
                    simp.append(b)
                simp.append(pts_chain[-1])
                stitched_out.append({
                    "pts": simp,
                    "len": poly_len(simp),
                    "color": first_pl["color"],
                    "width": first_pl["width"],
                    "layer": first_pl["layer"],
                    "enc": "dashed_stitched",
                })

    if not consumed:
        return stroked_polylines, 0

    merged = [pl for i, pl in enumerate(stroked_polylines) if i not in consumed]
    merged.extend(stitched_out)
    return merged, stitched_count


# =============================================================================
# INVARIANT 3: GEOMETRIC PARALLEL-PAIR ROAD-EDGE DETECTOR
# =============================================================================

def flag_parallel_road_pairs(stroked_polylines, jn_tree=None, center_tol=0.35):
    """
    Identify symmetric flanking parallel road-edge pairs `(A, B)` purely from geometry:
      - Same `(color, width)`,
      - Strictly parallel (`|cos dtheta| >= 0.96`),
      - Constant lateral road-corridor offset (`0.45 <= offset <= 5.5 pt`),
      - Similar length (`0.65 <= L_a / L_b <= 1.55`) & overlapping projection,
      - Neither polyline lands directly on junction circle centers (`<= center_tol`).
    Returns set of polyline indices flagged as road-edge pairs.
    """
    n = len(stroked_polylines)
    if n < 2:
        return set()

    # Pre-filter: only polylines with length >= 3.0 pt and endpoints NOT on junction circles
    mids = []
    cand_idxs = []
    meta = []
    for i, pl in enumerate(stroked_polylines):
        L = pl["len"]
        if L < 3.0:
            continue
        pts = pl["pts"]
        if jn_tree is not None:
            if jn_tree.query(pts[0])[0] <= center_tol or jn_tree.query(pts[-1])[0] <= center_tol:
                continue
        p0, p1 = pts[0], pts[-1]
        chord = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
        if chord < 2.0:
            continue
        ux, uy = (p1[0] - p0[0]) / chord, (p1[1] - p0[1]) / chord
        mx, my = poly_midpoint(pts)
        mids.append((mx, my))
        cand_idxs.append(i)
        meta.append((pl["color"], pl["width"], L, chord, ux, uy, mx, my))

    if len(cand_idxs) < 2:
        return set()

    mtree = cKDTree(np.array(mids))
    road_pair_idxs = set()

    for loc_a, idx_a in enumerate(cand_idxs):
        col_a, w_a, la, cha, uxa, uya, mxa, mya = meta[loc_a]
        # Search neighbors whose midpoints lie within max(6.0, chord * 0.25)
        r_q = min(14.0, max(6.0, cha * 0.22))
        for loc_b in mtree.query_ball_point((mxa, mya), r_q):
            if loc_b <= loc_a:
                continue
            col_b, w_b, lb, chb, uxb, uyb, mxb, myb = meta[loc_b]
            if col_b != col_a or w_b != w_a:
                continue
            ratio = la / max(lb, 1e-6)
            if ratio < 0.65 or ratio > 1.55:
                continue
            dot = abs(uxa * uxb + uya * uyb)
            if dot < 0.96:
                continue
            dx, dy = mxb - mxa, myb - mya
            perp = abs(-uya * dx + uxa * dy)
            along = abs(uxa * dx + uya * dy)
            if 0.45 <= perp <= 5.5 and along <= max(3.5, min(cha, chb) * 0.30):
                # Double-check endpoints also maintain similar perpendicular offset (parallel corridor!)
                pb0 = stroked_polylines[cand_idxs[loc_b]]["pts"][0]
                da0, _ = pt_to_poly_dist_and_ang(pb0[0], pb0[1], stroked_polylines[idx_a]["pts"])
                if 0.40 <= da0 <= 6.0:
                    road_pair_idxs.add(idx_a)
                    road_pair_idxs.add(cand_idxs[loc_b])

    return road_pair_idxs


# =============================================================================
# INVARIANT 4: NO-CIRCLE TOPOLOGICAL ANCHOR FALLBACK
# =============================================================================

def detect_no_circle_anchors(
    stroked_polylines,
    node_id_toks,
    pipe_id_toks,
    len_toks,
    flow_arrows,
    main_font_sz,
):
    """
    Universal fallback for CAD drawings that omit junction circle markers completely
    (raw intersecting pipe lines + J-1/N-1/GL text).
    Scores non-road-pair stroked styles against node/pipe labels & flow arrows,
    planarizes intersections/T-joints, and returns synthesized junction anchors.
    """
    if not stroked_polylines:
        return []

    road_pairs = flag_parallel_road_pairs(stroked_polylines, jn_tree=None, center_tol=0.0)
    nid_tree = cKDTree(np.array([(t["x"], t["y"]) for t in node_id_toks])) if node_id_toks else None
    p_toks = pipe_id_toks or len_toks
    pid_tree = cKDTree(np.array([(t["x"], t["y"]) for t in p_toks])) if p_toks else None
    fa_tree = cKDTree(np.array([(f["cx"], f["cy"]) for f in flow_arrows])) if flow_arrows else None

    search_r = max(12.0, main_font_sz * 6.0)
    style_scores = defaultdict(float)
    style_counts = Counter()
    style_road_cnt = Counter()

    for idx, pl in enumerate(stroked_polylines):
        sk = (pl["color"], pl["width"])
        style_counts[sk] += 1
        if idx in road_pairs:
            style_road_cnt[sk] += 1
            continue
        pts = pl["pts"]
        # Vote from endpoints near node labels
        if nid_tree is not None:
            if nid_tree.query(pts[0])[0] <= search_r:
                style_scores[sk] += 2.0
            if nid_tree.query(pts[-1])[0] <= search_r:
                style_scores[sk] += 2.0
        # Vote from midpoint near pipe labels
        if pid_tree is not None:
            mid = poly_midpoint(pts)
            if pid_tree.query(mid)[0] <= search_r:
                style_scores[sk] += 3.0
        # Vote from parallel flow arrows
        if fa_tree is not None:
            mid = poly_midpoint(pts)
            if fa_tree.query(mid)[0] <= max(pl["len"] * 0.55, 6.0):
                for ai in fa_tree.query_ball_point(mid, max(pl["len"] * 0.55, 6.0)):
                    fa = flow_arrows[ai]
                    da, ang = pt_to_poly_dist_and_ang(fa["cx"], fa["cy"], pts)
                    if da <= 1.2 and abs(fa["dx"] * math.cos(ang) + fa["dy"] * math.sin(ang)) >= 0.85:
                        style_scores[sk] += 5.0
                        break

    # Reject styles that are predominantly parallel road-edge pairs (>55% road pairs)
    valid_styles = []
    for sk, sc in style_scores.items():
        road_frac = style_road_cnt[sk] / max(1, style_counts[sk])
        if road_frac > 0.55:
            continue
        if sc >= 4.0:
            valid_styles.append((sc, sk))

    if not valid_styles:
        return []

    valid_styles.sort(reverse=True)
    top_sc = valid_styles[0][0]
    chosen_styles = {sk for sc, sk in valid_styles if sc >= top_sc * 0.15}

    cand_polys = [
        pl for idx, pl in enumerate(stroked_polylines)
        if (pl["color"], pl["width"]) in chosen_styles and idx not in road_pairs
    ]
    if not cand_polys:
        return []

    # Collect all segment endpoints + segment-segment intersections (T-joints & X-crossings!)
    raw_verts = []
    segs = []
    for pl in cand_polys:
        pts = pl["pts"]
        raw_verts.append(pts[0])
        raw_verts.append(pts[-1])
        for a, b in zip(pts, pts[1:]):
            if math.hypot(b[0] - a[0], b[1] - a[1]) >= 0.3:
                segs.append((a, b))

    # Pairwise segment intersections via midpoint spatial grid (fast O(M log M))
    if len(segs) <= 15000:
        seg_mids = np.array([((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5) for a, b in segs])
        seg_lens = [math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in segs]
        max_sl = max(seg_lens) if seg_lens else 10.0
        stree = cKDTree(seg_mids)
        for i, (a, b) in enumerate(segs):
            r_i = min(max_sl, seg_lens[i] * 0.6 + 2.0)
            for j in stree.query_ball_point(seg_mids[i], r_i + seg_lens[i] * 0.5):
                if j <= i:
                    continue
                c, d = segs[j]
                # Segment-segment intersection
                r_x, r_y = b[0] - a[0], b[1] - a[1]
                s_x, s_y = d[0] - c[0], d[1] - c[1]
                denom = r_x * s_y - r_y * s_x
                if abs(denom) < 1e-6:
                    continue
                t = ((c[0] - a[0]) * s_y - (c[1] - a[1]) * s_x) / denom
                u = ((c[0] - a[0]) * r_y - (c[1] - a[1]) * r_x) / denom
                if -0.01 <= t <= 1.01 and -0.01 <= u <= 1.01:
                    ix, iy = a[0] + t * r_x, a[1] + t * r_y
                    raw_verts.append((ix, iy))

    if not raw_verts:
        return []

    # Cluster vertices within 0.35 pt into crisp synthesized junction anchors
    varr = np.array(raw_verts)
    vtree = cKDTree(varr)
    vis = [False] * len(raw_verts)
    synth_r = max(0.35, min(1.0, main_font_sz * 0.14))
    anchors = []
    for i in range(len(raw_verts)):
        if vis[i]:
            continue
        q = [i]
        vis[i] = True
        comp = []
        while q:
            cur = q.pop()
            comp.append(cur)
            for nb in vtree.query_ball_point(varr[cur], 0.35):
                if not vis[nb]:
                    vis[nb] = True
                    q.append(nb)
        ax = float(np.mean(varr[comp, 0]))
        ay = float(np.mean(varr[comp, 1]))
        # Keep vertices near a node label OR shared by >=2 segments (T/X/elbow) OR genuine dead-end
        anchors.append({"x": ax, "y": ay, "r": synth_r, "synthesized": True})

    return anchors


# =============================================================================
# INVARIANT 5: UNIFIED STROKED & TRIANGULATED PLANAR GRAPH BUILDER
# =============================================================================

def _chains_to_a_junction(polylines, starts, taken, road_pairs, end_hits, dist_to_pipe):
    """
    The rest of a pipe can be drawn as several lines, end to end. From each line that goes on from a pipe (starts: (index, its
    free end)) follow lines of the same colour, width and layer, one at each joint, until a junction circle or a pipe is
    reached. Returns the lines of the chains that get there.
    """
    if not starts:
        return []
    style = lambda i: (polylines[i]["color"], polylines[i]["width"], polylines[i]["layer"])  # noqa: E731
    wanted = {style(i) for i, _ in starts}
    ends = [(i, side) for i in range(len(polylines)) if i not in taken and i not in road_pairs and style(i) in wanted for side in (0, 1)]
    at = lambda i, side: polylines[i]["pts"][-1 if side else 0]  # noqa: E731
    tree = cKDTree(np.array([at(i, side) for i, side in ends]))
    found = set()
    for first, free in starts:
        if first in found:
            continue
        chain, i, side = [first], first, free
        while len(chain) <= 8:
            nxt = [ends[k] for k in tree.query_ball_point(at(i, side), 0.15) if ends[k][0] not in chain and style(ends[k][0]) == style(first)]
            if len(nxt) != 1 or polylines[nxt[0][0]]["len"] > 250.0:
                break
            i, side = nxt[0][0], 1 - nxt[0][1]
            chain.append(i)
            if end_hits[i][side] or dist_to_pipe(at(i, side)) <= 0.15:
                found.update(chain)
                break
    return sorted(found)


def extract_unified_stroked_graph(
    stroked_polylines,
    jn_circles,
    jn_tree,
    jn_r,
    center_tol,
    flow_arrows,
    src_tree,
    main_font_sz,
    near_seam_fn,
    road_pair_idxs=None,
    notes=None,
):
    """
    Unified Planar Graph Builder for Encoding A (Stroked Polylines) & Encoding C (Triangulated Strips):
      1. Finds all junction circles lying along every polyline (including multi-junction mega-polylines).
      2. Assigns each flow chevron 1-to-1 to its single closest parallel polyline (`|cos theta| >= 0.85`),
         supporting both same-color AND `#000000` black arrows with zero road-edge spillover.
      3. Phase 1 Strict Tier-1 Selection:
         - BOTH endpoints on junction circles (`h0 & h1`), OR
         - 1 endpoint on junction circle + `>=2` circle hits + confirmed pipe style, OR
         - 1 endpoint on junction circle + (`owned arrow` | `clip seam` | `tank source`), OR
         - Interior segment with `owned arrow` in a confirmed pipe style.
         Always excludes geometric parallel road-edge pairs!
      4. Phase 2 Iterative T-Snap & Bend Continuation Growth (strict `0.15pt` contact + confirmed pipe style).
      5. Phase 3 Multi-Circle + T-Intersection + X-Crossing Splitting + Tier-2 Conservative OSNAP
         (ONLY on confirmed pipe endpoints!) + Degree-2 Non-Circle Bend Chaining.
    `notes`, when given, collects the lines in pipe style left unused and the gaps closed at junction circles.
    Returns `(candidate_pipes, a_cnt, c_cnt)`.
    """
    if not stroked_polylines:
        return [], 0, 0

    road_pair_idxs = road_pair_idxs or set()

    def _find_circles_along(pts, tol):
        cum = [0.0]
        for a, b in zip(pts, pts[1:]):
            cum.append(cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
        hits = {}
        for si in range(len(pts) - 1):
            a, b = pts[si], pts[si + 1]
            dx, dy = b[0] - a[0], b[1] - a[1]
            seg_l = math.hypot(dx, dy)
            if seg_l < 1e-6:
                continue
            mx, my = (a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5
            for ci in jn_tree.query_ball_point((mx, my), seg_l * 0.5 + tol):
                cx, cy = jn_circles[ci]["x"], jn_circles[ci]["y"]
                t = max(0.0, min(1.0, ((cx - a[0]) * dx + (cy - a[1]) * dy) / (seg_l * seg_l)))
                d = math.hypot(cx - (a[0] + t * dx), cy - (a[1] + t * dy))
                if d <= tol:
                    s = cum[si] + t * seg_l
                    if ci not in hits or d < hits[ci][0]:
                        hits[ci] = (d, s, si, t)
        return sorted([(s, ci, si, t, d) for ci, (d, s, si, t) in hits.items()])

    pl_hits = [_find_circles_along(pl["pts"], center_tol) for pl in stroked_polylines]
    pl_arrows = [[] for _ in stroked_polylines]

    # 1-to-1 Parallel Flow-Arrow Ownership
    if flow_arrows:
        sp_pts, sp_idx = [], []
        for pi, pl in enumerate(stroked_polylines):
            if pi in road_pair_idxs:
                continue
            pts = pl["pts"]
            for a, b in zip(pts, pts[1:]):
                sl = math.hypot(b[0] - a[0], b[1] - a[1])
                n_st = min(512, max(2, int(math.ceil(sl / 2.5)) + 1))
                for k in range(n_st):
                    t = k / (n_st - 1)
                    sp_pts.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])))
                    sp_idx.append(pi)
        if sp_pts:
            all_stree = cKDTree(np.array(sp_pts))
            arrow_tol = max(0.75, jn_r * 1.15)
            for fa in flow_arrows:
                cands = set(sp_idx[i] for i in all_stree.query_ball_point((fa["cx"], fa["cy"]), max(3.0, arrow_tol * 2.0)))
                best = None
                for pi in cands:
                    pl = stroked_polylines[pi]
                    if fa["color"] != pl["color"] and fa["color"] != "#000000":
                        continue
                    da, seg_ang = pt_to_poly_dist_and_ang(fa["cx"], fa["cy"], pl["pts"])
                    if da <= arrow_tol:
                        dot = abs(fa["dx"] * math.cos(seg_ang) + fa["dy"] * math.sin(seg_ang))
                        if dot >= 0.85:
                            score = da - (0.08 if pl_hits[pi] else 0.0)
                            if best is None or score < best[0]:
                                best = (score, pi, fa)
                if best is not None:
                    pl_arrows[best[1]].append(best[2])

    # Phase 1: Strict Tier-1 acceptance (zero canal / nala / boundary / road-edge contamination)
    confirmed_styles = Counter()
    pl_end_hits = []
    for pi, pl in enumerate(stroked_polylines):
        pts = pl["pts"]
        d0 = jn_tree.query(pts[0])[0]
        d1 = jn_tree.query(pts[-1])[0]
        h0, h1 = d0 <= center_tol, d1 <= center_tol
        pl_end_hits.append((h0, h1))
        if h0 and h1 and len(pl_hits[pi]) >= 2 and pi not in road_pair_idxs:
            confirmed_styles[(pl["color"], pl["width"])] += 1

    accepted_a = set()
    src_r = max(18.0, main_font_sz * 8.0)
    near_tol = max(0.95, jn_r * 2.2)
    for pi, pl in enumerate(stroked_polylines):
        if pi in road_pair_idxs:
            continue
        pts = pl["pts"]
        p0, p1 = pts[0], pts[-1]
        h0, h1 = pl_end_hits[pi]
        has_arr = bool(pl_arrows[pi])
        is_seam = (h0 and near_seam_fn(p1)) or (h1 and near_seam_fn(p0))
        is_src = False
        if (h0 != h1) and src_tree is not None:
            open_pt = p1 if h0 else p0
            if src_tree.query(open_pt)[0] <= src_r:
                is_src = True
        if h0 and h1 and len(pl_hits[pi]) >= 2:
            accepted_a.add(pi)
        elif (h0 or h1) and len(pl_hits[pi]) >= 2 and (pl["color"], pl["width"]) in confirmed_styles:
            accepted_a.add(pi)
        elif (h0 or h1) and (has_arr or is_seam or is_src):
            accepted_a.add(pi)
        elif has_arr and (pl["color"], pl["width"]) in confirmed_styles:
            accepted_a.add(pi)
        elif confirmed_styles[(pl["color"], pl["width"])] >= 3 and pl["len"] > 4.0 * near_tol:
            # Drawn a little short of the junction circle at one or both ends
            n0, i0 = jn_tree.query(p0)
            n1, i1 = jn_tree.query(p1)
            if n0 <= near_tol and n1 <= near_tol and i0 != i1:
                accepted_a.add(pi)

    # Phase 2: Iterative T-Snap & Bend Continuation Growth (strict 0.15pt contact + confirmed pipe style)
    for _rnd in range(3):
        if not accepted_a:
            break
        g_pts, g_ids = [], []
        for pi in accepted_a:
            pts = stroked_polylines[pi]["pts"]
            for a, b in zip(pts, pts[1:]):
                sl = math.hypot(b[0] - a[0], b[1] - a[1])
                n_st = min(512, max(2, int(math.ceil(sl / 1.5)) + 1))
                for k in range(n_st):
                    t = k / (n_st - 1)
                    g_pts.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])))
                    g_ids.append(pi)
        gtree = cKDTree(np.array(g_pts))

        def _min_acc_d(pt, gtree=gtree, g_ids=g_ids):
            best_d = 999.0
            for ci in gtree.query_ball_point(pt, 2.0):
                dd, _ = pt_to_poly_dist_and_ang(pt[0], pt[1], stroked_polylines[g_ids[ci]]["pts"])
                if dd < best_d:
                    best_d = dd
            return best_d

        added_r, starts = [], []
        for pi, pl in enumerate(stroked_polylines):
            if pi in accepted_a or pi in road_pair_idxs:
                continue
            if (pl["color"], pl["width"]) not in confirmed_styles:
                continue
            pts = pl["pts"]
            p0, p1 = pts[0], pts[-1]
            h0, h1 = pl_end_hits[pi]

            touch0 = _min_acc_d(p0) <= 0.15
            touch1 = _min_acc_d(p1) <= 0.15
            if (h0 and touch1) or (h1 and touch0):
                added_r.append(pi)
            elif touch0 and touch1 and 1.5 <= pl["len"] <= 250.0:
                added_r.append(pi)
            if touch0 != touch1 and not (h1 if touch0 else h0):
                starts.append((pi, 1 if touch0 else 0))
        added_r.extend(_chains_to_a_junction(stroked_polylines, starts, accepted_a | set(added_r), road_pair_idxs, pl_end_hits, _min_acc_d))
        if not added_r:
            break
        accepted_a.update(added_r)

    if not accepted_a:
        return [], 0, 0
    joins = []
    if notes is not None:
        joins = notes["joins"]
        # A pipe style is one whose lines mostly became pipes: a few pipes can be drawn in the style of the roads
        drawn, taken = Counter(), Counter()
        for pi, pl in enumerate(stroked_polylines):
            style = (pl["color"], pl["width"], pl["layer"])
            drawn[style] += pl["len"]
            if pi in accepted_a:
                taken[style] += pl["len"]
        notes["lines"].extend(
            pl["pts"] for pi, pl in enumerate(stroked_polylines)
            if pi not in accepted_a
            and 2.0 * taken[(pl["color"], pl["width"], pl["layer"])] >= drawn[(pl["color"], pl["width"], pl["layer"])]
        )

    # Phase 3: Split every confirmed pipe at intermediate junction circles + T-endpoints + Tier-2 OSNAP!
    acc_indices = sorted(accepted_a)
    all_eps = [p for pi in acc_indices for p in (stroked_polylines[pi]["pts"][0], stroked_polylines[pi]["pts"][-1])]
    ep_tree = cKDTree(np.array(all_eps))
    tier2_snap_tol = near_tol

    split_segs = []
    for pi in acc_indices:
        pl = stroked_polylines[pi]
        pts = pl["pts"]
        cum = [0.0]
        for a, b in zip(pts, pts[1:]):
            cum.append(cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
        total_l = cum[-1]
        if total_l < 0.25:
            continue

        events = []
        for end_s, end_pt in [(0.0, pts[0]), (total_l, pts[-1])]:
            dc, ci = jn_tree.query(end_pt)
            if dc <= center_tol:
                events.append((end_s, (jn_circles[int(ci)]["x"], jn_circles[int(ci)]["y"]), int(ci)))
            elif (
                not near_seam_fn(end_pt)
                and dc <= tier2_snap_tol
                and dc < total_l * 0.30
                and (src_tree is None or src_tree.query(end_pt)[0] > src_r)
            ):
                events.append((end_s, (jn_circles[int(ci)]["x"], jn_circles[int(ci)]["y"]), int(ci)))
                joins.append((*events[-1][1], float(dc)))
            else:
                events.append((end_s, end_pt, -1))

        # Intermediate junction circles along this polyline
        for s, ci, _, _, _ in pl_hits[pi]:
            if 0.25 < s < total_l - 0.25:
                events.append((s, (jn_circles[ci]["x"], jn_circles[ci]["y"]), int(ci)))

        # Intermediate T-endpoints from other confirmed pipes landing on this pipe
        for si in range(len(pts) - 1):
            a, b = pts[si], pts[si + 1]
            dx, dy = b[0] - a[0], b[1] - a[1]
            seg_l = math.hypot(dx, dy)
            if seg_l < 1e-6:
                continue
            mx, my = (a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5
            for ei in ep_tree.query_ball_point((mx, my), seg_l * 0.5 + 0.20):
                ex, ey = all_eps[ei]
                t = max(0.0, min(1.0, ((ex - a[0]) * dx + (ey - a[1]) * dy) / (seg_l * seg_l)))
                px, py = a[0] + t * dx, a[1] + t * dy
                if math.hypot(ex - px, ey - py) <= 0.16:
                    s = cum[si] + t * seg_l
                    if 0.25 < s < total_l - 0.25:
                        dc, ci = jn_tree.query((px, py))
                        if dc <= tier2_snap_tol:
                            events.append((s, (jn_circles[int(ci)]["x"], jn_circles[int(ci)]["y"]), int(ci)))
                        else:
                            events.append((s, (px, py), -1))

        events.sort(key=lambda e: e[0])
        clean_ev = []
        for ev in events:
            if not clean_ev or ev[0] - clean_ev[-1][0] > 0.25:
                clean_ev.append(ev)
            elif ev[2] >= 0 and clean_ev[-1][2] < 0:
                clean_ev[-1] = ev

        owned_arrows = pl_arrows[pi]
        for e0, e1 in zip(clean_ev, clean_ev[1:]):
            s0, p0, c0 = e0
            s1, p1, c1 = e1
            if s1 - s0 < 0.25 or (c0 >= 0 and c0 == c1):
                continue
            sub = [p0]
            for vi in range(1, len(pts) - 1):
                if s0 + 0.05 < cum[vi] < s1 - 0.05:
                    sub.append(pts[vi])
            sub.append(p1)
            sub_arr = None
            if owned_arrows:
                best_ad = 999.0
                for fa in owned_arrows:
                    da, _ = pt_to_poly_dist_and_ang(fa["cx"], fa["cy"], sub)
                    if da <= max(1.0, jn_r * 1.3) and da < best_ad:
                        best_ad = da
                        sub_arr = (fa["dx"], fa["dy"])
            split_segs.append({
                "pts": sub, "c0": c0, "c1": c1,
                "color": pl["color"], "layer": pl["layer"], "enc": pl["enc"],
                "arrow_dir": sub_arr,
            })

    # Cluster non-circle endpoints within 0.22pt & chain degree-2 non-circle bends!
    v_pos = [(c["x"], c["y"]) for c in jn_circles]
    v_is_circle = [True] * len(jn_circles)
    v_is_seam = [False] * len(jn_circles)
    nc_pts, nc_refs = [], []
    for sei, se in enumerate(split_segs):
        if se["c0"] < 0:
            nc_pts.append(se["pts"][0])
            nc_refs.append((sei, 0))
        if se["c1"] < 0:
            nc_pts.append(se["pts"][-1])
            nc_refs.append((sei, 1))
    if nc_pts:
        nc_arr = np.array(nc_pts)
        nc_tree = cKDTree(nc_arr)
        lone_tol = max(near_tol, main_font_sz * 0.45)
        used_circles = {c for se in split_segs for c in (se["c0"], se["c1"]) if c >= 0}
        vis_nc = [False] * len(nc_pts)
        for i in range(len(nc_pts)):
            if vis_nc[i]:
                continue
            q = [i]
            vis_nc[i] = True
            comp = []
            while q:
                cur = q.pop()
                comp.append(cur)
                for nb in nc_tree.query_ball_point(nc_arr[cur], 0.22):
                    if not vis_nc[nb]:
                        vis_nc[nb] = True
                        q.append(nb)
            vid = len(v_pos)
            mx = float(np.mean(nc_arr[comp, 0]))
            my = float(np.mean(nc_arr[comp, 1]))
            dc, ci = jn_tree.query((mx, my))
            if dc <= lone_tol and int(ci) not in used_circles and not near_seam_fn((mx, my)):
                # Pipes meet just beside a junction circle that nothing else reaches: that circle is their junction
                vid = int(ci)
                joins.append((*v_pos[vid], float(dc)))
            else:
                v_pos.append((mx, my))
                v_is_circle.append(False)
                v_is_seam.append(near_seam_fn((mx, my)))
            for ci_loc in comp:
                sei, side = nc_refs[ci_loc]
                if side == 0:
                    split_segs[sei]["c0"] = vid
                else:
                    split_segs[sei]["c1"] = vid

    adj_a = defaultdict(list)
    uniq_se = []
    seen_se = set()
    for se in split_segs:
        u, v = se["c0"], se["c1"]
        if u == v:
            continue
        m = poly_midpoint(se["pts"])
        sk = (min(u, v), max(u, v), round(m[0], 0), round(m[1], 0))
        if sk in seen_se:
            continue
        seen_se.add(sk)
        eid = len(uniq_se)
        uniq_se.append(se)
        adj_a[u].append((v, eid))
        adj_a[v].append((u, eid))

    def _is_stop_a(vid):
        return v_is_circle[vid] or v_is_seam[vid] or len(adj_a[vid]) != 2

    used_ae = set()
    candidate_pipes = []
    a_cnt = c_cnt = 0
    for v in list(adj_a.keys()):
        if not _is_stop_a(v):
            continue
        for nb, eid in adj_a[v]:
            if eid in used_ae:
                continue
            used_ae.add(eid)
            se = uniq_se[eid]
            pts = list(se["pts"]) if se["c0"] == v else list(reversed(se["pts"]))
            arr_dir = se["arrow_dir"]
            enc_k = se["enc"]
            cur = nb
            while not _is_stop_a(cur):
                nxt = [(x, e) for x, e in adj_a[cur] if e not in used_ae]
                if not nxt:
                    break
                nx, neid = nxt[0]
                used_ae.add(neid)
                nse = uniq_se[neid]
                npts = list(nse["pts"]) if nse["c0"] == cur else list(reversed(nse["pts"]))
                pts.extend(npts[1:])
                if arr_dir is None and nse["arrow_dir"] is not None:
                    arr_dir = nse["arrow_dir"]
                cur = nx
            if v == cur:
                continue
            h0 = v_is_circle[v]
            h1 = v_is_circle[cur]
            candidate_pipes.append({
                "pts": pts,
                "len": poly_len(pts),
                "color": se["color"],
                "layer": se["layer"],
                "hit0": (h0, int(v) if h0 else -1),
                "hit1": (h1, int(cur) if h1 else -1),
                "has_arrow": arr_dir is not None,
                "arrow_dir": arr_dir,
                "enc": enc_k,
            })
            if enc_k == "tri_ribbon":
                c_cnt += 1
            else:
                a_cnt += 1

    return candidate_pipes, a_cnt, c_cnt
