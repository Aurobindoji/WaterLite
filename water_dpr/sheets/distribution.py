"""The distribution system of the water DPR: pipes and roads, the DS estimate and summary, house connections, the
rate sheet, the unit estimates of the template and the schedule of rates (restructure stage 3, 15-Nov-2026: out of
dpr.py)."""
import math
from . import spec
from .base import HC_SHIFT, HC_TOTAL, ROADS, SHEET_REF, SOR_LOOKUP, SOR_RNG, TEMPLATE, VALVES, _copy_cell, pipe_text, q, size_key


# ------------------------------------------------------------------------------------------------------------ RC, Summary DS
def rc(B):
    """Pipe lengths of the design by OZ and size, excavation and road cutting (Elmwood 'RC'; spec rc.json)."""
    info = B.info
    zones = [{"name": z["name"], "sizes": [{"d": size_key(s_)[1], "mat": size_key(s_)[0],
                                             "len": round(info["length"][z["name"]].get(s_, 0.0), 1)} for s_ in info["sizes"]]}
             for z in info["zones"]]
    ctx = {"PR": B.PR, "tr": B.S["trench"], "zones": zones}
    spec.write(B, spec.load("RC"), ctx)
    row = ctx["row"]
    B.RC = {z["name"]: {"rows": {s_: row[f"sz_{k}_first"] + i for i, s_ in enumerate(info["sizes"])},
                        "total": row[f"tot_{k}"]} for k, z in enumerate(info["zones"], 1)}


def summary_ds(B):
    """Sheet Summary DS (spec summary_ds.json): the distribution system's pipes, excavation, road cutting and valves
    by OZ; here the columns of the OZs and the rows of sheet RC."""
    info, S = B.info, B.S
    zs = info["zones"]
    n = len(zs)
    tc = B.col(3 + n)                                         # the Total column
    zh = [z["name"] for z in zs]
    zc = [{"col": B.col(3 + j), "tot": B.RC[z["name"]]["total"]} for j, z in enumerate(zs)]
    ctx = {"ncols": n + 3, "widths": dict({"A": 6, "B": 30}, **{B.col(c): 12 for c in range(3, 4 + n)}),
           "head_pipe": ["Sr. No.", "Pipe"] + zh + ["Total"], "head_item": ["Sr. No.", "Item"] + zh + ["Total"],
           "head_road": ["Sr. No.", "Road type"] + zh + ["Total", "Share of length"],
           "head_valve": ["Sr. No.", "Dia / item"] + zh + ["Total"],
           "pipes": [{"label": pipe_text(S, s_),
                      "cells": [{"col": B.col(3 + j), "row": B.RC[z["name"]]["rows"][s_]} for j, z in enumerate(zs)]}
                     for s_ in info["sizes"]],
           "zc": zc, "allc": [B.col(c) for c in range(3, 4 + n)], "tc": tc, "tc1": B.col(4 + n), "lastc": B.col(2 + n),
           "roads": [{"name": k, "rc": B.col(7 + 2 * i), "share": B.PR["road:" + k]} for i, k in enumerate(ROADS)],
           "valves": [{"d": d, "cells": [{"col": B.col(3 + j), "v": info["valves"][z["name"]].get(d, 0)}
                                         for j, z in enumerate(zs)]} for d in VALVES],
           "others": [{"lab": lab, "v": S["valves_per_oz"][key]} for key, lab in
                      (("hydrant", "Fire hydrant"), ("scour", "Scour valve (80 mm)"), ("air", "Air valve (50 mm)"))],
           "vrule": S["valves_rule"]}
    spec.write(B, spec.load("Summary DS"), ctx)
    row = ctx["row"]
    ref = {"tc": tc, "pipe": {s_: f"'Summary DS'!${tc}${row['pipe_first'] + i}" for i, s_ in enumerate(info["sizes"])},
           "pipe_total": f"'Summary DS'!${tc}${row['pipe_total']}", "pipe_first": row["pipe_first"],
           "pipe_last": row["pipe_total"] - 1, "exc": f"'Summary DS'!${tc}${row['exc']}",
           "road": {k: f"'Summary DS'!${tc}${row['road_first'] + i}" for i, k in enumerate(ROADS)},
           "sv": {d: f"'Summary DS'!${tc}${row['sv_first'] + i}" for i, d in enumerate(VALVES)},
           "sv_rows": (row["sv_first"], row["sv_last"])}
    for i, key in enumerate(("hydrant", "scour", "air")):
        ref[key] = f"'Summary DS'!${tc}${row['oth_first'] + i}"
    B.SDS = ref


