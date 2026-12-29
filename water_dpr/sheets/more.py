"""The abstracts, Form J, O&M, economics and front sheets of the water DPR workbook (dpr.py), in the format of the Elmwood
water estimate (user decision 26-Oct-2026):

    abstracts(B)       ABS Com (civil + E&M), ABS Civil, Breakup, Form J Com. (comprehensive), Form J Civil
    om_economics(B)    Repair on Works, A.Ex. Staff, Chemical, Electicity, Cess, Ann. Expe, Income, Economics,
                       5 Yr O&M Civil, 5Yr O&M Com
    checklist(B)       Checklist (the other front pages: front.py)

The parts of the project the design does not give (WTP, feeder main) are yellow lump sums (0 lakh) in ABS Com, to be
filled in; the civil lines in the order of the Riverside water DPR's abstract, the pump houses, site development,
staff quarters, GW recharge, MCS, panel rooms and repairs of OHTs from their estimates (civil.py); the E&M works,
power connections and their O&M from sheets EM and EM O&M (em.py). B = dpr.Book after the network, civil and E&M
sheets.
"""
from .base import q, size_key
from . import spec

HH_ROW = 10                 # sheet Income: the row of the household connections of each stage
OMC_CIVIL, OMC_TOTAL = 13, 23   # sheet 5Yr O&M Com: the civil works' total, the total (Riverside water DPR p57)
STAGES = (("Initial Stage", "base_year"), ("Middle Stage", "mid_year"), ("Ultimate Stage", "design_year"))
# breakup columns (Elmwood 'Breakup'): pipe line, building, RCC, machinery, miscellaneous
BREAK = ["Pipe line works", "Building works", "R.C.C. works", "Machinery works", "Miscellaneous"]
LUMP_BREAK = {"Water Treatment Plant": "R.C.C. works", "Feeder Main and appurtenant works": "Pipe line works"}


def signatures(B, ws, r, em=False):
    """The signatures under a Form J as the user's example (form j combined.xlsx, 7-Nov-2026) - spec signatures.json:
    Prepared By (the Assistant Engineers) and Checked by (the Computers), then the Executive Engineers and Recommended
    By (the Superintending Engineers), Approved By the Chief Engineer across; each a block of name, post, office,
    U.P. Jal Nigam (Urban), town - civil, and E&M beside it (em). Here: how the columns are shared."""
    PR, n = B.PR, ws.max_column
    k = 4 if em else 2                                   # blocks across: [civil, E&M] x [left, right]
    rest = list(range(3, n + 1))                         # the first block: S. No. and description
    per, extra = divmod(len(rest), k - 1)
    groups, c0 = [(1, 2)], 3
    for i in range(k - 1):
        w = per + (1 if i < extra else 0)
        groups.append((c0, c0 + w - 1))
        c0 += w
    left, right = (groups[:2], groups[2:]) if em else (groups[:1], groups[1:])
    span = lambda gs: [B.col(gs[0][0]), B.col(gs[-1][1])]                          # noqa: E731

    def blocks(gs, who):
        return [{"c0": B.col(g[0]), "c1": B.col(g[1]),
                 "v": [f'=IF(""&{PR[key]}="","","("&{PR[key]}&")")', post, f'=""&{PR[office]}', f'=""&{PR["agency"]}',
                       f'=""&{PR[place]}']} for g, (key, post, office, place) in zip(gs, who)]
    people = [("ae", "Assistant Engineer", "office", "place")] + \
        ([("ae_em", "Assistant Engineer", "office_em", "place")] if em else [])
    checks = [("computer", "Computer", "office", "place")] + ([("computer_em", "Computer", "office_em", "place")]
                                                              if em else [])
    ees = [("ee", "Executive Engineer", "office", "place")] + \
        ([("ee_em", "Executive Engineer", "office_em", "place")] if em else [])
    ses = [("se", "Superintending Engineer", "circle", "place")] + \
        ([("se_em", "Superintending Engineer", "circle_em", "place_em_circle")] if em else [])
    ctx = {"PR": PR, "last": B.col(n), "ls": span(left), "rs": span(right), "blocks1": blocks(left + right, people + checks),
           "blocks2": blocks(left + right, ees + ses)}
    return spec.into(B, ws, spec.load("signatures"), ctx, r)


