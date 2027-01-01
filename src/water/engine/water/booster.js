/**
 * A VFD booster for a tank whose height stays as it is (already built, or a new one locked by the user) and is too low: where to put it, its flow,
 * head and power, and what the network then does. It only proposes; the pump goes in when the user says so (place).
 * At the outlet of the tank where more than half of its area is short, else on the branch that holds all the short junctions.
 * The head of the tank is used: the pump adds only what is missing.
 */
(function (root, factory) {
  const need = (get, file) => () => (typeof require === 'function' ? require(file) : get());
  const api = factory({ solver: need(() => root.WaterLiteSolver, './hydraulics.js'), design: need(() => root.WL.WaterDesign, './design.js'), layout: need(() => root.WL.Layout, '../common/layout.js') });
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Booster = api;
})(typeof self !== 'undefined' ? self : this, function (parts) {
  'use strict';

  const num = (v, or = 0) => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : or);
  const EFFICIENCY = 0.75;
  /** What is held at the lowest junction: 2 m over the limit, 19 m for 17 m. */
  const MARGIN_M = 2;

  /** A booster is for these tanks alone: already built, or a new one whose staging the user has locked. The design sets the height of any other. */
  const keepsHeight = (t) => parts.design().isBuiltTank(t) || t.lockStaging === true;

  /** The tanks that feed a pump and are not of fixed height: there the height is to be raised, not a VFD put in. [] where the pump may be a VFD; null where no tank feeds it. */
  function wrongTanks(network, pump) {
    const byId = new Map(network.nodes.map((n) => [n.id, n])), next = new Map(), seen = new Set([pump.from]), ids = [pump.from];
    network.links.forEach((l) => { if (l.status !== 'closed' && l !== pump) [[l.from, l.to], [l.to, l.from]].forEach(([a, b]) => { if (!next.has(a)) next.set(a, []); next.get(a).push(b); }); });
    for (let i = 0; i < ids.length; i++) (next.get(ids[i]) || []).forEach((id) => { if (!seen.has(id)) { seen.add(id); ids.push(id); } });
    const tanks = ids.map((id) => byId.get(id)).filter((n) => n && n.type === 'tank');
    return tanks.length ? tanks.filter((t) => !keepsHeight(t)) : null;
  }

  /** The network at `factor` times its demand, every tank at 'least' | 'first' | 'full'. */
  function solveAt(network, factor, level) {
    const Solver = parts.solver();
    return Solver.solveNetwork(Object.assign({}, network, { nodes: network.nodes.map((n) => (n.type === 'junction' ? Object.assign({}, n, { demand: num(n.demand) * factor })
      : n.type === 'tank' ? Object.assign({}, n, { initialLevel: Solver.tankDepths(n)[level] }) : n)) }));
  }

  /** What is reached from a tank by open links: { ids, source: another tank or reservoir among them }, and the tree of the search. */
  function areaOf(network, tank) {
    const byId = new Map(network.nodes.map((n) => [n.id, n])), next = new Map(network.nodes.map((n) => [n.id, []]));
    network.links.forEach((l) => { if (l.status !== 'closed' && l.from !== l.to && next.has(l.from) && next.has(l.to)) { next.get(l.from).push([l.to, l]); next.get(l.to).push([l.from, l]); } });
    // Depth first without recursion: low[] finds the links whose loss cuts off what lies behind them
    const at = new Map([[tank.id, 0]]), low = new Map([[tank.id, 0]]), via = new Map(), order = [tank.id], stack = [[tank.id, 0]];
    while (stack.length) {
      const top = stack[stack.length - 1], [id] = top, list = next.get(id);
      if (top[1] < list.length) {
        const [to, l] = list[top[1]++];
        if (via.has(id) && via.get(id).l === l) continue;
        if (at.has(to)) low.set(id, Math.min(low.get(id), at.get(to)));
        else { at.set(to, order.length); low.set(to, order.length); via.set(to, { from: id, l }); order.push(to); stack.push([to, 0]); }
      } else { stack.pop(); if (stack.length) { const up = stack[stack.length - 1][0]; low.set(up, Math.min(low.get(up), low.get(id))); } }
    }
    return { ids: order, via, byId, cuts: (id) => low.get(id) === at.get(id), others: order.filter((id) => id !== tank.id && byId.get(id).type !== 'junction') };
  }

  /**
   * One proposal for each tank of fixed height with junctions below the limit at the peak hour and its lowest level:
   * { tankId, tank, place: 'outlet' | 'branch', linkId, pipe, downId, low, of, flowLps, headM, target, kw, after: { ok, least, low, most, high, speedNight } }
   * or { tankId, tank, low, why: 'shared' | 'has' } where none can be made: other sources feed the same pipes, or a VFD pump is already there.
   * cr: the limits of the design (peakFactor, minPressureM, maxPressureM, nightFactor).
   */
  function suggest(network, cr) {
    const c = cr || {}, pf = Math.max(1, num(c.peakFactor, 2.5)), minP = num(c.minPressureM, 17) || 17, maxP = num(c.maxPressureM, 28) || 28, target = minP + MARGIN_M;
    const Solver = parts.solver(), fixed = network.nodes.filter((n) => n.type === 'tank' && keepsHeight(n));
    if (!fixed.length) return [];
    const peak = solveAt(network, pf, 'least');
    if (!peak.ok) return [];
    const short = (id) => { const r = peak.nodeResults[id]; return Boolean(r && r.connected && r.pressure !== null && r.pressure < minP - 0.005); };
    const held = new Set(network.links.filter((l) => l.type === 'pump' && l.vfd === true && l.status !== 'closed').flatMap((l) => Solver.vfdArea(network, l) || []));
    return fixed.map((t) => {
      const a = areaOf(network, t), all = a.ids.filter((id) => a.byId.get(id).type === 'junction'), lows = all.filter(short), base = { tankId: t.id, tank: String(t.label || t.id), low: lows.length, of: all.length, minP };
      if (!lows.length) return null;
      if (a.others.length) return Object.assign(base, { why: 'shared' });
      if (lows.some((id) => held.has(id))) return Object.assign(base, { why: 'has' });
      // Behind each node of the tree: how many junctions, and how many of the short ones
      const size = new Map(), lowIn = new Map(), wanting = new Set(lows);
      a.ids.slice().reverse().forEach((id) => {
        size.set(id, (size.get(id) || 0) + (id === t.id ? 0 : 1)); lowIn.set(id, (lowIn.get(id) || 0) + (wanting.has(id) ? 1 : 0));
        const v = a.via.get(id);
        if (v) { size.set(v.from, (size.get(v.from) || 0) + size.get(id)); lowIn.set(v.from, (lowIn.get(v.from) || 0) + lowIn.get(id)); }
      });
      const cut = lows.length * 2 > all.length ? null : a.ids.filter((id) => id !== t.id && a.via.get(id).from !== t.id && a.via.get(id).l.type === 'pipe' && a.cuts(id) && lowIn.get(id) === lows.length && size.get(id) * 2 <= all.length)
        .sort((x, y) => size.get(x) - size.get(y))[0];
      let behind = all;
      const s = Object.assign(base, { place: 'outlet', target });
      if (cut) {
        const inside = new Set([cut]);
        a.ids.forEach((id) => { const v = a.via.get(id); if (v && inside.has(v.from)) inside.add(id); });
        behind = all.filter((id) => inside.has(id));
        const l = a.via.get(cut).l;
        Object.assign(s, { place: 'branch', linkId: l.id, pipe: String(l.label || l.id), downId: cut });
      }
      const least = behind.reduce((m, id) => { const r = peak.nodeResults[id]; return r && r.connected ? Math.min(m, r.pressure) : m; }, Infinity);
      s.flowLps = Number(behind.reduce((q, id) => q + num(a.byId.get(id).demand) * pf, 0).toFixed(2));
      if (!(s.flowLps > 0)) return null;
      s.headM = Math.max(1, Math.ceil((target - least) * 2 - 1e-6) / 2);
      s.kw = Number((9.81 * s.flowLps * s.headM / 1000 / EFFICIENCY).toFixed(2));
      s.after = check(network, s, { pf, minP, maxP, night: Math.min(pf, num(c.nightFactor, 0.35) || 0.35) });
      return s;
    }).filter(Boolean);
  }

  /** The network with the pump in it, at the peak and at night with a full tank. */
  function check(network, s, o) {
    const net = Object.assign({}, network, { nodes: network.nodes.map((n) => Object.assign({}, n)), links: network.links.map((l) => Object.assign({}, l)) }), pump = place(net, s);
    const peak = pump && solveAt(net, o.pf, 'least'), night = pump && solveAt(net, o.night, 'full');
    if (!peak || !peak.ok || !night.ok) return { ok: false };
    const own = areaOf(net, net.nodes.find((n) => n.id === s.tankId)).ids.filter((id) => network.nodes.some((n) => n.id === id && n.type === 'junction'));
    const of = (r) => own.map((id) => r.nodeResults[id]).filter((x) => x && x.connected).map((x) => x.pressure), p = of(peak), q = of(night);
    return { ok: true, least: Math.min(...p), low: p.filter((x) => x < o.minP - 0.005).length, most: Math.max(...p, ...q), high: q.filter((x, i) => Math.max(x, p[i]) > o.maxP + 0.005).length, speedNight: (night.linkResults[pump.id] || {}).speed };
  }

  /** Puts the pump of a proposal into the network and gives it back, or null. At an outlet all the pipes of the tank start behind it. */
  function place(network, s) {
    const tank = network.nodes.find((n) => n.id === s.tankId), Layout = parts.layout();
    if (!tank) return null;
    const names = new Set(network.links.map((l) => l.label)), ids = new Set(network.links.map((l) => l.id).concat(network.nodes.map((n) => n.id)));
    let no = 1;
    while (names.has(`VFD-${no}`) || ids.has(`VFD_${no}`) || ids.has(`N_VFD_${no}`)) no++;
    const device = { id: `VFD_${no}`, type: 'pump', label: `VFD-${no}`, designFlow: s.flowLps, designHead: s.headM, efficiency: EFFICIENCY, vfd: true, vfdTarget: s.target, dutyAuto: true, status: 'open' };
    if (s.place === 'branch') return Layout.insertInPipe(network, s.linkId, device, s.downId) ? network.links[network.links.length - 1] : null;
    const out = network.links.filter((l) => l.status !== 'closed' && l.from !== l.to && (l.from === tank.id || l.to === tank.id));
    if (!out.length) return null;
    if (out.length === 1 && out[0].type === 'pipe') return Layout.insertInPipe(network, out[0].id, device, out[0].from === tank.id ? out[0].to : out[0].from) ? network.links[network.links.length - 1] : null;
    const labels = new Set(network.nodes.map((n) => n.label));
    let j = network.nodes.length + 1;
    while (labels.has(`J-${j}`)) j++;
    const node = { id: `N_${device.id}`, type: 'junction', label: `J-${j}`, x: tank.x + 8, y: tank.y + 8, elevation: Layout.groundAt(tank), demand: 0 };
    ['zone', 'dma'].forEach((k) => { if (tank[k] !== undefined) node[k] = tank[k]; });
    network.nodes.push(node);
    out.forEach((l) => { if (l.from === tank.id) l.from = node.id; else l.to = node.id; });
    const pump = Object.assign(device, { from: tank.id, to: node.id });
    network.links.push(pump);
    return pump;
  }

  return { suggest, place, wrongTanks };
});
