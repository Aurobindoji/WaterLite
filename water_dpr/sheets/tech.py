"""The technical statement of the water DPR beyond the OZ sums - in the format of the Riverside water DPR (U.P. Jal
Nigam, AMRUT 2.0, 2026; user decision 6-Nov-2026), each OZ a block of its own, from the design (B.info["tech"],
results._tech) and the sheets before (T1 / TW / Storage / T3 (k) / EM TS):

    wards(B)        Wards        ward-wise population and its growth by the ward's character (p71-82), the zone-wise
                                 population by ward (p83-87)
    dmas(B)         DMA Pop      DMA-wise population and households (p88-91)
    requirement(B)  Req          requirement of water & tube wells (and CWR pumps) of each OZ, the three years (p92-113)
    mass_balance(B) MB OHT       mass balancing of each OHT, hour by hour in m3 (p114-128)
    static_head(B)  Static Head  static head of each tube well's rising main (and the CWR pumps') (p130-196)
    pipe_table(B)   Pipe Table   distribution design and pipe table of each OZ (p199-201)

and, as the example technical.xlsx (Elmwood) 'Tech3'-'Tech7' (user decision 9-Nov-2026):

    dma_demand(B)     DMA Demand    DMA (and ward in it) wise population, demand and households
    zone_summary(B)   Zone Summary  the same of each OZ
    oht_details(B)    OHT Details   existing / required OHT and CWR of each OZ
    dma_household(B)  DMA HH        DMA-wise population and households
    zone_household(B) Zone HH       zone-wise population and households

write(B) makes them all (a sheet with nothing to show is left out). B = dpr.Book after the E&M sheets.
"""
import re

from . import spec
from .base import q
from ..helpers import FAR_OPEN, WARD_DENS

DPR = "Riverside water DPR (U.P. Jal Nigam 2026)"
YEARS = (("init", "base_year"), ("mid", "mid_year"), ("ult", "design_year"))