def signatures_em(B, ws, r):
    """The text under Form J E&M as the Riverside water DPR's page (p51 of 790, user 7-Nov-2026; no names - the
    officers sign there) - spec signatures_em.json; here the columns."""
    n = ws.max_column
    thirds = [(1, 2), (3, n - 1), (n, n)]                # under the description, the amounts, the last amount
    ctx = {"PR": B.PR, "last": B.col(n),
           "thirds": [{"c0": B.col(a), "c1": B.col(b), "head": h, "post": p_} for (a, b), h, p_ in
                      zip(thirds, ("PREPARED BY", "CHECKED BY", "CHECKED BY"),
                          ("Assistant Engineer", "Computer", "Executive Engineer"))]}
    return spec.into(B, ws, spec.load("signatures em"), ctx, r)


# ------------------------------------------------------------------------------------------------------------ abstracts
def abstracts(B):
    """The abstracts of cost and the Forms J: ABS Com, ABS Civil, Breakup, Form J Com., Form J Civil, Form J E&M."""
    _abs_com(B)
    _abs_civil(B)
    _breakup(B)
    _form_j_com(B)
    _form_j_civil(B)
    form_j_em(B)


def _abs_com(B):
    """Sheet ABS Com: the civil and the E&M works -> B.AC, its cells by what they hold."""
    S = B.S
    L = S["lump_sums"]
    n_new, n_oz = B.OHT["n"], len(B.T3)
    km = f'=ROUND({B.SDS["pipe_total"]}/1000,2)&" Km"'
    tw = lambda c: f"SUM(TW!{c}6:{c}{5 + n_oz})"
    rm = getattr(B, "RM", None) or {}
    C = B.CIV
    # the civil works in the order of the Riverside water DPR's abstract (p45, user decision 6-Nov-2026); a part the
    # design gives no estimate of: a yellow lump sum (0)
    lines = [("Pump house cum chlorination room", f'={tw("L")}&" New + "&{tw("C")}&" Repair"', f"={C['ph']}",
              "Building works"),
             ("Construction of new RCC overhead tanks", f"{n_new} New", f"={B.OHT['lakh']}", "R.C.C. works"),
             ("Repairing of existing RCC overhead tanks", f"{B.OHT.get('n_repair', 0)} Repair",
              f"={B.OHT['repair']}" if B.OHT.get("repair") else "=0", "R.C.C. works"),
             ("Rising Main and appurtenant works", f"={rm['km']}" if rm else "1 Job",
              f"={rm['lakh']}" if rm else None, "Pipe line works"),
             ("Distribution network and appurtenant works with house water tap connections", km, f"={B.DS['lakh']}",
              "Pipe line works"),
             ("Site development works (boundary wall, gate, earth filling, internal road, landscaping and boundary wall "
              "repairing works)", "1 Job", f"={C['bw']}", "Miscellaneous"),
             # the quantities as the Riverside water DPR p45 ("7 New", "15 Nos", "11 Nos", "7 No."; 7-Nov-2026)
             ("Construction of new CWRs", f'={C["cwr_n"]}&" New"', f"={B.CWR['lakh']}", "R.C.C. works"),
             ("Construction of ground water recharge mechanism", f'={C["gwr_n"]}&" Nos"', f"={C['gwr']}",
              "Miscellaneous"),
             ("Construction of MCS building", f'={C["mcs_n"]}&" Nos"', f"={C['mcs']}", "Building works"),
             ("Construction of staff quarters", f'={C["sq_n"]}&" Nos"', f"={C['sq']}", "Building works"),
             ("Construction of HT panel room, LT panel room and booster pump room", f'=({C["rooms_n"]})&" No."',
              f"={C['rooms']}", "Building works")]
    lines += [(lab, "1 Job", None, LUMP_BREAK.get(lab, "Miscellaneous")) for lab in L["civil"]]
    ctx = {"civil": [{"lab": lab, "qty": qty, "val": val if val else 0, "val_in": not val, "head": head}
                     for lab, qty, val, head in lines],
           "em": [{"lab": lab, "cell": cell, "head": head, "qty": qty} for lab, cell, head, qty in B.EM["parts"]],
           "power_qty": B.EM["power_qty"], "power": B.EM["power"]}
    spec.write(B, spec.load("ABS Com"), ctx)
    row = ctx["row"]
    rows = [(row["civ_first"] + i, x["head"]) for i, x in enumerate(ctx["civil"])] + \
        [(row["em_first"] + i, x["head"]) for i, x in enumerate(ctx["em"])]
    B.AC = {"civil": f"'ABS Com'!$D${row['civ']}", "em": f"'ABS Com'!$D${row['em']}", "ab": f"'ABS Com'!$D${row['ab']}",
            "power": f"'ABS Com'!$D${row['power']}", "rows": rows, "civ_rows": (row["civ_first"], row["civ"] - 1)}


