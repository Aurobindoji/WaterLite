"""E&M works of the water DPR (dpr.py) and their O&M, in the format of the U.P. Jal Nigam E&M estimate 'Riverside R3 dt
29.1.2026' (Construction Division E&M, Springfield; Riverside extended area, sub zones 1-15) - user decisions 26-Oct-2026:
for every OZ from the design, new tube wells from the +15 years pumping main demand (sheet TW), a size between two of
R3 linear between them (beyond: by the size ratio, the exponent of the end pair).

    EM rates W   R3's rates (yellow): tube well, TW pumping plant by motor HP, OHT automation by outlet diameter,
                 booster set by HP, CWR pump by HP, the fixed items
    EM TS        one row per OZ: new tube wells and their motor (sheets TW, T3), the OHT outlet, the booster (VFD pump
                 of the design at an existing OHT too low), the CWR pumps (flow, head, HP)
    EM           R3 'Gen Abs': per OZ tube wells, TW pumping plants, SCADA, OHT automation, booster, CWR pumping plant,
                 its SCADA and sub-station, trial run, power connections; LCS once; totals by part
    EM O&M       R3 '5year O&M revise': staff, electricity, chlorination, repair, 5 years

    write(B) -> B.EM = {"parts": [(label, lakh cell, breakup head, qty text)], "power": lakh cell, "om": lakh cell,
                        "elec_year": Rs cell}
"""
import re

from . import spec
from .base import motor_margin, standby

PARTS = [("tw", "Construction of new tube wells", "Miscellaneous"),
         ("tw_pp", "Tube well pumping plants", "Machinery works"),
         ("tw_scada", "SCADA automation of tube wells", "Machinery works"),
         ("oht_auto", "OHT automation", "Machinery works"),
         ("booster", "Booster pumping plants with VFD", "Machinery works"),
         ("cwr_pp", "CWR pumping plants", "Machinery works"),
         ("cwr_scada", "SCADA automation of CWR pumping plants", "Machinery works"),
         ("cwr_sub", "LT / HT panels with sub-stations for CWRs", "Machinery works"),
         ("lcs", "Local control station", "Machinery works"),
         ("dma", "DMA equipment (sluice valve, flow meter, dismantling joint)", "Machinery works"),
         ("tr", "Three months trial run", "Miscellaneous")]


def q(name):
    return "'" + name.replace("'", "''") + "'" if re.search(r"[^A-Za-z0-9_]", name) else name


def _rates(B, M):
    """Sheet EM rates W (spec em_rates_w.json). Returns (interp(key, x) -> formula, fixed(key) -> cell)."""
    tables = [dict(t, key=k, many=len(t["points"]) > 1) for k, t in M["tables"].items()]
    fixed = [{"key": k, "v": v, "text": text, "src": src, "_key": "fx_" + k} for k, (v, text, src) in M["fixed"].items()]
    ctx = {"tables": tables, "fixed": fixed}
    spec.write(B, spec.load("EM rates W"), ctx)
    row = ctx["row"]
    tables = {t["key"]: (row[f"p_{t['key']}_first"], row[f"p_{t['key']}_last"], row["e_" + t["key"]]) for t in tables}
    fixed = {f["key"]: f"'EM rates W'!$C${row[f['_key']]}" for f in fixed}
    sh = "'EM rates W'!"

    def interp(key, x):
        a, b, e = tables[key]
        A, V = f"{sh}$C${a}:$C${b}", f"{sh}$D${a}:$D${b}"
        lo = f"{sh}$D${a}*(({x})/{sh}$C${a})^{sh}$C${e}"
        hi = f"{sh}$D${b}*(({x})/{sh}$C${b})^{sh}$D${e}"
        if a == b:
            return f"IF(({x})>0,{lo},0)"
        m = f"MATCH({x},{A},1)"
        lin = f"INDEX({V},{m})+(({x})-INDEX({A},{m}))*(INDEX({V},{m}+1)-INDEX({V},{m}))/(INDEX({A},{m}+1)-INDEX({A},{m}))"
        return f"IF(({x})<=0,0,IF(({x})<={sh}$C${a},{lo},IF(({x})>={sh}$C${b},{hi},{lin})))"
    return interp, fixed


