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
)
from .matching import (
    dedup_tokens_spatial,
    sparse_bipartite_match,
    build_polyline_sample_tree,
    compute_components,
)
from .schema import build_canonical_network


def _clean_mtext(raw):
    if not raw:
        return ""
    s = re.sub(r"\\P", " ", raw)
    s = re.sub(r"\\[A-Za-z][^;]*;", "", s)
    s = s.replace("{", "").replace("}", "")
    return s.strip()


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

    # 1. Pure Geometric Block Classification (ZERO reliance on block names when blind_mode=True!)
    block_geom_type = {}
    for blk in dxf.blocks:
        if blk.name.startswith("*"):
            continue
        ents = list(blk)
        etypes = Counter(e.dxftype() for e in ents)
        if len(ents) in (1, 2) and etypes.get("CIRCLE", 0) == len(ents):
            block_geom_type[blk.name] = "circle_anchor"
        elif len(ents) == 1 and etypes.get("LWPOLYLINE", 0) == 1:
            pts = list(ents[0].get_points("xy"))
            if len(pts) in (3, 4):
                block_geom_type[blk.name] = "small_poly_3_4"

    inserts_by_sig = defaultdict(list)
    raw_circles = []
    all_polylines = []
    raw_texts = []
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
                inserts_by_sig[key].append({"x": px, "y": py, "rot": float(e.dxf.rotation or 0.0), "lyr": lyr, "bn": bn})
                blocks_decoded += 1
            # Also collect block ATTRIBs if any
            if hasattr(e, "attribs"):
                for att in e.attribs:
                    val = (att.dxf.text or "").strip()
                    if val:
                        ap = att.dxf.insert
                        ax, ay = float(ap.x) * u_s, float(ap.y) * u_s
                        if _ok_xy(ax, ay):
                            raw_texts.append({"text": val, "x": ax, "y": ay, "ang": 0.0, "lyr": lyr, "tag": att.dxf.tag})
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
                    all_polylines.append({"pts": pts, "len": L, "lyr": lyr})
        elif et == "POLYLINE":
            pts = [(float(v.dxf.location.x) * u_s, float(v.dxf.location.y) * u_s) for v in e.vertices if _ok_xy(float(v.dxf.location.x), float(v.dxf.location.y))]
            if len(pts) >= 2:
                L = poly_len(pts)
                if L >= 0.05:
                    all_polylines.append({"pts": pts, "len": L, "lyr": lyr})
        elif et == "LINE":
            sx, sy = float(e.dxf.start.x) * u_s, float(e.dxf.start.y) * u_s
            ex, ey = float(e.dxf.end.x) * u_s, float(e.dxf.end.y) * u_s
            if _ok_xy(sx, sy) and _ok_xy(ex, ey):
                pts = [(sx, sy), (ex, ey)]
                L = poly_len(pts)
                if L >= 0.05:
                    all_polylines.append({"pts": pts, "len": L, "lyr": lyr})
        elif et == "TEXT":
            txt = (e.dxf.text or "").strip()
            if txt:
                p = e.dxf.insert
                tx, ty = float(p.x) * u_s, float(p.y) * u_s
                if _ok_xy(tx, ty):
                    raw_texts.append({"text": txt, "x": tx, "y": ty, "ang": math.radians(float(e.dxf.rotation or 0.0)), "lyr": lyr})
        elif et == "MTEXT":
            txt = _clean_mtext(e.plain_text() if hasattr(e, "plain_text") else e.text)
            if txt:
                p = e.dxf.insert
                tx, ty = float(p.x) * u_s, float(p.y) * u_s
                if _ok_xy(tx, ty):
                    raw_texts.append({"text": txt, "x": tx, "y": ty, "ang": math.radians(float(getattr(e.dxf, "rotation", 0.0) or 0.0)), "lyr": lyr})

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

    for tk in raw_texts:
        txt = tk["text"]
        x, y, ang = tk["x"], tk["y"], tk["ang"]
        if re.match(r"^(?:MH|M|IC|SMH|DMH)[-_]\d+$", txt, re.I):
            node_id_toks.append({"val": txt, "x": x, "y": y})
        elif re.match(r"^J[-_]\d+$", txt, re.I):
            node_id_toks.append({"val": txt, "x": x, "y": y})
        elif re.match(r"^(?:GL|E|RL)[-:=_\s]*(\d{1,4}\.\d+)\s*m?$", txt, re.I):
            v = float(re.search(r"(\d{1,4}\.\d+)", txt).group(1))
            gl_explicit.append({"val": v, "x": x, "y": y})
        elif re.match(r"^IL[-:=_\s]*(\d{1,4}\.\d+)\s*m?$", txt, re.I):
            v = float(re.search(r"(\d{1,4}\.\d+)", txt).group(1))
            il_toks.append({"val": v, "x": x, "y": y})
        elif re.match(r"^d[-:=_\s]*(\d{1,3}\.\d+)\s*m?$", txt):
            v = float(re.search(r"(\d{1,3}\.\d+)", txt).group(1))
            dep_toks.append({"val": v, "x": x, "y": y})
        elif re.match(r"^(?:P|CO|FM|RM)[-_]\d+$", txt, re.I):
            p_toks.append({"val": txt, "x": x, "y": y, "ang": ang})
        elif re.match(r"^([\d,]+)\s*1/S$", txt, re.I):
            lhs = re.split(r"1/s", txt, flags=re.I)[0]
            v = float(re.sub(r"[^0-9.]", "", lhs))
            slope_toks.append({"val": v, "str": f"1:{int(round(v))}", "x": x, "y": y, "ang": ang})
        elif re.match(r"^1\s*[:/]\s*([\d,]+)$", txt, re.I):
            v = float(re.sub(r"[^0-9.]", "", re.split(r"[:/]", txt)[1]))
            slope_toks.append({"val": v, "str": f"1:{int(round(v))}", "x": x, "y": y, "ang": ang})
        elif re.match(r"^(?:(?:D|HD|DI|CI|PVC|HDPE|RCC|SWG)[-:=_\s]*)?([\d,]+(?:\.\d+)?)\s*mm$", txt, re.I):
            m = re.match(r"^([A-Za-z]+)?[-:=_\s]*([\d,]+(?:\.\d+)?)", txt)
            mat_raw = m.group(1) if (m and m.group(1) and m.group(1).upper() != "D") else None
            v = float(m.group(2).replace(",", ""))
            dia_toks.append({"val": normalize_diameter_mm(v, domain=domain), "mat": mat_raw, "x": x, "y": y, "ang": ang})
        elif re.match(r"^(?:HD|DI|CI|PVC|HDPE|MS|RCC)[-:=_\s]*(\d+)$", txt, re.I):
            m = re.match(r"^([A-Za-z]+)[-:=_\s]*(\d+)$", txt, re.I)
            dia_toks.append({"val": normalize_diameter_mm(float(m.group(2)), domain=domain), "mat": m.group(1), "x": x, "y": y, "ang": ang})
        elif re.match(r"^(?:L[-:=_\s]*)?([\d,]+(?:\.\d+)?)\s*m$", txt, re.I):
            v = float(re.search(r"([\d,]+(?:\.\d+)?)", txt).group(1).replace(",", ""))
            is_prefixed_l = txt.upper().startswith("L")
            meter_toks.append({"val": v, "x": x, "y": y, "ang": ang, "prefixed_l": is_prefixed_l})
        elif re.match(r"^(?:OHT|ELSR|OHSR|T-\d|STP|SPS|OF-\d)", txt, re.I):
            src_toks.append({"val": txt, "x": x, "y": y})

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
                    for c in lst:
                        nodes.append({"x": c["x"], "y": c["y"], "type": default_ntype, "label": None, "gl": None, "il": None, "depth": None})
            else:
                for c in lst:
                    nodes.append({"x": c["x"], "y": c["y"], "type": default_ntype, "label": None, "gl": None, "il": None, "depth": None})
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
                    for c in clist:
                        nodes.append({"x": c["x"], "y": c["y"], "type": default_ntype, "label": None, "gl": None, "il": None, "depth": None})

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
            "type": default_ntype, "label": None, "gl": None, "il": None, "depth": None,
        })
    nodes = dedup_nodes
    nd_tree = cKDTree(np.array([(n["x"], n["y"]) for n in nodes]))

    # 4. Extract Pipes hitting Node Anchors + Outfall / Tank endpoints (separating TRIANGLE outfalls from FLOWARROWs!)
    anchor_tol = 0.5
    edges = []
    open_ep_cands = []
    seen_ek = set()

    for pl in all_polylines:
        p0, p1 = pl["pts"][0], pl["pts"][-1]
        d0, i0 = nd_tree.query(p0)
        d1, i1 = nd_tree.query(p1)
        h0, h1 = d0 <= anchor_tol, d1 <= anchor_tol
        if h0 and h1 and i0 != i1:
            ek = (min(int(i0), int(i1)), max(int(i0), int(i1)))
            if ek in seen_ek:
                continue
            seen_ek.add(ek)
            edges.append({
                "u": int(i0), "v": int(i1), "pts": pl["pts"], "len": pl["len"], "layer": pl["lyr"],
                "label": None, "dia_mm": None, "material": "", "slope_str": "", "slope_ratio": None,
                "text_len_m": None, "flow_oriented": False, "color": "#0080ff",
            })
        elif h0 != h1:
            open_ep_cands.append((pl, h0, int(i0) if h0 else -1, int(i1) if h1 else -1, p1 if h0 else p0))

    if open_ep_cands and small_polys:
        sp_tree = cKDTree(np.array([(f["x"], f["y"]) for f in small_polys]))
        for pl, h0, i0, i1, opt in open_ep_cands:
            df, _ = sp_tree.query(opt)
            if df <= 0.5:
                nid = -1
                for k_i in range(len(nodes)):
                    if nodes[k_i]["type"] in ("outfall", "tank") and math.hypot(nodes[k_i]["x"] - opt[0], nodes[k_i]["y"] - opt[1]) <= 0.5:
                        nid = k_i
                        break
                if nid < 0:
                    nid = len(nodes)
                    ntype = "outfall" if domain == "sewer" else "tank"
                    cnt = sum(1 for n in nodes if n["type"] == ntype) + 1
                    nodes.append({"x": opt[0], "y": opt[1], "type": ntype, "label": f"{'OF' if domain=='sewer' else 'OHT'}-{cnt}", "gl": None, "il": None, "depth": None})
                u = i0 if h0 else nid
                v = nid if h0 else i1
                ek = (min(u, v), max(u, v))
                if ek not in seen_ek:
                    seen_ek.add(ek)
                    edges.append({
                        "u": u, "v": v, "pts": pl["pts"], "len": pl["len"], "layer": pl["lyr"],
                        "label": None, "dia_mm": None, "material": "", "slope_str": "", "slope_ratio": None,
                        "text_len_m": None, "flow_oriented": False, "color": "#0080ff",
                    })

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
    nd_tree2 = cKDTree(np.array([(n["x"], n["y"]) for n in nodes]))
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

    if node_id_toks:
        nm_edges = []
        for mi, m in enumerate(node_id_toks):
            for ni in nd_tree2.query_ball_point([m["x"], m["y"]], 18.0):
                if nodes[ni]["type"] not in ("outfall", "tank"):
                    nm_edges.append((ni, mi, math.hypot(nodes[ni]["x"] - m["x"], nodes[ni]["y"] - m["y"])))
        for ni, mi, _ in sparse_bipartite_match(len(nodes), len(node_id_toks), nm_edges):
            nodes[ni]["label"] = node_id_toks[mi]["val"]
            nodes[ni]["label_source"] = "text"
            if mi in mh_to_gl:
                nodes[ni]["gl"] = mh_to_gl[mi]
                nodes[ni]["gl_source"] = "text"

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
    pipe_len_toks = [t for i, t in enumerate(meter_toks) if i not in used_meter_as_gl]

    def pair_to_p(toks, rad=12.0):
        if not toks or not p_toks:
            return {}
        tt = cKDTree(np.array([(t["x"], t["y"]) for t in toks]))
        es = []
        for pi, pt in enumerate(p_toks):
            for ti in tt.query_ball_point([pt["x"], pt["y"]], rad):
                t = toks[ti]
                es.append((pi, ti, math.hypot(t["x"] - pt["x"], t["y"] - pt["y"]) + abs(math.sin(t["ang"] - pt["ang"])) * 2.0))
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

    pe_edges = []
    if es_tree is not None:
        for pi, pt in enumerate(p_toks):
            lt = p_to_len.get(pi)
            plen = lt["val"] if lt else None
            cand_es = set(es_owner[h] for h in es_tree.query_ball_point([pt["x"], pt["y"]], 25.0))
            for ei in cand_es:
                e = edges[ei]
                dd, ang_e = pt_to_poly_dist_and_ang(pt["x"], pt["y"], e["pts"])
                if dd > 20.0:
                    continue
                lpen = (min(abs(e["len"] * scale_m_per_unit - plen) / max(plen, 2.0), 3.0) * 8.0) if plen is not None else 0.0
                pe_edges.append((ei, pi, dd + abs(math.sin(pt["ang"] - ang_e)) * 2.0 + lpen))

    for ei, pi, _ in sparse_bipartite_match(len(edges), len(p_toks), pe_edges):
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

    for i, n in enumerate(nodes):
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
        "inputNodeTokens": len(node_id_toks),
        "inputPipeTokens": len(p_toks),
        "blindMode": bool(blind_mode),
        "dxfVersion": dxf.dxfversion,
        "encodingUsed": ["DXF_LWPOLYLINE_INSERT"],
    }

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