def _abs_civil(B):
    """Sheet ABS Civil: the civil rows of ABS Com - spec abs_civil.json."""
    civ0, civ = B.AC["civ_rows"][0], B.AC["civ_rows"][1] + 1
    ctx = {"rows": list(range(civ0, civ))}
    spec.write(B, spec.load("ABS Civil"), ctx)
    B.AC["civil_abs"] = f"'ABS Civil'!$D${ctx['row']['tot']}"


def _breakup(B):
    """Sheet Breakup: every row of ABS Com under its head (spec breakup.json) -> B.BR, the totals of the heads."""
    ctx = {"head": ["Sl. No.", "Description of works", "Total (Rs. lakh)"] + [f"{h} (Rs. lakh)" for h in BREAK],
           "rows": [{"r": r, "v": ["=C{r}" if h == head else None for h in BREAK]} for r, head in B.AC["rows"]]}
    spec.write(B, spec.load("Breakup"), ctx)
    y = ctx["row"]["tot"]
    B.BR = {h: f"Breakup!${B.col(4 + j)}${y}" for j, h in enumerate(BREAK)}


def _form_j_com(B):
    """Sheet Form J Com. (comprehensive; spec form_j_com.json) -> B.FJ, its cells by what they hold."""
    fj = B.S["form_j"]
    shares = fj["shares"]
    sc = [B.col(6 + j) for j in range(len(shares))]
    slabs, lo = [], 0
    for upto, pct in fj["centage"]:
        lab = (f"Above {lo / 100:g} Cr" if upto is None else
               (f"{lo / 100:g} Cr to {upto / 100:g} Cr" if lo else f"Up to {upto / 100:g} Cr"))
        slabs.append(dict({"label": lab, "lo": lo, "pct": pct}, **({"upto": upto} if upto is not None else {})))
        lo = upto or lo
    ctx = {"AC": B.AC, "fj": fj, "ncols": 5 + len(shares), "sc": sc, "sc1": sc[1], "last": B.col(5 + len(shares)),
           "head": ["S. No.", "Description", "Amount (Rs. in lakh)", "Percentage %", "Total (Rs. in lakh)"] +
           [f"{s_[0]} (Rs. lakh)" for s_ in shares], "shares": [{"col": c, "v": s_[1]} for c, s_ in zip(sc, shares)],
           "slabs": slabs, "omc_total": OMC_TOTAL}
    fo = spec.write(B, spec.load("Form J Com."), ctx)
    row = ctx["row"]
    signatures(B, fo, row["grand"] + 3, em=True)
    q_ = "'Form J Com.'"
    B.FJ = {"net": f"{q_}!$E${row['l7']}", "centage": f"{q_}!$E${row['cent']}", "cont": f"{q_}!$E${row['l4']}",
            "sub3": f"{q_}!$E${row['l3']}", "total": f"{q_}!$E${row['tot']}", "grand": f"{q_}!$E${row['grand']}",
            "om": f"{q_}!$E${row['om']}"}


