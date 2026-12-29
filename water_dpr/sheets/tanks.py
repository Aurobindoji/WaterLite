"""The OHT and CWR estimates of the water DPR (restructure stage 3, 15-Nov-2026: out of dpr.py)."""
import re

from . import spec
from .base import q

OHT_SAY = "J34"                 # sheet OHT (k): the say (lakh) - the spec's row


def ohts(B):
    """New OHTs (Elmwood 'OHT Z-7'; spec oht.json): the U.P. Jal Nigam standard cost per litre at 25 m staging (sheet OHT
    UGR rates), +/- 15 % for every 25 m more / less, and their abstract (spec est_oht.json)."""
    from .. import helpers as intze
    from . import civil
    O = B.S["oht"]
    made = []
    for k, t in enumerate(B.T3, 1):
        z = t["zone"]
        if not z["new_oht"]:                            # an estimate for each new OHT (also beside a short existing one)
            continue
        ctx = {"k": len(made) + 1, "z": z, "s": q(t["sheet"]), "new": t["ref"]["new"], "stg": t["ref"]["head"] - 5,
               "rate_m5": B.RATE("M5", "B"), "O": O, "sbc": intze.DEFAULTS["sbc_kn_m2"] / 10.0, "pipes": _oht_pipes(B, z)}
        ws = spec.write(B, spec.load("OHT"), ctx)
        ws.print_cols = 10                              # the rate's working (L:M) not printed (24-Nov-2026)
        made.append((ws.title, z, k, OHT_SAY))
    # repairs of the existing OHTs (user decision 6-Nov-2026, in place of a share of a new one): the detailed estimate of
    # the Riverside water DPR (sheets Rep. OHT (k), civil.oht_repair)
    ex = [z for z in B.info["zones"] if z.get("existing") and z.get("capacity_kl")]
    reps = []
    for i, z in enumerate(ex, 1):
        stg = f" / {z['staging_m']:g} M" if z.get("staging_m") is not None else ""
        reps.append({"name": z["name"], "kl": f"{z['capacity_kl']:,.0f} KL{stg}", "cell": civil.oht_repair(B, z, i)})
    ctx = {"made": [{"no": f"1.{i:02d}", "name": z["name"], "sheet": q(name), "say": say}
                    for i, (name, z, k, say) in enumerate(made, 1)], "reps": reps}
    spec.write(B, spec.load("Est. OHT"), ctx)
    row = ctx["row"]
    B.OHT = {"lakh": f"'Est. OHT'!$E${row['tot']}", "n": len(made), "sheets": [m[0] for m in made],
             "zones": [m[1]["name"] for m in made], "repair": f"'Est. OHT'!$E${row['rep']}" if reps else None,
             "n_repair": len(ex), "repair_sheets": [f"Rep. OHT ({i})" for i in range(1, len(ex) + 1)],
             "repair_zones": [z["name"] for z in ex]}


def cwr(B):
    """New CWRs at the U.P. Jal Nigam standard cost of UGR per litre (sheet OHT UGR rates) + soil testing - spec
    cwr.json."""
    zones = []
    for t in B.T3:
        s_, cw = q(t["sheet"]), t["ref"]["cwr"]
        cap = f"{s_}!F{cw}"
        zones.append({"name": t["zone"]["name"], "s": s_, "cwr": cw,
                      "rate_f": f"=IF({cap}>0,{B.RATE(cap, 'C')}*{cap}*1000,0)"})
    ctx = {"C": B.S["cwr"], "zones": zones}
    ws = spec.write(B, spec.load("CWR"), ctx)
    ws.print_cols = 6                                   # the soil testing input (H:I) not printed
    B.CWR = {"lakh": f"CWR!$F${ctx['row']['lakh']}"}


def _oht_pipes(B, z):
    """(a)-(d) of (xiii): the four pipes as the app draws the tank, sized for its real flows. A project without them: the
    inlet as the largest main filling the OHT, the outlet of the design, the overflow as the outlet and a 100 mm washout.
    Each goes up the staging, the inlet and overflow 12 m more, the others 6 m (the DPR's 38 / 32 m at 26 m staging)."""
    R = B.info.get("rising") or {}
    mm = lambda s: int((re.search(r"\d+", str(s or "")) or [0])[0])                   # noqa: E731  "DI 300 K9": 300
    ins = [t.get("size") for t in R.get("tws") or [] if t.get("oz") == z["name"] and t.get("size")]
    inlet = max((mm(x) for x in ins), default=0) or 200
    outlet = mm(z.get("outlet")) or 200
    own = z.get("tank_pipes") or {}
    size = lambda k, other: int(own.get(k) or other)                                  # noqa: E731
    return [("(a)", f"Inlet {size('inlet', inlet)} mm", 12), ("(b)", f"Outlet {size('outlet', outlet)} mm", 6),
            ("(c)", f"Overflow {size('overflow', outlet)} mm", 12), ("(d)", f"Washout {size('washout', 100)} mm", 6)]