def _ts(B, M):
    """Sheet EM TS (spec em_ts.json): one row per OZ. Returns {key: column letter}, first row, last row."""
    R, P = M["rules"], B.S["pump"]
    SB = B.crit["standby_pumps"]["value"]                 # CPHEEO 5.7.5 (user decisions 7-Nov-2026)
    sp = spec.load("EM TS")
    cols = sp["cols"]
    col = {c[0]: B.col(2 + i) for i, c in enumerate(cols)}
    first = 6
    zones = []
    for i, t in enumerate(B.T3):
        x, s, rf, z = first + i, q(t["sheet"]), t["ref"], t["zone"]
        C = lambda k: f"{col[k]}{x}"
        hp = f"{C('cq')}*60*{C('ch')}/4500/{R['cwr_efficiency']}"          # a CWR pump's HP input
        d = re.search(r"(\d+)", z.get("outlet") or "")
        vals = {"oz": z["name"], "tw": f"=TW!O{6 + i}", "hp": f"={s}!F{rf['bhp']}", "hrs": f"={s}!E{rf['q_pump'] - 3}",
                "dia": int(d.group(1)) if d else 0, "vh": z.get("vfd_head_m") or 0,
                "vq": round(z.get("flow_lps") or 0.0, 2) if z.get("vfd_head_m") else 0,
                "vkw": z.get("vfd_kw") or 0,
                "bw": f"=IF({C('vkw')}>0,ROUNDUP({C('vq')}/{R['booster_lps_per_pump']},0),0)",
                "bs": f"={standby(C('bw'), SB)}",
                "bhp": f"=IF({C('bw')}>0,CEILING({C('vkw')}/0.746/{C('bw')}*"
                       f"(1+{motor_margin(P, C('vkw') + '/' + C('bw'))}),5),0)",
                "ckl": f"={s}!F{rf['cwr']}", "cw": f"=IF({C('ckl')}>0,{R['cwr_working']},0)",
                "cs": f"={standby(C('cw'), SB)}",
                "cq": f"=IF({C('cw')}>0,{s}!E{rf['pm']}*1000/({C('hrs')}*3600)/{C('cw')},0)",
                "ch": f"=IF({C('cw')}>0,{s}!F{rf['cwr_head']},0)",
                "chp": f"=IF({C('cw')}>0,CEILING({hp}*(1+{motor_margin(P, hp + '*0.746')}),5),0)",
                "q": f"=TW!I{6 + i}", "tws": f"=TW!N{6 + i}", "rb": f"=TW!P{6 + i}"}
        zones.append({"cells": [[col[k], vals[k], fmt, inp] for k, _, _, fmt, inp in cols]})
    sb_text = ", ".join(f"{(SB[k - 1][0] + 1) if k else 1}-{up} W + {s} S" for k, (up, s) in enumerate(SB))
    ctx = {"zones": zones, "R": R, "sb_text": sb_text, "heads": ["S.No."] + [c[1] for c in cols],
           "widths": dict({"A": 6}, **{col[c[0]]: c[2] for c in cols})}
    spec.write(B, sp, ctx)
    return col, first, first + len(B.T3) - 1


