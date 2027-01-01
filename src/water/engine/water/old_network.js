/**
 * WaterLite — an OLD network (an old map, an EPANET file or another project) against the design of the open one.
 * Junctions of the two seldom agree, so pipes are compared by where they lie: every piece of a pipe of the design looks for the
 * old pipe beside it that runs the same way. Told is which size lay there, whether it can carry what the design needs
 * (Hazen-Williams: C x D^2.63), and the size to lay in its place or beside it. The open network itself is not changed.
 *
 * Kept with the project: network.oldNetwork { name, c, tolM, how } and network.oldPipes [{ id, label, diameter | null, material, lengthM, from, to, points }]
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.OldNetwork = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const need = (name, file) => (root.WL && root.WL[name]) || (typeof require === 'function' ? require(file) : null);
  const Geo = () => need('Geo', '../../core/geo.js'), Cmp = () => need('Compare', '../../io/compare.js');
  const Solver = () => root.WaterLiteSolver || require('./hydraulics.js'), Design = () => need('WaterDesign', './design.js');

  const DEFAULT_C = 100, DEFAULT_TOL_M = 8, PLASTIC_C = 145, LINED_C = 140; // as the design takes them
  const MAX_TURN = 30 * Math.PI / 180; // an old pipe that crosses is not the one that lies there
  const PAST_END_M = 1.5;
  const ENOUGH = 0.97; // within 3 % of the capacity counts as enough, and the reports say so; what is laid beside an old pipe has to make up all that is missing
  const SHARE = 0.2; // less than this of a pipe is no more than the corner of another
  const keyOf = (v) => String(v == null ? '' : v).toUpperCase().replace(/[\s_]+/g, '');
  const median = (list) => { const s = list.slice().sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
  const lengthOf = (pts) => pts.reduce((t, p, i) => (i ? t + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0), 0);

  /** The line of a pipe on the canvas, from its first node to its last. */
  function lineOf(l, byId) {
    const a = byId.get(l.from), b = byId.get(l.to);
    if (!a || !b) return null;
    return Array.isArray(l.vertices) && l.vertices.length >= 2 ? l.vertices : [a, b];
  }

  /** Metres in one unit of the canvas: of the drawing, of the map, or from the written lengths; null when nothing tells. */
  function metresPerUnit(net) {
    if (!(net.settings && net.settings.scaleUnknown)) {
      const f = Geo().drawingFrame(net.nodes);
      if (f) return f.k;
      if (Geo().placeKnown(net.georef)) return Geo().geoOf(net).metersPerCanvasPx;
    }
    const byId = new Map(net.nodes.map((n) => [n.id, n])), ratios = [];
    (net.links || []).forEach((l) => { const line = lineOf(l, byId), d = line ? lengthOf(line) : 0; if (d > 0 && l.length > 0 && (!l.type || l.type === 'pipe')) ratios.push(l.length / d); });
    return ratios.length ? median(ratios) : null;
  }

  /** The pipes of an old network as lines with their size. A size the file does not give stays unknown. */
  function pipesOf(old) {
    const byId = new Map(old.nodes.map((n) => [n.id, n])), name = (id) => { const n = byId.get(id); return String(n.label || n.id); };
    const out = [];
    (old.links || []).forEach((l) => {
      const line = (!l.type || l.type === 'pipe') && lineOf(l, byId);
      if (!line || !(lengthOf(line) > 0)) return;
      const known = Number(l.diameter) > 0 && l.diaSource !== 'default', guessed = l.materialGuessed === true;
      const p = { id: `OLD-${out.length + 1}`, label: String(l.label || l.id), from: name(l.from), to: name(l.to), diameter: known ? Number((guessed && l.innerDia) || l.diameter) : null, material: known && !guessed ? String(l.material || '') : '',
        lengthM: old.settings && old.settings.scaleUnknown ? null : Number(l.length) || null, points: line.map((v) => ({ x: v.x, y: v.y })) };
      if (known && !guessed) ['pressureClass', 'innerDia', 'innerDiaOf'].forEach((k) => { if (l[k] !== undefined) p[k] = l[k]; });
      // points run from the first node to the last
      const a = byId.get(l.from), far = (v) => Math.hypot(v.x - a.x, v.y - a.y);
      if (far(p.points[0]) > far(p.points[p.points.length - 1])) p.points.reverse();
      out.push(p);
    });
    return out;
  }

  // A unit of the canvas may be some metres: two digits would move a pipe over the limit of the distance
  const fine = (v) => Number(v.toFixed(5));
  const putPoint = (put, p) => ({ x: fine(put.c * p.x - put.s * p.y + put.dx), y: fine(put.s * p.x + put.c * p.y + put.dy) });

  /** The ends of pipes by name; a name that stands at two places tells nothing. */
  function junctionsOf(pipes) {
    const seen = new Map();
    pipes.forEach((p) => [[p.from, p.points[0]], [p.to, p.points[p.points.length - 1]]].forEach(([name, at]) => {
      const k = keyOf(name), was = seen.get(k);
      if (!k) return;
      if (was === undefined) seen.set(k, { name, x: at.x, y: at.y });
      else if (was && Math.hypot(was.x - at.x, was.y - at.y) > 1) seen.set(k, null);
    }));
    seen.forEach((v, k) => { if (!v) seen.delete(k); });
    return seen;
  }
  const labelled = (net) => {
    const seen = new Map();
    net.nodes.forEach((n) => { const k = keyOf(n.label || n.id); if (k) seen.set(k, seen.has(k) ? null : n); });
    seen.forEach((v, k) => { if (!v) seen.delete(k); });
    return seen;
  };

  /** Lines cut into short straight bits, found again by place. near(x, y, angle) gives the closest that runs the same way. */
  function bitsIndex(lines, k, tolM) {
    const grid = new Map(), bits = [], at = (v) => Math.floor(v / tolM);
    lines.forEach(({ of, points }) => {
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i], x0 = a.x * k, y0 = a.y * k, dx = (b.x - a.x) * k, dy = (b.y - a.y) * k, L = Math.hypot(dx, dy);
        if (!(L > 0)) continue;
        const bit = { of, x0, y0, dx, dy, LL: L * L, ang: Math.atan2(dy, dx) }, n = Math.max(1, Math.ceil(L / (tolM / 2))), put = new Set();
        bits.push(bit);
        for (let j = 0; j <= n; j++) {
          const key = `${at(x0 + dx * j / n)},${at(y0 + dy * j / n)}`;
          if (put.has(key)) continue;
          put.add(key);
          if (grid.has(key)) grid.get(key).push(bit); else grid.set(key, [bit]);
        }
      }
    });
    return (x, y, ang) => {
      let best = null, least = tolM, foot = 0;
      const cx = at(x), cy = at(y);
      for (let i = cx - 1; i <= cx + 1; i++) {
        for (let j = cy - 1; j <= cy + 1; j++) {
          (grid.get(`${i},${j}`) || []).forEach((b) => {
            const turn = Math.abs(Math.atan(Math.tan(b.ang - ang)));
            if (turn > MAX_TURN) return;
            const run = ((x - b.x0) * b.dx + (y - b.y0) * b.dy) / b.LL, t = Math.max(0, Math.min(1, run)), d = Math.hypot(b.x0 + t * b.dx - x, b.y0 + t * b.dy - y);
            if (Math.abs(run - t) * Math.sqrt(b.LL) > PAST_END_M) return; // it ends before this place
            if (d <= least && (!best || d < least)) { best = b; least = d; foot = t; }
          });
        }
      }
      return best ? { of: best.of, d: least, x: best.x0 + foot * best.dx, y: best.y0 + foot * best.dy } : null;
    };
  }

  /** The bits of a line with what lies beside each: Map(other | null -> { m, d }), in metres of the canvas. self, nearSelf: the pipe and the lines of its own network. */
  function beside(points, k, tolM, near, self, nearSelf) {
    const out = new Map();
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      const ax = points[i - 1].x * k, ay = points[i - 1].y * k, dx = points[i].x * k - ax, dy = points[i].y * k - ay, L = Math.hypot(dx, dy);
      if (!(L > 0)) continue;
      const n = Math.max(4, Math.ceil(L / (tolM / 2))), ang = Math.atan2(dy, dx), step = L / n;
      total += L;
      for (let j = 0; j < n; j++) {
        const f = (j + 0.5) / n, x = ax + dx * f, y = ay + dy * f;
        let h = near(x, y, ang);
        // Two pipes of the design in one street and one old pipe: it is that of the nearer one, and is not counted twice
        if (h && self) { const rival = nearSelf(h.x, h.y, ang); if (rival && rival.of !== self && rival.d < h.d - 0.05) h = null; }
        const key = h ? h.of : null, e = out.get(key) || { m: 0, d: 0 };
        e.m += step; e.d += (h ? h.d : 0) * step;
        out.set(key, e);
      }
    }
    return { by: out, total };
  }

  const ownPipes = (net) => {
    const byId = new Map(net.nodes.map((n) => [n.id, n]));
    return (net.links || []).filter((l) => !l.type || l.type === 'pipe').map((l) => ({ of: l, points: lineOf(l, byId) })).filter((x) => x.points && lengthOf(x.points) > 0);
  };

  /** How much of the smaller of the two networks lies beside the other. */
  function overlap(net, pipes, k, tolM) {
    const mine = ownPipes(net), olds = pipes.map((p) => ({ of: p, points: p.points }));
    const share = (list, other) => {
      const near = bitsIndex(other, k, tolM);
      let all = 0, hit = 0;
      list.forEach((x) => { const r = beside(x.points, k, tolM, near); all += r.total; hit += r.total - (r.by.has(null) ? r.by.get(null).m : 0); });
      return all ? hit / all : 0;
    };
    return Math.max(share(olds, mine), share(mine, olds));
  }

  /**
   * Where the old network lies on the canvas of the open one: by the coordinates both have, or by the names of junctions.
   * Returns { ok, pipes, how: 'map' | 'drawing' | 'names', share } or { ok: false, reason: 'size' | 'scale' | 'place' | 'apart' }.
   */
  function place(net, old) {
    const pipes = pipesOf(old), k = metresPerUnit(net);
    if (!pipes.length || !ownPipes(net).length) return { ok: false, reason: 'size', pipes };
    if (!(k > 0)) return { ok: false, reason: 'scale', pipes };
    const tries = [], laid = (f) => pipes.map((p) => Object.assign({}, p, { points: p.points.map(f) }));
    const both = (f) => Boolean(f(net) && f(old));
    if (both((n) => Geo().placeKnown(n.georef))) {
      const ga = Geo().geoOf(net), gb = Geo().geoOf(old);
      tries.push({ how: 'map', least: 0.02, pipes: laid((p) => { const w = Geo().canvasToGeo(p.x, p.y, gb), c = Geo().geoToCanvas(w.lat, w.lng, ga); return { x: fine(c.x), y: fine(c.y) }; }) });
    }
    const fa = Geo().drawingFrame(net.nodes), fb = Geo().drawingFrame(old.nodes);
    if (fa && fb) { const put = { c: fb.k / fa.k, s: 0, dx: (fb.x0 - fa.x0) / fa.k, dy: (fa.y0 - fb.y0) / fa.k }; tries.push({ how: 'drawing', least: 0.2, pipes: laid((p) => putPoint(put, p)) }); }
    const mine = labelled(net), pairs = [];
    junctionsOf(pipes).forEach((p, key) => { if (mine.has(key)) pairs.push({ a: mine.get(key), b: p }); });
    const byName = Cmp().findPlacement(pairs, 2 * DEFAULT_TOL_M / k);
    // Every network has a J-1: a few names that fit say nothing
    if (byName && byName.pairs.length >= Math.max(5, 0.3 * pairs.length)) tries.push({ how: 'names', least: 0.4, pipes: laid((p) => putPoint(byName.put, p)) });
    tries.forEach((t) => { t.share = overlap(net, t.pipes, k, DEFAULT_TOL_M); });
    const good = tries.filter((t) => t.share >= t.least).sort((a, b) => b.share - a.share)[0];
    return good ? { ok: true, pipes: good.pipes, how: good.how, share: good.share } : { ok: false, reason: tries.length ? 'apart' : 'place', pipes };
  }

  /**
   * The old pipes laid by junctions the user names: pairs [[old name, name in the project], …], two or more.
   * Returns { ok, pipes, how: 'pairs', share, offM } or { ok: false, reason: 'few' | 'name' | 'same', name, side }.
   */
  function placeByPairs(net, pipes, pairs) {
    const mine = labelled(net), theirs = junctionsOf(pipes), use = [], k = metresPerUnit(net);
    for (const [o, n] of pairs.filter((p) => String(p[0] || '').trim() || String(p[1] || '').trim())) {
      const b = theirs.get(keyOf(o)), a = mine.get(keyOf(n));
      if (!b) return { ok: false, reason: 'name', side: 'old', name: o };
      if (!a) return { ok: false, reason: 'name', side: 'new', name: n };
      use.push({ a, b });
    }
    if (use.length < 2) return { ok: false, reason: 'few' };
    const put = Cmp().leastSquares(use);
    if (!put || !(Math.hypot(put.c, put.s) > 1e-9)) return { ok: false, reason: 'same' };
    const out = pipes.map((p) => Object.assign({}, p, { points: p.points.map((v) => putPoint(put, v)) }));
    const offM = Math.max(...use.map((u) => { const w = putPoint(put, u.b); return Math.hypot(w.x - u.a.x, w.y - u.a.y); })) * k;
    return { ok: true, pipes: out, how: 'pairs', share: overlap(net, out, k, DEFAULT_TOL_M), offM: Number(offM.toFixed(1)) };
  }

  /** Put into the open network, where it is saved with the project. */
  function keep(net, placed, name) {
    const was = net.oldNetwork || {};
    net.oldPipes = placed.pipes;
    net.oldNetwork = { name: String(name || was.name || ''), c: cOf(net), tolM: tolOf(net), how: placed.how };
  }
  function remove(net) { delete net.oldPipes; delete net.oldNetwork; }
  const cOf = (net) => { const c = Number(net.oldNetwork && net.oldNetwork.c); return c >= 40 && c <= 150 ? c : DEFAULT_C; };
  const tolOf = (net) => { const t = Number(net.oldNetwork && net.oldNetwork.tolM); return t >= 1 && t <= 50 ? t : DEFAULT_TOL_M; };

  // --- What a pipe can carry -----------------------------------------------------------------------------------------

  const isPlastic = (p) => /HDPE|MDPE|\bPE\b|PVC|\bPE\s*-?\s*(80|100)/i.test(String(p.material || ''));
  const carry = (c, mm) => c * Math.pow(mm, 2.63);
  const isLined = (p) => /\bDI\b|DUCTILE/i.test(String(p.material || ''));
  /** Plastic and lined ductile iron do not rust: their C stays. That of the user is for the others, and a pipe of unknown material counts as iron. */
  function oldCapacity(p, c) {
    if (!(p.diameter > 0)) return null;
    return carry(isPlastic(p) ? PLASTIC_C : isLined(p) ? LINED_C : c, Solver().effectivePipeInnerDiaMm(p.material ? p : Object.assign({}, p, { material: 'CI' })));
  }
  const newCapacity = (l) => carry(Number(l.roughness) > 0 ? Number(l.roughness) : 140, Solver().effectivePipeInnerDiaMm(l));

  /** The smallest size that carries `k`, of those the design may use; null when none does. */
  function sizeFor(k, criteria) {
    const cr = criteria || {}, split = Number(cr.maxHdpeMm) > 0 ? Number(cr.maxHdpeMm) : 160;
    for (const d of Design().pipeCatalog(cr)) {
      const m = Design().pipeMaterialForDia(d, split);
      if (newCapacity({ diameter: d, material: m.material, roughness: m.roughness }) >= k * (1 - 1e-9)) return { diameter: d, material: m.material };
    }
    return null;
  }

  const sizeName = (p) => (p.diameter > 0 ? `${p.diameter}${p.material ? ` ${p.material}` : ''}` : '?');

  /**
   * Every pipe of the open network against the old ones. rows: [{ link, label, from, to, lengthM, diameter, material,
   * old: [{ pipe, m, state }], keepM, smallM, unknownM, newM, verdict, carries, parallel, offM }], verdict: 'keep' (the old pipe is enough all along),
   * 'small' (some of it is too small), 'part' (old pipe enough, but not all along), 'unknown' (its size is not given) or 'new'.
   * carries: what the weakest old pipe there can carry, as a share of what is needed.
   * unused: old pipes, or parts of them, beside which the design has none. Nothing is changed.
   */
  function compare(net, criteria) {
    const olds = (net.oldPipes || []).filter((p) => p && Array.isArray(p.points) && p.points.length >= 2), k = metresPerUnit(net);
    if (!olds.length || !(k > 0)) return null;
    const c = cOf(net), tolM = tolOf(net), names = new Map(net.nodes.map((n) => [n.id, String(n.label || n.id)]));
    const mine = ownPipes(net), nearOld = bitsIndex(olds.map((p) => ({ of: p, points: p.points })), k, tolM), nearNew = bitsIndex(mine, k, tolM);
    const sum = { keep: 0, small: 0, unknown: 0, new: 0, unused: 0, total: 0, old: 0 }, count = { keep: 0, small: 0, part: 0, unknown: 0, new: 0 };
    const rows = mine.map(({ of: l, points }) => {
      const r = beside(points, k, tolM, nearOld, l, nearNew), len = Number(l.length) > 0 ? Number(l.length) : r.total, f = len / r.total, want = newCapacity(l);
      const row = { link: l, label: String(l.label || l.id), from: names.get(l.from), to: names.get(l.to), lengthM: len, diameter: Number(l.diameter), material: l.material || '', old: [], keepM: 0, smallM: 0, unknownM: 0, newM: 0, carries: null, parallel: null, offM: null };
      let off = 0, offOf = 0, least = Infinity;
      r.by.forEach((e, p) => {
        // A corner where another street's pipe starts is not a pipe that lies here
        if (!p || e.m < Math.min(SHARE * r.total, tolM)) { row.newM += e.m * f; return; }
        const can = oldCapacity(p, c), state = can === null ? 'unknown' : can >= want * ENOUGH ? 'keep' : 'small';
        row[`${state}M`] += e.m * f;
        row.old.push({ pipe: p, m: e.m * f, state });
        if (state === 'small') least = Math.min(least, can);
        if (can !== null) row.carries = Math.min(row.carries === null ? Infinity : row.carries, can / want);
        off += e.d; offOf += e.m;
      });
      row.old.sort((a, b) => b.m - a.m);
      if (offOf) row.offM = off / offOf;
      const has = (m) => m > SHARE * len;
      row.verdict = has(row.smallM) ? 'small' : has(row.unknownM) ? 'unknown' : !has(row.keepM) ? 'new' : has(row.newM) ? 'part' : 'keep';
      if (row.verdict === 'small') row.parallel = sizeFor(want - least, criteria);
      count[row.verdict]++;
      ['keep', 'small', 'unknown', 'new'].forEach((s) => { sum[s] += row[`${s}M`]; });
      sum.total += len;
      return row;
    });
    const unused = [];
    olds.forEach((p) => {
      const r = beside(p.points, k, tolM, nearNew), len = p.lengthM > 0 ? p.lengthM : r.total, free = (r.by.has(null) ? r.by.get(null).m : 0) * len / r.total;
      sum.old += len;
      if (free > Math.max(0.1 * len, 1)) { unused.push({ pipe: p, m: free, lengthM: len }); sum.unused += free; }
    });
    const byId = new Map(rows.map((r) => [r.link.id, r]));
    return { rows, unused, sum, count, c, tolM, byId, covered: sum.total ? 1 - sum.new / sum.total : 0 };
  }

  /** What to buy for the lengths without an old pipe that is enough: [[size, material, metres new, metres in place of a smaller one]] */
  function toLay(res) {
    const by = new Map();
    res.rows.forEach((r) => {
      const key = `${r.diameter}|${r.material}`, e = by.get(key) || [r.diameter, r.material, 0, 0];
      e[2] += r.newM; e[3] += r.smallM;
      by.set(key, e);
    });
    return [...by.values()].filter((e) => e[2] + e[3] >= 0.5).sort((a, b) => a[0] - b[0] || String(a[1]).localeCompare(b[1]));
  }
  /** What becomes of every old size: [[size, metres enough, metres too small]], beside the pipes of the design */
  function bySize(res) {
    const by = new Map();
    res.rows.forEach((r) => r.old.forEach((o) => {
      const key = sizeName(o.pipe), e = by.get(key) || [key, 0, 0, o.pipe.diameter || 0];
      if (o.state === 'keep') e[1] += o.m; else if (o.state === 'small') e[2] += o.m;
      by.set(key, e);
    }));
    return [...by.values()].sort((a, b) => a[3] - b[3]).map((e) => e.slice(0, 3));
  }

  /** The old sizes beside a pipe, longest first: "100 CI (120 m), 150 DI (40 m)" */
  function oldText(row) {
    const by = new Map();
    row.old.forEach((o) => { const key = sizeName(o.pipe); by.set(key, (by.get(key) || 0) + o.m); });
    return [...by].sort((a, b) => b[1] - a[1]).map(([s, m]) => (by.size > 1 || m < (1 - SHARE) * row.lengthM ? `${s} (${Math.round(m)} m)` : s)).join(', ');
  }

  const WORDS = { keep: 'Old pipe is enough', small: 'Old pipe is too small', part: 'Old pipe is enough, but not all along', unknown: 'Size of the old pipe is not given', new: 'No old pipe here' };
  const sizeText = (s) => (s ? `${s.diameter} ${s.material}` : '');
  function buildXlsx(net, res, name) {
    const r1 = (v) => Number(v.toFixed(1)), o = net.oldNetwork || {}, head = (cells) => ({ style: 2, cells }), blank = { cells: [''] };
    const total = (label, m) => ({ cells: [label, r1(m), res.sum.total ? r1(100 * m / res.sum.total) : 0] });
    const summary = [
      { style: 1, cells: ['Old network against the new design'] },
      { cells: ['Project', String(name || '')] }, { cells: ['Old network', o.name || ''] },
      { cells: ['C of old CI, GI, MS, AC pipes and those of unknown material', res.c] }, { cells: ['C of old plastic / DI pipes', `${PLASTIC_C} / ${LINED_C}`] }, { cells: ['Old pipe looked for within (m)', res.tolM] }, blank,
      head(['Pipes of the design', 'Length (m)', '%']),
      total('Old pipe is enough', res.sum.keep), total('Old pipe is too small', res.sum.small), total('Size of the old pipe is not given', res.sum.unknown), total('No old pipe', res.sum.new), total('Total', res.sum.total), blank,
      head(['Old pipes', 'Length (m)']), { cells: ['All', r1(res.sum.old)] }, { cells: ['Without a pipe of the design beside them', r1(res.sum.unused)] }, blank,
      head(['Old size (mm)', 'Enough (m)', 'Too small (m)'])
    ].concat(bySize(res).map((e) => ({ cells: [e[0], r1(e[1]), r1(e[2])] })), [blank, head(['To lay: size (mm)', 'Material', 'Where there is none (m)', 'In place of a smaller one (m)'])],
      toLay(res).map((e) => ({ cells: [e[0], e[1], r1(e[2]), r1(e[3])] })),
      [blank, { cells: [`Enough: the old pipe carries at least ${ENOUGH * 100} % of what the pipe of the design does, at the same loss of head (Hazen-Williams, C x D^2.63, inside diameters). The sheet "Pipes" gives the share of each.`] },
        { cells: ['"Beside": a pipe of this size laid next to the old one, if the old one stays in use. Both together carry all that is needed.'] },
        { cells: ['Age, leaks, pressure class and depth of the old pipes are not known here. Examine them before they are kept.'] }]);
    const pipes = [head(['Pipe', 'From', 'To', 'Length (m)', 'Old pipe (mm)', 'Old pipe No.', 'Needed now (mm)', 'Material', 'Result', 'Enough (m)', 'Too small (m)', 'Size not given (m)', 'No old pipe (m)', 'Or beside the old one (mm)', 'Distance between them (m)', 'Old pipe carries (% of the need)'])]
      .concat(res.rows.map((r) => ({ style: r.verdict === 'small' ? 4 : 0, cells: [r.label, r.from, r.to, r1(r.lengthM), oldText(r), [...new Set(r.old.map((x) => x.pipe.label))].join(', '), r.diameter, r.material, WORDS[r.verdict],
        r1(r.keepM), r1(r.smallM), r1(r.unknownM), r1(r.newM), sizeText(r.parallel), r.offM === null ? '' : r1(r.offM), r.carries === null ? '' : r1(100 * r.carries)] })));
    const gone = [head(['Old pipe No.', 'From', 'To', 'Size (mm)', 'Length (m)', 'Without a new pipe beside it (m)'])]
      .concat(res.unused.map((u) => ({ cells: [u.pipe.label, u.pipe.from, u.pipe.to, sizeName(u.pipe), r1(u.lengthM), r1(u.m)] })));
    return need('Xlsx', '../../io/xlsx_builder.js').buildWorkbook([
      { name: 'Summary', colWidths: [44, 16, 24, 28], rows: summary },
      { name: 'Pipes', colWidths: [12, 12, 12, 11, 30, 20, 16, 12, 36, 12, 13, 17, 15, 25, 25, 30], rows: pipes },
      { name: 'Old pipes not followed', colWidths: [14, 14, 14, 18, 12, 32], rows: gone }]);
  }

  // The map asks at every frame: worked out again only after something has changed
  let kept = null;
  function forMap(store) {
    const net = store.network;
    if (!net || !Array.isArray(net.oldPipes) || !net.oldPipes.length) return null;
    const now = [net, net.oldPipes, store.networkVersion, store.results, net.nodes.length, net.links.length, cOf(net), tolOf(net)];
    if (!kept || now.some((v, i) => v !== kept.key[i])) kept = { key: now, res: compare(net, store.waterCriteria) };
    return kept.res;
  }

  return { place, placeByPairs, keep, remove, compare, toLay, bySize, oldText, sizeName, buildXlsx, forMap, metresPerUnit, pipesOf, ENOUGH, DEFAULT_C, DEFAULT_TOL_M };
});