# ------------------------------------------------------------------------------------------------------------ DS
def ds(B):
    """Estimate & detailed measurement for the distribution system (Elmwood 'DS')."""
    S, SD, info = B.S, B.SDS, B.info
    sv = "'SV Rate'"
    lines = []                         # the sheet's lines (spec ds.json); a line's row is named "l<k>" for the others
    lookup = lambda code: f"IFERROR(VLOOKUP({code},{SOR_RNG},4,0),0)"       # noqa: E731

    def title(no, text):
        lines.append({"title": True, "no": no, "text": text, "h": max(15, 15 * math.ceil(len(text) / 75))})

    def item(no, ref, text, qty, rate, unit, src, rate_inp=False, qty_inp=False, no_=None):
        key = f"l{len(lines)}"
        lines.append(dict({"line": True, "no": no, "ref": ref, "text": text, "qty": qty, "rate": rate, "unit": unit,
                           "src": src, "amt": "=H{r}*I{r}", "ifmt": "#,##0.00", "_key": key,
                           "qty_in" if qty_inp else "qty_plain": True, "rate_in" if rate_inp else "rate_plain": True,
                           "h": None}, **({"no_": no_} if no_ is not None else {})))
        return "{row[%s]}" % key

    pipes = info["sizes"]
    title(1, "Supply of following sizes of pipes for the distribution system (DI to IS 8329, HDPE to IS 4984) including "
             "F.O.R. destination, all taxes and insurance, loading and unloading")
    sup = {}
    for s in pipes:
        mat, d = size_key(s)
        sup[s] = item("", "UPJN Rate", pipe_text(S, s), f"={SD['pipe'][s]}",
                      S["pipe_supply"].get(s, 0), "Rmt", "Elmwood 'DS' I9:I20 (UPJN rate) - yellow", rate_inp=True)
    hd = [sup[s] for s in pipes if size_key(s)[0] == "HDPE"]
    di = [sup[s] for s in pipes if size_key(s)[0] == "DI"]
    title(1.2, "Supply of specials conforming to I.S.S. suitable for the above DI & HDPE pipes F.O.R. destination "
               "including all taxes and insurance")
    for mat, rows_ in (("HDPE", hd), ("DI", di)):
        if rows_:
            item("", "", f"{S['specials'][mat] * 100:g} % of the cost of the {mat} pipes",
                 "=" + "+".join(f"K{y}" for y in rows_), S["specials"][mat], "", "Elmwood 'DS' K21:K22", rate_inp=True)
            lines[-1].update(ifmt="0%", unit="Rs")
    item(2, "Quotation", "Supply of under ground sluice valve type fire hydrant (80 mm sluice valve, tail pieces, duck "
                         "foot bend, coupling with cap) complete", f"={SD['hydrant']}", 35000, "Nos",
         "Elmwood 'DS' I25 (quotation)", rate_inp=True)
    title(3, "Supply and carting up to site of work of the following dia DI sluice valves, class I, PN 10, IS 780, "
             "including valve fittings & dismantling joints")
    R = S["valve_rate_row"]
    svr = {}
    for d in reversed(VALVES):
        svr[d] = item("", "Quotation", f"{d} mm", f"={SD['sv'][d]}", f"={sv}!C{R[str(d)]}", "Nos", f"{sv} C{R[str(d)]}")
    item(4, "Quotation", "Scour valve 80 mm", f"={SD['scour']}", f"={sv}!C{R['80']}", "Nos", f"{sv} C{R['80']}")
    item(5, "Quotation", "Supply, installation and testing of single / double ball type air valve 50 mm with fittings",
         f"={SD['air']}", f"={sv}!C{R['air']}", "Nos", f"{sv} C{R['air']}")
    # the PRVs of the design (prv.py, user 30-Oct-2026), by valve size, built from UPJN items (user 31-Oct-2026): the
    # PRV valve itself at a yellow quotation rate, its two isolating sluice valves (UPJN M208 - sheet SV Rate) and its
    # masonry chamber (unit estimate SV M)
    prv = {}
    for p in info.get("prvs") or []:
        d = S["valve_of_pipe"].get(p.get("size"))
        if d:
            prv.setdefault(d, []).append(p)
    if prv:
        title(5.1, "Pressure reducing valves (PRV) on the distribution mains: the PRV, an isolating sluice valve on "
                   "each side and a chamber")
        for d in sorted(prv):
            n, rr = len(prv[d]), R.get(str(d))
            item("", "Quotation", f"{d} mm PRV (pilot operated, DI body, PN 10) with Y-strainer and pressure gauges, "
                                  f"supply, installation and testing - " +
                 ", ".join(f"{p['name']} on {p['pipe']} (setting {p['setting_m']:g} m)" for p in prv[d]),
                 n, S["prv_rate"].get(str(d), 0), "Nos",
                 "INDICATIVE rate (dpr_water.json prv_rate) - yellow, replace by a quotation", rate_inp=True)
            item("", "Quotation", f"{d} mm DI DF sluice valves to isolate the PRVs (two each) - supply", 2 * n,
                 f"={sv}!C{rr}" if rr else 0, "Nos", f"{sv} C{rr} (UPJN rate 2025-26 M208)")
            item("", "SOR", f"{d} mm sluice valves to isolate the PRVs - carting and fixing", 2 * n,
                 f"={sv}!E{rr}" if rr else 0, "Nos", f"{sv} E{rr}")
            item("", "Unit Est.", f"Chamber of a {d} mm PRV with its isolating valves (masonry type)", n,
                 f"={S['chambers']['masonry']}", "Nos", S["chambers"]["masonry"])
    exc = item(6, S["excavation_sor"], "Excavation of earth in ordinary soil for pipe line trenches including lift up to "
                                       "1.50 m and lead up to 50 m, refilling, watering, ramming and disposal of surplus "
                                       "earth", f"={SD['exc']}", "=" + lookup(S["excavation_sor"]), "Cum",
               f"SOR {S['excavation_sor']}")
    title(7, "Carting (up to 8 km) of the following pipes and specials to the site, lowering into trenches, laying true "
             "to alignment and gradient and testing")
    for s in pipes:
        mat, d = size_key(s)
        if mat == "HDPE":
            item("", "AOR", f"{d} {S['pipe_text']['HDPE']}", f"=H{sup[s]}", S["hdpe_carting"].get(s, 0), "Rmt",
                 "Elmwood 'DS' I48:I50 (AOR) - yellow", rate_inp=True)
        else:
            code = S["di_laying_sor"].get(s)
            item("", code, pipe_text(S, s), f"=H{sup[s]}", "=" + lookup(code) if code else 0, "Rmt",
                 f"SOR {code}")
    title(8, "Carting of D/F sluice valves to the site, lowering into trenches and fixing in position with jointing "
             "material and testing")
    for d in reversed(VALVES):
        item("", "SOR", f"{d} mm", f"=H{svr[d]}", f"={sv}!E{R[str(d)]}", "Nos", f"{sv} E{R[str(d)]}")
    item(9, "SOR", "Carting and fixing of scour valves 80 mm", f"={SD['scour']}", f"={sv}!E{R['80']}", "Nos",
         f"{sv} E{R['80']}")
    item(10, "SOR", "Carting and fixing of 50 mm air valves including boring and threading the main", f"={SD['air']}",
         f"={sv}!E{R['air']}", "Nos", f"{sv} E{R['air']}")
    item(11, "SOR", "Carting and fixing of 80 mm flanged fire hydrants with flanged tee", f"={SD['hydrant']}",
         f"={sv}!E{R['hydrant']}", "Nos", f"{sv} E{R['hydrant']}")
    title(12, "Crossings along the pipe line including supply of materials, labour, T&P complete")
    for key, lab in (("culvert", "Crossing of culvert (3.5 m wide)"), ("drain", "Crossing of nala / drain (1.5 - 3.0 m)")):
        rr, n0 = S["crossings"][key]
        item("", "AOR", lab, n0, f"={rr}", "Nos", f"{rr} - the number of crossings: fill in", qty_inp=True)
    title(13, "Supply of MS pipe (IS 3589) with anti-corrosive PU coating, installation by HDD (trenchless road crossing)")
    for d, row_ in ((200, 4), (250, 5), (300, 6), (350, 7), (400, 8), (450, 9), (600, 11)):
        item("", "AOR", f"{d} mm dia MS pipe", 0, f"=HDD!G{row_}", "Rmt", f"HDD G{row_} - lengths: fill in", qty_inp=True)
    title(14, "Dismantling of the following road surfaces for laying of pipe line including sorting, stacking and "
              "disposal up to 50 m")
    rr = {}
    for k in ROADS[:4]:
        rr[k] = item("", "AOR", k, f"={SD['road'][k]}", f"={S['road_rates'][k][0]}", "Sqm", S["road_rates"][k][0])
    title(15, "Reinstatement of the following road surfaces with old and new materials")
    for k in ROADS[:4]:
        item("", "AOR", k, f"=H{rr[k]}", f"={S['road_rates'][k][1]}", "Sqm", S["road_rates"][k][1])
    hc = item(16, "Estimate", "Provision of house connections including supply of all materials, labour, T&P and "
                              "road restoration (estimate attached, sheet NEW HC)", f"={B.PR['hc']}", 0, "Nos",
              "sheet NEW HC")
    lines[-1].update(rate=f"=IFERROR({HC_TOTAL}*100000/H{hc},0)", amt=f"={HC_TOTAL}*100000")
    # the existing connections shifted to the new pipes (Riverside water DPR p295, user decision 6-Nov-2026)
    hs = item(16.1, "Estimate", "Shifting of the existing house connections to the new pipe line including road "
                                "restoration (estimate attached, sheet Shif. HC)", f"={B.PR['hc_shift']}", 0, "Nos",
              "sheet Shif. HC")
    lines[-1].update(rate=f"=IFERROR({HC_SHIFT}*100000/H{hs},0)", amt=f"={HC_SHIFT}*100000")
    big = [SD["sv"][d] for d in VALVES if d > 125]
    small = [SD["sv"][d] for d in VALVES if d <= 125]
    ch = S["chambers"]
    item(17, "Unit Est.", "Sluice valve chamber (masonry type) - dia above 125 mm", "=" + "+".join(big),
         f"={ch['masonry']}", "Nos", ch["masonry"])
    item(18, "Unit Est.", "Sluice valve chamber (surface box type) - dia up to 125 mm", "=" + "+".join(small),
         f"={ch['surface_box']}", "Nos", ch["surface_box"])
    item(19, "Unit Est.", "Fire hydrant chamber", f"={SD['hydrant']}", f"={ch['hydrant']}", "Nos", ch["hydrant"])
    item(20, "Unit Est.", "Air valve chamber", f"={SD['air']}", f"={ch['air']}", "Nos", ch["air"])
    item(21, "Unit Est.", "Scour valve chamber (surface box rate)", f"={SD['scour']}", f"={ch['surface_box']}", "Nos",
         ch["surface_box"])
    th = S["thrust"]
    dis = [s for s in pipes if size_key(s)[0] == "DI" and s in th["sheets"]]
    if dis:
        title(22, "Design and construct RCC thrust blocks (1:1.5:3) for the pipe line including reinforcement, "
                  f"centering and shuttering - one per {th['spacing_m']} m of DI pipe")
        for s in dis:
            item("", th["rcc_sor"], f"{size_key(s)[1]} mm", "=D{r}*E{r}", "=" + lookup(th["rcc_sor"]), "Cum",
                 f"SOR {th['rcc_sor']}; volume {th['sheets'][s]} D46", no_=f"=ROUNDUP({SD['pipe'][s]}/{th['spacing_m']},0)")
            lines[-1]["e"] = f"={q(th['sheets'][s])}!D46"
        title(22.1, "Supply of MS reinforcement wrought to required shape, bending, fixing and binding")
        for s in dis:
            item("", th["steel_sor"], f"{size_key(s)[1]} mm", "=D{r}*E{r}", "=" + lookup(th["steel_sor"]), "Kg",
                 f"SOR {th['steel_sor']}; steel {th['sheets'][s]} D47", no_=f"=ROUNDUP({SD['pipe'][s]}/{th['spacing_m']},0)")
            lines[-1]["e"] = f"={q(th['sheets'][s])}!D47"
    ctx = {"lines": lines}
    spec.write(B, spec.load("DS"), ctx)
    row = ctx["row"]
    at = lambda ref: int(spec.value(ref, ctx))                                          # noqa: E731
    B.DS = {"lakh": f"DS!$K${row['say']}", "exc_rate": f"DS!$I${at(exc)}",
            "road": {k: (f"DS!$I${at(rr[k])}", f"DS!$I${at(rr[k]) + len(rr) + 1}") for k in rr}}


