"""Faults met in real drawings: a wrong unit in the header, filled circles, hidden layers, plain levels, IL without GL."""
import os
import sys
import tempfile

import ezdxf
import pymupdf

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
from universal_extractor.dxf_extractor import extract_dxf_network

N = 14


def read(fill, units=0):
    d = ezdxf.new()
    d.header["$INSUNITS"] = units
    b = d.blocks.new("DOT")
    b.add_circle((0, 0), 0.5)
    b.add_hatch().paths.add_polyline_path([(-.3, 0), (0, .3), (.3, 0)])
    m = d.modelspace()

    def text(s, x, y, layer):
        m.add_text(s, height=1.0, dxfattribs={"layer": layer, "insert": (x, y)})

    fill(d, m, text)
    path = os.path.join(tempfile.mkdtemp(), "t.dxf")
    d.saveas(path)
    return extract_dxf_network(path)


def water(old_pipes=False, network_hidden=False):
    def fill(d, m, text):
        for i in range(N):
            m.add_blockref("DOT", (40 * i, 0), dxfattribs={"layer": "NODE"})
            text(f"J-{i + 1}", 40 * i + 1, 2, "NODE")
            text(f"EL-{78 + i / 10:.2f} m", 40 * i + 1, 3.5, "NODE")
            if i:
                m.add_lwpolyline([(40 * i - 40, 0), (40 * i, 0)], dxfattribs={"layer": "PIPE"})
                for k, s in enumerate((f"P-{i}", "L-40m", "110HD")):
                    text(s, 40 * i - 22, 1 + 1.5 * k, "PIPE")
                if old_pipes:
                    m.add_lwpolyline([(40 * i - 40, 0), (40 * i - 20, 15), (40 * i, 0)], dxfattribs={"layer": "OLD"})
        if old_pipes:
            d.layers.add("OLD").freeze()
        if network_hidden:
            d.layers.add("PIPE").freeze()
            d.layers.add("NODE").freeze()
            m.add_lwpolyline([(0, 50), (500, 50)], dxfattribs={"layer": "ROAD"})
    return fill


def sewer(levels):
    def fill(d, m, text):
        for i in range(N):
            m.add_blockref("DOT", (30.5 * i, 0), dxfattribs={"layer": "MH"})
            text(f"MH-{i + 1}", 30.5 * i + 1, 2, "MH")
            text(f"{85 - i / 10:.2f} m" if levels else f"IL-{80 - i / 10:.2f} m", 30.5 * i + 1, 3.5, "MH")
            if i:
                m.add_lwpolyline([(30.5 * i - 30.5, 0), (30.5 * i, 0)], dxfattribs={"layer": "SEWER"})
                # with IL only, some lengths stand close to a manhole
                x = 30.5 * i - (4 if not levels and i % 5 == 0 else 17)
                for k, s in enumerate((f"P-{i}", "30.50 m", "200.0 mm", "250 1/S")):
                    text(s, x, -1.5 - 1.5 * k, "SEWER")
        if levels:
            text("GL-71.50", 2, 6, "NOTE")  # one stray "GL" text
    return fill


def count(c, part, key):
    return sum(x.get(key) is not None for x in c[part])


for units in (1, 2, 4, 6):
    c = read(water(), units)
    assert (len(c["nodes"]), len(c["links"])) == (N, N - 1), units
    assert count(c, "nodes", "gl") == N and all(l["dia_mm"] == 110 and abs(l["geom_len_m"] - 40) < 0.5 for l in c["links"]), units
assert len(read(water(old_pipes=True))["links"]) == N - 1, "pipes of a frozen layer were read"
assert len(read(water(network_hidden=True))["links"]) == N - 1, "a network on frozen layers was lost"
c = read(sewer(levels=True))
assert count(c, "nodes", "gl") >= N - 1 and all(n["gl"] > 80 for n in c["nodes"] if n["gl"]), "plain levels lost beside a stray GL"
c = read(sewer(levels=False))
assert count(c, "nodes", "il") == N and count(c, "nodes", "gl") == 0, "a pipe length was read as ground level"

# A pipe named by a leader line; a nameless line drawn along two named pipes to the junction beside theirs
from universal_extractor.pdf_extractor import _pipes_by_leader, _without_doubles


