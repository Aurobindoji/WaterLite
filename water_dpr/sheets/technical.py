"""The Project sheet and the technical statement of the water DPR: population projection, demand, storage, each OZ's
statement (T3), the summary and the tube wells (restructure stage 3, 15-Nov-2026: out of dpr.py)."""
import math

from . import spec
from .base import COVER, DEFAULT_TEXTS, ROADS, TEXTS, _previous, motor_margin, q, standby


# ------------------------------------------------------------------------------------------------------------ Project
def project(B, previous=None):
    info, crit, S = B.info, B.crit, B.S
    old = _previous(previous)
    st = info["stages"]
    y0 = st.get("base_year") or 2027
    cv = lambda k: crit[k]["value"]                                                    # noqa: E731
    vals = {key: old.get(key, info["title"] if key == "title" else DEFAULT_TEXTS.get(key, "")) for key, _ in TEXTS}
    vals.update(base_year=int(y0), pop_design=round(info["pop"]), pop_base=st.get("pop_initial") or round(info["pop"]),
                pop_mid=st.get("pop_mid") or round(info["pop"]), lpcd=cv("lpcd"), losses=cv("distribution_losses"),
                floating=cv("floating_share"), floating_lpcd=cv("floating_lpcd"), peak=cv("peak_factor"),
                ppc=cv("persons_per_connection"), min_share=cv("esr_capacity_share"), fire_share=cv("fire_storage_share"),
                round_kl=cv("oht_capacity_round_kl"), cwr_tw=cv("cwr_when_tubewells_over"),
                cwr_share=cv("cwr_capacity_share"), hc_shift=old.get("hc_shift", 0))
    vals.update({key: old.get(key) for key, _ in COVER})
    ref = lambda k: crit[k]["ref"]                                                     # noqa: E731
    note = {"base_year": "page: base year", "mid_year": "CPHEEO Table 2.7 S.No.1 p168: pumps for +15 years",
            "design_year": "pipes and ESRs for +30 years (S.No.1 p168)",
            "pop_design": "sum of the junctions' population of the design (zoning)",
            "pop_base": ("projection (sheet T): the junctions' base-year population" if info.get("projection") else
                         "page: population of the base year" + ("" if st.get("pop_initial") else " - not given: the design's population")),
            "pop_mid": ("projection (sheet T): base year x the adopted method's +15 / base" if info.get("projection") else
                        "page: population after 15 years" + ("" if st.get("pop_mid") else " - not given: the design's population")),
            "lpcd": ref("lpcd"), "losses": ref("distribution_losses"), "floating": ref("floating_share"),
            "floating_lpcd": ref("floating_lpcd"), "peak": ref("peak_factor"), "ppc": ref("persons_per_connection"),
            "min_share": ref("esr_capacity_share"), "fire_share": ref("fire_storage_share"),
            "round_kl": ref("oht_capacity_round_kl"), "cwr_tw": ref("cwr_when_tubewells_over"),
            "cwr_share": ref("cwr_capacity_share")}
    title_note = (f"(name kept from the previous DPR; the app's project name is '{info['title']}')"
                  if old.get("title") and old["title"] != info["title"] else None)
    ctx = {"v": vals, "note": note, "title_note": title_note, "roads": {k: S["road_share"][k] for k in ROADS}}
    spec.write(B, spec.load("Project"), ctx)
    B.PR.update(ctx["refs"])
    return B.PR


