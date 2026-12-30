/* What comes in from a file: a value that cannot be is told by the name of its sewer or manhole, in both languages, and never taken in silence. A good file comes in exactly as it is. Sewer only. */
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), src = (p) => require(`../src/sewer/${p}`);
const State = src('core/state.js'), Check = src('io/import_check.js'), Kml = src('io/kml_io.js'), Cmp = src('io/compare.js'), Layout = src('engine/common/layout.js');
const Projects = src('core/projects.js'), Solver = src('engine/sewer/hydraulics.js'), Design = src('engine/sewer/design.js'), Samples = src('core/samples.js'), Town = require('./mock_town.js');
const S = State.store, copy = (v) => JSON.parse(JSON.stringify(v)), HINDI = /[\u0900-\u097f]/;

/** Six manholes on a line that falls to an outfall, 30 m apart, all good. */
const line = () => ({
  name: 'line', formula: 'MANNING',
  nodes: [1, 2, 3, 4, 5, 6].map((i) => ({ id: `M${i}`, label: `MH-${i}`, type: 'junction', x: i * 30, y: 0, elevation: 90 - i * 0.2, il: Number((88.5 - i * 0.3).toFixed(2)), demand: 1 }))
    .concat([{ id: 'O', label: 'STP-1', type: 'reservoir', x: 210, y: 0, elevation: 88.5, il: 86.4, head: 86.4, demand: 0 }]),
  links: [1, 2, 3, 4, 5, 6].map((i) => ({ id: `S${i}`, label: `CO-${i}`, type: 'pipe', from: `M${i}`, to: i < 6 ? `M${i + 1}` : 'O', length: 30, diameter: 200, material: 'RCC NP3', manningN: 0.013, slope: '1:100', status: 'open' }))
});
const node = (n, id) => n.nodes.find((x) => x.id === id), link = (n, id) => n.links.find((x) => x.id === id);
/** The network after the check, with its notes; spoil(net) does the harm first. */
const taken = (spoil, o) => { const net = line(); spoil(net); State.ensureNetworkArrays(net); const notes = Check.network(net, o); return { net, notes, en: notes.map((n) => n.en).join('\n'), hi: notes.map((n) => n.hi).join('\n') }; };
const told = (r, ...parts) => parts.forEach((p) => { assert(p instanceof RegExp ? p.test(r.en) : r.en.includes(p), `"${p}" is not told: ${r.en || 'nothing'}`); });
const bothLanguages = (notes) => { assert(notes.length); notes.forEach((n) => { assert(HINDI.test(n.hi) && !HINDI.test(n.en) && !/undefined|NaN|null|\[object/.test(n.hi + n.en), JSON.stringify(n)); }); };
const NOT_SEWER = /junction|pressure|tube ?well|supply|जंक्शन|दबाव|ट्यूबवेल/i;
/** It can be solved and designed, and nothing comes out that no sewer has. */
const works = (net) => {
  const r = Solver.solveSewerNetwork(net);
  assert(r.ok && Object.values(r.linkResults).every((x) => Number.isFinite(x.velocity) && x.velocity < 12), `solved to ${JSON.stringify(Object.values(r.linkResults || {}).map((x) => x.velocity))}`);
  const d = copy(net), res = Design.runSewerDesign(d, copy(S.sewerCriteria), null);
  assert(res.ok, res.error); d.nodes.forEach((n) => assert(n.elevation - n.il < 20 && n.elevation - n.il > -0.01, `${n.label}: ${n.elevation} - ${n.il}`));
};
const tests = {};

tests['a good network stays as it is, to the last letter, and nothing is told'] = () => {
  const nets = [line(), Town.sewer({ w: 12, h: 9, pop: 20000, seed: 5 }).net, Samples.getSample('sewer_gravity')].concat(Object.keys(Samples.SAMPLES || {}).map((k) => Samples.getSample(k)));
  nets.forEach((n) => {
    const net = State.ensureNetworkArrays(copy(n)), before = JSON.stringify(net), notes = Check.network(net, { fresh: true });
    assert.deepStrictEqual(notes.map((x) => x.en), [], net.name);
    assert.strictEqual(JSON.stringify(net), before);
  });
  works(line());
};

tests['sizes, lengths and n of sewers that cannot be are told with the sewer and the value taken'] = () => {
  const cases = [['diameter', -200, 200], ['diameter', 'x', 200], ['diameter', 0, 200], ['diameter', 0.2, 200], ['diameter', 1e6, 200], ['length', 1e9, 30], ['length', -5, 30], ['length', 0, 30], ['length', 'abc', 30], ['manningN', 13, 0.013], ['manningN', -0.013, 0.013], ['manningN', 'smooth', 0.013]];
  cases.forEach(([k, v, want]) => {
    const r = taken((n) => { link(n, 'S3')[k] = v; });
    assert.strictEqual(link(r.net, 'S3')[k], want, `${k} ${v}`);
    assert.strictEqual(r.notes.length, 1, r.en);
    told(r, 'CO-3', `"${v}"`, String(want)); assert(r.hi.includes('CO-3') && r.hi.includes(`"${v}"`));
    bothLanguages(r.notes); works(r.net);
  });
  const far = taken((n) => { n.nodes.forEach((x) => { x.x *= 2; }); link(n, 'S3').length = -1; });
  assert.strictEqual(link(far.net, 'S3').length, 30, 'the length on the map, at the scale of the other sewers');
  const dwc = taken((n) => { Object.assign(link(n, 'S3'), { material: 'DWC HDPE', manningN: 13 }); });
  assert.strictEqual(link(dwc.net, 'S3').manningN, 0.011, 'n of its material');
};

tests['a number written as text is that number; an unusual but possible value stays'] = () => {
  const r = taken((n) => { Object.assign(link(n, 'S3'), { diameter: '200', length: ' 30 ', manningN: '0.013' }); Object.assign(node(n, 'M3'), { elevation: '89.4', il: '87.6', demand: '1' }); link(n, 'S4').length = 0.4; link(n, 'S5').diameter = 1800; node(n, 'M5').demand = -1e-15; });
  assert.deepStrictEqual(r.notes, []);
  assert.deepStrictEqual([link(r.net, 'S3').diameter, link(r.net, 'S3').length, link(r.net, 'S3').manningN, node(r.net, 'M3').elevation, node(r.net, 'M3').il, node(r.net, 'M3').demand, link(r.net, 'S4').length, link(r.net, 'S5').diameter, node(r.net, 'M5').demand],
    [200, 30, 0.013, 89.4, 87.6, 1, 0.4, 1800, -1e-15]);
};

tests['ground levels and flows that cannot be are told; the level comes from the manholes beside it'] = () => {
  [99999, -9999, 'abc'].forEach((v) => {
    const r = taken((n) => { node(n, 'M3').elevation = v; });
    assert.strictEqual(node(r.net, 'M3').elevation, 89.4); assert.strictEqual(node(r.net, 'M3').glSource, 'idw'); assert.strictEqual(node(r.net, 'M3').il, 87.6);
    told(r, 'MH-3', `"${v}"`, '89.4'); bothLanguages(r.notes); works(r.net);
  });
  [1e9, -5, 'much'].forEach((v) => {
    const r = taken((n) => { node(n, 'M2').demand = v; });
    assert.strictEqual(node(r.net, 'M2').demand, 0); told(r, 'MH-2', `"${v}"`, 'flow'); bothLanguages(r.notes); works(r.net);
  });
};

tests['invert levels that cannot be are told and left empty; an empty one is no level of 0 m'] = () => {
  [805, 'abc', -9999, 1e6, -60].forEach((v) => {
    const r = taken((n) => { node(n, 'M3').il = v; });
    assert.strictEqual(node(r.net, 'M3').il ?? null, null, String(v)); assert.strictEqual(r.notes.length, 1, r.en);
    told(r, 'MH-3', `"${v}"`, 'invert level', 'empty'); bothLanguages(r.notes); works(r.net);
  });
  ['', '  ', null].forEach((v) => {
    const r = taken((n) => { node(n, 'M3').il = v; });
    assert.deepStrictEqual(r.notes, []); assert.strictEqual(Solver.getNodeInvert(node(r.net, 'M3')), 89.4 - 1.5, `an empty level "${v}" is counted as a level`); works(r.net);
  });
  // The ground level is not known there, so nothing can be said of the invert level
  const unknown = taken((n) => { Object.assign(node(n, 'M3'), { elevation: 300, glSource: 'default' }); Object.assign(node(n, 'M4'), { elevation: 0 }); });
  assert.deepStrictEqual(unknown.notes.map((n) => n.what), ['odd'], 'the ground level is told, not the invert'); assert.deepStrictEqual([node(unknown.net, 'M3').il, node(unknown.net, 'M4').il], [87.6, 87.3]);
  [-3, 150, 'deep'].forEach((v) => {
    const r = taken((n) => { delete node(n, 'M3').il; node(n, 'M3').depth = v; });
    assert.strictEqual(node(r.net, 'M3').depth ?? null, null); told(r, 'MH-3', `"${v}"`, 'depth'); bothLanguages(r.notes); works(r.net);
  });
  const out = taken((n) => { Object.assign(node(n, 'O'), { il: 'low', head: 'low' }); }); told(out, 'STP-1', '"low"'); bothLanguages(out.notes); works(out.net);
};

tests['an invert above the ground or very deep is told in a new file and kept; in a saved project it is not told again'] = () => {
  const spoil = (n) => { node(n, 'M3').il = 89.9; node(n, 'M5').il = 70; }, r = taken(spoil, { fresh: true });
  assert.strictEqual(r.notes.length, 2, r.en); told(r, /MH-3/, 'above the ground', /MH-5/, 'deep', /check/i); bothLanguages(r.notes);
  assert.deepStrictEqual([node(r.net, 'M3').il, node(r.net, 'M5').il], [89.9, 70]);
  assert.deepStrictEqual(taken(spoil).notes, []);
};

tests['a slope is read as it is written; one that is none is told'] = () => {
  const slopes = ['1:155', '1/155', '1 in 155', '1 IN 155', 0.00645, '0.645%', 155];
  slopes.forEach((v) => { const r = taken((n) => { link(n, 'S3').slope = v; }); assert.deepStrictEqual(r.notes, [], String(v)); const s = Solver.parseSlopeString(link(r.net, 'S3').slope); assert(Math.abs(s - 1 / 155) < 1e-4, `${v} is read as ${s}`); });
  ['', null, 0, '0'].forEach((v) => assert.deepStrictEqual(taken((n) => { link(n, 'S3').slope = v; }).notes, [], `"${v}" is no slope, and no fault`));
  ['steep', -0.01, '1:0'].forEach((v) => { const r = taken((n) => { link(n, 'S3').slope = v; }); assert.strictEqual(r.notes.length, 1, String(v)); told(r, 'CO-3', `"${v}"`, 'slope'); bothLanguages(r.notes); assert.strictEqual(Solver.parseSlopeString(link(r.net, 'S3').slope), null); });
  [-2, 80, 'x'].forEach((v) => { const r = taken((n) => { link(n, 'S3').dropM = v; }); told(r, 'CO-3', `"${v}"`, 'drop'); assert.strictEqual(link(r.net, 'S3').dropM, undefined); bothLanguages(r.notes); works(r.net); });
};

tests['what is missing in many is told once, with the count'] = () => {
  const r = taken((n) => { n.links.slice(0, 4).forEach((l) => { delete l.diameter; delete l.length; }); ['M2', 'M3', 'M4'].forEach((id) => { node(n, id).elevation = null; }); });
  assert.strictEqual(r.notes.length, 3, r.en);
  told(r, '4 sewer(s) without diameter', '4 sewer(s) without length', 'CO-1', '200 mm', '3 manhole(s) without ground level', 'MH-3', 'design'); bothLanguages(r.notes);
  assert(r.net.links.every((l) => l.diameter > 0 && l.length === 30), JSON.stringify(r.net.links.map((l) => l.length)));
  assert.strictEqual(node(r.net, 'M3').elevation, null, 'a missing level stays missing, so that it can be filled in');
};

tests['a level far from the rest of the town is told in a new file and kept'] = () => {
  const town = () => { const n = Town.sewer({ w: 8, h: 6, pop: 8000, seed: 3 }).net, c = copy(n); c.nodes[7].elevation = 25; return c; };
  const net = town(), il = net.nodes[7].il, notes = Check.network(net, { fresh: true }), odd = notes.filter((n) => n.what === 'odd');
  assert(odd.length === 1 && / = 25 m/.test(odd[0].en) && /check/i.test(odd[0].en), JSON.stringify(notes)); bothLanguages(notes);
  assert(il > 80 && notes.length === 1); assert.deepStrictEqual([net.nodes[7].elevation, net.nodes[7].il], [25, il], 'the invert level is not to blame');
  const saved = Check.network(town()); assert(saved.length === 1 && / = 25 m/.test(saved[0].en), 'in a saved project it is told by the manholes beside it');
};

tests['a sewer to a manhole that is not there, or to itself, is left out and told'] = () => {
  const r = taken((n) => { n.links.push({ id: 'X1', label: 'X-1', type: 'pipe', from: 'M2', to: 'M99', length: 50, diameter: 200 }, { id: 'X2', label: 'X-2', type: 'pipe', from: 'M2', to: 'M2', length: 50, diameter: 200 }, { id: 'X3', label: 'X-3', to: 'M1' }); });
  assert.strictEqual(r.net.links.length, 6); assert.strictEqual(r.notes.length, 3);
  told(r, 'X-1', 'M99', 'X-2', 'X-3', 'manhole'); bothLanguages(r.notes); works(r.net);
};

tests['ids are compared as text; twins get a name of their own and nothing is lost'] = () => {
  const num = taken((n) => { n.nodes.forEach((x) => { if (x.id !== 'O') x.id = Number(x.id.slice(1)); }); n.links.forEach((l) => { l.from = l.from.replace(/^M/, ''); l.to = l.to.replace(/^M/, ''); }); });
  assert.deepStrictEqual(num.notes, []); assert.strictEqual(num.net.links.length, 6); works(num.net);
  const r = taken((n) => { n.nodes.push({ id: 'M3', label: 'other', type: 'junction', x: 900, y: 50, elevation: 89, demand: 2 }); n.links.push(Object.assign({}, link(n, 'S2'), { label: 'CO-2b', to: 'M5' })); });
  assert.strictEqual(new Set(r.net.nodes.map((x) => x.id)).size, 8); assert.strictEqual(new Set(r.net.links.map((x) => x.id)).size, 7);
  told(r, 'other', '"M3"', 'CO-2b', '"S2"'); bothLanguages(r.notes);
  const same = taken((n) => { n.nodes.push(copy(node(n, 'M3'))); });
  assert.strictEqual(same.net.nodes.length, 7); told(same, 'MH-3', 'left out');
};

tests['kinds of nodes: a manhole is no outfall, an outfall stays one, an unknown kind is told'] = () => {
  const mh = taken((n) => { node(n, 'M3').type = 'manhole'; node(n, 'M4').type = 'MH'; node(n, 'O').type = 'outfall'; });
  assert.deepStrictEqual(mh.notes, []); assert.deepStrictEqual(['M3', 'M4', 'O'].map((id) => node(mh.net, id).type), ['junction', 'junction', 'outfall']); works(mh.net);
  ['STP', 'sps', 'tank', 'Outfall'].forEach((t) => { const r = taken((n) => { node(n, 'O').type = t; }); assert.deepStrictEqual(r.notes, [], t); assert.notStrictEqual(node(r.net, 'O').type, 'junction'); });
  const r = taken((n) => { node(n, 'M4').type = 'hydrant'; delete node(n, 'M5').type; node(n, 'M3').x = 'east'; });
  assert.deepStrictEqual(['M4', 'M5'].map((id) => node(r.net, id).type), ['junction', 'junction']); assert.strictEqual(node(r.net, 'M3').x, 90);
  told(r, 'MH-4', '"hydrant"', 'MH-5', 'MH-3', 'east'); bothLanguages(r.notes); works(r.net);
  const st = taken((n) => { link(n, 'S5').status = 'half'; link(n, 'S4').status = 'OPEN'; }); assert.strictEqual(st.notes.length, 1); told(st, 'CO-5', '"half"');
};

tests['what is no sewer, manhole or road is left out and counted; names of a file are never HTML'] = () => {
  const r = taken((n) => { n.nodes.push(null); n.links.push(7); n.roads = [null, { name: 'R', points: [{ x: 0, y: 0 }, { x: 'a', y: 1 }, { x: 5, y: 5 }] }]; n.wardsPoly = [{ name: 'W', points: 'none' }]; link(n, 'S3').vertices = [null, { x: 1, y: 1 }]; n.spots = [{ label: 'S', x: 1, y: 1, gl: 'x' }]; });
  assert.strictEqual(r.net.nodes.length, 7); assert.strictEqual(r.net.links.length, 6);
  assert.deepStrictEqual(r.net.roads.map((x) => x.points.length), [2]); assert.strictEqual(r.net.wardsPoly.length, 0); assert.strictEqual(r.net.spots.length, 0);
  told(r, 'nodes', 'links', 'roads', '(R)', '(W)', '(S)', 'bends'); bothLanguages(r.notes);
  const html = Check.listHtml(taken((n) => { Object.assign(link(n, 'S3'), { label: '<img src=x onerror=alert(1)>', diameter: '<b>' }); }).notes, true);
  assert(!/<img|<b>/.test(html) && /&lt;img/.test(html));
};

tests['a project file: its settings, people and rates are looked at, and good ones open as they were saved'] = () => {
  const t = Town.sewer({ w: 10, h: 8, pop: 15000, seed: 2 }), good = copy(State.projectFile());
  assert(State.openProjectFile(copy(good), 'good')); assert.deepStrictEqual(S.importNotes.map((n) => n.en), []);
  const again = copy(State.projectFile()); ['nodes', 'links'].forEach((k) => assert.deepStrictEqual(again[k], good[k], k)); ['sewerCriteria', 'population', 'sor'].forEach((k) => assert.deepStrictEqual(again.waterliteProject[k], good.waterliteProject[k], k));
  const bad = copy(good), own = bad.waterliteProject;
  bad.nodes.push(null); bad.links[4].diameter = -200; bad.nodes.find((n) => n.type === 'junction').elevation = 'abc';
  Object.assign(own.population, { lpcd: 1e6, baseYear: 26, directUltPop: -5000 }); Object.assign(own.sewerCriteria, { sewageLpcd: -5, manningN: 1.3, maxFillRatio: 80, maxDepthM: 'deep' }); Object.assign(own.sor, { gstPct: -18, sewerRates: { 200: -7, 300: 2600 } });
  own.population.wards = [{ name: 'Ward A', pop: 1e12 }, { name: 'Ward B', pop: 500 }]; own.population.census = [{ year: 2011, pop: 9000 }, { year: 11, pop: 9000 }];
  assert(State.openProjectFile(bad, 'bad'));
  const en = S.importNotes.map((n) => n.en).join('\n'), cr = State.defaultSewerCriteria ? State.defaultSewerCriteria() : { sewageLpcd: 108, manningN: 0.013, maxFillRatio: 0.8, maxDepthM: 7.5 };
  ['-200', '"abc"', 'nodes', 'lpcd', 'base year', 'design population', 'sewage', "Manning's n", 'depth of flow', 'greatest depth', 'gstPct', '\u00d8200', 'Ward A', 'census'].forEach((w) => assert(en.includes(w), `${w} is not told: ${en}`));
  bothLanguages(S.importNotes);
  ['sewageLpcd', 'manningN', 'maxFillRatio', 'maxDepthM'].forEach((k) => assert.strictEqual(S.sewerCriteria[k], cr[k], k)); assert.strictEqual(S.population.lpcd, 135); assert.strictEqual(S.sor.gstPct, 18); assert.deepStrictEqual(S.sor.sewerRates, { 300: 2600 });
  assert.deepStrictEqual(S.population.wards.map((w) => w.pop), [0, 500]); assert.strictEqual(S.population.census.length, 1);
  assert(State.openProjectFile(copy(good), 'good')); assert.deepStrictEqual(S.importNotes, [], 'the notes of the last file are gone');
  // A project of an older version: its start depth was less than the field takes today
  const old = copy(good); old.waterliteProject.sewerCriteria.startDepthM = 0.9; assert(State.openProjectFile(old, 'old')); assert.deepStrictEqual(S.importNotes, []); assert.strictEqual(S.sewerCriteria.startDepthM, 0.9);
  assert(t.net);
};

tests['a file with one entry that is no manhole opens; one without any is refused'] = () => {
  assert(Projects.isNetwork({ nodes: [null, { id: 'A' }], links: [3, {}] }) && Projects.isNetwork({ nodes: [], links: [] }));
  [null, 7, {}, { nodes: 5 }, { nodes: [1, 2] }, { nodes: [], links: 'x' }].forEach((v) => assert(!Projects.isNetwork(v), JSON.stringify(v)));
};

tests['the settings are held to the same limits as the fields on the screen, and the app\u2019s own are within them'] = () => {
  const read = (f) => fs.readFileSync(path.join(ROOT, 'src/sewer/ui', f), 'utf8'), screens = read('tabs/tabs_1_4.js') + read('tabs/tabs_5_8.js');
  let seen = 0;
  State.resetPopulation('blank'); State.resetCriteria(); delete S.population.cityUltPop; // of the made-up town, not of the app
  const own = [S.population, S.sewerCriteria], numbers = own.flatMap((x) => Object.keys(x).filter((k) => typeof x[k] === 'number'));
  assert.deepStrictEqual(numbers.filter((k) => !Check.SETTINGS[k]), [], 'settings without limits'); assert.deepStrictEqual(Object.keys(Check.SETTINGS).filter((k) => !numbers.includes(k)), [], 'limits of no setting');
  for (const m of screens.matchAll(/'#t\d\w+', '(\w+)', \{ min: ([\d.]+)(?:, max: ([\d.]+))?(?:, empty: \d+)? \}/g)) {
    const s = Check.SETTINGS[m[1]]; seen++;
    assert(s && (s[0] === Number(m[2]) || m[1] === 'startDepthM') && (m[3] === undefined || s[1] === Number(m[3])), `${m[1]}: the file ${s && s[0]}..${s && s[1]}, the screen ${m[2]}..${m[3]}`);
  }
  assert(seen >= 9, `only ${seen} fields were found`);
  const ui = read('utils.js');
  ['elevation', 'il', 'diameter', 'length'].forEach((k) => { const r = Check.RANGE[k], m = new RegExp(`${k}: \\{ min: (-?[\\d.]+), max: ([\\d.]+) \\}`).exec(ui); assert(m && Number(m[1]) === r.min && Number(m[2]) === r.max, k); });
  const mat = /data-mf="manningN" type="number" step="[\d.]+" min="([\d.]+)" max="([\d.]+)"/.exec(read('modals.js')); assert.deepStrictEqual([Check.RANGE.manningN.min, Check.RANGE.manningN.max], [Number(mat[1]), Number(mat[2])]);
  own.forEach((x) => assert.deepStrictEqual(Check.settings(copy(x), copy(x), {}), []));
};

const kml = (places, end) => `<?xml version="1.0"?><kml><Document>${places.join('')}${end === undefined ? '</Document></kml>' : end}`;
const way = (name, pts) => `<Placemark><name>${name}</name><LineString><coordinates>${pts.join(' ')}</coordinates></LineString></Placemark>`, spot = (name, at) => `<Placemark><name>${name}</name><Point><coordinates>${at}</coordinates></Point></Placemark>`;
const roads = [1, 2, 3, 4].map((i) => way(`Road ${i}`, [`82.${900 + i},25.300,0`, `82.${900 + i},25.310,0`, `82.${900 + i},25.320,0`]));

tests['a KML tells the points, lines and levels it could not take, and says nothing of a good one'] = () => {
  const ok = Kml.parseKML(kml(roads)); assert.deepStrictEqual([ok.roads.length, ok.notes], [4, []]);
  const bad = Kml.parseKML(kml(roads.concat(way('Broken <i>', ['82.905,25.300,0', 'x,y', '82.905,25.310,0', '82.905;25.32']), way('Swapped', ['25.300,82.905,0', '25.310,82.905,0']), way('Sea', ['0.5,0.5,0', '0.6,0.5,0']))));
  const en = bad.notes.map((n) => n.en).join('\n'); bothLanguages(bad.notes);
  assert(/2 point/.test(en) && /Broken/.test(en), en); assert(/Swapped/.test(en) && /latitude and longitude/.test(en), en); assert(/Sea/.test(en), en);
  const cut = Kml.parseKML(kml(roads, '<Placemark><name>Last road</name><LineString><coordinates>82.9')); assert.strictEqual(cut.roads.length, 4);
  assert(cut.notes.length === 1 && /Last road/.test(cut.notes[0].en) && /cut off/.test(cut.notes[0].en), JSON.stringify(cut.notes)); bothLanguages(cut.notes);
  const out = Kml.parseKML(kml(roads.concat(spot('STP 1', '82.902,25.305,0'), spot('Outfall 2', '82.903,25.305,81.5')))); assert.strictEqual(out.sources.length, 2);
  assert(out.notes.length === 1 && /STP 1/.test(out.notes[0].en) && !/Outfall 2/.test(out.notes[0].en) && /100 m/.test(out.notes[0].en)); bothLanguages(out.notes);
  bad.notes.concat(cut.notes, out.notes).forEach((n) => assert(!NOT_SEWER.test(n.en + n.hi) && !/tank|टंकी/.test(n.en + n.hi), n.en));
};

tests['spot levels of a KML: a missing one, one out of a name and an impossible one are told'] = () => {
  const good = Kml.parseKML(kml([spot('a', '82.90,25.30,81.2'), spot('GL 82.5', '82.91,25.30,0'), spot('83.1', '82.92,25.30,0')])); assert.deepStrictEqual([good.spots.map((s) => s.gl), good.notes], [[81.2, 82.5, 83.1], []]);
  const bad = Kml.parseKML(kml([spot('a', '82.90,25.30,81.2'), spot('corner', '82.91,25.30,0'), spot('SP-12', '82.92,25.30,0'), spot('GL 99999', '82.93,25.30,0')])), en = bad.notes.map((n) => n.en).join('\n');
  assert(/corner/.test(en) && /100 m/.test(en) && /SP-12 = -12 m/.test(en) && /GL 99999/.test(en), en); bothLanguages(bad.notes);
  assert(bad.spots.every((s) => s.gl < 9000));
};

const csvNet = () => State.ensureNetworkArrays({ nodes: [0, 1, 2, 3].map((i) => ({ id: `M${i}`, label: `MH-${i}`, type: 'junction', x: i * 100, y: 0, elevation: 50, demand: 1 })), links: [] });
tests['a CSV of levels tells every row it leaves out; levels of another place are not put on this network'] = () => {
  const good = csvNet(), r0 = Layout.importSpotLevelsCSV(good, 'x,y,gl\n0,0,80\n100,0,81\n200,0,82\n300,0,83\n', { applyToNodes: true });
  assert.deepStrictEqual([r0.notes, good.nodes.map((n) => n.elevation)], [[], [80, 81, 82, 83]]);
  const net = csvNet(), r = Layout.importSpotLevelsCSV(net, 'x,y,gl\n0,0,80\n100,0,9999\n200,0,low\n300,0,83\n', { applyToNodes: true }), en = r.notes.map((n) => n.en).join('\n');
  assert(r.ok && /line 3/i.test(en) && /9999/.test(en) && /line 4/i.test(en), en); bothLanguages(r.notes);
  assert(net.nodes.every((n) => n.elevation >= 80 && n.elevation <= 83));
  const away = csvNet(), a = Layout.importSpotLevelsCSV(away, 'x,y,gl\n600000,2800000,70\n600100,2800000,71\n600200,2800000,70\n', { applyToNodes: true });
  assert(!a.ok && /away/.test(a.error) && a.notes.length === 1 && away.spots.length === 0 && away.nodes.every((n) => n.elevation === 50)); bothLanguages(a.notes);
};

tests['a large file of levels is read as fast as before'] = () => {
  const n = 100000, w = 400, rows = Array.from({ length: n }, (_, i) => `${(i % w) * 2},${Math.floor(i / w) * 2},${i === n - 5 ? 900 : 80 + (i % 7)}`);
  const t0 = Date.now(), r = Layout.importSpotLevelsCSV(csvNet(), `x,y,gl\n${rows.join('\n')}\n600000,2800000,82`, { applyToNodes: true }), ms = Date.now() - t0;
  assert(r.ok && r.importedSpots === n - 1 && r.notes.length === 2, JSON.stringify(r.notes)); assert(ms < 1500, `${ms} ms`);
};

tests['a sewer table: values that cannot be are listed with their row and never put into a sewer'] = async () => {
  const enc = (t) => new Uint8Array(Buffer.from(t)), net = State.ensureNetworkArrays(line());
  const t = await Cmp.readPipeTable('t.csv', enc('Pipe,From,To,Length (m),Diameter (mm)\nCO-1,MH-1,MH-2,1000000000,200\nCO-2,MH-2,MH-3,30,-200\nCO-3,MH-3,MH-4,abc,99999\nCO-4,MH-4,MH-5,36,250\nCO-5,MH-5,MH-6,-,N/A\nCO-6,MH-6,STP-1,30,200 mm\n'));
  assert(t.ok); const res = Cmp.compareTable(net, t.rows);
  assert.deepStrictEqual(t.bad.map((b) => [b.line, b.label, b.what, b.given]), [[2, 'CO-1', 'length', '1000000000'], [3, 'CO-2', 'diameter', '-200'], [4, 'CO-3', 'length', 'abc'], [4, 'CO-3', 'diameter', '99999']]);
  assert(!res.onlyInNetwork.some((l) => ['CO-1', 'CO-2', 'CO-3'].includes(l.label)), 'a sewer with a bad value is still found');
  Cmp.applyTable(res, { length: true, diameter: true });
  assert.deepStrictEqual(net.links.map((l) => [l.length, l.diameter]), [[30, 200], [30, 200], [30, 200], [36, 250], [30, 200], [30, 200]]);
};

tests['a ground level far off its neighbours is told in a saved project too, and kept; so is no hill of a real town'] = () => {
  [-1, 0.5, 200].forEach((gl) => {
    const r = taken((n) => { node(n, 'M3').elevation = gl; });
    assert.strictEqual(r.notes.length, 1, r.en); told(r, 'MH-3', `${gl} m`, 'every manhole beside it'); bothLanguages(r.notes);
    assert.deepStrictEqual([node(r.net, 'M3').elevation, node(r.net, 'M3').il], [gl, 87.6], 'nothing is changed, the invert is not blamed');
  });
  const town = Town.sewer({ w: 12, h: 9, pop: 20000, seed: 5 }).net, spoilt = copy(town), at = spoilt.nodes.filter((n) => n.type === 'junction')[40]; at.elevation = -0.5;
  assert.strictEqual(Check.network(State.ensureNetworkArrays(copy(spoilt)), {}).length, 1); assert.strictEqual(Check.network(State.ensureNetworkArrays(copy(spoilt)), { fresh: true }).length, 1, 'told once');
  const steep = taken((n) => { n.nodes.forEach((x, i) => { x.elevation = 500 - i * 40; x.il = x.elevation - 1.5; delete x.head; }); });
  assert.deepStrictEqual(steep.notes, []);
};

tests['a start depth beyond the greatest depth is told'] = () => {
  const own = { startDepthM: 1.2, maxDepthM: 7.5 }, look = (g) => { const f = { ...own, ...g }; return [Check.settings(own, g, f), f]; };
  const [notes, f] = look({ startDepthM: 5, maxDepthM: 4 });
  assert.strictEqual(notes.length, 1); bothLanguages(notes); assert.deepStrictEqual(f, { startDepthM: 1.2, maxDepthM: 4 });
  assert.deepStrictEqual(look({ startDepthM: 0.9, maxDepthM: 5 })[0], []);
};

tests['a table: units of the heading and of the cell, signs, commas; half a number is told and never taken'] = async () => {
  const Xlsx = src('io/xlsx_builder.js'), wrong = [];
  for (const [l, d, a, b, length, diameter] of require('./table_cells.js')) for (const kind of ['csv', 'xlsx']) {
    const rows = [['Pipe', 'From', 'To', l, d], ['P-1', 'A', 'B', a, b]];
    const t = await Cmp.readPipeTable(`t.${kind}`, kind === 'csv' ? new Uint8Array(Buffer.from(rows.map((r) => r.join('\t')).join('\n'))) : Xlsx.buildWorkbook([{ name: 'Pipes', rows }]));
    const got = t.ok ? [t.rows[0].length, t.rows[0].diameter, t.bad.map((x) => x.what).join()] : [t.error], want = [length, diameter, [length === null && 'length', diameter === null && 'diameter'].filter(Boolean).join()];
    if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${kind} ${l} | ${d}: ${a} | ${b} -> ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
  }
  assert.deepStrictEqual(wrong, []);
  // One bad row spoils no other, and a table without units is judged as a whole
  const two = async (head, list) => { const t = await Cmp.readPipeTable('t.csv', new Uint8Array(Buffer.from(`Pipe,From,To,Length (m),${head}\n${list.map((v, i) => `P-${i},A${i},B${i},100,${v}`).join('\n')}\n`))); return t.rows.map((r) => r.diameter); };
  assert.deepStrictEqual(await two('Dia (mm)', ['2', '110']), [null, 110]); assert.deepStrictEqual(await two('Dia', ['0.11', '0.16', '1.2']), [110, 160, 1200]); assert.deepStrictEqual(await two('Dia', ['110', '0.16 m', '2']), [110, 160, null]);
};

tests['the notes speak of manholes and sewers, not of a water network'] = () => {
  const all = [taken((n) => { n.nodes.forEach((x) => { Object.assign(x, { elevation: 'a', il: 'b', demand: 'c', depth: 'd', head: 'e' }); }); n.links.forEach((l) => Object.assign(l, { length: 'a', diameter: 'b', manningN: 'c', slope: 'd', dropM: 'e', status: 'f', vertices: 7 })); n.links[0].to = 'gone'; n.nodes[2].type = 'x'; }),
    taken((n) => { n.nodes.forEach((x) => { delete x.elevation; delete x.x; }); n.links.forEach((l) => { delete l.length; delete l.diameter; }); n.tubewells = [{ x: 'a' }]; }, { fresh: true })];
  all.forEach((r) => { bothLanguages(r.notes); r.notes.filter((n) => n.what !== 'tubewells').forEach((n) => assert(!NOT_SEWER.test(n.en + n.hi), n.en + n.hi)); });
  assert(Solver.solveSewerNetwork(all[0].net).ok && Solver.solveSewerNetwork(all[1].net).ok);
};

tests['every way in goes through the check, and its notes are shown'] = () => {
  const main = fs.readFileSync(path.join(ROOT, 'src/sewer/ui/main.js'), 'utf8'), body = (name) => { const at = main.indexOf(name); assert(at > 0, name); return main.slice(at, at + 1600); };
  assert(/checkedNetwork\(net/.test(body('function takeNetwork('))); assert(/checkedNetwork\(net/.test(body('reviseNetwork: (net')));
  ['function openJson(', 'function showKept(', 'loadExternalNetwork: (extNet)', 'reviseNetwork: (net', 'got.apply();'].forEach((n) => assert(/showImportNotes\(/.test(body(n)), `${n} does not show the notes`));
  ['parsed.sources.forEach', 'importSpotLevelsCSV(st.network'].forEach((n) => { const at = main.indexOf(n); assert(/showImportNotes\(/.test(main.slice(at, at + 5200)), n); });
  assert(/src\/sewer\/io\/import_check\.js/.test(fs.readFileSync(path.join(ROOT, 'sewer.html'), 'utf8')));
};

tests['16,000 manholes are looked at well within a second'] = () => {
  const n = 16000, w = 130, net = State.ensureNetworkArrays({ nodes: Array.from({ length: n }, (_, i) => ({ id: `M${i}`, label: `MH-${i}`, type: 'junction', x: (i % w) * 30, y: Math.floor(i / w) * 30, elevation: 80 + (i % 7), il: 78 + (i % 7), demand: 0.2 })), links: [] });
  for (let i = 0; i < n; i++) { if (i % w) net.links.push({ id: `A${i}`, type: 'pipe', from: `M${i - 1}`, to: `M${i}`, length: 30, diameter: 200, material: 'RCC NP3', manningN: 0.013, status: 'open' }); if (i >= w) net.links.push({ id: `B${i}`, type: 'pipe', from: `M${i - w}`, to: `M${i}`, length: 30, diameter: 200, material: 'RCC NP3', status: 'open' }); }
  const worst = copy(net); worst.nodes.forEach((x, i) => { if (i % 3) x.elevation = 'abc'; if (i % 5 === 0) x.x = null; if (i % 2) x.il = 5000; }); worst.links.forEach((l, i) => { if (i % 2) l.length = -1; });
  [net, worst].forEach((x) => { const t0 = process.hrtime.bigint(); Check.network(x, { fresh: true }); const ms = Number(process.hrtime.bigint() - t0) / 1e6; assert(ms < 1500, `${ms.toFixed(0)} ms`); });
};

(async () => {
  let failed = 0;
  for (const [name, run] of Object.entries(tests)) {
    try { await run(); console.log(`  [PASS] ${name}`); } catch (e) { failed++; console.log(`  [FAIL] ${name}\n     ${String(e.stack).split('\n').slice(0, 5).join('\n     ').slice(0, 900)}`); }
  }
  process.exit(failed ? 1 : 0);
})();
