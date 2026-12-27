"""
Universal DXF Hydraulic Network Extractor (Water Supply & Gravity Sewer) via `ezdxf`.
Classifies INSERT blocks PURELY geometrically (1-2 concentric CIRCLEs -> Node Anchors,
3-4 vertex LWPOLYLINEs -> Outfall Triangles / Flow Arrows separated by endpoint-vs-midpoint contact),
supports raw CIRCLE / POINT / LWPOLYLINE / LINE / POLYLINE / TEXT / MTEXT / ATTRIB,
and works identically in BOTH Normal AND 100% Blind Mode (ignoring all layer & block names!).
"""
import math
import os
import re
import time
from collections import Counter, defaultdict
import numpy as np
from scipy.spatial import cKDTree
import ezdxf

from .geometry import (
    poly_len,
    poly_midpoint_and_tangent,
    pt_to_poly_dist_and_ang,
    normalize_diameter_mm,
    infer_material,
    size_from_layer,
    split_label,
)
from .matching import (
    dedup_tokens_spatial,
    sparse_bipartite_match,
    labels_in_reach,
    match_junction_labels,
    split_leaders,
    text_box,
    build_polyline_sample_tree,
    compute_components,
)
from .dxf_pipes import build_pipes
from .review import attach_review, loose_lines, merge_places, unused_tanks
from .tanks import attach_tank_facts
from .schema import build_canonical_network

SOURCE_RX = r"\b(?:OHT|ESR|ELSR|OHSR|GSR|CWR|WTP|T-\d+|STP|SPS|OF-\d+)\b"
NOT_A_SOURCE_RX = r"LOCATION|LAND\s+FOR|\bSITE|\bZONE\s*$|PLAN|DRAWING"


def _clean_mtext(raw):
    if not raw:
        return ""
    s = re.sub(r"\\P", " ", raw)
    s = re.sub(r"\\[A-Za-z][^;]*;", "", s)
    s = s.replace("{", "").replace("}", "")
    return s.strip()


def _box_from(x, y, ang, text, height, right, up, width=1.0):
    """The rectangle of a text whose anchor (x, y) lies `right` text lengths and `up` text heights before its middle."""
    length = 0.8 * height * width * len(text)
    a, b = right * length, up * height
    return text_box(x + a * math.cos(ang) - b * math.sin(ang), y + a * math.sin(ang) + b * math.cos(ang), length, height, ang)


def _single_line_box(e, text, unit):
    """The rectangle of a TEXT or ATTRIB: a centred or right-aligned one is anchored at its second point."""
    h, ang, side = float(e.dxf.height or 0.0) * unit, math.radians(float(e.dxf.rotation or 0.0)), int(e.dxf.halign or 0)
    p, right, up = e.dxf.insert, 0.5, 0.5
    if (side in (1, 2, 4) or (side == 0 and e.dxf.valign)) and e.dxf.hasattr("align_point"):
        p, right = e.dxf.align_point, {0: 0.5, 2: -0.5}.get(side, 0.0)
        up = 0.0 if side == 4 else {2: 0.0, 3: -0.5}.get(int(e.dxf.valign or 0), 0.5)
    return _box_from(float(p.x) * unit, float(p.y) * unit, ang, text, h, right, up, float(e.dxf.width or 1.0))


