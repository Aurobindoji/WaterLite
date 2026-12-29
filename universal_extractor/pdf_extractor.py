"""
Universal PDF Hydraulic Network Extractor (Water Supply & Gravity Sewer).
Handles ALL 4 real-world CAD-to-PDF Pipe Encodings (A: Stroked, B: BricsCAD 4-line/rect ribbons,
C: AutoCAD 6*k triangulated thick mains, D: Microsoft Print-to-PDF paired 3-line triangles),
ALL Node Encodings (4-bezier circles, multi-style zone circles, N-gon concentric/single polygons),
ALL Flow-Arrow Encodings ('qu' dart, 4-line dart, '>' text glyphs), Key Plan & Legend auto-masks,
Viewport Clip Seam Stitching, Valve/Crossing Gap Bridging, Zone Auto-Tagging, and Local OCR fallback.
Works identically with OR without PDF OCG layers (0-layer PDFs natively supported!).
"""
import math
import os
import re
import time
from collections import Counter, defaultdict
import numpy as np
from scipy.spatial import cKDTree
import pymupdf

from .geometry import (
    rgb_hex,
    poly_len,
    poly_midpoint,
    pt_to_seg_dist_and_ang,
    pt_to_poly_dist_and_ang,
    extract_open_polyline,
    detect_flow_chevron,
    check_regular_polygon_circle,
    extract_quad_ribbon_segment,
    extract_triangulated_ribbon_polyline,
    pair_two_triangles_to_ribbon,
    normalize_diameter_mm,
    pipe_size,
    infer_material,
    PagePaths,
)
from .matching import (
    dedup_tokens_spatial,
    sparse_bipartite_match,
    match_junction_labels,
    text_box,
    build_polyline_sample_tree,
    compute_components,
)
from .ocr_fallback import check_ocr_status, tiled_page_ocr, surgical_node_pipe_ocr
from .planar_graph import (
    normalize_page_coords,
    inspect_scanned_raster_pdf,
    stitch_dashed_polylines,
    flag_parallel_road_pairs,
    detect_no_circle_anchors,
    extract_unified_stroked_graph,
)
from .review import attach_review, loose_lines, merge_places, unused_tanks
from .schema import build_canonical_network
from .tanks import TANK_NAME, attach_tank_facts, zones_without_tank


def _span_box(s):
    """The rectangle filled by a text of the page; the page only gives the upright frame around a slanted one."""
    b = s["bbox"]
    around = (b[2] - b[0] + b[3] - b[1]) / (abs(math.cos(s["ang"])) + abs(math.sin(s["ang"])))
    return text_box(s["x"], s["y"], around - 1.2 * s["size"], 0.8 * s["size"], s["ang"])


def _extract_zone_headers(raw_spans, main_font_sz):
    """Detect spatial ZONE-xx / DMA-xx headers for multi-zone sheet tagging."""
    zones = []
    for s in raw_spans:
        t = s["text"]
        if s["size"] >= main_font_sz * 2.5:
            m = re.match(r"^(ZONE[-_\s]*\d+(?:\s*\([^)]+\))?|SUB\s*DMA[-_\s]*\d+)$", t, re.I)
            if m:
                zones.append({"name": m.group(1).upper().replace("  ", " "), "x": s["x"], "y": s["y"]})
    return zones


def _assign_zones_by_nearest_header(nodes, edges, zone_headers, pdf_h, scale):
    """Tag each connected component/node/edge with its nearest ZONE header if multi-zone sheet."""
    if len(zone_headers) < 2 or not nodes:
        return []
    ztree = cKDTree(np.array([(z["x"], (pdf_h - z["y"]) * scale) for z in zone_headers]))
    # Note: zone_headers x needs scaling too -> compare in PDF pt via _pdf_xy!
    ztree_pt = cKDTree(np.array([(z["x"], z["y"]) for z in zone_headers]))
    zone_counts = Counter()
    for n in nodes:
        px, py = n["_pdf_xy"]
        _, zi = ztree_pt.query([px, py])
        zname = zone_headers[int(zi)]["name"]
        n["zone"] = zname
        zone_counts[zname] += 1
    for e in edges:
        e["zone"] = nodes[e["u"]].get("zone")
    return [{"name": k, "nodeCount": v} for k, v in sorted(zone_counts.items())]


def _extract_pipe_abstract_total(raw_spans):
    """Best-effort extraction of printed Pipe Schedule / Abstract Grand Total length (m) for Gate 3 cross-check."""
    # Look for 'TOTAL' span and a nearby large numeric meter value on the same horizontal row
    totals = []
    for s in raw_spans:
        if re.search(r"\bTOTAL\b", s["text"], re.I) and s["size"] >= 4.0:
            totals.append(s)
    if not totals:
        return None
    best_val = None
    for ts in totals:
        for s in raw_spans:
            if abs(s["y"] - ts["y"]) <= max(8.0, ts["size"] * 1.2) and s["x"] > ts["x"]:
                m = re.match(r"^(\d[\d,]*(?:\.\d+)?)\s*(?:m|mtr|rm)?$", s["text"], re.I)
                if m:
                    v = float(m.group(1).replace(",", ""))
                    if 500.0 <= v <= 1000000.0:
                        if best_val is None or v > best_val:
                            best_val = v
    return best_val


def _add_odd_style_circles(jn_circles, circles, polylines, label_xy, label_r):
    """
    Junction marks drawn in another colour or layer than the rest (e.g. one black dot among pink circles).
    Taken only when the mark is about the same size, sits on a pipe line and has a junction label beside it.
    """
    if not jn_circles or not circles or not polylines:
        return 0
    r_med = float(np.median([c["r"] for c in jn_circles]))
    tol = max(0.25, r_med * 0.45)
    tree = cKDTree(np.array([(c["x"], c["y"]) for c in jn_circles]))
    styles = Counter()
    for pl in polylines:
        if tree.query(pl["pts"][0])[0] <= tol and tree.query(pl["pts"][-1])[0] <= tol:
            styles[(pl["color"], pl["width"])] += 1
    pipes = [pl for pl in polylines if styles[(pl["color"], pl["width"])] >= 3]
    lbl_tree = cKDTree(np.array(label_xy))
    added = []
    for c in circles:
        if not 0.4 * r_med <= c["r"] <= 1.6 * r_med:
            continue
        if tree.query([c["x"], c["y"]])[0] <= r_med * 2.5 or lbl_tree.query([c["x"], c["y"]])[0] > label_r:
            continue
        if any(math.hypot(c["x"] - a["x"], c["y"] - a["y"]) <= r_med for a in added):
            continue
        if any(pt_to_poly_dist_and_ang(c["x"], c["y"], pl["pts"])[0] <= tol for pl in pipes):
            added.append({"x": c["x"], "y": c["y"], "r": c["r"]})
    jn_circles.extend(added)
    return len(added)


def fullest_page(doc):
    """The page with the most linework, judged by the size of its drawing instructions; pictures do not count."""
    return max(range(len(doc)), key=lambda i: (len(doc[i].read_contents() or b""), -i))


def _join_cut_off_parts(pipes, jn_circles, src_tree, reach):
    """
    Water networks: a part with no tank or reservoir whose junction circle lies within `reach` (pt) of a pipe of
    another part was drawn slightly off that pipe. Join it there, nearest gap first. Parts with their own source
    are never joined, nor are large parts: on a sheet with several zones those are zones of their own whose tank
    was not found, and must be reported instead of fed from a neighbour. Returns (pipes, joins as (x, y, gap)).
    """
    if src_tree is None:
        return pipes, []
    parent = {}

    def find(a):
        parent.setdefault(a, a)
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    def key(p, end):
        hit = p["hit1"] if end else p["hit0"]
        if hit[0]:
            return hit[1]
        pt = p["pts"][-1 if end else 0]
        return ("open", round(pt[0]), round(pt[1]))

    for p in pipes:
        parent[find(key(p, 0))] = find(key(p, 1))
    fed = {find(key(p, end)) for p in pipes for end in (0, 1)
           if not (p["hit1"] if end else p["hit0"])[0] and src_tree.query(p["pts"][-1 if end else 0])[0] <= 22.0}
    if not fed:
        return pipes, []

    # Every (gap, circle, pipe) with a circle of an unfed part near a pipe of another part
    size = Counter(find(key(p, 0)) for p in pipes)
    small = 0.25 * max(size[r] for r in fed)
    circles = sorted({k for p in pipes for k in (key(p, 0), key(p, 1)) if not isinstance(k, tuple) and find(k) not in fed})
    step = max(2.0, reach)
    tree, owner = build_polyline_sample_tree(pipes, step=step, pts_key="pts")
    if tree is None or not circles:
        return pipes, []
    gaps = []
    for ci in circles:
        c = (jn_circles[ci]["x"], jn_circles[ci]["y"])
        for pi in {owner[h] for h in tree.query_ball_point(c, reach + step)}:
            if find(key(pipes[pi], 0)) != find(ci):
                d, _ = pt_to_poly_dist_and_ang(c[0], c[1], pipes[pi]["pts"])
                if d <= reach:
                    gaps.append((d, ci, pi))

    parts = {}  # pipe index -> the pieces it has been cut into
    links = []
    joins = []
    for gap, ci, pi in sorted(gaps):
        root, other = find(ci), find(key(pipes[pi], 0))
        if root in fed or root == other or size[root] > small:
            continue
        c = (jn_circles[ci]["x"], jn_circles[ci]["y"])
        pieces = parts.setdefault(pi, [pipes[pi]])
        at = min(range(len(pieces)), key=lambda i: pt_to_poly_dist_and_ang(c[0], c[1], pieces[i]["pts"])[0])
        p = pieces[at]
        near0, near1 = (math.hypot(p["pts"][i][0] - c[0], p["pts"][i][1] - c[1]) for i in (0, -1))
        here = (True, ci)
        if min(near0, near1) <= reach * 1.6:
            # The gap is at the pipe's own end: a short link joins the two junctions
            end, hit = (0, p["hit0"]) if near0 <= near1 else (-1, p["hit1"])
            links.append({**p, "pts": [c, p["pts"][end]], "len": min(near0, near1), "hit0": here, "hit1": hit,
                          "has_arrow": False, "arrow_dir": None})
        else:
            seg = min(range(len(p["pts"]) - 1), key=lambda i: pt_to_seg_dist_and_ang(c[0], c[1], *p["pts"][i], *p["pts"][i + 1])[0])
            a_pts, b_pts = p["pts"][:seg + 1] + [c], [c] + p["pts"][seg + 1:]
            pieces[at:at + 1] = [{**p, "pts": a_pts, "len": poly_len(a_pts), "hit1": here},
                                 {**p, "pts": b_pts, "len": poly_len(b_pts), "hit0": here}]
        parent[root] = other
        size[other] += size[root]
        joins.append((*c, gap))
    return [q for pi, p in enumerate(pipes) for q in parts.get(pi, [p])] + links, joins


def _extend_open_chains(open_chains, floating, src_tree=None, feeder_gap=0.0, joins=None):
    """
    Carry a pipe that stops in the open on through loose same-colour pieces: the next piece must start within 1.5 pt,
    or within 6.5 pt straight ahead. A long feeder is often drawn shortened, with break marks: a wider gap (feeder_gap)
    is crossed only when both ends lie on one straight line and the far end is at a tank label. Changes open_chains in
    place, adds the gaps crossed to `joins` as (x, y, gap), and returns (number of pieces used, pieces left over).
    """
    left = list(floating)
    used = 0
    for c in open_chains:
        if c["open_deg"] != 1:
            continue
        pts = list(c["pts"]) if c["open_end"] == 1 else list(reversed(c["pts"]))
        grown = False
        while left:
            end, prev = pts[-1], pts[-2]
            vx, vy = end[0] - prev[0], end[1] - prev[1]
            vn = math.hypot(vx, vy) or 1.0
            best = None
            for i, q in enumerate(left):
                for flip in (False, True):
                    start = q[-1] if flip else q[0]
                    gx, gy = start[0] - end[0], start[1] - end[1]
                    d = math.hypot(gx, gy)
                    ahead = (vx * gx + vy * gy) / (vn * d) if d > 1e-6 else 1.0
                    ok = d <= 1.5 or (d <= 6.5 and ahead > 0.9)
                    if not ok and src_tree is not None and d <= feeder_gap and ahead > 0.97:
                        after, far = (q[-2], q[0]) if flip else (q[1], q[-1])
                        wx, wy = after[0] - start[0], after[1] - start[1]
                        ok = (wx * gx + wy * gy) / ((math.hypot(wx, wy) or 1.0) * d) > 0.97 and src_tree.query(far)[0] <= 22.0
                    if ok:
                        if best is None or d < best[0]:
                            best = (d, i, flip)
            if best is None:
                break
            q = left.pop(best[1])
            if joins is not None and best[0] > 1.5:
                start = q[-1] if best[2] else q[0]
                joins.append(((end[0] + start[0]) * 0.5, (end[1] + start[1]) * 0.5, best[0]))
            pts.extend(reversed(q) if best[2] else q)
            used += 1
            grown = True
        if grown:
            c["pts"] = pts if c["open_end"] == 1 else list(reversed(pts))
            c["len"] = poly_len(pts)
            c["open_pt"] = pts[-1]
    return used, left


