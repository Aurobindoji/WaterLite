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

import pymupdf

from .pdf_extractor import extract_pdf_network, fullest_page
from .dxf_extractor import extract_dxf_network
from .scanned_extractor import extract_scanned_pdf_network
from .vision_ai import inspect_vision_pack, recover_missing_elements_with_vlm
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
    scan_mode="auto",
    vision_pack_dir=None,
    use_vision_ai=False,
):
    """
    Unified entry point for Vector PDF, Scanned Raster PDF, and DXF -> Certified Canonical v4 Network.
    A PDF often begins with a cover or an index: when its first page holds no network, the page with the most linework is read.
    """
    ext = os.path.splitext(input_path)[1].lower()

    def read_page(page_index):
        try:
            return extract_pdf_network(
                input_path,
                page_index=page_index,
                blind_layerless=blind_mode,
                ocr_mode=ocr_mode,
                domain_override=domain_override,
            )
        except ValueError as err:
            if "[SCANNED_RASTER_PDF]" in str(err) and scan_mode != "off":
                return extract_scanned_pdf_network(
                    input_path,
                    page_index=page_index,
                    domain_override=domain_override,
                    vision_pack_dir=vision_pack_dir,
                    use_vision_ai=use_vision_ai,
                    ocr_mode=ocr_mode,
                )
            raise

    if ext == ".pdf":
        try:
            canonical = read_page(page_index)
        except ValueError:
            with pymupdf.open(input_path) as doc:
                other = fullest_page(doc) if page_index == 0 and len(doc) > 1 else 0
            if other == 0:
                raise
            canonical = read_page(other)
        with pymupdf.open(input_path) as doc:
            canonical["metrics"]["fileRepaired"] = bool(doc.is_repaired)  # cut short or damaged: parts of the drawing may be gone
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


def cmd_status(verify_ocr=False, vision_pack_dir=None):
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
    vp = inspect_vision_pack(vision_pack_dir)
    payload = {
        "ok": all(mods[m] is not None for m in ("pymupdf", "numpy", "scipy", "ezdxf")),
        "engine": "WaterLite Universal Extractor v4.6",
        "frozen": bool(getattr(sys, "frozen", False)),
        "python": sys.version.split()[0],
        "modules": mods,
        "ocr": ocr,
        "visionPack": {
            "installed": vp["installed"],
            "ocrServerReady": vp["ocrServerReady"],
            "vlmReady": vp["vlmReady"],
            "activeModel": vp.get("activeModel"),
            "activeModelLabel": vp.get("activeModelLabel"),
            "installedModels": vp.get("installedModels", []),
            "totalMb": vp["totalMb"],
            "dir": vp["dir"],
        },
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
        scan_mode=getattr(args, "scan_mode", "auto"),
        vision_pack_dir=getattr(args, "vision_pack_dir", None),
        use_vision_ai=bool(getattr(args, "use_vision_ai", False)),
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

    if getattr(args, "pip_image", None) and args.input.lower().endswith(".pdf"):
        try:
            import pymupdf
            doc = pymupdf.open(args.input)
            pidx = args.page if 0 <= args.page < len(doc) else 0
            page = doc[pidx]
            long_side = max(page.rect.width, page.rect.height, 1.0)
            zoom = min(5600.0 / long_side, 4.0)
            pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
            with open(args.pip_image, "wb") as f:
                f.write(pix.tobytes("jpeg", jpg_quality=88))
            doc.close()
            out_files["pipImage"] = args.pip_image
        except Exception:
            pass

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


def cmd_render_tile(args):
    """Render an ultra-sharp clipped region of an upright PDF page for deep-zoom PiP inspection."""
    import base64
    import pymupdf

    doc = pymupdf.open(args.input)
    try:
        if doc.is_encrypted or len(doc) == 0:
            print(json.dumps({"ok": False, "error": "PDF is encrypted or has 0 pages"}))
            return 1
        pidx = args.page if 0 <= args.page < len(doc) else 0
        page = doc[pidx]
        rect = page.rect
        parts = [float(v) for v in args.clip.split(",")]
        if len(parts) != 4 or not all(v == v for v in parts):
            print(json.dumps({"ok": False, "error": "clip must be 4 finite floats x0,y0,x1,y1"}))
            return 1
        x0 = max(float(rect.x0), min(float(rect.x1), parts[0]))
        y0 = max(float(rect.y0), min(float(rect.y1), parts[1]))
        x1 = max(float(rect.x0), min(float(rect.x1), parts[2]))
        y1 = max(float(rect.y0), min(float(rect.y1), parts[3]))
        if (x1 - x0) < 0.2 or (y1 - y0) < 0.2:
            print(json.dumps({"ok": False, "error": "clip region too small"}))
            return 1

        clip = pymupdf.Rect(x0, y0, x1, y1)
        out_w = max(64, min(1800, int(args.width)))
        out_h = max(64, min(1400, int(args.height)))
        scale = min(out_w / clip.width, out_h / clip.height, 24.0)
        pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), clip=clip, alpha=False)
        jpg = pix.tobytes("jpeg", jpg_quality=90)
        print(json.dumps({
            "ok": True,
            "clip": [round(x0, 3), round(y0, 3), round(x1, 3), round(y1, 3)],
            "width": pix.width,
            "height": pix.height,
            "dataUrl": "data:image/jpeg;base64," + base64.b64encode(jpg).decode("ascii"),
        }))
        return 0
    finally:
        doc.close()


