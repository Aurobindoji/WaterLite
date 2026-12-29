"""
5-Gate Hydraulic Network Quality Certification Engine.
Evaluates every extracted network against 5 strict engineering gates and returns
a structured Certification Report + clickable Anomaly Audit list.

A drawing is graded A+ or A only when its scale is proven by printed lengths and no label or pipe line was left out.
A+ also needs every junction name to belong to one junction beyond doubt, and a printed diameter at the pipes. A layout
without any diameter can be an A; one that has diameters, but at too few of its pipes, must be reviewed.
"""
from collections import Counter, defaultdict
import numpy as np

MAX_PER_KIND = 150  # places listed for one kind of problem; the counts always cover all of them
TOP_WHEN_UNPROVEN = 91.0  # score limit of a drawing that must be reviewed (A starts at 92)
LENGTHS_FOR_SCALE = 3  # printed pipe lengths that prove a scale; one alone always agrees with the scale taken from it
DIA_FOR_A = 80.0  # percent of the pipes with a diameter, in a drawing that prints them


class _Anomalies(list):
    """The list shown to the engineer: at most MAX_PER_KIND places per kind, with the true number of each kind."""

    def __init__(self):
        super().__init__()
        self.counts = Counter()

    def append(self, item):
        self.counts[item["kind"]] += 1
        if self.counts[item["kind"]] <= MAX_PER_KIND:
            super().append(item)


def gl_against_neighbours(nodes, links):
    """
    Ground levels that do not fit those around them: the level is compared with the median of all junctions within two
    pipes. The limit is 2 m, or more on hilly ground: 4.5 times the usual difference in this drawing, or twice the usual
    rise along one pipe (the first junction of an even slope is lower than everything around it).
    Returns (limit, [(node, median around it)]), largest difference first.
    """
    around = defaultdict(set)
    for l in links:
        if l["u"] != l["v"]:
            around[l["u"]].add(l["v"])
            around[l["v"]].add(l["u"])
    diffs = []
    for i, n in enumerate(nodes):
        if n.get("gl") is None or n["type"] in ("tank", "reservoir", "outfall"):
            continue
        near = set(around[i]).union(*(around[j] for j in around[i])) - {i}
        gls = [nodes[j]["gl"] for j in near if nodes[j].get("gl") is not None]
        if len(gls) >= 2:
            mid = float(np.median(gls))
            diffs.append((abs(n["gl"] - mid), n, mid))
    steps = [abs(nodes[l["u"]]["gl"] - nodes[l["v"]]["gl"]) for l in links
             if nodes[l["u"]].get("gl") is not None and nodes[l["v"]].get("gl") is not None]
    limit = max(2.0, 4.5 * float(np.median([d for d, _, _ in diffs])), 2.0 * float(np.median(steps))) if diffs else 2.0
    return limit, [(n, mid) for d, n, mid in sorted(diffs, key=lambda t: -t[0]) if d > limit]


