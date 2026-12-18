"""
CLI & Tauri Sidecar Interface for WaterLite Universal Network Extractor v4.0.
Usage:
  python -m universal_extractor.cli status
  python -m universal_extractor.cli extract <file.pdf|dxf> --waterlite-json <wl.json> [--qa-html <qa.html>] ...
"""
import argparse
import json
import os
import sys

from .pdf_extractor import extract_pdf_network
from .dxf_extractor import extract_dxf_network
from .certifier import certify_network
from .schema import to_waterlite_extracted
from .ocr_fallback import check_ocr_status
from .exporters import (
    export_epanet_inp,
    export_swmm_inp,
    export_nodes_csv,
    export_pipes_csv,
    export_geojson,
    export_clean_dxf,
    export_qa_html,
)


def extract_network(
    input_path,
    page_index=0,
    blind_mode=False,
    ocr_mode="auto",
    domain_override=None,
):
    """Unified entry point for both PDF and DXF -> Certified Canonical v4 Network."""
    ext = os.path.splitext(input_path)[1].lower()
    if ext == ".pdf":
        canonical = extract_pdf_network(
            input_path,
            page_index=page_index,
            blind_layerless=blind_mode,
            ocr_mode=ocr_mode,
            domain_override=domain_override,
        )
    elif ext == ".dxf":
        canonical = extract_dxf_network(
            input_path,
            blind_mode=blind_mode,
            domain_override=domain_override,
        )
    else:
        raise ValueError(f"Unsupported file format '{ext}'. Supported: .pdf, .dxf")

    certify_network(canonical)
    return canonical


def cmd_status(verify_ocr=False):
    mods = {}
    for m in ("pymupdf", "numpy", "scipy", "ezdxf", "PIL"):
        try:
            mod = __import__(m)
            mods[m] = getattr(mod, "__version__", "ok")
        except Exception:
            mods[m] = None
    ocr = dict(check_ocr_status())
    if verify_ocr and ocr.get("available"):
        try:
            from .ocr_fallback import _get_engine
            eng = _get_engine()
            ocr["initialized"] = eng is not None
        except Exception as e:
            ocr["initialized"] = False
            ocr["initError"] = str(e)
    payload = {
        "ok": all(mods[m] is not None for m in ("pymupdf", "numpy", "scipy", "ezdxf")),
        "engine": "WaterLite Universal Extractor v4.0",
        "frozen": bool(getattr(sys, "frozen", False)),
        "python": sys.version.split()[0],
        "modules": mods,
        "ocr": ocr,
    }
    print(json.dumps(payload))
    return 0


def cmd_extract(args):
    canonical = extract_network(
        args.input,
        page_index=args.page,
        blind_mode=args.blind,
        ocr_mode=args.ocr,
        domain_override=args.domain if args.domain != "auto" else None,
    )

    out_files = {}
    if args.out_json:
        with open(args.out_json, "w", encoding="utf-8") as f:
            json.dump(canonical, f, separators=(",", ":"))
        out_files["canonicalJson"] = args.out_json

    if args.waterlite_json:
        wl_ext = to_waterlite_extracted(canonical)
        with open(args.waterlite_json, "w", encoding="utf-8") as f:
            json.dump(wl_ext, f, separators=(",", ":"))
        out_files["waterliteJson"] = args.waterlite_json

    if args.epanet:
        with open(args.epanet, "w", encoding="utf-8") as f:
            f.write(export_epanet_inp(canonical))
        out_files["epanetInp"] = args.epanet

    if args.swmm:
        with open(args.swmm, "w", encoding="utf-8") as f:
            f.write(export_swmm_inp(canonical))
        out_files["swmmInp"] = args.swmm

    if args.nodes_csv:
        with open(args.nodes_csv, "w", encoding="utf-8") as f:
            f.write(export_nodes_csv(canonical))
        out_files["nodesCsv"] = args.nodes_csv

    if args.pipes_csv:
        with open(args.pipes_csv, "w", encoding="utf-8") as f:
            f.write(export_pipes_csv(canonical))
        out_files["pipesCsv"] = args.pipes_csv

    if args.geojson:
        with open(args.geojson, "w", encoding="utf-8") as f:
            f.write(export_geojson(canonical))
        out_files["geojson"] = args.geojson

    if args.clean_dxf:
        export_clean_dxf(canonical, args.clean_dxf)
        out_files["cleanDxf"] = args.clean_dxf

    if args.qa_html:
        src_pdf = args.input if args.input.lower().endswith(".pdf") else None
        export_qa_html(canonical, args.qa_html, source_pdf_path=src_pdf)
        out_files["qaHtml"] = args.qa_html

    summary = {
        "ok": True,
        "engine": canonical["engine"],
        "domain": canonical["domain"],
        "sourceKind": canonical["sourceKind"],
        "elapsedSec": canonical["elapsedSec"],
        "certification": {
            "grade": canonical["certification"]["grade"],
            "overallScore": canonical["certification"]["overallScore"],
            "summary": canonical["certification"]["summary"],
            "gates": canonical["certification"]["gates"],
            "anomalyCount": canonical["certification"]["anomalyCount"],
        },
        "ocr": canonical["ocr"],
        "outputs": out_files,
    }
    print(json.dumps(summary))
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(prog="universal_extractor", description="WaterLite Universal v4 Hydraulic Network Extractor")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_st = sub.add_parser("status", help="Check Python engine & RapidOCR status")
    p_st.add_argument("--verify-ocr", action="store_true", dest="verify_ocr", help="Instantiate RapidOCR ONNX models to verify offline bundle")

    p_ext = sub.add_parser("extract", help="Extract & certify network from PDF or DXF")
    p_ext.add_argument("input", help="Path to input .pdf or .dxf file")
    p_ext.add_argument("--page", type=int, default=0, help="PDF page index (0-based)")
    p_ext.add_argument("--domain", choices=["auto", "water", "sewer"], default="auto")
    p_ext.add_argument("--ocr", choices=["auto", "on", "off"], default="auto")
    p_ext.add_argument("--blind", action="store_true", help="100% blind layerless/block-name-blind test mode")
    p_ext.add_argument("--out-json", dest="out_json", help="Write full canonical JSON")
    p_ext.add_argument("--waterlite-json", dest="waterlite_json", help="Write WaterLite Studio extracted JSON")
    p_ext.add_argument("--epanet", help="Write EPANET 2.2 .inp")
    p_ext.add_argument("--swmm", help="Write EPA SWMM 5 .inp")
    p_ext.add_argument("--nodes-csv", dest="nodes_csv", help="Write Nodes CSV")
    p_ext.add_argument("--pipes-csv", dest="pipes_csv", help="Write Pipes CSV")
    p_ext.add_argument("--geojson", help="Write GeoJSON")
    p_ext.add_argument("--clean-dxf", dest="clean_dxf", help="Write Clean Layered DXF")
    p_ext.add_argument("--qa-html", dest="qa_html", help="Write Interactive HTML5 Visual QA Overlay")

    args = parser.parse_args(argv)
    if args.cmd == "status":
        return cmd_status(verify_ocr=getattr(args, "verify_ocr", False))
    if args.cmd == "extract":
        return cmd_extract(args)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