def cmd_extract_zip(args):
    """Safely extract runtime .exe/.dll binaries from a downloaded llama.cpp ZIP with Zip-Bomb/Slip/ADS/Symlink guards."""
    import stat
    import zipfile

    MAX_FILES = 120
    MAX_ENTRY_BYTES = 120 * 1024 * 1024
    MAX_TOTAL_BYTES = 300 * 1024 * 1024

    src = os.path.abspath(args.zip_path)
    dst = os.path.realpath(os.path.abspath(args.dest_dir))
    os.makedirs(dst, exist_ok=True)
    extracted = []
    seen_names = set()
    total_written = 0

    with zipfile.ZipFile(src, "r") as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            # Reject ZIP symlink entries (POSIX mode 0o120000)
            if stat.S_ISLNK((info.external_attr >> 16) & 0o170000):
                raise ValueError(f"Refusing symlink entry in archive: {info.filename}")
            if ".." in info.filename or "\x00" in info.filename:
                raise ValueError(f"Unsafe archive entry path: {info.filename}")
            norm_name = info.filename.replace("\\", "/")
            base = os.path.basename(norm_name)
            # Reject Windows ADS (':'), hidden/control chars, or unsafe names
            if not base or ":" in base or any(ord(ch) < 32 for ch in base):
                raise ValueError(f"Unsafe archive filename: {info.filename}")
            low = base.lower()
            if not (low.endswith(".exe") or low.endswith(".dll")):
                continue
            if low in seen_names:
                raise ValueError(f"Duplicate binary basename in archive: {base}")
            if len(extracted) >= MAX_FILES:
                raise ValueError("Archive exceeds maximum binary file count limit")
            if info.file_size > MAX_ENTRY_BYTES:
                raise ValueError(f"Archive entry exceeds 120 MB safety limit: {base}")

            target = os.path.join(dst, base)
            if os.path.islink(target):
                raise ValueError(f"Refusing overwrite of symlink target: {base}")
            real_target = os.path.realpath(target)
            if os.path.commonpath([dst, real_target]) != dst:
                raise ValueError(f"Target path escapes destination directory: {base}")

            entry_written = 0
            with zf.open(info, "r") as rf, open(target, "wb") as wf:
                while True:
                    chunk = rf.read(65536)
                    if not chunk:
                        break
                    entry_written += len(chunk)
                    total_written += len(chunk)
                    if entry_written > MAX_ENTRY_BYTES or total_written > MAX_TOTAL_BYTES:
                        raise ValueError("Archive decompression exceeded safety byte cap (possible zip bomb)")
                    wf.write(chunk)
            seen_names.add(low)
            extracted.append(base)
    print(json.dumps({"ok": True, "count": len(extracted), "files": extracted}))
    return 0


def cmd_recover_missing(args):
    """Run local Qwen2.5-VL-3B on targeted high-DPI crops of missing GL nodes & missing Dia pipes."""
    with open(args.waterlite_json, "r", encoding="utf-8") as f:
        wl_ext = json.load(f)

    def _emit_progress(p):
        print(json.dumps(p), flush=True)

    res = recover_missing_elements_with_vlm(
        pdf_path=args.input,
        wl_ext=wl_ext,
        page_index=args.page,
        vision_pack_dir=getattr(args, "vision_pack_dir", None),
        max_items=getattr(args, "max_items", 60),
        cancel_flag_path=getattr(args, "cancel_flag", None),
        progress_cb=_emit_progress,
    )
    if res.get("ok"):
        out_path = args.out_json or args.waterlite_json
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(wl_ext, f, separators=(",", ":"))
        res["waterliteJson"] = out_path
    print(json.dumps(res), flush=True)
    return 0 if res.get("ok") else 1


def cmd_dpr(args):
    """The full water DPR of a project, or (--rates) its rate list, as an Excel file."""
    from water_dpr import rate_list, write
    try:
        with open(args.project, encoding="utf-8") as fh:
            job = json.load(fh)
        if args.rates:
            res = rate_list.export(job["rows"], job.get("own"), args.out, job.get("project"))
        else:
            res = write(job, args.out, args.previous)
        print(json.dumps(dict(res, ok=True)), flush=True)
        return 0
    except Exception as e:
        print(json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}"}), flush=True)
        return 1