# ------------------------------------------------------------------------------------------------------------ T
def t_projection(B):
    """Population projection - the start of the technical statement as the Riverside water DPR p68-71 (user request
    7-Nov-2026; the methods as the Elmwood 'T', 30-Oct-2026; spec t.json): design period, the census of the town
    (horizontal and with the increase per decade, incremental increase and decadal rate, averages X, Y, r), the six
    methods worked out for the base, middle and design years (say: CEILING 5), their table, the adopted method; then the
    project area's population: P0 x the adopted projection's ratios; the graphs' data (the charts: projection_charts).
    Made always - with no census given on the page its years and populations are yellow blanks to fill (the design's
    population then as the page's)."""
    from ..population import NAMES, METHODS
    f, PR = B.info.get("projection"), B.PR
    cs = f["census"] if f else [(y, None) for y in range(1951, 2021, 10)]
    adopted = f["adopted"] if f else "geometrical"
    n_c = len(cs)
    w_text = ""
    if f and f.get("wards"):                           # wards with a character (7-Nov-2026): their own factors
        w = f["wards"]
        n = sum(1 for x in w["rows"] if x["char"])
        fo = f.get("far_open")
        w_text = (f"{n} of the {len(w['rows'])} wards grow by the factors of their character (Riverside water DPR p76; "
                  f"sheet Wards), the others by the adopted method: the project area base / middle / design "
                  f"{w['init']:,.0f} / {w['mid']:,.0f} / {w['ult']:,.0f}" +
                  ("; Far-open balanced to the adopted method: x " + " / ".join(f"{x:.4f}" for x in fo["factors"])
                   if fo else ""))
    ctx = {"PR": PR, "ulb": f'IF(""&{PR["ulb"]}="","the town",{PR["ulb"]})',
           "s0": "" if f else "IFERROR(", "s1": "" if f else ",0)",
           "cs": [{"y": y, "p": p, "i1": i > 0, "i2": i > 1} for i, (y, p) in enumerate(cs)],
           "nc2": n_c > 2, "nr": n_c - 1, "nm2": n_c - 2,
           "gm_prod": bool(f and all(g["rate"] > 0 for g in f["growth"])),
           "gm_t": "(" + "*".join("(1+F{row[cen_first]+%d})" % k for k in range(1, n_c)) + f")^(1/{n_c - 1})-1",
           "decs": [{"k": k, "first": k == 0} for k in range(9)],
           "ad": {m: m == adopted for m in METHODS}, "ad_name": NAMES[adopted][0],
           "x_ad": "{row[town_%s]}" % adopted, "x_ad2": "{row[proj_%s]}" % adopted,
           "z_note": "chosen on the page (default geometrical, as the Elmwood and Riverside DPRs)" +
                     ("" if f else "; no census given on the page - fill in the yellow census (the design's population is "
                                   "then the page's, not this projection's)"),
           "from_text": (f"the wards' population in the project in {f['from_year']}: {f['from_pop']:,.0f} (sheet Wards), "
                         "grown to the base year by the adopted method") if f and f.get("from_year") else "",
           "p0": f["base_pop"] if f else f"={PR['pop_base']}", "p0_inp": bool(f) and not f.get("from_year"),
           "za_note": "P0 x the projection of the year / of the base year (CEILING 5); the design's population on the "
                      "junctions (wards / the total) is the base year's, grown by the adopted ratios - Project rows of the "
                      "population" + ("" if f else " (no census: the page's)"),
           "w_text": w_text,
           "years_t": "&\", \"&".join("B{row[cen_first]+%d}" % i for i in range(n_c)),
           "cen_cols": [[B.col(4 + i), i] for i in range(n_c)], "hh_col": B.col(4 + n_c)}
    spec.write(B, spec.load("T"), ctx)
    row = ctx["row"]
    # the graphs (example technical.xlsx 'T': the census bar chart, the simple graph and semi-log plots; and the
    # methods compared - user decision 9-Nov-2026): their data in the sheet, the charts added after the sheets are
    # renamed (projection_charts - a chart's references carry the sheet's name)
    B.TCHART = {"d0": row["d0"], "nc": n_c, "methods": list(METHODS), "at": row["ch0"], "adopted": adopted,
                "low": min(p for _, p in f["census"]) if f else None}
    B.TPROJ = {"adopted_row": row["za1"]}



