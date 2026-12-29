"""The front pages of the water DPR workbook (dpr.py) laid out as the final approved Riverside water DPR (U.P. Jal
Nigam, AMRUT 2.0, the 443 scanned pages; user request 7-Nov-2026: page by page as that DPR):

    Cover                       p20   the title page: U.P. Jal Nigam (Urban), the scheme, the programme, estimated
                                      cost, O&M cost, the Executive Engineer
    Checklist                   p21-23 (more.checklist)
    Certificate                 p24
    Coverage                    p25
    Title - Index, Index        p35, p36
    Title - Salient, Salient feature   p37, p38-41: one sheet of four pages (user decision 7-Nov-2026), laid out
                                      as the user's example (the Elmwood DPR's salient features, 7-Nov-2026)
    Title - Project Report      p42
    Title - Financial           p43   (Form J Com. and the rest follow)

Each page heads with the scheme, DISTRICT- ..., UNDER ... PROGRAMME over a double rule (head); a title page is one
sheet with the part's name in a framed page (divider). The texts come from sheet Project by formula.

    write(B)    after the abstracts, O&M and economics (B.FJ, Economics) and the technical sheets
"""

import math

from openpyxl.styles import Alignment, Font
from openpyxl.utils import get_column_letter, range_boundaries
from openpyxl.worksheet.pagebreak import Break

from . import more, spec
from .base import size_key

TITLES = [("Title - Index", "INDEX"), ("Title - Salient", "SALIENT FEATURES"),
          ("Title - Project Report", "PROJECT REPORT"), ("Title - Financial", "FINANCIAL STATEMENT"),
          ("Title - Economics", "ECONOMICS"), ("Title - Technical", "TECHNICAL STATEMENT"),     # p59, p67
          ("Title - Civil", "ESTIMATES\n(CIVIL WORKS)"), ("Title - E&M", "ESTIMATES\n(E&M WORKS)"),  # p202, p318
          ("Title - Unit", "UNIT\nESTIMATE"), ("Title - SOR", "SOR")]                               # p381, p440
PIPE_HEADS = {"HDPE": "HDPE (PE-100) PN-6", "DI": "D.I. K-7 Pipe", "DI K9": "D.I. K-9 Pipe"}    # p40


def head(B, ws, ncols, heading=None):
    """The page head of the DPR (p24, p38; spec rules/dpr_sheets/page_head.json): the scheme, DISTRICT- ...,
    UNDER ... PROGRAMME over a double rule, the heading underlined. Returns the next free row."""
    return spec.page_head(B, ws, ncols, heading, {"PR": B.PR})


def divider(B, name, text):
    """A title page (p35, p37, p42, p43): the part's name, large, in a framed A4 page - spec title_page.json."""
    ws = spec.write(B, spec.load("title page"), {"name": name, "text": text})
    B.keep_look.add(name)
    return ws


def cover(B):
    """The title page (p20) - spec cover.json."""
    ws = spec.write(B, spec.load("Cover"), {"PR": B.PR, "FJ": B.FJ})
    B.keep_look.add("Cover")
    return ws


# The sheets that show the cost: row 4, between their heading and their table, is free
COST_SHEETS = ("Form J Com.", "ABS Com", "Form J Civil", "ABS Civil", "Form J E&M", "ABS E&M", "Breakup", "5Yr O&M Com", "Economics")


def not_final(wb, notes):
    """A DPR of a network without a design, of an old design or of one that fails looks as finished as any other: its
    cover, the Project sheet and the abstracts of cost say in red that it is not, and so does the head of every printed
    page. notes: [{hi, en}], empty for a DPR that may be sent."""
    if not notes:
        return
    red = Font(name="Times New Roman", size=12, bold=True, color="C00000")
    say = " ".join(n["en"] for n in notes)

    def put(ws, row, last, text):
        c = ws.cell(row, 1, text)
        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=last)
        c.font, c.alignment = red, Alignment(horizontal="center", vertical="center", wrap_text=True)
        width = sum(ws.column_dimensions[get_column_letter(k)].width or 8.43 for k in range(1, last + 1))
        ws.row_dimensions[row].height = 16 * sum(math.ceil(len(t) * 1.25 / width) for t in text.split("\n")) + 4
    put(wb["Cover"], 1, 8, say + "\n" + " ".join(n["hi"] for n in notes))
    put(wb["Project"], 3, 4, say)
    for name in COST_SHEETS:
        ws = wb[name]
        put(ws, 4, range_boundaries(ws.print_area.split("!")[-1].replace("$", ""))[2], say)
    for ws in wb.worksheets:
        ws.oddHeader.center.text, ws.oddHeader.center.size, ws.oddHeader.center.color = "DRAFT - NOT A FINAL COST", 11, "C00000"
        ws.page_margins.header = min(ws.page_margins.header, 0.15)


def certificate(B):
    """The certificate (p24) - spec certificate.json."""
    return spec.write(B, spec.load("Certificate"), {"PR": B.PR})


def coverage(B):
    """Coverage status of the household water connections (p25) - spec coverage.json."""
    spec.write(B, spec.load("Coverage"), {"PR": B.PR})


def index(B):
    """The index (p36): the parts with their page numbers (to be filled on printing) - spec index.json."""
    spec.write(B, spec.load("Index"), {"PR": B.PR})


def _split(n, k):
    """k columns shared by n parts, the larger first: [2, 2, 2, 1, 1] for 5 in 8."""
    q_, r_ = divmod(k, n)
    return [q_ + (1 if i < r_ else 0) for i in range(n)]