def main(argv=None):
    parser = argparse.ArgumentParser(prog="universal_extractor", description="WaterLite Universal v4 Hydraulic Network Extractor")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_st = sub.add_parser("status", help="Check Python engine, RapidOCR & optional Vision Pack status")
    p_st.add_argument("--verify-ocr", action="store_true", dest="verify_ocr", help="Instantiate RapidOCR ONNX models to verify offline bundle")
    p_st.add_argument("--vision-pack-dir", dest="vision_pack_dir", help="Optional Heavy Vision AI Pack folder")

    p_ext = sub.add_parser("extract", help="Extract & certify network from Vector PDF, Scanned PDF or DXF")
    p_ext.add_argument("input", help="Path to input .pdf or .dxf file")
    p_ext.add_argument("--page", type=int, default=0, help="PDF page index (0-based)")
    p_ext.add_argument("--domain", choices=["auto", "water", "sewer"], default="auto")
    p_ext.add_argument("--ocr", choices=["auto", "on", "off"], default="auto")
    p_ext.add_argument("--scan-mode", dest="scan_mode", choices=["auto", "off"], default="auto", help="Enable built-in scanned raster PDF tracer when 0 CAD vectors exist")
    p_ext.add_argument("--vision-pack-dir", dest="vision_pack_dir", help="Optional Heavy Vision AI Pack folder")
    p_ext.add_argument("--use-vision-ai", action="store_true", dest="use_vision_ai", help="Run optional local Qwen2.5-VL-3B Vision AI on scanned drawings")
    p_ext.add_argument("--blind", action="store_true", help="100%% blind layerless/block-name-blind test mode")
    p_ext.add_argument("--out-json", dest="out_json", help="Write full canonical JSON")
    p_ext.add_argument("--waterlite-json", dest="waterlite_json", help="Write WaterLite Studio extracted JSON")
    p_ext.add_argument("--epanet", help="Write EPANET 2.2 .inp")
    p_ext.add_argument("--swmm", help="Write EPA SWMM 5 .inp")
    p_ext.add_argument("--nodes-csv", dest="nodes_csv", help="Write Nodes CSV")
    p_ext.add_argument("--pipes-csv", dest="pipes_csv", help="Write Pipes CSV")
    p_ext.add_argument("--geojson", help="Write GeoJSON")
    p_ext.add_argument("--clean-dxf", dest="clean_dxf", help="Write Clean Layered DXF")
    p_ext.add_argument("--qa-html", dest="qa_html", help="Write Interactive HTML5 Visual QA Overlay")
    p_ext.add_argument("--pip-image", dest="pip_image", help="Write high-res upright full-page JPEG for Live PiP window")

    p_tile = sub.add_parser("render-tile", help="Render high-DPI clipped PDF tile for deep-zoom Live PiP")
    p_tile.add_argument("input", help="Path to PDF file")
    p_tile.add_argument("--page", type=int, default=0, help="PDF page index (0-based)")
    p_tile.add_argument("--clip", required=True, help="Upright PDF clip rect x0,y0,x1,y1 in pt")
    p_tile.add_argument("--width", type=int, default=960, help="Target max width in px")
    p_tile.add_argument("--height", type=int, default=700, help="Target max height in px")

    p_zip = sub.add_parser("extract-zip", help="Extract llama.cpp runtime binaries safely into Vision Pack folder")
    p_zip.add_argument("zip_path", help="Path to downloaded .zip archive")
    p_zip.add_argument("dest_dir", help="Destination folder for .exe/.dll files")

    p_rec = sub.add_parser("recover-missing", help="Use local Qwen2.5-VL-3B to recover missing GL nodes & missing Dia pipes from targeted PDF crops")
    p_rec.add_argument("input", help="Path to source PDF file")
    p_rec.add_argument("--waterlite-json", dest="waterlite_json", required=True, help="Input WaterLite extracted JSON")
    p_rec.add_argument("--out-json", dest="out_json", help="Output updated WaterLite JSON (defaults to overwrite input)")
    p_rec.add_argument("--page", type=int, default=0, help="PDF page index (0-based)")
    p_rec.add_argument("--vision-pack-dir", dest="vision_pack_dir", help="Heavy Vision AI Pack directory")
    p_rec.add_argument("--max-items", dest="max_items", type=int, default=60, help="Maximum unchecked missing elements to inspect per batch (default 60)")
    p_rec.add_argument("--cancel-flag", dest="cancel_flag", help="Optional sentinel file path for graceful cancellation")

    p_dpr = sub.add_parser("dpr", help="Write the full water DPR workbook of a WaterLite project")
    p_dpr.add_argument("project", help="The project (.json of dpr_full.js)")
    p_dpr.add_argument("out", help="The workbook to write (.xlsx)")
    p_dpr.add_argument("--previous", help="An earlier DPR of the project: the names typed in it are kept")
    p_dpr.add_argument("--rates", action="store_true", help="Write the rate list instead")

    args = parser.parse_args(argv)
    if args.cmd == "dpr":
        return cmd_dpr(args)
    if args.cmd == "status":
        return cmd_status(verify_ocr=getattr(args, "verify_ocr", False), vision_pack_dir=getattr(args, "vision_pack_dir", None))
    if args.cmd == "extract":
        return cmd_extract(args)
    if args.cmd == "render-tile":
        return cmd_render_tile(args)
    if args.cmd == "extract-zip":
        return cmd_extract_zip(args)
    if args.cmd == "recover-missing":
        return cmd_recover_missing(args)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
