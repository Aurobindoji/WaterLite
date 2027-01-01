/* What comes in from a file: a value that cannot be is told by the name of its pipe or junction, in both languages, and never taken in silence. A good file comes in exactly as it is. Water only. */
const assert = require('assert'), fs = require('fs'), path = require('path');
const cpuTime = require('./cpu_time.js');
const ROOT = path.join(__dirname, '..'), src = (p) => require(`../src/water/${p}`);
const State = src('core/state.js'), Check = src('io/import_check.js'), Kml = src('io/kml_io.js'), Cmp = src('io/compare.js'), Layout = src('engine/common/layout.js'), Epanet = src('io/epanet_io.js');
const Projects = src('core/projects.js'), Solver = src('engine/water/hydraulics.js'), Samples = src('core/samples.js'), Town = require('./mock_town.js');
const S = State.store, copy = (v) => JSON.parse(JSON.stringify(v)), HINDI = /[\u0900-\u097f]/;

/** A tank and six junctions on a line, 100 m apart, all good. */
const line = () => ({
  name: 'line', formula: 'HW', settings: { formula: 'HW' },
  nodes: [{ id: 'T', label: 'T-1', type: 'tank', x: 0, y: 0, elevation: 98, groundGl: 80, stagingM: 18, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 12, demand: 0 }]
    .concat([1, 2, 3, 4, 5, 6].map((i) => ({ id: `J${i}`, label: `J-${i}`, type: 'junction', x: i * 100, y: 0, elevation: 80 + i, demand: 1 }))),
  links: [1, 2, 3, 4, 5, 6].map((i) => ({ id: `P${i}`, label: `P-${i}`, type: 'pipe', from: i > 1 ? `J${i - 1}` : 'T', to: `J${i}`, length: 100, diameter: 160, material: 'HDPE', roughness: 140, status: 'open' }))
});
const node = (n, id) => n.nodes.find((x) => x.id === id), link = (n, id) => n.links.find((x) => x.id === id);
/** The network after the check, with its notes; spoil(net) does the harm first. */
const taken = (spoil, o) => { const net = line(); spoil(net); State.ensureNetworkArrays(net); const notes = Check.network(net, o); return { net, notes, en: notes.map((n) => n.en).join('\n'), hi: notes.map((n) => n.hi).join('\n') }; };
const told = (r, ...parts) => parts.forEach((p) => { assert(p instanceof RegExp ? p.test(r.en) : r.en.includes(p), `"${p}" is not told: ${r.en || 'nothing'}`); });
const bothLanguages = (notes) => { assert(notes.length); notes.forEach((n) => { assert(HINDI.test(n.hi) && !HINDI.test(n.en) && !/undefined|NaN|null|\[object/.test(n.hi + n.en), JSON.stringify(n)); }); };
const solves = (net) => { const r = Solver.solveNetwork(net); assert(r.ok && Object.values(r.nodeResults).every((x) => x.head === null || Number.isFinite(x.head)), 'the network cannot be solved'); return r; };
const tests = {};

tests['a good network stays as it is, to the last letter, and nothing is told'] = () => {
  const town = Town.water({ w: 14, h: 10, pop: 30000, seed: 5 }), nets = [line(), town.net].concat(['water_gravity', 'water_pumped', 'water_oht_town', 'water_loop'].map((k) => { try { return Samples.getSample(k); } catch (_) { return null; } }).filter((n) => n && n.nodes));
  assert(nets.length >= 3);
  nets.forEach((n) => {
    const net = State.ensureNetworkArrays(copy(n)), before = JSON.stringify(net), notes = Check.network(net, { fresh: true });
    assert.deepStrictEqual(notes.map((x) => x.en), [], net.name);
    assert.strictEqual(JSON.stringify(net), before);
  });
};

tests['sizes, lengths and roughness of pipes that cannot be are told with the pipe and the value taken'] = () => {
  const cases = [['diameter', -160, 110], ['diameter', 'x', 110], ['diameter', 0, 110], ['diameter', 99999, 110], ['length', 1e9, 100], ['length', -5, 100], ['length', 0, 100], ['length', 'abc', 100], ['roughness', 0, 145], ['roughness', -3, 145], ['roughness', 'rough', 145]];
  cases.forEach(([k, v, want]) => {
    const r = taken((n) => { link(n, 'P3')[k] = v; });
    assert.strictEqual(link(r.net, 'P3')[k], want, `${k} ${v}`);
    assert.strictEqual(r.notes.length, 1, r.en);
    told(r, 'P-3', `"${v}"`, String(want)); assert(r.hi.includes('P-3') && r.hi.includes(`"${v}"`));
    bothLanguages(r.notes); solves(r.net);
  });
  // The length is that on the map, at the scale of the other pipes
  const far = taken((n) => { n.nodes.forEach((x) => { x.x *= 2; }); link(n, 'P3').length = -1; });
  assert.strictEqual(link(far.net, 'P3').length, 100);
};

tests['a number written as text is that number; an unusual but possible value stays'] = () => {
  const r = taken((n) => { Object.assign(link(n, 'P3'), { diameter: '160', length: ' 100 ' }); Object.assign(node(n, 'J3'), { elevation: '83', demand: '1' }); link(n, 'P4').length = 0.2; link(n, 'P5').diameter = 63; node(n, 'J5').demand = -4; });
  assert.deepStrictEqual(r.notes, []);
  assert.deepStrictEqual([link(r.net, 'P3').diameter, link(r.net, 'P3').length, node(r.net, 'J3').elevation, node(r.net, 'J3').demand, link(r.net, 'P4').length, link(r.net, 'P5').diameter, node(r.net, 'J5').demand], [160, 100, 83, 1, 0.2, 63, -4]);
};

tests['levels and demands that cannot be are told; the level comes from the junctions beside it'] = () => {
  [9999, -9999, 'abc'].forEach((v) => {
    const r = taken((n) => { node(n, 'J3').elevation = v; });
    assert.strictEqual(node(r.net, 'J3').elevation, 83); assert.strictEqual(node(r.net, 'J3').glSource, 'idw');
    told(r, 'J-3', `"${v}"`, '83'); bothLanguages(r.notes);
  });
  [1e9, -6000, 'much'].forEach((v) => {
    const r = taken((n) => { node(n, 'J2').demand = v; });
    assert.strictEqual(node(r.net, 'J2').demand, 0); told(r, 'J-2', `"${v}"`, 'demand'); bothLanguages(r.notes); solves(r.net);
  });
  const all = taken((n) => n.nodes.forEach((x) => { if (x.type === 'junction') x.elevation = 'abc'; }));
  bothLanguages(all.notes); solves(all.net);
};

tests['what is missing in many is told once, with the count'] = () => {
  const r = taken((n) => { n.links.slice(0, 4).forEach((l) => { delete l.diameter; }); ['J2', 'J3', 'J4'].forEach((id) => { node(n, id).elevation = null; }); });
  assert.strictEqual(r.notes.length, 2, r.en);
  told(r, '4 pipe(s) without diameter', 'P-1', '110 mm', '3 junction(s) without ground level', 'J-3'); bothLanguages(r.notes);
  assert(r.net.links.every((l) => l.diameter > 0));
  assert.strictEqual(node(r.net, 'J3').elevation, null, 'a missing level stays missing, so that it can be filled in');
};

tests['a level far from the rest of the town is told in a new file and kept; in a saved project it is not told again'] = () => {
  const town = () => { const n = line(); for (let i = 7; i <= 20; i++) n.nodes.push({ id: `J${i}`, label: `J-${i}`, type: 'junction', x: i * 100, y: 0, elevation: 82 + (i % 5), demand: 1 }), n.links.push({ id: `P${i}`, label: `P-${i}`, type: 'pipe', from: `J${i - 1}`, to: `J${i}`, length: 100, diameter: 160, material: 'HDPE', roughness: 140, status: 'open' }); node(n, 'J9').elevation = 999; return State.ensureNetworkArrays(n); };
  const net = town(), notes = Check.network(net, { fresh: true });
  assert.strictEqual(notes.length, 1); assert(/J-9 = 999 m/.test(notes[0].en) && /check/i.test(notes[0].en)); bothLanguages(notes);
  assert.strictEqual(node(net, 'J9').elevation, 999);
  assert.deepStrictEqual(Check.network(town()), []);
};

tests['a pipe to a junction that is not there, or to itself, is left out and told'] = () => {
  const r = taken((n) => { n.links.push({ id: 'X1', label: 'X-1', type: 'pipe', from: 'J2', to: 'J99', length: 50, diameter: 110, roughness: 140 }, { id: 'X2', label: 'X-2', type: 'pipe', from: 'J2', to: 'J2', length: 50, diameter: 110, roughness: 140 }, { id: 'X3', label: 'X-3', type: 'pump', to: 'J1' }); });
  assert.strictEqual(r.net.links.length, 6); assert.strictEqual(r.notes.length, 3);
  told(r, 'X-1', 'J99', 'X-2', 'X-3'); bothLanguages(r.notes);
};

tests['ids are compared as text; twins get a name of their own and nothing is lost'] = () => {
  const num = taken((n) => { n.nodes.forEach((x) => { if (x.id !== 'T') x.id = Number(x.id.slice(1)); }); n.links.forEach((l) => { l.from = l.from.replace(/^J/, ''); l.to = l.to.replace(/^J/, ''); }); });
  assert.deepStrictEqual(num.notes, []); assert.strictEqual(num.net.links.length, 6); solves(num.net);
  const r = taken((n) => { n.nodes.push({ id: 'J3', label: 'other', type: 'junction', x: 900, y: 50, elevation: 85, demand: 2 }); n.links.push(Object.assign({}, link(n, 'P2'), { label: 'P-2b', to: 'J5' })); });
  assert.strictEqual(new Set(r.net.nodes.map((x) => x.id)).size, 8); assert.strictEqual(new Set(r.net.links.map((x) => x.id)).size, 7);
  told(r, 'other', '"J3"', 'P-2b', '"P2"'); bothLanguages(r.notes);
  const same = taken((n) => { n.nodes.push(copy(node(n, 'J3'))); });
  assert.strictEqual(same.net.nodes.length, 7); told(same, 'J-3', 'left out');
  const none = taken((n) => { delete node(n, 'J6').id; link(n, 'P6').to = 'J5'; n.links.pop(); });
  assert(none.net.nodes.every((x) => x.id)); told(none, 'J-6'); bothLanguages(none.notes);
};

tests['unknown kinds and places that are no numbers are told'] = () => {
  const r = taken((n) => { node(n, 'J4').type = 'hydrant'; delete node(n, 'J5').type; node(n, 'J3').x = 'east'; });
  assert(r.net.nodes.every((x) => ['junction', 'tank'].includes(x.type))); assert.strictEqual(node(r.net, 'J3').x, 300);
  told(r, 'J-4', '"hydrant"', 'J-5', 'J-3', 'east'); bothLanguages(r.notes); solves(r.net);
  const all = taken((n) => n.nodes.forEach((x) => { delete x.x; delete x.y; }));
  assert(all.net.nodes.every((x) => Number.isFinite(x.x) && Number.isFinite(x.y))); bothLanguages(all.notes);
};

tests['tanks, sources, pumps and valves are looked at too, and no pressure comes out as "not a number"'] = () => {
  const tank = { elevation: 'x', groundGl: 'low', stagingM: 'high', minLevel: 'a', maxLevel: 'b', initialLevel: 'c', diameter: 'd', ohtCapKl: 'e' };
  Object.entries(tank).forEach(([k, v]) => {
    const r = taken((n) => { node(n, 'T')[k] = v; });
    assert.strictEqual(r.notes.length, 1, `${k}: ${r.en}`); told(r, 'T-1', `"${v}"`); bothLanguages(r.notes);
    Object.keys(tank).forEach((q) => assert(node(r.net, 'T')[q] === undefined || Number.isFinite(node(r.net, 'T')[q]), q)); solves(r.net);
  });
  const levels = taken((n) => { Object.assign(node(n, 'T'), { minLevel: 6, maxLevel: 5 }); }); told(levels, 'T-1', '6'); assert(node(levels.net, 'T').minLevel < node(levels.net, 'T').maxLevel);
  const source = taken((n) => { Object.assign(node(n, 'T'), { type: 'reservoir', head: 'top' }); }); told(source, 'T-1', '"top"'); solves(source.net);
  const r = taken((n) => {
    Object.assign(link(n, 'P2'), { type: 'pump', designHead: -20, designFlow: 'q' }); Object.assign(link(n, 'P4'), { type: 'valve', valveType: 'PRV', setting: 'open' }); link(n, 'P5').status = 'half';
  });
  told(r, 'P-2', '"-20"', '"q"', 'P-4', '"open"', 'P-5', '"half"'); bothLanguages(r.notes);
};

tests['what is no pipe, junction or road is left out and counted; names of a file are never HTML'] = () => {
  const r = taken((n) => { n.nodes.push(null); n.links.push(7); n.roads = [null, { name: 'R', points: [{ x: 0, y: 0 }, { x: 'a', y: 1 }, { x: 5, y: 5 }] }]; n.wardsPoly = [{ name: 'W', points: 'none' }]; link(n, 'P3').vertices = [null, { x: 1, y: 1 }]; n.spots = [{ label: 'S', x: 1, y: 1, gl: 'x' }]; });
  assert.strictEqual(r.net.nodes.length, 7); assert.strictEqual(r.net.links.length, 6);
  assert.deepStrictEqual(r.net.roads.map((x) => x.points.length), [2]); assert.strictEqual(r.net.wardsPoly.length, 0); assert.strictEqual(r.net.spots.length, 0);
  told(r, 'nodes', 'links', 'roads', '(R)', '(W)', '(S)', 'bends'); bothLanguages(r.notes);
  const html = Check.listHtml(taken((n) => { Object.assign(link(n, 'P3'), { label: '<img src=x onerror=alert(1)>', diameter: '<b>' }); }).notes, true);
  assert(!/<img|<b>/.test(html) && /&lt;img/.test(html));
  const many = taken((n) => n.links.forEach((l) => { l.diameter = -1; })).notes, long = Check.listHtml(Array.from({ length: 40 }, () => many).flat(), false);
  assert(/\+ 140/.test(long));
};

tests['a project file: its settings and people are looked at, and good ones open as they were saved'] = () => {
  const t = Town.water({ w: 10, h: 8, pop: 15000, seed: 2 }), good = copy(State.projectFile());
  assert(State.openProjectFile(copy(good), 'good')); assert.deepStrictEqual(S.importNotes.map((n) => n.en), []);
  const again = copy(State.projectFile()); ['nodes', 'links'].forEach((k) => assert.deepStrictEqual(again[k], good[k], k)); ['waterCriteria', 'population', 'pattern', 'sor', 'intze'].forEach((k) => assert.deepStrictEqual(again.waterliteProject[k], good.waterliteProject[k], k));
  const bad = copy(good), own = bad.waterliteProject;
  bad.links[4].diameter = -160; bad.nodes.find((n) => n.type === 'junction').elevation = 'abc';
  Object.assign(own.population, { lpcd: 1e6, baseYear: 26, directUltPop: -5000 }); Object.assign(own.waterCriteria, { lossPct: 100, peakFactor: 'high', minPressureM: -17 }); own.pattern = [1, 2, 3];
  own.population.wards = [{ name: 'Ward A', pop: 1e12 }, { name: 'Ward B', pop: 500 }]; own.population.census = [{ year: 2011, pop: 9000 }, { year: 11, pop: 9000 }];
  assert(State.openProjectFile(bad, 'bad'));
  const en = S.importNotes.map((n) => n.en).join('\n'), model = State.defaultPopulation ? State.defaultPopulation() : { lpcd: 135 };
  ['-160', '"abc"', 'lpcd', 'losses', 'base year', 'design population', 'peak factor', 'least pressure', 'pattern', 'Ward A', 'census'].forEach((w) => assert(en.includes(w), `${w} is not told: ${en}`));
  bothLanguages(S.importNotes);
  assert.strictEqual(S.population.lpcd, model.lpcd); assert(S.waterCriteria.minPressureM >= 1 && S.waterCriteria.peakFactor >= 1);
  assert.deepStrictEqual(S.population.wards.map((w) => w.pop), [0, 500]); assert.strictEqual(S.population.census.length, 1);
  assert(State.openProjectFile(copy(good), 'good')); assert.deepStrictEqual(S.importNotes, [], 'the notes of the last file are gone');
  assert(t.net);
};

tests['a file with one entry that is no junction opens; one without any is refused'] = () => {
  assert(Projects.isNetwork({ nodes: [null, { id: 'A' }], links: [3, {}] }) && Projects.isNetwork({ nodes: [], links: [] }));
  [null, 7, {}, { nodes: 5 }, { nodes: [1, 2] }, { nodes: [], links: 'x' }].forEach((v) => assert(!Projects.isNetwork(v), JSON.stringify(v)));
};

tests['the settings are held to the same limits as the fields on the screen, and the app\u2019s own are within them'] = () => {
  const screens = ['tabs_1_4.js', 'tabs_5_8.js'].map((f) => fs.readFileSync(path.join(ROOT, 'src/water/ui/tabs', f), 'utf8')).join('\n');
  let seen = 0;
  State.resetPopulation('blank'); State.resetCriteria();
  const own = [S.population, S.waterCriteria, S.intze], numbers = own.flatMap((x) => Object.keys(x).filter((k) => typeof x[k] === 'number'));
  assert.deepStrictEqual(numbers.filter((k) => !Check.SETTINGS[k]), [], 'settings without limits'); assert.deepStrictEqual(Object.keys(Check.SETTINGS).filter((k) => !numbers.includes(k)), [], 'limits of no setting');
  for (const m of screens.matchAll(/'#t\d\w+', '(\w+)'(?:, (?:true|false))?, \{ min: ([\d.]+)(?:, max: ([\d.]+))? \}/g)) {
    const s = Check.SETTINGS[m[1]]; if (!s) { assert(!numbers.includes(m[1])); continue; } seen++;
    assert(s[0] === Number(m[2]) && (m[3] === undefined || s[1] === Number(m[3])), `${m[1]}: the file ${s[0]}..${s[1]}, the screen ${m[2]}..${m[3]}`);
  }
  assert(seen >= 18, `only ${seen} fields were found`);
  const ui = fs.readFileSync(path.join(ROOT, 'src/water/ui/utils.js'), 'utf8');
  Object.entries(Check.RANGE).forEach(([k, r]) => { const m = new RegExp(`${k}: \\{ min: (-?[\\d.]+), max: ([\\d.]+) \\}`).exec(ui); assert(m && Number(m[1]) === r.min && Number(m[2]) === r.max, k); });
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
  const whole = Kml.parseKML(kml([1, 2, 3].map((i) => way(`R${i}`, [`25.300,82.${900 + i}`, `25.310,82.${900 + i}`])))); assert(whole.notes.some((n) => /latitude/.test(n.en) && /swapped/.test(n.en)), JSON.stringify(whole.notes));
  const src2 = Kml.parseKML(kml(roads.concat(spot('OHT-1', '82.902,25.305,0'), spot('OHT-2', '82.903,25.305,81.5')))); assert.strictEqual(src2.sources.length, 2);
  assert(src2.notes.length === 1 && /OHT-1/.test(src2.notes[0].en) && !/OHT-2/.test(src2.notes[0].en) && /100 m/.test(src2.notes[0].en)); bothLanguages(src2.notes);
};

tests['spot levels of a KML: a missing one, one out of a name and an impossible one are told'] = () => {
  const good = Kml.parseKML(kml([spot('a', '82.90,25.30,81.2'), spot('GL 82.5', '82.91,25.30,0'), spot('83.1', '82.92,25.30,0')])); assert.deepStrictEqual([good.spots.map((s) => s.gl), good.notes], [[81.2, 82.5, 83.1], []]);
  const bad = Kml.parseKML(kml([spot('a', '82.90,25.30,81.2'), spot('corner', '82.91,25.30,0'), spot('SP-12', '82.92,25.30,0'), spot('GL 99999', '82.93,25.30,0')])), en = bad.notes.map((n) => n.en).join('\n');
  assert(/corner/.test(en) && /100 m/.test(en) && /SP-12 = -12 m/.test(en) && /GL 99999/.test(en), en); bothLanguages(bad.notes);
  assert(bad.spots.every((s) => s.gl < 9000));
};

const csvNet = () => State.ensureNetworkArrays({ nodes: [0, 1, 2, 3].map((i) => ({ id: `J${i}`, label: `J-${i}`, type: 'junction', x: i * 100, y: 0, elevation: 50, demand: 1 })), links: [] });
tests['a CSV of levels tells every row it leaves out, however short it is'] = () => {
  const good = csvNet(), r0 = Layout.importSpotLevelsCSV(good, 'x,y,gl\n0,0,80\n100,0,81\n200,0,82\n300,0,83\n', { applyToNodes: true });
  assert.deepStrictEqual([r0.notes, good.nodes.map((n) => n.elevation)], [[], [80, 81, 82, 83]]);
  const net = csvNet(), r = Layout.importSpotLevelsCSV(net, 'x,y,gl\n0,0,80\n100,0,9999\n200,0,low\n300,0,83\n', { applyToNodes: true }), en = r.notes.map((n) => n.en).join('\n');
  assert(r.ok && /line 3/i.test(en) && /9999/.test(en) && /line 4/i.test(en), en); bothLanguages(r.notes);
  assert(net.nodes.every((n) => n.elevation >= 80 && n.elevation <= 83), JSON.stringify(net.nodes.map((n) => n.elevation)));
  const rows = Array.from({ length: 12 }, (_, i) => `${i * 30},0,${80 + (i % 3)}`); rows[5] = '150,0,800';
  const odd = Layout.importSpotLevelsCSV(csvNet(), `x,y,gl\n${rows.join('\n')}`, { applyToNodes: true }); assert(odd.notes.length === 1 && /line 7/i.test(odd.notes[0].en) && /800/.test(odd.notes[0].en), JSON.stringify(odd.notes));
};
tests['levels of another place are not put on this network'] = () => {
  const net = csvNet(), r = Layout.importSpotLevelsCSV(net, 'x,y,gl\n600000,2800000,70\n600100,2800000,71\n600200,2800000,70\n', { applyToNodes: true });
  assert(net.nodes.every((n) => n.elevation === 50) && net.spots.length === 0, 'they were put on the junctions');
  assert(!r.ok && /away/.test(r.error)); assert(r.notes.length === 1); bothLanguages(r.notes);
  const mixed = csvNet(), m = Layout.importSpotLevelsCSV(mixed, 'x,y,gl\n0,0,80\n300,0,83\n600200,2800000,70\n', { applyToNodes: true });
  assert(m.ok && m.importedSpots === 2 && /line 4/i.test(m.notes[0].en), JSON.stringify(m.notes));
};

tests['a large file of levels is read as fast as before'] = () => {
  const n = 100000, w = 400, rows = Array.from({ length: n }, (_, i) => `${(i % w) * 2},${Math.floor(i / w) * 2},${i === n - 5 ? 900 : 80 + (i % 7)}`);
  const time = cpuTime(), r = Layout.importSpotLevelsCSV(csvNet(), `x,y,gl\n${rows.join('\n')}\n600000,2800000,82`, { applyToNodes: true }), ms = time();
  assert(r.ok && r.importedSpots === n - 1 && r.notes.length === 2, JSON.stringify(r.notes)); assert(ms < 1500, `${ms} ms`);
};

const enc = (t) => new Uint8Array(Buffer.from(t));
tests['a pipe table: values that cannot be are listed with their row and never put into a pipe'] = async () => {
  const net = State.ensureNetworkArrays(line()), t = await Cmp.readPipeTable('t.csv', enc('Pipe,From,To,Length (m),Diameter (mm)\nP-1,T-1,J-1,1000000000,160\nP-2,J-1,J-2,100,-160\nP-3,J-2,J-3,abc,99999\nP-4,J-3,J-4,120,200\nP-5,J-4,J-5,-,N/A\nP-6,J-5,J-6,100,160 mm\n'));
  assert(t.ok); const res = Cmp.compareTable(net, t.rows);
  assert.deepStrictEqual(t.bad.map((b) => [b.line, b.label, b.what, b.given]), [[2, 'P-1', 'length', '1000000000'], [3, 'P-2', 'diameter', '-160'], [4, 'P-3', 'length', 'abc'], [4, 'P-3', 'diameter', '99999']]);
  assert(!res.onlyInNetwork.some((l) => ['P-1', 'P-2', 'P-3'].includes(l.label)), 'a pipe with a bad value is still found');
  Cmp.applyTable(res, { length: true, diameter: true });
  assert.deepStrictEqual(net.links.map((l) => [l.length, l.diameter]), [[100, 160], [100, 160], [100, 160], [120, 200], [100, 160], [100, 160]]);
  const km = await Cmp.readPipeTable('t.csv', enc('ID\tLength (km)\tDiameter (m)\nP-2\t0.08\t0.11\n')); assert.deepStrictEqual([km.rows[0].length, km.rows[0].diameter, km.bad], [80, 110, []]);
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

tests['a bore that was changed makes the design out of date; one wider than its pipe is told'] = () => {
  const t = Town.water({ w: 10, h: 8, pop: 15000, seed: 2 }), good = copy(State.projectFile()), pipe = good.links.find((l) => l.material === 'HDPE' && l.diameter === 110);
  const open = (change) => { const f = copy(good); change(f, f.links.find((l) => l.id === pipe.id)); assert(State.openProjectFile(f, 'x')); return [State.waterDesignState(), S.importNotes.length]; };
  assert(t.design.allPass); assert.deepStrictEqual(open(() => {}), ['current', 0]);
  assert.deepStrictEqual(open((f, l) => { l.innerDia = 90; l.innerDiaOf = 110; }), ['outdated', 0]);
  assert.deepStrictEqual(open((f) => { f.links.forEach((l) => { if (l.diameter === 110) { l.innerDia = 90; l.innerDiaOf = 110; } }); }), ['outdated', 0]);
  assert.deepStrictEqual(open((f, l) => { l.innerDia = 90; l.innerDiaOf = 160; }), ['current', 0], 'a bore of another size is not used');
  assert.deepStrictEqual(open((f, l) => { l.roughnessDW = 2; }), ['current', 0], 'not used by Hazen-Williams');
  const [, n] = open((f, l) => { l.innerDia = 400; l.innerDiaOf = 110; }), l = S.network.links.find((x) => x.id === pipe.id);
  assert.strictEqual(n, 1); bothLanguages(S.importNotes); assert(/inner diameter "400"/.test(S.importNotes[0].en), S.importNotes[0].en); assert(Solver.effectivePipeInnerDiaMm(l) < 110);
  // The same with a design made for that bore: it stays the design of that network
  assert(State.openProjectFile(copy(good), 'x')); Object.assign(S.network.links.find((x) => x.id === pipe.id), { innerDia: 90, innerDiaOf: 110 }); State.setDesign(S.design); const own = copy(State.projectFile());
  assert(State.openProjectFile(copy(own), 'x')); assert.strictEqual(State.waterDesignState(), 'current');
  own.links.find((x) => x.id === pipe.id).innerDia = 80; assert(State.openProjectFile(own, 'x')); assert.strictEqual(State.waterDesignState(), 'outdated');
  assert(State.openProjectFile(copy(good), 'x')); S.network.settings.formula = 'DW'; State.setDesign(S.design); S.network.links[3].roughnessDW = 3; assert.strictEqual(State.waterDesignState(), 'outdated', 'the roughness of Darcy-Weisbach counts');
};

tests['the water in a tank stands between its least and its greatest depth'] = () => {
  [[20, 0.8, 7.11, 4.98], [100, 0.8, 2, 1.4], [0.1, 0.8, 5, 3.5], [6, 0.8, 5, 3.5]].forEach(([initialLevel, minLevel, maxLevel, want]) => {
    const r = taken((n) => { Object.assign(node(n, 'T'), { initialLevel, minLevel, maxLevel }); });
    assert.strictEqual(r.notes.length, 1, r.en); told(r, 'T-1', `"${initialLevel}"`, String(want)); bothLanguages(r.notes); assert.strictEqual(node(r.net, 'T').initialLevel, want); solves(r.net);
  });
  [[5, 0.8, 5], [0.8, 0.8, 5], [0, 0, 5], [0.95, 0.3, 1]].forEach(([initialLevel, minLevel, maxLevel]) => assert.deepStrictEqual(taken((n) => { Object.assign(node(n, 'T'), { initialLevel, minLevel, maxLevel }); }).notes, []));
};

tests['a tank without a first depth is given one and told; every calculation then has the same water'] = () => {
  const Sim = src('engine/water/simulate.js');
  [[0.8, 2, 1.4], [0.8, 7.11, 4.98], [1.8, 2, 1.8], [0.2, 0.5, 0.35]].forEach(([minLevel, maxLevel, want]) => {
    const r = taken((n) => { const t = node(n, 'T'); Object.assign(t, { minLevel, maxLevel }); delete t.initialLevel; });
    assert.strictEqual(r.notes.length, 1, r.en); told(r, '(T-1)', `${want} m was taken`, 'first depth'); bothLanguages(r.notes); assert.strictEqual(node(r.net, 'T').initialLevel, want);
    const first = (mode) => { const run = Sim.runSimulation(copy(r.net), { mode, ssaLoad: 'night', pattern: Array(24).fill(0.35), epsHours: 24 }); return run.steps[0].res.nodeResults.T.tankLevel; };
    assert(Math.abs(first('ssa') - want) < 1e-9 && Math.abs(first('eps') - want) < 1e-9, `${first('ssa')} and ${first('eps')}, not ${want}`);
  });
};

/** One tank, 100 m of pipe, one junction at 1 L/s. */
const single = (depths) => ({ name: 'one tank', formula: 'HW', settings: { formula: 'HW' },
  nodes: [Object.assign({ id: 'T', label: 'T-1', type: 'tank', x: 0, y: 0, elevation: 125, groundGl: 100, stagingM: 25, isExisting: true, demand: 0 }, depths), { id: 'A', label: 'J-1', type: 'junction', x: 100, y: 0, elevation: 100, demand: 1 }],
  links: [{ id: 'P', label: 'P-1', type: 'pipe', from: 'T', to: 'A', length: 100, diameter: 160, material: 'DI', roughness: 130, status: 'open' }] });
const PATTERN = [0.45, 0.35, 0.35, 0.4, 0.65, 1.15, 1.6, 1.8, 1.6, 1.3, 1.1, 1, 0.95, 0.9, 0.9, 1, 1.2, 1.45, 1.6, 1.4, 1.1, 0.8, 0.55, 0.4];
const day = (net, o) => src('engine/water/simulate.js').runSimulation(copy(net), Object.assign({ mode: 'eps', epsHours: 24, pattern: PATTERN, fillHours: '5-12, 13-22', peakFactor: 2.5 }, o));
/** Depths of the first tank in an INP file: first, least, greatest, diameter. */
const inpTank = (net) => Epanet.exportToEPANET(net, PATTERN, '5-12, 13-22').split(/\r?\n/).filter((x, i, all) => i > all.indexOf('[TANKS]') + 1)[0].split(/\s+/).slice(2, 6).map(Number);

tests['a small or shallow tank keeps its own size through the hours'] = () => {
  const Sim = src('engine/water/simulate.js');
  // [least, greatest, first, diameter, hour in which it runs dry before the filling begins at 5]
  [[0.3, 2, 1.4, 2, 2], [0.3, 1, 0.95, 4, null], [0.1, 2, 0.2, 20, null], [0, 0.6, 0.5, 6, null], [0.8, 5, 3.5, 12, null], [0.2, 1.5, 1, 1, 0]].forEach(([minLevel, maxLevel, initialLevel, diameter, dry]) => {
    const net = State.ensureNetworkArrays(single({ minLevel, maxLevel, initialLevel, diameter })); assert.deepStrictEqual(Check.network(net), []);
    const r = day(net), area = Math.PI * diameter * diameter / 4, what = JSON.stringify([minLevel, maxLevel, initialLevel, diameter]); let level = initialLevel, first = null;
    for (let h = 0; h < 5; h++) {
      const shown = r.steps[h].res.nodeResults.T.tankLevel, out = PATTERN[h] * 3.6;
      assert(Math.abs(shown - level) <= 1e-6, `${what}, hour ${h}: ${shown} m of water, not ${level.toFixed(3)}`);
      if (out > (level - minLevel) * area && first === null) first = h;
      level = Math.max(minLevel, level - out / area);
    }
    assert.strictEqual(first, dry, what); if (dry !== null) { assert(r.steps[dry].tanks[0].dry, `${what}: hour ${dry} is not dry`); assert(!Sim.verdict(r, { minP: 1, maxP: 90 }).pass, `${what} passes`); }
    r.steps.forEach((s) => s.tanks.forEach((t) => assert(t.level <= maxLevel + 1e-9 && t.level >= minLevel - 1e-9 && t.pct <= 100, `${what}: ${t.level} m, ${t.pct} %`)));
  });
};

tests['no hour passes that takes more water than the tank has, however little is missing'] = () => {
  const Sim = src('engine/water/simulate.js'), flat = Array(24).fill(1), litres = (q, m) => Math.PI * q.diameter * q.diameter / 4 * (m - q.minLevel) * 1000;
  const run = (net) => Sim.runSimulation(net, { mode: 'eps', epsHours: 24, peakFactor: 1, fillHours: '5-24', pattern: flat });
  // [demand L/s, first depth, diameter]: the filling begins at 5, so the water at hand has to last for five hours
  [[0.002, 0.3, 4], [0.003, 0.3, 4], [0.002, 0.301, 4], [1, 1.73, 4], [1, 1.74, 4], [1, 1.7185, 4], [0.002, 1.4, 4], [0.05, 1.9, 0.6], [0.05, 1.9, 1], [0.01, 1.9, 0.6]].forEach(([demand, initialLevel, diameter]) => {
    const tank = { minLevel: 0.3, maxLevel: 2, initialLevel, diameter }, raw = single(tank); raw.nodes[1].demand = demand;
    const r = run(State.ensureNetworkArrays(raw)), v = Sim.verdict(r, { minP: 1, maxP: 90 }), has = litres(tank, initialLevel), asked = demand * 18000, what = `${demand} L/s, ${initialLevel} m in ${diameter} m`;
    const given = r.steps.slice(0, 5).reduce((q, x) => q - x.res.nodeResults.T.demand * 3600, 0), t = r.tankSummary[0], enough = asked <= has;
    assert(given <= has + 0.01, `${what}: gives ${given.toFixed(2)} L and has ${has.toFixed(2)} L`); assert.strictEqual(v.pass, enough, `${what}: ${JSON.stringify(v.reasons)}`);
    if (enough) { assert.strictEqual(r.dryHours, 0); return; }
    // When it first runs out, and what is missing in all the hours
    const end = has / demand / 3600, clock = `0${Math.floor(end)}:${String(Math.floor(end % 1 * 60 + 1e-9)).padStart(2, '0')}`;
    assert(v.reasons.length === 1 && v.reasons[0].en.includes(clock) && v.reasons[0].hi.includes(clock), `${what}: ${clock} is not in ${v.reasons[0].en}`); bothLanguages(v.reasons);
    assert(Math.abs(t.shortM3 * 1000 - (asked - has)) < 0.01, `${what}: ${t.shortM3 * 1000} L short, not ${asked - has}`);
  });
  // What flows in all day is what flows out: nothing is missing, though the tank stands at its least depth
  const even = single({ minLevel: 0.3, maxLevel: 2, initialLevel: 0.3, diameter: 4 }), r = Sim.runSimulation(State.ensureNetworkArrays(even), { mode: 'eps', epsHours: 72, peakFactor: 1, fillHours: '0-24', pattern: flat });
  assert.deepStrictEqual([r.dryHours, r.tankSummary[0].shortM3], [0, 0]);
};

tests['two tanks on one level run short together, and the water that is missing is counted once'] = () => {
  const Sim = src('engine/water/simulate.js'), raw = single({ minLevel: 0.3, maxLevel: 2, initialLevel: 1, diameter: 4 });
  raw.nodes.push(Object.assign({}, raw.nodes[0], { id: 'T2', label: 'T-2', x: 20, y: 5 })); raw.links.push(Object.assign({}, raw.links[0], { id: 'P2', label: 'P-2', from: 'T2' }));
  const r = Sim.runSimulation(State.ensureNetworkArrays(raw), { mode: 'eps', epsHours: 24, peakFactor: 1, fillHours: '5-24', pattern: Array(24).fill(1) }), has = 2 * Math.PI * 4 * 0.7;
  const short = r.tankSummary.reduce((q, x) => q + x.shortM3, 0); assert(Math.abs(short - (18 - has)) < 1e-4, `${short} m3 short, not ${18 - has}`); assert(r.tankSummary.every((x) => x.shortageHrs === 1), JSON.stringify(r.tankSummary));
};

tests['the EPANET file keeps small flows, and fills in a day what the tanks give'] = () => {
  const flat = Array(24).fill(1), read = (text, part) => text.split(`[${part}]`)[1].split('\n[')[0].split('\n').filter((x) => x.trim() && !x.startsWith(';')).map((x) => x.split(';')[0].trim().split(/\s+/));
  [[0.002, flat], [0.0004, flat], [0.0833, flat], [1.23456, PATTERN], [57.1234, PATTERN.map((v) => v * 1.00209)]].forEach(([demand, pattern]) => {
    const raw = single({ minLevel: 0.305, maxLevel: 2.125, initialLevel: 1.4025, diameter: 4.005 }); raw.nodes[1].demand = demand;
    const text = Epanet.exportToEPANET(State.ensureNetworkArrays(raw), pattern, '5-12, 13-22'), out = Number(read(text, 'JUNCTIONS')[0][2]), sum = read(text, 'PATTERNS').flatMap((x) => x.slice(1).map(Number)).reduce((q, v) => q + v, 0);
    const valve = read(text, 'VALVES').find((x) => x[0] === 'WLFILL_1V'), opens = read(text, 'CONTROLS').filter((x) => x[1] === 'WLFILL_1V' && x[2] !== 'CLOSED').map((x) => Number(x[2]));
    assert(Math.abs(out / demand - 1) < 1e-3, `${demand} L/s is written as ${out}`); assert.deepStrictEqual(opens, [Number(valve[5]), Number(valve[5])]);
    assert(Math.abs(Number(valve[5]) * 16 / (out * sum) - 1) < 1e-3, `${demand} L/s: filled ${Number(valve[5]) * 16}, given ${out * sum}`);
    assert.deepStrictEqual(read(text, 'TANKS')[0].slice(2, 6).map(Number), [1.4025, 0.305, 2.125, 4.005]);
  });
  // Values with two decimals look as they did
  const plain = Epanet.exportToEPANET(State.ensureNetworkArrays(single({ minLevel: 0.3, maxLevel: 2, initialLevel: 1.4, diameter: 4 })), flat, '5-24'); assert(/1\.40 +0\.30 +2\.00 +4\.00 /.test(plain) && /1\.00 {2}1\.00 {2}1\.00/.test(plain));
};

tests['a tank with a small area is filled with what it gives itself, not with a share of the other tanks'] = () => {
  const Sim = src('engine/water/simulate.js'), raw = single({ minLevel: 0.3, maxLevel: 2, initialLevel: 1.4, diameter: 4 }), far = single({ minLevel: 0.3, maxLevel: 5, initialLevel: 3.5, diameter: 12 });
  raw.nodes[1].demand = 0.004; far.nodes.forEach((n) => { n.id += '2'; n.label += '2'; n.x += 5000; }); far.links.forEach((l) => { Object.assign(l, { id: 'P2', label: 'P-2', from: 'T2', to: 'A2' }); });
  raw.nodes.push(...far.nodes); raw.links.push(...far.links);
  const r = Sim.runSimulation(State.ensureNetworkArrays(raw), { mode: 'eps', epsHours: 24, peakFactor: 1, fillHours: '0-24', pattern: Array(24).fill(1) });
  assert.deepStrictEqual(r.tankSummary.map((t) => [Math.round(t.inflowPerFillHrM3 * 1e4), t.overflowHrs]), [[144, 0], [36000, 0]]);
};

/** Two networks in one file that have no pipe between them; the second far away, with names of its own. */
const beside = (first, second) => {
  const far = copy(second); far.nodes.forEach((n) => Object.assign(n, { id: `${n.id}2`, label: `${n.label}2`, x: n.x + 5000 })); far.links.forEach((l) => Object.assign(l, { id: `${l.id}2`, label: `${l.label}2`, from: `${l.from}2`, to: `${l.to}2` }));
  return Object.assign(copy(first), { nodes: [...copy(first).nodes, ...far.nodes], links: [...copy(first).links, ...far.links] });
};
const flows = (net, demand) => { net.nodes.filter((n) => n.type === 'junction').forEach((n) => { n.demand = demand; }); return net; };
const hours = (net, pattern, fillHours, o) => src('engine/water/simulate.js').runSimulation(State.ensureNetworkArrays(copy(net)), Object.assign({ mode: 'eps', epsHours: 24, peakFactor: 2.5, fillHours, pattern }, o));

tests['another network in the same file changes nothing for the first tank: its filling, its shortage and its verdict'] = () => {
  const Sim = src('engine/water/simulate.js'), pattern = Array(24).fill(1).map((v, h) => ({ 5: 2.5, 6: 0.5, 7: 0.5, 8: 0.5 })[h] || v), zoned = (net, z) => { const n = copy(net); n.nodes.forEach((x) => { x.zone = z; }); return n; };
  const small = flows(single({ minLevel: 0.3, maxLevel: 2, initialLevel: 0.55, diameter: 1 }), 0.01), big = (q) => flows(single({ minLevel: 0.3, maxLevel: 5, initialLevel: 4, diameter: 20 }), q);
  const valve = (net) => (/^WLFILL_1V .*FCV +(\S+)/m.exec(Epanet.exportToEPANET(State.ensureNetworkArrays(copy(net)), pattern, '5-24')) || [])[1];
  const alone = hours(small, pattern, '5-24'), t = alone.tankSummary[0]; assert(Math.abs(t.inflowPerFillHrM3 * 19 - 0.864) < 1e-6 && Math.abs(t.shortM3 * 1000 - 28.1768) < 1e-3, JSON.stringify(t)); assert.strictEqual(valve(small), '0.012632');
  [0, 0.002, 3, 15, 40, 300].forEach((q) => [['', ''], ['OZ-1', 'OZ-2'], ['OZ-1', 'OZ-1'], ['OZ-1', '']].forEach(([za, zb]) => {
    const net = beside(zoned(small, za), zoned(big(q), zb)), r = hours(net, pattern, '5-24'), [a, b] = r.tankSummary, what = `beside ${q} L/s, zones "${za}" and "${zb}"`;
    ['inflowPerFillHrM3', 'shortM3', 'emptyAt', 'minObs', 'maxObs'].forEach((k) => assert(Math.abs(a[k] - t[k]) < 1e-5, `${what}: ${k} ${a[k]}, alone ${t[k]}`)); assert.deepStrictEqual([a.shortageHrs, a.overflowHrs], [t.shortageHrs, t.overflowHrs], what);
    assert(!Sim.verdict(r, { minP: 1, maxP: 90 }).pass, `${what} passes`); assert(Math.abs(b.inflowPerFillHrM3 * 19 - q * 86.4) < 1e-4 * (q + 1), `${what}: the second is filled with ${b.inflowPerFillHrM3 * 19} m3`); assert.strictEqual(valve(net), '0.012632', what);
  }));
  assert(!/^WLFILL_2V/m.test(Epanet.exportToEPANET(State.ensureNetworkArrays(beside(small, big(0))), pattern, '5-24')), 'a tank that gives nothing needs no filling');
};

tests['the time at which a tank runs out counts what flows in within the same hour'] = () => {
  const Sim = src('engine/water/simulate.js'), pattern = [2, 0.5, 0.5, ...Array(21).fill(1)], at = (initialLevel) => { const r = hours(flows(single({ minLevel: 0.3, maxLevel: 2, initialLevel, diameter: 4 }), 1), pattern, '0-24'); return [r.tankSummary[0].emptyAt, Sim.verdict(r, { minP: 1, maxP: 90 }).reasons.map((x) => x.en).join()]; };
  assert.strictEqual(at(0.3)[0], 0); assert(/at 00:00/.test(at(0.3)[1])); assert.strictEqual(at(0.6)[0], null);
  // 1,759 litres at hand and 1 L/s more out than in: 29 minutes and 19 seconds
  const [when, why] = at(0.44); assert(Math.abs(when * 3600 - Math.PI * 4 * 140) < 0.01, `${when * 3600} s`); assert(/at 00:29, 1\.8 KL missing/.test(why), why);
};

tests['joined tanks are filled in a day with what their own network takes, and no water is lost between them'] = () => {
  const make = (e2, q, more) => { const J = (id, x) => ({ id, label: id, type: 'junction', x, y: 0, elevation: 100, demand: q }), L = (id, from, to) => ({ id, label: id, type: 'pipe', from, to, length: 200, diameter: 200, material: 'DI', roughness: 130, status: 'open' });
    const T = (id, x, y, elevation, o) => Object.assign({ id, label: id, type: 'tank', x, y, elevation, groundGl: 100, minLevel: 0.8, maxLevel: 5, initialLevel: 3.5, diameter: 12, isExisting: true }, o);
    return { name: 'two tanks', settings: { formula: 'HW' }, nodes: [T('T1', 0, 0, 125), J('a', 200), J('b', 400), J('m', 600), T('T2', more ? 20 : 800, 0, e2)], links: [L('1', 'T1', 'a'), L('2', 'a', 'b'), L('3', 'b', 'm'), L('4', more ? 'T1' : 'm', 'T2')] }; };
  [[125, 5], [124.98, 5], [124.95, 5, true], [124.9, 5], [124.5, 5], [122, 5], [122, 0.02], [124.95, 0.02, true]].forEach(([e2, q, near]) => [Array(24).fill(1), PATTERN].forEach((pattern) => {
    const r = hours(make(e2, q, near), pattern, '5-12, 13-22', { epsHours: 48 }), what = `125 and ${e2} m, ${q} L/s${near ? ', side by side' : ''}`, sum = pattern.reduce((x, y) => x + y, 0), day = 3 * q * sum * 3.6;
    const fill = r.tankSummary.reduce((x, t) => x + t.inflowPerFillHrM3 * 16, 0); assert(Math.abs(fill / day - 1) < 1e-4, `${what}: filled with ${fill.toFixed(2)} m3 for ${day.toFixed(2)}`);
    const water = (s) => r.tankSummary.reduce((x, t) => x + s.res.nodeResults[t.id].tankLevel * t.areaM2, 0), on = (h) => (h % 24 >= 5 && h % 24 < 12) || (h % 24 >= 13 && h % 24 < 22);
    for (let h = 0; h < 47 && r.dryHours === 0; h++) {
      const want = water(r.steps[h]) + (on(h) ? fill / 16 : 0) - 3 * q * pattern[h % 24] * 3.6, room = r.tankSummary.reduce((x, t) => x + t.areaM2 * t.maxLvl, 0), got = water(r.steps[h + 1]);
      if (want <= room - 1) assert(Math.abs(got - want) < 0.01 || r.steps[h].tanks.some((t) => t.level >= 4.995 && on(h)), `${what}, hour ${h}: ${got.toFixed(2)} m3 in the tanks, not ${want.toFixed(2)}`);
    }
    assert.strictEqual(r.dryHours, 0, `${what}: ${r.dryHours} dry hours`);
  }));
};

tests['joined tanks of unequal size or height move together, as in a count in the steps of the EPANET file, and do not swing from hour to hour'] = () => {
  const Solver = src('engine/water/hydraulics.js'), Sim = src('engine/water/simulate.js'), on = (h) => (h >= 5 && h < 12) || (h >= 13 && h < 22);
  const make = (d1, d2, gap, q) => { const T = (id, x, elevation, diameter) => ({ id, label: id, type: 'tank', x, y: 0, elevation, groundGl: 100, minLevel: 0.8, maxLevel: 5, initialLevel: 3.5, diameter, isExisting: true }), J = (id, x) => ({ id, label: id, type: 'junction', x, y: 0, elevation: 100, demand: q / 2 });
    const L = (id, from, to) => ({ id, label: id, type: 'pipe', from, to, length: 200, diameter: 300, material: 'DI', roughness: 130, status: 'open' }); return { name: 'joined', settings: { formula: 'HW' }, nodes: [T('T1', 0, 125, d1), J('a', 200), J('b', 400), T('T2', 600, 125 - gap, d2)], links: [L('1', 'T1', 'a'), L('2', 'a', 'b'), L('3', 'b', 'T2')] }; };
  [[8, 8, 0, 9], [6, 12, 0, 12], [3, 12, 0, 8], [3, 12, 1, 8], [8, 14, 1, 16], [12, 14, 0.5, 20]].forEach(([d1, d2, gap, q]) => {
    const net = make(d1, d2, gap, q), what = `${d1} and ${d2} m wide, ${gap} m apart`, r = hours(net, PATTERN, '5-12, 13-22'), area = [d1, d2].map((d) => Math.PI * d * d / 4), ids = ['T1', 'T2'];
    assert.strictEqual(r.dryHours, 0, `${what}: ${r.dryHours} dry hours`); assert(!r.tankSummary.some((t) => t.shortM3 > 0 || t.emptyAt !== null), what);
    const level = [3.5, 3.5], fill = r.tankSummary.map((t) => t.inflowPerFillHrM3), step = Number(/Hydraulic Timestep 0:0(\d)/.exec(Epanet.exportToEPANET(State.ensureNetworkArrays(copy(net)), PATTERN, '5-12, 13-22'))[1]); // minutes, shorter for a narrow tank
    assert(d1 === 3 ? step === 1 : d1 < 8 || gap > 0 ? step <= 5 : step === 5, `${what}: ${step}`);
    for (let h = 0; h < 24; h++) {
      ids.forEach((id, i) => { const shown = r.steps[h].res.nodeResults[id].tankLevel; assert(Math.abs(shown - level[i]) < 0.12, `${what}, hour ${h}: ${id} ${shown.toFixed(3)} m, not ${level[i].toFixed(3)}`); });
      for (let k = 0; k < 60; k += step) {
        const now = copy(net); now.nodes.forEach((n) => { if (n.type === 'junction') n.demand *= PATTERN[h]; else n.initialLevel = level[ids.indexOf(n.id)]; });
        const s = Solver.solveNetwork(now); ids.forEach((id, i) => { level[i] = Math.min(5, level[i] + ((on(h) ? fill[i] : 0) + s.nodeResults[id].demand * 3.6) * step / 60 / area[i]); });
      }
    }
  });
  assert(/Hydraulic Timestep 1:00/.test(Epanet.exportToEPANET(State.ensureNetworkArrays(beside(single({ minLevel: 0.8, maxLevel: 5, initialLevel: 3.5, diameter: 12 }), single({ minLevel: 0.8, maxLevel: 5, initialLevel: 3.5, diameter: 6 }))), PATTERN, '5-12, 13-22')), 'separate networks need no short step');
  // The higher of two joined tanks runs empty while the other still gives: the tank is told, but no water is missing at the junctions
  const r = hours(make(12, 14, 2, 30), Array(24).fill(1), '5-12, 13-22'), t = r.tankSummary[0], why = Sim.verdict(r, { minP: 1, maxP: 90 });
  assert(t.emptyAt > 3 && t.emptyAt < 4.5 && r.tankSummary[1].emptyAt === null, JSON.stringify(r.tankSummary)); assert.strictEqual(t.shortM3, 0); assert(!why.pass && /T1 runs out at 03:\d\d$/.test(why.reasons.map((x) => x.en).join()), JSON.stringify(why.reasons));
};

/** Flow in L/s through a pipe of DI (C = 130) at a head difference, by hand */
const byHand = (head, length, diameter) => Math.sign(head) * 1000 * Math.pow(Math.abs(head) * Math.pow(130, 1.852) * Math.pow(diameter / 1000, 4.871) / (10.667 * length), 1 / 1.852);
const tankAt = (id, x, y, o) => Object.assign({ id, label: id, type: 'tank', x, y, elevation: 125, groundGl: 100, minLevel: 0.3, maxLevel: 2, initialLevel: 1.15, diameter: 10, isExisting: true }, o);
const junctionAt = (id, x, demand) => ({ id, label: id, type: 'junction', x, y: 0, elevation: 100, demand });
const pipeOf = (id, from, to, length, diameter, o) => Object.assign({ id, label: id, type: 'pipe', from, to, length, diameter, material: 'DI', roughness: 130, status: 'open' }, o);

tests['tanks that stand close together, each on its own pipe, keep their own levels: the distance on the map changes nothing'] = () => {
  const Sim = src('engine/water/simulate.js'), flat = Array(24).fill(1);
  [[10, 26, 1.15, 1.15, 80], [20, 20, 0.35, 1.95, 80], [10, 26, 1.15, 1.15, 200]].forEach(([d1, d2, first1, first2, second]) => {
    // Counted in steps of 5 seconds until the first tank is at its least depth
    const level = [first1, first2], area = [d1, d2].map((d) => Math.PI * d * d / 4), at = []; let empty = null;
    for (let t = 0; t <= 4 * 3600 && empty === null; t += 5) {
      let lo = 80, hi = 127; const flow = (h) => [byHand(125 + level[0] - h, 200, 200), byHand(125 + level[1] - h, 200, second)];
      for (let i = 0; i < 45; i++) { const mid = (lo + hi) / 2, q = flow(mid); if (q[0] + q[1] > 10) lo = mid; else hi = mid; }
      if (t % 3600 === 0) at.push(lo - 100); flow(lo).forEach((q, i) => { level[i] -= q * 0.005 / area[i]; }); if (level[0] <= 0.3) empty = t / 3600;
    }
    let one = null;
    [5, 30, 50, 51, 400].forEach((far) => [false, true].forEach((turned) => {
      const net = { name: 'near', settings: { formula: 'HW' }, nodes: [tankAt('T', 0, 0, { diameter: d1, initialLevel: first1 }), tankAt('U', 0, far, { diameter: d2, initialLevel: first2 }), junctionAt('A', 200, 10)], links: [pipeOf('P', 'T', 'A', 200, 200), pipeOf('Q', 'U', 'A', 200, second)] };
      if (turned) { net.nodes.reverse(); net.links.reverse(); }
      const r = hours(net, flat, '5-24'), t = r.tankSummary.find((x) => x.id === 'T'), what = `${d1} and ${d2} m, second pipe ${second} mm, ${far} apart${turned ? ', listed the other way round' : ''}`;
      assert(empty === null ? t.emptyAt === null : Math.abs(t.emptyAt - empty) < 0.03, `${what}: runs out after ${t.emptyAt} h, counted ${empty}`);
      at.forEach((p, h) => { if (empty === null || h + 1 < empty) { const got = r.steps[h].res.nodeResults.A.pressure; assert(Math.abs(got - p) < 0.03, `${what}, ${h}:00: ${got.toFixed(3)} m, counted ${p.toFixed(3)}`); } });
      assert.strictEqual(Sim.verdict(r, { minP: 17, maxP: 28 }).pass, empty === null, what);
      const all = [t.emptyAt, ...r.steps.map((x) => x.res.nodeResults.A.pressure)]; if (one) all.forEach((v, i) => assert(v === one[i] || Math.abs(v - one[i]) < 5e-3, `${what}: ${v}, not ${one[i]}`)); else one = all;
    }));
  });
};

tests['a full tank takes in no more than it gives, so the pressure of the higher source shows'] = () => {
  const Sim = src('engine/water/simulate.js'), flat = Array(24).fill(1), lim = { minP: 17, maxP: 28 }, reservoir = (head) => ({ id: 'R', label: 'R', type: 'reservoir', x: 1100, y: 0, head, elevation: head });
  const make = (head, first, o) => ({ name: 'full', settings: { formula: 'HW' }, nodes: [tankAt('T', 0, 0, { diameter: 4, initialLevel: first }), junctionAt('A', 100, 1), reservoir(head)], links: [pipeOf('P', 'T', 'A', 100, 160, o), pipeOf('Q', 'R', 'A', 1000, 160)] });
  const lost = 10.667 * 1000 * Math.pow(0.001 / 130, 1.852) / Math.pow(0.16, 4.871), want = 34 - lost, high = (v) => v.reasons.concat(v.warnings).map((x) => x.en).join(' ; ');
  const r = hours(make(134, 2), flat, '5-24'), v = Sim.verdict(r, lim); assert.strictEqual(r.steps.length, 24);
  r.steps.forEach((s, h) => { const { nodeResults: n, linkResults: l } = s.res; assert(Math.abs(n.A.pressure - want) < 1e-3, `${h}:00 ${n.A.pressure} m, not ${want}`); assert(Math.abs(l.Q.flowLps - 1) < 1e-5 && Math.abs(l.P.flowLps) < 1e-5 && Math.abs(n.T.demand) < 1e-5 && n.T.tankLevel === 2, JSON.stringify([l.Q.flowLps, l.P.flowLps, n.T])); assert.deepStrictEqual(Object.keys(n).sort(), ['A', 'R', 'T']); assert(l.P.active, 'the pipe holds water'); });
  assert(!v.pass && /24 of 24 hours: pressure above the limit of 28 m; highest 33\.97 m/.test(high(v)), high(v)); bothLanguages(v.reasons.concat(v.warnings));
  assert.strictEqual(r.tankSummary[0].overflowHrs, 0); assert(Math.abs(r.loadCases[0].maxP - 33.97) < 0.006 && Math.abs(r.loadCases[2].maxP - 34) < 0.006, JSON.stringify(r.loadCases.map((c) => c.maxP)));
  // It fills within the first hour: told for that hour too, with the hour it lies in
  const part = hours(make(134, 1), flat, '5-24'), w = Sim.verdict(part, lim); assert(part.steps[0].res.nodeResults.A.pressure < 27 && Math.abs(part.steps[0].highest.p - want) < 1e-3 && Math.abs(part.steps[1].res.nodeResults.A.pressure - want) < 1e-3);
  assert(/24 of 24 hours: pressure above the limit of 28 m; highest 33\.97 m, at junction A, 00:00-01:00/.test(high(w)), high(w)); bothLanguages(w.warnings);
  // A source that is no higher than the tank: nothing to hold back
  const even = hours(make(127, 2), flat, '5-24'); assert(!even.steps[0].res.fullTanks && even.steps.every((s) => s.res.nodeResults.A.pressure < 27.01));
  // The tank stands between source and town: it stays full and the main brings what the town takes; a pump can feed it too
  [{}, { type: 'pump', designHead: 12, designFlow: 30 }].forEach((kind) => {
    const net = { settings: { formula: 'HW' }, nodes: [reservoir(kind.type ? 120 : 134), junctionAt('M', 500, 0), tankAt('T', 600, 0, { initialLevel: 2 }), junctionAt('A', 700, 5)], links: [pipeOf('1', 'R', 'M', 500, 200, kind), pipeOf('2', 'M', 'T', 100, 200), pipeOf('3', 'T', 'A', 100, 200)] }, before = JSON.stringify(net), s = Solver.solveNetwork(net);
    assert.strictEqual(JSON.stringify(net), before); assert.deepStrictEqual(s.fullTanks, ['T']); ['1', '2', '3'].forEach((k) => assert(Math.abs(s.linkResults[k].flowLps - 5) < 1e-4, `pipe ${k}: ${s.linkResults[k].flowLps}`));
    assert(Math.abs(s.nodeResults.T.demand) < 1e-4 && Math.abs(s.summary.totalDemandLps - 5) < 1e-9 && Math.abs(s.summary.totalSupplyLps - 5) < 1e-4, JSON.stringify(s.summary)); assert(s.nodeResults.A.pressure < 27 && s.nodeResults.M.pressure > 27.5, `${s.nodeResults.A.pressure} ${s.nodeResults.M.pressure}`);
    assert.strictEqual(s.summary.maxPressure, s.nodeResults.M.pressure); assert(!s.warnings.some((x) => /disconnected/.test(x)), s.warnings.join());
    net.nodes[2].initialLevel = 1.5; const t = Solver.solveNetwork(net); assert(!t.fullTanks && t.nodeResults.T.demand > 5, 'below its brim it fills');
  });
  // Any layout: what comes to a junction leaves it, nothing stays in a full tank, and a throttled pipe never lies below the level of the tank
  let seed = 7, throttled = 0; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, pick = (a) => a[Math.floor(rnd() * a.length)];
  for (let c = 0; c < 300; c++) {
    const m = 3 + Math.floor(rnd() * 7), nodes = [], links = [], join = (a, b) => links.push(pipeOf(`l${links.length}`, a, b, 20 + rnd() * 900, pick([100, 150, 200, 300])));
    for (let i = 0; i < m; i++) { nodes.push(junctionAt(`J${i}`, i * 100, rnd() < 0.2 ? 0 : rnd() * 20)); if (i) join(`J${Math.floor(rnd() * i)}`, `J${i}`); }
    for (let i = 0; i < 1 + Math.floor(rnd() * 3); i++) { nodes.push(tankAt(`T${i}`, i * 100, 300, { elevation: pick([118, 120, 122, 125]), initialLevel: rnd() < 0.8 ? 2 : 1.2 })); join(`T${i}`, `J${Math.floor(rnd() * m)}`); if (rnd() < 0.6) join(`J${Math.floor(rnd() * m)}`, `T${i}`); }
    if (rnd() < 0.7) { nodes.push(reservoir(pick([116, 124, 130, 140]))); join('R', 'J0'); }
    const s = Solver.solveNetwork({ settings: { formula: 'HW' }, nodes, links }), into = (id) => links.reduce((q, l) => q + (l.to === id ? 1 : l.from === id ? -1 : 0) * s.linkResults[l.id].flowLps, 0), full = s.fullTanks || []; assert(s.ok && s.converged); throttled += full.length;
    nodes.forEach((n) => { if (n.type === 'junction') assert(Math.abs(into(n.id) - n.demand) < 2e-3, `layout ${c}, ${n.id}: ${into(n.id)} for ${n.demand}`); if (n.type === 'tank' && n.initialLevel === 2) assert(into(n.id) < 5e-3, `layout ${c}: ${into(n.id)} L/s into the full ${n.id}`); });
    links.forEach((l) => { const q = s.linkResults[l.id].flowLps, h = s.nodeResults, way = full.includes(l.to) && q > -1e-6 ? 1 : full.includes(l.from) && q < 1e-6 ? -1 : 0; if (way) assert(way * (h[l.from].head - h[l.to].head) > -0.01, `layout ${c}, ${l.id}: ${h[l.from].head} to ${h[l.to].head}`); });
  }
  assert(throttled > 100, `${throttled}`);
};

tests['a full tank holds up the pressure of still water: without demand no junction loses it, in any order of the lists'] = () => {
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, pick = (a) => a[Math.floor(rnd() * a.length)];
  // Looped networks with two or three pipes at the tank, in which the solution leaves a trace of flow round the loops
  for (let c = 0; c < 120; c++) {
    const w = 4 + Math.floor(rnd() * 8), nodes = [tankAt('T', 0, 0, { elevation: 120, initialLevel: 2 })], links = [], join = (a, b) => links.push(pipeOf(`l${links.length}`, ...(rnd() < 0.5 ? [a, b] : [b, a]), 20 + rnd() * 400, pick([80, 100, 150, 250, 400])));
    for (let i = 0; i < w; i++) for (let j = 0; j < w; j++) { nodes.push(Object.assign(junctionAt(`J${i}_${j}`, i * 100, rnd() * 2), { elevation: 90 + rnd() * 8 })); if (i) join(`J${i - 1}_${j}`, `J${i}_${j}`); if (j) join(`J${i}_${j - 1}`, `J${i}_${j}`); }
    ['J0_0', `J0_${w - 1}`, `J${w - 1}_0`].slice(0, 2 + (c % 2)).forEach((id) => join('T', id));
    // Sometimes a second full tank, of the same height or lower, also on a network without demand
    const two = c % 3 === 2; if (two) { nodes.push(tankAt('U', 900, 0, { elevation: 120 - pick([0, 0, 3]), initialLevel: 2 })); join('U', `J${w - 1}_${w - 1}`); if (rnd() < 0.5) join('U', `J${w - 1}_1`); }
    [[0, 0], [1, 0], [0, 1]].forEach(([a, b]) => [0, 1e-7].forEach((demandMultiplier) => {
      const net = { settings: { formula: 'HW' }, nodes: a ? nodes.slice().reverse() : nodes, links: b ? links.slice().reverse() : links }, s = Solver.solveNetwork(net, { demandMultiplier });
      nodes.forEach((n) => { if (n.type !== 'junction') return; const p = s.nodeResults[n.id].pressure; assert(p !== null && Math.abs(p - (122 - n.elevation)) < 0.01, `network ${c}, demand x${demandMultiplier}, ${n.id}: ${p} m, still water ${122 - n.elevation}`); });
      assert(s.ok && !s.warnings.some((x) => /disconnected/.test(x)), s.warnings.join()); assert(two || !s.fullTanks, 'the only source is never throttled');
    }));
  }
  // A dead branch beside the inlet of a full tank stays at the level of the tank, not at that of the higher source
  const net = { settings: { formula: 'HW' }, nodes: [tankAt('T', 0, 0, { initialLevel: 2 }), junctionAt('A', 100, 1), junctionAt('B', -100, 0), junctionAt('C', -200, 0), { id: 'R', label: 'R', type: 'reservoir', x: 1100, y: 0, head: 134, elevation: 134 }], links: [pipeOf('P', 'T', 'A', 100, 160), pipeOf('Q', 'R', 'A', 1000, 160), pipeOf('S', 'B', 'T', 100, 160), pipeOf('U', 'B', 'C', 100, 160), pipeOf('V', 'C', 'T', 100, 160)] }, r = Solver.solveNetwork(net).nodeResults;
  assert(Math.abs(r.A.pressure - 33.973) < 0.01 && Math.abs(r.B.pressure - 27) < 1e-3 && Math.abs(r.C.pressure - 27) < 1e-3, JSON.stringify([r.A.pressure, r.B.pressure, r.C.pressure]));
};

tests['small networks with several tanks and a reservoir agree with a count in short steps, in which the pipes into a full tank are shut'] = () => {
  const Sim = src('engine/water/simulate.js'), on = (h) => (h >= 5 && h < 12) || (h >= 13 && h < 22);
  [[132, 5, 4.2, 10, 8, 200], [129, 3, 1, 5, 14, 150], [140, 5, 5, 8, 20, 100], [126.5, 4, 3, 10, 10, 200], [null, 5, 5, 6, 14, 150], [null, 3, 4.5, 10, 5, 100]].forEach(([head, first1, first2, d1, d2, dia]) => {
    const net = { name: 'count', settings: { formula: 'HW' }, nodes: [tankAt('T', 0, 0, { minLevel: 0.5, maxLevel: 5, initialLevel: first1, diameter: d1 }), tankAt('U', 0, 20, { minLevel: 0.5, maxLevel: 5, initialLevel: first2, diameter: d2 }), junctionAt('A', 200, 6)], links: [pipeOf('P', 'T', 'A', 200, 200), pipeOf('Q', 'U', 'A', 150, dia)] };
    if (head) { net.nodes.push({ id: 'R', label: 'R', type: 'reservoir', x: 900, y: 0, head, elevation: head }); net.links.push(pipeOf('M', 'R', 'A', 600, 150)); }
    const r = hours(net, PATTERN, '5-12, 13-22'), level = [first1, first2], area = [d1, d2].map((d) => Math.PI * d * d / 4), fill = r.tankSummary.map((t) => t.inflowPerFillHrM3 / 3600), what = `reservoir ${head}, ${d1} and ${d2} m`;
    assert.strictEqual(r.dryHours, 0, what);
    for (let k = 0; k < 24 * 180; k++) { // steps of 20 s
      const h = Math.floor(k / 180); let lo = 60, hi = 145, q;
      // The head at A by halving: at full a tank gives but does not take
      for (let i = 0; i < 45; i++) { const mid = (lo + hi) / 2; q = [[200, 200], [150, dia]].map(([len, d], j) => { const x = byHand(125 + level[j] - mid, len, d); return x < 0 && level[j] >= 5 ? 0 : x; }); if (q[0] + q[1] + (head ? byHand(head - mid, 600, 150) : 0) > 6 * PATTERN[h]) lo = mid; else hi = mid; }
      if (k % 180 === 0) { const n = r.steps[h].res.nodeResults; [n.T, n.U].forEach((x, j) => assert(Math.abs(x.tankLevel - level[j]) < 0.05, `${what}, ${h}:00: ${x.tankLevel.toFixed(3)} m, counted ${level[j].toFixed(3)}`)); assert(Math.abs(n.A.pressure - (lo - 100)) < 0.06, `${what}, ${h}:00: ${n.A.pressure.toFixed(3)} m at A, counted ${(lo - 100).toFixed(3)}`); }
      q.forEach((x, j) => { level[j] = Math.min(5, level[j] + ((on(h) ? fill[j] : 0) - x / 1000) * 20 / area[j]); });
    }
  });
};

tests['the EPANET file has the extra demand and the fire water of the simulation, hour by hour, and gives them back'] = () => {
  const Sim = src('engine/water/simulate.js'), raw = flows(single({ minLevel: 0.8, maxLevel: 5, initialLevel: 3.5, diameter: 14 }), 1); raw.nodes.push(Object.assign({}, raw.nodes[1], { id: 'B', label: 'J-2', x: 900, demand: 0.25 })); raw.links.push(Object.assign({}, raw.links[0], { id: 'P2', label: 'P-2', from: 'A', to: 'B' }));
  const pattern = [0.5, 1.5, ...Array(5).fill(0.75), 2, ...Array(16).fill(0.8)], loads = { extraLoads: [{ nodeId: 'A', label: 'J-1', lps: 3 }, { nodeId: 'A', label: 'J-1', lps: 0.5 }, { nodeId: 'T', label: 'T-1', lps: 15 }], fireNodes: [{ nodeId: 'B', label: 'J-2', lps: 7 }] };
  const net = State.ensureNetworkArrays(raw), text = Epanet.exportToEPANET(net, pattern, '5-12, 13-22', loads), rows = (part) => ((text.split(`[${part}]`)[1] || '').split('\n[')[0]).split('\n').map((x) => x.split(';')[0].trim()).filter(Boolean).map((x) => x.split(/\s+/));
  const pats = {}; rows('PATTERNS').forEach(([id, ...v]) => { (pats[id] = pats[id] || []).push(...v.map(Number)); });
  const inDemands = new Set(rows('DEMANDS').map((x) => x[0])), all = rows('JUNCTIONS').filter((x) => !inDemands.has(x[0])).map((x) => [x[0], Number(x[2]), x[3]]).concat(rows('DEMANDS').map((x) => [x[0], Number(x[1]), x[2]])); // as EPANET reads it
  const r = Sim.runSimulation(net, Object.assign({ mode: 'eps', epsHours: 24, peakFactor: 2.5, fillHours: '5-12, 13-22', pattern }, loads)), label = Object.fromEntries(net.nodes.map((n) => [n.id, n.label]));
  r.steps.forEach((s, h) => ['A', 'B'].forEach((id) => { const got = all.filter((x) => x[0] === label[id]).reduce((q, x) => q + x[1] * pats[x[2]][h % pats[x[2]].length], 0); assert(Math.abs(got - s.res.nodeResults[id].demand) < 1e-6, `${id} at ${h}:00: ${got} L/s in the file, ${s.res.nodeResults[id].demand} in the app`); }));
  assert(Math.abs(Number(rows('VALVES')[0][5]) - r.tankSummary[0].inflowPerFillHrM3 / 3.6) < 2e-6, `${rows('VALVES')[0][5]}`); assert(/NOT in this file.*extra demand of 15\.00 L\/s \(T-1\)/.test(text)); assert(!/[^\x00-\x7f]/.test(text), 'English only');
  const back = Epanet.parseEPANET(text, 'x.inp'), sums = (list) => list.reduce((q, x) => q + x.lps, 0); assert.deepStrictEqual([sums(back.loads.extraLoads), sums(back.loads.fireNodes), back.warnings.length], [3.5, 7, 0]); assert.deepStrictEqual(back.network.nodes.filter((n) => n.type === 'junction').map((n) => n.demand), [1, 0.25]);
  back.loads.extraLoads.concat(back.loads.fireNodes).forEach((x) => assert(back.network.nodes.some((n) => n.id === x.nodeId && n.type === 'junction'), x.nodeId)); back.pattern.forEach((v, h) => assert(Math.abs(v - pattern[h]) < 1e-9));
  // Without such loads the file is as it was
  const plain = Epanet.exportToEPANET(net, pattern, '5-12, 13-22'); assert.strictEqual(plain, Epanet.exportToEPANET(net, pattern, '5-12, 13-22', { extraLoads: [], fireNodes: [], scale: 1 })); assert(!/DEMANDS|WLEXTRA|WLFIRE/.test(plain)); assert(/x0\.820 of these demands/.test(Epanet.exportToEPANET(net, pattern, '5-24', { scale: 0.82 })));
};

tests['extra demand and fire water of an EPANET file that was changed elsewhere are read with its units, factors and times'] = () => {
  const raw = flows(single({ minLevel: 0.8, maxLevel: 5, initialLevel: 3.5, diameter: 14 }), 1); raw.nodes.push(Object.assign({}, raw.nodes[1], { id: 'B', label: 'J-2', x: 900, demand: 0.5 })); raw.links.push(Object.assign({}, raw.links[0], { id: 'P2', label: 'P-2', from: 'A', to: 'B' }));
  const pattern = PATTERN.slice(), peak = pattern.indexOf(Math.max(...pattern)), text = Epanet.exportToEPANET(State.ensureNetworkArrays(raw), pattern, '5-12, 13-22', { extraLoads: [{ nodeId: 'A', lps: 3.5 }], fireNodes: [{ nodeId: 'B', lps: 7 }] });
  const part = (t, name, f) => { const i = t.indexOf(`[${name}]`), j = t.indexOf('\n[', i + 1); return t.slice(0, i) + f(t.slice(i, j < 0 ? undefined : j)) + (j < 0 ? '' : t.slice(j)); };
  const column = (name, k, by) => (t) => part(t, name, (b) => b.split('\n').map((l) => { if (/^[;[]|^\s*$/.test(l)) return l; const c = l.split(/\s+/); c[k] = String(Number(c[k]) * by); return c.join('  '); }).join('\n'));
  const units = (name, by) => (t) => [column('JUNCTIONS', 2, by), column('DEMANDS', 1, by), column('VALVES', 5, by)].reduce((x, f) => f(x), t).replace(/(Units\s+)LPS/i, `$1${name}`);
  const line = (id, values) => (t) => part(t, 'PATTERNS', (b) => `${b.split('\n').filter((l) => !l.startsWith(id)).join('\n').trimEnd()}\n${id}  ${values.join(' ')}\n`), at = (list, f = 1) => Array.from({ length: 24 }, (_, h) => (list.includes(h) ? f : 0));
  const option = (row) => (t) => t.replace('[OPTIONS]', `[OPTIONS]\n${row}`), time = (row) => (t) => t.replace('[TIMES]', `[TIMES]\n${row}`), clock = (h) => `${String(h).padStart(2, '0')}:00`;
  // [what was changed, how, extra L/s, fire L/s, demand of A, what is told]
  [['nothing', (t) => t, 3.5, 7, 1, null], ['L/min', units('LPM', 60), 3.5, 7, 1, null], ['m3/h', units('CMH', 3.6), 3.5, 7, 1, null], ['demand multiplier', option('Demand Multiplier 2.0'), 7, 14, 2, /All demands were multiplied by 2/],
    ['rate of the extra demand', line('WLEXTRA', [0.5]), 1.75, 7, 1, null], ['changing extra demand', line('WLEXTRA', [1, 0.2]), 3.5, 7, 1, /WLEXTRA changes through the day.*highest/], ['no extra demand', line('WLEXTRA', [0]), 0, 7, 1, /WLEXTRA is 0 all day/],
    ['fire at another hour', line('WLFIRE', at([3])), 3.5, 7, 1, null, 3], ['fire of two hours', line('WLFIRE', at([peak, peak + 1])), 3.5, 7, 1, new RegExp(`at ${clock(peak)}-${clock(peak + 2)}, 50\\.4 m3 in a day.*${clock(peak)}-${clock(peak + 1)}.*: 25\\.2 m3`)], ['half the fire', line('WLFIRE', at([peak], 0.5)), 3.5, 3.5, 1, null], ['no fire', line('WLFIRE', at([])), 3.5, 0, 1, /WLFIRE is 0 all day/],
    ['no line for its own demand', (t) => t.replace(/^J-1\s+\S+\s+PAT1.*\n(?=J-1)/m, ''), 3.5, 7, 0, null]].forEach(([what, change, extra, fire, own, says, hour = null]) => {
    const file = change(text), r = Epanet.parseEPANET(file, 'x.inp'), sum = (list) => list.reduce((q, x) => q + x.lps, 0); assert(what === 'nothing' || file !== text, `${what}: nothing was changed`);
    assert(r.ok && Math.abs(sum(r.loads.extraLoads) - extra) < 1e-4 && Math.abs(sum(r.loads.fireNodes) - fire) < 1e-4, `${what}: ${JSON.stringify(r.loads)}`);
    assert(Math.abs(r.network.nodes.find((n) => n.label === 'J-1').demand - own) < 1e-4, `${what}: ${r.network.nodes.find((n) => n.label === 'J-1').demand}`);
    assert.strictEqual(r.loads.fireHour, hour, `${what}: hour ${r.loads.fireHour}`);
    if (says) assert(r.warnings.length === 1 && says.test(r.warnings[0]), `${what}: ${r.warnings.join(' | ')}`); else assert.deepStrictEqual(r.warnings, [], what);
  });
  // Fire of less than an hour: the hour and the rate are taken, and the water of the file and of the app told
  const steps = (min, fires) => (t) => time(`Pattern Timestep 0:${min}`)(part(t, 'PATTERNS', (b) => b.split('\n').filter((l) => !l.startsWith('WLFIRE') && !l.startsWith('PAT1')).join('\n').trimEnd() + `\nPAT1 ${pattern.map((v) => Array(60 / min).fill(v).join(' ')).join(' ')}\nWLFIRE ${Array.from({ length: 1440 / min }, (_, i) => (fires.includes(i * min) ? 1 : 0)).join(' ')}\n`).replace(/Pattern Timestep   1:00\n/, ''));
  [[30, [720, 750], null], [30, [750], /at 12:30-13:00, 12\.6 m3 in a day.*12:00-13:00.*: 25\.2 m3/], [15, [735], /at 12:15-12:30, 6\.3 m3.*: 25\.2 m3/], [30, [750, 780], /at 12:30-13:30, 25\.2 m3.*12:00-13:00/], [30, [0, 1410], /at 00:00-00:30, 23:30-24:00/]].forEach(([min, fires, says]) => {
    const r = Epanet.parseEPANET(steps(min, fires)(text), 'x.inp'), what = `${min} ${fires}`; assert(r.loads.fireHour === Math.floor(fires[0] / 60) && r.loads.fireNodes[0].lps === 7, `${what}: ${JSON.stringify(r.loads)}`);
    if (says) assert(r.warnings.length === 1 && says.test(r.warnings[0]), `${what}: ${r.warnings.join(' | ')}`); else assert.deepStrictEqual(r.warnings, [], what);
  });
  // A pattern of two days: the first is taken, its hour and its rate, and the other told
  const two = (id, a, b) => line(id, a.concat(b)), fireOf = (r) => r.loads.fireNodes.map((x) => x.lps).join();
  [['fire on the second day', two('WLFIRE', at([]), at([7])), 3.5, '', null, /WLFIRE has its water only after the first day.*left out/], ['a higher fire on the second', two('WLFIRE', at([3]), at([3], 2)), 3.5, '7', 3, /WLFIRE is not the same every day/],
    ['the same fire on both', two('WLFIRE', at([3]), at([3])), 3.5, '7', 3, null], ['extra demand on the second day', two('WLEXTRA', at([]), [1]), 0, '7', null, /WLEXTRA has its water only after/], ['more extra demand on the second', two('WLEXTRA', Array(24).fill(1), [3]), 3.5, '7', null, /WLEXTRA is not the same every day/],
    ['another demand on the second', two('PAT1', pattern, Array(24).fill(1)), 3.5, '7', null, /PAT1 is not the same every day/]].forEach(([what, change, extra, fire, hour, says]) => {
    const r = Epanet.parseEPANET(change(text), 'x.inp');
    assert(r.ok && Math.abs(r.loads.extraLoads.reduce((q, x) => q + x.lps, 0) - extra) < 1e-6 && fireOf(r) === fire && r.loads.fireHour === hour, `${what}: ${JSON.stringify(r.loads)}`);
    if (says) assert(r.warnings.length === 1 && says.test(r.warnings[0]), `${what}: ${r.warnings.join(' | ')}`); else assert.deepStrictEqual(r.warnings, [], what);
  });
  // Pattern Start of a day and more: the run begins in the second day of the pattern, as in EPANET
  [['fire of the second day', two('WLFIRE', at([]), at([10])), 24, '7', 10], ['an hour later', two('WLFIRE', at([]), at([10])), 25, '7', 9], ['round again', two('WLFIRE', at([]), at([10])), 48, '', null], ['fire of the first day', two('WLFIRE', at([3]), at([])), 24, '', null], ['a higher fire', two('WLFIRE', at([3]), at([3], 2)), 24, '14', 3]].forEach(([what, change, start, fire, hour]) => {
    const r = Epanet.parseEPANET(time(`Pattern Start ${start}:00`)(change(text)), 'x.inp'); assert(fireOf(r) === fire && r.loads.fireHour === hour, `${what}: ${JSON.stringify(r.loads)}`);
  });
  // Any length, step, start and clock: each minute of the first 24 hours by EPANET's rule
  for (let i = 0; i < 300; i++) {
    const step = [15, 30, 45, 60, 90, 120][i % 6], len = 1 + (i * 7) % 50, v = Array.from({ length: len }, (_, k) => ((k * 37 + i) % 19) / 10), start = ((i * 53) % 200) * 15, clock = i % 2 ? ((i * 29) % 96) * 15 : 0, hm = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`, want = Array(24).fill(0);
    for (let m = 0; m < 1440; m++) want[Math.floor(((m + clock) % 1440) / 60)] += v[Math.floor((m + start) / step) % len] / 60;
    const r = Epanet.parseEPANET(time(`Pattern Start ${hm(start)}\nStart ClockTime ${hm(clock)}`)(line('PAT1', v)(text)).replace(/Pattern Timestep   1:00/, `Pattern Timestep ${hm(step)}`), 'x.inp');
    assert(r.pattern.every((x, h) => Math.abs(x - want[h]) < 1e-3), `step ${step}, ${len} steps, start ${start}, clock ${clock}`);
  }
  // A pattern that does not go round in a day moves from day to day, also a short one
  [[12, 0], [18, 1], [24, 0], [30, 1], [48, 1]].forEach(([n, told]) => assert.strictEqual(Epanet.parseEPANET(line('PAT1', Array.from({ length: n }, (_, k) => (k === 7 ? 1.5 : 1)))(text), 'x.inp').warnings.length, told, `${n} hours`));
  // An hour the user chose stays chosen through the file, also when it is that of the peak
  [[peak, peak], [null, null], [3, 3]].forEach(([set, back]) => { const t = Epanet.exportToEPANET(State.ensureNetworkArrays(JSON.parse(JSON.stringify(raw))), pattern, '5-12, 13-22', { fireNodes: [{ nodeId: 'B', lps: 7 }], fireHour: set }); [t, t.replace(';WaterLite fire hour', '  ; WaterLite fire hour')].forEach((f) => assert.strictEqual(Epanet.parseEPANET(f, 'x.inp').loads.fireHour, back)); assert(t.includes(`Exported from WaterLite ${require('../src/water/core/updater.js').CURRENT_VERSION}\n`)); });
  // Two hours with the same highest draw: fire water in the second stays there
  const twin = pattern.slice(), later = peak + 5; twin[later] = twin[peak];
  const both = Epanet.exportToEPANET(State.ensureNetworkArrays(JSON.parse(JSON.stringify(raw))), twin, '5-12, 13-22', { fireNodes: [{ nodeId: 'B', lps: 7 }] });
  assert.deepStrictEqual(Epanet.parseEPANET(both, 'x.inp').warnings, []);
  const kept = Epanet.parseEPANET(line('WLFIRE', at([later]))(both), 'x.inp');
  assert(!kept.warnings.length && kept.loads.fireHour === later, JSON.stringify([kept.warnings, kept.loads]));
  // Kept through the project, the simulation and the file it is written to
  State.store.network = State.checkedNetwork(kept.network, { fresh: true }); State.store.sim.pattern = twin.slice(); State.takeLoads(kept.loads); assert.strictEqual(State.store.sim.fireHour, later);
  const sim = State.store.sim, run = require('../src/water/engine/water/simulate.js').runSimulation(State.store.network, { mode: 'eps', epsHours: 24, pattern: twin, fillHours: '5-12, 13-22', fireNodes: sim.fireNodes, fireStartHour: sim.fireHour });
  assert(run.fireHour === later && run.steps.filter((s) => s.fire).map((s) => s.hour).join() === String(later));
  const again = Epanet.parseEPANET(Epanet.exportToEPANET(State.store.network, twin, '5-12, 13-22', { fireNodes: sim.fireNodes, fireHour: sim.fireHour }), 'x.inp'); assert(again.loads.fireHour === later && !again.warnings.length);
  const file = JSON.parse(JSON.stringify(State.projectFile())), open = (v) => { const f = JSON.parse(JSON.stringify(file)); if (v === undefined) delete f.waterliteProject.fireHour; else f.waterliteProject.fireHour = v; assert(State.openProjectFile(f, 'x')); return [State.store.sim.fireHour, State.store.importNotes.filter((n) => /hour of the fire water/.test(n.en)).length]; };
  assert.deepStrictEqual([open(later), open(0), open(undefined), open(null), open(24), open('7x')], [[later, 0], [0, 0], [null, 0], [null, 0], [null, 1], [null, 1]]);
  State.store.importNotes = [];
  State.takeLoads(null); assert.strictEqual(State.store.sim.fireHour, null);
  // Patterns that start later, or a run that does not start at midnight: the hours of the app are those of the clock
  [['Pattern Start 3:00', 3], ['Start ClockTime 6 am', 18], ['Start ClockTime 12 am', 0], ['Start ClockTime 1:00 PM', 11], ['Pattern Start 2:00\nStart ClockTime 2:00 AM', 0]].forEach(([row, shift]) => {
    const r = Epanet.parseEPANET(time(row)(text), 'x.inp'); assert.deepStrictEqual(r.pattern.map((v) => +v.toFixed(3)), pattern.map((_, h) => +pattern[(h + shift) % 24].toFixed(3)), row); assert.deepStrictEqual(r.warnings, [], row);
  });
  // A file without any demand pattern, and what cannot be right: told like in a project file
  assert(Epanet.parseEPANET(part(text, 'PATTERNS', () => '[PATTERNS]\n').replace(/PAT1/g, ''), 'x.inp').ok);
  const back = Epanet.parseEPANET(text.replace(/^J-1(\s+)3\.50/m, 'J-1$1-9000'), 'x.inp'); State.store.network = State.checkedNetwork(back.network, { fresh: true }); State.takeLoads(back.loads);
  assert.deepStrictEqual([State.store.sim.extraLoads.length, State.store.sim.fireNodes.map((x) => x.lps)], [0, [7]]); assert(State.store.importNotes.some((n) => /Extra demand, junction J-1: "-9000" L\/s cannot be right/.test(n.en)), JSON.stringify(State.store.importNotes)); State.takeLoads(null); assert.deepStrictEqual(State.store.sim.fireNodes, []); State.store.importNotes = [];
};

tests['an extra demand flows all day at the same rate, and that is what is filled'] = () => {
  const pattern = PATTERN.map((v) => v * 0.8), net = flows(single({ minLevel: 0.8, maxLevel: 5, initialLevel: 3.5, diameter: 12 }), 1), r = hours(net, pattern, '5-12, 13-22', { extraLoads: [{ nodeId: 'A', label: 'J-1', lps: 3 }] });
  const day = pattern.reduce((x, y) => x + y, 0) * 3.6 + 3 * 86.4, fill = r.tankSummary[0].inflowPerFillHrM3 * 16; assert(Math.abs(fill - day) < 1e-3, `${fill} m3 filled, ${day} taken`);
};

tests['a tank without its least or greatest depth or its diameter is told; steady, hourly and EPANET file have the same water'] = () => {
  // given: least, greatest, first, diameter; wanted the same four
  [[[0.8, null, 8, 20], [0.8, 8, 8, 20], 'greatest depth'], [[null, 2, 0.5, 20], [0.32, 2, 0.5, 20], 'least depth'], [[null, 5, 3.5, 12], [0.8, 5, 3.5, 12], 'least depth'], [[0.8, 5, 3.5, null], [0.8, 5, 3.5, 12], 'diameter'],
    [[null, null, 10, 20], [0.8, 10, 10, 20], 'greatest depth', 'least depth'], [[null, null, null, null], [0.8, 5, 3.5, 12], 'greatest depth', 'least depth', 'first depth', 'diameter'], [[6, null, null, 20], [6, 7, 6, 20], 'greatest depth', 'first depth']].forEach(([given, want, ...words]) => {
    const [minLevel, maxLevel, initialLevel, diameter] = given, t = {}; Object.entries({ minLevel, maxLevel, initialLevel, diameter }).forEach(([k, v]) => { if (v !== null) t[k] = v; });
    const raw = State.ensureNetworkArrays(single(t)), net = copy(raw), notes = Check.network(net), n = net.nodes[0], what = JSON.stringify(given);
    assert.deepStrictEqual([n.minLevel, n.maxLevel, n.initialLevel, n.diameter], want, what); assert.strictEqual(notes.length, 1, notes.map((x) => x.en).join('\n')); bothLanguages(notes);
    const en = notes[0].en, taken = want.filter((v, i) => given[i] === null); assert(words.length === taken.length && words.every((w) => en.includes(w)), `${what}: ${en}`);
    assert.deepStrictEqual(en.split('): ')[1].match(/[\d.]+(?= m)/g).map(Number).sort(), taken.sort(), `${what}: ${en}`);
    [net, raw].forEach((x) => { // also a network that did not come through the check
      const [first, least, full, dia] = inpTank(x); assert.deepStrictEqual([least, full, first, dia], want, `${what} in the EPANET file`);
      assert.strictEqual(Solver.solveNetwork(copy(x)).nodeResults.T.tankLevel, want[2]); assert(Math.abs(day(x).steps[0].res.nodeResults.T.tankLevel - want[2]) < 1e-9, `${what} through the hours`);
    });
  });
  // Several tanks: one line, with each value where they differ
  const two = single({ minLevel: 0.8, maxLevel: 5, diameter: 12 }); two.nodes.push(Object.assign({}, two.nodes[0], { id: 'T2', label: 'T-2', x: 200, maxLevel: 2 })); two.links.push(Object.assign({}, two.links[0], { id: 'P2', label: 'P-2', from: 'T2' }));
  const both = Check.network(State.ensureNetworkArrays(two)); assert.strictEqual(both.length, 1); assert(both[0].en.includes('T-1: 3.5 m, T-2: 1.4 m'), both[0].en); bothLanguages(both);
  // Whatever a file says: least, first and greatest stand in order
  const values = [undefined, null, '', 'abc', -1, 0, 0.1, 0.5, 0.8, 3, 5, 8, 49, 1e9]; let k = 0;
  values.forEach((minLevel) => values.forEach((maxLevel) => values.forEach((initialLevel) => {
    const net = State.ensureNetworkArrays(single({ minLevel, maxLevel, initialLevel, diameter: 10 })); Check.network(net); const n = net.nodes[0], d = Solver.tankDepths(n), all = [n.minLevel, n.initialLevel, n.maxLevel];
    assert(all.every(Number.isFinite) && n.minLevel >= 0 && n.minLevel < n.maxLevel && n.minLevel <= n.initialLevel && n.initialLevel <= n.maxLevel && n.maxLevel <= 50, JSON.stringify([minLevel, maxLevel, initialLevel, all]));
    assert.deepStrictEqual([d.least, d.first, d.full], all); k++;
  })));
  assert.strictEqual(k, 14 ** 3);
};

tests['fire water or extra demand on a tank is told and stays in the list; the simulation does not pass until it is put right'] = () => {
  const Sim = src('engine/water/simulate.js'), lim = { minP: 1, maxP: 90 };
  Town.water({ w: 8, h: 6, pop: 9000, seed: 5 }); const good = copy(State.projectFile()), tank = good.nodes.find((n) => n.type === 'tank'), a = good.nodes.find((n) => n.type === 'junction');
  ['extraLoads', 'fireNodes'].forEach((k) => {
    const f = copy(good); f.waterliteProject[k] = [{ nodeId: tank.id, label: tank.label, lps: 15 }, { nodeId: a.id, label: a.label, lps: 2 }];
    assert(State.openProjectFile(f, 'x')); assert.strictEqual(S.importNotes.length, 1); assert(S.importNotes[0].en.includes(tank.label) && /no junction/.test(S.importNotes[0].en), S.importNotes[0].en); bothLanguages(S.importNotes); assert.deepStrictEqual(S.sim[k].map((x) => x.nodeId), [tank.id, a.id]);
    // Saved and opened again it is still there and still told
    const again = copy(State.projectFile()); assert(State.openProjectFile(again, 'x')); assert.strictEqual(S.importNotes.length, 1); assert.deepStrictEqual(S.sim[k].map((x) => x.nodeId), [tank.id, a.id]);
  });
  // On the screen: the junction is deleted, or a file of before holds such a load
  assert(State.openProjectFile(copy(good), 'x'));
  ['eps', 'ssa'].forEach((mode) => {
    const run = (o) => Sim.runSimulation(S.network, Object.assign({}, S.sim, { mode, epsHours: 24, peakFactor: 2.5 }, o)), says = (o) => { const v = Sim.verdict(run(o), lim); v.reasons.length && bothLanguages(v.reasons); return [v.pass, v.reasons.map((x) => x.en).join(' ')]; };
    assert.strictEqual(says({})[0], true); assert.strictEqual(says({ fireNodes: [{ nodeId: a.id, label: a.label, lps: 1 }] })[0], true);
    [['fireNodes', { nodeId: 'gone', label: 'J-old', lps: 15 }], ['extraLoads', { nodeId: tank.id, label: tank.label, lps: 15 }]].forEach(([k, x]) => { const [pass, why] = says({ [k]: [x] }); assert(!pass && why.includes(x.label) && why.includes('15 L/s'), `${mode} ${k}: ${pass} ${why}`); });
  });
  // The hour of a fire that is not there is held to the least pressure of every other hour
  const r = Sim.runSimulation(S.network, Object.assign({}, S.sim, { mode: 'eps', epsHours: 24, fireNodes: [{ nodeId: 'gone', lps: 15 }] })); assert(r.steps.every((s) => !s.fire));
  assert(/data-loadlost/.test(fs.readFileSync(path.join(ROOT, 'src/water/ui/tabs/tabs_5_8.js'), 'utf8')), 'the list on the screen marks it');
};

tests['extra demands and fire water of a project: a flow that cannot be, or no such junction, is told'] = () => {
  Town.water({ w: 10, h: 8, pop: 15000, seed: 2, noDesign: true }); const good = copy(State.projectFile()), [a, b] = good.nodes.filter((n) => n.type === 'junction'), own = good.waterliteProject;
  own.extraLoads = [{ nodeId: a.id, label: a.label, lps: 5 }]; own.fireNodes = [{ nodeId: b.id, label: b.label, lps: '15' }];
  assert(State.openProjectFile(copy(good), 'x')); assert.deepStrictEqual([S.importNotes, S.sim.extraLoads, S.sim.fireNodes], [[], [{ nodeId: a.id, label: a.label, lps: 5 }], [{ nodeId: b.id, label: b.label, lps: 15 }]]);
  const open = (k, list) => { const f = copy(good); f.waterliteProject[k] = list; assert(State.openProjectFile(f, 'x')); return S.importNotes.map((n) => n.en).join('\n'); };
  ['extraLoads', 'fireNodes'].forEach((k) => {
    [1e9, 'abc', -5, null].forEach((lps) => { const en = open(k, [{ nodeId: a.id, label: a.label, lps }, { nodeId: b.id, label: b.label, lps: 7 }]); assert(S.importNotes.length === 1 && en.includes(a.label), `${k} ${lps}: ${en}`); bothLanguages(S.importNotes); assert.deepStrictEqual(S.sim[k].map((x) => x.lps), [7]); });
    const gone = open(k, [{ nodeId: 'old', label: 'J-old', lps: 15 }]); assert(S.importNotes.length === 1 && /J-old/.test(gone), gone); bothLanguages(S.importNotes); assert.deepStrictEqual(S.sim[k], [{ nodeId: 'old', label: 'J-old', lps: 15 }]);
    open(k, 'none'); assert.strictEqual(S.importNotes.length, 1); open(k, [null, 7]); assert.strictEqual(S.importNotes.length, 1);
  });
};

tests['persons per connection are counted as they are entered, also 1 or 2'] = () => {
  const Zoning = src('engine/water/zoning.js'); Town.water({ w: 8, h: 6, pop: 9000, seed: 5 });
  [1, 2, 3, 6].forEach((personsPerConn) => {
    const z = Zoning.runWaterZoning(copy(S.network), Object.assign({}, S.waterCriteria, { personsPerConn, totalPop: 9000, totalDemandMld: 1.6, cityPop: 9000 })), all = z.zones.reduce((n, x) => n + x.hsc, 0);
    assert(z.ok && Math.abs(all - 9000 / personsPerConn) <= z.zones.length + 9000 / personsPerConn * 0.01, `${personsPerConn} persons per connection: ${all} connections for 9,000 people`);
  });
  assert.strictEqual(Check.settings({ ohtCapacityRoundKl: 50 }, { ohtCapacityRoundKl: 10 }, {}).length, 1, 'a rounding below the 25 KL of the calculation is told');
};

tests['tube wells and rising mains: a discharge, level, length or size that cannot be is told by name'] = () => {
  Town.water({ w: 8, h: 6, pop: 9000, seed: 5 }); const good = copy(State.projectFile()); assert(good.tubewells.length && good.risingMains.length);
  assert(State.openProjectFile(copy(good), 'x')); assert.deepStrictEqual(S.importNotes, []);
  [['tubewells', 'dischargeLpm', -1500, 1500], ['tubewells', 'dischargeLpm', 'abc', 1500], ['tubewells', 'dischargeLpm', 50, 1500], ['tubewells', 'gl', 9999, undefined], ['risingMains', 'diameterMm', -200, 200], ['risingMains', 'lengthM', 1e9, null]].forEach(([list, k, v, want]) => {
    const f = copy(good); f[list][0][k] = v; assert(State.openProjectFile(f, 'x')); const what = `${list} ${k} ${v}`, x = S.network[list][0];
    assert.strictEqual(S.importNotes.length, 1, what); assert(S.importNotes[0].en.includes(x.label) && S.importNotes[0].en.includes(`"${v}"`), S.importNotes[0].en); bothLanguages(S.importNotes);
    if (want === null) assert(Math.abs(x[k] - good[list][0][k]) < 12, `${what}: ${x[k]}, drawn ${good[list][0][k]}`); else assert.strictEqual(x[k], want, what);
  });
  const f = copy(good); Object.assign(f.risingMains[0], { lengthM: 'x', points: [null, 7] }); assert(State.openProjectFile(f, 'x')); assert.strictEqual(S.network.risingMains[0].lengthM, 200);
};

tests['a least value above the greatest is told; the least pressure asked for is never lowered'] = () => {
  const own = State.defaultWaterCriteria ? State.defaultWaterCriteria() : (State.resetCriteria(), copy(S.waterCriteria));
  const look = (g) => { const f = Object.assign({}, own, g); return [Check.settings(own, g, f), f]; };
  const [p, cr] = look({ minPressureM: 30, maxPressureM: 20 }); assert.strictEqual(p.length, 1); bothLanguages(p); assert.deepStrictEqual([cr.minPressureM, cr.maxPressureM], [30, 41]);
  const [q, half] = look({ minPressureM: 30 }); assert.strictEqual(q.length, 1, 'the greatest is the app\u2019s own'); assert.strictEqual(half.maxPressureM, 41);
  const [d, pipes] = look({ minPipeMm: 450, maxPipeMm: 160 }); assert.strictEqual(d.length, 1); bothLanguages(d); assert.deepStrictEqual([pipes.minPipeMm, pipes.maxPipeMm], [own.minPipeMm, own.maxPipeMm]);
  assert.deepStrictEqual([look({ minPressureM: 20, maxPressureM: 20 })[0], look({ minPipeMm: 160, maxPipeMm: 160 })[0]], [[], []]);
};

tests['the efficiency of a pump is 0.76 or 76, and both give the same power'] = () => {
  const kw = (efficiency) => { const net = line(); Object.assign(link(net, 'P2'), { type: 'pump', designHead: 20, designFlow: 5, efficiency }); return solves(State.ensureNetworkArrays(net)).linkResults.P2.powerKw; };
  assert(kw(0.76) > 0 && Math.abs(kw(76) - kw(0.76)) < 1e-9, `${kw(76)} and ${kw(0.76)}`); assert(kw(50) > kw(76));
};

tests['an EPANET file: what its reader takes is looked at as well'] = () => {
  const inp = Epanet.exportToEPANET(State.ensureNetworkArrays(line()), null), good = Epanet.parseEPANET(inp, 'a.inp');
  assert(good.ok); const before = JSON.stringify(State.ensureNetworkArrays(good.network)); State.checkedNetwork(good.network, { fresh: true });
  assert.deepStrictEqual(S.importNotes.map((n) => n.en), []); assert.strictEqual(JSON.stringify(good.network), before);
  const spoiled = inp.replace(/^(P-?3\s+\S+\s+\S+\s+\S+\s+)\S+/m, '$199999 '); assert(spoiled !== inp, 'the pipe line was not found');
  const bad = Epanet.parseEPANET(spoiled, 'b.inp'); State.checkedNetwork(bad.network, { fresh: true });
  assert(S.importNotes.some((n) => /99999/.test(n.en)), JSON.stringify(S.importNotes));
};

tests['every way in goes through the check, and its notes are shown'] = () => {
  const main = fs.readFileSync(path.join(ROOT, 'src/water/ui/main.js'), 'utf8'), body = (name) => { const at = main.indexOf(name); assert(at > 0, name); return main.slice(at, at + 1600); };
  assert(/checkedNetwork\(net/.test(body('function takeNetwork('))); assert(/checkedNetwork\(net/.test(body('reviseNetwork: (net')));
  ['function openJson(', 'function showKept(', 'loadExternalNetwork: (extNet)', 'reviseNetwork: (net', 'got.apply();', "takeNetwork(res.network"].forEach((n) => assert(/showImportNotes\(/.test(body(n)), `${n} does not show the notes`));
  ['parsed.sources.forEach', 'importSpotLevelsCSV(st.network'].forEach((n) => { const at = main.indexOf(n); assert(/showImportNotes\(/.test(main.slice(at, at + 5200)), n); });
  assert(/src\/water\/io\/import_check\.js/.test(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')));
};

tests['16,000 junctions are looked at well within a second'] = () => {
  const n = 16000, w = 130, net = State.ensureNetworkArrays({ nodes: Array.from({ length: n }, (_, i) => ({ id: `J${i}`, label: `J-${i}`, type: 'junction', x: (i % w) * 50, y: Math.floor(i / w) * 50, elevation: 80 + (i % 7), demand: 0.2 })), links: [] });
  for (let i = 0; i < n; i++) { if (i % w) net.links.push({ id: `A${i}`, type: 'pipe', from: `J${i - 1}`, to: `J${i}`, length: 50, diameter: 110, material: 'HDPE', roughness: 140, status: 'open' }); if (i >= w) net.links.push({ id: `B${i}`, type: 'pipe', from: `J${i - w}`, to: `J${i}`, length: 50, diameter: 110, material: 'HDPE', roughness: 140, status: 'open' }); }
  const worst = copy(net); worst.nodes.forEach((x, i) => { if (i % 3) x.elevation = 'abc'; if (i % 5 === 0) x.x = null; }); worst.links.forEach((l, i) => { if (i % 2) l.length = -1; });
  [net, worst].forEach((x) => { const time = cpuTime(); Check.network(x, { fresh: true }); const ms = time(); assert(ms < 1500, `${ms} ms`); });
};

const [part, of] = (process.env.WL_PART || '0/1').split('/').map(Number);
(async () => {
  let failed = 0;
  for (const [name, run] of Object.entries(tests).filter((_, i) => i % of === part)) {
    try { await run(); console.log(`  [PASS] ${name}`); } catch (e) { failed++; console.log(`  [FAIL] ${name}\n     ${String(e.stack).split('\n').slice(0, 5).join('\n     ').slice(0, 900)}`); }
  }
  process.exit(failed ? 1 : 0);
})();
