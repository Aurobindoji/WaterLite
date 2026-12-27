"""
Fast O(N) Spatial Indexing, Connected-Component Sparse Optimal 1-to-1 Matching,
and Pipe-Path Harmonic GL Interpolation.
"""
import math
import re
from collections import Counter, defaultdict
import numpy as np
from scipy.spatial import cKDTree
from scipy.optimize import linear_sum_assignment
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import min_weight_full_bipartite_matching


def dedup_tokens_spatial(toks, tol=2.0):
    """
    Deduplicate ONLY exact spatially overlapping duplicate prints (e.g. P-1 printed 3x at same spot).
    NEVER deduplicates globally by label text so multi-zone sheets (Lahartara Zone-1..15) preserve all zones!
    """
    if not toks:
        return []
    out = []
    kept = defaultdict(list)  # (text, square of the size of tol) -> prints kept there: a town plan says "110 mm" thousands of times
    for tk in toks:
        i, j = math.floor(tk["x"] / tol), math.floor(tk["y"] / tol)
        if not any(math.hypot(prev["x"] - tk["x"], prev["y"] - tk["y"]) <= tol
                   for di in (-1, 0, 1) for dj in (-1, 0, 1) for prev in kept.get((tk["val"], i + di, j + dj), ())):
            out.append(tk)
            kept[(tk["val"], i, j)].append(tk)
    return out


def sparse_bipartite_match(n_rows, n_cols, edges_rc_cost):
    """
    Optimal 1-to-1 min-cost bipartite matching partitioned by connected components.
    Handles 12,500 x 12,500 sparse candidate graphs in < 0.3s using dense Hungarian on small
    components and SciPy CSGraph min_weight_full_bipartite_matching (with dummy skip columns) on large ones.
    """
    if not edges_rc_cost or n_rows == 0 or n_cols == 0:
        return []
    row_adj = defaultdict(list)
    col_adj = defaultdict(list)
    for r, c, w in edges_rc_cost:
        row_adj[r].append((c, w))
        col_adj[c].append((r, w))

    vis_r, vis_c = set(), set()
    matches = []
    for r0 in row_adj:
        if r0 in vis_r:
            continue
        comp_r, comp_c = [], []
        qr = [r0]
        vis_r.add(r0)
        while qr:
            r = qr.pop()
            comp_r.append(r)
            for c, _ in row_adj[r]:
                if c not in vis_c:
                    vis_c.add(c)
                    comp_c.append(c)
                    for r2, _ in col_adj[c]:
                        if r2 not in vis_r:
                            vis_r.add(r2)
                            qr.append(r2)
        if len(comp_r) == 1 and len(comp_c) == 1:
            matches.append((comp_r[0], comp_c[0], row_adj[comp_r[0]][0][1]))
            continue

        r_map = {r: i for i, r in enumerate(comp_r)}
        c_map = {c: j for j, c in enumerate(comp_c)}
        nr, nc = len(comp_r), len(comp_c)
        BIG = 1e6
        if nr * nc <= 250000:
            mat = np.full((nr, nc), BIG, dtype=np.float64)
            for r in comp_r:
                ri = r_map[r]
                for c, w in row_adj[r]:
                    ci = c_map[c]
                    if w < mat[ri, ci]:
                        mat[ri, ci] = w
            ri_arr, ci_arr = linear_sum_assignment(mat)
            for ri, ci in zip(ri_arr, ci_arr):
                if mat[ri, ci] < BIG * 0.5:
                    matches.append((comp_r[ri], comp_c[ci], float(mat[ri, ci])))
        else:
            rows_s, cols_s, vals_s = [], [], []
            for r in comp_r:
                ri = r_map[r]
                for c, w in row_adj[r]:
                    rows_s.append(ri)
                    cols_s.append(c_map[c])
                    vals_s.append(max(1e-4, w))
                rows_s.append(ri)
                cols_s.append(nc + ri)
                vals_s.append(1e5)
            sp = csr_matrix((vals_s, (rows_s, cols_s)), shape=(nr, nc + nr))
            ri_arr, ci_arr = min_weight_full_bipartite_matching(sp)
            for ri, ci in zip(ri_arr, ci_arr):
                if ci < nc:
                    w_val = min(w for c, w in row_adj[comp_r[ri]] if c == comp_c[ci])
                    matches.append((comp_r[ri], comp_c[ci], float(w_val)))
    return matches


def text_box(x, y, length, height, ang):
    """The rectangle a text fills, around its middle (x, y): (x, y, half length, half height, angle)."""
    return (x, y, max(length, 0.3 * height) / 2.0, height / 2.0, ang)


