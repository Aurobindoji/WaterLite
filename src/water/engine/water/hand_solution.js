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
      const Hd = Math.max(num(l.designHead, 20), 0.1), Qd = Math.max(num(l.designFlow, 20), 0.01), H0 = num(l.shutoffHead) > Hd ? num(l.shutoffHead) : 4 / 3 * Hd, a = (H0 - Hd) / (Qd * Qd);
      return Object.assign(e, { H0, a, loss: (q) => (q >= 0 ? a * q * q - H0 : -H0 + 1e4 * q), slope: (q) => (q >= 0 ? 2 * a * q : 1e4) });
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
    const depth = (t) => Math.min(num(t.minLevel, 0.8), num(t.initialLevel, 3.5));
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
    const els = part.links.filter((l) => !prv.includes(l) && !fcv.includes(l)).map((l) => elementOf(l, o));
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
    return { ok, app, reason: ok ? '' : 'open', formula: o.formula, allowance: o.allowance, factor, part, byId, demand, level, behind, prv, fcv, els: els.filter((e) => !e.source), outlets: els.filter((e) => e.source), Q, assumed, tree, via, over, order, loops, passes, rounds, H, flow, worstQ, worstP, DATUM };
  }

  const f = (v, d = 2) => { const s = num(v).toFixed(d); return Number(s) === 0 ? s.replace('-', '') : s.replace('-', '−'); };
  const sig = (v) => (v === 0 ? '0' : Math.abs(v) >= 1e-3 && Math.abs(v) < 1e5 ? String(Number(v.toPrecision(5))) : v.toExponential(4).replace(/e([+-])(\d+)/, (_, s, d) => ` × 10<sup>${s === '-' ? '−' : ''}${d}</sup>`));
  const byLabel = (a, b) => String(a.label).localeCompare(String(b.label), 'en', { numeric: true });

  /**
   * The solution as a sheet to print, every step in the order in which it is worked by hand, with the numbers put into the formulas.
   * s: what solve() gave; about: { project, stage, minP, allPass }.
   */
  function html(s, about, isHi) {
    const esc = root.WL && root.WL.Spatial ? root.WL.Spatial.escHtml : require('../../core/spatial.js').escHtml, tr = (hi, en) => (isHi ? hi : en);
    const name = (id) => esc((s.byId.get(id) || {}).label || id), HW = s.formula === 'HW', n = HW ? '1.852' : '2', els = s.els.slice().sort(byLabel), pipes = els.filter((e) => e.type === 'pipe'), others = els.filter((e) => e.type !== 'pipe');
    const fr = (a, b) => `<span class="fr"><span class="fn">${a}</span><span class="fd">${b}</span></span>`, ln = (label, expr) => `<div class="ln"><span class="lb">${label}</span><span class="eq">=</span><span class="ex">${expr}</span></div>`;
    const valve = (l) => { const x = String(l.label || l.id); return esc(x.toUpperCase().includes(l.valveType) ? x : `${l.valveType} ${x}`); };
    const table = (heads, rows) => `<table><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td class="${i && /^[−+\d.]*$|^0 \(|<sup>|^<b>[−\d.]/.test(String(c)) ? 'r' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    const step = (no, title) => `<div class="sec">${tr('चरण', 'Step')} ${no}. ${title}</div>`, p = (text) => `<div class="txt">${text}</div>`, sub = (text) => `<div class="sub">${text}</div>`;
    const junctions = s.order.slice(1).filter((id) => s.demand.has(id)), total = [...s.demand.values()].reduce((a, q) => a + q, 0), q0 = (e) => s.assumed.get(e), q = (e) => s.Q.get(e), GL = (id) => num(s.byId.get(id).elevation);
    const lossText = (e, x) => (HW ? `${sig(e.r)} × ${f(Math.abs(x), 3)}<sup>1.852</sup>` : `${sig(e.r)} × ${f(e.f(x), 5)} × ${f(Math.abs(x), 3)}<sup>2</sup>`) + (e.k ? ` + ${sig(e.k)} × ${f(Math.abs(x), 3)}<sup>2</sup>` : '');
    const nearQ = Math.max(0.02, total * 1e-4), nearP = 0.02, same = s.ok && s.worstQ <= nearQ && s.worstP <= nearP, out = [];

    // 1 what is given
    out.push(step(1, tr('क्या दिया हुआ है', 'What is given')));
    s.part.sources.forEach((x) => out.push(x.type === 'tank'
      ? ln(`${esc(x.label || x.id)}: ${tr('पानी का तल', 'water level')}`, `${tr('टंकी का फ़र्श', 'floor of the tank')} ${f(x.elevation)} + ${tr('पानी की गहराई', 'depth of water')} ${f(s.level.get(x.id) - num(x.elevation))} = <b>${f(s.level.get(x.id))} m</b>`)
      : ln(`${esc(x.label || x.id)}: ${tr('पानी का तल', 'water level')}`, `<b>${f(s.level.get(x.id))} m</b>`)));
    out.push(ln(tr('मांग', 'Demand'), `${tr('औसत मांग', 'average demand')} × ${f(s.factor)} (${tr('पीक फ़ैक्टर', 'peak factor')})`));
    out.push(ln(tr('मोड़, टी, वॉल्व का घाटा', 'Losses at bends, tees, valves'), `${tr('पाइप की लंबाई', 'length of the pipe')} × ${f(s.allowance)}`));
    out.push(ln(tr('लूप की संख्या', 'Number of loops'), `${tr('पाइप', 'pipes')} − ${tr('जंक्शन', 'junctions')} = ${s.els.length + s.prv.length} − ${junctions.length} = <b>${s.loops.length}</b>`));
    if (others.length || s.prv.length || s.fcv.length) out.push(p(tr('पाइपों में पंप और वॉल्व भी गिने हैं।', 'Pumps and valves are counted with the pipes.') + (s.fcv.length ? tr(' FCV नहीं गिना, उसका बहाव पहले से तय है।', ' An FCV is not, as its flow is known.') : '')));
    s.prv.forEach((l) => out.push(ln(`${valve(l)}: ${tr('पीछे का तल', 'level behind it')}`, `${tr('ज़मीन', 'ground')} ${f(GL(l.to))} + ${tr('सेटिंग', 'setting')} ${f(settingOf(l))} = <b>${f(s.behind.get(l.to))} m</b> (${tr('इसके पीछे यही टंकी का काम करता है', 'it does the work of a tank for what lies behind')})`)));
    s.fcv.forEach((l) => out.push(ln(valve(l), `${tr('बहाव सेटिंग पर तय', 'flow held at its setting')}: <b>${f(settingOf(l), 3)} L/s</b>`)));

    // 2 demands
    const first = junctions.find((id) => s.demand.get(id) > 0) || junctions[0];
    out.push(step(2, tr('हर जंक्शन की मांग', 'Demand of every junction')));
    out.push(ln(`q (${name(first)})`, `${f(s.demand.get(first) / s.factor, 4)} × ${f(s.factor)} = <b>${f(s.demand.get(first), 3)} L/s</b>`));
    out.push(table([tr('जंक्शन', 'Junction'), tr('ज़मीन (m)', 'Ground (m)'), tr('औसत मांग (L/s)', 'Average (L/s)'), tr('पीक मांग q (L/s)', 'Peak q (L/s)')],
      junctions.map((id) => s.byId.get(id)).sort(byLabel).map((x) => [name(x.id), f(x.elevation), f(s.demand.get(x.id) / s.factor, 4), f(s.demand.get(x.id), 3)])));
    out.push(ln(tr('कुल पीक मांग Σq', 'All peak demands Σq'), `<b>${f(total, 3)} L/s</b>`));

    // 3 constants
    out.push(step(3, tr('हर पाइप का स्थिरांक r', 'The constant r of every pipe')));
    const big = pipes.reduce((a, e) => (!a || Math.abs(q(e)) > Math.abs(q(a)) ? e : a), null);
    out.push(p(HW ? tr('Hazen-Williams सूत्र में एक पाइप के लिए सिर्फ़ Q बदलता है। बाकी सब एक बार r में रख लिया। Q यहाँ L/s में है।', 'In the formula of Hazen-Williams only Q changes for a pipe. All the rest is put into r once. Q is in L/s here.')
      : tr('Darcy-Weisbach सूत्र में Q और घर्षण गुणांक f बदलते हैं। बाकी सब एक बार r में रख लिया। Q यहाँ L/s में है।', 'In the formula of Darcy-Weisbach Q and the friction factor f change. All the rest is put into r once. Q is in L/s here.')));
    out.push(ln('h', HW ? 'r × Q<sup>1.852</sup>' : 'r × f × Q<sup>2</sup>'));
    out.push(ln('r', HW ? fr('10.67 × L′', 'C<sup>1.852</sup> × D<sup>4.8704</sup> × 1000<sup>1.852</sup>') : fr('8 × L′', 'π<sup>2</sup> × 9.80665 × D<sup>5</sup> × 1000<sup>2</sup>')));
    if (!HW) out.push(ln('f (Re ≥ 4000)', `${fr('0.25', '[log<sub>10</sub>(e / 3.7 D + 5.74 / Re<sup>0.9</sup>)]<sup>2</sup>')}, &nbsp; Re = ${fr('4 Q', 'π D ν')}, &nbsp; ν = 1.004 × 10<sup>−6</sup> m²/s`));
    if (big) {
      out.push(sub(`${tr('उदाहरण', 'Example')}: ${esc(big.label)}`));
      out.push(ln('L′', `${f(big.L)} × ${f(s.allowance)} = ${f(big.Lc)} m`));
      out.push(ln('r', `${HW ? fr(`10.67 × ${f(big.Lc)}`, `${f(big.C, 0)}<sup>1.852</sup> × ${f(big.D, 4)}<sup>4.8704</sup> × 1000<sup>1.852</sup>`) : fr(`8 × ${f(big.Lc)}`, `π<sup>2</sup> × 9.80665 × ${f(big.D, 4)}<sup>5</sup> × 1000<sup>2</sup>`)} = <b>${sig(big.r)}</b>`));
    }
    if (pipes.some((e) => Math.abs(e.D * 1000 - e.nominal) > 0.05)) out.push(p(tr('HDPE पाइप का नाम बाहरी व्यास से होता है, इसलिए गणना में अंदर का व्यास D लिया है।', 'An HDPE pipe is named by its outside diameter, so the inside diameter D is used.')));
    if (pipes.some((e) => e.k)) out.push(p(tr('जिन पाइपों का अपना घाटा गुणांक K है, उनमें h में k × Q² और जुड़ता है (k आख़िरी कॉलम में)।', 'Pipes with a loss coefficient K of their own have k × Q² added to h (k in the last column).')));
    const anyK = pipes.some((e) => e.k);
    out.push(table([tr('पाइप', 'Pipe'), tr('से → तक', 'From → to'), 'Ø (mm)', 'D (m)', 'L (m)', 'L′ (m)', HW ? 'C' : 'e (mm)', 'r'].concat(anyK ? ['k'] : []),
      pipes.map((e) => [esc(e.label), `${name(e.from)} → ${name(e.to)}`, f(e.nominal, 0), f(e.D, 4), f(e.L, 1), f(e.Lc, 1), HW ? f(e.C, 0) : f(e.eps, 3), sig(e.r)].concat(anyK ? [sig(e.k)] : []))));
    others.forEach((e) => out.push(ln(esc(e.label), e.type === 'pump' ? `${tr('पंप', 'pump')}: ${tr('उठान', 'lift')} = ${f(e.H0)} − ${sig(e.a)} × Q<sup>2</sup>` : `${tr('खुला वॉल्व', 'open valve')}: h = ${sig(e.r)} × Q<sup>2</sup>`)));

    // 4 first assumption
    const at = new Map(s.order.map((id) => [id, []])), links = (id) => at.get(id);
    s.els.forEach((e) => { at.get(e.from).push(e); at.get(e.to).push(e); });
    const zero = new Set(s.loops.map((l) => l.steps[0].e)), byValve = new Set(s.prv.concat(s.fcv).flatMap((l) => [l.from, l.to])), joint = junctions.filter((id) => !byValve.has(id)).sort((a, b) => links(b).length - links(a).length)[0];
    out.push(step(4, tr('पहले बहाव मान लेना', 'Assuming the flows')));
    out.push(p(zero.size ? tr(`हर लूप में एक पाइप को पहले बंद माना (बहाव 0)। अब पानी के जाने का एक ही रास्ता बचता है, इसलिए हर पाइप का बहाव = उसके आगे के सभी जंक्शनों की मांग। इससे हर जंक्शन पर "जितना आया = जितना गया + मांग" पूरा होता है।`,
      `In every loop one pipe is taken as shut at first (flow 0). Water then has one way only, so the flow of a pipe is the demand of all junctions beyond it. With that, "what comes in = what goes out + demand" holds at every junction.`)
      : tr('यहाँ कोई लूप नहीं है: पानी के जाने का एक ही रास्ता है, इसलिए हर पाइप का बहाव = उसके आगे के सभी जंक्शनों की मांग। यही अंतिम बहाव है।', 'There is no loop here: water has one way only, so the flow of a pipe is the demand of all junctions beyond it. These are the final flows.')));
    out.push(p(tr('निशान: बहाव पाइप की "से → तक" दिशा में हो तो +, उल्टा हो तो −।', 'Sign: + where the water runs "from → to" of the pipe, − where it runs the other way.')));
    const held = (id) => s.fcv.reduce((a, l) => a + (l.to === id ? settingOf(l) : 0) - (l.from === id ? settingOf(l) : 0), 0) + s.prv.reduce((a, l) => a + (l.to === id ? s.flow.get(l.id) : 0) - (l.from === id ? s.flow.get(l.id) : 0), 0);
    const balance = (id, of) => links(id).reduce((a, e) => a + (e.to === id ? of(e) : -of(e)), held(id));
    if (joint) {
      const terms = (sign) => links(joint).map((e) => [e, (e.to === joint ? 1 : -1) * q0(e)]).filter((x) => Math.sign(x[1]) === sign).map(([e, v]) => `${f(Math.abs(v), 3)} (${esc(e.label)})`).join(' + ') || '0';
      out.push(sub(`${tr('उदाहरण', 'Example')}: ${name(joint)}`), ln(tr('आया', 'Comes in'), terms(1)), ln(tr('गया + मांग', 'Goes out + demand'), `${terms(-1)} + ${f(s.demand.get(joint), 3)} (q)`));
    }
    out.push(table([tr('पाइप', 'Pipe'), tr('से → तक', 'From → to'), tr('माना हुआ बहाव Q₀ (L/s)', 'Assumed flow Q₀ (L/s)')], els.map((e) => [esc(e.label), `${name(e.from)} → ${name(e.to)}`, zero.has(e) && !q0(e) ? tr('0 (बंद माना)', '0 (taken as shut)') : f(q0(e), 3)])));

    // 5 loops
    if (s.loops.length) {
      out.push(step(5, tr('लूप का सुधार', 'Correcting the loops')));
      out.push(p(tr('लूप में एक चक्कर लगाकर उसी जगह लौटें तो घाटों का जोड़ 0 होना चाहिए। माने हुए बहाव में वह 0 नहीं होता, इसलिए लूप के हर पाइप के बहाव में ΔQ जोड़ते हैं। एक के बाद एक सारे लूप करने पर एक चक्र पूरा होता है। चक्र तब तक दोहराते हैं जब तक ΔQ और Σh लगभग 0 न हो जाएँ।',
        'Going round a loop and back to the same place, the losses must add up to 0. With the assumed flows they do not, so ΔQ is added to the flow of every pipe of the loop. All loops one after another make one pass. The passes are repeated until ΔQ and Σh are nearly 0.')));
      out.push(ln('ΔQ', `− ${fr('Σ h', `Σ (${n} × h / Q)`)}`));
      // The first pass loop by loop, in the order of the hand: the first loop starts with the flows of step 4 as they are
      const full = s.loops.length <= 12 ? s.loops.length : 5, levelOf = (x) => (x.dir > 0) === (x.e.from === s.DATUM);
      out.push(p(tr(`पहला चक्र लूप दर लूप (${full < s.loops.length ? `${s.loops.length} में से पहले ${full} पूरे` : 'सभी पूरे'})। हर लूप में वही Q लें जो पिछले लूप के बाद बना।`,
        `The first pass, loop by loop (${full < s.loops.length ? `the first ${full} of ${s.loops.length} in full` : 'all in full'}). Every loop takes the Q left by the loop before it.`)));
      s.loops.slice(0, full).forEach((l, i) => {
        const rows = l.steps.map((x, k) => Object.assign({ x: l.first.q[k], h: x.dir * x.e.loss(l.first.q[k]), g: x.e.slope(l.first.q[k]) }, x)), some = rows.find((r) => r.x && r.e.type === 'pipe');
        out.push('<div class="keep">', sub(`${tr('लूप', 'Loop')} ${i + 1}`));
        if (some && i < 2) out.push(ln(`h (${esc(some.e.label)})`, `${lossText(some.e, some.x)} = ${f(Math.abs(some.h), 4)} m`), ln(`${n} × h / Q (${esc(some.e.label)})`, HW && !some.e.k ? `1.852 × ${f(Math.abs(some.h), 4)} / ${f(Math.abs(some.x), 3)} = ${f(some.g, 5)}` : f(some.g, 5)));
        out.push(table([tr('पाइप', 'Pipe'), tr('लूप में दिशा', 'Way round'), 'r', tr('Q, लूप की दिशा में', 'Q, along the loop'), 'h (m)', `${n} h / Q`, tr('नया Q = Q + ΔQ', 'New Q = Q + ΔQ')],
          rows.map((r) => (r.e.source ? [`${tr('पानी का तल', 'Water level')}, ${name(r.e.source)}`, levelOf(r) ? tr('यहाँ से शुरू', 'starts here') : tr('यहाँ ख़त्म', 'ends here'), '', '', f(r.h, 4), '', '']
            : [esc(r.e.label), r.dir > 0 ? tr('सीधी', 'as drawn') : tr('उल्टी', 'reversed'), r.e.r === undefined ? tr('पंप', 'pump') : sig(r.e.r), f(r.dir * r.x, 3), f(r.h, 4), f(r.g, 5), f(r.dir * r.x + l.first.dq, 3)]))
            .concat([[`<b>${tr('जोड़', 'Sum')}</b>`, '', '', '', `<b>${f(l.first.h, 4)}</b>`, `<b>${f(l.first.s, 5)}</b>`, '']])));
        out.push(ln('ΔQ', `− (${f(l.first.h, 4)}) / ${f(l.first.s, 5)} = <b>${f(l.first.dq, 3)} L/s</b>`), '</div>');
      });
      const last = s.passes.length, keep = s.passes.filter((x) => x.no <= 5 || [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].includes(x.no) || x.no === last);
      out.push(sub(tr('चक्र दर चक्र', 'Pass by pass')), table([tr('चक्र', 'Pass'), tr('सबसे बड़ा |Σh| (m)', 'Largest |Σh| (m)'), tr('सबसे बड़ा |ΔQ| (L/s)', 'Largest |ΔQ| (L/s)')], keep.map((x) => [x.no, f(x.error, 4), f(x.change, 4)])));
      if (keep.length < last) out.push(p(tr(`सभी ${last} चक्र ऊपर के सूत्र से ही किए गए। तालिका में कुछ ही दिखाए हैं।`, `All ${last} passes were made with the formula above. The table shows some of them.`)));
      if (s.prv.length) out.push(p(tr(`PRV से जितना पानी निकलता है, उतनी मांग उसके पहले वाले जंक्शन पर जोड़ी जाती है।`, 'What a PRV lets through is added as a demand to the junction before it.') + (s.rounds.length > 1 ? tr(` वह बहाव बदलने पर चक्र फिर चलाए गए (कुल ${s.rounds.length} बार), जब तक वह टिक न गया।`, ` The passes were made again each time that flow changed (${s.rounds.length} times in all), until it stayed.`) : '')));
      out.push(sub(tr('सारे लूप', 'All loops')), table([tr('लूप', 'Loop'), tr('पाइप (− = उल्टी दिशा)', 'Pipes (− = reversed)'), tr('Σh, पहला चक्र (m)', 'Σh, first pass (m)'), tr('ΔQ, पहला चक्र (L/s)', 'ΔQ, first pass (L/s)'), tr('Σh, अंत में (m)', 'Σh, at the end (m)')],
        s.loops.map((l, i) => [i + 1, `<span class="lp">${l.steps.map(({ e, dir }) => (e.source ? (dir > 0) === (e.from === s.DATUM) ? `[${name(e.source)} ${f(e.H)}]` : `[−${name(e.source)} ${f(e.H)}]` : `${dir > 0 ? '' : '−'}${esc(e.label)}`)).join(', ')}</span>`, f(l.first.h, 3), f(l.first.dq, 3), f(l.last.h, 4)])));
      if (s.loops.some((l) => l.steps.some((x) => x.e.source))) out.push(p(tr('[ ] में दो जगहों के पानी के तल हैं: वहाँ लूप एक से दूसरे तक जाता है और घाटों का जोड़ दोनों तलों के अंतर के बराबर होना चाहिए।', 'In [ ] are the levels of two sources: there the loop leads from one to the other, and the losses must add up to the difference of the two levels.')));
    }

    // 6 final flows
    out.push(step(s.loops.length ? 6 : 5, tr('अंतिम बहाव, वेग और घाटा', 'Final flows, velocities and losses')));
    if (big) {
      const x = q(big);
      out.push(sub(`${tr('उदाहरण', 'Example')}: ${esc(big.label)}`));
      out.push(ln('V = Q / A', `${fr(`${f(Math.abs(x), 3)} / 1000`, `π × ${f(big.D, 4)}<sup>2</sup> / 4`)} = <b>${f(Math.abs(x) / 1000 / big.area, 3)} m/s</b>`));
      out.push(ln(HW ? 'h = r × Q<sup>1.852</sup>' : 'h = r × f × Q<sup>2</sup>', `${lossText(big, x)} = <b>${f(Math.abs(big.loss(x)), 4)} m</b>`));
    }
    out.push(table([tr('पाइप', 'Pipe'), tr('से → तक', 'From → to'), tr('Q, हाथ से (L/s)', 'Q, by hand (L/s)'), 'V (m/s)', 'h (m)', tr('Q, app (L/s)', 'Q, app (L/s)'), tr('अंतर', 'Difference')],
      els.map((e) => { const x = q(e), a = s.app.link(e.id); return [esc(e.label), `${name(e.from)} → ${name(e.to)}`, f(x, 3), e.type === 'pump' ? '–' : f(Math.abs(x) / 1000 / (Math.PI * e.D * e.D / 4), 3), f(e.loss(x), 4), f(a, 3), f(x - a, 3)]; })
        .concat(s.prv.concat(s.fcv).map((l) => { const x = s.flow.get(l.id), a = s.app.link(l.id); return [valve(l), `${name(l.from)} → ${name(l.to)}`, f(x, 3), '–', '–', f(a, 3), f(x - a, 3)]; }))));

    // 7 pressures
    out.push(step(s.loops.length ? 7 : 6, tr('तल और दबाव', 'Levels and pressures')));
    out.push(ln(tr('अगले जंक्शन का तल', 'Level at the next junction'), tr('पिछला तल − h (पानी के साथ चलें तो)', 'level before − h (going with the water)')), ln(tr('दबाव', 'Pressure'), tr('तल − ज़मीन', 'level − ground')));
    const P = (id) => s.H.get(id) - GL(id), low = junctions.reduce((a, id) => (a === null || P(id) < P(a) ? id : a), null), path = [];
    for (let id = low; s.over(id) !== s.DATUM; id = s.over(id)) path.unshift(id);
    const start = path.length ? s.over(path[0]) : low, drop = (id) => s.H.get(s.over(id)) - s.H.get(id);
    out.push(sub(`${tr('उदाहरण: सबसे कम दबाव वाला जंक्शन', 'Example: the junction with the least pressure')}, ${name(low)}`));
    if (path.length) out.push(table([tr('पाइप', 'Pipe'), tr('यहाँ तक', 'Up to'), 'h (m)', tr('तल (m)', 'Level (m)')], [[tr('शुरुआत', 'Start'), name(start), '', f(s.H.get(start), 3)]].concat(path.map((id) => [esc(s.via.get(id).label), name(id), f(drop(id), 3), f(s.H.get(id), 3)]))));
    out.push(ln(`${tr('दबाव', 'Pressure')} (${name(low)})`, `${f(s.H.get(low))} − ${f(GL(low))} = <b>${f(P(low))} m</b>${Number.isFinite(about.minP) ? ` &nbsp;(${tr('कम से कम चाहिए', 'needed at least')} ${f(about.minP, 1)} m: <b>${P(low) >= about.minP - 0.005 ? tr('ठीक', 'OK') : tr('कम है', 'TOO LOW')}</b>)` : ''}`));
    out.push(table([tr('जंक्शन', 'Junction'), tr('पिछला', 'Before it'), tr('पाइप', 'Pipe'), 'h (m)', tr('तल (m)', 'Level (m)'), tr('ज़मीन (m)', 'Ground (m)'), tr('दबाव, हाथ से (m)', 'Pressure, by hand (m)'), tr('दबाव, app (m)', 'Pressure, app (m)'), tr('अंतर', 'Difference')],
      junctions.map((id) => { const e = s.via.get(id), a = s.app.pressure(id); return [name(id), e.source ? 'PRV' : name(s.over(id)), e.source ? '' : esc(e.label), e.source ? '' : f(drop(id), 3), f(s.H.get(id), 3), f(GL(id)), f(P(id), 2), f(a, 2), f(P(id) - a, 2)]; })));

    // 8 check
    const worst = junctions.reduce((a, id) => Math.max(a, Math.abs(balance(id, q) - s.demand.get(id))), 0), given = s.outlets.filter((e) => s.level.has(e.source)).reduce((a, e) => a + q(e), 0);
    out.push(step(s.loops.length ? 8 : 7, tr('जाँच और app से मिलान', 'Check, and comparison with the app')));
    const yes = (ok) => (ok ? `<b>${tr('ठीक', 'OK')}</b>` : `<b class="bad">${tr('ठीक नहीं', 'NOT OK')}</b>`);
    out.push(table([tr('जाँच', 'Check'), tr('सबसे बड़ा अंतर', 'Largest difference'), tr('इतना तक मान्य', 'Allowed'), tr('नतीजा', 'Result')], [
      [tr('हर जंक्शन पर आया = गया + मांग', 'At every junction: comes in = goes out + demand'), `${f(worst, 4)} L/s`, '0.01 L/s', yes(worst <= 0.01)],
      [tr('टंकियों से निकला = कुल मांग', 'Given by the tanks = all demands'), `${f(given, 3)} − ${f(total, 3)} = ${f(given - total, 3)} L/s`, '0.01 L/s', yes(Math.abs(given - total) <= 0.01)],
      [tr('हर लूप में Σh = 0', 'In every loop: Σh = 0'), `${f(s.loops.reduce((a, l) => Math.max(a, Math.abs(l.last.h)), 0), 4)} m`, '0.005 m', yes(s.ok)],
      [tr('बहाव: हाथ से और app', 'Flows: by hand and app'), `${f(s.worstQ, 4)} L/s`, `${f(nearQ, 3)} L/s`, yes(s.worstQ <= nearQ)],
      [tr('दबाव: हाथ से और app', 'Pressures: by hand and app'), `${f(s.worstP, 4)} m`, `${f(nearP, 3)} m`, yes(s.worstP <= nearP)]]));

    const title = `${tr('पाइप नेटवर्क का हाथ से हल', 'Pipe network solved by hand')} (Hardy Cross)`, verdict = same
      ? tr(`हाथ का हल और app का नतीजा मिलते हैं। सबसे बड़ा अंतर: बहाव ${f(s.worstQ, 4)} L/s, दबाव ${f(s.worstP, 4)} m।`, `The solution by hand and the app agree. Largest difference: flow ${f(s.worstQ, 4)} L/s, pressure ${f(s.worstP, 4)} m.`)
      : !s.ok ? tr('लूप पूरे बंद नहीं हुए: इस शीट के बहाव अंतिम नहीं हैं।', 'The loops did not close: the flows of this sheet are not final.')
        : tr(`हाथ का हल और app का नतीजा पूरे नहीं मिलते। सबसे बड़ा अंतर: बहाव ${f(s.worstQ, 4)} L/s, दबाव ${f(s.worstP, 3)} m।`, `The solution by hand and the app do not fully agree. Largest difference: flow ${f(s.worstQ, 4)} L/s, pressure ${f(s.worstP, 3)} m.`)
          + (s.fcv.length ? tr(' यहाँ FCV लगा है: app उससे सेटिंग से ज़रा ज़्यादा जाने देता है (वॉल्व के आगे-पीछे के तल में हर 50 m अंतर पर 0.01 L/s), हाथ का हल ठीक सेटिंग लेता है।', ' There is an FCV here: the app lets a little more than its setting through (0.01 L/s for every 50 m between the levels before and behind it), the solution by hand takes the setting itself.') : '');
    return `<!doctype html><html lang="${isHi ? 'hi' : 'en'}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; object-src 'none'; base-uri 'none';"><title>${title}: ${esc(s.part.name)}</title>
<style>
@page { size: A4 portrait; margin: 11mm 12mm; }
* { box-sizing: border-box; }
body { font-family: Arial, 'Nirmala UI', 'Noto Sans Devanagari', sans-serif; max-width: 780px; margin: 8px auto; color: #000; background: #fff; font-size: 9.6pt; line-height: 1.45; }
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
<div class="toolbar"><button onclick="window.print()">🖨 ${tr('छापें / PDF', 'Print / PDF')}</button></div>
<div class="hdr"><div class="t1">${title}</div><div>${esc(about.project || '')}${about.project ? ' &nbsp;|&nbsp; ' : ''}${esc(s.part.name)}${about.stage ? ` &nbsp;|&nbsp; ${esc(about.stage)}` : ''} &nbsp;|&nbsp; WaterLite</div></div>
<div class="box${same ? '' : ' bad'}"><b>${verdict}</b><br>${tr('app से सिर्फ़ दी हुई बातें ली हैं (तल, व्यास, लंबाई, मांग, वॉल्व की हालत)। बहाव और दबाव यहाँ शुरू से निकाले हैं।', 'Only what is given was taken from the app (levels, sizes, lengths, demands, state of the valves). Flows and pressures are worked out here from the start.')}${about.allPass === false ? `<br><b class="bad">${tr('ध्यान दें: यह डिज़ाइन app की अपनी जाँच सूची में पास नहीं है।', 'Note: this design does not pass the checklist of the app.')}</b>` : ''}</div>
${out.join('\n')}
</body></html>`;
  }

  return { supplies, solve, html, peakHour, elementOf, frictionFactor };
});
