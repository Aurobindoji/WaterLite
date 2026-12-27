"""The water DPR's phase 2 sheets (user decisions 31-Oct-2026): the rising mains of the new tube wells (rising.py).

    RM Design  (renamed T7 Rising Main)   each new tube well's main: length, discharge, static head, the economical size
               and its surge (values of the design); then for each the candidate sizes with live formulas - pipe (+
               specials), pump sets (+ standby, replaced after 15 years), capitalised energy - so a change of the yellow
               parameters shows at once whether the size of the design is still the least (CPHEEO 6.7, Annexure 6.1)
    RM         (renamed D5 Rising Main)   the estimate: pipes, specials, excavation, laying, a sluice valve and a non
               return valve at each tube well, air valves (one a km), a scour valve each, thrust blocks of DI mains,
               road dismantling / reinstatement by the road shares of sheet Project - its total in ABS Com
"""
import math

from .. import helpers as wd
from . import spec
from .base import ROADS, SOR_RNG, q, size_key


def _done(B):
    R = B.info.get("rising") or {}
    return [t for t in R.get("tws") or [] if t.get("size")]


def laid_rate(S):
    """(size, class) -> Rs / m laid: the UPJN supply rate + carting / laying (HDPE AOR, DI SOR); a DI main in K9 at
    the K9 supply rate (M.193, pipe_supply_k9), the laying alike - for the economical size too (rising.economic;
    CPHEEO 6.7.4: the DSR price is good enough)."""
    from .. import rates
    sor = {str(c): r for c, _, _, r in rates.sor()["items"] if c and r is not None}     # with the user's rates

    def rate(s, cls="K7"):
        sup = S["pipe_supply_k9"].get(s) if cls == "K9" else None
        lay = S["hdpe_carting"].get(s, 0.0) if s.startswith("HDPE") else sor.get(S["di_laying_sor"].get(s), 0.0)
        return float(sup if sup is not None else S["pipe_supply"].get(s, 0.0)) + float(lay or 0.0)
    return rate


def design(B):
    """Sheet RM Design (see the module text; spec rm_design.json)."""
    tws = _done(B)
    B.RMT = None
    if not tws:
        return
    crit, S = B.crit, B.S
    sz = {s["name"]: s for s in wd.load_pipes()}
    rate = laid_rate(S)
    m0 = 18                                             # the mains' first row (the spec's: 9 parameters from row 6)
    mains, alts = [], []
    for i, t in enumerate(tws):
        vals = [i + 1, t["name"], t["oz"], "map" if t.get("placed") else "suggested", t["length_m"], t["q_lps"],
                t["static_m"], t["size"] + (f" {t['cls']}" if t.get("cls") else ""), t["v"], t["hf_m"], t["head_m"],
                t["kw"], t["celerity"], t["surge_m"], t["max_m"], t["rating_m"],
                "OK" if t["surge_ok"] else "class / protection"]
        mains.append({"v": [[B.col(c), v, isinstance(v, float)] for c, v in enumerate(vals, 1)], "ok": t["surge_ok"]})
        alts.append({"name": t["name"], "src": m0 + i, "na": len(t["alts"]) - 1,
                     "alts": [{"label": a["size"] + (" K9" if a.get("cls") == "K9" else ""), "id": sz[a["size"]]["id_mm"],
                               "C": sz[a["size"]]["C"], "rate": round(rate(a["size"], a.get("cls", "K7")), 2),
                               "design": "design" if a.get("best") else ""} for a in t["alts"]]})
    ctx = {"X": crit["rising_main_economics"]["value"], "hrs": crit["tubewell_pumping_hours"]["value"],
           "mains": mains, "tws": alts}
    spec.write(B, spec.load("RM Design"), ctx)
    assert ctx["row"]["m_first"] == m0
    B.RMT_ROWS = (ctx["row"]["m_first"], ctx["row"]["m_last"])   # the mains' rows: OZ C, length E, size H (dpr_front)
    B.RMT = True


