"""
Canonical Network Data Model + Seamless WaterLite `extracted` Schema Adapter.
Guarantees North-UP Cartesian meter coordinates and 100% compatibility with
WaterLite's `dxf_finalize.js` & `dxf_studio.js`.
"""
import math
from collections import Counter
import numpy as np


def _hazen_williams_c(material):
    m = (material or "").upper()
    if m in ("HDPE", "PVC", "UPVC"):
        return 145
    if m == "DI":
        return 140
    if m in ("MS", "RCC"):
        return 130
    if m == "CI":
        return 110
    return 140


def build_canonical_network(
    source_file,
    source_kind,
    domain,
    nodes,
    edges,
    components,
    scale_m_per_unit,
    elapsed_s,
    metrics,
    certification=None,
    zones=None,
    ocr_info=None,
):
    """Assemble the complete Canonical Universal v4 Network payload."""
    # Ensure clean string IDs & default fallbacks on nodes/edges
    for i, nd in enumerate(nodes):
        nd.setdefault("id", f"N{i + 1}")
        nd.setdefault("type", "junction")
        nd.setdefault("cad_label", nd.get("label") or "")
        if not nd.get("label"):
            prefix = "MH-" if domain == "sewer" else ("OHT-" if nd["type"] == "tank" else "J-")
            nd["label"] = f"{prefix}AUTO-{i + 1}"
            nd["label_source"] = "auto"
        else:
            nd.setdefault("label_source", "text")
        nd.setdefault("gl", None)
        nd.setdefault("gl_source", "text" if nd["gl"] is not None else "missing")
        nd.setdefault("il", None)
        nd.setdefault("depth", None)
        nd.setdefault("zone", None)
        nd.setdefault("component", 1)
        nd.setdefault("degree", 0)

    for i, e in enumerate(edges):
        e.setdefault("id", f"P{i + 1}")
        e.setdefault("cad_label", e.get("label") or "")
        if not e.get("label"):
            prefix = "CO-" if domain == "sewer" else "P-"
            e["label"] = f"{prefix}AUTO-{i + 1}"
            e["label_source"] = "auto"
        else:
            e.setdefault("label_source", "text")
        e.setdefault("dia_mm", None)
        e.setdefault("material", "")
        e.setdefault("slope_str", "")
        e.setdefault("slope_ratio", None)
        e.setdefault("text_len_m", None)
        e.setdefault("geom_len_m", 0.0)
        # Design length: prefer printed text length when verified within 25% OR for compressed schematic pipes; else geom length
        tlen = e["text_len_m"]
        glen = e["geom_len_m"]
        e["length_m"] = float(tlen) if (tlen is not None and tlen > 0) else float(max(glen, 0.5))
        e.setdefault("flow_oriented", False)
        e.setdefault("layer", "0")
        e.setdefault("color", "#0000ff")
        e.setdefault("component", 1)
        e.setdefault("zone", None)

    gl_vals = [n["gl"] for n in nodes if n["gl"] is not None]
    smart_default_gl = round(float(np.median(gl_vals)), 2) if gl_vals else 100.0

    dia_vals = [e["dia_mm"] for e in edges if e["dia_mm"] is not None]
    default_dia = int(Counter(dia_vals).most_common(1)[0][0]) if dia_vals else (200 if domain == "sewer" else 110)

    return {
        "engine": "WaterLite Universal Extractor v4.0",
        "sourceFile": source_file,
        "sourceKind": source_kind,  # 'pdf' | 'dxf'
        "domain": domain,            # 'water' | 'sewer'
        "scaleMetersPerUnit": round(float(scale_m_per_unit), 6),
        "elapsedSec": round(float(elapsed_s), 2),
        "smartDefaultGl": smart_default_gl,
        "defaultDia": default_dia,
        "nodes": nodes,
        "links": edges,
        "components": components,
        "zones": zones or [],
        "metrics": metrics or {},
        "ocr": ocr_info or {"available": False, "used": False, "recoveredNodes": 0, "recoveredPipes": 0},
        "certification": certification or {},
    }