def write(B):
    """The E&M sheets (see the module text); sets B.EM."""
    M = B.S["em"]
    interp, fixed = _rates(B, M)
    col, f0, f1 = _ts(B, M)
    B.EMTS = {"col": col, "first": f0}                  # for the panel and booster rooms (civil.buildings)
    T = lambda k, i: f"'EM TS'!${col[k]}${f0 + i}"
    from . import emd  # the E&M design sheets give the cost (user decision 6-Nov-2026)
    X = emd.write(B, T)
    works, power = [], []

    def line(no, text, qty, unit, rate, part, yq=False):
        return {"no": no, "text": text, "qty": qty, "unit": unit, "rate": rate, "part": part, "yq": yq}
    zones = []
    for i, t in enumerate(B.T3):
        z = t["zone"]
        has_b, has_c = f"IF({T('bw', i)}>0,1,0)", f"IF({T('ckl', i)}>0,1,0)"
        tw_rb = f"{T('tw', i)}+{T('rb', i)}"            # new (standby too) and rebored: a pumping plant each
        n_b = f"({T('bw', i)}+{T('bs', i)})"
        n_c = f"({T('cw', i)}+{T('cs', i)})"
        works = [
            line(1, f'="Construction of tube well "&{X["hd"][i]}&" x "&{X["dia"][i]}&" mm ("&{T("tw", i)}&" new, "&'
                    f'{T("tws", i)}&" of them standby)"', f"={T('tw', i)}", "Nos", f"={X['tw'][i]}", "tw"),
            line(2, f'="Rebore of tube well "&{X["hd"][i]}&" x "&{X["dia"][i]}&" mm"', f"={T('rb', i)}", "Nos",
                 f"={X['tw'][i]}", "tw"),
            line(3, f'="TW pumping plant, "&{T("hp", i)}&" HP (new and rebored)"', f"={tw_rb}", "Nos",
                 "=" + interp("tw_pp", T("hp", i)), "tw_pp"),
            line(4, "SCADA automation of TW (new and rebored)", f"={tw_rb}", "Nos", f"={fixed['tw_scada']}", "tw_scada"),
            line(5, "Connection, laying & replacement of old LT cable for rebored TW, submersible cable to the existing "
                    "pump house", f"={T('rb', i)}", "Nos", f"={fixed['rebore_cable']}", "tw_pp"),
            line(6, f'="Automation of OHT of "&{T("dia", i)}&" mm outlet"', 1, "Job", "=" + interp("oht_auto", T("dia", i)),
                 "oht_auto", yq=True),
            line(7, f'="Booster pumping plant with VFD, "&{T("bw", i)}&" W + "&{T("bs", i)}&" S x "&{T("bhp", i)}&" HP"',
                 f"={has_b}", "Job",
                 f"={n_b}*{interp('booster', T('bhp', i))}+{fixed['booster_lot']}+{n_b}*{fixed['booster_pt']}", "booster"),
            line(8, f'="CWR pumping plant, "&{T("cw", i)}&" W + "&{T("cs", i)}&" S x "&{T("chp", i)}&" HP"', f"={has_c}",
                 "Job", f"={n_c}*{interp('cwr_pump', T('chp', i))}+{fixed['cwr_pp_rest']}", "cwr_pp"),
            line(9, "SCADA automation of CWR pumping plant", f"={has_c}", "Job", f"={fixed['cwr_scada']}", "cwr_scada"),
            line(10, f'="LT / HT panels with sub-station for CWR"&IF({X["tf_n"][i]}>0,", "&{X["tf_n"][i]}&" x "&'
                     f'{X["tf_kva"][i]}&" kVA transformers","")',
                 f"={has_c}", "Job", f"={fixed['cwr_sub']}+{X['tf_n'][i]}*{interp('transformer', X['tf_kva'][i])}",
                 "cwr_sub"),
            line(11, "Three months trial run of tube wells (new and rebored)", f"={tw_rb}", "Nos", f"={X['tr_tw'][i]}",
                 "tr"),
            line(12, "Three months trial run of booster pumping plant", f"={has_b}", "Job", f"={X['tr_b'][i]}", "tr"),
            line(13, "Three months trial run of CWR pumping plant", f"={has_c}", "Job", f"={X['tr_c'][i]}", "tr")]
        power = [
            line(14, "New power connection with transmission line for new tube wells", f"={T('tw', i)}", "Nos",
                 f"={X['pc_tw'][i]}", "power"),
            line(15, "New power connection with transmission line for CWR", f"={has_c}", "Job", f"={X['pc_c'][i]}",
                 "power"),
            line(16, "New power connection with transmission line for booster pumping plant", f"={has_b}", "Job",
                 f"={X['pc_b'][i]}", "power")]
        zones.append({"name": z["name"], "works": works, "power": power})
    lcs = [line(1, "Local control station (LCS)", M["rules"]["lcs"], "Job", f"={fixed['lcs']}", "lcs", yq=True)]
    # the DMA site equipment of every DMA, by its line size (Riverside water DPR p55, user decision 6-Nov-2026)
    dmas = [d for d in ((B.info.get("tech") or {}).get("dmas") or []) if d.get("line_mm")]
    by = {}
    for d in dmas:
        by.setdefault(d["line_mm"], []).append(d["name"])
    dml = []
    for i, (mm, names) in enumerate(sorted(by.items()), 1):
        s = ", ".join(names[:12]) + (" ..." if len(names) > 12 else "")
        dml.append(line(i, f"{mm} mm dia line size DMA equipment for {s}", len(names), "Job",
                        "=" + interp("dma_auto", mm), "dma"))
    ctx = {"zones": zones, "lcs": lcs, "dmas": dml, "parts": [{"key": k, "label": lab} for k, lab, _ in PARTS]}
    ws = spec.write(B, spec.load("EM"), ctx)
    ws.column_dimensions["G"].hidden = True
    row = ctx["row"]
    g, last_row = row["g"], row["g"] - 1
    # the quantity of each part for ABS Com, as the Riverside water DPR p45 ("48 Nos", "15 Job", ...; user 7-Nov-2026)
    rng = lambda k: f"'EM TS'!${col[k]}${f0}:${col[k]}${f1}"
    q_em = lambda k: f'SUMIF(EM!$G$6:$G${last_row},"{k}",EM!$C$6:$C${last_row})'
    n_tw, n_c, n_b = (f"SUM({rng('tw')})+SUM({rng('rb')})", f'COUNTIF({rng("ckl")},">0")',
                      f'COUNTIF({rng("bw")},">0")')
    qty = {"tw": (n_tw, "Nos"), "tw_pp": (n_tw, "Job"), "tw_scada": (n_tw, "Job"), "oht_auto": (q_em("oht_auto"), "Job"),
           "booster": (n_b, "Nos"), "cwr_pp": (n_c, "Nos"), "cwr_scada": (n_c, "Jobs"), "cwr_sub": (n_c, "Job"),
           "lcs": (q_em("lcs"), "Job"), "dma": (q_em("dma"), "Nos"), "tr": (str(len(B.T3)), "Job")}
    parts = []
    for k, (key, label, head) in enumerate(PARTS):
        n, unit = qty[key]
        parts.append((label, f"EM!$F${row['parts_first'] + k}", head, f'=({n})&" {unit}"'))
    B.EM = {"parts": parts, "power": f"EM!$F${g + 1}", "works": f"EM!$F${g}",
            "power_qty": f'=({q_em("power")})&" Nos"'}
    _om(B, M, col, f0, f1)