def wards(B):
    """Sheet Wards (spec wards.json): the wards of the page's table (user decision 7-Nov-2026; Riverside water DPR
    p71-75) - population, households, area, census, density, the share covered, the three years by the factors of the
    ward's character (the growth table A; DPR p76) or else by the adopted projection, the character, whether its
    boundary is on the map -; A the growth table; B the wards on the map (their junctions); C the zone-wise
    population by ward (DPR p83-87)."""
    T = B.info.get("tech") or {}
    W = T.get("wards") or []
    wt = B.info.get("ward_table")
    if not W and not wt:
        return None
    PR = B.PR
    G = B.crit["ward_growth"]
    yrs = [f'=""&{PR[k]}' for _, k in YEARS]
    # the growth table also for the town's list of wards (T2 Town Wards, 9-Nov-2026)
    used = W or any(r.get("char") for r in (wt or {}).get("rows", [])) or bool((B.info.get("town") or {}).get("rows"))
    # the table first, the growth table A after it - its rows known beforehand, for the table's formulas
    r0 = 5 + (len(wt["rows"]) + 4 if wt else 0)
    g0 = r0 + 2
    grow = {k: g0 + i for i, k in enumerate(G["value"])} if used else {}
    B.WARDS = {"x0": 7 if wt else None, "n": len(wt["rows"]) if wt else 0, "grow": grow}   # for T2-T4 (9-Nov-2026)
    ctx = {"PR": PR, "r0": r0, "used": bool(used), "sec_a": [1] if used else [], "W": W, "sec_b": [1] if W else [],
           "sec_wt": [1] if wt else [], "far_open": FAR_OPEN, "sat": None, "fo": None}
    if wt:
        f = B.info.get("projection") or {}
        rf = f.get("ratio_from") if f.get("from_year") == wt["year"] else None
        yr = wt["year"] or ""
        x0 = 7
        rows = []
        for w in wt["rows"]:
            g = grow.get(w.get("char") or "")
            k3 = [f"=ROUND(J{{r}}*${B.col(4 + j)}${g},0)" if g else f"=ROUND(J{{r}}*{rf[t]:.6f},0)" if rf else None
                  for j, t in enumerate(("init", "mid", "ult"))]
            rows.append(dict({k: w[k] for k in ("name", "no", "pop", "hh", "area", "census", "cov")},
                             k=k3[0], l=k3[1], m=k3[2], char=w.get("char") or "-",
                             map="yes" if w.get("on_map") else "no - on the junctions in no ward"))
        ctx.update(wt_rows=rows, yr=yr, no_rf="" if rf else " - no projection from this year: not computed",
                   sat=wt.get("sat"), sat_row=x0 + len(rows),
                   wt_heads=["Sl.No", "Name of ward", "Ward No.", f"Population {yr}", "House hold", "Area (ha)",
                             "Census population 2011", f"Density {yr} (per ha)", "% of ward covered",
                             f"Population in the project {yr}"] + yrs +
                            ["Character of ward", "Boundary on the map", "Density in the design year (per ha)"] +
                            (["Above the saturation density (CPHEEO)?"] if wt.get("sat") else []))
    if used:
        fo = (B.info.get("projection") or {}).get("far_open")     # Far-open balanced by the projection (7-Nov-2026)
        yr = f" {wt['year']}" if wt and wt['year'] else ""
        keys = list(G["value"])
        g1 = g0 + len(keys) - 1
        tg = g1 + 1                                      # the town of each stage by the adopted projection
        growth = []
        for i, (k, v) in enumerate(G["value"].items()):
            fs = []
            for j, f in enumerate(v):
                c = B.col(4 + j)
                if fo and k == FAR_OPEN:               # the balance: the town less the others, over Far-open's (T P470)
                    o = "-".join(f"$G{g0 + n}*{c}{g0 + n}" for n, x in enumerate(keys) if x != k)
                    fs.append([c, f"=({c}{tg}-{o})/$G{g0 + i}", True])
                else:
                    fs.append([c, f, False])
            growth.append({"k": k, "city": fo["city"].get(k) if fo else None, "f": fs})
        dn = (wt or {}).get("dens") or {}
        ctx.update(fo=fo, growth=growth, a_heads=["Sl.No", "Character of ward", f"Present{yr}", "Base year",
                                                  "Middle year (+15)", "Design year (+30)"] +
                   ([f"Town population{yr} (all its wards)"] if fo else []),
                   ratio=[f"{fo['ratio'][t]:.6f}" for t in ("init", "mid", "ult")] if fo else [],
                   dens_text=" / ".join(f"{dn.get(k, v):,.0f} {k}" for k, v in WARD_DENS.items()))
    if W:
        czones = []
        for zn in [t["zone"]["name"] for t in B.T3]:
            parts = [{"name": w["name"], "share": round(p["ult"] / max(w["pop"]["ult"], 1), 4), "init": p["init"],
                      "mid": p["mid"], "ult": p["ult"]} for w in W if zn in w["oz"] for p in (w["oz"][zn],)]
            if parts:
                czones.append({"name": zn, "parts": parts})
        ctx.update(b_heads=["Sl.No", "Ward", "Character", "Present population (map)", "Junctions"] + yrs +
                   ["x base", "x middle", "x design"],
                   W=[{"name": w["name"], "char": w.get("character") or "-", "population": w["population"],
                       "junctions": w["junctions"], "init": w["pop"]["init"], "mid": w["pop"]["mid"],
                       "ult": w["pop"]["ult"]} for w in W], czones=czones)
    return spec.write(B, spec.load("Wards"), ctx)


def dmas(B):
    """Sheet DMA Pop (spec dma_pop.json)."""
    T = B.info.get("tech") or {}
    D = T.get("dmas") or []
    if not D:
        return None
    own = T.get("own_stages")
    zones = []
    for t in B.T3:
        zn = t["zone"]["name"]
        ds = []
        for d in (d for d in D if d["zone"] == zn):
            st = T["dma"].get(d["name"]) or {}
            ds.append(dict(name=d["name"], ult=st.get("ult", d["population"]), own=bool(own and st),
                           init=st.get("init"), mid=st.get("mid")))
        if ds:
            zones.append({"name": zn, "dmas": ds})
    return spec.write(B, spec.load("DMA Pop"), {"PR": B.PR, "zones": zones})


def requirement(B):
    """Sheet Req (spec req.json)."""
    col, f0 = B.EMTS["col"], B.EMTS["first"]
    zones = []
    for i, t in enumerate(B.T3):
        z, rf = t["zone"], t["ref"]
        cwr = bool(z.get("cwr_kl"))
        C = lambda k: f"'EM TS'!${col[k]}${f0 + i}"
        zones.append({"name": z["name"], "s": q(t["sheet"]), "x2": B.T1["rows"][z["name"]], "tw": 6 + i,
                      "hrs": rf["q_pump"] - 3, "cwr": cwr, "cq": C("cq"), "cw": C("cw"),
                      "n": "17" if cwr else "12", "n1": "18" if cwr else "13"})
    heads = ["S.NO", "PARTICULARS"] + [f'=""&{B.PR[k]}' for _, k in YEARS] + ["Unit"]
    return spec.write(B, spec.load("Req"), {"PR": B.PR, "T1": B.T1, "heads": heads, "zones": zones})