def _form_j_civil(B):
    """Sheet Form J Civil - spec form_j_civil.json; the signatures below."""
    fc = spec.write(B, spec.load("Form J Civil"), {"FJ": dict(B.FJ, civil_abs=B.AC["civil_abs"]), "fj": B.S["form_j"],
                                                   "omc_civil": OMC_CIVIL})
    signatures(B, fc, 20)


def form_j_em(B):
    """Form J (E&M works) of the Riverside water DPR p48 (user decision 6-Nov-2026; spec form_j_e_m.json): the E&M
    works of ABS Com less the departmental proficiency, centage on that, labour cess and GST on it, the new power
    connections; the 5 years' O&M without electricity (with GST) and the electricity (sheet EM O&M)."""
    ws = spec.write(B, spec.load("Form J E&M"), {"AC": B.AC, "fj": B.S["form_j"], "EMOM": B.EMOM})
    signatures_em(B, ws, 24)
    B.FJE = {"total": "'Form J E&M'!$E$15", "grand": "'Form J E&M'!$E$19"}


# ------------------------------------------------------------------------------------------------------------ O&M, economics
REP_MACH = 9                    # row of the machinery works in sheet Repair on Works


def om_economics(B):
    """The annual O&M and the economics: Repair on Works, A.Ex. Staff, Chemical, Electicity, Income, Cess,
    Ann. Expe, Economics, and the O&M of 5 years (civil; civil and E&M)."""
    rep_tot = _repair_on_works(B)
    staff = _staff_sheet(B)
    _stage_sheets(B, rep_tot, staff)
    _om_5_years(B, rep_tot, staff)


def _repair_on_works(B):
    """Sheet Repair on Works (Elmwood; spec repair_on_works.json): a share of each breakup head, by stage -> its total
    row."""
    spec.write(B, spec.load("Repair on Works"), {"BR": B.BR, "rp": B.S["om"]["repair"]})
    return 11


def _staff_sheet(B):
    """Sheet A.Ex. Staff (spec a_ex_staff.json): the maintenance staff of the civil works, by stage -> its row of the
    totals in lakh."""
    O = B.S["om"]
    ctx = {"O": O, "staff": [list(x) for x in O["staff"]], "per": O["staff_per_connections"], "hh_row": HH_ROW}
    spec.write(B, spec.load("A.Ex. Staff"), ctx)
    return ctx["row"]["say"]


def _stage_sheet(B, name, heading, rows, note=None):
    """A sheet of rows by stage (initial / middle / ultimate; spec stage_sheet.json): rows = [(key, label, the three
    values, number format, an input?)] -> {key: its row}."""
    items = []
    for key, lab, vals, fmt, inp in rows:
        bold = key in ("total", "say")
        kind = ("bold_inp" if inp else "bold") if bold else ("inp" if inp else "plain")
        items.append({"lab": lab, "lab_bold": bold, "v": list(vals), "fmt": fmt, kind: True})
    heads = [{"col": B.col(3 + j), "v": f'="{lab} Year "&{B.PR[key]}'} for j, (lab, key) in enumerate(STAGES)]
    spec.write(B, spec.load("stage sheet"), {"name": name, "heading": heading, "heads": heads, "rows": items,
                                             "note": note or ""})
    return {r[0]: 6 + i for i, r in enumerate(rows)}


