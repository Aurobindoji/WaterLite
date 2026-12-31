/**
 * WaterLite network -> WaterGEMS model (.wtg). WaterGEMS alone writes its files, so the desktop app hands the network as a "job" to
 * wtg_writer.exe (wtg_writer/), which has the WaterGEMS of this PC make the model, compute it and give back its results.
 * Here: what goes into the job, what cannot go, and the comparison of the two solutions.
 */
(function (root, factory) {
  const need = (key, file) => () => (typeof require === 'function' ? require(file) : (key === 'Solver' ? root.WaterLiteSolver : root.WL[key]));
  const api = factory({ solver: need('Solver', '../engine/water/hydraulics.js'), hand: need('HandSolution', '../engine/water/hand_solution.js'), epanet: need('Epanet', './epanet_io.js') });
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.WaterGems = api;
})(typeof self !== 'undefined' ? self : this, function (parts) {
  'use strict';

  const num = (v, or = 0) => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : or);
  const G = 9.80665;

  /** Why this network cannot go to WaterGEMS yet: { hi, en }, or null. A model without its pumps or valves would be a wrong one. */
  function stopOf(network) {
    const nodes = (network && network.nodes) || [], links = (network && network.links) || [], count = (f) => links.filter(f).length;
    if (!links.some((l) => l.type === 'pipe') || !nodes.some((n) => n.type === 'junction')) return { hi: 'नेटवर्क में पाइप या जंक्शन नहीं है।', en: 'The network has no pipes or no junctions.' };
    if (!nodes.some((n) => n.type === 'tank' || n.type === 'reservoir')) return { hi: 'नेटवर्क में टंकी या स्रोत नहीं है।', en: 'The network has no tank or source.' };
    const formula = (network.settings && network.settings.formula) || network.formula || 'HW';
    const pumps = count((l) => l.type === 'pump'), valves = count((l) => l.type === 'valve'), oneWay = count((l) => l.type === 'pipe' && l.checkValve);
    const hi = [], en = [];
    if (pumps) { hi.push(`${pumps} पंप`); en.push(`${pumps} pump(s)`); }
    if (valves) { hi.push(`${valves} वाल्व (PRV/FCV…)`); en.push(`${valves} valve(s) (PRV/FCV…)`); }
    if (oneWay) { hi.push(`${oneWay} चेक वाल्व वाले पाइप`); en.push(`${oneWay} pipe(s) with a check valve`); }
    if (formula === 'DW') { hi.push('Darcy-Weisbach सूत्र'); en.push('the Darcy-Weisbach formula'); }
    if (!hi.length) return null;
    return { hi: `इस नेटवर्क में ${hi.join(', ')} है, जो .wtg में अभी नहीं जाता। EPANET .INP एक्सपोर्ट करके WaterGEMS में खोलें।`, en: `This network has ${en.join(', ')}, which cannot go into a .wtg yet. Export the EPANET .INP and open that in WaterGEMS.` };
  }

  /**
   * The job for wtg_writer. factor: that of the design, for its peak hour (the junctions keep their mean demand, the factor goes beside
   * them, tanks at their lowest level); null where no design stands: demands and levels as written, as the screen shows them then.
   * results: WaterLite's own solution of the same hour. Losses at bends and valves, a share of the friction in WaterLite, become
   * a coefficient K of each pipe, taken at the flow of that hour; so length and C stay as they are.
   */
  function jobOf(network, factor) {
    const Solver = parts.solver(), peak = num(factor) >= 1, peakFactor = peak ? num(factor) : 1, results = peak ? parts.hand().peakHour(network, peakFactor) : Solver.solveNetwork(network);
    const share = Solver.pipeLossFactor(network) - 1, place = parts.epanet().placer(network), xy = (p) => { const q = place(p); return [Number(q.x.toFixed(3)), Number(q.y.toFixed(3))]; };
    const byId = new Map(network.nodes.map((n) => [n.id, n])), LR = (results.ok && results.linkResults) || {};
    const nodes = network.nodes.filter((n) => ['junction', 'tank', 'reservoir'].includes(n.type)).map((n) => {
      const [x, y] = xy(n), o = { id: String(n.id), type: n.type, label: String(n.label || n.id), x, y, elev: num(n.type === 'reservoir' ? n.head ?? n.elevation : n.elevation, n.type === 'reservoir' ? 100 : 0) };
      if (n.type === 'junction') o.demand = num(n.demand);
      if (n.type === 'tank') {
        const d = Solver.tankDepths(n), least = d.least;
        // One millimetre above the lowest level: at that level itself the tank is shut
        Object.assign(o, { least, first: Math.max(peak ? 0 : d.first, least + 0.001), full: Math.max(d.full, least + 0.01), dia: num(n.diameter, 12) });
      }
      return o;
    });
    const there = new Set(nodes.map((n) => n.id));
    const pipes = network.links.filter((l) => l.type === 'pipe' && there.has(String(l.from)) && there.has(String(l.to)) && l.from !== l.to).map((l) => {
      const inner = Solver.effectivePipeInnerDiaMm(l), D = inner / 1000, area = Math.PI * D * D / 4, C = Math.max(num(l.roughness, 130), 10), length = Math.max(num(l.length, 100), 0.01);
      const q = Math.max(Math.abs(num(LR[l.id] && LR[l.id].flowLps)) / 1000, 0.01 * area), v = q / area; // hardly any flow: K for 0.01 m/s
      const k = Math.max(0, num(l.minorLoss)) + share * 10.67 * length * q ** 1.852 / (C ** 1.852 * D ** 4.8704) * 2 * G / (v * v);
      const a = byId.get(l.from), b = byId.get(l.to), far = (p) => Math.hypot(p.x - a.x, p.y - a.y), bends = Array.isArray(l.vertices) && l.vertices.length > 2 ? l.vertices.slice(1, -1) : []; // its ends are the nodes
      if (bends.length && far(l.vertices[0]) > far(l.vertices[l.vertices.length - 1])) bends.reverse(); // drawn from the other end
      const hdpe = Solver.isHdpePipe(l);
      return { id: String(l.id), label: String(l.label || l.id), from: String(l.from), to: String(l.to), points: [a, ...bends, b].map(xy), length, inner, c: C, k: Number(k.toFixed(6)), closed: l.status === 'closed',
        material: String(l.material || (hdpe ? 'HDPE' : 'DI')), note: `${hdpe ? 'OD' : 'DN'} ${num(l.diameter, 110)} mm, ${share > 0 ? `minor losses ${Number((share * 100).toFixed(2))} % of friction at the computed flow` : 'no minor losses added'}` };
    });
    return { job: { title: String(network.name || 'WaterLite'), peakFactor, nodes, pipes }, results };
  }

  /**
   * Both solutions side by side. said: { computed, head: { id: m }, flow: { id: L/s } } from WaterGEMS, results: those of jobOf.
   * { ok, nodes, dHead (m) at, dFlow (L/s) in, least: { mine, theirs, at }, missing } or null where there is nothing to compare.
   */
  function compare(network, results, said) {
    if (!said || !said.computed || !results || !results.ok) return null;
    const out = { nodes: 0, dHead: 0, at: '', dFlow: 0, in: '', missing: 0, least: null };
    network.nodes.filter((n) => n.type === 'junction').forEach((n) => {
      const mine = results.nodeResults[n.id], theirs = said.head[n.id], h = theirs === null || theirs === undefined ? null : Number(theirs);
      if (!mine || !mine.connected || mine.head === null) return;
      if (h === null) { out.missing++; return; }
      const d = Math.abs(mine.head - h), p = h - num(n.elevation);
      out.nodes++;
      if (d > out.dHead) { out.dHead = d; out.at = String(n.label || n.id); }
      if (!out.least || p < out.least.theirs) out.least = { theirs: p, mine: mine.head - num(n.elevation), at: String(n.label || n.id) };
    });
    network.links.filter((l) => l.type === 'pipe').forEach((l) => {
      const mine = results.linkResults[l.id], theirs = said.flow[l.id];
      if (!mine || theirs === null || theirs === undefined) return;
      const d = Math.abs(num(mine.flowLps) - Number(theirs));
      if (d > out.dFlow) { out.dFlow = d; out.in = String(l.label || l.id); }
    });
    if (!out.nodes) return null;
    // 5 cm, or 1 L/s in a thousand: what the two ways of ending an iteration leave open is far below
    const most = Math.max(...Object.values(said.flow).map((q) => Math.abs(Number(q) || 0)), 1);
    out.ok = !out.missing && out.dHead <= 0.05 && out.dFlow <= Math.max(0.05, most / 1000);
    return out;
  }

  /** What to say about it: { hi, en }. factor: as given to jobOf. */
  function reportOf(c, said, factor) {
    const peak = num(factor) >= 1, hour = peak ? { hi: `पीक घंटे (×${factor}) में`, en: `at the peak hour (×${factor})` } : { hi: 'जंक्शनों पर लिखी मांग पर (डिज़ाइन नहीं चला है या बाद में कुछ बदला है, इसलिए पीक फ़ैक्टर नहीं लगा)', en: 'at the demand written on the junctions (no peak factor: the design has not been run, or something changed after it)' };
    if (!c) return { hi: '⚠ WaterGEMS में मॉडल हल नहीं हुआ, इसलिए मिलान नहीं हुआ। मॉडल WaterGEMS में खोलकर Compute करें और संदेश देखें।', en: `⚠ WaterGEMS did not compute the model, so nothing was compared. Open it in WaterGEMS, press Compute and read its messages.${said && said.note ? ` (${said.note})` : ''}` };
    const m = (v) => v.toFixed(2), big = `${m(c.dHead)} m`, q = `${m(c.dFlow)} L/s`;
    if (c.ok) return { hi: `${hour.hi} दोनों मेल खाते हैं: सबसे कम दाब WaterGEMS ${m(c.least.theirs)} मी, WaterLite ${m(c.least.mine)} मी (${c.least.at})।`, en: `Both agree ${hour.en}: least pressure ${m(c.least.theirs)} m in WaterGEMS, ${m(c.least.mine)} m in WaterLite (${c.least.at}).` };
    return { hi: `⚠ ${hour.hi} मिलान में फ़र्क है: दाब ${big} तक (${c.at || '—'}), प्रवाह ${q} तक (${c.in || '—'})${c.missing ? `, ${c.missing} जंक्शनों का नतीजा WaterGEMS ने नहीं दिया` : ''}।`, en: `⚠ The two differ ${hour.en}: pressure by up to ${big} (${c.at || '—'}), flow by up to ${q} (${c.in || '—'})${c.missing ? `, ${c.missing} junction(s) without a result in WaterGEMS` : ''}.` };
  }

  /** The words for a failure of wtg_writer, by its code. */
  function failureOf(r) {
    const e = String((r && r.error) || 'unknown');
    if (r && r.code === 'not_found') return { hi: 'इस PC पर WaterGEMS नहीं मिला। .wtg केवल WaterGEMS वाले PC पर बनती है। यहाँ EPANET .INP एक्सपोर्ट करें, वह WaterGEMS में खुल जाती है।', en: 'WaterGEMS was not found on this PC, and only WaterGEMS can write a .wtg. Export the EPANET .INP instead: WaterGEMS opens it.' };
    if (r && r.code === 'licence') return { hi: `WaterGEMS का लाइसेंस नहीं मिला। WaterGEMS एक बार खोलकर साइन-इन जाँचें। (${e})`, en: `WaterGEMS gave no licence. Open WaterGEMS once and check the sign-in. (${e})` };
    if (r && r.code === 'unsupported') return { hi: `WaterGEMS के इस संस्करण में यह तरीका नहीं चलता। EPANET .INP एक्सपोर्ट करें। (${e})`, en: `This version of WaterGEMS cannot be used in this way. Export the EPANET .INP instead. (${e})` };
    if (e === 'desktop') return { hi: '.wtg केवल इंस्टॉल किए हुए WaterLite ऐप से बनती है, ब्राउज़र से नहीं।', en: 'A .wtg can be written by the installed WaterLite only, not in a browser.' };
    return { hi: `.wtg नहीं बनी: ${e}`, en: `The .wtg was not written: ${e}` };
  }

  return { stopOf, jobOf, compare, reportOf, failureOf };
});
