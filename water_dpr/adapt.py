"""A WaterLite project (src/water/engine/water/dpr_full.js) -> the info that the sheets are written from."""
import copy
import math
import re

from . import catalog, helpers, population, rates, rising
from .sheets.base import settings, size_key
from .sheets.rising_main import laid_rate

METHOD = {"graphical": "graph"}
STAGES = ("init", "mid", "ult")


def _criteria(c, factors):
    crit = copy.deepcopy(helpers.load_criteria())

    def put(key, value, ref=None):
        crit[key]["value"] = value
        if ref:
            crit[key]["ref"] = ref
    loss = min(50.0, max(0.0, c["lossPct"])) / 100.0
    put("distribution_losses", loss, f"losses of the distribution network {c['lossPct']:g} %, added to the water used (at most 10 %)")
    put("pumping_main_factor", round(1.01 + loss, 4), "losses of the distribution network + 1 % from the WTP / tube wells to the OHT")
    put("lpcd", c["lpcd"], "the project's rate of supply (CPHEEO Table 2.7 S.No.4: 135 LPCD, 150 for cities of 10 lakh or more)")
    put("floating_share", c["floatingPct"] / 100.0)
    put("peak_factor", c["peak"])
    put("persons_per_connection", c["perConnection"])
    put("residual_head_m", c["minPressure"])
    put("residual_head_max_m", c["maxPressure"])
    put("oht_capacity_round_kl", c["roundKl"])
    put("oht_inflow_hours", c["fill"], "the hours in which the tanks are filled, as in the zoning")
    if c.get("standby"):
        put("standby_tubewells", c["standby"])
    if factors:
        put("ward_growth", factors)
    return crit


def _projection(p):
    """The census projection of sheet T1 Population, or None (no census, or the design population typed directly)."""
    if p["direct"] or len(p["census"]) < 2:
        return None
    covered = sum(w["pop"] * w["cov"] for w in p["wards"])
    method = METHOD.get(p["method"], p["method"])
    try:
        if covered > 0:
            f = population.project(p["baseYear"], covered, p["census"], method, from_year=p["wardYear"])
        else:
            f = population.project(p["baseYear"], p["design"][0], p["census"], method)
    except ValueError:
        return None
    if p["factors"]:
        f["wards"] = dict({"rows": [{"char": w["char"]} for w in p["wards"]]}, **dict(zip(STAGES, p["wardTotals"])))
        fo = p["farOpen"]
        if fo:
            f["far_open"] = {"factors": fo["factors"], "city": fo["city"], "total": sum(fo["city"].values()),
                             "ratio": dict(zip(STAGES, fo["ratio"]))}
    return f