def _merge_unlabelled_stubs(nodes, edges, max_len, joins):
    """
    A branch leaving a pipe just beside a junction circle belongs to that junction. Where the short stub between
    them has a junction label at only one end, make it one node at the circle. Adds each place to `joins` as
    (x, y, length) and returns the number merged.
    """
    done = 0
    while True:
        hit = None
        for e in edges:
            a, b = nodes[e["u"]], nodes[e["v"]]
            if e["u"] == e["v"] or e["len_pt"] > max_len or "tank" in (a["type"], b["type"]):
                continue
            if a.get("_circle") != b.get("_circle") and bool(a["label"]) != bool(b["label"]):
                hit = e
                break
        if hit is None:
            return done
        keep, drop = (hit["u"], hit["v"]) if nodes[hit["u"]].get("_circle") else (hit["v"], hit["u"])
        joins.append((*nodes[keep]["_pdf_xy"], hit["len_pt"]))
        for k in ("label", "label_source", "gl", "gl_source"):
            if nodes[keep].get(k) is None and nodes[drop].get(k) is not None:
                nodes[keep][k] = nodes[drop][k]
        for e in edges:
            for end, at in (("u", 0), ("v", -1)):
                if e[end] == drop:
                    e[end] = keep
                    e["_pdf_pts"][at] = nodes[keep]["_pdf_xy"]
        edges[:] = [e for e in edges if e is not hit and not (e["u"] == e["v"] and e["len_pt"] <= max_len)]
        del nodes[drop]
        for e in edges:
            e["u"] -= e["u"] > drop
            e["v"] -= e["v"] > drop
        done += 1


def _pipes_by_leader(edges, bundles, lines, scale, font):
    """
    {label: pipe} for labels written away from their pipe and tied to it by a leader: a short line of one to three strokes
    that starts on the pipe, leaves it and stops at the label. The written length has to fit the pipe, which also decides
    between the pipes that meet at the start; labels or pipes with two such ties are left to the usual matching.
    """
    lined = [i for i, b in enumerate(bundles) if b["len"]]
    lines = [l["pts"] for l in lines if 2 <= len(l["pts"]) <= 4 and 1.5 * font <= l["len"] <= 25.0 * font]
    tree, owner = build_polyline_sample_tree(edges, step=font, pts_key="_pdf_pts")
    if not lined or not lines or tree is None:
        return {}
    names = cKDTree([(bundles[i]["x"], bundles[i]["y"]) for i in lined])
    ties = defaultdict(dict)
    for pts in lines:
        for foot, tip, inner in ((pts[0], pts[-1], pts[1]), (pts[-1], pts[0], pts[-2])):
            at_name = names.query_ball_point(tip, 1.8 * font)
            if not at_name:
                continue
            on = [(e, pt_to_poly_dist_and_ang(*foot, edges[e]["_pdf_pts"])[0]) for e in {owner[h] for h in tree.query_ball_point(foot, 2.0 * font)}]
            on = [e for e, d in on if d <= 0.35 * font]
            # A line that runs along the pipe is part of it
            if not on or min(pt_to_poly_dist_and_ang((foot[0] + inner[0]) / 2, (foot[1] + inner[1]) / 2, edges[e]["_pdf_pts"])[0] for e in on) < 0.35 * font:
                continue
            for h in at_name:
                want = bundles[lined[h]]["len"]
                off, e = min((abs(edges[e]["len_pt"] * scale - want), e) for e in on)
                if off <= max(1.0, 0.1 * want):
                    ties[lined[h]][e] = min(off, ties[lined[h]].get(e, off))
    sure = {b: next(iter(t)) for b, t in ties.items() if len(t) == 1}
    taken = Counter(sure.values())
    return {b: e for b, e in sure.items() if taken[e] == 1}


def _without_doubles(edges, tol):
    """
    (edges, number dropped) without the nameless pipes that are the coloured edge drawn along named ones, read as one pipe
    that jumps the junctions between them. All of such a pipe lies within `tol` of named pipes that themselves lie along it
    and join its two ends. One whose ends no such pipes join stays, unless it is long and lies along named pipes from end to end.
    """
    def near(pts, others, step=2.0):
        for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
            n = max(1, math.ceil(math.hypot(x1 - x0, y1 - y0) / step))
            for k in range(n + 1):
                x, y = x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n
                if min(pt_to_poly_dist_and_ang(x, y, o)[0] for o in others) > tol:
                    return False
        return True

    named = [(e, min(x for x, _ in e["_pdf_pts"]), min(y for _, y in e["_pdf_pts"]), max(x for x, _ in e["_pdf_pts"]),
              max(y for _, y in e["_pdf_pts"])) for e in edges if e["label"]]

    def doubled(e):
        pts = e["_pdf_pts"]
        x0, y0 = min(x for x, _ in pts) - tol, min(y for _, y in pts) - tol
        x1, y1 = max(x for x, _ in pts) + tol, max(y for _, y in pts) + tol
        under = [w for w, a, b, c, d in named if a >= x0 and b >= y0 and c <= x1 and d <= y1 and near(w["_pdf_pts"], [pts])]
        reached, grown = {e["u"]}, True
        while grown and e["v"] not in reached:
            more = {n for w in under if w["u"] in reached or w["v"] in reached for n in (w["u"], w["v"])}
            grown = not more <= reached
            reached |= more
        if e["v"] in reached and near(pts, [w["_pdf_pts"] for w in under]):
            return True
        # Ending at the junction next to theirs, or lying along part of a longer pipe: only when long, for a short pipe
        # between two junctions side by side is easily near others all along
        beside = [w["_pdf_pts"] for w, a, b, c, d in named if a <= x1 and b <= y1 and c >= x0 and d >= y0]
        return e["len_pt"] >= 12.0 * tol and bool(beside) and near(pts, beside)

    kept = [e for e in edges if e["label"] or e["dia_mm"] is not None or e["text_len_m"] is not None or not doubled(e)]
    return kept, len(edges) - len(kept)


def _split_at_missed_junctions(nodes, edges, spare_pipes, spare_nodes, scale, reach, label_r):
    """
    A pipe drawn straight past a junction carries two pipe labels: one was matched, the other is left over, and the
    two written lengths add up to the drawn length. Split it where the lengths say, at a junction circle beside the
    line or at a left-over junction label. Without all of that evidence nothing is changed.
    """
    done = 0
    for bi in list(spare_pipes):
        b = spare_pipes[bi]
        if not b["len"] or not b["label"]:
            continue
        best = None
        for e in edges:
            t1, own = e.get("text_len_m"), e["len_pt"] * scale
            if not e.get("label") or not t1 or own - t1 <= max(3.0, 0.05 * t1):
                continue
            err = abs(t1 + b["len"] - own)
            d, _ = pt_to_poly_dist_and_ang(b["x"], b["y"], e["_pdf_pts"])
            if err <= max(1.5, 0.03 * own) and d <= label_r and (best is None or err < best[0]):
                best = (err, e)
        if best is None:
            continue
        e = best[1]
        pts, t1 = e["_pdf_pts"], e["text_len_m"]
        cum = [0.0]
        for p, q in zip(pts, pts[1:]):
            cum.append(cum[-1] + math.hypot(q[0] - p[0], q[1] - p[1]))

        def along(x, y):
            i = min(range(len(pts) - 1), key=lambda k: pt_to_seg_dist_and_ang(x, y, *pts[k], *pts[k + 1])[0])
            dx, dy = pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]
            t = ((x - pts[i][0]) * dx + (y - pts[i][1]) * dy) / max(dx * dx + dy * dy, 1e-9)
            return cum[i] + max(0.0, min(1.0, t)) * (cum[i + 1] - cum[i])

        b_first = along(b["x"], b["y"]) < along(*e["_label_xy"])
        cut = cum[-1] * (b["len"] if b_first else t1) / (b["len"] + t1)
        i = max(k for k in range(len(pts) - 1) if cum[k] <= cut)
        f = (cut - cum[i]) / max(cum[i + 1] - cum[i], 1e-9)
        at = (pts[i][0] + f * (pts[i + 1][0] - pts[i][0]), pts[i][1] + f * (pts[i + 1][1] - pts[i][1]))
        near = [(math.hypot(t["x"] - at[0], t["y"] - at[1]), k) for k, t in spare_nodes.items()]
        if near and min(near)[0] <= label_r:
            t = spare_nodes.pop(min(near)[1])
            ni = len(nodes)
            nodes.append({"_pdf_xy": at, "type": "junction", "label": t["val"], "label_source": "text", "gl": t.get("gl"),
                          "gl_source": "text" if t.get("gl") is not None else "missing", "il": None, "depth": None})
        else:
            near = [(math.hypot(n["_pdf_xy"][0] - at[0], n["_pdf_xy"][1] - at[1]), k) for k, n in enumerate(nodes)
                    if n.get("_circle") and k not in (e["u"], e["v"])]
            if not near or min(near)[0] > reach:
                continue
            ni = min(near)[1]
            at = nodes[ni]["_pdf_xy"]
        first, second = pts[:i + 1] + [at], [at] + pts[i + 1:]
        new = {**e, "label": b["label"], "text_len_m": float(b["len"]), "dia_mm": int(b["dia"]) if b["dia"] is not None else e["dia_mm"]}
        for x, part, u, v in ((new if b_first else e, first, e["u"], ni), (e if b_first else new, second, ni, e["v"])):
            x.update(_pdf_pts=part, _pdf_mid=poly_midpoint(part), len_pt=poly_len(part), u=u, v=v)
        edges.append(new)
        del spare_pipes[bi]
        done += 1
    return done


def _spread_lengths_over_split_pipes(edges, scale):
    """
    One pipe label can cover several drawn parts, when a branch leaves the pipe part-way. If the written length does
    not fit the part it was matched to but fits that part plus neighbouring unlabelled parts, share it between them
    in proportion to their drawn lengths: P-44 (257 m) becomes P-44a (196 m) and P-44b (61 m).
    """
    at = defaultdict(list)
    for i, e in enumerate(edges):
        at[e["u"]].append(i)
        at[e["v"]].append(i)
    done = 0
    for i, e in enumerate(edges):
        text, own = e.get("text_len_m"), e["len_pt"] * scale
        if not e.get("label") or not text or text - own <= max(3.0, 0.05 * text):
            continue
        best = None
        stack = [((i,), e["u"], e["v"], own)]
        while stack:
            path, a, b, total = stack.pop()
            err = abs(total - text)
            if len(path) > 1 and err <= max(1.5, 0.03 * text) and (best is None or err < best[0]):
                best = (err, path)
            if len(path) >= 4 or total >= text:
                continue
            for end in (0, 1):
                n = b if end else a
                for j in at[n]:
                    o = edges[j]
                    if j in path or o.get("label") or o.get("text_len_m") or o["color"] != e["color"]:
                        continue
                    far = o["v"] if o["u"] == n else o["u"]
                    grown = path + (j,) if end else (j,) + path
                    stack.append((grown, a if end else far, far if end else b, total + o["len_pt"] * scale))
        if best is None:
            continue
        path = best[1]
        drawn = sum(edges[j]["len_pt"] for j in path)
        base, dia, mat = e["label"], e.get("dia_mm"), e.get("material")
        for k, j in enumerate(path):
            edges[j].update(label=f"{base}{'abcd'[k]}", label_source="text", dia_mm=dia, material=mat,
                            text_len_m=round(text * edges[j]["len_pt"] / drawn, 2))
        done += 1
    return done