# ------------------------------------------------------------------------------------------------------------ NEW HC
def new_hc(B, shift=False):
    """House connections (Elmwood 'NEW HC'; spec house_connection.json): connections shared by the pipe length of each
    band of main sizes, labour + material (more for a bigger main) + excavation per connection, road dismantling and
    reinstatement. shift: the existing connections shifted to the new pipes (Elmwood 'Shif. HC' = Riverside water DPR
    p295-300) - its own material and pit, the number of sheet Project."""
    S, SD, PR = B.S, B.SDS, B.PR
    H = dict(S["house_connection"], **(S["house_connection_shift"] if shift else {}))
    bands = H["bands"]
    b0 = 42                                                 # the bands' first row (the spec's)
    ctx = {"name": "Shif. HC" if shift else "NEW HC",
           "heading": f"ESTIMATE FOR {'SHIFTING OF' if shift else 'NEW'} HOUSE CONNECTION",
           "an_text": ("shifting of an existing house connection to the new pipe line" if shift else
                       "a water supply house connection on a new pipe line"),
           "kind": "shifted" if shift else "new", "kind2": "shifting of" if shift else "new", "H": H,
           "n_hc": PR["hc_shift" if shift else "hc"],
           "exc_text": "Excavation and back filling of pit and trenches (" +
                       ("2.0 x 0.30 x 0.75 m" if shift else "1 x 4 x 0.30 x 0.75 m") + ")",
           "exc_rate": B.DS["exc_rate"],
           "labour": [{"lab": lab, "unit": unit, "qty": qty if qty is not None else "L.S.", "rate": rate,
                       "f": "=D{r}*E{r}" if qty is not None else "=E{r}"} for lab, unit, qty, rate in H["labour"]],
           "material": [list(m) for m in H["material"]],
           "bands": [dict({"lab": lab, "f": f, "brow": b0 + i,
                           "ls": ("=" + "+".join(SD["pipe"][s_] for s_ in sizes if s_ in SD["pipe"]))
                           if any(s_ in SD["pipe"] for s_ in sizes) else 0},
                          **({"last": True} if i == len(bands) - 1 else {}))
                     for i, (lab, sizes, f) in enumerate(bands)],
           "tb": b0 + len(bands),
           "roads": [{"what": what, "k": k, "share": PR["road:" + k], "cell": cell} for k in ROADS[:4]
                     for what, cell in (("Dismantling", B.DS["road"][k][0]), ("Reinstatement", B.DS["road"][k][1]))]}
    return spec.write(B, spec.load("house connection"), ctx)


