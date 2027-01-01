/**
 * WaterLite — what comes in from a file is looked at here, whoever has read it. A value that cannot be is told by the name of
 * its pipe or junction, with the value taken in its place. A file without such values comes in exactly as it is.
 * A note is { what, whose, given, taken, hi, en }: the last two are its text for the screen.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.ImportCheck = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const need = (name, file) => (globalThis.WL && globalThis.WL[name]) || (typeof require === 'function' ? require(file) : null);
  const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

  // What a typed level (m), demand (L/s), size (mm) or length (m) can be; more is a slip of the hand
  const RANGE = { elevation: { min: -500, max: 9000 }, demand: { min: -5000, max: 5000 }, diameter: { min: 10, max: 5000 }, length: { min: 0.1, max: 100000 } };
  // The settings of a project: least, greatest, name in Hindi and English. The fields on the screen take the same limits.
  const PEOPLE = 1e8;
  const SETTINGS = {
    lpcd: [40, 500, 'पानी की दर (lpcd)', 'supply rate (lpcd)'], lossPct: [0, 35, 'पानी का घाटा %', 'losses %'], floatingPct: [0, 30, 'अस्थायी आबादी %', 'floating population %'],
    peakFactor: [1, 10, 'पीक फ़ैक्टर', 'peak factor'], personsPerConn: [1, 50, 'प्रति कनेक्शन लोग', 'persons per connection'], gapWarnM: [0, Infinity, 'गैप की चेतावनी (m)', 'gap to warn of (m)'],
    targetZones: [0, 80, 'ज़ोन की संख्या', 'number of zones'], maxOzPop: [1000, PEOPLE, 'ज़ोन आबादी सीमा', 'people per zone'], ozPopTolPct: [0, 50, 'टॉलरेंस %', 'tolerance %'],
    maxElevSpreadM: [1, 500, 'ज़ोन में GL का फ़र्क (m)', 'difference of levels in a zone (m)'], minPressureM: [1, 100, 'न्यूनतम दबाव (m)', 'least pressure (m)'], maxPressureM: [5, 200, 'अधिकतम दबाव (m)', 'greatest pressure (m)'],
    minVelocityMs: [0, 10, 'न्यूनतम वेग (m/s)', 'least velocity (m/s)'], maxVelocityMs: [0, 10, 'अधिकतम वेग (m/s)', 'greatest velocity (m/s)'],
    minPipeMm: [20, 3000, 'सबसे छोटा पाइप (mm)', 'smallest pipe (mm)'], maxPipeMm: [20, 3000, 'सबसे बड़ा पाइप (mm)', 'largest pipe (mm)'], maxHdpeMm: [0, 3000, 'सबसे बड़ा HDPE (mm)', 'largest HDPE pipe (mm)'],
    maxHeadlossPerKm: [0.1, 100, 'घर्षण घाटा (m/km)', 'head loss (m/km)'], minorLossPct: [0, 50, 'मोड़-वाल्व का घाटा %', 'minor losses %'], maxStagingM: [12, 60, 'अधिकतम स्टेजिंग (m)', 'greatest staging (m)'], mainOutMinHeadM: [0, 200, 'मुख्य पाइप का न्यूनतम हेड (m)', 'least head of the main (m)'],
    ohtCapacityRoundKl: [25, 5000, 'क्षमता की गोलाई (KL)', 'rounding of capacities (KL)'], ohtMarginPct: [0, 200, 'टंकी का मार्जिन %', 'margin of tanks %'], twSpacingM: [30, 100000, 'ट्यूबवेल की दूरी (m)', 'spacing of tube wells (m)'],
    baseYear: [1900, 2200, 'आधार वर्ष', 'base year'], wardYear: [0, 2200, 'वार्ड का वर्ष', 'year of the wards'], satDensity: [50, 1e6, 'संतृप्त घनत्व', 'saturation density'], areaHa: [0, 1e7, 'क्षेत्रफल (ha)', 'area (ha)'],
    directUltPop: [0, PEOPLE, 'अंतिम आबादी', 'design population'], cityUltPop: [0, PEOPLE, 'पूरे शहर की आबादी', 'population of the whole city'],
    sbcKpa: [20, 2000, 'मिट्टी की क्षमता (kPa)', 'bearing capacity (kPa)'], windSpeedMs: [10, 100, 'हवा की गति (m/s)', 'wind speed (m/s)'], foundingDepthM: [0.5, 20, 'नींव की गहराई (m)', 'founding depth (m)']
  };

  const THING = { pipe: ['पाइप', 'Pipe'], pump: ['पंप', 'Pump'], valve: ['वाल्व', 'Valve'], junction: ['जंक्शन', 'Junction'], tank: ['टंकी', 'Tank'], reservoir: ['स्रोत', 'Source'],
    tubewells: ['ट्यूबवेल', 'Tube well'], risingMains: ['राइज़िंग मेन', 'Rising main'] };
  const NODE_TYPES = new Set(['junction', 'tank', 'reservoir']), LINK_TYPES = new Set(['pipe', 'pump', 'valve']);

  const absent = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
  const numberOf = (v, min, max) => { const x = typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN; return Number.isFinite(x) && x >= min && x <= max ? x : null; };
  /** A value of the file as it is shown: short, on one line. */
  const shown = (v) => { const t = String(typeof v === 'string' ? v : JSON.stringify(v)).replace(/\s+/g, ' '); return t.length > 40 ? `${t.slice(0, 38)}…` : t; };
  const NAMES = 8;
  const listed = (names) => names.slice(0, NAMES).map((n) => shown(n)).join(', ') + (names.length > NAMES ? ', …' : '');
  const note = (what, whose, given, taken, hi, en) => ({ what, whose: String(whose), given, taken, hi, en });

  /**
   * Look at a network and put right in it what cannot be. Returns the notes. o.fresh: a file seen for the first time, where
   * values that are possible but odd are told too, and kept.
   */
  function network(net, o) {
    const notes = [], none = new Map();
    const nameOf = (x) => (absent(x.label) ? (absent(x.id) ? '?' : x.id) : x.label), kind = (x) => THING[partOf.get(x) || x.type] || THING.pipe, partOf = new Map();
    // One value of one thing: what the file says cannot be, and what was taken
    const bad = (x, what, words, given, taken, unit, how) => {
      const t = kind(x), val = `${taken}${unit ? ` ${unit}` : ''}`;
      notes.push(note(what, nameOf(x), given, taken,
        `${t[0]} ${shown(nameOf(x))}: ${words[0]} "${shown(given)}" ठीक नहीं है। ${taken === null ? 'उसे खाली छोड़ा गया है।' : `उसकी जगह ${val}${how ? ` (${how[0]})` : ''} माना गया।`}`,
        `${t[1]} ${shown(nameOf(x))}: the ${words[1]} "${shown(given)}" cannot be right. ${taken === null ? 'It was left empty.' : `${val}${how ? ` (${how[1]})` : ''} was taken in its place.`}`));
    };
    // The same thing missing in many: told once, with the count. as: the value taken in its place, told where there is no tail of its own
    const lacks = (x, what, words, tail, as) => { const k = `${x.type}|${what}`; if (!none.has(k)) none.set(k, { what, words, tail, kind: kind(x), names: [], values: [] }); none.get(k).names.push(nameOf(x)); none.get(k).values.push(as); };
    /** A value that has to be a number between min and max; `instead` gives what is taken otherwise. o: { unit, how, must, tail, later: a list that is told together } */
    const value = (x, key, words, min, max, instead, p) => {
      const v = x[key], q = p || {};
      if (absent(v)) { if (q.must) { x[key] = instead(); const as = `${x[key]}${q.unit ? ` ${q.unit}` : ''}`; if (q.later) q.later.push([words, as]); else lacks(x, key, words, q.tail, as); } return; }
      const n = numberOf(v, min, max);
      if (n !== null) { if (n !== v) x[key] = n; return; } // "160" is 160
      const taken = instead();
      if (taken === null) delete x[key]; else x[key] = taken;
      bad(x, key, words, v, taken, q.unit, q.how);
    };

    // --- Entries that are no nodes, pipes, roads … at all
    ['nodes', 'links', 'roads', 'boundaries', 'wardsPoly', 'spots', 'barriers', 'crossings', 'zonePolys', 'tubewells', 'risingMains', 'kmlLayers'].forEach((k) => {
      const list = net[k], n = list.length;
      if (list.every(isObj)) return;
      net[k] = list.filter(isObj);
      notes.push(note(k, k, null, null, `"${k}" की ${n - net[k].length} प्रविष्टि पढ़ी नहीं जा सकी और छोड़ दी गई।`, `${n - net[k].length} entry(ies) of "${k}" could not be read and were left out.`));
    });

    // --- Names: each node and each pipe has one of its own
    const byId = new Map(), linkIds = new Set();
    let next = 1;
    const freshId = (p, has) => { let id; do { id = `${p}${next++}`; } while (has(id)); return id; };
    const twin = (a, b, keys) => keys.every((k) => a[k] === b[k]);
    const goodId = (id) => (typeof id === 'string' && id !== '') || Number.isFinite(id);
    net.nodes = net.nodes.filter((n) => {
      const id = n.id;
      if (!NODE_TYPES.has(n.type)) {
        const given = n.type;
        n.type = 'junction';
        if (absent(given)) lacks(n, 'type', ['प्रकार', 'type'], ['जंक्शन माना गया', 'taken as junction(s)']); else bad(n, 'type', ['प्रकार', 'type'], given, 'junction');
      }
      if (!goodId(id)) { n.id = freshId('N', (k) => byId.has(k)); lacks(n, 'id', ['id', 'id'], ['नया id दिया गया', 'given a new one']); }
      else if (byId.has(String(id))) {
        const same = twin(byId.get(String(id)), n, ['x', 'y', 'type']);
        if (!same) n.id = freshId(`${id}_`, (k) => byId.has(k));
        notes.push(note('id', nameOf(n), id, same ? null : n.id,
          `${kind(n)[0]} ${shown(nameOf(n))}: id "${shown(id)}" फ़ाइल में दो बार है। ${same ? 'दूसरी प्रविष्टि छोड़ दी गई।' : `दूसरे को "${n.id}" नाम दिया गया; पाइप पहले से जुड़े हैं।`}`,
          `${kind(n)[1]} ${shown(nameOf(n))}: the id "${shown(id)}" stands twice in the file. ${same ? 'The second entry was left out.' : `The second one is "${n.id}" now; the pipes go to the first.`}`));
        if (same) return false;
      }
      byId.set(String(n.id), n);
      return true;
    });
    net.links = net.links.filter((l) => {
      if (!LINK_TYPES.has(l.type)) { const given = l.type; l.type = 'pipe'; if (!absent(given)) bad(l, 'type', ['प्रकार', 'type'], given, 'pipe'); } // without a type it always was a pipe
      const a = byId.get(String(l.from)), b = byId.get(String(l.to)), t = kind(l), ends = `${shown(l.from ?? '?')} → ${shown(l.to ?? '?')}`;
      if (!a || !b || a === b) {
        notes.push(note('ends', nameOf(l), ends, null,
          `${t[0]} ${shown(nameOf(l))} (${ends}): ${a && b ? 'दोनों सिरे एक ही जंक्शन पर हैं' : 'सिरे का जंक्शन फ़ाइल में नहीं है'}। उसे छोड़ दिया गया।`,
          `${t[1]} ${shown(nameOf(l))} (${ends}): ${a && b ? 'both ends are the same junction' : 'the junction at its end is not in the file'}. It was left out.`));
        return false;
      }
      if (l.from !== a.id) l.from = a.id;
      if (l.to !== b.id) l.to = b.id;
      const id = l.id;
      if (!goodId(id)) l.id = freshId('P', (k) => linkIds.has(k) || byId.has(k)); // shown nowhere but in place of a missing name
      else if (linkIds.has(String(id))) {
        l.id = freshId(`${id}_`, (k) => linkIds.has(k) || byId.has(k));
        notes.push(note('id', nameOf(l), id, l.id, `${t[0]} ${shown(nameOf(l))}: id "${shown(id)}" फ़ाइल में दो बार है। दूसरे को "${l.id}" नाम दिया गया।`, `${t[1]} ${shown(nameOf(l))}: the id "${shown(id)}" stands twice in the file. The second one is "${l.id}" now.`));
      }
      linkIds.add(String(l.id));
      return true;
    });

    const beside = new Map(net.nodes.map((n) => [n.id, []])), nodeOf = (id) => byId.get(String(id));
    net.links.forEach((l) => { beside.get(l.from).push(nodeOf(l.to)); beside.get(l.to).push(nodeOf(l.from)); });
    /** Give every node of `left` the mean of its neighbours that have a value, round by round. Those out of reach stay in the list returned. */
    const spread = (left, has, take) => {
      let open = left;
      for (;;) {
        const got = open.map((n) => [n, beside.get(n.id).filter(has)]).filter(([, near]) => near.length);
        if (!got.length) return open;
        got.map(([n, near]) => [n, take(near)]).forEach(([n, set]) => set(n));
        open = open.filter((n) => !has(n));
      }
    };
    const mean = (list, f) => list.reduce((s, n) => s + f(n), 0) / Math.max(1, list.length);

    // --- Places
    const FAR = 1e8, placed = (n) => numberOf(n.x, -FAR, FAR) !== null && numberOf(n.y, -FAR, FAR) !== null, lost = net.nodes.filter((n) => !placed(n));
    if (lost.length) {
      const said = new Map(lost.map((n) => [n, [n.x, n.y]])), put = (near) => { const x = Number(mean(near, (n) => Number(n.x)).toFixed(2)), y = Number(mean(near, (n) => Number(n.y)).toFixed(2)); return (n) => { n.x = x; n.y = y; }; };
      lost.forEach((n) => { n.x = n.y = null; });
      const known = net.nodes.filter(placed), rest = spread(lost, placed, put);
      if (rest.length) { const set = put(known); rest.forEach(set); }
      const words = ['जगह', 'place'], how = ['बगल के जंक्शनों के बीच रखा गया', 'put between the junctions beside it'];
      lost.forEach((n) => { const [x, y] = said.get(n); if (absent(x) && absent(y)) lacks(n, 'place', ['नक्शे पर जगह', 'place on the map'], how); else bad(n, 'place', words, `${shown(x ?? '')}, ${shown(y ?? '')}`, `${n.x}, ${n.y}`, '', how); });
    }
    net.nodes.forEach((n) => { if (typeof n.x !== 'number') n.x = Number(n.x); if (typeof n.y !== 'number') n.y = Number(n.y); });
    let cutBends = 0;
    net.links.forEach((l) => {
      if (absent(l.vertices)) return;
      const good = Array.isArray(l.vertices) ? l.vertices.filter((p) => isObj(p) && placed(p)) : [];
      if (Array.isArray(l.vertices) && good.length === l.vertices.length) return;
      cutBends++;
      if (good.length > 1) l.vertices = good; else delete l.vertices;
    });
    if (cutBends) notes.push(note('vertices', '', cutBends, null, `${cutBends} पाइप के मोड़ के कुछ बिंदु पढ़े नहीं जा सके; वहाँ पाइप सीधा दिखेगा।`, `Some bends of ${cutBends} pipe(s) could not be read; the pipe is drawn straight there.`));

    // --- Levels
    const LEVEL = ['ज़मीन का लेवल', 'ground level'], L0 = RANGE.elevation.min, L1 = RANGE.elevation.max;
    const groundOf = (n) => (n.type === 'junction' ? n.elevation : n.type === 'tank' ? n.groundGl : n.elevation), hasGround = (n) => numberOf(groundOf(n), L0, L1) !== null;
    const NEAR = ['बगल के जंक्शनों से', 'from the junctions beside it'];
    const nearLevel = (near) => { const gl = Number(mean(near, (m) => Number(groundOf(m))).toFixed(2)); return (n) => { n[n.type === 'tank' ? 'groundGl' : 'elevation'] = gl; }; };
    const wrong = net.nodes.filter((n) => n.type !== 'tank' && !absent(n.elevation) && !hasGround(n)), saidGl = new Map(wrong.map((n) => [n, n.elevation]));
    wrong.forEach((n) => { n.elevation = null; });
    // Only what is told is worked out; a level that is missing stays missing, to be filled in
    const holes = new Set(net.nodes.filter((n) => !hasGround(n) && !saidGl.has(n)));
    const through = new Set(spread(wrong, (n) => !holes.has(n) && hasGround(n), nearLevel));
    wrong.forEach((n) => { if (through.has(n)) bad(n, 'elevation', LEVEL, saidGl.get(n), null); else { n.glSource = 'idw'; bad(n, 'elevation', LEVEL, saidGl.get(n), n.elevation, 'm', NEAR); } });
    net.nodes.forEach((n) => {
      if (n.type !== 'tank' && typeof n.elevation === 'string' && !absent(n.elevation)) n.elevation = Number(n.elevation);
      if (n.type === 'junction' && absent(n.elevation) && !saidGl.has(n)) lacks(n, 'elevation', LEVEL, ['ऐप वहाँ 0 m गिनेगी और दबाव गलत आएगा। लेवल भरें, या Tab ② में Auto-Repair चलाएँ', 'the app counts with 0 m there, so the pressure comes out wrong. Enter the levels, or run Auto-Repair in Tab ②']);
      value(n, 'demand', ['मांग', 'demand'], RANGE.demand.min, RANGE.demand.max, () => 0, { unit: 'L/s' });
    });

    // --- Tanks and sources
    const local = (n) => { const near = beside.get(n.id).filter((m) => m.type === 'junction' && hasGround(m)); return near.length ? Number(mean(near, (m) => Number(m.elevation)).toFixed(2)) : 100; };
    net.nodes.forEach((n) => {
      if (n.type === 'junction') return;
      value(n, 'groundGl', LEVEL, L0, L1, () => (numberOf(n.elevation, L0, L1) !== null && numberOf(n.stagingM, 0, 100) !== null ? Number((n.elevation - n.stagingM).toFixed(2)) : local(n)), { unit: 'm' });
      value(n, 'stagingM', ['स्टेजिंग', 'staging'], 0, 100, () => { const h = Number(n.elevation) - Number(n.groundGl); return numberOf(h, 1, 100) !== null && !absent(n.groundGl) ? Number(h.toFixed(2)) : 15; }, { unit: 'm' });
      const ground = absent(n.groundGl) ? null : n.groundGl;
      if (n.type === 'tank') {
        value(n, 'elevation', ['तल का लेवल', 'floor level'], L0, L1, () => Number(((ground ?? local(n)) + (absent(n.stagingM) ? 15 : n.stagingM)).toFixed(2)), { unit: 'm', must: true, tail: ['ज़मीन के लेवल में स्टेजिंग जोड़कर माना गया', 'the ground level plus the staging was taken'] });
        // A depth or a diameter the file does not have is taken by the rule of the calculations and told with its value, all of a tank in one line
        const later = [], known = {}; [['minLevel', 0], ['maxLevel', 0.1], ['initialLevel', 0]].forEach(([k, min]) => { known[k] = numberOf(n[k], min, 50); });
        const depth = (part, but) => need('WaterSolver', '../engine/water/hydraulics.js').tankDepths(Object.assign({}, known, but))[part];
        value(n, 'minLevel', ['सबसे कम पानी', 'least depth of water'], 0, 50, () => depth('least'), { unit: 'm', must: true, later });
        value(n, 'maxLevel', ['सबसे ज़्यादा पानी', 'greatest depth of water'], 0.1, 50, () => depth('full'), { unit: 'm', must: true, later });
        if (n.minLevel >= n.maxLevel) { const given = `${n.minLevel} – ${n.maxLevel}`; n.minLevel = Number((n.maxLevel * 0.16).toFixed(2)); bad(n, 'minLevel', ['सबसे कम और सबसे ज़्यादा पानी', 'least and greatest depth of water'], given, `${n.minLevel} – ${n.maxLevel}`, 'm'); }
        value(n, 'initialLevel', ['शुरुआती जलस्तर', 'first depth of water'], n.minLevel - 0.001, n.maxLevel + 0.001, () => depth('first', { minLevel: n.minLevel, maxLevel: n.maxLevel, initialLevel: null }), { unit: 'm', must: true, later });
        value(n, 'diameter', ['व्यास', 'diameter'], 0.5, 200, () => 12, { unit: 'm', must: true, later });
        if (later.length) lacks(n, later.map((x) => x[0][1]).join(), [0, 1].map((i) => later.map((x) => x[0][i]).join(', ')), null, later.map((x) => x[1]).join(', '));
      } else {
        if (absent(n.elevation) && absent(n.head)) { n.elevation = local(n); lacks(n, 'elevation', ['लेवल', 'level'], ['बगल के जंक्शनों का लेवल माना गया', 'the level of the junctions beside it was taken']); }
        value(n, 'head', ['पानी का लेवल', 'water level'], L0, L1 + 500, () => Number((Number(n.elevation ?? local(n)) + 22).toFixed(2)), { unit: 'm' });
      }
      value(n, 'ohtCapKl', ['क्षमता', 'capacity'], 0, 200000, () => null, { unit: 'KL' });
    });

    // --- Pipes, pumps, valves
    const drawnOf = (l) => {
      const a = nodeOf(l.from), b = nodeOf(l.to), pts = Array.isArray(l.vertices) && l.vertices.length > 1 ? l.vertices : [a, b];
      let d = 0;
      for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      return d;
    };
    let scale = null; // metres of a pipe for one unit on the map, from the pipes whose length is good
    const measured = (l) => {
      if (scale === null) {
        const r = net.links.filter((k) => k.type === 'pipe' && numberOf(k.length, 0.1, RANGE.length.max) !== null).map((k) => k.length / drawnOf(k)).filter((v) => v > 0 && Number.isFinite(v)).sort((a, b) => a - b);
        scale = r.length ? r[r.length >> 1] : 1;
      }
      const d = drawnOf(l) * scale;
      return d > 0 ? Number(Math.min(RANGE.length.max, Math.max(0.5, d)).toFixed(2)) : 100;
    };
    const cOf = (l) => { const m = need('State', '../core/state.js').findMaterial(l.material); return (m && m.hazenC) || 130; };
    const DIA = ['व्यास', 'diameter'], isDW = (isObj(net.settings) && net.settings.formula === 'DW') || net.formula === 'DW';
    net.links.forEach((l) => {
      if (!absent(l.status) && l.status !== 'open' && l.status !== 'closed') {
        const given = l.status, s = String(given).toLowerCase();
        l.status = /^(closed|shut|off|0|false)$/.test(s) ? 'closed' : 'open';
        if (!/^(open|closed)$/.test(s)) bad(l, 'status', ['स्थिति', 'status'], given, l.status);
      }
      if (l.type === 'pipe') {
        value(l, 'length', ['लंबाई', 'length'], Number.MIN_VALUE, RANGE.length.max, () => measured(l), { unit: 'm', must: true, how: ['नक्शे पर नापी हुई', 'measured on the map'], tail: ['नक्शे पर नापी हुई दूरी ली गई', 'the distance on the map was taken'] });
        value(l, 'diameter', DIA, RANGE.diameter.min, RANGE.diameter.max, () => 110, { unit: 'mm', must: true, tail: ['110 mm माना गया', '110 mm was taken'] });
        value(l, 'roughness', ['C (खुरदरापन)', 'roughness C'], 20, 200, () => cOf(l), { must: !isDW, how: ['सामग्री के हिसाब से', 'by the material'], tail: ['सामग्री के हिसाब से माना गया', 'that of the material was taken'] });
        value(l, 'roughnessDW', ['खुरदरापन (mm)', 'roughness (mm)'], 0, 20, () => 0.1, { unit: 'mm' });
        value(l, 'minorLoss', ['मोड़-वाल्व का घाटा K', 'minor loss K'], 0, 10000, () => 0);
        value(l, 'innerDia', ['भीतरी व्यास', 'inner diameter'], 5, Number(l.innerDiaOf) === l.diameter ? l.diameter : 5000, () => null, { unit: 'mm' }); // never wider than the pipe it belongs to
      } else if (l.type === 'pump') {
        value(l, 'designHead', ['हेड', 'head'], 0.1, 2000, () => 20, { unit: 'm' });
        value(l, 'designFlow', ['बहाव', 'flow'], 0.001, RANGE.demand.max, () => 20, { unit: 'L/s' });
        value(l, 'shutoffHead', ['बंद हेड', 'shut-off head'], 0.1, 3000, () => null, { unit: 'm' });
        value(l, 'efficiency', ['दक्षता', 'efficiency'], 0.05, 100, () => null); // 0.76 or 76 %
        if (!absent(l.vfd)) l.vfd = l.vfd === true || /^(true|yes|1)$/i.test(String(l.vfd));
        value(l, 'vfdTarget', ['VFD का दाब', 'VFD pressure'], 1, 200, () => 19, { unit: 'm' });
      } else {
        const flow = l.valveType === 'FCV';
        value(l, 'setting', ['सेटिंग', 'setting'], 0, flow ? RANGE.demand.max : 1000, () => (flow ? 20 : 25), { unit: flow ? 'L/s' : 'm' });
        value(l, 'diameter', DIA, RANGE.diameter.min, RANGE.diameter.max, () => 150, { unit: 'mm' });
      }
    });

    // --- Roads, wards, spots and the rest of the map
    const SHAPES = { roads: [2, 'सड़क', 'road(s)'], boundaries: [3, 'सीमा', 'boundary(ies)'], wardsPoly: [3, 'वार्ड', 'ward(s)'], barriers: [2, 'बैरियर', 'barrier(s)'], zonePolys: [3, 'ज़ोन', 'zone(s)'], crossings: [2, 'क्रॉसिंग', 'crossing(s)'] };
    Object.keys(SHAPES).forEach((k) => {
      const [least, hi, en] = SHAPES[k], cut = [], gone = [], who = (x, i) => x.name || x.label || `#${i + 1}`;
      net[k] = net[k].filter((x, i) => {
        const good = Array.isArray(x.points) ? x.points.filter((p) => isObj(p) && placed(p)) : [];
        if (good.length < least) { gone.push(who(x, i)); return false; }
        if (good.length < x.points.length) { x.points = good; cut.push(who(x, i)); }
        return true;
      });
      if (cut.length) notes.push(note('points', listed(cut), null, null, `${cut.length} ${hi} (${listed(cut)}): कुछ बिंदु पढ़े नहीं जा सके और छोड़ दिए गए।`, `${cut.length} ${en} (${listed(cut)}): some points could not be read and were left out.`));
      if (gone.length) notes.push(note('points', listed(gone), null, null, `${gone.length} ${hi} (${listed(gone)}): पढ़ने लायक बिंदु नहीं हैं, इसलिए छोड़ दिए गए।`, `${gone.length} ${en} (${listed(gone)}): left out, without enough points that can be read.`));
    });
    [['spots', (s) => placed(s) && numberOf(s.gl, L0, L1) !== null, 'लेवल के बिंदु', 'spot level(s)'], ['tubewells', placed, 'ट्यूबवेल', 'tube well(s)']].forEach(([k, ok, hi, en]) => {
      const gone = net[k].filter((s) => !ok(s)).map((s, i) => s.label || s.name || s.id || `#${i + 1}`);
      if (!gone.length) return;
      net[k] = net[k].filter(ok);
      notes.push(note(k, listed(gone), null, null, `${gone.length} ${hi} (${listed(gone)}): जगह या लेवल ठीक नहीं है, इसलिए छोड़ दिए गए।`, `${gone.length} ${en} (${listed(gone)}): left out, their place or level cannot be right.`));
    });

    // --- Tube wells and their rising mains: the numbers the mains, the pumps and the DPR are worked out with
    ['tubewells', 'risingMains'].forEach((k) => net[k].forEach((x) => partOf.set(x, k)));
    net.tubewells.forEach((w) => {
      value(w, 'dischargeLpm', ['डिस्चार्ज', 'discharge'], 300, 60000, () => 1500, { unit: 'LPM' }); // the least of the field on the screen
      value(w, 'gl', LEVEL, L0, L1, () => null);
    });
    net.risingMains.forEach((m) => {
      const line = Array.isArray(m.points) ? m.points.filter((p) => isObj(p) && placed(p)) : [];
      if (Array.isArray(m.points) && line.length < m.points.length) m.points = line;
      value(m, 'lengthM', ['लंबाई', 'length'], 0, RANGE.length.max, () => (line.length > 1 ? Number(measured({ vertices: line }).toFixed(1)) : 200), { unit: 'm' });
      value(m, 'diameterMm', DIA, 50, RANGE.diameter.max, () => 200, { unit: 'mm' });
    });

    // --- The old network kept beside the project for comparison
    if (net.oldPipes !== undefined) {
      const given = Array.isArray(net.oldPipes) ? net.oldPipes : [], good = given.filter((p) => isObj(p) && Array.isArray(p.points) && p.points.filter((q) => isObj(q) && placed(q)).length >= 2);
      good.forEach((p) => {
        p.points = p.points.filter((q) => isObj(q) && placed(q));
        p.diameter = numberOf(p.diameter, RANGE.diameter.min, RANGE.diameter.max);
        p.lengthM = numberOf(p.lengthM, 0, RANGE.length.max);
        ['label', 'from', 'to', 'material', 'pressureClass'].forEach((k) => { if (p[k] !== undefined) p[k] = String(p[k] === null ? '' : p[k]); });
      });
      const lost = (Array.isArray(net.oldPipes) ? given.length : 1) - good.length;
      if (good.length) { net.oldPipes = good; if (!isObj(net.oldNetwork)) net.oldNetwork = { name: '' }; net.oldNetwork.name = String(net.oldNetwork.name || ''); } else { delete net.oldPipes; delete net.oldNetwork; }
      if (lost) notes.push(note('oldPipes', 'oldPipes', null, null, `पुराने नेटवर्क के ${lost} पाइप पढ़े नहीं जा सके और छोड़ दिए गए।`, `${lost} pipe(s) of the old network could not be read and were left out.`));
    }

    none.forEach((m) => {
      let names = m.names, tail = m.tail;
      if (!tail) { // the value taken: after the names when it is the same for all of them, else beside each
        const one = m.values.every((v) => v === m.values[0]), many = /,/.test(m.values[0]);
        if (!one) names = names.map((x, i) => `${shown(x)}: ${m.values[i]}`);
        tail = one ? [`${m.values[0]} ${many ? 'माने गए' : 'माना गया'}`, `${m.values[0]} ${many ? 'were' : 'was'} taken`] : ['नाम के साथ लिखा मान माना गया', 'what stands beside the name was taken'];
      }
      notes.push(note(m.what, listed(names), null, null, `बिना ${m.words[0]} के ${names.length} ${m.kind[0]} (${listed(names)}): ${tail[0]}।`, `${names.length} ${m.kind[1].toLowerCase()}(s) without ${m.words[1]} (${listed(names)}): ${tail[1]}.`));
    });

    // --- Possible, but far from all the others: told and kept
    if (o && o.fresh) {
      const js = net.nodes.filter((n) => n.type === 'junction' && hasGround(n) && !saidGl.has(n)), z = js.map((n) => n.elevation).sort((a, b) => a - b);
      if (z.length >= 10) {
        const q1 = z[Math.floor(z.length * 0.25)], q3 = z[Math.floor(z.length * 0.75)], room = 4 * Math.max(q3 - q1, 10), odd = js.filter((n) => n.elevation < q1 - room || n.elevation > q3 + room);
        const who = listed(odd.map((n) => `${nameOf(n)} = ${n.elevation} m`));
        if (odd.length) notes.push(note('odd', who, null, null, `${odd.length} जंक्शन का लेवल बाकी शहर (ज़्यादातर ${q1} से ${q3} m) से बहुत अलग है: ${who}। मान वैसे ही रखे हैं, जाँच लें।`, `The level of ${odd.length} junction(s) is far from the rest of the town (mostly ${q1} to ${q3} m): ${who}. Kept as they are: check them.`));
      }
    }
    return notes;
  }

  /**
   * The numbers among the settings of a project file. `model`: the app's own; `given`: what the file says; `fitted`: what was
   * taken of it so far, put right here. What the file does not have is no fault: older projects have fewer settings.
   */
  function settings(model, given, fitted) {
    const notes = [];
    if (!isObj(given)) return notes;
    Object.keys(model).forEach((k) => {
      if (typeof model[k] !== 'number' || absent(given[k])) return;
      const s = SETTINGS[k] || [-Infinity, Infinity, k, k], x = numberOf(given[k], s[0], s[1]);
      if (x !== null) return;
      fitted[k] = model[k];
      notes.push(setting(s, given[k], model[k]));
    });
    // A least value above the greatest. The least pressure asked for is kept and the greatest raised above it; for pipes the app's own two are taken
    const has = (k) => (fitted[k] === undefined ? model[k] : fitted[k]), turned = (a, b) => has(a) > has(b);
    const both = (a, b, hi, en) => notes.push(note('setting', `${SETTINGS[a][3]}, ${SETTINGS[b][3]}`, null, null, hi, en));
    if (turned('minPressureM', 'maxPressureM')) {
      const was = has('maxPressureM'); fitted.maxPressureM = has('minPressureM') + model.maxPressureM - model.minPressureM;
      both('minPressureM', 'maxPressureM', `न्यूनतम दबाव ${has('minPressureM')} m अधिकतम दबाव ${was} m से ज़्यादा है। न्यूनतम वही रखा गया और अधिकतम ${fitted.maxPressureM} m माना गया।`,
        `The least pressure ${has('minPressureM')} m is above the greatest, ${was} m. The least was kept and ${fitted.maxPressureM} m was taken as the greatest.`);
    }
    if ((has('minVelocityMs') || 0.3) > (has('maxVelocityMs') || 3)) { // 0 is an empty field
      fitted.minVelocityMs = 0; fitted.maxVelocityMs = 0;
      both('minVelocityMs', 'maxVelocityMs', 'न्यूनतम वेग अधिकतम वेग से ज़्यादा है। दोनों की जगह ऐप के मान (0.3 और 3 m/s) माने गए।', 'The least velocity is above the greatest. The values of the app, 0.3 and 3 m/s, were taken in their place.');
    }
    if (turned('minPipeMm', 'maxPipeMm')) {
      const was = [has('minPipeMm'), has('maxPipeMm')]; ['minPipeMm', 'maxPipeMm'].forEach((k) => { fitted[k] = model[k]; });
      both('minPipeMm', 'maxPipeMm', `सबसे छोटा पाइप ${was[0]} mm सबसे बड़े पाइप ${was[1]} mm से बड़ा है। उनकी जगह ${model.minPipeMm} और ${model.maxPipeMm} mm माने गए।`,
        `The smallest pipe, ${was[0]} mm, is larger than the largest, ${was[1]} mm. ${model.minPipeMm} and ${model.maxPipeMm} mm were taken in their place.`);
    }
    return notes;
  }

  /**
   * Extra demands or fire water of a project file. ids: the junctions of its network; words: what they are, in both languages.
   * Returns { list: those with a flow that can be, notes }. One that is on no junction stays, so that it is not lost in silence.
   */
  const LOAD_MAX = 500; // L/s, as in the field on the screen
  function loads(given, ids, words) {
    const notes = [], tell = (name, value, hi, en) => notes.push(note('load', name, value, null, hi, en));
    if (absent(given)) return { list: [], notes };
    if (!Array.isArray(given)) { tell('', given, `${words[0]}: सूची पढ़ी नहीं जा सकी और छोड़ दी गई।`, `${words[1]}: the list could not be read and was left out.`); return { list: [], notes }; }
    const rows = given.filter(isObj), lost = [], cut = given.length - rows.length;
    if (cut) tell('', cut, `${words[0]}: ${cut} प्रविष्टि पढ़ी नहीं जा सकी और छोड़ दी गई।`, `${words[1]}: ${cut} entry(ies) could not be read and were left out.`);
    const list = rows.filter((x) => {
      const name = absent(x.label) ? x.nodeId ?? '?' : x.label;
      if (numberOf(x.lps, 0, LOAD_MAX) !== null) { if (!ids.has(x.nodeId)) lost.push(name); return true; }
      tell(name, x.lps, `${words[0]}, जंक्शन ${shown(name)}: "${shown(x.lps ?? '')}" L/s ठीक नहीं है। उसे छोड़ दिया गया।`, `${words[1]}, junction ${shown(name)}: "${shown(x.lps ?? '')}" L/s cannot be right. It was left out.`);
      return false;
    }).map((x) => ({ nodeId: x.nodeId ?? '', label: String(x.label || (ids.has(x.nodeId) ? '' : x.nodeId ?? '?')), lps: Number(x.lps) }));
    if (lost.length) tell(listed(lost), null, `${words[0]}: ${listed(lost)} नेटवर्क का जंक्शन नहीं है, इसलिए वहाँ का पानी हिसाब में नहीं आता। वह सिमुलेशन की सूची में निशान के साथ रहेगा और उसे वहाँ से हटाने तक सिमुलेशन पास नहीं होगा। पानी चाहिए, तो उसे किसी जंक्शन पर लगाएँ।`, `${words[1]}: ${listed(lost)} is no junction of the network, so the water there is not counted. It stays in the list of the simulation, marked, and the simulation does not pass until it is removed there. If the water is needed, put it on a junction.`);
    return { list, notes };
  }
  const setting = (s, given, taken) => note('setting', s[3], given, taken, `${s[2]}: "${shown(given)}" ठीक नहीं है। ${taken === null ? 'उसे छोड़ दिया गया।' : `उसकी जगह ${taken} माना गया।`}`, `The ${s[3]} "${shown(given)}" cannot be right. ${taken === null ? 'It was left out.' : `${taken} was taken in its place.`}`);

  /** Rates of a project: none is below 0. */
  function rates(model, given, fitted) {
    const notes = [];
    if (!isObj(given)) return notes;
    Object.keys(model).forEach((k) => { if (typeof model[k] === 'number' && !absent(given[k]) && numberOf(given[k], 0, 1e12) === null) { fitted[k] = model[k]; notes.push(setting([0, 0, `दर ${k}`, `rate ${k}`], given[k], model[k])); } });
    if (isObj(given.pipeRates) && isObj(fitted.pipeRates)) Object.entries(given.pipeRates).forEach(([d, v]) => {
      if (numberOf(d, 1, 5000) !== null && (absent(v) || numberOf(v, 0, 1e9) !== null)) return;
      delete fitted.pipeRates[d];
      notes.push(setting([0, 0, `पाइप की दर Ø${shown(d)}`, `rate of pipe Ø${shown(d)}`], v, null));
    });
    return notes;
  }

  /** People of the wards and the years of the census, `given` as the file has them and `rows` as they were taken. */
  function people(given, rows) {
    const notes = [], g = isObj(given) ? given : {}, of = (k) => (Array.isArray(g[k]) ? g[k].filter(isObj) : []);
    const wards = of('wards'), census = of('census');
    (rows.wards || []).forEach((w, i) => {
      const raw = wards[i] || {}, who = raw.name || raw.no || `#${i + 1}`;
      [['pop', PEOPLE, 0, 'आबादी', 'population'], ['pctCovered', 100, 100, 'कवर %', 'part covered %'], ['areaHa', 1e7, 0, 'क्षेत्रफल', 'area'], ['households', PEOPLE, 0, 'घर', 'households']].forEach(([k, max, instead, hi, en]) => {
        if (absent(raw[k]) || numberOf(raw[k], 0, max) !== null) return;
        w[k] = instead;
        notes.push(note(k, who, raw[k], instead, `वार्ड ${shown(who)}: ${hi} "${shown(raw[k])}" ठीक नहीं है। उसकी जगह ${instead} माना गया।`, `Ward ${shown(who)}: the ${en} "${shown(raw[k])}" cannot be right. ${instead} was taken in its place.`));
      });
    });
    if (Array.isArray(rows.census)) rows.census = rows.census.filter((c, i) => {
      const raw = census[i] || {};
      if (numberOf(raw.year, 1800, 2200) !== null && numberOf(raw.pop, 0, 1e10) !== null) return true;
      notes.push(note('census', `#${i + 1}`, `${raw.year}, ${raw.pop}`, null, `जनगणना की पंक्ति ${i + 1} (वर्ष "${shown(raw.year ?? '')}", आबादी "${shown(raw.pop ?? '')}") ठीक नहीं है और छोड़ दी गई।`, `Row ${i + 1} of the census (year "${shown(raw.year ?? '')}", population "${shown(raw.pop ?? '')}") cannot be right and was left out.`));
      return false;
    });
    return notes;
  }

  const SHOWN = 100;
  /** The notes as a list for the window. Names and values of a file are text, never HTML. */
  function listHtml(notes, isHi) {
    const esc = need('Spatial', '../core/spatial.js').escHtml, more = notes.length - SHOWN;
    return `<ul style="font-size:12.5px;line-height:1.5;margin:0;padding-left:18px;max-height:50vh;overflow:auto">${notes.slice(0, SHOWN).map((n) => `<li>${esc(typeof n === 'string' ? n : isHi ? n.hi : n.en)}</li>`).join('')}${more > 0 ? `<li>+ ${more}</li>` : ''}</ul>`;
  }

  return { RANGE, SETTINGS, network, settings, loads, rates, people, note, shown, listed, absent, numberOf, listHtml };
});
