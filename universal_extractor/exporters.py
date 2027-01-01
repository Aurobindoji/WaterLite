"""
Design-Grade Hydraulic Exporters + Self-Contained Interactive HTML5 Visual QA Overlay:
  - EPANET 2.2 `.inp` (Water Supply)
  - EPA SWMM 5 `.inp` (Gravity Sewer)
  - WaterGEMS / SewerGEMS CSV (Nodes + Conduits/Pipes)
  - Standard GeoJSON (QGIS / ArcGIS)
  - Clean Layered AutoCAD DXF (`ezdxf`)
  - Interactive HTML5 Visual QA Overlay (zoomable up to 80x, PDF background toggle, click-to-inspect, 5-Gate Certificate)
"""
import base64
import csv
import html
import io
import json
import math
import re
import ezdxf


def _safe_inp_line(val):
    return re.sub(r"[\r\n]+", " ", str(val or "")).strip()


def _safe_csv_cell(val):
    s = re.sub(r"[\r\n]+", " ", str(val if val is not None else ""))
    if s and s[0] in ("=", "+", "-", "@", "\t"):
        return "'" + s
    return s


def _safe_json_for_script(obj):
    raw = json.dumps(obj, separators=(",", ":"))
    return (
        raw.replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )


def _safe_id(raw, fallback):
    s = re.sub(r"\s+", "_", str(raw or "").strip())
    s = re.sub(r"[^A-Za-z0-9_\-.]", "", s)
    return s if s else fallback


def _unique_ids(items, prefix):
    used = set()
    out = []
    for i, it in enumerate(items):
        base = _safe_id(it.get("label") or it.get("id"), f"{prefix}{i + 1}")
        cand = base
        k = 2
        while cand in used:
            cand = f"{base}_{k}"
            k += 1
        used.add(cand)
        out.append(cand)
    return out


# IS 4984 PE100 PN6: outside diameter -> inside diameter (mm). EPANET needs the inside diameter.
# Same table as src/water/engine/water/hydraulics.js
_HDPE_PN6_BORE = {63: 56.6, 75: 67.6, 90: 81.4, 110: 99.4, 125: 113.0, 140: 126.6, 160: 144.6}


def _inp_title(canonical, missing):
    """The [TITLE] of a network file: that it is the reading of a drawing, how sure that is, and what the file still lacks.
    A line with ; is a comment to EPANET and SWMM."""
    grade = _safe_inp_line((canonical.get("certification") or {}).get("grade", "N/A"))
    return ["[TITLE]", f"Network read from the drawing {_safe_inp_line(canonical.get('sourceFile', ''))}"[:200],
            "NOT A FINISHED MODEL: complete what is listed below before running it",
            f"; Reading of the drawing: {grade} | Nodes: {len(canonical['nodes'])} | Pipes: {len(canonical['links'])}"] + [
            f"; - {m}" for m in missing]


def _not_read(items, key, what, value):
    n = sum(1 for x in items if x.get(key) is None)
    return [f"{what} of {n} of {len(items)} not read: {value} is put there"] if n else []