def salient(B):
    """Salient features as the user's example (salient feature example.xlsx / .pdf of 7-Nov-2026, the Elmwood DPR's,
    and the Riverside water DPR p38-41) - spec salient_feature.json; here its values: the zones, the rising main's
    sizes, the pipes; a page break before 6 (clear water demand), the page set as the example."""
    PR, T1, info, S = B.PR, B.T1, B.info, B.S
    zs = [z["name"] for z in info["zones"]]
    tot = T1["total"]
    yrs = [PR["base_year"], PR["mid_year"], PR["design_year"]]
    labels = ("Initial stage", "Middle stage", "Design stage")
    keys = ("city_base", "city_mid", "city_design")
    ctx = {"PR": PR, "yrs": yrs, "tot": tot, "fire": T1["fire_col"], "nz2": len(zs) + 2,
           "city_rows": [{"lab": labels[i], "yr": yrs[i], "p": f"={PR[keys[i]]}",
                          "f": f"=ROUND({PR[keys[i]]}*{PR['floating']},0)"} for i in range(3)],
           "proj_rows": [{"lab": labels[i], "yr": yrs[i], "p": f"=T1!{'DEF'[i]}{tot}", "f": f"=T1!{'GHI'[i]}{tot}"}
                         for i in range(3)],
           "zones": [{"name": z, "row": T1["rows"][z], "y": B.SUM["first"] + i} for i, z in enumerate(zs)],
           "bulk": any(z.get("bulk_kld") for z in info["zones"])}
    # the rising main: the sizes (at most 8) share the columns E-L, the larger first
    tws = [t for t in ((info.get("rising") or {}).get("tws") or []) if t.get("size")]
    rmt = getattr(B, "RMT_ROWS", None)
    ctx["rm"] = bool(tws and rmt)
    if ctx["rm"]:
        sizes = sorted({t["size"] for t in tws}, key=lambda s_: (size_key(s_)[1], s_))[:8]
        a, b = rmt
        bp = S["civil"]["rm_bypass_m"]
        spans, c0 = [], 5
        for w in _split(len(sizes), 8):
            spans.append((c0, c0 + w - 1))
            c0 += w
        ctx["rm_cls"] = " / ".join(sorted({("DI K9" if t.get("cls") == "K9" else size_key(t["size"])[0] + (
            " K-7" if size_key(t["size"])[0] == "DI" else "")) for t in tws}))
        ctx["spans"] = [{"s0": B.col(s0), "s1": B.col(s1), "label": f"{size_key(sz)[1]}mm Dia",
                         "font": "t12b" if s1 > s0 else "t9b"} for (s0, s1), sz in zip(spans, sizes)]
        T7 = "'RM Design'"
        rz = []
        for z in [z for z in zs if any(t.get("oz") == z for t in tws)]:
            cells = []
            for (s0, s1), sz in zip(spans, sizes):
                crit = f'{T7}!$C${a}:$C${b},"{z}",{T7}!$H${a}:$H${b},"{sz}*"'
                cells.append({"s0": B.col(s0), "s1": B.col(s1),
                              "f": f'=IF(COUNTIFS({crit})=0,"",SUMIFS({T7}!$E${a}:$E${b},{crit})+{bp}*COUNTIFS({crit}))'})
            rz.append({"name": z, "cells": cells})
        ctx["rm_zones"] = rz
    pipes, last = [], None
    for sz in info["sizes"]:
        mat, d = size_key(sz)
        if mat != last:
            pipes.append({"head": PIPE_HEADS.get(mat, mat)})
            last = mat
        pipes.append({"d": d, "ref": B.SDS["pipe"][sz]})
    ctx["pipes"] = pipes
    bz = [z["name"] for z in info["zones"] if z.get("vfd_kw")]
    ctx["booster"] = ("Booster pumps have been proposed for " + ", ".join(bz) + " to increase the pressure at the "
                      "consumer end as per latest guidelines of CPHEEO manual on water supply.") if bz else ""
    ctx["booster_h"] = 16 * (1 + len(", ".join(bz)) // 90) + 16
    sf = spec.write(B, spec.load("Salient feature"), ctx)
    sf.row_breaks.append(Break(id=ctx["row"]["brk"]))   # as the example: the demand on a page of its own
    # the page as the example: A4 portrait, its margins, centred, fitted to the width
    ps = sf.page_setup
    ps.paperSize, ps.orientation = sf.PAPERSIZE_A4, "portrait"
    ps.fitToWidth, ps.fitToHeight = 1, 0
    ps.blackAndWhite = True                              # the yellow inputs on the screen only
    sf.sheet_properties.pageSetUpPr.fitToPage = True
    sf.print_options.horizontalCentered = True
    mg = sf.page_margins
    mg.left, mg.right, mg.top, mg.bottom = 0.433, 0.236, 0.394, 0.354
    sf.print_area = f"A1:M{ctx['row']['last']}"
    B.own_page.add("Salient feature")


def write(B):
    """The front pages (see the module text); the sheets they need first (abstracts, economics, technical)."""
    B.keep_look = set()                               # sheets laid out here whose fonts dpr_format keeps
    B.own_page = set()                                # ... and their page setup too
    cover(B)
    more.checklist(B)
    certificate(B)
    coverage(B)
    for name, text in TITLES:
        divider(B, name, text)
    index(B)
    salient(B)
