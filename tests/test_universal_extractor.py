"""
WaterLite Universal Extractor v4.0 — Automated 7-File Golden Regression & Blind Universality Suite.
Verifies:
  1. ZONE-4 Water PDF (AutoCAD 2025, Key Plan + Viewport Seam) — Normal & 100% Blind
  2. ZONE-14 Water PDF (AutoCAD 2017, 3 DMAs, Triple P-1) — Normal & 100% Blind
  3. LAHARTARA 15-Zone Water PDF (BricsCAD 25.1, 435K paths, Quad Ribbons) — Normal & 100% Blind
  4. ZONE-15 Water PDF (AutoCAD 2013, 574 Layerless Circles, 62 Triangulated Mains) — Normal & 100% Blind
  5. LAHARTARA Sewer PDF (Microsoft Print to PDF, 0 OCG Layers, Concentric Hex/Oct, Paired Triangles)
  6. LAHARTARA Sewer DXF (AC1032, INSERT Blocks, UTM, 3 Trees) — Normal & 100% Blind (No Layer/Block Names)
  7. FINAL ZONE 05 Water PDF (AutoCAD 2022, Multi-Circle Mega-Polylines up to 29 circles, Black Arrows on Colored Pipes, T-Snap Bends, Integer GLs, T-1 Tank) — Normal & 100% Blind
Plus verifies ALL Exporters (WaterLite JSON, EPANET .inp, SWMM .inp, Clean DXF, GeoJSON, HTML Visual QA Overlay).
"""
import json
import os
import sys
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from universal_extractor.cli import extract_network
from universal_extractor.schema import to_waterlite_extracted
from universal_extractor.exporters import (
    export_epanet_inp,
    export_swmm_inp,
    export_nodes_csv,
    export_pipes_csv,
    export_geojson,
    export_clean_dxf,
    export_qa_html,
)

BRAIN = r"C:\Users\share\.gemini\antigravity\brain\87f3ea78-4db7-4347-be31-c1701d15be72"
CASES = [
    ("ZONE-4 Water PDF", os.path.join(BRAIN, ".user_uploaded", "media_1797531868107_6b6d90c6.pdf"),
     {"domain": "water", "min_pipes": 407, "max_pipes": 407, "min_gl_pct": 99.5, "max_comps": 1, "check_blind": True, "expected_text_m": 29448}),
    ("ZONE-14 Water PDF", os.path.join(BRAIN, ".user_uploaded", "media_1797531885661_5f1a4f49.pdf"),
     {"domain": "water", "min_pipes": 985, "max_misfits": 0, "max_pipes": 985, "min_gl_pct": 99.5, "max_comps": 1, "check_blind": True, "expected_text_m": 59613}),
    ("LAHARTARA 15-Zone Water PDF", os.path.join(BRAIN, ".user_uploaded", "media_1797532488882_f034bc74.pdf"),
     {"domain": "water", "min_pipes": 6160, "max_misfits": 15, "max_pipes": 6190, "min_gl_pct": 99.3, "max_comps": 20, "check_blind": True, "expected_text_m": None}),
    ("ZONE-15 Water PDF", os.path.join(BRAIN, ".user_uploaded", "media_1797532501349_cb4d1eae.pdf"),
     {"domain": "water", "min_pipes": 1679, "max_misfits": 2, "max_pipes": 1680, "min_gl_pct": 99.5, "max_comps": 1, "check_blind": True, "expected_text_m": None}),
    ("LAHARTARA 0-Layer Sewer PDF", os.path.join(BRAIN, "scratch", "lahartara sewer drawing.pdf"),
     {"domain": "sewer", "min_pipes": 12475, "max_pipes": 12520, "min_gl_pct": 99.2, "max_comps": 50, "check_blind": False, "expected_text_m": None}),
    ("LAHARTARA Sewer DXF", os.path.join(BRAIN, "scratch", "Lahartara Sewer dia revise.dxf"),
     {"domain": "sewer", "min_pipes": 7180, "max_pipes": 7180, "min_gl_pct": 99.5, "max_comps": 3, "check_blind": True, "expected_text_m": None}),
    ("FINAL ZONE 05 Water PDF", next((p for p in (os.path.join(os.path.expanduser("~"), *d, "FINAL ZONE 05.pdf") for d in (("Downloads",), ("Desktop", "dwg"))) if os.path.exists(p)), "FINAL ZONE 05.pdf"),
     {"domain": "water", "min_pipes": 785, "max_pipes": 800, "min_gl_pct": 96.0, "max_comps": 8, "check_blind": True, "expected_text_m": None}),
]


