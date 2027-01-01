/**
 * WaterLite: a pipe network solved the way it is solved by hand (Hardy Cross, 1936), step by step, for one supply.
 * It takes from the app only what is given (levels, sizes, demands, whether a valve is open) and has its own formulas,
 * so that the comparison with the results of the app at the end is a check of both.
 * Flows here are in L/s, heads and losses in m.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.HandSolution = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const Solver = typeof require === 'function' ? require('./hydraulics.js') : root.WaterLiteSolver;
  const G = 9.80665, NU = 1.004e-6, N = 1.852;
  const num = (v, or = 0) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : or);

  const settingOf = (l) => (l.valveType === 'FCV' ? Number(l.setting) || 20 : Number(l.setting ?? 25)); // L/s, or m of pressure; the app takes the same where none is given

  /** Friction factor of Darcy-Weisbach (Q in L/s, D in m, roughness in mm): laminar, Swamee-Jain, and a straight line between them. */
  function frictionFactor(q, D, eMm) {
    const Re = Math.max(4 * Math.abs(q) / 1000 / (Math.PI * D * NU), 1), sj = (r) => 0.25 / Math.log10(eMm / 1000 / (3.7 * D) + 5.74 / r ** 0.9) ** 2;
    return Re <= 2000 ? 64 / Re : Re >= 4000 ? sj(Re) : 0.032 + (Re - 2000) / 2000 * (sj(4000) - 0.032);
  }

  /** What a link does to the head, as a hand calculation has it: loss(q) in m and slope(q) = d loss / d q, for q in L/s from its `from` to its `to`. */
  function elementOf(l, o) {
    const e = { id: l.id, label: String(l.label || l.id), from: l.from, to: l.to, type: l.type, link: l };
    const square = (k) => (q) => k * q * Math.abs(q), squareSlope = (k) => (q) => 2 * k * Math.abs(q);
    if (l.type === 'pump') {
      const Hd = Math.max(num(l.designHead, 20), 0.1), Qd = Math.max(num(l.designFlow, 20), 0.01), Hfull = num(l.shutoffHead) > Hd ? num(l.shutoffHead) : 4 / 3 * Hd, a = (Hfull - Hd) / (Qd * Qd), H0 = Hfull * num(l.speed2, 1);
      return Object.assign(e, { H0, a, Qd, loss: (q) => (q >= 0 ? a * q * q - H0 : -H0 + 1e4 * q), slope: (q) => (q >= 0 ? 2 * a * q : 1e4) });
    }
    if (l.type === 'valve') { // open: K = 0.2
      const D = Math.max(num(l.diameter, 150) / 1000, 0.01), r = 8 * 0.2 / (Math.PI ** 2 * G * D ** 4 * 1e6);
      return Object.assign(e, { D, r, n: 2, loss: square(r), slope: squareSlope(r) });
    }
    const L = Math.max(num(l.length, 100), 0.01), Lc = L * o.allowance, D = Math.max(Solver.effectivePipeInnerDiaMm(l) / 1000, 0.005);
    const k = num(l.minorLoss) > 0 ? 8 * num(l.minorLoss) / (Math.PI ** 2 * G * D ** 4 * 1e6) : 0;
    Object.assign(e, { L, Lc, D, nominal: num(l.diameter, 110), k, area: Math.PI * D * D / 4 });
    if (o.formula === 'DW') {
      const eps = Math.max(num(l.roughnessDW, 0.1), 0.0001), r = 8 * Lc / (Math.PI ** 2 * G * D ** 5 * 1e6), f = (q) => frictionFactor(q, D, eps);
      return Object.assign(e, { eps, r, n: 2, f, loss: (q) => (r * f(q) + k) * q * Math.abs(q), slope: (q) => 2 * (r * f(q) + k) * Math.abs(q) });
    }
    const C = Math.max(num(l.roughness, 130), 10), r = 10.67 * Lc / (C ** N * D ** 4.8704 * 1000 ** N);
    return Object.assign(e, { C, r, n: N, loss: (q) => Math.sign(q) * (r * Math.abs(q) ** N + k * q * q), slope: (q) => N * r * Math.abs(q) ** (N - 1) + 2 * k * Math.abs(q) });
  }

  /** The results of the app for the hour the design was made for: demands multiplied by the factor, tanks at their lowest level. */
  function peakHour(network, factor) {
    const depth = (t) => Solver.tankDepths(t).least;
    return Solver.solveNetwork(Object.assign({}, network, { nodes: (network.nodes || []).map((n) => (n.type === 'tank' ? Object.assign({}, n, { initialLevel: depth(n) }) : n.type === 'junction' ? Object.assign({}, n, { demand: num(n.demand) * factor }) : n)) }));
  }

  /** The parts of the network that hang together, each with its tanks: [{ key, name, sources, junctions, links }], the largest first. */
  function supplies(network, results) {
    const LR = (results && results.linkResults) || {}, NR = (results && results.nodeResults) || {}, nodes = network.nodes || [];
    const up = new Map(nodes.map((n) => [n.id, n.id])), top = (id) => { while (up.get(id) !== id) { up.set(id, up.get(up.get(id))); id = up.get(id); } return id; };
    const links = (network.links || []).filter((l) => up.has(l.from) && up.has(l.to) && l.from !== l.to && l.status !== 'closed' && LR[l.id] && LR[l.id].active);
    links.forEach((l) => up.set(top(l.from), top(l.to)));
    const parts = new Map();
    nodes.forEach((n) => { const k = top(n.id), p = parts.get(k) || parts.set(k, { key: String(k), sources: [], junctions: [], links: [] }).get(k); if (n.type === 'tank' || n.type === 'reservoir') p.sources.push(n); else if (NR[n.id] && NR[n.id].connected) p.junctions.push(n); });
    links.forEach((l) => parts.get(top(l.from)).links.push(l));
    return [...parts.values()].filter((p) => p.sources.length && p.junctions.length && p.links.length).sort((a, b) => b.junctions.length - a.junctions.length)
      .map((p) => Object.assign(p, { name: p.sources.map((s) => s.label || s.id).join(' + ') }));
  }

  /**
   * Solves one supply. results: those of the app, for the state of the valves and the level in the tanks; factor: demands are multiplied by it.
   * A valve that holds a pressure (PRV) is a source of known level behind it and a draw-off before it; one that holds a flow (FCV) is a
   * known flow. DATUM joins the sources: with more than one of them, a loop leads from one to the other.
   */
  const DATUM = '\u0000datum';
  function solve(network, part, results, factor, opts = {}) {
    const LR = results.linkResults, NR = results.nodeResults, o = { formula: ((network.settings && network.settings.formula) || network.formula) === 'DW' ? 'DW' : 'HW', allowance: 1 + Math.max(0, num(network.settings && network.settings.minorLossPct)) / 100 };
    const byId = new Map(part.junctions.concat(part.sources).map((n) => [n.id, n])), demand = new Map(part.junctions.map((n) => [n.id, num(n.demand) * factor]));
    const level = new Map(part.sources.map((s) => [s.id, s.type === 'tank' ? num(s.elevation) + num(NR[s.id].tankLevel) : num(s.head ?? s.elevation)]));
    const holding = part.links.filter((l) => l.type === 'valve' && LR[l.id].valveState === 'active'), prv = holding.filter((l) => l.valveType !== 'FCV' && !level.has(l.to)), fcv = holding.filter((l) => l.valveType === 'FCV' && LR[l.id].flowLps >= settingOf(l)); // below its setting it is an open valve
    const behind = new Map(prv.map((l) => [l.to, num(byId.get(l.to).elevation) + settingOf(l)]));
    if (behind.size < prv.length) return { ok: false, reason: 'cut', lost: [] }; // two PRVs into one junction: how they share the flow is not known
    const els = part.links.filter((l) => !prv.includes(l) && !fcv.includes(l)).map((l) => elementOf(l.vfd === true && LR[l.id].speed !== undefined ? Object.assign({}, l, { speed2: LR[l.id].speed ** 2 }) : l, o));
    [...level, ...behind].forEach(([id, H]) => els.push({ id: `${DATUM}${id}`, from: DATUM, to: id, source: id, H, loss: () => -H, slope: () => 0 }));

    // The tree along which the water is first led: from the sources by the way of least resistance (Dijkstra on the constants)
    const at = new Map([[DATUM, []]]); byId.forEach((_, id) => at.set(id, []));
    els.forEach((e) => { at.get(e.from).push(e); at.get(e.to).push(e); });
    const far = new Map([[DATUM, 0]]), via = new Map(), order = [], done = new Set(), heap = [[0, DATUM]];
    const less = (i, j) => heap[i][0] < heap[j][0], swap = (i, j) => { [heap[i], heap[j]] = [heap[j], heap[i]]; };
    const push = (x) => { heap.push(x); let i = heap.length - 1; while (i && less(i, (i - 1) >> 1)) { swap(i, (i - 1) >> 1); i = (i - 1) >> 1; } };
    const pop = () => { const x = heap[0], y = heap.pop(); if (heap.length) { heap[0] = y; for (let i = 0; ;) { let k = i; [2 * i + 1, 2 * i + 2].forEach((c) => { if (c < heap.length && less(c, k)) k = c; }); if (k === i) break; swap(i, k); i = k; } } return x; };
    while (heap.length) {
      const [d, id] = pop();
      if (done.has(id)) continue;
      done.add(id); order.push(id);
      at.get(id).forEach((e) => { const to = e.from === id ? e.to : e.from, w = d + (e.source ? 0 : e.type === 'pump' ? 1e-9 : e.r); if (!done.has(to) && w < (far.get(to) ?? Infinity)) { far.set(to, w); via.set(to, e); push([w, to]); } });
    }
    const lost = [...byId.keys()].filter((id) => !done.has(id));
    if (lost.length) return { ok: false, reason: 'cut', lost }; // only a valve of fixed flow leads there: no level is known behind it

    // Loops: every link outside the tree closes one, by the shortest way through the tree and the links that closed a loop before
    const tree = new Set(via.values()), depth = new Map([[DATUM, 0]]), over = (id) => { const e = via.get(id); return e.from === id ? e.to : e.from; };
    order.slice(1).forEach((id) => depth.set(id, depth.get(over(id)) + 1));
    const hops = (a, b) => { let n = 0; while (a !== b) { if (depth.get(a) < depth.get(b)) [a, b] = [b, a]; a = over(a); n++; } return n; };
    const usable = new Set(tree), chords = els.filter((e) => !tree.has(e)).map((e) => [hops(e.from, e.to), e]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const loops = chords.map((e) => {
      const came = new Map([[e.to, null]]);
      let ring = [e.to];
      while (!came.has(e.from)) { const next = []; ring.forEach((id) => at.get(id).forEach((x) => { const to = x.from === id ? x.to : x.from; if (usable.has(x) && !came.has(to)) { came.set(to, x); next.push(to); } })); ring = next; }
      const steps = [];
      for (let id = e.from; id !== e.to;) { const x = came.get(id), before = x.from === id ? x.to : x.from; steps.unshift({ e: x, dir: x.from === before ? 1 : -1 }); id = before; }
      usable.add(e);
      return { steps: [{ e, dir: 1 }].concat(steps) };
    });

    const Q = new Map(els.map((e) => [e, 0])), held = new Map(fcv.map((l) => [l, settingOf(l)])), drawn = new Map(prv.map((l) => [l, 0]));
    // Flow by continuity alone: from the ends of the tree towards the sources, every link carries what is drawn beyond it
    const lead = (extra) => {
      const need = new Map(order.map((id) => [id, (demand.get(id) || 0) + (extra.get(id) || 0)]));
      const add = new Map();
      for (let i = order.length - 1; i > 0; i--) { const id = order[i], e = via.get(id), q = need.get(id); add.set(e, e.to === id ? q : -q); need.set(over(id), need.get(over(id)) + q); }
      return add;
    };
    const drawOff = () => { const x = new Map(), put = (id, q) => x.set(id, (x.get(id) || 0) + q); held.forEach((q, l) => { put(l.from, q); put(l.to, -q); }); drawn.forEach((q, l) => put(l.from, q)); return x; };
    lead(drawOff()).forEach((q, e) => Q.set(e, q));

    const closing = (loop) => { let h = 0, s = 0; loop.steps.forEach(({ e, dir }) => { const q = Q.get(e); if (e.n === N && !e.k) { const p = e.r * Math.abs(q) ** (N - 1); h += dir * p * q; s += N * p; } else { h += dir * e.loss(q); s += e.slope(q); } }); return { h, s }; };
    const passes = [], limit = opts.maxPasses || 20000, tol = 1e-4, assumed = new Map(Q), rounds = [];
    // Between two sources with nothing drawn on the way every flow comes out as 0, and a loop without flow gives no ΔQ: there a flow
    // is assumed from the higher level to the lower one, about 1 m/s in the thinnest pipe (any flow will do, the loops correct it)
    const started = [], start = (loop) => {
      const c = closing(loop);
      if (c.s > 1e-9 || Math.abs(c.h) < tol) return 0;
      const q = Math.min(...loop.steps.filter((x) => !x.e.source).map(({ e }) => (e.D ? Math.PI * e.D * e.D / 4 * 1000 : e.Qd))), dq = -Math.sign(c.h) * Number(q.toPrecision(1));
      loop.steps.forEach(({ e, dir }) => Q.set(e, Q.get(e) + dir * dq));
      return dq;
    };
    // Behind a PRV the flow is known only once that part is solved: what it draws is set anew until it stays
    for (let round = 0; round < 40; round++) {
      let settled = true;
      prv.forEach((l) => { const e = els.find((x) => x.source === l.to), q = Q.get(e); if (Math.abs(q - drawn.get(l)) > 1e-4) settled = false; });
      if (prv.length) {
        if (round && settled) break;
        const was = drawOff(); prv.forEach((l) => drawn.set(l, Q.get(els.find((x) => x.source === l.to))));
        const now = drawOff(), more = new Map(); now.forEach((q, id) => more.set(id, q - (was.get(id) || 0)));
        const base = lead(new Map()); lead(more).forEach((q, e) => Q.set(e, Q.get(e) + q - base.get(e)));
        if (!passes.length) Q.forEach((q, e) => assumed.set(e, q));
      } else if (round) break;
      loops.forEach((loop, i) => { const q = start(loop); if (q && !passes.length) started.push({ loop, no: i + 1, q }); });
      if (!passes.length) Q.forEach((q, e) => assumed.set(e, q));
      for (let k = 0; k < limit; k++) {
        const pass = { no: passes.length + 1, error: 0, change: 0 };
        loops.forEach((loop) => {
          const c = closing(loop), dq = c.s > 1e-12 ? -c.h / c.s : 0;
          if (!passes.length) loop.first = { h: c.h, s: c.s, dq, q: loop.steps.map((x) => Q.get(x.e)) };
          pass.error = Math.max(pass.error, Math.abs(c.h)); pass.change = Math.max(pass.change, Math.abs(dq));
          if (dq) loop.steps.forEach(({ e, dir }) => Q.set(e, Q.get(e) + dir * dq));
        });
        if (!loops.length) break;
        passes.push(pass);
        if (pass.error < tol && pass.change < tol) break;
      }
      rounds.push(passes.length);
    }
    loops.forEach((loop) => { loop.last = closing(loop); });
    const ok = loops.every((l) => Math.abs(l.last.h) < 0.005);

    // Levels: from the sources along the tree
    const H = new Map([[DATUM, 0]]);
    order.slice(1).forEach((id) => { const e = via.get(id), q = Q.get(e); H.set(id, H.get(over(id)) - (e.to === id ? 1 : -1) * e.loss(q)); });
    const flow = new Map(els.filter((e) => !e.source).map((e) => [e.id, Q.get(e)])); held.forEach((q, l) => flow.set(l.id, q)); drawn.forEach((q, l) => flow.set(l.id, q));
    let worstQ = 0, worstP = 0;
    flow.forEach((q, id) => { worstQ = Math.max(worstQ, Math.abs(q - LR[id].flowLps)); });
    part.junctions.forEach((n) => { worstP = Math.max(worstP, Math.abs(H.get(n.id) - NR[n.id].head)); });
    const app = { link: (id) => LR[id].flowLps, pressure: (id) => NR[id].pressure };
    return { ok, app, reason: ok ? '' : 'open', formula: o.formula, allowance: o.allowance, factor, part, byId, demand, level, behind, prv, fcv, els: els.filter((e) => !e.source), outlets: els.filter((e) => e.source), Q, assumed, started, tree, via, over, order, loops, passes, rounds, H, flow, worstQ, worstP, DATUM };
  }

  const f = (v, d = 2) => { const s = num(v).toFixed(d); return Number(s) === 0 ? s.replace('-', '') : s.replace('-', '−'); };
  const sig = (v) => (v === 0 ? '0' : Math.abs(v) >= 1e-3 && Math.abs(v) < 1e5 ? String(Number(v.toPrecision(5))) : v.toExponential(4).replace(/e([+-])(\d+)/, (_, s, d) => ` × 10<sup>${s === '-' ? '−' : ''}${d}</sup>`));
  const byLabel = (a, b) => String(a.label).localeCompare(String(b.label), 'en', { numeric: true });

  /**
   * The solution as a sheet to print, every step in the order in which it is worked by hand, with the numbers put into the formulas.
   * s: what solve() gave; about: { project, stage, minP, allPass }.
   */
  function html(s, about) {
    const esc = root.WL && root.WL.Spatial ? root.WL.Spatial.escHtml : require('../../core/spatial.js').escHtml;
    const name = (id) => esc((s.byId.get(id) || {}).label || id), HW = s.formula === 'HW', n = HW ? '1.852' : '2', els = s.els.slice().sort(byLabel), pipes = els.filter((e) => e.type === 'pipe'), others = els.filter((e) => e.type !== 'pipe');
    const fr = (a, b) => `<span class="fr"><span class="fn">${a}</span><span class="fd">${b}</span></span>`, ln = (label, expr) => `<div class="ln"><span class="lb">${label}</span><span class="eq">=</span><span class="ex">${expr}</span></div>`;
    const valve = (l) => { const x = String(l.label || l.id); return esc(x.toUpperCase().includes(l.valveType) ? x : `${l.valveType} ${x}`); };
    const table = (heads, rows) => `<table><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td class="${i && /^[−+\d.]*$|^0 \(|<sup>|^<b>[−\d.]/.test(String(c)) ? 'r' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    const step = (no, title) => `<div class="sec">Step ${no}. ${title}</div>`, p = (text) => `<div class="txt">${text}</div>`, sub = (text) => `<div class="sub">${text}</div>`;
    const junctions = s.order.slice(1).filter((id) => s.demand.has(id)), total = [...s.demand.values()].reduce((a, q) => a + q, 0), q0 = (e) => s.assumed.get(e), q = (e) => s.Q.get(e), GL = (id) => num(s.byId.get(id).elevation);
    const lossText = (e, x) => (HW ? `${sig(e.r)} × ${f(Math.abs(x), 3)}<sup>1.852</sup>` : `${sig(e.r)} × ${f(e.f(x), 5)} × ${f(Math.abs(x), 3)}<sup>2</sup>`) + (e.k ? ` + ${sig(e.k)} × ${f(Math.abs(x), 3)}<sup>2</sup>` : '');
    const nearQ = Math.max(0.02, total * 1e-4), nearP = 0.02, same = s.ok && s.worstQ <= nearQ && s.worstP <= nearP, out = [];

    // 1 what is given
    out.push(step(1, 'What is given'));
    s.part.sources.forEach((x) => out.push(x.type === 'tank'
      ? ln(`${esc(x.label || x.id)}: water level`, `floor of the tank ${f(x.elevation)} + depth of water ${f(s.level.get(x.id) - num(x.elevation))} = <b>${f(s.level.get(x.id))} m</b>`)
      : ln(`${esc(x.label || x.id)}: water level`, `<b>${f(s.level.get(x.id))} m</b>`)));
    out.push(ln('Demand', `average demand × ${f(s.factor)} (peak factor)`));
    out.push(ln('Losses at bends, tees, valves', `length of the pipe × ${f(s.allowance)}`));
    out.push(ln('Number of loops', `pipes − junctions = ${s.els.length + s.prv.length} − ${junctions.length} = <b>${s.loops.length}</b>`));
    if (others.length || s.prv.length || s.fcv.length) out.push(p('Pumps and valves are counted with the pipes.' + (s.fcv.length ? ' An FCV is not, as its flow is known.' : '')));
    s.prv.forEach((l) => out.push(ln(`${valve(l)}: level behind it`, `ground ${f(GL(l.to))} + setting ${f(settingOf(l))} = <b>${f(s.behind.get(l.to))} m</b> (it does the work of a tank for what lies behind)`)));
    s.fcv.forEach((l) => out.push(ln(valve(l), `flow held at its setting: <b>${f(settingOf(l), 3)} L/s</b>`)));

    // 2 demands
    const first = junctions.find((id) => s.demand.get(id) > 0) || junctions[0];
    out.push(step(2, 'Demand of every junction'));
    out.push(ln(`q (${name(first)})`, `${f(s.demand.get(first) / s.factor, 4)} × ${f(s.factor)} = <b>${f(s.demand.get(first), 3)} L/s</b>`));
    out.push(table(['Junction', 'Ground (m)', 'Average (L/s)', 'Peak q (L/s)'],
      junctions.map((id) => s.byId.get(id)).sort(byLabel).map((x) => [name(x.id), f(x.elevation), f(s.demand.get(x.id) / s.factor, 4), f(s.demand.get(x.id), 3)])));
    out.push(ln('All peak demands Σq', `<b>${f(total, 3)} L/s</b>`));

    // 3 constants
    out.push(step(3, 'The constant r of every pipe'));
    const big = pipes.reduce((a, e) => (!a || Math.abs(q(e)) > Math.abs(q(a)) ? e : a), null);
    out.push(p(HW ? 'In the formula of Hazen-Williams only Q changes for a pipe. All the rest is put into r once. Q is in L/s here.'
      : 'In the formula of Darcy-Weisbach Q and the friction factor f change. All the rest is put into r once. Q is in L/s here.'));
    out.push(ln('h', HW ? 'r × Q<sup>1.852</sup>' : 'r × f × Q<sup>2</sup>'));
    out.push(ln('r', HW ? fr('10.67 × L′', 'C<sup>1.852</sup> × D<sup>4.8704</sup> × 1000<sup>1.852</sup>') : fr('8 × L′', 'π<sup>2</sup> × 9.80665 × D<sup>5</sup> × 1000<sup>2</sup>')));
    if (!HW) out.push(ln('f (Re ≥ 4000)', `${fr('0.25', '[log<sub>10</sub>(e / 3.7 D + 5.74 / Re<sup>0.9</sup>)]<sup>2</sup>')}, &nbsp; Re = ${fr('4 × Q / 1000', 'π × D × ν')}, &nbsp; ν = 1.004 × 10<sup>−6</sup> m²/s`));
    if (big) {
      out.push(sub(`Example: ${esc(big.label)}`));
      out.push(ln('L′', `${f(big.L)} × ${f(s.allowance)} = ${f(big.Lc)} m`));
      out.push(ln('r', `${HW ? fr(`10.67 × ${f(big.Lc)}`, `${f(big.C, 0)}<sup>1.852</sup> × ${f(big.D, 4)}<sup>4.8704</sup> × 1000<sup>1.852</sup>`) : fr(`8 × ${f(big.Lc)}`, `π<sup>2</sup> × 9.80665 × ${f(big.D, 4)}<sup>5</sup> × 1000<sup>2</sup>`)} = <b>${sig(big.r)}</b>`));
    }
    if (pipes.some((e) => Math.abs(e.D * 1000 - e.nominal) > 0.05)) out.push(p('An HDPE pipe is named by its outside diameter, so the inside diameter D is used.'));
    if (pipes.some((e) => e.k)) out.push(p('Pipes with a loss coefficient K of their own have k × Q² added to h (k in the last column).'));
    const anyK = pipes.some((e) => e.k);
    out.push(table(['Pipe', 'From → to', 'Ø (mm)', 'D (m)', 'L (m)', 'L′ (m)', HW ? 'C' : 'e (mm)', 'r'].concat(anyK ? ['k'] : []),
      pipes.map((e) => [esc(e.label), `${name(e.from)} → ${name(e.to)}`, f(e.nominal, 0), f(e.D, 4), f(e.L, 1), f(e.Lc, 1), HW ? f(e.C, 0) : f(e.eps, 3), sig(e.r)].concat(anyK ? [sig(e.k)] : []))));
    others.forEach((e) => out.push(ln(esc(e.label), e.type === 'pump' ? `pump: lift = ${f(e.H0)} − ${sig(e.a)} × Q<sup>2</sup>` : `open valve: h = ${sig(e.r)} × Q<sup>2</sup>`)));

    // 4 first assumption
    const at = new Map(s.order.map((id) => [id, []])), links = (id) => at.get(id);
    s.els.forEach((e) => { at.get(e.from).push(e); at.get(e.to).push(e); });
    const zero = new Set(s.loops.map((l) => l.steps[0].e)), byValve = new Set(s.prv.concat(s.fcv).flatMap((l) => [l.from, l.to])), joint = junctions.filter((id) => !byValve.has(id)).sort((a, b) => links(b).length - links(a).length)[0];
    out.push(step(4, 'Assuming the flows'));
    out.push(p(zero.size ? `In every loop one pipe is taken as shut at first (flow 0). Water then has one way only, so the flow of a pipe is the demand of all junctions beyond it. With that, "what comes in = what goes out + demand" holds at every junction.`
      : 'There is no loop here: water has one way only, so the flow of a pipe is the demand of all junctions beyond it. These are the final flows.'));
    out.push(p('Sign: + where the water runs "from → to" of the pipe, − where it runs the other way.'));
    const held = (id) => s.fcv.reduce((a, l) => a + (l.to === id ? settingOf(l) : 0) - (l.from === id ? settingOf(l) : 0), 0) + s.prv.reduce((a, l) => a + (l.to === id ? s.flow.get(l.id) : 0) - (l.from === id ? s.flow.get(l.id) : 0), 0);
    const balance = (id, of) => links(id).reduce((a, e) => a + (e.to === id ? of(e) : -of(e)), held(id));
    if (joint) {
      const terms = (sign) => links(joint).map((e) => [e, (e.to === joint ? 1 : -1) * q0(e)]).filter((x) => Math.sign(x[1]) === sign).map(([e, v]) => `${f(Math.abs(v), 3)} (${esc(e.label)})`).join(' + ') || '0';
      out.push(sub(`Example: ${name(joint)}`), ln('Comes in', terms(1)), ln('Goes out + demand', `${terms(-1)} + ${f(s.demand.get(joint), 3)} (q)`));
    }
    out.push(table(['Pipe', 'From → to', 'Assumed flow Q₀ (L/s)'], els.map((e) => [esc(e.label), `${name(e.from)} → ${name(e.to)}`, zero.has(e) && !q0(e) ? '0 (taken as shut)' : f(q0(e), 3)])));

    if (s.started.length) {
      out.push(p('Some loops lie between two tanks with no demand on the way, so every flow there came out as 0. But the two water levels differ, so water will run, and with no flow no ΔQ can be worked out. There a flow is assumed from the higher level to the lower one (about 1 m/s in the thinnest pipe). The passes correct it:'));
      s.started.forEach((x) => out.push(ln(`Loop ${x.no}`, `${x.loop.steps.filter((y) => !y.e.source).map((y) => esc(y.e.label)).join(', ')}: <b>${f(Math.abs(x.q), Math.abs(x.q) < 1 ? 2 : 0)} L/s</b>`)));
    }

    // 5 loops
    if (s.loops.length) {
      out.push(step(5, 'Correcting the loops'));
      out.push(p('Going round a loop and back to the same place, the losses must add up to 0. With the assumed flows they do not, so ΔQ is added to the flow of every pipe of the loop. All loops one after another make one pass. The passes are repeated until ΔQ and Σh are nearly 0.'));
      // With a K of its own the h of a pipe is not one power of Q: its slope has two terms (with Darcy-Weisbach both are squares)
      const twoTerms = HW && anyK, slopeText = twoTerms ? '1.852 × r × Q<sup>0.852</sup> + 2 k Q' : `${n} h / Q`;
      out.push(ln('ΔQ', `− ${fr('Σ h', `Σ (${twoTerms ? slopeText : `${n} × h / Q`})`)}`));
      const inLoops = new Set(s.loops.flatMap((l) => l.steps.map((x) => x.e.type)));
      if ((HW && inLoops.has('valve')) || inLoops.has('pump')) out.push(p([HW && inLoops.has('valve') ? 'An open valve has h = r × Q², so 2 h / Q is taken there.' : '', inLoops.has('pump') ? 'Of the lift of a pump only a × Q² changes with Q, so 2 a Q is taken there.' : ''].filter(Boolean).join(' ')));
      // The first pass loop by loop, in the order of the hand: the first loop starts with the flows of step 4 as they are
      const full = s.loops.length <= 12 ? s.loops.length : 5, levelOf = (x) => (x.dir > 0) === (x.e.from === s.DATUM);
      out.push(p(`The first pass, loop by loop (${full < s.loops.length ? `the first ${full} of ${s.loops.length} in full` : 'all in full'}). Every loop takes the Q left by the loop before it.`));
      s.loops.slice(0, full).forEach((l, i) => {
        const rows = l.steps.map((x, k) => Object.assign({ x: l.first.q[k], h: x.dir * x.e.loss(l.first.q[k]), g: x.e.slope(l.first.q[k]) }, x)), some = rows.find((r) => r.x && r.e.type === 'pipe');
        out.push('<div class="keep">', sub(`Loop ${i + 1}`));
        if (some && i < 2) out.push(ln(`h (${esc(some.e.label)})`, `${lossText(some.e, some.x)} = ${f(Math.abs(some.h), 4)} m`), twoTerms ? ln(`${slopeText} (${esc(some.e.label)})`, `1.852 × ${sig(some.e.r)} × ${f(Math.abs(some.x), 3)}<sup>0.852</sup> + 2 × ${sig(some.e.k)} × ${f(Math.abs(some.x), 3)} = ${f(some.g, 5)}`)
          : ln(`${n} × h / Q (${esc(some.e.label)})`, `${n} × ${f(Math.abs(some.h), 4)} / ${f(Math.abs(some.x), 3)} = ${f(some.g, 5)}`));
        out.push(table(['Pipe', 'Way round', 'r', 'Q, along the loop', 'h (m)', slopeText, 'New Q = Q + ΔQ'],
          rows.map((r) => (r.e.source ? [`Water level, ${name(r.e.source)}`, levelOf(r) ? 'starts here' : 'ends here', '', '', f(r.h, 4), '', '']
            : [esc(r.e.label), r.dir > 0 ? 'as drawn' : 'reversed', r.e.r === undefined ? 'pump' : sig(r.e.r), f(r.dir * r.x, 3), f(r.h, 4), f(r.g, 5), f(r.dir * r.x + l.first.dq, 3)]))
            .concat([[`<b>Sum</b>`, '', '', '', `<b>${f(l.first.h, 4)}</b>`, `<b>${f(l.first.s, 5)}</b>`, '']])));
        out.push(l.first.s > 1e-12 ? ln('ΔQ', `− (${f(l.first.h, 4)}) / ${f(l.first.s, 5)} = <b>${f(l.first.dq, 3)} L/s</b>`)
          : p('There is no flow and no loss in this loop yet: Σh = 0, so no correction is needed (ΔQ = 0).'), '</div>');
      });
      const last = s.passes.length, keep = s.passes.filter((x) => x.no <= 5 || [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].includes(x.no) || x.no === last);
      out.push(sub('Pass by pass'), table(['Pass', 'Largest |Σh| (m)', 'Largest |ΔQ| (L/s)'], keep.map((x) => [x.no, f(x.error, 4), f(x.change, 4)])));
      if (keep.length < last) out.push(p(`All ${last} passes were made with the formula above. The table shows some of them.`));
      if (s.prv.length) out.push(p('What a PRV lets through is added as a demand to the junction before it.' + (s.rounds.length > 1 ? ` The passes were made again each time that flow changed (${s.rounds.length} times in all), until it stayed.` : '')));
      out.push(sub('All loops'), table(['Loop', 'Pipes (− = reversed)', 'Σh, first pass (m)', 'ΔQ, first pass (L/s)', 'Σh, at the end (m)'],
        s.loops.map((l, i) => [i + 1, `<span class="lp">${l.steps.map(({ e, dir }) => (e.source ? (dir > 0) === (e.from === s.DATUM) ? `[${name(e.source)} ${f(e.H)}]` : `[−${name(e.source)} ${f(e.H)}]` : `${dir > 0 ? '' : '−'}${esc(e.label)}`)).join(', ')}</span>`, f(l.first.h, 3), f(l.first.dq, 3), f(l.last.h, 4)])));
      if (s.loops.some((l) => l.steps.some((x) => x.e.source))) out.push(p('In [ ] are the levels of two sources: there the loop leads from one to the other, and the losses must add up to the difference of the two levels.'));
    }

    // 6 final flows
    out.push(step(s.loops.length ? 6 : 5, 'Final flows, velocities and losses'));
    if (big) {
      const x = q(big);
      out.push(sub(`Example: ${esc(big.label)}`));
      out.push(ln('V = Q / A', `${fr(`${f(Math.abs(x), 3)} / 1000`, `π × ${f(big.D, 4)}<sup>2</sup> / 4`)} = <b>${f(Math.abs(x) / 1000 / big.area, 3)} m/s</b>`));
      out.push(ln(HW ? 'h = r × Q<sup>1.852</sup>' : 'h = r × f × Q<sup>2</sup>', `${lossText(big, x)} = <b>${f(Math.abs(big.loss(x)), 4)} m</b>`));
    }
    out.push(table(['Pipe', 'From → to', 'Q, by hand (L/s)', 'V (m/s)', 'h (m)', 'Q, app (L/s)', 'Difference'],
      els.map((e) => { const x = q(e), a = s.app.link(e.id); return [esc(e.label), `${name(e.from)} → ${name(e.to)}`, f(x, 3), e.type === 'pump' ? '–' : f(Math.abs(x) / 1000 / (Math.PI * e.D * e.D / 4), 3), f(e.loss(x), 4), f(a, 3), f(x - a, 3)]; })
        .concat(s.prv.concat(s.fcv).map((l) => { const x = s.flow.get(l.id), a = s.app.link(l.id); return [valve(l), `${name(l.from)} → ${name(l.to)}`, f(x, 3), '–', '–', f(a, 3), f(x - a, 3)]; }))));

    // 7 pressures
    out.push(step(s.loops.length ? 7 : 6, 'Levels and pressures'));
    out.push(ln('Level at the next junction', 'level before − h (going with the water)'), ln('Pressure', 'level − ground'));
    const P = (id) => s.H.get(id) - GL(id), low = junctions.reduce((a, id) => (a === null || P(id) < P(a) ? id : a), null), path = [];
    for (let id = low; s.over(id) !== s.DATUM; id = s.over(id)) path.unshift(id);
    const start = path.length ? s.over(path[0]) : low, drop = (id) => s.H.get(s.over(id)) - s.H.get(id);
    out.push(sub(`Example: the junction with the least pressure, ${name(low)}`));
    if (path.length) out.push(table(['Pipe', 'Up to', 'h (m)', 'Level (m)'], [['Start', name(start), '', f(s.H.get(start), 3)]].concat(path.map((id) => [esc(s.via.get(id).label), name(id), f(drop(id), 3), f(s.H.get(id), 3)]))));
    out.push(ln(`Pressure (${name(low)})`, `${f(s.H.get(low))} − ${f(GL(low))} = <b>${f(P(low))} m</b>${Number.isFinite(about.minP) ? ` &nbsp;(needed at least ${f(about.minP, 1)} m: <b>${P(low) >= about.minP - 0.005 ? 'OK' : 'TOO LOW'}</b>)` : ''}`));
    out.push(table(['Junction', 'Before it', 'Pipe', 'h (m)', 'Level (m)', 'Ground (m)', 'Pressure, by hand (m)', 'Pressure, app (m)', 'Difference'],
      junctions.map((id) => { const e = s.via.get(id), a = s.app.pressure(id); return [name(id), e.source ? 'PRV' : name(s.over(id)), e.source ? '' : esc(e.label), e.source ? '' : f(drop(id), 3), f(s.H.get(id), 3), f(GL(id)), f(P(id), 2), f(a, 2), f(P(id) - a, 2)]; })));

    // 8 check
    const worst = junctions.reduce((a, id) => Math.max(a, Math.abs(balance(id, q) - s.demand.get(id))), 0), given = s.outlets.filter((e) => s.level.has(e.source)).reduce((a, e) => a + q(e), 0);
    out.push(step(s.loops.length ? 8 : 7, 'Check, and comparison with the app'));
    const yes = (ok) => (ok ? `<b>OK</b>` : `<b class="bad">NOT OK</b>`);
    out.push(table(['Check', 'Largest difference', 'Allowed', 'Result'], [
      ['At every junction: comes in = goes out + demand', `${f(worst, 4)} L/s`, '0.01 L/s', yes(worst <= 0.01)],
      ['Given by the tanks = all demands', `${f(given, 3)} − ${f(total, 3)} = ${f(given - total, 3)} L/s`, '0.01 L/s', yes(Math.abs(given - total) <= 0.01)],
      ['In every loop: Σh = 0', `${f(s.loops.reduce((a, l) => Math.max(a, Math.abs(l.last.h)), 0), 4)} m`, '0.005 m', yes(s.ok)],
      ['Flows: by hand and app', `${f(s.worstQ, 4)} L/s`, `${f(nearQ, 3)} L/s`, yes(s.worstQ <= nearQ)],
      ['Pressures: by hand and app', `${f(s.worstP, 4)} m`, `${f(nearP, 3)} m`, yes(s.worstP <= nearP)]]));

    const title = `Pipe network solved by hand (Hardy Cross)`, verdict = same
      ? `The solution by hand and the app agree. Largest difference: flow ${f(s.worstQ, 4)} L/s, pressure ${f(s.worstP, 4)} m.`
      : !s.ok ? 'The loops did not close: the flows of this sheet are not final.'
        : `The solution by hand and the app do not fully agree. Largest difference: flow ${f(s.worstQ, 4)} L/s, pressure ${f(s.worstP, 3)} m.`
          + (s.fcv.length ? ' There is an FCV here: the app lets a little more than its setting through (0.01 L/s for every 50 m between the levels before and behind it), the solution by hand takes the setting itself.' : '');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; object-src 'none'; base-uri 'none';"><title>${title}: ${esc(s.part.name)}</title>
<style>
@page { size: A4 portrait; margin: 11mm 12mm; }
* { box-sizing: border-box; }
body { font-family: Arial, sans-serif; max-width: 780px; margin: 8px auto; color: #000; background: #fff; font-size: 9.6pt; line-height: 1.45; }
.hdr { text-align: center; border-bottom: 1.5px solid #000; padding-bottom: 5px; margin-bottom: 7px; } .t1 { font-size: 12.5pt; font-weight: 700; }
.sec { font-size: 11pt; font-weight: 700; margin: 14px 0 4px; border-bottom: 0.8px solid #000; break-after: avoid; } .sub { font-weight: 700; margin: 8px 0 2px; break-after: avoid; }
.ln { display: flex; align-items: baseline; padding-left: 12px; margin: 2px 0; break-inside: avoid; } .lb { width: 220px; flex-shrink: 0; } .eq { width: 16px; text-align: center; flex-shrink: 0; } .ex { flex: 1; min-width: 0; }
.txt { padding-left: 12px; margin: 3px 0; } .keep { break-inside: avoid; } .box { border: 1px solid #000; padding: 5px 9px; margin: 6px 0; } .bad { color: #b91c1c; }
.fr { display: inline-flex; flex-direction: column; align-items: center; vertical-align: middle; margin: 0 3px; line-height: 1.25; } .fn { border-bottom: 0.9px solid #000; padding: 0 4px 1px; } .fd { padding: 1px 4px 0; }
sup, sub { line-height: 0; font-size: 75%; }
table { width: 100%; border-collapse: collapse; margin: 5px 0 7px; font-size: 8.6pt; } th, td { border: 0.7px solid #000; padding: 2px 5px; } th { background: #f3f4f6; } td.r { text-align: right; } tr { break-inside: avoid; } .lp { display: block; text-align: left; }
.toolbar { text-align: right; margin-bottom: 6px; } .toolbar button { padding: 5px 14px; background: #0f172a; color: #fff; border: 0; border-radius: 5px; cursor: pointer; font-weight: 700; }
@media print { body { margin: 0; max-width: none; } .toolbar { display: none; } th { background: #fff; } }
</style></head><body>
<div class="toolbar"><button onclick="window.print()">🖨 Print / PDF</button></div>
<div class="hdr"><div class="t1">${title}</div><div>${esc(about.project || '')}${about.project ? ' &nbsp;|&nbsp; ' : ''}${esc(s.part.name)}${about.stage ? ` &nbsp;|&nbsp; ${esc(about.stage)}` : ''} &nbsp;|&nbsp; WaterLite</div></div>
<div class="box${same ? '' : ' bad'}"><b>${verdict}</b><br>Only what is given was taken from the app (levels, sizes, lengths, demands, state of the valves). Flows and pressures are worked out here from the start.${about.allPass === false ? `<br><b class="bad">Note: this design does not pass the checklist of the app.</b>` : ''}</div>
${out.join('\n')}
</body></html>`;
  }

  return { supplies, solve, html, peakHour, elementOf, frictionFactor };
});