def mass_balance(B):
    """Sheet MB OHT (spec mb_oht.json)."""
    zones = [dict({k: t["ref"][k] for k in ("need", "exist", "new", "cwr")}, name=t["zone"]["name"], s=q(t["sheet"]),
                  tw=6 + i) for i, t in enumerate(B.T3)]
    hours = [{"s": 6 + k, "first": k == 0} for k in range(24)]
    return spec.write(B, spec.load("MB OHT"), {"zones": zones, "hours": hours})


def static_head(B):
    """Sheet Static Head (spec static_head.json): a column for each tube well of an OZ (and its CWR pumps)."""
    R = B.info.get("rising") or {}
    tws = [t for t in R.get("tws") or [] if t.get("size")]
    if not tws:
        return None
    P = B.S["pump"]
    gl = R.get("gl") or {}
    L = lambda k: "{row[y]+%d}" % k if k else "{row[y]}"          # the k-th line (a spec text)
    zones, most = [], 0
    for t3 in B.T3:
        z, s, rf = t3["zone"], q(t3["sheet"]), t3["ref"]
        mine = [t for t in tws if t["oz"] == z["name"]]
        if not mine:
            continue
        cwr = bool(z.get("cwr_kl"))
        pp0 = rf["head"] - 8
        dest = "CWR" if cwr else "OHT"
        cols = [(f"{t['name']} to {dest}", t) for t in mine] + ([("CWR to OHT", None)] if cwr else [])
        most = max(most, len(cols))
        v = [[] for _ in range(17)]
        for j, (_, t) in enumerate(cols):
            C = B.col(3 + j)
            tot = f"=SUM({C}{L(0)}:{C}{L(4)})+{C}{L(7)}+{C}{L(8)}+{C}{L(9)}"
            if t is not None:
                vals = [f"={s}!F{pp0}", f"={s}!F{pp0 + 1}", f"={s}!F{pp0 + 2}",
                        f"={s}!F{rf['cwr_d']}" if cwr else f"={s}!F{pp0 + 3}", 0 if cwr else f"={s}!F{pp0 + 4}",
                        t.get("gl"), gl.get(z["name"]), f"={C}{L(6)}-{C}{L(5)}", f"={s}!F{pp0 + 6}", 0, tot,
                        t.get("hf_m"), f"={C}{L(10)}+{C}{L(11)}", f"=ROUNDUP({C}{L(12)},0)", t.get("length_m"),
                        int(t["size"].split()[-1]), t.get("head_m")]
            else:                                    # the CWR pumps to the OHT (T6 C.6)
                vals = [0, 0, 0, f"={s}!F{pp0 + 3}", f"={s}!F{pp0 + 4}", gl.get(z["name"]), gl.get(z["name"]),
                        f"={C}{L(6)}-{C}{L(5)}", f"={s}!F{pp0 + 6}", P["cwr_sump_m"], tot, P["cwr_main_hf_m"],
                        f"={C}{L(10)}+{C}{L(11)}", f"=ROUNDUP({C}{L(12)},0)", None, None, f"={s}!F{rf['cwr_head']}"]
            for k, x in enumerate(vals):
                v[k].append([C, x])
        zones.append({"name": z["name"], "s": s, "exist": rf["exist"], "new": rf["new"], "cwr_r": rf["cwr"], "cwr": cwr,
                      "heads": ["S.NO", "DESCRIPTION"] + [c[0] for c in cols], "v": v})
    widths = dict({"A": 7, "B": 46}, **{B.col(3 + j): 14 for j in range(most)})
    return spec.write(B, spec.load("Static Head"), {"zones": zones, "widths": widths})


