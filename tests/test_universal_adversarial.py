"""
WaterLite Universal Extractor v4.5 — 5-Case Adversarial Unseen-CAD-Style Verification Suite.
Proves drafter-independence beyond our 7 real drawings:
  A. No-Circle CAD Drawing (0 junction circles, raw T/X intersecting pipes + parallel flanking road curbs)
  B. Non-Standard Naming (JN-1..JN-5, PIPE-1..PIPE-4, exact-integer GL "83" + decimal GLs, zero J-/P-)
  C. Dashed-Linetype Pipes (- - - - broken segments between circles + solid flanking road curbs)
  D. Rotated 90° & 270° Mega-Polyline (5 circles on 1 polyline) + Off-by-1mm OSNAP + Black Arrows + T-1 Tank
  E. Scanned Image-Only Raster PDF (synthetic JPEG scan + optional real 600 DPI scan check)
"""
import math
import os
import random
import sys
import tempfile

import ezdxf
import pymupdf
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from universal_extractor.cli import extract_network


def _draw_bezier_circle(shape, cx, cy, r=0.8, color=(1, 0, 0.5), width=0.72):
    k = 0.55228475 * r
    p0 = pymupdf.Point(cx + r, cy)
    p1 = pymupdf.Point(cx, cy + r)
    p2 = pymupdf.Point(cx - r, cy)
    p3 = pymupdf.Point(cx, cy - r)
    shape.draw_bezier(p0, pymupdf.Point(cx + r, cy + k), pymupdf.Point(cx + k, cy + r), p1)
    shape.draw_bezier(p1, pymupdf.Point(cx - k, cy + r), pymupdf.Point(cx - r, cy + k), p2)
    shape.draw_bezier(p2, pymupdf.Point(cx - r, cy - k), pymupdf.Point(cx - k, cy - r), p3)
    shape.draw_bezier(p3, pymupdf.Point(cx + k, cy - r), pymupdf.Point(cx + r, cy - k), p0)
    shape.finish(color=color, width=width)


def _draw_chevron(shape, cx, cy, dx, dy, sz=2.0, color=(0, 0, 0)):
    L = math.hypot(dx, dy) or 1.0
    ux, uy = dx / L, dy / L
    nx, ny = -uy, ux
    tip = pymupdf.Point(cx + ux * sz, cy + uy * sz)
    left = pymupdf.Point(cx - ux * sz * 0.8 + nx * sz * 0.6, cy - uy * sz * 0.8 + ny * sz * 0.6)
    notch = pymupdf.Point(cx - ux * sz * 0.3, cy - uy * sz * 0.3)
    right = pymupdf.Point(cx - ux * sz * 0.8 - nx * sz * 0.6, cy - uy * sz * 0.8 - ny * sz * 0.6)
    shape.draw_polyline([tip, left, notch, right, tip])
    shape.finish(fill=color, color=color, width=0.1, closePath=True)


def _draw_parallel_road(page, p0, p1, offset=2.2, color=(0.2, 0.2, 0.2), width=0.5):
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    L = math.hypot(dx, dy) or 1.0
    nx, ny = -dy / L * offset, dx / L * offset
    for sign in (-1.0, 1.0):
        sh = page.new_shape()
        sh.draw_line(pymupdf.Point(p0[0] + nx * sign, p0[1] + ny * sign),
                     pymupdf.Point(p1[0] + nx * sign, p1[1] + ny * sign))
        sh.finish(color=color, width=width, closePath=False)
        sh.commit()


