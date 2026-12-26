"""
What an engineer has to look at after a drawing has been read: lines and labels that did not get into the network,
and places where the reader joined pipes that are not drawn touching. Both readers (PDF and DXF) use these helpers.
"""
import math
from collections import defaultdict
import numpy as np
from scipy.spatial import cKDTree

from .geometry import poly_len, poly_midpoint
from .matching import build_polyline_sample_tree


def loose_lines(lines, used, tol, min_len, reach):
    """
    Lines drawn in the style of the pipes that did not become pipes. `lines` and `used` are point lists.
    A line lying on an accepted pipe is a second print of it and is skipped; pieces that touch are one item; an item
    shorter than `min_len`, or farther than `reach` from every pipe (legend samples), is left out.
    Returns [(x, y, length)], longest first.
    """
    if not lines or not used:
        return []
    step = max(tol, 0.1)
    tree, _ = build_polyline_sample_tree([{"pts": p} for p in used], step=step)
    if tree is None:
        return []
    kept, near = [], []
    for pts in lines:
        L = poly_len(pts)
        n = max(2, min(40, int(L / (2.0 * step)) + 1))
        samples = [_along(pts, L * k / (n - 1)) for k in range(n)]
        d, _ = tree.query(np.array(samples))
        if float(np.mean(d <= 1.6 * tol)) >= 0.8:
            continue
        kept.append((pts, L))
        near.append(float(np.min(d)))
    if not kept:
        return []

    parent = list(range(len(kept)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    ends = cKDTree(np.array([p for pts, _ in kept for p in (pts[0], pts[-1])]))
    for a, b in ends.query_pairs(tol):
        parent[find(a // 2)] = find(b // 2)
    groups = defaultdict(list)
    for i in range(len(kept)):
        groups[find(i)].append(i)
    out = []
    for g in groups.values():
        total = sum(kept[i][1] for i in g)
        if total >= min_len and min(near[i] for i in g) <= reach:
            x, y = poly_midpoint(kept[max(g, key=lambda i: kept[i][1])][0])
            out.append((x, y, total))
    return sorted(out, key=lambda t: -t[2])


def _along(pts, s):
    """The point at distance `s` along a polyline."""
    for a, b in zip(pts, pts[1:]):
        d = math.hypot(b[0] - a[0], b[1] - a[1])
        if s <= d and d > 0:
            return (a[0] + (b[0] - a[0]) * s / d, a[1] + (b[1] - a[1]) * s / d)
        s -= d
    return pts[-1]


def merge_places(places, tol):
    """One entry per place for [(x, y, size)]: the reader can touch one gap from both sides. Keeps the largest size."""
    out = []
    for x, y, s in sorted(places, key=lambda p: -p[2]):
        if all(math.hypot(x - a, y - b) > tol for a, b, _ in out):
            out.append((x, y, s))
    return out


def unused_tanks(tokens, nodes_xy, tol):
    """Tank labels with no tank of the network within `tol`; several texts beside one tank are one item."""
    out = []
    for t in tokens:
        if any(math.hypot(t["x"] - x, t["y"] - y) <= tol for x, y in nodes_xy):
            continue
        if all(math.hypot(t["x"] - o["x"], t["y"] - o["y"]) > tol for o in out):
            out.append(t)
    return out


def attach_review(metrics, nodes, to_xy, scale, labels, lines, joins, pipe_names=(), far=100.0, doubts=(), swapped=None):
    """
    Store the lists in `metrics` with network coordinates (m), each named after the nearest junction where the
    drawing gives no name of its own. A name that is used in the network and stands again more than `far` m from every
    junction belongs to a table or key plan and is not reported.
    `labels` = [(kind, text, x, y)], `lines` and `joins` = [(x, y, size)] in drawing units; `doubts` = [(name, other, x, y)]:
    names that fit the junction of `other` (or, when empty, a nameless one) nearly as well as their own;
    `swapped` = (how many more names are likely to be wrong, the least sure of them, x, y).
    """
    named = [n for n in nodes if n.get("label")]
    tree = cKDTree(np.array([(n["x"], n["y"]) for n in named])) if named else None

    def beside(x, y):
        return named[int(tree.query((x, y))[1])]["label"] if tree is not None else ""

    def place(x, y):
        x, y = to_xy(x, y)
        return {"x": round(x, 3), "y": round(y, 3)}

    taken = {n["label"] for n in named} | set(pipe_names)

    def in_a_table(text, p):
        return text in taken and tree is not None and tree.query((p["x"], p["y"]))[0] > far

    rows = [{"kind": k, "label": str(t), **place(x, y)} for k, t, x, y in labels]
    metrics["unusedLabels"] = [u for u in rows if not in_a_table(u["label"], u)]
    for key, items in (("unusedLines", lines), ("joinsMade", joins)):
        rows = []
        for x, y, size in items:
            p = place(x, y)
            rows.append({"near": beside(p["x"], p["y"]), "sizeM": round(size * scale, 2), **p})
        metrics[key] = rows
    metrics["doubtfulLabels"] = [{"label": a, "other": b, **place(x, y)} for a, b, x, y in doubts]
    if swapped and round(swapped[0]) >= 1:
        metrics["labelsMaybeSwapped"] = {"count": int(round(swapped[0])), "label": swapped[1], **place(swapped[2], swapped[3])}