def _gap_to_boxes(boxes, pts):
    """Distance from each point to its text rectangle, and the point of the rectangle closest to it (row by row)."""
    c, s = np.cos(boxes[:, 4]), np.sin(boxes[:, 4])
    dx, dy = pts[:, 0] - boxes[:, 0], pts[:, 1] - boxes[:, 1]
    a, b = dx * c + dy * s, dy * c - dx * s
    ca, cb = np.clip(a, -boxes[:, 2], boxes[:, 2]), np.clip(b, -boxes[:, 3], boxes[:, 3])
    near = np.column_stack([boxes[:, 0] + ca * c - cb * s, boxes[:, 1] + ca * s + cb * c])
    return np.hypot(a - ca, b - cb), near


def labels_in_reach(nodes_xy, boxes, reach):
    """[(node, label)] for every junction no farther than `reach` from the edge of the label's text."""
    at, boxes = np.array(nodes_xy, dtype=float), np.array(boxes, dtype=float)
    hits = cKDTree(at).query_ball_point(boxes[:, :2], reach + np.hypot(boxes[:, 2], boxes[:, 3]))
    pairs = [(n, l) for l, h in enumerate(hits) for n in h]
    if not pairs:
        return []
    ni, li = np.array(pairs).T
    return [p for p, d in zip(pairs, _gap_to_boxes(boxes[li], at[ni])[0]) if d <= reach]

def _pipe_between(start, end, node, pipes):
    """For each row: does a pipe that does not end at junction `node` run between the points `start` and `end`?"""
    out = np.zeros(len(start), dtype=bool)
    segs, ends = [], []
    for u, v, pts in pipes:
        for p, q in zip(pts, pts[1:]):
            segs.append((p[0], p[1], q[0], q[1]))
            ends.append((u, v))
    if not segs or not len(start):
        return out
    segs, ends = np.array(segs, dtype=float), np.array(ends)
    seg_len = np.hypot(segs[:, 2] - segs[:, 0], segs[:, 3] - segs[:, 1])
    half = np.hypot(*(end - start).T) / 2.0
    piece = max(4.0 * float(np.median(half)), float(seg_len.sum()) / 400000.0, 1e-9)
    count = np.minimum(np.maximum(np.ceil(seg_len / piece), 1), 100000).astype(int)
    owner = np.repeat(np.arange(len(segs)), count)
    f = (np.arange(len(owner)) - np.repeat(np.cumsum(count) - count, count) + 0.5) / count[owner]
    mids = segs[owner, :2] + f[:, None] * (segs[owner, 2:] - segs[owner, :2])
    reach = half + (seg_len / count).max() / 2.0 + 1e-9
    hits = cKDTree(mids).query_ball_point((start + end) / 2.0, reach)
    n_hits = np.array([len(h) for h in hits])
    if not n_hits.sum():
        return out
    row = np.repeat(np.arange(len(start)), n_hits)
    seg = owner[np.concatenate([np.asarray(h, dtype=int) for h in hits])]
    keep = (ends[seg, 0] != node[row]) & (ends[seg, 1] != node[row])
    row, seg = row[keep], seg[keep]
    p, q, a, b = start[row], end[row], segs[seg, :2], segs[seg, 2:]

    def side(o, d, t):
        return (d[:, 0] - o[:, 0]) * (t[:, 1] - o[:, 1]) - (d[:, 1] - o[:, 1]) * (t[:, 0] - o[:, 0])

    out[row[(side(p, q, a) * side(p, q, b) < 0) & (side(a, b, p) * side(a, b, q) < 0)]] = True
    return out


def _log_odds(p, q):
    return math.log(p * (1.0 - q) / (q * (1.0 - p)))


DOUBT = math.log(4.0)  # a second way to place a label that is at least a quarter as likely is reported
DOUBT_CROWDED = math.log(20.0)  # ... a twentieth, where so many are unsure that some of them must be wrong