def demand_factors(B):
    """{what is designed: factor on the demand without losses}: the network's losses, + 1 % to the OHT, + 3 % in the WTP, + 1 % of the
    raw water main (CPHEEO Table 2.7 S.No.6)."""
    loss = round(B.crit["distribution_losses"]["value"] * 100, 4)
    return {f"{name} ({loss + more:g} %)": round(1 + (loss + more) / 100, 6) for name, more in
            (("Pumping Main from WTP / TW to OHT", 1), ("Water Treatment Plant", 4), ("Raw Water Rising Main", 5))}


def projection_charts(B, ws):
    """The graphs of sheet T1 Population (user decision 9-Nov-2026; example technical.xlsx 'T' charts 1-3): the census
    as bars, the simple graph method and the semi-log graph method (log scale) each with the census, and all the
    methods compared - Excel charts on the data block of t_projection, in the page's colours."""
    from openpyxl.chart import BarChart, Reference, ScatterChart, Series
    from ..population import NAMES
    C = getattr(B, "TCHART", None)
    if not C:
        return
    d0, nc, ms = C["d0"], C["nc"], C["methods"]
    col = {"arithmetical": "2A78D6", "incremental": "EB6834", "geometrical": "1BAF7A", "decreasing": "7E57C2",
           "graph": "EDA100", "semilog": "E87BA4"}
    # the DPR prints in black and white (dpr_format): each method its own marker and dash too
    mark = {"arithmetical": "square", "incremental": "triangle", "geometrical": "circle", "decreasing": "diamond",
            "graph": "x", "semilog": "star"}
    dash = {"arithmetical": "solid", "incremental": "dash", "geometrical": "solid", "decreasing": "sysDot",
            "graph": "lgDash", "semilog": "dashDot"}
    xs_c = Reference(ws, min_col=2, min_row=d0 + 1, max_row=d0 + nc)
    ys_c = Reference(ws, min_col=3, min_row=d0 + 1, max_row=d0 + nc)

    def axes(ch, title, log=False):
        ch.title = title
        ch.x_axis.title, ch.y_axis.title = "Year", "Population"
        ch.x_axis.delete = ch.y_axis.delete = False
        ch.y_axis.number_format = "#,##0"
        ch.width, ch.height = 13, 7.5
        if log:
            ch.y_axis.scaling.logBase = 10
            if C.get("low"):                              # from the decade below the smallest census
                ch.y_axis.scaling.min = 10 ** int(math.floor(math.log10(C["low"])))
        if ch.legend is not None:                         # below the plot, not over it
            ch.legend.position, ch.legend.overlay = "b", False
        return ch

    def census():
        s = Series(ys_c, xs_c, title="Census")
        s.marker.symbol, s.marker.size = "circle", 6
        s.marker.graphicalProperties.solidFill = "757575"
        s.graphicalProperties.line.noFill = True
        return s

    short = {"arithmetical": "Arithmetical", "incremental": "Incremental", "geometrical": "Geometrical",
             "decreasing": "Decreasing rate", "graph": "Simple graph", "semilog": "Semi-log graph"}

    def method(m, brief=False):
        k = ms.index(m)
        x = Reference(ws, min_col=2, min_row=d0 + nc, max_row=d0 + nc + 3)
        y = Reference(ws, min_col=4 + k, min_row=d0 + nc, max_row=d0 + nc + 3)
        s = Series(y, x, title=short[m] if brief else NAMES[m][0].replace(" (straight line fitted)", ""))
        s.marker.symbol, s.marker.size = mark[m], 6
        s.marker.graphicalProperties.solidFill = col[m]
        s.graphicalProperties.line.dashStyle = dash[m]
        s.smooth = False                                  # straight between the stages
        s.graphicalProperties.line.solidFill = col[m]
        s.graphicalProperties.line.width = 38100 if m == C["adopted"] else 19050
        return s
    bar = BarChart()
    bar.add_data(ys_c)
    bar.set_categories(xs_c)
    bar.legend = None
    bar.series[0].graphicalProperties.solidFill = "4F81BD"
    charts = [axes(bar, "Census population")]
    for m, title, log in (("graph", "Simple graph method", False), ("semilog", "Semi-log graph method", True)):
        ch = ScatterChart()
        ch.series.append(census())
        ch.series.append(method(m))
        charts.append(axes(ch, title, log))
    cmp = ScatterChart()
    cmp.series.append(census())
    for m in ms:
        cmp.series.append(method(m, True))
    charts.append(axes(cmp, "Projection of the town by each method"))
    cmp.height, cmp.legend.position = 9, "r"                   # six methods: the legend beside
    a = C["at"]
    for ch, cell in zip(charts, (f"B{a}", f"G{a}", f"B{a + 16}", f"G{a + 16}")):
        ws.add_chart(ch, cell)