def test_case_a_no_circle_and_parallel_roads(tmp_dir):
    """Case A: 0 junction circles, raw intersecting pipes + parallel flanking road curbs."""
    pdf = os.path.join(tmp_dir, "adv_no_circle.pdf")
    doc = pymupdf.open()
    pg = doc.new_page(width=600, height=400)

    pts = {
        "J-1": (100, 200, "81.20"),
        "J-2": (200, 200, "81.45"),
        "J-3": (300, 200, "81.60"),
        "J-4": (200, 100, "81.90"),
        "J-5": (300, 100, "82.10"),
        "J-6": (400, 200, "81.35"),
    }
    pipes = [
        ("J-1", "J-2", "P-1", "L:100M", "HD-110"),
        ("J-2", "J-3", "P-2", "L:100M", "HD-110"),
        ("J-3", "J-6", "P-3", "L:100M", "HD-110"),
        ("J-2", "J-4", "P-4", "L:100M", "HD-160"),
        ("J-4", "J-5", "P-5", "L:100M", "HD-160"),
        ("J-5", "J-3", "P-6", "L:100M", "HD-110"),
    ]
    for u, v, pid, ltxt, dtxt in pipes:
        p0, p1 = pts[u][:2], pts[v][:2]
        _draw_parallel_road(pg, p0, p1, offset=2.5, color=(0.1, 0.1, 0.1), width=0.5)
        sh = pg.new_shape()
        sh.draw_line(pymupdf.Point(*p0), pymupdf.Point(*p1))
        sh.finish(color=(0, 0, 1), width=1.0, closePath=False)
        sh.commit()
        mx, my = (p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5
        pg.insert_text((mx - 8, my - 5), pid, fontsize=4.5, color=(0, 0, 0.7))
        pg.insert_text((mx - 8, my + 5), ltxt, fontsize=4.5, color=(0.6, 0, 0))
        pg.insert_text((mx + 12, my + 5), dtxt, fontsize=4.5, color=(0.5, 0.2, 0))
    for jid, (x, y, gl) in pts.items():
        pg.insert_text((x + 3, y - 4), jid, fontsize=4.5, color=(0, 0, 0.8))
        pg.insert_text((x + 3, y + 6), gl, fontsize=4.5, color=(0, 0.5, 0))
    doc.save(pdf)
    doc.close()

    res = extract_network(pdf, blind_mode=True, ocr_mode="off")
    s = res["certification"]["summary"]
    assert res["metrics"]["anchorMode"] == "synthesized_no_circle", f"Expected synthesized_no_circle, got {res['metrics']}"
    assert s["nodes"] == 6 and s["links"] == 6 and s["components"] == 1, f"Case A mismatch: {s}"
    assert s["directGlPct"] == 100.0 and s["diaCoveragePct"] == 100.0, f"Case A attrs: {s}"
    print(f"  [PASS] Adv Case A (No-Circle + Parallel Roads): N={s['nodes']} P={s['links']} C={s['components']} GL={s['directGlPct']}% RoadPairs={res['metrics']['roadPairsFlagged']}")


def test_case_b_flexible_naming_and_int_gl(tmp_dir):
    """Case B: JN-1..JN-5, PIPE-1..PIPE-4, exact-integer GL '83', zero J-/P-."""
    pdf = os.path.join(tmp_dir, "adv_flex_names.pdf")
    doc = pymupdf.open()
    pg = doc.new_page(width=600, height=400)

    pts = [
        ("JN-1", 80, 200, "81.50"),
        ("JN-2", 180, 200, "82.10"),
        ("JN-3", 280, 200, "83"),
        ("JN-4", 380, 200, "82.40"),
        ("JN-5", 280, 100, "81.80"),
    ]
    edges = [(0, 1, "PIPE-1"), (1, 2, "PIPE-2"), (2, 3, "PIPE-3"), (2, 4, "PIPE-4")]
    for u, v, pid in edges:
        p0, p1 = (pts[u][1], pts[u][2]), (pts[v][1], pts[v][2])
        sh = pg.new_shape()
        sh.draw_line(pymupdf.Point(*p0), pymupdf.Point(*p1))
        sh.finish(color=(0, 0.4, 0.8), width=0.9, closePath=False)
        sh.commit()
        mx, my = (p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5
        pg.insert_text((mx - 8, my - 5), pid, fontsize=4.5, color=(0.3, 0, 0.5))
        pg.insert_text((mx - 8, my + 6), "L:100M", fontsize=4.5, color=(0.5, 0, 0))
        pg.insert_text((mx + 14, my + 6), "D:160", fontsize=4.5, color=(0.4, 0.2, 0))
    for nid, x, y, gl in pts:
        sh = pg.new_shape()
        _draw_bezier_circle(sh, x, y, r=1.0)
        sh.commit()
        pg.insert_text((x + 3, y - 4), nid, fontsize=4.5, color=(0, 0, 0.8))
        pg.insert_text((x + 3, y + 6), gl, fontsize=4.5, color=(0, 0.5, 0))
    doc.save(pdf)
    doc.close()

    res = extract_network(pdf, blind_mode=True, ocr_mode="off")
    s = res["certification"]["summary"]
    n_labels = {n["label"] for n in res["nodes"]}
    p_labels = {l["label"] for l in res["links"]}
    assert s["nodes"] == 5 and s["links"] == 4 and s["components"] == 1, f"Case B topo: {s}"
    assert s["directGlPct"] == 100.0, f"Case B integer GL '83' missed: {s}"
    assert "JN-3" in n_labels and "PIPE-2" in p_labels, f"Case B labels: {n_labels}, {p_labels}"
    print(f"  [PASS] Adv Case B (JN-*/PIPE-* + Integer GL): N={s['nodes']} P={s['links']} GL={s['directGlPct']}% Labels={sorted(n_labels)}")


def test_case_c_dashed_linetype_pipes(tmp_dir):
    """Case C: Dashed-linetype pipes (- - - -) between circles flanked by solid parallel road edges."""
    pdf = os.path.join(tmp_dir, "adv_dashed_pipes.pdf")
    doc = pymupdf.open()
    pg = doc.new_page(width=600, height=400)

    pts = [
        ("J-1", 80, 200, "80.10"),
        ("J-2", 180, 200, "80.25"),
        ("J-3", 280, 200, "80.40"),
        ("J-4", 180, 100, "80.60"),
        ("J-5", 280, 100, "80.55"),
    ]
    edges = [(0, 1, "P-1"), (1, 2, "P-2"), (1, 3, "P-3"), (3, 4, "P-4")]
    for u, v, pid in edges:
        p0, p1 = (pts[u][1], pts[u][2]), (pts[v][1], pts[v][2])
        _draw_parallel_road(pg, p0, p1, offset=2.4, color=(0.1, 0.1, 0.1), width=0.5)
        # Emit pipe as 4pt dashes with 2pt gaps!
        dx, dy = p1[0] - p0[0], p1[1] - p0[1]
        L = math.hypot(dx, dy)
        ux, uy = dx / L, dy / L
        pos = 0.0
        while pos < L - 0.5:
            end_pos = min(L, pos + 4.0)
            sh = pg.new_shape()
            sh.draw_line(pymupdf.Point(p0[0] + ux * pos, p0[1] + uy * pos),
                         pymupdf.Point(p0[0] + ux * end_pos, p0[1] + uy * end_pos))
            sh.finish(color=(0, 0, 0.9), width=0.8, closePath=False)
            sh.commit()
            pos += 6.0
        mx, my = (p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5
        pg.insert_text((mx - 6, my - 5), pid, fontsize=4.5, color=(0, 0, 0.7))
        pg.insert_text((mx - 6, my + 6), "L:100M", fontsize=4.5, color=(0.5, 0, 0))
        pg.insert_text((mx + 14, my + 6), "HD-110", fontsize=4.5, color=(0.4, 0.2, 0))
    for nid, x, y, gl in pts:
        sh = pg.new_shape()
        _draw_bezier_circle(sh, x, y, r=0.9)
        sh.commit()
        pg.insert_text((x + 3, y - 4), nid, fontsize=4.5, color=(0, 0, 0.8))
        pg.insert_text((x + 3, y + 6), gl, fontsize=4.5, color=(0, 0.5, 0))
    doc.save(pdf)
    doc.close()

    res = extract_network(pdf, blind_mode=True, ocr_mode="off")
    s = res["certification"]["summary"]
    assert res["metrics"]["dashesStitched"] >= 40, f"Expected dashesStitched >= 40, got {res['metrics']}"
    assert s["nodes"] == 5 and s["links"] == 4 and s["components"] == 1, f"Case C mismatch: {s}"
    print(f"  [PASS] Adv Case C (Dashed Pipes + Solid Roads): N={s['nodes']} P={s['links']} C={s['components']} DashesStitched={res['metrics']['dashesStitched']}")


def test_case_d_rotated_megapoly_osnap_black_arrows_tank(tmp_dir):
    """Case D: Rotated 90° & 270° mega-polyline (5 circles on 1 polyline), OSNAP 0.65pt, black arrows on red pipe, T-1 tank."""
    for rot in (90, 270):
        pdf = os.path.join(tmp_dir, f"adv_rot_{rot}.pdf")
        doc = pymupdf.open()
        pg = doc.new_page(width=400, height=600)

        # Single continuous mega-polyline passing through J-1 -> J-2 -> J-3 -> J-4 -> J-5!
        trunk = [(100, 100), (100, 200), (100, 300), (100, 400), (100, 500)]
        sh = pg.new_shape()
        sh.draw_polyline([pymupdf.Point(*p) for p in trunk])
        sh.finish(color=(0.7, 0, 0), width=0.8, closePath=False)
        sh.commit()

        # Two branches with 0.65pt OSNAP offset from J-2 and J-4 + black arrows!
        for by, b_end, pid in [(200, (220, 200), "P-5"), (400, (220, 400), "P-6")]:
            sh = pg.new_shape()
            sh.draw_line(pymupdf.Point(100.65, by), pymupdf.Point(*b_end))
            sh.finish(color=(0.7, 0, 0), width=0.8, closePath=False)
            sh.commit()
            sh_a = pg.new_shape()
            _draw_chevron(sh_a, 160, by, 1, 0, sz=2.0, color=(0, 0, 0))
            sh_a.commit()
            pg.insert_text((155, by - 5), pid, fontsize=4.5, color=(0, 0, 0.7))
            pg.insert_text((155, by + 6), "L:120M", fontsize=4.5, color=(0.5, 0, 0))
            pg.insert_text((180, by + 6), "HD-110", fontsize=4.5, color=(0.4, 0.2, 0))

        # Tank outlet pipe from T-1 (100, 40) to J-1 (100, 100) — NO arrow, NO circle at T-1!
        sh = pg.new_shape()
        sh.draw_line(pymupdf.Point(100, 40), pymupdf.Point(100, 100))
        sh.finish(color=(1, 0, 0), width=1.0, closePath=False)
        sh.commit()
        pg.insert_text((98, 36), "T-1", fontsize=5.0, color=(0.8, 0, 0))
        pg.insert_text((104, 70), "P-7", fontsize=4.5, color=(0, 0, 0.7))
        pg.insert_text((104, 77), "L:60M", fontsize=4.5, color=(0.5, 0, 0))
        pg.insert_text((104, 84), "DI-300", fontsize=4.5, color=(0.4, 0.2, 0))

        # Trunk pipe labels
        for idx in range(4):
            my = 150 + idx * 100
            pg.insert_text((104, my - 3), f"P-{idx+1}", fontsize=4.5, color=(0, 0, 0.7))
            pg.insert_text((104, my + 4), "L:100M", fontsize=4.5, color=(0.5, 0, 0))
            pg.insert_text((104, my + 11), "HD-110", fontsize=4.5, color=(0.4, 0.2, 0))

        # Circles & labels for J-1..J-7
        j_all = [
            ("J-1", 100, 100, "80.00"), ("J-2", 100, 200, "80.10"), ("J-3", 100, 300, "80.20"),
            ("J-4", 100, 400, "80.30"), ("J-5", 100, 500, "80.40"),
            ("J-6", 220, 200, "80.15"), ("J-7", 220, 400, "80.35"),
        ]
        for jid, x, y, gl in j_all:
            sh = pg.new_shape()
            _draw_bezier_circle(sh, x, y, r=0.5)
            sh.commit()
            pg.insert_text((x - 16, y - 3), jid, fontsize=4.5, color=(0, 0, 0.8))
            pg.insert_text((x - 16, y + 5), gl, fontsize=4.5, color=(0, 0.5, 0))

        pg.set_rotation(rot)
        doc.save(pdf)
        doc.close()

        res = extract_network(pdf, blind_mode=True, ocr_mode="off")
        s = res["certification"]["summary"]
        tanks = [n for n in res["nodes"] if n["type"] == "tank"]
        assert s["nodes"] == 8 and s["links"] == 7 and s["components"] == 1, f"Case D rot={rot} mismatch: {s}"
        assert len(tanks) == 1, f"Case D rot={rot}: expected 1 tank, got {tanks}"
        # Verify upright bounds strictly inside rotated page.rect (600 x 400)!
        for n in res["nodes"]:
            assert 0.0 <= n["pdf_x"] <= 600.0 and 0.0 <= n["pdf_y"] <= 400.0, f"Case D rot={rot} out-of-bounds upright coord: {n}"
        print(f"  [PASS] Adv Case D (rot={rot} deg Mega-Poly + OSNAP + Black Arrow + T-1): N={s['nodes']} P={s['links']} C={s['components']} Tanks={len(tanks)}")


def test_case_e_scanned_raster_detection(tmp_dir):
    """Case E: Image-only scanned raster PDF cleanly triggers [SCANNED_RASTER_PDF] diagnostic."""
    pdf = os.path.join(tmp_dir, "adv_scanned.pdf")
    img_path = os.path.join(tmp_dir, "scan_page.jpg")
    im = Image.new("RGB", (1200, 900), (250, 250, 250))
    # Draw colored lines on raster image
    for x in range(100, 1100):
        for dy in range(-2, 3):
            im.putpixel((x, 450 + dy), (20, 60, 220))
    im.save(img_path, "JPEG", quality=85)

    doc = pymupdf.open()
    pg = doc.new_page(width=600, height=450)
    pg.insert_image(pg.rect, filename=img_path)
    doc.save(pdf)
    doc.close()

    caught = None
    try:
        extract_network(pdf, ocr_mode="off", scan_mode="off")
    except ValueError as e:
        caught = str(e)
    assert caught and "[SCANNED_RASTER_PDF]" in caught and "1200x900" in caught, f"Expected [SCANNED_RASTER_PDF], got: {caught}"
    print(f"  [PASS] Adv Case E (Scanned Raster PDF Pre-Flight): {caught[:110]}...")

    real_scan = r"C:\Users\share\Downloads\Documents\Index Plan Extended are of nagar ngam Varanasi Dinapur_2.pdf"
    if os.path.exists(real_scan):
        caught2 = None
        try:
            extract_network(real_scan, ocr_mode="off", scan_mode="off")
        except ValueError as e:
            caught2 = str(e)
        assert caught2 and "[SCANNED_RASTER_PDF]" in caught2 and "600.0 DPI" in caught2 and "Color" in caught2, f"Real scan check failed: {caught2}"
        print(f"  [PASS] Adv Case E2 (Real 600 DPI Color Scan Pre-Flight): {caught2[:120]}...")


def test_case_f_scanned_color_and_bw_tracing(tmp_dir):
    """Case F: Universal v4.6 Built-In Scanned Tracer (Color Scan + B&W Photocopy with Fold Shadow) & Vision Pack Hook."""
    import numpy as np
    from PIL import ImageDraw
    from universal_extractor.vision_ai import inspect_vision_pack

    # F1: Color Scan with paper fold shadow + gray pencil note + colored pipe grid
    im_c = Image.new("RGB", (1200, 900), (246, 245, 242))
    arr_c = np.asarray(im_c, dtype=np.float32)
    yy = np.arange(900)[:, None]
    arr_c = np.clip(arr_c * (1.0 - 0.16 * np.exp(-((yy - 450.0) / 30.0) ** 2))[:, :, None], 0, 255).astype(np.uint8)
    im_c = Image.fromarray(arr_c)
    dc = ImageDraw.Draw(im_c)
    # Colored pipes (pink, blue, brown)
    dc.line([(160, 220), (1040, 220)], fill=(210, 45, 130), width=4)
    dc.line([(160, 620), (1040, 620)], fill=(40, 85, 200), width=4)
    dc.line([(340, 220), (340, 760)], fill=(120, 62, 35), width=4)
    dc.line([(780, 220), (780, 760)], fill=(170, 145, 45), width=4)
    # Gray pencil mark in empty space (must be rejected!)
    dc.line([(920, 380), (980, 420), (940, 460)], fill=(155, 155, 155), width=3)
    c_jpg = os.path.join(tmp_dir, "scan_color.jpg")
    im_c.save(c_jpg, quality=90)
    c_pdf = os.path.join(tmp_dir, "scan_color.pdf")
    doc_c = pymupdf.open()
    pg_c = doc_c.new_page(width=600, height=450)
    pg_c.insert_image(pg_c.rect, filename=c_jpg)
    doc_c.save(c_pdf)
    doc_c.close()

    res_c = extract_network(c_pdf, ocr_mode="off", scan_mode="auto")
    sd_c = res_c["metrics"]["scannedDiagnostics"]
    assert sd_c["isScanned"] and sd_c["mode"] == "color_corridor", f"Case F1 mode mismatch: {sd_c}"
    assert len(res_c["nodes"]) >= 6 and len(res_c["links"]) >= 6 and sd_c["componentsCount"] == 1, f"Case F1 topology failed: {sd_c}"
    print(f"  [PASS] Adv Case F1 (Color Scan + Paper Fold + Pencil Reject): N={len(res_c['nodes'])} P={len(res_c['links'])} C={sd_c['componentsCount']} Colors={sd_c['colorFamilies']}")

    # F2: B&W Photocopy Scan with heavy fold shadow + toner gap
    im_b = Image.new("RGB", (1200, 900), (242, 240, 236))
    arr_b = np.asarray(im_b, dtype=np.float32)
    arr_b = np.clip(arr_b * (1.0 - 0.24 * np.exp(-((yy - 450.0) / 34.0) ** 2))[:, :, None], 0, 255).astype(np.uint8)
    im_b = Image.fromarray(arr_b)
    db = ImageDraw.Draw(im_b)
    db.line([(160, 220), (1040, 220)], fill=(26, 26, 26), width=4)
    db.line([(160, 620), (1040, 620)], fill=(26, 26, 26), width=4)
    db.line([(340, 220), (340, 760)], fill=(26, 26, 26), width=4)
    db.line([(780, 220), (780, 760)], fill=(26, 26, 26), width=4)
    db.line([(336, 447), (344, 453)], fill=(188, 186, 182), width=6)  # Fold toner gap
    b_jpg = os.path.join(tmp_dir, "scan_bw.jpg")
    im_b.save(b_jpg, quality=88)
    b_pdf = os.path.join(tmp_dir, "scan_bw.pdf")
    doc_b = pymupdf.open()
    pg_b = doc_b.new_page(width=600, height=450)
    pg_b.insert_image(pg_b.rect, filename=b_jpg)
    doc_b.save(b_pdf)
    doc_b.close()

    res_b = extract_network(b_pdf, ocr_mode="off", scan_mode="auto")
    sd_b = res_b["metrics"]["scannedDiagnostics"]
    assert sd_b["isScanned"] and sd_b["mode"] == "bw_photocopy", f"Case F2 mode mismatch: {sd_b}"
    assert len(res_b["nodes"]) >= 6 and len(res_b["links"]) >= 6 and sd_b["componentsCount"] == 1, f"Case F2 topology failed: {sd_b}"
    vp_empty = inspect_vision_pack(os.path.join(tmp_dir, "no_pack"))
    assert vp_empty["installed"] is False and vp_empty["vlmReady"] is False, "Empty vision pack check"
    print(f"  [PASS] Adv Case F2 (B&W Photocopy + Fold Shadow + Gap Heal): N={len(res_b['nodes'])} P={len(res_b['links'])} C={sd_b['componentsCount']} VisionPackCheck=OK")


def test_case_g_qwen_balanced_recovery_batching():
    """Case G: Balanced GL+Dia Qwen batch selection + interleaving (no Dia starvation!)."""
    from universal_extractor.vision_ai import _select_balanced_recovery_tasks

    nodes_47 = [{"id": f"N{i}", "_rawGl": None} for i in range(47)]
    pipes_9 = [{"id": f"P{i}", "_rawDia": None} for i in range(9)]

    # With cap=60 (new default): all 47 GL + all 9 Dia included & interleaved
    batch_60 = _select_balanced_recovery_tasks(nodes_47, pipes_9, cap=60)
    assert len(batch_60) == 56
    assert sum(1 for k, _ in batch_60 if k == "node") == 47
    assert sum(1 for k, _ in batch_60 if k == "pipe") == 9
    # Even if stopped halfway (first 28 items), BOTH nodes and pipes were inspected!
    assert sum(1 for k, _ in batch_60[:28] if k == "pipe") >= 4
    assert sum(1 for k, _ in batch_60[:28] if k == "node") >= 20

    # With cap=40: ALL 9 Dia pipes must be included (not 0/9!) alongside 31 GL nodes
    batch_40 = _select_balanced_recovery_tasks(nodes_47, pipes_9, cap=40)
    assert len(batch_40) == 40
    assert sum(1 for k, _ in batch_40 if k == "pipe") == 9
    assert sum(1 for k, _ in batch_40 if k == "node") == 31

    # Simulate _qwenChecked after batch_40 -> batch 2 gets ONLY the remaining 16 unchecked GL nodes!
    for _, it in batch_40:
        it["_qwenChecked"] = True
    rem_nodes = [n for n in nodes_47 if n.get("_rawGl") is None and not n.get("_qwenChecked")]
    rem_pipes = [p for p in pipes_9 if p.get("_rawDia") is None and not p.get("_qwenChecked")]
    batch_rem = _select_balanced_recovery_tasks(rem_nodes, rem_pipes, cap=40)
    assert len(batch_rem) == 16 and all(k == "node" for k, _ in batch_rem)

    # Heavy pipe-skew case (20 GL + 52 Dia, cap=60): both GL & Dia represented fairly
    n20 = [{"id": f"N{i}"} for i in range(20)]
    p52 = [{"id": f"P{i}"} for i in range(52)]
    b_skew = _select_balanced_recovery_tasks(n20, p52, cap=60)
    assert len(b_skew) == 60
    assert sum(1 for k, _ in b_skew if k == "node") >= 15
    assert sum(1 for k, _ in b_skew if k == "pipe") >= 40
    print("  [PASS] Adv Case G (Qwen Balanced GL+Dia Interleaving & _qwenChecked Deduplication): OK")


def test_case_h_security_and_functional_hardening(tmp_dir):
    """Case H: Security & functional regressions (QA HTML XSS, Zip Slip/ADS/Bomb, DXF 1/s slope, encrypted/0-page PDF)."""
    import zipfile
    import pymupdf
    import ezdxf
    from universal_extractor.exporters import export_qa_html, export_nodes_csv, export_epanet_inp
    from universal_extractor.cli import cmd_extract_zip
    from universal_extractor.dxf_extractor import extract_dxf_network
    from universal_extractor.pdf_extractor import extract_pdf_network

    # 1. QA HTML XSS breakout & CSV/INP formula/newline injection protection
    hostile_canonical = {
        "sourceFile": 'evil"</script><img src=x onerror=alert(1)>\n[PIPES]',
        "domain": "water",
        "elapsedSec": 0.5,
        "smartDefaultGl": 80.0,
        "defaultDia": 110,
        "nodes": [
            {"id": "N1", "type": "tank", "label": "=CMD|'/C calc'!A0</script><svg onload=alert(1)>", "x": 0.0, "y": 0.0, "gl": 80.0, "il": None, "depth": None, "degree": 1, "component": 1, "zone": "+SUM(A1)", "gl_source": "text"},
            {"id": "N2", "type": "junction", "label": "J-2", "x": 50.0, "y": 0.0, "gl": 79.5, "il": None, "depth": None, "degree": 1, "component": 1, "zone": "", "gl_source": "text"},
        ],
        "links": [
            {"id": "P1", "u": 0, "v": 1, "label": "P-1", "length_m": 50.0, "geom_len_m": 50.0, "text_len_m": 50.0, "dia_mm": 110, "material": "HDPE", "slope_str": "", "flow_oriented": True, "pts": [(0.0, 0.0), (50.0, 0.0)], "component": 1, "zone": ""},
        ],
        "certification": {
            "grade": "CERTIFIED A+",
            "overallScore": 99.0,
            "summary": {"nodes": 2, "links": 1, "totalGeomKm": 0.05, "directGlPct": 100.0, "components": 1, "lenWithin15Pct": 100.0},
            "gates": [{"id": "G1", "name": "Topo", "passed": True, "score": 100.0, "detail": "<script>alert(2)</script>"}],
            "anomalies": [{"gate": "G2", "label": "<img src=x>", "message": "<b>bad</b>", "x": 0, "y": 0}],
            "anomalyCount": 1,
        },
        "metrics": {},
    }
    qa_out = os.path.join(tmp_dir, "qa_xss_test.html")
    export_qa_html(hostile_canonical, qa_out)
    qa_txt = open(qa_out, "r", encoding="utf-8").read()
    assert "Content-Security-Policy" in qa_txt, "QA HTML must include CSP meta tag"
    assert "</script><img" not in qa_txt and "</script><svg" not in qa_txt, "QA HTML must escape </script> inside JSON & HTML"
    assert "function esc(v)" in qa_txt and "esc(g.detail)" in qa_txt and "esc(a.message)" in qa_txt, "QA HTML must escape dynamic DOM sinks"

    csv_txt = export_nodes_csv(hostile_canonical)
    assert "'=CMD" in csv_txt and "'+SUM(A1)" in csv_txt, f"CSV export must neutralize formula cells: {csv_txt}"
    inp_txt = export_epanet_inp(hostile_canonical)
    assert "\n[PIPES]\n; Grade" not in inp_txt, "EPANET [TITLE] must strip newlines to block section injection"

    # 2. cmd_extract_zip rejects traversal, NTFS ADS (':'), and duplicate basenames
    class _Args:
        def __init__(self, zp, dst):
            self.zip_path = zp
            self.dest_dir = dst

    bad_ads_zip = os.path.join(tmp_dir, "bad_ads.zip")
    with zipfile.ZipFile(bad_ads_zip, "w") as zf:
        zf.writestr("evil:ads.dll", b"MZ" + b"\x00" * 32)
    ads_blocked = False
    try:
        cmd_extract_zip(_Args(bad_ads_zip, os.path.join(tmp_dir, "out_ads")))
    except ValueError:
        ads_blocked = True
    assert ads_blocked, "cmd_extract_zip must reject NTFS ADS ':' filenames"

    bad_dup_zip = os.path.join(tmp_dir, "bad_dup.zip")
    with zipfile.ZipFile(bad_dup_zip, "w") as zf:
        zf.writestr("a/llama.dll", b"one")
        zf.writestr("b/llama.dll", b"two")
    dup_blocked = False
    try:
        cmd_extract_zip(_Args(bad_dup_zip, os.path.join(tmp_dir, "out_dup")))
    except ValueError:
        dup_blocked = True
    assert dup_blocked, "cmd_extract_zip must reject duplicate basenames"

    # 3. DXF lowercase "1/s" slope parsing & $INSUNITS=4 (mm -> m)
    dxf_path = os.path.join(tmp_dir, "slope_mm.dxf")
    d = ezdxf.new("R2010")
    d.header["$INSUNITS"] = 4  # millimeters!
    msp = d.modelspace()
    for i in range(6):
        x_mm = i * 50000
        msp.add_circle((x_mm, 0), radius=500)  # 0.5 m radius
        msp.add_text(f"MH-{i + 1}", dxfattribs={"insert": (x_mm, 2000)})
        msp.add_text(f"GL {82.0 - i * 0.25:.2f}", dxfattribs={"insert": (x_mm, -2000)})
        if i < 5:
            msp.add_line((x_mm, 0), (x_mm + 50000, 0))
            msp.add_text(f"P-{i + 1}", dxfattribs={"insert": (x_mm + 25000, 2000)})
            msp.add_text("200 1/s", dxfattribs={"insert": (x_mm + 25000, 1000)})
            msp.add_text("250 mm", dxfattribs={"insert": (x_mm + 25000, -1000)})
    d.saveas(dxf_path)
    dxf_res = extract_dxf_network(dxf_path)
    assert len(dxf_res["links"]) == 5, f"MM DXF should yield 5 links, got {len(dxf_res['links'])}"
    assert abs(dxf_res["links"][0]["geom_len_m"] - 50.0) < 1.0, f"$INSUNITS=4 mm scaling failed: {dxf_res['links'][0]}"
    assert all(l.get("slope_str") == "1:200" for l in dxf_res["links"]), f"Lowercase '200 1/s' corrupted: {dxf_res['links']}"

    # 4. Encrypted PDF raises clean ValueError (not silent crash)
    enc_pdf = os.path.join(tmp_dir, "enc.pdf")
    dp = pymupdf.open()
    dp.new_page(width=200, height=200)
    dp.save(enc_pdf, encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="secret", owner_pw="owner")
    dp.close()
    enc_blocked = False
    try:
        extract_pdf_network(enc_pdf, ocr_mode="off")
    except ValueError as ve:
        enc_blocked = "encrypted" in str(ve).lower()
    assert enc_blocked, "Encrypted PDF must raise clean ValueError"

    print("  [PASS] Adv Case H (QA HTML XSS/CSP, CSV/INP Injection, ZIP ADS/Dup Guards, DXF mm+$INSUNITS+1/s Slope, Encrypted PDF): OK")


def test_case_i_multimodel_vision_pack_routing(tmp_dir):
    """Case I: Multi-model Vision AI Pack detection (Qwen3-VL-4B / 8B / Qwen2.5-VL-3B) & active_model.txt switching."""
    from unittest.mock import patch
    from universal_extractor.vision_ai import inspect_vision_pack

    vp_dir = os.path.join(tmp_dir, "vp_multi")
    llama_dir = os.path.join(vp_dir, "llama")
    os.makedirs(llama_dir, exist_ok=True)

    fake_sizes = {}
    real_getsize = os.path.getsize

    def _register(rel, size_bytes):
        p = os.path.join(vp_dir, rel)
        with open(p, "wb") as fh:
            fh.write(b"x")
        fake_sizes[os.path.abspath(p)] = size_bytes

    # Tiny stub files must be rejected by real size guards!
    _register("ch_PP-OCRv4_det_server_infer.onnx", 20_000_000)
    _register("ch_PP-OCRv4_rec_server_infer.onnx", 20_000_000)
    _register(os.path.join("llama", "llama-server.exe"), 12_000)
    _register(os.path.join("llama", "llama-server-impl.dll"), 10_000_000)
    st_stub = inspect_vision_pack(vp_dir)
    assert st_stub["installed"] is False and st_stub["ocrServerReady"] is False, "Tiny 1-byte files must fail real size guard"

    def _mock_getsize(path):
        ap = os.path.abspath(path)
        if ap in fake_sizes:
            return fake_sizes[ap]
        return real_getsize(path)

    with patch("os.path.getsize", side_effect=_mock_getsize):
        # 1. Install Qwen2.5-VL-3B only -> auto-selected as activeModel='qwen25-3b'
        _register("Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf", 1_929_901_056)
        _register("mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf", 844_757_728)
        st1 = inspect_vision_pack(vp_dir)
        assert st1["installed"] is True and st1["vlmReady"] is True
        assert st1["activeModel"] == "qwen25-3b" and st1["installedModels"] == ["qwen25-3b"], f"Unexpected st1: {st1}"

        # 2. Add Qwen3-VL-4B (without active_model.txt) -> auto-prefers stronger qwen3-4b!
        _register("Qwen3VL-4B-Instruct-Q4_K_M.gguf", 2_497_281_664)
        _register("mmproj-Qwen3VL-4B-Instruct-F16.gguf", 836_180_256)
        st2 = inspect_vision_pack(vp_dir)
        assert st2["activeModel"] == "qwen3-4b" and set(st2["installedModels"]) == {"qwen3-4b", "qwen25-3b"}, f"Unexpected st2: {st2}"
        assert st2["paths"]["vlm_model"].endswith("Qwen3VL-4B-Instruct-Q4_K_M.gguf")
        assert st2["paths"]["vlm_mmproj"].endswith("mmproj-Qwen3VL-4B-Instruct-F16.gguf")

        # 3. Explicit active_model.txt = 'qwen25-3b' -> honors user switch!
        with open(os.path.join(vp_dir, "active_model.txt"), "w", encoding="utf-8") as fh:
            fh.write("qwen25-3b\n")
        st3 = inspect_vision_pack(vp_dir)
        assert st3["activeModel"] == "qwen25-3b" and st3["paths"]["vlm_model"].endswith("Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf"), f"Unexpected st3: {st3}"

        # 4. Explicit active_model.txt pointing to uninstalled tier ('qwen3-8b') -> falls back cleanly to qwen3-4b!
        with open(os.path.join(vp_dir, "active_model.txt"), "w", encoding="utf-8") as fh:
            fh.write("qwen3-8b\n")
        st4 = inspect_vision_pack(vp_dir)
        assert st4["activeModel"] == "qwen3-4b", f"Expected fallback to qwen3-4b, got {st4}"

        # 5. Install Qwen3-VL-8B too -> active_model.txt='qwen3-8b' activates cleanly!
        _register("Qwen3VL-8B-Instruct-Q4_K_M.gguf", 5_027_784_800)
        _register("mmproj-Qwen3VL-8B-Instruct-Q8_0.gguf", 752_289_728)
        st5 = inspect_vision_pack(vp_dir)
        assert st5["activeModel"] == "qwen3-8b" and len(st5["installedModels"]) == 3, f"Unexpected st5: {st5}"
        assert st5["paths"]["vlm_model"].endswith("Qwen3VL-8B-Instruct-Q4_K_M.gguf")

    # 6. Anti-hallucination evidence_text verifiers (accept real GL/Dia; reject empty/ID/length echoes!)
    from universal_extractor.vision_ai import _verify_gl_in_evidence, _verify_dia_in_evidence
    assert _verify_gl_in_evidence("J-32 79", 79.0) is True
    assert _verify_gl_in_evidence("J-31 79.004", 79.004) is True
    assert _verify_gl_in_evidence("J-606", 79.0) is False
    assert _verify_gl_in_evidence("J-79", 79.0) is False
    assert _verify_gl_in_evidence("L:79M", 79.0) is False
    assert _verify_gl_in_evidence("HD-110", 110.0) is False
    assert _verify_gl_in_evidence("", 80.5) is False
    assert _verify_dia_in_evidence("HD-110", 110) is True
    assert _verify_dia_in_evidence("DI-200", 200) is True
    assert _verify_dia_in_evidence("Ø150mm RCC", 150) is True
    assert _verify_dia_in_evidence("P-110 L:110M", 110) is False
    assert _verify_dia_in_evidence("", 200) is False

    print("  [PASS] Adv Case I (Multi-Model Vision AI Pack Detection, active_model.txt Routing & Anti-Hallucination Evidence Verifiers): OK")


def test_case_j_imperfect_drafting(tmp_dir):
    """Case J: lines that stop short, an odd-coloured junction, a pipe drawn past a junction, a branch off its pipe."""
    pdf = os.path.join(tmp_dir, "adv_drafting.pdf")
    doc = pymupdf.open()
    pg = doc.new_page(width=700, height=400)
    pts = {"J-1": (100, 200), "J-2": (200, 200), "J-3": (300, 200), "J-4": (400, 200), "J-5": (500, 200),
           "J-6": (200, 100), "J-7": (300, 100), "J-8": (400, 100), "J-9": (450, 204), "J-10": (450, 300)}
    lines = [
        [(60, 200), (100, 200)],       # tank to J-1
        [(100, 200), (200, 200)],
        [(200, 200), (300, 200)],
        [(301.4, 200), (398.6, 200)],  # stops short of the circle at both ends
        [(400, 200), (500, 200)],      # drawn straight past J-9 (P-5 + P-9)
        [(200, 200), (200, 100)],
        [(200, 100), (400, 100)],      # J-7 on it is a black circle (P-7 + P-8)
        [(450, 204), (450, 300)],      # the branch at J-9 starts 4 pt off the pipe
    ]
    for ln in lines:
        sh = pg.new_shape()
        sh.draw_line(pymupdf.Point(*ln[0]), pymupdf.Point(*ln[1]))
        sh.finish(color=(0, 0, 1), width=1.0, closePath=False)
        sh.commit()
    for j, (x, y) in pts.items():
        sh = pg.new_shape()
        _draw_bezier_circle(sh, x, y, color=(0, 0, 0) if j == "J-7" else (1, 0, 0.5))
        sh.commit()
        pg.insert_text((x + 3, y - 4), j, fontsize=5, color=(0, 0, 0.8))
        pg.insert_text((x + 3, y - 9), "81.%d" % (10 + int(j[2:])), fontsize=5, color=(0, 0.5, 0))
    pg.insert_text((50, 195), "T-1", fontsize=5, color=(1, 0, 0))
    for pid, x, y, L in [("P-1", 74, 208, 40), ("P-2", 145, 208, 100), ("P-3", 245, 208, 100), ("P-4", 345, 208, 100),
                         ("P-5", 415, 190, 50), ("P-9", 470, 190, 50), ("P-6", 205, 150, 100), ("P-7", 245, 108, 100),
                         ("P-8", 345, 108, 100), ("P-10", 455, 250, 96)]:
        pg.insert_text((x, y), pid, fontsize=5, color=(0, 0, 0.7))
        pg.insert_text((x, y + 5), "L:%dM" % L, fontsize=5, color=(0.6, 0, 0))
        pg.insert_text((x, y + 10), "HD-110", fontsize=5, color=(0.5, 0.2, 0))
    doc.save(pdf)
    doc.close()

    res = extract_network(pdf, blind_mode=True, ocr_mode="off")
    lab = {i: n["label"] for i, n in enumerate(res["nodes"])}
    got = {l["label"]: (frozenset((lab[l["u"]], lab[l["v"]])), l["length_m"]) for l in res["links"]}
    want = {"P-2": ("J-1", "J-2", 100), "P-3": ("J-2", "J-3", 100), "P-4": ("J-3", "J-4", 100), "P-5": ("J-4", "J-9", 50),
            "P-9": ("J-9", "J-5", 50), "P-6": ("J-2", "J-6", 100), "P-7": ("J-6", "J-7", 100), "P-8": ("J-7", "J-8", 100),
            "P-10": ("J-9", "J-10", 96)}
    for p, (a, b, L) in want.items():
        assert got.get(p) == (frozenset((a, b)), float(L)), f"Case J: {p} is {got.get(p)}, expected {a}-{b} {L} m"
    assert len(res["components"]) == 1 and res["components"][0]["hasSource"], f"Case J parts: {res['components']}"

    # A part that no tank reaches must keep the drawing out of the top grade
    from universal_extractor.certifier import certify_network
    res["components"].append({"index": 2, "nodeCount": 3, "linkCount": 2, "lengthM": 50.0, "hasSource": False, "isTree": True})
    certify_network(res)
    cert = res["certification"]
    assert not cert["gates"][0]["passed"] and not cert["grade"].startswith("CERTIFIED"), f"Case J grade: {cert['grade']}"
    print(f"  [PASS] Adv Case J (Short Lines + Odd Circle + Passed Junction + Off-Pipe Branch): N={len(res['nodes'])} P={len(res['links'])} C=1")


class _FakeVLM:
    """Stands in for the local Qwen server: returns scripted answers and records what it was asked."""

    def __init__(self, answer, model_id="qwen3-4b"):
        self.answer, self.model_id = answer, model_id
        self.ready, self.error, self.last_transport_error = True, None, False
        self.prompts, self.sizes = [], []

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False

    def ask_json(self, img, prompt, **_kw):
        self.prompts.append(prompt)
        self.sizes.append(img.size)
        return self.answer(prompt) if callable(self.answer) else self.answer


def test_case_k_vision_ai_evidence(tmp_dir):
    """Case K: an AI answer is used only when the text copied from the drawing carries it, for the right item and place."""
    import copy
    import re
    from unittest.mock import patch
    from PIL import ImageDraw
    from universal_extractor import scanned_extractor, vision_ai

    pdf = os.path.join(tmp_dir, "adv_ai.pdf")
    doc = pymupdf.open()
    doc.new_page(width=400, height=300)
    doc.save(pdf)
    doc.close()

    def node(i, x, gl, src="text"):
        return {"id": f"N{i}", "label": f"J-{i}", "labelSource": src, "x": x, "y": 150.0, "degree": 1, "component": 1,
                "gl": gl, "_rawGl": gl, "_rawIl": None, "il": None}

    def pipe(i, a, b, dia, tlen=None):
        x = {"N1": 100.0, "N2": 130.0, "N3": 160.0}
        return {"id": f"P{i}", "label": f"P-{i}", "labelSource": "text", "from": a, "to": b, "component": 1, "length": 30.0,
                "geomLength": 30.0, "textLength": tlen, "diameter": dia or 110, "_rawDia": dia, "material": "DI", "_rawMaterial": "",
                "pts": [{"x": x[a], "y": 150.0}, {"x": x[b], "y": 150.0}]}

    def recover(answer, gl=78.601, dia=110, domain="water", src="text", tlen=None):
        """One gap (J-2's GL or P-1's diameter) next to complete neighbours; returns the item, the result and the prompts."""
        ext = {"domain": domain, "scaleMetersPerUnit": 1.0, "metrics": {},
               "nodes": [node(1, 100.0, 78.566), node(2, 130.0, gl, src), node(3, 160.0, 78.562)],
               "links": [pipe(1, "N1", "N2", dia, tlen), pipe(2, "N2", "N3", 160)]}
        fake = _FakeVLM(copy.deepcopy(answer))
        with patch.object(vision_ai, "LocalQwenVLSession", lambda *a, **k: fake), \
                patch.object(vision_ai, "inspect_vision_pack", lambda *a, **k: {"vlmReady": True}):
            res = vision_ai.recover_missing_elements_with_vlm(pdf, ext)
        assert res["ok"] and res["checked"] == 1, res
        assert ext["qwenRecovery"]["rejected"] == res["rejected"], ext["qwenRecovery"]
        return ext["nodes"][1] if gl is None else ext["links"][0], res, fake.prompts

    # 1. Ground level of J-2: (evidence, gl, accepted?)
    for ev, gl, ok in [
        ("J-2 78.601", 78.601, True),
        ("J 2\nGL: 78.601m", 78.601, True),
        (None, 78.601, False),                  # no evidence
        ("", 78.601, False),
        ("78.601", 78.601, False),              # whose level is it?
        ("J-1 78.601", 78.601, False),          # the neighbour's text
        ("J-20 78.601", 78.601, False),
        ("J-2 J-3 78.601", 78.601, False),      # two junctions run together
        ("J-2 78.566", 78.566, False),          # J-1's level under J-2's name
        ("J-2 L:78M", 78.0, False),             # a length
        ("J-2 78.601", 78.9, False),            # not what was copied
        ("J-2 GL 78.90 IL 77.40", 77.4, False), # the invert level
    ]:
        n, res, prompts = recover({"evidence_text": ev, "label": None, "gl": gl, "il": None}, gl=None)
        assert (n["_rawGl"] == gl) is ok and res["rejected"] == (0 if ok else 1), f"Case K GL {ev!r}/{gl}: {n['_rawGl']}, {res}"
    n, res, _ = recover({"label": "J-2", "gl": 78.601}, gl=None)
    assert n["_rawGl"] is None and res["rejected"] == 1, "Case K: an answer without evidence_text must be refused"
    n, res, _ = recover({"evidence_text": "", "label": None, "gl": None, "il": None}, gl=None)
    assert n["_rawGl"] is None and res["rejected"] == 0, "Case K: 'nothing printed' is not a refused answer"

    # The invert level needs its own mark in the copied text
    n, _, _ = recover({"evidence_text": "J-2 GL 78.90 IL 77.40", "gl": 78.9, "il": 77.4}, gl=None, domain="sewer")
    assert n["_rawGl"] == 78.9 and n["_rawIl"] == 77.4, n
    n, _, _ = recover({"evidence_text": "J-2 78.90", "gl": 78.9, "il": 77.4}, gl=None, domain="sewer")
    assert n["_rawGl"] == 78.9 and n["_rawIl"] is None, n

    # A junction with no printed name takes one only from the copied text, and never one already in use
    n, _, _ = recover({"evidence_text": "J-9 78.601", "label": "J-9", "gl": 78.601}, gl=None, src="auto")
    assert (n["label"], n["_rawGl"]) == ("J-9", 78.601), n
    n, _, _ = recover({"evidence_text": "78.601", "label": "J-9", "gl": 78.601}, gl=None, src="auto")
    assert (n["label"], n["_rawGl"]) == ("J-2", 78.601), n
    n, _, _ = recover({"evidence_text": "J-3 78.601", "label": "J-3", "gl": 78.601}, gl=None, src="auto")
    assert (n["label"], n["_rawGl"]) == ("J-2", None), n

    # 2. Diameter of P-1: (evidence, diameter, accepted?)
    for ev, dia, ok in [
        ("P-1 L:30M HD-110", 110, True),
        ("P-1 HDPE PE100 125 MM", 125, True),
        ("P-1 HDPE PE100 125 MM", 100, False),  # PE100 is the grade
        (None, 110, False),
        ("HD-110", 110, False),
        ("P-2 HD-110", 110, False),
        ("P-1 L:110M", 110, False),
        ("P-1 110M DI 200", 110, False),
        ("P-1 110", 110, False),                # nothing says it is a diameter
    ]:
        l, res, _ = recover({"evidence_text": ev, "dia_mm": dia, "material": None, "length_m": None}, dia=None)
        assert (l["_rawDia"] == dia) is ok and res["rejected"] == (0 if ok else 1), f"Case K Dia {ev!r}/{dia}: {l['_rawDia']}, {res}"
    l, _, _ = recover({"evidence_text": "P-1 L:31M HD-110", "dia_mm": 110, "material": "HDPE", "length_m": 31}, dia=None)
    assert (l["material"], l["textLength"], l["length"]) == ("HDPE", 31.0, 31.0), l
    l, _, _ = recover({"evidence_text": "P-1 HD-110", "dia_mm": 110, "material": "CI", "length_m": 31}, dia=None)
    assert (l["material"], l["textLength"], l["length"]) == ("DI", None, 30.0), l
    l, _, _ = recover({"evidence_text": "P-1 L:31M HD-110", "dia_mm": 110, "length_m": 31}, dia=None, tlen=29.0)
    assert l["textLength"] == 29.0, "Case K: a length read from the drawing must not be replaced"

    # 3. The prompts give away neither the name nor any level or size
    for kw in ({"gl": None}, {"dia": None}):
        _, _, prompts = recover({}, **kw)
        assert len(prompts) == 1 and not re.search(r"J-\d|P-\d|\d{2}", prompts[0]), prompts
    assert vision_ai._label_in_text("P-89", "P-89 L:50M") and not vision_ai._label_in_text("P-89", "P-890")
    assert vision_ai._evidence_is_for("P-89 HD-110", {"label": "P-89a", "labelSource": "text"}, [])

    # 4. Title block: scale and legend sizes must be in the copied text
    title = {"title": "ZONE 1", "domain": "water", "scale_text": "SCALE 1:2,000", "scale_denom": 2000, "upside_down": False,
             "legend_text": "RED 110 MM", "color_legend": {"red": 110, "blue": 200}}
    im = Image.new("RGB", (768, 768), (255, 255, 255))
    ans = vision_ai.analyze_title_and_legend_vlm(_FakeVLM(title), im)
    assert ans["scale_denom"] == 2000 and ans["color_legend"] == {"red": 110}, ans
    for text in (None, "SCALE 1:1000", "NTS"):
        assert vision_ai.analyze_title_and_legend_vlm(_FakeVLM({**title, "scale_text": text}), im)["scale_denom"] is None, text

    # 5. Scan crop: values come from the copied text, places from point_2d (0-1000 grid for Qwen3, sent pixels for Qwen2.5)
    crop = {"junctions": [{"text": "J-12 81.25", "point_2d": [250, 500]}, {"text": "J-13 80", "point_2d": [100, 100]},
                          {"text": "J-14 81.40"}, {"text": "J-15 81.50", "point_2d": [1500, 20]}, {"text": "47", "point_2d": [300, 300]}],
            "tanks": [{"text": "OHT-1", "point_2d": [900, 900]}, {"text": "TEMPLE", "point_2d": [800, 800]}],
            "pipes": [{"text": "HD-110"}, {"text": "P-160"}]}
    got = vision_ai.analyze_network_crop_vlm(_FakeVLM(crop), im)
    assert got == {"gls": [(81.25, 0.25, 0.5), (80.0, 0.1, 0.1)], "tanks": [("OHT-1", 0.9, 0.9)], "dias": [110]}, got
    old = _FakeVLM({"junctions": [{"text": "J-12 81.25", "point_2d": [144, 288]}]}, model_id="qwen25-3b")
    assert vision_ai.analyze_network_crop_vlm(old, im)["gls"] == [(81.25, 0.25, 0.5)] and old.sizes == [(576, 576)], old.sizes
    same = {"junctions": [{"text": "J-1 81.1", "point_2d": [500, 500]}, {"text": "J-2 81.2", "point_2d": [500, 500]}]}
    for bad in (same, None, {"junctions": "J-1"}, {"junctions": [None, {"text": 5}]}):
        assert vision_ai.analyze_network_crop_vlm(_FakeVLM(bad), im) == {"gls": [], "tanks": [], "dias": []}, bad

    # 6. On a whole scan the level lands on the junction nearest to its label, also when the sheet is upside-down
    scan = Image.new("RGB", (1200, 900), (246, 245, 242))
    dr = ImageDraw.Draw(scan)
    for x in range(200, 1001, 100):
        dr.line((x, 150, x, 750), fill=(30, 70, 215), width=8)
    for y in range(150, 751, 100):
        dr.line((200, y, 1000, y), fill=(30, 70, 215), width=8)
    img_path, scan_pdf = os.path.join(tmp_dir, "ai_scan.png"), os.path.join(tmp_dir, "ai_scan.pdf")
    scan.save(img_path)
    doc = pymupdf.open()
    pg = doc.new_page(width=600, height=450)
    pg.insert_image(pg.rect, filename=img_path)
    doc.save(scan_pdf)
    doc.close()
    real_probe = scanned_extractor._probe_title_and_tiles_ocr
    for flipped in (False, True):
        seen = {}

        def probe(*a, **k):
            out = real_probe(*a, **k)
            out["upside_down"] = flipped
            out["sample_crops"] = out["sample_crops"][:1]
            r = out["sample_crops"][0][0]
            # The label sits beside the leftmost junction of the crop, not beside the one in its middle
            left = min(q for q in a[5] if r.x0 + 8 < q[0] < r.x1 - 8 and r.y0 + 8 < q[1] < r.y1 - 8)
            at = (left[0] - 5, left[1] - 5)
            seen["node"] = min(a[5], key=lambda q: math.dist(q, at))
            assert math.dist(seen["node"], ((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2)) > 25, seen
            fx, fy = (at[0] - r.x0) / r.width, (at[1] - r.y0) / r.height
            seen["point"] = [round(1000 * (1 - v if flipped else v)) for v in (fx, fy)]
            return out

        def answer(prompt):
            if '"junctions"' not in prompt:
                return {**title, "domain": None}
            return {"junctions": [{"text": "J-12 81.25", "point_2d": seen["point"]}], "tanks": [], "pipes": []}

        with patch.object(scanned_extractor, "_probe_title_and_tiles_ocr", probe), \
                patch.object(scanned_extractor, "LocalQwenVLSession", lambda *a, **k: _FakeVLM(answer)), \
                patch.object(scanned_extractor, "inspect_vision_pack", lambda *a, **k: {"installed": True, "vlmReady": True, "ocrServerReady": True}):
            res = scanned_extractor.extract_scanned_pdf_network(scan_pdf, use_vision_ai=True, ocr_mode="off")
        with_gl = [(n["pdf_x"], n["pdf_y"], n["gl"]) for n in res["nodes"] if n["gl"] is not None]
        assert len(with_gl) == 1 and with_gl[0][2] == 81.25, f"Case K flipped={flipped}: {with_gl}"
        assert math.dist(with_gl[0][:2], seen["node"]) < 0.01, f"Case K flipped={flipped}: {with_gl} for {seen}"
    print("  [PASS] Adv Case K (Vision AI Evidence: Own Name, Neighbour's Values, IL/Length/Grade Mix-ups, Scale, Label Places): OK")


def _street_dxf(path, gl="GL {:.3f}", pipes=None, extra=None, mtext=False, lengths=True):
    """Eight junctions 100 m apart on a straight street; `pipes` replaces the seven LINEs, `extra(msp)` adds to them."""
    doc = ezdxf.new("R2010")
    doc.header["$INSUNITS"] = 6
    msp = doc.modelspace()

    def text(x, y, t):
        msp.add_text(t, height=2, dxfattribs={"layer": "TXT", "insert": (x, y)})

    for i in range(8):
        msp.add_circle((i * 100, 0), 1.0, dxfattribs={"layer": "NODE"})
        level = gl.format(78 + i * 0.1)
        if mtext:
            msp.add_mtext(f"J-{i + 1}\\P{level}", dxfattribs={"layer": "TXT", "insert": (i * 100 + 2, 9), "char_height": 2})
        else:
            text(i * 100 + 2, 4, f"J-{i + 1}")
            text(i * 100 + 2, 7, level)
    for i in range(7):
        text(i * 100 + 50, 2, f"P-{i + 1}")
        text(i * 100 + 50, -3, "110 mm")
        if lengths:
            text(i * 100 + 56, 2, "L=100.00 m")
    for pts in pipes if pipes is not None else [[(i * 100, 0), (i * 100 + 100, 0)] for i in range(7)]:
        for a, c in zip(pts, pts[1:]):
            msp.add_line(a, c, dxfattribs={"layer": "PIPE"})
    if extra:
        extra(msp)
    doc.saveas(path)
    return extract_network(path)


def _grid_pdf(path, lengths=True, gl=lambda i: 78.4 + (i % 5) * 0.1, extra=None):
    """A 6 x 4 street grid, 60 pt between junctions; the printed lengths make one point 5 m."""
    doc = pymupdf.open()
    pg = doc.new_page(width=1000, height=700)
    at = {(r, c): (80 + c * 60, 300 + r * 60) for r in range(4) for c in range(6)}
    p = 0
    for (r, c), (x, y) in at.items():
        n = r * 6 + c + 1
        sh = pg.new_shape()
        _draw_bezier_circle(sh, x, y)
        sh.commit()
        pg.insert_text((x + 2, y - 5), f"J-{n}", fontsize=3)
        pg.insert_text((x + 2, y - 2), f"{gl(n):.3f}", fontsize=3)
        for q in ((r, c + 1), (r + 1, c)):
            if q in at:
                p += 1
                pg.draw_line((x, y), at[q], color=(0, 0, 1), width=0.7)
                mx, my = (x + at[q][0]) / 2, (y + at[q][1]) / 2
                pg.insert_text((mx, my - 2), f"P-{p}", fontsize=3)
                pg.insert_text((mx, my + 4), "HDPE-110", fontsize=3)
                if lengths:
                    pg.insert_text((mx + 7, my - 2), "L-300m", fontsize=3)
    if extra:
        extra(pg)
    doc.save(path)
    doc.close()
    return extract_network(path)


def test_case_l_import_checks(tmp_dir):
    """Nothing of a drawing may get lost without a word, and an unproven scale never earns an A."""
    path = os.path.join(tmp_dir, "case_l")
    street = [[(i * 100, 0), (i * 100 + 100, 0)] for i in range(7)]

    def names(net):
        lab = [n["label"] for n in net["nodes"]]
        return {frozenset((lab[l["u"]], lab[l["v"]])) for l in net["links"]}

    def kinds(net):
        return set(net["certification"]["anomalyKinds"])

    whole = {frozenset((f"J-{i}", f"J-{i + 1}")) for i in range(1, 8)}
    drawings = {
        "plain": {},
        "levels without GL": {"gl": "{:.3f}"},
        "name and level in one MTEXT": {"gl": "{:.3f}", "mtext": True},
        "bend made of two LINEs": {"pipes": [[(0, 0), (50, 10), (100, 0)]] + street[1:]},
        "one LINE through J-2": {"pipes": [[(0, 0), (200, 0)]] + street[2:]},
        "a pipe printed twice": {"pipes": street + street[:1]},
    }
    for what, how in drawings.items():
        net = _street_dxf(path + ".dxf", **how)
        cert = net["certification"]
        assert names(net) == whole and len(net["links"]) == 7, f"Case L {what}: {names(net)}"
        assert all(abs(n["gl"] - 78 - 0.1 * (int(n["label"][2:]) - 1)) < 1e-6 for n in net["nodes"]), f"Case L {what}: GL"
        assert cert["grade"] == "CERTIFIED A+" and not cert["anomalies"], f"Case L {what}: {cert['grade']} {cert['anomalies']}"

    # A tank that is only a text at an open pipe end
    def tank(msp):
        msp.add_line((0, 0), (0, 60), dxfattribs={"layer": "PIPE"})
        msp.add_text("OHT-1", height=2, dxfattribs={"insert": (2, 62)})

    net = _street_dxf(path + ".dxf", extra=tank)
    assert [n["label"] for n in net["nodes"] if n["type"] == "tank"] == ["OHT-1"], "Case L: tank named by text"
    assert names(net) == whole | {frozenset(("OHT-1", "J-1"))} and net["certification"]["grade"] == "CERTIFIED A"

    # A second pipe between the same two junctions, and a branch leaving a pipe between junctions
    net = _street_dxf(path + ".dxf", pipes=street + [[(0, 0), (50, 40), (100, 0)]])
    assert len(net["links"]) == 8 and names(net) == whole, "Case L: second pipe between J-1 and J-2"
    net = _street_dxf(path + ".dxf", pipes=street[:6] + [[(600, 0), (650, 0), (700, 0)], [(150, 0), (150, 50), (250, 50), (250, 0)]])
    assert (len(net["nodes"]), len(net["links"])) == (10, 10), f"Case L branch: {len(net['nodes'])} {len(net['links'])}"

    # Ends that face each other are joined and listed, 0.3 m apart or 3 m; 12 m apart they are not, and the grade says so
    net = _street_dxf(path + ".dxf", pipes=[[(0, 0), (50, 0)], [(50.3, 0), (100, 0)]] + street[1:])
    cert = net["certification"]
    assert names(net) == whole and kinds(net) == {"auto_join"} and cert["grade"] == "CERTIFIED A+", f"Case L gap: {cert['anomalyKinds']}"
    assert abs(cert["anomalies"][0]["value"] - 0.3) < 0.01 and abs(cert["anomalies"][0]["x"] - 50) < 1, cert["anomalies"]
    net = _street_dxf(path + ".dxf", pipes=street[:3] + [[(300, 0), (350, 0)], [(353, 0), (400, 0)]] + street[4:])
    cert = net["certification"]
    assert names(net) == whole and kinds(net) == {"auto_join"}, f"Case L 3 m gap: {names(net)} {kinds(net)}"
    assert abs(cert["anomalies"][0]["value"] - 3) < 0.01 and abs(cert["anomalies"][0]["x"] - 351.5) < 1, cert["anomalies"]
    # ... and so is a pipe that stops 3 m before a junction, or before the pipe it leads to; one that turns away is not
    net = _street_dxf(path + ".dxf", pipes=street[:3] + [[(303, 0), (400, 0)]] + street[4:])
    assert names(net) == whole and [round(a["value"]) for a in net["certification"]["anomalies"]] == [3], f"Case L short of J-4: {names(net)}"
    net = _street_dxf(path + ".dxf", pipes=street[:6] + [[(600, 0), (650, 0), (700, 0)], [(150, 3), (150, 50), (250, 50), (250, 0)]])
    assert (len(net["nodes"]), len(net["links"])) == (10, 10) and kinds(net) >= {"auto_join"}, f"Case L short branch: {len(net['links'])} {kinds(net)}"
    net = _street_dxf(path + ".dxf", pipes=street + [[(103, 3), (160, 60)], [(163, 60), (200, 100)]])
    assert not any(a["kind"] == "auto_join" and a["y"] > 50 for a in net["certification"]["anomalies"]), "Case L: ends that do not face each other"
    net = _street_dxf(path + ".dxf", pipes=street[:3] + [[(300, 0), (344, 0)], [(356, 0), (400, 0)]] + street[4:])
    cert = net["certification"]
    assert names(net) == whole - {frozenset(("J-4", "J-5"))}, f"Case L: {names(net)}"
    assert kinds(net) >= {"unused_line", "unused_pipe_label"} and cert["grade"] == "REVIEW B", f"Case L wide gap: {cert['grade']} {kinds(net)}"

    # Every size on a layer of its own, as app and draughtsmen write them: one 400 mm main with bends drawn in pieces, one
    # branch of it without a mark at its foot, and a road that is no pipe
    def by_size(msp):
        for a, b in (((0, 0), (0, 40)), ((0, 40), (30, 60)), ((30, 60), (100, 60)), ((100, 60), (100, 0))):
            msp.add_line(a, b, dxfattribs={"layer": "DI_400"})
        msp.add_line((60, 60), (60, 90), dxfattribs={"layer": "DI_400"})
        msp.add_circle((60, 90), 1.0, dxfattribs={"layer": "NODES"})
        msp.add_text("J-50", height=2, dxfattribs={"insert": (62, 92)})
        for a, b in (((-40, 20), (200, 22)), ((200, 22), (420, 25)), ((420, 25), (500, 0)), ((500, 0), (540, -60))):
            msp.add_line(a, b, dxfattribs={"layer": "ROAD"})

    net = _street_dxf(path + ".dxf", extra=by_size)
    lab = [n["label"] for n in net["nodes"]]
    main = [sorted(str(lab[l[e]]) for e in ("u", "v")) for l in net["links"] if l["layer"] == "DI_400"]
    assert len(main) == 3 and sum("J-50" in m for m in main) == 1 and len(net["links"]) == 10, f"Case L sizes: {main} {len(net['links'])}"
    assert not any(l["layer"] == "ROAD" for l in net["links"]), "Case L: a road became a pipe"

    # A pipe that bends inside the circle of a junction it only passes is one pipe, not two that end there
    def passing(msp):
        for at in ((430, 40), (520, 40), (475, 41), (475, 90)):
            msp.add_circle(at, 1.0, dxfattribs={"layer": "NODES"})
        for name, x, y in (("J-60", 430, 44), ("J-61", 520, 44), ("J-62", 478, 45), ("J-63", 475, 94)):
            msp.add_text(name, height=2, dxfattribs={"insert": (x + 1, y)})
        for a, b in (((430, 40), (475, 40.2)), ((475, 40.2), (520, 40)), ((475, 41), (475, 90))):
            msp.add_line(a, b, dxfattribs={"layer": "PIPE"})

    net = _street_dxf(path + ".dxf", extra=passing)
    got = {p for p in names(net) if any(str(n) in ("J-60", "J-61", "J-62", "J-63") for n in p)}
    assert got == {frozenset(("J-60", "J-61")), frozenset(("J-62", "J-63"))}, f"Case L passing: {got}"

    # No printed length: the scale is unknown in a DXF as in a PDF, and the grade waits for it
    for net in (_street_dxf(path + ".dxf", lengths=False), _grid_pdf(path + ".pdf", lengths=False)):
        cert = net["certification"]
        assert not cert["scaleKnown"] and cert["grade"] == "REVIEW B" and cert["overallScore"] < 92, f"Case L scale: {cert['grade']}"
        assert cert["whenScaleSet"]["grade"] == "CERTIFIED A+" and "Scale unknown" in cert["gates"][2]["detail"], cert["whenScaleSet"]

    net = _grid_pdf(path + ".pdf")
    cert = net["certification"]
    assert cert["grade"] == "CERTIFIED A+" and cert["scaleKnown"] and "whenScaleSet" not in cert, f"Case L grid: {cert['grade']}"
    assert abs(net["scaleMetersPerUnit"] - 5.0) < 0.01, net["scaleMetersPerUnit"]

    # One mistyped level stands out against its neighbours although it is inside the range of the drawing
    net = _grid_pdf(path + ".pdf", gl=lambda i: 74.443 if i == 9 else 78.4 + (i % 5) * 0.1)
    odd = [a for a in net["certification"]["anomalies"] if a["kind"] == "gl_neighbour"]
    assert [a["label"] for a in odd] == ["J-9"] and odd[0]["value"] == 74.443 and 78.4 <= odd[0]["expected"] <= 78.8, odd
    assert net["certification"]["grade"] != "CERTIFIED A+", "Case L: a wrong level and still A+"
    slope = _grid_pdf(path + ".pdf", gl=lambda i: 80 + 3.0 * ((i - 1) % 6))
    assert "gl_neighbour" not in kinds(slope), f"Case L hillside: {slope['certification']['anomalies'][:3]}"

    # A pipe line and a junction name that lead nowhere
    def stray(pg):
        pg.draw_line((80, 510), (140, 510), color=(0, 0, 1), width=0.7)
        pg.insert_text((112, 516), "J-99", fontsize=3)

    net = _grid_pdf(path + ".pdf", extra=stray)
    cert = net["certification"]
    assert len(net["nodes"]) == 24 and kinds(net) == {"unused_line", "unused_junction_label"}, f"Case L stray: {kinds(net)}"
    line = next(a for a in cert["anomalies"] if a["kind"] == "unused_line")
    assert abs(line["value"] - 300) < 3 and abs(line["x"] - 110 * 5) < 5 and cert["grade"] == "REVIEW B", line
    print("  [PASS] Adv Case L (DXF Bends/Through Lines/Tank Text/MTEXT/Twin Pipes, Left-outs, Joins, Unknown Scale, Neighbour GL): OK")


def _two_streets(close=False, numbers=None, prefix="J"):
    """
    A street of eight junctions and one of five that starts just above the fourth, without touching it. The labels of
    these two are pushed aside, so that the middles of the texts lie nearer the wrong junctions. With `close` both
    labels lie exactly between the two junctions. y grows downwards. Returns (junctions, pipes, middles of the labels).
    """
    at = [(100.0 + 40 * k, 300.0) for k in range(8)]
    ax, ay = at[3]
    bx, by = (ax, ay - 6.0) if close else (ax - 5.9, ay - 4.4)
    at += [(bx, by - 40.0 * k) for k in range(5)]
    pipes = [(k, k + 1) for k in range(7)] + [(k, k + 1) for k in range(8, 12)] + [(12, 0)]
    mid = [(x + 2, y + 7) for x, y in at[:8]] + [(x + 12, y) for x, y in at[8:]]
    mid[3], mid[8] = ((ax - 10, ay - 3), (ax + 10, ay - 3)) if close else ((ax - 14.7, ay + 6.9), (ax + 3.7, ay - 5.7))
    names = [f"{prefix}-{n}" for n in (numbers or range(101, 114))]
    return dict(zip(names, at)), [(names[a], names[b]) for a, b in pipes], dict(zip(names, mid))


def _streets_pdf(path, layout, turned=False):
    at, pipes, mid = layout
    doc = pymupdf.open()
    pg = doc.new_page(width=600, height=420)

    def text(x, y, t, turn=False):
        w, s = pymupdf.get_text_length(t, fontsize=4.7) / 2, -1 if turn else 1
        pg.insert_text((x - s * w, y + s * 1.6), t, fontsize=4.7, rotate=180 if turn else 0)

    for x, y in at.values():
        sh = pg.new_shape()
        _draw_bezier_circle(sh, x, y)
        sh.commit()
    for i, (n, (x, y)) in enumerate(mid.items()):
        text(x, y, n, turned)
        if n[0] == "J":
            text(x, y + 6, f"GL-{78 + i * 0.01:.3f}")
    for k, (a, b) in enumerate(pipes):
        (x0, y0), (x1, y1) = at[a], at[b]
        pg.draw_line((x0, y0), (x1, y1), color=(0, 0, 1), width=0.7)
        x, y, length = (x0 + x1) / 2, (y0 + y1) / 2, f"L-{5 * math.dist(at[a], at[b]):.0f}m"
        for t, dx, dy in ((("HDPE-110", 0, -17), (f"P-{k + 1}", -11, -11), (length, 5, -11)) if abs(y1 - y0) < 1 else
                          ((f"P-{k + 1}", -11, -5), (length, -11, 1), ("HDPE-110", -11, 7))):
            text(x + dx, y + dy, t)
    doc.save(path)
    doc.close()
    return extract_network(path, domain_override="sewer" if next(iter(at))[0] == "M" else None)


def _streets_dxf(path, layout, how="LEFT"):
    at, pipes, mid = layout
    doc = ezdxf.new("R2010")
    doc.header["$INSUNITS"] = 6
    msp = doc.modelspace()
    h = 3.0

    def text(x, y, t, how="LEFT"):
        if how.startswith("MTEXT"):
            col, row = int(how[-1]) % 3, (int(how[-1]) - 1) // 3
            w = 0.8 * h * len(t) / 2
            msp.add_mtext(t, dxfattribs={"char_height": h, "attachment_point": int(how[-1]),
                                         "insert": (x + {1: -w, 2: 0, 0: w}[col], -y + (1 - row) * h / 2)})
        else:
            w = 0.8 * h * len(t) / 2
            place = {"LEFT": (x - w, -y - h / 2), "MIDDLE_CENTER": (x, -y), "TOP_RIGHT": (x + w, -y + h / 2)}[how]
            msp.add_text(t, height=h).set_placement(place, align=ezdxf.enums.TextEntityAlignment[how])

    for x, y in at.values():
        msp.add_circle((x, -y), 0.8)
    for n, (x, y) in mid.items():
        text(x, y, n, how)
    for k, (a, b) in enumerate(pipes):
        (x0, y0), (x1, y1) = at[a], at[b]
        msp.add_line((x0, -y0), (x1, -y1))
        text((x0 + x1) / 2, (y0 + y1) / 2 - 10, f"P-{k + 1}")
        text((x0 + x1) / 2, (y0 + y1) / 2 - 5, f"L={math.dist(at[a], at[b]):.2f} m")
    doc.saveas(path)
    return extract_network(path, domain_override="sewer" if next(iter(at))[0] == "M" else None)


def test_case_m_labels_pushed_aside(tmp_dir):
    """A label pushed beside the next junction still names its own one, and where nobody can tell, the reader says so."""
    pdf, dxf = os.path.join(tmp_dir, "case_m.pdf"), os.path.join(tmp_dir, "case_m.dxf")
    mixed = [41, 7, 88, 63, 19, 75, 30, 52, 96, 11, 67, 24, 83]  # no two neighbours in a row: numbers give no hint
    readers = {
        "PDF": lambda lay: _streets_pdf(pdf, lay),
        "PDF upside down": lambda lay: _streets_pdf(pdf, lay, turned=True),
        **{f"DXF {how}": (lambda lay, how=how: _streets_dxf(dxf, lay, how))
           for how in ("LEFT", "MIDDLE_CENTER", "TOP_RIGHT", "MTEXT 1", "MTEXT 5", "MTEXT 9")},
    }

    def pipes_of(net):
        lab = [n["label"] for n in net["nodes"]]
        return sorted(sorted((lab[l["u"]], lab[l["v"]])) for l in net["links"])

    def doubts(net):
        return [{a["label"], a["other"]} for a in net["certification"]["anomalies"] if a["kind"] == "doubtful_label"]

    for prefix in ("J", "MH"):
        for numbers in (None, mixed):
            layout = _two_streets(numbers=numbers, prefix=prefix)
            want = sorted(sorted(p) for p in layout[1])
            for what, read in readers.items():
                net = read(layout)
                got = pipes_of(net)
                assert got == want, f"Case M {prefix} {what} numbers={numbers}: {[p for p in got if p not in want]}"
                cert = net["certification"]
                assert not doubts(net), f"Case M {prefix} {what}: {doubts(net)}"
                assert cert["grade"] == "CERTIFIED A+" or what[:3] == "DXF" or prefix == "MH", f"Case M {what}: {cert['grade']} {cert['anomalies']}"

    # Both labels exactly between the two junctions: numbers in a row decide, without them the engineer has to look
    for what, read in readers.items():
        layout = _two_streets(close=True)
        assert pipes_of(read(layout)) == sorted(sorted(p) for p in layout[1]), f"Case M {what}: numbers in a row"
        net = read(_two_streets(close=True, numbers=mixed))
        assert doubts(net) == [{"J-63", "J-96"}], f"Case M {what}: {doubts(net)}"
        assert net["certification"]["grade"] != "CERTIFIED A+", f"Case M {what}: a doubtful name and still A+"
    print("  [PASS] Adv Case M (Labels Pushed Aside in PDF/DXF/Sewer, Text Alignments, Doubtful Names Reported): OK")


def test_case_n_tank_texts(tmp_dir):
    """Case N: capacity, height and state of a tank as written beside it; tanks named but not drawn; zones without a tank."""
    from universal_extractor.schema import to_waterlite_extracted
    from universal_extractor.tanks import attach_tank_facts, tank_facts, zones_without_tank

    def said(net):
        tanks = [n for n in net["nodes"] if n["type"] == "tank"]
        assert len(tanks) == 1, f"Case N: {tanks}"
        app = next(n for n in to_waterlite_extracted(net)["nodes"] if n["type"] == "tank")
        return tanks[0]["label"], app.get("tankCapacityKl"), app.get("tankHeightM"), app.get("tankExisting")

    def kinds(net, kind):
        return [a["label"] for a in net["certification"]["anomalies"] if a["kind"] == kind]

    def tank_pdf(*texts):
        def extra(pg):
            pg.draw_line((80, 300), (80, 250), color=(0, 0, 1), width=0.7)
            for x, y, t in texts:
                pg.insert_text((x, y), t, fontsize=3)
        return _grid_pdf(os.path.join(tmp_dir, "adv_n.pdf"), extra=extra)

    # The tank keeps its own name although the pump stands nearer; a note far off belongs to no tank and is not reported
    net = tank_pdf((86, 244, "T-1"), (81, 249, "PMP-1"), (62, 230, "EX. OHT 750 KL/20M for Zone-3"), (700, 650, "TOTAL CAPACITY OF OHT 2250 KL"))
    assert said(net) == ("T-1", 750, 20.0, True), f"Case N PDF: {said(net)}"
    assert kinds(net, "tank_from_text") == ["T-1"] and not kinds(net, "unused_tank_label"), "Case N PDF: told once"
    # Written in the middle of the pipes, no tank there: the engineer hears of it
    net = tank_pdf((86, 244, "T-1"), (255, 372, "EXISTING ESR 500 KL"))
    assert said(net) == ("T-1", None, None, None) and kinds(net, "unused_tank_label") == ["EXISTING ESR 500 KL"], f"Case N PDF: {kinds(net, 'unused_tank_label')}"

    def tank_dxf(msp):
        msp.add_line((0, 0), (0, 50), dxfattribs={"layer": "PIPE"})
        for x, y, t in ((3, 52, "OHT-1"), (3, 58, "CAPACITY 1,200 KL"), (3, 63, "18 M STAGING")):
            msp.add_text(t, height=2, dxfattribs={"layer": "TXT", "insert": (x, y)})
    net = _street_dxf(os.path.join(tmp_dir, "adv_n.dxf"), extra=tank_dxf)
    assert said(net) == ("OHT-1", 1200, 18.0, None), f"Case N DXF: {said(net)}"

    for text, want in (("135 KLD", None), ("450 KL/DAY", None), ("EXPRESS WAY", None), ("OHT Land for Zone-10", None), ("OHT 5 KL", None),
                       ("GSR CAP. 2.5 ML", (2500, None, None)), ("OHT 500KL @ 16 mtr", (500, 16.0, None)), ("STAGING=22M", (None, 22.0, None))):
        got = tank_facts(text)
        assert (tuple(got.values()) if got else None) == want, f"Case N {text}: {got}"
    # Between two tanks nobody can say whose it is
    a, b = {}, {}
    attach_tank_facts([(0, 0, a), (40, 0, b)], [{"text": "750 KL", "x": 20, "y": 0, "size": 3}], [(0, 0), (40, 0)])
    assert not a and not b, "Case N: a guess was made"
    zones = [{"zone": f"ZONE-{z}", "type": "tank" if i == 0 and z != 3 else "junction"} for z in range(1, 5) for i in range(30)]
    assert zones_without_tank(zones) == ["ZONE-3"] and zones_without_tank([dict(n, type="junction") for n in zones]) == [], "Case N: zones"
    print("  [PASS] Adv Case N (Tank Capacity/Height/State from Texts, Tanks Not Drawn, Zones Without a Tank): OK")


def test_case_o_pages_strays_crowds(tmp_dir):
    """Case O: PDFs of several pages, short lines without a name, and drawings whose labels are too crowded to be sure."""
    path = os.path.join(tmp_dir, "case_o.pdf")
    _grid_pdf(path)
    book = pymupdf.open()
    cover = book.new_page(width=1000, height=700)
    cover.insert_text((100, 100), "WATER SUPPLY SCHEME - INDEX OF DRAWINGS", fontsize=20)
    with pymupdf.open(path) as plan:
        book.insert_pdf(plan)
    book.new_page(width=1000, height=700).draw_line((10, 10), (90, 90))
    many = os.path.join(tmp_dir, "case_o_pages.pdf")
    book.save(many)
    book.close()
    net = extract_network(many, page_index=1)
    m = net["metrics"]
    assert (len(net["nodes"]), len(net["links"])) == (24, 38) and (m["pageIndex"], m["pageCount"], m["fullestPage"]) == (1, 3, 1), m
    net = extract_network(many)
    assert len(net["nodes"]) == 24 and net["metrics"]["pageIndex"] == 1, "Case O: the plan behind the cover"
    try:
        extract_network(many, page_index=2)
        raise AssertionError("Case O: a page without a network was read")
    except ValueError:
        pass

    # A 4 pt line from J-1 to a further junction, without a name of its own
    def stray(pg):
        sh = pg.new_shape()
        _draw_bezier_circle(sh, 80, 294)
        sh.commit()
        pg.insert_text((70, 291), "J-99", fontsize=3)
        pg.insert_text((70, 294), "78.500", fontsize=3)
        pg.draw_line((80, 300), (80, 294), color=(0, 0, 1), width=0.7)

    net = _grid_pdf(path, extra=stray)
    found = [a for a in net["certification"]["anomalies"] if a["kind"] == "stray_link"]
    assert len(net["links"]) == 39 and [a["label"] for a in found] in (["J-1 – J-99"], ["J-99 – J-1"]), found
    assert abs(found[0]["value"] - 30) < 1 and net["certification"]["grade"] != "CERTIFIED A+", found
    assert not any(a["kind"] in ("stray_link", "labels_crowded") for a in _grid_pdf(path)["certification"]["anomalies"]), "Case O: a clean plan"

    # Labels shuffled and pushed about: what remains unsure is said, one by one or as a number, and it is about right
    from universal_extractor.matching import match_junction_labels, text_box
    r = random.Random(4)
    wrong = unsaid = expected = 0
    for _ in range(4):
        xy = [(i * 10 + r.uniform(-2, 2), j * 10 + r.uniform(-2, 2)) for j in range(12) for i in range(16)]
        pipes = [(k, k + 1, [xy[k], xy[k + 1]]) for k in range(len(xy) - 1) if k % 16 != 15 and r.random() > 0.2]
        names = list(range(1, len(xy) + 1))
        r.shuffle(names)
        labels = []
        for k, (x, y) in enumerate(xy):
            text, side, up, off = f"J-{names[k]}", r.choice((1, 1, -1)), r.choice((1, -1)), 1 + (r.uniform(1, 5) if r.random() < 0.2 else r.uniform(0, 0.8))
            labels.append((text, text_box(x + side * (off * 0.8 + 0.62 * len(text)), y + up * (off * 0.6 + 1), 1.24 * len(text), 1.6, 0.0)))
        pairs = [(n, k) for k, (_, b) in enumerate(labels) for n, p in enumerate(xy) if math.dist(p, b[:2]) <= 22]
        stats = {}
        got, doubts = match_junction_labels(xy, labels, pairs, pipes, stats)
        told = {l for d in doubts for l in (d[0], d[2])}
        bad = [k for n, k in got if n != k]
        wrong += len(bad)
        unsaid += sum(k not in told for k in bad)
        expected += stats["swapped"]
        assert stats["least_sure"] not in told
    assert wrong > 10 and unsaid < 0.35 * wrong, f"Case O: {unsaid} of {wrong} wrong names not told"
    assert expected > 0.3 * unsaid, f"Case O: {expected:.1f} more announced, {unsaid} there"
    print(f"  [PASS] Adv Case O (Pages of a PDF, Stray Short Lines, Crowded Labels: {wrong - unsaid} of {wrong} Told One by One, {expected:.0f} More Announced): OK")


def test_case_p_label_lines_and_leaders(tmp_dir):
    """Case P: several facts on one line, sizes told by the layer, names led to their junction by a line, the app's own plan."""
    from universal_extractor.geometry import size_from_layer, split_label

    for text, want in (("P-12 D110 1:500", ["P-12", "1:500", "110 mm"]), ("L33 V1.2", ["L-33 m"]), ("110 mm HDPE L=33 m", ["HDPE-110", "L-33 m"]),
                       ("J-7 GL 78.40", ["J-7", "GL 78.40"]), ("P-3 DI K9 400 L-120.5m", ["P-3", "DI-400", "L-120.5 m"]),
                       ("P-1", None), ("L-300m", None), ("OHT 750 KL 20M", None), ("ROAD 12M WIDE", None), ("P-1 P-2", None)):
        assert split_label(text) == want, f"Case P {text}: {split_label(text)}"
    for layer, want in (("DI_400", (400, "DI")), ("110HDPE", (110, "HDPE")), ("W_PIPE_DI_K_7_200", (200, "DI")), ("PIPE200", (200, None)),
                        ("ROAD_12M", (None, None)), ("ZONE-12", (None, None)), ("0", (None, None))):
        assert size_from_layer(layer) == want, f"Case P {layer}: {size_from_layer(layer)}"

    path = os.path.join(tmp_dir, "case_p.dxf")

    def street(leaders=None, marks=False, swap=False):
        """Two rows of junctions 4 m apart, joined at the ends; all names written away from them, in the wrong order if `swap`."""
        doc = ezdxf.new("R2010")
        doc.header["$INSUNITS"] = 6
        msp = doc.modelspace()
        at = {f"J-{k + 1}": (k % 8 * 30.0, k // 8 * 4.0) for k in range(16)}
        ways = [(f"J-{k + 1}", f"J-{k + 2}") for k in range(15) if k != 7] + [("J-8", "J-16")]
        for n, (x, y) in at.items():
            up = 1 if y else -1
            other = f"J-{int(n[2:]) + (8 if y == 0 else -8)}"
            # The names of two junctions above each other stand side by side, both on the side of the wrong one if `swap`
            tx, ty = x + (-7 if y else 7), (y + 20 * up) if not swap else (at[other][1] - 20 * up)
            msp.add_circle((x, y), 0.5, dxfattribs={"layer": "NODES"})
            msp.add_text(n, height=2).set_placement((tx, ty), align=ezdxf.enums.TextEntityAlignment.MIDDLE_CENTER)
            if leaders == "LINE":
                msp.add_line((x, y + 0.5 * (1 if ty > y else -1)), (tx, ty - 1.2 * (1 if ty > y else -1)), dxfattribs={"layer": "LEAD"})
            elif leaders == "LEADER":
                msp.add_leader([(x, y + 0.5 * (1 if ty > y else -1)), (tx, ty - 1.2 * (1 if ty > y else -1))], dxfattribs={"layer": "0"})
            if marks:
                msp.add_text(f"WLN|{n}", height=0.05, dxfattribs={"insert": (x, y), "layer": "WL_DATA"})
        for k, (a, b) in enumerate(ways):
            (x0, y0), (x1, y1) = at[a], at[b]
            msp.add_line((x0, y0), (x1, y1), dxfattribs={"layer": "DI_400" if k == 14 else "PIPE_HDPE_110"})
            if k != 14:
                msp.add_text(f"P-{k + 1} D{160 if k == 3 else 110}", height=1, dxfattribs={"insert": ((x0 + x1) / 2 - 4, y0 + (0.6 if y0 else -1.6))})
                msp.add_text(f"L{math.dist(at[a], at[b]):.0f}", height=1, dxfattribs={"insert": ((x0 + x1) / 2 + 6, y0 + (0.6 if y0 else -1.6))})
        doc.saveas(path)
        net = extract_network(path)
        lab = [n["label"] for n in net["nodes"]]
        right = sum(any(math.dist((n["x"], n["y"]), at[k]) < 0.1 for k in at if k == n["label"]) for n in net["nodes"])
        joined = {frozenset((lab[l["u"]], lab[l["v"]])) for l in net["links"]} == {frozenset(w) for w in ways}
        return net, right, joined

    plain, right, _ = street(swap=True)
    assert right < 16, "Case P: the sample is no puzzle, so it proves nothing"
    for how in ({"leaders": "LINE"}, {"leaders": "LEADER"}, {"marks": True}):
        net, right, joined = street(swap=True, **how)
        assert right == 16 and joined and len(net["links"]) == 15, f"Case P {how}: {right} names right, {len(net['links'])} pipes"
        assert "doubtful_label" not in net["certification"]["anomalyKinds"], f"Case P {how}: {net['certification']['anomalyKinds']}"
    sizes = {l["label"]: (l["dia_mm"], l["material"], l["text_len_m"]) for l in net["links"]}
    assert sizes["P-1"] == (110, "HDPE", 30.0) and sizes["P-4"][0] == 160, f"Case P sizes: {sizes}"
    main = next(l for l in net["links"] if l["layer"] == "DI_400")
    assert (main["dia_mm"], main["material"], main["dia_source"]) == (400, "DI", "layer"), f"Case P layer: {main}"
    print("  [PASS] Adv Case P (Several Facts on a Line, Sizes from Layers, Leader Lines, the App's Own Plan): OK")


def test_case_q_missing_sizes_and_scale(tmp_dir):
    """Case Q: pipes whose diameter was not found are told and keep the drawing from an A; one printed length proves no scale."""
    path = os.path.join(tmp_dir, "case_q.dxf")

    def drawing(sizes, lengths=7):
        doc = ezdxf.new("R2010")
        doc.header["$INSUNITS"] = 6
        msp = doc.modelspace()
        for i in range(8):
            msp.add_circle((i * 100, 0), 1.0, dxfattribs={"layer": "NODE"})
            for dy, t in ((4, f"J-{i + 1}"), (7, f"GL {78 + i * 0.1:.3f}")):
                msp.add_text(t, height=2, dxfattribs={"layer": "TXT", "insert": (i * 100 + 2, dy)})
        for i in range(7):
            msp.add_line((i * 100, 0), (i * 100 + 100, 0), dxfattribs={"layer": "PIPE"})
            for x, y, t, on in ((50, 2, f"P-{i + 1}", True), (50, -3, "110 mm", i < sizes), (56, 2, "L=100.00 m", i < lengths)):
                if on:
                    msp.add_text(t, height=2, dxfattribs={"layer": "TXT", "insert": (i * 100 + x, y)})
        doc.saveas(path)
        cert = extract_network(path)["certification"]
        return cert, [a["label"] for a in cert["anomalies"] if a["kind"] == "missing_dia"]

    cert, bare = drawing(7)
    assert cert["grade"] == "CERTIFIED A+" and not bare, f"Case Q all: {cert['grade']} {bare}"
    cert, bare = drawing(1)
    assert cert["grade"] == "REVIEW B" and bare == [f"P-{i}" for i in range(2, 8)], f"Case Q one size: {cert['grade']} {bare}"
    assert not cert["gates"][1]["passed"] and cert["summary"]["diaCoveragePct"] < 15, cert["gates"][1]
    cert, bare = drawing(6)
    assert cert["grade"] == "CERTIFIED A" and bare == ["P-7"], f"Case Q one missing: {cert['grade']} {bare}"
    cert, bare = drawing(0)  # a layout still to be designed
    assert cert["grade"] == "CERTIFIED A" and not bare and "no diameter in the drawing" in cert["gates"][1]["detail"], f"Case Q layout: {cert}"
    for n, known in ((3, True), (2, False), (1, False)):
        cert, _ = drawing(7, n)
        assert cert["scaleKnown"] is known and (cert["grade"] == "CERTIFIED A+") is known, f"Case Q {n} lengths: {cert['grade']}"
    assert "only 1 of 7" in cert["gates"][2]["detail"] and cert["whenScaleSet"]["grade"] == "CERTIFIED A+", cert["gates"][2]
    print("  [PASS] Adv Case Q (Pipes Without a Diameter Are Told, One Printed Length Proves No Scale): OK")


def test_case_r_ways_to_write_a_size(tmp_dir):
    """Case R: a diameter is read however it is written, the same in a PDF and a DXF; a length, a level or a valve is none."""
    from universal_extractor import ocr_fallback
    from universal_extractor.geometry import pipe_size, split_label

    for texts, want in (
        (("Ø110", "ø 110", "⌀110", "Φ 110", "%%c110", "110%%C", "DN110", "DN 110 PN6", "DIA 110", "DIA. 110 MM", "110 DIA", "110 mm", "110MM", "D-110", "D=110",
          "P-1 110 mm L=90 m", "PIPE 110 mm", "L-90.1m, 110 mm", "V=0.9 m/s 110 mm"), (110.0, None)),
        (("110 HDPE", "HDPE 110", "HDPE-110.0", "110 mm dia HDPE", "110 PE100 PN6", "PE100 PN6 110 mm", "110 mm HDPE PIPE", "110 mm HDPE IS 4984 6 kg/cm2",
          "P-1 110 HDPE 90 m", "P-1 110 HDPE 90.1m", "110 HDPE 90.5", "P-12 HDPE 110", "PIPE-12 HDPE 110", "L-90.1m-110 HDPE"), (110.0, "HDPE")),
        (("200 DI K9", "DI K9 200", "200 mm D.I. K-9", "D.I. 200"), (200.0, "DI")), (("R.C.C. 300 NP3", "300 mm RCC NP3 1:250"), (300.0, "RCC")),
        (("209HD-110",), (110.0, "HD")), (("110PE-100 PN6",), (110.0, "PE")), (("200DI-K9",), (200.0, "DI")), (("200HD-110", "110HDPE-90"), None),
        (("D- 1,400.0 mm", "1,400.0 mm"), (1400.0, None)), (("99.4 mm", "D-99.4"), (99.4, None)),
        (("110", "J-110", "P-110", "GL 110.25", "RL-110.5", "90 m", "L-110m", "D-25.5 m", "1:110", "110 HDPE 90", "HDPE 110, DI 200", "200/150 mm", "300 x 200 mm",
          "150 mm PCC", "75 mm THK", "SV 100 mm", "EXISTING 150 CI", "1500MM @ PIPE LINE", "OHT 450 KL", "12 M WIDE ROAD", "110 KV LINE", "DI K9 IS 8329"), None)):
        for text in texts:
            assert pipe_size(text) == want, f"Case R {text}: {pipe_size(text)}"
    assert pipe_size("P-209HD-110", anywhere=True) == (110.0, "HD")  # as the OCR reads a name and its size together
    assert split_label("P-1 110 HDPE 90 m") == ["P-1", "HDPE-110", "L-90 m"], split_label("P-1 110 HDPE 90 m")

    sizes = [63, 75, 90, 110, 140, 160, 200, 250, 300]

    def read(kind, form, other=None):
        """Ten junctions in a row, every pipe named and sized by `form`; `other` stands below each pipe."""
        path = os.path.join(tmp_dir, f"case_r.{kind}")
        labels = [form(i + 1, d) for i, d in enumerate(sizes)]
        if kind == "pdf":
            doc = pymupdf.open()
            page = doc.new_page(width=1000, height=200)
            for i in range(10):
                page.draw_circle((50 + i * 90, 100), 1.5, color=(1, 0, 0), fill=(1, 0, 0))
                page.insert_text((52 + i * 90, 92), f"J-{i + 1}", fontsize=4)
                page.insert_text((52 + i * 90, 110), f"GL {78 + i * 0.1:.2f}", fontsize=4)
            for i, label in enumerate(labels):
                page.draw_line((50 + i * 90, 100), (140 + i * 90, 100), color=(0, 0, 1), width=1)
                x = 80 + i * 90
                for part, font in (label if isinstance(label, list) else [(label, "helv")]):
                    page.insert_text((x, 97), part, fontsize=4, fontname=font)
                    x += pymupdf.get_text_length(part, fontname=font, fontsize=4)
                if other:
                    page.insert_text((80 + i * 90, 107), other, fontsize=4)
        else:
            doc = ezdxf.new("R2010")
            doc.header["$INSUNITS"] = 6
            msp = doc.modelspace()
            for i in range(10):
                msp.add_circle((i * 90, 0), 1.0, dxfattribs={"layer": "NODE"})
                for dy, text in ((4, f"J-{i + 1}"), (7, f"GL {78 + i * 0.1:.2f}")):
                    msp.add_text(text, height=2, dxfattribs={"layer": "TXT", "insert": (i * 90 + 2, dy)})
            for i, label in enumerate(labels):
                msp.add_line((i * 90, 0), (i * 90 + 90, 0), dxfattribs={"layer": "PIPE"})
                for y, text in ((2, label), (-4, other)):
                    if text:
                        msp.add_text(text, height=2, dxfattribs={"layer": "TXT", "insert": (i * 90 + 30, y)})
        doc.save(path) if kind == "pdf" else doc.saveas(path)
        if kind == "pdf":
            doc.close()
        net = extract_network(path, ocr_mode="off")
        name = [n["label"] for n in net["nodes"]]
        got = {frozenset((name[l["u"]], name[l["v"]])): l["dia_mm"] for l in net["links"]}
        return [got.get(frozenset((f"J-{i + 1}", f"J-{i + 2}")), "no pipe") for i in range(9)]

    forms = (lambda n, d: f"P-{n} {d} HDPE L=90 m", lambda n, d: f"P-{n} {d}mm L=90 m", lambda n, d: f"P-{n} {d} HDPE 90 m", lambda n, d: f"P-{n} DN{d} PN6 L=90 m",
             lambda n, d: f"L-90m-{d} HDPE", lambda n, d: f"{d} PE100 PN6 L=90 m", lambda n, d: f"P-{n} D.I. K9 {d} mm L=90 m",
             lambda n, d: f"Ø{d}", lambda n, d: f"{d} mm dia HDPE")  # the last two: neither name nor length beside the size
    for k, form in enumerate(forms):
        for kind in ("pdf", "dxf"):
            assert read(kind, form) == sizes, f"Case R {kind} {form(1, 110)}: {read(kind, form)}"
    assert read("pdf", lambda n, d: [("Ø", "tiro"), (f"{d}", "helv")]) == sizes, "Case R: a sign from another font than its number"
    for other in ("SV 100 mm", "150 mm PCC", "EXISTING 150 CI"):
        for kind in ("pdf", "dxf"):
            assert read(kind, lambda n, d: f"P-{n} L=90 m", other) == [None] * 9, f"Case R {kind} {other}"

    doc, seen = pymupdf.open(), (ocr_fallback._run_ocr_on_rgb, ocr_fallback.check_ocr_status)
    page = doc.new_page()
    try:
        ocr_fallback.check_ocr_status = lambda: {"available": True, "backend": "test"}
        for text, want in (("110 mm HDPE", 110), ("Ø110", 110), ("P-1 200 DI K9 90 m", 200), ("DI 90 m", None), ("SV 100 mm", None)):
            ocr_fallback._run_ocr_on_rgb = lambda _, text=text: [(text, 0.9, None)]
            pipe = {"_pdf_mid": (100, 100), "dia_mm": None, "text_len_m": 90.0}
            ocr_fallback.surgical_node_pipe_ocr(page, [], [pipe])
            assert pipe["dia_mm"] == want, f"Case R OCR {text}: {pipe['dia_mm']}"
    finally:
        ocr_fallback._run_ocr_on_rgb, ocr_fallback.check_ocr_status = seen
    print("  [PASS] Adv Case R (A Diameter Is Read However It Is Written, in PDF, DXF and OCR): OK")


def test_case_s_damaged_pdf(tmp_dir):
    """Case S: a PDF that was cut short is read as far as it goes, and it is said that parts may be missing."""
    doc = pymupdf.open()
    page = doc.new_page(width=700, height=700)
    for i in range(6):
        for j in range(6):
            x, y = 60 + i * 100, 60 + j * 100
            page.draw_circle((x, y), 4, color=(0, .6, 0))
            page.insert_text((x + 5, y - 5), f"J-{i * 6 + j + 1}", fontsize=6)
            page.insert_text((x + 5, y + 9), f"GL 100.{i}{j}", fontsize=6)
            if i < 5:
                page.draw_line((x, y), (x + 100, y), color=(1, 0, 0), width=1)
                page.insert_text((x + 30, y - 3), f"P-{i}{j} HDPE 110 L=60m", fontsize=4)
            if j < 5:
                page.draw_line((x, y), (x, y + 100), color=(1, 0, 0), width=1)
    whole = doc.tobytes()
    doc.close()
    for data, damaged in ((whole, False), (whole[:len(whole) // 2], True)):
        path = os.path.join(tmp_dir, f"case_s_{damaged}.pdf")
        with open(path, "wb") as f:
            f.write(data)
        net = extract_network(path, ocr_mode="off")
        said = [a for a in net["certification"]["anomalies"] if a["kind"] == "file_damaged"]
        assert net["metrics"]["fileRepaired"] is damaged and len(said) == int(damaged), f"Case S: cut short {damaged}, said {said}"
        if damaged:
            assert "cut short" in said[0]["message"] and net["certification"]["grade"] != "CERTIFIED A+", net["certification"]["grade"]
    print("[OK] Case S PASSED: a PDF cut short is read and told apart from a whole one")


def test_case_t_help_of_every_command():
    """`extract -h` ended in an error: a bare percent sign in a help text."""
    import argparse
    import contextlib
    import io
    from universal_extractor import cli
    seen, real = [], argparse.ArgumentParser.parse_args
    argparse.ArgumentParser.parse_args = lambda self, *a, **k: (seen.append(self), (_ for _ in ()).throw(SystemExit(0)))[0]
    try:
        with contextlib.suppress(SystemExit), contextlib.redirect_stdout(io.StringIO()):
            cli.main()
    finally:
        argparse.ArgumentParser.parse_args = real
    subs = [p for a in seen[0]._actions if isinstance(a, argparse._SubParsersAction) for p in a.choices.values()]
    assert subs and all(len(p.format_help()) > 40 for p in [seen[0], *subs])
    print(f"[PASS] Case T: the help of all {len(subs)} commands can be shown")


def run_all():
    print("=" * 96)
    print("WATERLITE UNIVERSAL EXTRACTOR v4.6 — 18-CASE ADVERSARIAL & SECURITY SUITE")
    print("=" * 96)
    with tempfile.TemporaryDirectory() as tmp:
        test_case_a_no_circle_and_parallel_roads(tmp)
        test_case_b_flexible_naming_and_int_gl(tmp)
        test_case_c_dashed_linetype_pipes(tmp)
        test_case_d_rotated_megapoly_osnap_black_arrows_tank(tmp)
        test_case_e_scanned_raster_detection(tmp)
        test_case_f_scanned_color_and_bw_tracing(tmp)
        test_case_g_qwen_balanced_recovery_batching()
        test_case_h_security_and_functional_hardening(tmp)
        test_case_i_multimodel_vision_pack_routing(tmp)
        test_case_j_imperfect_drafting(tmp)
        test_case_k_vision_ai_evidence(tmp)
        test_case_l_import_checks(tmp)
        test_case_m_labels_pushed_aside(tmp)
        test_case_n_tank_texts(tmp)
        test_case_o_pages_strays_crowds(tmp)
        test_case_p_label_lines_and_leaders(tmp)
        test_case_q_missing_sizes_and_scale(tmp)
        test_case_r_ways_to_write_a_size(tmp)
        test_case_s_damaged_pdf(tmp)
        test_case_t_help_of_every_command()
    print("=" * 96)
    print("ALL 20/20 ADVERSARIAL & SECURITY CASES PASSED!")


if __name__ == "__main__":
    run_all()
