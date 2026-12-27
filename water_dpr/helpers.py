"""Small parts of the design that the sheets use: pipe sizes, ward characters, filling hours, the cone of an Intze tank."""
import json
import math
import os

from . import DATA_DIR

WARD_CHARS = ("Saturated (Core)", "High (Proximal Developed)", "Medium (Proximal Developing)", "Low (Far-open)")
FAR_OPEN = WARD_CHARS[3]
WARD_DENS = {WARD_CHARS[0]: 585, WARD_CHARS[1]: 310, WARD_CHARS[2]: 170}
# net bearing capacity assumed in the tank estimate (yellow there) and the shape of the tank
DEFAULTS = {"sbc_kn_m2": 80.0, "cone_deg": 44.0, "D0_ratio": 0.785, "dome2_rise_ratio": 0.19}


def _json(name):
    with open(os.path.join(DATA_DIR, name), encoding="utf-8") as fh:
        return json.load(fh)


def load_criteria():
    return _json("criteria.json")


def load_pipes():
    """The sizes of the rules file, and those of the project beyond it."""
    from . import catalog
    out = _json("pipes.json")["sizes"]
    have = {s["name"] for s in out}
    for size in catalog._sizes:
        if size in have:
            continue
        d = int(size.split()[1])
        hdpe = size.startswith("HDPE")
        out.append({"name": size, "material": "HDPE PE-100" if hdpe else "DI K-9" if size.endswith("K9") else "DI K-7",
                    "nominal": d, "id_mm": round(d * 0.9027, 1) if hdpe else d, "C": 145 if hdpe else 140})
    return out


def _on(windows, h):
    """Hours of [h, h+1) inside the filling windows."""
    t = 0.0
    for a, b in windows:
        for lo, hi in ([(a, b)] if a < b else [(a, 24.0), (0.0, b)]):
            t += max(0.0, min(hi, h + 1) - max(lo, h))
    return t


def new_kl(required_kl, existing_kl=None, step=50):
    """Capacity of the new tank of a zone (KL): the whole need without a tank, the shortfall rounded up beside a small one."""
    need, have = float(required_kl or 0), float(existing_kl or 0)
    if need <= 0 or have >= need - 1e-6:
        return 0.0
    if have <= 0:
        return need
    return float(math.ceil((need - have) / step - 1e-9) * step) if step else need - have


def _up(x, step):
    return round(math.ceil(round(x / step, 9)) * step, 6)


def cone_depth(cap_kl, swd_m):
    """Height of the cone below the wall of a new Intze tank of this capacity (m)."""
    tana = math.tan(math.radians(DEFAULTS["cone_deg"]))

    def shape(D):
        D0 = round(DEFAULTS["D0_ratio"] * D / 0.05) * 0.05
        return D0, round((D - D0) / 2.0 * tana, 3), _up(DEFAULTS["dome2_rise_ratio"] * D0, 0.05)

    def held(D):
        D0, h0, h2 = shape(D)
        R = (D0 * D0 / 4.0 + h2 * h2) / (2.0 * h2)
        return (math.pi / 4.0 * D * D * swd_m + math.pi * h0 / 12.0 * (D * D + D * D0 + D0 * D0)
                - math.pi * h2 * h2 * (3.0 * R - h2) / 3.0)
    lo, hi = 2.0, 80.0
    for _ in range(60):
        mid = (lo + hi) / 2.0
        lo, hi = (mid, hi) if held(mid) < cap_kl else (lo, mid)
    D = _up(hi, 0.05)
    while held(D) < cap_kl:
        D = round(D + 0.05, 2)
    return shape(D)[1]