# ------------------------------------------------------------------------------------------------------------ T1
def t1(B):
    """OZ-wise population and demand (Elmwood 'T1'), demand as the design (demand.py): (domestic + floating) x
    (1 + losses); fire 100 sqrt(P) shared by population (CPHEEO Table 2.7 S.No.13). The bulk consumers of each OZ (user
    30-Oct-2026): a yellow column of their own at the end (KLD, the same every year), in the demand without losses and,
    with the losses, in the distribution's - so in the pumping main, the tube wells and the OHT too; their list below."""
    PR, zs = B.PR, B.info["zones"]
    heads = ["Sl. No.", "Operation Zone (OHT)", "DMAs", "Population base year", "Population middle year",
             "Population design year", "Floating base", "Floating middle", "Floating design",
             "Demand without losses base (KLD)", "middle (KLD)", "design (KLD)",
             "Distribution network (with losses) base (KLD)", "middle (KLD)", "design (KLD)"]
    fac = list(demand_factors(B).items())
    for lab, _ in fac:
        heads += [f"{lab} base", "middle", "design"]
    heads += ["Fire demand design year (KLD)", "Total for OHT storage design year (KLD)",
              "Bulk consumers (KLD without losses, every year)"]
    cb = len(heads)                                            # the bulk column: its letter in the demand formulas
    first, last = 6, 6 + len(zs) - 1
    cf = 16 + 3 * len(fac)
    tech = B.info.get("tech") or {}
    zones = []
    for z in zs:
        own = tech.get("own_stages") and tech["oz"].get(z["name"])   # wards with a character: the OZ's own stages
        zones.append(dict({"name": z["name"], "dmas": z["dmas"], "pop": round(z["population"]), "own": bool(own),
                           "bulk": round(z.get("bulk_kld") or 0.0, 1)},
                          **({"init": own["init"], "mid": own["mid"]} if own else {})))
    ctx = {"PR": PR, "head": heads, "widths": {B.col(i + 1): w for i, w in enumerate([6, 22, 7] + [12] * (len(heads) - 3))},
           "zones": zones, "cb": B.col(cb), "cf": B.col(cf), "cs": B.col(cf + 1),
           "facs": [{"col": B.col(16 + 3 * k + j), "src": B.col(10 + j), "f": f} for k, (_, f) in enumerate(fac) for j in range(3)],
           "city": f"MAX({round(B.info.get('city_pop') or 0)},SUM($F${first}:$F${last}))", "sumcols": [B.col(c) for c in range(3, len(heads) + 1)],
           "bulk": [[i, b["name"], b.get("oz") or "-", b["node"], b["kld"], b["kl"], b["peak"], b["dist_m"]]
                    for i, b in enumerate(B.info.get("bulk") or [], 1)]}
    spec.write(B, spec.load("T1"), ctx)
    B.T1 = {"rows": {z["name"]: first + i for i, z in enumerate(zs)}, "total": ctx["row"]["tot"], "fire_col": B.col(cf),
            "store_col": B.col(cf + 1), "pm": [B.col(16 + j) for j in range(3)], "bulk_col": B.col(cb)}
    return B.T1