def split_leaders(polylines, nodes, texts, names):
    """
    Leader lines: from a junction mark (or a pipe) to a text written away from it. A style of lines counts as leaders when most
    of them stop, touching nothing, at a text (LEADER entities always do). `polylines` = [{pts, lyr, color, leader?}], `nodes` = [{x, y, r}],
    `texts` = [(text_box)] of the whole drawing, `names` = [text_box] of the junction names.
    Returns (the other lines, {name: node}): the names a leader ties to a junction, without those two leaders disagree about.
    """
    if not polylines or not nodes or not texts:
        return polylines, {}
    marks, at_text = cKDTree(np.array([(n["x"], n["y"]) for n in nodes])), np.array(texts, dtype=float)
    reach = np.array([max(0.5, 1.1 * min(n.get("r") or 0.0, 5.0)) for n in nodes])
    ends = np.array([(*p["pts"][0], *p["pts"][-1]) for p in polylines], dtype=float)
    (d0, i0), (d1, i1) = marks.query(ends[:, :2]), marks.query(ends[:, 2:])
    h0, h1 = d0 <= reach[i0], d1 <= reach[i1]
    # Line ends that no mark and no other line end touches, and of those the ones at a text (within one letter height)
    at = np.vstack((ends[:, :2], ends[:, 2:]))
    alone = np.array([len(h) == 1 for h in cKDTree(at).query_ball_point(at, 0.05)]).reshape(2, -1).T & ~np.column_stack((h0, h1))
    text_tree, longest = cKDTree(at_text[:, :2]), float(np.hypot(at_text[:, 2], at_text[:, 3]).max())
    at_a_text = np.zeros((len(polylines), 2), dtype=bool)
    for i, e in zip(*np.nonzero(alone)):
        point = ends[i, 2 * e:2 * e + 2]
        near = text_tree.query_ball_point(point, longest + 2.0 * float(np.median(at_text[:, 3])))
        if near:
            gap = _gap_to_boxes(at_text[near], np.repeat(point[None, :], len(near), axis=0))[0]
            at_a_text[i, e] = bool(np.any(gap <= 2.0 * at_text[near, 3]))
    to_text = at_a_text[:, 0] != at_a_text[:, 1]

    of_style = defaultdict(list)
    for i, p in enumerate(polylines):
        of_style["leader" if p.get("leader") else (p["lyr"], p.get("color"))].append(i)
    leaders = set()
    for style, ids in of_style.items():
        if style == "leader" or (len(ids) >= 3 and np.count_nonzero(to_text[ids]) >= 0.6 * len(ids)):
            leaders.update(ids)
    if not leaders:
        return polylines, {}

    ties = defaultdict(set)
    if names:
        boxes = np.array(names, dtype=float)
        block = boxes.copy()
        block[:, 3] *= 5.0  # a name often has its level and pressure below it, and the leader ends at that block
        name_tree, most = cKDTree(boxes[:, :2]), float(np.hypot(block[:, 2], block[:, 3]).max())
        for i in leaders:
            if to_text[i] and h0[i] != h1[i]:
                point = ends[i, 2:] if h0[i] else ends[i, :2]
                near = name_tree.query_ball_point(point, most + 2.0 * float(np.median(boxes[:, 3])))
                if near:
                    pts = np.repeat(point[None, :], len(near), axis=0)
                    gap, own = _gap_to_boxes(block[near], pts)[0], _gap_to_boxes(boxes[near], pts)[0]
                    best = min(range(len(near)), key=lambda j: (gap[j] > 1e-6, gap[j], own[j]))
                    if gap[best] <= 2.0 * boxes[near[best], 3]:
                        ties[near[best]].add(int(i0[i] if h0[i] else i1[i]))
    taken = Counter(n for t in ties.values() for n in t)
    return ([p for i, p in enumerate(polylines) if i not in leaders],
            {l: next(iter(t)) for l, t in ties.items() if len(t) == 1 and taken[next(iter(t))] == 1})


