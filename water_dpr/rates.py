"""The rates of the DPR: the schedule of rates and the rates by size, with the project's own rates over them.

own (of the project): {"pipe": {"HDPE 110": Rs per metre supplied and laid}, "gst": 0.18,
                       "schedule": {"sor": {item: rate}, "upjn": {table: {size: rate}}}}
An item number the schedule has twice (2.7.4.2) is told apart as '2.7.4.2' and '2.7.4.2#2'.
"""
import json
import os

from . import DATA_DIR

SOR_FILE = os.path.join(DATA_DIR, "sor_2025_26.json")
# the rates by size: (table of dpr_water.json, text, unit)
BY_SIZE = [("pipe_supply", "Pipe supply - HDPE PN-6 PE-100 / DI K-7", "Rs / m"),
           ("pipe_supply_k9", "Pipe supply - DI K-9", "Rs / m"),
           ("hdpe_carting", "HDPE carting, laying, jointing and testing", "Rs / m"),
           ("nrv_rate", "Non-return valve - supply, by dia mm", "Rs / no."),
           ("prv_rate", "Pressure reducing valve - INDICATIVE, by dia mm", "Rs / no.")]
_own = {}
_seen = None                                        # {table: {sizes}} while a DPR is written to find the rates it uses


def use(own):
    """The project's own rates, or None for the app's own."""
    global _own
    _own = own or {}


def code(v):
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip() if v not in (None, "") else ""


def keyed(items):
    """(key or "", item) of each row of the schedule."""
    count = {}
    for row in items:
        k = code(row[0])
        if k:
            n = count[k] = count.get(k, 0) + 1
            k = k if n == 1 else f"{k}#{n}"
        yield k, row


def base_sor():
    with open(SOR_FILE, encoding="utf-8") as fh:
        return json.load(fh)


def sor():
    """The schedule {title, items: [[code, text, unit, rate]]} with the project's own rates."""
    d = base_sor()
    mine = (_own.get("schedule") or {}).get("sor") or {}
    if mine:
        d["items"] = [[c, t, u, mine.get(k, r) if k and r is not None else r] for k, (c, t, u, r) in keyed(d["items"])]
    return d


class _Table(dict):
    """A rate table that notes the sizes read from it."""

    def __init__(self, name, d):
        super().__init__(d)
        self.name = name

    def _note(self, k):
        if _seen is not None:
            _seen.setdefault(self.name, set()).add(str(k))

    def __getitem__(self, k):
        self._note(k)
        return super().__getitem__(k)

    def get(self, k, default=None):
        return self[k] if k in self else default


def laying(S, size):
    """Rs per metre for carting, laying and testing a size."""
    if size.startswith("HDPE"):
        return float(dict.get(S["hdpe_carting"], size, 0.0))
    item = S["di_laying_sor"].get(size)
    return float(next((r for c, _, _, r in sor()["items"] if str(c) == str(item) and r is not None), 0.0))


def apply(S):
    """The settings with the project's own rates: the rates by size, then the pipe rates (less the laying is the supply)."""
    mine = (_own.get("schedule") or {}).get("upjn") or {}
    for name, _, _ in BY_SIZE:
        if name in S:
            own = mine.get(name) or {}
            S[name] = _Table(name, {s: own.get(str(s), r) for s, r in S[name].items()})
    for size, rate in (_own.get("pipe") or {}).items():
        k9 = size.endswith(" K9")
        name, table = (size[:-3], "pipe_supply_k9") if k9 else (size, "pipe_supply")
        if name in S[table]:
            S[table][name] = round(max(1.0, float(rate) - laying(S, name)), 2)
    if _own.get("gst") is not None:
        S["form_j"]["gst"] = _own["gst"]
    return S


def seen(on):
    """Start (True) or end (False) noting the rates by size that a DPR reads; the end gives {table: {sizes}}."""
    global _seen
    was, _seen = _seen, {} if on else None
    return was or {}