# ------------------------------------------------------------------------------------------------------------ Storage
def storage(B):
    """Mass balance of an OHT over a day (Elmwood 'T3' A.2; spec storage.json): inflow while filling (yellow 0-1 for
    each hour, from the page's filling hours) at 24 / pumping hours, draw-off by the pattern; balancing capacity = max
    excess - max deficit, in hours of the average demand -> share of the daily demand; the larger of it and 33 %."""
    from .. import helpers as dm
    crit = B.crit
    win = crit["oht_inflow_hours"]["value"]
    ctx = {"PR": B.PR, "hours": [dict({"fill": round(dm._on(win, h), 4), "draw": crit["draw_off_pattern"]["value"][h]},
                                      **({"first": True} if h == 0 else {})) for h in range(24)],
           "note1": crit["esr_capacity_share"]["ref"],
           "note2": crit["oht_inflow_hours"]["ref"] + "; " + crit["draw_off_pattern"]["ref"]}
    spec.write(B, spec.load("Storage"), ctx)
    B.share = "Storage!$G$37"
    B.mass = "Storage!$G$35"
    return B.share


# ------------------------------------------------------------------------------------------------------------ T3 (k)
# the rows of T3 (k) (spec t3.json: its layout is the same for every zone)
T3_REF = {"pop": 9, "float": 10, "dem": 11, "dist": 12, "pm": 13, "fire": 14, "q_pump": 21, "n_pump": 23, "hours": 24,
          "need": 31, "exist": 32, "new": 33, "cwr": 41, "cwr_d": 42, "cwr_head": 43, "head": 54, "bhp": 61}


def t3(B, k, z):
    """Technical statement of one OZ (Elmwood 'T3 (k)') - spec t3.json; here its values."""
    P, S = B.S["pump"], B.S
    sw = S["swd"]

    def _cone_of(zz):          # the cone of a new Intze OHT below its wall's SWD (user decision 10-Nov-2026)
        from .. import helpers as intze
        kl = intze.new_kl(zz.get("required_kl"), zz.get("capacity_kl"),
                           None if zz.get("locked") else B.crit["oht_capacity_round_kl"]["value"])   # the need, or the shortfall rounded up (as S.7)
        if not kl:
            return 0.0
        return round(intze.cone_depth(kl, next(d for c, d in sw if c is None or kl <= c)), 3)
    ref = dict(T3_REF)
    cap1 = f"IF(F{ref['new']}>0,F{ref['new']},F{ref['exist']})"   # the tank the pumps fill: the new one where there is
    swd = f"IF({cap1}<={sw[0][0]},{sw[0][1]},IF({cap1}<={sw[1][0]},{sw[1][1]},{sw[2][1]}))"
    cone = _cone_of(z)
    # the friction of its new tube wells' rising mains (the highest, + minor losses - sheet RM Design), else the allowance
    rm = ((B.info.get("rising") or {}).get("oz") or {}).get(z["name"])
    depth = z.get("water_depth_m")                # the full water depth of the design's tank, as the pump heads of T15 take it
    # the new OHT: what the need asks for, or the capacity the user has locked, whatever the need is
    locked, need = z.get("locked"), z["required_kl"]
    # what a locked capacity lacks: told where the project tells it, and counted from the rounded capacity as there
    asked = z.get("asked_kl") or need
    least = f"{asked}" if z.get("short") else f"MIN(F31,{asked})"
    both = "the existing OHT kept; the new one makes up the rest - both fill the OZ"
    ctx = {"new_f": f"=MAX(0,{need}-F32)" if locked else f"=IF(AND(F32>0,F32>={need}),0,CEILING(MAX(F31,{need})-F32,{B.PR['round_kl']}))",
           "new_note": "the capacity the user has locked in the project" if locked else
           "the shortfall, rounded up, not below the design's tank: an existing OHT is kept, a new one makes up the rest",
           "new_remark": f'=IF(F32+F33<{least}-0.5,"LESS THAN REQUIRED by "&TEXT({asked}-F32-F33,"#,##0")&" KL: the capacity is locked in the project",IF(AND(F32>0,F33>0),"{both}",""))'
           if locked else f'=IF(AND(F32>0,F33>0),"{both}","")',
           "k": k, "z": z, "PR": B.PR, "crit": B.crit, "P": P, "fac0": list(demand_factors(B))[0],
           "fire": B.T1["fire_col"], "x1": B.T1["rows"][z["name"]], "mass": B.mass, "cap_kl": z["capacity_kl"] or 0,
           "zoning_note": f"zoning: {z.get('asked_kl') or z['required_kl']:,.0f} KL required ({'existing' if z['existing'] else 'new'} OHT)" + (
               f", {z['required_kl']:,.0f} KL locked" if z.get("locked") else ""),
           "tw": 5 + k, "stg": z["staging_m"] if z["staging_m"] is not None else 0,
           "stg_note": "the design" + (f" (+{z['vfd_head_m']:g} m VFD pump at the outlet)" if z.get("vfd_head_m") else ""),
           "depth_f": round(depth, 2) if depth else f"={swd}" + (f"+IF(F{ref['new']}>0,{cone},0)" if cone else ""),
           "depth_note": "the design: the tank full" if depth else "CPHEEO Table 2.7 S.No.12 p175 (side water depth at the wall)" + (
               f" + {cone:.2f} m cone below it of a new Intze OHT (intze.py, user decision 10-Nov-2026)" if cone else ""),
           "fr": math.ceil(rm["friction_m"] * 2) / 2 if rm else P["friction_m"],
           "fr_note": ("rising mains of the new tube wells: the highest friction (+ minor losses) with the ground of the OHT above that of the tube well, sheet RM Design" if rm else
                       "allowance - no new tube well (existing rising mains)"),
           "margin_f": f"={motor_margin(P, 'F58*0.746')}"}
    ws = spec.write(B, spec.load("T3"), ctx)
    B.T3.append({"sheet": ws.title, "zone": z, "ref": ref})
    return ref


