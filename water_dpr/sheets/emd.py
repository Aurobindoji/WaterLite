"""E&M design sheets of the water DPR as the Riverside water DPR (U.P. Jal Nigam 2026) p319-361 - user decision
6-Nov-2026: the design gives the cost. One column an operation zone (as DPR p356 / p360), every value a live formula
from sheet EM TS (and the OZ's T3); the norms in column D, yellow (dpr_water.json em_design). Each sheet's rows are
its spec (rules/dpr_sheets/emd_*.json, written by grid()); the code gives the context and the formulas of @next,
@cable, @ov and @margin.

    EMD TW       p357-359 design of drilling and size of pipes: screen / slotted pipe by the vertical velocity, its
                 length by the entrance velocity, the bores, housing pipe, depths; pea gravel
    EMD TW Est   p319-320 unit estimate of a tube well, its quantities from EMD TW -> the rate of a TW (sheet EM)
    EMD HP       p360 H.P. of the motors, p356 capacity of the transformer of a TW and of a booster
    EMD CWR      p350-351 / p361 the CWR pumping plant: power, starting current, transformers, column pipe, delivery,
                 common header, breakers, cables -> its transformers in the sub-station (sheet EM)
    EMD PC       p345-349 power connection with the 11 kV line: a TW, a booster, a CWR
    EMD TR       p352-353 three months trial run: a TW, a CWR pumping plant, a booster

    write(B, T) -> {key: [cell of OZ i]} for sheet EM: "tw" TW (Rs lakh), "pc_tw" / "pc_b" / "pc_c" power
                   connections, "tr_tw" / "tr_c" / "tr_b" trial runs, "tf_kva" / "tf_n" the CWR transformers
"""
import re

from . import spec
from .base import motor_margin, q


def _next(x, sizes):
    """The first of sizes (ascending) not below x - a nested IF (the last size above it)."""
    f = f"{sizes[-1]:g}"
    for s in reversed(sizes[:-1]):
        f = f"IF({x}<={s:g},{s:g},{f})"
    return f


def _cable(i, table):
    """The smallest cable (sq mm) of table [[sq mm, A]] that carries i amperes."""
    f = f"{table[-1][0]:g}"
    for s, a in reversed(table[:-1]):
        f = f"IF({i}<={a:g},{s:g},{f})"
    return f


def _ov(a, b, lo, hi):
    """Length of [a, b] within [lo, hi]."""
    return f"MAX(0,MIN({b},{hi})-MAX({a},{lo}))"


class Grid:
    """A sheet of rows x one column an OZ: A S.No., B particulars, C unit, D the norm / rate, E... the OZs."""

    def __init__(self, B, name, heading, rate_head="Norm"):
        self.B, self.n = B, len(B.T3)
        self.ws = B.sheet(name, heading, 4 + self.n)
        self.c0 = 5
        self.cols = [B.col(self.c0 + i) for i in range(self.n)]
        B.header(self.ws, 5, ["S.No.", "Particulars", "Unit", rate_head] + [t["zone"]["name"] for t in B.T3],
                 [7, 62, 9, 12] + [13] * self.n)
        self.ws.row_dimensions[5].height = 45
        self.ws.freeze_panes = "E6"
        self.r, self.row = 6, {}

    def fill(self, sp, ctx, zones):
        """The rows of spec sp (blocks: head / rows / each / note / skip / mark) - all rows numbered first, so a
        formula may use a later row; zones[i]: the context of OZ i's column (its cells on the other sheets)."""
        B, ws = self.B, self.ws
        marks, lines, r = {}, [], self.r
        for bl in sp["blocks"]:
            if "head" in bl:
                lines.append(("head", r, spec.value(bl["head"], ctx)))
                r += 1
            elif "note" in bl:
                lines.append(("note", r + 1, spec.value(bl["note"], ctx)))
                r += 2
            elif "skip" in bl:
                r += bl["skip"]
            elif "mark" in bl:
                marks[bl["mark"]] = r
            else:
                rows = ([(dict(ctx, item=it, n=k + 1), bl["row"]) for k, it in enumerate(spec.value("{%s}" % bl["each"], ctx))]
                        if "each" in bl else [(ctx, row) for row in bl["rows"]])
                for one, row in rows:
                    key = spec.value(row[0], one)
                    if key in self.row:
                        raise ValueError(f"{sp['name']}: row '{key}' twice")
                    self.row[key] = r
                    lines.append(("row", r, one, row))
                    r += 1
        self.r = r
        N = {k: f"$D${x}" for k, x in self.row.items()}
        cols = [dict(z, R={k: f"{c}{x}" for k, x in self.row.items()}, N=N, c=c, i=i, M=marks)
                for i, (c, z) in enumerate(zip(self.cols, zones))]
        for kind, x, *rest in lines:
            if kind == "head":
                B.cell(ws, x, 2, rest[0], bold=True)
            elif kind == "note":
                ws.cell(x, 2, rest[0]).font = B.italic
            else:
                one, row = rest
                no, label, unit, norm = (spec.value(v, one) for v in row[1:5])
                f, fmt = row[5], row[6]
                B.cell(ws, x, 1, no)
                B.cell(ws, x, 2, label)
                B.cell(ws, x, 3, unit)
                B.cell(ws, x, 4, norm, fmt=fmt if isinstance(norm, (int, float)) else None,
                       inp=isinstance(norm, (int, float)) and not isinstance(norm, bool))
                if f is not None:
                    for i, z in enumerate(cols):
                        v = spec.value(f, dict(one, **z))
                        B.cell(ws, x, self.c0 + i, _fns(B, v, one) if isinstance(v, str) else v, fmt=fmt)
                opts = row[7] if len(row) > 7 else {}
                if opts.get("yellow"):
                    for i in range(self.n):
                        ws.cell(x, self.c0 + i).fill = B.yellow
                if opts.get("bold"):
                    for c in range(1, 5 + self.n):
                        ws.cell(x, c).font = B.bold

    def cell(self, key, i):
        return f"'{self.ws.title}'!${self.cols[i]}${self.row[key]}"