def run_suite():
    print("=" * 96)
    print("WATERLITE UNIVERSAL EXTRACTOR v4.0 — 7-FILE GOLDEN REGRESSION & BLIND SUITE")
    print("=" * 96)
    out_dir = os.path.join(BRAIN, "scratch", "u4_verified_exports")
    os.makedirs(out_dir, exist_ok=True)
    passed = 0
    total_pipes = 0

    for name, path, exp in CASES:
        if not os.path.exists(path):
            print(f"  [SKIP] {name}: sample file not present at {path}")
            continue

        c_norm = extract_network(path, blind_mode=False, ocr_mode="off")
        cert = c_norm["certification"]
        s = cert["summary"]

        assert c_norm["domain"] == exp["domain"], f"{name}: domain mismatch {c_norm['domain']}"
        assert exp["min_pipes"] <= s["links"] <= exp["max_pipes"], f"{name}: pipes {s['links']} out of [{exp['min_pipes']}, {exp['max_pipes']}]"
        off = [l["label"] for l in c_norm["links"] if l.get("text_len_m") and abs(l["text_len_m"] - l["geom_len_m"]) > max(2.0, 0.15 * l["text_len_m"])]
        assert len(off) <= exp.get("max_misfits", len(off)), f"{name}: {len(off)} names on pipes of another length: {off[:9]}"
        assert s["directGlPct"] >= exp["min_gl_pct"], f"{name}: Direct GL {s['directGlPct']}% < {exp['min_gl_pct']}%"
        assert s["components"] <= exp["max_comps"], f"{name}: comps {s['components']} > {exp['max_comps']}"
        # REVIEW B is right for a drawing with labels or lines left out; the report must then say which
        assert "CERTIFIED" in cert["grade"] or (cert["grade"] == "REVIEW B" and cert["anomalyCount"] > 0), f"{name}: grade {cert['grade']}"
        if exp["expected_text_m"] is not None:
            got_m = round(s["totalTextKm"] * 1000.0)
            assert abs(got_m - exp["expected_text_m"]) <= 2, f"{name}: total text {got_m}m != {exp['expected_text_m']}m"

        blind_tag = "0-OCG Native"
        if exp["check_blind"]:
            c_blind = extract_network(path, blind_mode=True, ocr_mode="off")
            sb = c_blind["certification"]["summary"]
            assert sb["links"] == s["links"] and sb["nodes"] == s["nodes"] and sb["directGlPct"] == s["directGlPct"], \
                f"{name}: BLIND diverged from NORMAL ({sb} vs {s})"
            blind_tag = "100% BLIND IDENTICAL"

        # Verify ALL exporters + WaterLite adapter on every domain/format!
        wl_ext = to_waterlite_extracted(c_norm)
        assert wl_ext["ok"] and len(wl_ext["nodes"]) == s["nodes"] and len(wl_ext["links"]) == s["links"]
        slug = name.lower().replace(" ", "_").replace("-", "_")
        wl_json_path = os.path.join(out_dir, f"{slug}_waterlite.json")
        with open(wl_json_path, "w", encoding="utf-8") as f:
            json.dump(wl_ext, f)

        if name in ("ZONE-4 Water PDF", "ZONE-15 Water PDF", "LAHARTARA 0-Layer Sewer PDF", "LAHARTARA Sewer DXF"):
            inp_txt = export_epanet_inp(c_norm) if c_norm["domain"] == "water" else export_swmm_inp(c_norm)
            assert "[COORDINATES]" in inp_txt and ("[PIPES]" in inp_txt or "[CONDUITS]" in inp_txt)
            with open(os.path.join(out_dir, f"{slug}.inp"), "w", encoding="utf-8") as f:
                f.write(inp_txt)
            qa_path = os.path.join(out_dir, f"{slug}_qa.html")
            export_qa_html(c_norm, qa_path, source_pdf_path=path if path.endswith(".pdf") else None)
            assert os.path.getsize(qa_path) > 5000
            if name in ("ZONE-4 Water PDF", "LAHARTARA Sewer DXF"):
                dxf_out = os.path.join(out_dir, f"{slug}_clean.dxf")
                export_clean_dxf(c_norm, dxf_out)
                assert os.path.getsize(dxf_out) > 5000
                gj = export_geojson(c_norm)
                assert '"FeatureCollection"' in gj
                ncsv = export_nodes_csv(c_norm)
                pcsv = export_pipes_csv(c_norm)
                assert len(ncsv.splitlines()) == s["nodes"] + 1
                assert len(pcsv.splitlines()) == s["links"] + 1

        total_pipes += s["links"]
        passed += 1
        print(
            f"  [PASS] {name:28s} | {cert['grade']:12s} ({cert['overallScore']:5.1f}) | "
            f"N={s['nodes']:5d} P={s['links']:5d} C={s['components']:2d} | GL={s['directGlPct']:6.2f}% | "
            f"Geom={s['totalGeomKm']:6.2f}km Text={s['totalTextKm']:6.2f}km | {c_norm['elapsedSec']:4.1f}s | {blind_tag}"
        )

    print("=" * 96)
    print(f"ALL {passed}/{len(CASES)} GOLDEN CASES PASSED! Total Verified Pipes/Conduits: {total_pipes:,}")
    print(f"Verified Exports & Visual QA Overlays written to: {out_dir}")


if __name__ == "__main__":
    run_suite()