def pipe(u, v, *pts, label=""):
    return {"u": u, "v": v, "_pdf_pts": list(pts), "len_pt": sum(((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** .5 for a, b in zip(pts, pts[1:])),
            "label": label, "dia_mm": 110 if label else None, "text_len_m": None}


short, long_ = pipe(0, 1, (0, 0), (6, 0)), pipe(1, 2, (6, 0), (100, 0))
name = {"label": "P-65", "len": 6.0, "x": 20.0, "y": 32.0}
leader = {"pts": [(5.5, 0.2), (17, 28), (19, 28)], "len": 32.0}
assert _pipes_by_leader([short, long_], [name], [leader], 1.0, 4.0) == {0: 0}
assert _pipes_by_leader([short, long_], [dict(name, len=50.0)], [leader], 1.0, 4.0) == {}, "a length that fits no pipe there"
assert _pipes_by_leader([short, long_], [name], [{"pts": [(60, 0.2), (62, 28)], "len": 28.0}], 1.0, 4.0) == {}, "a line to no name"
a, b = pipe(0, 1, (0, 0), (100, 0), label="P-1"), pipe(1, 2, (100, 0), (200, 0), label="P-2")
kept, dropped = _without_doubles([a, b, pipe(0, 3, (0, 1), (100, 1), (200, 1), (202, 1))], 3.5)
assert dropped == 1 and kept == [a, b]
stub = pipe(1, 4, (100, 0), (100, 3))
far = pipe(0, 3, (0, 1), (100, 9), (200, 1))
assert _without_doubles([a, b, stub, far], 3.5)[1] == 0, "a short pipe between neighbours, or a line that leaves the others, stays"

# The rest of a pipe drawn as several lines end to end, with no junction between them
import math

import numpy as np
from scipy.spatial import cKDTree
from universal_extractor.planar_graph import extract_unified_stroked_graph


def joined(tail, colour="#000000"):
    spots = [(100.0 * i, 0.0) for i in range(5)] + [(200.0, 90.0)]
    lines = [[spots[i], spots[i + 1]] for i in range(4)] + [[(200.0, 0.0), (200.0, 30.0)]]
    made = [{"pts": p, "color": "#000000", "width": 0.7, "layer": "PIPE"} for p in lines] + [
        {"pts": p, "color": colour, "width": 0.7, "layer": "PIPE"} for p in tail]
    for x in made:
        x.update(len=sum(math.dist(a, b) for a, b in zip(x["pts"], x["pts"][1:])), enc="stroke")
    arrows = [{"cx": 200.0, "cy": 15.0, "dx": 0.0, "dy": 1.0, "color": "#000000"}]
    got, _, _ = extract_unified_stroked_graph(made, [{"x": x, "y": y} for x, y in spots], cKDTree(np.array(spots)), 1.0, 0.8,
                                              arrows, None, 4.0, lambda pt: False)
    return sorted(round(p["len"]) for p in got if any(y > 1 for _, y in p["pts"]))


two = [[(200.0, 30.0), (200.0, 60.0)], [(200.0, 90.0), (200.0, 60.0)]]
assert joined(two) == [90], "a pipe in several lines was cut short"
assert joined(two[:1]) == [30], "a line that leads to no junction was taken"
assert joined(two, "#ff0000") == [30], "a line of another colour was taken"
assert joined(two + [[(200.0, 60.0), (230.0, 60.0)]]) == [30], "a joint of three loose lines is not one pipe"


def with_ocr(double, sized=True):
    """
    Nine named pipes in a row, read with an OCR that finds "HDPE 110" wherever it looks, as beside a named pipe. `double`: a line
    without a name drawn along the 3rd and 4th from end to end. Without `sized` the 7th pipe has its name but no size as text.
    """
    from universal_extractor import ocr_fallback, pdf_extractor
    from universal_extractor.cli import extract_network
    looked, seen = [], (ocr_fallback._run_ocr_on_rgb, ocr_fallback.check_ocr_status, pdf_extractor.check_ocr_status)
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "double.pdf")
        doc = pymupdf.open()
        page = doc.new_page(width=1000, height=300)
        for i in range(10):
            page.draw_circle((50 + i * 90, 150), 1.5, color=(1, 0, 0), fill=(1, 0, 0))
            page.insert_text((52 + i * 90, 142), f"J-{i + 1}", fontsize=4)
            page.insert_text((52 + i * 90, 160), f"GL {78 + i * 0.1:.2f}", fontsize=4)
        for i in range(9):
            page.draw_line((50 + i * 90, 150), (140 + i * 90, 150), color=(0, 0, 1), width=1)
            page.insert_text((76 + i * 90, 147), f"P-{i + 1}" + ("" if i == 6 and not sized else " HDPE-110") + " L-90 m", fontsize=4)
        if double:
            page.draw_polyline([(230, 150), (232, 152), (408, 152), (410, 150)], color=(0, 0, 1), width=1)
        doc.save(path)
        doc.close()
        try:
            ocr_fallback._run_ocr_on_rgb = lambda _: looked.append(1) or [("HDPE 110", 0.9, None)]
            ocr_fallback.check_ocr_status = pdf_extractor.check_ocr_status = lambda: {"available": True, "backend": "test"}
            net = extract_network(path, ocr_mode="auto")
        finally:
            ocr_fallback._run_ocr_on_rgb, ocr_fallback.check_ocr_status, pdf_extractor.check_ocr_status = seen
    return [(l["label"], l["dia_mm"]) for l in net["links"]], len(looked), net["metrics"]["pipeEdgesDropped"]


nine = [(f"P-{i + 1}", 110) for i in range(9)]
links, looked, dropped = with_ocr(double=False)
assert sorted(links) == nine and not looked and not dropped, links
links, looked, dropped = with_ocr(double=True)
assert dropped == 1 and sorted(links) == nine, f"a line drawn along named pipes became a pipe, as the OCR gave it their size: {links}"
assert not looked, "no OCR is needed for it"
links, looked, dropped = with_ocr(double=True, sized=False)
assert dropped == 1 and looked and sorted(links) == nine, f"a named pipe without a size still gets the one the OCR reads: {links}"
print("REAL DRAWING FAULTS: ALL PASSED")