def _stage_sheets(B, rep_tot, staff):
    """Sheets Chemical, Electicity, Income, Cess, Ann. Expe and Economics."""
    PR, T1 = B.PR, B.T1
    O = B.S["om"]
    tot = T1["total"]
    st3 = lambda f: [f.replace("#", c) for c in "CDE"]
    pm = T1["pm"]
    ch = _stage_sheet(B, "Chemical", "ANNUAL EXPENDITURE ON LIQUID CHLORINE (SODIUM HYPOCHLORITE)", [
        ("q", "Total discharge (KL/day) - pumping main demand (T10)", [f"=T1!{c}{tot}" for c in pm], "#,##0", False),
        ("ann", "Total annual production of water (KL)", st3("=#6*365.25"), "#,##0", False),
        ("dose", "Dosing rate of chlorine (ppm)", [0.5, 0.5, 0.5], "0.00", True),
        ("kg", "Required quantity of chlorine (kg)", st3("=#7*#8/1000"), "#,##0", False),
        ("str", "Solution strength of the chemical (% w/v)", [O["hypo_strength"]] * 3, "0%", True),
        ("lit", "Quantity of hypochlorite (litre)", st3("=#9/#10"), "#,##0", False),
        ("rate", "Rate of hypochlorite (Rs per litre)", O["hypo_rate"], "#,##0", True),
        ("amt", "Amount of hypochlorite (Rs)", st3("=#11*#12"), "#,##0", False),
        ("test", "Cost of testing water samples for quality control (Rs)", O["testing"], "#,##0", True),
        ("total", "TOTAL (Rs)", st3("=#13+#14"), "#,##0", False),
        ("say", "SAY (in lakh)", st3("=#15/100000"), "#,##0.00", False)])
    el = _stage_sheet(B, "Electicity", "ANNUAL EXPENDITURE ON ELECTRICITY FOR PUMPING PLANTS & MCS", [
        ("pw", "Power consumption on tube wells, CWR, booster pumps & LCS (Rs)", [f"={B.EM['elec_year']}", "=C6", "=D6"],
         "#,##0", False),
        ("say", "SAY (in lakh)", st3("=#6/100000"), "#,##0.00", False)],
        note="Sheet EM O&M (the pumps of the design, U.P. Jal Nigam E&M estimate Riverside R3) - the same in every stage.")
    inc = _stage_sheet(B, "Income", "STATEMENT OF ANNUAL INCOME", [
        ("pop", "Design population (residential)", [f"=T1!{c}{tot}" for c in "DEF"], "#,##0", False),
        ("lpcd", "Rate of water supply (lpcd) incl. losses", [f"={PR['lpcd']}*(1+{PR['losses']})"] * 3, "0.0", False),
        ("kl", "Average daily water requirement (KL) - distribution network (T10)", [f"=T1!{c}{tot}" for c in "MNO"],
         "#,##0", False),
        ("ann", "Annual water requirement (KL)", st3("=#8*365.25"), "#,##0", False),
        ("hh", "No. of household connections", st3(f"=ROUND(#6/{PR['ppc']},0)"), "#,##0", False),
        ("tax", "No. of taxable houses", st3("=#10"), "#,##0", False),
        ("chg", "Monthly charges per household (Rs)", O["monthly_charge"], "#,##0", True),
        ("inc", "Total income (annual, Rs)", st3("=#11*#12*12"), "#,##0", False),
        ("exp", "Annual maintenance expenditure (Rs)", st3("='Ann. Expe'!#11*100000"), "#,##0", False),
        ("net", "Net profit (+) / loss (-) (Rs)", st3("=#13-#14"), "#,##0", False),
        ("say", "Net profit (+) / loss (-) (Rs. lakh)", st3("=#15/100000"), "#,##0.00", False)])
    cs = _stage_sheet(B, "Cess", "ANNUAL EXPENDITURE ON WATER CESS", [
        ("d", "Daily water drawn (KL)", st3(f"=Income!#{inc['kl']}"), "#,##0", False),
        ("a", "Annual water drawn (KL)", st3(f"=Income!#{inc['ann']}"), "#,##0", False),
        ("c", f"Cess @ Rs {O['cess_per_kl']:g} per KL (Rs)", st3(f"=#7*{O['cess_per_kl']}"), "#,##0", False),
        ("say", "Say (lakh)", st3("=#8/100000"), "#,##0.00", False)])
    ae = _stage_sheet(B, "Ann. Expe", "ANNUAL EXPENDITURE ON OPERATION & MAINTENANCE OF THE PROJECT", [
        ("el", "Electricity charges", st3(f"=Electicity!#{el['say']}"), "#,##0.00", False),
        ("ch", "Liquid chlorine", st3(f"=Chemical!#{ch['say']}"), "#,##0.00", False),
        ("rep", "Repair of works", [f"='Repair on Works'!{c}{rep_tot}" for c in "EGI"], "#,##0.00", False),
        ("st", "Maintenance staff", [f"='A.Ex. Staff'!{c}{staff}" for c in "EHK"], "#,##0.00", False),
        ("cess", f"Cess charges @ Rs {O['cess_per_kl']:g}/K.L.", st3(f"=Cess!#{cs['say']}"), "#,##0.00", False),
        ("total", "TOTAL (Rs. in lakh)", st3("=SUM(#6:#10)"), "#,##0.00", False)])
    assert ae["total"] == 11 and inc["kl"] == 8 and inc["inc"] == 13 and inc["hh"] == HH_ROW
    _stage_sheet(B, "Economics", "ABSTRACT OF ECONOMICS", [
        ("pop", "Design population", st3(f"=Income!#{inc['pop']}"), "#,##0", False),
        ("cost", "Cost of scheme (Rs. in lakh) without centage", [f"={B.FJ['total']}-{B.FJ['centage']}"] * 3,
         "#,##0.00", False),
        ("pcc", "Per capita cost (Rs)", st3("=ROUND(#7/#6*100000,2)"), "#,##0.00", False),
        ("ae", "Annual expenditure (Rs. in lakh)", st3(f"='Ann. Expe'!#{ae['total']}"), "#,##0.00", False),
        ("pcm", "Per capita maintenance expenditure (Rs)", st3("=#9/#6*100000"), "#,##0.00", False),
        ("inc", "Annual income (Rs. in lakh)", st3(f"=Income!#{inc['inc']}/100000"), "#,##0.00", False),
        ("d", "Daily production of water (KL)", st3(f"=Income!#{inc['kl']}"), "#,##0", False),
        ("a", "Annual production of water (KL)", st3(f"=Income!#{inc['ann']}"), "#,##0", False),
        ("cpk", "Cost of production of water per KL (Rs)", st3("=#9*100000/#13"), "#,##0.00", False),
        ("net", "Net profit (+) / loss (-) (Rs. in lakh)", st3("=#11-#9"), "#,##0.00", False),
        ("pci", "Per capita income (Rs)", st3("=#11/#6*100000"), "#,##0.00", False)])