def rate_sheet(B):
    """The U.P. Jal Nigam standard cost of OHT (25 m staging) and UGR per litre (dpr_water.json oht_ugr_rates; spec
    oht_ugr_rates.json), escalated to the SOR year; B.RATE(cell, "B" OHT / "C" UGR) -> the formula of the rate of a tank
    whose capacity (KL) is in that cell."""
    R = B.S["oht_ugr_rates"]
    ctx = {"R": R, "rows": [list(x) for x in zip(R["capacity_kl"], R["oht_per_l"], R["ugr_per_l"])]}
    spec.write(B, spec.load("OHT UGR rates"), ctx)
    first, last, e = 6, 6 + len(R["capacity_kl"]) - 1, ctx["row"]["esc"]
    sh = "'OHT UGR rates'!"
    A = f"{sh}$A${first}:$A${last}"

    def rate(cell, col):
        V = f"{sh}${col}${first}:${col}${last}"
        i = f"MATCH({cell},{A},1)"
        lin = (f"INDEX({V},{i})+({cell}-INDEX({A},{i}))*(INDEX({V},{i}+1)-INDEX({V},{i}))"
               f"/(INDEX({A},{i}+1)-INDEX({A},{i}))")
        return (f"IF({cell}<={sh}$A${first},{sh}${col}${first},IF({cell}>={sh}$A${last},{sh}${col}${last},{lin}))"
                f"*{sh}$B${e + 2}")
    B.RATE = rate