def estimate(B):
    """Sheet RM (see the module text; spec rm.json): the items are counted here (their rows for the formulas of the
    later ones), the sheet written by the spec. B.RM = {"lakh": its total in lakh} or None."""
    tws = _done(B)
    B.RM = None
    if not tws:
        return
    S, PR = B.S, B.PR
    tr = S["trench"]
    by, n_by = {}, {}                                    # "DI 200" / "DI 200 K9" (class above K-7, user 31-Oct-2026)
    key = lambda t: t["size"] + (" K9" if t.get("cls") == "K9" else "")
    for t in tws:
        by[key(t)] = by.get(key(t), 0.0) + t["length_m"]
        n_by[key(t)] = n_by.get(key(t), 0) + 1
    sizes = sorted(by, key=lambda s: (size_key(s)[0] != "HDPE", size_key(s)[1], s))
    base = lambda s: s.replace(" K9", "")
    bp = S["civil"]["rm_bypass_m"]                       # bye pass at the OHT, each main (Riverside water DPR p205)
    Q = {s: 6 + i for i, s in enumerate(sizes)}          # quantities by size (as sheet RC), from row 6
    tot = 6 + len(sizes)
    h = tot + 3
    sv = "'SV Rate'"
    R = S["valve_rate_row"]
    lines = []
    x = [h + 1]
    lookup = lambda code: f"IFERROR(VLOOKUP({code},{SOR_RNG},4,0),0)"

    def title(no, text):
        lines.append({"title": True, "no": no, "text": text, "h": max(15, 15 * math.ceil(len(text) / 75))})
        x[0] += 1

    def item(no, ref, text, qty, rate, unit, src, rate_inp=False, no_=None, e=None, pct=False):
        lines.append({"item": True, "no": no, "ref": ref, "text": text, "no_": no_, "has_no": no_ is not None, "e": e,
                      "qty": qty, "rate": rate, "inp": rate_inp and not pct, "plain": not rate_inp and not pct,
                      "pct": pct, "unit": unit, "src": src, "h": None})
        x[0] += 1
        return x[0] - 1
    title(1, "Supply of the following pipes for the rising mains (DI to IS 8329, HDPE to IS 4984) including F.O.R. "
             "destination, all taxes and insurance, loading and unloading")
    sup = {}
    for s in sizes:
        mat, d = size_key(s)
        if s.endswith(" K9"):
            sup[s] = item("", "UPJN Rate", f"{d} {S['pipe_text']['DI K9']}", f"=E{Q[s]}+{bp}*D{Q[s]}",
                          S["pipe_supply_k9"].get(base(s), 0), "Rmt", "UPJN rate 2025-26 M.193 (K-9) - yellow",
                          rate_inp=True)
            continue
        sup[s] = item("", "UPJN Rate", f"{d} {S['pipe_text'].get(mat, mat)}", f"=E{Q[s]}+{bp}*D{Q[s]}",
                      S["pipe_supply"].get(s, 0),
                      "Rmt", "Elmwood 'DS' I9:I20 (UPJN rate) - yellow", rate_inp=True)
    title(1.1, "Supply of specials for the above pipes")
    for mat in ("HDPE", "DI"):
        rows_ = [sup[s] for s in sizes if size_key(s)[0] == mat]
        if rows_:
            item("", "", f"{S['specials'][mat] * 100:g} % of the cost of the {mat} pipes",
                 "=" + "+".join(f"K{y}" for y in rows_), S["specials"][mat], "Rs", "Elmwood 'DS' K21:K22", pct=True)
    item(2, S["excavation_sor"], "Excavation of earth in ordinary soil for pipe line trenches including lift up to 1.50 m "
                                 "and lead up to 50 m, refilling, watering, ramming and disposal of surplus earth",
         f"=G{tot}", "=" + lookup(S["excavation_sor"]), "Cum", f"SOR {S['excavation_sor']}")
    title(3, "Carting (up to 8 km) of the following pipes and specials to the site, lowering into trenches, laying true "
             "to alignment and gradient and testing")
    for s in sizes:
        mat, d = size_key(s)
        if mat == "HDPE":
            item("", "AOR", f"{d} {S['pipe_text']['HDPE']}", f"=E{Q[s]}+{bp}*D{Q[s]}", S["hdpe_carting"].get(s, 0),
                 "Rmt", "Elmwood 'DS' I48:I50 (AOR) - yellow", rate_inp=True)
        else:
            code = S["di_laying_sor"].get(base(s))
            item("", code, f"{d} {S['pipe_text']['DI K9' if s.endswith(' K9') else 'DI']}", f"=E{Q[s]}+{bp}*D{Q[s]}",
                 "=" + lookup(code) if code else 0, "Rmt", f"SOR {code}")
    vop = S["valve_of_pipe"]
    dn = {}
    for s in sizes:
        d = vop.get(base(s))
        if d:
            dn[d] = dn.get(d, []) + [Q[s]]
    title(4, "Supply, carting and fixing of DI sluice valves (IS 780, PN 10) at the outlet of each tube well, with fittings")
    for d in sorted(dn):
        n = "=" + "+".join(f"D{y}" for y in dn[d])
        rr = R.get(str(d))
        item("", "Quotation", f"{d} mm - supply", n, f"={sv}!C{rr}" if rr else 0, "Nos", f"{sv} C{rr}")
        item("", "SOR", f"{d} mm - carting and fixing", n, f"={sv}!E{rr}" if rr else 0, "Nos", f"{sv} E{rr}")
    title(5, "Supply and fixing of DI DF non return valves (IS 5312 Part 1) at the outlet of each tube well "
             "(CPHEEO 6.16.10: an NRV against the return flow on a pump stop)")
    for d in sorted(dn):
        rr = R.get(str(d))
        item("", "UPJN Rate", f"{d} mm - supply", "=" + "+".join(f"D{y}" for y in dn[d]), S["nrv_rate"].get(str(d), 0),
             "Nos", "UPJN rate 2025-26 M209 (DI DF NRV) - yellow", rate_inp=True)
        item("", "SOR", f"{d} mm - carting and fixing", "=" + "+".join(f"D{y}" for y in dn[d]),
             f"={sv}!E{rr}" if rr else 0, "Nos", f"{sv} E{rr} (as a sluice valve of the size)")
    item(6, "Quotation", "Supply, installation and testing of single / double ball type air valves 50 mm with fittings "
                         "(one a km of each main, at its high points)", f"=F{tot}", f"={sv}!C{R['air']}+{sv}!E{R['air']}",
         "Nos", f"{sv} C{R['air']} + E{R['air']}")
    item(7, "Quotation", "Scour valve 80 mm at the low point of each main, supply and fixing", f"=D{tot}",
         f"={sv}!C{R['80']}+{sv}!E{R['80']}", "Nos", f"{sv} C{R['80']} + E{R['80']}")
    ch = S["chambers"]["masonry"]
    item(7.1, "AOR", "Sluice valve chamber (masonry type) for the sluice valve of each main (Riverside water DPR p209)",
         f"=D{tot}", f"={ch}", "Nos", ch)
    th = S["thrust"]
    dis = [s for s in sizes if size_key(s)[0] == "DI" and base(s) in th["sheets"]]
    if dis:
        title(8, f"RCC thrust blocks (1:1.5:3) for the DI mains including reinforcement, centering and shuttering - one "
                 f"per {th['spacing_m']} m")
        for s in dis:
            r = x[0]
            item("", th["rcc_sor"], f"{size_key(s)[1]} mm", f"=D{r}*E{r}", "=" + lookup(th["rcc_sor"]), "Cum",
                 f"SOR {th['rcc_sor']}; volume {th['sheets'][base(s)]} D46", no_=f"=ROUNDUP(E{Q[s]}/{th['spacing_m']},0)",
                 e=f"={q(th['sheets'][base(s)])}!D46")
            r = x[0]
            item("", th["steel_sor"], f"{size_key(s)[1]} mm - MS reinforcement", f"=D{r}*E{r}",
                 "=" + lookup(th["steel_sor"]), "Kg", f"SOR {th['steel_sor']}; steel {th['sheets'][base(s)]} D47",
                 no_=f"=ROUNDUP(E{Q[s]}/{th['spacing_m']},0)", e=f"={q(th['sheets'][base(s)])}!D47")
    title(9, "Dismantling of the following road surfaces for laying the rising mains including sorting, stacking and "
             "disposal up to 50 m")
    rr = {}
    for j, k in enumerate(ROADS[:4]):
        rr[k] = item("", "AOR", k, f"={B.col(8 + j)}{tot}", f"={S['road_rates'][k][0]}", "Sqm", S["road_rates"][k][0])
    title(10, "Reinstatement of the following road surfaces with old and new materials")
    for k in ROADS[:4]:
        item("", "AOR", k, f"=H{rr[k]}", f"={S['road_rates'][k][1]}", "Sqm", S["road_rates"][k][1])
    ctx = {"heads": ["S.N.", "Size", "OD (mm)", "Mains (nos)", "Length (m)", "Air valves (nos)", "Excavation (cum)"] +
           [f"{k} (sqm)" for k in ROADS[:4]], "roads": [[B.col(8 + j), PR["road:" + k]] for j, k in enumerate(ROADS[:4])],
           "bp": bp, "tr": tr, "lines": lines,
           "sizes": [{"s": s, "d": size_key(s)[1], "n": n_by[s], "len": round(by[s], 1),
                      "air": sum(math.ceil(t["length_m"] / 1000) for t in tws if key(t) == s)} for s in sizes],
           "note": f"Mains of sheet RM Design + a {bp:g} m bye pass at the OHT each (Riverside water DPR p205; pipes, "
                   f"laying and excavation); excavation L x (D + {tr['width_add_m']}) x (D + {tr['depth_add_m']}), road "
                   "cutting (D + 0.6) x the length under each road (road shares of sheet Project), as sheet RC; air valves "
                   "one a km of each main."}
    spec.write(B, spec.load("RM"), ctx)
    row = ctx["row"]
    assert (row["tot"], row["h"]) == (tot, h)
    B.RM = {"lakh": f"RM!$K${row['say']}", "km": f'ROUND(RM!$E${tot}/1000,2)&" Km, {len(tws)} mains"'}