def _mains(project, crit, S):
    """The rising mains as designed in WaterLite, each beside the sizes it competes with."""
    ms = project["mains"]
    if not ms:
        return None
    rate = laid_rate(S)
    di = [s for s in helpers.load_pipes() if s["name"].startswith("DI") and not s["name"].endswith("K9")]
    by = {s["name"]: s for s in di}
    loss = 1 + crit["rising_main_economics"]["value"]["minor"]
    tws, oz = [], {}
    ground = {z["name"]: z["ground"] for z in project["zones"]}
    for m in ms:
        s = by[m["size"]]
        q = m["lps"] / 1000.0
        hf = rising.hf(m["length"], q, s["id_mm"] / 1000.0, s["C"]) * loss
        static = m.get("static") or max(1.0, m["head"] - hf)
        cls = "K9" if m["k9"] else "K7"
        alts = [dict(a, best=False) for a in rising.economic(m["length"], q, static, di, rate, crit) if a["size"] != m["size"]]
        alts.append(dict(rising.economic(m["length"], q, static, [s], rate, crit)[0], best=True, cls=cls))
        alts.sort(key=lambda a: size_key(a["size"])[1])
        K = crit["di_k9"]["value"]
        dn = str(s["nominal"])
        if cls == "K9":
            wall = K["wall_mm"].get(dn)
            mop = K["mop_mpa"].get(dn, 2.0) * rising.MPA
        else:
            wall, mop = None, crit["surge"]["value"]["mop_m"]["DI"]
        tws.append({"name": m["name"], "node": "", "oz": m["oz"], "lpm": m["lps"] * 60, "placed": m["own"], "standby": m["standby"],
                    "length_m": m["length"], "q_lps": m["lps"], "static_m": round(static, 2), "gl": m["ground"], "size": m["size"],
                    "cls": cls, "v": m["v"], "hf_m": round(hf, 2), "head_m": m["head"], "kw": m["kw"],
                    "celerity": round(rising.celerity(s, crit, wall), 1), "surge_m": m["surge"], "max_m": m["max"],
                    "rating_m": round(mop, 1), "surge_ok": m["max"] <= mop, "alts": alts})
        g = oz.setdefault(m["oz"], {"friction_m": 0.0, "length_m": 0.0, "n": 0, "by_size": {}})
        # The zone's pump suits every one of its wells, also the one lowest under the tank
        rise = ground[m["oz"]] - m["ground"] if m["ground"] is not None and ground.get(m["oz"]) is not None else 0.0
        g["friction_m"] = max(g["friction_m"], round(hf + rise, 2))
        g["length_m"] += m["length"]
        g["n"] += 1
        g["by_size"][m["size"]] = g["by_size"].get(m["size"], 0.0) + m["length"]
    return {"tws": tws, "oz": oz, "gl": ground}


def _plain(x):
    """Texts of drawings and users as Excel may take them: never a formula, no control characters."""
    if isinstance(x, str):
        return re.sub(r"[\x00-\x1f]", " ", x).strip().lstrip("=").strip()[:300]
    if isinstance(x, list):
        return [_plain(v) for v in x]
    return {_plain(k): _plain(v) for k, v in x.items()} if isinstance(x, dict) else x