def export_epanet_inp(canonical):
    """Export EPANET 2.2 standard `.inp` file for Water Supply design (WaterGEMS/EPANET ready)."""
    nodes = canonical["nodes"]
    links = canonical["links"]
    def_gl = canonical.get("smartDefaultGl", 100.0)
    def_dia = canonical.get("defaultDia", 110)

    n_ids = _unique_ids(nodes, "J")
    l_ids = _unique_ids(links, "P")

    sources = [n for n in nodes if n["type"] in ("tank", "reservoir", "outfall")]
    lines = _inp_title(canonical, ["All demands are zero"] + (
        ["Heights and sizes of the tanks and reservoirs are assumed"] if sources else
        ["No tank or reservoir: EPANET does not run it before one is added"])
        + _not_read(nodes, "gl", "Ground levels", f"{def_gl:g} m") + _not_read(links, "dia_mm", "Pipe diameters", f"{def_dia:g} mm")) + [
        "",
        "[JUNCTIONS]",
        ";ID              Elev        Demand      Pattern",
    ]
    tanks = []
    reservoirs = []
    for i, n in enumerate(nodes):
        elev = n["gl"] if n.get("gl") is not None else def_gl
        if n["type"] == "tank":
            tanks.append((n_ids[i], elev))
        elif n["type"] in ("reservoir", "outfall"):
            reservoirs.append((n_ids[i], elev + 20.0))
        else:
            lines.append(f"{n_ids[i]:<16} {elev:<11.3f} 0.000       ;")

    lines += ["", "[RESERVOIRS]", ";ID              Head        Pattern"]
    for rid, head in reservoirs:
        lines.append(f"{rid:<16} {head:<11.3f} ;")

    lines += ["", "[TANKS]", ";ID              Elevation   InitLevel   MinLevel    MaxLevel    Diameter    MinVol"]
    for tid, elev in tanks:
        lines.append(f"{tid:<16} {elev + 15.0:<11.3f} 4.0         0.5         6.0         12.0        0           ;")

    lines += ["", "[PIPES]", ";ID              Node1           Node2           Length      Diameter    Roughness   MinorLoss   Status"]
    for i, l in enumerate(links):
        u_id = n_ids[l["u"]]
        v_id = n_ids[l["v"]]
        L = max(float(l.get("length_m", 1.0)), 0.5)
        dia = float(l.get("dia_mm") or def_dia)
        rough = 145 if dia <= 160 else 140
        bore = _HDPE_PN6_BORE.get(round(dia), round(dia * 0.904, 1)) if dia <= 160 else dia
        note = f"HDPE OD {dia:g}" if dia <= 160 else f"DI DN {dia:g}"
        lines.append(f"{l_ids[i]:<16} {u_id:<15} {v_id:<15} {L:<11.2f} {bore:<11.1f} {rough:<11} 0           Open ;{note}")

    lines += [
        "",
        "[OPTIONS]",
        " Units              LPS",
        " Headloss           H-W",
        " Specific Gravity   1.0",
        " Viscosity          1.0",
        " Trials             100",
        " Accuracy           0.001",
        "",
        "[COORDINATES]",
        ";Node            X-Coord         Y-Coord",
    ]
    for i, n in enumerate(nodes):
        lines.append(f"{n_ids[i]:<16} {n['x']:<15.3f} {n['y']:<15.3f}")

    lines += ["", "[VERTICES]", ";Link            X-Coord         Y-Coord"]
    for i, l in enumerate(links):
        pts = l.get("pts", [])
        if len(pts) > 2:
            for vx, vy in pts[1:-1]:
                lines.append(f"{l_ids[i]:<16} {vx:<15.3f} {vy:<15.3f}")

    lines += ["", "[END]", ""]
    return "\n".join(lines)


def _crowded_outfalls(nodes, links):
    """SWMM takes one pipe at an outfall, and only into it. Indexes of the outfalls that do not fit: several pipes
    meet there, or the one pipe comes from another outfall. They become a manhole with a short pipe to an outfall."""
    ends = {i: [] for i, n in enumerate(nodes) if n["type"] == "outfall"}
    for l in links:
        for i in (l["u"], l["v"]):
            if i in ends:
                ends[i].append(l)
    return {i for i, ls in ends.items() if len(ls) > 1 or (len(ls) == 1 and ls[0]["u"] == i and ls[0]["v"] in ends)}


def _free_id(base, used):
    name, k = base, 2
    while name in used:
        name, k = f"{base}_{k}", k + 1
    return name