def unit_estimates(B):
    """The unit estimates of the Elmwood estimate (dpr_template.xlsx; spec unit_estimates.json: which sheets, under
    which names, changed how), their sheet names and SOR look-ups on this workbook's."""
    import openpyxl
    tpl = openpyxl.load_workbook(TEMPLATE)
    sp = spec.load("unit estimates")
    names = {x["from"]: x["to"] for x in sp["sheets"]}
    if set(names) != set(tpl.sheetnames):
        raise ValueError("unit_estimates.json: the template's sheets are " + ", ".join(tpl.sheetnames))

    def sub(m):
        s = (m.group(1) or m.group(2)).replace("''", "'")
        return q(names[s]) + "!" if s in names else m.group(0)
    ctx = {"title": B.title, "PR": B.PR}
    for x in sp["sheets"]:
        src = tpl[x["from"]]
        ws = B.wb.create_sheet(x["to"])
        for row in src.iter_rows():
            for c in row:
                v = c.value
                if isinstance(v, str) and v.startswith("="):
                    v = SHEET_REF.sub(sub, v)
                    v = SOR_LOOKUP.sub(lambda m: f"IFERROR(VLOOKUP({m.group(1)},{SOR_RNG},4,0),0)", v)
                if v is None and not c.has_style:
                    continue
                _copy_cell(c, ws.cell(c.row, c.column, v))
        for m in src.merged_cells.ranges:
            ws.merge_cells(str(m))
        for k, dim in src.column_dimensions.items():
            if dim.width:
                ws.column_dimensions[k].width = dim.width
            ws.column_dimensions[k].hidden = dim.hidden
        for k, dim in src.row_dimensions.items():
            if dim.height:
                ws.row_dimensions[k].height = dim.height
        for col in {c.column_letter for row in ws.iter_rows() for c in row
                    if isinstance(c.value, str) and c.value.startswith("=SUM(")}:     # a total: wide enough, not ###
            d = ws.column_dimensions[col]
            d.width = max(d.width or 8.43, 16.0)              # (their Bookman Old Style is wide)
        spec.patch(B, ws, x, ctx)
    return list(names.values())


def sor_sheet(B):
    """Sheet sor (spec sor.json): the schedule of rates with the user's imported rates (15-Nov-2026)."""
    from .. import rates
    sor = rates.sor()
    items = [[int(code) if isinstance(code, str) and code.isdigit() else (code or None), desc, unit or None, rate]
             for code, desc, unit, rate in sor["items"]]
    spec.write(B, spec.load("sor"), {"title": sor.get("title") or "SCHEDULE OF RATES", "items": items})