def certify_network(canonical):
    """Run all 5 engineering verification gates and attach `certification` onto canonical dict."""
    nodes = canonical["nodes"]
    links = canonical["links"]
    comps = canonical["components"]
    domain = canonical["domain"]
    metrics = canonical.get("metrics", {})

    n_nodes = max(len(nodes), 1)
    n_links = max(len(links), 1)

    anomalies = _Anomalies()
    if metrics.get("fileRepaired"):
        anomalies.append({
            "gate": "G1", "severity": "warn", "kind": "file_damaged", "entityId": "", "label": "",
            "x": nodes[0]["x"] if nodes else 0.0, "y": nodes[0]["y"] if nodes else 0.0,
            "message": "The PDF file is damaged or was cut short. What could be read is here; parts of the drawing may be missing",
        })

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
        if first is not None:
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
    dia_pct = 100.0 * dia_pipes / n_links
    dia_lost = 0 < dia_pct < DIA_FOR_A  # the others would get the default size without a word

    for n in nodes:
        if n.get("gl") is None:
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

    if dia_pipes:
        for l in links:
            if l.get("dia_mm") is None:
                mid = l["pts"][len(l["pts"]) // 2]
                anomalies.append({
                    "gate": "G2", "severity": "warn", "kind": "missing_dia", "entityId": l["id"],
                    "label": l["label"], "x": mid[0], "y": mid[1],
                    "message": f"No diameter was found at pipe {l['label']}",
                })

    # Labels and pipe lines of the drawing that did not get into the network, and joins the reader made itself
    unused = metrics.get("unusedLabels") or []
    lost_lines = metrics.get("unusedLines") or []
    joins = metrics.get("joinsMade") or []
    for u in unused:
        what = {"junction": "Junction", "pipe": "Pipe", "tank": "Tank"}[u["kind"]]
        anomalies.append({
            "gate": "G2", "severity": "warn", "kind": f"unused_{u['kind']}_label", "entityId": "",
            "label": u["label"], "x": u["x"], "y": u["y"],
            "message": f"{what} label {u['label']} is in the drawing but not in the network",
        })
    doubtful = metrics.get("doubtfulLabels") or []
    for u in doubtful:
        anomalies.append({
            "gate": "G2", "severity": "warn", "kind": "doubtful_label", "entityId": "",
            "label": u["label"], "other": u["other"], "x": u["x"], "y": u["y"],
            "message": (f"{u['label']} and {u['other']} stand so close that they may be the other way round" if u["other"]
                        else f"{u['label']} may belong to the junction without a name beside it"),
        })
    more = metrics.get("labelsMaybeSwapped")
    if more:
        anomalies.append({
            "gate": "G2", "severity": "warn", "kind": "labels_crowded", "entityId": "",
            "label": more["label"], "x": more["x"], "y": more["y"], "value": more["count"],
            "message": f"The labels stand close together: about {more['count']} more junction name(s) may be at the next junction, e.g. {more['label']}",
        })
    # A very short line without a name, where nearly every other pipe has one: left over from drawing rather than a pipe
    strays = []
    lengths = sorted(float(l.get("geom_len_m", 0.0)) for l in links)
    if len(links) >= 10 and labeled_pipes >= 0.9 * len(links):
        strays = [l for l in links if l.get("label_source") == "auto" and float(l.get("geom_len_m", 0.0)) < 0.15 * lengths[len(lengths) // 2]
                  and all(nodes[l[e]]["type"] == "junction" for e in ("u", "v"))]
    for l in strays:
        mid = l["pts"][len(l["pts"]) // 2]
        a, b = nodes[l["u"]]["label"], nodes[l["v"]]["label"]
        anomalies.append({
            "gate": "G2", "severity": "warn", "kind": "stray_link", "entityId": l["id"],
            "label": f"{a} – {b}", "x": mid[0], "y": mid[1], "value": round(float(l["geom_len_m"]), 2),
            "message": f"The {float(l['geom_len_m']):.1f} m line between {a} and {b} has no name in the drawing: perhaps not a pipe",
        })
    for u in metrics.get("zonesWithoutTank") or []:
        anomalies.append({
            "gate": "G2", "severity": "warn", "kind": "zone_without_tank", "entityId": "",
            "label": u["label"], "x": u["x"], "y": u["y"],
            "message": f"{u['label']} has pipes but no tank in the drawing",
        })
    for n in nodes:
        capacity, height, existing = n.get("tank_capacity_kl"), n.get("tank_height_m"), n.get("tank_existing")
        if capacity is None and height is None and not existing:
            continue
        says = ", ".join(([f"{capacity} KL"] if capacity else []) + ([f"{height:g} m high"] if height else []) + (["existing"] if existing else []))
        anomalies.append({
            "gate": "G2", "severity": "info", "kind": "tank_from_text", "entityId": n["id"],
            "label": n["label"], "x": n["x"], "y": n["y"], "capacityKl": capacity, "heightM": height, "existing": bool(existing),
            "message": f"Tank {n['label']} taken as written beside it: {says}",
        })
    for u in lost_lines:
        anomalies.append({
            "gate": "G1", "severity": "warn", "kind": "unused_line", "entityId": "",
            "label": u["near"], "x": u["x"], "y": u["y"], "value": u["sizeM"],
            "message": f"A line drawn like a pipe near {u['near']} ({u['sizeM']:.0f} m) is not in the network",
        })
    for u in joins:
        anomalies.append({
            "gate": "G1", "severity": "info", "kind": "auto_join", "entityId": "",
            "label": u["near"], "x": u["x"], "y": u["y"], "value": u["sizeM"],
            "message": f"Pipes do not touch in the drawing near {u['near']} (gap {u['sizeM']:.1f} m); the reader joined them",
        })

    g2_score = round(0.45 * gl_pct + 0.30 * (min(pipe_attr_pct, dia_pct) if dia_pipes else pipe_attr_pct) + 0.25 * node_lbl_pct, 2)
    g2_pass = gl_pct >= 95.0 and pipe_attr_pct >= 95.0 and dia_pct >= 95.0 and not unused and not doubtful and not strays
    g2_detail = f"Direct GL {direct_gl_nodes}/{len(nodes)} ({gl_pct:.2f}%), Node IDs {labeled_nodes} ({node_lbl_pct:.2f}%), Pipe Dia {dia_pipes}/{len(links)}, Pipe Len {tlen_pipes}/{len(links)}"
    if not dia_pipes:
        g2_detail += ", no diameter in the drawing"
    if unused:
        g2_detail += f", {len(unused)} drawing label(s) not used"
    if doubtful:
        g2_detail += f", {len(doubtful)} place(s) where a junction name may belong to the next junction"

    if more:
        g2_detail += f", about {more['count']} more junction name(s) may be swapped"
    if strays:
        g2_detail += f", {len(strays)} very short line(s) without a name"

    # -------------------------------------------------------------------------
    # GATE 3: Length & Scale Integrity (Geom vs Printed Text + Abstract Check)
    # -------------------------------------------------------------------------
    within5 = within15 = checked_len = 0
    tot_geom = 0.0
    tot_text = 0.0
    printed_geom = 0.0  # drawn length of the pipes that have a printed one
    for l in links:
        gm = float(l.get("geom_len_m", 0.0))
        tot_geom += gm
        tl = l.get("text_len_m")
        if tl is not None and tl > 0:
            tot_text += tl
            printed_geom += gm
            checked_len += 1
            rel = abs(gm - tl) / max(tl, 1.5)
            if rel <= 0.05:
                within5 += 1
            if rel <= 0.15:
                within15 += 1
            elif rel > 0.35 and tl >= 20.0:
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

    # Without printed lengths nothing proves the scale: sizes come from the DXF units, or are plain page units in a PDF
    # (a scan counts as known when its "1:1000" was read from the sheet). One or two may be a road width or a misread label.
    scan_diag = metrics.get("scannedDiagnostics") if isinstance(metrics, dict) else None
    is_scan = isinstance(scan_diag, dict) and bool(scan_diag.get("isScanned"))
    scale_known = checked_len >= min(LENGTHS_FOR_SCALE, n_links) or bool(is_scan and scan_diag.get("detectedScale"))
    unit = metrics.get("drawingUnit")
    pct15 = (100.0 * within15 / checked_len) if checked_len > 0 else 100.0 if scale_known else 0.0
    drift_pct = (100.0 * abs(printed_geom - tot_text) / max(tot_text, 1.0)) if tot_text > 0 else 0.0
    abstract_m = metrics.get("abstractTotalM")
    abstract_diff_pct = (100.0 * abs(tot_text - abstract_m) / abstract_m) if (abstract_m and tot_text > 0) else None

    g3_pass = scale_known and pct15 >= 92.0 and drift_pct <= 6.0
    g3_score = round(min(100.0, 0.7 * pct15 + 0.3 * max(0.0, 100.0 - drift_pct * 5.0)), 2) if scale_known else 50.0
    g3_detail = f"Geom vs Text <=15%: {within15}/{checked_len} ({pct15:.1f}%), Total Geom={printed_geom/1000:.2f} km vs Text={tot_text/1000:.2f} km (drift {drift_pct:.2f}%)"
    if abstract_m:
        g3_detail += f", Abstract={abstract_m:.0f}m"
    if not scale_known:
        g3_detail = (f"Scale unknown: only {checked_len} of {len(links)} pipes have a printed length" if checked_len
                     else "Scale unknown: no pipe length is printed in the drawing") + (f" (sizes taken from its unit, {unit})" if unit else "")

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
                else:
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
                else:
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

    gl_limit, gl_odd = gl_against_neighbours(nodes, links)
    for n, mid in gl_odd:
        anomalies.append({
            "gate": "G5", "severity": "warn", "kind": "gl_neighbour", "entityId": n["id"],
            "label": n["label"], "x": n["x"], "y": n["y"], "value": n["gl"], "expected": round(mid, 2),
            "message": f"GL of {n['label']} is {n['gl']} m, but about {mid:.2f} m around it",
        })

    g5_pass = outliers + len(gl_odd) == 0
    g5_score = round(max(0.0, 100.0 - (100.0 * max(outliers, len(gl_odd)) / n_nodes) * 10.0), 2)
    g5_detail = (f"{outliers} GL outlier(s) and {len(gl_odd)} GL(s) more than {gl_limit:.1f} m off their neighbours, "
                 f"out of {len(gl_vals)} elevations")

    # Diameter summary table (meters by diameter mm)
    dia_summary = Counter()
    for l in links:
        d = l.get("dia_mm") or canonical.get("defaultDia", 110)
        dia_summary[int(d)] += float(l.get("length_m", 0.0))

    def rate(g3_ok, g3):
        score = round(0.25 * g1_score + 0.25 * g2_score + 0.20 * g3 + 0.20 * g4_score + 0.10 * g5_score, 2)
        if not (g1_pass and g3_ok) or unused or lost_lines or dia_lost:
            score = min(score, TOP_WHEN_UNPROVEN)
        if score >= 97.5 and g2_pass and g5_pass:
            return "CERTIFIED A+", score
        return ("CERTIFIED A" if score >= 92.0 else "REVIEW B" if score >= 80.0 else "FLAGGED C"), score

    grade, overall = rate(g3_pass, g3_score)
    if is_scan:
        grade = "SCANNED AI" if scan_diag.get("vlmUsed") else "SCANNED TRACE"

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
        "scaleKnown": scale_known,
        "anomalyCount": sum(anomalies.counts.values()),
        "anomalyKinds": dict(anomalies.counts),
        "anomalies": list(anomalies),
    }
    if not scale_known:
        # What the app shows once the engineer has set the scale from two points
        cert["whenScaleSet"] = dict(zip(("grade", "overallScore"), rate(True, 100.0)))
        if is_scan:
            cert["whenScaleSet"]["grade"] = grade
    canonical["certification"] = cert
    return cert