def _text_lines(raw, x, y, ang, height, attach=1):
    """The lines of a text block, each at its own place: one MTEXT often holds the junction's name and its level."""
    lines = [t.strip() for t in re.split(r"[\r\n]+|\\P", raw or "")]
    right = {1: 0.5, 2: 0.0, 0: -0.5}[attach % 3]
    above = (len(lines) - 1) * 1.66 * [0.0, 0.5, 1.0][min(2, max(0, attach - 1) // 3)]
    up = [-0.5, 0.0, 0.5][min(2, max(0, attach - 1) // 3)]
    for k, t in enumerate(lines):
        t = _clean_mtext(t)
        if t:
            down = k * 1.66 * height
            yield (t, x + down * math.sin(ang), y - down * math.cos(ang),
                   _box_from(x, y, ang, t, height, right, up + above - k * 1.66))


def _bare_levels(node_toks, explicit, bare, whole):
    """
    Ground levels written as a plain number (78.443) beside the junction's name. Taken only when most junctions without
    a "GL" text have such a number, so that a stray number is never read as a level. Once decimals show the usual range,
    a whole number (79) beside a junction counts too.
    """
    if not node_toks or not bare:
        return []
    ex = cKDTree(np.array([(t["x"], t["y"]) for t in explicit])) if explicit else None
    open_toks = [t for t in node_toks if ex is None or ex.query((t["x"], t["y"]))[0] > 10.0]
    if not open_toks:
        return []
    names = cKDTree(np.array([(t["x"], t["y"]) for t in open_toks]))
    near = [t for t in bare if names.query((t["x"], t["y"]))[0] <= 10.0]
    served = set()
    for t in near:
        served.update(names.query_ball_point((t["x"], t["y"]), 10.0))
    if len(served) < max(3, 0.6 * len(open_toks)):
        return []
    lo, hi = np.percentile([t["val"] for t in near], [1, 99])
    return near + [t for t in whole if lo - 5.0 <= t["val"] <= hi + 5.0 and names.query((t["x"], t["y"]))[0] <= 10.0]


def extract_dxf_network(dxf_path, blind_mode=False, domain_override=None):
    """
    Extract a topologically pure, flow-oriented Water or Gravity Sewer network from an AutoCAD/BricsCAD DXF.
    """
    t0 = time.time()
    try:
        dxf = ezdxf.readfile(dxf_path)
    except Exception as e:
        raise ValueError(f"Invalid or unreadable DXF file: {e}") from e
    msp = dxf.modelspace()
    # Read DXF $INSUNITS to normalize millimeter/centimeter/feet drawings cleanly to meters
    insunits = int(dxf.header.get("$INSUNITS", 0) or 0)
    unit_to_m = {1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1.0}.get(insunits, 1.0)
    unit_name = {1: "inches", 2: "feet", 4: "millimetres", 5: "centimetres", 6: "metres"}.get(insunits)

    # 1. Pure Geometric Block Classification (ZERO reliance on block names when blind_mode=True!)
    block_geom_type = {}
    block_r = {}
    for blk in dxf.blocks:
        if blk.name.startswith("*"):
            continue
        ents = list(blk)
        etypes = Counter(e.dxftype() for e in ents)
        if len(ents) in (1, 2) and etypes.get("CIRCLE", 0) == len(ents):
            block_geom_type[blk.name] = "circle_anchor"
            block_r[blk.name] = max(float(e.dxf.radius or 0.0) for e in ents)
        elif len(ents) == 1 and etypes.get("LWPOLYLINE", 0) == 1:
            pts = list(ents[0].get_points("xy"))
            if len(pts) in (3, 4):
                block_geom_type[blk.name] = "small_poly_3_4"

    inserts_by_sig = defaultdict(list)
    raw_circles = []
    all_polylines = []
    raw_texts = []
    own_names, own_pipes = [], []
    blocks_decoded = 0

    u_s = unit_to_m
    def _ok_xy(x, y):
        return math.isfinite(x) and math.isfinite(y)

    for e in msp:
        et = e.dxftype()
        lyr = "0" if blind_mode else (e.dxf.layer or "0")
        if et == "INSERT":
            bn = e.dxf.name
            gtype = block_geom_type.get(bn)
            p = e.dxf.insert
            px, py = float(p.x) * u_s, float(p.y) * u_s
            if gtype and _ok_xy(px, py):
                key = (gtype, "BLIND" if blind_mode else bn)
                inserts_by_sig[key].append({"x": px, "y": py, "rot": float(e.dxf.rotation or 0.0), "lyr": lyr, "bn": bn,
                                              "r": block_r.get(bn, 0.0) * abs(float(e.dxf.xscale or 1.0)) * u_s})
                blocks_decoded += 1
            # Also collect block ATTRIBs if any
            if hasattr(e, "attribs"):
                for att in e.attribs:
                    val = (att.dxf.text or "").strip()
                    if val:
                        ap = att.dxf.insert
                        ax, ay = float(ap.x) * u_s, float(ap.y) * u_s
                        if _ok_xy(ax, ay):
                            raw_texts.append({"text": val, "x": ax, "y": ay, "ang": 0.0, "lyr": lyr, "tag": att.dxf.tag,
                                              "box": _single_line_box(att, val, u_s)})
        elif et == "CIRCLE":
            p = e.dxf.center
            cx, cy = float(p.x) * u_s, float(p.y) * u_s
            r = float(e.dxf.radius or 0.0) * u_s
            if _ok_xy(cx, cy) and 0.02 <= r <= 20.0:
                raw_circles.append({"x": cx, "y": cy, "r": r, "lyr": lyr})
        elif et == "LWPOLYLINE":
            pts = [(float(pt[0]) * u_s, float(pt[1]) * u_s) for pt in e.get_points("xy") if _ok_xy(float(pt[0]), float(pt[1]))]
            if len(pts) >= 2:
                L = poly_len(pts)
                if L >= 0.05:
                    all_polylines.append({"pts": pts, "len": L, "lyr": lyr, "color": e.dxf.color})
        elif et == "POLYLINE":
            pts = [(float(v.dxf.location.x) * u_s, float(v.dxf.location.y) * u_s) for v in e.vertices if _ok_xy(float(v.dxf.location.x), float(v.dxf.location.y))]
            if len(pts) >= 2:
                L = poly_len(pts)
                if L >= 0.05:
                    all_polylines.append({"pts": pts, "len": L, "lyr": lyr, "color": e.dxf.color})
        elif et == "LINE":
            sx, sy = float(e.dxf.start.x) * u_s, float(e.dxf.start.y) * u_s
            ex, ey = float(e.dxf.end.x) * u_s, float(e.dxf.end.y) * u_s
            if _ok_xy(sx, sy) and _ok_xy(ex, ey):
                pts = [(sx, sy), (ex, ey)]
                L = poly_len(pts)
                if L >= 0.05:
                    all_polylines.append({"pts": pts, "len": L, "lyr": lyr, "color": e.dxf.color})
        elif et == "LEADER":
            pts = [(float(v[0]) * u_s, float(v[1]) * u_s) for v in e.vertices if _ok_xy(float(v[0]), float(v[1]))]
            if len(pts) >= 2:
                all_polylines.append({"pts": pts, "len": poly_len(pts), "lyr": lyr, "color": e.dxf.color, "leader": True})
        elif et == "TEXT":
            txt = (e.dxf.text or "").strip()
            if txt.startswith("WLN|"):  # the app's own plan names every junction once more, unseen, at its very centre
                p, said = e.dxf.insert, txt.split("|")
                if _ok_xy(float(p.x), float(p.y)):
                    own_names.append((float(p.x) * u_s, float(p.y) * u_s, said[1]))
            elif txt.startswith("WLP|"):  # ... and every pipe half way along it
                p, said = e.dxf.insert, txt.split("|")
                if _ok_xy(float(p.x), float(p.y)):
                    own_pipes.append((float(p.x) * u_s, float(p.y) * u_s, said[1]))
            elif txt:
                p = e.dxf.insert
                tx, ty = float(p.x) * u_s, float(p.y) * u_s
                if _ok_xy(tx, ty):
                    raw_texts.append({"text": txt, "x": tx, "y": ty, "ang": math.radians(float(e.dxf.rotation or 0.0)), "lyr": lyr,
                                      "h": float(e.dxf.height or 0.0) * u_s, "box": _single_line_box(e, txt, u_s)})
        elif et == "MTEXT":
            p = e.dxf.insert
            tx, ty = float(p.x) * u_s, float(p.y) * u_s
            ang, h = math.radians(float(getattr(e.dxf, "rotation", 0.0) or 0.0)), float(e.dxf.char_height or 0.0) * u_s
            if _ok_xy(tx, ty):
                for txt, lx, ly, box in _text_lines(e.plain_text() if hasattr(e, "plain_text") else e.text, tx, ty, ang, h,
                                                    int(e.dxf.attachment_point or 1)):
                    raw_texts.append({"text": txt, "x": lx, "y": ly, "ang": ang, "lyr": lyr, "h": h, "box": box})

    # Several facts on one line, as "P-12 D110": one text for each. Where sizes stand beside the pipe names like that, a plain
    # "L33" is a length too
    split = [(t, split_label(t["text"])) for t in raw_texts]
    if sum(1 for _, s in split if s and len(s) > 1 and re.match(r"^P[-_]\d", s[0], re.I)) >= 3:
        split = [(t, s or ([f"L-{m.group(1)} m"] if (m := re.match(r"^L[-:=\s]*(\d+(?:\.\d+)?)$", t["text"], re.I)) else None)) for t, s in split]
    raw_texts = [dict(t, text=one) for t, s in split for one in (s or [t["text"]])]

    # 2. Auto-detect Domain (Sewer vs Water) & Parse Text Tokens
    mh_hits = sum(1 for t in raw_texts if re.match(r"^MH[-_]?\d+$", t["text"], re.I))
    sl_hits = sum(1 for t in raw_texts if re.search(r"1/S|\b1\s*:\s*\d+", t["text"], re.I))
    j_hits = sum(1 for t in raw_texts if re.match(r"^J[-_]?\d+$", t["text"], re.I))
    if domain_override in ("water", "sewer"):
        domain = domain_override
    elif (mh_hits + sl_hits) >= max(10, j_hits):
        domain = "sewer"
    else:
        domain = "water"

    node_id_toks, gl_explicit, il_toks, dep_toks = [], [], [], []
    p_toks, slope_toks, dia_toks, meter_toks = [], [], [], []
    src_toks = []
    gl_bare, gl_whole = [], []

    for tk in raw_texts:
        txt = tk["text"]
        x, y, ang = tk["x"], tk["y"], tk["ang"]
        if re.match(r"^(?:MH|M|IC|SMH|DMH)[-_]\d+[A-Z]?$", txt, re.I):
            node_id_toks.append({"val": txt, "x": x, "y": y, "box": tk["box"]})
        elif re.match(r"^J[-_]\d+[A-Z]?$", txt, re.I):
            node_id_toks.append({"val": txt, "x": x, "y": y, "box": tk["box"]})
        elif re.match(r"^(?:GL|E|RL)[-:=_\s]*(\d{1,4}\.\d+)\s*m?$", txt, re.I):
            v = float(re.search(r"(\d{1,4}\.\d+)", txt).group(1))
            gl_explicit.append({"val": v, "x": x, "y": y})
        elif re.match(r"^IL[-:=_\s]*(\d{1,4}\.\d+)\s*m?$", txt, re.I):
            v = float(re.search(r"(\d{1,4}\.\d+)", txt).group(1))
            il_toks.append({"val": v, "x": x, "y": y})
        elif re.match(r"^d[-:=_\s]*(\d{1,3}\.\d+)\s*m?$", txt):
            v = float(re.search(r"(\d{1,3}\.\d+)", txt).group(1))
            dep_toks.append({"val": v, "x": x, "y": y})
        elif re.match(r"^(?:P|CO|FM|RM)[-_]\d+[A-Z]?$", txt, re.I):
            p_toks.append({"val": txt, "x": x, "y": y, "ang": ang, "box": tk["box"]})
        elif re.match(r"^([\d,]+)\s*1/S$", txt, re.I):
            lhs = re.split(r"1/s", txt, flags=re.I)[0]
            v = float(re.sub(r"[^0-9.]", "", lhs))
            slope_toks.append({"val": v, "str": f"1:{int(round(v))}", "x": x, "y": y, "ang": ang, "box": tk["box"]})
        elif re.match(r"^1\s*[:/]\s*([\d,]+)$", txt, re.I):
            v = float(re.sub(r"[^0-9.]", "", re.split(r"[:/]", txt)[1]))
            slope_toks.append({"val": v, "str": f"1:{int(round(v))}", "x": x, "y": y, "ang": ang, "box": tk["box"]})
        elif re.match(r"^(?:(?:D|HD|DI|CI|PVC|HDPE|RCC|SWG)[-:=_\s]*)?([\d,]+(?:\.\d+)?)\s*mm$", txt, re.I):
            m = re.match(r"^([A-Za-z]+)?[-:=_\s]*([\d,]+(?:\.\d+)?)", txt)
            mat_raw = m.group(1) if (m and m.group(1) and m.group(1).upper() != "D") else None
            v = float(m.group(2).replace(",", ""))
            dia_toks.append({"val": normalize_diameter_mm(v, domain=domain), "mat": mat_raw, "x": x, "y": y, "ang": ang, "box": tk["box"]})
        elif re.match(r"^(?:HD|DI|CI|PVC|HDPE|MS|RCC)[-:=_\s]*(\d+)$", txt, re.I):
            m = re.match(r"^([A-Za-z]+)[-:=_\s]*(\d+)$", txt, re.I)
            dia_toks.append({"val": normalize_diameter_mm(float(m.group(2)), domain=domain), "mat": m.group(1), "x": x, "y": y, "ang": ang, "box": tk["box"]})
        elif re.match(r"^(?:L[-:=_\s]*)?([\d,]+(?:\.\d+)?)\s*m$", txt, re.I):
            v = float(re.search(r"([\d,]+(?:\.\d+)?)", txt).group(1).replace(",", ""))
            is_prefixed_l = txt.upper().startswith("L")
            meter_toks.append({"val": v, "x": x, "y": y, "ang": ang, "prefixed_l": is_prefixed_l, "box": tk["box"]})
        elif re.match(r"^\d{1,4}\.\d{1,4}$", txt):
            gl_bare.append({"val": float(txt), "x": x, "y": y})
        elif re.match(r"^\d{2,4}$", txt):
            gl_whole.append({"val": float(txt), "x": x, "y": y})
        elif len(txt) <= 40 and re.search(SOURCE_RX, txt, re.I) and not re.search(NOT_A_SOURCE_RX, txt, re.I):
            named = re.sub(r"\s*\((?:TANK|RESERVOIR|[\d.,]+\s*KL)\)\s*$", "", txt, flags=re.I)  # as the app's own plan writes them
            src_toks.append({"val": named or txt, "x": x, "y": y, "h": tk.get("h", 0.0)})
    if domain == "water":
        gl_explicit += _bare_levels(node_id_toks, gl_explicit, gl_bare, gl_whole)

    # 3. Identify Node Anchors & Flow Arrows PURELY Geometrically
    nid_tree = cKDTree(np.array([(t["x"], t["y"]) for t in node_id_toks])) if node_id_toks else None
    default_ntype = "manhole" if domain == "sewer" else "junction"
    nodes = []
    small_polys = []

    for (gtype, _), lst in inserts_by_sig.items():
        if gtype == "circle_anchor":
            if nid_tree is not None:
                ds, _ = nid_tree.query(np.array([(c["x"], c["y"]) for c in lst]))
                if float(np.mean(ds <= 25.0)) >= 0.80:
                    nodes.extend({"x": c["x"], "y": c["y"], "r": c["r"]} for c in lst)
            else:
                nodes.extend({"x": c["x"], "y": c["y"], "r": c["r"]} for c in lst)
        elif gtype == "small_poly_3_4":
            small_polys.extend(lst)

    # Also support drawings where junctions/manholes are raw CIRCLE entities instead of INSERT blocks
    if not nodes and raw_circles:
        by_r = defaultdict(list)
        for c in raw_circles:
            by_r[round(c["r"], 1)].append(c)
        for _, clist in sorted(by_r.items(), key=lambda kv: -len(kv[1])):
            if len(clist) < 5:
                continue
            if nid_tree is not None:
                ds, _ = nid_tree.query(np.array([(c["x"], c["y"]) for c in clist]))
                if float(np.mean(ds <= 25.0)) >= 0.78:
                    nodes.extend({"x": c["x"], "y": c["y"], "r": c["r"]} for c in clist)

    if not nodes:
        raise ValueError("Could not detect junction/manhole anchors in DXF.")

    # Deduplicate overlapping anchors
    nd_raw_arr = np.array([(n["x"], n["y"]) for n in nodes])
    nr_tree = cKDTree(nd_raw_arr)
    used_nr = set()
    dedup_nodes = []
    for i in range(len(nodes)):
        if i in used_nr:
            continue
        nb = nr_tree.query_ball_point(nd_raw_arr[i], 0.25)
        for j in nb:
            used_nr.add(j)
        dedup_nodes.append({
            "x": float(np.mean(nd_raw_arr[nb, 0])),
            "y": float(np.mean(nd_raw_arr[nb, 1])),
            "r": max(nodes[j]["r"] for j in nb),
            "type": default_ntype, "label": None, "gl": None, "il": None, "depth": None,
        })
    nodes = dedup_nodes

    # 4. Pipes between the anchors, with bends drawn in pieces, junctions passed straight through and tanks named by text
    letters = [t["h"] for t in raw_texts if t.get("h")]
    all_polylines, held = split_leaders(all_polylines, nodes, [t["box"] for t in raw_texts], [t["box"] for t in node_id_toks])
    led = {l: nodes[n] for l, n in held.items()}  # name -> the junction its leader line comes from
    if own_names and node_id_toks:
        # A junction moved in CAD without this mark, or a name written anew, is read like any other
        marks, written, sure = cKDTree(np.array([(n["x"], n["y"]) for n in nodes])), defaultdict(list), {}
        for k, t in enumerate(node_id_toks):
            written[t["val"].upper()].append(k)
        for x, y, name in own_names:
            d, ni = marks.query((x, y))
            same = [k for k in written.get(name.upper(), ()) if k not in sure]
            if d <= 0.02 and same:
                k = min(same, key=lambda q: math.hypot(node_id_toks[q]["x"] - x, node_id_toks[q]["y"] - y))
                if math.hypot(node_id_toks[k]["x"] - x, node_id_toks[k]["y"] - y) <= 40.0 * max(letters or [1.0]):
                    sure[k] = nodes[int(ni)]
        given = {id(n) for n in sure.values()}
        led = {**{k: n for k, n in led.items() if id(n) not in given}, **sure}
    pipes, joins, loose = build_pipes(all_polylines, nodes, small_polys, src_toks, domain, letters=float(np.median(letters)) if letters else 0.0)
    edges = [{
        **p, "label": None, "dia_mm": None, "material": "", "slope_str": "", "slope_ratio": None,
        "text_len_m": None, "flow_oriented": False, "color": "#0080ff",
    } for p in pipes]
    if not edges:
        raise ValueError("Found junction marks but no pipe line between them in the DXF.")

    # 5. Orient Pipes along FLOWARROW Insert Rotation using True Polyline Midpoint!
    oriented_cnt = 0
    if small_polys and edges:
        fa_tree = cKDTree(np.array([(f["x"], f["y"]) for f in small_polys]))
        for e in edges:
            mid, tang = poly_midpoint_and_tangent(e["pts"])
            df, fi = fa_tree.query(mid)
            if df <= max(3.0, e["len"] * 0.45):
                rot = math.radians(small_polys[int(fi)]["rot"])
                if tang[0] * math.cos(rot) + tang[1] * math.sin(rot) < 0:
                    e["u"], e["v"] = e["v"], e["u"]
                    e["pts"] = list(reversed(e["pts"]))
                e["flow_oriented"] = True
                oriented_cnt += 1

    # Drop unused degree-0 nodes
    deg = Counter()
    for e in edges:
        deg[e["u"]] += 1
        deg[e["v"]] += 1
    o2n = {}
    act_nodes = []
    for oi, n in enumerate(nodes):
        if deg[oi] > 0:
            o2n[oi] = len(act_nodes)
            act_nodes.append(n)
    for e in edges:
        e["u"] = o2n[e["u"]]
        e["v"] = o2n[e["v"]]
    nodes = act_nodes

    # 6. Sparse Optimal 1-to-1 Node & Pipe Attribute Matching
    used_meter_as_gl = set()
    mh_to_gl = {}

    if gl_explicit and node_id_toks:
        gt = cKDTree(np.array([(t["x"], t["y"]) for t in gl_explicit]))
        mg = []
        for mi, m in enumerate(node_id_toks):
            for gi in gt.query_ball_point([m["x"], m["y"]], 10.0):
                mg.append((mi, gi, math.hypot(gl_explicit[gi]["x"] - m["x"], gl_explicit[gi]["y"] - m["y"])))
        mh_to_gl = {mi: gl_explicit[gi]["val"] for mi, gi, _ in sparse_bipartite_match(len(node_id_toks), len(gl_explicit), mg)}
    elif meter_toks and node_id_toks:
        # Sewer DXF style: '85.41 m' right beside 'MH-1173' (distinct from pipe lengths!)
        mt_tree = cKDTree(np.array([(t["x"], t["y"]) for t in meter_toks]))
        mg = []
        for mi, m in enumerate(node_id_toks):
            for ti in mt_tree.query_ball_point([m["x"], m["y"]], 6.5):
                tk = meter_toks[ti]
                if not tk["prefixed_l"] and 25.0 <= tk["val"] <= 3000.0:
                    mg.append((mi, ti, math.hypot(tk["x"] - m["x"], tk["y"] - m["y"])))
        for mi, ti, _ in sparse_bipartite_match(len(node_id_toks), len(meter_toks), mg):
            mh_to_gl[mi] = meter_toks[ti]["val"]
            used_meter_as_gl.add(ti)

    spare_nodes, doubts, label_stats = dict(enumerate(node_id_toks)), [], {}
    if node_id_toks:
        nodes_xy, labels = [(n["x"], n["y"]) for n in nodes], [(t["val"], t["box"]) for t in node_id_toks]
        nm_edges = [(ni, mi) for ni, mi in labels_in_reach(nodes_xy, [b for _, b in labels], 18.0)
                    if nodes[ni]["type"] not in ("outfall", "tank")]
        place = {id(n): i for i, n in enumerate(nodes)}
        ties = {l: place[id(n)] for l, n in led.items() if id(n) in place}
        named, doubts = match_junction_labels(nodes_xy, labels, nm_edges, [(e["u"], e["v"], e["pts"]) for e in edges], label_stats, ties)
        for ni, mi in named:
            spare_nodes.pop(mi, None)
            nodes[ni]["label"] = node_id_toks[mi]["val"]
            nodes[ni]["label_source"] = "text"
            if mi in mh_to_gl:
                nodes[ni]["gl"] = mh_to_gl[mi]
                nodes[ni]["gl_source"] = "text"

    # A tank drawn with the same circle as the junctions: no junction name of its own, but a tank text beside it
    if domain != "sewer" and src_toks:
        src_tree = cKDTree(np.array([(t["x"], t["y"]) for t in src_toks]))
        for n in nodes:
            if n["type"] == default_ntype and n.get("r") and not n["label"]:
                d, si = src_tree.query((n["x"], n["y"]))
                if d <= 10.0 and not any(m["type"] == "tank" and m["label"] == src_toks[int(si)]["val"]
                                         and math.dist((m["x"], m["y"]), (n["x"], n["y"])) <= 30.0 for m in nodes):
                    n["type"], n["label"] = "tank", src_toks[int(si)]["val"]

    # Match Outfall Elevations / Depths from remaining meter_toks sitting right at Outfall nodes
    for n in nodes:
        if n["type"] == "outfall" and meter_toks:
            near_m = []
            for ti, tk in enumerate(meter_toks):
                if ti in used_meter_as_gl or tk["prefixed_l"]:
                    continue
                d = math.hypot(tk["x"] - n["x"], tk["y"] - n["y"])
                if d <= 15.0:
                    near_m.append((d, ti, tk["val"]))
            near_m.sort()
            for _, ti, val in near_m[:2]:
                if val >= 25.0 and n["il"] is None:
                    n["il"] = val
                    used_meter_as_gl.add(ti)
                elif val < 25.0 and n["depth"] is None:
                    n["depth"] = val
                    used_meter_as_gl.add(ti)
            if n["gl"] is None and n["il"] is not None and n["depth"] is not None:
                n["gl"] = round(n["il"] + n["depth"], 2)
                n["gl_source"] = "il+depth"

    # Bundle Pipe Texts (P- + Slope + Dia + Pipe Length)
    for t in p_toks + slope_toks + dia_toks + meter_toks:
        box = t["box"]
        t["mx"], t["my"], t["h"] = box[0], box[1], 2.0 * box[3]
    pipe_len_toks = [t for i, t in enumerate(meter_toks) if i not in used_meter_as_gl]

    def pair_to_p(toks, rad=12.0):
        if not toks or not p_toks:
            return {}
        # Rows of one label begin at the same place or have their middles below each other. Large letters stand further apart.
        starts, middles = (cKDTree(np.array([(t[a], t[b]) for t in toks])) for a, b in (("x", "y"), ("mx", "my")))
        es = []
        for pi, pt in enumerate(p_toks):
            r = max(rad, 3.5 * pt["h"])
            for ti in {*starts.query_ball_point([pt["x"], pt["y"]], r), *middles.query_ball_point([pt["mx"], pt["my"]], r)}:
                t = toks[ti]
                d = min(math.hypot(t["x"] - pt["x"], t["y"] - pt["y"]), math.hypot(t["mx"] - pt["mx"], t["my"] - pt["my"]))
                es.append((pi, ti, d + abs(math.sin(t["ang"] - pt["ang"])) * 2.0))
        return {pi: toks[ti] for pi, ti, _ in sparse_bipartite_match(len(p_toks), len(toks), es)}

    p_to_slope = pair_to_p(slope_toks, 10.0)
    p_to_dia = pair_to_p(dia_toks, 10.0)
    p_to_len = pair_to_p(pipe_len_toks, 12.0)

    # Sample along EVERY multi-vertex polyline so 150m+ curved trunk conduits match 100%!
    es_tree, es_owner = build_polyline_sample_tree(edges, step=10.0, pts_key="pts")
    ratios = []
    if es_tree is not None:
        for pi, pt in enumerate(p_toks[:500]):
            lt = p_to_len.get(pi)
            if not lt or lt["val"] < 5.0:
                continue
            cand_es = set(es_owner[h] for h in es_tree.query_ball_point([pt["x"], pt["y"]], 15.0))
            best_e, best_d = None, 1e18
            for ei in cand_es:
                dd, _ = pt_to_poly_dist_and_ang(pt["x"], pt["y"], edges[ei]["pts"])
                if dd < best_d:
                    best_d, best_e = dd, ei
            if best_e is not None and best_d <= 10.0 and edges[best_e]["len"] >= 2.0:
                ratios.append(lt["val"] / edges[best_e]["len"])
    raw_scale = float(np.median(ratios)) if ratios else 1.0
    # Snap near-1.0 UTM/meter DXFs to exact 1.0
    scale_m_per_unit = 1.0 if 0.96 <= raw_scale <= 1.04 else raw_scale

    pe_edges, sure_pipes = [], {}
    if own_pipes and p_toks and es_tree is not None:
        called = defaultdict(list)
        for pi, pt in enumerate(p_toks):
            called[pt["val"].upper()].append(pi)
        for x, y, name in own_pipes:
            same = [pi for pi in called.get(name.upper(), ()) if pi not in sure_pipes]
            on = [(pt_to_poly_dist_and_ang(x, y, edges[ei]["pts"])[0], ei) for ei in {es_owner[h] for h in es_tree.query_ball_point([x, y], 11.0)}] if same else []
            if on and min(on)[0] <= 0.02:
                pi = min(same, key=lambda q: math.hypot(p_toks[q]["x"] - x, p_toks[q]["y"] - y))
                if math.hypot(p_toks[pi]["x"] - x, p_toks[pi]["y"] - y) <= 40.0 * max(letters or [1.0]) and min(on)[1] not in sure_pipes.values():
                    sure_pipes[pi] = min(on)[1]
        pe_edges = [(ei, pi, 0.0) for pi, ei in sure_pipes.items()]
    given = set(sure_pipes.values())
    if es_tree is not None:
        for pi, pt in enumerate(p_toks):
            if pi in sure_pipes:
                continue
            lt = p_to_len.get(pi)
            plen = lt["val"] if lt else None
            cand_es = set(es_owner[h] for h in es_tree.query_ball_point([pt["x"], pt["y"]], 25.0))
            for ei in cand_es - given:
                e = edges[ei]
                dd, ang_e = pt_to_poly_dist_and_ang(pt["x"], pt["y"], e["pts"])
                if dd > 20.0:
                    continue
                lpen = (min(abs(e["len"] * scale_m_per_unit - plen) / max(plen, 2.0), 3.0) * 8.0) if plen is not None else 0.0
                pe_edges.append((ei, pi, dd + abs(math.sin(pt["ang"] - ang_e)) * 2.0 + lpen))

    spare_pipes = dict(enumerate(p_toks))
    for ei, pi, _ in sparse_bipartite_match(len(edges), len(p_toks), pe_edges):
        spare_pipes.pop(pi, None)
        edges[ei]["label"] = p_toks[pi]["val"]
        edges[ei]["label_source"] = "text"
        if pi in p_to_slope:
            edges[ei]["slope_ratio"] = p_to_slope[pi]["val"]
            edges[ei]["slope_str"] = p_to_slope[pi]["str"]
        if pi in p_to_dia:
            edges[ei]["dia_mm"] = int(p_to_dia[pi]["val"])
            edges[ei]["material"] = infer_material(edges[ei]["dia_mm"], p_to_dia[pi].get("mat"), domain=domain)
        if pi in p_to_len:
            edges[ei]["text_len_m"] = float(p_to_len[pi]["val"])

    # A pipe without a size of its own on a layer named after one
    by_layer = {lyr: size_from_layer(lyr) for lyr in {e["layer"] for e in edges}}
    from_layer = 0
    for e in edges:
        dia, mat = by_layer[e["layer"]]
        if e["dia_mm"] is None and dia:
            e["dia_mm"], e["material"], e["dia_source"] = normalize_diameter_mm(dia, domain=domain), infer_material(dia, mat, domain=domain), "layer"
            from_layer += 1

    left_out = [("junction", t["val"], t["x"], t["y"]) for t in spare_nodes.values()]
    left_out += [("pipe", t["val"], t["x"], t["y"]) for t in spare_pipes.values()]
    if domain != "sewer":
        tanks = [(n["x"], n["y"]) for n in nodes if n["type"] == "tank"]
        nameless = attach_tank_facts([(n["x"], n["y"], n) for n in nodes if n["type"] == "tank"],
                                     [{"text": t["text"], "x": t["x"], "y": t["y"], "size": float(t.get("h") or 0.0), "ang": t["ang"]} for t in raw_texts],
                                     [(n["x"], n["y"]) for n in nodes])
        left_out += [("tank", t["val"], t["x"], t["y"]) for t in unused_tanks(
            [t for t in src_toks if re.search(r"(?:OHT|ESR|ELSR|OHSR|GSR|CWR|\bT)[-_ ]?\d", t["val"], re.I)]
            + [{"val": s["text"], "x": s["x"], "y": s["y"]} for s in nameless], tanks, 40.0)]
    lost_lines = loose_lines(loose, [e["pts"] for e in edges], 0.5, 5.0, 100.0)
    sure = label_stats.get("least_sure")
    swapped = None if sure is None else (label_stats["swapped"], *(node_id_toks[sure][k] for k in ("val", "x", "y")))
    doubts = [(node_id_toks[l]["val"], node_id_toks[l2]["val"] if l2 is not None else "", nodes[at]["x"], nodes[at]["y"])
              for l, at, l2, at2 in doubts if l2 is not None or not nodes[at2]["label"]]

    for i, n in enumerate(nodes):
        n.pop("r", None)
        n["id"] = f"N{i + 1}"
        if scale_m_per_unit != 1.0:
            n["x"] = round(n["x"] * scale_m_per_unit, 4)
            n["y"] = round(n["y"] * scale_m_per_unit, 4)

    for i, e in enumerate(edges):
        e["id"] = f"P{i + 1}"
        if scale_m_per_unit != 1.0:
            e["pts"] = [(round(px * scale_m_per_unit, 4), round(py * scale_m_per_unit, 4)) for px, py in e["pts"]]
        e["geom_len_m"] = round(e["len"] * scale_m_per_unit, 3)
        e["length_m"] = float(e["text_len_m"]) if (e["text_len_m"] is not None and e["text_len_m"] > 0) else max(e["geom_len_m"], 0.5)
        if not e["material"]:
            e["material"] = infer_material(e["dia_mm"], None, domain=domain)

    components = compute_components(nodes, edges)
    metrics = {
        "blocksDecoded": blocks_decoded,
        "flowOrientedCount": oriented_cnt,
        "layerDiaMatched": from_layer,
        "inputNodeTokens": len(node_id_toks),
        "inputPipeTokens": len(p_toks),
        "blindMode": bool(blind_mode),
        "dxfVersion": dxf.dxfversion,
        "encodingUsed": ["DXF_LWPOLYLINE_INSERT"],
        "drawingUnit": unit_name,
        "scaleSamples": len(ratios),
    }
    s = scale_m_per_unit
    attach_review(metrics, nodes, lambda x, y: (x * s, y * s), s, left_out, lost_lines, merge_places(joins, 1.0),
                  [e["label"] for e in edges], doubts=doubts, swapped=swapped)

    return build_canonical_network(
        source_file=os.path.basename(dxf_path),
        source_kind="dxf",
        domain=domain,
        nodes=nodes,
        edges=edges,
        components=components,
        scale_m_per_unit=scale_m_per_unit,
        elapsed_s=time.time() - t0,
        metrics=metrics,
    )
