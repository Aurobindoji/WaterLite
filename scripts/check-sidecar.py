"""
Does the packed reader (universal_extractor.exe) read drawings exactly as its source does? Parts of its libraries that no
drawing needs are left out of the pack, so every kind of drawing is read by both and compared: a vector PDF, the same sheet
as a scan (tracing and OCR), a DXF, and the picture for the live window.
Usage: python scripts/check-sidecar.py <path of universal_extractor.exe>
"""
import base64
import io
import json
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [ROOT, os.path.join(ROOT, "tests")]

import pymupdf  # noqa: E402
from PIL import Image  # noqa: E402

import test_universal_adversarial as samples  # noqa: E402
from universal_extractor.cli import extract_network  # noqa: E402


def facts(net):
    """What a network says, without the time it took."""
    lab = [n["label"] for n in net["nodes"]]
    nodes = sorted((str(n["label"]), n["type"], n.get("gl"), round(n["x"], 2), round(n["y"], 2)) for n in net["nodes"])
    links = sorted((str(l["label"]), str(lab[l["u"]]), str(lab[l["v"]]), l.get("dia_mm"), round(l["length_m"], 2)) for l in net["links"])
    return json.loads(json.dumps([nodes, links, net["certification"]["grade"]]))


def cells(path):
    import openpyxl
    return {(s.title, c.coordinate): c.value for s in openpyxl.load_workbook(path) for row in s.iter_rows() for c in row if c.value is not None}


def run(exe, *args):
    clean = {k: v for k, v in os.environ.items() if k not in ("PYTHONPATH", "PYTHONHOME")}
    done = subprocess.run([exe, *args], capture_output=True, env=clean, timeout=600)
    if done.returncode != 0:
        raise SystemExit(f"The packed reader failed on {args}: {done.stdout[-600:]!r} {done.stderr[-600:]!r}")
    return done.stdout.decode("utf-8", "replace")


def main(exe):
    with tempfile.TemporaryDirectory() as tmp:
        vector, scan, dxf = (os.path.join(tmp, n) for n in ("plan.pdf", "scan.pdf", "plan.dxf"))
        samples._grid_pdf(vector)
        samples._street_dxf(dxf)
        with pymupdf.open(vector) as doc:
            pix = doc[0].get_pixmap(dpi=250)
        picture = io.BytesIO()
        Image.frombytes("RGB", (pix.width, pix.height), pix.samples).save(picture, "JPEG", quality=85)
        with pymupdf.open() as doc:
            page = doc.new_page(width=1000, height=700)
            page.insert_image(page.rect, stream=picture.getvalue())
            doc.save(scan)

        for name, path in (("vector PDF", vector), ("scanned PDF", scan), ("DXF", dxf)):
            out = os.path.join(tmp, "out.json")
            run(exe, "extract", path, "--out-json", out, "--pip-image" if path.endswith(".pdf") else "--geojson", os.path.join(tmp, "extra"))
            with open(out, encoding="utf-8") as f:
                packed = facts(json.load(f))
            source = facts(extract_network(path))
            if packed != source:
                raise SystemExit(f"{name}: the packed reader differs from its source: {len(packed[0])}/{len(source[0])} nodes, {len(packed[1])}/{len(source[1])} pipes")
            print(f"  same as the source: {name}, {len(packed[0])} nodes, {len(packed[1])} pipes, {packed[2]}")

        tile = json.loads(run(exe, "render-tile", vector, "--clip", "60,280,260,420"))
        if not tile.get("ok") or not base64.b64decode(tile["dataUrl"].split(",", 1)[1]).startswith(b"\xff\xd8"):
            raise SystemExit("The packed reader cannot draw the picture of the live window")
        print("  the picture of the live window is drawn")

        # The rate list goes through the whole DPR first, so one file shows that both can be written
        job, packed, source = (os.path.join(tmp, n) for n in ("job.json", "packed.xlsx", "source.xlsx"))
        with open(job, "w", encoding="utf-8") as f:
            subprocess.run(["node", os.path.join(ROOT, "scripts", "sample-dpr-job.js")], check=True, stdout=f, cwd=ROOT)
        for flags in ([], ["--rates"]):
            run(exe, "dpr", job, packed, *flags)
            subprocess.run([sys.executable, "-m", "universal_extractor.cli", "dpr", job, source, *flags], check=True, cwd=ROOT, stdout=subprocess.DEVNULL)
            a, b = (cells(p) for p in (packed, source))
            if a != b:
                raise SystemExit(f"The packed DPR writer differs from its source ({flags or 'DPR'})")
            print(f"  same as the source: {'rate list' if flags else 'department DPR'}, {len(a)} filled cells")


if __name__ == "__main__":
    main(os.path.abspath(sys.argv[1]))