def export_swmm_inp(canonical):
    """Export EPA SWMM 5 standard `.inp` file for Gravity Sewer / Stormwater design (SewerGEMS/SWMM ready)."""
    nodes = canonical["nodes"]
    links = canonical["links"]
    def_gl = canonical.get("smartDefaultGl", 80.0)
    def_dia = canonical.get("defaultDia", 200)

    n_ids = _unique_ids(nodes, "MH")
    l_ids = _unique_ids(links, "CO")

    crowded = _crowded_outfalls(nodes, links)
    levels = [{"il": n.get("il") if n.get("il") is not None else None if n.get("gl") is None else n.get("depth")} for n in nodes]
    lines = _inp_title(canonical, ["No inflow is given at any manhole"] + (
        [] if any(n["type"] == "outfall" for n in nodes) else ["No outfall: SWMM does not run it before one is added"])
        + _not_read(levels, "il", "Invert levels", "1.5 m below the ground (or the usual level)") + _not_read(links, "dia_mm", "Pipe diameters", f"{def_dia:g} mm")
        + ([f'{len(crowded)} outfall(s) where several pipes meet: SWMM takes one, so a pipe of 10 m to an outfall named "_OUT" was added there'] if crowded else [])) + [
        "",
        "[OPTIONS]",
        "FLOW_UNITS           LPS",
        "INFILTRATION         HORTON",
        "FLOW_ROUTING         DYNWAVE",
        "LINK_OFFSETS         DEPTH",
        "ALLOW_PONDING        NO",
        # Six hours on a day of no meaning: without an end SWMM stops at once
        "START_DATE           01/01/2026",
        "START_TIME           00:00:00",
        "REPORT_START_DATE    01/01/2026",
        "REPORT_START_TIME    00:00:00",
        "END_DATE             01/01/2026",
        "END_TIME             06:00:00",
        "REPORT_STEP          00:15:00",
        "WET_STEP             00:05:00",
        "DRY_STEP             01:00:00",
        "ROUTING_STEP         5",
        "",
        "[JUNCTIONS]",
        ";;Name           Elevation  MaxDepth   InitDepth  SurDepth   Aponded",
    ]
    outfalls, added = [], []
    for i, n in enumerate(nodes):
        gl = n["gl"] if n.get("gl") is not None else def_gl
        il = n["il"] if n.get("il") is not None else (gl - (n["depth"] if n.get("depth") is not None else 1.5))
        dep = max(0.5, n["depth"] if n.get("depth") is not None else (gl - il))
        if i in crowded:
            name = _free_id(f"{n_ids[i]}_OUT", set(n_ids) | {a["node"] for a in added})
            dia = max(float(l.get("dia_mm") or def_dia) for l in links if i in (l["u"], l["v"]))
            added.append({"node": name, "pipe": _free_id(name, set(l_ids) | {a["pipe"] for a in added}), "from": n_ids[i], "dia": dia, "x": n["x"] + 10, "y": n["y"]})
            outfalls.append((name, il - 0.05))
        if n["type"] == "outfall" and i not in crowded:
            outfalls.append((n_ids[i], il))
        else:
            lines.append(f"{n_ids[i]:<16} {il:<10.3f} {dep:<10.3f} 0          0          0")

    lines += ["", "[OUTFALLS]", ";;Name           Elevation  Type       Stage Data       Gated    Route To"]
    for oid, il in outfalls:
        lines.append(f"{oid:<16} {il:<10.3f} FREE                        NO")

    def turned(l):
        return nodes[l["u"]]["type"] == "outfall" and l["u"] not in crowded

    lines += ["", "[CONDUITS]", ";;Name           From Node        To Node          Length     Roughness  InOffset   OutOffset  InitFlow   MaxFlow"]
    for i, l in enumerate(links):
        L = max(float(l.get("length_m", 1.0)), 0.5)
        u, v = (l["v"], l["u"]) if turned(l) else (l["u"], l["v"])  # drawn from the outfall
        lines.append(f"{l_ids[i]:<16} {n_ids[u]:<16} {n_ids[v]:<16} {L:<10.2f} 0.013      0          0          0          0")
    for a in added:
        lines.append(f"{a['pipe']:<16} {a['from']:<16} {a['node']:<16} {10:<10.2f} 0.013      0          0          0          0")

    lines += ["", "[XSECTIONS]", ";;Link           Shape        Geom1            Geom2      Geom3      Geom4      Barrels"]
    for i, l in enumerate(links):
        dia_m = float(l.get("dia_mm") or def_dia) / 1000.0
        lines.append(f"{l_ids[i]:<16} CIRCULAR     {dia_m:<16.4f} 0          0          0          1")
    for a in added:
        lines.append(f"{a['pipe']:<16} CIRCULAR     {a['dia'] / 1000.0:<16.4f} 0          0          0          1")

    lines += ["", "[COORDINATES]", ";;Node           X-Coord            Y-Coord"]
    for i, n in enumerate(nodes):
        lines.append(f"{n_ids[i]:<16} {n['x']:<18.3f} {n['y']:<18.3f}")
    for a in added:
        lines.append(f"{a['node']:<16} {a['x']:<18.3f} {a['y']:<18.3f}")

    lines += ["", "[VERTICES]", ";;Link           X-Coord            Y-Coord"]
    for i, l in enumerate(links):
        pts = l.get("pts", [])
        if len(pts) > 2:
            for vx, vy in (pts[1:-1][::-1] if turned(l) else pts[1:-1]):
                lines.append(f"{l_ids[i]:<16} {vx:<18.3f} {vy:<18.3f}")

    lines.append("")
    return "\n".join(lines)


def export_nodes_csv(canonical):
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(["Node_ID", "Label", "Type", "X_m", "Y_m", "GL_m", "IL_m", "Depth_m", "Degree", "Component", "Zone", "GL_Source"])
    for n in canonical["nodes"]:
        w.writerow([
            _safe_csv_cell(n["id"]),
            _safe_csv_cell(n["label"]),
            _safe_csv_cell(n["type"]),
            f"{n['x']:.3f}",
            f"{n['y']:.3f}",
            f"{n['gl']:.3f}" if n.get("gl") is not None else "",
            f"{n['il']:.3f}" if n.get("il") is not None else "",
            f"{n['depth']:.3f}" if n.get("depth") is not None else "",
            str(n.get("degree", 0)),
            str(n.get("component", 1)),
            _safe_csv_cell(n.get("zone") or ""),
            _safe_csv_cell(n.get("gl_source", "")),
        ])
    return buf.getvalue().rstrip("\n")