def pipe_table(B):
    """Sheet Pipe Table (spec pipe_table.json)."""
    T = B.info.get("tech") or {}
    pipes = T.get("pipes") or []
    if not pipes:
        return None
    from ..helpers import load_pipes
    C = {s["name"]: s.get("C") for s in load_pipes()}
    key = lambda p: [(0, int(x), "") if x.isdigit() else (1, 0, x) for x in re.split(r"(\d+)", str(p["label"]))]
    pf = B.crit["peak_factor"]["value"]
    rh = B.crit["residual_head_m"]["value"]
    zones = []
    for t3 in B.T3:
        z, s, rf = t3["zone"], q(t3["sheet"]), t3["ref"]
        mine = sorted((p for p in pipes if p["oz"] == z["name"]), key=key)
        if not mine:
            continue
        pr = (T.get("press") or {}).get(z["name"]) or {}
        head = [("Residual head at consumer tapping point not less than (m)", rh),
                ("Population covered (ultimate)", f"=T1!F{B.T1['rows'][z['name']]}"), ("OHT", z["name"]),
                ("OHT capacity (KL)", f"={s}!F{rf['exist']}+{s}!F{rf['new']}"),
                ("Staging (m)", f"={s}!F{rf['head'] - 5}"), ("Hours of operation", 24),
                ("Lowest ground level (m)", z.get("elev_min")), ("Highest ground level (m)", z.get("elev_max")),
                ("Minimum residual head (m) / junction", f"{pr['min'][0]:.2f} / {pr['min'][1]}" if pr else "-"),
                ("Desirable maximum residual head (m)", B.crit["residual_head_max_m"]["value"]),
                ("Maximum residual head at night (m) / junction", f"{pr['max'][0]:.2f} / {pr['max'][1]}" if pr else "-"),
                *([("The same with the OHT full to its top level (m) / junction", f"{pr['full'][0]:.2f} / {pr['full'][1]}")] if pr.get("full") else []),
                ("Peak factor", pf), ("Material, Hazen-Williams C", "HDPE PE-100 PN-6 / DI K-7")]
        zones.append({"name": z["name"],
                      "head": [{"lab": lab, "v": v, "fmt": "#,##0.00" if isinstance(v, float) else "#,##0"}
                               for lab, v in head],
                      "pipes": [[p["label"], p["length"], p["size"], p["id_mm"], C.get(p["size"]),
                                 round((p["flow"] or 0.0) * 60, 2), p["v"], p["hl_km"], p["dma"] or "",
                                 "yes" if p["closed"] else ""] for p in mine]})
    return spec.write(B, spec.load("Pipe Table"), {"zones": zones})


# ------------------------------------------------------------------------ the example technical.xlsx Tech3-Tech7
# (user decision 9-Nov-2026: five sheets of their own, as the example's 'Tech3'-'Tech7' of the Elmwood technical
# statement; households = population / persons per connection, as T9)
EX = "example technical.xlsx (Elmwood)"


def _years(B):
    return [f'=""&{B.PR[k]}' for _, k in YEARS]


def dma_demand(B):
    """'Tech3' DMA WISE DEMAND (spec dma_demand.json): each OZ a block, a row for each DMA (for each ward in it, where
    the wards are on the map: its no. and the share of its design-year population) - population, floating, total,
    demand with losses, floating demand, fire (the OZ's of T2 by population), total demand and households in the
    three years; the junctions of the OZ in no DMA a row of their own (the OZ's population of T2 less the DMAs')."""
    T = B.info.get("tech") or {}
    D = T.get("dmas") or []
    own = T.get("own_stages")
    zones = []
    for t in B.T3:
        zn = t["zone"]["name"]
        dmas, dsum, n = [], 0, 0
        for d in (d for d in D if d["zone"] == zn):
            st = T["dma"].get(d["name"]) or {}
            parts = []
            for p in d.get("wards") or [dict(st or {"ult": d["population"]}, no=None, share=None)]:
                parts.append({"no": p.get("no") or "-", "share": p["share"] if p.get("share") is not None else "-",
                              "ult": p["ult"], "own": bool(own and "init" in p), "init": p.get("init"),
                              "mid": p.get("mid")})
                dsum += p["ult"]
            n += len(parts)
            dmas.append({"name": d["name"], "parts": parts})
        # the OZ's junctions in no DMA (more than the rounding of the DMAs' and the OZ's populations)
        rest = None
        if not dmas or abs(round(t["zone"]["population"]) - dsum) > 0.5 * (n + 1):
            rest = "Not in a DMA" if dmas else "Whole zone (no DMA)"
        zones.append({"name": zn, "x2": B.T1["rows"][zn], "dmas": dmas, "rest": rest, "less": bool(n)})
    nums = [[B.col(c), c] for c in range(1, 26)]
    ctx = {"PR": B.PR, "T1": B.T1, "years": _years(B), "nums": nums, "zones": zones}
    ws = spec.write(B, spec.load("DMA Demand"), ctx)
    row, tot, rows = ctx["row"], {}, {}
    for k, z in enumerate(zones, 1):
        rows[z["name"]] = [(d["name"], row[f"dm_{k}_{m}_first"], row[f"dm_{k}_{m}_last"])
                           for m, d in enumerate(z["dmas"], 1)]
        if z["rest"]:
            rows[z["name"]].append((z["rest"], row[f"rest_{k}"], row[f"rest_{k}"]))
        tot[z["name"]] = row[f"tot_{k}"]
    B.DMAD = {"tot": tot, "rows": rows, "last": ctx["last"]}
    return ws


