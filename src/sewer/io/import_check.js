/**
 * WaterLite — what comes in from a file is looked at here, whoever has read it. A value that cannot be is told by the name of
 * its sewer or manhole, with the value taken in its place. A file without such values comes in exactly as it is.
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

  // What a typed level (m), invert level (m), size (mm) or length (m) can be; more is a slip of the hand. Flow in L/s; depth and drop in m.
  const RANGE = { elevation: { min: -500, max: 9000 }, il: { min: -600, max: 9000 }, diameter: { min: 10, max: 5000 }, length: { min: 0.1, max: 100000 }, manningN: { min: 0.005, max: 0.05 }, demand: { min: -1e-6, max: 5000 }, depth: { min: 0, max: 100 }, dropM: { min: 0, max: 30 } };
  const ABOVE = 20, DEEP = 15, CLIFF = 50; // an invert more than 20 m above the ground is a slip of the hand; a manhole over 15 m deep is only odd
  // The settings of a project: least, greatest, name in Hindi and English. The fields on the screen take the same limits.
  const PEOPLE = 1e8;
  const SETTINGS = {
    lpcd: [40, 500, 'पानी की दर (lpcd)', 'water supply rate (lpcd)'], floatingPct: [0, 30, 'अस्थायी आबादी %', 'floating population %'], satDensity: [50, 1e6, 'संतृप्त घनत्व', 'saturation density'], areaHa: [0, 1e7, 'क्षेत्रफल (ha)', 'area (ha)'],
    baseYear: [1900, 2200, 'आधार वर्ष', 'base year'], wardYear: [0, 2200, 'वार्ड का वर्ष', 'year of the wards'], directUltPop: [0, PEOPLE, 'अंतिम आबादी', 'design population'],
    sewageLpcd: [20, 500, 'सीवेज (लीटर/व्यक्ति/दिन)', 'sewage (L/person/day)'], startDepthM: [0, 10, 'शुरू की गहराई (m)', 'start depth (m)'], // less than the field takes: older projects have 0.9
    maxDepthM: [3.5, 30, 'अधिकतम गहराई (m)', 'greatest depth (m)'], flushIntervalDays: [1, 365, 'Flushing के दिन', 'days between flushings'], maxTerrainZones: [1, 8, 'ज़्यादा से ज़्यादा हिस्से', 'most basins to try'],
    maxMhSpacingM: [5, 500, 'मैनहोल की दूरी (m)', 'spacing of manholes (m)'], bendMhAngleDeg: [0, 180, 'मोड़ का कोण (°)', 'angle of a bend (°)'], minVelBaseMs: [0.1, 3, 'शुरू का न्यूनतम वेग (m/s)', 'least velocity at first (m/s)'],
    minVelDesignMs: [0.1, 3, 'न्यूनतम वेग (m/s)', 'least velocity (m/s)'], maxFillRatio: [0.1, 1, 'पाइप कितना भरे (d/D)', 'depth of flow (d/D)'], manningN: [RANGE.manningN.min, RANGE.manningN.max, 'Manning n', "value of Manning's n"], peakFactor: [1, 10, 'पीक फ़ैक्टर', 'peak factor']
  };

  const THING = { pipe: ['सीवर', 'Sewer'], pump: ['पंप', 'Pump'], valve: ['वाल्व', 'Valve'], junction: ['मैनहोल', 'Manhole'], outfall: ['आउटफ़ॉल/STP', 'Outfall'] };
  // Whatever is no manhole ('junction') is a place where the sewage leaves the network
  const MANHOLE = /^(manhole|man-hole|mh)$/i, OUTFALL = /^(reservoir|tank|outfall|outlet|stp|sps|wwtp|pumping station)$/i, LINK_TYPES = new Set(['pipe', 'pump', 'valve']);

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
    const nameOf = (x) => (absent(x.label) ? (absent(x.id) ? '?' : x.id) : x.label), kind = (x) => THING[x.type] || THING.outfall;
    // One value of one thing: what the file says cannot be, and what was taken
    const bad = (x, what, words, given, taken, unit, how) => {
      const t = kind(x), val = `${taken}${unit ? ` ${unit}` : ''}`;
      notes.push(note(what, nameOf(x), given, taken,
        `${t[0]} ${shown(nameOf(x))}: ${words[0]} "${shown(given)}" ठीक नहीं है। ${taken === null ? 'उसे खाली छोड़ा गया है।' : `उसकी जगह ${val}${how ? ` (${how[0]})` : ''} माना गया।`}`,
        `${t[1]} ${shown(nameOf(x))}: the ${words[1]} "${shown(given)}" cannot be right. ${taken === null ? 'It was left empty.' : `${val}${how ? ` (${how[1]})` : ''} was taken in its place.`}`));
    };
    // The same thing missing in many: told once, with the count
    const lacks = (x, what, words, tail) => { const k = `${kind(x)[1]}|${what}`; if (!none.has(k)) none.set(k, { what, words, tail, kind: kind(x), names: [] }); none.get(k).names.push(nameOf(x)); };
    /** A value that has to be a number between min and max; `instead` gives what is taken otherwise. o: { unit, how, must, tail } */
    const value = (x, key, words, min, max, instead, p) => {
      const v = x[key], q = p || {};
      if (absent(v)) { if (q.must) { x[key] = instead(); lacks(x, key, words, q.tail); } return; }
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

    // --- Names: each manhole and each sewer has one of its own
    const byId = new Map(), linkIds = new Set();
    let next = 1;
    const freshId = (p, has) => { let id; do { id = `${p}${next++}`; } while (has(id)); return id; };
    const twin = (a, b, keys) => keys.every((k) => a[k] === b[k]);
    const goodId = (id) => (typeof id === 'string' && id !== '') || Number.isFinite(id);
    net.nodes = net.nodes.filter((n) => {
      const id = n.id;
      if (n.type !== 'junction' && !OUTFALL.test(n.type)) {
        const given = n.type;
        n.type = 'junction';
        if (absent(given)) lacks(n, 'type', ['प्रकार', 'type'], ['मैनहोल माना गया', 'taken as manhole(s)']); else if (!MANHOLE.test(given)) bad(n, 'type', ['प्रकार', 'type'], given, 'manhole');
      }
      if (!goodId(id)) { n.id = freshId('MH', (k) => byId.has(k)); lacks(n, 'id', ['id', 'id'], ['नया id दिया गया', 'given a new one']); }
      else if (byId.has(String(id))) {
        const same = twin(byId.get(String(id)), n, ['x', 'y', 'type']);
        if (!same) n.id = freshId(`${id}_`, (k) => byId.has(k));
        notes.push(note('id', nameOf(n), id, same ? null : n.id,
          `${kind(n)[0]} ${shown(nameOf(n))}: id "${shown(id)}" फ़ाइल में दो बार है। ${same ? 'दूसरी प्रविष्टि छोड़ दी गई।' : `दूसरे को "${n.id}" नाम दिया गया; सीवर पहले से जुड़े हैं।`}`,
          `${kind(n)[1]} ${shown(nameOf(n))}: the id "${shown(id)}" stands twice in the file. ${same ? 'The second entry was left out.' : `The second one is "${n.id}" now; the sewers go to the first.`}`));
        if (same) return false;
      }
      byId.set(String(n.id), n);
      return true;
    });
    net.links = net.links.filter((l) => {
      if (!LINK_TYPES.has(l.type)) { const given = l.type; l.type = 'pipe'; if (!absent(given) && !/^(sewer|conduit)$/i.test(given)) bad(l, 'type', ['प्रकार', 'type'], given, 'sewer'); } // without a type it always was a sewer
      const a = byId.get(String(l.from)), b = byId.get(String(l.to)), t = kind(l), ends = `${shown(l.from ?? '?')} → ${shown(l.to ?? '?')}`;
      if (!a || !b || a === b) {
        notes.push(note('ends', nameOf(l), ends, null,
          `${t[0]} ${shown(nameOf(l))} (${ends}): ${a && b ? 'दोनों सिरे एक ही मैनहोल पर हैं' : 'सिरे का मैनहोल फ़ाइल में नहीं है'}। उसे छोड़ दिया गया।`,
          `${t[1]} ${shown(nameOf(l))} (${ends}): ${a && b ? 'both ends are the same manhole' : 'the manhole at its end is not in the file'}. It was left out.`));
        return false;
      }
      if (l.from !== a.id) l.from = a.id;
      if (l.to !== b.id) l.to = b.id;
      const id = l.id;
      if (!goodId(id)) l.id = freshId('CO', (k) => linkIds.has(k) || byId.has(k)); // shown nowhere but in place of a missing name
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
      const words = ['जगह', 'place'], how = ['बगल के मैनहोल के बीच रखा गया', 'put between the manholes beside it'];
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
    if (cutBends) notes.push(note('vertices', '', cutBends, null, `${cutBends} सीवर के मोड़ के कुछ बिंदु पढ़े नहीं जा सके; वहाँ सीवर सीधा दिखेगा।`, `Some bends of ${cutBends} sewer(s) could not be read; the sewer is drawn straight there.`));

    // --- Ground levels
    const LEVEL = ['ज़मीन का लेवल', 'ground level'], L0 = RANGE.elevation.min, L1 = RANGE.elevation.max, hasGround = (n) => numberOf(n.elevation, L0, L1) !== null;
    const NEAR = ['बगल के मैनहोल से', 'from the manholes beside it'];
    const nearLevel = (near) => { const gl = Number(mean(near, (m) => Number(m.elevation)).toFixed(2)); return (n) => { n.elevation = gl; }; };
    const wrong = net.nodes.filter((n) => !absent(n.elevation) && !hasGround(n)), saidGl = new Map(wrong.map((n) => [n, n.elevation]));
    wrong.forEach((n) => { n.elevation = null; });
    // Only what is told is worked out; a level that is missing stays missing, to be filled in
    const holes = new Set(net.nodes.filter((n) => !hasGround(n) && !saidGl.has(n)));
    const through = new Set(spread(wrong, (n) => !holes.has(n) && hasGround(n), nearLevel));
    wrong.forEach((n) => { if (through.has(n)) bad(n, 'elevation', LEVEL, saidGl.get(n), null); else { n.glSource = 'idw'; bad(n, 'elevation', LEVEL, saidGl.get(n), n.elevation, 'm', NEAR); } });
    net.nodes.forEach((n) => {
      if (typeof n.elevation === 'string' && !absent(n.elevation)) n.elevation = Number(n.elevation);
      if (absent(n.elevation) && !saidGl.has(n)) lacks(n, 'elevation', LEVEL, ['उनके बिना डिज़ाइन नहीं चलेगा। लेवल भरें, या Tab ② में Auto-Repair चलाएँ', 'the design does not run without them. Enter the levels, or run Auto-Repair in Tab ②']);
    });
    // Levels that are possible, but far from those of all the others
    const js = net.nodes.filter((n) => n.type === 'junction' && hasGround(n) && !saidGl.has(n)), z = js.map((n) => n.elevation).sort((a, b) => a - b);
    const q1 = z[Math.floor(z.length * 0.25)], q3 = z[Math.floor(z.length * 0.75)], room = 4 * Math.max(q3 - q1, 10), fresh = Boolean(o && o.fresh), odd = z.length < 10 ? [] : js.filter((n) => n.elevation < q1 - room || n.elevation > q3 + room), isOdd = new Set(odd);
    // A level off that of every manhole beside it. The one with the most manholes beside it is judged first, so that the good one at the end of a line is not blamed
    const cliff = [], blamed = new Set(fresh ? odd : []), nearOf = (n) => beside.get(n.id).filter((m) => hasGround(m) && !saidGl.has(m) && !blamed.has(m));
    const isCliff = (n) => { const near = nearOf(n); return near.length > 0 && near.every((m) => Math.abs(m.elevation - n.elevation) > CLIFF); };
    js.filter((n) => !blamed.has(n) && isCliff(n)).sort((a, b) => nearOf(b).length - nearOf(a).length).forEach((n) => { if (isCliff(n)) { cliff.push(n); blamed.add(n); isOdd.add(n); } }); // its invert is not held against such a level

    // --- Invert levels, held against a ground level that is really known: not one the app has assumed, nor a 0 for "not entered"
    const known = (n) => !absent(n.elevation) && n.glSource !== 'default' && Math.abs(n.elevation) > 0.001 && !isOdd.has(n), above = [], deep = [];
    net.nodes.forEach((n) => {
      if (absent(n.il)) { if (typeof n.il === 'string') n.il = null; } else { // the calculation would take an empty text as 0 m
        const given = n.il, il = numberOf(given, RANGE.il.min, RANGE.il.max), depth = il !== null && known(n) ? n.elevation - il : null;
        if (il === null || (depth !== null && (depth < -ABOVE || depth > RANGE.depth.max))) {
          n.il = null;
          const gl = known(n) ? n.elevation : null;
          notes.push(note('il', nameOf(n), given, null,
            `${kind(n)[0]} ${shown(nameOf(n))}: IL "${shown(given)}" ठीक नहीं है${gl === null ? '' : ` (ज़मीन का लेवल ${gl} m है)`}। उसे खाली छोड़ा गया है; डिज़ाइन चलाने पर नया IL बनेगा।`,
            `${kind(n)[1]} ${shown(nameOf(n))}: the invert level "${shown(given)}" cannot be right${gl === null ? '' : ` (the ground level is ${gl} m)`}. It was left empty; the design works out a new one.`));
        } else {
          if (il !== given) n.il = il;
          if (depth !== null && n.type === 'junction' && (depth < -0.005 || depth > DEEP)) (depth < 0 ? above : deep).push(`${nameOf(n)} (GL ${n.elevation}, IL ${il})`);
        }
      }
      value(n, 'depth', ['गहराई', 'depth'], RANGE.depth.min, RANGE.depth.max, () => null, { unit: 'm' });
      value(n, 'demand', ['बहाव', 'flow'], RANGE.demand.min, RANGE.demand.max, () => 0, { unit: 'L/s' });
      if (n.type !== 'junction') value(n, 'head', ['पानी का लेवल', 'water level'], RANGE.il.min, RANGE.il.max + 500, () => (absent(n.il) ? null : n.il), { unit: 'm' });
    });

    // --- Sewers
    const drawnOf = (l) => {
      const a = nodeOf(l.from), b = nodeOf(l.to), pts = Array.isArray(l.vertices) && l.vertices.length > 1 ? l.vertices : [a, b];
      let d = 0;
      for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      return d;
    };
    let scale = null; // metres of a sewer for one unit on the map, from those whose length is good
    const measured = (l) => {
      if (scale === null) {
        const r = net.links.filter((k) => k.type === 'pipe' && numberOf(k.length, 0.1, RANGE.length.max) !== null).map((k) => k.length / drawnOf(k)).filter((v) => v > 0 && Number.isFinite(v)).sort((a, b) => a - b);
        scale = r.length ? r[r.length >> 1] : 1;
      }
      const d = drawnOf(l) * scale;
      return d > 0 ? Number(Math.min(RANGE.length.max, Math.max(0.5, d)).toFixed(2)) : 30;
    };
    const solver = need('SewerSolver', '../engine/sewer/hydraulics.js');
    net.links.forEach((l) => {
      if (!absent(l.status) && l.status !== 'open' && l.status !== 'closed') {
        const given = l.status, s = String(given).toLowerCase();
        l.status = /^(closed|shut|off|0|false)$/.test(s) ? 'closed' : 'open';
        if (!/^(open|closed)$/.test(s)) bad(l, 'status', ['स्थिति', 'status'], given, l.status);
      }
      const must = l.type === 'pipe';
      value(l, 'length', ['लंबाई', 'length'], Number.MIN_VALUE, RANGE.length.max, () => measured(l), { unit: 'm', must, how: ['नक्शे पर नापी हुई', 'measured on the map'], tail: ['नक्शे पर नापी हुई दूरी ली गई', 'the distance on the map was taken'] });
      value(l, 'diameter', ['व्यास', 'diameter'], RANGE.diameter.min, RANGE.diameter.max, () => 200, { unit: 'mm', must, tail: ['200 mm माना गया', '200 mm was taken'] });
      value(l, 'manningN', ['Manning n', "value of Manning's n"], RANGE.manningN.min, RANGE.manningN.max, () => solver.getManningN({ material: l.material }), { how: ['सामग्री के हिसाब से', 'by the material'] });
      value(l, 'dropM', ['मैनहोल में गिराव', 'drop at the manhole'], RANGE.dropM.min, RANGE.dropM.max, () => null, { unit: 'm' });
      if (!absent(l.slope) && Number(l.slope) !== 0) { // 0: none is written
        const as = /^\s*1\s*in\s*(\d.*)$/i.exec(l.slope), given = l.slope;
        if (as) l.slope = `1:${as[1].trim()}`; // "1 in 155" would be read as 1
        if (solver.parseSlopeString(l.slope) === null) { delete l.slope; bad(l, 'slope', ['ढाल', 'slope'], given, null); }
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

    none.forEach((m) => notes.push(note(m.what, listed(m.names), null, null, `बिना ${m.words[0]} के ${m.names.length} ${m.kind[0]} (${listed(m.names)}): ${m.tail[0]}।`, `${m.names.length} ${m.kind[1].toLowerCase()}(s) without ${m.words[1]} (${listed(m.names)}): ${m.tail[1]}.`)));

    // --- Possible, but odd: told and kept. A cliff beside a manhole also in a saved project: the design would dig down to it
    const say = (what, list, hi, en) => { if (list.length) notes.push(note(what, listed(list), null, null, `${list.length} मैनहोल ${hi}: ${listed(list)}। मान वैसे ही रखे हैं, जाँच लें।`, `${list.length} manhole(s) ${en}: ${listed(list)}. Kept as they are: check them.`)); };
    say('odd', cliff.map((n) => `${nameOf(n)} = ${n.elevation} m`), `का लेवल बगल के हर मैनहोल से ${CLIFF} m से ज़्यादा अलग है`, `with a level more than ${CLIFF} m off that of every manhole beside it`);
    if (fresh) {
      say('odd', odd.map((n) => `${nameOf(n)} = ${n.elevation} m`), `का लेवल बाकी शहर (ज़्यादातर ${q1} से ${q3} m) से बहुत अलग है`, `with a level far from the rest of the town (mostly ${q1} to ${q3} m)`);
      say('il', above, 'में IL ज़मीन से ऊपर है', 'with the invert above the ground');
      say('il', deep, `${DEEP} m से ज़्यादा गहरे हैं`, `more than ${DEEP} m deep`);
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
    if (typeof fitted.startDepthM === 'number' && fitted.startDepthM >= fitted.maxDepthM) {
      notes.push(setting(SETTINGS.startDepthM, `${fitted.startDepthM} m, ${fitted.maxDepthM} m`, model.startDepthM, ['शुरू की गहराई अधिकतम गहराई से कम होनी चाहिए', 'the start depth has to be less than the greatest depth']));
      fitted.startDepthM = model.startDepthM;
    }
    return notes;
  }
  const setting = (s, given, taken, why) => note('setting', s[3], given, taken, `${s[2]}: "${shown(given)}" ठीक नहीं है${why ? ` (${why[0]})` : ''}। ${taken === null ? 'उसे छोड़ दिया गया।' : `उसकी जगह ${taken} माना गया।`}`, `The ${s[3]} "${shown(given)}" cannot be right${why ? ` (${why[1]})` : ''}. ${taken === null ? 'It was left out.' : `${taken} was taken in its place.`}`);

  /** Rates of a project: none is below 0. */
  function rates(model, given, fitted) {
    const notes = [];
    if (!isObj(given)) return notes;
    Object.keys(model).forEach((k) => { if (typeof model[k] === 'number' && !absent(given[k]) && numberOf(given[k], 0, /Pct$/.test(k) ? 100 : 1e12) === null) { fitted[k] = model[k]; notes.push(setting([0, 0, `दर ${k}`, `rate ${k}`], given[k], model[k])); } });
    if (isObj(given.sewerRates) && isObj(fitted.sewerRates)) Object.entries(given.sewerRates).forEach(([d, v]) => {
      if (numberOf(d, 1, 5000) !== null && (absent(v) || numberOf(v, 0, 1e9) !== null)) return;
      delete fitted.sewerRates[d];
      notes.push(setting([0, 0, `सीवर की दर Ø${shown(d)}`, `rate of sewer Ø${shown(d)}`], v, null));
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

  return { RANGE, SETTINGS, network, settings, rates, people, note, shown, listed, absent, numberOf, listHtml };
});