# ------------------------------------------------------------------------------------------------------------ Summary, TW
def summary(B):
    """Sheet Summary - spec summary.json; here the rows of each OZ's T3."""
    zones = [{"name": t["zone"]["name"], "s": q(t["sheet"]), "exist": t["ref"]["exist"], "new": t["ref"]["new"],
              "cw0": t["ref"]["cwr"] - 1, "cw": t["ref"]["cwr"], "stg": t["ref"]["head"] - 5} for t in B.T3]
    spec.write(B, spec.load("Summary"), {"zones": zones})
    B.SUM = {"first": 6, "last": 6 + len(B.T3) - 1}


def tube_wells(B):
    """Tube wells needed for +15 years (Elmwood 'TW'; spec tw.json): requirement of the pumping main less what the
    existing tube wells give, by tube wells of the proposed discharge."""
    cr = B.crit
    zones = [{"name": t["zone"]["name"], "s": q(t["sheet"]), "tw": t["zone"]["tubewells"],
              "lpm": cr["existing_tubewell_lpm"]["value"] if t["zone"]["tubewells"] or t["zone"].get("rebore") else 0,
              "hrs": t["ref"]["q_pump"] - 3, "req": t["ref"]["q_pump"] - 4, "rebore": t["zone"].get("rebore") or 0}
             for t in B.T3]
    note1 = (f"Existing tube wells: the number given on the map, {cr['existing_tubewell_lpm']['value']:g} LPM each "
             f"({cr['existing_tubewell_lpm']['ref']}) - fill in; proposed tube well {cr['tubewell_discharge_lpm']['value']:g} "
             "LPM. CWR: only the proposed ones counted (T14 C.1), as the zoning.")
    spec.write(B, spec.load("TW"), {"zones": zones, "lpm_new": cr["tubewell_discharge_lpm"]["value"], "note1": note1,
                                    "standby": "=" + standby("L{r}", (cr.get("standby_tubewells") or cr["standby_pumps"])["value"])})
