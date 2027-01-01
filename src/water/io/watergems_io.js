/**
 * WaterLite network -> WaterGEMS model (.wtg). WaterGEMS alone writes its files, so the desktop app hands the network as a "job" to
 * wtg_writer.exe (wtg_writer/), which has the WaterGEMS of this PC make the model, compute it and give back its results.
 * Here: what goes into the job, what cannot go, and the comparison of the two solutions.
 */
(function (root, factory) {
  const need = (key, file) => () => (typeof require === 'function' ? require(file) : (key === 'Solver' ? root.WaterLiteSolver : root.WL[key]));
  const api = factory({ solver: need('Solver', '../engine/water/hydraulics.js'), hand: need('HandSolution', '../engine/water/hand_solution.js'), epanet: need('Epanet', './epanet_io.js'), sim: need('WaterSim', '../engine/water/simulate.js') });
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.WaterGems = api;
})(typeof self !== 'undefined' ? self : this, function (parts) {
  'use strict';

  const num = (v, or = 0) => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : or);
  const G = 9.80665;

  /** Why this network cannot go to WaterGEMS yet: { hi, en }, or null. */
  function stopOf(network) {
    const nodes = (network && network.nodes) || [], links = (network && network.links) || [];
    if (!links.some((l) => l.type === 'pipe') || !nodes.some((n) => n.type === 'junction')) return { hi: 'नेटवर्क में पाइप या जंक्शन नहीं है।', en: 'The network has no pipes or no junctions.' };
    if (!nodes.some((n) => n.type === 'tank' || n.type === 'reservoir')) return { hi: 'नेटवर्क में टंकी या स्रोत नहीं है।', en: 'The network has no tank or source.' };
    const formula = (network.settings && network.settings.formula) || network.formula || 'HW';
    if (formula === 'DW') return { hi: 'इस नेटवर्क में Darcy-Weisbach सूत्र है, जो .wtg में अभी नहीं जाता। EPANET .INP एक्सपोर्ट करके WaterGEMS में खोलें।', en: 'This network uses the Darcy-Weisbach formula, which cannot go into a .wtg yet. Export the EPANET .INP and open that in WaterGEMS.' };
    return null;
  }

  /**
   * The job for wtg_writer. factor: that of the design, for its peak hour (the junctions keep their mean demand, the factor goes beside
   * them, tanks at their lowest level); null where no design stands: demands and levels as written, as the screen shows them then.
   * results: WaterLite's own solution of the same hour. Losses at bends and valves, a share of the friction in WaterLite, become
   * a coefficient K of each pipe, taken at the flow of that hour; so length and C stay as they are.
   * day: { pattern, fillHours, extraLoads, fireNodes, fireStartHour } of the simulation, for a second scenario of 24 hours; without it there is none.
   */
  function jobOf(network, factor, day) {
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
    const bendsOf = (l) => {
      const a = byId.get(l.from), far = (p) => Math.hypot(p.x - a.x, p.y - a.y), bends = Array.isArray(l.vertices) && l.vertices.length > 2 ? l.vertices.slice(1, -1) : []; // its ends are the nodes
      if (bends.length && far(l.vertices[0]) > far(l.vertices[l.vertices.length - 1])) bends.reverse(); // drawn from the other end
      return bends;
    };
    const pipes = network.links.filter((l) => l.type === 'pipe' && there.has(String(l.from)) && there.has(String(l.to)) && l.from !== l.to).map((l) => {
      const inner = Solver.effectivePipeInnerDiaMm(l), D = inner / 1000, area = Math.PI * D * D / 4, C = Math.max(num(l.roughness, 130), 10), length = Math.max(num(l.length, 100), 0.01);
      const q = Math.max(Math.abs(num(LR[l.id] && LR[l.id].flowLps)) / 1000, 0.01 * area), v = q / area; // hardly any flow: K for 0.01 m/s
      const k = Math.max(0, num(l.minorLoss)) + share * 10.67 * length * q ** 1.852 / (C ** 1.852 * D ** 4.8704) * 2 * G / (v * v);
      const hdpe = Solver.isHdpePipe(l);
      return { id: String(l.id), label: String(l.label || l.id), from: String(l.from), to: String(l.to), points: [byId.get(l.from), ...bendsOf(l), byId.get(l.to)].map(xy), length, inner, c: C, k: Number(k.toFixed(6)), closed: l.status === 'closed', oneWay: Boolean(l.checkValve),
        material: String(l.material || (hdpe ? 'HDPE' : 'DI')), note: `${hdpe ? 'OD' : 'DN'} ${num(l.diameter, 110)} mm, ${share > 0 ? `minor losses ${Number((share * 100).toFixed(2))} % of friction at the computed flow` : 'no minor losses added'}` };
    });
    // WaterGEMS has a pump or a valve as a node: it stands between two pipes of 1 m that lose next to nothing
    const devices = [], join = (key, label, from, to, before, after, name) => ['enters', 'leaves'].forEach((side, i) => pipes.push({ id: `${key}/${i ? 'out' : 'in'}`, label: `${label} ${i ? 'out' : 'in'}`, from: i ? key : from, to: i ? to : key,
      points: i ? after : before, length: 1, inner: 600, c: 140, k: 0, closed: false, oneWay: false, material: 'DI', note: `Connection of ${name}, 1 m, not a pipe of the network`, [side]: key }));
    network.links.filter((l) => (l.type === 'pump' || l.type === 'valve') && there.has(String(l.from)) && there.has(String(l.to)) && l.from !== l.to).forEach((l) => {
      const a = byId.get(l.from), b = byId.get(l.to), bends = bendsOf(l), m = bends.length >> 1, mid = bends[m] || { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, [x, y] = xy(mid);
      const key = `device ${l.id}`, label = String(l.label || l.id), o = { id: String(l.id), key, label, x, y, elev: num(b.elevation), closed: l.status === 'closed', note: '' };
      if (l.type === 'pump') { // the curve of WaterLite, H = H0 - a Q^2, by three of its points
        const h1 = Math.max(num(l.designHead, 20) || 20, 0.1), q1 = Math.max(num(l.designFlow, 20) || 20, 0.01), h0 = num(l.shutoffHead) > h1 ? num(l.shutoffHead) : h1 * 4 / 3, fall = (h0 - h1) / (q1 * q1);
        const q2 = (q1 + Math.sqrt(h0 / fall)) / 2, eff = num(l.efficiency) || 0.75;
        Object.assign(o, { type: 'pump', h0, h1, q1, q2, h2: h0 - fall * q2 * q2, speed: l.vfd === true && LR[l.id] && LR[l.id].speed !== undefined ? Math.max(0.01, LR[l.id].speed) : 1, note: l.vfd === true ? `VFD: its speed holds ${Solver.vfdTarget(l)} m at the lowest junction behind it` : '', efficiency: Math.min(Math.max(eff > 1 ? eff : eff * 100, 10), 100) });
      } else {
        const type = l.valveType === 'FCV' ? 'FCV' : l.valveType === 'PRV' ? 'PRV' : 'open';
        // The PRV holds a level: that of the junction behind it and the pressure set for it
        Object.assign(o, { type, dia: num(l.diameter, 150), k: 0.2, setting: type === 'FCV' ? num(l.setting, 20) || 20 : num(b.elevation) + num(l.setting, 25), note: type === 'PRV' ? `Set to ${num(l.setting, 25)} m of pressure at ${b.label || b.id}` : '' });
      }
      devices.push(o);
      join(key, label, String(l.from), String(l.to), [a, ...bends.slice(0, m), mid].map(xy), [mid, ...bends.slice(m + 1), b].map(xy), label);
    });
    const job = { title: String(network.name || 'WaterLite'), scenario: peak ? 'Peak Hour' : 'Demand as Written', peakFactor, nodes, devices, pipes };
    if (day) job.day = dayOf(job, network, day);
    return { job, results };
  }

  /** The scenario of 24 hours, as the EPANET file has it: adds to the job the sources that fill the tanks and gives back the rest. */
  function dayOf(job, network, day) {
    const Solver = parts.solver(), pattern = Array.isArray(day.pattern) && day.pattern.length === 24 ? day.pattern.map((v) => Math.max(0, num(v))) : Array(24).fill(1);
    const adds = (list) => (list || []).filter((x) => num(x.lps) > 0), extra = adds(day.extraLoads), fire = adds(day.fireNodes);
    const fill = parts.epanet().fillings(network, pattern, day.fillHours, extra), at = new Map(job.nodes.map((n) => [n.id, n])), fireAt = parts.sim().fireHourOf(pattern, day.fireStartHour);
    fill.list.forEach((f, i) => {
      const t = at.get(String(f.tank.id)), id = `fill ${i + 1}`, label = `${t.label} filling`, key = `device ${id}`, spot = (d) => [t.x + d, t.y + d];
      job.nodes.push({ id: `${id} source`, type: 'reservoir', label: `${label} source`, x: spot(30)[0], y: spot(30)[1], elev: t.elev + t.full + 30, note: `Stands for the tube wells that fill ${t.label} in the 24-hour scenario` });
      job.devices.push({ id, key, type: 'FCV', label, x: spot(15)[0], y: spot(15)[1], elev: t.elev, closed: true, dia: 600, k: 0, setting: f.lps, note: `Opened in the filling hours of the 24-hour scenario` });
      [[`${id} source`, key, spot(30), spot(15), 'enters', 'in'], [key, t.id, spot(15), spot(0), 'leaves', 'out']].forEach(([from, to, p, q, side, end]) => job.pipes.push({ id: `${key}/${end}`, label: `${label} ${end}`, from, to, points: [p, q],
        length: 1, inner: 600, c: 140, k: 0, closed: false, oneWay: false, material: 'DI', note: `Connection of ${label}, 1 m, not a pipe of the network`, [side]: key }));
    });
    const keys = fill.list.map((f, i) => ({ id: `device fill ${i + 1}`, lps: f.lps, label: `${at.get(String(f.tank.id)).label} filling` })), of = (list, id) => list.filter((x) => String(x.nodeId) === id).map((x) => num(x.lps));
    // The speed of a VFD pump, hour by hour, set by the clock
    const speeds = [...parts.sim().vfdSpeeds(network, day)].filter(([id]) => job.devices.some((d) => d.id === String(id))).map(([id, list]) => ({ id: `device ${id}`, label: job.devices.find((d) => d.id === String(id)).label, list: list.map((v) => Number(v.toFixed(6))) }));
    return {
      speeds,
      step: fill.step / 60,
      tanks: network.nodes.filter((n) => n.type === 'tank').map((n) => { const d = Solver.tankDepths(n), t = at.get(String(n.id)); return { id: t.id, level: t.elev + Math.min(t.full, Math.max(d.first, t.least + 0.001)) }; }),
      patterns: [{ name: 'Daily demand', factors: pattern }].concat(fire.length ? [{ name: 'Fire', factors: pattern.map((_, h) => (h === fireAt ? 1 : 0)) }] : []),
      demands: job.nodes.filter((n) => n.type === 'junction').map((n) => ({ id: n.id, list: (n.demand ? [{ lps: n.demand, pattern: 'Daily demand' }] : []).concat(of(extra, n.id).map((lps) => ({ lps, pattern: '' })), of(fire, n.id).map((lps) => ({ lps, pattern: 'Fire' }))) })).filter((x) => x.list.length),
      openAtStart: fill.open ? keys.map((k) => k.id) : [],
      changes: fill.changes.flatMap(([hour, open]) => keys.map((k) => ({ id: k.id, hour, open, lps: k.lps, name: `${k.label} ${open ? 'on' : 'off'} ${String(hour).padStart(2, '0')}:00` })))
    };
  }

  /** How far two heads may lie apart: from, or two in a thousand of the most that is lost on the way (the friction factor of the two formulas differs by one in a thousand). */
  function near(network, results, from) {
    const heads = network.nodes.map((n) => results.nodeResults[n.id]).filter((r) => r && r.connected && r.head !== null).map((r) => r.head).sort((a, b) => a - b);
    return Math.max(from, heads.length ? (heads[heads.length - 1] - heads[0]) * 0.002 : 0);
  }

  /**
   * Both solutions side by side. said: { computed, head: { id: m }, flow: { id: L/s } } from WaterGEMS, results: those of jobOf.
   * { ok, nodes, dHead (m) at, dFlow (L/s) in, least: { mine, theirs, at }, missing } or null where there is nothing to compare.
   */
  function compare(network, results, said) {
    if (!said || !said.computed || !results || !results.ok) return null;
    const out = { nodes: 0, dHead: 0, at: '', dFlow: 0, in: '', missing: 0, least: null, off: 0, cut: { nodes: 0, lps: 0, at: '' } };
    network.nodes.filter((n) => n.type === 'junction').forEach((n) => {
      const mine = results.nodeResults[n.id], theirs = said.head[n.id], h = theirs === null || theirs === undefined ? null : Number(theirs);
      if (mine && !mine.connected) out.off++;
      if (mine && !mine.connected && num(n.demand) > 0) { out.cut.nodes++; out.cut.lps += num(n.demand); out.cut.at = out.cut.at || String(n.label || n.id); }
      if (!mine || !mine.connected || mine.head === null) return;
      if (h === null) { out.missing++; return; }
      const d = Math.abs(mine.head - h), p = h - num(n.elevation);
      out.nodes++;
      if (d > out.dHead) { out.dHead = d; out.at = String(n.label || n.id); }
      if (!out.least || p < out.least.theirs) out.least = { theirs: p, mine: mine.head - num(n.elevation), at: String(n.label || n.id) };
    });
    network.links.forEach((l) => {
      const mine = results.linkResults[l.id], theirs = said.flow[l.id];
      if (!mine || theirs === null || theirs === undefined) return;
      const d = Math.abs(num(mine.flowLps) - Number(theirs));
      if (d > out.dFlow) { out.dFlow = d; out.in = String(l.label || l.id); }
    });
    if (!out.nodes && !out.missing && !out.off) return null;
    out.none = !out.nodes && !out.missing; // no junction has water: nothing to compare
    // The flow: 0.05 L/s, or 1 L/s in a thousand
    const most = Math.max(...Object.values(said.flow).map((q) => Math.abs(Number(q) || 0)), 1);
    out.ok = !out.none && !out.missing && out.dHead <= near(network, results, 0.05) && out.dFlow <= Math.max(0.05, most / 1000);
    return out;
  }

  /**
   * The same for the 24 hours: the head at the start of each hour. run: the simulation of WaterLite for the same day.
   * empty: the hour in which a tank runs out; WaterLite then shows that whole hour without its water, so it is compared up to there.
   * day: as given to jobOf; its extra demand and fire water at junctions without a way to a source are counted in cut.
   */
  function compareDay(network, run, said, day) {
    if (!said || !said.dayHead || !run || !run.ok || !run.steps) return null;
    const out = { values: 0, junctions: 0, cut: { nodes: 0, lps: 0, at: '' }, dHead: 0, at: '', hour: 0, missing: 0, empty: null }, dry = run.steps.findIndex((s) => s.cutOff || (s.tanks || []).some((t) => t.dry));
    if (dry >= 0) out.empty = dry;
    let most = 0.15; // levels that move through the day add their roundings up
    run.steps.slice(0, dry >= 0 ? dry : 24).filter((s) => s.res && s.res.ok).forEach((s) => { most = Math.max(most, near(network, s.res, 0)); });
    run.steps.slice(0, dry >= 0 ? dry : 24).forEach((s, h) => network.nodes.forEach((n) => {
      if ((n.type !== 'junction' && n.type !== 'tank') || !s.res || !s.res.ok) return;
      const mine = s.res.nodeResults[n.id], theirs = (said.dayHead[n.id] || [])[h];
      if (!mine || !mine.connected || mine.head === null) return;
      if (theirs === null || theirs === undefined) { out.missing++; return; }
      const d = Math.abs(mine.head - Number(theirs));
      out.values++;
      if (n.type === 'junction') out.junctions++;
      if (d > out.dHead) { out.dHead = d; out.at = String(n.label || n.id); out.hour = h; }
    }));
    const first = run.steps[0] && run.steps[0].res && run.steps[0].res.nodeResults, cutAt = new Set();
    ((day && day.extraLoads) || []).concat((day && day.fireNodes) || []).forEach((x) => {
      const r = first && first[x.nodeId], n = r && !r.connected && num(x.lps) > 0 ? network.nodes.find((y) => y.id === x.nodeId) : null;
      if (!n) return;
      cutAt.add(n.id); out.cut.lps += num(x.lps); out.cut.at = out.cut.at || String(n.label || n.id);
    });
    out.cut.nodes = cutAt.size;
    if (!out.values && !out.missing && out.empty === null && !network.nodes.some((n) => n.type === 'junction' && first && first[n.id] && !first[n.id].connected)) return null;
    out.none = !out.junctions && !out.missing && out.empty !== 0; // levels of tanks alone say nothing about the network
    out.ok = out.junctions > 0 && !out.missing && out.dHead <= most;
    return out;
  }

  /** What to say about the day: { hi, en }. */
  function reportDay(c, said) {
    const r = reportHours(c, said);
    if (!c || !c.cut.nodes) return r;
    return { hi: `${r.hi} ⚠ अतिरिक्त मांग या आग का पानी ${c.cut.nodes} ऐसे जंक्शन पर है जहाँ पानी का कोई रास्ता नहीं है (${c.cut.at}, कुल ${c.cut.lps.toFixed(2)} L/s)।`, en: `${r.en} ⚠ Extra demand or fire water stands at ${c.cut.nodes} junction(s) with no way to a source (${c.cut.at}, ${c.cut.lps.toFixed(2)} L/s in all).` };
  }

  function reportHours(c, said) {
    if (!c) return { hi: '⚠ 24 घंटे वाला scenario WaterGEMS में हल नहीं हुआ या WaterLite का सिमुलेशन नहीं चला, इसलिए उसका मिलान नहीं हुआ।', en: `⚠ The 24-hour scenario was not computed by WaterGEMS, or the simulation of WaterLite did not run, so the day was not compared.${said && said.dayNote ? ` (${said.dayNote})` : ''}` };
    const clock = (h) => `${String(h).padStart(2, '0')}:00`, d = c.dHead.toFixed(2), left = c.empty === null ? { hi: '', en: '' } : { hi: ` एक टंकी ${clock(c.empty)} वाले घंटे में ख़ाली हो जाती है; मिलान वहीं तक है।`, en: ` A tank runs empty in the hour from ${clock(c.empty)}; compared up to there.` };
    if (c.missing) return { hi: `⚠ 24 घंटे: ${c.missing} नतीजे WaterGEMS ने नहीं दिए।${left.hi}`, en: `⚠ 24 hours: WaterGEMS gave no result for ${c.missing} value(s).${left.en}` };
    if (c.none) return { hi: '⚠ 24 घंटे का मिलान नहीं हुआ: किसी भी जंक्शन तक पानी नहीं पहुँचता, इसलिए मिलाने को कोई दाब नहीं है।', en: '⚠ The 24 hours were not compared: no junction has water, so there is no pressure to compare.' };
    if (!c.values) return { hi: `⚠ 24 घंटे का मिलान नहीं हुआ: एक टंकी ${clock(c.empty || 0)} वाले घंटे में ही ख़ाली हो जाती है।`, en: `⚠ The 24 hours were not compared: a tank runs empty in the hour from ${clock(c.empty || 0)}.` };
    if (c.ok && c.empty !== null) return { hi: `⚠ एक टंकी ${clock(c.empty)} वाले घंटे में ख़ाली हो जाती है। उससे पहले के घंटे मेल खाते हैं (फ़र्क ${d} मी तक), बाद के नहीं मिलाए गए।`, en: `⚠ A tank runs empty in the hour from ${clock(c.empty)}. The hours before it agree (within ${d} m), the later ones were not compared.` };
    if (c.ok) return { hi: `24 घंटे भी मेल खाते हैं (फ़र्क ${d} मी तक)।`, en: `The 24 hours agree too (within ${d} m).` };
    return { hi: `⚠ 24 घंटे में फ़र्क है: ${d} मी तक (${c.at}, ${clock(c.hour)})।${left.hi}`, en: `⚠ The 24 hours differ by up to ${d} m (${c.at}, ${clock(c.hour)}).${left.en}` };
  }

  /** What to say about it: { hi, en }. factor: as given to jobOf. */
  function reportOf(c, said, factor) {
    const peak = num(factor) >= 1, hour = peak ? { hi: `पीक घंटे (×${factor}) में`, en: `at the peak hour (×${factor})` } : { hi: 'जंक्शनों पर लिखी मांग पर (डिज़ाइन नहीं चला है या बाद में कुछ बदला है, इसलिए पीक फ़ैक्टर नहीं लगा)', en: 'at the demand written on the junctions (no peak factor: the design has not been run, or something changed after it)' };
    if (!c) return { hi: '⚠ WaterGEMS में मॉडल हल नहीं हुआ, इसलिए मिलान नहीं हुआ। मॉडल WaterGEMS में खोलकर Compute करें और संदेश देखें।', en: `⚠ WaterGEMS did not compute the model, so nothing was compared. Open it in WaterGEMS, press Compute and read its messages.${said && said.note ? ` (${said.note})` : ''}` };
    // WaterGEMS lets such a demand flow from the source all the same, WaterLite does not
    const cut = c.cut && c.cut.nodes ? { hi: ` ⚠ ${c.cut.nodes} जंक्शनों तक पानी का कोई रास्ता नहीं है (${c.cut.at}, कुल ${c.cut.lps.toFixed(2)} L/s मांग): बंद पाइप या टूटा जोड़ देखें।`, en: ` ⚠ ${c.cut.nodes} junction(s) with demand have no way to a source (${c.cut.at}, ${c.cut.lps.toFixed(2)} L/s in all): look for a closed pipe or a gap.` } : { hi: '', en: '' };
    const m = (v) => v.toFixed(2), big = `${m(c.dHead)} m`, q = `${m(c.dFlow)} L/s`;
    if (c.none) return { hi: `⚠ मिलान नहीं हुआ: किसी भी जंक्शन तक पानी नहीं पहुँचता, इसलिए मिलाने को कोई दाब नहीं है।${cut.hi}`, en: `⚠ Nothing was compared: no junction has water, so there is no pressure to compare.${cut.en}` };
    if (c.ok) return { hi: `${hour.hi} दोनों मेल खाते हैं: सबसे कम दाब WaterGEMS ${m(c.least.theirs)} मी, WaterLite ${m(c.least.mine)} मी (${c.least.at})।${cut.hi}`, en: `Both agree ${hour.en}: least pressure ${m(c.least.theirs)} m in WaterGEMS, ${m(c.least.mine)} m in WaterLite (${c.least.at}).${cut.en}` };
    return { hi: `⚠ ${hour.hi} मिलान में फ़र्क है: दाब ${big} तक (${c.at || '—'}), प्रवाह ${q} तक (${c.in || '—'})${c.missing ? `, ${c.missing} जंक्शनों का नतीजा WaterGEMS ने नहीं दिया` : ''}।${cut.hi}`, en: `⚠ The two differ ${hour.en}: pressure by up to ${big} (${c.at || '—'}), flow by up to ${q} (${c.in || '—'})${c.missing ? `, ${c.missing} junction(s) without a result in WaterGEMS` : ''}.${cut.en}` };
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

  return { stopOf, jobOf, compare, reportOf, compareDay, reportDay, failureOf };
});