def _om_5_years(B, rep_tot, staff):
    """Sheets 5 Yr O&M Civil and 5Yr O&M Com - specs 5_yr_o_m_civil.json, 5yr_o_m_com.json."""
    O, EO = B.S["om"], B.S["em"]["om"]
    pct = lambda d: {k: v * 100 for k, v in d.items() if isinstance(v, (int, float)) and not isinstance(v, bool)}  # noqa: E731
    spec.write(B, spec.load("5 Yr O&M Civil"), {"O": O, "pct": pct(O), "rep_tot": rep_tot, "rep_mach": REP_MACH,
                                                "staff": staff})
    spec.write(B, spec.load("5Yr O&M Com"), {"pct": pct(O), "epct": pct(EO), "E": B.EM["om_rows"]})


# ------------------------------------------------------------------------------------------------------------ front
def checklist(B):
    """Checklist for submission of DPR of water supply (Riverside water DPR p21-23, user decision 6-Nov-2026): the
    comments the design and the sheets give by formula, the others yellow as that DPR's (change to the project's)."""
    PR, info, T = B.PR, B.info, B.info.get("tech") or {}
    sizes = info.get("sizes") or []
    small = min(sizes, key=lambda s: size_key(s)[1]) if sizes else None
    mats = sorted({size_key(s)[0] for s in sizes})
    ex = [z for z in info["zones"] if z.get("existing")]
    pj = info.get("projection")
    method = (pj["names"][pj["adopted"]][0] if pj else "as given on the page (the design population)")
    new = [t for t in B.T3 if t["zone"]["new_oht"]]
    oht = "&\", \"&".join(f"{q(t['sheet'])}!F{t['ref']['new']}&\" KL\"" for t in new) if new else '"-"'
    # the share of the households with a connection once this and the earlier schemes are done
    covered = 'IF(Coverage!C10>0,TEXT(Coverage!D15,"0.00%"),"(enter the households in sheet Project)")'
    rows = [
        ("1.1", "Name and designation of competent authority giving technical and financial sanction",
         f'="Chief Engineer ("&{PR["zone"]}&")"', False),
        ("1.2", "Whether project necessity has been furnished in project report. Please mention key points",
         "OHT, PH, SQ and D/S", True),
        ("1.3", "Certificate of Zonal Chief Engineer showing \"The works proposed in this project have not been taken "
                "in any other estimate\" appended or not", "Yes (sheet Certificate)", False),
        ("1.4", "Index plan of whole town in A4 size showing zones already covered, in other sanctioned DPRs, and zones "
                "covered in this project, appended or not", "Yes", True),
        ("1.5", "The detailed estimates are as per the scheduled analysis of rates (SOR) of the year (yyyy-yy)",
         "2025-26", False),
        ("1.6", "The designs and drawings have been approved by the competent authority. Designation of the authority; "
                "whether as per norms and economical", "Superintending Engineer", True),
        ("2.0", "Whether the map showing project area / zone wise maps have been given in DPR", "Yes", True),
        ("3.1", "Whether area within municipal limit shown in index map", "Yes", True),
        ("3.2", "Whether additional area (beyond municipal limit) considered in the DPR (if yes, reasons)", "No", True),
        ("3.3", "Whether the land use pattern of the city / town / project area is as per the approved master plan",
         "Yes", True),
        ("3.4", "Whether the proposals for setting up WTP received clearance / consent from the State Pollution Control "
                "Board", "N.A.", True),
        ("3.5", "If the transmission main / water supply line is crossing railway line / highway & their bridge, whether "
                "the clearance from the concerned authority has been obtained and their estimate provided in DPR",
         "N.A.", True),
        ("3.5.1", "If no, the present status of action initiated", "N.A.", True),
        ("4.1", "Whether consent from the ULB for providing F.O.C. land for water works, T.W.s etc. is enclosed",
         "Yes", True),
        ("4.2", "Whether resolution of ULB enclosed or not / proposals have been countersigned or not", "Yes", True),
        ("4.2.1", "If yes, please mention present and proposed tariff",
         "=\"Rs \"&Income!C12&\" / \"&Income!D12&\" / \"&Income!E12&\" a household a month\"", False),
        ("5.0", "Proposed source: ground water or surface water or partially both", "Ground water (tube wells)", True),
        ("5.1", "For surface water: certificate of water availability / yield / reservation for 30 years", "N.A.", True),
        ("5.2", "For ground water: whether opinion of the SGWB / CGWB has been obtained on quantity and quality",
         "No", True),
        ("6.1", "No. of households as per last census", f"={PR['hh_census']}", False),
        ("6.2", "Existing number of house connections", f"={PR['hc_shift']}", False),
        ("6.3", "Proposed no. of house connections", f"={PR['hc']}", False),
        ("6.4", "Percent coverage of households with house connections after implementation of this scheme", "100%",
         True),
        ("6.5", "Whether list of proposed house service connections enclosed; source of the list", "Yes", True),
        ("7.1", "Whether population projection has been made as per CPHEEO Manual in different stages",
         "Yes" if pj else "Stages as given on the page", False),
        ("7.2", "Please mention method adopted and reason in its favour", method, False),
        ("7.3", "Whether the population projection has been made in consonance with the developmental master plan",
         "N.A.", True),
        ("7.4", "Whether ward wise and zone wise population given",
         "Yes (T2-T4, T16, T10, T17)" if T.get("wards") else "Zone wise and DMA wise (T10, T17)", False),
        ("8.1", "Whether existing details of water supply have been furnished in DPR",
         "Yes, old OHTs repairable (S4)" if ex else "No existing structures in the area", False),
        ("8.2", "Whether the existing water supply infrastructure has been taken into consideration in DPR",
         "Yes, old OHTs repairable" if ex else "N.A.", False),
        ("8.3", "Reasons for not utilising existing infrastructure like OHT / pipe network", "As per CPHEEO Manual", True),
        ("8.4", "% of population coverage (including existing and proposed) of the town / city",
         f"={covered}", False),
        ("8.5", "% of population coverage in the zone / area considered in this project", "100%", True),
        ("8.6", "Average per capita water supply level (existing) in city in lpcd / % coverage after this scheme",
         f'=TEXT({PR["lpcd"]}*(1+{PR["losses"]}),"0.00")&" LPCD"', False),
        ("8.7", "Average per capita water supply level in the project area in lpcd / % coverage after this scheme",
         f'=TEXT({PR["lpcd"]}*(1+{PR["losses"]}),"0.00")&" LPCD"', False),
        ("9.1", "Whether the design of intake, WTP, pumping main and distribution system has been provided in DPR",
         "Pumping mains and distribution system: yes (T15, T20, T21); intake / WTP: N.A.", False),
        ("9.2", "If applicable, whether the raw water characteristics of source have been tested", "N.A.", True),
        ("9.3", "Whether treated water shall conform to the standards of drinking water as per CPHEEO Manual", "N.A.",
         True),
        ("10.0", "Mention capacity of service reservoir worked out in KL", "=" + oht, False),
        ("11.1", "Whether old pipe lines are proposed to be replaced or duplicated or discarded, reasons",
         "All be replaced", True),
        ("11.2", "Minimum diameter pipe as per criterion and proposed minimum diameter",
         f"{size_key(small)[1]} mm dia {size_key(small)[0]}" if small else "-", False),
        ("11.3", "Pipe material as per criterion and as per proposal in DPR", " / ".join(mats) + " pipe", False),
        ("11.4", "Reasons for any deviation from criterion with regard to min. dia. or material", "N.A.", True),
        ("12.1", "If applicable, whether hydraulic flow diagram (HFD) with head loss calculation for WTP and layout plan "
                 "of WTP have been furnished", "N.A.", True),
        ("12.2", "Whether maps of the proposed distribution system indicating RL, node no., link no., available head etc. "
                 "for all the zones are enclosed", "Yes (design report, T13)", False),
        ("12.3", "Whether L sections of the proposed pumping main / transmission main have been furnished", "N.A.", True),
        ("13.0", "Whether lump sum provision for any item has been made, specify the maximum amount",
         "WTP / feeder main (ABS Com, yellow)", True),
        ("14.0", "Whether operation & maintenance cost and revenue generation details have been furnished",
         "Yes (5Yr O&M Com, Economics)", False),
        ("15.0", "Please mention period of completion of the project / base year / mid year / design year",
         f'="24 Months (21+3 T/R); "&{PR["base_year"]}&"/"&{PR["mid_year"]}&"/"&{PR["design_year"]}', False),
        ("16.0", "Per capita cost of project at base year Rs. / capita", "=Economics!C8", False),
        ("17.0", "Whether unit estimates of all type designs are sanctioned at circle level", "Yes", True),
        ("18.0", "Any anticipated bottlenecks and possible solutions", "No.", True),
        ("19.0", "If any trenchless technology is proposed for laying of pipe line", "No", True),
        ("19.1", "If yes, mention diameter and length proposed and reasons there off", "N.A.", True),
        ("19.2", "Has location of trenchless laying been shown on index map", "N.A.", True),
        ("19.3", "Please mention SOR for trenchless laying / basis of rates proposed", "IndSTT-2020 (U08 HDD)", True),
        ("20.0", "Rain water harvesting proposed", '=IF(GWR!D6>0,"Yes","No")', False),
        ("21.0", "To minimise operating expenses, development of alternative energy (solar) proposed", "No", True),
        ("22.0", "SCADA and digital tools for performance indicators proposed", "Yes", False),
        ("23.1", "To achieve minimum service bench marks bulk water meters at generation and supply proposed", "Yes",
         False),
        ("23.2", "Whether existing / proposed no. of house service connections with domestic meters", "No", True),
        ("23.3", "Whether list of proposed house service connections with meters enclosed", "No", True),
        ("24.0", "Final outcome of project (project cost, population served and increase in coverage post execution)",
         f'="Rs "&TEXT({B.FJ["grand"]},"#,##0.00")&" lakh; "&TEXT({PR["pop_design"]},"#,##0")&" persons (design '
         f'year); coverage "&{covered}', False)]
    spec.write(B, spec.load("Checklist"), {"rows": [list(r) for r in rows]})