FN = re.compile(r"@(next|cable|ov|margin)\(")


def _fns(B, s, ctx):
    """The code's formulas in a spec's formula: @next(x|list) the first size not below x, @cable(i|table) the
    smallest cable for i amperes, @ov(a|b|lo|hi) the length of [a, b] within [lo, hi], @margin(kW) the CPHEEO
    margin of a motor."""
    while True:
        m = FN.search(s)
        if not m:
            return s
        depth, j = 1, m.end()
        while depth:
            depth += {"(": 1, ")": -1}.get(s[j], 0)
            j += 1
        args = _fns(B, s[m.end():j - 1], ctx).split("|")
        fn = m.group(1)
        if fn == "next":
            f = _next(args[0], spec.value("{%s}" % args[1], ctx))
        elif fn == "cable":
            f = _cable(args[0], spec.value("{%s}" % args[1], ctx))
        elif fn == "ov":
            f = _ov(*args)
        else:
            f = motor_margin(B.S["pump"], args[0])
        s = s[:m.start()] + f + s[j:]


def zone_view(B, g, name, heading):
    """The estimate of grid g as the approved DPR prints its E&M estimates (p319-349, 24-Nov-2026): each operation
    zone a block on a page of its own - S.No., description, unit, qty, rate, amount down the page - every figure a
    formula on g (its rates the yellow of g, column D)."""
    from openpyxl.worksheet.pagebreak import Break
    src, ws = g.ws, B.sheet(name, heading, 6)
    B.header(ws, 5, ["S.No.", "Description", "Unit", "Qty.", "Rate (Rs)", "Amount (Rs)"], [7, 62, 9, 12, 13, 15])
    ws.print_title_rows = "1:5"
    ws.print_shrink = 0.9                                # a zone's block on its page with its signature
    q_ = lambda c: f"'{src.title}'!{c}"
    x = 6
    for i, t in enumerate(B.T3):
        col = g.cols[i]
        if i:
            ws.row_breaks.append(Break(id=x - 1))
        B.cell(ws, x, 1, chr(65 + i % 26))
        B.cell(ws, x, 2, f"Operation zone {t['zone']['name']}", bold=True)
        for c in range(3, 7):
            B.cell(ws, x, c, None)
        x += 1
        for r in range(6, g.r):
            label = src.cell(r, 2).value
            if label in (None, "") or src.cell(r, 2).font.i:
                continue                                     # (the grid's notes: not in the estimate)
            no, unit, rate = src.cell(r, 1).value, src.cell(r, 3).value, src.cell(r, 4).value
            val = src.cell(r, g.c0 + i).value
            bold = bool(src.cell(r, 2).font.b)
            B.cell(ws, x, 1, no)
            B.cell(ws, x, 2, label, bold=bold).alignment = B.wrap
            B.cell(ws, x, 3, unit)
            for c in (4, 5, 6):
                B.cell(ws, x, c, None)
            fmt = src.cell(r, g.c0 + i).number_format
            if val is None and rate is not None:            # a norm of all the zones
                B.cell(ws, x, 5, "=" + q_(f"$D${r}"), fmt=src.cell(r, 4).number_format)
            elif val is None:
                pass                                         # a heading
            elif rate is not None and unit not in ("Rs", "lakh"):
                B.cell(ws, x, 4, "=" + q_(f"${col}${r}"), fmt=fmt)
                B.cell(ws, x, 5, "=" + q_(f"$D${r}"), fmt="#,##0.00")
                B.cell(ws, x, 6, f"=D{x}*E{x}", fmt="#,##0.00")
            elif unit in ("Rs", "lakh"):                     # a total
                B.cell(ws, x, 6, "=" + q_(f"${col}${r}"), fmt=fmt, bold=True)
            else:                                            # a design figure of the zone
                B.cell(ws, x, 4, "=" + q_(f"${col}${r}"), fmt=fmt)
            x += 1
        B.sign(ws, x + 1, 6)                                 # each zone signed, as the DPR's pages
        x += 3
    return ws


