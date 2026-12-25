"""
What a drawing writes beside a tank: its capacity, its height and whether it stands already ("EX. OHT 750 KL/20M",
"STAGING=22M"). The same rules for PDF and DXF; sizes and distances go by the height of the letters, not by the drawing.
"""
import math
import re
from collections import Counter

TANK_NAME = re.compile(r"^(?:T|OHT|ESR|ELSR|OHSR|GSR|CWR)[-_ ]?\d*\b", re.I)
_TANK_WORD = re.compile(r"\b(?:OHT|ESR|ELSR|OHSR|GSR|CWR|TANK|RESERVOIR)\b", re.I)
_METRES = r"(\d{1,2}(?:\.\d+)?)\s*M(?:TR?S?|ETERS?|ETRES?)?\b"
_CAPACITY = re.compile(r"(?<![\d.,])(\d[\d,]*(?:\.\d+)?)\s*(K\.?\s?L|ML)\b\.?(?!\s*/\s*(?:D|H))", re.I)
_AFTER_CAPACITY = re.compile(r"\s*[/,@xX&-]?\s*" + _METRES, re.I)
_STAGING = re.compile(r"STAGING\D{0,12}?" + _METRES + r"|(?<![\d.])" + _METRES + r"\.?\s*(?:HIGH\s+|HT\.?\s+)?STAGING", re.I)
_BUILT = re.compile(r"\bEX(?:IST(?:ING)?)?\b", re.I)
REACH = 12.0  # a text belongs to a tank within this many letter heights of it


def tank_facts(text):
    """{"capacity_kl", "height_m", "existing"} out of a text, None for what it does not say; None when it says nothing."""
    t = " ".join(str(text).split())
    capacity = height = None
    m = _CAPACITY.search(t)
    if m:
        kl = float(m.group(1).replace(",", "")) * (1000.0 if m.group(2).upper() == "ML" else 1.0)
        if 50.0 <= kl <= 20000.0:
            capacity = round(kl)
            h = _AFTER_CAPACITY.match(t, m.end())
            if h:
                height = float(h.group(1))
    if height is None:
        h = _STAGING.search(t)
        if h:
            height = float(h.group(1) or h.group(2))
    if height is not None and not 5.0 <= height <= 40.0:
        height = None
    existing = True if _BUILT.search(t) and (capacity or height or _TANK_WORD.search(t)) else None
    if capacity is None and height is None and existing is None:
        return None
    return {"capacity_kl": capacity, "height_m": height, "existing": existing}


def _away(s, x, y):
    """Distance from a point to the strip a text fills; the drawing formats turn their angles different ways."""
    half, a = 0.3 * s["size"] * len(s["text"]), s.get("ang") or 0.0
    dx, dy = x - s["x"], y - s["y"]
    return min(math.hypot(max(0.0, abs(dx * math.cos(r) + dy * math.sin(r)) - half), dy * math.cos(r) - dx * math.sin(r)) for r in (a, -a))


def attach_tank_facts(tanks, texts, others):
    """
    Give each tank (x, y, node) what the texts {"text", "x", "y", "size", "ang"} beside it say; the nearest text first.
    Returns the texts that name a tank among the pipes where the network has none; `others` = [(x, y)] of all its nodes.
    """
    found, lost = [], []
    for s in texts:
        facts = tank_facts(s["text"]) if s["size"] > 0 else None
        if not facts:
            continue
        near = sorted(((_away(s, x, y), i) for i, (x, y, _) in enumerate(tanks)), key=lambda d: d[0])[:2]
        reach = REACH * s["size"]
        if near and near[0][0] <= reach and (len(near) < 2 or near[1][0] > 1.5 * near[0][0]):
            found.append((near[0][0], near[0][1], facts))
        elif (not near or near[0][0] > reach) and _TANK_WORD.search(s["text"]) and (facts["capacity_kl"] or facts["existing"]) \
                and any(_away(s, x, y) <= reach for x, y in others):
            lost.append(s)
    for _, i, facts in sorted(found, key=lambda f: f[0]):
        node = tanks[i][2]
        for key, value in facts.items():
            if value is not None and node.get("tank_" + key) is None:
                node["tank_" + key] = value
    return lost


def zones_without_tank(nodes, least=20):
    """Zones with pipes but no tank, on a drawing that shows the tank of at least half of its zones."""
    size = Counter(n["zone"] for n in nodes if n.get("zone"))
    zones = [z for z, count in size.items() if count >= least]
    fed = {n["zone"] for n in nodes if n["type"] == "tank" and n.get("zone")}
    if len(zones) < 3 or 2 * len(fed & set(zones)) < len(zones):
        return []
    return sorted(z for z in zones if z not in fed)