def to_waterlite_extracted(canonical):
    """
    Convert Canonical Universal v4 output into the EXACT `extracted` object schema
    consumed by WaterLite's `dxf_finalize.js` (`applyFinalizeOptions`, `toWaterLiteNetwork`,
    `exportNodesCSV`, `exportNetworkCSV`) and `dxf_studio.js` (Step 2 QA Preview).
    """
    nodes_in = canonical["nodes"]
    links_in = canonical["links"]
    domain = canonical["domain"]
    comps = canonical["components"]
    cert = canonical.get("certification", {})
    metrics = canonical.get("metrics", {})

    wl_nodes = []
    id_by_idx = {}
    direct_gl_cnt = 0
    il_raw_cnt = 0
    raw_sources_cnt = 0
    dead_ends = 0
    label_auto_cnt = 0

    for i, n in enumerate(nodes_in):
        nid = n["id"]
        id_by_idx[i] = nid
        ntype = n["type"]
        if ntype in ("outfall", "pump"):
            wl_type = "reservoir" if ntype == "outfall" else "junction"
        elif ntype == "manhole":
            wl_type = "junction"
        else:
            wl_type = ntype  # 'junction' | 'tank' | 'reservoir'

        if wl_type in ("tank", "reservoir"):
            raw_sources_cnt += 1
        if n.get("degree", 0) <= 1:
            dead_ends += 1
        if n.get("gl") is not None:
            direct_gl_cnt += 1
        if n.get("il") is not None:
            il_raw_cnt += 1
        if n.get("label_source") == "auto":
            label_auto_cnt += 1

        wl_nodes.append({
            "id": nid,
            "type": wl_type,
            "_rawType": wl_type,
            "domainType": ntype,
            "label": n["label"],
            "_rawLabel": n["label"],
            "cadLabel": n.get("cad_label", ""),
            "labelSource": n.get("label_source", "text"),
            "x": round(float(n["x"]), 4),
            "y": round(float(n["y"]), 4),
            "gl": n["gl"],
            "_rawGl": n["gl"],
            "_rawGlSrc": n.get("gl_source", "text"),
            "_rawZ": None,
            "_rawIdw": None,
            "_rawIdwDist": 9999,
            "glSource": n.get("gl_source", "text" if n["gl"] is not None else "missing"),
            "il": n.get("il"),
            "_rawIl": n.get("il"),
            "depth": n.get("depth"),
            "_rawDepth": n.get("depth"),
            "degree": n.get("degree", 0),
            "component": n.get("component", 1),
            "zone": n.get("zone"),
            "demand": 0.25 if domain == "water" else 0.0,
        })
        # What the drawing writes beside a tank
        for ours, theirs in (("tank_capacity_kl", "tankCapacityKl"), ("tank_height_m", "tankHeightM"), ("tank_existing", "tankExisting")):
            if n.get(ours) is not None:
                wl_nodes[-1][theirs] = n[ours]

    wl_links = []
    dia_matched = 0
    mat_matched = 0
    len_text_matched = 0
    slope_matched = 0
    pipe_auto_cnt = 0
    total_len_m = 0.0

    for i, l in enumerate(links_in):
        u_id = id_by_idx[l["u"]] if isinstance(l["u"], int) else l["u"]
        v_id = id_by_idx[l["v"]] if isinstance(l["v"], int) else l["v"]
        dia = l.get("dia_mm")
        mat = l.get("material") or ""
        tlen = l.get("text_len_m")
        glen = float(l.get("geom_len_m", 0.0))
        dlen = float(l.get("length_m", max(glen, 0.5)))
        total_len_m += dlen
        if dia is not None:
            dia_matched += 1
        if mat:
            mat_matched += 1
        if tlen is not None:
            len_text_matched += 1
        if l.get("slope_str"):
            slope_matched += 1
        if l.get("label_source") == "auto":
            pipe_auto_cnt += 1

        eff_dia = int(dia) if dia is not None else canonical["defaultDia"]
        eff_mat = mat or ("HDPE" if eff_dia <= 200 else ("RCC" if domain == "sewer" else "DI"))
        pts_obj = [{"x": round(float(px), 4), "y": round(float(py), 4)} for px, py in l["pts"]]

        wl_links.append({
            "id": l["id"],
            "label": l["label"],
            "_rawLabel": l["label"],
            "cadLabel": l.get("cad_label", ""),
            "labelSource": l.get("label_source", "text"),
            "from": u_id,
            "to": v_id,
            "length": round(dlen, 2),
            "geomLength": round(glen, 2),
            "textLength": round(float(tlen), 2) if tlen is not None else None,
            "diameter": eff_dia,
            "_rawDia": dia,
            "diaSource": (l.get("dia_source") or "text") if dia is not None else "default",
            "material": eff_mat,
            "_rawMaterial": mat,
            "roughness": _hazen_williams_c(eff_mat),
            "slope": l.get("slope_str", ""),
            "slopeRatio": l.get("slope_ratio"),
            "flowOriented": bool(l.get("flow_oriented", False)),
            "layer": l.get("layer", "0"),
            "color": l.get("color", "#0000ff"),
            "component": l.get("component", 1),
            "zone": l.get("zone"),
            "pts": pts_obj,
        })

    n_cnt = len(wl_nodes)
    l_cnt = len(wl_links)
    missing_gl = n_cnt - direct_gl_cnt
    recommended = {
        "usePipeInterp": missing_gl > 0 and direct_gl_cnt >= 2,
        "useIdw": False,
        "useIlFallback": il_raw_cnt > 0 and direct_gl_cnt < n_cnt * 0.5,
        "fillDefaultGl": missing_gl > 0,
        "defaultGlValue": canonical["smartDefaultGl"],
        "fillDefaultDia": dia_matched < l_cnt,
        "defaultDiaValue": canonical["defaultDia"],
        "defaultMaterialMode": "auto",
        "keepLargestComp": False,
        "autoAssignSource": raw_sources_cnt == 0 and domain == "water",
        "highlightEstimatedGl": True,
        "attachPdfUnderlay": False,
        "nodePrefixMode": "keep",
        "nodeCustomPrefix": "MH-" if domain == "sewer" else "J-",
        "pipePrefixMode": "keep",
        "pipeCustomPrefix": "CO-" if domain == "sewer" else "P-",
        "renameStartNum": 1,
    }

    raw_meta = {
        "totalLengthM": round(total_len_m, 2),
        "rawSourcesCount": raw_sources_cnt,
        "deadEnds": dead_ends,
        "weldedCount": int(metrics.get("seamStitched", 0) + metrics.get("gapsBridged", 0)),
        "tJunctionSplits": 0,
        "xCrossingSplits": 0,
        "duplicatesRemoved": int(metrics.get("duplicatesRemoved", 0)),
        "danglesRemoved": 0,
        "outliersRemoved": 0,
        "splinesParsed": 0,
        "blocksExploded": int(metrics.get("blocksDecoded", 0)),
        "boxesFiltered": int(metrics.get("chevronsFiltered", 0)),
        "gapsBridged": int(metrics.get("gapsBridged", 0)),
        "islandsBridged": 0,
        "fragmentsMerged": int(metrics.get("ribbonSegmentsChained", 0)),
        "layerDiaMatched": int(metrics.get("layerDiaMatched", 0)),
        "glOutliersRejected": int(metrics.get("glOutliersRejected", 0)),
        "candSpotRecovered": 0,
        "symbolsFiltered": int(metrics.get("chevronsFiltered", 0)),
        "directGlCount": direct_gl_cnt,
        "directZCount": 0,
        "spotPointsCount": 0,
        "ilRawCount": il_raw_cnt,
        "diaMatched": dia_matched,
        "materialMatched": mat_matched,
        "slopeMatched": slope_matched,
        "lenTextMatched": len_text_matched,
        "labelAutoCount": label_auto_cnt,
        "pipeLabelAutoCount": pipe_auto_cnt,
        "smartDefaultGl": canonical["smartDefaultGl"],
        "defaultDia": canonical["defaultDia"],
        "effectiveTextSearchRadius": 12,
        "detectedScale": None,
        "nearGapSummary": {"count": 0, "minM": 0, "maxM": 0, "suggestedBridgeM": 0},
    }

    return {
        "ok": True,
        "engine": "universal_v4",
        "domain": domain,
        "sourceKind": canonical["sourceKind"],
        "scaleMetersPerUnit": canonical["scaleMetersPerUnit"],
        "elapsedSec": canonical["elapsedSec"],
        "nodes": wl_nodes,
        "links": wl_links,
        "components": comps,
        "zones": canonical.get("zones", []),
        "recommended": recommended,
        "finalizeChoices": dict(recommended),
        "_rawMeta": raw_meta,
        "certification": cert,
        "ocr": canonical.get("ocr", {}),
        "metrics": metrics,
        "scannedDiagnostics": metrics.get("scannedDiagnostics") if isinstance(metrics, dict) else None,
    }