def zone_summary(B):
    """'Tech4' SUMMARY - ZONE WISE DETAILS OF POPULATION & DEMAND: the OZ totals of DMA Demand (spec
    zone_summary.json)."""
    zones = [{"name": t["zone"]["name"], "tot": B.DMAD["tot"][t["zone"]["name"]]} for t in B.T3]
    ctx = {"PR": B.PR, "years": _years(B), "zones": zones}
    ws = spec.write(B, spec.load("Zone Summary"), ctx)
    B.ZSUM = {"first": ctx["row"]["z_first"], "last": ctx["row"]["z_last"]}
    return ws


def oht_details(B):
    """'Tech5' EXISTING/REQUIRED DETAILS OF O.H.T: of each OZ's T6 (spec oht_details.json)."""
    zones = [dict({k: t["ref"][k] for k in ("exist", "need", "head", "cwr")}, name=t["zone"]["name"], s=q(t["sheet"]),
                  remark=f"Existing OHT at {t['zone']['name']}" if t["zone"].get("capacity_kl") else "")
             for t in B.T3]
    return spec.write(B, spec.load("OHT Details"), {"zones": zones})


def dma_household(B):
    """'Tech6' DMA WISE POPULATION & HOUSEHOLD: each DMA's rows of DMA Demand summed (spec dma_hh.json)."""
    zones = [{"name": t["zone"]["name"], "rows": [{"name": n, "a": a, "b": b} for n, a, b in B.DMAD["rows"][t["zone"]["name"]]]}
             for t in B.T3]
    return spec.write(B, spec.load("DMA HH"), {"PR": B.PR, "years": _years(B), "zones": zones})


def zone_household(B):
    """'Tech7' ZONE WISE HOUSEHOLD NUMBER: the population and households of Zone Summary (spec zone_hh.json)."""
    zones = [{"name": t["zone"]["name"], "zr": B.ZSUM["first"] + i} for i, t in enumerate(B.T3)]
    return spec.write(B, spec.load("Zone HH"), {"PR": B.PR, "years": _years(B), "zones": zones})


# ----------------------------------------------- the example technical.xlsx 'Tech ', 'Tech1', 'Tech2' (9-Nov-2026)
STAGES = ("init", "mid", "ult")


def _factor(B, char, j):
    """A ward's growth factor of stage j (0 base, 1 middle, 2 design) on the ward table's year: its character's in the
    growth table A of sheet Wards (Far-open there balanced to the projection), else the adopted projection's."""
    g = (getattr(B, "WARDS", None) or {}).get("grow") or {}
    if char in g:
        return f"Wards!${B.col(4 + j)}${g[char]}"
    f = B.info.get("projection") or {}
    r = f.get("town_ratio_from") or f.get("ratio_from")
    return f"{r[STAGES[j]]:.6f}" if r else "1"


def town_wards(B):
    """'Tech ' Ward wise population of the town (and the example's 'T' WARDWISE POPULATION AND AREA; spec
    town_wards.json): every ward of the town's list (city_wards, imported on the page) - its population and households
    of the list's year, Eq. area, the 2011 census, density, character (the list's, else by the density limits) - grown
    to the base / middle / design years by its character's factors (households in proportion); the total, 10 %
    floating, the grand total."""
    T = B.info.get("town") or {}
    rows = T.get("rows") or []
    if not rows:
        return None
    PR = B.PR
    yr = T.get("year") or ""
    heads = ["Sl. No.", "W. No.", "Ward Name", f"Population {yr}", f"H.H. {yr}", "Eq. area (ha)", "Census 2011",
             f"Density {yr} (per ha)", "Character of ward"]
    for _, k in YEARS:
        heads += [f'="Population "&{PR[k]}', f'="H.H. "&{PR[k]}']
    note = (f"{EX} 'Tech ' (and 'T' WARDWISE POPULATION AND AREA): the town's list of wards ({T.get('city')}, imported "
            "on the page); each ward x the factors of its character (sheet Wards, A - Far-open balanced to the adopted "
            "projection, so the town's wards add up to it; CPHEEO Manual on Water Supply 2024 Part A Annexure 2.7), a ward "
            "without a character by the adopted method; households in proportion; the character by the list, else by the "
            "density on the Eq. area.")
    ctx = {"PR": PR, "city_u": str(T.get("city") or "THE TOWN").upper(), "heads": heads, "note": note,
           "rows": [dict({k: w.get(k) for k in ("no", "name", "pop", "hh", "area", "census")}, char=w.get("char") or "-",
                         f=[_factor(B, w.get("char"), j) for j in range(3)]) for w in rows]}
    ws = spec.write(B, spec.load("Town Wards"), ctx)
    t = ctx["row"]["t"]
    B.TOWN = {"total": t, "floating": t + 1, "grand": t + 2}
    return ws


