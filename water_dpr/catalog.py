"""Pipe sizes that WaterLite has and the rate tables do not: DI K-9 in the distribution system ("DI 300 K9"), HDPE 90 mm and
DI above 600 mm (its rate extended from the 500 - 600 mm trend, always told as an estimate)."""
import math
import re

HDPE90 = {"supply": 195, "laying": 80, "valve": 80}
_sizes = ()


def use(sizes):
    global _sizes
    _sizes = tuple(sizes)


def is_big(size):
    m = re.match(r"DI (\d+)", size)
    return bool(m and int(m.group(1)) > 600)


def _extend(r500, r600, d):
    return round(r600 * (d / 600.0) ** (math.log(r600 / r500) / math.log(600 / 500.0)))


def extend(S):
    """The settings with a row for every size in use."""
    for size in _sizes:
        base = size.replace(" K9", "")
        if size == "HDPE 90":
            S["pipe_supply"].setdefault(size, HDPE90["supply"])
            S["hdpe_carting"].setdefault(size, HDPE90["laying"])
            S["valve_of_pipe"].setdefault(size, HDPE90["valve"])
            continue
        if is_big(base):
            d = int(base.split()[1])
            for table in ("pipe_supply", "pipe_supply_k9"):
                S[table].setdefault(base, _extend(S[table]["DI 500"], S[table]["DI 600"], d))
        near = "DI 600" if is_big(base) else base
        for table in ("di_laying_sor", "valve_of_pipe"):
            if near in S[table]:
                S[table].setdefault(size, S[table][near])
                S[table].setdefault(base, S[table][near])
        for s in (size, base):
            if near in S["thrust"]["sheets"]:
                S["thrust"]["sheets"].setdefault(s, S["thrust"]["sheets"][near])
        if size.endswith(" K9"):
            S["pipe_supply"].setdefault(size, S["pipe_supply_k9"][base])
    # the house connections are shared out over the mains by bands of size: every size in use belongs to one
    known = {s for _, sizes, _ in S["house_connection"]["bands"] for s in sizes}
    for size in _sizes:
        if size in known:
            continue
        d = int(re.search(r"\d+", size).group(0))
        num = lambda s: int(re.search(r"\d+", s).group(0))
        band = min((b for b in S["house_connection"]["bands"] if b[1]), key=lambda b: min(abs(num(s) - d) for s in b[1]))
        band[1].append(size)
    return S