def extract_pdf_network(
    pdf_path,
    page_index=0,
    blind_layerless=False,
    ocr_mode="auto",
    domain_override=None,
):
    """
    Extract a topologically pure, attribute-verified Water or Gravity Sewer network from a PDF page.
    Returns Canonical v4 Network dictionary (North-UP Cartesian meters).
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
    pdf_h = float(page.rect.height)
    pdf_w = float(page.rect.width)
    ocg_count = len(doc.get_ocgs())

    drawings_ext = PagePaths(page) if page.rotation == 0 else page.get_drawings(extended=True)  # a turned page is turned back below
    td = page.get_text("dict")

    # =========================================================================
    # STAGE 1: TEXT EXTRACTION + OCR FULL-PAGE FALLBACK + AUTO DOMAIN & MASKS
    # =========================================================================
    raw_spans = []
    text_arrows = []
    for blk in td.get("blocks", []):
        if blk.get("type") != 0:
            continue
        for ln in blk.get("lines", []):
            dv = ln.get("dir", (1, 0))
            ang = math.atan2(dv[1], dv[0])
            sign = None
            for sp in ln.get("spans", []):
                t = sp.get("text", "").strip()
                if not t:
                    continue
                b = sp["bbox"]
                if sign and t[0].isdigit():  # a diameter sign from another font than its number is a text of its own
                    t, b = "Ø" + t, (*pymupdf.Rect(sign) | b,)
                sign = b if re.fullmatch(r"[Ø⌀∅Φϕ]", t, re.I) else None
                cx, cy = (b[0] + b[2]) * 0.5, (b[1] + b[3]) * 0.5
                if re.match(r"^[><^v→←↑↓\s]+$", t):
                    text_arrows.append({"x": cx, "y": cy, "ang": ang, "text": t})
                    continue
                raw_spans.append({
                    "text": t,
                    "x": cx,
                    "y": cy,
                    "bbox": b,
                    "size": sp["size"],
                    "ang": ang,
                    "color": f"#{sp['color']:06x}",
                })

    # =========================================================================
    # STAGE 0: SCANNED RASTER PRE-FLIGHT + UPRIGHT ROTATION NORMALIZATION (0/90/180/270)
    # =========================================================================
    scanned_diag = inspect_scanned_raster_pdf(doc, page, len(drawings_ext), len(raw_spans))
    if scanned_diag is not None:
        doc.close()
        kind_lbl = "Color" if scanned_diag["isColor"] else "Black & White"
        raise ValueError(
            f"[SCANNED_RASTER_PDF] Scanned image-only PDF detected "
            f"({scanned_diag['imageWidth']}x{scanned_diag['imageHeight']} px, "
            f"{scanned_diag['megapixels']} MP, {scanned_diag['effectiveDpi']} DPI, {kind_lbl}, "
            f"0 CAD vector strokes). Export vector PDF/DXF from CAD for 99% extraction, "
            f"or open as a Scanned Underlay in WaterLite."
        )

    drawings_ext, raw_spans, text_arrows = normalize_page_coords(page, drawings_ext, raw_spans, text_arrows)

    ocr_status = check_ocr_status()
    ocr_info = {
        "available": ocr_status["available"],
        "backend": ocr_status["backend"],
        "used": False,
        "mode": "none",
        "recoveredNodes": 0,
        "recoveredPipes": 0,
        "cropsRun": 0,
    }

    # If PDF has almost NO embedded text (SHX vector-stroked fonts), run full-page tiled RapidOCR!
    if len(raw_spans) < 25 and ocr_mode != "off" and ocr_status["available"]:
        ocr_spans = tiled_page_ocr(page)
        if ocr_spans:
            raw_spans.extend(ocr_spans)
            ocr_info["used"] = True
            ocr_info["mode"] = "full_page_tiled"

    # Auto-detect domain: Gravity Sewer vs Water Supply
    mh_hits = sum(1 for s in raw_spans if re.match(r"^MH[-_]?\d+$", s["text"], re.I))
    il_hits = sum(1 for s in raw_spans if re.match(r"^IL[-:=_\s]*\d", s["text"], re.I))
    co_hits = sum(1 for s in raw_spans if re.match(r"^CO[-_]?\d+$", s["text"], re.I))
    j_hits = sum(1 for s in raw_spans if re.search(r"\b(?:J|JN|N|ND|NODE)[-_\s]?\d+\b", s["text"], re.I))
    if domain_override in ("water", "sewer"):
        domain = domain_override
    elif (mh_hits + il_hits + co_hits) >= max(20, j_hits):
        domain = "sewer"
    else:
        domain = "water"

    # Self-calibrate Main Map Font Size (primary J-/P- or MH-/CO-, with flexible prefix & GL fallback!)
    if domain == "sewer":
        lbl_sizes = sorted(
            s["size"] for s in raw_spans
            if re.match(r"^(?:MH|CO|P)[-_]\d+$", s["text"], re.I) or re.match(r"^GL-\d", s["text"], re.I)
        )
    else:
        lbl_sizes = sorted(
            s["size"] for s in raw_spans
            if re.search(r"\b[JP]-\d+\b", s["text"])
        )
        if len(lbl_sizes) < 4:
            lbl_sizes = sorted(
                s["size"] for s in raw_spans
                if re.match(r"^(?:JN|N|ND|NODE|PIPE|LN|C|J|P)[-_\s]?\d+$", s["text"], re.I)
                or re.match(r"^\d{2,3}\.\d{1,4}\s*m?$", s["text"], re.I)
            )
    main_font_sz = lbl_sizes[int(len(lbl_sizes) * 0.75)] if lbl_sizes else 3.0

    # Key Plan duplicate inset mask (strict purity: >=15 tiny labels AND <5% normal labels inside inset!)
    id_rx = r"^(?:MH|CO|P)[-_]\d+$" if domain == "sewer" else r"\b[JP]-\d+\b"
    kp_spans = [s for s in raw_spans if re.search(id_rx, s["text"]) and s["size"] < main_font_sz * 0.42]
    kp_box = None
    if len(kp_spans) >= 15:
        x0 = min(s["bbox"][0] for s in kp_spans)
        y0 = min(s["bbox"][1] for s in kp_spans)
        x1 = max(s["bbox"][2] for s in kp_spans)
        y1 = max(s["bbox"][3] for s in kp_spans)
        normal_inside = sum(
            1 for s in raw_spans
            if re.search(id_rx, s["text"]) and s["size"] >= main_font_sz * 0.55
            and x0 <= s["x"] <= x1 and y0 <= s["y"] <= y1
        )
        if (x1 - x0) * (y1 - y0) < (pdf_w * pdf_h) * 0.28 and normal_inside <= len(kp_spans) * 0.05:
            kp_box = (x0 - 25, y0 - 25, x1 + 25, y1 + 25)

    # Legend / Symbol Table box mask
    legend_anchors = [
        s for s in raw_spans
        if re.search(r"NODE NUMBER|LINE NUMBER|SLUICE VALVE|FIRE HYDRANT|EXISTING WATER LINE", s["text"], re.I)
    ]
    legend_box = None
    if len(legend_anchors) >= 2:
        legend_box = (
            min(s["bbox"][0] for s in legend_anchors) - 180,
            min(s["bbox"][1] for s in legend_anchors) - 80,
            max(s["bbox"][2] for s in legend_anchors) + 180,
            max(s["bbox"][3] for s in legend_anchors) + 120,
        )

    def is_masked(x, y):
        if kp_box and kp_box[0] <= x <= kp_box[2] and kp_box[1] <= y <= kp_box[3]:
            return True
        if legend_box and legend_box[0] <= x <= legend_box[2] and legend_box[1] <= y <= legend_box[3]:
            return True
        return False

    # Parse domain-aware tokens
    node_id_toks = []
    gl_explicit, gl_bare, gl_int_cands = [], [], []
    il_toks, dep_toks = [], []
    pipe_id_toks, dia_toks, len_toks, slope_toks = [], [], [], []
    src_toks = []

    max_lbl_sz = max(3.0, main_font_sz * 2.2)
    min_lbl_sz = (main_font_sz * 0.42) if kp_box is not None else 0.45

    for s in raw_spans:
        if is_masked(s["x"], s["y"]):
            continue
        sz = s["size"]
        t = s["text"]

        # Source / Tank / Pump / STP / SPS markers
        if sz <= max(6.0, main_font_sz * 2.8) and (
            re.match(r"^(?:T|PMP|OHT|ESR|ELSR|OHSR|WTP|CWR|GSR|R|SPS|STP|OF)[-_]?\d*\b", t, re.I)
            or re.search(r"\b(?:OHT|ELSR|OHSR)\s+ZONE|\bPROPOSED\s+STP\b|\bSPS\b", t, re.I)
        ) and not re.search(r"PROPOSED\s+OHT\s+SITE|LOCATION|LAND\s+FOR|PETROL\s+PUMP", t, re.I):
            src_toks.append({"val": t, "x": s["x"], "y": s["y"], "size": sz})

        if sz > max_lbl_sz or sz < min_lbl_sz:
            continue

        if of_pipe := pipe_size(t, anywhere=domain == "water"):
            dia_toks.append({"val": of_pipe[0], "mat": of_pipe[1], "x": s["x"], "y": s["y"], "ang": s["ang"], "color": s["color"], "size": sz})

        if domain == "sewer":
            if re.match(r"^(?:MH|M|IC|SMH|DMH|OF|O)[-_]\d+$", t, re.I):
                node_id_toks.append({"val": t, "x": s["x"], "y": s["y"], "box": _span_box(s), "ang": s["ang"], "color": s["color"], "size": sz})
            elif re.match(r"^GL[-:=_\s]*(\d{1,4}\.\d+)\s*m?$", t, re.I):
                v = float(re.search(r"(\d{1,4}\.\d+)", t).group(1))
                gl_explicit.append({"val": v, "x": s["x"], "y": s["y"], "ang": s["ang"], "color": s["color"], "size": sz})
            elif re.match(r"^IL[-:=_\s]*(\d{1,4}\.\d+)\s*m?$", t, re.I):
                v = float(re.search(r"(\d{1,4}\.\d+)", t).group(1))
                il_toks.append({"val": v, "x": s["x"], "y": s["y"], "ang": s["ang"], "color": s["color"], "size": sz})
            elif re.match(r"^d[-:=_\s]*(\d{1,3}\.\d+)\s*m?$", t):
                v = float(re.search(r"(\d{1,3}\.\d+)", t).group(1))
                dep_toks.append({"val": v, "x": s["x"], "y": s["y"], "ang": s["ang"], "color": s["color"], "size": sz})
            elif re.match(r"^(?:CO|P|FM|RM|SEW)[-_]\d+$", t, re.I):
                pipe_id_toks.append({"val": t, "x": s["x"], "y": s["y"], "ang": s["ang"], "color": s["color"], "size": sz})
            elif re.match(r"^L[-:=_\s]*(\d[\d,]*(?:\.\d+)?)\s*m?$", t, re.I):
                v = float(re.search(r"(\d[\d,]*(?:\.\d+)?)", t).group(1).replace(",", ""))
                len_toks.append({"val": v, "x": s["x"], "y": s["y"], "ang": s["ang"], "color": s["color"], "size": sz})
            elif re.search(r"(?:1\s*[:/]\s*(\d+)|([\d,]+)\s*1/S)", t, re.I):
                slope_toks.append({"val": t, "x": s["x"], "y": s["y"], "ang": s["ang"], "color": s["color"], "size": sz})
        else:
            for m in re.finditer(r"\b(J-\d+)\b", t):
                node_id_toks.append({"val": m.group(1), "x": s["x"], "y": s["y"], "box": _span_box(s), "ang": s["ang"], "color": s["color"], "size": sz})
            for m in re.finditer(r"\b(?:E|GL|G\.L|RL)[-:=_\s]*(\d{1,4}\.\d{1,4})\s*m?\b", t, re.I):
                gl_explicit.append({"val": float(m.group(1)), "x": s["x"], "y": s["y"], "ang": s["ang"], "color": s["color"], "size": sz})
            if re.match(r"^\d{2,3}\.\d{1,4}\s*m?$", t, re.I):
                val = float(re.sub(r"m$", "", t, flags=re.I).strip())
                if 1.0 <= val <= 5000.0:
                    gl_bare.append({"val": val, "x": s["x"], "y": s["y"], "ang": s["ang"], "color": s["color"], "size": sz})
            elif re.match(r"^\d{2,3}$", t):
                val = float(t)
                if 10.0 <= val <= 999.0:
                    gl_int_cands.append({"val": val, "x": s["x"], "y": s["y"], "ang": s["ang"], "color": s["color"], "size": sz})
            for m in re.finditer(r"\b(P-\d+)\b", t):
                pipe_id_toks.append({"val": m.group(1), "x": s["x"], "y": s["y"], "ang": s["ang"], "color": s["color"], "size": sz})
            for m in re.finditer(r"\bL[-:=_\s]*(\d[\d,]*(?:\.\d+)?)\s*m?\b", t, re.I):
                len_toks.append({"val": float(m.group(1).replace(",", "")), "x": s["x"], "y": s["y"], "ang": s["ang"], "color": s["color"], "size": sz})

    # Recover AutoCAD trailing-zero-suppressed exact-integer GLs (e.g. "79", "80") strictly guarded by
    # the dominant decimal-GL color AND elevation band so plot/ward numbers or pipe sizes are never matched!
    if domain == "water" and len(gl_bare) >= 4 and gl_int_cands:
        gl_vals = [g["val"] for g in gl_bare]
        lo_gl = float(np.percentile(gl_vals, 1)) - 5.0
        hi_gl = float(np.percentile(gl_vals, 99)) + 5.0
        dom_gl_col = Counter(g["color"] for g in gl_bare).most_common(1)[0][0]
        dom_gl_sz = float(np.median([g["size"] for g in gl_bare]))
        for gc in gl_int_cands:
            if lo_gl <= gc["val"] <= hi_gl and gc["color"] == dom_gl_col and abs(gc["size"] - dom_gl_sz) <= max(1.0, dom_gl_sz * 0.35):
                gl_bare.append(gc)

    # Flexible Token Grammar Fallback (Invariant 5): when a water drawing uses non-standard prefixes
    # (JN-1, N-1, ND-1, NODE 1, J1 for nodes; PIPE-1, LN-1, C-1, L-1, P1 for pipes) instead of J-1/P-1!
    if domain == "water" and len(node_id_toks) < 5:
        alt_node_buckets = defaultdict(list)
        alt_node_patterns = [
            ("JN", r"^(JN[-_]?\d+)$"),
            ("N", r"^(N[-_]\d+)$"),
            ("ND", r"^(ND[-_]?\d+)$"),
            ("NODE", r"^(NODE[-_\s]?\d+)$"),
            ("J_BARE", r"^(J\d+)$"),
        ]
        for s in raw_spans:
            if is_masked(s["x"], s["y"]):
                continue
            sz = s["size"]
            if sz > max_lbl_sz or sz < min_lbl_sz:
                continue
            t = s["text"]
            for bk, rx in alt_node_patterns:
                m = re.match(rx, t, re.I)
                if m:
                    alt_node_buckets[bk].append({"val": m.group(1), "x": s["x"], "y": s["y"], "box": _span_box(s), "ang": s["ang"], "color": s["color"], "size": sz})
                    break
        if alt_node_buckets:
            best_bk = max(alt_node_buckets.keys(), key=lambda k: len(alt_node_buckets[k]))
            if len(alt_node_buckets[best_bk]) >= 4:
                node_id_toks = alt_node_buckets[best_bk]

    if domain == "water" and len(pipe_id_toks) < 5:
        alt_pipe_buckets = defaultdict(list)
        alt_pipe_patterns = [
            ("PIPE", r"^(PIPE[-_\s]?\d+)$"),
            ("LN", r"^(LN[-_]?\d+)$"),
            ("C", r"^(C[-_]\d+)$"),
            ("L_ID", r"^(L[-_]\d+)$"),
            ("P_BARE", r"^(P\d+)$"),
        ]
        for s in raw_spans:
            if is_masked(s["x"], s["y"]):
                continue
            sz = s["size"]
            if sz > max_lbl_sz or sz < min_lbl_sz:
                continue
            t = s["text"]
            for bk, rx in alt_pipe_patterns:
                m = re.match(rx, t, re.I)
                if m:
                    # Guard L-ID against length tokens like "L-50M" (handled by exact $ end without 'm')
                    alt_pipe_buckets[bk].append({"val": m.group(1), "x": s["x"], "y": s["y"], "ang": s["ang"], "color": s["color"], "size": sz})
                    break
        if alt_pipe_buckets:
            best_bk = max(alt_pipe_buckets.keys(), key=lambda k: len(alt_pipe_buckets[k]))
            if len(alt_pipe_buckets[best_bk]) >= 3:
                pipe_id_toks = alt_pipe_buckets[best_bk]

    gl_toks = gl_explicit if len(gl_explicit) >= (len(node_id_toks) or len(gl_bare)) * 0.3 else (gl_explicit + gl_bare)
    if domain == "water":
        tol_id = max(1.0, main_font_sz * 0.5)
        tol_attr = max(0.8, main_font_sz * 0.35)
        node_id_toks = dedup_tokens_spatial(node_id_toks, tol=tol_id)
        pipe_id_toks = dedup_tokens_spatial(pipe_id_toks, tol=tol_id)
        gl_toks = dedup_tokens_spatial(gl_toks, tol=tol_attr)
        dia_toks = dedup_tokens_spatial(dia_toks, tol=tol_attr)
        len_toks = dedup_tokens_spatial(len_toks, tol=tol_attr)

    # =========================================================================
    # STAGE 2: UNIVERSAL PRIMITIVE NORMALIZATION (ENCODINGS A, B, C, D + ARROWS + CIRCLES)
    # =========================================================================
    bezier_circles = []
    poly_circles = []
    flow_arrows = []
    stroked_polylines = []   # Encoding A + C
    quad_ribbons = []        # Encoding B (BricsCAD individual 4-line/re segments)
    f_triangles = []         # Encoding D (Microsoft Print-to-PDF separate 3-line 'f' triangles)
    clip_seams_x = set()
    clip_seams_y = set()
    short_lines = []         # as drawn, before dashes are joined: leaders are among them

    for idx, d in enumerate(drawings_ext):
        tp = d.get("type")
        if tp == "clip":
            sc = d.get("scissor") or d.get("rect")
            if sc and sc.width > 200 and sc.height > 200:
                clip_seams_x.add(round(sc.x0, 1))
                clip_seams_x.add(round(sc.x1, 1))
                clip_seams_y.add(round(sc.y0, 1))
                clip_seams_y.add(round(sc.y1, 1))
            continue
        if tp not in ("s", "f", "fs"):
            continue
        items = d.get("items")
        if not items:
            continue
        r = d["rect"]
        cx, cy = (r.x0 + r.x1) * 0.5, (r.y0 + r.y1) * 0.5
        if is_masked(cx, cy):
            continue
        lay = "0" if blind_layerless else (d.get("layer") or "0")

        # 2a. Flow Chevron Detector ('qu' + 4-line dart)
        chev = detect_flow_chevron(d)
        if chev is not None:
            chev["layer"] = lay
            flow_arrows.append(chev)
            continue

        # 2b. Bezier Circle Anchor (4 bezier curves)
        bw, bh = r.width, r.height
        if len(items) == 4 and all(it[0] == "c" for it in items):
            if 0.2 <= bw <= 12.0 and 0.2 <= bh <= 12.0 and abs(bw - bh) <= max(bw, bh) * 0.2:
                bezier_circles.append({
                    "x": cx, "y": cy, "r": (bw + bh) * 0.25,
                    "color": rgb_hex(d.get("color") or d.get("fill")), "layer": lay,
                })
                continue

        # 2c. Polygonized Circle Anchor (6-gon, 8-gon, N-gon from Microsoft Print to PDF!)
        if tp == "s":
            pc = check_regular_polygon_circle(items, r)
            if pc is not None:
                poly_circles.append({
                    "x": pc[0], "y": pc[1], "r": pc[2], "n": pc[3],
                    "color": rgb_hex(d.get("color")), "layer": lay,
                })
                continue

        # 2d. Encoding A: Stroked open line/polyline
        if tp == "s" and all(it[0] == "l" for it in items):
            pts = extract_open_polyline(items)
            if len(pts) >= 2:
                L = poly_len(pts)
                if L >= 0.4:
                    stroked_polylines.append({
                        "pts": pts, "len": L, "color": rgb_hex(d.get("color")),
                        "width": round(d.get("width") or 0, 2), "layer": lay, "enc": "stroke",
                    })
                    if len(pts) <= 4:
                        short_lines.append({"pts": pts, "len": L})
            continue

        # 2e. Encoding B, C, D: Filled primitives ('fs' / 'f')
        if tp in ("fs", "f"):
            col = rgb_hex(d.get("fill") or d.get("color"))
            # Encoding D: Separate 3-line filled triangles (Microsoft Print to PDF)
            if tp == "f" and len(items) == 3 and all(it[0] == "l" for it in items):
                verts = [(round(items[i][1].x, 3), round(items[i][1].y, 3)) for i in range(3)]
                f_triangles.append((idx, col, verts, lay))
                continue
            # Encoding B: BricsCAD 4-line quad / thin 're' ribbon segment
            qseg = extract_quad_ribbon_segment(d)
            if qseg is not None:
                p0, p1, rw, rL = qseg
                quad_ribbons.append((p0, p1, col, rw, rL, lay))
                continue
            # Encoding C: AutoCAD 6*k triangulated thick LWPOLYLINE
            if len(items) >= 6 and len(items) % 6 == 0 and items[0][0] == "l":
                tpoly = extract_triangulated_ribbon_polyline(items)
                if tpoly is not None:
                    pts, rw = tpoly
                    stroked_polylines.append({
                        "pts": pts, "len": poly_len(pts), "color": col,
                        "width": round(rw, 2), "layer": lay, "enc": "tri_ribbon",
                    })
                    continue
    drawings_ext = d = items = None  # a town plan holds hundreds of MB here

    # =========================================================================
    # STAGE 3: MULTI-STYLE LAYERLESS NODE ANCHOR IDENTIFICATION (BEZIER / N-GON / NO-CIRCLE FALLBACK!)
    # =========================================================================
    anchor_toks = node_id_toks if node_id_toks else gl_toks
    if not anchor_toks:
        doc.close()
        raise ValueError("No junction, manhole, or elevation labels found in PDF (if scanned/SHX, check OCR).")

    nid_tree = cKDTree(np.array([(t["x"], t["y"]) for t in anchor_toks]))
    jn_circles = []
    anchor_mode = "bezier_circles"

    if len(bezier_circles) >= max(4, len(anchor_toks) * 0.15):
        # Bezier-circle drawing (AutoCAD / BricsCAD)
        c_by_style = defaultdict(list)
        for c in bezier_circles:
            c_by_style[(round(c["r"], 1), c["color"])].append(c)
        search_r = max(8.0, main_font_sz * 5.0)
        med_thr = max(4.5, main_font_sz * 3.0)
        acc = []
        for _, clist in sorted(c_by_style.items(), key=lambda kv: -len(kv[1])):
            if len(clist) < 4:
                continue
            ds, _ = nid_tree.query(np.array([(c["x"], c["y"]) for c in clist]))
            if float(np.mean(ds <= search_r)) >= 0.78 and float(np.median(ds)) <= med_thr:
                acc.extend(clist)
        if not acc and c_by_style:
            best_k = max(c_by_style.keys(), key=lambda k: len(c_by_style[k]))
            acc = c_by_style[best_k]
        # Deduplicate overlapping circles
        arr_ac = np.array([(c["x"], c["y"]) for c in acc])
        ac_r = float(np.median([c["r"] for c in acc]))
        ac_tree = cKDTree(arr_ac)
        used = set()
        for i in range(len(acc)):
            if i in used:
                continue
            nb = ac_tree.query_ball_point(arr_ac[i], max(0.25, ac_r * 0.45))
            for j in nb:
                used.add(j)
            jn_circles.append({
                "x": float(np.mean(arr_ac[nb, 0])),
                "y": float(np.mean(arr_ac[nb, 1])),
                "r": float(np.median([acc[j]["r"] for j in nb])),
            })
    elif poly_circles:
        anchor_mode = "polygon_circles"
        # Polygonized N-gon circles (Microsoft Print to PDF, e.g. Concentric 6-gon inside 8-gon!)
        by_pc = defaultdict(list)
        for c in poly_circles:
            by_pc[(c["n"], round(c["r"], 1), c["color"])].append(c)
        good_styles = []
        search_r = max(6.0, main_font_sz * 5.5)
        for k, clist in sorted(by_pc.items(), key=lambda kv: -len(kv[1])):
            if len(clist) < 20:
                continue
            ds, _ = nid_tree.query(np.array([(c["x"], c["y"]) for c in clist]))
            if float(np.mean(ds <= search_r)) >= 0.85:
                good_styles.append((k, clist))
        good_styles.sort(key=lambda kv: kv[0][1])  # smallest radius first
        if len(good_styles) >= 2:
            # Check if smaller circles sit concentrically inside larger circles (TWO_CONCENTRIC_CIRCLES manhole!)
            inner = good_styles[0][1]
            outer_tree = cKDTree(np.array([(c["x"], c["y"]) for c in good_styles[1][1]]))
            concentric = [c for c in inner if outer_tree.query([c["x"], c["y"]])[0] <= max(0.15, good_styles[0][0][1])]
            acc = concentric if len(concentric) >= len(inner) * 0.5 else inner
        elif good_styles:
            acc = good_styles[0][1]
        else:
            best_k = max(by_pc.keys(), key=lambda k: len(by_pc[k]))
            acc = by_pc[best_k]

        arr_ac = np.array([(c["x"], c["y"]) for c in acc])
        ac_tree = cKDTree(arr_ac)
        used = set()
        for i in range(len(acc)):
            if i in used:
                continue
            nb = ac_tree.query_ball_point(arr_ac[i], 0.15)
            for j in nb:
                used.add(j)
            jn_circles.append({
                "x": float(np.mean(arr_ac[nb, 0])),
                "y": float(np.mean(arr_ac[nb, 1])),
                "r": float(np.median([acc[j]["r"] for j in nb])),
            })

    dashes_pre_stitched = 0
    if not jn_circles:
        # Invariant 4: No-Circle CAD Drawing Fallback!
        # First stitch any dashed pipes, then synthesize topological junction anchors from T/X/dead-ends!
        stroked_polylines, dashes_pre_stitched = stitch_dashed_polylines(stroked_polylines, jn_tree=None)
        jn_circles = detect_no_circle_anchors(
            stroked_polylines, anchor_toks, pipe_id_toks, len_toks, flow_arrows, main_font_sz
        )
        anchor_mode = "synthesized_no_circle"

    if not jn_circles:
        doc.close()
        raise ValueError("Could not detect junction/manhole anchor geometry in PDF.")

    odd_marks = 0
    if anchor_mode == "bezier_circles":
        odd_marks = _add_odd_style_circles(
            jn_circles, bezier_circles, stroked_polylines,
            [(t["x"], t["y"]) for t in anchor_toks], max(8.0, main_font_sz * 5.0),
        )
    jn_r = float(np.median([c["r"] for c in jn_circles]))
    jn_tree = cKDTree(np.array([(c["x"], c["y"]) for c in jn_circles]))

    # =========================================================================
    # STAGE 4: UNIVERSAL PIPE EXTRACTION (ENCODING D -> B -> UNIFIED PLANAR A+C)
    # =========================================================================
    fa_tree = cKDTree(np.array([(f["cx"], f["cy"]) for f in flow_arrows])) if flow_arrows else None
    src_tree = cKDTree(np.array([(s["x"], s["y"]) for s in src_toks])) if src_toks else None
    p_tok_tree = cKDTree(np.array([(t["x"], t["y"]) for t in (pipe_id_toks or len_toks)])) if (pipe_id_toks or len_toks) else None

    seam_tol = 0.55

    def near_seam(pt):
        return any(abs(pt[0] - sx) <= seam_tol for sx in clip_seams_x) or any(abs(pt[1] - sy) <= seam_tol for sy in clip_seams_y)

    metrics = {
        "chevronsFiltered": len(flow_arrows),
        "textArrowsFiltered": len(text_arrows),
        "ribbonSegmentsChained": 0,
        "dashesStitched": dashes_pre_stitched,
        "roadPairsFlagged": 0,
        "seamStitched": 0,
        "gapsBridged": 0,
        "oddJunctionMarks": odd_marks,
        "cutOffPartsJoined": 0,
        "splitPipeLabels": 0,
        "duplicatesRemoved": 0,
        "ocgLayersPresent": ocg_count,
        "blindMode": bool(blind_layerless),
        "anchorMode": anchor_mode,
        "pageRotationDeg": int(page.rotation or 0),
        "encodingUsed": [],
    }

    candidate_pipes = []
    notes = {"lines": [], "joins": []}  # pipe-like lines left unused, gaps closed: page points, for the review list

    # --- 4D. Encoding D: Consecutive Paired 3-Line 'f' Triangles (Microsoft Print to PDF!) ---
    # Check if this drawing primarily encodes conduits as paired 3-line filled triangles (e.g. Lahartara Sewer PDF!)
    tri_pairs = []
    if len(f_triangles) >= 100:
        sample_ws = []
        k = 0
        while k + 1 < len(f_triangles) and len(sample_ws) < 2000:
            i1, c1, v1, _ = f_triangles[k]
            i2, c2, v2, _ = f_triangles[k + 1]
            if c1 == c2 and i2 == i1 + 1 and len(set(v1) & set(v2)) == 2:
                res = pair_two_triangles_to_ribbon(v1, v2, expected_w=0.24)
                if res and res[3] > 1.5:
                    sample_ws.append(res[2])
                k += 2
            else:
                k += 1
        exp_w = float(np.median(sample_ws)) if sample_ws else 0.24
        anchor_tol_d = max(0.45, jn_r * 2.2)

        k = 0
        while k + 1 < len(f_triangles):
            i1, c1, v1, lyr1 = f_triangles[k]
            i2, c2, v2, _ = f_triangles[k + 1]
            if c1 == c2 and i2 == i1 + 1 and len(set(v1) & set(v2)) == 2:
                res = pair_two_triangles_to_ribbon(v1, v2, expected_w=exp_w)
                k += 2
                if not res:
                    continue
                m0, m1, rw, rL = res
                if rw > exp_w * 2.5:
                    continue
                d0, n0 = jn_tree.query(m0)
                d1, n1 = jn_tree.query(m1)
                h0, h1 = d0 <= anchor_tol_d, d1 <= anchor_tol_d
                if not (h0 or h1):
                    continue
                mid = ((m0[0] + m1[0]) * 0.5, (m0[1] + m1[1]) * 0.5)
                has_arrow = False
                arrow_dir = None
                if fa_tree is not None:
                    for ai in fa_tree.query_ball_point(mid, max(rL * 0.55, 2.5)):
                        fa = flow_arrows[ai]
                        if fa["color"] != c1:
                            continue
                        da, _ = pt_to_seg_dist_and_ang(fa["cx"], fa["cy"], m0[0], m0[1], m1[0], m1[1])
                        if da <= 0.65:
                            has_arrow = True
                            arrow_dir = (fa["dx"], fa["dy"])
                            break
                if (h0 and h1 and n0 != n1) or (has_arrow and (h0 or h1)):
                    tri_pairs.append({
                        "pts": [m0, m1],
                        "len": math.hypot(m1[0] - m0[0], m1[1] - m0[1]),
                        "color": c1,
                        "layer": lyr1,
                        "hit0": (h0, int(n0) if h0 else -1),
                        "hit1": (h1, int(n1) if h1 else -1),
                        "has_arrow": has_arrow,
                        "arrow_dir": arrow_dir,
                        "enc": "tri_pair",
                    })
            else:
                k += 1

    use_tri_pair_primary = len(tri_pairs) >= max(50, len(jn_circles) * 0.45)
    if use_tri_pair_primary:
        candidate_pipes.extend(tri_pairs)
        metrics["encodingUsed"].append("D_paired_triangles")

    center_tol = max(0.25, jn_r * 0.45)

    # --- 4B. Encoding B: BricsCAD 4-line / 're' Filled Quad Ribbons (Degree-2 Chained!) ---
    if not use_tri_pair_primary and len(quad_ribbons) >= 20:
        by_col_raw = defaultdict(list)
        for seg in quad_ribbons:
            by_col_raw[seg[2]].append(seg)

        by_col = {}
        for col, csegs in by_col_raw.items():
            ep_c = []
            for p0, p1, _, _, _, _ in csegs:
                ep_c.append(p0)
                ep_c.append(p1)
            d_hit, _ = jn_tree.query(np.array(ep_c))
            hit_cnt = int(np.sum(d_hit <= center_tol))
            # Reject pure road/topo colors (>=500 ribbon segments and <1.5% endpoint circle contact)
            if len(csegs) >= 500 and (hit_cnt / len(ep_c)) < 0.015:
                continue
            by_col[col] = csegs

        b_pipes_added = 0
        for col, csegs in by_col.items():
            ep = []
            for p0, p1, _, _, _, _ in csegs:
                ep.append(p0)
                ep.append(p1)
            ep_arr = np.array(ep)
            d_c, i_c = jn_tree.query(ep_arr)

            vert_id = [-1] * len(ep)
            vert_pos = [(c["x"], c["y"]) for c in jn_circles]
            vert_is_node = [True] * len(jn_circles)
            nn_idx = []
            for k in range(len(ep)):
                if d_c[k] <= center_tol:
                    vert_id[k] = int(i_c[k])
                else:
                    nn_idx.append(k)
            if nn_idx:
                nn_pts = ep_arr[nn_idx]
                nn_tree = cKDTree(nn_pts)
                vis = [False] * len(nn_idx)
                around = nn_tree.query_ball_point(nn_pts, 0.14, return_sorted=False)
                for il in range(len(nn_idx)):
                    if vis[il]:
                        continue
                    q = [il]
                    vis[il] = True
                    comp = []
                    while q:
                        cur = q.pop()
                        comp.append(cur)
                        for nb in around[cur]:
                            if not vis[nb]:
                                vis[nb] = True
                                q.append(nb)
                    vid = len(vert_pos)
                    vert_pos.append((float(np.mean(nn_pts[comp, 0])), float(np.mean(nn_pts[comp, 1]))))
                    vert_is_node.append(False)
                    for c_loc in comp:
                        vert_id[nn_idx[c_loc]] = vid

            adj = defaultdict(list)
            seen_s = set()
            se = []
            for si, s in enumerate(csegs):
                u, v = vert_id[2 * si], vert_id[2 * si + 1]
                if u == v:
                    continue
                sk = (min(u, v), max(u, v))
                if sk in seen_s:
                    continue
                seen_s.add(sk)
                eid = len(se)
                se.append((u, v, s[5]))
                adj[u].append((v, eid))
                adj[v].append((u, eid))

            def is_stop(v):
                return vert_is_node[v] or len(adj[v]) != 2

            used_e = set()
            open_chains = []
            floating = []  # pieces with a break at both ends, e.g. a tank feeder cut by break marks
            for v in list(adj.keys()):
                if not is_stop(v):
                    continue
                for nb, eid in adj[v]:
                    if eid in used_e:
                        continue
                    path = [v]
                    cur_v, cur_e = nb, eid
                    used_e.add(cur_e)
                    lyr_top = se[cur_e][2]
                    while not is_stop(cur_v):
                        path.append(cur_v)
                        nxt = [(x, e) for x, e in adj[cur_v] if e not in used_e]
                        if not nxt:
                            break
                        cur_v, cur_e = nxt[0]
                        used_e.add(cur_e)
                    path.append(cur_v)
                    n0, n1 = vert_is_node[path[0]], vert_is_node[path[-1]]
                    pts = [vert_pos[x] for x in path]
                    L = poly_len(pts)
                    if n0 and n1 and path[0] != path[-1]:
                        candidate_pipes.append({
                            "pts": pts, "len": L, "color": col, "layer": lyr_top,
                            "hit0": (True, path[0]), "hit1": (True, path[-1]),
                            "has_arrow": False, "arrow_dir": None, "enc": "quad_ribbon",
                        })
                        b_pipes_added += 1
                        metrics["ribbonSegmentsChained"] += max(0, len(path) - 2)
                    elif n0 != n1:
                        open_v = path[-1] if n0 else path[0]
                        open_chains.append({
                            "pts": pts, "len": L, "color": col, "layer": lyr_top,
                            "hit0": (n0, path[0] if n0 else -1),
                            "hit1": (n1, path[-1] if n1 else -1),
                            "open_end": 1 if n0 else 0,
                            "open_pt": vert_pos[open_v],
                            "open_deg": len(adj[open_v]),
                        })
                    elif not n0 and not n1 and L >= 1.0 and len(adj[path[0]]) == 1 and len(adj[path[-1]]) == 1:
                        floating.append(pts)

            col_start = len(candidate_pipes)
            pieces, loose = _extend_open_chains(open_chains, floating, src_tree, main_font_sz * 8.0, notes["joins"])
            metrics["gapsBridged"] += pieces

            # Bridge collinear valve/crossing gaps (same color, <=6.5pt) & attach Tanks/Multi-way Junctions
            used_oc = set()
            for i, a in enumerate(open_chains):
                if i in used_oc:
                    continue
                if a["open_deg"] >= 3:
                    candidate_pipes.append({
                        "pts": a["pts"], "len": a["len"], "color": col, "layer": a["layer"],
                        "hit0": a["hit0"], "hit1": a["hit1"], "has_arrow": False, "arrow_dir": None, "enc": "quad_unjn",
                    })
                    b_pipes_added += 1
                    used_oc.add(i)
                    continue
                best_j, best_d = -1, 6.5
                pa = a["open_pt"]
                p_prev = a["pts"][-2] if a["open_end"] == 1 else a["pts"][1]
                va = (pa[0] - p_prev[0], pa[1] - p_prev[1])
                vna = math.hypot(va[0], va[1]) or 1.0
                for j, b in enumerate(open_chains):
                    if j <= i or j in used_oc or b["open_deg"] != 1:
                        continue
                    pb = b["open_pt"]
                    dd = math.hypot(pa[0] - pb[0], pa[1] - pb[1])
                    if dd < best_d:
                        gx, gy = (pb[0] - pa[0]) / max(dd, 1e-6), (pb[1] - pa[1]) / max(dd, 1e-6)
                        if dd < 1.5 or ((va[0] * gx + va[1] * gy) / vna) > 0.70:
                            best_d, best_j = dd, j
                if best_j >= 0:
                    b = open_chains[best_j]
                    pts_a = a["pts"] if a["open_end"] == 1 else list(reversed(a["pts"]))
                    pts_b = b["pts"] if b["open_end"] == 0 else list(reversed(b["pts"]))
                    merged = pts_a + pts_b
                    d0, i0 = jn_tree.query(merged[0])
                    d1, i1 = jn_tree.query(merged[-1])
                    candidate_pipes.append({
                        "pts": merged, "len": poly_len(merged), "color": col, "layer": a["layer"],
                        "hit0": (d0 <= center_tol, int(i0) if d0 <= center_tol else -1),
                        "hit1": (d1 <= center_tol, int(i1) if d1 <= center_tol else -1),
                        "has_arrow": False, "arrow_dir": None, "enc": "quad_bridged",
                    })
                    metrics["gapsBridged"] += 1
                    if best_d > 1.5:
                        pb = b["open_pt"]
                        notes["joins"].append(((pa[0] + pb[0]) * 0.5, (pa[1] + pb[1]) * 0.5, best_d))
                    b_pipes_added += 1
                    used_oc.add(i)
                    used_oc.add(best_j)
                    continue
                is_src = False
                if src_tree is not None and src_tree.query(pa)[0] <= 22.0:
                    is_src = True
                elif p_tok_tree is not None:
                    mid = poly_midpoint(a["pts"])
                    if p_tok_tree.query(mid)[0] <= 10.0 and a["len"] >= 3.0:
                        is_src = True
                if is_src:
                    candidate_pipes.append({
                        "pts": a["pts"], "len": a["len"], "color": col, "layer": a["layer"],
                        "hit0": a["hit0"], "hit1": a["hit1"], "has_arrow": False, "arrow_dir": None, "enc": "quad_src",
                    })
                    b_pipes_added += 1
                    used_oc.add(i)
            if len(candidate_pipes) - col_start >= 3:
                notes["lines"].extend(loose)
                notes["lines"].extend(c["pts"] for i, c in enumerate(open_chains) if i not in used_oc)
        if b_pipes_added > 0:
            metrics["encodingUsed"].append("B_quad_ribbons")

    # --- 4A & 4C. Unified Planar Graph Builder (Dashed Stitcher + Parallel Road-Pair Guard + Encoding A & C) ---
    # Skip if Encoding D already extracted the full network (avoids Microsoft-PDF red road-centerline trap!)
    if not use_tri_pair_primary and stroked_polylines:
        if dashes_pre_stitched == 0:
            stroked_polylines, dashes_st = stitch_dashed_polylines(stroked_polylines, jn_tree=jn_tree, center_tol=center_tol)
            metrics["dashesStitched"] += dashes_st
        road_pair_idxs = flag_parallel_road_pairs(stroked_polylines, jn_tree=jn_tree, center_tol=center_tol)
        metrics["roadPairsFlagged"] = len(road_pair_idxs)

        cand_a, a_cnt, c_cnt = extract_unified_stroked_graph(
            stroked_polylines=stroked_polylines,
            jn_circles=jn_circles,
            jn_tree=jn_tree,
            jn_r=jn_r,
            center_tol=center_tol,
            flow_arrows=flow_arrows,
            src_tree=src_tree,
            main_font_sz=main_font_sz,
            near_seam_fn=near_seam,
            road_pair_idxs=road_pair_idxs,
            notes=notes,
        )
        candidate_pipes.extend(cand_a)
        if a_cnt > 0:
            metrics["encodingUsed"].append("A_stroked_polylines")
        if c_cnt > 0:
            metrics["encodingUsed"].append("C_triangulated_strips")
        if metrics["dashesStitched"] > 0:
            metrics["encodingUsed"].append("E_dashed_stitched")

    # --- 4E. Stitch Viewport Clip Seam Splits (e.g. Zone-4 x=2064.84) ---
    used_idx = set()
    stitched_pipes = []
    for i, a in enumerate(candidate_pipes):
        if i in used_idx:
            continue
        if a["hit0"][0] and a["hit1"][0]:
            stitched_pipes.append(a)
            used_idx.add(i)
            continue
        open_a_end = 1 if a["hit0"][0] else 0
        open_a_pt = a["pts"][-1] if open_a_end == 1 else a["pts"][0]
        if near_seam(open_a_pt):
            best_j, best_d = -1, 1.0
            for j, b in enumerate(candidate_pipes):
                if j <= i or j in used_idx or b["color"] != a["color"]:
                    continue
                if b["hit0"][0] and b["hit1"][0]:
                    continue
                open_b_end = 1 if b["hit0"][0] else 0
                open_b_pt = b["pts"][-1] if open_b_end == 1 else b["pts"][0]
                dd = math.hypot(open_a_pt[0] - open_b_pt[0], open_a_pt[1] - open_b_pt[1])
                if dd < best_d:
                    best_d, best_j = dd, j
            if best_j >= 0:
                b = candidate_pipes[best_j]
                pts_a = a["pts"] if open_a_end == 1 else list(reversed(a["pts"]))
                open_b_end = 1 if b["hit0"][0] else 0
                pts_b = b["pts"] if open_b_end == 0 else list(reversed(b["pts"]))
                merged = pts_a + pts_b[1:]
                d0, i0 = jn_tree.query(merged[0])
                d1, i1 = jn_tree.query(merged[-1])
                stitched_pipes.append({
                    "pts": merged, "len": poly_len(merged), "color": a["color"], "layer": a["layer"],
                    "hit0": (d0 <= center_tol, int(i0) if d0 <= center_tol else -1),
                    "hit1": (d1 <= center_tol, int(i1) if d1 <= center_tol else -1),
                    "has_arrow": a.get("has_arrow") or b.get("has_arrow"),
                    "arrow_dir": a.get("arrow_dir") or b.get("arrow_dir"),
                    "enc": "seam_stitched",
                })
                metrics["seamStitched"] += 1
                used_idx.add(i)
                used_idx.add(best_j)
                continue
        stitched_pipes.append(a)
        used_idx.add(i)

    # Deduplicate exact-overlapping duplicate pipes
    final_pipes = []
    seen_pkeys = set()
    seen_pairs = defaultdict(list)
    for p in stitched_pipes:
        u_pt = (round(p["pts"][0][0], 1), round(p["pts"][0][1], 1))
        v_pt = (round(p["pts"][-1][0], 1), round(p["pts"][-1][1], 1))
        m = poly_midpoint(p["pts"])
        pk = (min(u_pt, v_pt), max(u_pt, v_pt), round(m[0], 0), round(m[1], 0))
        if pk in seen_pkeys:
            metrics["duplicatesRemoved"] += 1
            continue
        seen_pkeys.add(pk)
        if p["hit0"][0] and p["hit1"][0]:
            pair = frozenset((p["hit0"][1], p["hit1"][1]))
            if any(abs(l - p["len"]) <= 0.1 * l and math.hypot(m[0] - x, m[1] - y) <= jn_r * 2.2 for l, x, y in seen_pairs[pair]):
                metrics["duplicatesRemoved"] += 1
                continue
            seen_pairs[pair].append((p["len"], m[0], m[1]))
        final_pipes.append(p)

    if domain != "sewer":
        final_pipes, parts_joined = _join_cut_off_parts(final_pipes, jn_circles, src_tree, main_font_sz * 0.75)
        metrics["cutOffPartsJoined"] = len(parts_joined)
        notes["joins"].extend(parts_joined)

    # =========================================================================
    # STAGE 5: BUILD GRAPH, ORIENT ALONG FLOW ARROWS & DROP DEGREE-0 ORPHANS
    # =========================================================================
    default_node_type = "manhole" if domain == "sewer" else "junction"
    raw_nodes = [{"_pdf_xy": (c["x"], c["y"]), "type": default_node_type, "label": None, "gl": None, "il": None, "depth": None} for c in jn_circles]
    raw_edges = []

    for p in final_pipes:
        def get_node(pt, hit_info):
            if hit_info[0]:
                return hit_info[1]
            for ni in range(len(jn_circles), len(raw_nodes)):
                ox, oy = raw_nodes[ni]["_pdf_xy"]
                if math.hypot(ox - pt[0], oy - pt[1]) <= 1.2:
                    return ni
            ni = len(raw_nodes)
            if domain == "sewer":
                ntype = "outfall"
                lbl = None
            else:
                near = src_tree.query_ball_point(pt, 22.0) if src_tree is not None else []
                ntype = "tank" if near else "junction"
                # Named by its own text rather than by the pump that often stands beside it
                lbl = min((src_toks[i] for i in near), key=lambda t: (not TANK_NAME.match(t["val"]), math.dist(pt, (t["x"], t["y"]))))["val"] if near else None
            raw_nodes.append({"_pdf_xy": (pt[0], pt[1]), "type": ntype, "label": lbl, "gl": None, "il": None, "depth": None})
            return ni

        u = get_node(p["pts"][0], p["hit0"])
        v = get_node(p["pts"][-1], p["hit1"])
        if u == v:
            continue
        pts = list(p["pts"])
        flow_oriented = False
        if p.get("arrow_dir") is not None:
            adx, ady = p["arrow_dir"]
            vx = pts[-1][0] - pts[0][0]
            vy = pts[-1][1] - pts[0][1]
            if vx * adx + vy * ady < 0:
                u, v = v, u
                pts.reverse()
            flow_oriented = True
        raw_edges.append({
            "u": u, "v": v, "_pdf_pts": pts, "_pdf_mid": poly_midpoint(pts),
            "len_pt": p["len"], "color": p["color"], "layer": p["layer"],
            "flow_oriented": flow_oriented, "label": None, "dia_mm": None, "material": "",
            "text_len_m": None, "slope_str": "", "slope_ratio": None,
        })

    if not raw_edges:
        doc.close()
        raise ValueError("Found junction marks but no pipe line between them in the PDF.")

    # Keep ONLY active connected nodes (degree >= 1)
    deg = Counter()
    for e in raw_edges:
        deg[e["u"]] += 1
        deg[e["v"]] += 1
    o2n = {}
    nodes = []
    for oi, n in enumerate(raw_nodes):
        if deg[oi] > 0:
            o2n[oi] = len(nodes)
            n["_circle"] = oi < len(jn_circles)
            nodes.append(n)
    edges = raw_edges
    for e in edges:
        e["u"] = o2n[e["u"]]
        e["v"] = o2n[e["v"]]

    # =========================================================================
    # STAGE 6: SPARSE OPTIMAL 1-TO-1 ATTRIBUTE MATCHING (WATER + SEWER)
    # =========================================================================
    spare_nodes, doubts, label_stats = {}, [], {}
    pipe_lines = [(e["u"], e["v"], e["_pdf_pts"]) for e in edges]
    nd_arr = np.array([n["_pdf_xy"] for n in nodes])
    nd_tree = cKDTree(nd_arr)

    if domain == "sewer" and il_toks and dep_toks:
        # Sewer column-stack matching: MH -> GL -> IL -> d (exact vertical stack!)
        gl_tree = cKDTree(np.array([(t["x"], t["y"]) for t in gl_toks])) if gl_toks else None
        il_tree = cKDTree(np.array([(t["x"], t["y"]) for t in il_toks]))
        dp_tree = cKDTree(np.array([(t["x"], t["y"]) for t in dep_toks]))

        gl_to_il = {}
        gl_to_dep = {}
        mh_to_gl_idx = {}
        if gl_tree is not None:
            dy_step = max(0.85, main_font_sz * 1.0)
            gi_edges = []
            for gi, g in enumerate(gl_toks):
                for ii in il_tree.query_ball_point([g["x"], g["y"] + dy_step], max(0.65, dy_step * 0.7)):
                    it = il_toks[ii]
                    gi_edges.append((gi, ii, math.hypot(it["x"] - g["x"], (it["y"] - g["y"]) - dy_step)))
            gl_to_il = {gi: il_toks[ii]["val"] for gi, ii, _ in sparse_bipartite_match(len(gl_toks), len(il_toks), gi_edges)}

            gd_edges = []
            for gi, g in enumerate(gl_toks):
                for di in dp_tree.query_ball_point([g["x"], g["y"] + 2.0 * dy_step], max(0.75, dy_step * 0.8)):
                    dt = dep_toks[di]
                    gd_edges.append((gi, di, math.hypot(dt["x"] - g["x"], (dt["y"] - g["y"]) - 2.0 * dy_step)))
            gl_to_dep = {gi: dep_toks[di]["val"] for gi, di, _ in sparse_bipartite_match(len(gl_toks), len(dep_toks), gd_edges)}

            mg_edges = []
            for mi, m in enumerate(node_id_toks):
                for gi in gl_tree.query_ball_point([m["x"] - dy_step, m["y"] + 2.0 * dy_step], max(1.6, dy_step * 1.7)):
                    g = gl_toks[gi]
                    mg_edges.append((mi, gi, math.hypot((g["x"] - m["x"]) + dy_step, (g["y"] - m["y"]) - 2.0 * dy_step)))
            mh_to_gl_idx = {mi: gi for mi, gi, _ in sparse_bipartite_match(len(node_id_toks), len(gl_toks), mg_edges)}

        nm_edges = []
        r_mh = max(6.5, main_font_sz * 6.5)
        for mi, m in enumerate(node_id_toks):
            for ni in nd_tree.query_ball_point([m["x"], m["y"]], r_mh):
                nm_edges.append((ni, mi))
        spare_nodes.update(enumerate(node_id_toks))
        named, doubts = match_junction_labels(nd_arr, [(t["val"], t["box"]) for t in node_id_toks], nm_edges, pipe_lines, label_stats)
        for ni, mi in named:
            spare_nodes.pop(mi, None)
            nodes[ni]["label"] = node_id_toks[mi]["val"]
            nodes[ni]["label_source"] = "text"
            gi = mh_to_gl_idx.get(mi)
            if gi is not None:
                nodes[ni]["gl"] = gl_toks[gi]["val"]
                nodes[ni]["gl_source"] = "text"
                if gi in gl_to_il:
                    nodes[ni]["il"] = gl_to_il[gi]
                if gi in gl_to_dep:
                    nodes[ni]["depth"] = gl_to_dep[gi]
    else:
        # General Water / Sewer (J-xxx + E-/bare GL) optimal 1-to-1 matching
        gl_tree = cKDTree(np.array([(t["x"], t["y"]) for t in gl_toks])) if gl_toks else None
        j_to_gl = {}
        used_gl = set()
        if gl_tree is not None:
            r_gl = max(4.0, main_font_sz * 6.5)
            jg_edges = []
            for ji, jt in enumerate(node_id_toks):
                for gi in gl_tree.query_ball_point([jt["x"], jt["y"]], r_gl):
                    gt = gl_toks[gi]
                    jg_edges.append((ji, gi, math.hypot(gt["x"] - jt["x"], gt["y"] - jt["y"]) + abs(gt["size"] - jt["size"]) * 3.0))
            for ji, gi, _ in sparse_bipartite_match(len(node_id_toks), len(gl_toks), jg_edges):
                j_to_gl[ji] = gl_toks[gi]["val"]
                used_gl.add(gi)

        spare_nodes.update({ji: {**jt, "gl": j_to_gl.get(ji)} for ji, jt in enumerate(node_id_toks)})
        jb_dists = [nd_tree.query([t["x"], t["y"]])[0] for t in node_id_toks]
        r_node_adapt = max(10.0, float(np.median(jb_dists)) * 3.8) if jb_dists else 15.0
        nm_edges = []
        for ji, jt in enumerate(node_id_toks):
            for ni in nd_tree.query_ball_point([jt["x"], jt["y"]], r_node_adapt):
                if nodes[ni]["type"] == "tank":
                    continue
                nm_edges.append((ni, ji))
        named, doubts = match_junction_labels(nd_arr, [(t["val"], t["box"]) for t in node_id_toks], nm_edges, pipe_lines, label_stats)
        for ni, ji in named:
            spare_nodes.pop(ji, None)
            nodes[ni]["label"] = node_id_toks[ji]["val"]
            nodes[ni]["label_source"] = "text"
            if ji in j_to_gl:
                nodes[ni]["gl"] = j_to_gl[ji]
                nodes[ni]["gl_source"] = "text"

        if domain != "sewer":
            metrics["stubsMerged"] = _merge_unlabelled_stubs(nodes, edges, main_font_sz * 0.9, notes["joins"])

        # Match remaining GLs to Tank nodes & any GL-only / unlabeled nodes right beside an unused GL token
        if gl_tree is not None:
            for n in nodes:
                if n["type"] == "tank" and n["gl"] is None:
                    px, py = n["_pdf_xy"]
                    rem = [
                        (math.hypot(gl_toks[i]["x"] - px, gl_toks[i]["y"] - py), i)
                        for i in gl_tree.query_ball_point([px, py], max(15.0, main_font_sz * 8.0))
                        if i not in used_gl
                    ]
                    if rem:
                        rem.sort()
                        n["gl"] = gl_toks[rem[0][1]]["val"]
                        n["gl_source"] = "text"
                        used_gl.add(rem[0][1])

            # Direct node <-> unused GL 1-to-1 matching (handles GL-only drawings with zero J-xxx labels!)
            unmatched_nodes = [ni for ni, n in enumerate(nodes) if n["gl"] is None]
            unused_gls = [gi for gi in range(len(gl_toks)) if gi not in used_gl]
            if unmatched_nodes and unused_gls:
                r_dir_gl = max(8.0, main_font_sz * 5.0)
                ng_edges = []
                for loc_u, ni in enumerate(unmatched_nodes):
                    px, py = nodes[ni]["_pdf_xy"]
                    for gi in gl_tree.query_ball_point([px, py], r_dir_gl):
                        if gi in used_gl:
                            continue
                        dd = math.hypot(gl_toks[gi]["x"] - px, gl_toks[gi]["y"] - py)
                        ng_edges.append((ni, gi, dd))
                for ni, gi, _ in sparse_bipartite_match(len(nodes), len(gl_toks), ng_edges):
                    if nodes[ni]["gl"] is None and gi not in used_gl:
                        nodes[ni]["gl"] = gl_toks[gi]["val"]
                        nodes[ni]["gl_source"] = "text"
                        used_gl.add(gi)

    # Pipe Attribute Bundling: anchor on L- if len_toks > pipe_id_toks (e.g. Sewer PDF has 12,481 L- vs 11,934 CO-!), else anchor on pipe_id_toks!
    anchor_on_len = len(len_toks) > len(pipe_id_toks) * 1.02
    anchors = len_toks if anchor_on_len else pipe_id_toks
    d_tree = cKDTree(np.array([(t["x"], t["y"]) for t in dia_toks])) if dia_toks else None
    sec_toks = pipe_id_toks if anchor_on_len else len_toks
    sec_tree = cKDTree(np.array([(t["x"], t["y"]) for t in sec_toks])) if sec_toks else None

    def auto_use_color(src_list, tgt_list, tgt_tree):
        if not src_list or not tgt_list or tgt_tree is None:
            return False
        same = 0
        n_chk = min(200, len(src_list))
        for item in src_list[:n_chk]:
            _, ti = tgt_tree.query([item["x"], item["y"]])
            if tgt_list[int(ti)]["color"] == item["color"]:
                same += 1
        return (same / max(1, n_chk)) > 0.6

    use_col_d = auto_use_color(anchors, dia_toks, d_tree)
    use_col_s = auto_use_color(anchors, sec_toks, sec_tree)

    a_to_dia = {}
    a_to_mat = {}
    spare_dias = dict(enumerate(dia_toks))
    if d_tree is not None and anchors:
        r_d = max(2.5, main_font_sz * 6.0) if not anchor_on_len else max(2.5, main_font_sz * 2.8)
        ad_edges = []
        for ai, at in enumerate(anchors):
            for di in d_tree.query_ball_point([at["x"], at["y"]], r_d):
                dt = dia_toks[di]
                if anchor_on_len and use_col_d and dt["color"] != at["color"]:
                    continue
                dd = math.hypot(dt["x"] - at["x"], dt["y"] - at["y"])
                c_pen = (0.0 if dt["color"] == at["color"] else 25.0) if use_col_d else 0.0
                ad_edges.append((ai, di, dd + c_pen + abs(math.sin(dt["ang"] - at["ang"])) * 2.5))
        for ai, di, _ in sparse_bipartite_match(len(anchors), len(dia_toks), ad_edges):
            a_to_dia[ai] = normalize_diameter_mm(spare_dias.pop(di)["val"], domain=domain)
            if dia_toks[di].get("mat"):
                a_to_mat[ai] = dia_toks[di]["mat"]

    a_to_sec = {}
    used_sec = set()
    if sec_tree is not None and anchors:
        r_s = max(3.5, main_font_sz * 7.5) if not anchor_on_len else max(3.5, main_font_sz * 3.8)
        as_edges = []
        for ai, at in enumerate(anchors):
            for si in sec_tree.query_ball_point([at["x"], at["y"]], r_s):
                st = sec_toks[si]
                if anchor_on_len and use_col_s and st["color"] != at["color"]:
                    continue
                dd = math.hypot(st["x"] - at["x"], st["y"] - at["y"])
                c_pen = (0.0 if st["color"] == at["color"] else 25.0) if use_col_s else 0.0
                as_edges.append((ai, si, dd + c_pen + abs(math.sin(st["ang"] - at["ang"])) * 2.5))
        for ai, si, _ in sparse_bipartite_match(len(anchors), len(sec_toks), as_edges):
            a_to_sec[ai] = sec_toks[si]["val"]
            used_sec.add(si)

    p_bundles = []
    for ai, at in enumerate(anchors):
        if anchor_on_len:
            p_bundles.append({
                "label": a_to_sec.get(ai),
                "dia": a_to_dia.get(ai),
                "mat": a_to_mat.get(ai),
                "len": at["val"],
                "x": at["x"], "y": at["y"], "ang": at["ang"], "color": at["color"],
            })
        else:
            p_bundles.append({
                "label": at["val"],
                "dia": a_to_dia.get(ai),
                "mat": a_to_mat.get(ai),
                "len": a_to_sec.get(ai),
                "x": at["x"], "y": at["y"], "ang": at["ang"], "color": at["color"],
            })

    # Sample polylines for O(N) edge<->bundle matching + auto scale calibration
    es_tree, es_owner = build_polyline_sample_tree(edges, step=max(5.0, main_font_sz * 3.0), pts_key="_pdf_pts")
    same_col_ep = 0
    sample_cnt = 0
    ratios = []
    if es_tree is not None:
        for b in p_bundles[:600]:
            cand_es = set(es_owner[h] for h in es_tree.query_ball_point([b["x"], b["y"]], max(8.0, main_font_sz * 6.0)))
            best_e, best_d = None, 1e18
            for ei in cand_es:
                dd, _ = pt_to_poly_dist_and_ang(b["x"], b["y"], edges[ei]["_pdf_pts"])
                if dd < best_d:
                    best_d, best_e = dd, ei
            if best_e is not None and best_d <= max(4.0, main_font_sz * 3.0):
                sample_cnt += 1
                if edges[best_e]["color"] == b["color"]:
                    same_col_ep += 1
                if b["len"] is not None and b["len"] >= 15.0 and edges[best_e]["len_pt"] >= 4.0:
                    ratios.append(b["len"] / edges[best_e]["len_pt"])
    use_color_ep = (same_col_ep / max(1, sample_cnt)) > 0.55
    scale_m_per_pt = float(np.median(ratios)) if ratios else 1.0

    search_r_ep = max(4.5, main_font_sz * 4.8) if anchor_on_len else max(18.0, main_font_sz * 7.5)
    led = _pipes_by_leader(edges, p_bundles, short_lines, scale_m_per_pt, main_font_sz) if domain == "water" and p_bundles else {}
    led_pipes = set(led.values())
    metrics["pipeLabelsByLeader"] = len(led)
    pe_edges = [(ei, bi, 0.0) for bi, ei in led.items()]
    if es_tree is not None and p_bundles:
        around = es_tree.query_ball_point([[b["x"], b["y"]] for b in p_bundles], search_r_ep * 1.4, return_sorted=False)
        for bi, b in enumerate(p_bundles):
            if bi in led:
                continue
            cand_es = set(es_owner[h] for h in around[bi]) - led_pipes
            for ei in cand_es:
                e = edges[ei]
                if anchor_on_len and use_color_ep and e["color"] != b["color"]:
                    continue
                dd, ang_e = pt_to_poly_dist_and_ang(b["x"], b["y"], e["_pdf_pts"])
                if dd > search_r_ep:
                    continue
                c_pen = (0.0 if e["color"] == b["color"] else 15.0) if use_color_ep else 0.0
                ang_pen = abs(math.sin(b["ang"] - ang_e)) * 2.5
                len_pen = 0.0
                if b["len"] is not None:
                    rel = abs(e["len_pt"] * scale_m_per_pt - b["len"]) / max(b["len"], 3.0)
                    len_pen = min(rel, 3.0) * (5.0 if anchor_on_len else 15.0)
                pe_edges.append((ei, bi, dd + c_pen + ang_pen + len_pen))

    # First the labels whose written length fits a pipe beside them. Matched all at once, one label without its pipe pushes a
    # whole chain of them to the pipe next to theirs, just to find a place for every one.
    def fits(ei, bi):
        want = p_bundles[bi]["len"]
        return bi in led or (want is not None and abs(edges[ei]["len_pt"] * scale_m_per_pt - want) <= max(2.0, 0.15 * want))
    pairs = []
    if domain == "water":
        pairs = sparse_bipartite_match(len(edges), len(p_bundles), [t for t in pe_edges if fits(*t[:2])])
        used_e, used_b = {t[0] for t in pairs}, {t[1] for t in pairs}
        pe_edges = [t for t in pe_edges if t[0] not in used_e and t[1] not in used_b]
    pairs += sparse_bipartite_match(len(edges), len(p_bundles), pe_edges)
    if domain == "water":
        # What is left on both sides: a name written farther off, when its length fits that one pipe and no other name does
        used_e, used_b = {t[0] for t in pairs}, {t[1] for t in pairs}
        left = [bi for bi, b in enumerate(p_bundles) if bi not in used_b and b["len"]]
        fit = [(ei, bi) for ei, e in enumerate(edges) if ei not in used_e for bi in left
               if abs(e["len_pt"] * scale_m_per_pt - p_bundles[bi]["len"]) <= max(0.6, 0.03 * p_bundles[bi]["len"])
               and pt_to_poly_dist_and_ang(p_bundles[bi]["x"], p_bundles[bi]["y"], e["_pdf_pts"])[0] <= 12.0 * main_font_sz]
        per_e, per_b = Counter(t[0] for t in fit), Counter(t[1] for t in fit)
        pairs += [(ei, bi, 0.0) for ei, bi in fit if per_e[ei] == 1 and per_b[bi] == 1]
    spare_pipes = dict(enumerate(p_bundles))
    for ei, bi, _ in pairs:
        b = spare_pipes.pop(bi)
        edges[ei]["_label_xy"] = (b["x"], b["y"])
        if b["label"]:
            edges[ei]["label"] = b["label"]
            edges[ei]["label_source"] = "text"
        if b["dia"] is not None:
            edges[ei]["dia_mm"] = int(b["dia"])
        edges[ei]["material"] = infer_material(b["dia"], b.get("mat"), domain=domain)
        if b["len"] is not None:
            edges[ei]["text_len_m"] = float(b["len"])
    if not pipe_id_toks and es_tree is not None:
        # Pipes without names: a size written without a length goes to the pipe it stands beside
        near, es = max(6.0, main_font_sz * 3.0), []
        for di, t in spare_dias.items():
            for ei in {es_owner[h] for h in es_tree.query_ball_point([t["x"], t["y"]], near * 1.5)}:
                dd, ang_e = pt_to_poly_dist_and_ang(t["x"], t["y"], edges[ei]["_pdf_pts"])
                if edges[ei]["dia_mm"] is None and dd <= near:
                    es.append((ei, di, dd + abs(math.sin(t["ang"] - ang_e)) * 2.5))
        for ei, di, _ in sparse_bipartite_match(len(edges), len(dia_toks), es):
            edges[ei]["dia_mm"] = normalize_diameter_mm(dia_toks[di]["val"], domain=domain)
            edges[ei]["material"] = infer_material(edges[ei]["dia_mm"], dia_toks[di]["mat"], domain=domain)
    if domain != "sewer":
        metrics["missedJunctionsAdded"] = _split_at_missed_junctions(
            nodes, edges, spare_pipes, spare_nodes, scale_m_per_pt, main_font_sz * 0.9, max(12.0, main_font_sz * 3.0))
        metrics["unusedNodeLabels"] = sorted(t["val"] for t in spare_nodes.values())
        metrics["unusedPipeLabels"] = sorted(b["label"] for b in spare_pipes.values() if b["label"])
    metrics["splitPipeLabels"] = _spread_lengths_over_split_pipes(edges, scale_m_per_pt)

    # Before the OCR: it would give such a line the size written on the pipe it is drawn along, and the line would stay
    edges, doubled = _without_doubles(edges, max(0.6, 0.9 * main_font_sz))
    metrics["pipeEdgesDropped"] = doubled

    # Surgical RapidOCR recovery on any residual missing nodes/pipes (when OCR is installed & enabled)
    if ocr_mode in ("auto", "on") and ocr_status["available"]:
        miss_n = sum(1 for n in nodes if n["gl"] is None)
        miss_e = sum(1 for e in edges if e["dia_mm"] is None)
        if (ocr_mode == "on" and (miss_n + miss_e) > 0) or (ocr_mode == "auto" and 0 < (miss_n + miss_e) <= 120):
            s_info = surgical_node_pipe_ocr(page, nodes, edges, domain=domain, main_font_sz=main_font_sz, scale_m_per_pt=scale_m_per_pt)
            ocr_info.update(s_info)

    # =========================================================================
    # STAGE 7: CONVERT TO NORTH-UP CARTESIAN METERS, ZONE-TAG, & FINALIZE
    # =========================================================================
    zone_headers = _extract_zone_headers(raw_spans, main_font_sz)
    zones_summary = _assign_zones_by_nearest_header(nodes, edges, zone_headers, pdf_h, scale_m_per_pt)

    # Labels that could as well name the junction next to theirs; a free junction only counts while it has no name
    free = [n["_pdf_xy"] for n in nodes if not n["label"]]
    sure = label_stats.get("least_sure")
    swapped = None if sure is None else (label_stats["swapped"], *(node_id_toks[sure][k] for k in ("val", "x", "y")))
    doubts = [(node_id_toks[l]["val"], node_id_toks[l2]["val"] if l2 is not None else "", *nd_arr[at]) for l, at, l2, at2 in doubts
              if l2 is not None or any(math.dist(p, nd_arr[at2]) <= 0.01 for p in free)]

    # Stage 0 already normalized all coordinates to upright `page.rect` space — convert straight to North-UP meters!
    for i, n in enumerate(nodes):
        dx, dy = n["_pdf_xy"]
        n["id"] = f"N{i + 1}"
        n["x"] = round(dx * scale_m_per_pt, 4)
        n["y"] = round((pdf_h - dy) * scale_m_per_pt, 4)  # North-UP Cartesian meters!
        n["pdf_x"] = round(dx, 3)
        n["pdf_y"] = round(dy, 3)
        del n["_pdf_xy"]
        n.pop("_circle", None)

    for i, e in enumerate(edges):
        e["id"] = f"P{i + 1}"
        e["pts"] = [(round(dx * scale_m_per_pt, 4), round((pdf_h - dy) * scale_m_per_pt, 4)) for dx, dy in e["_pdf_pts"]]
        e["pdf_pts"] = [(round(dx, 3), round(dy, 3)) for dx, dy in e["_pdf_pts"]]
        e["geom_len_m"] = round(e["len_pt"] * scale_m_per_pt, 3)
        e["length_m"] = float(e["text_len_m"]) if (e["text_len_m"] is not None and e["text_len_m"] > 0) else max(e["geom_len_m"], 0.5)
        del e["_pdf_pts"]
        del e["_pdf_mid"]
        e.pop("_label_xy", None)

    # What the engineer has to look at: labels and lines that were left out, and the joins made on the way
    left_out = [("junction", t["val"], t["x"], t["y"]) for t in spare_nodes.values()]
    left_out += [("pipe", b["label"], b["x"], b["y"]) for b in spare_pipes.values() if b["label"]]
    if anchor_on_len:
        left_out += [("pipe", t["val"], t["x"], t["y"]) for i, t in enumerate(sec_toks) if i not in used_sec]
        if len(pipe_id_toks) < 0.5 * len(len_toks):  # lengths are the only pipe labels of this drawing
            left_out += [("pipe", f"L-{b['len']:g}", b["x"], b["y"]) for b in spare_pipes.values() if not b["label"]]
    if domain != "sewer":
        tanks = [(n["pdf_x"], n["pdf_y"]) for n in nodes if n["type"] == "tank"]
        nameless = attach_tank_facts([(n["pdf_x"], n["pdf_y"], n) for n in nodes if n["type"] == "tank"],
                                     [s for s in raw_spans if not is_masked(s["x"], s["y"])], [(n["pdf_x"], n["pdf_y"]) for n in nodes])
        left_out += [("tank", t["val"], t["x"], t["y"]) for t in unused_tanks(
            [t for t in src_toks if re.match(r"(?:T|OHT|ESR|ELSR|OHSR|GSR|CWR)[-_ ]?\d", t["val"], re.I)]
            + [{"val": s["text"], "x": s["x"], "y": s["y"]} for s in nameless], tanks, main_font_sz * 12.0)]
        bare = set(zones_without_tank(nodes))
        metrics["zonesWithoutTank"] = [{"label": z["name"], "x": round(z["x"] * scale_m_per_pt, 3), "y": round((pdf_h - z["y"]) * scale_m_per_pt, 3)}
                                       for z in zone_headers if z["name"] in bare]
    lines = loose_lines(notes["lines"], [e["pdf_pts"] for e in edges], center_tol, max(jn_r * 6.0, main_font_sz * 1.5), main_font_sz * 12.0)
    attach_review(metrics, nodes, lambda x, y: (x * scale_m_per_pt, (pdf_h - y) * scale_m_per_pt), scale_m_per_pt,
                  left_out, lines, merge_places(notes["joins"], jn_r * 3.0), [e["label"] for e in edges],
                  main_font_sz * 20.0 * scale_m_per_pt, doubts, swapped)
    metrics["scaleSamples"] = len(ratios)

    components = compute_components(nodes, edges)
    abstract_total = _extract_pipe_abstract_total(raw_spans)
    metrics.update({
        "pageWidthPt": round(pdf_w, 2),
        "pageHeightPt": round(pdf_h, 2),
        "pageIndex": page_index,
        "pageCount": len(doc),
        "fullestPage": fullest_page(doc),
        "inputNodeTokens": len(node_id_toks),
        "inputPipeTokens": len(anchors),
        "abstractTotalM": abstract_total,
    })
    doc.close()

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
        zones=zones_summary,
        ocr_info=ocr_info,
    )
