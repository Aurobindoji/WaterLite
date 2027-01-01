/* Tooltips on every button, roads with two edges, a pipe cut where it is clicked, the full DPR and its rate list. */
// The copy of the code under test: WL_APP = water (default) or sewer. tests/run_all.js runs both.
const APP = process.env.WL_APP === 'sewer' ? 'sewer' : 'water', WATER = APP === 'water', PAGE = APP === 'sewer' ? 'sewer.html' : 'index.html';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '..'), at = (p) => path.join(ROOT, p);
const State = require(`../src/${APP}/core/state.js`), Samples = require(`../src/${APP}/core/samples.js`), Spatial = require(`../src/${APP}/core/spatial.js`), Layout = require(`../src/${APP}/engine/common/layout.js`);
const Full = WATER ? require('../src/water/engine/water/dpr_full.js') : null, RateList = WATER ? require('../src/water/engine/water/rate_list.js') : null, Tips = require(`../src/${APP}/ui/tips.js`);
const PY = process.env.PYTHON || 'python';
const python = (args) => cp.spawnSync(PY, args, { cwd: ROOT, encoding: 'utf8', env: Object.assign({}, process.env, { PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' }), maxBuffer: 1 << 26 });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-dpr-'));
let project = null;
const madeProject = () => project || (project = require('../scripts/sample-dpr-job.js').sampleJob());
const write = (job, name, ...more) => {
  const inp = path.join(tmp, `${name}.json`), out = path.join(tmp, `${name}.xlsx`);
  fs.writeFileSync(inp, JSON.stringify(job));
  const r = python(['-m', 'universal_extractor.cli', 'dpr', inp, out, ...more]);
  const last = JSON.parse(r.stdout.trim().split('\n').pop());
  assert(last.ok, last.error || r.stderr);
  return { out, info: last };
};
const cells = (file, code) => {
  const r = python(['-c', `import openpyxl,json,sys\nwb=openpyxl.load_workbook(sys.argv[1])\n${code}`, file]);
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};
const tests = {
  'every button says what it does'() {
    const files = [PAGE, `src/${APP}/ui/modals.js`, `src/${APP}/ui/drawer_tables.js`, `src/${APP}/ui/canvas/canvas_engine.js`, `src/${APP}/ui/utils.js`]
      .concat(['tabs', 'modals'].flatMap((d) => fs.readdirSync(at(`src/${APP}/ui/${d}`)).filter((f) => f.endsWith('.js')).map((f) => `src/${APP}/ui/${d}/${f}`)));
    const bare = [];
    let seen = 0;
    files.forEach((f) => (fs.readFileSync(at(f), 'utf8').match(/<button\b(?:\$\{(?:[^{}]|\{[^{}]*\})*\}|=>|[^>$]|\$)*>/g) || []).forEach((tag) => {
      seen++;
      if (/\btitle="/.test(tag)) return;
      const dyn = /data-settool="\$/.test(tag);
      if (!dyn && !Tips.tipFor((a) => { const m = tag.match(new RegExp(`\\b${a}(?:="([^"]*)")?(?=[\\s>])`)); return m ? m[1] || '' : null; })) bare.push(`${f}: ${tag.slice(0, 120)}`);
    }));
    assert(seen > 150, `${seen} buttons`);
    assert.deepStrictEqual(bare, []);
    const tools = [...fs.readFileSync(at(`src/${APP}/ui/tabs/tabs_1_4.js`), 'utf8').matchAll(/tBtn\('(\w+)'/g)].map((m) => m[1]);
    assert(tools.length > 14); tools.forEach((t) => assert(Tips.TIPS[`data-settool=${t}`], t));
    Object.entries(Tips.TIPS).forEach(([k, v]) => assert(v.length === 2 && /[\u0900-\u097f]/.test(v[0]) && !/[\u0900-\u097f]/.test(v[1]), k));
  },
  'every part of the app that is asked for exists'() {
    const all = [], walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.js$/.test(e.name) && all.push(fs.readFileSync(path.join(d, e.name), 'utf8'))));
    walk(path.join(__dirname, '..', 'src', APP));
    const text = all.join('\n'), names = (re) => new Set([...text.matchAll(re)].map((m) => m[1]));
    const made = names(/\bWL\.(\w+)\s*=(?!=)/g);
    assert.deepStrictEqual([...names(/\bWL\.([A-Z]\w+)/g)].filter((n) => !made.has(n)), []);
  },
  'no part of a screen calls what only another part of it has'() {
    const dir = path.join(__dirname, '..', 'src', APP, 'ui'), files = [], walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.js$/.test(e.name) && files.push(path.join(d, e.name))));
    walk(dir);
    const strays = (text) => {
      const parts = text.split(/\n(?=  (?:async )?function \w+\()/), known = new Set([...text.matchAll(/\n {0,2}(?:async )?(?:function|const|let|var) (\w+)/g)].map((m) => m[1])), out = [];
      const helpers = parts.map((t) => new Set([...t.matchAll(/\n {4}(?:const|let) (\w+) = (?:async )?(?:\([^\n]*?\)|\w+) =>/g)].map((m) => m[1])));
      parts.forEach((t, i) => helpers.forEach((names, k) => k !== i && names.forEach((n) => {
        if (!known.has(n) && !new RegExp(`(?:const|let|var|function) ${n}\\b|[({,]\\s*${n}\\s*(?:[,)}=]|=>)`).test(t) && new RegExp(`(?<![.\\w'"$])${n}\\(`).test(t)) out.push(`${(/function (\w+)/.exec(t) || [])[1]} calls ${n}`);
      })));
      return [...new Set(out)];
    };
    assert.deepStrictEqual(strays("x\n  function a() {\n    const help = (q) => q;\n    help(1);\n  }\n  function b() {\n    help(2);\n  }"), ['b calls help'], 'the check itself works');
    files.forEach((f) => assert.deepStrictEqual(strays(fs.readFileSync(f, 'utf8').replace(/\r/g, '')), [], path.basename(f)));
  },
  'a road has two edges beside its line'() {
    const p = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }], a = Spatial.offsetPolyline(p, 5), b = Spatial.offsetPolyline(p, -5);
    assert(a.length === 3 && b.length === 3);
    const near = (q, x, y) => Math.hypot(q.x - x, q.y - y) < 1e-6;
    assert(near(a[1], 95, 5) && near(b[1], 105, -5) && near(a[0], 0, 5) && near(b[2], 105, 80), JSON.stringify([a, b]));
    Spatial.offsetPolyline([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0.1 }], 3).forEach((q) => assert(Number.isFinite(q.x) && Math.hypot(q.x - 5, q.y) < 20, 'no spike at a sharp turn'));
    assert.strictEqual(Spatial.offsetPolyline([{ x: 1, y: 1 }, { x: 1, y: 1 }], 3).length, 1);
  },
  'a pipe is cut where it is clicked'() {
    const net = Samples.getSample('water_gravity'), node = (id) => net.nodes.find((n) => n.id === id);
    const l = net.links.find((x) => x.type === 'pipe' && node(x.from).type === 'junction' && node(x.to).type === 'junction'), len = l.length;
    l.vertices = [];
    const a = node(l.from), b = node(l.to), n = Layout.splitPipe(net, l.id, { x: a.x + (b.x - a.x) * 0.25, y: a.y + (b.y - a.y) * 0.25 });
    const parts = net.links.filter((x) => x.id.startsWith(`${l.id}_`));
    assert(Math.abs(parts[0].length - len * 0.25) < 0.02 && Math.abs(parts[0].length + parts[1].length - len) < 0.011, parts.map((x) => x.length).join());
    assert(Math.abs(n.elevation - (a.elevation * 0.75 + b.elevation * 0.25)) < 0.011);
  },
  'a new tank holds its capacity between its lowest and full level'() {
    madeProject();
    const Z = WATER ? require('../src/water/engine/water/zoning.js') : null, net = State.store.network, tanks = net.nodes.filter((n) => n.isSuggested);
    assert(tanks.length);
    tanks.forEach((t) => { const kl = Math.PI / 4 * t.diameter ** 2 * (t.maxLevel - t.minLevel); assert(Math.abs(kl - t.ohtCapKl) < t.ohtCapKl * 0.002, `${t.label}: ${kl} of ${t.ohtCapKl}`); });
    const t = { type: 'tank' }; Z.setTankCapacity(t, 650); assert(Math.abs(Math.PI / 4 * t.diameter ** 2 * (t.maxLevel - t.minLevel) - 650) < 1);
  },
  'app, quick estimate and full DPR have one pump head, one CWR and one count of the electricity'() {
    project = null;
    const need = (f) => require(`../src/water/engine/${f}`), Z = need('water/zoning.js'), Pop = need('common/population.js'), Dpr = need('water/dpr_water.js'), Sim = need('water/simulate.js'), st = State.store, net = { nodes: [], links: [] };
    for (let i = 0; i < 16; i++) for (let j = 0; j < 12; j++) {
      const id = `n${i}_${j}`, pipe = (from) => net.links.push({ id: `${from}-${id}`, type: 'pipe', from, to: id, length: 90, diameter: 110, material: 'HDPE', roughness: 145, status: 'open' });
      net.nodes.push({ id, label: id, type: 'junction', x: i * 90, y: j * 90, elevation: Number((100 + 1.5 * Math.sin(i / 4) + Math.cos(j / 3)).toFixed(2)), demand: 0 });
      if (i) pipe(`n${i - 1}_${j}`); if (j) pipe(`n${i}_${j - 1}`);
    }
    st.module = 'water'; st.projectName = 'Mock Town'; st.network = State.ensureNetworkArrays(net); State.resetPopulation('sample'); State.resetCriteria();
    Object.assign(st.population, { directUltPop: 70000, cityUltPop: 70000, lastForecast: null }); st.waterCriteria.maxOzPop = 50000;
    const cr = st.waterCriteria, pf = Pop.forecastForState(st);
    Pop.applyNodalDemands(net, Pop.loadsFor(net, st.population, pf).make());
    State.setZoning(Z.runWaterZoning(net, Object.assign({}, cr, { totalPop: pf.designPopUlt, totalDemandMld: pf.ultMld, cityPop: 70000, basis: { lpcd: pf.lpcd, floatingPct: pf.floatingPct, lossPct: pf.lossPct, mld: pf.ultMld, midPop: pf.designPopInter } })));
    Z.applyZoningToNetwork(net, st.zoning, true); Z.placeTubewellsAndRisingMains(net, st.zoning, {});
    const D = need('water/design.js').runWaterDesign(net, cr, pf); State.setDesign(D);
    const zones = st.zoning.zones, tankOf = (m) => net.nodes.find((n) => n.type === 'tank' && n.zone === m.zoneId), wellOf = (m) => net.tubewells.find((t) => t.id === m.twId);
    // Of the two zones, both with more than 3 new wells for the last year, one has more than 3 in 15 years
    const with3 = zones.find((z) => z.cwrKl > 0), c = zones.indexOf(with3);
    assert(zones.length === 2 && zones.every((z) => z.newWorkingTw > 3 && (z.wells15 > 3) === (z === with3)) && with3.cwrKl === Math.ceil(with3.ohtKl * 0.25 / 25) * 25, JSON.stringify(zones.map((z) => [z.newWorkingTw, z.wells15, z.cwrKl])));
    const pump = JSON.parse(fs.readFileSync(at('water_dpr/rules/dpr_water.json'), 'utf8')).pump.value;
    assert.deepStrictEqual(Z.WELL, { waterBelowGl: pump.water_below_gl_m + pump.seasonal_m + pump.depression_m, terminal: pump.terminal_m }, 'the figures of the full DPR');
    // The head of every main by hand: water 24.5 m down, up to the full tank or only to the CWR, 1 m at the outlet, friction + 10 %
    const hand = (m, t = tankOf(m)) => 24.5 + t.elevation - t.stagingM - wellOf(m).gl + (t.cwrKl ? 0 : t.stagingM + t.maxLevel) + 1 + 1.1 * 10.67 * m.lengthM * (0.025 / 140) ** 1.852 / (m.diameterMm / 1000) ** 4.87;
    net.risingMains.forEach((m) => assert(Math.abs(m.tdhM - hand(m)) < 0.1, `${m.id}: ${m.tdhM} for ${hand(m)}`));
    const high = JSON.parse(JSON.stringify(net)), up = (n, m) => n.nodes.find((t) => t.type === 'tank' && t.zone === m.zoneId).stagingM;
    need('water/design.js').runWaterDesign(high, Object.assign({}, cr, { minPressureM: cr.minPressureM + 3, maxPressureM: cr.maxPressureM + 3 }), pf);
    assert(high.risingMains.some((m) => up(high, m) > up(net, m) + 1)); // the design raised the tanks, so the pumps lift more
    high.risingMains.forEach((m, i) => assert(Math.abs(m.tdhM - net.risingMains[i].tdhM - (tankOf(m).cwrKl ? 0 : up(high, m) - up(net, m))) < 0.11, `${m.id}: ${m.tdhM}`));
    const low = JSON.parse(JSON.stringify(net)); low.nodes.filter((n) => n.type === 'tank').forEach((t) => { t.elevation -= 3; t.stagingM -= 3; });
    const less = Z.currentRisingMains(low); less.forEach((m, i) => assert(Math.abs(net.risingMains[i].tdhM - m.tdhM - (tankOf(m).cwrKl ? 0 : 3)) < 0.11 && low.risingMains[i].tdhM === net.risingMains[i].tdhM));
    // The simulation judges the peak with the tanks at their lowest level, as the design does
    const sim = (n) => Sim.runSimulation(n, { mode: 'eps', epsHours: 24, pattern: st.sim.pattern, fillHours: cr.ohtFillHours, peakFactor: cr.peakFactor }), good = sim(net), limits = { minP: cr.minPressureM, maxP: cr.maxPressureM };
    assert(D.allPass && Math.abs(good.loadCases[1].minP - D.results.summary.minPressure) < 0.02 && Sim.verdict(good, limits).pass, JSON.stringify([good.loadCases[1].minP, Sim.verdict(good, limits)]));
    const bad = Sim.verdict(sim(low), limits); assert(!bad.pass && /टंकी सबसे निचले स्तर पर/.test(bad.reasons[0].hi) && /lowest level/.test(bad.reasons[0].en), JSON.stringify(bad));
    // The full DPR
    const job = Full.build(st, 'current'), made = write(job, 'one-head').out;
    const got = cells(made, `import water_dpr.adapt as a
job=json.load(open(sys.argv[1][:-5]+'.json',encoding='utf8'))
heads={r[1]:(r[2],r[6],r[9],r[10]) for r in wb['T15 Rising Main'].iter_rows(values_only=True) if isinstance(r[0],int) and isinstance(r[10],(int,float))}
t14={n[7:]:[wb[n]['F%d'%i].value for i in range(46,53)]+[wb[n]['F39'].value] for n in wb.sheetnames if n.startswith('T14-')}
t20=[[c for c in r if isinstance(c,str) and ' to ' in c] for r in wb['T20 Static Head'].iter_rows(values_only=True) if r[0]=='S.NO']
print(json.dumps({'heads':heads,'t14':t14,'t20':t20,'cwr':[z['cwr_kl'] for z in a.info(job)[0]['zones']]}))`);
    assert.deepStrictEqual(got.cwr.map((v) => v || 0), zones.map((z) => z.cwrKl)); assert(/,25\),0\)$/.test(got.t14[with3.zoneId][7]), got.t14[with3.zoneId][7]);
    assert(Object.keys(got.heads).length === net.risingMains.length && got.t20[c].filter((x) => /to CWR$/.test(x)).length === with3.totalTw && got.t20[c].some((x) => x === 'CWR to OHT') && got.t20[1 - c].every((x) => /to OHT$/.test(x)), JSON.stringify(got.t20));
    zones.forEach((z) => {
      const of = Object.values(got.heads).filter((h) => h[0] === z.zoneId), top = Math.max(...of.map((h) => h[3])), f = got.t14[z.zoneId], sum = f[0] + f[1] + f[2] + (z.cwrKl ? 0 : f[3] + f[4]) + f[5] + f[6];
      of.forEach((h) => assert(Math.abs(h[1] + h[2] - h[3]) < 0.06, `static and friction give the head: ${h}`));
      assert(sum >= top - 0.06 && sum < top + 0.6, `${z.zoneId}: T14 ${sum}, T15 up to ${top}`);
    });
    // Electricity in the quick estimate: 16 hours a day of the wells of 15 years, and the two pumps of the CWR
    const d = Dpr.computeWaterDpr(net, pf, st.zoning, st.sor, 'x'), hp = (kw) => Math.ceil(kw * (kw <= 7.5 ? 1.3 : kw <= 15 ? 1.2 : 1.15) / 0.746 / 5) * 5 * 0.746, mean = (z) => { const o = net.risingMains.filter((m) => m.zoneId === z.zoneId); return o.reduce((s, m) => s + m.pumpKw, 0) / o.length; };
    const t0 = tankOf(with3), lift = 9.81 * with3.pumpMld15 * 1000 / 57.6 / 2 * (t0.stagingM + t0.maxLevel + 8.5) / 720;
    const kwh = (zones.reduce((s, z) => s + z.wells15 * (hp(mean(z)) + 2), 0) + 2 * hp(lift) + 5) * 5840;
    assert(Math.abs(d.om.power.kwh - kwh) < 2 && Math.abs(d.om.om5YrPowerLakhs - 5 * d.om.power.yearL) < 0.01, `${d.om.power.kwh} for ${kwh}`);
    assert(Math.abs(d.om.om5YrTotalLakhs - d.om.om5YrSubLakhs * 1.19 - d.om.om5YrPowerLakhs) < 0.03 && d.totalCwrKl === with3.cwrKl);
    // A plan of an older version, which took the wells of the last year, is counted again when its project is opened
    const old = JSON.parse(JSON.stringify(st.zoning)); old.zones.forEach((z) => { delete z.wells15; delete z.pumpMld15; z.cwrKl = 425; }); delete old.basis.midPop;
    const onet = JSON.parse(JSON.stringify(net)); onet.nodes.forEach((n) => delete n.cwrKl); onet.risingMains.forEach((m) => { m.tdhM = 37; });
    Z.renewMachinery(onet, old, pf);
    assert.deepStrictEqual(old.zones.map((z) => [z.wells15, z.cwrKl]), zones.map((z) => [z.wells15, z.cwrKl])); assert.deepStrictEqual(onet.risingMains, net.risingMains);
    project = null;
  },
  'a built tank that is too small gets a second one beside it, at the same water level'() {
    const job = require('../scripts/sample-dpr-job.js').sampleJob({ builtKl: 650 }), st = State.store, z = st.zoning.zones.find((q) => q.isExistingEsr);
    assert(z.extraOhtKl > 0 && z.existingOhtKl + z.extraOhtKl >= z.requiredOhtKl, JSON.stringify([z.existingOhtKl, z.extraOhtKl, z.requiredOhtKl]));
    const two = st.network.nodes.filter((n) => n.type === 'tank' && n.zone === z.zoneId), old = two.find((n) => n.isExisting), add = two.find((n) => n.isSuggested);
    assert(two.length === 2 && add.ohtCapKl === z.extraOhtKl && Math.abs(add.elevation - old.elevation) < 0.06, JSON.stringify(two));
    const d = st.design.results.linkResults, given = (t) => st.network.links.filter((l) => l.from === t.id || l.to === t.id).reduce((s, l) => s + (l.from === t.id ? 1 : -1) * d[l.id].flowLps, 0);
    assert(given(old) > 0 && given(add) > 0, `both give water: ${given(old)}, ${given(add)}`);
    // Side by side they stay within a few centimetres of each other in the simulation; the level rises and falls with the day and does not swing every hour
    // (in the two hours of 2.5 times the average the longer pipe of one takes up to 15 cm more; they meet again in the hour after)
    [[State.earlierDrawOffPattern(), 0.1], [State.defaultDrawOffPattern(), 0.15]].forEach(([pattern, apart]) => {
      const sim = require('../src/water/engine/water/simulate.js').runSimulation(st.network, { mode: 'eps', epsHours: 48, pattern, fillHours: '5-12, 13-22' });
      const lv = sim.steps.map((s) => [old, add].map((t) => s.tanks.find((x) => x.id === t.id).level));
      assert(lv.every(([a, b]) => Math.abs(a - b) < apart) && lv.filter(([a, b]) => Math.abs(a - b) >= 0.1).length <= 4, JSON.stringify(lv));
      const turns = lv.map((x, i) => (i > 1 ? Math.sign(x[0] - lv[i - 1][0]) * Math.sign(lv[i - 1][0] - lv[i - 2][0]) < 0 : false)).filter(Boolean).length;
      assert(turns <= 16, `${turns} turns in 48 h`);
    });
    const dpr = require('../src/water/engine/water/dpr_water.js').computeWaterDpr(st.network, st.population.lastForecast, st.zoning, st.sor, 'x', 'current');
    assert.strictEqual(dpr.newOhtKl, st.zoning.zones.reduce((s, q) => s + (q.isExistingEsr ? q.extraOhtKl : q.ohtKl), 0));
    // The full DPR buys the tanks the map has: the second one here, none where the zoning asks for none
    const mine = job.zones.find((q) => q.name === z.zoneId); assert(mine.existingKl === 650 && mine.neededKl === 650 + z.extraOhtKl);
    const fine = JSON.parse(JSON.stringify(job)); fine.zones.find((q) => q.name === z.zoneId).neededKl = 650;
    const repairs = (j, name) => cells(write(j, name).out, `print(json.dumps([str(wb[n]['F33'].value) for n in wb.sheetnames if n.startswith('T14-01')]+[len(wb.sheetnames)]))`);
    const [f1, n1] = repairs(job, 'second'), [f0, n0] = repairs(fine, 'enough');
    assert(f1.includes(`F32>=${650 + z.extraOhtKl}`) && f0.includes('F32>=650') && n0 < n1, JSON.stringify([f1, n1, f0, n0]));
    const again = require('../src/water/engine/water/zoning.js').runWaterZoning(st.network, Object.assign({}, st.waterCriteria, { totalPop: st.zoning.totalPop }));
    assert.strictEqual(again.suggestedOhts.filter((o) => o.beside).length, 1);
    project = null;
  },
  'a new tank gets its capacity from the demand, and an unjoined one is found and joined'() {
    project = null; madeProject();
    const Z = WATER ? require('../src/water/engine/water/zoning.js') : null, st = State.store, net = JSON.parse(JSON.stringify(st.network));
    const gone = new Set(net.nodes.filter((n) => n.type !== 'junction').map((n) => n.id));
    net.nodes = net.nodes.filter((n) => !gone.has(n.id)); net.links = net.links.filter((l) => !gone.has(l.from) && !gone.has(l.to));
    const js = net.nodes, xs = js.map((n) => n.x), o = { totalPop: st.zoning.totalPop, fillHours: '5-12, 13-22', pattern24: st.sim.pattern, roundKl: 50, scale: 1 };
    const put = (id, x) => { const t = { id, type: 'tank', label: `Existing OHT-${id}`, x, y: js[0].y, stagingM: 18, elevation: 118, ohtCapKl: 500, isExisting: true }; net.nodes.push(t); return t; };
    const a = put('A', Math.min(...xs));
    assert.strictEqual(Z.sizeAutoTanks(net, null, o), 0); assert.strictEqual(a.ohtCapKl, 500, 'a built tank keeps its capacity');
    Z.setTankStatus(a, false); Z.sizeAutoTanks(net, null, o);
    const all = a.ohtCapKl, need = st.zoning.zones.reduce((s, z) => s + z.requiredOhtKl, 0);
    assert(a.label === 'Proposed OHT-A' && Math.abs(all - need) <= 50 * st.zoning.zones.length, `${all} of ${need}`);
    const b = put('B', Math.max(...xs)); Z.setTankStatus(b, false); Z.sizeAutoTanks(net, null, o);
    assert(b.ohtCapKl !== 500 && a.ohtCapKl < all && Math.abs(a.ohtCapKl + b.ohtCapKl - all) <= 100, `${a.ohtCapKl} + ${b.ohtCapKl} for ${all}`);
    assert(Math.abs(Math.PI / 4 * b.diameter ** 2 * (b.maxLevel - b.minLevel) - b.ohtCapKl) < 3);
    b.capAuto = false; Z.setTankCapacity(b, 700); Z.sizeAutoTanks(net, null, o); assert.strictEqual(b.ohtCapKl, 700, 'an entered capacity stays');
    assert(a.ohtCapKl === all - 700 && !a.capSpare, `the other takes the rest: ${a.ohtCapKl}`);
    Z.setTankCapacity(b, all + 100); Z.sizeAutoTanks(net, null, o); assert(a.ohtCapKl === 50 && a.capSpare, 'nothing left to hold');
    assert.deepStrictEqual(Z.looseTanks(net).map((t) => t.id), ['A', 'B']);
    const made = Z.joinTank(net, a); assert(made && Z.nearestJunction(net, a).node === made.node && made.link.length >= 5);
    assert.deepStrictEqual(Z.looseTanks(net).map((t) => t.id), ['B']);
    // With zones: the tank takes what its zone needs
    b.capAuto = true; const plan = st.zoning; Z.joinTank(net, b); Z.sizeAutoTanks(net, plan, o);
    const zb = plan.zones.find((z) => z.zoneId === plan.nodeZone[Z.nearestJunction(net, b).node.id]);
    assert(plan.nodeZone[Z.nearestJunction(net, a).node.id] === zb.zoneId ? b.ohtCapKl === Math.ceil(zb.requiredOhtKl / 2 / 50) * 50 : b.ohtCapKl === zb.requiredOhtKl, `${b.ohtCapKl} for ${zb.requiredOhtKl}`);
    project = null;
  },
  'a locked height stays, the design sizes the pipes for it and says which height it would take'() {
    const Design = require('../src/water/engine/water/design.js'), Z = require('../src/water/engine/water/zoning.js');
    const town = (stg, lps) => ({ settings: {}, risingMains: [], nodes: [
      { id: 'T', type: 'tank', label: 'T', elevation: 100 + stg, stagingM: stg, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, isExisting: false },
      { id: 'J', type: 'junction', label: 'J', elevation: 100, demand: lps }],
    links: [{ id: 'P', type: 'pipe', label: 'P', from: 'T', to: 'J', length: 1500, diameter: 110, roughness: 140, material: 'HDPE', status: 'open' }] });
    const run = (n, c) => Design.runWaterDesign(n, Object.assign(State.defaultWaterCriteria(), c), null), tank = (n) => n.nodes.find((x) => x.id === 'T');
    const free = town(23, 6); run(free); assert(tank(free).stagingM !== 23, 'without the lock the design sets the height');
    const high = town(23, 6); Z.setTankLock(tank(high), 'staging', true); const d = run(high);
    assert(tank(high).stagingM === 23 && tank(high).elevation === 123 && d.allPass && !d.stagingChanges.length && !d.builtTankLimits.length, JSON.stringify([tank(high), d.stagingChanges, d.builtTankLimits]));
    const low = town(12, 6); Z.setTankLock(tank(low), 'staging', true); const e = run(low), said = e.builtTankLimits[0];
    assert(tank(low).stagingM === 12 && !e.allPass && said.locked && said.low === 1 && said.needM > 12, JSON.stringify(e.builtTankLimits));
    const sized = JSON.stringify(low.links), at = (stg) => { const n = JSON.parse(JSON.stringify(low)); Object.assign(tank(n), { stagingM: stg, elevation: 100 + stg, initialLevel: 0.8 });
      n.nodes[1].demand *= State.defaultWaterCriteria().peakFactor; return require('../src/water/engine/water/hydraulics.js').solveNetwork(n).nodeResults.J.pressure; };
    assert(at(said.needM) >= 17 - 0.01 && at(said.needM - 0.5) < 17 && sized === JSON.stringify(low.links), `${said.needM}: ${at(said.needM)}, ${at(said.needM - 0.5)}`);
    // A second tank on the same pipes takes the water level of the locked one; freed, the height is the design's again
    const two = town(19, 6); two.nodes.push(Object.assign({}, tank(two), { id: 'U', label: 'U', elevation: 113, stagingM: 15, x: 9 })); two.links.push(Object.assign({}, two.links[0], { id: 'Q', label: 'Q', from: 'U', length: 40 }));
    Z.setTankLock(tank(two), 'staging', true); run(two); const u = two.nodes.find((n) => n.id === 'U');
    assert(tank(two).stagingM === 19 && Math.abs(u.elevation - 119) < 0.3, `${tank(two).elevation} ${u.elevation}`);
    Z.setTankLock(tank(low), 'staging', false); assert(!('lockStaging' in tank(low)) && run(low).allPass && tank(low).stagingM > 12);
  },
  'a locked tank outlives a new zoning, every other zone still gets its own, and unlocked it is a suggestion again'() {
    project = null; madeProject();
    const Z = require('../src/water/engine/water/zoning.js'), st = State.store, net = st.network, o = { totalPop: st.zoning.totalPop, fillHours: '5-12, 13-22', pattern24: st.sim.pattern, roundKl: 50, scale: 1 };
    const zone = (extra) => { const z = Z.runWaterZoning(net, Object.assign({}, st.waterCriteria, { totalPop: o.totalPop, siteByCost: false }, extra)); assert(z.ok); Z.applyZoningToNetwork(net, z, true); return z; };
    const t = net.nodes.find((n) => n.isSuggested), was = { id: t.id, label: t.label, x: t.x, y: t.y };
    assert(t.lockStaging === undefined && Z.unplacedTanks(net, st.zoning).length === 0);
    const stale = () => State.waterDesignState(); assert.strictEqual(stale(), 'current');
    ['staging', 'capacity'].forEach((k) => { Z.setTankLock(t, k, true); assert.strictEqual(stale(), 'current', `a lock on the ${k} changes no result`); });
    ['staging', 'capacity'].forEach((k) => { Z.setTankLock(t, k, false); assert.strictEqual(stale(), 'current'); }); assert(t.isSuggested && !('ownByLock' in t));
    Z.setTankLock(t, 'staging', true); t.stagingM = 14; t.elevation = t.groundGl + 14;
    assert(t.capAuto && !t.isSuggested, 'only the height is locked: the capacity follows from the demand'); const kl = t.ohtCapKl;
    Z.sizeAutoTanks(net, st.zoning, o); assert(Math.abs(t.ohtCapKl - kl) <= 50, `${kl} ${t.ohtCapKl}`);
    Z.setTankLock(t, 'capacity', true); Z.setTankCapacity(t, 730); assert(!Z.unplacedTanks(net, st.zoning).length, 'the plan it came from does not ask for it again');
    [{}, { maxOzPop: 9000 }, { zoningMode: 'fixed', targetZones: 7 }].forEach((how) => {
      const z = zone(how), tanks = net.nodes.filter((n) => n.type !== 'junction'); Z.sizeAutoTanks(net, z, o);
      const me = tanks.find((n) => n.id === was.id);
      assert(me === t && me.x === was.x && me.y === was.y && me.label === was.label && me.stagingM === 14 && me.ohtCapKl === 730, JSON.stringify([how, me]));
      assert(new Set(net.nodes.map((n) => n.id)).size === net.nodes.length && new Set(tanks.map((n) => n.label)).size === tanks.length, 'no name or id twice');
      const without = z.zones.filter((q) => !tanks.some((n) => n.zone === q.zoneId)).map((q) => q.zoneId);
      assert(!without.length && !Z.unplacedTanks(net, z).length, `${JSON.stringify(how)}: no tank in ${without}`);
    });
    const undo = JSON.parse(JSON.stringify(net)).nodes.find((n) => n.id === was.id); assert(undo.lockStaging && undo.lockCapacity, 'the locks are saved with the network');
    Z.setTankLock(t, 'staging', false); assert(!t.isSuggested && t.lockCapacity, 'one lock left: still the user\'s own');
    Z.setTankLock(t, 'capacity', false); assert(t.isSuggested && t.isExisting === undefined && t.capAuto && !Object.keys(t).some((k) => /^lock/.test(k)), JSON.stringify(t));
    zone({}); assert(!net.nodes.includes(t), 'the next zoning may move it');
    // A built tank needs no lock, and loses any it had
    const b = { id: 'B', type: 'tank', label: 'Proposed OHT-B', lockStaging: true, lockCapacity: true }; Z.setTankStatus(b, true); assert(!('lockStaging' in b) && !('lockCapacity' in b));
    project = null;
  },
  'a locked capacity is what the DPR builds and prices, and what is missing is told'() {
    project = null; madeProject(); const Z = require('../src/water/engine/water/zoning.js'), D = require('../src/water/engine/water/dpr_water.js'), st = State.store;
    const t = st.network.nodes.find((n) => n.isSuggested), z = st.zoning.zones.find((q) => q.zoneId === t.zone), short = () => D.computeWaterDpr(st.network, st.design, st.zoning, {}, 'x').newOhtKl;
    const before = short(), kl = z.requiredOhtKl - 330; assert(kl > 100 && kl % 50, `${kl}`);
    Z.setTankLock(t, 'capacity', true); Z.setTankCapacity(t, kl); assert.strictEqual(short(), before - 330);
    assert(Spatial.zoneKl(st.network, z) === kl && Spatial.lockedZoneKl(st.network, st.zoning.zones.find((q) => q !== z)) === null);
    const job = Full.build(st, 'current'), mine = job.zones.find((q) => q.name === z.zoneId); assert(mine.locked && mine.neededKl === kl && mine.requiredKl === z.requiredOhtKl, JSON.stringify(mine));
    const { out, info } = write(job, 'locked'), said = info.notes.map((n) => n.en + n.hi).join('\n');
    assert(/locked at/.test(said) && /330 KL short/.test(said) && /लॉक है/.test(said) && !/prices what is needed/.test(said), said);
    const at = cells(out, `print(json.dumps([[s.title,s['F33'].value,s['B34'].value] for s in wb if s.title.startswith('T14-')]))`), rows = at.filter((r) => /locked/.test(r[2]));
    assert(rows.length === 1 && rows[0][1] === `=MAX(0,${kl}-F32)` && at.filter((r) => /CEILING/.test(r[1])).length === at.length - 1, JSON.stringify(at));
    const exact = (z.demandKld - z.fireKld) * st.zoning.storageShare + z.fireKld / 3; assert(exact > z.requiredOhtKl - 50 && exact <= z.requiredOhtKl, `${exact}`);
    assert(Z.shortOfNeed(st.zoning, z, Math.ceil(exact)) === 0 && Z.shortOfNeed(st.zoning, z, Math.floor(exact) - 1) > 0, 'only what is less than the need itself is short');
    Z.setTankCapacity(t, z.requiredOhtKl + 170); assert.strictEqual(short(), before + 170, 'a larger one is paid for too, though the other zones have none of their own');
    project = null;
  },
  'the fire demand is that of the entire city, shared by population, and an unknown city is told'() {
    const P = require(`../src/${APP}/engine/common/population.js`), Z = WATER ? require('../src/water/engine/water/zoning.js') : null;
    assert(Math.abs(P.fireKld(5449977) - 7382.4) < 0.5 && Math.abs(P.fireKld(50000) - 707.1) < 0.1 && Math.abs(P.fireKld(25000) - 353.6) < 0.1);
    const base = { directUltPop: 43964, lpcd: 150, floatingPct: 0, lossPct: 15, censusSeries: [] }, codes = (f) => f.warnings.map((w) => w.code);
    const alone = P.computeForecast(base), city = P.computeForecast(Object.assign({}, base, { cityUltPop: 5449977 }));
    assert(codes(alone).includes('city_unknown') && !codes(city).includes('city_unknown'));
    assert(Math.abs((alone.ultMld - city.ultMld) * 1000 - (621.7 - 59.6)) < 1, `${alone.ultMld} ${city.ultMld}`);
    assert(codes(P.computeForecast(Object.assign({}, base, { cityUltPop: 5449977, lpcd: 135 }))).includes('big_city_lpcd') && !codes(city).includes('big_city_lpcd'));
    // A census of the city is enough: nothing else to enter
    const census = [{ year: 1991, pop: 900000 }, { year: 2001, pop: 1200000 }, { year: 2011, pop: 1600000 }];
    const counted = P.computeForecast(Object.assign({}, base, { censusSeries: census }));
    assert(counted.cityKnown === 'census' && counted.cityPop.ult === counted.chosen.ultimate && counted.cityPop.ult > 1600000 && !codes(counted).includes('city_unknown'));
    assert(P.computeForecast(Object.assign({}, base, { cityUltPop: 1000 })).cityPop.ult === 43964, 'never fewer than the project');
    // Zoning and the workbook use the same city
    madeProject(); const st = State.store, o = Object.assign({}, st.waterCriteria, { totalPop: st.zoning.totalPop });
    const near = Z.runWaterZoning(st.network, o), big = Z.runWaterZoning(st.network, Object.assign({}, o, { cityPop: 5449977 }));
    const fire = (z) => z.zones.reduce((q, k) => q + k.fireKld, 0);
    assert(Math.abs(fire(near) - P.fireKld(o.totalPop)) < 1 && Math.abs(fire(big) - P.fireKld(5449977) * o.totalPop / 5449977) < 1);
    const job = JSON.parse(JSON.stringify(madeProject())); job.people.city = 5449977; job.people.cityKnown = '';
    const w = write(job, 'city'); assert(w.info.notes.some((n) => /entire city/.test(n.en)));
    assert(cells(w.out, `print(json.dumps([c.value for row in wb['T2 Zone Demand' if 'T2 Zone Demand' in wb.sheetnames else 'T1'].iter_rows() for c in row if 'SQRT' in str(c.value)][:1] if any(n in wb.sheetnames for n in ('T2 Zone Demand','T1')) else [c.value for s in wb for row in s.iter_rows() for c in row if 'MAX(5449977' in str(c.value)][:1]))`)[0].includes('MAX(5449977'));
    project = null;
  },
  'the fire water is kept once in a tank: a third of it, and none in the balancing storage'() {
    project = null; madeProject();
    const Z = require('../src/water/engine/water/zoning.js'), P = require('../src/water/engine/common/population.js'), st = State.store, pf = P.forecastForState(st), net = JSON.parse(JSON.stringify(st.network));
    assert(Math.abs(Z.storageNeedKl(7368.02, 621.74, 0.33) - 2433.5) < 0.2 && Math.abs(Z.storageNeedKl(1000, 90, 0.4, false) - 430) < 1e-9);
    const o = Object.assign({}, st.waterCriteria, { totalPop: pf.designPopUlt, totalDemandMld: pf.ultMld, cityPop: pf.cityPop.ult, pattern24: st.sim.pattern, basis: { lpcd: pf.lpcd, floatingPct: pf.floatingPct, floatingIn: pf.floatingIn, lossPct: pf.lossPct, year: pf.ultYear } });
    const plan = Z.runWaterZoning(net, o), up = (kl) => Math.ceil(kl / 50 - 1e-9) * 50, share = plan.storageShare; assert(plan.ok && plan.fireInside === true && plan.zones.length > 1);
    plan.zones.forEach((z) => {
      const need = z.pop * (pf.lpcd + pf.floatingPct / 100 * 45) / 1000 * (1 + pf.lossPct / 100) * share + z.fireKld / 3; // as the full DPR has it: people, losses, a third of the fire water
      assert(z.fireKld > 10 && Math.abs(z.requiredOhtKl - up(need)) <= (Math.abs(need / 50 - Math.round(need / 50)) < 0.03 ? 50 : 0), `${z.zoneId}: ${z.requiredOhtKl} for ${need}`);
      assert(Z.shortOfNeed(plan, z, Math.ceil(need) + 1) === 0 && Z.shortOfNeed(plan, z, Math.floor(need) - 2) > 0, 'a tank that holds this is not short');
    });
    // Demands without fire water in them are not made smaller by it: none given for the whole, or typed on the junctions
    const raw = Z.runWaterZoning(net, Object.assign({}, o, { totalDemandMld: undefined })); assert(raw.ok && raw.fireInside === false);
    raw.zones.forEach((z) => assert(Math.abs(z.requiredOhtKl - up(z.demandMld * 1000 * share + z.fireKld / 3)) <= 50));
    const two = plan.zones.slice(0, 2).map((z) => z.zoneId), again = Z.mergeZones(net, raw, raw.zones[0].zoneId, raw.zones[1].zoneId, st.waterCriteria); assert(again.ok && again.fireInside === false && Z.mergeZones(net, plan, two[0], two[1], st.waterCriteria).fireInside === true);
    const one = () => { const n = JSON.parse(JSON.stringify(net)); n.nodes = n.nodes.filter((x) => x.type === 'junction'); const t = { id: 'T', type: 'tank', x: 0, y: 0, capAuto: true, isExisting: false }; n.nodes.push(t);
      Z.sizeAutoTanks(n, null, { totalPop: pf.designPopUlt, cityPop: pf.cityPop.ult, fillHours: st.waterCriteria.ohtFillHours, pattern24: st.sim.pattern, roundKl: 50, scale: 1 }); return t.ohtCapKl; };
    const fire = P.fireKld(pf.cityPop.ult) * pf.designPopUlt / pf.cityPop.ult, all = pf.networkMld.ult * 1000 * share + fire / 3; assert(Math.abs(one() - all) <= 50, `${one()} for ${all}: the junctions carry no fire water`);
    // Zones of an older version keep their capacity until they are made again, and that is told
    const old = JSON.parse(JSON.stringify(plan)), z = old.zones[0]; z.requiredOhtKl = up(z.demandKld * share + z.fireKld / 3); assert(z.requiredOhtKl > plan.zones[0].requiredOhtKl);
    const told = Z.capacityStatement({ nodes: [], links: [] }, old, { zone: z.zoneId }), now = Z.capacityStatement({ nodes: [], links: [] }, plan, { zone: z.zoneId }); assert(told.oldRule && !told.outdated && !now.oldRule);
    project = null;
  },
  'the fire water is in no pipe and no tube well: not in the demands of the junctions, the peak flow, the flows of the zoning'() {
    project = null; madeProject();
    const Z = require('../src/water/engine/water/zoning.js'), P = require('../src/water/engine/common/population.js'), st = State.store, pf = P.forecastForState(st), net = st.network, near = (a, b, by, m) => assert(Math.abs(a - b) <= by, `${m || ''} ${a} for ${b}`);
    const people = { base: pf.designPopBase, inter: pf.designPopInter, ult: pf.designPopUlt }, gross = { base: pf.baseMld, inter: pf.interMld, ult: pf.ultMld }, sum = (n) => n.nodes.reduce((q, j) => q + (j.type === 'junction' ? j.demand : 0), 0);
    Object.keys(people).forEach((k) => { // people and visitors with the losses go into the pipes, the fire water only into the total
      const used = people[k] * (pf.lpcd + pf.floatingPct / 100 * 45) / 1e6 * (1 + pf.lossPct / 100), fire = P.fireKld(pf.cityPop[k]) * people[k] / pf.cityPop[k] / 1000; assert(fire > 0.02);
      near(pf.networkMld[k], used, 1e-9, k); near(gross[k], used + fire, 1e-9, k); near(P.stageNetworkMld({ stageUse: k }, pf), used, 1e-9, k);
      const n = JSON.parse(JSON.stringify(net)); P.applyNodalDemands(n, P.loadsFor(n, Object.assign({}, st.population, { stageUse: k }), pf).make()); near(sum(n), used / 0.0864, 0.05, `${k} on the junctions`);
    });
    near(sum(net), pf.networkMld.ult / 0.0864, 0.05); near(pf.ultPeakLps, 2.5 * pf.networkMld.ult / 0.0864, 1e-6);
    // The whole city entered: the total and the tanks change, the pipes do not
    const city = P.computeForecast({ directUltPop: 43964, cityUltPop: 5449977, censusSeries: [] }), alone = P.computeForecast({ directUltPop: 43964, censusSeries: [] }); assert(alone.ultMld - city.ultMld > 0.5 && alone.networkMld.ult === city.networkMld.ult);
    // The zoning keeps the fire water in a zone's demand, for the tank, and leaves it out of every flow
    const o = Object.assign({}, st.waterCriteria, { totalPop: pf.designPopUlt, totalDemandMld: pf.ultMld, cityPop: pf.cityPop.ult, pattern24: st.sim.pattern }), plan = Z.runWaterZoning(net, o); assert(plan.ok && plan.zones.length > 1);
    plan.zones.forEach((z) => near(z.demandLps, (z.demandKld - z.fireKld) / 86.4, 0.02, z.zoneId)); near(plan.zones.reduce((q, z) => q + z.demandKld, 0), pf.ultMld * 1000, 2);
    plan.suggestedOhts.forEach((t) => near(t.demandLps, plan.zones.find((z) => z.zoneId === t.zoneId).demandLps, 0.02, t.label));
    // Tube wells of the last year: 1.44 MLD each for the water used and 1 % on the way, a built one gives 1.152 MLD
    const wells = (mld, old = 0) => Math.ceil((mld * (101 + pf.lossPct) / (100 + pf.lossPct) - 1.152 * old) / 1.44 - 1e-9);
    plan.zones.forEach((z) => assert.strictEqual(z.newWorkingTw, wells((z.demandKld - z.fireKld) / 1000), z.zoneId));
    const zoned = (old) => Z.runWaterZoning(net, Object.assign({}, o, { totalPop: 43964, cityPop: 43964, totalDemandMld: alone.ultMld, zoningMode: 'fixed', targetZones: 1, maxOzPop: 50000, existingTwByZone: { 'OZ-1': old } })).zones;
    [[0, 5, 2], [2, 4, 2]].forEach(([old, work, spare]) => { const q = zoned(old); assert(q.length === 1 && q[0].newWorkingTw === work && q[0].standbyTw === spare && work === wells(alone.networkMld.ult, old), JSON.stringify([old, q.map((z) => [z.newWorkingTw, z.standbyTw])])); }); assert.strictEqual(wells(alone.ultMld), 6, 'with the fire water it was one more');
    // The quick estimate without zones counts the same water
    const bare = require('../src/water/engine/water/dpr_water.js').computeWaterDpr(net, alone, null, st.sor, 'x', 'current'); assert.strictEqual(bare.totalTw, Math.ceil(alone.networkMld.ult / 1.44) + 1);
    // The design: what leaves the tanks at the peak is 2.5 times the water used
    const D = require('../src/water/engine/water/design.js').runWaterDesign(net, st.waterCriteria, pf, { loadStage: 'ult' }), tanks = new Set(net.nodes.filter((n) => n.type !== 'junction').map((n) => n.id));
    const out = net.links.reduce((q, l) => q + (tanks.has(l.from) ? 1 : tanks.has(l.to) ? -1 : 0) * D.results.linkResults[l.id].flowLps, 0); near(out, D.peakFactor * pf.networkMld.ult / 0.0864, 0.2, 'peak outflow');
    project = null;
  },
  'the capacity of a tank is shown step by step and comes out as the zoning has it'() {
    const Z = WATER ? require('../src/water/engine/water/zoning.js') : null, P = require(`../src/${APP}/engine/common/population.js`);
    for (const builtKl of [0, 650]) {
      require('../scripts/sample-dpr-job.js').sampleJob({ builtKl });
      const st = State.store, pf = P.forecastForState(st), basis = { lpcd: pf.lpcd, floatingPct: pf.floatingPct, lossPct: pf.lossPct, year: pf.ultYear };
      assert.strictEqual(Z.capacityStatement(st.network, st.zoning, st.network.nodes.find((n) => n.isSuggested)).missing, 'basis');
      const plan = Z.runWaterZoning(st.network, Object.assign({}, st.waterCriteria, { totalPop: pf.designPopUlt, totalDemandMld: pf.ultMld, cityPop: pf.cityPop.ult, pattern24: st.sim.pattern, basis }));
      Z.applyZoningToNetwork(st.network, plan, true);
      const news = st.network.nodes.filter((n) => n.isSuggested); assert(news.length > 1);
      news.forEach((t) => {
        const r = Z.capacityStatement(st.network, plan, t), at = (k) => r.steps.find((s) => s.key === k);
        assert(!r.missing && !r.outdated && r.given === t.ohtCapKl && r.mine === t.ohtCapKl && r.short === 0, JSON.stringify([r.given, r.mine, t.ohtCapKl, r.short]));
        assert(Math.ceil(r.need / 50 - 1e-6) * 50 === r.required && Math.abs(at('home').value + at('visitors').value + at('lost').value - at('used').value) < 0.01 && Math.abs(at('used').value * plan.storageShare + at('fire').value / 3 - r.need) < 0.01 && !r.oldRule);
        if (builtKl && t.zone === plan.zones.find((q) => q.isExistingEsr).zoneId) assert(at('other').value === -650 && r.left === r.required - 650);
      });
      const own = Object.assign(news[0], { isSuggested: false, isExisting: false, capAuto: false }), full = Z.capacityStatement(st.network, plan, own).due;
      own.ohtCapKl = Math.floor(full) - 5; const less = Z.capacityStatement(st.network, plan, own); assert(less.entered && Math.abs(less.short - 5) <= 1, `short by ${less.short}`);
      assert(Z.capacityStatement(st.network, null, news[0]).missing === 'zoning');
    }
    const st = State.store, t = st.network.nodes.find((n) => n.isSuggested); Object.assign(t, { isSuggested: false, isExisting: false, ohtCapKl: 100 });
    const r = Z.capacityStatement(st.network, Object.assign({}, st.zoning, { basis: null }), t); assert.strictEqual(r.missing, 'basis');
    project = null;
  },
  'people entered directly hold the floating ones, or get them added'() {
    const P = require(`../src/${APP}/engine/common/population.js`), f = (o) => P.computeForecast(Object.assign({ censusSeries: [], directUltPop: 44000, cityUltPop: 5000000, lpcd: 150, floatingPct: 10, lossPct: 10 }, o));
    const added = f({}), held = f({ floatingIn: true }), fire = (p) => P.fireKld(5000000) * p / 5000000 / 1000;
    assert(added.designPopUlt === 44000 && !added.floatingIn && held.designPopUlt === 40000 && held.enteredPop === 44000);
    assert(Math.abs(added.ultMld - (44000 * 154.5 * 1.1 / 1e6 + fire(44000))) < 1e-9 && Math.abs(held.ultMld - (40000 * 154.5 * 1.1 / 1e6 + fire(40000))) < 1e-9);
    assert(f({ floatingIn: true, floatingPct: 0 }).ultMld === f({ floatingPct: 0 }).ultMld && f({ directUltPop: 0, floatingIn: true }).floatingIn === false);
    const census = [[1991, 30000], [2001, 38000], [2011, 47000]].map(([year, n]) => ({ year, pop: n })), cast = (floatingIn, floatingPct) => f({ censusSeries: census, directUltPop: 0, cityUltPop: 0, floatingIn, floatingPct });
    const on = cast(true, 10), off = cast(false, 10);
    assert(on.designPopUlt === off.designPopUlt && ['baseMld', 'interMld', 'ultMld'].every((k) => on[k] === off[k]), 'a forecast population is not touched by the box');
    assert(Math.abs(on.ultMld - cast(true, 0).ultMld - on.designPopUlt * 0.1 * 45 * 1.1 / 1e6) < 1e-9, 'its floating people are added');
    require('../scripts/sample-dpr-job.js').sampleJob({});
    const st = State.store, pop = st.population; Object.assign(pop, { directUltPop: 44000, floatingIn: true, floatingPct: 10, lastForecast: null });
    const file = JSON.parse(JSON.stringify(State.projectFile ? State.projectFile() : { population: pop })); assert(JSON.stringify(file).includes('"floatingIn":true'));
    assert(P.forecastForState(st).designPopUlt === 40000);
    st.zoning = { zones: [], basis: { mld: P.forecastForState(st).ultMld } }; assert.strictEqual(State.zoningIsStale(), false);
    pop.floatingIn = false; pop.lastForecast = null; P.forecastForState(st); assert.strictEqual(State.zoningIsStale(), true, 'other people make the zones out of date');
    State.resetPopulation('sample'); assert(st.population.floatingIn === false);
    project = null;
  },
  'losses are added part by part from the consumer back to the source'() {
    const P = require(`../src/${APP}/engine/common/population.js`), codes = (f) => f.warnings.map((w) => w.code);
    const zone = { directUltPop: 29675, cityUltPop: 6014405, lpcd: 150, censusSeries: [] }, f = P.computeForecast(zone);
    const fire = P.fireKld(6014405) * 29675 / 6014405, net = 29675 * (150 + 0.1 * 45) / 1000;
    assert(f.lossPct === 10 && f.floatingPct === 10 && Math.abs(f.ultMld * 1000 - net * 1.1 - fire) < 0.01, `${f.ultMld}`);
    assert(!codes(f).includes('high_loss') && codes(P.computeForecast(Object.assign({ lossPct: 15 }, zone))).includes('high_loss'));
    const heads = (job, name) => cells(write(job, name).out, `print(json.dumps([str(c.value) for c in wb['T10 OZ Demand'][5]]+[str(c.value) for c in wb['T10 OZ Demand'][4]]+[str(c.value) for c in wb['T10 OZ Demand'][6]]))`).join('|');
    const job = JSON.parse(JSON.stringify(madeProject())), h = heads(job, 'loss10');
    assert(['(11 %)', '(14 %)', '(15 %)', '*1.11', '*1.14', '*1.15'].every((t) => h.includes(t)), h.slice(0, 900));
    job.criteria.lossPct = 8; assert(['(9 %)', '(12 %)', '(13 %)', '*1.09'].every((t) => heads(job, 'loss8').includes(t)), 'follow the losses entered');
  },
  'demand and people of the DPR are those of the design, and no page is empty'() {
    const job = madeProject(), { out, info } = write(job, 'same');
    assert(!info.notes.some((n) => /people in all/.test(n.en)), JSON.stringify(info.notes));
    const other = JSON.parse(JSON.stringify(job)); other.zones.forEach((z) => { z.people *= 0.4; });
    assert(write(other, 'other').info.notes.some((n) => /people in all/.test(n.en)));
    const r = cells(out, `
import re
tail={}
for s in wb:
    m=re.search(r'\\$?([A-Z]+)\\$?(\\d+)$',str(s.print_area or ''))
    if not m: continue
    end=int(m[2]); used=max([c.row for row in s.iter_rows() for c in row if c.value is not None or c.fill.fill_type or any(x is not None and x.style for x in (c.border.left,c.border.right,c.border.top,c.border.bottom))]+[g.max_row for g in s.merged_cells.ranges]+[1])
    if end-used>25: tail[s.title]=[used,end]
print(json.dumps({'tail':tail,'f':[c.value for row in wb['T5 DMA Demand'].iter_rows() for c in row if isinstance(c.value,str) and '/1000' in c.value and 'I' in c.value][:2]}))`);
    assert.deepStrictEqual(r.tail, {});
  },
  'the full DPR is written from a project'() {
    const job = madeProject(), { out, info } = write(job, 'dpr');
    assert(info.zones === job.zones.length && info.zones > 0);
    const r = cells(out, `
names=wb.sheetnames
bad=[(s.title,c.coordinate) for s in wb for row in s.iter_rows() for c in row if isinstance(c.value,str) and ('#REF!' in c.value or 'PravaahForge' in c.value or 'user decision' in c.value)]
fl=[(s.title,c.coordinate,c.value) for s in wb for row in s.iter_rows() for c in row if isinstance(c.value,(int,float)) and abs(c.value-5000000)<1 or c.value==50 and 'onting' in str(row[1].value if len(row)>1 else '')]
print(json.dumps({'n':len(names),'names':names,'bad':bad[:5],'conting':fl[:5]}))`);
    assert(r.n > 60, `${r.n} sheets`); assert.deepStrictEqual(r.bad, []);
  },
  'contingency is a lump sum, a built tank is taken off, odd sizes and an old design are told'() {
    const job = JSON.parse(JSON.stringify(madeProject())), z = job.zones[0];
    const need = z.neededKl;
    Object.assign(z, { existingKl: Math.round(need / 2), neededKl: need });
    job.pipes[0].size = 'DI 200 K9'; job.pipes[1].size = 'HDPE 90'; job.pipes[2].size = 'DI 700'; job.state = 'outdated';
    const { out, info } = write(job, 'built');
    assert(info.notes.some((n) => /NOT A FINAL COST/.test(n.en) && /अंतिम लागत नहीं/.test(n.hi)) && info.notes.some((n) => /700/.test(n.en)), JSON.stringify(info.notes));
    const r = cells(out, `
import re
rows=[(s.title,[c.value for c in row]) for s in wb for row in s.iter_rows()]
cont=[v for t,vs in rows if any(isinstance(x,str) and 'ontingenc' in x for x in vs) for v in vs if isinstance(v,(int,float)) and v]
tanks=[t for t,vs in rows if any(isinstance(x,str) and re.search('repair|restorat',x,re.I) for x in vs)]
print(json.dumps({'cont':cont,'repair':len(tanks),'have':any(v==${z.existingKl} for t,vs in rows for v in vs)}))`);
    assert(r.cont.includes(50), `contingency ${r.cont}`); assert(r.repair > 0 && r.have, 'the built tank and its repair are in the estimate');
  },
  'the design finds the height of a new tank itself, and judges headloss, mains and the solution honestly'() {
    const Design = WATER ? require('../src/water/engine/water/design.js') : null, Solver = WATER ? require('../src/water/engine/water/hydraulics.js') : null;
    const town = (stg, o = {}) => ({ settings: {}, risingMains: [], nodes: [
      { id: 'T', type: 'tank', label: 'T', elevation: 100 + stg, stagingM: stg, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, isExisting: !!o.built },
      { id: 'J', type: 'junction', label: 'J', elevation: 100, demand: o.lps || 1 }],
    links: [{ id: 'P', type: 'pipe', label: 'P', from: 'T', to: 'J', length: o.len || 100, diameter: 110, roughness: 140, material: 'HDPE', status: 'open' }] });
    const run = (n, c) => Design.runWaterDesign(n, Object.assign(State.defaultWaterCriteria(), c), null), check = (d, k) => d.checks.find((c) => c.key === k);
    const heights = [12, 18, 25].map((h) => { const n = town(h), d = run(n); assert(d.allPass); return n.nodes[0].stagingM; });
    assert(new Set(heights).size === 1, `one answer whatever was entered: ${heights}`);
    const n = town(25), d = run(n); assert.deepStrictEqual(d.stagingChanges, [{ id: 'T', label: 'T', from: 25, to: heights[0] }]);
    const lower = JSON.parse(JSON.stringify(n)); lower.nodes[0].elevation -= 0.5; lower.nodes[0].initialLevel = 0.8; lower.nodes[1].demand *= 2.5;
    assert(Solver.solveNetwork(lower).nodeResults.J.pressure < 17, 'half a metre less would not do');
    assert(run(n).stagingChanges.length === 0, 'and it stays there');
    // Ground too uneven for both limits: the least pressure decides the height, and the pressure at night is reported
    const hills = [12, 18, 25].map((h) => {
      const g = town(h); g.nodes.push({ id: 'H', type: 'junction', label: 'H', elevation: 112, demand: 1 }, { id: 'L', type: 'junction', label: 'L', elevation: 90, demand: 1 });
      ['H', 'L'].forEach((to) => g.links.push({ id: 'P' + to, type: 'pipe', label: 'P' + to, from: 'J', to, length: 100, diameter: 110, roughness: 140, material: 'HDPE', status: 'open' }));
      const r = run(g, { maxStagingM: 40 }); assert(check(r, 'minP').pass && !check(r, 'maxP').pass, JSON.stringify(r.checks)); return g.nodes[0].stagingM;
    });
    assert(new Set(hills).size === 1, `one height on hills: ${hills}`);
    const built = town(24, { built: true }); run(built); assert.strictEqual(built.nodes[0].stagingM, 24, 'a built tank keeps its height');
    assert(d.fullTank.maxPressureM > check(d, 'maxP').val.split(' ')[0], 'the full tank is shown apart');
    assert(check(d, 'surge').notJudged && check(d, 'surge').val === '-', 'an assumed main is not judged');
    const steep = town(24, { lps: 4, len: 40 }), tight = run(steep, { maxPipeMm: 110 });
    assert(!tight.allPass && !check(tight, 'headloss').pass, 'too much headloss does not pass');
    const free = run(town(24, { lps: 4, len: 40 })); assert(free.allPass && check(free, 'headloss').pass, 'with a larger pipe it does');
    for (const q of [0.0001, 0.01, 1]) {
      const g = { settings: {}, nodes: [{ id: 'R', type: 'reservoir', head: 130, elevation: 130 }], links: [] }, k = 10;
      const pipe = (a, b) => g.links.push({ id: 'p' + g.links.length, type: 'pipe', from: a, to: b, length: 100, diameter: 200, roughness: 140, status: 'open' });
      for (let i = 0; i < k * k; i++) { g.nodes.push({ id: 'n' + i, type: 'junction', elevation: 100, demand: i === k * k - 1 ? q : 0 }); if (i % k) pipe('n' + (i - 1), 'n' + i); if (i >= k) pipe('n' + (i - k), 'n' + i); }
      pipe('R', 'n0'); assert(Solver.solveNetwork(g).converged, `solution complete at ${q} L/s`);
    }
  },
  'a changed formula or draw-off pattern makes the results out of date, and the offline choice is kept'() {
    madeProject(); const st = State.store;
    assert(State.waterDesignState() === 'current' && !State.zoningIsStale());
    const f = st.network.formula; st.network.formula = 'DW'; assert.strictEqual(State.waterDesignState(), 'outdated'); st.network.formula = f; assert.strictEqual(State.waterDesignState(), 'current');
    const pat = st.sim.pattern; st.sim.pattern = pat.map((v, i) => (i < 12 ? 0.5 : 1.5)); assert(State.zoningIsStale()); st.sim.pattern = pat; assert(!State.zoningIsStale());
    const kept = {}; const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { setItem: (k, v) => { kept[k] = v; }, getItem: (k) => kept[k] || null, removeItem() {} } });
    try {
      st.display.offlineOnly = true; State.savePrefs();
      const p = require.resolve(`../src/${APP}/core/state.js`), old = require.cache[p]; delete require.cache[p];
      assert.strictEqual(require(p).store.display.offlineOnly, true, 'after a new start'); require.cache[p] = old;
    } finally { st.display.offlineOnly = false; if (had) Object.defineProperty(globalThis, 'localStorage', had); else delete globalThis.localStorage; }
  },
  'looking for updates by itself can be switched off, and the page itself never goes online'() {
    const src = fs.readFileSync(at(`src/${APP}/ui/main.js`), 'utf8');
    assert(/autoUpdateCheck === false\)\) \|\|/.test(src));
    const d = State.store.display; assert.strictEqual(d.autoUpdateCheck, true, 'on until switched off');
    const args = JSON.parse(fs.readFileSync(at('src-tauri/tauri.conf.json'), 'utf8')).app.windows[0].additionalBrowserArgs;
    ['--disable-component-update', '--disable-background-networking', 'MAP * ~NOTFOUND', 'EXCLUDE *.localhost', 'msSmartScreenProtection'].forEach((a) => assert(args.includes(a), a));
    [PAGE, `src/${APP}/core/i18n.js`, 'README.md'].forEach((f) => assert(!/(splashFooter|spTagline|^#).*100% ?(ऑफ़लाइन|offline)/im.test(fs.readFileSync(at(f), 'utf8')), f));
  },
  async 'strict offline shuts every way to the internet'() {
    const Updater = require(`../src/${APP}/core/updater.js`), Bridge = require(`../src/${APP}/io/universal_bridge.js`), Map_ = require(`../src/${APP}/core/offline_map.js`);
    const called = [], had = { fetch: globalThis.fetch, WL: globalThis.WL, w: globalThis.window };
    globalThis.fetch = async (u) => { called.push(u); throw new Error('no'); };
    globalThis.WL = Object.assign({}, had.WL, { State });
    globalThis.window = Object.assign(Object.create(null), { __TAURI__: { core: { invoke: async (c) => { called.push(c); return { ok: false }; } } } });
    globalThis.__TAURI__ = globalThis.window.__TAURI__;
    State.store.display.offlineOnly = true;
    try {
      const said = [await Updater.checkForUpdates({ force: true }), await Updater.downloadUpdate({ url: 'https://x' }), await Bridge.downloadVisionPack(null, 'm')];
      said.forEach((r) => assert(r.ok === false && /ऑफ़लाइन|Offline/.test(r.error), JSON.stringify(r)));
      if (Map_.fetchTileBlobSafe) await assert.rejects(Map_.fetchTileBlobSafe('https://x'), /ऑफ़लाइन|Offline/);
      assert.deepStrictEqual(called, []);
      State.store.display.offlineOnly = false; await Updater.checkForUpdates({ force: true }); assert(called.length > 0, 'and without it the app does look');
    } finally { State.store.display.offlineOnly = false; globalThis.fetch = had.fetch; globalThis.WL = had.WL; globalThis.window = had.w; delete globalThis.__TAURI__; if (had.w === undefined) delete globalThis.window; }
  },
  'the DPR says when it is a draft, takes the tank as designed and names pipes it prices as others'() {
    madeProject(); const st = State.store, zone = st.zoning.zones[0], t = st.network.nodes.find((n) => n.type !== 'junction' && (st.zoning.nodeZone[n.id] || n.zone || n.zoneId) === zone.zoneId);
    const old = JSON.parse(JSON.stringify(t)), links = st.network.links.filter((l) => l.type === 'pipe'), was = [links[0], links[1]].map((l) => [l.diameter, l.material]);
    const checks = st.design.checks;
    try {
      t.isExisting = false; t.ohtCapKl = zone.requiredOhtKl + 150;
      const z2 = Object.assign({}, zone); Object.assign(zone, { isExistingEsr: false, existingOhtKl: 0, extraOhtKl: 0 });
      Object.assign(links[0], { diameter: 150, material: 'DI K-9' }); Object.assign(links[1], { diameter: 225, material: 'HDPE' });
      st.design.checks = [{ key: 'maxP', label: 'Max', val: '29.38 m', pass: false }];
      const job = Full.build(st, 'current');
      assert.strictEqual(job.zones[0].neededKl, zone.requiredOhtKl + 150);
      assert.deepStrictEqual(job.pricedAs.map((e) => `${e.own}>${e.size}`).sort(), ['DI 150>HDPE 160', 'HDPE 225>DI 250']);
      const said = write(job, 'draft').info.notes.map((n) => n.en + n.hi).join('\n');
      assert(/DRAFT/.test(said) && /मसौदा/.test(said) && /29\.38/.test(said) && /HDPE 225/.test(said), said);
      t.ohtCapKl = zone.requiredOhtKl - 100; const less = Full.build(st, 'current');
      assert(less.zones[0].neededKl === zone.requiredOhtKl && /prices what is needed/.test(write(less, 'less').info.notes.map((n) => n.en).join()));
      Object.assign(zone, z2);
    } finally { Object.keys(t).forEach((k) => delete t[k]); Object.assign(t, old); links.slice(0, 2).forEach((l, i) => { [l.diameter, l.material] = was[i]; }); st.design.checks = checks; }
  },
  'a draft says so on its cover, its abstracts and every printed page, a final DPR nowhere'() {
    const job = Object.assign(JSON.parse(JSON.stringify(madeProject())), { failed: [] }), look = (j, name) => cells(write(j, name).out, `red=lambda c: c.font.color is not None and str(c.font.color.rgb)[-6:]=='C00000'
print(json.dumps({'cover':[wb['Cover']['A1'].value,red(wb['Cover']['A1'])],'project':wb['Project']['A3'].value,'cost':{n:wb[n]['A4'].value for n in ('Form J Com.','ABS Com','Form J Civil','ABS Civil','Form J E&M','ABS E&M')},'heads':sorted({str(s.oddHeader.center.text) for s in wb.worksheets}),'said':sum('FINAL COST' in str(c.value) or 'FINAL DPR' in str(c.value) for s in wb.worksheets for r in s.iter_rows() for c in r),'cells':sum(isinstance(c.value,(int,float)) or str(c.value)[:1]=='=' for s in wb.worksheets for r in s.iter_rows() for c in r)}))`);
    assert(!Full.isDraft(job)); const good = look(job, 'final');
    assert.deepStrictEqual([good.cover[0], good.project, good.heads, good.said], [null, null, ['None'], 0], JSON.stringify(good));
    const main = fs.readFileSync(at('src/water/ui/main.js'), 'utf8'); assert(main.includes("-DPR${Full.isDraft(job) ? '-DRAFT' : ''}.xlsx"), 'the name of the file says it too');
    [[{ state: 'outdated' }, /changed after the design/, /डिज़ाइन के बाद/], [{ state: 'missing' }, /has not been run/, /नहीं चला/], [{ scaleUnknown: true }, /scale is not given/, /स्केल/], [{ failed: [{ hi: 'न्यूनतम दाब', en: 'least pressure', val: '9.1 m' }] }, /the design fails: least pressure \(9\.1 m\)/, /न्यूनतम दाब/]].forEach(([how, en, hi], i) => {
      const j = Object.assign({}, job, how); assert(Full.isDraft(j), en);
      const got = look(j, `draft${i}`);
      assert(en.test(got.cover[0]) && hi.test(got.cover[0]) && got.cover[1], `cover: ${got.cover}`); assert(en.test(got.project), got.project);
      Object.entries(got.cost).forEach(([n, v]) => assert(en.test(v), `${n}: ${v}`));
      assert.deepStrictEqual(got.heads, ['DRAFT - NOT A FINAL COST']); assert.strictEqual(got.cells, good.cells, 'no number or formula is touched');
    });
  },
  'the pipes of a tank have the size of the design, not all digits of its name'() {
    const job = madeProject(), got = cells(write(job, 'tankpipes').out, `from water_dpr.sheets.tanks import _oht_pipes
class B: info={'rising':{'tws':[{'oz':'Z','size':'DI 200'},{'oz':'Z','size':'DI 250 K9'}]}}
rows=[t for _,t,_ in _oht_pipes(B,{'name':'Z','outlet':'DI 300 K9'})]+[t for _,t,_ in _oht_pipes(B,{'name':'none','outlet':None})]
found=[str(c.value) for s in wb.worksheets for r in s.iter_rows() for c in r if re.match(r'(Inlet|Outlet|Overflow|Washout) \\d+ mm$',str(c.value))]
print(json.dumps([rows,found]))`.replace('from water_dpr', 'import re\nfrom water_dpr'));
    assert.deepStrictEqual(got[0], ['Inlet 250 mm', 'Outlet 300 mm', 'Overflow 300 mm', 'Washout 100 mm', 'Inlet 200 mm', 'Outlet 200 mm', 'Overflow 200 mm', 'Washout 100 mm']);
    // Every new tank of the project has the four pipes of its drawing, for the flows of the design
    const st = State.store, flows = require('../src/water/engine/water/zoning.js').tankFlows(st.network, st.design.results.linkResults), Intze = require('../src/water/engine/intze/intze.js');
    const want = job.zones.flatMap((z) => {
      const tank = st.network.nodes.find((n) => n.type !== 'junction' && n.zone === z.name), p = Intze.sizeTankPipes(z.neededKl, flows.get(tank.id));
      if (tank.type === 'tank') assert.deepStrictEqual(Intze.designIntzeTank({ capacityKl: tank.ohtCapKl, stagingM: tank.stagingM, pipes: p }).pipes.outletMm, z.tankPipes.outlet);
      return [`Inlet ${p.inletMm} mm`, `Outlet ${p.outletMm} mm`, `Overflow ${p.overflowMm} mm`, `Washout ${p.scourMm} mm`];
    });
    assert.strictEqual(want.length, 16); assert(job.zones.every((z) => z.tankPipes.outlet >= Number(/\d+/.exec(z.outlet)[0]))); assert.deepStrictEqual(got[1].slice().sort(), want.sort());
  },
  'names from a drawing never become formulas'() {
    const job = JSON.parse(JSON.stringify(madeProject())), old = job.zones[0].name, bad = "=HYPERLINK(\"http://x\")", zone = "O'Z [1]/A:*?";
    job.name = bad; job.pipes.forEach((p) => { p.label = '=1+1'; if (p.oz === old) p.oz = zone; }); job.zones[0].name = zone; job.mains.forEach((m) => { m.name = '=cmd|x'; if (m.oz === old) m.oz = zone; });
    job.people.wards.forEach((w) => { w.name = bad; });
    const r = cells(write(job, 'hostile').out, `print(json.dumps([str(c.value) for s in wb for row in s.iter_rows() for c in row if isinstance(c.value,str) and c.value.startswith('=') and ('HYPERLINK("http' in c.value or c.value=='=1+1' or 'cmd|' in c.value)][:5]))`);
    assert.deepStrictEqual(r, []);
  },
  'the coverage sheet has no figure without the households, and none below zero'() {
    // Its own formulas worked out with other numbers of households: base year, before, first and second scheme, this DPR
    const sheet = cells(write(madeProject(), 'coverage').out, `
import re
f={c.coordinate:c.value for row in wb['Coverage'].iter_rows() for c in row if c.value is not None}
class N(float):
    def __truediv__(a,b): return float(a)/float(b) if float(b) else float('nan')
    def __rtruediv__(b,a): return float('nan')
def at(given):
    def v(k):
        x=given.get(k,f.get(k))
        if isinstance(x,str) and x.startswith('='):
            parts=re.split(r'("[^"]*")',x[1:])
            x=eval(''.join(p if i%2 else re.sub(r'\\$?\\b([A-D])\\$?(\\d+)\\b',r'v("\\1\\2")',p) for i,p in enumerate(parts)),{'v':v,'IF':lambda c,a,b=False:a if c else b,'IFERROR':lambda a,b:a if a==a else b,'MAX':max})
        return N(x) if isinstance(x,(int,float)) else x
    r=[v(k) for k in ('C15','D15','C16','D16','B18')]
    return [None if x!=x else x for x in r]
print(json.dumps({'out':[at(dict(zip(('C10','C11','C12','C13','C14'),g))) for g in ((0,0,0,0,4051),(5000,1000,500,0,2500),(4000,1000,500,0,3000))],'check':[c.value for row in wb['Checklist'].iter_rows() for c in row if 'Coverage!' in str(c.value)]}))`);
    const [none, some, many] = sheet.out;
    assert.deepStrictEqual(none.slice(0, 4), [4051, '', '', ''], 'no share and no remaining households'); assert(/not entered yet/.test(none[4]));
    assert.deepStrictEqual(some.slice(0, 4), [4000, 0.8, 1000, 0.2]); assert(/^Numbers from/.test(some[4]));
    assert.strictEqual(many[2], 0, 'none remains, not fewer than none'); assert(/More connections than households/.test(many[4]));
    assert(sheet.check.length >= 2 && sheet.check.every((x) => x.includes('Coverage!D15') && x.includes('Coverage!C10>0') && !x.includes('D12')), 'the coverage after execution is the one that is quoted');
  },
  'no DPR without zones or pipes'() {
    assert(/zoning/i.test(Full.missing({ network: { links: [{ type: 'pipe' }] }, zoning: null }).en));
    assert(/pipe/.test(Full.missing({ network: { links: [] } }).en));
    assert.strictEqual(Full.missing({ network: { links: [{ type: 'pipe' }] }, zoning: { zones: [{}] } }), null);
    assert.deepStrictEqual(Full.windowsOf('22-5'), [[22, 5]]);
    assert.strictEqual(Full.sizeOf(150, 'DI K-9'), 'HDPE 160'); assert.strictEqual(Full.sizeOf(200, 'DI K-9'), 'DI 200 K9');
  },
  async 'rates go out to Excel and come back'() {
    const sor = State.defaultSor(), inp = path.join(tmp, 'r.json'), out = path.join(tmp, 'r.xlsx');
    fs.writeFileSync(inp, JSON.stringify({ rows: RateList.rows(sor, [110]), own: null, project: madeProject() }));
    const w = python(['-m', 'universal_extractor.cli', 'dpr', inp, out, '--rates']); assert(JSON.parse(w.stdout.trim().split('\n').pop()).ok, w.stdout);
    const same = await RateList.read(new Uint8Array(fs.readFileSync(out)), sor);
    assert(same.ok && same.changed === 0 && !same.unknown.length, JSON.stringify([same.error, same.changed, same.unknown]));
    const ed = cells(out, `
def col(s,name):
    for row in s.iter_rows(max_row=15):
        for c in row:
            if str(c.value).strip().lower()==name: return c
s=wb['SOR_Rates']; r=col(s,'rate'); s.cell(r.row+1,r.column).value=30000
s=wb['SOR']; r=col(s,'rate'); i=col(s,'item no.')
k=next(q for q in range(r.row+1,s.max_row) if isinstance(s.cell(q,r.column).value,(int,float)) and s.cell(q,i.column).value)
code=str(s.cell(k,i.column).value).strip(); s.cell(k,r.column).value=1234.5
wb.save(sys.argv[1]); print(json.dumps({'code':code}))`);
    const got = await RateList.read(new Uint8Array(fs.readFileSync(out)), sor);
    assert(got.ok && got.changed === 2 && got.sor.ohtRatePerKl === 30000, JSON.stringify([got.error, got.changed]));
    assert.strictEqual(got.sor.schedule.sor[ed.code], 1234.5);
    assert.deepStrictEqual(RateList.cleanSchedule({ sor: { a: 5, b: 'x', c: -1 }, upjn: { other: { 1: 2 } } }), { sor: { a: 5 }, upjn: {} });
  }
};
let failed = 0;
(async () => {
  // Of the sewer copy: everything that is not about tanks, zones, losses and the DPR of a water project
  const both = ['every button says what it does', 'every part of the app that is asked for exists', 'no part of a screen calls what only another part of it has', 'a road has two edges beside its line',
    'a pipe is cut where it is clicked', 'looking for updates by itself can be switched off, and the page itself never goes online', 'strict offline shuts every way to the internet'];
  assert(both.every((k) => tests[k]));
  const [part, parts] = (process.env.WL_PART || '0/1').split('/').map(Number); // run_all.js shares the work out
  for (const k of (WATER ? Object.keys(tests) : both).filter((_, i) => i % parts === part)) {
    try { await tests[k](); console.log(`  [PASS] ${k}`); } catch (e) { failed++; console.log(`  [FAIL] ${k}\n     ${String(e.stack).slice(0, 1500)}`); }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})();