def info(project):
    """-> (info of the sheets, notes [{hi, en}] of what the user should know)."""
    project = _plain(project)
    p, notes = project["people"], []
    crit = _criteria(project["criteria"], p["factors"])
    order = lambda s: (size_key(s)[0] != "HDPE", size_key(s)[1], s)                    # noqa: E731
    sizes = sorted({x["size"] for x in project["pipes"]}, key=order)
    catalog.use(sizes)
    rates.use(project.get("rates"))
    S = settings()
    vop = S["valve_of_pipe"]
    base, mid, ult = p["design"]
    share = {"init": base / ult if ult else 1.0, "mid": mid / ult if ult else 1.0, "ult": 1.0}
    stage = lambda n: {t: round(n * share[t]) for t in STAGES}                          # noqa: E731

    # New working tube wells of a zone for 15 years on, as sheet T12 counts them
    c, K = project["criteria"], crit["tubewell_pumping_hours"]["value"] * 60 / 1000.0
    pump = crit["pumping_main_factor"]["value"] if "pumping_main_factor" in crit else 1.11

    def new_wells(z):
        dry = z["people"] * share["mid"] * (c["lpcd"] + c["floatingPct"] / 100.0 * crit["floating_lpcd"]["value"]) / 1000.0
        left = dry * pump - z["oldWells"] * crit["existing_tubewell_lpm"]["value"] * K
        return max(0, math.ceil(left / (crit["tubewell_discharge_lpm"]["value"] * K) - 1e-9))

    zones, length, valves = [], {}, {}
    for z in project["zones"]:
        have, needed = z["existingKl"], z["neededKl"]
        cwr = new_wells(z) > crit["cwr_when_tubewells_over"]["value"]
        zones.append({"name": z["name"], "population": z["people"], "connections": z["connections"],
                      "demand_kld": z["demandKld"], "bulk_kld": 0.0, "capacity_kl": have or None, "required_kl": needed,
                      "cwr_kl": math.ceil(needed * crit["cwr_capacity_share"]["value"] / 25) * 25 if cwr else None, "water_depth_m": z.get("depth"), "tubewells": z["oldWells"], "rebore": 0, "dmas": len(z["dmas"]) or 1,
                      "locked": bool(z.get("locked")), "asked_kl": z.get("requiredKl"), "short": bool(z.get("shortKl")),
                      "existing": bool(have), "new_oht": have < needed - 1e-6, "proposed": not have, "staging_m": z["staging"],
                      "vfd_head_m": None, "vfd_kw": None, "flow_lps": round(z["outflow"], 2), "outlet": z["outlet"], "tank_pipes": z.get("tankPipes"),
                      "elev_min": z["minGl"], "elev_max": z["maxGl"]})
        length[z["name"]], valves[z["name"]] = {}, {}

    def valve(oz, size):
        d = vop.get(size)
        if d:
            valves[oz][d] = valves[oz].get(d, 0) + 1
    for x in project["pipes"]:
        length[x["oz"]][x["size"]] = length[x["oz"]].get(x["size"], 0.0) + x["length"]
        if x["closed"]:
            valve(x["oz"], x["size"])
    for z in project["zones"]:
        for d in z["dmas"]:
            valve(z["name"], d["inlet"])
        valve(z["name"], z["outlet"])

    total = sum(z["population"] for z in zones)
    ids = {s["name"]: s["id_mm"] for s in helpers.load_pipes()}
    tech = {"oz": {z["name"]: stage(z["people"]) for z in project["zones"]},
            "dma": {d["name"]: stage(d["people"]) for z in project["zones"] for d in z["dmas"]},
            "dmas": [{"name": d["name"], "zone": z["name"], "population": d["people"], "connections": d["connections"],
                      "line_mm": vop.get(d["inlet"] or z["outlet"]), "wards": []} for z in project["zones"] for d in z["dmas"]],
            "wards": [], "press": {z["name"]: z["press"] for z in project["zones"] if z["press"]}, "stages_given": True,
            "own_stages": False,
            "pipes": [{"label": x["label"], "length": round(x["length"], 2), "size": x["size"], "id_mm": ids[x["size"]],
                       "flow": round(x["flow"], 3), "v": round(x["v"], 3), "hl_km": round(x["hl"], 2), "oz": x["oz"],
                       "dma": x["dma"], "closed": x["closed"]} for x in project["pipes"]]}
    f = _projection(p)
    out = {"title": project["name"], "zones": zones, "length": length, "valves": valves, "sizes": sizes, "crit": crit,
           "stages": {"base_year": p["baseYear"], "pop_initial": round(total * share["init"]), "pop_mid": round(total * share["mid"])},
           "pop": total, "city_pop": p.get("city") or 0, "bulk": [], "rising": _mains(project, crit, S), "projection": f, "tech": tech,
           "prvs": [{"name": v["name"], "size": v["size"], "pipe": v["pipe"], "setting_m": v["setting"]} for v in project["prvs"]]}
    if p["wards"] and not p["direct"]:
        out["ward_table"] = {"year": p["wardYear"], "sat": p["saturation"], "dens": dict(helpers.WARD_DENS),
                             "rows": [dict({k: w[k] for k in ("no", "name", "pop", "cov", "hh", "area", "census", "char")},
                                           on_map=w["onMap"]) for w in p["wards"]]}
        if p["town"]:
            out["town"] = p["town"]

    out["not_final"] = []                                # what keeps it from being final: written in the workbook too

    def note(hi, en, final=True):
        notes.append({"hi": hi, "en": en})
        if not final:
            out["not_final"].append(notes[-1])
    if project["scaleUnknown"]:
        note("यह अंतिम लागत नहीं है: नक्शे का स्केल नहीं दिया गया, इसलिए लंबाइयाँ सही नहीं हैं।",
             "NOT A FINAL COST: the drawing's scale is not given, so the lengths are not true.", final=False)
    if project["state"] == "missing":
        note("यह अंतिम लागत नहीं है: पानी का डिज़ाइन नहीं चला है।", "NOT A FINAL COST: the water design has not been run.", final=False)
    elif project["state"] == "outdated":
        note("यह अंतिम लागत नहीं है: डिज़ाइन के बाद नेटवर्क या कोई सीमा बदली है।",
             "NOT A FINAL COST: the network or a limit was changed after the design.", final=False)
    if project.get("failed"):
        hi = "; ".join(f"{c['hi']} ({c['val']})" for c in project["failed"])
        en = "; ".join(f"{c['en']} ({c['val']})" for c in project["failed"])
        note(f"यह मसौदा है, अंतिम DPR नहीं: डिज़ाइन की जाँच फ़ेल है: {hi}।", f"DRAFT, NOT A FINAL DPR: the design fails: {en}.", final=False)
    if project.get("high"):
        h, lim = project["high"], crit["residual_head_max_m"]["value"]
        note(f"रात में सबसे ज़्यादा दबाव {h['val']} है, सीमा {lim:g} m ({h['junctions']} जंक्शन ऊपर)। यह चेतावनी है, डिज़ाइन पास है; चाहें तो PRV लगाएँ।",
             f"The highest pressure at night is {h['val']}, the limit {lim:g} m ({h['junctions']} junction(s) above it). A warning: the design passes; a PRV can bring it down.")
    if project.get("noResults"):
        note("प्रोजेक्ट दोबारा खोलने के बाद डिज़ाइन नहीं चला, इसलिए दबाव और बहाव के खाने खाली हैं। डिज़ाइन चलाकर DPR फिर बनाएँ।",
             "The design has not been run since the project was opened, so the flows and pressures are blank. Run it and write the DPR again.")
    for z in project["zones"]:
        need, have = z.get("requiredKl") or 0, z["existingKl"]
        if z.get("locked"):
            if z.get("shortKl"):
                note(f"{z['name']}: टंकी की क्षमता {z['neededKl']:,.0f} KL लॉक है, ज़रूरत {need:,.0f} KL ({z['shortKl']:,.0f} KL कम)। DPR में लॉक वाली क्षमता की लागत है।",
                     f"{z['name']}: the tank capacity is locked at {z['neededKl']:,.0f} KL, the zone needs {need:,.0f} KL ({z['shortKl']:,.0f} KL short). The DPR prices the locked capacity.")
        elif not have and 0 < (z.get("placedKl") or 0) < need - 1e-6:
            note(f"{z['name']}: नई टंकी में {z['placedKl']:,.0f} KL भरा है, ज़रूरत {need:,.0f} KL है। DPR में ज़रूरत वाली क्षमता की लागत है।",
                 f"{z['name']}: the new tank is entered as {z['placedKl']:,.0f} KL, the zone needs {need:,.0f} KL. The DPR prices what is needed.")
        elif have and z["neededKl"] < need - 1e-6:
            note(f"{z['name']}: टंकी {z['neededKl']:,.0f} KL की है, ज़रूरत {need:,.0f} KL ({need - z['neededKl']:,.0f} KL कम)। 8% तक की कमी पर नई टंकी नहीं जोड़ी जाती।",
                 f"{z['name']}: the tank holds {z['neededKl']:,.0f} KL, the zone needs {need:,.0f} KL ({need - z['neededKl']:,.0f} KL short). Up to 8 % short no new tank is added.")
    if project.get("pricedAs"):
        rows = project["pricedAs"]
        one = lambda e, as_: f"{e['own']} {as_} {e['size']} ({e['count']}, {e['lengthM']:,} m)"          # noqa: E731
        note("DPR की दर-सूची में ये पाइप नहीं हैं, इसलिए पास वाले की दर और नाम लगे हैं: " + "; ".join(one(e, "→") for e in rows[:6]) + (" …" if len(rows) > 6 else ""),
             "These pipes are not in the DPR's rate list and stand in it as the nearest one: " + "; ".join(one(e, "as") for e in rows[:6]) + (" ..." if len(rows) > 6 else ""))
    if not p.get("cityKnown", True):
        note("पूरे शहर की आबादी उपलब्ध नहीं है, इसलिए आग का पानी प्रोजेक्ट को ही पूरा शहर मानकर निकला है। बड़े शहर का हिस्सा हो, तो आबादी tab में शहर की आबादी भरें।",
             "The population of the entire city is not available, so the fire demand takes the project for the whole city. For a part of a larger city enter the city's population in the population tab.")
    if ult and abs(total - ult) > 0.01 * ult:
        note(f"ज़ोन के लोगों का जोड़ {total:,.0f} है, पर आबादी का अनुमान {ult:,.0f}। आबादी tab से मांग बाँटें और ज़ोनिंग दोबारा चलाएँ।",
             f"The zones have {total:,.0f} people in all, the population forecast {ult:,.0f}. Give out the demands from the population tab and run the zoning again.")
    wells = {z["name"]: 0 for z in project["zones"]}
    for m in project["mains"]:
        wells[m["oz"]] += 1
    bare = [z["name"] for z in project["zones"] if z["wells"] > wells[z["name"]]]
    if bare:
        note(f"इन ज़ोन के सारे ट्यूबवेल नक्शे पर नहीं लगे, इसलिए उनकी राइज़िंग मेन लागत में नहीं है: {', '.join(bare)}",
             f"Not all tube wells of these zones are on the map, so their rising mains are not in the cost: {', '.join(bare)}")
    # The schedule of works counts the tube wells for 15 years on, the map those of the design year
    count = 0
    for z in project["zones"]:
        n = new_wells(z)
        table = crit["standby_tubewells"]["value"]
        count += n + z["oldWells"] + (next((sb for up, sb in table if n <= up), table[-1][1]) if n else 0)
    if len(project["mains"]) > count:
        note(f"नक्शे पर {len(project['mains'])} ट्यूबवेल हैं (अंतिम वर्ष की मांग), DPR 15 साल की मांग के {count} गिनती है। राइज़िंग मेन की लागत नक्शे के सभी {len(project['mains'])} की है।",
             f"The map has {len(project['mains'])} tube wells (demand of the design year), the DPR counts {count} for 15 years on. The rising mains of all {len(project['mains'])} are in the cost.")
    if project["strayM"]:
        note(f"{project['strayM']} m पाइप किसी ज़ोन में नहीं था; उसे सबसे बड़े ज़ोन में जोड़ा गया है।",
             f"{project['strayM']} m of pipe lay in no zone; it is counted in the largest zone.")
    big = [s for s in sizes if catalog.is_big(s)]
    if big:
        note(f"{', '.join(big)} की दर अनुमानित है (500–600 mm के रुझान से); स्वीकृत दर डालें।",
             f"The rate of {', '.join(big)} is an estimate from the 500-600 mm trend; enter the sanctioned one.")
    if project["pumps"]:
        note(f"नक्शे के {project['pumps']} पंप DPR में नहीं जुड़े; उन्हें E&M की sheet में जोड़ें।",
             f"The {project['pumps']} pump(s) on the map are not in the DPR; add them in the E&M sheet.")
    if project["unused"]:
        note("OHT, CWR, ट्यूबवेल, खुदाई, कनेक्शन या सड़क की आपकी बदली दरें इस DPR में नहीं लगतीं; इसमें हर काम का अपना estimate है। दर Excel में बदलें।",
             "Your own OHT, CWR, tube well, digging, connection or road rates are not used here: every work has its own estimate. Change them in Excel.")
    return out, notes