def match_junction_labels(nodes_xy, labels, pairs, pipes, stats=None, ties=None):
    """
    Which label names which junction. Distance alone swaps two labels as soon as one is pushed aside, so three things
    count, each weighed by what this drawing itself shows:
      1. the gap between the junction and the edge of the text (not its middle: long texts reach far),
      2. a pipe running between the two (rare for the right junction, common for the one next to it),
      3. junctions numbered one after the other along the pipes, as far as this drawing does that.
    `labels` = [(text, text_box)], `pairs` = [(node, label)] allowed, `pipes` = [(u, v, points)].
    Returns ([(node, label)], [(label, node, other label or None, other node)]); the second list names the places
    where another reading is nearly as good. `stats`, a dict, gets "swapped": how many of the labels not named there are
    likely to be wrong all the same (each a little unlikely, but there can be many of them), and "least_sure", one of them.
    `ties` = {label: node} where a leader line of the drawing leaves no doubt.
    """
    ties = ties or {}
    held = set(ties.values())
    pairs = sorted({(n, l) for n, l in pairs if l not in ties and n not in held} | {(n, l) for l, n in ties.items()})
    if not pairs:
        return [], []
    ni, li = np.array(pairs).T
    xy = np.array(nodes_xy, dtype=float)
    boxes = np.array([b for _, b in labels], dtype=float)
    gap, near = _gap_to_boxes(boxes[li], xy[ni])
    behind = _pipe_between(near, xy[ni], ni, pipes)
    tied = np.array([l in ties for l in li.tolist()])
    gap[tied], behind[tied] = 0.0, False
    index = {p: k for k, p in enumerate(pairs)}
    text_h = 2.0 * float(np.median(boxes[:, 3]))

    def solve(cost):
        cost = cost - min(0.0, float(cost.min()))
        got = sparse_bipartite_match(len(xy), len(labels), list(zip(ni.tolist(), li.tolist(), cost.tolist())))
        return {l: n for n, l, _ in got}

    of_label = defaultdict(list)
    for k in np.argsort(gap, kind="stable").tolist():
        of_label[int(li[k])].append(k)

    def next_best(place):
        """For every placed label the closest other junction: what a wrong reading looks like in this drawing."""
        return [next((k for k in of_label[l] if ni[k] != n), None) for l, n in place.items()]

    # Weights 1 and 2, from a first reading by distance. The added counts keep a small drawing near usual values.
    place = solve(gap)
    for _ in range(2):
        right = np.array([index[(n, l)] for l, n in place.items() if l not in ties], dtype=int)
        if not len(right):
            cost = gap / max(0.1 * text_h, 1e-9)
            break
        wrong = np.array([k for k in next_best(place) if k is not None], dtype=int)
        spread = max(float(np.percentile(gap[right], 90)) / math.log(10.0), 0.1 * text_h, 1e-9)
        p_right = (behind[right].sum() + 1.0) / (len(right) + 20.0)
        p_wrong = (behind[wrong].sum() + 5.0) / (len(wrong) + 20.0)
        cost = gap / spread + behind * max(0.0, _log_odds(p_wrong, p_right))
        place = solve(cost)

    # Weight 3: how often a pipe joins consecutive numbers, against how often it would with a label moved one junction on
    number = []
    for text, _ in labels:
        m = re.match(r"^(.*?)(\d+)$", text)
        number.append((m.group(1).upper(), int(m.group(2))) if m else None)

    def follows(a, b):
        a, b = (number[x] if x is not None else None for x in (a, b))
        return a is not None and b is not None and a[0] == b[0] and abs(a[1] - b[1]) == 1

    around = defaultdict(set)
    for u, v, _ in pipes:
        if u != v:
            around[u].add(v)
            around[v].add(u)
    name = {n: l for l, n in place.items()}
    runs = [follows(name[u], name[v]) for u in around for v in around[u] if u < v and u in name and v in name]
    chance = [follows(name[a], name[b]) for via in around.values() for a in via for b in via if a < b and a in name and b in name]
    for (l, n), k in zip(place.items(), next_best(place)):
        if k is not None:
            chance += [follows(l, name[o]) for o in around[int(ni[k])] if o in name and o != n]
    run_gain = 0.0
    if runs and chance:
        both = (sum(runs) + sum(chance) + 1.0) / (len(runs) + len(chance) + 2.0)
        run_gain = max(0.0, _log_odds((sum(runs) + 20.0 * both) / (len(runs) + 20.0), (sum(chance) + 20.0 * both) / (len(chance) + 20.0)))

    # Trade places as long as that explains the drawing better
    cost, node_of = cost.tolist(), ni.tolist()

    def dearer(l, n):
        """How much worse label `l` fits junction `n` than its present one; None when it is too far away."""
        k = index.get((n, l))
        return None if k is None else cost[k] - cost[index[(place[l], l)]]

    def change(moves):
        """How much worse the drawing is explained after `moves` = {label: its new junction}."""
        d = sum(dearer(l, n) for l, n in moves.items())
        if run_gain:
            after = {place[l]: None for l in moves}
            after.update((n, l) for l, n in moves.items())
            for n, l in after.items():
                for o in around[n]:
                    if o not in after or o > n:
                        d += run_gain * (follows(name.get(n), name.get(o)) - follows(l, after[o] if o in after else name.get(o)))
        return d

    def trades(l):
        """Every way to give `l` another junction: a free one, a swap with its label, or a ring of three."""
        n, most = place[l], DOUBT + 4.0 * run_gain
        for k in of_label[l]:
            n2 = node_of[k]
            if n2 == n:
                continue
            l2 = name.get(n2)
            if l2 is None:
                yield {l: n2}
                continue
            if (n, l2) in index:
                yield {l: n2, l2: n}
            first = dearer(l, n2)
            for k2 in of_label[l2] if first <= most else ():
                n3 = node_of[k2]
                if n3 in (n, n2) or first + dearer(l2, n3) > most:
                    continue
                l3 = name.get(n3)
                if l3 is None:
                    yield {l: n2, l2: n3}
                elif (n, l3) in index:
                    yield {l: n2, l2: n3, l3: n}

    queue = sorted(place)
    for _ in range(20):
        moved = set()
        for l in queue:
            d, _, moves = min(((change(t), i, t) for i, t in enumerate(trades(l))), default=(0.0, 0, None))
            if d < -1e-6:
                left = {place[x] for x in moves}
                for n in left:
                    del name[n]
                for x, n in moves.items():
                    place[x], name[n] = n, x
                moved |= left.union(moves.values())
        if not moved:
            break
        touched = moved.union(*(around[n] for n in moved))
        queue = sorted({l for l, n in zip(li.tolist(), node_of) if n in touched and l in place})

    close, second = [], {}
    for l in place:
        for t in trades(l):
            d = change(t)
            second[l] = min(d, second.get(l, d))
            if d < DOUBT_CROWDED:
                close.append((d, l, t[l]))
    # Every place that is really close, and the next few until less than one wrong name is likely to remain unsaid
    doubtful, told, further = [], set(), 20
    chance = {l: 1.0 / (1.0 + math.exp(min(d, 50.0))) for l, d in second.items()}
    unsaid = sum(chance.values())
    for d, l, n2 in sorted(close):
        if d >= DOUBT and (unsaid < 1.0 or not further):
            break
        l2 = name.get(n2)
        if l not in told and l2 not in told:
            unsaid -= chance[l] + chance.get(l2, 0.0)
            further -= d >= DOUBT
            told.update(x for x in (l, l2) if x is not None)
            doubtful.append((l, place[l], l2, n2))
    if stats is not None:
        rest = {l: d for l, d in second.items() if l not in told}
        stats["swapped"] = max(0.0, unsaid)
        stats["least_sure"] = min(rest, key=rest.get, default=None)
    return [(n, l) for l, n in sorted(place.items())], doubtful