def export_pipes_csv(canonical):
    nodes = canonical["nodes"]
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(["Pipe_ID", "Label", "From_ID", "From_Label", "To_ID", "To_Label", "Design_Len_m", "Geom_Len_m", "Text_Len_m", "Dia_mm", "Material", "Slope", "Flow_Oriented", "Bends", "Component", "Zone"])
    for l in canonical["links"]:
        nu, nv = nodes[l["u"]], nodes[l["v"]]
        w.writerow([
            _safe_csv_cell(l["id"]),
            _safe_csv_cell(l["label"]),
            _safe_csv_cell(nu["id"]),
            _safe_csv_cell(nu["label"]),
            _safe_csv_cell(nv["id"]),
            _safe_csv_cell(nv["label"]),
            f"{l.get('length_m', 0):.2f}",
            f"{l.get('geom_len_m', 0):.2f}",
            f"{l['text_len_m']:.2f}" if l.get("text_len_m") is not None else "",
            str(l.get("dia_mm") or ""),
            _safe_csv_cell(l.get("material", "")),
            _safe_csv_cell(l.get("slope_str") or ""),
            "1" if l.get("flow_oriented") else "0",
            str(max(0, len(l.get("pts", [])) - 2)),
            str(l.get("component", 1)),
            _safe_csv_cell(l.get("zone") or ""),
        ])
    return buf.getvalue().rstrip("\n")


def export_geojson(canonical):
    nodes = canonical["nodes"]
    feats = []
    for n in nodes:
        feats.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [n["x"], n["y"]]},
            "properties": {
                "entity": "node", "id": n["id"], "label": n["label"], "type": n["type"],
                "gl": n.get("gl"), "il": n.get("il"), "depth": n.get("depth"),
                "degree": n.get("degree", 0), "component": n.get("component", 1), "zone": n.get("zone"),
            },
        })
    for l in canonical["links"]:
        nu, nv = nodes[l["u"]], nodes[l["v"]]
        feats.append({
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": [[p[0], p[1]] for p in l["pts"]]},
            "properties": {
                "entity": "pipe", "id": l["id"], "label": l["label"],
                "from": nu["label"], "to": nv["label"],
                "length_m": l.get("length_m"), "geom_len_m": l.get("geom_len_m"), "text_len_m": l.get("text_len_m"),
                "dia_mm": l.get("dia_mm"), "material": l.get("material"), "slope": l.get("slope_str"),
                "flow_oriented": l.get("flow_oriented", False), "component": l.get("component", 1), "zone": l.get("zone"),
            },
        })
    return json.dumps({"type": "FeatureCollection", "features": feats}, indent=2)


