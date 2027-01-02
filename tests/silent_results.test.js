/* Results that used to be wrong without a word: weak soil, failed tanks, PRV beside its pipe, own demands, simulation, DPR. */
// The copy of the code under test: WL_APP = water (default) or sewer. tests/run_all.js runs both.
const APP = process.env.WL_APP === 'sewer' ? 'sewer' : 'water', WATER = APP === 'water';
const assert = require('assert');
const State = require(`../src/${APP}/core/state.js`), Samples = require(`../src/${APP}/core/samples.js`), Layout = require(`../src/${APP}/engine/common/layout.js`);
const Intze = WATER ? require('../src/water/engine/intze/intze.js') : null, Zoning = WATER ? require('../src/water/engine/water/zoning.js') : null, Sim = WATER ? require('../src/water/engine/water/simulate.js') : null;
const Solver = WATER ? require('../src/water/engine/water/hydraulics.js') : null, Dpr = WATER ? require('../src/water/engine/water/dpr_water.js') : null, Design = WATER ? require('../src/water/engine/water/design.js') : null;
const SAMPLE = WATER ? 'water_gravity' : 'sewer_trunk';
const tests = {
  'weak soil is designed with its own SBC'() {
    const at = (sbc) => Intze.designIntzeTank({ capacityKl: 1000, stagingM: 20, sbcKpa: sbc, enforceCpheeoSwd: true });
    const d = at(40);
    assert.strictEqual(d.inputs.sbcKpa, 40);
    assert(d.loads.actualBearingKpa <= 40 * 1.02 && d.checks.bearingSafe && d.warnings.some((w) => /SBC 40/.test(w.hi) && /SBC 40/.test(w.en)));
    assert(d.totals.totalConcM3 > at(50).totals.totalConcM3, 'a weaker soil needs a bigger raft');
    assert.throws(() => at(15), /SBC 15/);
  },
  'usual tanks pass, others are said to fail'() {
    [100, 500, 1000, 2000, 3000].forEach((kl) => assert.deepStrictEqual(Intze.failedChecks(Intze.designIntzeTank({ capacityKl: kl, stagingM: 20, sbcKpa: 120, enforceCpheeoSwd: true, autoRaiseFreeboard: true })), [], `${kl} KL`));
    const worst = Intze.designIntzeTank({ capacityKl: 5000, stagingM: 20, sbcKpa: 120, seismicZone: 'V', enforceCpheeoSwd: true, autoRaiseFreeboard: true });
    assert(Intze.failedChecks(worst).includes('sloshingSafe') && worst.warnings.some((w) => /d_max/.test(w.en)), 'a wave higher than any freeboard given');
    const high = Intze.designIntzeTank({ capacityKl: 1000, stagingM: 45, sbcKpa: 120, enforceCpheeoSwd: true });
    assert(Intze.failedChecks(high).includes('inputsAsAsked') && high.warnings.some((w) => /45/.test(w.hi) && /45/.test(w.en)));
  },
  'the staging sways as a 3-D frame does'() {
    // [columns, column m, brace width and depth m, radius m, panels m, stiffness kN/m, moments for 1 kN of push] from a
    // separate frame program, every column and brace a member of its own
    [[20, 0.65, 0.35, 0.6, 10, [5.06, 4.96, 4.96, 4.96, 4.96], 15902.3, 0.2448, 0.1858], [12, 0.8, 0.35, 0.6, 7, [5.06, 4.96, 4.96, 4.96, 4.96], 12711.6, 0.4794, 0.2693],
      [8, 0.55, 0.25, 0.5, 3.75, [4.5, 4.4, 4.4], 9044.0, 0.4999, 0.3164], [20, 0.55, 0.25, 0.6, 10, [5.2, 5.1, 5.1, 5.1, 5.3], 8801.8, 0.2514, 0.2039]].forEach(([n, D, b, h, R, hp, K, col, brace]) => {
      const f = Intze.stagingFrame(n, D, b, h, R, hp, 30, 3.96);
      assert(Math.abs(f.K_kN_m / K - 1) < 0.001, `${n} columns: ${f.K_kN_m}, not ${K}`);
      assert(f.colSide <= col * 1.001 && f.colSide > col * 0.9 && Math.abs(f.braceFace / brace - 1) < 0.01, `${n} columns: ${f.colSide}, ${f.braceFace}`);
    });
  },
  'every check of a tank has its value, limit and clause, and OK is written only for one that passes'() {
    const at = (kl, more) => Intze.designIntzeTank(Object.assign({ capacityKl: kl, stagingM: 24, sbcKpa: 80, seismicZone: 'IV', enforceCpheeoSwd: true, autoRaiseFreeboard: true }, more));
    const judged = ['bearingStaticSafe', 'bearingCombinedSafe'];
    [at(100), at(1000), at(3000), at(5000), at(5000, { seismicZone: 'V' }), at(1000, { stagingM: 45 })].forEach((d) => {
      const by = (k) => d.checkRows.filter((x) => x.key === k), report = Intze.buildCalcReportHtml(d);
      Object.keys(d.checks).filter((k) => typeof d.checks[k] === 'boolean' && !judged.includes(k)).forEach((k) => assert(by(k).length, `${k} is in the list`));
      d.checkRows.forEach((x) => {
        assert(Number.isFinite(x.value) && Number.isFinite(x.limit) && x.clause && x.hi && x.en, JSON.stringify(x));
        assert.strictEqual(x.pass, x.op === '<=' ? x.value <= x.limit : x.value >= x.limit, `${x.en}: ${Intze.checkText(x)}`);
        if (!x.pass) assert(d.checks[x.key] === false && Intze.failedChecks(d).includes(x.key) && d.warnings.length, x.en);
        assert(report.includes(`<td>${x.en}</td>`) && report.includes(`<td>${x.clause}</td>`), x.en);
      });
      const bad = d.checkRows.filter((x) => !x.pass);
      assert.strictEqual(bad.length > 0, Intze.failedChecks(d).length > 0);
      assert.strictEqual(/DO NOT BUILD FROM/.test(report), bad.length > 0);
      assert.strictEqual(/DO NOT BUILD/.test(Intze.buildSheetSVG(d, 'bbs')), bad.length > 0);
    });
    // A failure put in by hand reaches the line in the middle of the report as well
    const d = at(1000), ok = Intze.buildCalcReportHtml(d).match(/CHECK \/ REVISE/g);
    assert.strictEqual(ok, null);
    d.checkRows.find((x) => x.en === 'Cone: hoops provided').pass = false;
    assert.strictEqual(Intze.buildCalcReportHtml(d).match(/CHECK \/ REVISE/g).length, 2);
  },
  'raft: strong enough where the bars stop, and the ends as drawn'() {
    [[500, 'III'], [2500, 'IV'], [5000, 'III']].forEach(([kl, seismicZone]) => {
      const d = Intze.designIntzeTank({ capacityKl: kl, stagingM: 24, sbcKpa: 80, seismicZone, enforceCpheeoSwd: true, autoRaiseFreeboard: true }), f = d.foundation, g = d.geometry;
      assert(f.raftCapOut >= 1.5 * f.M_raftOut_kNm && f.raftCapIn >= 1.5 * f.M_raftIn_kNm, `${kl} KL`);
      assert(f.radStops.quarter <= f.radStops.half && f.radStops.half < g.D0 / 2 && f.radStops.quarter >= g.raftInnerD / 2 - 0.01);
      assert.strictEqual(d.bbs.filter((b) => /Raft — Radial, bottom/.test(JSON.stringify(b))).reduce((n, b) => n + b.nos, 0), f.radBars.nos, 'every radial bar is in the schedule');
    });
  },
  'big tanks: a wall thick enough at every depth, a freeboard above the wave, the capacity asked for'() {
    ['III', 'IV'].forEach((seismicZone) => [1000, 2700, 3000, 3500, 4000, 4500, 5000].forEach((kl) => {
      const d = Intze.designIntzeTank({ capacityKl: kl, stagingM: 20, sbcKpa: 100, seismicZone, enforceCpheeoSwd: true, autoRaiseFreeboard: true }), g = d.geometry, at = `${kl} KL, zone ${seismicZone}`;
      assert.deepStrictEqual(Intze.failedChecks(d), [], at);
      assert(g.freeboard >= d.loads.sloshingWaveM && Math.abs(g.actualCapKl / kl - 1) < 0.006, `${at}: ${g.actualCapKl} KL`);
      // The thickness as drawn, against the pull of the water at that depth: concrete and hoops share it, 1.5 MPa at most
      const straight = g.zConstM + g.freeboard;
      for (let z = 0.2; z <= g.Hcyl; z += 0.05) {
        const thick = z <= straight ? g.tWallTop : g.tWallTop + (g.tWallBot - g.tWallTop) * (z - straight) / (g.Hcyl - straight);
        const pull = 10 * z * g.D_in / 2, steel = pull * 1000 / 130;
        assert(pull * 1000 / (1000 * thick + 8.33 * steel) <= 1.505, `${at}: ${thick.toFixed(0)} mm at ${z.toFixed(2)} m`);
      }
      assert(Intze.buildSheetSVG(d, 'container').includes('<svg') && !/NaN|undefined/.test(Intze.buildSheetSVG(d, 'container')), at);
    }));
  },
  'the tower: columns 1.4 times the braces, joints, rings, punching, stairs and soft soil are all judged'() {
    const need = ['domeSafe', 'colSafe', 'colShearSafe', 'scwbSafe', 'jointSafe', 'braceSafe', 'ringSafe', 'stabilitySafe', 'punchSafe', 'foundBeamSafe', 'stairSafe', 'bearingSafe'];
    for (const [kl, zone, soil, h] of [[60, 'V', 'II', 30], [500, 'III', 'III', 20], [900, 'III', 'II', 16], [2500, 'IV', 'II', 24], [3500, 'V', 'II', 12], [5000, 'II', 'I', 30]]) {
      const d = Intze.designIntzeTank({ capacityKl: kl, stagingM: h, seismicZone: zone, soilType: soil, sbcKpa: 80, autoRaiseFreeboard: true, enforceCpheeoSwd: true });
      const g = d.geometry, c = d.staging.column, b = d.staging.brace, f = d.foundation, at = `${kl} KL zone ${zone}`;
      need.forEach((k) => assert.strictEqual(d.checks[k], true, `${at}: ${k}`));
      assert(b.scwbRatio >= 1.4 && c.tauJoint <= c.tauJointMax && c.cases.every((x) => x.Mu_kNm <= x.Mcap_kNm), at);
      assert((g.braceW - 100 - b.bars.nos * b.bars.dia) / Math.max(1, b.bars.nos - 1) >= Math.max(25, b.bars.dia), `${at}: ${b.bars.nos}-Ø${b.bars.dia} in ${g.braceW} mm`);
      // Rings: core area by hand, never wider than D/4, 6 bars or 100 mm
      const core = g.colDiaMm - 80, area = (Math.PI * c.ties.dia ** 2) / 4;
      assert(area >= c.ties.endMm * core * (30 / 500) * Math.max(0.024, 0.09 * ((g.colDiaMm / core) ** 2 - 1)) * 0.99, `${at}: confinement`);
      assert(c.ties.endMm <= Math.min(g.colDiaMm / 4, 6 * c.bars.dia, 100) && c.ties.l0Mm >= Math.max(g.colDiaMm, 450), at);
      assert(f.qMaxSeis_kPa <= 80 * (soil === 'III' ? 1 : 1.25), `${at}: ${f.qMaxSeis_kPa} kPa on the soil`);
      const rows = JSON.stringify(d.bbs), svg = Intze.buildSheetSVG(d, 'ga') + Intze.buildSheetSVG(d, 'container');
      [`Ø${c.ties.dia} @ ${c.ties.endMm}`, 'Side Face Hoops'].forEach((t) => assert(rows.includes(t), `${at}: BBS ${t}`));
      assert(svg.includes('SIDE FACE') && svg.includes(`Ø${c.ties.dia} @ ${c.ties.endMm}/${c.ties.midMm}`), `${at}: drawing`);
    }
  },
  'the tower follows the codes with their amendments: R = 3, sway, vertical shaking, axial limit, brace links, wind height'() {
    const Zf = { II: 0.10, III: 0.16, IV: 0.24, V: 0.36 }, least = { II: 0.015, III: 0.02, IV: 0.03, V: 0.045 };
    for (const [kl, zone, h] of [[500, 'II', 30], [1000, 'III', 20], [2500, 'IV', 24], [2700, 'V', 12]]) {
      const d = Intze.designIntzeTank({ capacityKl: kl, stagingM: h, seismicZone: zone, soilType: 'II', sbcKpa: 80, autoRaiseFreeboard: true, enforceCpheeoSwd: true });
      const g = d.geometry, s = d.staging, t = s.twoMass, at = `${kl} KL zone ${zone}`, near = (a, b, tol, what) => assert(Math.abs(a / b - 1) < tol, `${at}: ${what} ${a}, by hand ${b}`);
      const Sa = t.Ti_full <= 0.55 ? 2.5 : 1.36 / Math.min(4, t.Ti_full);
      near(t.Ah_i_full, Math.max(least[zone], (Zf[zone] / 2) * (1.5 / 3) * Sa), 0.01, 'impulsive coefficient');
      const x = 3.68 * t.hByD;
      near(t.mcByM, (0.23 * Math.tanh(x)) / t.hByD, 0.01, 'convective mass');
      near(t.Tc_full, 2 * Math.PI * Math.sqrt(g.D_in / (9.81 * 3.68 * Math.tanh(x))), 0.01, 'convective period');
      assert(s.pdCol > 1 && s.pdOtm > 1 && s.pdCol < 1.25, `${at}: sway factor ${s.pdCol}`);
      assert.strictEqual(s.evShare > 0, zone === 'IV' || zone === 'V', `${at}: vertical shaking`);
      assert((s.column.Pu_leeward_kN * 4000) / (Math.PI * g.colDiaMm ** 2) <= 0.4 * 30, `${at}: axial stress`);
      assert(s.brace.stirrups.endMm <= Math.min((g.braceD - 55) / 4, 6 * s.brace.bars.dia, 100), `${at}: links of the brace @ ${s.brace.stirrups.endMm}`);
    }
    const w = Intze.designIntzeTank({ capacityKl: 500, stagingM: 20, seismicZone: 'II', soilType: 'II', sbcKpa: 80, windSpeedMs: 47 }).staging.wind;
    assert(Math.abs(w.VzStag - 47 * 1.07 * 1.07) < 0.02, `wind at 20 m: ${w.VzStag}`);
  },
  'the tank stands by statics and IS 3370: water shared once, minimum steel on each face, hoop tension within limits'() {
    const I = WATER ? require('../src/water/engine/intze/intze.js') : null;
    const area = (b) => (Math.PI * b.dia * b.dia) / 400 * (1000 / b.spacingMm);
    [100, 500, 1000, 2500, 3500, 5000].forEach((capacityKl) => ['III', 'IV'].forEach((seismicZone) => {
      const d = I.designIntzeTank({ capacityKl, stagingM: 20, seismicZone, sbcKpa: 80, autoRaiseFreeboard: true, enforceCpheeoSwd: true });
      const g = d.geometry, m = d.membrane, at = `${capacityKl} KL, zone ${seismicZone}`;
      // Water above the cone: the ring between its two inner edges, by thin rings
      const s = require('../src/water/engine/intze/cad_primitives.js').getLevelsAndShapes(d), r1 = s.xConeInBot, r2 = s.xConeInTop, tan = (s.zConeInTop - s.zConeInBot) / (r2 - r1), n = 2000;
      let w = 0;
      for (let i = 0; i < n; i++) { const r = r1 + ((r2 - r1) * (i + 0.5)) / n; w += 2 * Math.PI * r * ((r2 - r1) / n) * 10 * (s.FSL - s.zConeInTop + (r2 - r) * tan); }
      assert.ok(Math.abs(m.cone.water_kN / w - 1) < 0.01, `${at}: water on the cone ${m.cone.water_kN}, by rings ${w.toFixed(0)}`);
      // The capacity is the water inside the section as it is drawn, by thin slices, and not less than asked for
      const at2 = (z) => (z < s.zConeInTop ? r1 + (z - s.zConeInBot) / tan : z < s.B2_top ? s.xInnerWallBot : Math.min(s.R, s.xInnerWallBot + (s.R - s.xInnerWallBot) * (z - s.B2_top) / (s.zTaper - s.B2_top)));
      let kl = 0;
      for (let i = 0; i < n; i++) { const z = s.zConeInBot + ((s.FSL - s.zConeInBot) * (i + 0.5)) / n, q = s.Rb2 ** 2 - (z - s.zc2) ** 2; kl += Math.PI * (at2(z) ** 2 - (q > 0 ? q : 0)) * (s.FSL - s.zConeInBot) / n; }
      assert.ok(Math.abs(g.actualCapKl / kl - 1) < 0.001 && kl > capacityKl * 0.9995, `${at}: capacity ${g.actualCapKl}, drawn ${kl.toFixed(1)}`);
      const L = Math.PI * g.D_in, need = (t) => (0.28 + 0.14 * Math.max(0, Math.min(1, (L - 14) / 14))) * Math.min(t / 2, 250) / 10;
      [['wall outer', m.wallVertOuter, g.tWallBot], ['wall inner', m.wallVertInnerBot, g.tWallBot], ['cone outer', m.cone.meridOuter, g.tConeTop], ['cone inner', m.cone.meridInner, g.tConeTop]]
        .forEach(([name, b, t]) => assert.ok(area(b) >= need(t) - 0.02, `${at}: ${name} ${area(b).toFixed(2)} of ${need(t).toFixed(2)} cm2/m`));
      m.wallBands.forEach((b) => assert.ok(b.astProvCm2 >= 2 * need(b.thickMm) * (b.zToMm - b.zFromMm) / 1000 - 0.02, `${at}: hoops of wall band ${b.band}`));
      assert.ok(m.cone.stressMpa <= 1.5 && m.balcony.stressMpa <= 1.5 && d.checks.ringStressMpa <= 1.5, `${at}: hoop tension`);
      assert.deepStrictEqual(I.failedChecks(d), [], at);
    }));
  },
  'the outer bar of the cone lies in the concrete and ends in the ring girder'() {
    const { getLevelsAndShapes } = WATER ? require('../src/water/engine/intze/cad_primitives.js') : null;
    const inside = (p, poly) => poly.reduce((c, a, i) => { const b = poly[(i + 1) % poly.length]; return (a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0] ? !c : c; }, false);
    const off = (p, poly) => Math.min(...poly.map((a, i) => { const b = poly[(i + 1) % poly.length], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); }));
    ['III', 'IV', 'V'].forEach((seismicZone) => [100, 300, 500, 750, 1000, 1500, 2000, 2700, 3000, 3500, 4000, 5000].forEach((kl) => {
      const d = Intze.designIntzeTank({ capacityKl: kl, stagingM: 20, sbcKpa: 100, seismicZone, enforceCpheeoSwd: true, autoRaiseFreeboard: true }), s = getLevelsAndShapes(d), bar = s.coneOuterBar, up = (p, z) => [[p[0][0], z], ...p], at = `${kl} KL, zone ${seismicZone}`;
      for (const line of [bar, up(s.wallOuterFoot, s.B2_top), up(s.wallInnerFoot, s.B2_top)]) for (let i = 1; i < line.length; i++) for (let k = 0; k <= 40; k++) {
        const p = [0, 1].map((c) => line[i - 1][c] + (line[i][c] - line[i - 1][c]) * k / 40);
        assert(inside(p, s.out) && off(p, s.out) >= 0.0375, `${at}: bar at ${p.map((v) => v.toFixed(3))}, cover ${off(p, s.out).toFixed(3)}`);
      }
      assert(s.coneRingShortM <= 0.001 && Math.hypot(s.xo3 - bar[3][0], bar[3][1] - (bar[2][1] + (s.xo3 - bar[2][0]) * (bar[3][1] - bar[2][1]) / (bar[3][0] - bar[2][0]))) >= s.ldM(d.membrane.cone.meridOuter.dia) - 0.001 && Math.abs(Math.hypot(s.xConeInBot - s.outX(s.zConeInBot), 0) * s.coneNx / s.tConeB - 1) < 0.12 && s.tConeT >= s.tConeB && bar[bar.length - 1][0] < s.r0, `${at}: root ${s.coneRootM.toFixed(3)}`);
      assert(d.bbs.some((b) => /Meridional, outer/.test(b.element) && Math.abs(b.cutLenM - bar.reduce((a, p, i) => a + (i ? Math.hypot(p[0] - bar[i - 1][0], p[1] - bar[i - 1][1]) : 0), 0)) < 0.35), at);
    }));
  },
  'a PRV or pump goes into the pipe, which keeps its length'() {
    ['valve', 'pump'].forEach((type) => [false, true].forEach((turned) => {
      const net = Samples.getSample('water_gravity'), p = net.links.find((l) => l.type === 'pipe' && net.nodes.find((n) => n.id === l.from).type === 'junction');
      const len = p.length, count = net.links.length, up = turned ? p.to : p.from, down = turned ? p.from : p.to;
      const total = () => net.links.reduce((s, l) => s + (l.type === 'pipe' ? l.length : 0), 0), before = total();
      const n = Layout.insertInPipe(net, p.id, { id: 'X', type, label: 'X', valveType: 'PRV', setting: 20, diameter: p.diameter, designFlow: 45, designHead: 30 }, down);
      const x = net.links.find((l) => l.id === 'X');
      assert(n && p.length === len && total() === before && net.links.length === count + 1);
      assert.deepStrictEqual([x.from, x.to], type === 'pump' ? [up, n.id] : [n.id, down]);
      assert(!net.links.some((l) => l !== x && [l.from, l.to].includes(up) && [l.from, l.to].includes(down)), 'no way round it');
      assert(Solver.solveNetwork(net).ok);
    }));
  },
  'a suggested PRV brings the pressure below it to its setting'() {
    const net = Samples.getSample('water_gravity'), night = JSON.parse(JSON.stringify(net));
    night.nodes.forEach((n) => { if (n.demand) n.demand *= 0.3; });
    const sug = Design.suggestBridgePRVs(night, Solver.solveNetwork(night), { maxPressureM: 28, minPressureM: 17 })[0];
    assert(sug && sug.downId);
    Layout.insertInPipe(night, sug.linkId, { id: 'V', type: 'valve', label: 'V', valveType: 'PRV', setting: sug.recommendedSettingM, diameter: 150 }, sug.downId);
    const p = Solver.solveNetwork(night).nodeResults[sug.downId].pressure;
    assert(Math.abs(p - sug.recommendedSettingM) < 0.5, `${p} for ${sug.recommendedSettingM}`);
  },
  'own demands are known from those of the population, through undo too'() {
    const st = State.store;
    st.module = 'water'; st.network = State.ensureNetworkArrays(Samples.getSample('water_gravity')); State.resetPopulation('sample');
    assert.strictEqual(State.ownLoads(8), null, 'demands of a drawing or a sample are not typed ones');
    const js = () => st.network.nodes.filter((n) => n.type === 'junction'), Pop = require(`../src/${APP}/engine/common/population.js`);
    Object.assign(js()[0], { demand: 4, demandOwn: true });
    assert(State.ownLoads(8).count === 1 && !State.ownLoads(8).kept, 'one typed by hand');
    State.keepOwnLoads(8); assert(State.ownLoads(8).kept && !State.ownLoads(9).kept, 'asked again when the population asks for something else');
    st.network.nodes.push({ id: 'NEW', type: 'junction', x: 1, y: 1, demand: 0.25 }); assert(State.ownLoads(8).kept, 'a junction added on the map changes nothing');
    State.snapshotNetwork();
    Pop.applyNodalDemands(st.network, { demands: Object.fromEntries(js().map((n) => [n.id, 3])) }); State.markLoads();
    assert.strictEqual(State.ownLoads(8), null);
    State.undo(); assert(State.ownLoads(8), 'after undo the typed one is back');
    // Zoning shares out the people by itself and leaves the demands of the junctions alone
    const before = JSON.stringify(js().map((n) => n.demand)), loads = Object.fromEntries(js().map((n, i) => [n.id, i < 2 ? 50 : 1]));
    const z = Zoning.runWaterZoning(st.network, Object.assign(State.defaultWaterCriteria(), { totalPop: 60000, totalDemandMld: 9, loads }));
    assert(z.ok && Math.abs(z.zones.reduce((q, k) => q + k.demandMld, 0) - 9) < 0.1 && JSON.stringify(js().map((n) => n.demand)) === before);
    const people = z.zones.filter((k) => js().slice(0, 2).some((n) => z.nodeZone[n.id] === k.zoneId)).reduce((q, k) => q + k.pop, 0);
    assert(people > 60000 * 0.9, `the two heavy junctions have nearly everybody: ${people}`);
  },
  'a changed limit makes design and zoning out of date'() {
    const st = State.store;
    State.resetCriteria(); State.setDesign({ ok: true }); State.setZoning({ ok: true, zones: [] });
    assert(!State.designIsStale() && !State.zoningIsStale() && State.waterDesignState() === 'current');
    st.waterCriteria.minPressureM = 22; assert(State.designIsStale() && State.waterDesignState() === 'outdated');
    st.waterCriteria.minPressureM = 17; assert(!State.designIsStale());
    st.waterCriteria.maxOzPop = 20000; assert(State.zoningIsStale() && !State.designIsStale());
    State.setDesign(null); assert.strictEqual(State.waterDesignState(), 'missing');
  },
  'filling hours over midnight'() {
    const h = Zoning.parseFillingWindows('22-5');
    assert.deepStrictEqual(h.map((v, i) => (v ? i : -1)).filter((i) => i >= 0), [0, 1, 2, 3, 4, 22, 23]);
    assert.deepStrictEqual(Zoning.parseFillingWindows('5-12, 13-22').filter(Boolean).length, 16);
    assert.strictEqual(Zoning.parseFillingWindows('0-24').filter(Boolean).length, 24);
    assert(Zoning.fillingWindowsOk('22-5') && !Zoning.fillingWindowsOk('night') && !Zoning.fillingWindowsOk('5-12, x'));
  },
  'a simulation says whether it passes'() {
    const run = Sim.runSimulation(Samples.getSample('water_gravity'), { mode: 'eps', epsHours: 24, pattern: State.defaultDrawOffPattern(), peakFactor: 6 });
    const v = Sim.verdict(run, { minP: 17, maxP: 28 });
    assert(run.ok && !v.pass && v.reasons.length && v.reasons.every((r) => r.hi && r.en));
    assert(Sim.verdict({ loadCases: [{ name: 'Average', ok: true, minP: 18, maxP: 25, res: {} }] }, { minP: 17, maxP: 28 }).pass);
    assert(/ m Min</.test(Sim.buildSimChartSVG(run, 22)) && /22 m Min/.test(Sim.buildSimChartSVG(run, 22)));
  },
  'the water DPR says when there is no design'() {
    const net = Samples.getSample('water_gravity'), at = (s) => Dpr.computeWaterDpr(net, null, null, {}, 'T', s);
    assert(/NOT A FINAL COST/.test(at('missing').notes[0].en) && /NOT A FINAL COST/.test(at('outdated').notes[0].en) && at('current').notFinal === 0);
    assert(Dpr.buildWaterDprXlsx(at('missing')).length > 1000);
  }
};
tests['the open work comes back after an update, and no saved project is overwritten'] = () => {
  const mem = new Map(); let room = Infinity;
  global.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), removeItem: (k) => mem.delete(k),
    setItem: (k, v) => { if (String(v).length > room) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; } mem.set(k, String(v)); } };
  const st = State.store;
  st.module = APP; st.network = State.ensureNetworkArrays(Samples.getSample(SAMPLE)); st.projectName = 'Town'; State.resetPopulation('sample');
  assert.strictEqual(State.openKept(), null);
  State.saveCurrentProject('Town'); State.markWorkClean();
  const was = st.network.links[0].length; st.network.links[0].length = was + 50; st.activeTab = 'design';
  assert(State.keepForUpdate('1.0.0').ok);
  assert.strictEqual(State.listSavedProjects().Town.network.links[0].length, was, 'the saved project is as it was');
  st.network = State.ensureNetworkArrays({ nodes: [], links: [] }); st.projectName = 'x'; st.activeTab = 'project';
  const kept = State.openKept();
  assert(kept.unsaved && kept.tab === 'design' && kept.from === '1.0.0' && st.projectName === 'Town' && st.network.links[0].length === was + 50);
  State.dropKept(); assert.strictEqual(State.openKept(), null);
  room = 10; assert(!State.keepForUpdate('1.0.0').ok, 'nothing could be kept: the update must not start');
  delete global.localStorage;
};
// Projects as files: the desktop commands, played by a map of files
const flow = async () => {
  const root = globalThis, mem = new Map(), files = new Map(); let copy = null, dead = null;
  root.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const cmds = {
    list_projects: () => ({ folder: 'D:/p', projects: [...files].map(([name, f]) => ({ name, module: APP, saved_at_ms: f.at || 1 })), error: null }),
    save_project: ({ name, text, overwrite, savedAtMs }) => { if (files.has(name) && !overwrite) return { ok: false, exists: true, name }; files.set(name, { text, at: savedAtMs }); return { ok: true, name }; },
    read_project: ({ name }) => (files.has(name) ? { ok: true, name, text: files.get(name).text } : { ok: false, error: 'none' }),
    rename_project: ({ name, to }) => { if (files.has(to)) return { ok: false, exists: true, name: to }; files.set(to, files.get(name)); files.delete(name); return { ok: true, name: to }; },
    keep_unsaved_work: ({ text }) => { copy = text; return { ok: true }; },
    find_unsaved_work: () => (dead ? { ok: true, name: '1_1', text: dead } : { ok: false }),
    forget_unsaved_work: () => { dead = null; return true; }
  };
  const wl = root.WL = root.WL || {}, uiWas = wl.UI;
  wl.State = State; wl.Intze = Intze; wl.UI = { getTauriInvoke: () => async (c, a) => cmds[c](a || {}) };
  const P = require(`../src/${APP}/core/projects.js`), st = State.store;
  const start = (name) => { st.module = APP; st.network = State.ensureNetworkArrays(Samples.getSample(SAMPLE)); st.projectName = name; State.resetPopulation('sample'); State.resetCriteria(); State.resetAnalysisState(); State.clearProjectWork(); State.markWorkClean(); };
  try {
    // Old projects, saved inside the app without rates, become files once, with their date and the rates of the day
    start('Old'); State.saveCurrentProject('Old');
    const stored = JSON.parse(mem.get(State.STORAGE_KEYS.projects)); delete stored.Old.sor; stored.Old.savedAt = '2026-12-01T00:00:00.000Z'; mem.set(State.STORAGE_KEYS.projects, JSON.stringify(stored));
    assert.strictEqual((await P.list()).projects[0].savedAt, Date.parse('2026-12-01T00:00:00.000Z'));
    assert(files.get('Old').text.startsWith(`{"waterliteModule":"${APP}"`) && mem.has(State.STORAGE_KEYS.projects), 'the old store is left alone');
    files.delete('Old'); await P.list(); assert(!files.has('Old'), 'only once'); files.set('Old', { text: JSON.stringify(State.recordFile(stored.Old)) });
    const LIST = WATER ? 'pipeRates' : 'sewerRates', first = (State.defaultSor()[LIST] || {})[200], RATE = WATER ? 'ohtRatePerKl' : 'spsUnitRate', rate = State.defaultSor()[RATE]; assert(rate > 0);
    // Rates, loads and tanks belong to the project
    start('New'); const sor = JSON.parse(JSON.stringify(st.sor)); sor[RATE] = rate + 1000; sor[LIST] = { 200: 999 }; State.saveCustomSor(sor);
    const j = st.network.nodes.find((n) => n.type === 'junction'); if (WATER) st.sim.fireNodes.push({ nodeId: j.id, label: j.label, lps: 15 }); else j.demand += 1;
    const inputs = { capacityKl: 1000, stagingM: 20, sbcKpa: 120 }; if (WATER) st.intze.designedTanks.T = Object.assign(Intze.designIntzeTank(inputs), { madeFrom: JSON.stringify(inputs) });
    assert(State.hasUnsavedWork() && (await P.save('New')).ok && !State.hasUnsavedWork());
    (await P.read('Old')).apply(); State.markWorkClean();
    assert(st.sor[RATE] === rate && (st.sor[LIST] || {})[200] === first && (!WATER || !st.sim.fireNodes.length && !Object.keys(st.intze.designedTanks).length) && st.projectKey === 'Old', 'nothing leaks in');
    st.sor.gstPct = 12; State.saveCustomSor(st.sor);
    start('Third'); assert.deepStrictEqual([st.sor[RATE], st.sor.gstPct, st.sor[LIST]], [rate + 1000, 12, { 200: 999 }], 'a new project takes what was changed last, not the old project\'s other rates');
    (await P.read('New')).apply(); State.markWorkClean();
    assert(st.sor[RATE] === rate + 1000 && st.sor.gstPct === 18 && st.sor[LIST][200] === 999); if (WATER) assert(st.sim.fireNodes[0].lps === 15);
    if (WATER) assert(st.intze.designedTanks.T.totals.totalConcM3 > 0 && st.intze.designedTanks.T.madeFrom === JSON.stringify(inputs), 'the tank is designed again');
    // Another project's name is not taken without asking; the own name is
    assert((await P.save('Old')).exists && st.projectName === 'New' && (await P.save('new')).ok && (await P.save('Old', true)).ok && st.projectKey === 'Old');
    assert((await P.rename('Old', 'New')).exists && (await P.rename('Old', 'Town')).ok && st.projectName === 'Town');
    // The copy of unsaved work: only while there is any; found again; the project file is as it was
    assert(await P.autosave() && copy === null);
    st.network.links[0].length = 4321; const file = files.get('Town').text;
    assert(await P.autosave() && JSON.parse(copy).record.network.links[0].length === 4321 && files.get('Town').text === file);
    dead = copy; start('Sample');
    const kept = await P.findKept(); State.openKept(kept.copy);
    assert(!kept.copy.from && st.network.links[0].length === 4321 && st.projectKey === 'Town'); await kept.forget(); assert(dead === null);
    assert((await P.save()).ok && copy === null && JSON.parse(files.get('Town').text).links[0].length === 4321);
    // Edited while it is being written: still unsaved
    const slow = P.save(); await Promise.resolve(); st.network.links[0].length = 1; await slow; assert(State.hasUnsavedWork());
    // The town's list and the factors go with the project; one from before grows as it did
    st.population.town = require(`../src/${APP}/engine/common/town_wards.js`).clean({ name: 'Sampleton', year: 2021, rows: [{ no: '21A', name: 'New', pop: 5 }] });
    Object.assign(st.population, { growth: { core: [1, 1.1, 1.2] }, wardYear: 2021 }); st.population.wards[0].no = '21A';
    await P.save(); const old = JSON.parse(files.get('Town').text); delete old.waterliteProject.population.wardGrowth; files.set('Before', { text: JSON.stringify(old) });
    State.resetPopulation('blank'); (await P.read('Town')).apply();
    assert.deepStrictEqual([st.population.town.rows[0].no, st.population.growth.core[2], st.population.wardYear, st.population.wards[0].no, st.population.wardGrowth], ['21A', 1.2, 2021, '21A', 'character']);
    (await P.read('Before')).apply(); assert.strictEqual(st.population.wardGrowth, 'town'); (await P.read('Town')).apply();
    files.set('Bad', { text: '{"nodes":5}' }); assert(!(await P.read('Bad')).ok);
    console.log('  [PASS] projects are files with their own rates, loads and tanks; unsaved work is kept');
  } finally { wl.UI = uiWas; delete root.localStorage; }
};
// Wards by character, balanced over the whole town (the figures of the same case worked out by hand)
tests['a ward grows by its character and the whole town adds up to the projection'] = () => {
  const P = require(`../src/${APP}/engine/common/population.js`), T = require(`../src/${APP}/engine/common/town_wards.js`), near = (a, b, e) => assert(Math.abs(a - b) <= (e || 1e-9), `${a} is not ${b}`);
  const people = { core: 100000, high: 100000, medium: 100000, low: 100000 }, g = P.growthOf(null);
  assert.deepStrictEqual([g.core, g.high, g.medium], [[1.02, 1.25, 1.5], [1.04, 1.4, 1.85], [1.06, 1.63, 2.45]]);
  P.farOpenBalance(people, g, [1.1, 1.6, 2.4]).factors.forEach((x, i) => near(x, [1.28, 2.12, 3.8][i])); // 2.4 x 4 - 1.5 - 1.85 - 2.45
  assert.deepStrictEqual([P.farOpenBalance(people, g, [1, 1, 1]).error, P.farOpenBalance(Object.assign({}, people, { low: 0 }), g, [1, 2, 3]).error], ['high', 'none']);
  const fit = P.growthOf(P.fitGrowth(people, [1.03, 1.2, 1.4])), b = P.farOpenBalance(people, fit, [1.03, 1.2, 1.4]); assert(!b.below && !b.slow);
  const rows = [['1', 'Old Bazar', 60000, 60], ['2', 'Hill Side', 40000, 100], ['3', 'Lake View', 40000, 160], ['21A', 'New Fields', 60000, 900]].map(([no, name, pop, areaHa]) => ({ no, name, pop, households: 10, areaHa, census: null, character: '' }));
  const town = T.clean({ name: 'Sampleton', year: 2021, rows });
  const st = { module: APP, [WATER ? 'waterCriteria' : 'sewerCriteria']: WATER ? State.defaultWaterCriteria() : State.defaultSewerCriteria(), population: Object.assign(State.defaultPopulation(), { selectedMethod: 'geometrical', town, wardYear: 2021, census: [{ year: 2001, pop: 100000 }, { year: 2011, pop: 140000 }, { year: 2021, pop: 200000 }] }) };
  const forecast = (names, more) => { Object.assign(st.population, { wards: town.rows.filter((w) => names.includes(w.name)).map((w) => T.fill({ no: '', name: '', pctCovered: 100 }, w)) }, more); return P.projectForecast(st); };
  const all = forecast(rows.map((r) => r.name)), one = all.chosen.projectUlt; near(one, all.chosen.ultimate, 10);
  // A ward has the same people in every project of the town
  const low = all.wards.rows[3].ultPop; assert.strictEqual(forecast(['New Fields']).wards.rows[0].ultPop, low); near(forecast(['Old Bazar']).chosen.projectUlt, 90000, 5);
  // Projects from before: all wards alike, as they were
  const alike = forecast(['Old Bazar'], { wardGrowth: 'town' }); near(alike.chosen.projectUlt, 60000 * alike.chosen.ratioToLast, 35); assert(alike.chosen.projectUlt > 100000);
  // The loads on the map follow the grown people of the ward drawn there
  const pf = forecast(['Old Bazar', 'New Fields'], { wardGrowth: 'character' }), sq = (x) => [{ x, y: 0 }, { x: x + 100, y: 0 }, { x: x + 100, y: 100 }, { x, y: 100 }];
  const net = { nodes: [{ id: 'A', type: 'junction', x: 50, y: 50 }, { id: 'B', type: 'junction', x: 250, y: 50 }], links: [], wardsPoly: [{ id: 'p1', name: 'x', pop: 0, points: sq(0) }, { id: 'p2', name: 'New Fields', pop: 0, points: sq(200) }] };
  st.population.wards[0].poly = 'p1'; const again = P.projectForecast(st), d = P.loadsFor(net, st.population, Object.assign({}, again, { networkMld: { base: 8.64, inter: 8.64, ult: 8.64 } }), 8.64).make().demands; // the water app takes the first, the sewer app the second
  near(d.B / d.A, again.wards.rows[1].ultPop / again.wards.rows[0].ultPop, 0.01); assert(pf.designPopUlt === again.designPopUlt);
};
tests['a ward list is found by number and name, and nothing is filled on a number alone'] = () => {
  const T = require(`../src/${APP}/engine/common/town_wards.js`);
  const list = T.parseRows([['WARDWISE POPULATION AND AREA'], ['Sl. No', 'Name of ULB', 'No of ward', 'name of ward', 'population in Year 2025', '', 'Eq.area (IN HECTARE)', 'Census Population 2011', 'Density', 'Character'], ['', '', '', '', 'Total', 'house hold'],
    ['1', 'Sampleton', '1.0', 'Old Bazar', '37,040', '7000', '50', '30000', '', 'Proximal Developed'], ['2', '', '2', 'Lake View', 'many', '', '10', '', '', 'odd'], ['3', '', '2', 'Lake View', '5', '', '', '', '', ''], ['', '', '', 'Total', '37045']], 'x.xlsx');
  assert.deepStrictEqual([list.name, list.year, list.rows.length, list.rows[0].no, list.rows[0].pop, list.rows[0].households, list.rows[0].character, list.rows[1].pop, list.notes.length], ['Sampleton', 2025, 2, '1', 37040, 7000, 'core', null, 4]);
  const wards = [{ no: 9, name: 'old bazar', pop: 100 }, { no: 2, name: 'Ward 2', pop: 5 }, { no: 7, name: 'Else', pop: 1 }], r = T.fillAll(T.clean(list), wards);
  assert.deepStrictEqual([r.filled, r.changed.length, r.byNumber.length, r.missing, wards[0].pop, wards[1].pop], [1, 1, 1, ['Else'], 37040, 5]);
  assert.strictEqual(T.parseRows([['a', 'b']], 'x'), null); assert.strictEqual(T.clean({ rows: 'x' }), null);
};
tests['new zones go from one side of the town to the other'] = () => {
  const town = (nx, ny, gl) => {
    const nodes = [], links = [];
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const id = `J${x}_${y}`;
      nodes.push({ id, type: 'junction', label: id, x: x * 50, y: y * 50, elevation: gl(x), demand: 0.05 });
      if (x) links.push({ id: `H${id}`, type: 'pipe', from: `J${x - 1}_${y}`, to: id, length: 50, diameter: 110, status: 'open' });
      if (y) links.push({ id: `V${id}`, type: 'pipe', from: `J${x}_${y - 1}`, to: id, length: 50, diameter: 110, status: 'open' });
    }
    return { nodes, links, barriers: [], crossings: [], zonePolys: [] };
  };
  const run = (net, totalPop, more) => Zoning.runWaterZoning(net, Object.assign(State.defaultWaterCriteria(), { zoningMode: 'tank', totalPop }, more));
  const whole = (net, z) => z.zones.forEach((q) => {
    const ids = new Set(net.nodes.filter((n) => z.nodeZone[n.id] === q.zoneId).map((n) => n.id)), stack = [ids.values().next().value];
    ids.delete(stack[0]);
    while (stack.length) { const v = stack.pop(); net.links.forEach((l) => { const o = l.from === v ? l.to : l.to === v ? l.from : null; if (ids.delete(o)) stack.push(o); }); }
    assert.strictEqual(ids.size, 0, `${q.zoneId} is in one piece`);
  });
  // Flat: full zones, then the last two alike instead of a tiny one
  const net = town(40, 12, () => 100), z = run(net, 115000), pops = z.zones.map((q) => q.pop).sort((a, b) => a - b);
  assert.strictEqual(z.growWay, 'side'); assert.strictEqual(z.zoneCount, 3); whole(net, z);
  assert(pops[2] <= 50000 && pops[2] > 45000 && pops[0] > pops[1] * 0.75, pops.join()); assert(Math.abs(pops.reduce((a, b) => a + b, 0) - 115000) <= 3);
  // Every zone but the first and last lies between its neighbours: no zone is spread around another
  const mid = z.zones.map((q) => { const xs = net.nodes.filter((n) => z.nodeZone[n.id] === q.zoneId).map((n) => n.x); return xs.reduce((a, b) => a + b, 0) / xs.length; }).sort((a, b) => a - b);
  assert(mid[1] - mid[0] > 350 && mid[2] - mid[1] > 350, mid.join());
  // Slope: dGL closes a zone before the people limit does; and the old way is still there for a comparison
  const hill = town(40, 12, (x) => 100 + x * 14 / 39), h = run(hill, 90000); whole(hill, h);
  assert(h.zones.every((q) => q.glSpread <= 6.31 && q.pop <= 50000) && h.zoneCount >= 3, JSON.stringify(h.zones.map((q) => [q.pop, q.glSpread])));
  assert.strictEqual(run(net, 115000, { oneSide: false }).growWay, '');
};
// Maps, sections and files that go out of the app
const Geo = require(`../src/${APP}/core/geo.js`), Pdf = require(`../src/${APP}/io/pdf_writer.js`), Kml = require(`../src/${APP}/io/kml_io.js`), Dxf = require(`../src/${APP}/io/dxf_writer.js`);
const pdfText = (net, res, o) => Buffer.from(Pdf.exportGeoPDF(net, res, o)).toString('latin1');
/** Two streets of a mock town from a tank (water) or to an outfall (sewer). */
const streets = () => {
  const net = { name: 'Mock', formula: WATER ? 'HW' : 'MANNING', settings: {}, nodes: [], links: [] };
  for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) {
    net.nodes.push({ id: `n${i}_${j}`, label: `J${i}-${j}`, type: 'junction', x: i * 90, y: j * 90, elevation: 100, demand: 0.5 });
    const pipe = (from) => net.links.push({ id: `${from}>${i}_${j}`, label: `P${net.links.length + 1}`, type: 'pipe', from, to: `n${i}_${j}`, length: 90, diameter: WATER ? (j ? 110 : 160) : (j ? 200 : 250), material: WATER ? 'HDPE' : 'RCC NP3', roughness: 145, status: 'open' });
    if (i) pipe(`n${i - 1}_${j}`); if (j) pipe(`n${i}_0`);
  }
  net.nodes.push(WATER ? { id: 'T', label: 'OHT-1', type: 'tank', x: -40, y: 0, elevation: 120.5, groundGl: 100, stagingM: 20.5, minLevel: 0.8, initialLevel: 3.5, maxLevel: 5, diameter: 10, ohtCapKl: 400, zone: 'OZ-1', isExisting: false }
    : { id: 'T', label: 'STP', type: 'outfall', x: -40, y: 0, elevation: 99 });
  net.links.push({ id: 'main', label: 'M1', type: 'pipe', from: 'T', to: 'n0_0', length: 40, diameter: WATER ? 200 : 300, material: WATER ? 'DI K-9' : 'RCC NP3', roughness: 140, status: 'open' });
  return State.ensureNetworkArrays(net);
};
const PLACE = { enabled: true, mode: 'anchor', zone: 43, hemi: 'N', anchorLat: 20, anchorLng: 75, canvasOriginX: 0, canvasOriginY: 0, metersPerCanvasPx: 1, rotationDeg: 0, shiftEasting: 0, shiftNorthing: 0 };