def build_polyline_sample_tree(edges, step=10.0, pts_key="pts"):
    """Build a KD-tree over uniformly sampled points along every multi-vertex polyline."""
    pts_all = []
    owner = []
    for ei, e in enumerate(edges):
        pts = e[pts_key]
        for k in range(len(pts) - 1):
            ax, ay = pts[k]
            bx, by = pts[k + 1]
            seg_len = math.hypot(bx - ax, by - ay)
            if not math.isfinite(seg_len):
                continue
            n_st = min(2000, max(1, int(seg_len / max(step, 1e-3))))
            for s_i in range(n_st + 1):
                f = s_i / n_st
                pts_all.append((ax + f * (bx - ax), ay + f * (by - ay)))
                owner.append(ei)
    if not pts_all:
        return None, []
    return cKDTree(np.array(pts_all)), owner


def compute_components(nodes, edges):
    """
    Partition graph into 1-indexed connected components sorted descending by link count.
    Assigns `component` (1..K) and `degree` onto nodes & edges.
    """
    n_nodes = len(nodes)
    adj = defaultdict(list)
    for ei, e in enumerate(edges):
        u, v = e["u"], e["v"]
        adj[u].append((v, ei))
        adj[v].append((u, ei))

    for i, nd in enumerate(nodes):
        nd["degree"] = len(adj[i])

    vis = set()
    raw_comps = []
    for i in range(n_nodes):
        if i in vis:
            continue
        q = [i]
        vis.add(i)
        c_nodes = []
        c_edges = set()
        while q:
            cur = q.pop()
            c_nodes.append(cur)
            for nb, ei in adj[cur]:
                c_edges.add(ei)
                if nb not in vis:
                    vis.add(nb)
                    q.append(nb)
        raw_comps.append((len(c_edges), len(c_nodes), c_nodes, list(c_edges)))

    raw_comps.sort(key=lambda x: (-x[0], -x[1]))
    comp_summaries = []
    for c_idx, (_, _, c_nodes, c_edges) in enumerate(raw_comps, start=1):
        tot_len_m = 0.0
        has_src = False
        for ni in c_nodes:
            nodes[ni]["component"] = c_idx
            if nodes[ni]["type"] in ("tank", "reservoir", "outfall", "pump"):
                has_src = True
        for ei in c_edges:
            edges[ei]["component"] = c_idx
            tot_len_m += edges[ei].get("length_m", 0.0)
        comp_summaries.append({
            "index": c_idx,
            "nodeCount": len(c_nodes),
            "linkCount": len(c_edges),
            "lengthM": round(tot_len_m, 2),
            "hasSource": has_src,
            "isTree": len(c_nodes) == len(c_edges) + 1,
        })
    return comp_summaries