def export_clean_dxf(canonical, out_path):
    """Export a spotless, zero-clutter layered AutoCAD DXF (WL_PIPES, WL_NODES, WL_SOURCES, WL_LABELS, WL_GL)."""
    doc = ezdxf.new("R2010")
    msp = doc.modelspace()
    doc.layers.add("WL_PIPES", color=5)      # Blue
    doc.layers.add("WL_NODES", color=3)      # Green
    doc.layers.add("WL_SOURCES", color=1)    # Red
    doc.layers.add("WL_LABELS", color=7)     # White/Black
    doc.layers.add("WL_GL", color=2)         # Yellow

    nodes = canonical["nodes"]
    links = canonical["links"]
    xs = [n["x"] for n in nodes] or [0.0, 100.0]
    span = max(max(xs) - min(xs), 100.0)
    r_nd = max(0.4, min(2.0, span * 0.0004))
    txt_h = max(0.8, min(3.5, span * 0.0007))

    for l in links:
        pts = l["pts"]
        if len(pts) >= 2:
            dia = l.get("dia_mm") or 110
            lyr = f"WL_PIPE_{dia}"
            if lyr not in doc.layers:
                aci = 5 if dia <= 110 else (3 if dia <= 160 else (4 if dia <= 200 else (6 if dia <= 300 else 1)))
                doc.layers.add(lyr, color=aci)
            msp.add_lwpolyline(pts, dxfattribs={"layer": lyr})
            mid = pts[len(pts) // 2]
            lbl = f"{l['label']} D-{dia} L-{l['length_m']:.0f}m"
            msp.add_text(lbl, dxfattribs={"layer": "WL_LABELS", "height": txt_h}).set_placement(mid)

    for n in nodes:
        is_src = n["type"] in ("tank", "reservoir", "outfall")
        lyr = "WL_SOURCES" if is_src else "WL_NODES"
        msp.add_circle((n["x"], n["y"]), radius=r_nd * (2.0 if is_src else 1.0), dxfattribs={"layer": lyr})
        msp.add_text(str(n["label"]), dxfattribs={"layer": "WL_LABELS", "height": txt_h}).set_placement((n["x"] + r_nd, n["y"] + r_nd))
        if n.get("gl") is not None:
            gl_txt = f"GL:{n['gl']:.2f}" + (f" IL:{n['il']:.2f}" if n.get("il") is not None else "")
            msp.add_text(gl_txt, dxfattribs={"layer": "WL_GL", "height": txt_h * 0.85}).set_placement((n["x"] + r_nd, n["y"] - r_nd * 1.4))

    doc.saveas(out_path)
    return out_path


def export_qa_html(canonical, out_path, source_pdf_path=None):
    """
    Generate a self-contained Interactive HTML5 Canvas Visual QA Overlay report.
    Supports smooth pan/zoom up to 80x, original PDF raster underlay toggle, click-to-inspect
    every node/pipe, 5-Gate Certification scorecard, and clickable anomaly jump-to-location!
    """
    nodes = canonical["nodes"]
    links = canonical["links"]
    cert = canonical.get("certification", {})
    domain = canonical["domain"]

    # Optional crisp PDF raster background (capped at ~2200px wide JPEG for fast browser load!)
    bg_data_url = ""
    bg_bounds = None
    if source_pdf_path and canonical.get("sourceKind") == "pdf":
        try:
            import pymupdf
            doc = pymupdf.open(source_pdf_path)
            pidx = canonical.get("metrics", {}).get("pageIndex", 0)
            page = doc[pidx]
            target_px = 2400.0
            zoom = min(2.0, target_px / max(page.rect.width, page.rect.height, 1.0))
            pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
            jpg = pix.tobytes("jpeg", jpg_quality=82)
            bg_data_url = "data:image/jpeg;base64," + base64.b64encode(jpg).decode("ascii")
            sc = canonical["scaleMetersPerUnit"]
            bg_bounds = [0.0, 0.0, round(page.rect.width * sc, 3), round(page.rect.height * sc, 3)]
            doc.close()
        except Exception:
            bg_data_url = ""

    # Compact binary-friendly JSON arrays for fast rendering even on 12,500+ pipes!
    compact_nodes = [
        [n["id"], n["label"], n["type"], round(n["x"], 2), round(n["y"], 2), n.get("gl"), n.get("il"), n.get("depth"), n.get("gl_source", ""), n.get("component", 1)]
        for n in nodes
    ]
    compact_links = [
        [l["id"], l["label"], l["u"], l["v"], l.get("dia_mm") or 0, round(l.get("length_m", 0), 1), round(l.get("geom_len_m", 0), 1), l.get("text_len_m"), l.get("slope_str", ""), 1 if l.get("flow_oriented") else 0, [[round(p[0], 2), round(p[1], 2)] for p in l["pts"]]]
        for l in links
    ]
    payload = {
        "sourceFile": canonical["sourceFile"],
        "domain": domain,
        "elapsedSec": canonical["elapsedSec"],
        "cert": cert,
        "nodes": compact_nodes,
        "links": compact_links,
        "bgBounds": bg_bounds,
    }

    safe_src_html = html.escape(str(canonical.get("sourceFile", "")), quote=True)
    safe_dom_html = html.escape(str(domain).upper(), quote=True)
    qa_html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; object-src 'none'; base-uri 'none';" />
<title>WaterLite Universal v4 QA Overlay — {safe_src_html}</title>
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; font-family: 'Segoe UI', system-ui, sans-serif; }}
  body {{ display: flex; height: 100vh; overflow: hidden; background: #0f172a; color: #e2e8f0; }}
  #sidebar {{ width: 370px; background: #1e293b; border-right: 1px solid #334155; display: flex; flex-direction: column; overflow: hidden; }}
  .head {{ padding: 14px 16px; background: #0f172a; border-bottom: 1px solid #334155; }}
  .head h2 {{ font-size: 15px; color: #38bdf8; margin-bottom: 4px; }}
  .badge {{ display: inline-block; padding: 3px 10px; border-radius: 99px; font-weight: 700; font-size: 12px; background: #16a34a; color: #fff; }}
  .badge.warn {{ background: #d97706; }}
  .badge.bad {{ background: #dc2626; }}
  .scroll {{ flex: 1; overflow-y: auto; padding: 12px 14px; font-size: 12px; }}
  .kpi-grid {{ display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 12px; }}
  .kpi {{ background: #0f172a; padding: 8px 10px; border-radius: 8px; border: 1px solid #334155; }}
  .kpi span {{ display: block; color: #94a3b8; font-size: 11px; }}
  .kpi strong {{ font-size: 15px; color: #f8fafc; }}
  .gate {{ background: #0f172a; border-left: 4px solid #16a34a; padding: 8px 10px; border-radius: 6px; margin-bottom: 7px; }}
  .gate.fail {{ border-left-color: #f59e0b; }}
  .gate b {{ color: #f8fafc; }}
  .gate p {{ color: #94a3b8; margin-top: 2px; font-size: 11px; }}
  .controls {{ padding: 10px 14px; background: #0f172a; border-top: 1px solid #334155; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }}
  .controls button, .controls label {{ font-size: 11px; color: #e2e8f0; background: #334155; border: none; padding: 5px 9px; border-radius: 5px; cursor: pointer; }}
  .controls button:hover {{ background: #475569; }}
  .anom {{ padding: 6px 8px; background: #0f172a; border: 1px solid #334155; border-radius: 5px; margin-bottom: 5px; cursor: pointer; font-size: 11px; }}
  .anom:hover {{ border-color: #38bdf8; }}
  #main {{ flex: 1; position: relative; background: #0b1120; }}
  canvas {{ width: 100%; height: 100%; display: block; cursor: grab; }}
  canvas:active {{ cursor: grabbing; }}
  #inspect {{ position: absolute; right: 14px; bottom: 14px; width: 300px; background: rgba(15,23,42,0.95); border: 1px solid #38bdf8; border-radius: 8px; padding: 10px 12px; font-size: 12px; display: none; }}
  #zoomHud {{ position: absolute; right: 14px; top: 14px; background: rgba(15,23,42,0.88); border: 1px solid #334155; padding: 5px 10px; border-radius: 6px; font-size: 12px; }}
</style>
</head>
<body>
<div id="sidebar">
  <div class="head">
    <h2>WaterLite Universal v4 — Visual QA</h2>
    <div style="font-size:11px;color:#94a3b8;margin-bottom:6px;word-break:break-all">{safe_src_html} ({safe_dom_html})</div>
    <span id="gradeBadge" class="badge"></span>
    <span id="scoreText" style="margin-left:8px;font-weight:700;font-size:13px"></span>
  </div>
  <div class="scroll">
    <div class="kpi-grid" id="kpis"></div>
    <div style="font-weight:700;margin:8px 0 6px;color:#38bdf8">5-Gate Engineering Certification</div>
    <div id="gates"></div>
    <div style="font-weight:700;margin:10px 0 6px;color:#fbbf24" id="anomTitle"></div>
    <div id="anoms"></div>
  </div>
  <div class="controls">
    <button id="fitBtn">Fit All</button>
    <button id="zinBtn">+</button>
    <button id="zoutBtn">−</button>
    <label><input type="checkbox" id="bgChk" checked> PDF BG</label>
    <label><input type="checkbox" id="lblChk" checked> Labels</label>
    <label><input type="checkbox" id="arrChk" checked> Flow</label>
  </div>
</div>
<div id="main">
  <canvas id="cv"></canvas>
  <div id="zoomHud">100%</div>
  <div id="inspect"></div>
</div>
<script>
function esc(v) {{
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}}
const DATA = {_safe_json_for_script(payload)};
const BG_SRC = {_safe_json_for_script(bg_data_url)};
const cert = DATA.cert || {{}};
const sum = cert.summary || {{}};
const gb = document.getElementById('gradeBadge');
gb.textContent = cert.grade || 'CERTIFIED';
if ((cert.grade || '').includes('REVIEW')) gb.className = 'badge warn';
if ((cert.grade || '').includes('FLAG')) gb.className = 'badge bad';
document.getElementById('scoreText').textContent = (cert.overallScore || 0) + ' / 100 (' + DATA.elapsedSec + 's)';

document.getElementById('kpis').innerHTML = [
  ['Nodes', (sum.nodes || DATA.nodes.length).toLocaleString()],
  ['Pipes / Conduits', (sum.links || DATA.links.length).toLocaleString()],
  ['Total Length', (sum.totalTextKm || sum.totalGeomKm || 0) + ' km'],
  ['Direct GL', (sum.directGlPct || 0) + '%'],
  ['Components', sum.components || 1],
  ['Geom vs Text ≤15%', (sum.lenWithin15Pct || 0) + '%']
].map(([k,v]) => `<div class="kpi"><span>${{esc(k)}}</span><strong>${{esc(v)}}</strong></div>`).join('');

document.getElementById('gates').innerHTML = (cert.gates || []).map(g => `
  <div class="gate ${{g.passed ? '' : 'fail'}}">
    <b>${{g.passed ? '✅' : '⚠️'}} ${{esc(g.id)}}: ${{esc(g.name)}} (${{esc(g.score)}}%)</b>
    <p>${{esc(g.detail)}}</p>
  </div>
`).join('');

const anoms = cert.anomalies || [];
document.getElementById('anomTitle').textContent = `Flagged Anomalies (${{cert.anomalyCount || 0}}) — Click to Zoom`;
document.getElementById('anoms').innerHTML = anoms.length
  ? anoms.slice(0, 80).map((a, idx) => `<div class="anom" data-idx="${{idx}}"><b>[${{esc(a.gate)}}] ${{esc(a.label)}}</b>: ${{esc(a.message)}}</div>`).join('')
  : '<div style="color:#4ade80;font-size:11px">Zero anomalies detected across all 5 gates!</div>';

// Canvas Renderer
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
let minX=1e18, maxX=-1e18, minY=1e18, maxY=-1e18;
DATA.nodes.forEach(n => {{ if(n[3]<minX)minX=n[3]; if(n[3]>maxX)maxX=n[3]; if(n[4]<minY)minY=n[4]; if(n[4]>maxY)maxY=n[4]; }});
let W=800, H=600, baseS=1, zoom=1, panX=0, panY=0, drag=false, sx0=0, sy0=0, px0=0, py0=0;
let bgImg = null;
if (BG_SRC) {{ bgImg = new Image(); bgImg.onload = () => draw(); bgImg.src = BG_SRC; }}

function diaColor(d) {{
  if (d <= 110) return '#38bdf8';
  if (d <= 140) return '#22c55e';
  if (d <= 160) return '#06b6d4';
  if (d <= 200) return '#4ade80';
  if (d <= 250) return '#facc15';
  if (d <= 300) return '#fb923c';
  if (d <= 450) return '#f43f5e';
  return '#e879f9';
}}
function w2s(wx, wy) {{
  const cx=(minX+maxX)/2, cy=(minY+maxY)/2, s=baseS*zoom;
  return [W/2 + panX + (wx-cx)*s, H/2 + panY - (wy-cy)*s];
}}
function s2w(sx, sy) {{
  const cx=(minX+maxX)/2, cy=(minY+maxY)/2, s=baseS*zoom;
  return [cx + (sx - W/2 - panX)/s, cy - (sy - H/2 - panY)/s];
}}
function fit() {{ zoom=1; panX=0; panY=0; draw(); }}
function zoomToWorld(wx, wy, z) {{
  zoom = z;
  const cx=(minX+maxX)/2, cy=(minY+maxY)/2, s=baseS*zoom;
  panX = -(wx-cx)*s; panY = (wy-cy)*s; draw();
}}
function draw() {{
  const r = cv.getBoundingClientRect();
  W = r.width || 800; H = r.height || 600;
  const dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.floor(W*dpr) || cv.height !== Math.floor(H*dpr)) {{ cv.width=Math.floor(W*dpr); cv.height=Math.floor(H*dpr); }}
  ctx.setTransform(dpr,0,0,dpr,0,0);
  baseS = Math.min((W-40)/Math.max(maxX-minX,1), (H-40)/Math.max(maxY-minY,1));
  document.getElementById('zoomHud').textContent = Math.round(zoom*100) + '%';
  ctx.fillStyle = '#0b1120'; ctx.fillRect(0,0,W,H);

  if (bgImg && bgImg.complete && DATA.bgBounds && document.getElementById('bgChk').checked) {{
    const [bx0, by0, bx1, by1] = DATA.bgBounds;
    const [p0x, p0y] = w2s(bx0, by1);
    const [p1x, p1y] = w2s(bx1, by0);
    ctx.save(); ctx.globalAlpha = 0.38; ctx.drawImage(bgImg, p0x, p0y, p1x-p0x, p1y-p0y); ctx.restore();
  }}

  const showLbl = document.getElementById('lblChk').checked && zoom >= 4;
  const showArr = document.getElementById('arrChk').checked && zoom >= 2.5;
  ctx.lineCap = 'round';
  for (let i=0; i<DATA.links.length; i++) {{
    const l = DATA.links[i], pts = l[10];
    if (!pts || pts.length < 2) continue;
    const [x0, y0] = w2s(pts[0][0], pts[0][1]);
    const [xe, ye] = w2s(pts[pts.length-1][0], pts[pts.length-1][1]);
    if (Math.max(x0,xe)< -40 || Math.min(x0,xe)>W+40 || Math.max(y0,ye)<-40 || Math.min(y0,ye)>H+40) continue;
    ctx.strokeStyle = diaColor(l[4]);
    ctx.lineWidth = l[4] >= 250 ? 2.4 : 1.35;
    ctx.beginPath(); ctx.moveTo(x0, y0);
    for (let k=1; k<pts.length; k++) {{ const [px,py]=w2s(pts[k][0], pts[k][1]); ctx.lineTo(px,py); }}
    ctx.stroke();
    if (showArr && l[9]) {{
      const mx=(x0+xe)/2, my=(y0+ye)/2, a=Math.atan2(ye-y0, xe-x0);
      ctx.fillStyle = '#fef08a'; ctx.beginPath();
      ctx.moveTo(mx+Math.cos(a)*4, my+Math.sin(a)*4);
      ctx.lineTo(mx+Math.cos(a+2.5)*4, my+Math.sin(a+2.5)*4);
      ctx.lineTo(mx+Math.cos(a-2.5)*4, my+Math.sin(a-2.5)*4); ctx.fill();
    }}
  }}

  const nr = zoom >= 6 ? 3.2 : (zoom >= 2 ? 2.0 : 1.2);
  for (let i=0; i<DATA.nodes.length; i++) {{
    const n = DATA.nodes[i];
    const [sx, sy] = w2s(n[3], n[4]);
    if (sx<-20 || sx>W+20 || sy<-20 || sy>H+20) continue;
    ctx.fillStyle = (n[2]==='tank'||n[2]==='outfall'||n[2]==='reservoir') ? '#ef4444' : (n[5] !== null ? '#22c55e' : '#f59e0b');
    ctx.beginPath(); ctx.arc(sx, sy, (n[2]==='tank'||n[2]==='outfall') ? nr*2.2 : nr, 0, Math.PI*2); ctx.fill();
    if (showLbl) {{
      ctx.fillStyle = '#f8fafc'; ctx.font = '10px Segoe UI';
      ctx.fillText(n[1] + (n[5]!==null ? ' ('+n[5]+')' : ''), sx+4, sy-3);
    }}
  }}
}}

cv.addEventListener('wheel', e => {{
  e.preventDefault();
  const r = cv.getBoundingClientRect(), mx = e.clientX-r.left, my = e.clientY-r.top;
  const f = e.deltaY < 0 ? 1.3 : 1/1.3, nz = Math.min(Math.max(zoom*f, 0.5), 100);
  const k = nz/zoom; panX = mx - W/2 - (mx - W/2 - panX)*k; panY = my - H/2 - (my - H/2 - panY)*k; zoom = nz; draw();
}}, {{passive:false}});
cv.addEventListener('mousedown', e => {{ drag=true; sx0=e.clientX; sy0=e.clientY; px0=panX; py0=panY; }});
window.addEventListener('mousemove', e => {{ if(!drag)return; panX=px0+(e.clientX-sx0); panY=py0+(e.clientY-sy0); draw(); }});
window.addEventListener('mouseup', e => {{
  const moved = Math.hypot(e.clientX-sx0, e.clientY-sy0); drag=false;
  if (moved < 4 && e.target === cv) {{
    const r = cv.getBoundingClientRect(), [wx, wy] = s2w(e.clientX-r.left, e.clientY-r.top);
    let best=null, bd=1e18;
    for (const n of DATA.nodes) {{ const d=Math.hypot(n[3]-wx, n[4]-wy); if(d<bd){{bd=d; best=n;}} }}
    const box = document.getElementById('inspect');
    if (best && bd * baseS * zoom <= 18) {{
      box.style.display='block';
      box.innerHTML = `<b style="color:#38bdf8">${{esc(best[1])}} (${{esc(best[2])}})</b><br>ID: ${{esc(best[0])}} | Comp: #${{esc(best[9])}}<br>X: ${{esc(best[3])}} m | Y: ${{esc(best[4])}} m<br>GL: <b>${{esc(best[5]??'—')}} m</b> (${{esc(best[8])}})<br>IL: ${{esc(best[6]??'—')}} m | Depth: ${{esc(best[7]??'—')}} m`;
    }} else {{ box.style.display='none'; }}
  }}
}});
document.getElementById('anoms').addEventListener('click', e => {{
  const el = e.target.closest('.anom'); if(!el) return;
  const a = anoms[parseInt(el.dataset.idx, 10)];
  if (a) zoomToWorld(a.x, a.y, 18);
}});
document.getElementById('fitBtn').onclick = fit;
document.getElementById('zinBtn').onclick = () => {{ zoom=Math.min(zoom*1.5,100); draw(); }};
document.getElementById('zoutBtn').onclick = () => {{ zoom=Math.max(zoom/1.5,0.5); draw(); }};
['bgChk','lblChk','arrChk'].forEach(id => document.getElementById(id).onchange = draw);
window.addEventListener('resize', draw);
fit();
</script>
</body>
</html>"""

    with open(out_path, "w", encoding="utf-8") as f:
        f.write(qa_html)
    return out_path