tests['a network whose place is not known is not given one'] = () => {
  const net = streets(), easting = (text) => Math.max(...[...text.matchAll(/\n\s*10\r?\n([-\d.]+)/g)].map((m) => Number(m[1])));
  const check = (known) => {
    const pdf = pdfText(net, null, { title: 'Mock' }), kml = Kml.exportKML(net, null, null), dxf = Dxf.exportPlanDXF(net, null, { georefUtm: true });
    assert.strictEqual(pdf.includes('/Subtype /GEO'), known); assert.strictEqual(/UTM Zone 43N/.test(pdf), known);
    assert.strictEqual(/NOT GEOREFERENCED/.test(pdf), !known); assert.strictEqual(/PLACE NOT KNOWN/.test(kml), !known);
    assert.strictEqual(easting(dxf) > 100000, known, `greatest X of the plan: ${easting(dxf)}`);
  };
  check(false);
  net.georef = net.geo = Geo.createDefaultGeo(net); check(false); // what the screen or an older version wrote into the project
  assert(Geo.placeKnown(Object.assign({}, net.geo, { locked: true })) && Geo.placeKnown(Object.assign({}, net.geo, { shiftEasting: 40 })), 'put there by the user');
  net.georef = net.geo = Object.assign({}, PLACE); check(true);
  const at = Geo.canvasToGeo(0, 0, Geo.geoOf(net)); assert(Math.abs(at.lat - 20) < 1e-6 && Math.abs(at.lng - 75) < 1e-6);
};
tests['the PDF map has its sizes and a legend'] = () => {
  const net = streets(), pdf = () => pdfText(net, null, { title: 'Mock' }), sizes = WATER ? ['HDPE 110 mm', 'HDPE 160 mm', 'DI K-9 200 mm'] : ['RCC NP3 200 mm', 'RCC NP3 250 mm', 'RCC NP3 300 mm'];
  sizes.forEach((z) => assert(pdf().includes(`(${z}) Tj`), z));
  assert(new RegExp(`Tm \\(${WATER ? 160 : 250}\\) Tj`).test(pdf()), 'the size stands at the pipes');
  assert(pdf().includes(`(${(net.links.filter((l) => l.diameter === (WATER ? 160 : 250)).reduce((q, l) => q + l.length, 0) / 1000).toFixed(2)} km) Tj`), 'length of a size');
  if (!WATER) return;
  assert(!/Tube well|RISING MAINS/.test(pdf()));
  net.tubewells = [{ id: 'w1', label: 'TW-1', x: 200, y: -60, role: 'working' }, { id: 'w2', label: 'TW-2', x: 300, y: 160, role: 'standby' }];
  net.risingMains = [{ id: 'r1', label: 'RM-1', material: 'DI K-9', diameterMm: 200, lengthM: 260, points: [{ x: 200, y: -60 }, { x: -40, y: 0 }] }];
  ['TW-1', 'TW-2', 'Tube well \\(working\\)', 'Tube well \\(standby\\)', 'RISING MAINS \\(tube well to tank\\)', 'Overhead tank / source', '0.26 km'].forEach((t) => assert(pdf().includes(`(${t}) Tj`), t));
};
tests['the PDF map shows the flow, points as junctions and the size of a pipe with bends'] = () => {
  if (!WATER) return;
  const net = streets(), flow = (q) => ({ linkResults: Object.fromEntries(net.links.map((l) => [l.id, { flowLps: q }])) });
  const heads = (res) => [...pdfText(net, res, { title: 'Mock' }).matchAll(/rg ([-\d.]+) ([-\d.]+) m ([-\d.]+) ([-\d.]+) l [-\d.]+ [-\d.]+ l ([-\d.]+) ([-\d.]+) l h f/g)].map((m) => m.slice(1).map(Number));
  assert.strictEqual(heads(null).length, 0); assert(!/Flow direction/.test(pdfText(net, null, {})));
  const there = heads(flow(2)), back = heads(flow(-2)), main = (h) => h.filter((q) => Math.abs(q[1] - (q[3] + q[5]) / 2) < 0.02).map((q) => Math.sign(q[0] - (q[2] + q[4]) / 2));
  assert.strictEqual(there.length, net.links.length + 1, 'one a pipe, one in the legend');
  assert(main(there).every((d) => d === 1) && main(back).filter((d) => d === -1).length === main(back).length - 1, 'the head turns with the flow');
  const shut = net.links[3]; shut.status = 'closed'; assert.strictEqual(heads(flow(2)).length, net.links.length); shut.status = 'open';
  assert(!/0\.08 0\.50 0\.24 rg\n[^\n]* re f/.test(pdfText(net, null, {})), 'no squares');
  // A street drawn in many short pieces has its size like a straight one
  const names = () => (pdfText(net, null, {}).match(/Tm \(\d+\) Tj/g) || []).length, straight = names(), at = new Map(net.nodes.map((n) => [n.id, n]));
  net.links.forEach((l) => { const a = at.get(l.from), b = at.get(l.to); l.vertices = Array.from({ length: 61 }, (_, i) => ({ x: a.x + (b.x - a.x) * i / 60, y: a.y + (b.y - a.y) * i / 60 })); });
  assert.strictEqual(names(), straight); assert.strictEqual(straight, net.links.length);
};
tests['the PDF map on every sheet: its place on earth, the page that suits it, and what was asked for'] = () => {
  if (!WATER) return;
  const net = streets(); net.georef = net.geo = Object.assign({}, PLACE);
  const numbers = (text, re) => text.match(re)[1].trim().split(/\s+/).map(Number), first = net.nodes[0], there = Geo.canvasToGeo(first.x, first.y, Geo.geoOf(net)), scales = [];
  ['A3', 'A2', 'A1', 'A0'].forEach((sheet) => ['portrait', 'landscape'].forEach((turn) => {
    const told = {}, pdf = pdfText(net, null, { sheet, turn, told }), page = numbers(pdf, /\/MediaBox \[([^\]]+)/), box = numbers(pdf, /\/BBox \[([^\]]+)/), g = numbers(pdf, /\/GPTS \[([^\]]+)/);
    assert(!/NaN|undefined|Infinity/.test(pdf), sheet); assert.strictEqual(page[3] > page[2], turn === 'portrait'); assert(box[2] < page[2] && box[3] < page[3]);
    // The first junction, from the paper back to the earth through what the file says of itself
    const k = Number(pdf.match(/\n([\d.]+) 0 0 [\d.]+ 0 0 cm/)[1]), dot = pdf.match(/0\.08 0\.50 0\.24 rg ([\d.]+) ([\d.]+) m ([\d.]+) ([\d.]+) /).slice(1).map(Number), r = Number(pdf.match(/0\.08 0\.50 0\.24 rg [\d.]+ [\d.]+ m [\d.]+ [\d.]+ [\d.]+ [\d.]+ ([\d.]+) /)[1]);
    const u = (r * k - box[0]) / (box[2] - box[0]), v = (dot[1] * k - box[1]) / (box[3] - box[1]), mix = (i) => (1 - u) * ((1 - v) * g[i] + v * g[2 + i]) + u * ((1 - v) * g[6 + i] + v * g[4 + i]);
    assert(Math.abs(mix(0) - there.lat) < 2e-6 && Math.abs(mix(1) - there.lng) < 2e-6, `${sheet} ${turn}: ${mix(0)}, ${mix(1)}`);
    if (turn === 'portrait') scales.push(told.scale);
  }));
  assert(scales.every((q, i) => !i || q < scales[i - 1]), scales.join());
  const page = (n) => numbers(pdfText(n, null, {}), /\/MediaBox \[([^\]]+)/), tall = streets(); tall.nodes.forEach((n) => { [n.x, n.y] = [n.y, n.x]; });
  assert(page(net)[2] > page(net)[3] && page(tall)[3] > page(tall)[2], 'the page turns with the network');
  const res = { nodeResults: Object.fromEntries(net.nodes.map((n) => [n.id, { pressure: 23.44 }])), linkResults: {} };
  const all = pdfText(net, res, { sheet: 'A1', pipeNames: true, lengths: true, levels: true, pressures: true }), none = pdfText(net, res, { names: false });
  [`(${net.links[0].label}/${net.links[0].diameter}/90m) Tj`, 'Pipe / size in mm / length', '(J0-0) Tj', '(GL 100.0) Tj', '(P 23.4) Tj', 'Ground level', 'results shown', 'on A1'].forEach((q) => assert(all.includes(q), q));
  assert(!/\(J0-0\)|\(GL |\(P 23|\/90m|P\d+\//.test(none)); assert(!/\(P /.test(pdfText(net, null, { pressures: true })), 'no pressures without results');
};
tests['nothing at pipes and junctions is written across the line of a zone'] = () => {
  if (!WATER) return;
  const net = streets(), ring = [{ x: -60, y: 5 }, { x: 480, y: 5 }, { x: 480, y: 130 }, { x: -60, y: 130 }], zoning = { zones: [{ zoneId: 'OZ-1', color: '#0284c7', rings: [ring] }] };
  const pdf = pdfText(net, null, { zoning, lengths: true, levels: true, turn: 'landscape' });
  const q = pdf.match(/RG [\d.]+ w \[\] 0 d\n([\d.]+) ([\d.]+) m\n([\d.]+) ([\d.]+) l/).slice(1).map(Number), y = q[1]; assert(Math.abs(q[3] - y) < 0.5 && q[2] - q[0] > 300, q.join());
  const level = [...pdf.matchAll(/([\d.]+) Tf ([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+) Tm \((\d+[^)]*)\) Tj/g)].map((m) => ({ h: Number(m[1]), d: Number(m[3]), y: Number(m[7]), n: m[8].length }));
  const flat = [...pdf.matchAll(/([\d.]+) Tf ([\d.]+) ([\d.]+) Td \((J\d-\d|GL [\d.]+)\) Tj/g)].map((m) => ({ h: Number(m[1]), d: 0, y: Number(m[3]), n: m[4].length }));
  assert(level.length > 6 && flat.length > 12, `${level.length}, ${flat.length}`);
  level.concat(flat).forEach((t) => { const a = t.y, b = t.y + t.d * 0.52 * t.h * t.n, low = Math.min(a, b), high = Math.max(a, b) + (Math.abs(t.d) < 0.1 ? t.h * 0.7 : 0); assert(high <= y + 0.3 || low >= y - 0.3, JSON.stringify([t, y])); });
};
tests['a short pipe has its number, size and length as well'] = () => {
  if (!WATER) return;
  const net = streets(), told = {}; net.links.forEach((l) => { l.label = `P-1${net.links.indexOf(l) + 100}`; });
  const a = net.nodes[0], b = { id: 'x', label: 'JX', type: 'junction', x: a.x + 4, y: a.y - 12, elevation: 100, demand: 0.1 }; net.nodes.push(b); net.links.push({ id: 'px', label: 'P-777', type: 'pipe', from: a.id, to: 'x', length: 13, diameter: 110, material: 'HDPE', roughness: 145 });
  const pdf = pdfText(net, null, { pipeNames: true, lengths: true, told });
  assert.strictEqual(told.whole, net.links.length); assert(/\(P-777(\/110\/13m)?\) Tj/.test(pdf) && /\((P-777\/)?110\/13m\) Tj/.test(pdf));
};
tests['the line between two DMAs is drawn once, its dashes stay open'] = () => {
  if (!WATER) return;
  const box = (a, b) => [{ x: a, y: -20 }, { x: b, y: -20 }, { x: b, y: 120 }, { x: a, y: 120 }], zone = { zoneId: 'OZ-1', color: '#0284c7', rings: [[{ x: -60, y: -20 }, { x: 200, y: -20 }, { x: 480, y: -20 }, { x: 480, y: 120 }, { x: 200, y: 120 }, { x: -60, y: 120 }]], dmas: [{ rings: [box(-60, 200)] }, { rings: [box(200, 480)] }] };
  const pdf = pdfText(streets(), null, { zoning: { zones: [zone] } }), lines = [...pdf.matchAll(/0\.25 0\.27 0\.33 RG [\d.]+ w \[\] 0 d\n([^S]*) S/g)].map((m) => m[1].split('\n').map((q) => q.match(/[\d.]+/g).map(Number)));
  assert.strictEqual(lines.length, 2, 'the line and its sign in the legend'); const q = lines[0], long = (a) => Math.abs(a[3] - a[1]);
  // Real strokes, not a dash setting: long, short, long ..., with a gap after each, all on one upright line
  assert(q.length > 20 && q.every((a) => a.length === 4 && Math.abs(a[0] - q[0][0]) < 0.02 && Math.abs(a[2] - q[0][0]) < 0.02), JSON.stringify(q.slice(0, 3)));
  q.slice(0, -1).forEach((a, i) => { assert(Math.abs(long(a) - (i % 2 ? 1 : 5)) < 0.03, `${i}: ${long(a)}`); assert(Math.abs(Math.abs(q[i + 1][1] - a[3]) - 1.6) < 0.03); });
  assert(!/\[\d[^\]]*\] 0 d/.test(pdf), 'no dash setting left in the file');
};
tests['a tank stands on its ground, and its staging is that of the design'] = () => {
  const net = streets(), prof = Dxf.extractTrunkProfile(net, null, {}), t = prof.stations.find((q) => q.id === 'T');
  assert(t && t.gl === 100 && Math.abs(t.il - 98.9) < 1e-9 && prof.maxZ < 110, JSON.stringify(t));
  const kml = Kml.exportKML(net, null, null); assert(/400 KL @20\.5m • GL=100\.00m/.test(kml), kml.match(/<description>TANK[^<]*/));
  const old = net.nodes.find((n) => n.id === 'T'); delete old.groundGl; assert.strictEqual(Dxf.extractTrunkProfile(net, null, {}).stations.find((q) => q.id === 'T').gl, 100);
  const zone = { zoneId: 'OZ-1', stagingM: 20, ohtKl: 400, labelPt: { x: 200, y: 40 }, demandMld: 0.5 }, dpr = Dpr.computeWaterDpr(net, null, { zones: [zone] }, State.defaultSor(), 'Mock');
  assert.strictEqual(dpr.zones[0].stagingM, 20.5); assert.strictEqual(zone.stagingM, 20);
  assert(/400 KL @20\.5m/.test(Dxf.exportPlanDXF(net, null, { zoning: { zones: [zone] } })));
};
tests['the EPANET file fills the tanks that the network does not fill'] = () => {
  const Epanet = require('../src/water/io/epanet_io.js'), net = streets(), pattern = State.defaultDrawOffPattern(), text = Epanet.exportToEPANET(net, pattern, '4-10, 20-22');
  const row = (id) => text.split('\n').find((x) => x.startsWith(id)).trim().split(/\s+/), lps = Number(row('WLFILL_1V')[5]), day = net.nodes.reduce((q, n) => q + (n.demand || 0), 0) * pattern.reduce((a, b) => a + b, 0) / 24 * 24;
  assert.strictEqual(row('WLFILL_1V')[4], 'FCV'); assert(Math.abs(lps * 8 / day - 1) < 0.01, `${lps} L/s in 8 hours for ${day} L/s h`);
  assert.deepStrictEqual([...text.matchAll(/^LINK WLFILL_1V (\S+) AT CLOCKTIME (\d+):00$/gm)].map((m) => [m[1] === 'CLOSED' ? 0 : 1, +m[2]]), [[1, 4], [0, 10], [1, 20], [0, 22]]);
  assert(/^WLFILL_1V\s+Closed$/m.test(text), 'shut at midnight');
  const back = Epanet.parseEPANET(text, 'x'); assert(back.ok && !back.warnings.length, back.warnings.join());
  assert.deepStrictEqual([back.network.nodes.length, back.network.links.length], [net.nodes.length, net.links.length]);
  assert(/^LINK WLFILL_1V CLOSED AT CLOCKTIME 5:00$/m.test(Epanet.exportToEPANET(net, pattern, '22-5')) && !/^WLFILL_1V\s+Closed$/m.test(Epanet.exportToEPANET(net, pattern, '22-5')), 'open over midnight');
  net.nodes.push({ id: 'R', label: 'R', type: 'reservoir', x: -80, y: 0, elevation: 130, head: 130 }); net.links.push({ id: 'in', label: 'in', type: 'pipe', from: 'R', to: 'T', length: 40, diameter: 200, roughness: 140, status: 'open' });
  assert(!/WLFILL/.test(Epanet.exportToEPANET(net, pattern)), 'the network fills this one');
};
tests['pumping stations stand on every map'] = () => {
  const Design = require('../src/sewer/engine/sewer/design.js'), net = streets(), sz = (id, type, node) => ({ zoneId: id, outfallType: type, outfallId: node, outfallNode: node, labelPt: { x: 100, y: 40 } });
  const zoning = { recommendedId: 'A', options: [{ id: 'A', subzones: [sz('SZ-1', 'Gravity', 'T')], nodeZone: {} }, { id: 'B', subzones: [sz('SZ-1', 'Gravity', 'T'), sz('SZ-2', 'PS to SZ-1', 'n4_1')], nodeZone: {} }] };
  const maps = (id) => [pdfText(net, null, { zoning, sewerSelectedOpt: id }), Kml.exportKML(net, null, zoning, { sewerSelectedOpt: id }), Dxf.exportPlanDXF(net, null, { zoning, sewerSelectedOpt: id })];
  const marks = [/PS SZ-2 at J4-1/, /Pumping station SZ-2<\/name>.*At manhole J4-1/, /PUMPING STATION SZ-2 AT J4-1/];
  maps('B').forEach((m, i) => assert(marks[i].test(m), `map ${i}`)); maps('A').forEach((m, i) => assert(!marks[i].test(m), `map ${i} of an option without one`));
  [[null, null], [null, zoning], [net, null], [net, {}]].forEach(([n, z]) => assert.deepStrictEqual(Design.stationsOf(n, z), [], 'the app starts without a project'));
};
// main.js and utils.js need a screen: the part that is judged is taken out of the file and given what it asks for
const partOf = (file, from, to) => { const s = require('fs').readFileSync(require('path').join(__dirname, `../src/${APP}/ui/${file}`), 'utf8').replace(/\r\n/g, '\n'), a = s.indexOf(from), z = s.indexOf(to, a); assert(a > 0 && z > a, `${file}: ${from}`); return s.slice(a, z); };
tests['a design whose network was changed meanwhile is not used'] = async () => {
  const code = partOf('main.js', '  async function runEngine(', '  function buildWorkerNetworkPayload('), action = `design_${APP}`;
  const run = async (meanwhile, reply) => {
    const st = State.store, had = st.network;
    st.network = State.ensureNetworkArrays({ name: 'm', settings: {}, nodes: [{ id: 'a', type: 'junction', x: 0, y: 0, elevation: 1, demand: 1 }, { id: 'b', type: 'junction', x: 9, y: 0, elevation: 1, demand: 1 }], links: [{ id: 'p', type: 'pipe', from: 'a', to: 'b', length: 9, diameter: 110 }] });
    let here = 0;
    const ask = async (w, a, { network }) => { const back = JSON.parse(JSON.stringify(network)); back.links[0].diameter = 200; meanwhile(st); if (reply) throw reply; return { value: 'the design', network: back }; };
    const root = { WL: { State, UI: { offerBusyCancel() {} } } };
    const runEngine = new Function('root', 'S', 'LARGE_NET_THRESHOLD', 'getComputeWorker', 'stopWorker', 'askWorker', 'ENGINES', `${code}\nreturn runEngine;`)(root, () => st, 1, () => ({}), () => {}, ask, { [action]: () => { here++; return 'worked out here'; } });
    try { return { value: await runEngine(action), dia: st.network.links.map((l) => l.diameter), here }; } catch (e) { return { error: e.message, dia: st.network.links.map((l) => l.diameter), here }; } finally { st.network = had; }
  };
  const gone = new Error('WORKER_UNAVAILABLE'), nothing = () => {}, undo = (st) => { st.network = JSON.parse(JSON.stringify(st.network)); }, edit = (st) => { st.network.links[0].diameter = 160; }, del = (st) => { st.network.links = []; };
  assert.deepStrictEqual(await run(nothing), { value: 'the design', dia: [200], here: 0 });
  assert.deepStrictEqual(await run(undo), { error: 'NETWORK_CHANGED', dia: [110], here: 0 });
  assert.deepStrictEqual(await run(edit), { error: 'NETWORK_CHANGED', dia: [160], here: 0 });
  assert.deepStrictEqual(await run(del), { error: 'NETWORK_CHANGED', dia: [], here: 0 }, 'a deleted pipe stays deleted');
  assert.deepStrictEqual(await run(nothing, gone), { value: 'worked out here', dia: [110], here: 1 });
  assert.deepStrictEqual(await run(edit, gone), { error: 'NETWORK_CHANGED', dia: [160], here: 0 });
  assert.strictEqual((await run(nothing, new Error('CANCELLED'))).error, 'CANCELLED');
};
tests['no key changes the network while the app is busy'] = () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, `../src/${APP}/ui/utils.js`), 'utf8'); let guard = null, shown = true;
  const window = { addEventListener: (name, f, capture) => { if (name === 'keydown') { assert.strictEqual(capture, true, 'before every other listener'); guard = f; } } };
  const document = { getElementById: (id) => (id === 'busyOverlay' ? { classList: { contains: () => !shown } } : null) };
  new Function('window', 'document', 'module', src)(window, document, { exports: {} });
  const stopped = (key, more) => { let n = 0; guard(Object.assign({ key, preventDefault: () => { n++; }, stopImmediatePropagation: () => { n++; } }, more)); return n === 2; };
  [['z', { ctrlKey: true }], ['y', { ctrlKey: true }], ['Delete'], ['Enter'], ['Escape'], [' ']].forEach(([k, m]) => assert(stopped(k, m), k));
  assert(!stopped('Enter', { target: { id: 'busyCancel' } }) && !stopped('Tab') && !stopped('F4', { altKey: true }), 'the calculation can still be cancelled');
  shown = false; assert(!stopped('z', { ctrlKey: true }) && !stopped('Delete'));
};
tests['sewage that never gets to the outfall is said'] = () => {
  const Sewer = require('../src/sewer/engine/sewer/hydraulics.js');
  const chain = (ils, more) => { const n = ils.length, nodes = ils.map((il, i) => ({ id: `m${i + 1}`, label: `MH${i + 1}`, type: 'junction', elevation: 100, il, demand: 2, x: i * 30, y: 0 })).concat({ id: 'o', label: 'OUT', type: 'reservoir', elevation: 99, il: 97.5, x: n * 30, y: 0 });
    return Object.assign({ settings: {}, nodes, links: ils.map((_, i) => ({ id: `s${i + 1}`, type: 'pipe', from: `m${i + 1}`, to: i + 1 < n ? `m${i + 2}` : 'o', length: 30, diameter: 200, material: 'RCC', status: 'open' })) }, more); };
  const ends = (net) => Sewer.solveSewerNetwork(net).summary.deadEnds.map((x) => [x.label, Number(x.lps.toFixed(1))]);
  assert.deepStrictEqual(ends(chain([98.5, 98.3, 98.1, 97.9, 97.7])), [], 'all of it falls to the outfall');
  const sag = Sewer.solveSewerNetwork(chain([98.5, 98.3, 97.6, 97.9, 97.7]));
  assert.strictEqual(sag.summary.deadEnds.length, 1); assert.strictEqual(sag.summary.deadEnds[0].id, 'm3');
  assert(Math.abs(sag.summary.deadEnds[0].lps + sag.nodeResults.o.demand - 10) < 1e-6, 'what stops there and what comes out are all of it');
  assert(sag.warnings.some((w) => /MH3/.test(w)), sag.warnings.join());
  const dry = chain([98.5, 98.3, 97.6, 97.9, 97.7]); dry.nodes.forEach((n) => { n.demand = 0; }); assert.deepStrictEqual(ends(dry), []);
  const bare = chain([98.5, 98.3, 97.6, 97.9, 97.7]); bare.nodes.forEach((n) => { delete n.il; }); assert.deepStrictEqual(ends(bare), [], 'no invert levels yet: nothing to judge');
  const open = chain([98.5, 98.3, 97.6, 97.9, 97.7]); open.nodes.pop(); open.links.pop(); assert.deepStrictEqual(ends(open), [], 'no outfall drawn yet');
  // On the screen: the pill turns red and names it, but not for a pumping station
  const code = partOf('main.js', '  let saidDeadEnds', '  function applyThemeAndMode('), screen = (net, stations) => {
    const pill = {}, toasts = [], root = { WL: { SewerDesign: { stationsOf: () => stations }, UI: { toast: (t) => toasts.push(t) } } };
    const apply = new Function('root', 'document', 'renderCanvasAndDrawer', `${code}\nreturn applySolveResult;`)(root, { getElementById: () => pill }, () => {}), res = Sewer.solveSewerNetwork(net);
    apply(res, { lang: 'en', network: net }); apply(res, { lang: 'en', network: net });
    return { cls: pill.className, text: pill.textContent, toasts };
  };
  const bad = screen(chain([98.5, 98.3, 97.6, 97.9, 97.7]), []);
  assert(/err/.test(bad.cls) && /stops/.test(bad.text) && bad.toasts.length === 1 && /MH3/.test(bad.toasts[0]), JSON.stringify(bad));
  assert(/ok/.test(screen(chain([98.5, 98.3, 97.6, 97.9, 97.7]), [{ zoneId: 'SZ-2', node: { id: 'm3' } }]).cls), 'a pumping station lifts it on');
  assert(/ok/.test(screen(chain([98.5, 98.3, 98.1, 97.9, 97.7]), []).cls));
};
tests['the pressures of a design are those of the pipe classes it chose'] = () => {
  const make = (head, flow, k, demand, main) => {
    const nodes = [{ id: 'R', type: 'reservoir', elevation: 100, head: 100 }, { id: 'a', type: 'junction', elevation: 100, demand: 0 }], links = [{ id: 'PU', type: 'pump', from: 'R', to: 'a', designHead: head, designFlow: flow, status: 'open' }];
    const pipe = (from, to, length, diameter) => links.push({ id: `p${links.length}`, label: `P${links.length}`, type: 'pipe', from, to, length, diameter, material: 'HDPE', roughness: 145, status: 'open' });
    pipe('a', 'n0_0', main, 160);
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) { nodes.push({ id: `n${i}_${j}`, type: 'junction', elevation: 100 + (i * 7 + j * 3) % 4, demand, x: i * 80, y: j * 80 }); if (i) pipe(`n${i - 1}_${j}`, `n${i}_${j}`, 80, 110); if (j) pipe(`n${i}_${j - 1}`, `n${i}_${j}`, 80, 110); }
    return { name: 'm', formula: 'HW', settings: {}, nodes, links };
  };
  State.resetCriteria(); let raised = 0;
  [[45, 12, 4, 0.25, 800], [70, 12, 4, 0.25, 2500], [60, 18, 5, 0.28, 1500], [80, 12, 3, 0.4, 4000], [90, 15, 3, 0.6, 3000]].forEach((c) => {
    const net = make(...c), cr = Object.assign({}, State.store.waterCriteria, { maxPressureM: 200 }), d = Design.runWaterDesign(net, cr, null, {});
    const own = JSON.parse(JSON.stringify(net)); own.nodes.forEach((n) => { if (n.type === 'junction') n.demand *= cr.peakFactor; });
    const r = Solver.solveNetwork(own); if (/PN(8|1)/.test(net.links[1].pressureClass)) raised++;
    net.nodes.filter((n) => n.type === 'junction').forEach((n) => assert(Math.abs(r.nodeResults[n.id].pressure - d.results.nodeResults[n.id].pressure) < 0.01, `${c}: ${n.id} ${d.results.nodeResults[n.id].pressure} m, in the network ${r.nodeResults[n.id].pressure} m`));
    assert.strictEqual(d.checks.find((x) => x.key === 'minP').pass, r.summary.minPressure >= cr.minPressureM - 0.005);
  });
  assert(raised >= 3, 'a stronger class was needed in most of them');
};
// Every valve of a solved network obeys its own rule; checked here without the solver's own states
function valveFaults(net, r) {
  const el = new Map(net.nodes.map((n) => [n.id, n.elevation])), out = [], H = (id) => r.nodeResults[id].head;
  net.links.forEach((l) => {
    const q = (r.linkResults[l.id] || {}).flowLps || 0, a = H(l.from), b = H(l.to), set = el.get(l.to) + l.setting;
    if (l.checkValve && (q < -1e-3 || (Math.abs(q) < 1e-6 && a > b + 0.01))) out.push(`${l.id} check valve ${q} ${a} ${b}`);
    if (l.valveType === 'PRV' && (q < -1e-3 || (q > 1e-3 && (b > set + 0.01 || (b < set - 0.01 && a > b + 0.2))) || (q < 1e-3 && a > b + 0.05 && b < set - 0.05))) out.push(`${l.id} PRV ${q} ${a} ${b} set ${set}`);
  });
  return out;
}
tests['valves settle in every network, or the result says that they did not'] = () => {
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let run = 0; run < 150; run++) {
    const k = 4 + (run % 3), nodes = [{ id: 'R', type: 'reservoir', elevation: 130, head: 135 }, { id: 'S', type: 'reservoir', elevation: 125, head: 128 + rnd() * 6 }], links = [];
    const pipe = (from, to, o) => links.push(Object.assign({ id: `p${links.length}`, type: 'pipe', from, to, length: 60 + rnd() * 200, diameter: [100, 150, 200][Math.floor(rnd() * 3)], material: 'DI', roughness: 130, status: 'open' }, o));
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) { nodes.push({ id: `n${i}_${j}`, type: 'junction', elevation: 95 + rnd() * 15, demand: rnd() }); if (i) pipe(`n${i - 1}_${j}`, `n${i}_${j}`); if (j) pipe(`n${i}_${j - 1}`, `n${i}_${j}`); }
    pipe('R', 'n0_0', { diameter: 300 }); pipe('S', `n${k - 1}_${k - 1}`, { diameter: 300 });
    const inner = links.slice(0, -2);
    for (let v = 0; v < 9; v++) {
      const l = inner[Math.floor(rnd() * inner.length)];
      if (v < 4) l.checkValve = l.type === 'pipe'; else { delete l.checkValve; Object.assign(l, { type: 'valve', valveType: 'PRV', setting: 8 + rnd() * 25 }); }
    }
    const net = { nodes, links, settings: {} }, r = Solver.solveNetwork(net), cut = new Set(nodes.filter((n) => !r.nodeResults[n.id].connected).map((n) => n.id));
    const all = valveFaults({ nodes, links: links.filter((l) => !cut.has(l.from) && !cut.has(l.to)) }, r);
    if (r.converged) assert.deepStrictEqual(all, [], `network ${run}`);
    else assert(r.warnings.some((w) => /No steady state found|Solver reached/.test(w)), `network ${run}`);
    // A place to which some way is open gets its water
    const open = new Set(['R', 'S']); for (let grew = true; grew;) { grew = false; links.forEach((l) => { const one = l.checkValve || l.type === 'valve'; if (open.has(l.from) && !open.has(l.to)) { open.add(l.to); grew = true; } if (!one && open.has(l.to) && !open.has(l.from)) { open.add(l.from); grew = true; } }); }
    if (r.converged) assert.deepStrictEqual([...cut].filter((id) => open.has(id)), [], `network ${run}: cut off though a way is open`);
  }
};
tests['two PRVs in a row do not depend on the order they are listed in'] = () => {
  const make = (order) => {
    const pipe = (id, from, to) => ({ id, type: 'pipe', from, to, length: 100, diameter: 200, material: 'DI', roughness: 130, status: 'open' }), prv = (id, from, to, setting) => ({ id, type: 'valve', valveType: 'PRV', from, to, setting, diameter: 200, status: 'open' });
    const L = { a: pipe('a', 'R', 'x'), v1: prv('v1', 'x', 'm', 30), v2: prv('v2', 'm', 'y', 20), b: pipe('b', 'y', 'z') };
    return { settings: {}, nodes: [{ id: 'R', type: 'reservoir', elevation: 150, head: 155 }].concat(['x', 'm', 'y', 'z'].map((id) => ({ id, type: 'junction', elevation: 100, demand: { m: 1, z: 15 }[id] || 0 }))), links: order.map((k) => L[k]) };
  };
  [['a', 'v1', 'v2', 'b'], ['v2', 'v1', 'a', 'b'], ['b', 'v1', 'a', 'v2']].forEach((order) => {
    const r = Solver.solveNetwork(make(order)), q = (id) => r.linkResults[id].flowLps, p = (id) => r.nodeResults[id].pressure;
    assert(r.converged && Math.abs(q('v1') - 16) < 0.01 && Math.abs(q('v2') - 15) < 0.01 && Math.abs(p('m') - 30) < 0.01 && Math.abs(p('y') - 20) < 0.01, `${order}: ${q('v1')} ${q('v2')} ${p('m')} ${p('y')}`);
  });
  // An unfinished solution never passes
  const lim = { minP: 17, maxP: 28 }, c = (converged) => ({ name: 'Peak', ok: true, minP: 18, maxP: 25, res: { ok: true, converged } });
  assert(Sim.verdict({ loadCases: [c(true)] }, lim).pass); const bad = Sim.verdict({ loadCases: [c(false)] }, lim); assert(!bad.pass && /पूरा नहीं/.test(bad.reasons[0].hi) && /not complete/.test(bad.reasons[0].en));
  const eps = Sim.verdict({ mode: 'eps', loadCases: [c(true)], steps: [c(true), c(false), c(false)].map((x) => ({ res: x.res })) }, lim); assert(!eps.pass && eps.reasons.some((x) => /2 hour/.test(x.en)));
};
tests['a sewer is laid as steep as its self-cleansing velocity needs, not steeper'] = () => {
  const D = require('../src/sewer/engine/sewer/design.js'), H = require('../src/sewer/engine/sewer/hydraulics.js'), cr = State.defaultSewerCriteria();
  const run = (q, gl) => {
    const net = { nodes: [{ id: 'a', type: 'junction', elevation: gl[0], demand: q, x: 0, y: 0 }, { id: 'b', type: 'junction', elevation: gl[1], demand: 0, x: 60, y: 0 }, { id: 'o', type: 'outfall', elevation: gl[2], x: 120, y: 0 }], links: [['1', 'a', 'b'], ['2', 'b', 'o']].map(([id, from, to]) => ({ id, type: 'pipe', from, to, length: 60, diameter: 200, status: 'open' })), settings: {} };
    const d = D.runSewerDesign(net, cr, null), l = net.links[0]; return { d, net, l, r: d.results.linkResults['1'], s: (net.nodes[0].il - net.nodes[1].il) / 60 };
  };
  [1, 2, 3, 5, 8].forEach((q) => {
    const x = run(q, [100, 99.8, 99.6]), steep = H.solveCircularPipeManning(x.r.flowLps / 1000, x.l.diameter / 1000, cr.manningN || 0.013, 0.01);
    if (steep.velocity < 0.8) { assert(x.d.flushingDetails.length, `${q}: flushing, as even 1:100 is too flat`); return; }
    assert(x.r.velocity >= 0.795 && x.r.velocity < 0.83 && !x.d.flushingDetails.length && x.s <= 0.0101, `${q} L/s: ${x.r.velocity} m/s at 1:${Math.round(1 / x.s)}, flushing ${x.d.flushingDetails.length}`);
  });
  const up = run(3, [100, 102, 101.8]); // the manhole below would be more than 3 m deep
  assert(up.d.flushingDetails.length && up.s < 0.0045, `1:${Math.round(1 / up.s)}`);
};
tests['all that is on the map goes along when it is placed'] = () => {
  const GA = require(`../src/${APP}/core/georef_align.js`), t = 17 * Math.PI / 180, T = (p) => ({ x: p.x * Math.cos(t) - p.y * Math.sin(t) + 500, y: p.x * Math.sin(t) + p.y * Math.cos(t) + 300 });
  const make = () => {
    const n = (id, x, y) => ({ id, label: id, type: 'junction', x, y, elevation: 100, demand: 1 }), ring = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 300 }];
    const net = State.ensureNetworkArrays({ nodes: [n('a', 0, 0), n('b', 400, 0), n('c', 400, 300)], links: [{ id: 'p', type: 'pipe', from: 'a', to: 'b', length: 400, diameter: 200 }, { id: 'q', type: 'pipe', from: 'b', to: 'c', length: 300, diameter: 200 }], settings: {},
      tubewells: [{ id: 'w', x: 30, y: 40 }], risingMains: [{ id: 'm', twId: 'w', lengthM: 55, points: [{ x: 30, y: 40 }, { x: 0, y: 0 }] }] });
    return { net, zoning: { zones: [{ zoneId: 'Z', rings: [ring], hull: ring, labelPt: { x: 200, y: 100 }, dmas: [{ rings: [[{ x: 5, y: 6 }]], labelPt: { x: 7, y: 8 } }] }], boundaryValves: [{ x: 200, y: 0 }], nearGaps: [{ a: net.nodes[0], b: net.nodes[1] }] } };
  };
  const points = (o, out = [], seen = new Set()) => { if (o && typeof o === 'object' && !seen.has(o)) { seen.add(o); if (Number.isFinite(o.x) && Number.isFinite(o.y)) out.push(o); Object.values(o).forEach((v) => points(v, out, seen)); } return out; };
  [true, false].forEach((keep) => {
    const m = make(), before = points(m), want = before.map(T), al = GA.initAlign(m.net, { autoCalibrate: false, preserveLengths: keep });
    al.pins = m.net.nodes.map((p) => ({ srcX: p.x, srcY: p.y, dstX: T(p).x, dstY: T(p).y }));
    assert(GA.bakeGeorefAlign(m.net, null, al, m.zoning).ok);
    const after = points(m); assert.strictEqual(after.length, want.length);
    after.forEach((p, i) => assert(Math.hypot(p.x - want[i].x, p.y - want[i].y) < 0.01, `point ${i}: ${p.x},${p.y} not ${want[i].x},${want[i].y}`));
    assert(Math.abs(m.net.risingMains[0].lengthM - 55) <= (keep ? 0 : 1));
  });
};
tests['a negative number stays a number in the CSV, a formula does not stay one'] = () => {
  const { csvCell } = require(`../src/${APP}/ui/drawer_tables.js`);
  assert.deepStrictEqual([-3.2, '-3.20', '-7', 4].map(csvCell), ['-3.2', '-3.20', '-7', '4']);
  assert.deepStrictEqual(['=1+1', '-1+2', '+5', '@x', '-', '-2 m'].map(csvCell), ["'=1+1", "'-1+2", "'+5", "'@x", "'-", "'-2 m"]);
};
tests['an EPANET file keeps the bends of the pipes and the place on earth'] = () => {
  const E = require('../src/water/io/epanet_io.js'), Geo = require('../src/water/core/geo.js');
  const place = (net, p) => { const g = Geo.canvasToGeo(p.x, p.y, Geo.geoOf(net)), u = Geo.latLngToUtm(g.lat, g.lng, 43); return [u.easting, u.northing]; };
  const make = (geo) => Object.assign({ name: 'e', settings: {}, nodes: [{ id: 't', label: 'T', type: 'tank', elevation: 120, initialLevel: 3, minLevel: 1, maxLevel: 5, diameter: 10, x: 10, y: 20 }, { id: 'j', label: 'J', type: 'junction', elevation: 100, demand: 1, x: 300, y: 200 }, { id: 'k', label: 'K', type: 'junction', elevation: 100, demand: 1, x: 500, y: 50 }],
    links: [{ id: 'p', label: 'P', type: 'pipe', from: 't', to: 'j', length: 700, diameter: 200, material: 'DI', status: 'open', vertices: [{ x: 10, y: 20 }, { x: 150, y: 30 }, { x: 280, y: 90 }, { x: 300, y: 200 }] },
      { id: 'q', label: 'Q', type: 'pipe', from: 'j', to: 'k', length: 500, diameter: 200, material: 'DI', status: 'open', vertices: [{ x: 500, y: 50 }, { x: 420, y: 190 }, { x: 300, y: 200 }] }] }, geo ? { georef: geo, geo } : {}); // Q is drawn from its other end
  const geo = { enabled: true, mode: 'utm', zone: 43, hemi: 'N', canvasOriginX: 0, canvasOriginY: 0, worldOriginX: 700000, worldOriginY: 2100000, metersPerCanvasPx: 2, locked: true };
  const net = make(geo), text = E.exportToEPANET(net), r = E.parseEPANET(text, 'e'), back = r.network; assert(!r.warnings.length, r.warnings.join());
  assert(/^T +700020\.000 +2099960\.000$/m.test(text), text.split('[COORDINATES]')[1]);
  assert.strictEqual(`${back.georef.zone}${back.georef.hemi}`, '43N');
  const near = (a, b) => assert(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05, `${a} ${b}`);
  back.links.forEach((l, i) => { const was = i ? net.links[1].vertices.slice().reverse() : net.links[0].vertices; assert.strictEqual(l.vertices.length, was.length); l.vertices.forEach((p, k) => near(place(back, p), place(net, was[k]))); });
  const plain = make(null), t2 = E.exportToEPANET(plain); assert(/^T +10\.000 +-20\.000$/m.test(t2) && !/UTM/.test(t2)); // no place on earth: none is given
  assert.deepStrictEqual(E.parseEPANET(t2, 'e').network.links.map((l) => l.vertices.length), [4, 3]);
};
tests['undo of a large network gives back every step exactly'] = () => {
  const st = State.store, was = { network: st.network, zoning: st.zoning }, N = 2100, nodes = [], links = [];
  for (let i = 0; i < N; i++) { nodes.push({ id: `n${i}`, label: `J-${i}`, type: 'junction', x: i, y: i % 40, elevation: 100, demand: 0.1 }); if (i) links.push({ id: `p${i}`, type: 'pipe', from: `n${i - 1}`, to: `n${i}`, length: 10, diameter: 110, odd: undefined }); }
  try {
    State.resetAnalysisState({}); st.network = State.ensureNetworkArrays({ name: 'नगर', nodes, links, settings: {} }); st.zoning = { ok: true, zones: [] };
    const seen = [], now = () => JSON.stringify([st.network, st.zoning]);
    const acts = [(n) => { n.nodes[7].elevation = 1; }, (n) => { n.nodes.splice(1000, 3); }, (n) => { n.nodes.splice(20, 0, { id: 'new', type: 'junction', x: 1, y: 1 }, null); }, (n) => { n.links.reverse(); }, (n) => { n.links.forEach((l) => { l.diameter = 160; }); }, () => { st.zoning = { ok: true, zones: [{}] }; }, (n) => { n.nodes.splice(1900, 50); }, (n) => { n.settings.a = 1; delete n.roads; }];
    acts.forEach((a) => { seen.push(now()); State.snapshotNetwork(); a(st.network); }); seen.push(now());
    assert.strictEqual(st.history.length, 8);
    assert(st.history.every((c) => typeof c !== 'string') && st.history[1].nodes.filter((t, i) => t !== st.history[0].nodes[i]).length === 1, 'a copy is a list of its parts');
    for (let round = 0; round < 2; round++) {
      for (let i = 7; i >= 0; i--) { assert(State.undo()); assert(now() === seen[i], `undo to step ${i}`); }
      for (let i = 1; i <= 8; i++) { assert(State.redo()); assert(now() === seen[i], `redo to step ${i}`); }
    }
    State.pushRawSnapshot(JSON.stringify(st.network), null, null); assert.strictEqual(st.history.length, 8); // from the drawing of a chain, as text
    assert(State.undo() && now() === JSON.stringify([JSON.parse(seen[8])[0], null]));
  } finally { State.resetAnalysisState({}); st.network = was.network; st.zoning = was.zoning; }
};
tests['the pipes of a tank carry the real flows at 1 m/s'] = () => {
  const net = { nodes: [{ id: 'T', type: 'tank', zone: 'OZ-1', ohtCapKl: 1800 }, { id: 'a', type: 'junction' }, { id: 'b', type: 'junction' }], tubewells: [1, 2, 3, 4, 5].map((i) => ({ id: `w${i}`, esrId: i < 5 ? 'T' : 'gone', zoneId: 'OZ-1', dischargeLpm: 1500, role: i === 4 ? 'standby' : 'working' })),
    links: [{ id: 'x', type: 'pipe', from: 'T', to: 'a', diameter: 300 }, { id: 'y', type: 'pipe', from: 'b', to: 'T', diameter: 500 }, { id: 'z', type: 'pipe', from: 'a', to: 'b', diameter: 700 }] };
  const f = Zoning.tankFlows(net, { x: { flowLps: 80 }, y: { flowLps: -40 }, z: { flowLps: 9 } }).get('T'); // Y is drawn towards the tank: its water leaves too
  assert.deepStrictEqual(f, { inLps: 100, outLps: 120, mainMm: 500 }); assert.deepStrictEqual(Zoning.tankFlows(net).get('T'), { inLps: 100, outLps: 0, mainMm: 0 });
  const p = Intze.sizeTankPipes(1800, f), v = (lps, mm) => lps / 1000 / (Math.PI * mm * mm / 4e6);
  assert(v(100, p.inletMm) <= 1 && v(120, p.outletMm) <= 1 && p.outletMm >= 500 && p.overflowMm > p.inletMm, JSON.stringify(p));
  const plain = Intze.sizeTankPipes(1800); assert.deepStrictEqual([plain.inletMm, plain.outletMm], [250, 350], 'a tank of its own: from the capacity');
  const d = Intze.designIntzeTank({ capacityKl: 1800, stagingM: 20, pipes: { inletMm: p.inletMm, outletMm: p.outletMm, overflowMm: p.overflowMm, scourMm: '<b>' } }), sheet = Intze.buildSheetSVG(d, 'container');
  assert(sheet.includes(`IN Ø${p.inletMm} | OUT Ø${p.outletMm} | OF Ø${p.overflowMm} | SC Ø${plain.scourMm}`) && /For the flows of the network design/.test(Intze.buildCalcReportHtml(d)));
};
const SEWER_ONLY = ['pumping stations stand on every map', 'sewage that never gets to the outfall is said', 'a sewer is laid as steep as its self-cleansing velocity needs, not steeper'];
let failed = 0;
// Of the sewer copy: what is not about tanks, pressure and water zones
const both = ['the open work comes back after an update, and no saved project is overwritten', 'a ward grows by its character and the whole town adds up to the projection', 'a ward list is found by number and name, and nothing is filled on a number alone',
  'a network whose place is not known is not given one', 'the PDF map has its sizes and a legend', 'a design whose network was changed meanwhile is not used', 'all that is on the map goes along when it is placed', 'a negative number stays a number in the CSV, a formula does not stay one', 'undo of a large network gives back every step exactly', 'no key changes the network while the app is busy'];
assert(both.every((k) => tests[k]));
const each = async () => { for (const k of (WATER ? Object.keys(tests).filter((x) => !SEWER_ONLY.includes(x)) : both.concat(SEWER_ONLY))) try { await tests[k](); console.log(`  [PASS] ${k}`); } catch (e) { failed++; console.log(`  [FAIL] ${k}\n     ${e.stack.split('\n').slice(0, 4).join('\n     ')}`); } };
each().then(flow).catch((e) => { failed++; console.log(`  [FAIL] project files\n     ${e.stack.split('\n').slice(0, 5).join('\n     ')}`); }).finally(() => process.exit(failed ? 1 : 0));