def grid(B, name, T, extra=None, **grids):
    """The grid sheet of spec name (emd_tw.json ...): its context the E&M design settings (E), the E&M rules (EMR),
    extra; a column's: T (sheet EM TS), the OZ's T3 (t3s, t3), the cells of grids (TW=, HP=, CW=)."""
    sp = spec.load(name)
    g = Grid(B, sp["name"], sp["heading"], sp.get("rate_head", "Norm"))
    ctx = dict({"E": B.S["em_design"], "EMR": B.S["em"]["rules"]}, **(extra or {}))
    zones = []
    for i, t in enumerate(B.T3):
        z = {"T": {k: T(k, i) for k in B.EMTS["col"]}, "t3s": q(t["sheet"]), "t3": t["ref"]}
        z.update({p: {k: gr.cell(k, i) for k in gr.row} for p, gr in grids.items()})
        zones.append(z)
    g.fill(sp, ctx, zones)
    B.sign(g.ws, g.r + 2, 4 + len(B.T3))
    return g


def _est(E):
    """The context of sheet EMD TW Est: the rates' items, pipes, drilling and lowering (both bands)."""
    R_ = E["tw_rates"]
    band = R_["band_m"]
    bands = [("upto 100 m", 0, band), ("below 100 m", band, 100000)]
    work = {k: [{"dm": dm, "b": b, "lo": lo, "hi": hi, "rate": rate} for b, lo, hi in bands
                for dm, rate in sorted(R_[k][b].items(), key=lambda t: int(t[0]))] for k in ("drill", "lower")}
    return {"items": {it[2]: it for it in R_["items"]}, "nd": len(work["drill"]), "nl": len(work["lower"]),
            "pipes": [{"s": s, "rate": R_["pipe"][s]} for s in sorted(R_["pipe"], key=int)], **work}


def write(B, T):
    """The design sheets; T(key, i) the cell of sheet EM TS of OZ i. Returns the cells sheet EM takes."""
    E = B.S["em_design"]
    C, L = E["cwr_el"], E["load"]
    d = grid(B, "EMD TW", T)
    est = grid(B, "EMD TW Est", T, _est(E), TW=d)
    hp = grid(B, "EMD HP", T, {"ratings_text": ", ".join(f"{x:g}" for x in L["ratings"])})
    al, cu = C["al_cable"], C["cu_cable"]
    cw = grid(B, "EMD CWR", T, {"al_max": f"{al[-1][1]:g}", "al_text": ", ".join(f"{s:g} sq mm {a:g}" for s, a in al),
                                "cu_text": ", ".join(f"{s:g} sq mm {a:g}" for s, a in cu)}, HP=hp)
    pc = grid(B, "EMD PC", T, HP=hp, CW=cw)
    tr = grid(B, "EMD TR", T, HP=hp, CW=cw)
    # the estimates as the approved DPR prints them: zone by zone, down the page (24-Nov-2026)
    zone_view(B, est, "EMD TW Est Z", "UNIT ESTIMATE FOR TUBE WELL CONSTRUCTION & DEVELOPMENT - ZONE-WISE")
    zone_view(B, pc, "EMD PC Z", "ESTIMATE FOR POWER CONNECTION TRANSMISSION LINE - ZONE-WISE")
    zone_view(B, tr, "EMD TR Z", "THREE MONTH TRIAL & RUN COST - ZONE-WISE")
    n = range(len(B.T3))
    cells = lambda g, k: [g.cell(k, i) for i in n]
    return {"tw": cells(est, "lakh"), "pc_tw": cells(pc, "tl"), "pc_b": cells(pc, "bl"), "pc_c": cells(pc, "cl"),
            "tr_tw": cells(tr, "twl"), "tr_c": cells(tr, "cl"), "tr_b": cells(tr, "bl"), "tf_kva": cells(cw, "kva"),
            "tf_n": cells(cw, "n"), "hd": cells(d, "hd"), "dia": cells(d, "dia")}