def ward_projection(B):
    """'Tech1' WARD WISE POPULATION PROJECTION (spec ward_proj.json): the project's wards (the page's table; sheet
    Wards) - % covered, population, floating, total of the three years; then the town's population (T2) and the
    project's with floating, and the water demand of both (the WTP's load left out - user decision 9-Nov-2026: the
    source is tube wells)."""
    WS = getattr(B, "WARDS", None) or {}
    wt = B.info.get("ward_table")
    if not wt or not WS.get("x0"):
        return None
    PR, T1 = B.PR, B.T1
    TW, town = getattr(B, "TOWN", None), B.info.get("town") or {}
    yrs = [PR["base_year"], PR["mid_year"], PR["design_year"]]
    stage = [["Initial stage"], ["Middle stage"], ["Design stage"]]
    town_name = town.get("city") or "the town"
    ctx = {"PR": PR, "years": _years(B), "xs": [WS["x0"] + i for i in range(WS["n"])], "stage": stage,
           "sec_town": [1] if TW else [], "town_name": town_name, "town_u": str(town_name).upper(),
           "fire_t": f"T1!${T1['fire_col']}${T1['total']}",
           "dem_town": f"Water demand for {town_name}", "dem_proj": "Water demand for the project area",
           "proj_rows": [[d, f"={yrs[j]}", f"={B.col(3 + j)}{{row[t]}}", j + 1] for j, (d,) in enumerate(stage)]}
    if TW:
        ctx["town_first"] = [["Present stage", town.get("year") or "", f"='Town Wards'!D{TW['total']}", 1]]
        ctx["town_rows"] = [[d, f"={yrs[j]}", f"='Town Wards'!{B.col(10 + 2 * j)}{TW['total']}", j + 2]
                            for j, (d,) in enumerate(stage)]
    return spec.write(B, spec.load("Ward Proj"), ctx)


def zone_population(B):
    """'Tech2' ZONE WISE POPULATION (spec zone_pop.json): each operation zone - the wards in it (their contribution:
    the share of the ward's design-year population in the zone), population, floating and total of the three years;
    a zone with no ward on the map one row of its own (sheet T1)."""
    T = B.info.get("tech") or {}
    W = T.get("wards") or []
    zones = []
    for t in B.T3:
        zn = t["zone"]["name"]
        rows = [{"no": str((w.get("table") or {}).get("no") or w["name"]), "pct": True,
                 "share": round(p["ult"] / max(w["pop"]["ult"], 1), 4), "p": [p[k] for k in STAGES]}
                for w in W if zn in w["oz"] for p in (w["oz"][zn],)]
        if not rows:                                           # no ward on the map: the zone itself (sheet T1)
            x2 = B.T1["rows"][zn]
            rows = [{"no": "Whole zone", "share": "-", "pct": False, "p": [f"=T1!{c}{x2}" for c in "DEF"]}]
        zones.append({"name": zn, "rows": rows})
    ctx = {"PR": B.PR, "years": _years(B), "nums": [[B.col(c), c] for c in range(1, 12)], "zones": zones}
    return spec.write(B, spec.load("Zone Pop"), ctx)


def write(B):
    """The sheets above; returns their (pre-rename) names, in order."""
    made = []
    for f in (wards, town_wards, ward_projection, zone_population, dmas, requirement, mass_balance, static_head,
              pipe_table, dma_demand, zone_summary, oht_details, dma_household, zone_household):
        ws = f(B)
        if ws is not None:
            made.append(ws.title)
    return made
