"""
5-Gate Hydraulic Network Quality Certification Engine.
Evaluates every extracted network against 5 strict engineering gates and returns
a structured Certification Report + clickable Anomaly Audit list.
"""
from collections import Counter
import numpy as np


def certify_network(canonical):
    """Run all 5 engineering verification gates and attach `certification` onto canonical dict."""
    nodes = canonical["nodes"]
    links = canonical["links"]
    comps = canonical["components"]
    domain = canonical["domain"]
    metrics = canonical.get("metrics", {})

    n_nodes = max(len(nodes), 1)
    n_links = max(len(links), 1)

    anomalies = []

    # -------------------------------------------------------------------------
    # GATE 1: Topology Purity (Connectivity, Orphans, Self-Loops, Tree Check)
    # -------------------------------------------------------------------------
    orphans = sum(1 for n in nodes if n.get("degree", 0) == 0)
    self_loops = sum(1 for l in links if l["u"] == l["v"])
    major_comps = [c for c in comps if c["linkCount"] >= 20]
    tree_major = sum(1 for c in major_comps if c.get("isTree"))
    top10_cov = sum(c["linkCount"] for c in comps[:15]) / n_links

    # Water: junctions in parts that no tank or reservoir reaches (only when the drawing has a source at all)
    cut_off = []
    if domain != "sewer" and any(c.get("hasSource") for c in comps):
        cut_off = [c for c in comps if not c.get("hasSource")]
    cut_nodes = sum(c["nodeCount"] for c in cut_off)
    for c in cut_off:
        first = next((n for n in nodes if n.get("component") == c["index"]), None)
        if first is not None and len(anomalies) < 200:
            anomalies.append({
                "gate": "G1",
                "severity": "warn",
                "kind": "no_source",
                "entityId": first["id"],
                "label": first["label"],
                "x": first["x"],
                "y": first["y"],
                "message": f"Part #{c['index']} ({c['nodeCount']} junctions, e.g. {first['label']}) is not connected to any tank",
            })

    g1_pass = orphans == 0 and self_loops == 0 and top10_cov >= 0.95 and cut_nodes == 0
    g1_score = 100.0 if g1_pass else max(40.0, 100.0 - orphans * 2 - self_loops * 5 - (1.0 - top10_cov) * 50.0 - 100.0 * cut_nodes / n_nodes)
    g1_detail = (
        f"{len(comps)} component(s), top coverage {top10_cov * 100:.1f}%, {orphans} orphans, {self_loops} self-loops"
        + (f", {cut_nodes} junction(s) in {len(cut_off)} part(s) not connected to any tank" if cut_off else "")
        + (f", {tree_major}/{len(major_comps)} major catchments are pure trees (N=E+1)" if domain == "sewer" and major_comps else "")
    )

    # -------------------------------------------------------------------------
    # GATE 2: Label, GL & Attribute Accountability
    # -------------------------------------------------------------------------
    labeled_nodes = sum(1 for n in nodes if n.get("label_source") in ("text", "ocr", "attrib"))
    direct_gl_nodes = sum(1 for n in nodes if n.get("gl") is not None)
    labeled_pipes = sum(1 for l in links if l.get("label_source") in ("text", "ocr", "attrib"))
    dia_pipes = sum(1 for l in links if l.get("dia_mm") is not None)
    tlen_pipes = sum(1 for l in links if l.get("text_len_m") is not None)

    # Normalize against input token counts when multi-node tanks/outfalls don't carry J-/MH- IDs
    in_n_toks = max(metrics.get("inputNodeTokens", 0), 1)
    in_p_toks = max(metrics.get("inputPipeTokens", 0), 1)
    node_lbl_pct = min(100.0, 100.0 * labeled_nodes / min(n_nodes, in_n_toks))
    gl_pct = 100.0 * direct_gl_nodes / n_nodes
    pipe_attr_pct = min(100.0, 100.0 * max(labeled_pipes, tlen_pipes, dia_pipes) / min(n_links, in_p_toks))

    for n in nodes:
        if n.get("gl") is None and len(anomalies) < 200:
            anomalies.append({
                "gate": "G2",
                "severity": "warn",
                "kind": "missing_gl",
                "entityId": n["id"],
                "label": n["label"],
                "x": n["x"],
                "y": n["y"],
                "message": f"Node {n['label']} missing direct Ground Level (GL)",
            })

    unused = [(k, v) for k, what in (("Junction", "unusedNodeLabels"), ("Pipe", "unusedPipeLabels")) for v in metrics.get(what) or []]
    if unused:
        anomalies.append({
            "gate": "G2",
            "severity": "warn",
            "kind": "unused_labels",
            "entityId": "",
            "label": unused[0][1],
            "x": nodes[0]["x"] if nodes else 0.0,
            "y": nodes[0]["y"] if nodes else 0.0,
            "message": f"{len(unused)} label(s) in the drawing were not matched to the network: " + ", ".join(v for _, v in unused[:12]),
        })

    g2_score = round(0.45 * gl_pct + 0.30 * pipe_attr_pct + 0.25 * node_lbl_pct, 2)
    g2_pass = gl_pct >= 95.0 and pipe_attr_pct >= 95.0
    g2_detail = f"Direct GL {direct_gl_nodes}/{len(nodes)} ({gl_pct:.2f}%), Node IDs {labeled_nodes} ({node_lbl_pct:.2f}%), Pipe Dia {dia_pipes}/{len(links)}, Pipe Len {tlen_pipes}/{len(links)}"
    if unused:
        g2_detail += f", {len(unused)} drawing label(s) unmatched"

    # -------------------------------------------------------------------------
    # GATE 3: Length & Scale Integrity (Geom vs Printed Text + Abstract Check)
    # -------------------------------------------------------------------------
    within5 = within15 = checked_len = 0
    tot_geom = 0.0
    tot_text = 0.0
    for l in links:
        gm = float(l.get("geom_len_m", 0.0))
        tot_geom += gm
        tl = l.get("text_len_m")
        if tl is not None and tl > 0:
            tot_text += tl
            checked_len += 1
            rel = abs(gm - tl) / max(tl, 1.5)
            if rel <= 0.05:
                within5 += 1
            if rel <= 0.15:
                within15 += 1
            elif rel > 0.35 and tl >= 20.0 and len(anomalies) < 200:
                mid = l["pts"][len(l["pts"]) // 2]
                anomalies.append({
                    "gate": "G3",
                    "severity": "info",
                    "kind": "length_mismatch",
                    "entityId": l["id"],
                    "label": l["label"],
                    "x": mid[0],
                    "y": mid[1],
                    "message": f"Pipe {l['label']}: geom={gm:.1f}m vs printed={tl:.1f}m ({rel * 100:.0f}% diff — check schematic break-line)",
                })

    pct15 = (100.0 * within15 / checked_len) if checked_len > 0 else 100.0
    drift_pct = (100.0 * abs(tot_geom - tot_text) / max(tot_text, 1.0)) if tot_text > 0 else 0.0
    abstract_m = metrics.get("abstractTotalM")
    abstract_diff_pct = (100.0 * abs(tot_text - abstract_m) / abstract_m) if (abstract_m and tot_text > 0) else None

    g3_pass = pct15 >= 92.0 and drift_pct <= 6.0
    g3_score = round(min(100.0, 0.7 * pct15 + 0.3 * max(0.0, 100.0 - drift_pct * 5.0)), 2)
    g3_detail = f"Geom vs Text <=15%: {within15}/{checked_len} ({pct15:.1f}%), Total Geom={tot_geom/1000:.2f} km vs Text={tot_text/1000:.2f} km (drift {drift_pct:.2f}%)"
    if abstract_m:
        g3_detail += f", Abstract={abstract_m:.0f}m"

    # -------------------------------------------------------------------------
    # GATE 4: Hydraulic & Gravity Sewer Physics Verification
    # -------------------------------------------------------------------------
    if domain == "sewer":
        phys_chk = phys_ok = 0
        for n in nodes:
            if n.get("gl") is not None and n.get("il") is not None and n.get("depth") is not None:
                phys_chk += 1
                if abs((n["gl"] - n["il"]) - n["depth"]) <= 0.03:
                    phys_ok += 1
                elif len(anomalies) < 200:
                    anomalies.append({
                        "gate": "G4",
                        "severity": "warn",
                        "kind": "gl_il_depth_mismatch",
                        "entityId": n["id"],
                        "label": n["label"],
                        "x": n["x"],
                        "y": n["y"],
                        "message": f"{n['label']}: GL({n['gl']}) - IL({n['il']}) != d({n['depth']})",
                    })

        grav_chk = grav_ok = 0
        for l in links:
            nu, nv = nodes[l["u"]], nodes[l["v"]]
            if l.get("flow_oriented") and nu.get("il") is not None and nv.get("il") is not None:
                grav_chk += 1
                if nu["il"] >= nv["il"] - 0.02:
                    grav_ok += 1
                elif len(anomalies) < 200:
                    mid = l["pts"][len(l["pts"]) // 2]
                    anomalies.append({
                        "gate": "G4",
                        "severity": "warn",
                        "kind": "adverse_slope",
                        "entityId": l["id"],
                        "label": l["label"],
                        "x": mid[0],
                        "y": mid[1],
                        "message": f"Adverse slope on {l['label']}: Up {nu['label']}(IL={nu['il']}) -> Down {nv['label']}(IL={nv['il']})",
                    })

        oriented_cnt = sum(1 for l in links if l.get("flow_oriented"))
        phys_pct = (100.0 * phys_ok / phys_chk) if phys_chk > 0 else 100.0
        grav_pct = (100.0 * grav_ok / grav_chk) if grav_chk > 0 else (100.0 * oriented_cnt / n_links)
        g4_score = round(0.5 * phys_pct + 0.5 * grav_pct, 2)
        g4_pass = phys_pct >= 98.0 and grav_pct >= 95.0
        g4_detail = (
            f"|GL-IL-d|<=0.03m: {phys_ok}/{phys_chk} ({phys_pct:.2f}%)" if phys_chk > 0 else f"Flow Oriented: {oriented_cnt}/{len(links)} ({100*oriented_cnt/n_links:.1f}%)"
        )
        if grav_chk > 0:
            g4_detail += f" | Gravity IL_up>=IL_down: {grav_ok}/{grav_chk} ({grav_pct:.2f}%)"
    else:
        # Water Supply Physics: GL continuity + Source reachability
        sources = sum(1 for n in nodes if n["type"] in ("tank", "reservoir"))
        gl_vals = [n["gl"] for n in nodes if n.get("gl") is not None]
        g4_score = 100.0 if (len(gl_vals) >= n_nodes * 0.95) else round(100.0 * len(gl_vals) / n_nodes, 2)
        g4_pass = g4_score >= 95.0
        g4_detail = f"Sources/OHTs: {sources}, GL range: {min(gl_vals):.2f}..{max(gl_vals):.2f} m" if gl_vals else "No GL range"

    # -------------------------------------------------------------------------
    # GATE 5: Elevation Outlier & Symbol Hygiene Guard
    # -------------------------------------------------------------------------
    gl_vals = [n["gl"] for n in nodes if n.get("gl") is not None]
    outliers = 0
    if len(gl_vals) >= 10:
        q1, q3 = np.percentile(gl_vals, [25, 75])
        iqr = max(float(q3 - q1), 2.0)
        lo, hi = q1 - 6.0 * iqr, q3 + 6.0 * iqr
        for n in nodes:
            if n.get("gl") is not None and not (lo <= n["gl"] <= hi):
                outliers += 1
                if len(anomalies) < 200:
                    anomalies.append({
                        "gate": "G5",
                        "severity": "warn",
                        "kind": "gl_outlier",
                        "entityId": n["id"],
                        "label": n["label"],
                        "x": n["x"],
                        "y": n["y"],
                        "message": f"GL outlier on {n['label']}: {n['gl']}m (expected {lo:.1f}..{hi:.1f}m)",
                    })

    g5_pass = outliers <= max(2, int(n_nodes * 0.005))
    g5_score = round(max(0.0, 100.0 - (100.0 * outliers / n_nodes) * 10.0), 2)
    g5_detail = f"{outliers} GL outlier(s) out of {len(gl_vals)} elevations; {metrics.get('chevronsFiltered', 0)} flow chevrons cleanly separated"

    # Diameter summary table (meters by diameter mm)
    dia_summary = Counter()
    for l in links:
        d = l.get("dia_mm") or canonical.get("defaultDia", 110)
        dia_summary[int(d)] += float(l.get("length_m", 0.0))

    overall = round(0.25 * g1_score + 0.25 * g2_score + 0.20 * g3_score + 0.20 * g4_score + 0.10 * g5_score, 2)
    scan_diag = metrics.get("scannedDiagnostics") if isinstance(metrics, dict) else None
    if isinstance(scan_diag, dict) and scan_diag.get("isScanned"):
        grade = "SCANNED AI" if scan_diag.get("vlmUsed") else "SCANNED TRACE"
    elif overall >= 97.5 and g1_pass and g2_pass:
        grade = "CERTIFIED A+"
    elif overall >= 92.0 and g1_pass:
        grade = "CERTIFIED A"
    elif overall >= 80.0:
        grade = "REVIEW B"
    else:
        grade = "FLAGGED C"

    cert = {
        "grade": grade,
        "overallScore": overall,
        "domain": domain,
        "gates": [
            {"id": "G1", "name": "Topology Purity", "passed": g1_pass, "score": round(g1_score, 1), "detail": g1_detail},
            {"id": "G2", "name": "Label & GL Accountability", "passed": g2_pass, "score": round(g2_score, 1), "detail": g2_detail},
            {"id": "G3", "name": "Length & Scale Integrity", "passed": g3_pass, "score": round(g3_score, 1), "detail": g3_detail},
            {"id": "G4", "name": "Hydraulic / Sewer Physics", "passed": g4_pass, "score": round(g4_score, 1), "detail": g4_detail},
            {"id": "G5", "name": "Outlier & Symbol Hygiene", "passed": g5_pass, "score": round(g5_score, 1), "detail": g5_detail},
        ],
        "summary": {
            "nodes": len(nodes),
            "links": len(links),
            "components": len(comps),
            "totalGeomKm": round(tot_geom / 1000.0, 3),
            "totalTextKm": round(tot_text / 1000.0, 3),
            "directGlPct": round(gl_pct, 2),
            "diaCoveragePct": round(100.0 * dia_pipes / n_links, 2),
            "lenWithin5Pct": round(100.0 * within5 / max(1, checked_len), 1),
            "lenWithin15Pct": round(pct15, 1),
            "abstractDiffPct": round(abstract_diff_pct, 3) if abstract_diff_pct is not None else None,
            "diaTotalsM": {str(k): round(v, 1) for k, v in sorted(dia_summary.items())},
        },
        "anomalyCount": len(anomalies),
        "anomalies": anomalies,
    }
    canonical["certification"] = cert
    return cert