def _om(B, M, col, f0, f1):
    """Sheet EM O&M (R3 '5year O&M revise')."""
    O = M["om"]
    rng = lambda k: f"'EM TS'!${col[k]}${f0}:${col[k]}${f1}"
    G = {k: rng(k) for k in col}
    years = [{"first": k == 0, "rep": k > 0 and k + 1 == O["repair_from_year"],
              "plain": k > 0 and k + 1 != O["repair_from_year"]} for k in range(5)]
    ctx = {"O": O, "G": G, "works": B.EM["works"], "years": years,
           "pc": {k: f"{O[k] * 100:g}" for k in ("duty", "repair", "inflation", "labour_cess", "gst", "centage")},
           "tw_kw": f"({G['hp']}*0.746+{O['tw_aux_kw']})",
           "cwr_kw": f"(({G['cw']}*{G['chp']}*0.746+{O['cwr_aux_kw']})*({G['ckl']}>0))",
           "run": f"({G['tw']}-{G['tws']})"}             # the working ones (the standby ones do not run)
    spec.write(B, spec.load("EM O&M"), ctx)
    row = ctx["row"]
    x, elec = row["w5"], row["elec"]
    # for Form J (E&M works): the 5 years' O&M without electricity (with GST) and the electricity, Rs lakh
    B.EMOM = {"works": f"ROUND(('EM O&M'!$F${x}+'EM O&M'!$F${x + 2})/100000,2)",
              "elec": f"ROUND('EM O&M'!$F${x + 4}/100000,2)"}
    lk = lambda r: f"ROUND('EM O&M'!$F${r}/100000,2)"
    B.EM["om_rows"] = {"elec": lk(x + 4), "works": lk(x), "cess": lk(x + 1), "gst": lk(x + 2), "cent": lk(x + 3)}
    B.EM.update(om=f"'EM O&M'!$F${row['say']}", elec_year=f"'EM O&M'!$F${elec}")
