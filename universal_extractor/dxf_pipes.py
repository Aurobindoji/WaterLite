"""
Turns the lines of a DXF drawing into pipes between its junction marks.

A line with both ends on junction marks is a pipe whatever its layer. Lines of a pipe layer may also be drawn in
pieces (bends made of several LINEs), pass straight through a junction, leave another pipe part-way, or end at a tank
that is only named by a text. Pieces that lead nowhere are not guessed at: they are returned as loose lines.
"""
import math
from collections import Counter, defaultdict
import numpy as np
from scipy.spatial import cKDTree

from .geometry import poly_len, poly_midpoint, pt_to_poly_dist_and_ang

TOUCH = 0.05  # m; ends closer than this were drawn touching


def _cumulative(pts):
    cum = [0.0]
    for a, b in zip(pts, pts[1:]):
        cum.append(cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    return cum


def _places_along(pts, cum, tree, xy, tol):
    """{index: (distance along the line, distance from it)} of the points of `tree` lying within `tol` of the line."""
    hits = {}
    for si, (a, b) in enumerate(zip(pts, pts[1:])):
        dx, dy = b[0] - a[0], b[1] - a[1]
        seg = cum[si + 1] - cum[si]
        if seg < 1e-9:
            continue
        for k in tree.query_ball_point(((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5), seg * 0.5 + tol):
            t = max(0.0, min(1.0, ((xy[k][0] - a[0]) * dx + (xy[k][1] - a[1]) * dy) / (seg * seg)))
            d = math.hypot(xy[k][0] - a[0] - t * dx, xy[k][1] - a[1] - t * dy)
            if d <= tol and (k not in hits or d < hits[k][1]):
                hits[k] = (cum[si] + t * seg, d)
    return hits


def _cut(pts, cum, s0, s1):
    """The part of a line between two distances along it."""
    def at(s):
        i = max(0, min(len(pts) - 2, int(np.searchsorted(cum, s, side="right")) - 1))
        f = (s - cum[i]) / max(cum[i + 1] - cum[i], 1e-12)
        return (pts[i][0] + f * (pts[i + 1][0] - pts[i][0]), pts[i][1] + f * (pts[i + 1][1] - pts[i][1]))
    return [at(s0)] + [pts[i] for i in range(1, len(pts) - 1) if s0 + 1e-6 < cum[i] < s1 - 1e-6] + [at(s1)]


class _Vertices:
    """Positions with kinds: 'node' (index into nodes) stops a pipe; 'free' and 'tee' only do when 3 or more lines meet."""

    def __init__(self, nodes):
        self.xy = [(n["x"], n["y"]) for n in nodes]
        self.kind = ["node"] * len(nodes)

    def add(self, xy, kind):
        self.xy.append(xy)
        self.kind.append(kind)
        return len(self.xy) - 1


def _pass_by(p0, p1, d0, d1, i0, i1, h0, h1, style, tol):
    """
    A bend of a pipe drawn in pieces can lie inside the circle of a junction it only passes. Where other lines run to the very
    centre of that circle, two pieces that meet each other beside the centre do not end there: h0 and h1 are corrected.
    """
    n = len(p0)
    at, d, node, hit = np.vstack((p0, p1)), np.concatenate((d0, d1)), np.concatenate((i0, i1)), np.concatenate((h0, h1))
    to_centre = set(node[d <= TOUCH].tolist())
    beside = [e for e in np.nonzero(hit & (d > tol))[0] if int(node[e]) in to_centre]
    if not beside:
        return
    for e, near in zip(beside, cKDTree(at).query_ball_point(at[beside], TOUCH)):
        if len(near) == 2:
            other = near[0] if near[1] == e else near[1]
            if other % n != e % n and style[other % n] == style[e % n]:
                (h1 if e >= n else h0)[e % n] = False


def _whole_in_pieces(lines, p0, p1, h0, h1, i0, i1, at_source):
    """
    Pipes drawn as several lines with bends between them: chains of the given lines, touching end to end where no other of
    them ends, that lead from one junction mark to another (or to a tank mark). Returns the lines of such chains.
    """
    ends = [(i, end) for i in lines for end in (0, 1)]
    anchored = {(i, end): (("node", int((i1 if end else i0)[i])) if (h1 if end else h0)[i] else ("source", i) if at_source[i, end] else None)
                for i, end in ends}
    free = [e for e in ends if anchored[e] is None]
    if not free:
        return set()
    at = np.array([(p1 if end else p0)[i] for i, end in free])
    tree = cKDTree(at)
    next_to = {}
    for e, near in zip(free, tree.query_ball_point(at, TOUCH)):
        if len(near) == 2:
            next_to[e] = free[near[0] if free[near[1]] == e else near[1]]
    out = set()
    for i in lines:
        for end in (0, 1):
            # From an anchored end along the chain; every chain is walked from both of its ends at most
            if anchored[(i, end)] is None or i in out:
                continue
            chain, e = [i], (i, 1 - end)
            while anchored[e] is None and e in next_to and len(chain) <= len(lines):
                j, other = next_to[e]
                if j in chain[-2:]:
                    break
                chain.append(j)
                e = (j, 1 - other)
            last, first = anchored[e], anchored[(i, end)]
            if len(chain) > 1 and last is not None and last != first and "node" in (first[0], last[0]):
                out.update(chain)
    return out


def _outward(pts, end):
    """Unit direction in which a line leaves its drawing at the given end."""
    q = pts if end else pts[::-1]
    (x1, y1), k = q[-1], len(q) - 2
    while k > 0 and math.dist(q[k], q[-1]) < 0.2:  # a hook of a few centimetres says nothing
        k -= 1
    d = math.dist(q[k], q[-1]) or 1.0
    return (x1 - q[k][0]) / d, (y1 - q[k][1]) / d


def _close_gaps(polylines, lines, open_ends, nodes, sources_at, tol, limit):
    """
    Pipe lines that stop short: an open end is carried on in its own direction to the open end that faces it, to a junction
    mark or to a pipe line crossing its way, whatever comes first within `limit`. Ends at a tank are left to the tank.
    Returns (polylines with the longer ones replaced, joins [(x, y, gap)]).
    """
    ends = [(i, end, tuple(polylines[i]["pts"][-1 if end else 0]), _outward(polylines[i]["pts"], end)) for i, end in open_ends]
    ends = [e for e in ends if not any(math.dist(e[2], (x, y)) <= r for x, y, r in sources_at)]
    if not ends:
        return polylines, []
    tree, marks = cKDTree(np.array([e[2] for e in ends])), cKDTree(np.array([(n["x"], n["y"]) for n in nodes]))
    boxes = np.array([(min(x for x, _ in polylines[i]["pts"]), min(y for _, y in polylines[i]["pts"]),
                       max(x for x, _ in polylines[i]["pts"]), max(y for _, y in polylines[i]["pts"])) for i in lines])

    def ahead(p, d, q, least):
        gap = math.dist(p, q)
        return gap > 1e-9 and ((q[0] - p[0]) * d[0] + (q[1] - p[1]) * d[1]) / gap >= least

    found = []
    for k, (i, end, p, d) in enumerate(ends):
        for m in tree.query_ball_point(p, limit):
            j, _, q, dq = ends[m]
            if m > k and j != i and ahead(p, d, q, 0.8) and ahead(q, dq, p, 0.8):
                found.append((math.dist(p, q), k, m, q))
        for m in marks.query_ball_point(p, limit):
            q = (nodes[m]["x"], nodes[m]["y"])
            if ahead(p, d, q, 0.9):
                found.append((math.dist(p, q), k, None, q))
        near = (boxes[:, 0] <= p[0] + limit) & (boxes[:, 2] >= p[0] - limit) & (boxes[:, 1] <= p[1] + limit) & (boxes[:, 3] >= p[1] - limit)
        for h in np.nonzero(near)[0]:
            j = lines[int(h)]
            if j == i:
                continue
            for a, b in zip(polylines[j]["pts"], polylines[j]["pts"][1:]):
                ex, ey = b[0] - a[0], b[1] - a[1]
                det = d[0] * ey - d[1] * ex
                if abs(det) < 1e-9:
                    continue
                t = ((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / det
                s = ((a[0] - p[0]) * d[1] - (a[1] - p[1]) * d[0]) / det
                if tol < t <= limit and -1e-6 <= s <= 1.0 + 1e-6:
                    found.append((t, k, None, (p[0] + d[0] * t, p[1] + d[1] * t)))
    longer, done, joins = {}, set(), []
    for gap, k, m, q in sorted(found, key=lambda f: f[0]):
        if k in done or m in done:
            continue
        done.update(x for x in (k, m) if x is not None)
        i, end, p, _ = ends[k]
        pts = longer.get(i) or list(polylines[i]["pts"])
        longer[i] = pts + [q] if end else [q] + pts
        joins.append(((p[0] + q[0]) * 0.5, (p[1] + q[1]) * 0.5, gap))
    return [{**pl, "pts": longer[i], "len": poly_len(longer[i])} if i in longer else pl for i, pl in enumerate(polylines)], joins


def build_pipes(polylines, nodes, symbols, sources, domain, tol=0.5, letters=0.0, close=True):
    """
    `polylines`: [{pts, len, lyr, color}], `nodes`: the junction marks (tanks, outfalls and unmarked junctions are
    appended; "r" is the radius of the mark), `symbols`: small 3-4 sided marks (tanks, outfalls, flow arrows),
    `sources`: texts naming a tank, `letters`: usual height of the texts.
    Returns (pipes [{u, v, pts, len, layer}], joins [(x, y, gap)], loose [points of pipe lines left out]).
    """
    V = _Vertices(nodes)
    nd_tree = cKDTree(np.array(V.xy))
    p0 = np.array([pl["pts"][0] for pl in polylines])
    p1 = np.array([pl["pts"][-1] for pl in polylines])
    if not len(p0):
        return [], [], []
    (d0, i0), (d1, i1) = nd_tree.query(p0), nd_tree.query(p1)
    # A line may stop at the edge of the junction's circle instead of its centre
    reach = np.array([max(tol, 1.1 * min(n.get("r") or 0.0, 5.0)) for n in nodes])
    h0, h1 = d0 <= reach[i0], d1 <= reach[i1]
    style = [(pl["lyr"], pl.get("color")) for pl in polylines]
    _pass_by(p0, p1, d0, d1, i0, i1, h0, h1, style, tol)
    full = h0 & h1 & (i0 != i1)

    # Pipe styles: those that join two junction marks about as often as the commonest one does
    count = Counter(s for s, f in zip(style, full) if f)
    need = max(1.0, 0.05 * max(count.values(), default=0))
    # ... and any line from a junction to a tank or outfall mark, whatever its style
    to_source = np.zeros(len(polylines), dtype=bool)
    marks = [(s["x"], s["y"], tol) for s in symbols]
    if domain != "sewer":
        marks += [(s["x"], s["y"], _source_reach(s)) for s in sources]
    one = np.nonzero(h0 != h1)[0]
    if marks and len(one):
        far = np.where(h0[one][:, None], p1[one], p0[one])
        for x, y, r in marks:
            to_source[one] |= np.hypot(far[:, 0] - x, far[:, 1] - y) <= r
    # ... and pipes in pieces with bends between them. Where each pipe size has a layer of its own the larger sizes are few, so
    # a style also counts as pipe when most of its lines are pipes from mark to mark.
    whole_line = full | to_source
    few = [s for s in {style[i] for i in np.nonzero((h0 | h1) & ~whole_line)[0]} if count[s] < need]
    if few and count:
        at_source = np.zeros((len(polylines), 2), dtype=bool)
        for x, y, r in marks:
            at_source[:, 0] |= np.hypot(p0[:, 0] - x, p0[:, 1] - y) <= r
            at_source[:, 1] |= np.hypot(p1[:, 0] - x, p1[:, 1] - y) <= r
        of_style = defaultdict(list)
        for i, s in enumerate(style):
            of_style[s].append(i)
        for s in few:
            for i in _whole_in_pieces(of_style[s], p0, p1, h0, h1, i0, i1, at_source):
                whole_line[i] = True
            if np.count_nonzero(whole_line[of_style[s]]) >= 0.5 * len(of_style[s]):
                count[s] = need
    lines = [i for i in range(len(polylines)) if whole_line[i] or count[style[i]] >= need or not count]
    if not lines:
        return [], [], []

    # Lines that stop short of what they lead to: up to a tenth of the usual pipe, and no more than two and a half letters
    whole = [polylines[i]["len"] for i in lines if full[i]]
    limit = min(0.1 * float(np.median(whole)), 2.5 * letters or math.inf) if whole else 0.0
    if close and limit > tol:
        ends = [(i, end) for i in lines for end in (0, 1) if not (h1 if end else h0)[i]]
        at = np.array([(p1 if end else p0)[i] for i, end in ends]).reshape(-1, 2)
        alone = cKDTree(at) if len(ends) else None
        boxes = np.array([(min(x for x, _ in polylines[i]["pts"]), min(y for _, y in polylines[i]["pts"]),
                           max(x for x, _ in polylines[i]["pts"]), max(y for _, y in polylines[i]["pts"])) for i in lines])

        def touches_a_line(i, x, y):
            inside = (boxes[:, 0] <= x + tol) & (boxes[:, 2] >= x - tol) & (boxes[:, 1] <= y + tol) & (boxes[:, 3] >= y - tol)
            return any(lines[int(k)] != i and pt_to_poly_dist_and_ang(x, y, polylines[lines[int(k)]]["pts"])[0] <= tol for k in np.nonzero(inside)[0])

        open_ends = [e for k, e in enumerate(ends) if len(alone.query_ball_point(at[k], tol)) == 1 and not touches_a_line(e[0], *at[k])]
        closed, made = _close_gaps(polylines, lines, open_ends, nodes, marks, tol, limit)
        if made:
            pipes, joins, loose = build_pipes(closed, nodes, symbols, sources, domain, tol, letters, close=False)
            used = [p["pts"] for p in pipes]
            return pipes, joins + [j for j in made if any(pt_to_poly_dist_and_ang(j[0], j[1], q)[0] <= tol for q in used)], loose

    # Free ends that lie together are one vertex
    free = [(i, end) for i in lines for end in (0, 1) if not (h1 if end else h0)[i]]
    end_v, ends_at = {}, defaultdict(list)
    if free:
        fx = np.array([(p1 if end else p0)[i] for i, end in free])
        ft = cKDTree(fx)
        seen = [False] * len(free)
        for s in range(len(free)):
            if seen[s]:
                continue
            seen[s], stack, comp = True, [s], []
            while stack:
                c = stack.pop()
                comp.append(c)
                for nb in ft.query_ball_point(fx[c], tol):
                    if not seen[nb]:
                        seen[nb] = True
                        stack.append(nb)
            vid = V.add((float(np.mean(fx[comp, 0])), float(np.mean(fx[comp, 1]))), "free")
            for c in comp:
                end_v[free[c]] = vid
                ends_at[vid].append(tuple(fx[c]))

    # A single free end on another pipe line: a branch leaving it there
    joins = []
    single = [v for v, e in ends_at.items() if len(e) == 1]
    if single:
        own = {end_v[k]: k[0] for k in end_v}
        boxes = [(min(x for x, _ in pl["pts"]), min(y for _, y in pl["pts"]), max(x for x, _ in pl["pts"]),
                  max(y for _, y in pl["pts"])) for pl in (polylines[i] for i in lines)]
        boxes = np.array(boxes)
        for v in single:
            x, y = V.xy[v]
            inside = (boxes[:, 0] <= x + tol) & (boxes[:, 2] >= x - tol) & (boxes[:, 1] <= y + tol) & (boxes[:, 3] >= y - tol)
            best = None
            for k in np.nonzero(inside)[0]:
                i = lines[int(k)]
                if i == own[v]:
                    continue
                d, _ = pt_to_poly_dist_and_ang(x, y, polylines[i]["pts"])
                if d <= tol and (best is None or d < best):
                    best = d
            if best is not None:
                V.kind[v] = "tee"
                if best > TOUCH:
                    joins.append((v, best))

    # Cut every line at the junction marks and branch points on it
    cut_v = [v for v in range(len(V.xy)) if V.kind[v] in ("node", "tee")]
    cut_xy = [V.xy[v] for v in cut_v]
    cut_tree = cKDTree(np.array(cut_xy))
    pieces = []
    for i in lines:
        pts = polylines[i]["pts"]
        cum = _cumulative(pts)
        total = cum[-1]
        a = int(i0[i]) if h0[i] else end_v[(i, 0)]
        b = int(i1[i]) if h1[i] else end_v[(i, 1)]
        stops = [(0.0, a), (total, b)]
        stops += [(s, cut_v[k]) for k, (s, _) in _places_along(pts, cum, cut_tree, cut_xy, tol).items()
                  if tol < s < total - tol and cut_v[k] not in (a, b)]
        stops.sort()
        for (s0, u), (s1, v) in zip(stops, stops[1:]):
            if u != v:
                part = _cut(pts, cum, s0, s1)
                if s0 == 0.0 and h0[i] and d0[i] > tol:
                    part.insert(0, V.xy[u])
                if s1 == total and h1[i] and d1[i] > tol:
                    part.append(V.xy[v])
                pieces.append({"u": u, "v": v, "pts": part, "line": i})

    at = defaultdict(set)
    for k, p in enumerate(pieces):
        at[p["u"]].add(k)
        at[p["v"]].add(k)
    _place_sources(V, nodes, pieces, at, symbols, sources, domain, tol, joins)

    # Pieces that end in the open lead nowhere; drop them from the outside in
    stack = [v for v in at if V.kind[v] != "node" and len(at[v]) == 1]
    while stack:
        v = stack.pop()
        if V.kind[v] == "node" or len(at[v]) != 1:
            continue
        k = next(iter(at[v]))
        for w in (pieces[k]["u"], pieces[k]["v"]):
            at[w].discard(k)
            if V.kind[w] != "node" and len(at[w]) == 1:
                stack.append(w)

    # Walk from stop to stop, through the bends
    def stops_at(v):
        return V.kind[v] == "node" or len(at[v]) != 2

    pipes, used, node_of, passed, loops = [], set(), dict(V.tank_nodes), set(), []

    def node_index(v):
        if v not in node_of and V.kind[v] == "node":
            node_of[v] = v
        if v not in node_of:
            nodes.append({"x": V.xy[v][0], "y": V.xy[v][1], "type": "manhole" if domain == "sewer" else "junction",
                          "label": None, "gl": None, "il": None, "depth": None})
            node_of[v] = len(nodes) - 1
        return node_of[v]

    for v in sorted(at):
        if not stops_at(v):
            continue
        for k in sorted(at[v]):
            if k in used:
                continue
            chain, cur, pts = [], v, []
            while True:
                used.add(k)
                p = pieces[k]
                part = p["pts"] if p["u"] == cur else p["pts"][::-1]
                pts.extend(part if not pts or math.hypot(pts[-1][0] - part[0][0], pts[-1][1] - part[0][1]) > 1e-6 else part[1:])
                chain.append(k)
                cur = p["v"] if p["u"] == cur else p["u"]
                nxt = [q for q in at[cur] if q not in used]
                if stops_at(cur) or not nxt:
                    break
                passed.add(cur)
                k = nxt[0]
            if cur == v:
                loops.append(pts)
                continue
            longest = max(chain, key=lambda q: poly_len(pieces[q]["pts"]))
            pipes.append({"u": node_index(v), "v": node_index(cur), "pts": pts, "len": poly_len(pts),
                          "layer": polylines[pieces[longest]["line"]]["lyr"]})

    # Ends that did not touch but were taken as one place
    for v in passed | {v for v in node_of if v in ends_at}:
        e = ends_at.get(v, [])
        gap = max((math.dist(p, q) for p in e for q in e), default=0.0)
        if gap > TOUCH:
            joins.append((v, gap))
    joins = [(*V.xy[v], gap) for v, gap in joins if v in node_of or v in passed]

    # A second print of a pipe is dropped; a second pipe between the same junctions is kept
    out, by_pair = [], defaultdict(list)
    for p in pipes:
        m = poly_midpoint(p["pts"])
        pair = frozenset((p["u"], p["v"]))
        if any(abs(L - p["len"]) <= 0.1 * L and math.dist(m, q) <= tol for L, q in by_pair[pair]):
            continue
        by_pair[pair].append((p["len"], m))
        out.append(p)

    # Loose lines of the styles whose lines mostly became pipes
    drawn, taken = Counter(), Counter()
    for k, p in enumerate(pieces):
        L = poly_len(p["pts"])
        drawn[style[p["line"]]] += L
        taken[style[p["line"]]] += L if k in used else 0.0
    loose = [p["pts"] for k, p in enumerate(pieces) if k not in used and 2.0 * taken[style[p["line"]]] >= drawn[style[p["line"]]]]
    return out, joins, loose + loops


def _source_reach(s):
    """How far a pipe may end from the text naming its tank: 15 m, or six text heights on large sheets."""
    return max(15.0, 6.0 * s.get("h", 0.0))


def _place_sources(V, nodes, pieces, at, symbols, sources, domain, tol, joins):
    """Open pipe ends at a tank/outfall mark, or beside a text naming a tank, become that tank (sewer: outfall)."""
    V.tank_nodes = {}
    ntype, prefix = ("outfall", "OF") if domain == "sewer" else ("tank", "OHT")

    def open_ends():
        return [v for v in at if V.kind[v] == "free" and len(at[v]) == 1]

    def make(v, label):
        own = {"label": label} if label else {"label": f"{prefix}-{sum(n['type'] == ntype for n in nodes) + 1}", "label_source": "auto"}
        nodes.append({"x": V.xy[v][0], "y": V.xy[v][1], "type": ntype, **own, "gl": None, "il": None, "depth": None})
        V.kind[v] = "node"
        V.tank_nodes[v] = len(nodes) - 1

    if domain != "sewer" and sources:
        _name_tanks(V, pieces, at, sources, open_ends(), make, joins)
    if symbols:
        tree = cKDTree(np.array([(s["x"], s["y"]) for s in symbols]))
        for v in open_ends():
            (k,) = at[v]
            other = pieces[k]["v"] if pieces[k]["u"] == v else pieces[k]["u"]
            if V.kind[other] == "node" and tree.query(V.xy[v])[0] <= tol:
                make(v, None)


def _name_tanks(V, pieces, at, sources, ends, make, joins):
    """The open pipe end nearest to a tank text is that tank; other open ends within 10 m of it are its further pipes."""
    if not ends:
        return
    tree = cKDTree(np.array([(s["x"], s["y"]) for s in sources]))
    near = defaultdict(list)
    for v in ends:
        d, s = tree.query(V.xy[v])
        if d <= _source_reach(sources[int(s)]):
            near[int(s)].append((float(d), v))
    for s, cand in near.items():
        cand.sort()
        _, v = cand[0]
        make(v, sources[s]["val"])
        for _, w in cand[1:]:  # a second pipe of the same tank, e.g. its inlet
            gap = math.dist(V.xy[v], V.xy[w])
            if gap > 10.0:
                continue
            (k,) = at[w]
            p = pieces[k]
            if p["u"] == w:
                p["u"], p["pts"] = v, [V.xy[v]] + p["pts"]
            else:
                p["v"], p["pts"] = v, p["pts"] + [V.xy[v]]
            at[w].discard(k)
            at[v].add(k)
            joins.append((v, gap))
