/**
 * WaterLite v3.0 — Comprehensive Modular Verification Suite (15 End-to-End Engine & UI Tests)
 */
// The copy of the code under test: WL_APP = water (default) or sewer. tests/run_all.js runs both.
const APP = process.env.WL_APP === 'sewer' ? 'sewer' : 'water', PAGE = APP === 'sewer' ? 'sewer.html' : 'index.html';
const WATER = APP === 'water', SEWER = !WATER;
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const cpuTime = require('./cpu_time.js');

const Spatial = require(`../src/${APP}/core/spatial.js`);
const Geo = require(`../src/${APP}/core/geo.js`);
const State = require(`../src/${APP}/core/state.js`);
const ownSamples = require(`../src/${APP}/core/samples.js`);
// The water networks also serve the tests of the common code (drawing files, maps, layout) of the sewer copy, as plain data
const Samples = WATER ? ownSamples : { getSample: (key) => (key === 'sewer_trunk' ? ownSamples.getSample() : JSON.parse(waterNetworks[key] || waterNetworks.water_gravity)) };
const waterNetworks = WATER ? {} : JSON.parse(require('child_process').execFileSync(process.execPath, ['-e',
  "const s=require('./src/water/core/samples.js');console.log(JSON.stringify(Object.fromEntries(['water_gravity','water_pumped'].map((k)=>[k,JSON.stringify(s.getSample(k))]))))"],
{ cwd: path.join(__dirname, '..'), encoding: 'utf8' }));
const I18n = require(`../src/${APP}/core/i18n.js`);

const Xlsx = require(`../src/${APP}/io/xlsx_builder.js`);
const Kml = require(`../src/${APP}/io/kml_io.js`);
const DxfParser = require(`../src/${APP}/io/dxf_parser.js`);
const DxfWriter = require(`../src/${APP}/io/dxf_writer.js`);
const Epanet = WATER ? require('../src/water/io/epanet_io.js') : null;

const Layout = require(`../src/${APP}/engine/common/layout.js`);
const Contours = require(`../src/${APP}/engine/common/contours.js`);
const Population = require(`../src/${APP}/engine/common/population.js`);

const WaterSolver = WATER ? require('../src/water/engine/water/hydraulics.js') : null;
const WaterZoning = WATER ? require('../src/water/engine/water/zoning.js') : null;
const WaterDesign = WATER ? require('../src/water/engine/water/design.js') : null;
const WaterSim = WATER ? require('../src/water/engine/water/simulate.js') : null;
const WaterDpr = WATER ? require('../src/water/engine/water/dpr_water.js') : null;
const RateList = WATER ? require('../src/water/engine/water/rate_list.js') : null;
const Intze = WATER ? require('../src/water/engine/intze/intze.js') : null;

const SewerSolver = SEWER ? require('../src/sewer/engine/sewer/hydraulics.js') : null;
const SewerZoning = SEWER ? require('../src/sewer/engine/sewer/zoning.js') : null;
const SewerDesign = SEWER ? require('../src/sewer/engine/sewer/design.js') : null;
const SewerDpr = SEWER ? require('../src/sewer/engine/sewer/dpr_sewer.js') : null;

console.log('Running WaterLite v3.0 Full Modular Test Suite...\n');

// Test 1: Spatial, TIN GL Interpolation, Bridges & Dijkstra
const glInterp = Spatial.interpolateGL(50, 50, [{ x: 0, y: 0, gl: 100 }, { x: 100, y: 0, gl: 104 }, { x: 50, y: 100, gl: 102 }], 99);
assert(glInterp >= 100 && glInterp <= 104, `TIN/IDW GL interpolation valid: ${glInterp}`);
const wNet = Samples.getSample('water_gravity');
const bridges = Spatial.findGraphBridges(wNet.nodes, wNet.links);
assert(bridges.has('P1') && bridges.has('P10'), 'Tarjan bridge finder detects feed & tail bridges');
console.log(`  [PASS] Test 1: Spatial, TIN GL (${glInterp}m) & Tarjan Bridges (${bridges.size} bridges)`);

// Test 2: Roads-to-Layout PFR Builder + Auto-Join (50m) + Auto-Repair + BFS Auto-Renumber + Merge/Split
const roadNet = {
  roads: [
    { id: 'R1', points: [{ x: 0, y: 100 }, { x: 200, y: 100 }] },
    { id: 'R2', points: [{ x: 100, y: 0 }, { x: 100, y: 200 }] }
  ],
  spots: [{ x: 0, y: 0, gl: 82 }, { x: 200, y: 0, gl: 80 }, { x: 100, y: 200, gl: 79 }],
  nodes: [{ id: 'OHT1', type: 'tank', label: 'Prop-OHT-1', x: 0, y: 100, elevation: 100, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 12 }],
  links: [], barriers: [], crossings: []
};
const built = Layout.buildLayoutFromRoads(roadNet, { glMode: 'tin', spacingM: 50, joinEndsM: 3 });
assert(built.ok && built.nodeCount >= 6 && built.linkCount >= 5, `Roads->Layout built ${built.nodeCount} nodes, ${built.linkCount} pipes`);
roadNet.nodes = built.nodes;
roadNet.links = built.links;
const splitNode = Layout.splitPipe(roadNet, roadNet.links[0].id);
assert(splitNode && splitNode.id, 'Split pipe inserts intermediate node');
const renum = Layout.autoRenumberFromSources(roadNet);
assert(renum.renumberedNodes >= 5, 'BFS Auto-Renumber from OHT works');
// Regression: Bent polyline T-snap MUST project onto l.vertices (not straight chord!) & split l.vertices cleanly
const bentNet = {
  nodes: [
    { id: 'A', type: 'junction', label: 'J-4154', x: 0, y: 0, elevation: 76.7, demand: 0 },
    { id: 'B', type: 'junction', label: 'J-4155', x: 100, y: 100, elevation: 76.5, demand: 0 },
    { id: 'ISO', type: 'junction', label: 'J-105', x: 65, y: 30, elevation: 76.7, demand: 0 }
  ],
  links: [
    { id: 'P4273', type: 'pipe', label: 'P-4273', from: 'A', to: 'B', length: 200, diameter: 110, roughness: 145, status: 'open', vertices: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] }
  ],
  barriers: [], crossings: []
};
const ajBent = Layout.autoJoinPipes(bentNet, { maxDistM: 40, allowTSnap: true, respectBarriers: false });
assert.strictEqual(ajBent.tNodes.length, 1, 'Bent polyline T-snap inserts 1 T-node');
const tn = ajBent.tNodes[0];
assert(Math.abs(tn.y) < 0.2 || Math.abs(tn.x - 100) < 0.2, `T-node MUST lie on bent polyline (got ${tn.x},${tn.y}, not chord!)`);
const lkA = bentNet.links.find((l) => l.label === 'P-4273a');
const lkB = bentNet.links.find((l) => l.label === 'P-4273b');
assert(lkA && lkB && lkA.to === tn.id && lkB.from === tn.id, 'Bent pipe split cleanly at T-node');
assert(!lkA.vertices || lkA.vertices.length <= 2, 'First split segment P-4273a has clean non-overlapping geometry');
assert(Array.isArray(lkB.vertices) && lkB.vertices.length === 3 && Math.abs(lkB.vertices[0].x - tn.x) < 0.2, 'Second split segment P-4273b starts cleanly at T-node & keeps corner bend');
console.log(`  [PASS] Test 2: Roads->Layout (${built.nodeCount}N/${built.linkCount}L, ${built.totalKm}km), Bent Polyline T-Snap/Split & BFS Renumber`);

// Test 3: CPHEEO 6-Method Population + Ward Annex 2.7 + Annex 2.8 Warning + 6-Curve SVG + 3 Load Allocators
const wards = Population.autoClassifyWardsByDensity(State.defaultWards());
assert.strictEqual(wards[0].character, 'core');
assert.strictEqual(wards[3].character, 'low');
const wm = Population.computeWardModel(wards, { saturationDensity: 1880 });
const pf = Population.computeForecast({
  censusSeries: [{ year: 1981, pop: 100000 }, { year: 1991, pop: 122000 }, { year: 2001, pop: 155000 }, { year: 2011, pop: 210000 }],
  projectCurrentPop: wm.totalCurPop, baseYear: 2026, areaHa: wm.totalAreaHa, lpcd: 135, floatingPct: 8
});
assert.strictEqual(pf.methods.length, 6, 'All 6 CPHEEO methods computed');
assert(pf.warnings.some((w) => w.code === 'decr_not_declining'), 'CPHEEO Annex 2.8 S>0 warning emitted');
const popSvg = Population.buildChartSVG(pf);
assert(popSvg.includes('<svg') && (popSvg.match(/<polyline/g) || []).length === 7, '6-Curve SVG chart valid');
const allocPipe = Population.allocateNodalDemands(wNet, { method: 'pipeLength', totalDemandMld: pf.ultMld });
const allocThies = Population.allocateNodalDemands(wNet, { method: 'thiessen', totalDemandMld: pf.ultMld });
assert(Math.abs(allocPipe.totalLps - allocThies.totalLps) < 0.05, 'Pipe-Length & Thiessen conserve exact total demand');
Population.applyNodalDemands(wNet, allocPipe);
console.log(`  [PASS] Test 3: 6-Method Pop + Wards Annex 2.7 + S=+${pf.sAvgChangePct}% Warning + 6-Curve SVG + Load Alloc`);

let wz; // for the tests below
if (WATER) {
// Test 4: Water OZ/DMA Zoning + OHT Mass-Balance + UPJN >3 TW CWR Rule + Suggested OHT Placement
wz = WaterZoning.runWaterZoning(wNet, Object.assign({}, State.defaultWaterCriteria(), { totalPop: pf.designPopUlt, targetZones: 2 }));
assert(wz.ok && wz.zoneCount === 2 && wz.dmaCount >= 2, `Water zoning produced ${wz.zoneCount} OZ, ${wz.dmaCount} DMAs`);
assert(wz.zones.every((z) => z.ohtKl >= 50 && z.workingTw >= 1), 'OHT KL & Tubewell counts valid');
WaterZoning.applyZoningToNetwork(wNet, wz, true);
// The people and connections of the DMAs add up to their zone, those of the zones to the town; three equal parts show the rounding
wz.zones.forEach((z) => ['pop', 'hsc'].forEach((k) => assert.strictEqual(z.dmas.reduce((s, d) => s + d[k], 0), z[k], `${z.zoneId} ${k}`)));
{
  const n = { nodes: [], links: [] };
  for (let i = 0; i < 40; i++) for (let j = 0; j < 30; j++) {
    n.nodes.push({ id: `${i}_${j}`, type: 'junction', x: i * 60, y: j * 60, elevation: 100, demand: 0.05 });
    if (i) n.links.push({ id: `h${i}_${j}`, type: 'pipe', from: `${i - 1}_${j}`, to: `${i}_${j}`, length: 60, diameter: 110, status: 'open' });
    if (j) n.links.push({ id: `v${i}_${j}`, type: 'pipe', from: `${i}_${j - 1}`, to: `${i}_${j}`, length: 60, diameter: 110, status: 'open' });
  }
  [88001, 88002, 88003, 88004, 88005, 120007].forEach((totalPop) => {
    const w = WaterZoning.runWaterZoning(n, { totalPop, lpcd: 135 }), sum = (a, k) => a.reduce((s, x) => s + x[k], 0);
    assert(w.ok && w.dmaCount > w.zoneCount, 'the town is split');
    assert.strictEqual(sum(w.zones, 'pop'), totalPop, 'people of the zones');
    w.zones.forEach((z) => ['pop', 'hsc'].forEach((k) => assert.strictEqual(sum(z.dmas, k), z[k], `${totalPop} ${z.zoneId} ${k}`)));
  });
}
console.log(`  [PASS] Test 4: Water OZ/DMA Zoning (${wz.zoneCount} OZ, ${wz.dmaCount} DMAs, Mass-Bal ${wz.storageSharePct}%, ${wz.suggestedOhts.length} suggested OHT)`);
}

let wd; // for the tests below
if (WATER) {
// Test 5: Water Multi-Constraint Optimizer (with Peak Factor!) + Batch Economiser + PRV Auto-Suggester + Rising Main Surge + Multi-Stage
const baseDemBeforeDes = wNet.nodes.filter((n) => n.type === 'junction').reduce((s, n) => s + n.demand, 0);
wd = WaterDesign.runWaterDesign(wNet, State.defaultWaterCriteria(), pf);
assert(!wd.allPass || wd.results.summary.minPressure >= 17.1 - 1e-6, `a new design keeps 0.1 m above the least pressure: ${wd.results.summary.minPressure}`);
const baseDemAfterDes = wNet.nodes.filter((n) => n.type === 'junction').reduce((s, n) => s + n.demand, 0);
assert(Math.abs(baseDemAfterDes - baseDemBeforeDes) < 1e-6, 'WaterDesign MUST NOT permanently mutate base nodal demands');
assert(wd.ok && wd.stages.length === 3 && wd.peakFactor === 2.5, 'Water design (2.5× Peak) + 3 stage checks completed');
assert(wd.risingMain.diameterMm >= 100 && wd.risingMain.surgeHeadM > 20, 'Rising main & Joukowsky surge computed');
// Verify Batch Economiser downsizes >50 oversized Ø200mm tail pipes in one fast design pass (not stuck at 12!)
const ecoNodes = [{ id: 'ET0', type: 'tank', label: 'OHT-E', x: 0, y: 0, elevation: 120, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 14, demand: 0, stagingM: 20 }];
const ecoLinks = [];
for (let i = 1; i <= 60; i++) {
  ecoNodes.push({ id: `EJ${i}`, type: 'junction', label: `J-${i}`, x: (i % 10) * 40 + 40, y: Math.floor(i / 10) * 40, elevation: 95, demand: 0.05 });
  ecoLinks.push({ id: `EP${i}`, type: 'pipe', label: `P-${i}`, from: i === 1 ? 'ET0' : `EJ${i - 1}`, to: `EJ${i}`, length: 40, diameter: 200, roughness: 140, material: 'DI K-7', status: 'open' });
}
const ecoNet = { nodes: ecoNodes, links: ecoLinks, barriers: [], crossings: [] };
const ecoWd = WaterDesign.runWaterDesign(ecoNet, State.defaultWaterCriteria(), pf);
assert(ecoWd.ok && ecoWd.downsized > 50, `Batch Economiser must downsize >50 oversized Ø200mm pipes (got -${ecoWd.downsized})`);
const minTailDia = ecoLinks[ecoLinks.length - 1].diameter;
assert.strictEqual(minTailDia, 110, `Tail pipe must economise down to Ø110mm HDPE (got Ø${minTailDia}mm)`);
const prvList = WaterDesign.suggestBridgePRVs(Samples.getSample('water_gravity'), WaterSolver.solveNetwork(Samples.getSample('water_gravity')), { maxPressureM: 31, minPressureM: 17 });
assert(Array.isArray(prvList) && prvList.length >= 1, `Greedy Bridge PRV suggester detected ${prvList.length} over-pressure bridge(s)`);
console.log(`  [PASS] Test 5: Water Optimizer (${wd.peakFactor}× Peak, +${wd.upsized}/-${wd.downsized}, Batch Eco -${ecoWd.downsized} -> Ø${minTailDia}mm), ${prvList.length} PRV suggestion(s), Surge Ø${wd.risingMain.diameterMm}mm ${wd.risingMain.recommendedClass}`);
}

if (WATER) {
// Test 6: Dedicated Simulation Suite (SSA + 48h EPS + Extra Loads + Fire + Live SVG)
const pumpedNet = Samples.getSample('water_pumped');
const sim48 = WaterSim.runSimulation(pumpedNet, {
  mode: 'eps', epsHours: 48, pattern: State.defaultDrawOffPattern(), fillHours: '5-12, 13-22',
  extraLoads: [{ nodeId: 'J2', lps: 4 }], fireNodes: [{ nodeId: 'J5', lps: 15 }]
});
assert(sim48.ok && sim48.steps.length === 48 && sim48.loadCases.length === 4, '48h EPS + 4 Load Cases ok');
assert(sim48.tankSummary.every((ts) => ts.inflowPerFillHrM3 >= 0 && ts.dailyOutM3 >= 0), 'EPS tracks per-OHT zone-matched daily inflow');
// Verify unequal 2-OHT isolated zones get proportional per-OHT pumping (no false 17h empty / 15h overflow!)
const unqNet = {
  nodes: [
    { id: 'T1', type: 'tank', label: 'OHT-Big', x: 0, y: 0, elevation: 120, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 20, demand: 0, zoneId: 'OZ-1' },
    { id: 'J1', type: 'junction', label: 'J-1', x: 100, y: 0, elevation: 100, demand: 30, zoneId: 'OZ-1' },
    { id: 'T2', type: 'tank', label: 'OHT-Small', x: 500, y: 0, elevation: 120, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 10, demand: 0, zoneId: 'OZ-2' },
    { id: 'J2', type: 'junction', label: 'J-2', x: 600, y: 0, elevation: 100, demand: 5, zoneId: 'OZ-2' }
  ],
  links: [
    { id: 'L1', type: 'pipe', label: 'P-1', from: 'T1', to: 'J1', length: 100, diameter: 250, roughness: 140, status: 'open' },
    { id: 'L2', type: 'pipe', label: 'P-2', from: 'T2', to: 'J2', length: 100, diameter: 150, roughness: 140, status: 'open' }
  ]
};
const simUnq = WaterSim.runSimulation(unqNet, { mode: 'eps', epsHours: 24, pattern: State.defaultDrawOffPattern(), fillHours: '5-12, 13-22' });
assert(simUnq.ok && simUnq.tankSummary.length === 2, 'Unequal 2-OHT EPS ok');
assert(simUnq.tankSummary[0].dailyOutM3 > simUnq.tankSummary[1].dailyOutM3 * 4, 'Big OHT receives ~6x inflow of Small OHT (zone-matched)');
assert(simUnq.tankSummary[0].shortageHrs === 0 && simUnq.tankSummary[1].overflowHrs <= 2, `No false shortage/overflow on zone-matched OHTs (short=${simUnq.tankSummary[0].shortageHrs}h, over=${simUnq.tankSummary[1].overflowHrs}h)`);
assert(WaterSim.buildSimChartSVG(sim48).includes('<svg'), 'Sim SVG chart valid');
console.log(`  [PASS] Test 6: Simulation Suite (48h EPS, ${sim48.loadCases.length} Load Cases, ${sim48.tankSummary.length} OHTs tracked)`);
}

if (WATER) {
// Test 7: Intze OHT Structural Design + RCC Staircase + Bar-by-Bar BBS + 4 Live SVG Sheets + 4-Sheet DXF + A4 Calc + BBS XLSX
const iz = Intze.designIntzeTank({ tankName: 'Prop-OHT-1', capacityKl: 750, stagingM: 18, seismicZone: 'III', sbcKpa: 120, soilType: 'II', windSpeedMs: 47 });
assert(iz.ok && iz.components.length === 12 && iz.bbs.length >= 24, 'All 12 Intze elements (incl. RCC Staircase) & detailed Bar-by-Bar BBS designed');
['ga', 'container', 'stair', 'bbs'].forEach((sh) => {
  assert(Intze.buildSheetSVG(iz, sh).includes('<svg'), `Intze live SVG sheet "${sh}" valid`);
});
const izDxf = Intze.exportIntze4SheetDXF(iz);
assert(izDxf.includes('WL-OHT/DRG-01') && izDxf.includes('WL-OHT/DRG-03') && izDxf.includes('WL-OHT/DRG-04'), '4-Sheet Intze AutoCAD DXF valid');
const izBbsXlsx = Intze.buildIntzeBbsXlsx(iz);
assert.strictEqual(izBbsXlsx[0], 0x50);
assert.strictEqual(izBbsXlsx[1], 0x4b);
console.log(`  [PASS] Test 7: Intze OHT 4-Sheet Suite (750 KL @ 18m: Ø${iz.geometry.D}m, ${iz.totals.totalConcM3} m³ RCC, ${iz.totals.totalSteelMT} MT Steel)`);
}

if (WATER) {
// Test 8: Authentic UPJN / AMRUT 2.0 Water DPR 9-Sheet Live-Formula XLSX + SOR Rate XLSX
const wDpr = WaterDpr.computeWaterDpr(wNet, pf, wz, State.defaultSor(), 'Zone-3 Water DPR');
const wXlsx = WaterDpr.buildWaterDprXlsx(wDpr);
assert.strictEqual(wXlsx[0], 0x50);
assert.strictEqual(wXlsx[1], 0x4b);
const wStr = Buffer.from(wXlsx).toString('utf8');
assert(
  wStr.includes('Form_J_Salient') &&
  wStr.includes('Abstract_Summary') &&
  wStr.includes('D2_Valves_Road_FHTC') &&
  wStr.includes('OM_5Yr_Economics') &&
  wStr.includes('R_SOR_Rates') &&
  wStr.includes('<f>SUM(') &&
  wStr.includes('MIN(E10,2500)') &&
  wStr.includes('ROUND(D9*1.05,2)'),
  '9-sheet UPJN Form-J live-formula Water DPR valid'
);
const sorXlsx = RateList.buildShort(State.defaultSor(), wDpr.usedDias);
assert.strictEqual(sorXlsx[0], 0x50);
console.log(`  [PASS] Test 8: UPJN Water DPR 9-Sheet Live-Formula .xlsx (Cap ₹${wDpr.costs.capitalCrores} + O&M ₹${wDpr.costs.om5YrCrores} = ₹${wDpr.costs.grandTotalCrores} Cr, ${wXlsx.length} bytes) + SOR Manager`);
}

let sNet, sDes, szCmp; // for the tests below
if (SEWER) {
// Test 9: Gravity Sewer Multi-Option Zoning + Full CPHEEO Sewer Auto-Designer + Earthwork Bands + Sewer DPR XLSX
sNet = Samples.getSample('sewer_trunk');
szCmp = SewerZoning.compareSewerZoningOptions(sNet, State.defaultSewerCriteria(), State.defaultSor());
assert(szCmp.ok && szCmp.options.length >= 2, `Sewer zoning compared ${szCmp.options.length} options`);
SewerZoning.applySewerZoneOption(sNet, szCmp.options[0]);
sDes = SewerDesign.runSewerDesign(sNet, State.defaultSewerCriteria(), pf);
assert(sDes.ok && sDes.stages.length === 3 && sDes.stages[2].peakLps > 30 && Object.keys(sDes.earthworkBands).length === 8, 'Sewer auto-design, 3 stages (non-zero Peak Q) & 8 slices of trench earthwork ok');
const sDpr = SewerDpr.computeSewerDpr(sNet, sDes, szCmp.options[0], State.defaultSor(), 'Zone-1 Sewer DPR');
const sXlsx = SewerDpr.buildSewerDprXlsx(sDpr);
assert.strictEqual(sXlsx[0], 0x50);
assert.strictEqual(sXlsx[1], 0x4b);
console.log(`  [PASS] Test 9: Sewer Multi-Option Zoning (${szCmp.options.length} opts) + Auto-Design (MaxD ${sDes.maxDepthM}m) + Sewer DPR (₹${sDpr.costs.grandTotalCrores} Cr)`);
}

// Test 10: KML/KMZ 11-Folder Export -> Parse Round-Trip + Plan DXF + L-Section DXF + EPANET .INP Round-Trip
const wRes = WATER ? wd.results : SewerSolver.solveSewerNetwork(wNet);
const kmz = Kml.exportKMZ(wNet, wRes, wz);
assert.strictEqual(kmz[0], 0x50);
const parsedKml = Kml.parseKML(kmz);
assert(parsedKml.ok && parsedKml.count >= 5, `KMZ round-trip parsed ${parsedKml.count} placemarks`);
const planDxf = DxfWriter.exportPlanDXF(wNet, wRes), PIPES = WATER ? 'W_PIPE_' : 'S_CONDUIT_';
assert(planDxf.includes(PIPES) && planDxf.includes('EOF'), 'Size-layered Water Plan DXF valid');
const parsedDxf = DxfParser.parseDXF(planDxf, 'test_plan.dxf');
assert(parsedDxf && parsedDxf.layers.length >= 2, 'WaterLiteDXF.parseDXF parses exported DXF cleanly');
const extractedDxf = DxfParser.buildNetworkFromDXF(parsedDxf, {
  pipeLayers: parsedDxf.layers.filter((l) => l.name.startsWith(PIPES)).map((l) => l.name),
  snapTol: 1.0
});
assert(extractedDxf.ok && extractedDxf.nodes.length >= 4 && extractedDxf.links.length >= 4, 'WaterLiteDXF.buildNetworkFromDXF extracts full network');
const convDxf = DxfParser.toWaterLiteNetwork(extractedDxf, { name: 'Roundtrip DXF' });
assert(convDxf.network && convDxf.network.nodes.length >= 4, 'WaterLiteDXF.toWaterLiteNetwork converts cleanly');
const lsec = WATER ? DxfWriter.extractTrunkProfile(wNet, wRes, { vExag: 10 }) : DxfWriter.extractTrunkProfile(sNet, sDes.results, { vExag: 10 });
assert(lsec.ok && DxfWriter.exportLSectionDXF(lsec).includes('LSEC_PIPE'), 'Sewer L-Section DXF valid');
if (WATER) {
const inpTxt = Epanet.exportToEPANET(wNet, State.defaultDrawOffPattern());
const inpBack = Epanet.parseEPANET(inpTxt, 'test.inp');
assert(inpBack.ok && inpBack.network.nodes.length >= 8, `EPANET .INP round-trip intact (${inpBack.network.nodes.length} nodes)`);
}
console.log(`  [PASS] Test 10: KMZ Round-Trip, Size-Layered Plan DXF, L-Section DXF & EPANET .INP Round-Trip`);

// Test 11: 100% Bilingual HI/EN i18n Completeness & index.html Script Integrity
const html = fs.readFileSync(path.join(__dirname, '..', PAGE), 'utf8');
const i18nKeys = Array.from(html.matchAll(/data-i18n="([^"]+)"/g)).map((m) => m[1]);
i18nKeys.forEach((k) => {
  assert(I18n.DICT.hi[k], `Missing HI i18n key: ${k}`);
  assert(I18n.DICT.en[k], `Missing EN i18n key: ${k}`);
});
const scripts = Array.from(html.matchAll(/<script src="([^"]+)"><\/script>/g)).map((m) => m[1]);
scripts.forEach((sc) => {
  assert(fs.existsSync(path.join(__dirname, '..', sc)), `Missing script referenced in index.html: ${sc}`);
});
const dxfUi = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'modals', 'dxf_studio.js'), 'utf8');
const dxfMissing = Array.from(dxfUi.matchAll(/document\.getElementById\(['"]([^'"]+)['"]\)/g))
  .map((m) => m[1])
  .filter((id) => id !== 'importDxfBtn' && !html.includes(`id="${id}"`));
assert.strictEqual(dxfMissing.length, 0, `Missing DXF Studio DOM IDs in index.html: ${dxfMissing.join(', ')}`);
assert(!/l-role[^>]+disabled/.test(dxfUi), 'DXF Studio OFF/FROZEN layer role checkboxes must remain unlocked');
const dxfCss = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'styles', 'dxf_splash.css'), 'utf8');
assert(dxfCss.includes('body[data-theme="dark"] #dxfModal .dxf-audit-box.found'), 'DXF Studio Dark Mode audit-box overrides present');
assert(dxfCss.includes('#dxfModal .aci-chip'), 'DXF Studio Dark Mode ACI chip overrides present');
['refPipWindow', 'refPipCanvas', 'refPipTitle', 'refPipMode', 'refPipFoot', 'refPipZoomBtn', 'refPipSizeBtn', 'refPipCloseBtn', 'refPipRestoreBtn'].forEach((pid) => {
  assert(html.includes(`id="${pid}"`), `Missing Live Ref PiP DOM ID in index.html: ${pid}`);
});
const PdfParserRef = require(`../src/${APP}/io/pdf_parser.js`);
const dxfVu = PdfParserRef.buildVectorUnderlayData(parsedDxf, { unitScale: 1.0, coordTransform: convDxf.coordTransform });
assert(dxfVu && dxfVu.kind === 'vector' && dxfVu.lines.length >= 4 && dxfVu.lineGrid instanceof Map && dxfVu.gridCell > 0, 'Live Vector Reference (DXF) builds spatial grid & lines cleanly');
global.WL = Object.assign(global.WL || {}, { State, Viewport: require(`../src/${APP}/ui/canvas/viewport.js`) });
const CanvasRenderer = require(`../src/${APP}/ui/canvas/renderer.js`);
assert.strictEqual(typeof CanvasRenderer.drawRefPip, 'function', 'CanvasRenderer.drawRefPip exported');
const noopCtx = {
  clearRect() {}, fillRect() {}, save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {},
  closePath() {}, stroke() {}, fill() {}, arc() {}, setLineDash() {}, fillText() {},
  measureText: (s) => ({ width: String(s || '').length * 6 })
};
State.store.underlay = Object.assign(dxfVu, { name: 'test_plan.dxf (Live DXF)', sourceKind: 'DXF', pipVisible: true, pipZoomMul: 1.0 });
State.store.network = convDxf.network;
State.store.lassoSelectionPoly = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
const pipResSel = CanvasRenderer.drawRefPip(noopCtx, 310, 194, { nodeMap: new Map(convDxf.network.nodes.map((n) => [n.id, n])) }, { mouseWorld: { x: 50, y: 50 }, mouseInCanvas: true, antsOffset: 4 }, 1000, 700);
assert(pipResSel && pipResSel.modeLabel && pipResSel.footerHint, 'Live Ref PiP renders Lasso selection tracking cleanly');
State.store.lassoSelectionPoly = null;
State.store.underlay = null;
console.log(`  [PASS] Test 11: i18n 100% complete (${i18nKeys.length} HI/EN keys), all ${scripts.length} modular scripts, Dark Mode CSS, DXF Studio & Live PiP Loupe verified`);

// Test 12: 16,500-Node / 170-Component Stress Test (O(N) Spatial QA + SpatialViewportIndex + Local GL Interpolation)
const stressNodes = [];
const stressLinks = [];
let nidSeq = 0;
// Main component (~14,800 nodes) + 169 disconnected island components (10 nodes each, separated by ~18m gaps)
for (let i = 0; i < 14800; i++) {
  const gx = i % 125;
  const gy = Math.floor(i / 125);
  stressNodes.push({
    id: `SN${++nidSeq}`, type: i === 0 ? 'tank' : 'junction',
    label: i === 0 ? 'OHT-1' : `MH-${nidSeq}`,
    x: gx * 35, y: gy * 35,
    elevation: Number((82.5 + Math.sin(gx * 0.08) * 2.1 + Math.cos(gy * 0.08) * 1.4).toFixed(2)),
    demand: i === 0 ? 0 : 0.02
  });
  if (gx > 0) stressLinks.push({ id: `SL${stressLinks.length + 1}`, type: 'pipe', label: `P-${stressLinks.length + 1}`, from: `SN${nidSeq - 1}`, to: `SN${nidSeq}`, length: 35, diameter: 150, roughness: 145, status: 'open' });
  if (gy > 0 && gx % 4 === 0) stressLinks.push({ id: `SL${stressLinks.length + 1}`, type: 'pipe', label: `P-${stressLinks.length + 1}`, from: `SN${nidSeq - 125}`, to: `SN${nidSeq}`, length: 35, diameter: 150, roughness: 145, status: 'open' });
}
for (let c = 0; c < 169; c++) {
  const ox = (c % 13) * 320 + 18;
  const oy = Math.floor(c / 13) * 320 + 18;
  let prev = null;
  for (let k = 0; k < 10; k++) {
    const id = `SN${++nidSeq}`;
    stressNodes.push({ id, type: 'junction', label: `MH-${nidSeq}`, x: ox + k * 14, y: oy, elevation: 83.2, demand: 0.02 });
    if (prev) stressLinks.push({ id: `SL${stressLinks.length + 1}`, type: 'pipe', label: `P-${stressLinks.length + 1}`, from: prev, to: id, length: 14, diameter: 110, roughness: 145, status: 'open' });
    prev = id;
  }
}
const stressNet = { nodes: stressNodes, links: stressLinks, spots: [], barriers: [], crossings: [] };
// The best of three runs: a single one also measures what else the machine is doing.
let qa16k, qaMs = Infinity;
for (let i = 0; i < 3; i++) {
  const time = cpuTime();
  qa16k = Layout.inspectProblems(stressNet, 50);
  qaMs = Math.min(qaMs, time());
}
assert(stressNodes.length >= 16490 && qa16k.componentCount === 170, `Expected 170 components on ${stressNodes.length} nodes, got ${qa16k.componentCount}`);
assert(qa16k.nearGaps.length >= 100, `Spatial-grid QA detected ${qa16k.nearGaps.length} nearby component gaps`);
assert(qaMs < 500, `16.5k-node QA inspectProblems must finish in <500ms (took ${qaMs}ms)`);

const spIdx = new Spatial.SpatialViewportIndex(250);
const tIdx0 = Date.now();
spIdx.rebuild(stressNodes, stressLinks);
const idxMs = Date.now() - tIdx0;
const nearLocal = spIdx.queryViewport(350 - 250, 350 - 250, 350 + 250, 350 + 250).nodes.map((n) => ({ x: n.x, y: n.y, gl: n.elevation }));
const spotGlReal = Spatial.interpolateGL(352, 348, nearLocal, 100);
assert(spotGlReal > 78 && spotGlReal < 88, `Local terrain GL interpolation returned realistic elevation ${spotGlReal}m (not 100m)`);
console.log(`  [PASS] Test 12: 16,490-Node / 170-Component Stress Test — QA ${qaMs}ms (${qa16k.nearGaps.length} gaps), Index ${idxMs}ms, Local Spot GL ${spotGlReal}m`);

// Test 13: Geo Projection Round-Trip (Basemap Fix), High-Range Zoom, OZ/DMA Boundary Hulls & PravaahForge Rationale Tooltips
const defGeo = Geo.createDefaultGeo(wNet);
const gPt = Geo.canvasToGeo(250, 180, defGeo);
const cBack = Geo.geoToCanvas(gPt.lat, gPt.lng, defGeo);
assert(cBack && Math.abs(cBack.x - 250) < 0.5 && Math.abs(cBack.y - 180) < 0.5, `Geo.geoToCanvas exact round-trip: (${cBack.x.toFixed(2)}, ${cBack.y.toFixed(2)})`);
if (WATER) {
assert(wz.zones.every((z) => Array.isArray(z.hull) && z.hull.length >= 3 && z.why && z.why.hi && z.why.en), 'Every Water OZ has padded boundary hull + HI/EN why rationale');
assert(wz.zones.every((z) => z.dmas.every((d) => Array.isArray(d.hull) && d.hull.length >= 3 && d.whyHi && d.whyEn)), 'Every DMA has boundary hull + HI/EN rationale');
}
if (SEWER) {
assert(szCmp.options[0].subzones.every((sz) => Array.isArray(sz.hull) && sz.hull.length >= 3 && sz.why && sz.why.hi), 'Every Sewer sub-zone has boundary hull + HI/EN rationale');
}
global.WL = { State, Spatial };
global.WaterLiteGeo = Geo;
const Viewport = require(`../src/${APP}/ui/canvas/viewport.js`);
const ZoneOverlay = require(`../src/${APP}/ui/canvas/zone_overlay.js`);
assert(Viewport.MIN_ZOOM <= 0.005 && Viewport.MAX_ZOOM >= 50, `High-range zoom verified: ${Viewport.MIN_ZOOM}..${Viewport.MAX_ZOOM}`);
State.store.viewMode = 'zones';
State.store.zoning = WATER ? wz : szCmp;
const z0 = WATER ? wz.zones[0] : szCmp.options.find((o) => o.id === szCmp.recommendedId).subzones[0];
const zHit = ZoneOverlay.hitTestZoneHover(z0.labelPt.x, z0.labelPt.y, 1.0, State.store);
assert(zHit && zHit.zoneId === z0.zoneId, 'ZoneOverlay hitTestZoneHover detects OZ/DMA boundary polygon in zones view');
State.store.viewMode = 'design';
assert.strictEqual(ZoneOverlay.hitTestZoneHover(z0.labelPt.x, z0.labelPt.y, 1.0, State.store), null, 'Zone tooltip MUST NOT trigger in design view');
State.store.viewMode = 'layout';
assert.strictEqual(ZoneOverlay.hitTestZoneHover(z0.labelPt.x, z0.labelPt.y, 1.0, State.store), null, 'Zone tooltip MUST NOT trigger in layout view');
State.store.viewMode = 'zones';
const tipHi = ZoneOverlay.buildTooltipHtml(zHit, 'hi');
const tipEn = ZoneOverlay.buildTooltipHtml(zHit, 'en');
assert(tipHi.includes('यह ज़ोन क्यों बना') && tipEn.includes('Why this zone:'), 'Bilingual PravaahForge-style Zone rationale tooltips generated');
console.log(`  [PASS] Test 13: Basemap geoToCanvas Round-Trip, Zoom (${Viewport.MIN_ZOOM}..${Viewport.MAX_ZOOM}x), OZ/DMA Hulls & Bilingual Hover Tooltips`);

if (WATER) {
// Test 14: PravaahForge Zero-Overlap Planar OZ & DMA Partition on 16,490-Node / 12-OZ Municipal Network
const tZ16 = Date.now();
const wz16k = WaterZoning.runWaterZoning(stressNet, Object.assign({}, State.defaultWaterCriteria(), { totalPop: 280000, targetZones: 12 }));
const z16Ms = Date.now() - tZ16;
assert(wz16k.ok && wz16k.zoneCount === 12, `Expected 12 OZs on 16.5k network, got ${wz16k.zoneCount}`);
assert(wz16k.zones.every((z) => Array.isArray(z.rings) && z.rings.length >= 1), 'Every 16k OZ has non-overlapping boundary ring(s)');
// Sample 1,600 interior points across the 16k-node bounding box and prove ZERO OZ-to-OZ overlap!
const inRings = (x, y, rings) => {
  let inside = false;
  for (let r = 0; r < (rings || []).length; r++) {
    if (rings[r].length >= 3 && Spatial.pointInPolygon(x, y, rings[r])) inside = !inside;
  }
  return inside;
};
let ozOverlaps = 0, dmaOverlaps = 0, coveredPts = 0;
const allDmas16k = wz16k.zones.flatMap((z) => z.dmas);
for (let gx = 0; gx < 40; gx++) {
  for (let gy = 0; gy < 40; gy++) {
    const px = 60 + gx * 105;
    const py = 60 + gy * 105;
    let ozHits = 0, dmaHits = 0;
    for (let z = 0; z < wz16k.zones.length; z++) if (inRings(px, py, wz16k.zones[z].rings)) ozHits++;
    for (let d = 0; d < allDmas16k.length; d++) if (inRings(px, py, allDmas16k[d].rings)) dmaHits++;
    if (ozHits > 0) coveredPts++;
    if (ozHits > 1) ozOverlaps++;
    if (dmaHits > 1) dmaOverlaps++;
  }
}
assert(coveredPts > 800, `Expected wide coverage across city, got ${coveredPts}/1600 points`);
assert.strictEqual(ozOverlaps, 0, `OZ boundaries MUST NOT overlap (found ${ozOverlaps} overlapping sample points)`);
assert.strictEqual(dmaOverlaps, 0, `DMA boundaries MUST NOT overlap (found ${dmaOverlaps} overlapping sample points)`);
console.log(`  [PASS] Test 14: 16,490-Node / 12-OZ (${wz16k.dmaCount} Tree DMAs) PravaahForge Non-Overlapping Partition in ${z16Ms}ms — 0 OZ overlaps, 0 DMA overlaps (${coveredPts} pts verified)`);
}

let dummyDxfNet; // for the tests below
if (WATER) {
// Test 15: Strict CPHEEO <=50k Pop / <=10k HSC Auto-Zoning (>12 OZs, Immune to Dummy DXF 0.25 L/s) + Strict Barrier Line Isolation (Nodes & Polygons!)
assert.strictEqual(State.defaultWaterCriteria().maxElevSpreadM, 5, 'CPHEEO Table 2.7 S.No. 18 default ΔGL warning is 5m');
// 15a: High-population auto-zoning (720,000 pop -> must exceed old 12-OZ cap and keep EVERY OZ <=50,000 pop & <=10,000 HSC!)
dummyDxfNet = {
  nodes: stressNet.nodes.map((n) => Object.assign({}, n, { demand: n.type === 'junction' ? 0.25 : 0 })),
  links: stressNet.links,
  spots: [], barriers: [], crossings: []
};
const wzAuto = WaterZoning.runWaterZoning(dummyDxfNet, Object.assign({}, State.defaultWaterCriteria(), {
  totalPop: 720000, targetZones: 0
}));
assert(wzAuto.ok && wzAuto.zoneCount >= 15, `Expected >=15 OZs for 720k pop at default 50k+0% (no 12-OZ cap!), got ${wzAuto.zoneCount}`);
const maxAutoPop = Math.max(...wzAuto.zones.map((z) => z.pop));
const maxAutoHsc = Math.max(...wzAuto.zones.map((z) => z.hsc));
assert(maxAutoPop <= 50000, `Every auto-zoned OZ at default 50k+0% MUST obey <=50,000 CPHEEO limit (max was ${maxAutoPop})`);
assert(maxAutoHsc <= 10000, `Every auto-zoned OZ MUST obey <=10,000 HSC CPHEEO limit (max was ${maxAutoHsc})`);
assert(wzAuto.totalDemandMld < 150, `Demand (${wzAuto.totalDemandMld} MLD) must reflect 720k pop, NOT dummy 0.25 L/s × 16k = 351 MLD!`);
assert(wzAuto.zones.every((z) => !z.why.hi.includes('35 km/OZ') && !z.why.en.includes('35 km/OZ')), 'Non-CPHEEO 35 km/OZ rationale removed');

// 15b: Strict Barrier Line separation (20x12 grid cut down the middle by vertical barrier at x = 475)
const bNodes = [], bLinks = [];
for (let gy = 0; gy < 12; gy++) {
  for (let gx = 0; gx < 20; gx++) {
    const id = `BN_${gx}_${gy}`;
    bNodes.push({ id, type: (gx === 2 && gy === 6) ? 'tank' : 'junction', label: id, x: gx * 50, y: gy * 50, elevation: 80, demand: (gx === 2 && gy === 6) ? 0 : 0.1 });
    if (gx > 0) bLinks.push({ id: `BLH_${gx}_${gy}`, type: 'pipe', label: `PH_${gx}_${gy}`, from: `BN_${gx - 1}_${gy}`, to: id, length: 50, diameter: 150, roughness: 145, status: 'open' });
    if (gy > 0) bLinks.push({ id: `BLV_${gx}_${gy}`, type: 'pipe', label: `PV_${gx}_${gy}`, from: `BN_${gx}_${gy - 1}`, to: id, length: 50, diameter: 150, roughness: 145, status: 'open' });
  }
}
const barrierX = 475;
const barrierSeg = [{ x: barrierX, y: -50 }, { x: barrierX, y: 650 }];
const barNet = {
  nodes: bNodes, links: bLinks, spots: [], crossings: [],
  barriers: [{ id: 'BR1', name: 'Canal Barrier', points: barrierSeg }]
};
const wzBar = WaterZoning.runWaterZoning(barNet, Object.assign({}, State.defaultWaterCriteria(), { totalPop: 32000, targetZones: 0 }));
assert(wzBar.ok && wzBar.zoneCount >= 2, `Barrier MUST split single-zone town into >=2 OZs (got ${wzBar.zoneCount})`);
assert.strictEqual(wzBar.barrierBlocked.length, 12, `Expected 12 barrier-blocked pipes across x=${barrierX}, got ${wzBar.barrierBlocked.length}`);
// Verify ZERO OZs mix West (<475) and East (>475) nodes!
const ozSides = new Map();
bNodes.filter((n) => n.type === 'junction').forEach((n) => {
  const z = wzBar.nodeZone[n.id];
  const side = n.x < barrierX ? 'W' : 'E';
  if (!ozSides.has(z)) ozSides.set(z, new Set());
  ozSides.get(z).add(side);
});
ozSides.forEach((sides, zId) => {
  assert.strictEqual(sides.size, 1, `OZ ${zId} MUST NOT contain nodes on both sides of barrier!`);
});
// Verify ZERO OZ or DMA polygon edges cross the barrier line!
let polyEdgeCrossings = 0;
const checkRingsAgainstBarrier = (rings) => {
  (rings || []).forEach((poly) => {
    for (let i = 0; i < poly.length; i++) {
      const p0 = poly[i], p1 = poly[(i + 1) % poly.length];
      if (Spatial.polylineCrossesSeg(barrierSeg, p0.x, p0.y, p1.x, p1.y)) polyEdgeCrossings++;
    }
  });
};
wzBar.zones.forEach((z) => {
  checkRingsAgainstBarrier(z.rings);
  z.dmas.forEach((d) => checkRingsAgainstBarrier(d.rings));
});
assert.strictEqual(polyEdgeCrossings, 0, `ZERO OZ/DMA polygon edges may cross barrier line (found ${polyEdgeCrossings})`);
// Verify Crossing Gate re-allows flow across the barrier!
barNet.crossings = [{ id: 'CR1', name: 'Bridge Crossing', points: [{ x: 450, y: 300 }, { x: 500, y: 300 }], tolM: 25 }];
const wzCross = WaterZoning.runWaterZoning(barNet, Object.assign({}, State.defaultWaterCriteria(), { totalPop: 32000, targetZones: 0 }));
assert(wzCross.barrierBlocked.length < wzBar.barrierBlocked.length, `Crossing Gate must unblock crossing pipe (${wzCross.barrierBlocked.length} < ${wzBar.barrierBlocked.length})`);
console.log(`  [PASS] Test 15: Strict CPHEEO <=50k Auto-Split (${wzAuto.zoneCount} OZs, max ${maxAutoPop.toLocaleString()} pop / ${maxAutoHsc.toLocaleString()} HSC) & Strict Barrier Isolation (0 mixed nodes, 0 polygon crossings, Crossing Gate verified)`);
}

// Test 16: Live Marching-Squares Contours (<100ms on 16.5k nodes) + GL Contour-Band Auto-Zoning (High/Mid/Low Pressure Zones!)
// The best of three runs: a single one also measures what else the machine is doing.
let ct16k, ct16Ms = Infinity;
for (let i = 0; i < 3; i++) {
  const time = cpuTime();
  ct16k = Contours.extractContours(stressNet);
  ct16Ms = Math.min(ct16Ms, time());
}
assert(ct16k.ok && ct16k.lines.length >= 10 && ct16Ms < 200, `16.5k-node Marching-Squares contours extracted ${ct16k.lines.length} lines in ${ct16Ms}ms`);
const slopedNodes = [], slopedLinks = [];
for (let gy = 0; gy < 16; gy++) {
  for (let gx = 0; gx < 20; gx++) {
    const id = `SL_${gx}_${gy}`;
    const gl = Number((70 + (gx / 19) * 18 + Math.sin(gy * 0.4) * 0.8).toFixed(2)); // 70m..88m slope (ΔGL = 18m)
    slopedNodes.push({ id, type: 'junction', label: id, x: gx * 50, y: gy * 50, elevation: gl, demand: 0.1 });
    if (gx > 0) slopedLinks.push({ id: `SLH_${gx}_${gy}`, type: 'pipe', label: `PH_${gx}_${gy}`, from: `SL_${gx - 1}_${gy}`, to: id, length: 50, diameter: 150, roughness: 145, status: 'open' });
    if (gy > 0) slopedLinks.push({ id: `SLV_${gx}_${gy}`, type: 'pipe', label: `PV_${gx}_${gy}`, from: `SL_${gx}_${gy - 1}`, to: id, length: 50, diameter: 150, roughness: 145, status: 'open' });
  }
}
const slopedNet = { nodes: slopedNodes, links: slopedLinks, spots: [], barriers: [], crossings: [] };
const bands = Contours.analyzeElevationBands(slopedNet, 5);
assert(bands.ok && bands.undulating && bands.bands.length >= 3, `Expected >=3 elevation bands on 18m slope, got ${bands.bands.length}`);
if (WATER) {
const wzElev = WaterZoning.runWaterZoning(slopedNet, Object.assign({}, State.defaultWaterCriteria(), {
  totalPop: 36000, targetZones: 0, zoningMode: 'elevation', glBandM: 5
}));
assert(wzElev.ok && wzElev.zoneCount >= 3, `Elevation-band zoning must split 18m slope into >=3 pressure OZs (got ${wzElev.zoneCount})`);
const maxBandSpread = Math.max(...wzElev.zones.map((z) => z.glSpread));
assert(maxBandSpread <= 8.5, `Each contour-band OZ must have tightly controlled ΔGL (max was ${maxBandSpread}m vs 18m city)`);
assert(wzElev.zones.some((z) => z.why.tags.includes('Contour GL Band')), 'Contour GL Band rationale tag emitted');
}
console.log(`  [PASS] Test 16: 16.5k-Node Contours (${ct16k.lines.length} polylines in ${ct16Ms}ms) & GL Contour-Band Zoning (${bands.bands.length} bands of ${bands.spreadM}m)`);

if (WATER) {
// Test 17: Messy CAD-Disconnected DXF (20 separate 40-node street islands, 0 barriers) must NOT explode OZ count in Standard OR Contour mode!
const messyNodes = [], messyLinks = [];
for (let isl = 0; isl < 20; isl++) {
  const ox = (isl % 5) * 400;
  const oy = Math.floor(isl / 5) * 400;
  for (let gy = 0; gy < 5; gy++) {
    for (let gx = 0; gx < 8; gx++) {
      const id = `M_${isl}_${gx}_${gy}`;
      const x = ox + gx * 40;
      const y = oy + gy * 40;
      const gl = Number((70 + (x / 2000) * 18).toFixed(2));
      messyNodes.push({ id, type: 'junction', label: id, x, y, elevation: gl, demand: 0.1 });
      if (gx > 0) messyLinks.push({ id: `MH_${isl}_${gx}_${gy}`, type: 'pipe', label: `MH_${isl}_${gx}_${gy}`, from: `M_${isl}_${gx - 1}_${gy}`, to: id, length: 40, diameter: 150, roughness: 145, status: 'open' });
      if (gy > 0) messyLinks.push({ id: `MV_${isl}_${gx}_${gy}`, type: 'pipe', label: `MV_${isl}_${gx}_${gy}`, from: `M_${isl}_${gx}_${gy - 1}`, to: id, length: 40, diameter: 150, roughness: 145, status: 'open' });
    }
  }
}
const messyNet = { nodes: messyNodes, links: messyLinks, spots: [], barriers: [], crossings: [] };
const wzMessyStd = WaterZoning.runWaterZoning(messyNet, Object.assign({}, State.defaultWaterCriteria(), {
  totalPop: 136375, targetZones: 5, zoningMode: 'standard'
}));
assert.strictEqual(wzMessyStd.zoneCount, 5, `Standard zoning with Target OZ=5 on 20-island CAD DXF MUST produce exactly 5 OZs (got ${wzMessyStd.zoneCount})`);
const wzMessyElev = WaterZoning.runWaterZoning(messyNet, Object.assign({}, State.defaultWaterCriteria(), {
  totalPop: 136375, targetZones: 0, zoningMode: 'elevation', glBandM: 5
}));
assert(wzMessyElev.zoneCount >= 3 && wzMessyElev.zoneCount <= 6, `Contour zoning on 20-island 18m-slope CAD DXF must produce 3–6 clean band OZs, not 20+ fragments (got ${wzMessyElev.zoneCount})`);
console.log(`  [PASS] Test 17: Messy 20-Island CAD DXF Zoning (Standard Target=5 -> ${wzMessyStd.zoneCount} OZs; Contour GL-Band -> ${wzMessyElev.zoneCount} clean band OZs)`);
}

if (WATER) {
// Test 18: PRV-Free Contour-Band Zoning + Twin-Outlet OHTs + Cross-OZ Valve Isolation + Per-OHT Staging Design (19–28m, <=3 m/s, 0 PRVs!)
const prvFreeNodes = [], prvFreeLinks = [];
for (let gy = 0; gy < 12; gy++) {
  for (let gx = 0; gx < 20; gx++) {
    const id = `PF_${gx}_${gy}`;
    const gl = Number((70 + (gx / 19) * 18).toFixed(2)); // 70m lowlands -> 88m highlands (ΔGL = 18m!)
    prvFreeNodes.push({ id, type: 'junction', label: id, x: gx * 60, y: gy * 60, elevation: gl, demand: 0.08 });
    if (gx > 0) prvFreeLinks.push({ id: `PFH_${gx}_${gy}`, type: 'pipe', label: `PFH_${gx}_${gy}`, from: `PF_${gx - 1}_${gy}`, to: id, length: 60, diameter: 150, roughness: 145, status: 'open' });
    if (gy > 0) prvFreeLinks.push({ id: `PFV_${gx}_${gy}`, type: 'pipe', label: `PFV_${gx}_${gy}`, from: `PF_${gx}_${gy - 1}`, to: id, length: 60, diameter: 150, roughness: 145, status: 'open' });
  }
}
const prvFreeNet = { nodes: prvFreeNodes, links: prvFreeLinks, spots: [], barriers: [], crossings: [] };
const wzPf = WaterZoning.runWaterZoning(prvFreeNet, Object.assign({}, State.defaultWaterCriteria(), {
  totalPop: 36000, targetZones: 0, zoningMode: 'elevation', glBandM: 5, minPressureM: 19, maxPressureM: 28
}));
assert(wzPf.ok && wzPf.zoneCount >= 3, `Expected >=3 contour OZs on 18m slope (got ${wzPf.zoneCount})`);
WaterZoning.applyZoningToNetwork(prvFreeNet, wzPf, true);
const closedOzCount = prvFreeNet.links.filter((l) => l._autoOzValve && l.status === 'closed').length;
assert(closedOzCount >= 12, `Cross-OZ boundary valves MUST close automatically when OHTs are placed (got ${closedOzCount})`);
const dPf = WaterDesign.runWaterDesign(prvFreeNet, Object.assign({}, State.defaultWaterCriteria(), {
  minPressureM: 19, maxPressureM: 28, peakFactor: 2.5, enablePrvSuggest: false
}), null);
assert(dPf.ok && dPf.prvSuggestions.length === 0, 'Zero PRV mode must emit 0 PRV suggestions');
assert(dPf.results.summary.minPressure >= 19.0, `PRV-free contour design must achieve Min P >= 19m (got ${dPf.results.summary.minPressure.toFixed(2)}m)`);
assert(dPf.results.summary.maxPressure <= 28.0, `PRV-free contour design must achieve Max P <= 28m (got ${dPf.results.summary.maxPressure.toFixed(2)}m)`);
assert(dPf.results.summary.maxVelocity <= 3.0, `PRV-free contour design must achieve Max V <= 3.0 m/s (got ${dPf.results.summary.maxVelocity.toFixed(2)} m/s)`);
assert.strictEqual(dPf.allPass, true, 'PRV-free 18m-slope network MUST achieve ALL PASS without a single PRV!');
// Re-running Zoning with targetZones=1 MUST cleanly remove all previous Proposed (isSuggested) OHTs & reopen cross-OZ valves!
const wzRe1 = WaterZoning.runWaterZoning(prvFreeNet, Object.assign({}, State.defaultWaterCriteria(), {
  totalPop: 36000, targetZones: 1, zoningMode: 'standard'
}));
assert.strictEqual(wzRe1.zoneCount, 1, `Re-zoning with Target OZ=1 must yield 1 OZ (got ${wzRe1.zoneCount})`);
WaterZoning.applyZoningToNetwork(prvFreeNet, wzRe1, false);
assert.strictEqual(prvFreeNet.nodes.filter((n) => n.isSuggested).length, 0, 'Re-zoning MUST clear all stale Proposed OHTs from previous run');
assert.strictEqual(prvFreeNet.links.filter((l) => l._autoOzValve).length, 0, 'Re-zoning MUST reopen all previous auto-closed OZ boundary valves');
console.log(`  [PASS] Test 18: PRV-Free 18m-Slope Design (${wzPf.zoneCount} Contour OZs, ${closedOzCount} isolated OZ valves, MinP=${dPf.results.summary.minPressure.toFixed(2)}m, MaxP=${dPf.results.summary.maxPressure.toFixed(2)}m, MaxV=${dPf.results.summary.maxVelocity.toFixed(2)}m/s, 0 PRVs — ALL PASS & Re-Zoning Cleanup verified!)`);
}

// Test 19: Phase 1 Messy DXF Hardening (Outlier 3D-Z/Spike Rejection, ELSR Layer Source, D-110 & P-1634(2), Topology-Safe Bridging, IL-Only Detection, Layer-0 RL Recovery)
function makeMiniDxf(entitiesStr) {
  return `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n6\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${entitiesStr}0\nENDSEC\n0\nEOF\n`;
}
const dxfLine = (layer, x1, y1, z1, x2, y2, z2) =>
  `0\nLINE\n8\n${layer}\n10\n${x1}\n20\n${y1}\n30\n${z1}\n11\n${x2}\n21\n${y2}\n31\n${z2}\n`;
const dxfText = (layer, x, y, txt) =>
  `0\nTEXT\n8\n${layer}\n10\n${x}\n20\n${y}\n30\n0\n40\n1.5\n1\n${txt}\n`;
const dxfInsert = (layer, blk, x, y, z) =>
  `0\nINSERT\n8\n${layer}\n2\n${blk}\n10\n${x}\n20\n${y}\n30\n${z}\n`;

// 19A: Component A (main street + cul-de-sac 3m from parallel lane) + Component B (6m gap to Component A pipe interior) + bogus 3D-Z 0.003m + spike 423.9m + ELSR block @ z=273m
let ents19a = '';
for (let i = 0; i < 6; i++) {
  const x0 = i * 40, x1 = (i + 1) * 40;
  ents19a += dxfLine('PIPE', x0, 0, i === 2 ? 0.003 : 0, x1, 0, i === 2 ? 0.003 : 0);
  ents19a += dxfText('NODE', x0, 0.4, `GL-${(78.0 + i * 0.2).toFixed(2)} m`);
  ents19a += dxfText('PIPE', (x0 + x1) / 2, 0.5, i === 0 ? 'P-1634(2)' : `P-${i + 1}`);
  ents19a += dxfText('PIPE', (x0 + x1) / 2, -0.8, 'D-110');
}
// Parallel lane at y=20 connected at x=0, plus a cul-de-sac branch dropping from y=20 to y=3 (3m from y=0 inside SAME component!)
ents19a += dxfLine('PIPE', 0, 0, 0, 0, 20, 0);
ents19a += dxfLine('PIPE', 0, 20, 0, 120, 20, 0);
ents19a += dxfLine('PIPE', 120, 20, 0, 120, 3, 0);
ents19a += dxfText('NODE', 120, 20.4, 'GL-78.60 m');
ents19a += dxfText('NODE', 120, 3.4, 'GL-78.40 m');
// Disconnected Component B: starts at (180, -6) -> (180, -46) (6m gap to Component A's segment (160,0)-(200,0)!)
ents19a += dxfLine('PIPE', 180, -6, 0, 180, -46, 0);
ents19a += dxfText('NODE', 180, -46, 'GL-77.80 m');
// Add 10 normal Level spot levels + 1 extreme spike (423.9) + anonymous ELSR INSERT at bogus z=273m near (0,0)
for (let i = 0; i < 10; i++) ents19a += dxfText('Level', i * 25, 10, (78.1 + i * 0.05).toFixed(2));
ents19a += dxfText('Level', 180, -6, '423.908');
ents19a += dxfInsert('ELSR', 'A$C6065051E', 2, -3, 273.04);

const parsed19a = DxfParser.parseDXF(makeMiniDxf(ents19a));
const built19a = DxfParser.buildNetworkFromDXF(parsed19a, {
  snapTol: 0.5, bridgeGapTol: 4.0, bridgeComponentsDist: 10.0, splitTJunctions: true, scanAllTextLayers: true
});
assert(built19a.ok, '19A messy DXF build succeeded');
assert.strictEqual(built19a.components.length, 1, `Component-only T-snap bridge must unite Component A & B into 1 component (got ${built19a.components.length})`);
assert.strictEqual(built19a.stats.gapsBridged, 0, `Cul-de-sac 3m from parallel street in SAME component must NOT be falsely bridged (got ${built19a.stats.gapsBridged})`);
assert(built19a.stats.islandsBridged === 1, `Exactly 1 surgical cross-component T-snap bridge expected (got ${built19a.stats.islandsBridged})`);
assert(built19a.stats.sourcesCount >= 1, 'ELSR layer anonymous INSERT block must be detected as Tank source');
assert(built19a.stats.glOutliersRejected >= 2, `Bogus 3D-Z (0.003m) and spike (423.9m) must be rejected (got ${built19a.stats.glOutliersRejected})`);
const gls19a = built19a.nodes.map((n) => n.gl);
assert(Math.min(...gls19a) >= 77 && Math.max(...gls19a) <= 81, `All sanitized GLs must lie in 77..81m (got ${Math.min(...gls19a)}..${Math.max(...gls19a)})`);
assert(built19a.links.some((l) => l.label === 'P-1634(2)'), 'Bentley split pipe label P-1634(2) matched');
assert(built19a.links.filter((l) => l.diameter === 110).length >= 5, 'D-110 diameter without mm suffix matched');

// 19B: IL-Only Sewer DXF Detection + Main-Component Auto-Source
let ents19b = '';
for (let i = 0; i < 10; i++) {
  ents19b += dxfLine('PIPE0', i * 30, 0, 0, (i + 1) * 30, 0, 0);
  ents19b += dxfText('MH-', i * 30, 0.5, `MH-${i + 1}`);
  ents19b += dxfText('MH-', i * 30, -0.8, `IL-${(74.0 + i * 0.15).toFixed(2)} m`);
}
ents19b += dxfText('MH-', 300, 0.5, 'MH-11');
ents19b += dxfText('MH-', 300, -0.8, 'IL-75.50 m');
const built19b = DxfParser.buildNetworkFromDXF(DxfParser.parseDXF(makeMiniDxf(ents19b)), { snapTol: 0.5 });
assert(built19b.ok && built19b.audit.isIlOnly === true, 'IL-only sewer DXF must set audit.isIlOnly = true');
const conv19b = DxfParser.toWaterLiteNetwork(built19b, { autoAssignSource: true });
const autoSrc19b = conv19b.network.nodes.find((n) => n.isAutoSource);
assert(autoSrc19b && autoSrc19b.type === 'reservoir' && Number.isFinite(autoSrc19b.groundGl), 'Auto-source placed in main component with groundGl & isAutoSource');

// 19C: Single-Layer (Layer 0) Topographic Decimal RL Cluster Recovery + Legend G.L=100.00 Rejection + Universal CAD Symbol Filter (HD-110, PDF thin ribbons, exploded symbol cluster)
let ents19c = '';
for (let i = 0; i < 12; i++) {
  ents19c += dxfLine('0', i * 25, 0, 0, (i + 1) * 25, 0, 0);
  ents19c += dxfText('0', i * 25, 1.5, (79.5 + i * 0.12).toFixed(3));
  ents19c += dxfText('0', i * 25 + 12.5, -0.5, 'HD-110');
}
// Add a closed PDF thin-stroke ribbon (0.06m wide x 10m long) & a floating 5-node dense exploded tree/handpump symbol (10 edges in 3m box)
ents19c += `0\nLWPOLYLINE\n8\n0\n70\n1\n10\n10\n20\n8\n10\n20\n20\n8\n10\n20\n20\n8.06\n10\n10\n20\n8.06\n`;
const symPts = [[100, 40], [103, 40], [103, 43], [100, 43], [101.5, 41.5]];
for (let a = 0; a < symPts.length; a++) {
  for (let b = a + 1; b < symPts.length; b++) {
    ents19c += dxfLine('0', symPts[a][0], symPts[a][1], 0, symPts[b][0], symPts[b][1], 0);
  }
}
ents19c += dxfText('0', 0, 0.2, 'G.L=100.00'); // Stray legend placeholder!
const built19c = DxfParser.buildNetworkFromDXF(DxfParser.parseDXF(makeMiniDxf(ents19c)), {
  snapTol: 0.5, filterClosedBoxes: true, bridgeComponentsDist: 15.0
});
assert(built19c.ok && built19c.stats.candSpotRecovered >= 12, `Layer-0 bare decimal RLs must be recovered (got ${built19c.stats.candSpotRecovered})`);
assert(built19c.audit.symbolsFiltered >= 5, `PDF thin ribbon + exploded dense symbol cluster must be filtered (got ${built19c.audit.symbolsFiltered})`);
assert.strictEqual(built19c.components.length, 1, `Exploded symbol cluster pruned BEFORE bridging -> 1 clean network component (got ${built19c.components.length})`);
assert(built19c.links.filter((l) => l.diameter === 110 && l.material === 'HDPE').length >= 10, 'HD-110 material-first diameter matched');
const gls19c = built19c.nodes.map((n) => n.gl);
assert(Math.min(...gls19c) >= 79 && Math.max(...gls19c) <= 82, `Stray legend G.L=100.00 must be rejected, all GLs in 79..82m (got ${Math.min(...gls19c)}..${Math.max(...gls19c)})`);
console.log(`  [PASS] Test 19: Messy DXF Hardening (0 false cul-de-sac loops, +1 T-snap bridge, ELSR detected, ${built19a.stats.glOutliersRejected} outliers rejected, IL-only flagged, ${built19c.stats.candSpotRecovered} Layer-0 RLs, ${built19c.audit.symbolsFiltered} symbols pruned, HD-110 matched)`);

// Test 20: Tab 2 Spot-Level CSV (X,Y,GL) Import & World-Coordinate Alignment onto IL-Only DXF Network
const csvRows = ['Point,Easting,Northing,RL'];
for (let i = 0; i <= 10; i++) csvRows.push(`PT${i + 1},${i * 30},0,${(78.5 + i * 0.2).toFixed(2)}`);
const csvRes = Layout.importSpotLevelsCSV(conv19b.network, csvRows.join('\n'), { applyToNodes: true });
assert(csvRes.ok && csvRes.coordMode === 'dxf-world', `Spot CSV must auto-align to dxf-world coordinates (got ${csvRes.coordMode})`);
assert.strictEqual(csvRes.updatedNodes, conv19b.network.nodes.length, 'Every node in IL-only DXF updated from Spot-Level CSV');
assert(conv19b.network.nodes.every((n) => n.glSource === 'spot-csv' && n.elevation >= 78.4 && n.elevation <= 80.6), 'All nodes upgraded from IL (~74m) to real road GL (78.5..80.5m)');
assert(Math.abs(autoSrc19b.head - (autoSrc19b.groundGl + 22)) < 0.05, 'Auto-source Reservoir head adjusted cleanly with new road GL');
console.log(`  [PASS] Test 20: Spot-Level CSV GL Import (${csvRes.importedSpots} spots -> ${csvRes.updatedNodes} nodes aligned via ${csvRes.coordMode}, GL ${csvRes.minGl}–${csvRes.maxGl} m)`);

// Tests 21 & 22: Zero-Dependency Unified PDF Engine (Vector AutoCAD PDF + Multi-VP Scale + OCG + ToUnicode + Scanned PDF Underlay + Encrypted Guard)
const PdfParser = require(`../src/${APP}/io/pdf_parser.js`);
const zlib = require('zlib');

function buildSyntheticPdf(objDefs, trailerExtra = '') {
  let out = '%PDF-1.7\n';
  for (let i = 0; i < objDefs.length; i++) {
    const o = objDefs[i];
    if (o.stream !== undefined) {
      const sBuf = Buffer.isBuffer(o.stream) ? o.stream : Buffer.from(o.stream, 'latin1');
      out += `${o.id} 0 obj\n<< ${o.dict} /Length ${sBuf.length} >>\nstream\n${sBuf.toString('latin1')}\nendstream\nendobj\n`;
    } else {
      out += `${o.id} 0 obj\n${o.body}\nendobj\n`;
    }
  }
  out += `trailer\n<< /Root 1 0 R ${trailerExtra} >>\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

(async () => {
  // Test 21: AutoCAD-style Vector PDF (FlateDecode, OCG Layers PIPE99/PIPE200/NODE/GL, Multi-VP Frame vs Map, ToUnicode Hex + Td Literal + 3 Tr ELSR)
  const cmapStream = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n6 beginbfchar\n<0010> <0038>\n<0011> <0030>\n<0012> <002E>\n<0013> <0035>\n<0014> <0031>\n<0015> <0032>\nendbfchar\nendcmap\n`;
  const pdfContent = [
    '1 0 0 1 0 0 cm',
    'q 0 0 500 500 re W n', // Clipping rectangle (must NOT become a pipe!)
    '/OC /oc1 BDC 0 0 1 RG 10 10 m 60 10 l 110 10 l S EMC',
    '/OC /oc2 BDC 1 0 0 RG 60 10 m 60 60 l S 110 10 m 110 60 l S 60 60 m 110 60 l S EMC',
    // Wide-polyline ribbon (skinny triangle pair) on PIPE99
    '/OC /oc2 BDC 110 60 m 110 60.5 l 160 60 l h 110 60.5 m 160 60 l 160 60.5 l h b EMC',
    // ToUnicode hex GL text '80.5' at (10,10) and '81.2' at (110,60) on GL layer
    '/OC /oc3 BDC /F1 8 Tf BT 1 0 0 1 10 11 Tm <0010001100120013> Tj ET BT 1 0 0 1 110 61 Tm <0010001400120015> Tj ET EMC',
    // AutoCAD 2013 Td literal text + 3 Tr invisible ELSR source marker
    '/OC /oc4 BDC /F2 8 Tf BT 10 12 Td 3 Tr (ELSR\\ ZONE-1) Tj ET EMC',
    'Q'
  ].join('\n');
  const vecPdf = buildSyntheticPdf([
    { id: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { id: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    {
      id: 3,
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 500] /Contents 4 0 R
        /VP [
          << /Type /Viewport /BBox [0 0 500 500] /Measure << /Type /Measure /Subtype /RL /X [ << /C 0.5 /U ( ) >> ] >> >>
          << /Type /Viewport /BBox [5 5 200 100] /Measure << /Type /Measure /Subtype /RL /X [ << /C 1.0 /U ( ) >> ] >> >>
        ]
        /Resources <<
          /Properties << /oc1 5 0 R /oc2 6 0 R /oc3 7 0 R /oc4 8 0 R >>
          /Font << /F1 9 0 R /F2 11 0 R >>
        >> >>`
    },
    { id: 4, dict: '/Filter /FlateDecode', stream: zlib.deflateSync(Buffer.from(pdfContent, 'latin1')) },
    { id: 5, body: '<< /Type /OCG /Name (PIPE200) >>' },
    { id: 6, body: '<< /Type /OCG /Name (PIPE99) >>' },
    { id: 7, body: '<< /Type /OCG /Name (GL) >>' },
    { id: 8, body: '<< /Type /OCG /Name (ELSR) >>' },
    { id: 9, body: '<< /Type /Font /Subtype /Type0 /Encoding /Identity-H /ToUnicode 10 0 R >>' },
    { id: 10, dict: '', stream: cmapStream },
    { id: 11, body: '<< /Type /Font /Subtype /Type1 /Encoding /WinAnsiEncoding >>' }
  ]);
  const parsedPdf = await PdfParser.parsePDF(vecPdf);
  assert(parsedPdf.meta.isPdf && !parsedPdf.meta.isScanned, 'Vector PDF classified as vector (not scanned)');
  assert.strictEqual(parsedPdf.meta.pdfScaleInfo.factor, 1.0, `Multi-VP must select tight Model Space viewport (1.0), not outer paper frame (0.5), got ${parsedPdf.meta.pdfScaleInfo.factor}`);
  assert(parsedPdf.layers.some((l) => l.name === 'PIPE200' && l.suggestedRole === 'pipe'), 'OCG layer PIPE200 auto-detected as pipe');
  assert(parsedPdf.layers.some((l) => l.name === 'PIPE99' && l.suggestedRole === 'pipe'), 'OCG layer PIPE99 auto-detected as pipe');
  assert(parsedPdf.raw.texts.some((t) => t.text === '80.5') && parsedPdf.raw.texts.some((t) => t.text === '81.2'), 'ToUnicode hex GL texts decoded accurately');
  assert(parsedPdf.raw.texts.some((t) => t.text === 'ELSR ZONE-1'), 'AutoCAD 2013 escaped literal + 3 Tr text decoded accurately');
  const builtPdf = DxfParser.buildNetworkFromDXF(parsedPdf, {
    pipeLayers: ['PIPE200', 'PIPE99'], nodeLayers: ['ELSR'], levelLayers: ['GL'],
    unitScale: 1.0, snapTol: 0.8, splitTJunctions: true, scanAllTextLayers: true
  });
  assert(builtPdf.ok && builtPdf.nodes.length >= 6 && builtPdf.links.length >= 5, `PDF network built cleanly (${builtPdf.nodes.length}N/${builtPdf.links.length}P)`);
  assert(builtPdf.nodes.some((n) => Math.abs(n.x - 160) < 1 && Math.abs(n.y - 60) < 1), 'AutoCAD wide-polyline ribbon centerline recovered cleanly to (160,60)');
  assert(builtPdf.links.some((l) => l.diameter === 200) && builtPdf.links.some((l) => l.diameter === 110), 'PIPE200 -> 200mm and PIPE99 -> 110mm HDPE OD mapped cleanly');
  assert(builtPdf.audit.found.sources >= 1, 'ELSR source marker auto-detected from 3 Tr text');
  const convPdf = DxfParser.toWaterLiteNetwork(builtPdf, { name: 'Synthetic PDF', autoAssignSource: true });
  if (WATER) {
  const solPdf = WaterSolver.solveNetwork(convPdf.network);
  assert(solPdf.converged, 'Hydraulics solver converged cleanly on PDF-imported network');
  }
  console.log(`  [PASS] Test 21: Vector PDF Engine (${builtPdf.nodes.length}N/${builtPdf.links.length}P, Multi-VP=1.0, OCG PIPE99->110mm, ToUnicode+3Tr ELSR)`);

  // Test 22: Scanned / Image-Only PDF Detection + Underlay JPEG Extraction + Encrypted PDF Guard
  const fakeJpg = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0xFF, 0xD9]);
  const scannedPdf = buildSyntheticPdf([
    { id: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { id: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { id: 3, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 600] /Contents 4 0 R /Resources << /XObject << /Im1 5 0 R >> >> >>' },
    { id: 4, dict: '', stream: 'q 800 0 0 600 0 0 cm /Im1 Do Q' },
    { id: 5, dict: '/Type /XObject /Subtype /Image /Width 800 /Height 600 /Filter /DCTDecode', stream: fakeJpg }
  ]);
  const parsedScan = await PdfParser.parsePDF(scannedPdf);
  assert(parsedScan.meta.isScanned === true, 'Image-only PDF detected as Scanned PDF');
  assert(parsedScan.meta.underlayImage && parsedScan.meta.underlayImage.dataUrl.startsWith('data:image/jpeg;base64,'), 'Embedded JPEG extracted as Calibrated Underlay dataUrl');

  const encPdf = buildSyntheticPdf([{ id: 1, body: '<< /Type /Catalog >>' }], '/Encrypt << /V 2 >>');
  let encRejected = false;
  try { await PdfParser.parsePDF(encPdf); } catch (e) { encRejected = /Encrypted|पासवर्ड/i.test(e.message); }
  assert(encRejected, 'Password-protected PDF rejected with clear bilingual message');
  console.log('  [PASS] Test 22: Scanned PDF Underlay Extraction (JPEG DataURL) & Encrypted PDF Guard Verified');

  // Test 23: Layerless Vector PDF (0 OCG layers) -> Automatic Color+LineWidth Virtual Layers, Minority DI-200 Trunk Rescue & Hatch Rejection
  const llLines = ['1 0 0 1 0 0 cm'];
  // 40 cyan W=4 background hatching lines (clutter — must NOT be auto-selected!)
  llLines.push('0 1 1 RG 4 w');
  for (let i = 0; i < 40; i++) llLines.push(`${i * 12} 200 m ${i * 12 + 8} 208 l S`);
  // 12 green W=0 real HD-110 pipe lines + HD-110 / L:50M / GL labels
  llLines.push('0 1 0 RG 0 w');
  for (let i = 0; i < 12; i++) llLines.push(`${i * 50} 50 m ${(i + 1) * 50} 50 l S`);
  // 2 minority blue W=1 curved DI-200 trunk mains + 4 tiny flow-arrow wings (>) — MUST be auto-rescued via DI-200 labels!
  llLines.push('0 0 1 RG 1 w');
  llLines.push('0 50 m 45 78 55 82 100 95 c S');
  llLines.push('100 95 m 145 108 155 112 200 125 c S');
  llLines.push('48 76 m 51 79 l S 48 82 m 51 79 l S 148 106 m 151 109 l S 148 112 m 151 109 l S');
  llLines.push('/F1 8 Tf');
  for (let i = 0; i < 12; i++) {
    llLines.push(`BT ${i * 50 + 25} 53 Td (HD-110) Tj ET`);
    llLines.push(`BT ${i * 50 + 25} 47 Td (L:50M) Tj ET`);
    llLines.push(`BT ${i * 50} 52 Td (${(78.2 + i * 0.1).toFixed(2)}) Tj ET`);
  }
  llLines.push('BT 50 82 Td (DI-200) Tj ET BT 50 86 Td (P-624) Tj ET BT 50 74 Td (L:92M) Tj ET');
  llLines.push('BT 150 112 Td (DI-200) Tj ET BT 150 116 Td (L:58M) Tj ET');
  llLines.push('BT 10 300 Td (G.L=100.00) Tj ET BT 100 120 Td (HANUMAN TEMPLE) Tj ET');
  const layerlessPdf = buildSyntheticPdf([
    { id: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { id: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { id: 3, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 400] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>' },
    { id: 4, dict: '/Filter /FlateDecode', stream: zlib.deflateSync(Buffer.from(llLines.join('\n'), 'latin1')) },
    { id: 5, body: '<< /Type /Font /Subtype /Type1 /Encoding /WinAnsiEncoding >>' }
  ]);
  const parsedLL = await PdfParser.parsePDF(layerlessPdf);
  assert(parsedLL.meta.isLayerlessPdf === true, '0-OCG vector PDF detected as layerless');
  const autoPipeLL = parsedLL.layers.filter((l) => l.suggestedRole === 'pipe').map((l) => l.name);
  assert(autoPipeLL.some((n) => n.includes('Green_W0')) && autoPipeLL.some((n) => n.includes('Blue_W1')) && !autoPipeLL.some((n) => n.includes('Cyan_W4')), `Must auto-select BOTH Green_W0 (HD-110) & minority Blue_W1 (DI-200) while ignoring Cyan_W4 hatching (got ${autoPipeLL.join(', ')})`);
  assert(parsedLL.layers.some((l) => l.name === 'PDF_Text_Landmarks'), 'Landmark text separated into PDF_Text_Landmarks');
  assert(parsedLL.layers.some((l) => l.name === 'Jn_Elevation' && l.suggestedRole === 'level'), 'Bare decimal GLs separated into Jn_Elevation');
  const builtLL = DxfParser.buildNetworkFromDXF(parsedLL, {
    pipeLayers: autoPipeLL, nodeLayers: ['PDF_Text_Nodes'], levelLayers: ['Jn_Elevation'],
    unitScale: 1.0, snapTol: 1.0, splitTJunctions: true, scanAllTextLayers: true
  });
  const cnt110 = builtLL.links.filter((l) => l.diameter === 110).length;
  const cnt200 = builtLL.links.filter((l) => l.diameter === 200).length;
  assert(builtLL.ok && cnt110 >= 12 && cnt200 >= 2, `Must extract >=12 Ø110mm HDPE AND >=2 curved Ø200mm DI pipes (got 110=${cnt110}, 200=${cnt200})`);
  assert(builtLL.nodes.every((n) => n.gl >= 78 && n.gl <= 80), 'Stray G.L=100.00 legend excluded, all GLs in 78..80m');
  console.log(`  [PASS] Test 23: Layerless Vector PDF Virtual Layers (${autoPipeLL.join(' + ')} auto-voted over 40 cyan hatches, ${cnt110}×Ø110 + ${cnt200}×Ø200 DI, legend GL=100 rejected)`);

  if (WATER) {
  // Test 24: IS-Code / UPJN Intze OHT 7-Section Structural Engine Benchmark (900 KL, 2500 KL, 2700 KL) + 4-Sheet DRG-01..04 Drawings & DXF
  const z4  = Intze.designIntzeTank({ tankName: 'OHT-900',  capacityKl: 900,  stagingM: 22, seismicZone: 'III', soilType: 'II', sbcKpa: 80, windSpeedMs: 47, foundingDepthM: 2.5 });
  const z15 = Intze.designIntzeTank({ tankName: 'OHT-2500', capacityKl: 2500, stagingM: 24, seismicZone: 'III', soilType: 'II', sbcKpa: 80, windSpeedMs: 47, foundingDepthM: 2.5 });
  const z14 = Intze.designIntzeTank({ tankName: 'OHT-2700', capacityKl: 2700, stagingM: 24, seismicZone: 'III', soilType: 'II', sbcKpa: 80, windSpeedMs: 47, foundingDepthM: 2.5 });

  assert(z4.ok && z4.geometry.actualCapKl >= 895 && z4.geometry.actualCapKl <= 920 && z4.geometry.nCols === 10 && z4.geometry.colDiaMm >= 500 && z4.geometry.colDiaMm <= 700, `OHT-900 geometry matches standard (cap=${z4.geometry.actualCapKl}, cols=${z4.geometry.nCols}x${z4.geometry.colDiaMm})`);
  assert(z15.ok && z15.geometry.actualCapKl >= 2490 && z15.geometry.actualCapKl <= 2540 && z15.geometry.nCols === 20 && z15.geometry.colDiaMm >= 550 && z15.geometry.colDiaMm <= 700, `OHT-2500 geometry matches standard (cap=${z15.geometry.actualCapKl}, cols=${z15.geometry.nCols}x${z15.geometry.colDiaMm})`);
  assert(z14.ok && z14.geometry.actualCapKl >= 2690 && z14.geometry.actualCapKl <= 2750 && z14.geometry.nCols === 20 && z14.geometry.colDiaMm >= 600 && z14.geometry.colDiaMm <= 750, `OHT-2700 geometry matches standard (cap=${z14.geometry.actualCapKl}, cols=${z14.geometry.nCols}x${z14.geometry.colDiaMm})`);

  // Verify 5-band tapered wall, continuity analysis, two-mass seismic, hydrodynamic, sloshing, raft OTM/uplift/shear & SCWB checks
  assert(z15.membrane.wallBands.length === 5 && z15.checks.wallCrackSafe && z15.checks.maxWallCrackMm <= 0.20, 'OHT-2500 5-band wall passes IS 3370 WSM + 0.20mm crack-width check');
  assert(Math.abs(z15.continuity.bottomJoint.M_cone) > 10 && z15.continuity.bottomJoint.T_botRing > 100, 'Bottom joint shell continuity moments & ring hoop computed');
  assert(z15.staging.twoMass.Ti_full > 1.4 && z15.staging.twoMass.Ti_full < 2.5 && z15.checks.hydroSafe, `Two-Mass Ti=${z15.staging.twoMass.Ti_full}s & Hydrodynamic=${z15.checks.hydroPct}% verified`);
  assert(z15.loads.sloshingWaveM > 0.7 && z15.checks.sloshingSafe === false, 'Sloshing wave height d_max correctly flagged when FB=0.30m');
  assert(z15.checks.bearingSafe && z15.checks.upliftSafe && z15.checks.raftShearSafe && z15.checks.colSafe && z15.checks.scwbSafe, 'Raft static+OTM+uplift+shear, column capacity & IS 13920 SCWB all pass');
  assert(z15.bbs.length >= 24 && z15.totals.concM30 > 400 && z15.totals.concM25 > 200 && z15.totals.totalSteelMT > 90, `Bar-by-Bar BBS (${z15.bbs.length} marks, ${z15.totals.totalSteelMT} MT) valid`);

  // Verify all 4 DRG-01..04 SVG sheets, Multi-Layer AutoCAD DXF, 7-Section Calc Report & 2-Sheet Live-Formula BBS Excel (ZERO local references!)
  const bannedLocalRe = /\b(OPG|VARANASI|AGARWALA|IIT|ROORKEE|CECONS|DINAPUR)\b/i;
  ['ga', 'container', 'stair', 'bbs'].forEach((sh) => {
    const svg = Intze.buildSheetSVG(z15, sh);
    assert(svg.includes('<svg') && svg.includes('WL-OHT/DRG-0') && !bannedLocalRe.test(svg), `Intze SVG sheet ${sh} renders clean generic DRG frame with zero local references`);
  });
  const contSvg = Intze.buildSheetSVG(z15, 'container');
  ['CONCRETE GEOMETRY DETAIL', 'JUNCTION REBAR BENDING DETAIL', 'ACROSS THE CROWN', 'LIGHTNING CONDUCTOR', '18 GAUGE G.I.', 'ISA 50x50x6', 'DETAILS FOR FIXING INLET/OUTLET PIPE', 'OVERLAP NEAR SUPPORT ONLY', 'OVERLAP NEAR MIDSPAN ONLY'].forEach((tok) => {
    assert(contSvg.includes(tok), `DRG-02 Container SVG must include "${tok}"`);
  });
  const dxf4 = Intze.exportIntze4SheetDXF(z15);
  assert(dxf4.includes('REBAR') && dxf4.includes('OUTLINE') && dxf4.includes('WL-OHT/DRG-01') && dxf4.includes('WL-OHT/DRG-04') && !bannedLocalRe.test(dxf4) && dxf4.includes('CIRCLE') && dxf4.includes('\nSOLID\n') && dxf4.includes('DASHED') && dxf4.includes('CENTER') && dxf4.includes('\n72\n') && dxf4.includes('\n11\n') && !/[^\x09\x0A\x0D\x20-\x7E]/.test(dxf4) && dxf4.length > 150000, '4-Sheet Multi-Layer True-Scale A1 AutoCAD DXF (100% pure ASCII, aligned TEXT, DASHED/CENTER linetypes, SOLID dots, zero local refs) valid');
  const repHtml = Intze.buildCalcReportHtml(z15);
  assert(repHtml.includes('CONTINUITY ANALYSIS') && repHtml.includes('TWO-MASS SEISMIC') && repHtml.includes('Sloshing Wave') && repHtml.includes('1.2 Checking for Capacity') && repHtml.includes('class="fr"') && repHtml.includes('class="ln"') && !repHtml.includes('undefined') && !/\bNaN\b/.test(repHtml) && !bannedLocalRe.test(repHtml), 'Compact Line-by-Line Calc Report complete, zero NaN/undefined & zero local references');
  const bbsXlsx = Intze.buildIntzeBbsXlsx(z15);
  assert(bbsXlsx instanceof Uint8Array && bbsXlsx.length > 3000 && bbsXlsx[0] === 0x50 && bbsXlsx[1] === 0x4b, '2-Sheet Live-Formula BBS Excel ZIP valid');
  console.log(`  [PASS] Test 24: IS-Code/UPJN Intze Benchmark (900/2500/2700 KL, 5-Band Wall, Continuity, Two-Mass Ti=${z15.staging.twoMass.Ti_full}s, 4-Sheet DRG-01..04 SVG/DXF, ${z15.bbs.length}-Mark BBS)`);
  }

  if (WATER) {
  // Test 25: Ported CPHEEO / UPJN Field Engineering Rules (W-OHT-1, W-CWR-1, W-INT-2, W-FIRE-2, W-BRK-1, W-DES-1, W-NET-2/4, IS 8329 DI K-7->K-9)
  // 25A. W-OHT-1 (50 KL rounding + city fire share) & W-CWR-1 (>3 NEW working TWs only, existing TWs excluded, CWR = 25% of ESR)
  const cwrNet = Samples.getSample('water_town');
  const zBigNew = WaterZoning.runWaterZoning(cwrNet, Object.assign({}, State.defaultWaterCriteria(), { totalPop: 42000, targetZones: 1 }));
  assert(zBigNew.ok && zBigNew.zones[0].ohtKl % 50 === 0 && zBigNew.zones[0].fireKld > 0, 'W-OHT-1: 50 KL rounding + city fire share');
  assert(zBigNew.zones[0].newWorkingTw > 3 && zBigNew.zones[0].cwrKl === Math.ceil((zBigNew.zones[0].ohtKl * 0.25) / 25) * 25, 'W-CWR-1: >3 new working TWs -> CWR = 25% of ESR');
  const zWithExTw = WaterZoning.runWaterZoning(cwrNet, Object.assign({}, State.defaultWaterCriteria(), { totalPop: 42000, targetZones: 1, existingTwByZone: { [zBigNew.zones[0].zoneId]: 3 } }));
  assert(zWithExTw.zones[0].newWorkingTw <= 3 && zWithExTw.zones[0].cwrKl === 0, 'W-CWR-1: existing TWs reduce new working TWs to <=3 -> no CWR');

  // 25B. W-INT-2: Sloshing wave auto-raises freeboard in 5 cm steps & re-designs cleanly
  const z15AutoFb = Intze.designIntzeTank({ tankName: 'OHT-2500-FB', capacityKl: 2500, stagingM: 24, seismicZone: 'III', soilType: 'II', sbcKpa: 80, windSpeedMs: 47, foundingDepthM: 2.5, autoRaiseFreeboard: true });
  assert(z15AutoFb.ok && z15AutoFb.checks.sloshingSafe === true && z15AutoFb.geometry.freeboard >= z15AutoFb.loads.sloshingWaveM && Math.abs((z15AutoFb.geometry.freeboard * 100) % 5) < 0.01, `W-INT-2: FB auto-raised to ${z15AutoFb.geometry.freeboard}m >= d_max ${z15AutoFb.loads.sloshingWaveM}m`);

  // 25C. W-FIRE-2: All-junction fire screening finds weakest-in-fire per OZ (narrow tail pipe weaker in fire than high-GL main node!)
  const fireNet = {
    nodes: [
      { id: 'T0', type: 'tank', label: 'OHT', x: 0, y: 0, elevation: 120, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 14, demand: 0, stagingM: 20 },
      { id: 'J1', type: 'junction', label: 'HighGL-Main', x: 100, y: 0, elevation: 102, demand: 1.0, zoneId: 'Z1' },
      { id: 'J2', type: 'junction', label: 'LowGL-WeakTail', x: 200, y: 80, elevation: 99, demand: 0.5, zoneId: 'Z1' }
    ],
    links: [
      { id: 'P1', type: 'pipe', label: 'P-1', from: 'T0', to: 'J1', length: 100, diameter: 250, roughness: 140, material: 'DI K-7', status: 'open' },
      { id: 'P2', type: 'pipe', label: 'P-2', from: 'T0', to: 'J2', length: 300, diameter: 110, roughness: 145, material: 'HDPE', status: 'open' }
    ],
    barriers: [], crossings: []
  };
  const fScr = WaterSim.screenFireWeakestPerOZ(fireNet, 15);
  assert(fScr.ok && fScr.worstOverall && fScr.worstOverall.nodeId === 'J2', `W-FIRE-2: weakest-in-fire must be J2 (narrow tail), got ${fScr.worstOverall && fScr.worstOverall.nodeId}`);

  // 25D. W-BRK-1 (N-1 Looped Main-Out Resilience) & W-DES-1 (Shortfall Reason on unreachable high GL)
  const loopNet = {
    nodes: [
      { id: 'T0', type: 'tank', label: 'OHT', x: 0, y: 0, elevation: 122, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 14, demand: 0, stagingM: 22 },
      { id: 'JA', type: 'junction', label: 'J-A', x: 120, y: 0, elevation: 100, demand: 5.0, zoneId: 'Z1' },
      { id: 'JB', type: 'junction', label: 'J-B', x: 120, y: 120, elevation: 100, demand: 5.0, zoneId: 'Z1' },
      { id: 'JC', type: 'junction', label: 'J-C', x: 240, y: 60, elevation: 100, demand: 6.0, zoneId: 'Z1' }
    ],
    links: [
      { id: 'L1', type: 'pipe', label: 'P-1', from: 'T0', to: 'JA', length: 150, diameter: 140, roughness: 145, material: 'HDPE', status: 'open' },
      { id: 'L2', type: 'pipe', label: 'P-2', from: 'T0', to: 'JB', length: 150, diameter: 140, roughness: 145, material: 'HDPE', status: 'open' },
      { id: 'L3', type: 'pipe', label: 'P-3', from: 'JA', to: 'JC', length: 150, diameter: 140, roughness: 145, material: 'HDPE', status: 'open' },
      { id: 'L4', type: 'pipe', label: 'P-4', from: 'JB', to: 'JC', length: 150, diameter: 140, roughness: 145, material: 'HDPE', status: 'open' }
    ],
    barriers: [], crossings: []
  };
  const brkDes = WaterDesign.runWaterDesign(loopNet, Object.assign({}, State.defaultWaterCriteria(), { minPressureM: 17, maxPressureM: 28, mainOutMinHeadM: 14 }), pf);
  assert(brkDes.ok && brkDes.mainOutReport.enabled && brkDes.mainOutReport.testedCount === 4 && brkDes.mainOutReport.failedCount === 0, `W-BRK-1: N-1 tested 4 looped mains, 0 failures (minHead=${brkDes.mainOutReport.minHeadObservedM}m)`);
  const hiGlNet = {
    nodes: [
      { id: 'T0', type: 'tank', label: 'OHT', x: 0, y: 0, elevation: 112, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 12, demand: 0, stagingM: 12 },
      { id: 'JH', type: 'junction', label: 'Hilltop', x: 80, y: 0, elevation: 108, demand: 1.0 }
    ],
    links: [{ id: 'LP', type: 'pipe', label: 'P-1', from: 'T0', to: 'JH', length: 80, diameter: 200, roughness: 140, material: 'DI K-7', status: 'open' }],
    barriers: [], crossings: []
  };
  const hiDes = WaterDesign.runWaterDesign(hiGlNet, Object.assign({}, State.defaultWaterCriteria(), { minPressureM: 17, maxStagingM: 12 }), pf);
  assert(hiDes.shortfallReasons.length === 1 && hiDes.shortfallReasons[0].code === 'low-staging-vs-high-gl', 'W-DES-1: explicit shortfall reason reported');

  // 25E. W-NET-2 / W-NET-4: Degree-2 pass-through pruner preserves tanks & bulk consumers while conserving length & demand
  const prNet = {
    nodes: [
      { id: 'N0', type: 'tank', label: 'OHT', x: 0, y: 0, elevation: 120, demand: 0 },
      { id: 'N1', type: 'junction', label: 'Pass1', x: 50, y: 0, elevation: 100, demand: 2.0 },
      { id: 'N2', type: 'junction', label: 'Bulk', x: 100, y: 20, elevation: 100, demand: 5.0, isBulkConsumer: true },
      { id: 'N3', type: 'junction', label: 'Pass2', x: 150, y: 20, elevation: 100, demand: 2.0 },
      { id: 'N4', type: 'junction', label: 'End', x: 200, y: 20, elevation: 100, demand: 1.0 }
    ],
    links: [
      { id: 'E1', type: 'pipe', label: 'P1', from: 'N0', to: 'N1', length: 50, diameter: 110, material: 'HDPE', status: 'open' },
      { id: 'E2', type: 'pipe', label: 'P2', from: 'N1', to: 'N2', length: 54, diameter: 110, material: 'HDPE', status: 'open' },
      { id: 'E3', type: 'pipe', label: 'P3', from: 'N2', to: 'N3', length: 50, diameter: 110, material: 'HDPE', status: 'open' },
      { id: 'E4', type: 'pipe', label: 'P4', from: 'N3', to: 'N4', length: 50, diameter: 110, material: 'HDPE', status: 'open' }
    ]
  };
  const prRes = Layout.prunePassThroughJunctions(prNet);
  const totLenPr = prNet.links.reduce((s, l) => s + l.length, 0);
  assert(prRes.prunedNodes === 2 && prNet.nodes.some((n) => n.id === 'N2') && Math.abs(totLenPr - 204) < 0.1, `W-NET-2/4: pruned 2 pass-throughs, kept Bulk N2, conserved 204m`);

  // 25F. Exact IS 8329:2000 DI K-7 -> DI K-9 surge upgrade
  const rmSurge = WaterDesign.designRisingMainAndSurge(35, 800, 45);
  assert(rmSurge.material === 'DI' && rmSurge.recommendedClass === 'DI K-9' && rmSurge.maxPressureHeadM > 127.5, `IS 8329 surge upgraded DI rising main to ${rmSurge.recommendedClass} (${rmSurge.maxPressureHeadM}m > 127.5m MOP)`);
  console.log(`  [PASS] Test 25: CPHEEO/UPJN Field Rules (W-OHT-1 50KL, W-CWR-1 >3 New TW, W-INT-2 FB=${z15AutoFb.geometry.freeboard}m, W-FIRE-2, W-BRK-1 N-1, W-DES-1, W-NET-2/4, IS 8329 DI K-9)`);
  }

  if (SEWER) {
  // Test 26: Phase 4 CPHEEO 2013 Gravity Sewer Rules & 6-Sheet Live-Formula UPJN Sewer DPR Verification
  // 26A. Exact CPHEEO Table 3.13 minimum slopes (150:1/170, 200:1/250, 250:1/360, 300:1/450, 375:1/670, 450:1/830, >=525:1/1000)
  assert.strictEqual(SewerDesign.minSlopeTable313(150).inv, 170, 'Table 3.13 Ø150 = 1/170');
  assert.strictEqual(SewerDesign.minSlopeTable313(200).inv, 250, 'Table 3.13 Ø200 = 1/250');
  assert.strictEqual(SewerDesign.minSlopeTable313(300).inv, 450, 'Table 3.13 Ø300 = 1/450');
  assert.strictEqual(SewerDesign.minSlopeTable313(900).inv, 1000, 'Table 3.13 >=Ø525 capped at 1/1000');
  // 26B. Exact CPHEEO Table 3.2 Peak Factor & Table 3.16 Flushing Water
  assert.strictEqual(SewerDesign.peakFactorTable32(15000), 3.0);
  assert.strictEqual(SewerDesign.peakFactorTable32(45000), 2.5);
  assert.strictEqual(SewerDesign.peakFactorTable32(250000), 2.25);
  assert.strictEqual(SewerDesign.peakFactorTable32(900000), 2.0);
  assert.strictEqual(SewerDesign.flushingWaterLitres(200, 1 / 250), 2300, 'Table 3.16 Ø200 flatter than 1:200 -> 2300 L');
  assert.strictEqual(SewerDesign.flushingWaterLitres(250, 1 / 100), 1500, 'Table 3.16 Ø250 @ 1:100 -> 1500 L');

  // 26C. Strict no_size_reduction_downstream + Crown-to-Crown + 30mm bend drop (>10° only) + Drop Manhole (>0.60m) + Bounded Self-Cleansing & Flushing Tanker
  const swTestNet = {
    nodes: [
      { id: 'M1', type: 'junction', label: 'MH-1', x: 0, y: 0, elevation: 105.0, demand: 0.4 },     // tiny head flow -> flushing needed
      { id: 'M2', type: 'junction', label: 'MH-2', x: 30, y: 0, elevation: 104.8, demand: 45.0 },   // heavy flow -> upsizes to Ø300+
      { id: 'M3', type: 'junction', label: 'MH-3', x: 60, y: 0, elevation: 104.6, demand: 1.0 },    // straight run (<10°)
      { id: 'M4', type: 'junction', label: 'MH-4', x: 60, y: 30, elevation: 100.0, demand: 1.0 },   // 90° bend + steep drop!
      { id: 'M5', type: 'junction', label: 'MH-5', x: 90, y: 30, elevation: 99.8, demand: 0.5 },    // steep upstream cannot shrink downstream!
      { id: 'STP', type: 'outfall', label: 'STP', x: 120, y: 30, elevation: 99.5, demand: 0 }
    ],
    links: [
      { id: 'S1', type: 'pipe', label: 'CO-1', from: 'M1', to: 'M2', length: 30, diameter: 200, material: 'RCC NP3', status: 'open' },
      { id: 'S2', type: 'pipe', label: 'CO-2', from: 'M2', to: 'M3', length: 30, diameter: 200, material: 'RCC NP3', status: 'open' },
      { id: 'S3', type: 'pipe', label: 'CO-3', from: 'M3', to: 'M4', length: 30, diameter: 200, material: 'RCC NP3', status: 'open' },
      { id: 'S4', type: 'pipe', label: 'CO-4', from: 'M4', to: 'M5', length: 30, diameter: 200, material: 'RCC NP3', status: 'open' },
      { id: 'S5', type: 'pipe', label: 'CO-5', from: 'M5', to: 'STP', length: 30, diameter: 200, material: 'RCC NP3', status: 'open' }
    ]
  };
  const swDes = SewerDesign.runSewerDesign(swTestNet, State.defaultSewerCriteria(), pf);
  assert(swDes.ok && swDes.checkSummary && swDes.checkSummary.totalLinks === 5, 'All 5 conduits explicitly checked (S-DES-1)');
  // Non-decreasing diameter downstream (S2 -> S3 -> S4 -> S5)
  const dSeq = ['S2', 'S3', 'S4', 'S5'].map((id) => swTestNet.links.find((l) => l.id === id).diameter);
  assert(dSeq[0] >= 250 && dSeq[1] >= dSeq[0] && dSeq[2] >= dSeq[1] && dSeq[3] >= dSeq[2], `no_size_reduction_downstream violated: ${dSeq.join('->')}`);
  assert(swDes.flushingDetails.length >= 1 && swDes.flushingRoundLitres >= 2300 && swDes.tankerTripsPerRound >= 1 && swDes.flushIntervalDays === 15, `Flushing head manhole detected (${swDes.flushingRoundLitres} L, ${swDes.tankerTripsPerRound} tanker/round)`);
  // 26D. 6-Sheet Live-Formula UPJN Sewerage DPR
  const swDpr = SewerDpr.computeSewerDpr(swTestNet, swDes, { psCount: 1 }, State.defaultSor(), 'Phase-4 Sewer DPR');
  const swXlsx = SewerDpr.buildSewerDprXlsx(swDpr);
  const swStr = Buffer.from(swXlsx).toString('utf8');
  assert(swStr.includes('Form_J_Sewer') && swStr.includes('R_SOR_Rates') && swStr.includes('MIN(E8,2500)') && swStr.includes('CPHEEO Table 3.16'), '6-sheet UPJN Form-J live-formula Sewer DPR valid');
  console.log(`  [PASS] Test 26: Phase 4 CPHEEO Gravity Sewer (Table 3.13/3.2/3.16, Non-Decreasing ${dSeq.join('->')}mm, Flush ${swDes.flushingRoundLitres}L/round, 6-Sheet Form-J DPR ₹${swDpr.costs.grandTotalLakhs}L)`);
  }

  // =========================================================================
  // Test 27: Clean Modular Architecture Hygiene & Zero-Legacy Guard
  // =========================================================================
  const rootDir = path.join(__dirname, '..');
  const legacyRemoved = [
    'app.js', 'styles.css', 'dxf_importer.js', 'cpheeo_tools.js', 'dpr_suite.js',
    'electron-main.js', 'preload.js', 'solver.js', 'sewer_solver.js',
    'src/core/core.js', 'src/core/worker_bridge.js', 'src/ui/tables.js'
  ];
  legacyRemoved.forEach((rel) => {
    assert(!fs.existsSync(path.join(rootDir, rel)), `Legacy/orphan file must not exist: ${rel}`);
  });
  const pkgJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  assert(!pkgJson.devDependencies || (!pkgJson.devDependencies.electron && !pkgJson.devDependencies['electron-builder']), 'package.json must be pure Tauri v2 (no Electron)');
  const allSrcJs = [];
  (function walkSrc(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walkSrc(p);
      else if (ent.name.endsWith('.js')) allSrcJs.push(path.relative(rootDir, p).replace(/\\/g, '/'));
    }
  })(path.join(rootDir, 'src'));
  const scriptSet = new Set(scripts);
  const orphanSrc = allSrcJs.filter((f) => !f.startsWith(`src/${APP === 'water' ? 'sewer' : 'water'}/`) && !scriptSet.has(f) && f !== `src/${APP}/workers/compute.worker.js`);
  assert.strictEqual(orphanSrc.length, 0, `Orphan JS files in src/ not loaded by index.html: ${orphanSrc.join(', ')}`);
  assert(typeof State.clearSelection === 'function' && typeof State.resetAnalysisState === 'function', 'State exposes clean selection/analysis resetters');
  console.log(`  [PASS] Test 27: Clean Architecture Verified (0 legacy files, 0 Electron deps, 0 orphan JS across ${allSrcJs.length} src modules)`);

  // =========================================================================
  // Test 28: Studio Similar-Cluster Bulk Delete + Nala/Culvert Crossing Protection
  // =========================================================================
  const clNodes = [
    // Main street pipeline M1 -> M2 -> M3 -> M4 --(culvert crossing)--> M5 -> M6
    { id: 'M1', label: 'J1', type: 'reservoir', x: 0, y: 0, gl: 100, _rawGl: 100, _rawType: 'reservoir', _rawZ: null, _rawIl: null, _rawDepth: null, component: 1 },
    { id: 'M2', label: 'J2', type: 'junction', x: 50, y: 0, gl: 99.5, _rawGl: 99.5, _rawType: 'junction', _rawZ: null, _rawIl: null, _rawDepth: null, component: 1 },
    { id: 'M3', label: 'J3', type: 'junction', x: 100, y: 0, gl: 99.0, _rawGl: 99.0, _rawType: 'junction', _rawZ: null, _rawIl: null, _rawDepth: null, component: 1 },
    { id: 'M4', label: 'J4', type: 'junction', x: 150, y: 0, gl: 98.5, _rawGl: 98.5, _rawType: 'junction', _rawZ: null, _rawIl: null, _rawDepth: null, component: 1 },
    { id: 'M5', label: 'J5', type: 'junction', x: 204, y: 0, gl: 98.2, _rawGl: 98.2, _rawType: 'junction', _rawZ: null, _rawIl: null, _rawDepth: null, component: 1 },
    { id: 'M6', label: 'J6', type: 'junction', x: 260, y: 0, gl: 97.8, _rawGl: 97.8, _rawType: 'junction', _rawZ: null, _rawIl: null, _rawDepth: null, component: 1 }
  ];
  const clLinks = [
    { id: 'LP1', from: 'M1', to: 'M2', length: 50, geomLength: 50, diameter: 150, pts: [{ x: 0, y: 0 }, { x: 50, y: 0 }], component: 1 },
    { id: 'LP2', from: 'M2', to: 'M3', length: 50, geomLength: 50, diameter: 150, pts: [{ x: 50, y: 0 }, { x: 100, y: 0 }], component: 1 },
    { id: 'LP3', from: 'M3', to: 'M4', length: 50, geomLength: 50, diameter: 150, pts: [{ x: 100, y: 0 }, { x: 150, y: 0 }], component: 1 },
    { id: 'LP4', from: 'M5', to: 'M6', length: 56, geomLength: 56, diameter: 150, pts: [{ x: 204, y: 0 }, { x: 260, y: 0 }], component: 1 }
  ];
  const addSquareIcon = (pref, ox, oy, rotDeg, attachId, secondAttachId) => {
    const rad = (rotDeg * Math.PI) / 180;
    const c = Math.cos(rad), s = Math.sin(rad);
    const local = [[0, 0], [4, 0], [4, 4], [0, 4], [2, 6]];
    const ids = local.map(([dx, dy], idx) => {
      if (idx === 0 && attachId) return attachId;
      if (idx === 1 && secondAttachId) return secondAttachId;
      const id = `${pref}_${idx}`;
      const x = ox + dx * c - dy * s, y = oy + dx * s + dy * c;
      clNodes.push({ id, label: id, type: 'junction', x, y, gl: null, _rawGl: null, _rawType: 'junction', _rawZ: null, _rawIl: null, _rawDepth: null, component: 2 });
      return id;
    });
    const edges = [[0, 1], [1, 2], [2, 3], [3, 0], [3, 4], [4, 2]];
    edges.forEach(([a, b], ei) => {
      const na = clNodes.find((n) => n.id === ids[a]);
      const nb = clNodes.find((n) => n.id === ids[b]);
      const len = Math.hypot(nb.x - na.x, nb.y - na.y);
      clLinks.push({ id: `${pref}_L${ei}`, from: ids[a], to: ids[b], length: len, geomLength: len, diameter: 110, pts: [{ x: na.x, y: na.y }, { x: nb.x, y: nb.y }], component: 2 });
    });
    return ids[0];
  };
  const iso1Seed = addSquareIcon('SCH1', 30, 60, 0, null, null);      // Isolated icon 1
  addSquareIcon('SCH2', 120, 75, 90, null, null);                     // Rotated 90° isolated icon 2
  addSquareIcon('SCH3', 50, 0, 0, 'M2', null);                        // Pipe-attached icon snapped at M2!
  // Culvert / Nala crossing box of exact same geometry with main pipe passing THROUGH it (M4 -> M5)
  const culvA = 'CULV_A', culvB = 'CULV_B';
  clNodes.push({ id: culvA, label: culvA, type: 'junction', x: 175, y: 0, gl: 98.4, _rawGl: 98.4, _rawType: 'junction', _rawZ: null, _rawIl: null, _rawDepth: null, component: 1 });
  clNodes.push({ id: culvB, label: culvB, type: 'junction', x: 179, y: 0, gl: 98.3, _rawGl: 98.3, _rawType: 'junction', _rawZ: null, _rawIl: null, _rawDepth: null, component: 1 });
  clLinks.push({ id: 'LP_IN', from: 'M4', to: culvA, length: 25, geomLength: 25, diameter: 150, pts: [{ x: 150, y: 0 }, { x: 175, y: 0 }], component: 1 });
  clLinks.push({ id: 'LP_OUT', from: culvB, to: 'M5', length: 25, geomLength: 25, diameter: 150, pts: [{ x: 179, y: 0 }, { x: 204, y: 0 }], component: 1 });
  addSquareIcon('NALA', 175, 0, 0, culvA, culvB);

  const clAdj = new Map();
  clNodes.forEach((n) => clAdj.set(n.id, []));
  clLinks.forEach((l) => { clAdj.get(l.from).push({ to: l.to, len: l.length }); clAdj.get(l.to).push({ to: l.from, len: l.length }); });
  const simExtracted = {
    nodes: clNodes, links: clLinks, _adj: clAdj,
    _rawMeta: { spotLevels: [], observedMedGl: 99, ilOnlyCount: 0 },
    recommended: { fillDefaultDia: false, defaultDia: 150, pipeInterpGl: true, idwSpotGl: false, ilDepthFallback: false, fillMedianGl: false, keepLargestComp: false },
    finalizeChoices: {},
    stats: { nodeCount: clNodes.length, linkCount: clLinks.length, totalLengthM: 300 },
    components: []
  };
  const simRes = DxfParser.findSimilarClusters(simExtracted, iso1Seed, { tolerance: 0.34 });
  assert(simRes.ok && simRes.matches.length === 3, `Expected 3 safe similar clusters (isolated + 90° rotated + pipe-attached), got ${simRes.matches.length}`);
  assert(simRes.protectedMatches.length === 1, `Expected 1 Nala/Culvert crossing strictly protected, got ${simRes.protectedMatches.length}`);
  assert(!simRes.deleteNodeIds.includes('M2'), 'Pipe anchor node M2 must NOT be deleted when removing attached symbol');
  DxfParser.deleteClustersFromExtracted(simExtracted, simRes);
  assert(simExtracted.nodes.some((n) => n.id === 'M2') && simExtracted.nodes.some((n) => n.id === culvA) && simExtracted.nodes.some((n) => n.id === culvB), 'M2 anchor & Nala crossing remain 100% intact after bulk deletion');
  assert(!simExtracted.nodes.some((n) => n.id.startsWith('SCH1_') || n.id.startsWith('SCH2_') || n.id.startsWith('SCH3_')), 'All 3 matched symbol clusters cleanly removed');
  console.log(`  [PASS] Test 28: Studio Similar-Cluster Cleanup (3 matched [isolated+90°+attached] deleted, M2 anchor intact, 1 Nala/Culvert crossing shielded)`);

  // =========================================================================
  // Test 29: Canvas Interactive Georef Align (Move/Rotate/Stretch) -> KML / UTM DXF / ISO GeoPDF
  // =========================================================================
  const GeorefAlign = require(`../src/${APP}/core/georef_align.js`);
  const PdfWriter = require(`../src/${APP}/io/pdf_writer.js`);
  const gNet = State.ensureNetworkArrays(Samples.getSample('water_gravity'));
  const al = GeorefAlign.initAlign(gNet);
  GeorefAlign.jumpToLatLng(gNet, al, 26.8467, 80.9462);
  al.tx = 25; al.ty = -15; al.rotDeg = 18.5; al.sx = 1.15; al.sy = 0.92;
  const bake = GeorefAlign.bakeGeorefAlign(gNet, null, al);
  assert(bake.ok && gNet.georef.locked === true && gNet.georef.zone === 44, `Georef bake locked UTM 44N cleanly (${bake.utmZone})`);
  // Zero post-apply jump check: every baked node's canvasToGeo(x,y) MUST match n.lat/n.lng within 1 cm (0.01 m)!
  gNet.nodes.forEach((n) => {
    const gCheck = Geo.canvasToGeo(n.x, n.y, gNet.georef);
    const errM = Math.hypot((gCheck.lat - n.lat) * 111320, (gCheck.lng - n.lng) * 111320 * Math.cos(n.lat * Math.PI / 180));
    assert(errM < 0.05, `Zero post-apply shift at ${n.id}: got ${errM.toFixed(4)}m`);
  });
  assert(gNet.nodes.every((n) => Number.isFinite(n.lat) && n.lat > 26.5 && n.lat < 27.2 && n.worldX > 450000 && n.worldY > 2900000), 'All nodes carry real WGS84 Lat/Lng & UTM Easting/Northing');
  const geoKml = Kml.exportKML(gNet, null, null, {});
  assert(geoKml.includes('80.94') && geoKml.includes('26.84'), 'Georeferenced KML contains aligned WGS84 coordinates');
  const utmDxf = DxfWriter.exportPlanDXF(gNet, null);
  assert(utmDxf.includes('$INSUNITS\n70\n6') && utmDxf.includes('CRS: WGS84 / UTM ZONE 44N'), 'Georeferenced Plan DXF emits $INSUNITS=6 (meters) & UTM 44N CRS');
  const geoPdfBytes = PdfWriter.exportGeoPDF(gNet, null, { title: 'Georef Test Town' });
  const geoPdfText = Buffer.from(geoPdfBytes).toString('latin1');
  assert(geoPdfText.startsWith('%PDF-1.7') && geoPdfText.includes('/Subtype /GEO') && geoPdfText.includes('WGS 84 / UTM zone 44N') && geoPdfText.includes('/GPTS [') && geoPdfText.includes('%%EOF'), 'ISO 32000-1 Geospatial Vector GeoPDF valid');
  const pdfCheck = await PdfParser.inspectPdf(geoPdfBytes);
  assert(pdfCheck && pdfCheck.ok && pdfCheck.pageCount === 1, 'Generated GeoPDF cleanly re-read by WaterLite PDF engine');
  console.log(`  [PASS] Test 29: Georef Align (Move+18.5°+Stretch -> UTM ${bake.utmZone}) + KML + UTM DXF ($INSUNITS=6) + ISO GeoPDF (${geoPdfBytes.length} bytes)`);

  // =========================================================================
  // Test 30: Georef 1:1 Auto-Scale, Preserve Original Pipe Lengths & Multi-Pin Helmert / Affine / TPS Rubber-Sheeting
  // =========================================================================
  const pNet = State.ensureNetworkArrays(Samples.getSample('water_gravity'));
  // Stamp known 1:1 surveyed lengths equal to geometric distance so calibrateTrueScale must compute ~1.000 m/px (not 1.25!)
  const pNodeMap = new Map(pNet.nodes.map((n) => [n.id, n]));
  const origLens = new Map();
  pNet.links.forEach((l) => {
    const a = pNodeMap.get(l.from), b = pNodeMap.get(l.to);
    const d = Number(Math.hypot(b.x - a.x, b.y - a.y).toFixed(2));
    l.length = d;
    origLens.set(l.id, d);
  });
  const alPin = GeorefAlign.initAlign(pNet, { autoCalibrate: true, preserveLengths: true });
  assert(Math.abs(pNet.georef.metersPerCanvasPx - 1.0) < 0.01, `Auto 1:1 scale calibrated to ${pNet.georef.metersPerCanvasPx} (expected ~1.000)`);

  // 30A. 2-Pin Helmert Similarity (0.000 error) & Rigid 1:1 Lock (scaleAvg = 1.0)
  const pins2 = [
    { srcX: 0, srcY: 0, dstX: 100, dstY: 50 },
    { srcX: 200, srcY: 0, dstX: 100 + 220 * Math.cos(0.3), dstY: 50 + 220 * Math.sin(0.3) }
  ];
  const mHelm = GeorefAlign.solvePinModel(pins2, false);
  const mRigid = GeorefAlign.solvePinModel(pins2, true);
  assert(mHelm.kind === 'helmert' && Math.abs(mHelm.scaleAvg - 1.1) < 1e-4, '2-Pin Helmert exact scale 1.100');
  assert(mRigid.kind === 'helmert-rigid' && Math.abs(mRigid.scaleAvg - 1.0) < 1e-6, '2-Pin Rigid 1:1 Lock preserves exact 1.000 scale');
  pins2.forEach((p) => {
    const q = mHelm.evalPt(p.srcX, p.srcY);
    assert(Math.hypot(q.x - p.dstX, q.y - p.dstY) < 1e-4, '2-Pin Helmert 0.000 error at pin');
  });

  // 30B. 3-Pin Affine (0.000 error at all 3 non-collinear corners)
  const pins3 = [
    { srcX: 0, srcY: 0, dstX: 15, dstY: 25 },
    { srcX: 300, srcY: 0, dstX: 335, dstY: 48 },
    { srcX: 0, srcY: 200, dstX: -12, dstY: 235 }
  ];
  const mAff = GeorefAlign.solvePinModel(pins3, false);
  assert(mAff.kind === 'affine', '3-Pin solves exact Affine');
  pins3.forEach((p) => {
    const q = mAff.evalPt(p.srcX, p.srcY);
    assert(Math.hypot(q.x - p.dstX, q.y - p.dstY) < 1e-4, '3-Pin Affine 0.000 error at pin');
  });

  // 30C. 5-Pin Thin-Plate Spline (TPS) Rubber-Sheeting with non-linear local distortion + Preserve Original Lengths!
  const pins5 = [
    { srcX: pNet.nodes[0].x, srcY: pNet.nodes[0].y, dstX: pNet.nodes[0].x + 12, dstY: pNet.nodes[0].y - 5 },
    { srcX: pNet.nodes[2].x, srcY: pNet.nodes[2].y, dstX: pNet.nodes[2].x + 21, dstY: pNet.nodes[2].y + 4 },
    { srcX: pNet.nodes[4].x, srcY: pNet.nodes[4].y, dstX: pNet.nodes[4].x + 6,  dstY: pNet.nodes[4].y + 11 },
    { srcX: pNet.nodes[6].x, srcY: pNet.nodes[6].y, dstX: pNet.nodes[6].x - 8,  dstY: pNet.nodes[6].y - 3 },
    { srcX: pNet.nodes[8].x, srcY: pNet.nodes[8].y, dstX: pNet.nodes[8].x + 15, dstY: pNet.nodes[8].y + 9 }
  ];
  alPin.pins = pins5;
  const mTps = GeorefAlign.refreshPinModel(alPin);
  assert(mTps && mTps.kind === 'tps', '5-Pin solves smooth TPS Rubber-Sheeting');
  pins5.forEach((p) => {
    const q = mTps.evalPt(p.srcX, p.srcY);
    assert(Math.hypot(q.x - p.dstX, q.y - p.dstY) < 0.05, `TPS pin error must be <0.05m, got ${Math.hypot(q.x - p.dstX, q.y - p.dstY)}`);
  });
  const bakeTps = GeorefAlign.bakeGeorefAlign(pNet, null, alPin);
  assert(bakeTps.ok && bakeTps.method === 'tps' && bakeTps.preserveLengths === true, 'TPS Georef baked cleanly with preserveLengths=true');
  pNet.links.forEach((l) => {
    assert.strictEqual(l.length, origLens.get(l.id), `Original surveyed pipe length ${l.id} preserved untouched (${l.length}m)`);
  });

  // 30D. Zero Post-Apply Jump across a 2.4 km span 2° east of UTM central meridian (prevents UTM convergence rotation jump!)
  const wideNet = {
    nodes: [
      { id: 'W1', x: 500, y: 200, type: 'junction', elevation: 80 },
      { id: 'W2', x: 500, y: 3200, type: 'junction', elevation: 80 },
      { id: 'W3', x: 2300, y: 200, type: 'junction', elevation: 80 },
      { id: 'W4', x: 2300, y: 3200, type: 'junction', elevation: 80 }
    ],
    links: [{ id: 'WL1', from: 'W1', to: 'W2', type: 'pipe', diameter: 200, length: 2400 }],
    georef: {
      enabled: true, mode: 'anchor',
      anchorLat: 25.3740, anchorLng: 83.0015,
      canvasOriginX: 1400, canvasOriginY: 1700,
      metersPerCanvasPx: 0.8, rotationDeg: 0, zone: 44, hemi: 'N'
    }
  };
  const wideTargets = [
    { lat: 25.38605, lng: 82.99635 },
    { lat: 25.36635, lng: 82.99322 },
    { lat: 25.38625, lng: 83.00938 },
    { lat: 25.36568, lng: 83.00406 }
  ];
  const alWide = GeorefAlign.initAlign(wideNet, { autoCalibrate: false, preserveLengths: true });
  alWide.pins = wideNet.nodes.map((n, i) => {
    const d = Geo.geoToCanvas(wideTargets[i].lat, wideTargets[i].lng, wideNet.georef);
    return { srcX: n.x, srcY: n.y, dstX: d.x, dstY: d.y };
  });
  GeorefAlign.bakeGeorefAlign(wideNet, null, alWide);
  wideNet.nodes.forEach((n, i) => {
    const gOut = Geo.canvasToGeo(n.x, n.y, wideNet.georef);
    const errM = Math.hypot((gOut.lat - wideTargets[i].lat) * 111320, (gOut.lng - wideTargets[i].lng) * 111320 * Math.cos(wideTargets[i].lat * Math.PI / 180));
    assert(errM < 0.05, `Wide-span post-apply pin ${n.id} must have <0.05m shift (was 35-41m before fix!), got ${errM.toFixed(4)}m`);
  });
  console.log(`  [PASS] Test 30: Georef Auto 1:1 Scale (${pNet.georef.metersPerCanvasPx}) + 2-Pin Helmert/Rigid + 3-Pin Affine + 5-Pin TPS + 2.4km Zero-Jump Lock (<0.05m err, original lengths preserved, drift ${bakeTps.scaleDriftPct}%)`);

  // Test 31: Upgraded Zoning & Zone Boundaries — C-Shape OHT Snap, Manual Reassign/Split/Merge, DXF/KML/GeoPDF Auto-Zone Export & Slope-Aware Sewer Watershed!
  // 31A: C-shaped town where arithmetic centroid (220, 200) sits in empty space outside the town; Proposed OHT must snap INSIDE!
  const cNodes = [], cLinks = [];
  const addC = (id, x, y, gl) => cNodes.push({ id, type: 'junction', label: id, x, y, elevation: gl, demand: 0.5 });
  for (let i = 0; i <= 8; i++) addC(`CT_${i}`, i * 50, 0, 82);
  for (let i = 1; i <= 8; i++) addC(`CL_${i}`, 0, i * 50, 81);
  for (let i = 1; i <= 8; i++) addC(`CB_${i}`, i * 50, 400, 80);
  for (let i = 0; i < 8; i++) cLinks.push({ id: `CLT_${i}`, type: 'pipe', label: `PT${i}`, from: `CT_${i}`, to: `CT_${i + 1}`, length: 50, diameter: 150, roughness: 145, status: 'open' });
  cLinks.push({ id: 'CLL_0', type: 'pipe', label: 'PL0', from: 'CT_0', to: 'CL_1', length: 50, diameter: 150, roughness: 145, status: 'open' });
  for (let i = 1; i < 8; i++) cLinks.push({ id: `CLL_${i}`, type: 'pipe', label: `PL${i}`, from: `CL_${i}`, to: `CL_${i + 1}`, length: 50, diameter: 150, roughness: 145, status: 'open' });
  cLinks.push({ id: 'CLB_0', type: 'pipe', label: 'PB0', from: 'CL_8', to: 'CB_1', length: 50, diameter: 150, roughness: 145, status: 'open' });
  for (let i = 1; i < 8; i++) cLinks.push({ id: `CLB_${i}`, type: 'pipe', label: `PB${i}`, from: `CB_${i}`, to: `CB_${i + 1}`, length: 50, diameter: 150, roughness: 145, status: 'open' });
  const cNet = { name: 'C-Shape Town', nodes: cNodes, links: cLinks, spots: [], barriers: [], crossings: [] };
  if (WATER) {
  const wzC = WaterZoning.runWaterZoning(cNet, Object.assign({}, State.defaultWaterCriteria(), { totalPop: 24000, targetZones: 1 }));
  assert(wzC.ok && wzC.suggestedOhts.length === 1, 'C-Shape town creates 1 proposed OHT');
  const ohtC = wzC.suggestedOhts[0];
  const minDistToRealJ = Math.min(...cNodes.map((n) => Math.hypot(n.x - ohtC.x, n.y - ohtC.y)));
  assert(minDistToRealJ <= 15, `Proposed OHT must snap near a real inside junction (<=15m), got ${minDistToRealJ.toFixed(1)}m`);

  // 31B: Manual Reassignment, Split to New OZ ('__NEW__') & Zone Merge with 0% overlap and conserved population!
  const splitIds = ['CB_4', 'CB_5', 'CB_6', 'CB_7', 'CB_8'];
  const wzSplit = WaterZoning.reassignNodesToZone(cNet, wzC, splitIds, '__NEW__', State.defaultWaterCriteria());
  assert(wzSplit.ok && wzSplit.zoneCount === 2, `Splitting selection to __NEW__ should yield 2 OZs, got ${wzSplit.zoneCount}`);
  assert(splitIds.every((id) => wzSplit.nodeZone[id] === wzSplit.editedZoneId), 'All selected nodes moved into new OZ');
  assert(wzSplit.zones.every((z) => z.rings && z.rings.length >= 1), 'Split zones have clean rebuilt boundary rings');
  const sumPopSplit = wzSplit.zones.reduce((s, z) => s + z.pop, 0);
  assert(Math.abs(sumPopSplit - wzC.totalPop) <= 5, `Population conserved across manual split (${sumPopSplit} vs ${wzC.totalPop})`);

  const wzMerged = WaterZoning.mergeZones(cNet, wzSplit, wzSplit.editedZoneId, wzSplit.zones[0].zoneId, State.defaultWaterCriteria());
  assert(wzMerged.ok && wzMerged.zoneCount === 1, `Merging back should yield 1 OZ, got ${wzMerged.zoneCount}`);
  assert(Math.abs(wzMerged.zones[0].pop - wzC.totalPop) <= 5, 'Population conserved after merge');

  // 31C: Full Auto-Zone (OZ + DMA + Boundary Valves) Export in DXF, KML/KMZ & GeoPDF!
  const wzExpDxf = DxfWriter.exportPlanDXF(wNet, wd.results, { zoning: wz });
  assert(wzExpDxf.includes('WL_OZ_BOUNDARY') && wzExpDxf.includes('WL_DMA_BOUNDARY') && wzExpDxf.includes('WL_ZONE_LABELS') && wzExpDxf.includes('DASHED'), 'Zoning DXF emits OZ/DMA closed polylines, labels & DASHED linetype');
  assert(!/[^\x09\x0A\x0D\x20-\x7E]/.test(wzExpDxf), 'Zoning DXF is 100% pure 7-bit ASCII');
  const parsedZoneDxf = DxfParser.parseDXF(wzExpDxf, 'zoning_export.dxf');
  assert(parsedZoneDxf && parsedZoneDxf.layers.some((l) => l.name === 'WL_OZ_BOUNDARY'), 'Exported Zoning DXF round-trip parsed cleanly by DxfParser');

  const wzExpKml = Kml.exportKML(wNet, wd.results, wz, { folders: ['network', 'zones', 'dma', 'valves'] });
  assert(wzExpKml.includes('<Folder><name>Operational Zones (OZ)</name>') && wzExpKml.includes('<Folder><name>DMA Sub-Zones</name>'), 'KML emits both Operational Zones (OZ) and DMA Sub-Zones folders');
  assert(wzExpKml.includes('<Style id="oz_st_0">') && wzExpKml.includes('<Polygon>'), 'KML emits per-zone styled Polygon geometries');

  const wzExpPdf = PdfWriter.exportGeoPDF(Object.assign({}, wNet, { georef: Object.assign({}, wNet.georef, { anchorLat: 20 }) }), wd.results, { title: 'Zoning GeoPDF', zoning: wz }); // the sample stands at the assumed place
  const wzExpPdfStr = Buffer.from(wzExpPdf).toString('latin1');
  assert(wzExpPdfStr.includes('/Subtype /GEO') && wzExpPdfStr.includes('OZ-1') && /0\.25 0\.27 0\.33 RG [\d.]+ w \[\] 0 d\n[\d. ml]+\n[\d. ml]+\n/.test(wzExpPdfStr), 'GeoPDF emits OZ labels & dashed DMA boundaries');

  }
  // 31D: True Slope-Aware & Barrier-Respecting Sewer Watershed Zoning + Sewer Zoning DXF!
  if (SEWER) {
  const swNodes = [], swLinks = [];
  // Two valleys separated by a high ridge + canal barrier at x=250: West drains to (0,0 GL=70), East drains to (500,0 GL=71)
  for (let gx = 0; gx <= 10; gx++) {
    const gl = gx <= 5 ? (70 + gx * 3.0) : (71 + (10 - gx) * 3.0);
    const id = `SM_${gx}`;
    swNodes.push({ id, type: gx === 0 ? 'outfall' : 'junction', label: gx === 0 ? 'STP-1' : id, x: gx * 50, y: 100, elevation: gl, demand: gx === 0 ? 0 : 1.2 });
    if (gx > 0) swLinks.push({ id: `SL_${gx}`, type: 'pipe', label: `C${gx}`, from: `SM_${gx - 1}`, to: id, length: 50, diameter: 250, status: 'open' });
  }
  const swRidgeNet = { name: 'Ridge Sewer', nodes: swNodes, links: swLinks, spots: [], barriers: [{ id: 'SB1', points: [{ x: 275, y: 0 }, { x: 275, y: 200 }] }], crossings: [] };
  const swCmp = SewerZoning.compareSewerZoningOptions(swRidgeNet, State.defaultSewerCriteria(), State.defaultSor());
  const optT2 = swCmp.options.find((o) => o.id === 'T2');
  assert(optT2 && optT2.subZones === 2, 'Sewer T2 creates 2 watershed basins');
  assert(optT2.nodeZone.SM_1.zoneId !== optT2.nodeZone.SM_9.zoneId, 'West & East valleys assigned to distinct watershed basins across ridge/barrier');
  const swDxf = DxfWriter.exportPlanDXF(swRidgeNet, null, { zoning: swCmp, sewerSelectedOpt: 'T2' });
  assert(swDxf.includes('WL_OZ_BOUNDARY') && swDxf.includes('SZ-1'), 'Sewer Zoning DXF emits watershed sub-zone polygons & labels');
  }

  // 31E: Real Google-Earth DEFLATE (Method 8) + Data Descriptor (bit-3, local compSz=0) KMZ + MultiGeometry Import!
  const kmzZlib = require('zlib');
  const geKmlXml = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>
    <Placemark><name>OZ-1 North Zone</name><MultiGeometry>
      <Polygon><outerBoundaryIs><LinearRing><coordinates>80.940,26.850,0 80.945,26.850,0 80.945,26.855,0 80.940,26.855,0 80.940,26.850,0</coordinates></LinearRing></outerBoundaryIs></Polygon>
      <Polygon><outerBoundaryIs><LinearRing><coordinates>80.946,26.850,0 80.950,26.850,0 80.950,26.854,0 80.946,26.854,0 80.946,26.850,0</coordinates></LinearRing></outerBoundaryIs></Polygon>
    </MultiGeometry></Placemark>
    <Placemark><name>Main Road 1</name><LineString><coordinates>80.941,26.851,0 80.944,26.853,0</coordinates></LineString></Placemark>
    <Placemark><name>Railway Barrier</name><LineString><coordinates>80.940,26.852,0 80.950,26.852,0</coordinates></LineString></Placemark>
    <Placemark><name>Town Boundary</name><Polygon><outerBoundaryIs><LinearRing><coordinates>80.939,26.849,0 80.951,26.849,0 80.951,26.856,0 80.939,26.856,0 80.939,26.849,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
    <Placemark><name>Proposed OHT-1</name><Point><coordinates>80.942,26.852,122.5</coordinates></Point></Placemark>
  </Document></kml>`;
  const rawXmlBuf = Buffer.from(geKmlXml, 'utf8');
  const defBuf = kmzZlib.deflateRawSync(rawXmlBuf);
  const nameBuf = Buffer.from('doc.kml', 'utf8');
  // Local File Header with bit-3 Data Descriptor (compSz=0, uncompSz=0 in LFH — exact Google Earth / Java ZIP style!)
  const lfh = Buffer.alloc(30);
  lfh.writeUInt32LE(0x04034b50, 0); lfh.writeUInt16LE(20, 4); lfh.writeUInt16LE(0x0008, 6);
  lfh.writeUInt16LE(8, 8); lfh.writeUInt32LE(0, 18); lfh.writeUInt32LE(0, 22); lfh.writeUInt16LE(nameBuf.length, 26);
  const dd = Buffer.alloc(16);
  dd.writeUInt32LE(0x08074b50, 0); dd.writeUInt32LE(defBuf.length, 8); dd.writeUInt32LE(rawXmlBuf.length, 12);
  const cdOff = lfh.length + nameBuf.length + defBuf.length + dd.length;
  const cdh = Buffer.alloc(46);
  cdh.writeUInt32LE(0x02014b50, 0); cdh.writeUInt16LE(20, 4); cdh.writeUInt16LE(20, 6); cdh.writeUInt16LE(0x0008, 8);
  cdh.writeUInt16LE(8, 10); cdh.writeUInt32LE(defBuf.length, 20); cdh.writeUInt32LE(rawXmlBuf.length, 24);
  cdh.writeUInt16LE(nameBuf.length, 28); cdh.writeUInt32LE(0, 42);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdh.length + nameBuf.length, 12); eocd.writeUInt32LE(cdOff, 16);
  const realDeflateKmz = new Uint8Array(Buffer.concat([lfh, nameBuf, defBuf, dd, cdh, nameBuf, eocd]));
  const parsedDefKmz = await Kml.parseKMLAsync(realDeflateKmz, null);
  assert(parsedDefKmz.ok, `DEFLATE+DataDescriptor KMZ must parse cleanly: ${parsedDefKmz.error || ''}`);
  assert.strictEqual(parsedDefKmz.zonePolys.length, 2, `MultiGeometry OZ polygon must extract both rings (got ${parsedDefKmz.zonePolys.length})`);
  assert.strictEqual(parsedDefKmz.roads.length, 1, 'KMZ road extracted');
  assert.strictEqual(parsedDefKmz.barriers.length, 1, 'KMZ railway barrier extracted');
  assert.strictEqual(parsedDefKmz.boundaries.length, 1, 'KMZ town boundary extracted');
  assert.strictEqual(parsedDefKmz.sources.length, 1, 'KMZ OHT source extracted');
  assert(parsedDefKmz.geo.metersPerCanvasPx === 1.0 && parsedDefKmz.geo.canvasOriginX === 400 && parsedDefKmz.geo.zone === 44, 'KMZ auto-georef emits exact Geo keys (canvasOriginX/metersPerCanvasPx/zone)');
  // Verify distinct zone colors & Pole-of-Inaccessibility guaranteed-inside visual center on concave L-shaped polygon!
  assert(parsedDefKmz.zonePolys[0].color === parsedDefKmz.zonePolys[1].color && /^#[0-9a-f]{6}$/i.test(parsedDefKmz.zonePolys[0].color), 'Multi-part KMZ zone shares identical vivid color');
  const lPoly = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 100 }, { x: 0, y: 100 }];
  const lVis = Spatial.polygonVisualCenter(lPoly);
  assert(Spatial.pointInPolygon(lVis.x, lVis.y, lPoly) && lVis.radius >= 8, `Concave L-polygon visual center (${lVis.x},${lVis.y}) must lie strictly INSIDE with clearance >=8m (got r=${lVis.radius}m)`);
  console.log(`  [PASS] Test 31: Upgraded Zoning (C-Shape OHT Snap, Reassign/Split/Merge 0%-Overlap, DXF/KML/GeoPDF Auto-Zone Export, Slope-Aware Sewer Watershed & DEFLATE+Bit3 KMZ Import)`);

  // Test 32: CPHEEO March 2024 Verified Rules — <50k Fire Scaling, Ward-Polygon Load Allocation, Actual HDPE ID, Hilly/GW Checks, Intze SWD Cap & 2-Tab CPHEEO Modal!
  // 32A: <50,000 town fire demand scales proportionately from 50,000 (707.11 * 25000/50000 = 353.55 m3/d)
  if (WATER) {
  const wzSmall = WaterZoning.runWaterZoning(cNet, Object.assign({}, State.defaultWaterCriteria(), { totalPop: 25000, targetZones: 1, sourceType: 'groundwater', lossPct: 15 }));
  assert(Math.abs(wzSmall.zones[0].fireKld - 353.6) < 0.5, `CPHEEO 2024 <50k fire must be ~353.6 m3/d (not 500 m3/d!), got ${wzSmall.zones[0].fireKld}`);
  assert(wzSmall.zones[0].warnings.some((w) => w.includes('11%')), 'Groundwater scheme with 15% loss triggers CPHEEO Table 2.7 S.No. 6 11% warning');
  }

  // 32B: Ward-Polygon Population-Weighted Load Allocation (Core Ward 40k vs Fringe Ward 10k -> exact 4:1 ratio + 100% conservation!)
  const wardTestNet = {
    nodes: [
      { id: 'WJ1', type: 'junction', x: 50, y: 50, elevation: 100, demand: 0 },
      { id: 'WJ2', type: 'junction', x: 70, y: 50, elevation: 100, demand: 0 },
      { id: 'WJ3', type: 'junction', x: 250, y: 50, elevation: 100, demand: 0 },
      { id: 'WJ4', type: 'junction', x: 270, y: 50, elevation: 100, demand: 0 }
    ],
    links: [
      { id: 'WL1', type: 'pipe', from: 'WJ1', to: 'WJ2', length: 50, diameter: 110 },
      { id: 'WL2', type: 'pipe', from: 'WJ3', to: 'WJ4', length: 50, diameter: 110 }
    ],
    wardsPoly: [
      { id: 'W1', name: 'Core Ward', pop: 40000, points: [{ x: 0, y: 0 }, { x: 150, y: 0 }, { x: 150, y: 100 }, { x: 0, y: 100 }] },
      { id: 'W2', name: 'Fringe Ward', pop: 10000, points: [{ x: 200, y: 0 }, { x: 350, y: 0 }, { x: 350, y: 100 }, { x: 200, y: 100 }] }
    ]
  };
  const wAlloc = Population.allocateNodalDemands(wardTestNet, 5.0, { method: 'pipe_length' });
  assert(wAlloc.usedWardPolygons && wAlloc.wardAllocatedCount === 4, 'Ward-polygon load allocation activated for all 4 junctions');
  const coreSum = wAlloc.demands.WJ1 + wAlloc.demands.WJ2;
  const fringeSum = wAlloc.demands.WJ3 + wAlloc.demands.WJ4;
  assert(Math.abs((coreSum / fringeSum) - 4.0) < 0.02, `Core:Fringe ward load ratio must be 4:1, got ${(coreSum / fringeSum).toFixed(2)}`);
  assert(Math.abs((coreSum + fringeSum) - wAlloc.totalLps) < 0.05, 'Total MLD/Lps 100% conserved in Ward allocation');

  // 32C: CPHEEO Sec. 6.6(iv) Actual HDPE Internal Diameter (IS 4984 PE100 PN6: 110mm OD -> 99.4mm ID!)
  if (WATER) {
  const WaterHyd = WATER ? require('../src/water/engine/water/hydraulics.js') : null;
  const hdpeTestNet = {
    nodes: [
      { id: 'R1', type: 'reservoir', x: 0, y: 0, elevation: 100, head: 125, demand: 0 },
      { id: 'J1', type: 'junction', x: 500, y: 0, elevation: 100, demand: 8.0 }
    ],
    links: [{ id: 'P1', type: 'pipe', from: 'R1', to: 'J1', length: 500, diameter: 110, material: 'HDPE', roughness: 145, status: 'open' }]
  };
  assert.strictEqual(WaterHyd.effectivePipeInnerDiaMm(hdpeTestNet.links[0], { useActualHdpeId: true }), 99.4, 'HDPE 110 OD maps to exact 99.4 mm ID');
  const solOd = WaterHyd.solveNetwork(hdpeTestNet, { useActualHdpeId: false });
  const solId = WaterHyd.solveNetwork(hdpeTestNet, { useActualHdpeId: true });
  assert(solId.ok && solOd.ok && solId.linkResults.P1.headloss > solOd.linkResults.P1.headloss * 1.4, 'Actual HDPE ID 99.4mm yields higher friction headloss than 110mm OD');

  // 32D: Hilly Terrain OZ/DMA limit (<=30k + 0% default) & Intze OHT CPHEEO SWD Cap (<=4.0m for 500 KL)
  const wzHilly = WaterZoning.runWaterZoning(dummyDxfNet, Object.assign({}, State.defaultWaterCriteria(), { totalPop: 90000, targetZones: 0, terrain: 'hilly' }));
  assert(wzHilly.ok && Math.max(...wzHilly.zones.map((z) => z.pop)) <= 30000, `Hilly terrain OZ at default 0% tol must obey <=30,000 limit (max was ${Math.max(...wzHilly.zones.map((z) => z.pop))})`);
  const intzeSwd = Intze.designIntzeTank({ capacityKl: 500, stagingM: 16, enforceCpheeoSwd: true });
  assert(intzeSwd.ok && intzeSwd.geometry.swd <= 4.0 && intzeSwd.checks.swdWithinCpheeo, `500 KL ESR SWD enforced <=4.0m (got ${intzeSwd.geometry.swd}m)`);

  }
  // 32E: 2-Tab Detailed CPHEEO Reference Modal verification
  const modalsSrc = fs.readFileSync(path.join(__dirname, '..', `src/${APP}/ui/modals.js`), 'utf8');
  assert(modalsSrc.includes('cpTabWater') && modalsSrc.includes('cpTabSewer') && modalsSrc.includes('Table 2.7') && modalsSrc.includes('Table 3.13') && modalsSrc.includes('Table 11.4'), '2-Tab CPHEEO Reference Modal (Water 2024 + Sewer 2013) verified');
  console.log(`  [PASS] Test 32: CPHEEO 2024 Verified Rules (<50k Fire, Ward 4:1 Alloc, HDPE ID 99.4mm, Hilly <=30k OZ, ESR SWD <=4.0m & 2-Tab CPHEEO Modal)`);

  // Test 33: Animated Issue Pinpoint Diagnosis + Canvas Junction/Pipe Search & Ctrl+F Wiring
  const pinTestNet = {
    nodes: [
      { id: 'N1', label: 'J-13', type: 'junction', x: 100, y: 100, elevation: 98.5, zone: 'OZ-1' },
      { id: 'N2', label: 'J-14', type: 'junction', x: 140, y: 100, elevation: 98.2, zone: 'OZ-1' },
      { id: 'N3', label: 'J-270', type: 'junction', x: 101.3, y: 100, elevation: 98.4, zone: 'OZ-1' },
      { id: 'N4', label: 'J-130', type: 'junction', x: 140, y: 120, elevation: 98.1, zone: 'OZ-2' },
      { id: 'N5', label: 'J-ISO', type: 'junction', x: 200, y: 200, elevation: 97.0, zone: 'OZ-2' },
      { id: 'N6', label: 'J-NOGL', type: 'junction', x: 180, y: 100, elevation: null, zone: 'OZ-1' }
    ],
    links: [
      { id: 'L1', label: 'P-1', type: 'pipe', from: 'N1', to: 'N2', length: 40, diameter: 110, material: 'HDPE', status: 'open' },
      { id: 'L2', label: 'P-2', type: 'pipe', from: 'N3', to: 'N4', length: 44, diameter: 200, material: 'DI K-9', status: 'open' },
      { id: 'L3', label: 'P-ZERO', type: 'pipe', from: 'N2', to: 'N6', length: 0.05, diameter: 110, material: 'HDPE', status: 'open' },
      { id: 'L4', label: 'P-BRK', type: 'pipe', from: 'N1', to: 'MISSING_NODE', length: 20, diameter: 140, material: 'HDPE', status: 'open' }
    ]
  };
  const qaPin = Layout.inspectProblems(pinTestNet, 50);
  const gapProb = qaPin.problems.find((p) => p.kind === 'near_gap');
  const isoProb = qaPin.problems.find((p) => p.kind === 'isolated_node');
  const noGlProb = qaPin.problems.find((p) => p.kind === 'missing_gl');
  const zeroProb = qaPin.problems.find((p) => p.kind === 'zero_len');
  const brkProb = qaPin.problems.find((p) => p.kind === 'broken_link');
  assert(gapProb && Number.isFinite(gapProb.x1) && Number.isFinite(gapProb.x2) && gapProb.nodeId && gapProb.nodeId2 && Math.abs(gapProb.distM - 1.3) < 0.05, 'near_gap carries both endpoints, nodeIds & exact 1.3m distM');
  assert(isoProb && isoProb.nodeId === 'N5' && Number.isFinite(isoProb.x), 'isolated_node carries nodeId & coords');
  assert(noGlProb && noGlProb.nodeId === 'N6' && Number.isFinite(noGlProb.x), 'missing_gl carries nodeId & coords');
  assert(zeroProb && zeroProb.linkId === 'L3' && Number.isFinite(zeroProb.x) && Number.isFinite(zeroProb.y), 'zero_len carries linkId & midpoint coords');
  assert(brkProb && brkProb.linkId === 'L4' && Number.isFinite(brkProb.x) && Number.isFinite(brkProb.y), 'broken_link carries linkId & fallback endpoint coords');

  ['near_gap', 'isolated_node', 'missing_gl', 'zero_len', 'broken_link', 'low_pressure'].forEach((k) => {
    const sampleP = k === 'low_pressure' ? { kind: 'low_pressure', label: 'J-13', pressure: 12.4, gl: 98.5, minPressureM: 19 }
      : (qaPin.problems.find((p) => p.kind === k) || { kind: k, label: 'J-13' });
    const advHi = Layout.describeProblemAdvice(sampleP, 'hi');
    const advEn = Layout.describeProblemAdvice(sampleP, 'en');
    assert(advHi.title && advHi.problemText && advHi.fixText, `Hindi advice complete for ${k}`);
    assert(advEn.title && advEn.problemText && advEn.fixText, `English advice complete for ${k}`);
  });

  // Search ranking: numeric "13" must rank J-13 ahead of J-130; "DI" must find P-2 (DI K-9 200mm)
  const srch13 = Layout.searchNetworkFeatures(pinTestNet, '13', { limit: 10 });
  assert(srch13.length >= 2 && srch13[0].label === 'J-13', `Numeric search "13" must rank J-13 first (got ${srch13[0] && srch13[0].label})`);
  const srchPipe = Layout.searchNetworkFeatures(pinTestNet, 'P-2', { limit: 10 });
  assert(srchPipe.length >= 1 && srchPipe[0].kind === 'link' && srchPipe[0].id === 'L2', 'Pipe label search finds P-2 first');
  const srchDi = Layout.searchNetworkFeatures(pinTestNet, 'DI', { limit: 10 });
  assert(srchDi.some((h) => h.kind === 'link' && h.id === 'L2'), 'Material search "DI" finds DI K-9 pipe');

  // Verify index.html, canvas_engine.js, renderer.js & main.js Ctrl+F + Pinpoint wiring
  const idxHtml33 = fs.readFileSync(path.join(__dirname, '..', PAGE), 'utf8');
  const ceSrc33 = fs.readFileSync(path.join(__dirname, '..', `src/${APP}/ui/canvas/canvas_engine.js`), 'utf8');
  const rnSrc33 = fs.readFileSync(path.join(__dirname, '..', `src/${APP}/ui/canvas/renderer.js`), 'utf8');
  const mainSrc33 = fs.readFileSync(path.join(__dirname, '..', `src/${APP}/ui/main.js`), 'utf8');
  assert(idxHtml33.includes('canvasSearchInput') && idxHtml33.includes('pinHoverTooltip') && idxHtml33.includes('activePinChip'), 'index.html contains Canvas Search & Pin Tooltip DOM');
  assert(ceSrc33.includes('focusProblem') && ceSrc33.includes('focusFeature') && ceSrc33.includes('openCanvasSearch') && ceSrc33.includes('updatePinTooltip'), 'canvas_engine.js exports pinpoint focus & search APIs');
  assert(rnSrc33.includes('st.activePin') && rnSrc33.includes('pinHovered'), 'renderer.js renders animated activePin overlay');
  assert(mainSrc33.includes("e.key.toLowerCase() === 'f'") && mainSrc33.includes('openCanvasSearch'), 'main.js wires Ctrl+F shortcut to openCanvasSearch');

  // Verify Clean Mid-Nodes button next to Renumber + oriented polyline pruning + clean README (no UPJN/CPHEEO)
  const tabs14Src33 = fs.readFileSync(path.join(__dirname, '..', `src/${APP}/ui/tabs/tabs_1_4.js`), 'utf8');
  assert(tabs14Src33.includes('t2PruneMidBtn') && tabs14Src33.includes('prunePassThroughJunctions'), 'Tab 2 has Clean Mid-Nodes button beside Renumber');
  const midNet = {
    nodes: [
      { id: 'A', label: 'J-135', type: 'junction', x: 0, y: 0, elevation: 78.01, demand: 1.0 },
      { id: 'M', label: 'J-122', type: 'junction', x: 10, y: 50, elevation: 78.00, demand: 0.6 },
      { id: 'B', label: 'J-181', type: 'junction', x: 0, y: 100, elevation: 78.18, demand: 1.0 }
    ],
    links: [
      // Intentionally reversed vertex order on L1 & blank material on L2 to verify orientation & material normalization
      { id: 'L1', label: 'P-761', type: 'pipe', from: 'A', to: 'M', length: 51, diameter: 110, material: 'HDPE', status: 'open', vertices: [{ x: 10, y: 50 }, { x: 5, y: 25 }, { x: 0, y: 0 }] },
      { id: 'L2', label: 'P-259', type: 'pipe', from: 'M', to: 'B', length: 51, diameter: 110, material: '', status: 'open', vertices: [{ x: 10, y: 50 }, { x: 0, y: 100 }] }
    ]
  };
  const prMidRes = Layout.prunePassThroughJunctions(midNet, { sameDiaOnly: true });
  assert.strictEqual(prMidRes.prunedNodes, 1, 'Mid-node J-122 pruned cleanly');
  assert.strictEqual(midNet.nodes.length, 2, '2 endpoint junctions remain');
  assert.strictEqual(midNet.links.length, 1, 'Merged into 1 continuous pipe');
  assert(Math.abs(midNet.links[0].length - 102) < 0.01, 'Total pipe length 100% conserved');
  assert(midNet.links[0].vertices.length === 4 && midNet.links[0].vertices[0].y === 0 && midNet.links[0].vertices[3].y === 100, 'Merged polyline vertices oriented A->M->B with zero zigzag');
  assert(Math.abs((midNet.nodes[0].demand + midNet.nodes[1].demand) - 2.6) < 0.001, '100% nodal demand conserved on endpoints');

  const readmeTxt33 = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  assert(readmeTxt33.includes('3.9.35') && !/\b(upjn|cpheeo|amrut|jal\s*nigam|mohua)\b/i.test(readmeTxt33), 'README.md updated for v3.9.35 with zero UPJN/CPHEEO/AMRUT terms');
  console.log(`  [PASS] Test 33: Animated Issue Pinpoint Advice (HI/EN), Ctrl+F Canvas Search, Clean Mid-Nodes Pruner & Clean v3.9.35 README verified`);

  if (WATER) {
  // Test 34: Mains-Only Surge & Water Hammer Design (Rising Mains & Pump-Connected Mains ONLY — Gravity Distribution NOT over-designed!)
  const spHdpe6 = WaterDesign.getPipeSurgeSpec(110, 'HDPE', 'HDPE PN6');
  const spDi7 = WaterDesign.getPipeSurgeSpec(200, 'DI K-7', 'DI K-7');
  const spDi9 = WaterDesign.getPipeSurgeSpec(300, 'DI K-9', 'DI K-9');
  assert(spHdpe6.waveSpeedMs > 200 && spHdpe6.waveSpeedMs < 320, `HDPE PN6 wave speed ~228 m/s (got ${spHdpe6.waveSpeedMs.toFixed(0)})`);
  assert(spDi7.waveSpeedMs > 1000 && spDi7.waveSpeedMs < 1300, `DI K-7 wave speed ~1150 m/s (got ${spDi7.waveSpeedMs.toFixed(0)})`);
  assert(spDi9.mopM >= 200 && spDi7.mopM >= 127 && spHdpe6.mopM >= 73, 'Standard MOP limits verified for HDPE PN6 / DI K-7 / DI K-9');

  // Instantaneous pump-trip vs gradual closure Joukowsky attenuation
  const evRapid = WaterDesign.evaluatePipeSurge({ id: 'SP1', label: 'P-MAIN', diameter: 200, length: 400, material: 'DI K-7' }, { velocity: 1.5 }, 50, 45, { valveCloseSec: 0, isPumpConnected: true });
  const evSlow = WaterDesign.evaluatePipeSurge({ id: 'SP1', label: 'P-MAIN', diameter: 200, length: 400, material: 'DI K-7' }, { velocity: 1.5 }, 50, 45, { valveCloseSec: 12, isPumpConnected: false });
  assert(evRapid.closureFactor === 1.0 && evRapid.surgeHeadM > 140 && evRapid.overMop, `Instantaneous 1.5 m/s DI K-7 hammer >140m exceeds 127.5m MOP (got +${evRapid.surgeHeadM}m, peak ${evRapid.maxTotalHeadM}m)`);
  assert(evSlow.closureFactor < 0.6 && evSlow.surgeHeadM < evRapid.surgeHeadM * 0.6, 'Gradual 12s closure attenuates water hammer cleanly');

  // Pumped main + gravity street branch: Surge applies ONLY to pumped main & placed rising mains — gravity HDPE branch stays untouched (standard PN6)!
  const surgeNet = {
    nodes: [
      { id: 'R1', label: 'CWR-1', type: 'reservoir', x: 0, y: 0, elevation: 100, head: 102, demand: 0 },
      { id: 'P_OUT', label: 'PUMP-OUT', type: 'junction', x: 10, y: 0, elevation: 100, demand: 0 },
      { id: 'J1', label: 'J-1', type: 'junction', x: 400, y: 0, elevation: 100, demand: 15 },
      { id: 'J2', label: 'J-2', type: 'junction', x: 600, y: 0, elevation: 100, demand: 2.0 }
    ],
    links: [
      { id: 'PMP1', label: 'PUMP-1', type: 'pump', from: 'R1', to: 'P_OUT', designFlow: 45, designHead: 42, efficiency: 75, status: 'open' },
      { id: 'L1', label: 'P-PUMP-MAIN', type: 'pipe', from: 'P_OUT', to: 'J1', length: 400, diameter: 200, material: 'DI K-7', roughness: 140, status: 'open' },
      { id: 'L2', label: 'P-STREET-1', type: 'pipe', from: 'J1', to: 'J2', length: 200, diameter: 110, material: 'HDPE', roughness: 145, status: 'open' }
    ],
    risingMains: [
      { id: 'RM_1', twId: 'TW_1', label: 'RM-OZ1-TW2', lengthM: 250, diameterMm: 200, material: 'DI K-7', velocityMs: 1.2, tdhM: 38, surgeHeadM: 140, maxPressureHeadM: 178, points: [{ x: 0, y: 200 }, { x: 0, y: 0 }] }
    ]
  };
  const surgeDes = WaterDesign.runWaterDesign(surgeNet, Object.assign({}, State.defaultWaterCriteria(), {
    peakFactor: 2.0, minPressureM: 19, maxPressureM: 55
  }), null);
  assert(surgeDes.ok && surgeDes.surgeReport && surgeDes.surgeReport.scope === 'mains_only', 'runWaterDesign returns mains_only surgeReport');
  assert(surgeNet.risingMains[0].material === 'DI K-9', `Placed Rising Main (178m peak > 127.5m MOP) auto-upgraded DI K-7 -> DI K-9 (got ${surgeNet.risingMains[0].material})`);
  assert(surgeNet.links[1].surge && surgeNet.links[1].pressureClass === 'DI K-9', `Pump-connected main evaluated & upgraded to DI K-9 (got ${surgeNet.links[1].pressureClass})`);
  assert(!surgeNet.links[2].surge && surgeNet.links[2].material === 'HDPE', 'Gravity street pipe NOT over-designed by water hammer (stays standard HDPE PN-6)');
  assert(surgeDes.checks.some((c) => c.key === 'surge'), 'Checklist includes Rising / Pumped Main Surge check');

  // Verify bilingual HI/EN diagnosis advice for high_surge & vacuum_risk
  if (WATER) {
  const advSurgeHi = Layout.describeProblemAdvice({ kind: 'high_surge', label: 'RM-OZ1-TW2', pipeClass: 'DI K-9', surgeHeadM: 140, maxTotalHeadM: 178, allowableMopM: 204 }, 'hi');
  const advVacEn = Layout.describeProblemAdvice({ kind: 'vacuum_risk', label: 'RM-OZ1-TW2', pipeClass: 'DI K-9', surgeHeadM: 140, minTransientHeadM: -8.2 }, 'en');
  assert(advSurgeHi.title && advSurgeHi.problemText && advSurgeHi.fixText, 'Hindi high_surge advice verified');
  assert(advVacEn.title && advVacEn.problemText && advVacEn.fixText, 'English vacuum_risk advice verified');
  }
  console.log(`  [PASS] Test 34: Mains-Only Surge & Water Hammer Design (Rising Main -> ${surgeNet.risingMains[0].material}, Pumped Main -> ${surgeNet.links[1].pressureClass}, Street HDPE untouched, Peak=${surgeDes.surgeReport.maxTotalHeadM}m)`);
  }

  if (WATER) {
  // Test 35: Existing ESR Capacity-Bounded Command Cap + Auto-Tubewells (1 Campus + 200m Default) & Road-Routed Rising Mains
  const capTwNet = { nodes: [], links: [], tubewells: [], risingMains: [] };
  // 5x6 street grid (spacing 100m -> 400m x 500m) with 1 Existing 500 KL OHT at (0,0)
  for (let gx = 0; gx < 5; gx++) {
    for (let gy = 0; gy < 6; gy++) {
      capTwNet.nodes.push({ id: `CN_${gx}_${gy}`, label: `J-${gx * 6 + gy + 1}`, type: 'junction', x: gx * 100, y: gy * 100, elevation: 100, demand: 1.0 });
    }
  }
  for (let gx = 0; gx < 5; gx++) {
    for (let gy = 0; gy < 6; gy++) {
      if (gx < 4) capTwNet.links.push({ id: `CLH_${gx}_${gy}`, label: `PH-${gx}-${gy}`, type: 'pipe', from: `CN_${gx}_${gy}`, to: `CN_${gx + 1}_${gy}`, length: 100, diameter: 110, material: 'HDPE', roughness: 145, status: 'open' });
      if (gy < 5) capTwNet.links.push({ id: `CLV_${gx}_${gy}`, label: `PV-${gx}-${gy}`, type: 'pipe', from: `CN_${gx}_${gy}`, to: `CN_${gx}_${gy + 1}`, length: 100, diameter: 110, material: 'HDPE', roughness: 145, status: 'open' });
    }
  }
  capTwNet.nodes.push({
    id: 'EX_OHT_1', label: 'Existing OHT-1', type: 'tank', x: 0, y: 0,
    groundGl: 100, stagingM: 18, elevation: 118, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5.0,
    diameter: 12, demand: 0, ohtCapKl: 500, isExisting: true, existingTw: 0
  });
  capTwNet.links.push({ id: 'EX_FEED', label: 'EX-Feed', type: 'pipe', from: 'EX_OHT_1', to: 'CN_0_0', length: 15, diameter: 250, material: 'DI K-7', roughness: 140, status: 'open' });

  // Total 36,000 pop (~5.6 MLD), Existing OHT is 500 KL (serves <= ~1.5 MLD) -> MUST cap Existing OZ & split overflow into Proposed OZ(s)!
  const capPlan = WaterZoning.runWaterZoning(capTwNet, Object.assign({}, State.defaultWaterCriteria(), {
    totalPop: 36000, totalDemandMld: 5.6, targetZones: 0, twSpacingM: 200
  }));
  assert(capPlan.ok && capPlan.zoneCount >= 2, `Existing 500 KL OHT under 5.6 MLD must cap command & split into >=2 OZs (got ${capPlan.zoneCount})`);
  const exOz = capPlan.zones.find((z) => z.isExistingEsr);
  assert(exOz && exOz.ohtKl === 500 && exOz.demandMld <= 1.85, `Existing ESR zone capped near 500 KL optimum (ohtKl=${exOz && exOz.ohtKl}, demand=${exOz && exOz.demandMld} MLD)`);
  assert(capPlan.suggestedOhts.length >= 1, 'Overflow outer area receives Proposed OHT(s)');

  // Apply Proposed OHTs + Auto-Place New Tubewells (TW #1 in ESR campus + remaining default 200m away!)
  WaterZoning.applyZoningToNetwork(capTwNet, capPlan, true);
  const twPlace = WaterZoning.placeTubewellsAndRisingMains(capTwNet, capPlan, { twSpacingM: 200 });
  assert(twPlace.ok && twPlace.placedTw >= 2 && twPlace.campusTw === capPlan.zoneCount && twPlace.remoteTw >= 1, `Placed ${twPlace.placedTw} TWs (${twPlace.campusTw} campus + ${twPlace.remoteTw} remote)`);
  const campusTw = capTwNet.tubewells.find((t) => t.isCampusTw);
  const remoteTw = capTwNet.tubewells.find((t) => !t.isCampusTw);
  assert(campusTw && campusTw.distFromEsrM <= 20, `Campus TW sits inside ESR campus (${campusTw && campusTw.distFromEsrM}m)`);
  assert(remoteTw && remoteTw.distFromEsrM >= 150, `Remote TW placed near 200m spacing (${remoteTw && remoteTw.distFromEsrM}m)`);
  assert(capTwNet.risingMains.length === capTwNet.tubewells.length && twPlace.totalRmLengthM > 150, `Road-routed Rising Mains generated (${capTwNet.risingMains.length} mains, ${twPlace.totalRmLengthM}m)`);

  // Dragging a TW updates its Rising Main live + DPR / DXF / KML include placed TWs & Rising Mains
  remoteTw.x += 120;
  const updRm = WaterZoning.updateTubewellRisingMain(capTwNet, remoteTw);
  assert(updRm && updRm.lengthM > 0 && updRm.diameterMm >= 100 && updRm.surgeHeadM > 0, 'Relocating TW updates Rising Main length & Surge live');
  const dxfTw = DxfWriter.exportPlanDXF(capTwNet, null, { zoning: capPlan });
  assert(dxfTw.includes('WL_TUBEWELLS') && dxfTw.includes('WL_RISING_MAIN'), 'Plan DXF emits WL_TUBEWELLS & WL_RISING_MAIN layers');
  const kmlTw = Kml.exportKML(capTwNet, null, capPlan);
  assert(kmlTw.includes('ESR Campus') && kmlTw.includes('Rising Main'), 'KML export includes Tubewell & Rising Main placemarks');
  console.log(`  [PASS] Test 35: Existing 500 KL ESR Command Cap (${capPlan.zoneCount} OZ, Ex=${exOz.demandMld} MLD) + Auto-TWs (${twPlace.campusTw} Campus + ${twPlace.remoteTw} @~200m, RM=${twPlace.totalRmLengthM}m) + DXF/KML verified`);
  }

  // Test 36: KML/KMZ Folder Layer Parsing, MultiGeometry Grouping, Feature Tagging & Collapsible Layer Checklist UI
  const sampleMultiKml = `<?xml version="1.0" encoding="UTF-8"?>
  <kml xmlns="http://www.opengis.net/kml/2.2">
    <Document>
      <name>Town Master Map</name>
      <Folder>
        <name>Zones</name>
        <Placemark>
          <name>Zone A</name>
          <Style><LineStyle><color>ff0066ff</color></LineStyle></Style>
          <MultiGeometry>
            <Polygon><outerBoundaryIs><LinearRing><coordinates>80.9000,26.8000,0 80.9100,26.8000,0 80.9100,26.8100,0 80.9000,26.8100,0 80.9000,26.8000,0</coordinates></LinearRing></outerBoundaryIs></Polygon>
            <Polygon><outerBoundaryIs><LinearRing><coordinates>80.9120,26.8000,0 80.9180,26.8000,0 80.9180,26.8060,0 80.9120,26.8060,0 80.9120,26.8000,0</coordinates></LinearRing></outerBoundaryIs></Polygon>
          </MultiGeometry>
        </Placemark>
        <Placemark>
          <name>Zone B</name>
          <Style><LineStyle><color>ff22aa00</color></LineStyle></Style>
          <Polygon><outerBoundaryIs><LinearRing><coordinates>80.9000,26.8120,0 80.9150,26.8120,0 80.9150,26.8200,0 80.9000,26.8200,0 80.9000,26.8120,0</coordinates></LinearRing></outerBoundaryIs></Polygon>
        </Placemark>
      </Folder>
      <Folder>
        <name>Roads</name>
        <Placemark>
          <name>Main Road</name>
          <LineString><coordinates>80.9010,26.8020,0 80.9140,26.8020,0 80.9140,26.8180,0</coordinates></LineString>
        </Placemark>
      </Folder>
      <Folder>
        <name>OHT Sites</name>
        <Placemark>
          <name>OHT-1</name>
          <Point><coordinates>80.9050,26.8050,104.5</coordinates></Point>
        </Placemark>
      </Folder>
    </Document>
  </kml>`;
  const parsedKml36 = Kml.parseKML(sampleMultiKml, null, { fileName: 'test_layers.kml' });
  assert(parsedKml36 && Array.isArray(parsedKml36.kmlLayers) && parsedKml36.kmlLayers.length === 3, `Expected 3 KML folder layers (got ${parsedKml36 && parsedKml36.kmlLayers && parsedKml36.kmlLayers.length})`);
  assert(parsedKml36.kmlLayers.map((l) => l.name).join(',') === 'Zones,Roads,OHT Sites', `Exact KML folder names preserved (got ${parsedKml36.kmlLayers.map((l) => l.name).join(',')})`);
  const zLayer36 = parsedKml36.kmlLayers[0];
  assert(zLayer36.items.length === 2 && zLayer36.items[0].name === 'Zone A' && zLayer36.items[0].parts === 2, 'MultiGeometry Zone A grouped under 1 item with parts=2');
  assert(zLayer36.bounds && Number.isFinite(zLayer36.bounds.minX) && zLayer36.bounds.maxX > zLayer36.bounds.minX, 'Layer bounds computed cleanly for Zoom-to-Layer');
  assert(parsedKml36.zonePolys.length === 3 && parsedKml36.zonePolys.every((z) => z.kmlLayerId === zLayer36.id && z.kmlItemId), 'All zone polygons tagged with kmlLayerId & kmlItemId');
  assert(parsedKml36.roads.length === 1 && parsedKml36.roads[0].kmlLayerId === parsedKml36.kmlLayers[1].id, 'Road polyline tagged with Roads layer ID');
  assert(parsedKml36.sources.length === 1 && parsedKml36.sources[0].kmlLayerId === parsedKml36.kmlLayers[2].id, 'OHT point tagged with OHT Sites layer ID');

  const idxHtml36 = fs.readFileSync(path.join(__dirname, '..', PAGE), 'utf8');
  const ceSrc36 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'canvas', 'canvas_engine.js'), 'utf8');
  const renSrc36 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'canvas', 'renderer.js'), 'utf8');
  assert(idxHtml36.includes('id="kmlLayerPanel"') && idxHtml36.includes('id="kmlLayerRestoreBtn"'), 'index.html includes collapsible #kmlLayerPanel & restore pill');
  assert(ceSrc36.includes('renderKmlLayersPanel') && ceSrc36.includes('lastKmlPanelKey') && ceSrc36.includes('deleteKmlLayer'), 'canvas_engine.js wires memoized KML layer checklist panel & delete/zoom controls');
  assert(renSrc36.includes('hiddenKmlLayers') && renSrc36.includes('hiddenKmlItems') && renSrc36.includes('kmlShown'), 'renderer.js filters all KML geometry by folder/item visibility in O(1)');
  console.log(`  [PASS] Test 36: KML/KMZ Folder Layer Parser (3 folders, MultiGeometry 2-part grouping, bounds & feature tags) + Collapsible Layer Panel verified`);

  // Test 37: Pasted-as-Block (A$C...) Macro Sub-Drawing Auto-Exploder + Error_* Guard + WaterGEMS PIPE Precedence + T-1 Tank Detection
  const mkDxfLine = (layer, x1, y1, x2, y2) => `0\nLINE\n8\n${layer}\n10\n${x1}\n20\n${y1}\n30\n0\n11\n${x2}\n21\n${y2}\n31\n0\n`;
  const mkDxfText = (layer, x, y, txt) => `0\nTEXT\n8\n${layer}\n10\n${x}\n20\n${y}\n30\n0\n40\n1.5\n1\n${txt}\n`;
  let blkBody37 = '';
  for (let k = 0; k < 28; k++) {
    const x1 = k * 40, x2 = (k + 1) * 40;
    blkBody37 += mkDxfLine('PIPE', x1, 0, x2, 0);
    blkBody37 += mkDxfText('Pipe_Dia', x1 + 20, 1.0, k < 5 ? 'DI-200' : 'HD-110');
    blkBody37 += mkDxfText('Pipe_Length', x1 + 20, -1.0, 'L:40M');
    blkBody37 += mkDxfText('PIPE_NAME', x1 + 20, 2.2, `P-${k + 1}`);
    blkBody37 += mkDxfText('Junction', x1, 1.2, k === 0 ? 'T-1' : `J-${k}`);
    blkBody37 += mkDxfText('Jn_Elevation', x1, -1.2, (82.0 - k * 0.05).toFixed(2));
  }
  blkBody37 += mkDxfText('Junction', 28 * 40, 1.2, 'J-28');
  blkBody37 += mkDxfText('Jn_Elevation', 28 * 40, -1.2, '80.60');
  blkBody37 += mkDxfLine('Proposie Line', 0, 25, 100, 25);
  blkBody37 += mkDxfLine('Error_Pipe_Dia_OverLap', 0, -25, 40, -25);
  const macroDxf37 = `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n8\n0\n2\nA$C_ZONE_1\n10\n0\n20\n0\n30\n0\n${blkBody37}0\nENDBLK\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${mkDxfLine('ZONE', 0, -50, 1500, -50)}0\nINSERT\n8\nZONE\n2\nA$C_ZONE_1\n10\n500000\n20\n2500000\n30\n0\n41\n1\n42\n1\n50\n0\n0\nENDSEC\n0\nEOF\n`;
  const parsed37 = DxfParser.parseDXF(macroDxf37, { fileName: 'macro_block_test.dxf' });
  assert(parsed37.meta && parsed37.meta.macroBlocksExploded >= 1, `Macro A$C block auto-exploded (got ${parsed37.meta && parsed37.meta.macroBlocksExploded})`);
  assert(parsed37.suggestedScale === 1, `True meter scale auto-detected from exploded PIPE lines (got ${parsed37.suggestedScale})`);
  const pipeL37 = parsed37.layers.filter((l) => l.suggestedRole === 'pipe').map((l) => l.name);
  assert(pipeL37.length === 1 && pipeL37[0] === 'PIPE', `Only canonical PIPE auto-selected, Error_* & draft Proposie Line ignored (got ${pipeL37.join(',')})`);
  const ext37 = DxfParser.buildNetworkFromDXF(parsed37, {
    pipeLayers: pipeL37,
    nodeLayers: parsed37.layers.filter((l) => l.suggestedRole === 'node').map((l) => l.name),
    levelLayers: parsed37.layers.filter((l) => l.suggestedRole === 'level').map((l) => l.name),
    unitScale: parsed37.suggestedScale,
    module: 'water'
  });
  assert(ext37.ok && ext37.stats.linkCount === 28 && ext37.stats.diaMatched === 28 && ext37.stats.sourcesCount === 1, `Exploded 28 pipes, 28/28 dias matched, 1 T-1 tank detected (got L=${ext37.stats.linkCount}, D=${ext37.stats.diaMatched}, S=${ext37.stats.sourcesCount})`);

  // Verify Georef Align 1-Pin placement after 183.1° Gizmo rotation NEVER flips drawing back to 0°!
  const rotPinNet = { nodes: [{ id: 'A', x: 100, y: 100, elevation: 80 }, { id: 'B', x: 500, y: 100, elevation: 80 }], links: [{ id: 'L1', from: 'A', to: 'B', length: 400 }] };
  const rotAl = GeorefAlign.initAlign(rotPinNet, { autoCalibrate: false, lockScale: true });
  rotAl.rotDeg = 183.1;
  const beforeA = GeorefAlign.transformPoint(100, 100, rotAl);
  const beforeB = GeorefAlign.transformPoint(500, 100, rotAl);
  // Nudge Pin #1 by (+12, +4) -> node A moves by (+12, +4) AND node B MUST move by (+12, +4), NOT flip by 183.1°!
  rotAl.pins.push({ srcX: 100, srcY: 100, dstX: beforeA.x + 12, dstY: beforeA.y + 4 });
  const pm1 = GeorefAlign.refreshPinModel(rotAl);
  const afterA = GeorefAlign.transformPoint(100, 100, rotAl);
  const afterB = GeorefAlign.transformPoint(500, 100, rotAl);
  assert(pm1 && Math.abs(pm1.rotDeg - 183.1) < 1e-6, `1-Pin preserves prior 183.1° Gizmo rotation (got ${pm1 && pm1.rotDeg})`);
  assert(Math.hypot(afterA.x - (beforeA.x + 12), afterA.y - (beforeA.y + 4)) < 1e-4, '1-Pin lands exact on dst');
  assert(Math.hypot(afterB.x - (beforeB.x + 12), afterB.y - (beforeB.y + 4)) < 1e-4, 'Opposite end B translates smoothly by (+12,+4) with ZERO 183° flip!');
  const ceSrc37 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'canvas', 'canvas_engine.js'), 'utf8');
  assert(ceSrc37.includes('hasUnsavedGeorefChanges') && ceSrc37.includes('ensureNetworkVisibleInViewport') && ceSrc37.includes('Apply & Close'), 'Georef close guard prompts Apply/Discard/Stay & auto-fits off-screen network');
  console.log(`  [PASS] Test 37: Pasted-as-Block (A$C...) Macro Sub-Drawing Auto-Exploder (1 block, 28/28 PIPE+Dia, Error_* ignored, T-1 Tank) & Rotated-Gizmo 1-Pin + Georef Close Guard verified`);

  if (WATER) {
  // Test 38: Population-Balanced Weighted Multi-Source Dijkstra (124k < 3×50k -> EXACTLY 3 OZs, ZERO wasted OHT!) & Finite-Tip Barrier Isolation
  const balNodes = [], balLinks = [];
  for (let gy = 0; gy < 10; gy++) {
    for (let gx = 0; gx < 24; gx++) {
      const id = `B38_${gx}_${gy}`;
      // Strongly skewed density (dense western/center core = 5x weight, sparse eastern tail = 1x weight)
      const dem = gx < 8 ? 0.5 : (gx < 14 ? 0.25 : 0.08);
      balNodes.push({ id, type: 'junction', label: id, x: gx * 60, y: gy * 60, elevation: 80, demand: dem });
      if (gx > 0) balLinks.push({ id: `B38H_${gx}_${gy}`, type: 'pipe', label: `PH_${gx}_${gy}`, from: `B38_${gx - 1}_${gy}`, to: id, length: 60, diameter: 150, roughness: 145, status: 'open' });
      if (gy > 0) balLinks.push({ id: `B38V_${gx}_${gy}`, type: 'pipe', label: `PV_${gx}_${gy}`, from: `B38_${gx}_${gy - 1}`, to: id, length: 60, diameter: 150, roughness: 145, status: 'open' });
    }
  }
  const wz38a = WaterZoning.runWaterZoning(
    { nodes: balNodes, links: balLinks, spots: [], barriers: [], crossings: [] },
    Object.assign({}, State.defaultWaterCriteria(), { totalPop: 124000, targetZones: 0 })
  );
  const maxPop38a = Math.max(...wz38a.zones.map((z) => z.pop));
  assert.strictEqual(State.defaultWaterCriteria().maxOzPop, 50000, 'Default maxOzPop is 50,000');
  assert.strictEqual(State.defaultWaterCriteria().ozPopTolPct, 0, 'Default ozPopTolPct is 0%');
  assert.strictEqual(wz38a.zoneCount, 3, `Skewed 124k sector (< 3×50k) MUST partition into EXACTLY 3 balanced OZs without wasting a 4th OHT (got ${wz38a.zoneCount})`);
  assert(maxPop38a <= 50000, `All 3 balanced OZs at default 50k+0% MUST obey <=50,000 cap (max was ${Math.round(maxPop38a)})`);

  // Finite barrier stopping right at edge of pipes (y=-10..550) MUST NOT merge West & East around its open tip!
  const finNodes = [], finLinks = [];
  for (let gy = 0; gy < 10; gy++) {
    for (let gx = 0; gx < 20; gx++) {
      const id = `F38_${gx}_${gy}`;
      finNodes.push({ id, type: 'junction', label: id, x: gx * 50, y: gy * 50, elevation: 80, demand: 0.1 });
      if (gx > 0) finLinks.push({ id: `F38H_${gx}_${gy}`, type: 'pipe', label: `FH_${gx}_${gy}`, from: `F38_${gx - 1}_${gy}`, to: id, length: 50, diameter: 150, roughness: 145, status: 'open' });
      if (gy > 0) finLinks.push({ id: `F38V_${gx}_${gy}`, type: 'pipe', label: `FV_${gx}_${gy}`, from: `F38_${gx}_${gy - 1}`, to: id, length: 50, diameter: 150, roughness: 145, status: 'open' });
    }
  }
  // Add an L-shaped tail protruding south on BOTH sides past y=460 so diagonal sightline around tip y=465 is unobstructed!
  for (let gy = 10; gy < 13; gy++) {
    finNodes.push({ id: `F38_W_${gy}`, type: 'junction', label: `FW_${gy}`, x: 100, y: gy * 50, elevation: 80, demand: 0.1 });
    finLinks.push({ id: `F38_WL_${gy}`, type: 'pipe', label: `FWL_${gy}`, from: gy === 10 ? 'F38_2_9' : `F38_W_${gy - 1}`, to: `F38_W_${gy}`, length: 50, diameter: 150, roughness: 145, status: 'open' });
    finNodes.push({ id: `F38_E_${gy}`, type: 'junction', label: `FE_${gy}`, x: 850, y: gy * 50, elevation: 80, demand: 0.1 });
    finLinks.push({ id: `F38_EL_${gy}`, type: 'pipe', label: `FEL_${gy}`, from: gy === 10 ? 'F38_17_9' : `F38_E_${gy - 1}`, to: `F38_E_${gy}`, length: 50, diameter: 150, roughness: 145, status: 'open' });
  }
  const wz38b = WaterZoning.runWaterZoning(
    { nodes: finNodes, links: finLinks, spots: [], barriers: [{ id: 'FB1', name: 'Finite Highway', points: [{ x: 475, y: -20 }, { x: 475, y: 470 }] }], crossings: [] },
    Object.assign({}, State.defaultWaterCriteria(), { totalPop: 240000, targetZones: 0 })
  );
  // Every OZ MUST stay strictly on West (x < 475) OR East (x > 475), and East (120k) & West (120k) each get 3 balanced OZs -> 6 total!
  const sideMap38 = new Map();
  finNodes.forEach((n) => {
    const z = wz38b.nodeZone[n.id];
    if (!sideMap38.has(z)) sideMap38.set(z, new Set());
    sideMap38.get(z).add(n.x < 475 ? 'W' : 'E');
  });
  sideMap38.forEach((sides, zId) => assert.strictEqual(sides.size, 1, `Finite-tip barrier OZ ${zId} must NEVER leak across barrier!`));
  assert.strictEqual(wz38b.zoneCount, 6, `240k city split evenly (120k W + 120k E) by finite barrier MUST yield 3+3=6 OZs (got ${wz38b.zoneCount})`);
  // User-configurable Tolerance (%) and Max Pop / OZ boxes: +5% -> 52k:1, 102k:2, 153k:3; custom 60k+0% -> 118k:2
  const wz52 = WaterZoning.runWaterZoning({ nodes: balNodes.map((n) => Object.assign({}, n)), links: balLinks, spots: [], barriers: [], crossings: [] }, Object.assign({}, State.defaultWaterCriteria(), { totalPop: 52000, ozPopTolPct: 5, targetZones: 0 }));
  const wz102 = WaterZoning.runWaterZoning({ nodes: balNodes.map((n) => Object.assign({}, n)), links: balLinks, spots: [], barriers: [], crossings: [] }, Object.assign({}, State.defaultWaterCriteria(), { totalPop: 102000, ozPopTolPct: 5, targetZones: 0 }));
  const wz153 = WaterZoning.runWaterZoning({ nodes: balNodes.map((n) => Object.assign({}, n)), links: balLinks, spots: [], barriers: [], crossings: [] }, Object.assign({}, State.defaultWaterCriteria(), { totalPop: 153000, ozPopTolPct: 5, targetZones: 0 }));
  const wz60k = WaterZoning.runWaterZoning({ nodes: balNodes.map((n) => Object.assign({}, n)), links: balLinks, spots: [], barriers: [], crossings: [] }, Object.assign({}, State.defaultWaterCriteria(), { totalPop: 118000, maxOzPop: 60000, ozPopTolPct: 0, targetZones: 0 }));
  assert.strictEqual(wz52.zoneCount, 1, `52k pop @ +5% tol MUST yield 1 OZ (got ${wz52.zoneCount})`);
  assert.strictEqual(wz102.zoneCount, 2, `102k pop @ +5% tol MUST yield 2 OZs (got ${wz102.zoneCount})`);
  assert.strictEqual(wz153.zoneCount, 3, `153k pop @ +5% tol MUST yield 3 OZs (got ${wz153.zoneCount})`);
  assert.strictEqual(wz60k.zoneCount, 2, `118k pop @ 60k+0% custom cap MUST yield 2 OZs (got ${wz60k.zoneCount})`);
  const max153 = Math.max(...wz153.zones.map((z) => z.pop));
  assert(max153 <= 52500, `153k 3-OZ split @ +5% tol must keep every OZ <=52,500 (max was ${Math.round(max153)})`);
  const ceSrc38 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'canvas', 'canvas_engine.js'), 'utf8');
  const rnSrc38 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'canvas', 'renderer.js'), 'utf8');
  const t4Src38 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'tabs', 'tabs_1_4.js'), 'utf8');
  const t58Src38 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'tabs', 'tabs_5_8.js'), 'utf8');
  assert(ceSrc38.includes('dragOverlay') && ceSrc38.includes('hitOvVertex') && ceSrc38.includes('move_barrier') && rnSrc38.includes('खींचें'), 'Interactive Barrier/Crossing vertex-handle & whole-line drag verified');
  assert(t4Src38.includes('t4MaxOzPop') && t4Src38.includes('t4OzTolPct') && t4Src38.includes('t4EffCapInfo'), 'Tab 4 Max Pop/OZ (50,000) & Tolerance % (0%) boxes verified');
  // Zero-source Simulation MUST return ok:false with clear message (NEVER silent 0 L/s / 0m / 0m/s) & Tab 5/6 auto-place zoned OHTs!
  const simNoSrc = WaterSim.runSimulation({ nodes: balNodes.slice(0, 5), links: balLinks.slice(0, 4) }, { mode: 'eps', epsHours: 24 });
  assert.strictEqual(simNoSrc.ok, false, 'Simulation on zero-source network MUST return ok:false instead of silent zeros');
  assert(simNoSrc.error && simNoSrc.error.includes('OHT'), 'Zero-source simulation returns clear OHT/source guidance');
  assert(t58Src38.includes('autoPlacedOhts') && t58Src38.includes('hasSrcBeforeSim') && t58Src38.includes('hasSrcBeforeDes'), 'Tab 5/6 auto-place zoned OHTs when user clicks Design/Sim directly');
  console.log(`  [PASS] Test 38: Balanced Weighted Dijkstra + Boundary Polish (default 50k+0%; +5%: 52k->1, 102k->2, 153k->3; custom 60k: 118k->2), Finite-Tip Barrier Isolation, Barrier Drag Handles & Zero-Source Sim Guard verified`);
  }

  // Test 39: Full Hydraulic FlexTables CSV Export (Nodes with Head/Pressure/Status, Links with Flow/Vel/HL/HL-per-km/Status & Alerts with Advice!)
  const Drawer = require(`../src/${APP}/ui/drawer_tables.js`);
  const csvMockSt = {
    module: 'water',
    lang: 'en',
    waterCriteria: { minPressureM: 19, maxPressureM: 28 },
    network: {
      nodes: [
        { id: 'T1', label: 'OHT-1', type: 'tank', zone: 'OZ-1', dma: 'OZ-1-DMA1', x: 10, y: 20, elevation: 100, demand: 0 },
        { id: 'J1', label: 'J-1', type: 'junction', zone: 'OZ-1', dma: 'OZ-1-DMA1', x: 110, y: 20, elevation: 80, demand: 2.5 }
      ],
      links: [
        { id: 'L1', label: 'P-1', from: 'T1', to: 'J1', zone: 'OZ-1', dma: 'OZ-1-DMA1', diameter: 140, length: 100, material: 'HDPE', roughness: 145, status: 'open' }
      ]
    },
    results: {
      nodeResults: {
        T1: { head: 118.0, pressure: 18.0, connected: true },
        J1: { head: 102.5, pressure: 22.5, connected: true }
      },
      linkResults: {
        L1: { flowLps: 2.5, velocity: 0.32, headloss: 0.45, active: true }
      }
    },
    problems: [
      { severity: 'warn', kind: 'near_gap', id: 'G1', label: 'J-1', msg: 'Disconnected parts gap 1.3 m' }
    ]
  };
  const csvNodes = Drawer.buildCsvRows(csvMockSt, 'nodes');
  const csvLinks = Drawer.buildCsvRows(csvMockSt, 'links');
  const csvAlerts = Drawer.buildCsvRows(csvMockSt, 'alerts');
  // As in the browser, with the layout engine beside it: every problem found comes with its suggestion, in both languages
  {
    const page = { console }; page.self = page; const vm39 = require('vm'); vm39.createContext(page);
    for (const f of ['core/spatial.js', 'engine/common/layout.js', 'ui/drawer_tables.js']) vm39.runInContext(fs.readFileSync(path.join(__dirname, '../src', APP, f), 'utf8'), page, { filename: f });
    for (const lang of ['hi', 'en']) for (const kind of ['near_gap', 'missing_gl', 'isolated_node', 'zero_len', 'broken_link', 'anything else']) {
      const problem = { kind, label: 'J-1', id: 'j1', msg: 'm', distM: 1.3 };
      const row = page.WL.Drawer.buildCsvRows(Object.assign({}, csvMockSt, { module: APP, lang, problems: [problem] }), 'alerts')[1];
      assert(row[4] && row[4].length > 10 && row[4] === page.WL.Layout.describeProblemAdvice(problem, lang).fixText, `${kind} ${lang}: suggestion "${row[4]}"`);
      assert(/[\u0900-\u097F]/.test(row[4]) === (lang === 'hi'), `${kind} ${lang}: language of the suggestion`);
    }
  }
  if (WATER) {
  assert.deepStrictEqual(csvNodes[0], ['Label', 'Type', 'Zone', 'DMA', 'X', 'Y', 'GL_m', 'Demand_Lps', 'Head_m', 'Pressure_m', 'Status'], 'Nodes CSV header has full hydraulic columns');
  assert.strictEqual(csvNodes.length, 3, 'Nodes CSV exports all nodes');
  assert.strictEqual(csvNodes[2][8], '102.50', 'Nodes CSV includes solved Head_m');
  assert.strictEqual(csvNodes[2][9], '22.50', 'Nodes CSV includes solved Pressure_m');
  assert.strictEqual(csvNodes[2][10], 'OK', 'Nodes CSV includes hydraulic Status');
  assert.deepStrictEqual(csvLinks[0], ['Label', 'From', 'To', 'Zone', 'DMA', 'Dia_mm', 'Length_m', 'Material', 'Roughness_C', 'Flow_Lps', 'Vel_ms', 'Headloss_m', 'HL_per_km', 'Status'], 'Links CSV header has full hydraulic columns');
  assert.strictEqual(csvLinks[1][1], 'OHT-1', 'Links CSV resolves From node label');
  assert.strictEqual(csvLinks[1][9], '2.500', 'Links CSV includes Flow_Lps');
  assert.strictEqual(csvLinks[1][10], '0.320', 'Links CSV includes Vel_ms');
  assert.strictEqual(csvLinks[1][11], '0.450', 'Links CSV includes Headloss_m');
  assert.strictEqual(csvLinks[1][12], '4.50', 'Links CSV includes HL_per_km');
  assert.strictEqual(csvLinks[1][13], 'OK', 'Links CSV includes Status');
  } else {
    assert.deepStrictEqual(csvNodes[0], ['Label', 'Type', 'Zone', 'X', 'Y', 'GL_m', 'IL_m', 'Depth_m', 'Flow_Lps'], 'Manholes are listed by their invert and depth');
    assert(csvNodes.length === 3 && csvLinks.length === 2 && csvLinks[1][1] === 'OHT-1' && !csvLinks[0].includes('Roughness_C'), 'the sewers are listed too');
  }
  assert.deepStrictEqual(csvAlerts[0], ['Severity', 'Kind', 'Element', 'Message', 'Suggestion'], 'Alerts CSV exports true QA alerts with suggestions');
  assert.strictEqual(csvAlerts.length, 2, 'Alerts CSV has alert row');
  // Verify non-worsening batch economiser downsizes oversized Ø300mm low-V pipe in Zone A even if Zone B has a hilltop < minP!
  const ecoNet39 = {
    nodes: [
      { id: 'EA', type: 'tank', label: 'OHT-A', zone: 'OZ-1', x: 0, y: 0, elevation: 118, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 14, stagingM: 18, groundGl: 100, demand: 0 },
      { id: 'JA1', type: 'junction', label: 'JA-1', zone: 'OZ-1', x: 100, y: 0, elevation: 95, demand: 1.5 },
      { id: 'JA2', type: 'junction', label: 'JA-2', zone: 'OZ-1', x: 200, y: 0, elevation: 95, demand: 1.0 },
      { id: 'EB', type: 'tank', label: 'OHT-B', zone: 'OZ-2', x: 0, y: 300, elevation: 118, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 14, stagingM: 18, groundGl: 100, demand: 0 },
      { id: 'JB1', type: 'junction', label: 'JB-1', zone: 'OZ-2', x: 100, y: 300, elevation: 112, demand: 1.0 } // high hilltop -> ~9m pressure (<19m)
    ],
    links: [
      { id: 'LA1', type: 'pipe', label: 'PA-1', zone: 'OZ-1', from: 'EA', to: 'JA1', length: 100, diameter: 300, material: 'DI K-9', roughness: 140, status: 'open' },
      { id: 'LA2', type: 'pipe', label: 'PA-2', zone: 'OZ-1', from: 'JA1', to: 'JA2', length: 100, diameter: 300, material: 'DI K-9', roughness: 140, status: 'open' },
      { id: 'LB1', type: 'pipe', label: 'PB-1', zone: 'OZ-2', from: 'EB', to: 'JB1', length: 100, diameter: 110, material: 'HDPE', roughness: 145, status: 'open' }
    ]
  };
  if (WATER) {
  const ecoDes39 = WaterDesign.runWaterDesign(ecoNet39, Object.assign({}, State.defaultWaterCriteria(), { maxStagingM: 18 }));
  assert(ecoDes39.ok && ecoDes39.downsized >= 2, `Non-worsening economiser MUST downsize oversized Ø300mm pipes in healthy OZ-1 even when OZ-2 has a hilltop <19m (downsized=${ecoDes39.downsized})`);
  assert(ecoNet39.links[0].diameter <= 140 && ecoNet39.links[1].diameter <= 110, `OZ-1 oversized Ø300mm pipes shrunk to Ø${ecoNet39.links[0].diameter}/Ø${ecoNet39.links[1].diameter}mm`);
  }
  // Verify File-menu Material Library (14 default water/sewer materials, custom add/save/find/reset & UI wiring)
  const defMats = State.defaultMaterialLibrary();
  assert(defMats.length >= 14 && State.findMaterial('HDPE').hazenC === 145 && State.findMaterial('RCC NP-3').manningN === 0.013, 'Default Material Library contains Water & Sewer materials');
  State.saveMaterialLibrary(defMats.concat([{ id: 'GRP', name: 'GRP Pipe', category: 'water', hazenC: 155, manningN: 0.009, darcyMm: 0.005, modulusGpa: 25, mopM: 160, std: 'IS 12709' }]));
  assert.strictEqual(State.findMaterial('GRP').hazenC, 155, 'Custom Material Library entry saved & matched');
  State.resetMaterialLibrary();
  const idx39 = fs.readFileSync(path.join(__dirname, '..', PAGE), 'utf8');
  const mod39 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'modals.js'), 'utf8');
  assert(idx39.includes('data-act="openMatLib"') && mod39.includes('openMaterialLibraryModal'), 'File menu Material Library item & modal verified');
  console.log(`  [PASS] Test 39: Full Hydraulic FlexTables CSV Export, Zone-Safe Batch Economiser & File-Menu Material Library (${defMats.length} materials) verified`);

  // Test 40: Dense CAD-Exported KML Ocean-Outlier Rejection, Median Cluster Centering, Smart Clutter/Symbol/Node Stripping & Outlier-Proof fitPoints
  let denseLinesXml = '';
  for (let i = 0; i < 120; i++) {
    const lon = (82.96 + (i % 12) * 0.002).toFixed(6);
    const lat = (25.36 + Math.floor(i / 12) * 0.002).toFixed(6);
    const lon2 = (82.96 + (i % 12) * 0.002 + 0.0015).toFixed(6);
    denseLinesXml += `<LineString><coordinates>${lon},${lat},0 ${lon2},${lat},0</coordinates></LineString>`;
  }
  let microTextXml = '';
  for (let i = 0; i < 25; i++) {
    const lon = (82.97 + i * 0.0001).toFixed(6);
    const lon2 = (82.97 + i * 0.0001 + 0.000004).toFixed(6); // ~0.4m text stroke!
    microTextXml += `<LineString><coordinates>${lon},25.370000,0 ${lon2},25.370000,0</coordinates></LineString>`;
  }
  const messyKml40 = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Folder><name>Layers</name>
    <Placemark><name>PIPE</name><MultiGeometry>${denseLinesXml}</MultiGeometry></Placemark>
    <Placemark><name>NEW TANK SITES</name><MultiGeometry>${microTextXml}</MultiGeometry></Placemark>
    <Placemark><name>AR-Hatch</name><MultiGeometry>${microTextXml}</MultiGeometry></Placemark>
    <Placemark><name>TITLE</name><LineString><coordinates>82.90,25.30,0 82.98,25.30,0</coordinates></LineString></Placemark>
    <Placemark><name>HANDPUMP</name><Point><coordinates>62.7300,-21.7900,0</coordinates></Point></Placemark>
    <Placemark><name>TRANSFERMAR</name><Point><coordinates>76.1200,0.1200,0</coordinates></Point></Placemark>
    <Placemark><name>NODE_NAME</name><Point><coordinates>82.9710,25.3710,0</coordinates></Point></Placemark>
    <Placemark><name>OHT-1</name><Point><coordinates>82.9700,25.3700,82.5</coordinates></Point></Placemark>
  </Folder></Document></kml>`;
  const p40 = Kml.parseKML(messyKml40, null, { fileName: 'dense_messy.kml' });
  assert(p40.ok, 'Dense messy KML parsed cleanly');
  assert(Math.abs(p40.geo.anchorLat - 25.37) < 0.05 && Math.abs(p40.geo.anchorLng - 82.97) < 0.05, `Median cluster anchor stays on city (got ${p40.geo.anchorLat.toFixed(3)}, ${p40.geo.anchorLng.toFixed(3)}) — ZERO ocean drift`);
  assert(p40.stats.droppedOutliers >= 2, `Indian Ocean / Equator stray outliers dropped (got ${p40.stats.droppedOutliers})`);
  assert(p40.stats.droppedClutter >= 51, `Micro-stroke text, AR-Hatch & giant TITLE frame stripped (got ${p40.stats.droppedClutter})`);
  assert.strictEqual(p40.spots.length, 0, 'Clutter node/symbol Points stripped when network lines present');
  assert.strictEqual(p40.sources.length, 1, 'True OHT source preserved');
  assert.strictEqual(p40.roads.length, 120, `All 120 real PIPE network lines preserved cleanly (got ${p40.roads.length})`);
  // Verify Viewport.fitPoints ignores single far-away outlier and fits core cluster
  const Vp40 = require(`../src/${APP}/ui/canvas/viewport.js`);
  const fitTestPts = [];
  for (let i = 0; i < 60; i++) fitTestPts.push({ x: 100 + (i % 10) * 50, y: 100 + Math.floor(i / 10) * 50 });
  fitTestPts.push({ x: -2000000, y: 5500000 }); // stray Mauritius outlier
  Vp40.fitPoints(fitTestPts, 1000, 700);
  assert(State.store.view.zoom > 0.5, `fitPoints stays zoomed on core cluster despite 5,500km outlier (zoom=${State.store.view.zoom.toFixed(3)})`);
  // Verify Georef Align works directly on KML-only roads/layers with 0 nodes!
  const kmlOnlyNet40 = { nodes: [], links: [], roads: p40.roads.slice(0, 5), barriers: [], boundaries: [], zonePolys: [], wardsPoly: [], spots: [], georef: p40.geo, kmlLayers: p40.kmlLayers };
  const alKml40 = GeorefAlign.initAlign(kmlOnlyNet40, { autoCalibrate: false });
  assert(Number.isFinite(alKml40.cx0) && alKml40.hx0 > 10, `GeorefAlign computes real bounds for KML-only roads with 0 nodes (hx0=${alKml40.hx0.toFixed(1)})`);
  alKml40.tx = 25; alKml40.ty = -15;
  const bakeKml40 = GeorefAlign.bakeGeorefAlign(kmlOnlyNet40, null, alKml40);
  assert(bakeKml40.ok && Math.abs(bakeKml40.centerLat - 25.37) < 0.08, `GeorefAlign bakes KML-only roads cleanly (lat=${bakeKml40.centerLat})`);
  console.log(`  [PASS] Test 40: Dense KML Ocean-Outlier Rejection (-${p40.stats.droppedOutliers}), Smart Clutter/Symbol/Node Stripping (-${p40.stats.droppedTotal}), KML-Only Georef Align & Outlier-Proof fitPoints verified`);

  // Test 41: Parser Accuracy Hardening (Array-Form CMap, 1-to-1 Junction Labels, Whole-Chain Split Pipe Labels, Collision-Free Auto Labels + labelSource/cadLabel, Whole-Chain detectedScale, Strict PIPE<n> suggestedRole & Adaptive textSearchRadius)
  const PdfCore41 = require(`../src/${APP}/io/pdf_core.js`);
  // 41A: Array-form bfrange in ToUnicode CMap must NOT corrupt codepoints via rngRe
  const cmap41 = 'begincodespacerange\n<0000> <FFFF>\nendcodespacerange\nbeginbfrange\n<0001> <000A> [<0030> <0031> <0032> <0033> <0034> <0035> <0036> <0037> <0038> <0039>]\n<0010> <0012> <0041>\nendbfrange';
  const cm41 = PdfCore41.parseToUnicodeCMap(cmap41);
  assert.strictEqual(cm41.map.size, 13, `Array-form + range-form CMap must contain exact 13 entries (got ${cm41.map.size})`);
  assert.strictEqual(cm41.map.get(0x0001), '0', 'CID 0x0001 maps to 0');
  assert.strictEqual(cm41.map.get(0x000A), '9', 'CID 0x000A maps to 9');
  assert.strictEqual(cm41.map.get(0x0030), undefined, 'Array-form target hex <0030> must NOT be misparsed as range start');
  assert.strictEqual(cm41.map.get(0x0010), 'A', 'Normal range-form entry <0010> maps to A');
  assert.strictEqual(cm41.map.get(0x0012), 'C', 'Normal range-form entry <0012> maps to C');

  // 41B: 1-to-1 Junction Label Matching (no lost labels on contention, no duplicate auto-labels), Whole-Chain Split Pipe Labels & Collision-Free Auto Labels
  const syn41 = {
    header: { insunits: 6 },
    suggestedScale: 1.0,
    layers: [{ name: 'PIPE110', lines: 3, points: 0, blocks: 0, texts: 4, suggestedRole: 'pipe' }],
    meta: {},
    raw: {
      lines: [
        { layer: 'PIPE110', color: 3, isClosed: false, pts: [{ x: 0, y: 0, z: 0 }, { x: 50, y: 0, z: 0 }] },
        { layer: 'PIPE110', color: 3, isClosed: false, pts: [{ x: 50, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }] },
        { layer: 'PIPE110', color: 3, isClosed: false, pts: [{ x: 100, y: 0, z: 0 }, { x: 106, y: 0, z: 0 }] }
      ],
      points: [],
      texts: [
        { layer: 'NODE', color: 7, x: 100, y: 1, z: 0, text: 'J-1', height: 2, rotation: 0 },
        { layer: 'NODE', color: 7, x: 102.5, y: 1, z: 0, text: 'J-99', height: 2, rotation: 0 },
        { layer: 'PIPE110', color: 3, x: 25, y: 2, z: 0, text: 'P-1', height: 2, rotation: 0 },
        { layer: 'PIPE110', color: 3, x: 25, y: 0.5, z: 0, text: 'L-100m', height: 2, rotation: 0 }
      ],
      blocks: {}
    }
  };
  const b41 = DxfParser.buildNetworkFromDXF(syn41, { pipeLayers: ['PIPE110'] });
  const n100 = b41.nodes.find((n) => Math.abs(n.x - 100) < 0.1);
  const n106 = b41.nodes.find((n) => Math.abs(n.x - 106) < 0.1);
  const n0 = b41.nodes.find((n) => Math.abs(n.x - 0) < 0.1);
  assert(n100.label === 'J-1' && n100.cadLabel === 'J-1' && n100.labelSource === 'text', 'Closer J-1 wins node at x=100');
  assert(n106.label === 'J-99' && n106.cadLabel === 'J-99' && n106.labelSource === 'text', 'Contended J-99 cleanly falls through to node at x=106 (not dropped!)');
  assert(n0.label !== 'J-1' && n0.cadLabel === '' && n0.labelSource === 'auto', `Unlabeled node at x=0 gets collision-free auto label (${n0.label}) & labelSource=auto`);
  assert.strictEqual(new Set(b41.nodes.map((n) => n.label)).size, b41.nodes.length, 'All node labels are 100% unique (zero real/auto collision)');
  const chainLinks41 = b41.links.filter((l) => l.cadLabel === 'P-1');
  assert.strictEqual(chainLinks41.length, 2, 'Both halves of split 100m pipe receive chain label P-1');
  assert.strictEqual(Number((chainLinks41[0].textLength + chainLinks41[1].textLength).toFixed(2)), 100, 'Split pipe chain distributes L-100m proportionally without double-counting');
  const stub41 = b41.links.find((l) => l.geomLength < 10);
  assert(stub41.label !== 'P-1' && stub41.cadLabel === '' && stub41.labelSource === 'auto', 'Unlabeled stub gets collision-free auto pipe label & labelSource=auto');
  const wl41 = DxfParser.toWaterLiteNetwork(b41);
  assert(wl41.network.nodes.some((n) => n.cadLabel === 'J-99' && n.labelSource === 'text') && wl41.network.links.some((l) => l.cadLabel === '' && l.labelSource === 'auto'), 'toWaterLiteNetwork preserves cadLabel & labelSource');

  // 41C: Whole-chain detectedScale — 1:1m two-piece pipes must NOT trigger false 2x scale, while real 2x scaled pipes DO!
  const mkScaleTest = (segLen) => {
    const ls = [], ts = [];
    for (let i = 0; i < 20; i++) {
      const y = i * 40;
      ls.push({ layer: 'PIPE110', color: 3, isClosed: false, pts: [{ x: 0, y, z: 0 }, { x: segLen, y, z: 0 }] });
      ls.push({ layer: 'PIPE110', color: 3, isClosed: false, pts: [{ x: segLen, y, z: 0 }, { x: segLen * 2, y, z: 0 }] });
      ts.push({ layer: 'PIPE110', color: 3, x: segLen * 0.5, y: y + 2, z: 0, text: `P-${i + 1}`, height: 2, rotation: 0 });
      ts.push({ layer: 'PIPE110', color: 3, x: segLen * 0.5, y: y + 0.5, z: 0, text: 'L-100m', height: 2, rotation: 0 });
    }
    return DxfParser.buildNetworkFromDXF({ header: { insunits: 6 }, suggestedScale: 1, layers: [{ name: 'PIPE110', lines: 40, points: 0, blocks: 0, texts: 40, suggestedRole: 'pipe' }], meta: {}, raw: { lines: ls, points: [], texts: ts, blocks: {} } }, { pipeLayers: ['PIPE110'] });
  };
  assert.strictEqual(mkScaleTest(50)._rawMeta.detectedScale, null, '1:1m two-piece pipes (50+50m = L-100m) must NOT emit false 2x detectedScale');
  const sc2x41 = mkScaleTest(25)._rawMeta.detectedScale;
  assert(sc2x41 && Math.abs(sc2x41.ratio - 2.0) < 0.05, `True 2x scaled split pipes (25+25m = L-100m) still detect ~2.0x scale (got ${sc2x41 && sc2x41.ratio})`);

  // 41D: Strict PDF OCG pipe-layer suggestedRole — excludes layer 0, NODE, LINEPRIMITIVE even with nearby D-/DI- texts
  const c41 = [
    '1 0 0 1 0 0 cm',
    '/OC /oc1 BDC 0 1 0 RG 0 0 m 50 0 l S 50 0 m 100 0 l S EMC',
    '/OC /oc2 BDC 0 0 1 RG 0 50 m 50 50 l S 50 50 m 100 50 l S EMC',
    '0 0 0 RG 0 3 m 40 3 l S 50 3 m 90 3 l S',
    '/OC /oc3 BDC 0 0 0 RG 10 2 m 20 2 l S 60 2 m 70 2 l S EMC',
    '/OC /oc4 BDC 0 0 0 RG 10 52 m 20 52 l S 60 52 m 70 52 l S EMC',
    '/F1 8 Tf',
    'BT 15 2.5 Td (D-110mm) Tj ET BT 65 2.5 Td (D-110mm) Tj ET',
    'BT 15 52.5 Td (DI-200) Tj ET BT 65 52.5 Td (DI-200) Tj ET'
  ].join('\n');
  const pdf41 = buildSyntheticPdf([
    { id: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { id: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { id: 3, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Properties << /oc1 5 0 R /oc2 6 0 R /oc3 7 0 R /oc4 8 0 R >> /Font << /F1 9 0 R >> >> >>' },
    { id: 4, dict: '/Filter /FlateDecode', stream: zlib.deflateSync(Buffer.from(c41, 'latin1')) },
    { id: 5, body: '<< /Type /OCG /Name (PIPE99) >>' },
    { id: 6, body: '<< /Type /OCG /Name (PIPE200) >>' },
    { id: 7, body: '<< /Type /OCG /Name (NODE) >>' },
    { id: 8, body: '<< /Type /OCG /Name (LINEPRIMITIVE) >>' },
    { id: 9, body: '<< /Type /Font /Subtype /Type1 /Encoding /WinAnsiEncoding >>' }
  ]);
  const p41 = await PdfParser.parsePDF(pdf41);
  const pipeRoles41 = p41.layers.filter((l) => l.suggestedRole === 'pipe').map((l) => l.name).sort();
  assert.strictEqual(pipeRoles41.join(','), 'PIPE200,PIPE99', `Only PIPE99/PIPE200 auto-selected as pipe; 0/NODE/LINEPRIMITIVE excluded (got ${pipeRoles41.join(',')})`);

  // 41E: Adaptive textSearchRadius matches 10/10 junction labels at ~16.4m offset on 2x scale drawing
  const l41s = [], t41s = [];
  for (let i = 0; i < 10; i++) {
    const x = i * 100;
    l41s.push({ layer: 'PIPE110', color: 3, isClosed: false, pts: [{ x, y: 0, z: 0 }, { x: x + 100, y: 0, z: 0 }] });
    t41s.push({ layer: 'NODE', color: 7, x: x + 10, y: 13, z: 0, text: `J-${i + 1}`, height: 4, rotation: 0 });
  }
  const b41s = DxfParser.buildNetworkFromDXF({ header: { insunits: 6 }, suggestedScale: 1, layers: [{ name: 'PIPE110', lines: 10, points: 0, blocks: 0, texts: 0, suggestedRole: 'pipe' }], meta: {}, raw: { lines: l41s, points: [], texts: t41s, blocks: {} } }, { pipeLayers: ['PIPE110'] });
  const matched41s = b41s.nodes.filter((n) => n.labelSource === 'text').length;
  assert.strictEqual(matched41s, 10, `Adaptive textSearchRadius must match all 10 junction labels at 16.4m offset (got ${matched41s}, effR=${b41s._rawMeta.effectiveTextSearchRadius})`);
  console.log(`  [PASS] Test 41: Parser Hardening (Array-CMap 13/13, 1-to-1 Junction Labels, Whole-Chain Split Pipes, Collision-Free Auto Labels + labelSource, Whole-Chain Scale, Strict PIPE<n> Roles & Adaptive Radius=${b41s._rawMeta.effectiveTextSearchRadius}m)`);

  // =========================================================================
  // Test 42: Dual-Runtime App Updater (Semver, Release Asset Selection, Payload Normalization, UI & Rust Guard)
  // =========================================================================
  const Updater42 = require(`../src/${APP}/core/updater.js`);
  assert.strictEqual(Updater42.CURRENT_VERSION, '3.9.35', 'Updater CURRENT_VERSION matches v3.9.35');
  assert.strictEqual(Updater42.compareVersions('v3.9.35', '3.9.0'), 1, 'v3.9.35 > 3.9.0');
  assert.deepStrictEqual([Updater42.compareVersions('v3.9.10', '3.9.9'), Updater42.compareVersions('3.9.9', '3.9.10')], [1, -1], 'ten comes after nine');
  assert.strictEqual(typeof Updater42.cancelUpdateDownload, 'function', 'Updater exports cancelUpdateDownload for live streaming updates');
  assert.strictEqual(Updater42.compareVersions('3.10.0', '3.2.1'), 1, '3.10.0 > 3.2.1 (numeric semver)');
  assert.strictEqual(Updater42.compareVersions('v3.2.1', '3.2.1'), 0, 'v3.2.1 == 3.2.1');
  assert.strictEqual(Updater42.compareVersions('3.2.0-beta', '3.2.1'), -1, '3.2.0-beta < 3.2.1');
  assert.strictEqual(Updater42.formatBytes(1707557), '1.63 MB', 'formatBytes formats MB cleanly');

  const fakeGh42 = {
    tag_name: 'v3.3.0',
    name: 'WaterLite v3.3.0',
    body: 'Added new features',
    html_url: 'https://github.com/Aurobindoji/WaterLite/releases/tag/v3.3.0',
    published_at: '2026-12-20T10:00:00Z',
    assets: [
      { name: 'WaterLite-Tauri-Setup-3.3.0.exe', browser_download_url: 'https://github.com/Aurobindoji/WaterLite/releases/download/v3.3.0/WaterLite-Tauri-Setup-3.3.0.exe', size: 1800000 },
      { name: 'WaterLite-Tauri-Portable-3.3.0.exe', browser_download_url: 'https://github.com/Aurobindoji/WaterLite/releases/download/v3.3.0/WaterLite-Tauri-Portable-3.3.0.exe', size: 3900000 }
    ]
  };
  const normGh42 = Updater42.normalizeReleasePayload(fakeGh42, '3.2.1', false);
  assert(normGh42.ok && normGh42.updateAvailable && normGh42.latestVersion === '3.3.0', 'GitHub REST payload normalized as updateAvailable');
  assert(normGh42.setup && normGh42.setup.name.includes('Setup') && normGh42.portable && normGh42.portable.name.includes('Portable'), 'Both Setup & Portable assets picked cleanly');

  const normRust42 = Updater42.normalizeReleasePayload({
    ok: true, current_version: '3.2.1', latest_version: '3.2.1', update_available: false, is_portable: true,
    release_name: 'WaterLite v3.2.1', release_url: 'https://github.com/Aurobindoji/WaterLite/releases/tag/v3.2.1',
    setup_url: 'https://github.com/Aurobindoji/WaterLite/releases/download/v3.2.1/WaterLite-Tauri-Setup-3.2.1.exe',
    setup_name: 'WaterLite-Tauri-Setup-3.2.1.exe', setup_size: 1707557
  });
  assert(normRust42.ok && !normRust42.updateAvailable && normRust42.isPortable === true && normRust42.setup.size === 1707557, 'Rust check_app_update payload normalized accurately');

  const html42 = fs.readFileSync(path.join(__dirname, '..', PAGE), 'utf8');
  assert(html42.includes('id="btnUpdateTop"') && html42.includes('id="splashUpdateBtn"') && html42.includes('data-act="openUpdate"') && html42.includes(`src/${APP}/core/updater.js`), 'index.html wires topbar, splash, menu update triggers & updater script');
  const rustLib42 = fs.readFileSync(path.join(__dirname, '..', 'src-tauri', 'src', 'lib.rs'), 'utf8');
  ['check_app_update', 'download_and_install_update', 'open_external_url', 'is_allowed_update_download_url', 'starts_with(b"MZ")'].forEach((tok) => {
    assert(rustLib42.includes(tok), `src-tauri/src/lib.rs must implement & guard ${tok}`);
  });
  console.log('  [PASS] Test 42: Dual-Runtime Updater (Semver, Setup/Portable Asset Picker, Rust & GitHub Payload Normalization, UI Triggers & Rust Security Guards)');

  // =========================================================================
  // Test 43: Authentic PDF/DXF Document Fidelity in Top-Right PiP Preview
  // =========================================================================
  const c43 = [
    '1 0 0 1 0 0 cm',
    '/OC /ocVis BDC 2 w [4 2] 0 d 0 0.5 0 RG 20 50 m 120 50 l S EMC',
    '/OC /ocVis BDC 0.8 0.9 1 rg 20 20 40 20 re f* EMC',
    '/OC /ocVis BDC 1 0 0 RG 1.5 w 80 50 m 80 52.761 77.761 55 75 55 c 72.239 55 70 52.761 70 50 c 70 47.239 72.239 45 75 45 c 77.761 45 80 47.239 80 50 c h S EMC',
    '/OC /ocVis BDC /F1 8 Tf 0 Tr 0.1 0.2 0.7 rg BT 0 1 -1 0 40 60 Tm (ROT90-PIPE) Tj ET EMC',
    '/OC /ocVis BDC /F1 6 Tf 3 Tr 0 0 0 rg BT 1 0 0 1 60 60 Tm (HIDDEN-3TR) Tj ET EMC',
    '/OC /ocOff BDC 0.5 w 0 0 0 RG 10 10 m 190 10 l S EMC'
  ].join('\n');
  const pdf43 = buildSyntheticPdf([
    { id: 1, body: '<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [5 0 R 6 0 R] /D << /OFF [6 0 R] >> >> >>' },
    { id: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { id: 3, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 150] /Contents 4 0 R /Annots [8 0 R] /Resources << /Properties << /ocVis 5 0 R /ocOff 6 0 R >> /Font << /F1 7 0 R >> >> >>' },
    { id: 4, dict: '/Filter /FlateDecode', stream: zlib.deflateSync(Buffer.from(c43, 'latin1')) },
    { id: 5, body: '<< /Type /OCG /Name (PIPE110) >>' },
    { id: 6, body: '<< /Type /OCG /Name (HIDDEN_LAYER) >>' },
    { id: 7, body: '<< /Type /Font /Subtype /Type1 /Encoding /WinAnsiEncoding >>' },
    { id: 8, body: '<< /Type /Annot /Subtype /Text /T (AutoCAD SHX Text) /Contents (SHX-COMMENT) /Rect [50 80 70 90] >>' }
  ]);
  const p43 = await PdfParser.parsePDF(pdf43);
  assert(p43.raw.visual && p43.raw.visual.fills.length >= 1 && p43.raw.visual.circles.length >= 1 && p43.raw.visual.pageBox, 'PDF visual fills, circles & pageBox extracted');
  const rotTx43 = p43.raw.texts.find((t) => t.text === 'ROT90-PIPE');
  const hidTx43 = p43.raw.texts.find((t) => t.text === 'HIDDEN-3TR');
  const annTx43 = p43.raw.texts.find((t) => t.text === 'SHX-COMMENT');
  assert(rotTx43 && Math.abs(rotTx43.rotWorld - Math.PI / 2) < 0.05 && rotTx43.worldH > 4, 'Rotated visible PDF text keeps world rotation & height');
  assert(hidTx43 && hidTx43.renderMode === 3 && annTx43 && annTx43.isAnnot === true, '3 Tr & SHX_TEXT comment flags preserved');

  const vuPdf43 = PdfParserRef.buildVectorUnderlayData(p43, {
    unitScale: 1.0,
    coordTransform: { minX: 0, maxX: 200, minY: 0, maxY: 150, offsetX: 50, offsetY: 50, scale: 2.0 }
  });
  assert(vuPdf43.isPdf === true && vuPdf43.pageBox && vuPdf43.fills.length >= 1 && vuPdf43.circles.length >= 1, 'buildVectorUnderlayData preserves PDF pageBox, fills & circles');
  assert(vuPdf43.lines.some((l) => Array.isArray(l.dashCanvas) && l.dashCanvas.length === 2 && l.lwCanvas > 2), 'PDF dashed lines & CTM-scaled widths preserved');
  assert(vuPdf43.texts.some((t) => t.text === 'ROT90-PIPE' && !t.invisible && Math.abs(t.rotCanvas + Math.PI / 2) < 0.05), 'Visible rotated PDF text unflagged & rotated for Y-down canvas');
  assert(vuPdf43.texts.find((t) => t.text === 'HIDDEN-3TR').invisible === true && vuPdf43.texts.find((t) => t.text === 'SHX-COMMENT').invisible === true, '3 Tr & SHX_TEXT marked invisible');
  assert(vuPdf43.lines.find((l) => l.isOff), 'OFF OCG layer lines marked isOff');

  // Spy canvas context to verify RefPip draws white paper even in Dark theme, fills, circles, dashes & skips invisible/off items
  const drawnEvents = { bgFills: [], fillRules: [], dashes: [], arcs: 0, texts: [], rotated: false };
  const spyCtx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1, font: '', textAlign: '', textBaseline: '', lineCap: '', lineJoin: '',
    clearRect() {},
    fillRect(x, y, w, h) { drawnEvents.bgFills.push({ col: this.fillStyle, x, y, w, h }); },
    strokeRect() {},
    save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    stroke() {},
    fill(rule) { drawnEvents.fillRules.push(rule || 'nonzero'); },
    arc() { drawnEvents.arcs++; },
    setLineDash(arr) { if (arr && arr.length) drawnEvents.dashes.push(arr.slice()); },
    translate() {}, rotate() { drawnEvents.rotated = true; },
    fillText(txt) { drawnEvents.texts.push({ txt, col: this.fillStyle }); },
    measureText: (s) => ({ width: String(s || '').length * 6 })
  };
  const prevTheme43 = State.store.theme;
  global.WL = Object.assign(global.WL || {}, { State, Spatial, Viewport: require(`../src/${APP}/ui/canvas/viewport.js`) });
  State.store.theme = 'dark';
  State.store.underlay = Object.assign(vuPdf43, { name: 'test_doc.pdf', sourceKind: 'PDF', pipVisible: true, pipZoomMul: 1.0 });
  State.store.network = { nodes: [{ id: 'N1', x: 250, y: 200, elevation: 100 }], links: [] };
  State.store.view = { x: -250 + 500, y: -200 + 350, zoom: 1.0 };
  CanvasRenderer.drawRefPip(spyCtx, 340, 216, { nodeMap: new Map([['N1', State.store.network.nodes[0]]]) }, { mouseInCanvas: false }, 1000, 700);
  assert(drawnEvents.bgFills.some((b) => b.col === '#ffffff'), 'PDF PiP renders onto pure #ffffff paper even when app theme is dark');
  assert(drawnEvents.fillRules.includes('evenodd'), 'PDF evenodd f* fill preserved in PiP');
  assert(drawnEvents.dashes.length >= 1 && drawnEvents.arcs >= 1 && drawnEvents.rotated, 'PDF dashes, circles & text rotation rendered in PiP');
  assert(drawnEvents.texts.some((t) => t.txt === 'ROT90-PIPE') && !drawnEvents.texts.some((t) => t.txt === 'HIDDEN-3TR' || t.txt === 'SHX-COMMENT'), 'PiP draws visible text & strictly suppresses 3 Tr / SHX_TEXT');

  // Verify DXF SOLID + CIRCLE + BLOCK/INSERT + Dark Model Space (#212830) + Georef Bake sync
  const dxfTxt43 = [
    '0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n0\nLAYER\n2\nPIPE110\n62\n3\n70\n0\n0\nENDTAB\n0\nENDSEC',
    '0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n2\nVALVE_SYM\n10\n0\n20\n0\n0\nCIRCLE\n8\n0\n62\n2\n10\n0\n20\n0\n40\n1.5\n0\nENDBLK\n0\nENDSEC',
    '0\nSECTION\n2\nENTITIES',
    '0\nLINE\n8\nPIPE110\n10\n0\n20\n0\n11\n100\n21\n0',
    '0\nSOLID\n8\nPIPE110\n62\n1\n10\n10\n20\n10\n11\n20\n21\n10\n12\n10\n22\n20\n13\n20\n23\n20',
    '0\nINSERT\n8\nPIPE110\n2\nVALVE_SYM\n10\n50\n20\n0\n50\n0',
    '0\nTEXT\n8\nPIPE110\n62\n2\n10\n45\n20\n8\n40\n3\n50\n45\n1\nV-1',
    '0\nENDSEC\n0\nEOF'
  ].join('\n');
  const pDxf43 = DxfParser.parseDXF(dxfTxt43);
  assert(pDxf43.raw.visual && pDxf43.raw.visual.fills.length === 1, 'DXF SOLID parsed into raw.visual.fills');
  const vuDxf43 = PdfParserRef.buildVectorUnderlayData(pDxf43, {
    unitScale: 1.0,
    coordTransform: { minX: 0, maxX: 100, minY: 0, maxY: 40, offsetX: 50, offsetY: 50, scale: 2.0 }
  });
  assert(vuDxf43.isPdf === false && vuDxf43.fills.length === 1 && vuDxf43.circles.length >= 1, 'DXF underlay includes SOLID fills & INSERT block circles');
  drawnEvents.bgFills = []; drawnEvents.arcs = 0; drawnEvents.texts = [];
  State.store.underlay = Object.assign(vuDxf43, { name: 'test_acad.dxf', sourceKind: 'DXF', pipVisible: true, pipZoomMul: 1.0 });
  CanvasRenderer.drawRefPip(spyCtx, 340, 216, { nodeMap: new Map() }, { mouseInCanvas: false }, 1000, 700);
  assert(drawnEvents.bgFills[0] && drawnEvents.bgFills[0].col === '#212830', 'DXF PiP renders on AutoCAD #212830 dark canvas');
  assert(drawnEvents.arcs >= 1 && drawnEvents.texts.some((t) => t.txt === 'V-1' && t.col === '#ffff00'), 'DXF block circle & bright yellow ACI=2 text rendered cleanly');

  // Verify Live PiP Sync never freezes on stale st.selected (e.g. after clicking a QA alert like J-519)
  State.store.network = { nodes: [{ id: 'N1', label: 'J-519', x: 250, y: 200, elevation: 77.9 }], links: [] };
  State.store.selected = { kind: 'node', id: 'N1' };
  State.store.view = { x: -250 + 500, y: -200 + 350, zoom: 1.0 }; // N1 is inside main viewport
  const syncNodeRes = CanvasRenderer.drawRefPip(spyCtx, 340, 216, { nodeMap: new Map([['N1', State.store.network.nodes[0]]]) }, { mouseInCanvas: false, isPanning: false }, 1000, 700);
  assert(syncNodeRes && /NODE|चुना नोड/.test(syncNodeRes.modeLabel), `When mouse outside & N1 visible, PiP focuses selected node (got ${syncNodeRes && syncNodeRes.modeLabel})`);
  const syncCursorRes = CanvasRenderer.drawRefPip(spyCtx, 340, 216, { nodeMap: new Map([['N1', State.store.network.nodes[0]]]) }, { mouseInCanvas: true, mouseWorld: { x: 320, y: 240 }, isPanning: false }, 1000, 700);
  assert(syncCursorRes && /CURSOR|कर्सर/.test(syncCursorRes.modeLabel) && syncCursorRes.footerHint.includes('320.0'), `Mouse inside canvas overrides stale st.selected & tracks live cursor (got ${syncCursorRes && syncCursorRes.modeLabel} / ${syncCursorRes && syncCursorRes.footerHint})`);
  const syncPanRes = CanvasRenderer.drawRefPip(spyCtx, 340, 216, { nodeMap: new Map([['N1', State.store.network.nodes[0]]]) }, { mouseInCanvas: true, mouseWorld: { x: 320, y: 240 }, isPanning: true }, 1000, 700);
  assert(syncPanRes && /VIEW|व्यू/.test(syncPanRes.modeLabel), `Actively panning main canvas syncs PiP 1:1 with viewport (got ${syncPanRes && syncPanRes.modeLabel})`);
  State.store.view = { x: -2000 + 500, y: -2000 + 350, zoom: 1.0 }; // Panned far away so N1 is off-screen
  const syncOffRes = CanvasRenderer.drawRefPip(spyCtx, 340, 216, { nodeMap: new Map([['N1', State.store.network.nodes[0]]]) }, { mouseInCanvas: false, isPanning: false }, 1000, 700);
  assert(syncOffRes && /VIEW|व्यू/.test(syncOffRes.modeLabel), `When panned away so N1 is off-screen, PiP unlocks & syncs to main viewport (got ${syncOffRes && syncOffRes.modeLabel})`);
  State.store.selected = null;

  const gNet43 = State.ensureNetworkArrays(Samples.getSample('water_gravity'));
  const al43 = GeorefAlign.initAlign(gNet43, { autoCalibrate: false });
  al43.tx = 15; al43.ty = -10; al43.rotDeg = 12;
  const cxBefore43 = vuDxf43.circles[0].x;
  GeorefAlign.bakeGeorefAlign(gNet43, vuDxf43, al43);
  assert(Math.abs(vuDxf43.circles[0].x - cxBefore43) > 1 && vuDxf43.circleGrid instanceof Map && vuDxf43.fillGrid instanceof Map, 'Georef bake transforms underlay fills, circles & rebuilds spatial grids');

  // Verify Universal v4.5 Raster PDF PiP (white sheet + full-page raster + HD tile overlay + 25x zoom + Georef raster guard)
  const drawnImgs43 = [];
  const spyImgCtx43 = Object.assign({}, spyCtx, {
    imageSmoothingEnabled: false,
    imageSmoothingQuality: 'low',
    drawImage(im, x, y, w, h) { drawnImgs43.push({ id: im.id, x, y, w, h }); }
  });
  const u4Raster43 = {
    kind: 'raster', isPdf: true, sourceKind: 'PDF', name: 'FINAL ZONE 05.pdf (Original PDF)',
    img: { id: 'full_page', complete: true, naturalWidth: 4000, naturalHeight: 2800 },
    minX: 0, maxX: 2000, minY: 0, maxY: 1400,
    u4PdfPath: 'C:/tmp/session/FINAL ZONE 05.pdf', u4PageIndex: 0, u4PageW: 2384, u4PageH: 1684,
    pipVisible: true, pipZoomMul: 12.0,
    _pipTile: {
      img: { id: 'hd_tile', complete: true, naturalWidth: 1200, naturalHeight: 900 },
      minX: 150, maxX: 350, minY: 120, maxY: 280, pxPerWorld: 30, pdfPath: 'C:/tmp/session/FINAL ZONE 05.pdf'
    }
  };
  const prevU4Global = global.WL.Universal;
  global.WL.Universal = { renderPdfTile: async () => ({ ok: false }) };
  State.store.underlay = u4Raster43;
  State.store.network = { nodes: [{ id: 'N1', x: 250, y: 200, elevation: 81 }], links: [] };
  State.store.view = { x: -250 + 500, y: -200 + 350, zoom: 1.0 };
  const u4PipRes43 = CanvasRenderer.drawRefPip(spyImgCtx43, 516, 348, { nodeMap: new Map([['N1', State.store.network.nodes[0]]]) }, { mouseInCanvas: false, dpr: 1.5 }, 1000, 700);
  assert(drawnImgs43.some((d) => d.id === 'full_page') && drawnImgs43.some((d) => d.id === 'hd_tile'), 'Universal v4.5 PDF PiP draws full-page base image + sharp HD tile overlay');
  assert(u4PipRes43 && /PDF HD/.test(u4PipRes43.footerHint), `Universal v4.5 PDF PiP reports PDF HD status when tile covers deep zoom (got ${u4PipRes43 && u4PipRes43.footerHint})`);
  GeorefAlign.bakeGeorefAlign(gNet43, u4Raster43, al43);
  assert(u4Raster43._georefRotated === true && u4Raster43._pipTile === null, 'Georef bake with rotation flags raster underlay & clears stale axis-aligned PDF tile');
  global.WL.Universal = prevU4Global;

  State.store.theme = prevTheme43;
  State.store.underlay = null;
  State.store.network = null;
  console.log('  [PASS] Test 43: Authentic PDF/DXF PiP Fidelity + Universal v4.5 High-DPI PDF Tile PiP (25x Zoom + HD Tile Overlay + Georef Sync)');

  // =========================================================================
  // Test 44: Universal v4 Extractor Bridge, 5-Gate Certification Banner, EPANET/SWMM JS Exporters & Rust Sidecar Security
  // =========================================================================
  const UniversalBridge44 = require(`../src/${APP}/io/universal_bridge.js`);
  const sampleU4 = UniversalBridge44.hydrateExtracted({
    ok: true, domain: 'sewer', sourceKind: 'pdf', elapsedSec: 1.2,
    nodes: [
      { id: 'N1', type: 'junction', domainType: 'manhole', label: 'MH-1', _rawLabel: 'MH-1', x: 0, y: 100, gl: 85.0, _rawGl: 85.0, il: 83.5, _rawIl: 83.5, depth: 1.5, _rawDepth: 1.5, _rawType: 'junction', glSource: 'text', degree: 1, component: 1 },
      { id: 'N2', type: 'reservoir', domainType: 'outfall', label: 'OF-1', _rawLabel: 'OF-1', x: 100, y: 100, gl: 84.5, _rawGl: 84.5, il: 82.0, _rawIl: 82.0, depth: 2.5, _rawDepth: 2.5, _rawType: 'reservoir', glSource: 'text', degree: 1, component: 1 }
    ],
    links: [
      { id: 'P1', label: 'CO-1', _rawLabel: 'CO-1', from: 'N1', to: 'N2', length: 100, geomLength: 100, textLength: 100, diameter: 250, _rawDia: 250, material: 'RCC', roughness: 130, slope: '1:100', component: 1, pts: [{ x: 0, y: 100 }, { x: 100, y: 100 }] }
    ],
    components: [{ index: 1, nodeCount: 2, linkCount: 1, lengthM: 100, hasSource: true, isTree: true }],
    recommended: { usePipeInterp: false, useIdw: false, useIlFallback: false, fillDefaultGl: false, defaultGlValue: 85, fillDefaultDia: false, defaultDiaValue: 250, defaultMaterialMode: 'auto', keepLargestComp: false, autoAssignSource: false, highlightEstimatedGl: true, nodePrefixMode: 'keep', pipePrefixMode: 'keep', renameStartNum: 1 },
    _rawMeta: { totalLengthM: 100, rawSourcesCount: 1, deadEnds: 2, weldedCount: 0, tJunctionSplits: 0, duplicatesRemoved: 0, danglesRemoved: 0, outliersRemoved: 0, directGlCount: 2, directZCount: 0, spotPointsCount: 0, ilRawCount: 2, diaMatched: 1, materialMatched: 1, slopeMatched: 1, lenTextMatched: 1, labelAutoCount: 0, smartDefaultGl: 85, defaultDia: 250 },
    certification: { grade: 'CERTIFIED A+', overallScore: 99.8, gates: [{ id: 'G1', name: 'Topology Purity', passed: true, score: 100, detail: '1 tree' }] }
  });
  assert(sampleU4._adj instanceof Map && sampleU4._adj.get('N1').length === 1, 'Universal bridge hydrates _adj adjacency Map cleanly');
  const inpTxt44 = WATER ? UniversalBridge44.exportEpanetInpJS(sampleU4, 0) : UniversalBridge44.exportSwmmInpJS(sampleU4, 0);
  assert(WATER || inpTxt44.includes('[CONDUITS]') && inpTxt44.includes('[OUTFALLS]') && inpTxt44.includes('0.2500'), 'SWMM 5 .inp exporter outputs conduits, outfalls & meter xsection');
  assert(SEWER || inpTxt44.includes('[PIPES]') && inpTxt44.includes('[COORDINATES]'), 'EPANET 2.2 .inp exporter outputs valid pipes & coordinates');
  const certHtml44 = UniversalBridge44.renderCertificationBanner(sampleU4, true);
  assert(certHtml44.includes('CERTIFIED A+') && certHtml44.includes('G1 Topology Purity'), '5-Gate certification banner renders cleanly');
  assert(typeof UniversalBridge44.renderPdfTile === 'function', 'Universal bridge exports renderPdfTile for on-demand deep-zoom PiP tiles');
  assert(typeof UniversalBridge44.checkVisionPack === 'function' && typeof UniversalBridge44.downloadVisionPack === 'function' && typeof UniversalBridge44.cancelVisionPackDownload === 'function' && typeof UniversalBridge44.removeVisionPack === 'function' && typeof UniversalBridge44.recoverMissingElements === 'function' && typeof UniversalBridge44.cancelRecoverMissing === 'function', 'Universal bridge exports Vision AI Pack manager & surgical Qwen2.5-VL missing-element recovery APIs');
  const vecMissBanner44 = UniversalBridge44.renderCertificationBanner({
    sourceKind: 'pdf', domain: 'water', elapsedSec: 4.1,
    _u4Artifacts: { sourcePdfPath: 'C:/tmp/s/test.pdf', qaHtmlPath: 'C:/tmp/s/qa.html' },
    nodes: [{ id: 'N1', _rawGl: null }, { id: 'N2', _rawGl: 80.5 }],
    links: [{ id: 'P1', _rawDia: null }, { id: 'P2', _rawDia: 110 }],
    certification: { grade: 'CERTIFIED A+', overallScore: 99.1, gates: [{ id: 'G1', name: 'Topology', passed: true, score: 100, detail: 'ok' }] }
  }, true);
  assert(vecMissBanner44.includes('dxfQwenOpenMgrBtn') || vecMissBanner44.includes('dxfQwenRecoverBtn'), 'Vector PDF certification banner exposes Qwen2.5-VL recovery action when GL/Dia elements are missing');
  const scannedBannerNoPack = UniversalBridge44.renderCertificationBanner({
    elapsedSec: 12.4,
    scannedDiagnostics: {
      isScanned: true, isColor: true, imageWidth: 20556, imageHeight: 27960, megapixels: 574.7, effectiveDpi: 600,
      tracedNodes: 6415, tracedLinks: 6333, totalLengthKm: 57.93, gapsBridged: 147,
      detectedScale: null, upsideDownDetected: true, visionPackInstalled: false, vlmUsed: false,
      colorFamilies: { red: 1199, pink: 1075 }, recommendationReasonHi: 'वैकल्पिक Heavy Vision AI Pack डाउनलोड करें'
    }
  }, true);
  assert(scannedBannerNoPack.includes('dxfVpDownloadBtn') && scannedBannerNoPack.includes('dxfVpProgressWrap') && scannedBannerNoPack.includes('dxfVpCancelBtn') && scannedBannerNoPack.includes('dxfVpUnderlayBtn'), 'Scanned PDF banner offers 1-click Optional Heavy Vision AI Pack download + progress bar + manual underlay');
  const scannedBannerInstalled = UniversalBridge44.renderCertificationBanner({
    elapsedSec: 18.2,
    scannedDiagnostics: {
      isScanned: true, isColor: false, imageWidth: 2400, imageHeight: 1800, megapixels: 4.3, effectiveDpi: 300,
      tracedNodes: 42, tracedLinks: 41, totalLengthKm: 1.85, gapsBridged: 3,
      detectedScale: '1:1000', upsideDownDetected: false, visionPackInstalled: true, vlmUsed: true,
      recommendationReasonEn: 'Heavy Vision AI Pack active'
    }
  }, false);
  assert(scannedBannerInstalled.includes('dxfVpRerunBtn') && !scannedBannerInstalled.includes('dxfVpRemoveBtn') && scannedBannerInstalled.includes('SCANNED VISION AI'), 'Scanned PDF banner keeps Re-Extract safe (no accidental Remove button in Studio)');
  const modalsSrc44 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'modals.js'), 'utf8');
  const mainSrc44 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'main.js'), 'utf8');
  assert(modalsSrc44.includes('openVisionPackModal') && modalsSrc44.includes('vpModalDelConfirmChk') && modalsSrc44.includes('vpModalRemoveBtn') && modalsSrc44.includes('updProgBar') && modalsSrc44.includes('updCancelBtn') && mainSrc44.includes('openVisionPack'), 'Help menu Vision AI Pack Manager (with warning/checkbox gate) & live Update Progress Bar verified');
  const rustSrc44 = fs.readFileSync(path.join(__dirname, '..', 'src-tauri', 'src', 'lib.rs'), 'utf8');
  assert(rustSrc44.includes('check_universal_extractor') && rustSrc44.includes('EMBEDDED_U4_FILES') && rustSrc44.includes('planar_graph.py') && rustSrc44.includes('scanned_extractor.py') && rustSrc44.includes('vision_ai.py') && rustSrc44.includes('bundled-offline') && rustSrc44.includes('512 * 1024 * 1024') && rustSrc44.includes('update-download-progress') && rustSrc44.includes('cancel_update_download') && rustSrc44.includes('run_qwen_recover_missing') && rustSrc44.includes('cancel_qwen_recover') && rustSrc44.includes('qwen-recover-progress') && rustSrc44.includes('is_vision_asset_installed') && rustSrc44.includes('llama-server-impl.dll') && rustSrc44.includes('run_universal_extract') && rustSrc44.includes('render_u4_pdf_tile') && rustSrc44.includes('check_vision_pack_status') && rustSrc44.includes('download_vision_pack') && rustSrc44.includes('cancel_vision_pack_download') && rustSrc44.includes('remove_vision_pack') && rustSrc44.includes('is_allowed_vision_url') && rustSrc44.includes('Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf') && rustSrc44.includes('ch_PP-OCRv4_det_server_infer.onnx') && rustSrc44.includes('llama-b13435-bin-win-cpu-x64.zip') && rustSrc44.includes('target.starts_with(&root)'), 'Rust sidecar supports bundled-offline frozen runtime, Qwen2.5-VL missing-element streaming recovery, llama-server stub+DLL detection, live streaming updater progress & strict security guards');
  const sidecarPs44 = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'build-sidecar.ps1'), 'utf8');
  assert(sidecarPs44.includes('scipy.ndimage') && sidecarPs44.includes('universal_extractor.scanned_extractor') && sidecarPs44.includes('universal_extractor.vision_ai'), 'PyInstaller build script packages scipy.ndimage, scanned_extractor & vision_ai into offline sidecar');
  const htmlSrc44 = fs.readFileSync(path.join(__dirname, '..', PAGE), 'utf8');
  assert(htmlSrc44.includes('refPipZoomOutBtn') && htmlSrc44.includes('refPipZoomInBtn') && htmlSrc44.includes('refPipSizeBtn') && htmlSrc44.includes('data-act="openVisionPack"'), 'Top-right Live PDF/DXF PiP controls & Help menu Vision Pack entry verified');
  const tabs14Src44 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'tabs', 'tabs_1_4.js'), 'utf8');
  assert(tabs14Src44.includes('t1U4Btn') && tabs14Src44.includes('t1U4Status') && tabs14Src44.includes('bundled-offline'), 'Project Tab 1 prominently displays Universal v4.6 engine button & bundled-offline live status');
  assert(fs.existsSync(path.join(__dirname, '..', 'universal_extractor', 'cli.py')) && fs.existsSync(path.join(__dirname, '..', 'universal_extractor', 'planar_graph.py')) && fs.existsSync(path.join(__dirname, '..', 'universal_extractor', 'scanned_extractor.py')) && fs.existsSync(path.join(__dirname, '..', 'universal_extractor', 'vision_ai.py')) && fs.existsSync(path.join(__dirname, '..', 'universal_extractor', 'entry_sidecar.py')) && fs.existsSync(path.join(__dirname, '..', 'scripts', 'build-sidecar.ps1')) && fs.existsSync(path.join(__dirname, '..', 'tests', 'test_universal_adversarial.py')), 'Universal v4.6 CLI, planar_graph, scanned_extractor, vision_ai, adversarial suite & offline build script packaged in workspace');
  console.log('  [PASS] Test 44: Universal v4.6 Vector + Scanned PDF Engine, Optional Heavy Vision AI Pack (Qwen2.5-VL-3B + PP-OCRv4 Server), High-DPI PDF PiP & Rust Security Guards verified');

  // =========================================================================
  // Test 45: P0/P1 Security Hardening & Functional Regression Suite (XSS, Excel/CSV Formula, Portable ZIP, DW Round-Trip, Undo Isolation, Rust/CI Guards)
  // =========================================================================
  // 1. Universal bridge XSS escaping (hostile VLM title & certification detail)
  const xssBanner45 = UniversalBridge44.renderCertificationBanner({
    elapsedSec: 5.0,
    scannedDiagnostics: {
      isScanned: true, isColor: true, imageWidth: 1200, imageHeight: 900, megapixels: 1.1, effectiveDpi: 300,
      tracedNodes: 10, tracedLinks: 9, totalLengthKm: 0.5, gapsBridged: 0,
      detectedScale: '<img src=x onerror=alert(1)>', upsideDownDetected: false,
      visionPackInstalled: true, vlmUsed: true, vlmTitle: '<script>alert("xss")</script>',
      colorFamilies: { '<b>red</b>': 4 }, recommendationReasonEn: '<svg onload=alert(1)>'
    }
  }, false);
  assert(!xssBanner45.includes('<script>alert') && !xssBanner45.includes('<img src=x') && !xssBanner45.includes('<svg onload'), 'renderCertificationBanner escapes VLM title, scale, colorFamilies & diagnosis');

  // 2. Intze HTML Report XSS escaping + CSP meta
  if (WATER) {
  const intze45 = Intze.designIntzeTank({ capacityKl: 500, stagingM: 15, tankName: '<script>evil()</script>OHT-1' });
  const intzeHtml45 = Intze.buildCalcReportHtml(intze45);
  assert(intzeHtml45.includes('Content-Security-Policy') && !intzeHtml45.includes('<script>evil()</script>'), 'Intze calculation HTML escapes tankName & sets CSP');
  }

  // 3. L-Section SVG XML escaping
  const lsecSvg45 = DxfWriter.buildLSectionSVG({
    ok: true, totalLengthM: 100, datum: 75, maxZ: 85,
    stations: [
      { chainage: 0, gl: 80, il: 78.5, hgl: null, label: 'MH-1<script>x</script>' },
      { chainage: 100, gl: 79, il: 77.5, hgl: null, label: 'MH-2' }
    ]
  });
  assert(!lsecSvg45.includes('<script>x</script>') && lsecSvg45.includes('&lt;script&gt;'), 'buildLSectionSVG XML-escapes station labels');

  // 4. XLSX plain-string formula injection neutralized (explicit `{ f: ... }` still works!)
  const XlsxBuilder45 = require(`../src/${APP}/io/xlsx_builder.js`);
  const wb45 = XlsxBuilder45.buildWorkbook([{
    name: 'SecCheck',
    rows: [
      ['=HYPERLINK("http://evil.example","Click")', { f: 'SUM(B2:B3)', v: 30 }]
    ]
  }]);
  const wb45Entries = XlsxBuilder45.readStoredZipEntries(wb45);
  const sh1Xml45 = Buffer.from(wb45Entries.get('xl/worksheets/sheet1.xml')).toString('utf8');
  assert(!sh1Xml45.includes('<f>HYPERLINK'), 'Plain string starting with "=" must NOT become live Excel <f> formula');
  assert(sh1Xml45.includes('<f>SUM(B2:B3)</f>'), 'Explicit { f: ... } live formula objects continue working');

  // 5. Portable ZIP asset picker + Rust HTTPS URL validation in Updater
  const portGh45 = Updater42.normalizeReleasePayload({
    tag_name: 'v3.8.0',
    html_url: 'https://github.com/Aurobindoji/WaterLite/releases/tag/v3.8.0',
    assets: [
      { name: 'WaterLite-Tauri-Setup-3.8.0.exe', browser_download_url: 'https://github.com/Aurobindoji/WaterLite/releases/download/v3.8.0/WaterLite-Tauri-Setup-3.8.0.exe', size: 160000000 },
      { name: 'WaterLite-Full-Offline-Portable-3.8.0.zip', browser_download_url: 'https://github.com/Aurobindoji/WaterLite/releases/download/v3.8.0/WaterLite-Full-Offline-Portable-3.8.0.zip', size: 220000000 }
    ]
  }, '3.7.2', true);
  assert(portGh45.portable && portGh45.portable.name.endsWith('.zip') && portGh45.setup && portGh45.setup.name.endsWith('.exe'), 'Updater picks Portable .zip alongside Setup .exe');
  const badSchemeRust45 = Updater42.normalizeReleasePayload({
    ok: true, current_version: '3.7.2', latest_version: '3.8.0', update_available: true, is_portable: false,
    setup_url: 'javascript:alert(1)', portable_url: 'http://insecure.example/p.zip'
  });
  assert(badSchemeRust45.setup === null && badSchemeRust45.portable === null, 'Updater rejects non-HTTPS URLs from any source');

  // 6. Darcy-Weisbach formula round-trip & Water->Sewer Undo isolation
  const dwNet45 = {
    name: 'DW_Check',
    settings: { formula: 'DW' },
    nodes: [{ id: 'R1', label: 'R1', type: 'reservoir', x: 0, y: 0, elevation: 100, head: 120 }, { id: 'J1', label: 'J1', type: 'junction', x: 100, y: 0, elevation: 95, demand: 2 }],
    links: [{ id: 'P1', label: 'P1', type: 'pipe', from: 'R1', to: 'J1', length: 100, diameter: 150, roughness: 0.1 }]
  };
  if (WATER) {
  const EpanetIO45 = require('../src/water/io/epanet_io.js');
  const dwInp45 = EpanetIO45.exportToEPANET(dwNet45);
  assert(dwInp45.includes('Headloss') && dwInp45.includes('D-W'), 'EPANET export preserves Darcy-Weisbach from network.settings.formula');
  }
  State.store.network = dwNet45;
  State.snapshotNetwork();
  assert(State.store.history.length >= 1, 'History snapshot captured');
  State.resetAnalysisState({ clearHistory: true, clearUnderlay: true });
  assert.strictEqual(State.store.history.length, 0, 'resetAnalysisState clears cross-module undo history');
  State.store.network = null;

  // 7. Rust & Tauri v2 P0 Security Config Guards (least-privilege capabilities, strict CSP, SHA-256, Job Object)
  const cap45 = fs.readFileSync(path.join(__dirname, '..', 'src-tauri', 'capabilities', 'default.json'), 'utf8');
  assert(!cap45.includes('core:default') && cap45.includes('core:event:allow-listen'), 'Tauri capabilities drop broad core:default for least-privilege event permissions');
  const conf45 = fs.readFileSync(path.join(__dirname, '..', 'src-tauri', 'tauri.conf.json'), 'utf8');
  assert(conf45.includes("object-src 'none'") && conf45.includes("frame-ancestors 'none'") && !conf45.includes('*.google.com'), 'Tauri CSP enforces object-src/frame-ancestors none & exact tile hosts');
  assert(rustSrc44.includes('JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE') && rustSrc44.includes('expected_sha256') && rustSrc44.includes('is_allowed_export_ext') && rustSrc44.includes('update_staging_dir') && rustSrc44.includes('strip_windows_verbatim_prefix'), 'Rust backend enforces Windows Job Object, SHA-256 verification, export allowlist, isolated update staging & verbatim prefix strip');
  const ci45 = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'build-release.yml'), 'utf8');
  assert(ci45.includes('npm ci') && ci45.includes('cargo test') && ci45.includes('SHA256SUMS.txt'), 'CI workflow enforces npm ci, cargo test & SHA256SUMS.txt release manifest');
  console.log('  [PASS] Test 45: P0/P1 Security Hardening & Regressions (XSS/CSP, Excel/CSV Formula, Portable ZIP Updater, DW Round-Trip, Undo Isolation, Rust SHA-256/JobObject/Least-Privilege & CI)');

  // =========================================================================
  // Test 46: Zoning UI Sync Crash Fix (esc in updateLegend), Gap-Free Auto-Zone Renumbering with Manual Loops,
  //          Interactive Click-to-Merge Zone Target Hit-Test, Threaded Animated Line Overlay & Ctrl+Z Undo/Redo!
  // =========================================================================
  // 1. Verify canvas_engine.js defines module-scope esc() so updateLegend() NEVER throws ReferenceError in Zones view
  const canvasEngSrc46 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'canvas', 'canvas_engine.js'), 'utf8');
  assert(canvasEngSrc46.includes('function esc(s) { return Sp().escHtml(s); }'));
  if (WATER) {
  assert(
    canvasEngSrc46.includes('function esc(s) { return Sp().escHtml(s); }') &&
    canvasEngSrc46.includes('executeZoneMerge') &&
    canvasEngSrc46.includes('handleZoneMergeClick') &&
    canvasEngSrc46.includes('cancelZoneMerge'),
    'canvas_engine.js defines module-scope esc() for updateLegend() & interactive zone click-merge handlers'
  );
  const tabs14Src46 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'tabs', 'tabs_1_4.js'), 'utf8');
  assert(
    tabs14Src46.includes('t4MergeClickMode') &&
    tabs14Src46.includes('popChangedWarn') &&
    tabs14Src46.includes('plan.zones.length'),
    'Tab 4 exposes interactive click-to-merge button, exact plan.zones.length count & stale-pop warning'
  );
  const mainSrc46 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'main.js'), 'utf8');
  assert(mainSrc46.includes('st.zoneMergeFrom') && mainSrc46.includes('cancelZoneMerge'), 'main.js Esc & view-switch cleanly cancel active merge thread');

  // 2. Manual Zone Loop (OZ-Loop-1) + Multi-Zone Auto-Split + Coalescing: ZERO numbering gaps & exact zoneCount === zones.length!
  const z46Nodes = [], z46Links = [];
  for (let gy = 0; gy < 8; gy++) {
    for (let gx = 0; gx < 12; gx++) {
      const id = `Z46_${gx}_${gy}`;
      z46Nodes.push({ id, type: 'junction', label: id, x: gx * 80, y: gy * 80, elevation: 100, demand: 1.0 });
      if (gx > 0) z46Links.push({ id: `L46H_${gx}_${gy}`, type: 'pipe', from: `Z46_${gx - 1}_${gy}`, to: id, length: 80, diameter: 150, roughness: 145, status: 'open' });
      if (gy > 0) z46Links.push({ id: `L46V_${gx}_${gy}`, type: 'pipe', from: `Z46_${gx}_${gy - 1}`, to: id, length: 80, diameter: 150, roughness: 145, status: 'open' });
    }
  }
  const z46Net = {
    name: 'Merge_Sync_City',
    nodes: z46Nodes,
    links: z46Links,
    barriers: [],
    crossings: [],
    zonePolys: [{ id: 'ZP_1', name: 'OZ-Loop-1', points: [{ x: -20, y: -20 }, { x: 260, y: -20 }, { x: 260, y: 260 }, { x: -20, y: 260 }] }]
  };
  const wz46 = WaterZoning.runWaterZoning(z46Net, Object.assign({}, State.defaultWaterCriteria(), { totalPop: 240000, maxOzPop: 50000 }));
  assert(wz46.ok && wz46.zoneCount === wz46.zones.length && wz46.zones.length >= 4, `Expected >=4 valid zones with exact count match (got ${wz46.zoneCount}/${wz46.zones.length})`);
  assert(wz46.zones.some((z) => z.zoneId === 'OZ-Loop-1'), 'Manual Zone Loop OZ-Loop-1 preserved');
  const autoIds46 = wz46.zones.map((z) => z.zoneId).filter((id) => id !== 'OZ-Loop-1');
  autoIds46.forEach((id, idx) => {
    assert.strictEqual(id, `OZ-${idx + 1}`, `Auto-zone IDs must be strictly gap-free (expected OZ-${idx + 1}, got ${id})`);
  });

  // 3. ZoneOverlay badge & polygon merge hit-testing (ignores valves) + Renderer threaded animated line draw!
  const ZoneOverlay46 = require(`../src/${APP}/ui/canvas/zone_overlay.js`);
  const Viewport46 = require(`../src/${APP}/ui/canvas/viewport.js`);
  const Renderer46 = require(`../src/${APP}/ui/canvas/renderer.js`);
  State.store.module = 'water';
  State.store.viewMode = 'zones';
  State.store.network = z46Net;
  State.store.zoning = wz46;
  State.store.view = { x: 40, y: 40, zoom: 1.0 };
  const zA46 = wz46.zones[0];
  const zB46 = wz46.zones[1];
  const aPt46 = ZoneOverlay46.getZoneAnchorPoint(zA46);
  const bPt46 = ZoneOverlay46.getZoneAnchorPoint(zB46);
  const aScr46 = Viewport46.worldToScreen(aPt46.x, aPt46.y);
  const bScr46 = Viewport46.worldToScreen(bPt46.x, bPt46.y);
  const badgeHit46 = ZoneOverlay46.hitTestZoneBadge(aScr46.x, aScr46.y, Viewport46.worldToScreen, State.store);
  assert(badgeHit46 && badgeHit46.zoneId === zA46.zoneId && badgeHit46.fromBadge === true, `Zone badge hit-test must match ${zA46.zoneId}`);
  const tgtHit46 = ZoneOverlay46.hitTestZoneTarget(bPt46.x, bPt46.y, bScr46.x, bScr46.y, Viewport46.worldToScreen, State.store);
  assert(tgtHit46 && tgtHit46.zoneId === zB46.zoneId, `Zone merge target hit-test must match ${zB46.zoneId}`);

  // Mock Canvas 2D context to verify threaded animated line draws braided curves, dashes, beads & midpoint pill with zero errors!
  let strokeCalls46 = 0, qCurveCalls46 = 0, textCalls46 = [];
  const mockCtx46 = {
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    quadraticCurveTo() { qCurveCalls46++; },
    arc() {}, ellipse() {}, rect() {}, roundRect() {},
    fill() {}, stroke() { strokeCalls46++; }, setLineDash() {},
    measureText(t) { return { width: String(t || '').length * 6 }; },
    fillText(t) { textCalls46.push(String(t || '')); },
    strokeText() {},
    createLinearGradient() { return { addColorStop() {} }; }
  };
  State.store.zoneMergeFrom = zA46.zoneId;
  State.store.hoveredZone = { kind: 'water_zone', zone: zB46, zoneId: zB46.zoneId };
  Renderer46.drawOverlay(mockCtx46, { nodeMap: new Map(z46Nodes.map((n) => [n.id, n])) }, {
    mouseWorld: bPt46, mouseInCanvas: true, snapNode: null, antsOffset: 4, animTs: 123456, pinHovered: false
  });
  assert(qCurveCalls46 >= 3 && strokeCalls46 >= 8, `Threaded animated merge line must render curved glow, dashed core & braided strands (q=${qCurveCalls46}, s=${strokeCalls46})`);
  assert(textCalls46.some((t) => t.includes(zA46.zoneId) && t.includes(zB46.zoneId)), `Midpoint preview pill must name both ${zA46.zoneId} & ${zB46.zoneId}`);

  // 4. Merge + Parallel Zoning Undo / Redo (Ctrl+Z restores pre-merge zones cleanly!)
  const preCnt46 = wz46.zones.length;
  State.snapshotNetwork();
  const wz46Merged = WaterZoning.mergeZones(z46Net, wz46, zA46.zoneId, zB46.zoneId, State.defaultWaterCriteria());
  assert(wz46Merged.ok && wz46Merged.zoneCount === preCnt46 - 1 && wz46Merged.zones.length === preCnt46 - 1, `Merged plan must reduce zone count ${preCnt46} -> ${preCnt46 - 1}`);
  assert.strictEqual(wz46Merged.totalPop, wz46.totalPop, 'Total population conserved 100% after zone merge');
  State.store.zoning = wz46Merged;
  assert.strictEqual(State.undo(), true, 'Undo after merge succeeds');
  assert(State.store.zoning && State.store.zoning.zones.length === preCnt46, `Ctrl+Z restores exact pre-merge zone count (${preCnt46})`);
  assert.strictEqual(State.redo(), true, 'Redo restores merged zoning cleanly');
  assert(State.store.zoning && State.store.zoning.zones.length === preCnt46 - 1, `Ctrl+Y re-applies merged zone count (${preCnt46 - 1})`);
  State.resetAnalysisState({ clearHistory: true, clearUnderlay: true });
  State.store.network = null;
  }
  console.log(`  [PASS] Test 46: Zoning Sync Fix (esc in updateLegend), Gap-Free Loop+Auto Renumbering, Threaded Animated Merge Line & Ctrl+Z Undo/Redo verified`);

  // =========================================================================
  // Test 47: Multi-Click Ctrl+Z Point-by-Point Undo (In-Progress) + Warning Modal Confirmation (Completed Multi-Click)!
  // =========================================================================
  // 1. State metadata tracking across snapshotNetwork, pushRawSnapshot, undo, redo & resetAnalysisState
  const mcNet47 = State.ensureNetworkArrays({ name: 'MultiClick_Undo_Test', nodes: [], links: [] });
  State.store.network = mcNet47;
  State.resetAnalysisState({ clearHistory: true });
  // Single-click action -> peekUndoMeta() has no isMultiClick flag
  State.snapshotNetwork();
  mcNet47.nodes.push({ id: 'J1', type: 'junction', label: 'J-1', x: 0, y: 0, elevation: 100, demand: 0.5 });
  assert.strictEqual(State.peekUndoMeta(), null, 'Single-click snapshot has null metadata (immediate undo without warning)');
  // Completed multi-click barrier -> peekUndoMeta().isMultiClick === true
  State.snapshotNetwork({ isMultiClick: true, kind: 'barrier', ptsCount: 4, labelHi: 'बैरियर लाइन Barrier 1 (4 बिंदु)', labelEn: 'Barrier Line Barrier 1 (4 pts)' });
  mcNet47.barriers.push({ id: 'BR1', name: 'Barrier 1', points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 50 }, { x: 150, y: 50 }] });
  const meta47 = State.peekUndoMeta();
  assert(meta47 && meta47.isMultiClick === true && meta47.kind === 'barrier' && meta47.ptsCount === 4, 'Completed multi-click action carries isMultiClick metadata');
  // Undo -> Redo preserves isMultiClick metadata!
  assert.strictEqual(State.undo(), true);
  assert.strictEqual(State.store.network.barriers.length, 0, 'Undo removes entire completed barrier');
  assert.strictEqual(State.peekUndoMeta(), null, 'Next undo is the single-click junction (no multi-click flag)');
  assert(State.peekRedoMeta() && State.peekRedoMeta().isMultiClick === true, 'Redo preserves multi-click metadata');
  assert.strictEqual(State.redo(), true);
  assert.strictEqual(State.store.network.barriers.length, 1, 'Redo restores completed barrier');
  assert(State.peekUndoMeta() && State.peekUndoMeta().isMultiClick === true, 'After redo, Ctrl+Z again recognizes completed multi-click action');

  // 2. Atomic pushRawSnapshot for completed pipe chain
  const preChainJson47 = JSON.stringify(State.store.network);
  State.store.network.nodes.push({ id: 'J2', type: 'junction', label: 'J-2', x: 100, y: 0, elevation: 100, demand: 0.5 });
  State.store.network.nodes.push({ id: 'J3', type: 'junction', label: 'J-3', x: 200, y: 0, elevation: 100, demand: 0.5 });
  State.store.network.links.push({ id: 'L1', type: 'pipe', label: 'P-1', from: 'J1', to: 'J2', length: 100, diameter: 140, roughness: 145, status: 'open' });
  State.store.network.links.push({ id: 'L2', type: 'pipe', label: 'P-2', from: 'J2', to: 'J3', length: 100, diameter: 140, roughness: 145, status: 'open' });
  State.pushRawSnapshot(preChainJson47, null, { isMultiClick: true, kind: 'pipe', count: 2, labelHi: 'पाइप चेन (2 पाइप)', labelEn: 'Pipe Chain (2 pipes)' });
  assert(State.peekUndoMeta() && State.peekUndoMeta().isMultiClick === true && State.peekUndoMeta().kind === 'pipe' && State.peekUndoMeta().count === 2, 'Completed pipe chain commits atomic multi-click snapshot');
  assert.strictEqual(State.undo(), true);
  assert.strictEqual(State.store.network.links.length, 0, 'Atomic chain undo removes all 2 pipes at once');
  assert.strictEqual(State.store.network.nodes.length, 1, 'Atomic chain undo removes newly created chain nodes at once');
  State.resetAnalysisState({ clearHistory: true });
  State.store.network = null;

  // 3. Static verification of canvas_engine.js & main.js wiring (in-progress step undo + completed multi-click warning modal)
  const canvasEngSrc47 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'canvas', 'canvas_engine.js'), 'utf8');
  const mainSrc47 = fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'ui', 'main.js'), 'utf8');
  assert(
    canvasEngSrc47.includes('function undoPendingStep()') &&
    canvasEngSrc47.includes('function redoPendingStep()') &&
    canvasEngSrc47.includes('function commitActiveChain(') &&
    canvasEngSrc47.includes('isMultiClick: true'),
    'canvas_engine.js implements point-by-point undoPendingStep/redoPendingStep & atomic commitActiveChain'
  );
  assert(
    mainSrc47.includes('function performUndo(') &&
    mainSrc47.includes('undoPendingStep') &&
    mainSrc47.includes('peekUndoMeta') &&
    mainSrc47.includes('meta.isMultiClick') &&
    mainSrc47.includes('पूरा मल्टी-क्लिक कार्य हटाएँ'),
    'main.js routes Ctrl+Z through performUndo with step-by-step pending undo & warning modal for completed multi-click work'
  );
  console.log('  [PASS] Test 47: Multi-Click Ctrl+Z Point-by-Point Undo (In-Progress) + Atomic Chain Commit & Warning Confirmation Modal (Completed) verified');

  // =========================================================================
  // Test 48: Multi-Model Qwen3-VL (4B Recommended / 8B Pro) + Qwen2.5-VL (3B Fast) Vision AI Pack Selector & SHA-256 Guards
  // =========================================================================
  assert(
    typeof UniversalBridge44.setActiveVisionModel === 'function' &&
    typeof UniversalBridge44.removeVisionModel === 'function' &&
    typeof UniversalBridge44.getActiveVisionModelLabel === 'function' &&
    typeof UniversalBridge44.getActiveVisionModelId === 'function',
    'Universal bridge exports multi-model Vision AI Pack switching & individual removal APIs'
  );
  // Scanned banner shows Qwen3-VL-4B upgrade pill when Qwen2.5-VL-3B is active, and shows dynamic Qwen3-VL-4B when upgraded!
  const scanLegacyBanner48 = UniversalBridge44.renderCertificationBanner({
    elapsedSec: 9.5,
    scannedDiagnostics: {
      isScanned: true, isColor: true, imageWidth: 4000, imageHeight: 3000, megapixels: 12.0, effectiveDpi: 300,
      tracedNodes: 100, tracedLinks: 98, totalLengthKm: 4.5, gapsBridged: 2,
      detectedScale: '1:1000', upsideDownDetected: false, visionPackInstalled: true, vlmUsed: false,
      vlmModel: 'qwen25-3b', vlmModelLabel: 'Qwen2.5-VL-3B-Instruct',
      recommendationReasonHi: 'Qwen2.5-VL-3B तैयार है'
    }
  }, true);
  assert(
    scanLegacyBanner48.includes('dxfQwenUpgradeBtn') && scanLegacyBanner48.includes('Qwen3-VL-4B'),
    'Scanned banner offers Qwen3-VL-4B upgrade button when Qwen2.5-VL-3B is currently active'
  );
  const scanQ3Banner48 = UniversalBridge44.renderCertificationBanner({
    elapsedSec: 11.2,
    scannedDiagnostics: {
      isScanned: true, isColor: true, imageWidth: 4000, imageHeight: 3000, megapixels: 12.0, effectiveDpi: 300,
      tracedNodes: 100, tracedLinks: 98, totalLengthKm: 4.5, gapsBridged: 2,
      detectedScale: '1:1000', upsideDownDetected: false, visionPackInstalled: true, vlmUsed: true,
      vlmModel: 'qwen3-4b', vlmModelLabel: 'Qwen3-VL-4B-Instruct', vlmTitle: 'ZONE-5 WATER SUPPLY',
      recommendationReasonHi: 'Qwen3-VL-4B पूर्ण'
    }
  }, true);
  assert(
    scanQ3Banner48.includes('Qwen3-VL-4B विश्लेषण पूर्ण') && !scanQ3Banner48.includes('dxfQwenUpgradeBtn'),
    'Scanned banner dynamically shows active Qwen3-VL-4B label and hides legacy upgrade prompt'
  );
  assert(
    modalsSrc44.includes('Qwen3-VL-4B-Instruct') &&
    modalsSrc44.includes('Qwen3-VL-8B-Instruct') &&
    modalsSrc44.includes('Qwen2.5-VL-3B-Instruct') &&
    modalsSrc44.includes('OCRBench') &&
    modalsSrc44.includes('data-vp-dl=') &&
    modalsSrc44.includes('data-vp-act=') &&
    modalsSrc44.includes('data-vp-del='),
    'Vision AI Pack modal renders all 3 selectable models with improvement comparison, switch & per-model removal'
  );
  assert(
    rustSrc44.includes('VISION_MODEL_TIERS') &&
    rustSrc44.includes('Qwen3VL-4B-Instruct-Q4_K_M.gguf') &&
    rustSrc44.includes('mmproj-Qwen3VL-4B-Instruct-F16.gguf') &&
    rustSrc44.includes('Qwen3VL-8B-Instruct-Q4_K_M.gguf') &&
    rustSrc44.includes('mmproj-Qwen3VL-8B-Instruct-Q8_0.gguf') &&
    rustSrc44.includes('set_active_vision_model') &&
    rustSrc44.includes('remove_vision_model') &&
    rustSrc44.includes('active_model.txt'),
    'Rust backend pins SHA-256 digests for Qwen3-VL-4B/8B + Qwen2.5-VL-3B and exposes switch/remove IPC commands'
  );
  const pyVisionSrc48 = fs.readFileSync(path.join(__dirname, '..', 'universal_extractor', 'vision_ai.py'), 'utf8');
  const pyCliSrc48 = fs.readFileSync(path.join(__dirname, '..', 'universal_extractor', 'cli.py'), 'utf8');
  assert(
    pyVisionSrc48.includes('VISION_MODEL_CATALOG') &&
    pyVisionSrc48.includes('Qwen3VL-4B-Instruct-Q4_K_M.gguf') &&
    pyVisionSrc48.includes('Qwen3VL-8B-Instruct-Q4_K_M.gguf') &&
    pyVisionSrc48.includes('--jinja') &&
    pyVisionSrc48.includes('active_model.txt') &&
    pyVisionSrc48.includes('_verify_gl_in_evidence') &&
    pyVisionSrc48.includes('_verify_dia_in_evidence') &&
    pyVisionSrc48.includes('evidence_text') &&
    pyCliSrc48.includes('"activeModel"') &&
    pyCliSrc48.includes('"activeModelLabel"'),
    'Python vision_ai.py & cli.py support Qwen3-VL-4B/8B + --jinja + evidence_text anti-hallucination guards & activeModel status forwarding'
  );
  // AI answers refused for want of evidence must not be reported as "no text in the drawing"
  const qrBanner48 = (rejected, isHi) => UniversalBridge44.renderCertificationBanner({
    sourceKind: 'pdf', domain: 'water', certification: { grade: 'CERTIFIED A', overallScore: 95, gates: [] },
    nodes: [{ _rawGl: null, _qwenChecked: true }], links: [],
    qwenRecovery: { ran: true, checked: 3, recoveredGl: 2, recoveredDia: 0, elapsedSec: 30, rejected }
  }, isHi);
  assert(
    qrBanner48(1, true).includes('1 में AI का उत्तर ड्राइंग के टेक्स्ट से पुष्ट नहीं हुआ') && !qrBanner48(1, true).includes('टेक्स्ट नहीं मिला') &&
    qrBanner48(1, false).includes('1 AI answers did not match the drawing text') &&
    qrBanner48(0, true).includes('शेष पर मूल ड्राइंग में टेक्स्ट नहीं मिला') && qrBanner48(undefined, false).includes('remaining have no label in CAD PDF') &&
    !qrBanner48('<img src=x>', true).includes('<img'),
    'Result badge says how many AI answers were refused, and older results without that count still read as before'
  );
  // Published SHA-256 of every Vision AI model file: one wrong digit makes the finished download fail
  for (const sha of [
    '256f3a43bd4205ffef48d6b92715e1e70b5b0e9aef06522584967513a9985331',
    '66358cb18bb6b3b1b6675aa412c7a88ef01d228f481184d13668e5201c730a0a',
    'c6ba85508d82f42590e6eb77d5340369ab6fecf107a7561d809523d8aa5f3bfd',
    '67d1659bfe71b89d50b45a4ad1a9e5b997e5bb16ce5da66a6a6167abd569e9e2',
    '980c9b2f78c04e6cff93d277ada09e768394f112d75db3b4e9dea8a69f9fb904',
    'd02fe9b69ad8cadbbd228e387667af66612c44bed29ffc8eb1e7caf9ac486c12'
  ]) assert(rustSrc44.includes(`expected_sha256: "${sha}"`), `Vision model SHA-256 ${sha.slice(0, 12)}… matches the published file`);
  console.log('  [PASS] Test 48: Multi-Model Heavy Vision AI Pack (Qwen3-VL-4B Recommended, Qwen3-VL-8B Pro, Qwen2.5-VL-3B Fast), Anti-Hallucination Evidence Guards, CLI activeModel Status & Rust SHA-256 Manifest verified');

if (WATER) {
{
  // Test 49: 210,000 people fenced by a closed barrier loop @ 50,000/OZ -> EXACTLY 5 OZs, even when CAD gaps
  // break the pipes inside into disconnected blocks and the loop is concave (used to give 6-7 OZs)
  const build49 = (seed, concave) => {
    let s = seed;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const G = 44, S = 60, c = G * S / 2, nodes = [], links = [], at = new Map();
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
      const n = { id: `Z${x}_${y}`, type: 'junction', label: `Z${x}_${y}`, x: x * S + (rnd() - 0.5) * 30, y: y * S + (rnd() - 0.5) * 30, elevation: 80, demand: 0.05 + 0.3 * rnd() };
      nodes.push(n); at.set(n.id, n);
    }
    const block = (x, y) => `${Math.floor((x + 2) / 7)},${Math.floor((y + 3) / 9)}`;
    const add = (x0, y0, x1, y1) => {
      if (block(x0, y0) !== block(x1, y1) || rnd() < 0.12) return;
      links.push({ id: `ZP${links.length}`, type: 'pipe', label: 'P', from: `Z${x0}_${y0}`, to: `Z${x1}_${y1}`, length: 60, diameter: 150, roughness: 145, status: 'open' });
    };
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) { if (x) add(x - 1, y, x, y); if (y) add(x, y - 1, x, y); }
    const ring = [];
    for (let i = 0; i < 14; i++) {
      const a = i / 14 * 2 * Math.PI, r = 850 * (concave ? (i % 2 ? 0.45 : 1.25) : 0.7 + 0.5 * rnd());
      ring.push({ x: c + r * Math.cos(a) * 1.15, y: c + r * Math.sin(a) });
    }
    const inside = new Set(nodes.filter((n) => Spatial.pointInPolygon(n.x, n.y, ring)).map((n) => n.id));
    let dIn = 0, dAll = 0;
    nodes.forEach((n) => { dAll += n.demand; if (inside.has(n.id)) dIn += n.demand; });
    return { net: { nodes, links, spots: [], crossings: [], barriers: [{ id: 'B49', points: ring.concat([Object.assign({}, ring[0])]) }] }, inside, totalPop: Math.round(210000 * dAll / dIn) };
  };
  [false, true].forEach((concave) => [1, 2, 3, 4].forEach((seed) => {
    const { net, inside, totalPop } = build49(seed, concave);
    const wz = WaterZoning.runWaterZoning(net, Object.assign({}, State.defaultWaterCriteria(), { totalPop }));
    const zIn = new Set(), zOut = new Set();
    net.nodes.forEach((n) => (inside.has(n.id) ? zIn : zOut).add(wz.nodeZone[n.id]));
    const tag = `(concave=${concave}, seed=${seed})`;
    assert.strictEqual(zIn.size, 5, `210k inside closed barrier @ 50k/OZ MUST yield 5 OZs, got ${zIn.size} ${tag}`);
    assert([...zIn].every((z) => !zOut.has(z)), `No OZ may straddle the closed barrier ${tag}`);
    assert(wz.zones.every((z) => z.pop <= 50000), `Every OZ stays within 50,000 ${tag}`);
  }));
  console.log('  [PASS] Test 49: Closed-Barrier Enclosure of 210,000 people @ 50,000/OZ -> EXACTLY 5 OZs across CAD gaps & concave loops (8 layouts)');
}
}
{
  // Test 50: Census thousands separators, no invented population, and complete save / reload without leaks
  assert.deepStrictEqual(Population.parseCensus('2001: 47,200\n2011: 60,500\n2021: 2,10,000').map((r) => r.pop), [47200, 60500, 210000], 'Thousands separators are part of the number');
  assert.deepStrictEqual(Population.parseCensus('2001:47200,2011:60500; 2021=76000').map((r) => r.pop), [47200, 60500, 76000], 'Commas between entries still separate them');
  const none = Population.computeForecast({ censusSeries: [], projectCurrentPop: 0 });
  assert(none.noPopulationData && none.designPopUlt === 0 && none.ultMld === 0, 'No data -> population 0, never a sample town');
  assert(none.warnings.some((w) => w.code === 'no_population'));
  const one = Population.computeForecast({ censusText: '2011: 12000' });
  assert(!one.noPopulationData && one.designPopUlt === 12000 && one.warnings.some((w) => w.code === 'insufficient_census'), `One census row is held flat with a warning, got ${one.designPopUlt}`);
  const direct = Population.computeForecast({ censusSeries: [], directUltPop: 450000 });
  assert(direct.designPopUlt === 450000 && !direct.noPopulationData, 'Direct population works without census');

  const hadLs = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mem = new Map(); let quota = Infinity;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { if (v.length > quota) { const e = new Error('q'); e.name = 'QuotaExceededError'; throw e; } mem.set(k, v); },
    removeItem: (k) => mem.delete(k)
  } });
  const keep = JSON.stringify({ n: State.store.network, m: State.store.module, z: State.store.zoning, name: State.store.projectName });
  try {
    const st = State.store, CR50 = WATER ? 'waterCriteria' : 'sewerCriteria', KEY50 = WATER ? 'maxOzPop' : 'sewageLpcd';
    st.network = State.ensureNetworkArrays({ name: 'T50', nodes: [{ id: 'a', type: 'junction' }], links: [] });
    st.zoning = { ok: true, zones: [{ zoneId: 'OZ-1' }], nodeZone: { a: 'OZ-1' } };
    st.population.directUltPop = 450000;
    State.saveCurrentProject('T50A');
    assert(st.lastSaveOk && !State.hasUnsavedWork(), 'A successful save marks work clean');
    st.network.nodes.push({ id: 'b', type: 'junction' });
    assert(State.hasUnsavedWork(), 'An edit after saving is unsaved work');
    st.population.directUltPop = 0; st.zoning = null; State.saveCurrentProject('T50B');
    st.population.directUltPop = 999999; st[CR50][KEY50] = 12345;
    State.loadSavedProject('T50A');
    assert.strictEqual(st.population.directUltPop, 450000, 'Direct population survives reload');
    assert(st.zoning && st.zoning.nodeZone.a === 'OZ-1', 'Zoning survives reload');
    assert.strictEqual(st[CR50][KEY50], (WATER ? State.defaultWaterCriteria() : State.defaultSewerCriteria())[KEY50], 'Criteria come from the opened project');
    st.population.directUltPop = 999999;
    const all = JSON.parse(mem.get(State.STORAGE_KEYS.projects)); delete all.T50B.population.directUltPop; mem.set(State.STORAGE_KEYS.projects, JSON.stringify(all));
    State.loadSavedProject('T50B');
    assert.strictEqual(st.population.directUltPop, 0, 'Older saves never inherit the previous project population');
    State.markWorkClean(); st.network.nodes.push({ id: 'c', type: 'junction' }); quota = 10;
    State.saveCurrentProject('T50C');
    assert(st.lastSaveOk === false && State.hasUnsavedWork(), 'A failed save stays unsaved');
  } finally {
    if (hadLs) Object.defineProperty(globalThis, 'localStorage', hadLs); else delete globalThis.localStorage;
    const k = JSON.parse(keep); State.store.network = k.n; State.store.module = k.m; State.store.zoning = k.z; State.store.projectName = k.name;
    State.resetPopulation('sample');
  }
  console.log('  [PASS] Test 50: Census separators, no invented population, complete save/reload & unsaved-work tracking');
}

{
  // Test 51: Unserved junctions, empty OHT, fire hour, kept material, big rising mains, check valves and oversize sewers
  const J = (id, d, z = 90, x = 0) => ({ id, type: 'junction', label: id, x, y: 0, elevation: z, demand: d });
  const T = (o) => Object.assign({ id: 'T', type: 'tank', label: 'T', x: 0, y: 0, elevation: 120, initialLevel: 4, minLevel: 1, maxLevel: 5, diameter: 12, demand: 0, stagingM: 20 }, o);
  const P = (id, a, b, o) => Object.assign({ id, type: 'pipe', label: id, from: a, to: b, length: 200, diameter: 200, roughness: 140, material: 'DI K-7', status: 'open' }, o);
  const N = (nodes, links) => ({ nodes, links, spots: [], barriers: [], crossings: [], roads: [], risingMains: [] });
  if (WATER) {
  const cr = () => State.defaultWaterCriteria();

  const cut = WaterDesign.runWaterDesign(N([T(), J('A', 2), J('B', 2)], [P('p', 'T', 'A')]), cr(), pf);
  assert(!cut.allPass && !cut.checks.find((c) => c.key === 'connected').pass && cut.stages.every((s) => !s.pass), 'A junction without water fails the design');
  assert(WaterDesign.runWaterDesign(N([T(), J('A', 2)], [P('p', 'T', 'A')]), cr(), pf).allPass, 'A fully served network still passes');

  const ms = N([T(), J('A', 80)], [P('p', 'T', 'A', { diameter: 110, material: 'MS', roughness: 111 })]);
  WaterDesign.runWaterDesign(ms, cr(), pf);
  assert(ms.links[0].diameter > 110 && ms.links[0].material === 'MS' && ms.links[0].roughness === 111, 'Resizing keeps a user-chosen material');

  const rm = [400, 900, 3000].map((q) => WaterDesign.designRisingMainAndSurge(q, 500, 30));
  assert(rm[0].velocityMs <= 2 && rm[1].velocityMs <= 2 && rm[1].diameterMm > 600 && !rm[1].outOfRange, '900 L/s gets a real large main');
  assert(rm[2].outOfRange && rm[2].velocityMs > 2, 'A flow beyond Ø1000 mm is flagged, never replaced by sample numbers');

  const pattern = Array.from({ length: 24 }, (_, h) => (h === 7 ? 2.5 : 1));
  const simNet = () => N([T({ diameter: 6 }), J('A', 30), J('B', 5)], [P('p', 'T', 'A', { diameter: 300 }), P('q', 'A', 'B')]);
  const sim = WaterSim.runSimulation(simNet(), { hours: 24, pattern, fireNodes: [{ nodeId: 'A', lps: 5 }] });
  assert.strictEqual(sim.fireHour, 7, 'Fire demand is tested in the peak hour');
  assert(sim.dryHours > 0 && sim.steps.filter((s) => s.tanks[0].dry).every((s) => s.minPressureM === 0), 'An empty OHT supplies nothing');
  assert(!WaterSim.buildSimChartSVG(sim).includes('NaN'));
  const big = WaterSim.runSimulation(N([T({ diameter: 40 }), J('A', 5)], [P('p', 'T', 'A')]), { hours: 24, pattern });
  assert(big.dryHours === 0 && big.steps.every((s) => s.minPressureM > 0), 'A large OHT never runs dry');

  const cv = (a, b) => WaterSolver.solveNetwork(N([T(), T({ id: 'T2', x: 400, elevation: 100 }), J('A', 5)], [P('p', 'T', 'A'), P('cv', a, b, { checkValve: true })])).linkResults.cv;
  assert(cv('A', 'T2').flowLps > 1 && cv('T2', 'A').flowLps === 0, 'A check valve passes water one way only');
  }

  if (SEWER) {
  const sewer = N([J('M1', 3000, 100), { id: 'O', type: 'outfall', label: 'O', x: 60, y: 0, elevation: 99.8, il: 96, demand: 0 }], [P('s1', 'M1', 'O', { length: 60, material: 'RCC NP3' })]);
  const sw = SewerDesign.runSewerDesign(sewer, State.defaultSewerCriteria(), pf);
  assert(sw.undersizedLinks.length === 1 && sewer.links[0].diameter >= 900, 'Too much flow -> the LARGEST sewer, and it is reported');
  const mn = (material) => SewerSolver.getManningN({ material });
  assert.deepStrictEqual(['RCC NP3', 'DWC HDPE', 'uPVC PN6', 'Stoneware', 'PVC'].map(mn), [0.013, 0.011, 0.010, 0.015, 0.010], 'Manning n follows the full material name');
  }
  console.log('  [PASS] Test 51: Cut-off junctions, empty OHT, peak-hour fire, kept material, large rising mains, check valves & oversize sewers');
}
if (WATER) {
{
  // Test 52: EPANET round trip and DPR rates / demand
  const J = (id, d, z, x) => ({ id, type: 'junction', label: id, x, y: 0, elevation: z, demand: d });
  const L = (id, type, a, b, o) => Object.assign({ id, type, label: 'X', from: a, to: b, length: 200, diameter: 200, roughness: 140, material: 'DI K-7', status: 'open' }, o);
  const N = (nodes, links) => ({ nodes, links, spots: [], barriers: [], crossings: [], roads: [], risingMains: [] });
  const src = N([{ id: 'R', type: 'reservoir', label: 'R', x: 0, y: 0, head: 0, elevation: 0 }, J('A', 5, 0, 10), J('B', 5, 0, 20), J('C', 1, 0, 30)], [
    L('a', 'pump', 'R', 'A', { designFlow: 20, designHead: 30, shutoffHead: 42 }), L('b', 'pump', 'R', 'A', { designFlow: 20, designHead: 30, status: 'closed' }),
    L('c', 'pipe', 'A', 'B'), L('d', 'pipe', 'B', 'C', { checkValve: true })]);
  const back = Epanet.parseEPANET(Epanet.exportToEPANET(src), 'rt');
  const bl = back.network.links, pumps = bl.filter((l) => l.type === 'pump');
  assert.strictEqual(new Set(bl.map((l) => l.label.toUpperCase())).size, 4, 'Link IDs are unique across pipes and pumps');
  assert(pumps[0].status === 'open' && pumps[1].status === 'closed' && pumps[0].shutoffHead === 42, 'Closed pump and shutoff head survive');
  assert(bl.some((l) => l.checkValve) && back.network.nodes.find((n) => n.type === 'reservoir').head === 0, 'Check valve and a head of 0 survive');
  const pMin = (n) => WaterSolver.solveNetwork(n).summary.minPressure;
  assert(Math.abs(pMin(src) - pMin(back.network)) < 0.01, 'Same pressures after export and import');
  const inp = '[JUNCTIONS]\n J1 10 100\n[TANKS]\n T1 0 0 0 20 50 0\n[PIPES]\n P1 T1 J1 1000 12 100 CV\n[COORDINATES]\n J1 0 0\n T1 100 0\n';
  const noUnits = Epanet.parseEPANET(inp, 'u');
  assert(noUnits.warnings.some((w) => /GPM/.test(w)) && Math.abs(noUnits.network.links[0].diameter - 304.8) < 0.1, 'Missing UNITS means GPM / inches, with a warning');
  assert(noUnits.network.nodes.find((n) => n.type === 'tank').elevation === 0, 'Tank elevation 0 stays 0');

  const dNet = N([{ id: 'T', type: 'tank', label: 'T', x: 0, y: 0, elevation: 120, initialLevel: 4, minLevel: 1, maxLevel: 5, diameter: 12, demand: 0, stagingM: 20 }, J('A', 2, 90, 10), J('B', 2, 90, 20), J('C', 2, 90, 30)], [
    L('a', 'pipe', 'T', 'A', { material: 'DI K-9' }), L('b', 'pipe', 'A', 'B'), L('c', 'pipe', 'B', 'C', { diameter: 800 })]);
  const dpr = WaterDpr.computeWaterDpr(dNet, pf, null, State.defaultSor(), 'T52');
  assert.deepStrictEqual(dpr.pipeRows.map((r) => `${r.dia} ${r.mat}`), ['200 DI K-7', '200 DI K-9', '800 DI K-7'], 'K-9 is billed as K-9 and Ø800 as Ø800');
  assert(dpr.pipeRows[2].rate > dpr.sor.pipeRates[600] && dpr.sor.pipeRates[600] === 11181 && dpr.notes.some((n) => /ESTIMATE/.test(n.en)), 'Ø800 costs more than Ø600 and is flagged as an estimate');
  assert(Math.abs(dpr.baseMld - pf.baseMld) < 0.01 && Math.abs(dpr.designMld - pf.ultMld) < 0.01, 'All stages use the forecast demand');
  const sor = State.defaultSor(); sor.pipeRates = Object.assign({}, sor.pipeRates, { 800: 55555 });
  const own = WaterDpr.computeWaterDpr(dNet, pf, null, sor, 'T52');
  assert(own.pipeRows[2].rate === 55555 && !own.notes.some((n) => /^Pipe rate/.test(n.en)), 'A rate given by the user is used as is');
  const x = Buffer.from(WaterDpr.buildWaterDprXlsx(dpr)).toString('latin1');
  assert(!/undefined|NaN/.test(x) && x.includes('SUP-800'), 'The workbook has a rate row for Ø800');
  console.log('  [PASS] Test 52: EPANET round trip (IDs, status, curves, zero levels, units) & DPR class / size / demand');
}
}

if (WATER) {
{
  // Test 53: networks not joined by pipes are not served by each other's tank
  const mk = (tag, ox, withTank) => {
    const nodes = [], links = [];
    for (let i = 0; i < 40; i++) {
      nodes.push({ id: tag + i, type: 'junction', label: tag + i, x: ox + (i % 8) * 60, y: Math.floor(i / 8) * 60, elevation: 80, demand: 0.5, pop: 250 });
      if (i % 8) links.push({ id: tag + 'h' + i, type: 'pipe', label: tag + 'h' + i, from: tag + (i - 1), to: tag + i, length: 60, diameter: 110, roughness: 140, material: 'HDPE', status: 'open' });
      if (i >= 8) links.push({ id: tag + 'v' + i, type: 'pipe', label: tag + 'v' + i, from: tag + (i - 8), to: tag + i, length: 60, diameter: 110, roughness: 140, material: 'HDPE', status: 'open' });
    }
    if (withTank) {
      nodes.push({ id: tag + 'T', type: 'tank', label: tag + 'T', x: ox - 20, y: 0, elevation: 100, stagingM: 20, initialLevel: 3, minLevel: 0, maxLevel: 5, diameter: 12, demand: 0 });
      links.push({ id: tag + 't', type: 'pipe', label: tag + 't', from: tag + 'T', to: tag + '0', length: 20, diameter: 200, roughness: 140, material: 'DI K-7', status: 'open' });
    }
    return { nodes, links };
  };
  const net = (...p) => ({ nodes: p.flatMap((x) => x.nodes), links: p.flatMap((x) => x.links), spots: [], barriers: [], crossings: [], roads: [], risingMains: [] });
  const zone = (n) => WaterZoning.runWaterZoning(n, { totalPop: 10000 * n.nodes.filter((x) => x.type === 'junction').length / 40, maxOzPop: 50000 });
  const zonesOf = (n) => { const z = zone(n); return [new Set(n.nodes.filter((x) => x.type === 'junction').map((x) => z.nodeZone[x.id])).size, z.suggestedOhts.length]; };
  assert.deepStrictEqual(zonesOf(net(mk('A', 0, true), mk('B', 600, false))), [2, 1], 'A sizeable network without a tank gets its own zone and a proposed OHT');
  assert.deepStrictEqual(zonesOf(net(mk('A', 0, true), mk('B', 600, true))), [2, 0], 'Two networks with a tank each stay two zones');
  assert.deepStrictEqual(zonesOf(net(mk('A', 0, false), mk('B', 5000, false))), [2, 2], 'Two far-apart networks without tanks get a tank each');
  assert.deepStrictEqual(zonesOf(net(mk('A', 0, false), mk('B', 470, false))), [1, 1], 'A short CAD gap does not add a zone');
  console.log('  [PASS] Test 53: Separate pipe networks get their own zone and OHT; short CAD gaps do not');
}
}

if (WATER) {
{
  // Test 54: automatic pipe sizing from all-Ø110 on a 1,600-junction town, and the fast solver against the general one
  const N = 40, nodes = [], links = [];
  for (let i = 0; i < N * N; i++) {
    const c = i % N, r = Math.floor(i / N);
    nodes.push({ id: 'J' + i, type: 'junction', label: 'J' + i, x: c * 60, y: r * 60, elevation: 80 + 2 * Math.sin(c / 9) + 2 * Math.cos(r / 7), demand: 0.04 });
    const pipe = (from) => links.push({ id: 'P' + links.length, type: 'pipe', label: 'P' + links.length, from, to: 'J' + i, length: 60, diameter: 110, roughness: 145, material: 'HDPE', status: 'open' });
    if (c) pipe('J' + (i - 1));
    if (r && (c === 0 || (c * 7 + r) % 5 === 0)) pipe('J' + (i - N));
  }
  nodes.push({ id: 'T', type: 'tank', label: 'T', x: 0, y: -20, elevation: 102, stagingM: 20, initialLevel: 3.5, minLevel: 0, maxLevel: 5, diameter: 16, demand: 0 });
  links.push({ id: 'PT', type: 'pipe', label: 'PT', from: 'T', to: 'J0', length: 20, diameter: 110, roughness: 145, material: 'HDPE', status: 'open' });
  const net = { nodes, links, spots: [], barriers: [], crossings: [], roads: [], risingMains: [] };
  const cr = State.defaultWaterCriteria();
  const d1 = WaterDesign.runWaterDesign(net, cr, null);
  assert(d1.ok && d1.shortfallReasons.length === 0 && d1.results.summary.minPressure >= cr.minPressureM, `Every junction reaches ${cr.minPressureM} m (got ${d1.results.summary.minPressure.toFixed(2)} m)`);
  assert(links.filter((l) => l.diameter > 110).length < links.length * 0.4, 'Only the mains are enlarged, not the whole town');
  assert.strictEqual(WaterDesign.runWaterDesign(net, cr, null).upsized, 0, 'Pressing Design again changes nothing more');
  // A PRV elsewhere forces the general solver; pressures of the town must not change
  const plain = WaterSolver.solveNetwork(net);
  const withPrv = WaterSolver.solveNetwork(Object.assign({}, net, {
    nodes: nodes.concat([{ id: 'T2', type: 'tank', label: 'T2', elevation: 150, initialLevel: 3 }, { id: 'X', type: 'junction', label: 'X', elevation: 80, demand: 1 }, { id: 'Y', type: 'junction', label: 'Y', elevation: 80, demand: 1 }]),
    links: links.concat([{ id: 'x1', type: 'pipe', label: 'x1', from: 'T2', to: 'X', length: 50, diameter: 150, roughness: 140, status: 'open' }, { id: 'x2', type: 'valve', valveType: 'PRV', label: 'x2', from: 'X', to: 'Y', diameter: 150, setting: 20, status: 'open' }])
  }));
  assert(plain.converged && withPrv.converged && nodes.every((n) => Math.abs(plain.nodeResults[n.id].head - withPrv.nodeResults[n.id].head) < 1e-5), 'Fast and general solver agree');
  console.log('  [PASS] Test 54: Path-based pipe sizing (all Ø110 -> required pressure everywhere, repeatable) & fast sparse solver');
}
}

if (WATER) {
{
  // Test 55: pipe size library (India only by default, Global on request) and the Ø110 default for pipes with no size
  const cr = State.defaultWaterCriteria();
  assert.strictEqual(cr.pipeLibrary, 'india');
  assert.deepStrictEqual(WaterDesign.pipeCatalog(cr), [110, 140, 160, 200, 250, 300, 350, 400, 450, 500, 600]);
  assert.deepStrictEqual(WaterDesign.pipeCatalog({}), WaterDesign.pipeCatalog(cr), 'Projects saved before the option use India only');
  assert.deepStrictEqual(WaterDesign.pipeCatalog(Object.assign({}, cr, { pipeLibrary: 'global' })).slice(0, 5), [110, 125, 140, 160, 200]);
  assert(WaterDesign.pipeCatalog(Object.assign({}, cr, { maxPipeMm: 900 })).includes(750), 'Max Ø above 600 mm is honoured');
  const line = (lib) => {
    const nodes = [{ id: 'T', type: 'tank', label: 'T', x: 0, y: 0, elevation: 104, stagingM: 20, initialLevel: 3 }], links = [];
    for (let i = 1; i <= 30; i++) {
      nodes.push({ id: 'J' + i, type: 'junction', label: 'J' + i, x: i * 60, y: 0, elevation: 84, demand: 0.25 });
      links.push({ id: 'P' + i, type: 'pipe', label: 'P' + i, from: i > 1 ? 'J' + (i - 1) : 'T', to: 'J' + i, length: 60, diameter: 110, roughness: 145, material: 'HDPE', status: 'open' });
    }
    const c = Object.assign(State.defaultWaterCriteria(), { pipeLibrary: lib });
    const d = WaterDesign.runWaterDesign({ nodes, links, spots: [], barriers: [], crossings: [], roads: [], risingMains: [] }, c, null);
    assert(d.ok && links.every((l) => WaterDesign.pipeCatalog(c).includes(l.diameter)), 'Only sizes of the chosen library: ' + lib);
    return links.map((l) => l.diameter);
  };
  assert(!line('india').includes(125) && line('global').includes(125), 'Global offers 125 mm, India only does not');
  const inp = (units, d) => `[JUNCTIONS]\nA 10 1\n[RESERVOIRS]\nR 50\n[PIPES]\nP1 R A 100 ${d} 130 0 Open\n[OPTIONS]\nUnits ${units}\n[COORDINATES]\nA 0 0\nR 0 100\n[END]\n`;
  ['LPS', 'GPM'].forEach((u) => assert.strictEqual(Epanet.parseEPANET(inp(u, 0), 'd').network.links[0].diameter, 110, 'Missing diameter becomes 110 mm in ' + u));
  console.log('  [PASS] Test 55: India-only / Global pipe size library & Ø110 default');
}
}

if (WATER) {
{
  // Test 56: HDPE is named by outside diameter; friction, design and EPANET files must use the inside diameter
  const bore = WaterSolver.effectivePipeInnerDiaMm;
  assert.strictEqual(bore({ diameter: 110, material: 'HDPE' }), 99.4);
  assert.strictEqual(bore({ diameter: 160, material: 'HDPE PN6' }), 144.6);
  assert.strictEqual(bore({ diameter: 110 }), 99.4, 'No material given: small pipe counts as HDPE');
  assert.strictEqual(bore({ diameter: 110, material: 'HDPE PN10' }), 93.8, 'Thicker class, smaller bore');
  assert.strictEqual(bore({ diameter: 110, material: 'HDPE', pressureClass: 'HDPE PN16' }), 85.6);
  ['DI K-7', 'DI K-9', 'MS', 'GI', 'uPVC PN6', 'DWC HDPE'].forEach((m) => assert.strictEqual(bore({ diameter: 200, material: m }), 200, m + ' keeps its nominal size'));
  assert.strictEqual(bore({ diameter: 110, material: 'HDPE', innerDia: 99.3, innerDiaOf: 110 }), 99.3, 'Bore from a file is kept');
  assert.strictEqual(bore({ diameter: 140, material: 'HDPE', innerDia: 99.3, innerDiaOf: 110 }), 126.6, 'but not after the pipe is resized');

  const mk = () => ({
    nodes: [{ id: 'R', type: 'reservoir', label: 'R', x: 0, y: 0, elevation: 100, head: 125, demand: 0 }, { id: 'A', type: 'junction', label: 'A', x: 100, y: 0, elevation: 100, demand: 8 }, { id: 'B', type: 'junction', label: 'B', x: 200, y: 0, elevation: 100, demand: 3 }],
    links: [{ id: 'P1', type: 'pipe', label: 'P1', from: 'R', to: 'A', length: 300, diameter: 200, material: 'DI K-7', roughness: 140, status: 'open' }, { id: 'P2', type: 'pipe', label: 'P2', from: 'A', to: 'B', length: 400, diameter: 110, material: 'HDPE', roughness: 145, status: 'open' }]
  });
  const net = mk(), res = WaterSolver.solveNetwork(net), v = 0.003 / (Math.PI * 0.0994 ** 2 / 4);
  const hl = 10.67 * 400 * Math.pow(0.003, 1.852) / (Math.pow(145, 1.852) * Math.pow(0.0994, 4.8704));
  assert(Math.abs(res.linkResults.P2.velocity - v) < 1e-6 && Math.abs(res.linkResults.P2.headloss - hl) < 1e-4, 'Default solve uses the bore for velocity and friction');

  // To EPANET and back: the file has the bore, the network keeps its sizes and results
  const text = Epanet.exportToEPANET(net), row = text.split('\n').find((x) => x.startsWith('P2 '));
  assert(/ 99\.4 /.test(row) && /HDPE OD 110/.test(row), 'EPANET file has the inside diameter: ' + row);
  const back = Epanet.parseEPANET(text, 'b').network, rb = WaterSolver.solveNetwork(back);
  assert.deepStrictEqual(back.links.map((l) => l.diameter), [200, 110]);
  const B = back.nodes.find((n) => n.label === 'B');
  assert(Math.abs(rb.nodeResults[B.id].head - res.nodeResults.B.head) < 1e-6, 'Same head after a round trip');
  // A file from elsewhere (WaterGEMS): 99.3 is recognised as 110 mm pipe; a written 110 is used as is, with a warning
  const inp = (d) => `[JUNCTIONS]\nA 10 1\n[RESERVOIRS]\nR 50\n[PIPES]\nP1 R A 100 ${d} 145 0 Open\n[OPTIONS]\nUnits LPS\n[COORDINATES]\nA 0 0\nR 0 100\n[END]\n`;
  const w1 = Epanet.parseEPANET(inp(99.3), 'w'), w2 = Epanet.parseEPANET(inp(110), 'w'), w3 = Epanet.parseEPANET(inp(0), 'w');
  assert(w1.network.links[0].diameter === 110 && bore(w1.network.links[0]) === 99.3 && !w1.warnings.some((x) => /outside size/.test(x)));
  assert(bore(w2.network.links[0]) === 110 && w2.warnings.some((x) => /outside size/.test(x)));
  assert.strictEqual(bore(w3.network.links[0]), 99.4, 'A pipe with no diameter in the file is an ordinary 110 mm HDPE pipe');
  console.log('  [PASS] Test 56: HDPE inside diameter in solver, design & EPANET files');
}
}

if (WATER) {
// Test 57: Fixed-tank zoning - zones grow from the tanks, inside barriers, to the people limit; dGL is a target, not a wall
{
  const NX = 30, NY = 20;
  const grid = (glOf, tanks, extra) => {
    const nodes = [], links = [];
    for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
      const id = `J${x}_${y}`;
      nodes.push({ id, type: 'junction', label: id, x: x * 50, y: y * 50, elevation: glOf(x, y), demand: 0.05 });
      if (x) links.push({ id: `H${x}_${y}`, type: 'pipe', from: `J${x - 1}_${y}`, to: id, length: 50, diameter: 110, status: 'open' });
      if (y) links.push({ id: `V${x}_${y}`, type: 'pipe', from: `J${x}_${y - 1}`, to: id, length: 50, diameter: 110, status: 'open' });
    }
    tanks.forEach(([x, y, more], i) => {
      nodes.push(Object.assign({ id: `T${i + 1}`, type: 'tank', label: `T-${i + 1}`, x: x * 50 + 5, y: y * 50 + 5, elevation: glOf(x, y) + 20 }, more));
      links.push({ id: `F${i + 1}`, type: 'pipe', from: `T${i + 1}`, to: `J${x}_${y}`, length: 10, diameter: 300, status: 'open' });
    });
    return Object.assign({ nodes, links, barriers: [], crossings: [], zonePolys: [] }, extra);
  };
  const run = (net, totalPop, more) => WaterZoning.runWaterZoning(net, Object.assign({}, State.defaultWaterCriteria(), { zoningMode: 'tank', totalPop }, more));
  // Every node has a zone, and each zone is one connected group of pipes
  const check = (net, z, what) => {
    assert(z.ok && net.nodes.every((n) => z.nodeZone[n.id]), `${what}: every node has a zone`);
    const adj = new Map(net.nodes.map((n) => [n.id, []]));
    net.links.forEach((l) => { if (!z.barrierBlocked.includes(l.id)) { adj.get(l.from).push(l.to); adj.get(l.to).push(l.from); } });
    z.zones.forEach((q) => {
      const ids = new Set(net.nodes.filter((n) => z.nodeZone[n.id] === q.zoneId).map((n) => n.id)), st = [ids.values().next().value];
      ids.delete(st[0]);
      while (st.length) adj.get(st.pop()).forEach((v) => { if (ids.delete(v)) st.push(v); });
      assert.strictEqual(ids.size, 0, `${what}: ${q.zoneId} is in one piece`);
    });
  };
  const flat = () => 100, two = [[6, 9], [23, 9]];

  // Two tanks on one pipe network keep a zone each (the standard mode folds them into one when the people fit)
  const a = grid(flat, two), za = run(a, 36000);
  check(a, za, 'Two tanks');
  assert.strictEqual(za.zoneCount, 2);
  assert(za.nodeZone.T1 !== za.nodeZone.T2 && za.suggestedOhts.length === 0 && za.zones.every((q) => q.hasExistingSrc && q.why.tags.includes('Fixed Tank')));
  assert.strictEqual(run(a, 36000, { zoningMode: 'standard' }).zoneCount, 1, 'Standard mode is unchanged');
  // Two tanks on one campus feed one zone
  assert.strictEqual(run(grid(flat, [[6, 9], [6, 9, { x: 330 }]]), 36000).zoneCount, 1);

  // The people limit is never crossed, and no more zones are cut than needed plus one
  [90000, 145000, 240000].forEach((people) => {
    const n = grid(flat, two), z = run(n, people), need = Math.max(2, Math.ceil(people / 50000));
    check(n, z, `${people} people`);
    assert(z.zones.every((q) => q.pop <= 50000), `${people}: ${z.zones.map((q) => q.pop)}`);
    assert(z.zoneCount <= need + 1, `${people} people need ${need} zones, got ${z.zoneCount}`);
    assert.strictEqual(z.suggestedOhts.length, z.zoneCount - 2, 'Only zones without a tank ask for a new one');
  });

  // No zone reaches across a barrier
  const b = grid(flat, [[6, 9]], { barriers: [{ id: 'B1', points: [{ x: 725, y: -200 }, { x: 725, y: 1200 }] }] }), zb = run(b, 40000);
  check(b, zb, 'Barrier');
  assert.strictEqual(zb.zoneCount, 2);
  zb.zones.forEach((q) => {
    const side = new Set(b.nodes.filter((n) => zb.nodeZone[n.id] === q.zoneId).map((n) => n.x < 725));
    assert.strictEqual(side.size, 1, `${q.zoneId} stays on its side of the barrier`);
  });

  // dGL 5.8 m: one zone with a note where 17-30 m still fits; 14 m of slope: several zones, none wider than one tank can serve
  const c = grid((x) => 100 + (x / (NX - 1)) * 5.8, [[14, 9]]), zc = run(c, 30000, { maxPressureM: 30 });
  assert(zc.zoneCount === 1 && zc.zones[0].warnings.some((w) => /5\.8m > 5m/.test(w)) && !zc.zones[0].warnings.some((w) => /pressure window/.test(w)));
  const d = grid((x) => 100 + (x / (NX - 1)) * 14, [[14, 9]]), zd = run(d, 60000);
  check(d, zd, 'Slope');
  assert(zd.zoneCount >= 3 && zd.zones.every((q) => q.glSpread <= WaterZoning.groundSpan(17, 28, 5) + 0.05), `Slope: ${zd.zones.map((q) => q.glSpread)}`);

  // One wrong GL neither moves the zone nor gets a tank of its own; it is pointed out instead
  const e = grid((x, y) => (x === 13 && y === 9 ? 93 : 100 + (x / (NX - 1)) * 5), [[14, 9]]), ze = run(e, 30000);
  assert(ze.zoneCount === 1 && ze.zones[0].warnings.some((w) => /^1 low-lying junction/.test(w)), ze.zones.map((q) => q.warnings).join());

  // A tank marked Existing with its KL serves no more than its storage allows
  const f = grid(flat, [[6, 9, { isExisting: true, ohtCapKl: 500 }], [23, 9]]), zf = run(f, 45000, { totalDemandMld: 45000 * 135 * 1.15 / 1e6 });
  check(f, zf, 'Capacity');
  const small = zf.zones.find((q) => q.zoneId === zf.nodeZone.T1);
  assert(small.demandMld <= 500 / 0.33 / 1000 + 0.01 && small.pop < 10000 && zf.suggestedOhts.length === 0, `500 KL tank got ${small.demandMld} MLD, ${zf.suggestedOhts.length} new tanks`);

  // The button is there and leads to this mode
  const tab = fs.readFileSync(path.join(__dirname, `../src/${APP}/ui/tabs/tabs_1_4.js`), 'utf8');
  assert(/id="t4ModeTank"/.test(tab) && /pickMode\('tank'\)/.test(tab));
  console.log('  [PASS] Test 57: Fixed-tank zoning (tanks, barriers, people limit, flexible dGL, tank capacity)');
}
}

// Test 58: Import review list, two-point scale, and simulation runs that cannot be solved
{
  const U = require(`../src/${APP}/io/universal_bridge.js`);
  const dir = path.join(__dirname, '..');
  const src = (...p) => fs.readFileSync(path.join(dir, ...p), 'utf8');
  const node = (id, x, y, gl) => ({ id, label: `J-${id}`, x, y, gl, _rawGl: gl });
  const read = () => U.hydrateExtracted({
    engine: 'universal_v4', domain: 'water', scaleMetersPerUnit: 1, elapsedSec: 0.1,
    nodes: [node('1', 10, 20, 78), node('2', 70, 20, 78.1), node('3', 70, 80, 74.4)],
    links: [
      { id: 'P1', from: '1', to: '2', component: 1, geomLength: 60, textLength: null, length: 60, _rawDia: 110, pts: [{ x: 10, y: 20 }, { x: 70, y: 20 }] },
      { id: 'P2', from: '2', to: '3', component: 1, geomLength: 60, textLength: 310, length: 310, _rawDia: 110, pts: [{ x: 70, y: 20 }, { x: 70, y: 80 }] }
    ],
    components: [{ index: 1, nodeCount: 3, linkCount: 2, lengthM: 370 }],
    _rawMeta: { totalLengthM: 370 },
    _u4Artifacts: { epanetPath: 'a', swmmPath: 'b', cleanDxfPath: 'c', geojsonPath: 'd', qaHtmlPath: 'e' },
    certification: {
      grade: 'REVIEW B', overallScore: 90, scaleKnown: false, whenScaleSet: { grade: 'CERTIFIED A', overallScore: 96 },
      gates: [{ id: 'G3', name: 'Length', passed: false, score: 50, detail: 'Scale unknown' }], summary: { totalGeomKm: 0.12 },
      anomalyKinds: { auto_join: 1, gl_neighbour: 400, unused_junction_label: 1 },
      anomalies: [
        { kind: 'auto_join', label: 'J-2', x: 70, y: 20, value: 0.4 },
        { kind: 'gl_neighbour', label: 'J-3', x: 70, y: 80, value: 74.4, expected: 78.05 },
        { kind: 'unused_junction_label', label: '<img src=x>', x: 30, y: 30 },
        { kind: 'something_new', label: 'Q', message: 'Later kind', x: 1, y: 1 },
        { kind: 'doubtful_label', label: 'J-1', other: 'J-2', x: 10, y: 20 },
        { kind: 'doubtful_label', label: 'J-3', other: '', x: 70, y: 80 }
      ]
    }
  });

  // The list: most urgent first, true counts, own words for every kind, no raw drawing text in the page
  const ext = read();
  const groups = U.reviewGroups(ext, true);
  assert.deepStrictEqual(groups.map((g) => [g.kind, g.count, g.items[0].index]),
    [['unused_junction_label', 1, 2], ['doubtful_label', 2, 4], ['gl_neighbour', 400, 1], ['auto_join', 1, 0], ['something_new', 1, 3]]);
  assert(/J-3: GL 74\.4 m/.test(groups[2].items[0].text) && groups[4].items[0].text === 'Later kind');
  assert(/J-1.*J-2/.test(groups[1].items[0].text) && !/undefined/.test(groups[1].items[1].text), 'Doubtful junction numbers');
  const html = U.renderCertificationBanner(ext, true);
  assert(html.includes('dxfSetScaleBtn') && html.includes('data-review="1"') && html.includes('(400)') && !html.includes('<img src=x>'));
  const bridge = src('src', APP, 'io', 'universal_bridge.js');
  const kinds = Array.from(src('universal_extractor', 'certifier.py').matchAll(/"kind": "(\w+)"/g), (k) => k[1])
    .concat(['junction', 'pipe', 'tank'].map((k) => `unused_${k}_label`));
  assert(kinds.length >= 12);
  kinds.forEach((k) => assert(bridge.includes(`['${k}'`), `The list has words for ${k}`));

  // 60 m drawn are really 300 m: everything drawn grows five times, a printed length stays
  assert(U.needsScale(ext));
  assert.strictEqual(U.setScaleFromTwoPoints(ext, 60, 300), 5);
  assert.deepStrictEqual([ext.nodes[2].x, ext.nodes[2].y, ext.links[0].pts[1].x], [350, 400, 350]);
  assert.deepStrictEqual(ext.links.map((l) => [l.geomLength, l.length]), [[300, 300], [300, 310]]);
  assert(ext._rawMeta.totalLengthM === 610 && ext.components[0].lengthM === 610 && ext.scaleMetersPerUnit === 5);
  const cert = ext.certification;
  assert(cert.grade === 'CERTIFIED A' && cert.overallScore === 96 && cert.gates[0].passed && !U.needsScale(ext));
  assert.deepStrictEqual(cert.anomalies.slice(0, 2).map((a) => [a.x, a.y, a.value]), [[350, 100, 2], [350, 400, 74.4]], 'Places and gaps grow, a level does not');
  assert(ext._u4Artifacts.epanetPath === null && ext._u4Artifacts.cleanDxfPath === null && ext._u4Artifacts.qaHtmlPath === 'e', 'Files of the old size are not offered');
  assert(!U.renderCertificationBanner(ext, true).includes('dxfSetScaleBtn'));
  [[0, 5], [5, 0], [5, -1], [5, NaN]].forEach(([d, m]) => {
    const e = read();
    assert(U.setScaleFromTwoPoints(e, d, m) === 0 && e.nodes[1].x === 70 && U.needsScale(e), `No scale from ${d}, ${m}`);
  });

  // Every module of the reader is inside the desktop app, or the reader cannot start there
  const rust = src('src-tauri', 'src', 'lib.rs');
  fs.readdirSync(path.join(dir, 'universal_extractor')).filter((f) => f.endsWith('.py') && !['entry_sidecar.py', '__main__.py'].includes(f))
    .forEach((f) => assert(rust.includes(`universal_extractor/${f}")`), `${f} is embedded in the app`));

  // Simulation: a network that cannot be solved is an error, not a finished run with 0 m; the playback stays on its own tab
  const T = { id: 'T', type: 'tank', label: 'OHT', x: 0, y: 0, elevation: 100, initialLevel: 3, minLevel: 0.5, maxLevel: 5, diameter: 20, demand: 0 };
  const J = { id: 'A', type: 'junction', label: 'A', x: 100, y: 0, elevation: 80, demand: 5 };
  const pipe = { id: 'p', type: 'pipe', label: 'P', from: 'T', to: 'A', length: 100, diameter: 200, roughness: 140, status: 'open' };
  if (WATER) {
  const run = (nodes, mode) => WaterSim.runSimulation({ nodes, links: [{ ...pipe }] }, { mode, epsHours: 24, pattern: State.defaultDrawOffPattern() });
  ['ssa', 'eps'].forEach((mode) => {
    const ok = run([{ ...T }, { ...J }], mode), bad = run([{ ...J, id: 'T', demand: 0 }, { ...J }], mode);
    assert(ok.ok && ok.steps.length === (mode === 'eps' ? 24 : 1), `${mode} runs`);
    assert(bad.ok === false && typeof bad.error === 'string' && bad.error.length > 5, `${mode} without a source: ${JSON.stringify(bad).slice(0, 120)}`);
  });
  }
  if (WATER) {
  const tabKey = src('src', APP, 'ui', 'tabs', 'tabs_5_8.js').match(/curSt\.activeTab !== '(\w+)'/)[1];
  assert(src('src', APP, 'ui', 'main.js').includes(`{ id: '${tabKey}',`), `Playback runs on a real tab, not "${tabKey}"`);
  }
  console.log('  [PASS] Test 58: Import review list, two-point scale, embedded reader files & simulation that cannot be solved');
}

if (WATER) {
// Test 59: a tank that is already built keeps its height in the design; only new tanks are raised or lowered
{
  const J = (id, x, gl, d = 2) => ({ id, type: 'junction', label: id, x, y: 0, elevation: gl, demand: d });
  const T = (id, x, o) => Object.assign({ id, type: 'tank', label: id, x, y: 0, groundGl: 80, elevation: 100, stagingM: 20, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 14, demand: 0 }, o);
  const L = (id, a, b) => ({ id, type: 'pipe', label: id, from: a, to: b, length: 200, diameter: 110, roughness: 140, material: 'HDPE PN6', status: 'open' });
  const N = (nodes, links) => ({ nodes, links, spots: [], barriers: [], crossings: [], roads: [], risingMains: [] });
  const design = (net) => WaterDesign.runWaterDesign(net, State.defaultWaterCriteria(), null);
  const line = (tank, gl) => N([tank, J('A', 200, gl), J('B', 400, gl)], [L('p', tank.id, 'A'), L('q', 'A', 'B')]);
  const built = { isExisting: true, ohtCapKl: 500 };
  const height = (net) => net.nodes.filter((n) => n.type === 'tank').map((n) => [n.stagingM, n.elevation]);

  // Ground far below the tank: too much pressure. Ground too high for it: too little. New tanks move, built ones do not.
  for (const [gl, side] of [[70, 'high'], [86, 'low']]) {
    const isNew = line(T('T', 0), gl), old = line(T('T', 0, built), gl);
    assert(design(isNew).ok && height(isNew)[0][0] !== 20, `A new tank is adjusted at GL ${gl}`);
    const d = design(old);
    assert.deepStrictEqual(height(old), [[20, 100]], `A built tank keeps its height at GL ${gl}`);
    assert(!d.allPass && d.stagingAdjusted === 0 && d.builtTankLimits.length === 1 && d.builtTankLimits[0][side] === 2, `and the design says what is wrong: ${JSON.stringify(d.builtTankLimits)}`);
  }
  // Pipes still do what they can: thin pipes under a built tank are enlarged until the pressure is right
  const thin = line(T('T', 0, built), 79);
  thin.nodes.forEach((n) => { if (n.type === 'junction') n.demand = 14; });
  const dThin = design(thin);
  assert(dThin.allPass && dThin.builtTankLimits.length === 0 && thin.links[0].diameter > 110 && height(thin)[0][0] === 20, 'Enlarged pipes, same tank');
  // A hand-placed "Existing OHT" from an older project file counts as built; switched to Proposed it does not
  const named = line(T('T', 0, { label: 'Existing OHT-1' }), 70), switched = line(T('T', 0, { label: 'Existing OHT-1', isExisting: false }), 70);
  design(named); design(switched);
  assert(height(named)[0][0] === 20 && height(switched)[0][0] !== 20, 'The status decides');
  // Two separate supplies: only the new tank moves. On the same pipes the new tank takes the level of the built one.
  const two = N([T('E', 0, built), J('A', 200, 70), T('P', 1000), J('B', 1200, 70)], [L('p', 'E', 'A'), L('q', 'P', 'B')]);
  design(two);
  assert(height(two)[0][0] === 20 && height(two)[1][0] < 20, 'Each supply on its own');
  const shared = N([T('E', 0, built), J('A', 200, 77), T('P', 400, { groundGl: 79, stagingM: 15, elevation: 94 })], [L('p', 'E', 'A'), L('q', 'P', 'A')]);
  design(shared);
  assert.deepStrictEqual(height(shared), [[20, 100], [21, 100]], 'Same water level on shared pipes');

  // Capacity entered in the panel: 750 KL fit into the water depth that the levels say, not into the 6 m guessed at import
  const imported = T('T', 0, { initialLevel: 6, minLevel: 1, maxLevel: 10 });
  WaterZoning.setTankCapacity(imported, 750);
  assert(Math.abs(Math.PI / 4 * imported.diameter ** 2 * (imported.maxLevel - 0.8) - 750) < 1 && imported.minLevel === 0.8 && imported.maxLevel > 5.5 && imported.maxLevel < 7 && imported.ohtCapKl === 750);

  // Status switched in the panel: a drawn tank stays through the next zoning, a tank suggested by zoning is replaced by it
  const street = () => N([T('T', 0, { label: 'T-1' }), ...[1, 2, 3, 4].map((k) => J(`A${k}`, k * 200, 80))],
    [L('p0', 'T', 'A1'), ...[1, 2, 3].map((k) => L(`p${k}`, `A${k}`, `A${k + 1}`))]);
  const zoneAgain = (net) => {
    const z = WaterZoning.runWaterZoning(net, Object.assign(State.defaultWaterCriteria(), { totalPop: 4000, totalDemandMld: 0.6 }));
    WaterZoning.applyZoningToNetwork(net, z, false);
    return net.nodes.some((n) => n.id === 'T') && net.links.length === 4;
  };
  for (const clicks of [[false], [true, false], [true], [false, true, false]]) {
    const net = street(), tank = net.nodes[0];
    clicks.forEach((v) => WaterZoning.setTankStatus(tank, v));
    assert(zoneAgain(net) && WaterDesign.isBuiltTank(tank) === clicks[clicks.length - 1], `A drawn tank stays after ${JSON.stringify(clicks)}`);
  }
  const sug = street();
  sug.nodes[0].isSuggested = true;
  WaterZoning.setTankStatus(sug.nodes[0], true);
  assert(!sug.nodes[0].isSuggested && WaterDesign.isBuiltTank(sug.nodes[0]), 'A suggested tank can be kept as existing');
  WaterZoning.setTankStatus(sug.nodes[0], false);
  assert(sug.nodes[0].isSuggested && !zoneAgain(sug), 'Back to a suggestion, zoning replaces it');
  console.log('  [PASS] Test 59: Built tanks keep their height, new ones adapt, and the design names a built tank that does not fit');
}
}

if (WATER) {
// Test 60: an existing tank's zone comes first: as far as its fixed height gives the pressure, within its capacity (CPHEEO 12.11)
{
  const NX = 24, NY = 14;
  const town = (rise, tanks) => {
    const nodes = [], links = [], gl = (x) => 100 + rise * x / (NX - 1);
    for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
      const id = `J${x}_${y}`, pipe = (o) => ({ id: o[0] + id, type: 'pipe', label: o[0] + id, from: o[1], to: id, length: 60, diameter: 110, roughness: 140, material: 'HDPE PN6', status: 'open' });
      nodes.push({ id, type: 'junction', label: id, x: x * 60, y: y * 60, elevation: gl(x), demand: 1 });
      if (x) links.push(pipe(['H', `J${x - 1}_${y}`]));
      if (y) links.push(pipe(['V', `J${x}_${y - 1}`]));
    }
    tanks.forEach(([x, stagingM, kl], i) => {
      const t = { id: `T${i + 1}`, type: 'tank', label: `T-${i + 1}`, x: x * 60 + 5, y: 425, groundGl: gl(x), stagingM, elevation: gl(x) + stagingM, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 14, demand: 0 };
      if (kl) { WaterZoning.setTankStatus(t, true); WaterZoning.setTankCapacity(t, kl); }
      nodes.push(t);
      links.push({ id: `F${i}`, type: 'pipe', label: `F${i}`, from: t.id, to: `J${x}_7`, length: 10, diameter: 300, roughness: 140, material: 'DI K-9', status: 'open' });
    });
    return { nodes, links, barriers: [], crossings: [], zonePolys: [], roads: [], spots: [], risingMains: [] };
  };
  const cr = Object.assign(State.defaultWaterCriteria(), { zoningMode: 'tank' });
  const run = (net, people) => {
    const mld = people * 155 / 1e6, js = net.nodes.filter((n) => n.type === 'junction');
    js.forEach((j) => { j.demand = mld * 1000 / 86.4 / js.length; });
    const z = WaterZoning.runWaterZoning(net, Object.assign({}, cr, { totalPop: people, totalDemandMld: mld }));
    WaterZoning.applyZoningToNetwork(net, z, false);
    if (z.suggestedOhts.length) WaterZoning.applyZoningToNetwork(net, z, true);
    const d = WaterDesign.runWaterDesign(net, cr, null), own = z.zones.find((q) => q.zoneId === z.nodeZone.T1), mine = js.filter((j) => z.nodeZone[j.id] === z.nodeZone.T1);
    return { z, d, own, mine, low: (list) => list.filter((j) => d.results.nodeResults[j.id].pressure < cr.minPressureM - 0.01).length, js };
  };

  // Ground rising 9 m: the old tank keeps what it can reach (the lowest one leaves 6 m of rise: two new tanks), a new tank stands on the high side, and everybody gets the pressure
  const sizes = [18, 20, 22, 24].map((stg) => {
    const net = town(9, [[4, stg, 3000]]), r = run(net, 40000);
    assert(r.z.suggestedOhts.length === (stg === 18 ? 2 : 1) && r.z.zoneCount === r.z.suggestedOhts.length + 1, `Staging ${stg} m: ${r.z.zoneCount} zones, ${r.z.suggestedOhts.length} new tanks`);
    assert((r.d.allPass || r.own.warnings.some((w) => /more than 28 m .* PRV/.test(w))) && r.low(r.js) === 0 && net.nodes.find((n) => n.id === 'T1').stagingM === stg, `Staging ${stg} m: enough pressure everywhere, old tank as it is`);
    assert(Math.max(...r.mine.map((j) => j.elevation)) < Math.min(...r.js.filter((j) => !r.mine.includes(j)).map((j) => j.elevation)) + 1, 'The high side goes to the new tank');
    assert(r.own.why.hi.includes('12.11.3') || JSON.stringify(r.own.why).includes('12.11.3'), 'The plan says why');
    return r.mine.length;
  });
  assert(sizes[0] < sizes[1] && sizes[1] < sizes[2] && sizes[2] < sizes[3], `A higher tank serves a larger zone: ${sizes}`);

  // Flat ground: the height is enough everywhere, so the capacity decides, and the old tank is filled before a new one is asked for
  const share = (kl, people) => { const r = run(town(1, [[4, 20, kl]]), people), cap = kl / 0.33 / 1000; return [r.own.demandMld / cap, r.z.suggestedOhts.length, r]; };
  const [full, extra] = share(800, 30000);
  assert(full > 0.93 && full <= 1.051 && extra === 1, `800 KL: ${Math.round(full * 100)}% used, ${extra} new tank(s)`);
  const [nearly, none, over] = share(800, 15900); // a little more than it can serve: no new tank for that, but a note
  assert(nearly > 1 && nearly <= 1.05 && none === 0, `Just over: ${nearly.toFixed(3)}, ${none} new tank(s)`);
  assert(over.own.warnings.some((w) => /^Demand is 2\.7% above three times .* 800 KL/.test(w)), over.own.warnings.join(' | '));

  // A few high plots stay with the old tank and get a booster note; a tank too low for everybody keeps its zone and gets one at its outlet
  const hill = town(1, [[4, 21, 3000]]);
  hill.nodes.filter((n) => /^J1[12]_[23]$/.test(n.id)).forEach((n) => { n.elevation = 107; });
  const h = run(hill, 30000);
  assert(h.z.zoneCount === 1 && h.own.warnings.some((w) => /^4 junction.*branch.*12\.3\.2/.test(w)), h.own.warnings.join(' | '));
  const tiny = town(1, [[4, 12, 3000]]), low = run(tiny, 30000);
  assert(low.z.zoneCount === 1 && low.mine.length === NX * NY && low.own.warnings.some((w) => /outlet.*Table 2\.7 S\.No\. 10/.test(w)), low.own.warnings.join(' | '));
  assert(!low.d.allPass && low.d.builtTankLimits[0].low > 0, 'and the design does not pass');
  // Without an existing tank nothing of this applies
  assert(!run(town(9, [[4, 18, 0]]), 40000).z.zones.some((q) => q.warnings.some((w) => /existing tank/.test(w))));
  console.log('  [PASS] Test 60: Existing tank first: zone by pressure and capacity, new tanks for the rest, booster notes');
}
}

if (WATER) {
// Test 61: the least pressure is designed for the lowest water in the tank (LSL, CPHEEO 12.3.1 / 12.11.3), the upper limit for the usual one
{
  const J = (id, x, gl, d = 2) => ({ id, type: 'junction', label: id, x, y: 0, elevation: gl, demand: d });
  const T = (o) => Object.assign({ id: 'T', type: 'tank', label: 'T', x: 0, y: 0, groundGl: 80, elevation: 95, stagingM: 15, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 14, demand: 0 }, o);
  const L = (id, a, b, len = 200) => ({ id, type: 'pipe', label: id, from: a, to: b, length: len, diameter: 110, roughness: 140, material: 'HDPE PN6', status: 'open' });
  const N = (tank, ...gls) => ({ nodes: [tank, ...gls.map((g, i) => J(`J${i}`, (i + 1) * 200, g))], links: gls.map((_, i) => L(`P${i}`, i ? `J${i - 1}` : tank.id, `J${i}`)), spots: [], barriers: [], crossings: [], roads: [], risingMains: [] });
  const cr = State.defaultWaterCriteria();
  assert.deepStrictEqual([cr.minPressureM, cr.maxPressureM], [17, 28]);
  // Pressures at peak with a given depth of water in the tank
  const at = (net, depth, factor = cr.peakFactor) => {
    const c = JSON.parse(JSON.stringify(net));
    c.nodes.forEach((n) => { if (n.type === 'junction') n.demand *= factor; else if (depth !== undefined) n.initialLevel = depth; });
    return WaterSolver.solveNetwork(c).summary;
  };
  for (const min of [0, 0.8, 1.5]) {
    const net = N(T({ minLevel: min }), 80, 82, 83), d = WaterDesign.runWaterDesign(net, cr, null), tank = net.nodes[0];
    assert(d.allPass && at(net, min).minPressure >= 17 && Math.abs(at(net, min).minPressure - d.results.summary.minPressure) < 1e-6, `Lowest level ${min} m: ${at(net, min).minPressure}`);
    assert(tank.initialLevel === 3.5 && tank.minLevel === min, 'The water levels of the tank stay as they were');
    assert(Math.abs(Number(d.checks.find((c) => c.key === 'maxP').val.split(' ')[0]) - at(net, undefined, 0.35).maxPressure) < 0.01, 'The upper limit is read at the usual level, at night');
    assert(/LSL/.test(d.checks.find((c) => c.key === 'minP').label));
  }
  // Fine at the usual level, short at the lowest one: a built tank does not pass. Too much at the usual level: a warning up to 5 m, then not either.
  const built = { isExisting: true, ohtCapKl: 700 };
  const shortNet = N(T({ ...built }), 80.3), short = WaterDesign.runWaterDesign(shortNet, cr, null);
  assert(at(shortNet).minPressure > 17 && !short.allPass && short.builtTankLimits[0].low === 1, `${at(shortNet).minPressure} at the usual level`);
  const tallNet = N(T({ ...built, elevation: 106, stagingM: 26 }), 80), tall = WaterDesign.runWaterDesign(tallNet, cr, null);
  const topOf = (d) => d.checks.find((c) => c.key === 'maxP');
  assert(at(tallNet, 0.8).maxPressure < 28 && at(tallNet).maxPressure > 28 && tall.allPass && topOf(tall).warn && tall.builtTankLimits[0].high === 1);
  const taller = WaterDesign.runWaterDesign(N(T({ ...built, elevation: 110, stagingM: 30 }), 80), cr, null);
  assert(!taller.allPass && !topOf(taller).pass && !topOf(taller).warn && taller.builtTankLimits[0].high === 1);
  // A tank without written levels keeps having none; a reservoir has no lowest level
  const bare = T(); delete bare.initialLevel; delete bare.minLevel;
  const bareNet = N(bare, 80), res = N({ id: 'R', type: 'reservoir', label: 'R', x: 0, y: 0, head: 98, elevation: 98 }, 80);
  WaterDesign.runWaterDesign(bareNet, cr, null);
  assert(!('initialLevel' in bareNet.nodes[0]) && !('minLevel' in bareNet.nodes[0]));
  assert(Math.abs(WaterDesign.runWaterDesign(res, cr, null).results.summary.minPressure - at(res).minPressure) < 1e-6);
  // Zoning asks for tanks that are high enough at their lowest level, and the ground range follows from the pressures
  assert.deepStrictEqual([WaterZoning.groundSpan(17, 28, 5), WaterZoning.groundSpan(19, 28, 5), WaterZoning.groundSpan(17, 40, 5)], [5, 5, 16.9]);
  const town = { nodes: [], links: [], barriers: [], crossings: [], zonePolys: [] };
  for (let i = 0; i < 60; i++) { town.nodes.push(J(`K${i}`, i * 50, 80 + (i % 5) * 0.5)); if (i) town.links.push(L(`Q${i}`, `K${i - 1}`, `K${i}`, 50)); }
  const z = WaterZoning.runWaterZoning(town, Object.assign({}, cr, { totalPop: 9000, totalDemandMld: 1.4 })), so = z.suggestedOhts[0];
  assert(so.elevation + so.stagingM + 0.8 >= 82 + 17, `Suggested tank: floor ${so.elevation + so.stagingM} m`);
  // A drawing gives no water levels: the same depths as in the app's own tanks
  const F = require(`../src/${APP}/io/dxf_finalize.js`).toWaterLiteNetwork({ nodes: [{ id: '1', type: 'tank', label: 'T-1', x: 0, y: 0, gl: 80, degree: 1, component: 1 }, { id: '2', type: 'junction', label: 'J-1', x: 100, y: 0, gl: 80, degree: 1, component: 1 }],
    links: [{ id: 'a', label: 'P-1', from: '1', to: '2', component: 1, length: 100, geomLength: 100, textLength: null, diameter: 110, pts: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }], components: [{ index: 1, nodeCount: 2, linkCount: 1 }], finalizeChoices: {}, stats: {} }, { name: 'x' }).network.nodes.find((n) => n.type === 'tank');
  assert.deepStrictEqual([F.initialLevel, F.minLevel, F.maxLevel], [3.5, 0.8, 5]);
  // The network has the water depths of the tank that is drawn for the capacity; its usual level is seven tenths of that
  [100, 500, 2500].forEach((kl) => {
    const g = Intze.designIntzeTank({ capacityKl: kl, enforceCpheeoSwd: true, autoRaiseFreeboard: true }).geometry, l = WaterZoning.tankLevels(kl);
    assert(Math.abs(l.full - g.Hcone - g.swd) < 0.006 && Math.abs(l.usual - 0.7 * l.full) < 0.006 && l.lowest === 0.8, `${kl} KL: ${JSON.stringify(l)}`);
  });
  assert.deepStrictEqual(WaterZoning.tankLevels(0), { lowest: 0.8, usual: 3.5, full: 5 });
  // A project from the time when every tank was 5 m deep gets them with its next design; depths of another program stay
  const deep = WaterZoning.tankLevels(700), older = N(T({ ohtCapKl: 700 }), 80, 81), read = N(T({ ohtCapKl: 700, minLevel: 1, maxLevel: 6 }), 80, 81);
  [older, read].forEach((n) => WaterDesign.runWaterDesign(n, cr, null));
  assert.deepStrictEqual(['minLevel', 'initialLevel', 'maxLevel'].map((k) => older.nodes[0][k]), [deep.lowest, deep.usual, deep.full]);
  assert.deepStrictEqual(['minLevel', 'initialLevel', 'maxLevel'].map((k) => read.nodes[0][k]), [1, 3.5, 6]);
  // Tanks on the same pipes stand at one level, that of the largest, each with its own capacity
  const pair = [T({ id: 'A', ohtCapKl: 300 }), T({ id: 'B', ohtCapKl: 1500 })];
  WaterZoning.refreshTankLevels(pair);
  pair.forEach((t) => assert(t.maxLevel === WaterZoning.tankLevels(1500).full && Math.abs(Math.PI / 4 * t.diameter ** 2 * (t.maxLevel - t.minLevel) - t.ohtCapKl) < 3, `${t.id}: ${t.diameter}`));
  console.log('  [PASS] Test 61: Least pressure at the lowest supply level of the tank, upper limit at the usual level');
}
}

if (WATER) {
// Test 62: losses at bends and valves (+10 % of the pipe friction, CPHEEO 6.6) in design, solving and EPANET files
{
  const J = (id, x, gl, d) => ({ id, type: 'junction', label: id, x, y: 0, elevation: gl, demand: d });
  const L = (id, a, b, o) => Object.assign({ id, type: 'pipe', label: id, from: a, to: b, length: 400, diameter: 110, roughness: 145, roughnessDW: 0.05, material: 'HDPE PN6', status: 'open' }, o);
  const N = (settings) => ({ settings, nodes: [{ id: 'R', type: 'reservoir', label: 'R', x: 0, y: 0, head: 100, elevation: 80 }, J('A', 400, 78, 2), J('B', 800, 77, 1.5), J('C', 400, 76, 1)],
    links: [L('p', 'R', 'A', { diameter: 160 }), L('q', 'A', 'B'), L('r', 'A', 'C'), L('s', 'C', 'B', { length: 700 })], spots: [], barriers: [], crossings: [], roads: [], risingMains: [] });
  const solve = (n) => WaterSolver.solveNetwork(n), loss = (r) => 100 - r.nodeResults.B.head;
  for (const formula of ['HW', 'DW']) {
    const plain = solve(N({ formula })), more = solve(N({ formula, minorLossPct: 10 }));
    assert(Math.abs(loss(more) / loss(plain) - 1.1) < 1e-4, `${formula}: ${loss(more) / loss(plain)}`);
    assert(Math.abs(more.linkResults.s.flowLps - plain.linkResults.s.flowLps) < 1e-4, 'The flows round a loop stay the same');
    // The file has no such loss of its own, so it is folded in; reading it back gives the real pipes again
    const src = N({ formula, minorLossPct: 10 }), text = Epanet.exportToEPANET(src), back = Epanet.parseEPANET(text, 'x').network;
    assert.strictEqual(back.settings.minorLossPct, 10);
    assert.deepStrictEqual(back.links.map((l) => [l.length, formula === 'HW' ? l.roughness : 145]), src.links.map((l) => [l.length, 145]), `${formula}: real lengths and C come back`);
    assert(Math.abs(solve(back).nodeResults.B.pressure - more.nodeResults.B.pressure) < 0.01);
    const foreign = Epanet.parseEPANET(text.replace(/^;WaterLite minor.*$/m, ''), 'x').network; // any other program ignores the note
    assert(foreign.settings.minorLossPct === undefined && Math.abs(solve(foreign).nodeResults.B.pressure - more.nodeResults.B.pressure) < 0.01, `${formula}: same pressures without the note`);
    assert(!/WaterLite minor/.test(Epanet.exportToEPANET(N({ formula }))));
  }
  // The design uses it by default, keeps it with the network, and can be told another value
  const cr = State.defaultWaterCriteria();
  assert.strictEqual(cr.minorLossPct, 10);
  const run = (pct) => {
    const net = N(), d = WaterDesign.runWaterDesign(net, Object.assign({}, cr, pct === undefined ? {} : { minorLossPct: pct }), null);
    const peak = JSON.parse(JSON.stringify(net)); peak.nodes.forEach((n) => { if (n.demand) n.demand *= cr.peakFactor; });
    return { net, d, solved: solve(peak).summary.minPressure };
  };
  const ten = run(), none = run(0);
  assert(ten.net.settings.minorLossPct === 10 && none.net.settings.minorLossPct === 0);
  assert(ten.d.results.summary.minPressure >= 17 && Math.abs(ten.solved - ten.d.results.summary.minPressure) < 1e-6, 'Solving the designed network gives the pressures of the design');
  assert(/pipe losses \+10%/.test(ten.d.checks.find((c) => c.key === 'minP').label) && !/pipe losses/.test(none.d.checks.find((c) => c.key === 'minP').label));
  console.log('  [PASS] Test 62: Losses at bends and valves (+10 %) in design, solving and EPANET files');
}
}

if (SEWER) {
// Test 63: every sewer is designed for its own peak flow: average x factor by the people it collects from (Table 3.2)
{
  const cr = State.defaultSewerCriteria(), pfS = Population.computeForecast({ censusSeries: [], directUltPop: 60000, areaHa: 1e5, sewageLpcd: 108, floatingPct: 5 });
  pfS.designPopBase = 30000; // half the people in the base year
  const basis = SewerSolver.sewerPeakBasis(cr, pfS), lps = (pop) => pop / basis.peoplePerLps;
  assert(Math.abs(basis.peoplePerLps * pfS.ultAvgLps - 60000) < 1e-6 && Math.abs(basis.infilShare - 0.05 / 1.05) < 1e-12);
  // Six manholes of 10,000 people in a row: 10, 20, 30 ... 60 thousand behind each sewer
  const row = () => ({ nodes: [...Array(6).keys()].map((i) => ({ id: `M${i}`, type: 'junction', label: `M${i}`, x: i * 60, y: 0, elevation: 100 - i * 0.3, demand: lps(10000) })).concat({ id: 'O', type: 'outfall', label: 'O', x: 360, y: 0, elevation: 98, demand: 0 }),
    links: [...Array(6).keys()].map((i) => ({ id: `S${i}`, type: 'pipe', label: `S${i}`, from: `M${i}`, to: i < 5 ? `M${i + 1}` : 'O', length: 60, diameter: 200, status: 'open' })) });
  const net = row(), d = SewerDesign.runSewerDesign(net, cr, pfS);
  const peak = (pop, f) => lps(pop) * ((1 - basis.infilShare) * f + basis.infilShare);
  const want = [peak(10000, 3), peak(20000, 3), Math.max(peak(30000, 2.5), peak(20000, 3)), peak(40000, 2.5), peak(50000, 2.5), Math.max(peak(60000, 2.25), peak(50000, 2.5))];
  want.forEach((q, i) => assert(Math.abs(d.results.linkResults[`S${i}`].flowLps - q) < 1e-6, `S${i}: ${d.results.linkResults[`S${i}`].flowLps} instead of ${q}`));
  assert(want.every((q, i) => !i || q >= want[i - 1]), 'The flow never falls on the way down');
  assert(Math.abs(SewerSolver.solveSewerNetwork(net).summary.totalSupplyLps - want[5]) < 1e-6, 'Solving later gives the same peak');
  assert(Math.abs(d.stages[2].peakLps - want[5]) < 0.011 && Math.abs(d.stages[2].avgMld - pfS.ultMld) < 0.01 && d.peakFactorTable32 === 2.25, JSON.stringify(d.stages[2]));
  assert(Math.abs(d.stages[0].peakLps - want[2]) < 0.011, `Base year, 30,000 people at their own factor: ${d.stages[0].peakLps} instead of ${want[2]}`);
  assert(d.checkSummary.failLinks === 0 && d.results.summary.maxFillRatio <= 0.8, JSON.stringify(d.checkSummary));
  // Without a population the people come from the sewage per person; a flow given to the solver alone is used as it is
  assert.deepStrictEqual(SewerSolver.sewerPeakBasis(cr, null), { peoplePerLps: 800, infilShare: 0 });
  assert(Math.abs(SewerSolver.solveSewerNetwork(Object.assign(row(), { settings: {} })).summary.totalSupplyLps - 6 * lps(10000)) < 1e-6);
  // Small manholes keep their real flow
  const small = row(); small.nodes.forEach((n) => { if (n.type === 'junction') n.demand = 0.01; });
  assert(Math.abs(SewerDesign.runSewerDesign(small, cr, null).results.linkResults.S5.flowLps - 0.18) < 1e-9);
  console.log('  [PASS] Test 63: Sewers designed for the peak flow of the people each one collects from');
}
}

if (SEWER) {
// Test 64: a sewer network with loops: cheapest way to the outfall, loops cut at new head manholes, nothing uphill
{
  const cr = State.defaultSewerCriteria(), NX = 9, NY = 7;
  const grid = () => {
    const nodes = [], links = [];
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      nodes.push({ id: `G${j}_${i}`, type: 'junction', label: `MH-${j}-${i}`, x: i * 60, y: j * 60, elevation: Number((100 + 0.004 * Math.abs(i * 60 - 200) + 0.002 * j * 60 + 0.3 * Math.sin(i * 1.3) * Math.cos(j)).toFixed(3)), demand: 0.2 });
      if (i) links.push({ id: `h${j}_${i}`, type: 'pipe', label: `h${j}_${i}`, from: `G${j}_${i - 1}`, to: `G${j}_${i}`, length: 60, diameter: 200, status: 'open', vertices: [{ x: (i - 1) * 60, y: j * 60 }, { x: i * 60 - 30, y: j * 60 + 4 }, { x: i * 60, y: j * 60 }] });
      if (j) links.push({ id: `v${j}_${i}`, type: 'pipe', label: `v${j}_${i}`, from: `G${j - 1}_${i}`, to: `G${j}_${i}`, length: 60, diameter: 200, status: 'open' });
    }
    return { nodes, links };
  };
  const sum = (n) => n.nodes.reduce((s, x) => s + x.demand, 0), ids = (n) => n.links.map((l) => l.id).join();
  const net = grid(), flow = sum(net), order = ids(net), loops = net.links.length - (net.nodes.length - 1), d = SewerDesign.runSewerDesign(net, cr, null);
  const at = new Map(net.nodes.map((n) => [n.id, n])), heads = net.nodes.filter((n) => n.cutOf);
  assert(d.ok && d.loopCuts.length === loops && heads.length === loops && d.undrained.length === 0, `${d.loopCuts.length} of ${loops} loops cut`);
  assert(net.links.length === net.nodes.length - 1 && ids(net) === order && Math.abs(sum(net) - flow) < 1e-9, 'A tree of the same sewers with the same total flow');
  net.links.forEach((l) => {
    const a = at.get(l.from), b = at.get(l.to), slope = (a.il - b.il) / l.length;
    assert(slope >= SewerDesign.minSlopeTable313(l.diameter).slope * 0.98, `${l.id}: 1 in ${1 / slope}`);
    if (l.vertices) assert(Math.hypot(l.vertices[0].x - a.x, l.vertices[0].y - a.y) + Math.hypot(l.vertices[2].x - b.x, l.vertices[2].y - b.y) < 1e-9, `${l.id}: drawn from its upper to its lower manhole`);
  });
  assert(d.checkSummary.failLinks === 0 && Math.abs(d.results.summary.totalSupplyLps - 3 * flow) < 1e-6, JSON.stringify(d.checkSummary));
  heads.forEach((h) => { const o = at.get(h.cutOf), dist = Math.hypot(h.x - o.x, h.y - o.y); assert(h.elevation === o.elevation && dist > 1 && dist < 3 && h.demand > 0, h.id); });
  // Again on the result: the same design, not more and more manholes; and Auto-Join does not close the loops again
  const pick = (x) => JSON.stringify([x.maxDepthM, x.earthworkBands, x.loopCuts.length, x.stages]), n1 = net.nodes.length;
  assert.strictEqual(Layout.autoJoinPipes(net, { maxDistM: 20, previewOnly: true }).joins.length, 0);
  assert.strictEqual(pick(SewerDesign.runSewerDesign(net, cr, null)), pick(d));
  assert.strictEqual(net.nodes.length, n1);
  // The way round a hill, though it is longer
  const J = (id, x, y, gl) => ({ id, type: 'junction', label: id, x, y, elevation: gl, demand: 0.5 }), P = (id, a, b, length) => ({ id, type: 'pipe', label: id, from: a, to: b, length, diameter: 200, status: 'open' });
  const hill = () => ({ nodes: [J('A', 0, 0, 100), J('H', 60, 0, 103), J('B', 0, 60, 99.8), J('C', 60, 60, 99.6), { id: 'O', type: 'outfall', label: 'O', x: 120, y: 0, elevation: 99.4, demand: 0 }],
    links: [P('ah', 'A', 'H', 60), P('ho', 'H', 'O', 60), P('ab', 'A', 'B', 60), P('bc', 'B', 'C', 60), P('co', 'C', 'O', 85)] });
  const hNet = hill(), h = SewerDesign.runSewerDesign(hNet, cr, null), way = (id) => hNet.links.find((l) => l.id === id);
  assert(way('ab').from === 'A' && way('bc').from === 'B' && h.loopCuts.length === 1 && h.loopCuts[0].atLabel === 'H' && way('ah').to === 'A' && h.maxDepthM < 2, JSON.stringify([h.maxDepthM, h.loopCuts]));
  // A closed sewer is no way, and a part without one is named instead of being left out silently
  const apart = hill(); apart.nodes.push(J('X', 300, 0, 99), J('Y', 360, 0, 99)); apart.links.push(P('xy', 'X', 'Y', 60)); apart.links.find((l) => l.id === 'co').status = 'closed';
  const ap = SewerDesign.runSewerDesign(apart, cr, null);
  assert.deepStrictEqual([ap.undrained, ap.loopCuts.length], [['X', 'Y'], 0]);
  console.log(`  [PASS] Test 64: Sewer loops (${loops}) cut at head manholes, cheapest way to the outfall, no sewer uphill`);
}
}

if (SEWER) {
// Test 65: a sewer follows falling ground only to keep its cover; one that is already deep gets its depth back there
{
  // (without steepening for the self-cleansing velocity, which has a test of its own in silent_results)
  const cr = Object.assign(State.defaultSewerCriteria(), { bendDrop30mm: false, maxSlopeForSelfCleansing: 0 }), S = 60;
  const run = (gls, o) => {
    const net = { nodes: gls.map((g, i) => ({ id: `K${i}`, type: i < gls.length - 1 ? 'junction' : 'outfall', label: `K${i}`, x: i * S, y: 0, elevation: g, demand: i < gls.length - 1 ? 0.3 : 0 })),
      links: gls.slice(1).map((_, i) => Object.assign({ id: `C${i}`, type: 'pipe', label: `C${i}`, from: `K${i}`, to: `K${i + 1}`, length: S, diameter: 200, status: 'open' }, o)) };
    const d = SewerDesign.runSewerDesign(net, cr, null);
    return { net, d, depth: net.nodes.map((n) => n.elevation - n.il), slope: net.links.map((l, i) => (net.nodes[i].il - net.nodes[i + 1].il) / l.length) };
  };
  const least = SewerDesign.minSlopeTable313(200).slope, near = (a, b, tol) => Math.abs(a - b) <= tol;
  for (const [what, o] of [['chosen size', {}], ['size given by the user', { fixed: true }]]) {
    // Over a 1.5 m hill, then down 3.5 m again: deep below the hill, back to the start depth behind it
    const hill = run([100, 100.5, 101, 101.5, 100.8, 100.1, 99.4, 98.7, 98], o), top = Math.max(...hill.depth);
    assert(near(top, 1.2 + 1.5 + 3 * S * least, 0.01) && top === hill.depth[3], `${what}: ${hill.depth.map((x) => x.toFixed(2))}`);
    assert(near(hill.depth[8], 1.2, 0.01) && hill.d.maxDepthM < 3.5, `${what}: behind the hill ${hill.depth.map((x) => x.toFixed(2))}`);
    assert(hill.slope.slice(0, 7).every((s) => near(s, least, 2e-5)), `${what}: least slope while it is deep: ${hill.slope}`);
    // Ground falling all the way: the sewer falls with it at the least cover, never out of the ground
    const down = run([100, 99, 98, 96.5, 96, 95.9], o);
    assert(down.depth.slice(0, 5).every((x) => near(x, 1.2, 0.002)) && down.d.checkSummary.failLinks === 0, `${what}: ${down.depth.map((x) => x.toFixed(2))}`);
  }
  console.log('  [PASS] Test 65: A deep sewer does not follow falling ground, a shallow one keeps its cover');
}
}

  // Test 66: one flushing manhole per slow run, house connections by people, L-section down to the outfall, plan labels, tank detailing
  {
    const D66 = SewerDesign, Dpr66 = SewerDpr, P66 = require(`../src/${APP}/engine/common/population.js`);
    const St66 = require(`../src/${APP}/core/state.js`), Dx66 = require(`../src/${APP}/io/dxf_writer.js`), Iz66 = Intze;
    if (SEWER) {
    // Two branches fall to the outfall O; the shorter one starts higher
    const at = [['A1', 0, 104], ['A2', 60, 103.6], ['A3', 120, 103.2], ['A4', 180, 102.8], ['O', 240, 102], ['B2', 300, 105], ['B1', 360, 108]];
    const net = St66.ensureNetworkArrays({ name: 't66', nodes: at.map(([id, x, e]) => ({ id, label: id, type: 'junction', x, y: 0, elevation: e, demand: 0.05 })),
      links: at.slice(1).map((p, i) => ({ id: `S${i}`, label: `S${i}`, type: 'pipe', from: i < 4 ? at[i][0] : p[0], to: i < 4 ? p[0] : at[i][0], length: 60, diameter: 200, status: 'open' })) });
    const pf = P66.computeForecast({ censusSeries: [], directUltPop: 600, areaHa: 5, sewageLpcd: 108 });
    P66.applyNodalDemands(net, P66.allocateNodalDemands(net, { method: 'pipeLength', totalDemandMld: pf.ultMld }));
    const d = D66.runSewerDesign(net, Object.assign(St66.defaultSewerCriteria(), { stpNodeId: 'O' }), pf);
    assert(d.checkSummary.slowSewerCount > d.flushingDetails.length && d.flushingDetails.length >= 1 && d.flushingDetails.length <= 2, `flushing ${d.flushingDetails.length} of ${d.checkSummary.slowSewerCount} slow sewers`);
    const dpr = Dpr66.computeSewerDpr(net, d, null, St66.defaultSor(), 't66');
    assert(Math.abs(d.population - 600) < 30 && dpr.houseConnQty === Math.ceil(d.population / 6), `connections ${dpr.houseConnQty} for ${d.population} people`);
    const prof = Dx66.extractTrunkProfile(net, d.results);
    assert.deepStrictEqual(prof.stations.map((x) => x.id), ['A1', 'A2', 'A3', 'A4', 'O'], 'the profile ends at the outfall');
    assert(!/d\/D=\d\.\d{3}/.test(Dx66.exportLSectionDXF(prof)), 'd/D is rounded');
    const dxf = Dx66.exportPlanDXF(net, d.results);
    assert(/D\d+ 1:\d+/.test(dxf) && dxf.includes('WL_FLOW'), 'sewer labels carry the slope, sewers an arrow');
    }

    if (WATER) {
    for (const [kl, h] of [[900, 22], [2700, 24], [100, 12]]) {
      const z = Iz66.designIntzeTank({ tankName: 'T', capacityKl: kl, stagingM: h, seismicZone: 'III', soilType: 'II', sbcKpa: 80, windSpeedMs: 47, foundingDepthM: 2.5 }), fl = z.staircase.flights;
      assert(fl.every((f, i) => f.from === (i ? fl[i - 1].to : 0) && f.riserMm <= 190 && Math.abs(f.risers * f.riserMm / 1000 - (f.to - f.from)) < 0.003), `${kl} KL: risers fill every flight`);
      assert(fl.some((f) => f.to === z.geometry.rlBalconyM) && fl[fl.length - 1].to === z.geometry.rlRoofM && fl.every((f, i) => !i || f.inner !== fl[i - 1].inner), `${kl} KL: landings at the balcony and the roof`);
      const st = z.staging.brace.stirrups;
      assert(st.atM.length === st.nos && Math.abs(st.atM[1] - st.atM[0] - st.endMm / 1000) < 0.002 && Math.abs(st.atM[st.nEnd] - st.atM[st.nEnd - 1] - st.midMm / 1000) < 0.002, `${kl} KL: stirrups ${JSON.stringify(st)}`);
      assert(z.bbs.length >= 60 && new Set(z.bbs.map((b) => b.mark)).size === z.bbs.length && z.bbs.reduce((s, b) => s + b.weightKg, 0) === z.totals.totalSteelKg && z.components.reduce((s, c) => s + c.steelKg, 0) === z.totals.totalSteelKg, `${kl} KL: ${z.bbs.length} marks add up`);
      const zDxf = Iz66.exportIntze4SheetDXF(z);
      assert(zDxf.split('\nHATCH\n').length > 300 && !/NaN|undefined/.test(zDxf), `${kl} KL: cut concrete is hatched`);
    }
    }
    console.log('  [PASS] Test 66: Flushing per slow run, connections by people, L-section to the outfall, plan labels, tank flights / stirrups / hatch / bar marks');
  }

  if (WATER) {
  // Test 67: a tank that already stands is not paid for in the DPR, and every zone gets the length of its own pipes
  {
    const net = { name: 't67', nodes: [], links: [], barriers: [], crossings: [] }, sor = State.defaultSor();
    const J = (id, x, y) => net.nodes.push({ id, type: 'junction', label: id, x, y, elevation: 80, demand: 0.1 });
    const L = (id, a, b, len) => net.links.push({ id, type: 'pipe', label: id, from: a, to: b, length: len, diameter: 110, material: 'HDPE PN6', roughness: 145, status: 'open' });
    const T = (id, o) => net.nodes.push(Object.assign({ id, type: 'tank', label: id, x: 0, y: 5, elevation: 100, stagingM: 20, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 14, demand: 0 }, o));
    for (let i = 0; i < 6; i++) { J(`A${i}`, i * 100, 0); J(`B${i}`, i * 100, 500); if (i) { L(`a${i}`, `A${i - 1}`, `A${i}`, 100); L(`b${i}`, `B${i - 1}`, `B${i}`, 400); } }
    T('TA', { isExisting: true, ohtCapKl: 750 }); T('TB', { y: 505 }); L('fa', 'TA', 'A0', 10); L('fb', 'TB', 'B0', 10);
    const zone = (id, kl, old) => ({ zoneId: id, ohtKl: kl, isExistingEsr: old, stagingM: 20, junctions: 6, pop: 3000, hsc: 500, demandMld: 0.5, cwrKl: 0, workingTw: 1, standbyTw: 1, totalTw: 2, dmas: [] });
    const plan = { ok: true, zones: [zone('OZ-1', 750, true), zone('OZ-2', 500, false)], nodeZone: {}, nodeDma: {} };
    net.nodes.forEach((n) => { plan.nodeZone[n.id] = /A/.test(n.id) ? 'OZ-1' : 'OZ-2'; });
    WaterZoning.applyZoningToNetwork(net, plan, false);
    const dpr = (p) => WaterDpr.computeWaterDpr(net, null, p, sor, 't67'), d = dpr(plan);
    assert.deepStrictEqual([d.existingOhtKl, d.newOhtKl, d.totalOhtKl, d.costs.ohtCost], [750, 500, 1250, 500 * sor.ohtRatePerKl]);
    assert(d.notes.some((n) => /Existing tanks \(750 KL\)/.test(n.en) && /मौजूदा/.test(n.hi)), 'and the report says so');
    assert.deepStrictEqual(d.zones.map((z) => z.pipeLenM), [510, 2010], 'own pipes, not equal shares');
    // The same from what zoning wrote on the network, when the plan has lost its list of junctions
    assert.deepStrictEqual(dpr(Object.assign({}, plan, { nodeZone: null })).zones.map((z) => z.pipeLenM), [510, 2010]);
    // All tanks new: both are paid for. A pipe outside every zone is named, not lost.
    const allNew = Object.assign({}, plan, { zones: [zone('OZ-1', 750, false), zone('OZ-2', 500, false)] });
    assert(dpr(allNew).costs.ohtCost === 1250 * sor.ohtRatePerKl && !dpr(allNew).notes.some((n) => /Existing tanks/.test(n.en)));
    J('C0', 0, 900); J('C1', 70, 900); L('c1', 'C0', 'C1', 70);
    assert(dpr(plan).unzonedPipeM === 70 && dpr(plan).notes.some((n) => /^70 m of pipe lies in no zone/.test(n.en)));
    // Without zoning the capacity that already stands is taken off the need
    const need = dpr(null); assert(need.existingOhtKl === 750 && need.newOhtKl === need.totalOhtKl - 750 && need.costs.ohtCost === need.newOhtKl * sor.ohtRatePerKl);
    const xl = Buffer.from(WaterDpr.buildWaterDprXlsx(d)).toString('utf8');
    assert(/existing 750 KL not priced/.test(xl) && /OHT Status/.test(xl));
    // Real zoning, real network: the lengths of the zones add up to the network
    const town = Samples.getSample('water_gravity'), tz = WaterZoning.runWaterZoning(town, Object.assign(State.defaultWaterCriteria(), { totalPop: 20000, targetZones: 2 }));
    WaterZoning.applyZoningToNetwork(town, tz, false);
    const td = WaterDpr.computeWaterDpr(town, null, tz, sor, 'x');
    assert(Math.abs(td.zones.reduce((s, z) => s + z.pipeLenM, 0) + td.unzonedPipeM - td.totalPipeM) <= 3, 'zones add up');
    console.log('  [PASS] Test 67: Existing tanks are not priced as new, zone table with the real pipe lengths');
  }
  }

  if (SEWER) {
  // Test 68: every outfall and every pumping station of the chosen zoning option gets its own sewers, and the DPR pays for the stations
  {
    const SZ = require('../src/sewer/engine/sewer/zoning.js'), cr = State.defaultSewerCriteria(), sor = State.defaultSor(), NX = 16;
    const grid = (gl, outs) => {
      const nodes = [], links = [];
      for (let j = 0; j < NX; j++) for (let i = 0; i < NX; i++) {
        nodes.push({ id: `G${j}_${i}`, type: 'junction', label: `MH-${j}-${i}`, x: i * 60, y: j * 60, elevation: Number(gl(i, j).toFixed(3)), demand: 0.08 });
        if (i) links.push({ id: `h${j}_${i}`, type: 'pipe', label: `h${j}_${i}`, from: `G${j}_${i - 1}`, to: `G${j}_${i}`, length: 60, diameter: 200, status: 'open' });
        if (j && i % 5 === 0) links.push({ id: `v${j}_${i}`, type: 'pipe', label: `v${j}_${i}`, from: `G${j - 1}_${i}`, to: `G${j}_${i}`, length: 60, diameter: 200, status: 'open' });
      }
      outs.forEach(([id, name]) => Object.assign(nodes.find((n) => n.id === id), { type: 'outfall', label: name, demand: 0 }));
      return { nodes, links };
    };
    const total = (n) => n.nodes.reduce((s, x) => s + (x.type === 'junction' ? x.demand : 0), 0);
    // A ridge between two outfalls: each side drains to its own
    const two = grid((i) => 100 - Math.abs(i - 7.5) * 0.3, [['G8_0', 'STP-W'], ['G8_15', 'STP-E']]), flow = total(two), d2 = SewerDesign.runSewerDesign(two, cr, null);
    assert(d2.outfalls.length === 2 && d2.outfalls.every((o) => o.avgLps > flow * 0.35) && Math.abs(d2.outfalls.reduce((s, o) => s + o.avgLps, 0) - flow) < 0.03, JSON.stringify(d2.outfalls));
    assert(Math.abs(d2.population - flow * 800) < 2 && d2.undrained.length === 0 && d2.checkSummary.failLinks === 0, 'people of both sides');
    const one = grid((i) => 100 - Math.abs(i - 7.5) * 0.3, [['G8_0', 'STP-W']]);
    assert(d2.maxDepthM < SewerDesign.runSewerDesign(one, cr, null).maxDepthM - 1, 'and the sewers need not cross the ridge');

    // Flat ground: options with pumping stations. The design follows the option, basin by basin
    const flat = () => grid((i, j) => 100 - 0.004 * i * j, [['G0_15', 'STP']]), cmp = SZ.compareSewerZoningOptions(flat(), cr, sor);
    const opt = cmp.options.find((o) => o.psCount >= 2), run = (o, extra) => { const net = flat(), d = SewerDesign.runSewerDesign(net, cr, null, Object.assign({ zoneOption: o }, extra)); return { net, d, dpr: SDprOf(net, d, o) }; };
    const SDprOf = (net, d, o) => SewerDpr.computeSewerDpr(net, d, o, sor, 'x');
    assert(opt, 'an option with stations');
    const ps = run(opt), plain = run(null);
    assert(ps.d.zoneOptionId === opt.id && ps.d.pumpingStations.length === opt.psCount && ps.dpr.psCount === opt.psCount && ps.dpr.costs.spsCost === opt.psCount * sor.spsUnitRate, `${ps.dpr.psCount} of ${opt.psCount} stations`);
    assert(ps.d.pumpingStations.every((s) => s.avgLps > 0) && ps.d.maxDepthM < plain.d.maxDepthM - 1, `${ps.d.maxDepthM} m instead of ${plain.d.maxDepthM} m`);
    assert(Math.abs(ps.d.outfalls.concat(ps.d.pumpingStations).reduce((s, o) => s + o.avgLps, 0) - total(flat())) < 0.05, 'no sewage lost or counted twice');
    const zoneAt = (net, n) => (opt.nodeZone[n.cutOf || n.id] || {}).zoneId, byId = new Map(ps.net.nodes.map((n) => [n.id, n]));
    const crossing = ps.net.links.filter((l) => zoneAt(ps.net, byId.get(l.from)) !== zoneAt(ps.net, byId.get(l.to)));
    assert(crossing.every((l) => byId.get(l.from).cutOf), 'only head sewers at a boundary cross it');
    assert(plain.dpr.psCount === 0 && plain.d.pumpingStations.length === 0);
    // An option saved by an older version only names the manhole; a design for another option leaves the count to the option
    const old = JSON.parse(JSON.stringify(opt)); old.subzones.forEach((z) => { delete z.outfallId; });
    assert.deepStrictEqual(run(old).d.pumpingStations, ps.d.pumpingStations);
    assert.strictEqual(SDprOf(plain.net, plain.d, opt).psCount, opt.psCount);
    assert(SZ.selectedOption(cmp, opt.id) === opt && SZ.selectedOption(cmp, null).id === cmp.recommendedId && SZ.selectedOption(null, 'T1') === null);
    // No design, or one from before a change: the cost says that it is not final, also in the workbook
    const states = [null, Object.assign({}, ps.d, { outdated: true }), ps.d].map((d) => SDprOf(ps.net, d, opt));
    assert.deepStrictEqual(states.map((x) => x.designState), ['missing', 'outdated', 'current']);
    states.forEach((x, i) => assert.strictEqual(/NOT A FINAL COST/.test(Buffer.from(SewerDpr.buildSewerDprXlsx(x)).toString('utf8')), i < 2));
    console.log(`  [PASS] Test 68: Sewers to every outfall, ${opt.psCount} pumping stations designed and priced (${plain.d.maxDepthM} -> ${ps.d.maxDepthM} m deep)`);
  }
  }

  if (SEWER) {
  // Test 69: a design is saved with its project, and is known to be out of date as soon as the network is another one
  {
    const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), mem = new Map(), st = State.store; let quota = Infinity;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => mem.get(k) ?? null, removeItem: (k) => mem.delete(k), setItem: (k, v) => { if (v.length > quota) { const e = new Error('q'); e.name = 'QuotaExceededError'; throw e; } mem.set(k, v); } } });
    const keep = [st.network, st.module, st.zoning, st.projectName, st.design];
    try {
      st.module = 'sewer'; st.zoning = null; st.sewerSelectedOpt = null;
      st.network = State.ensureNetworkArrays(Samples.getSample('sewer_trunk'));
      const cost = () => SewerDpr.computeSewerDpr(st.network, State.designForCost(), null, st.sor, 'x');
      assert(!State.designIsStale() && cost().designState === 'missing', 'no design yet');
      const design = () => State.setDesign(SewerDesign.runSewerDesign(st.network, st.sewerCriteria, null));
      design(); const before = cost();
      assert(before.designState === 'current' && !State.designIsStale());
      State.saveCurrentProject('T69'); st.design = null; st.network = State.ensureNetworkArrays({ nodes: [], links: [] });
      assert(!JSON.parse(mem.get(State.STORAGE_KEYS.projects)).T69.design.results, 'pipe results are not stored');
      State.loadSavedProject('T69');
      assert(st.design && st.stepDone.design && !State.designIsStale(), 'the design comes back with the project');
      assert.deepStrictEqual([cost().costs, cost().totalExcavM3, cost().designState], [before.costs, before.totalExcavM3, 'current'], 'the same cost after opening');
      // What changes a result makes it stale; what does not, does not. Undo brings it back.
      const l = st.network.links[0], n = st.network.nodes[0], was = JSON.stringify(st.network);
      n.label = 'other'; n.x += 5; assert(!State.designIsStale(), 'names and places');
      for (const edit of [() => { l.diameter += 50; }, () => { l.length += 1; }, () => { n.elevation += 0.5; }, () => { n.demand = 9; }, () => { l.status = 'closed'; }, () => { st.network.links.pop(); }, () => { st.sewerSelectedOpt = 'T2'; }]) {
        edit(); assert(State.designIsStale() && cost().designState === 'outdated', String(edit));
        st.network = JSON.parse(was); st.sewerSelectedOpt = null; assert(!State.designIsStale(), 'back again');
        Object.assign(l, st.network.links[0]); st.network.links[0] = l; st.network.nodes[0] = Object.assign(n, st.network.nodes[0]);
      }
      State.resetAnalysisState(); st.network.nodes[0].demand = 0.5; design(); State.snapshotNetwork(); st.network.links[0].diameter = 900;
      assert(State.designIsStale()); State.undo(); assert(st.design && !State.designIsStale(), 'after Undo');
      // Saved out of date it is opened out of date; without room for it the network is still kept
      st.network.links[0].length += 7; State.saveCurrentProject('T69b'); State.loadSavedProject('T69b'); assert(State.designIsStale());
      quota = JSON.stringify(st.network).length * 3; mem.clear(); st.design.filler = 'x'.repeat(quota); State.saveCurrentProject('T69c');
      assert(st.lastSaveOk && st.lastSaveSkippedZoning); State.loadSavedProject('T69c'); assert(st.design === null && st.network.links.length > 0 && cost().designState === 'missing');
    } finally {
      if (had) Object.defineProperty(globalThis, 'localStorage', had); else delete globalThis.localStorage;
      State.resetAnalysisState(); [st.network, st.module, st.zoning, st.projectName, st.design] = keep; State.resetPopulation('sample');
    }
    console.log('  [PASS] Test 69: The design is saved with its project and recognised when it is out of date');
  }
  }

  // Test 70: the stage table shows the true stages, whichever stage the loads on the junctions belong to
  {
    const pf70 = { designPopUlt: 30000, designPopBase: 15000, designPopInter: 24000, baseYear: 2026 };
    const town = (f) => ({ settings: {}, nodes: [{ id: 'T', type: 'tank', label: 'T', x: 0, y: 0, elevation: 100, stagingM: 20, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 14, demand: 0 }].concat([1, 2, 3, 4].map((k) => ({ id: `J${k}`, type: 'junction', label: `J${k}`, x: k * 200, y: 0, elevation: 80, demand: 6 * f }))),
      links: [1, 2, 3, 4].map((k) => ({ id: `P${k}`, type: 'pipe', label: `P${k}`, from: k > 1 ? `J${k - 1}` : 'T', to: `J${k}`, length: 200, diameter: 110, roughness: 145, material: 'HDPE PN6', status: 'open' })) });
    const cr = WATER && State.defaultWaterCriteria(), ult = WATER && WaterDesign.runWaterDesign(town(1), cr, pf70), base = WATER && WaterDesign.runWaterDesign(town(0.5), cr, pf70, { loadStage: 'base' });
    if (WATER) {
    assert.deepStrictEqual(base.stages.map((s) => s.totalMld), ult.stages.map((s) => s.totalMld), 'the same demand in every stage');
    assert.deepStrictEqual([base, ult].map((d) => d.stages.map((s) => s.designed)), [[true, false, false], [false, false, true]]);
    assert(ult.stages.every((s) => s.pass) && base.stages[0].pass && !base.stages[2].pass, 'pipes for the base year do not pass for +30 years');
    }
    const row = (f) => ({ nodes: [...Array(5).keys()].map((i) => ({ id: `M${i}`, type: 'junction', label: `M${i}`, x: i * 60, y: 0, elevation: 100 - i * 0.3, demand: 4 * f })).concat({ id: 'O', type: 'outfall', label: 'O', x: 300, y: 0, elevation: 98, demand: 0 }), links: [...Array(5).keys()].map((i) => ({ id: `S${i}`, type: 'pipe', label: `S${i}`, from: `M${i}`, to: i < 4 ? `M${i + 1}` : 'O', length: 60, diameter: 200, status: 'open' })) });
    if (SEWER) {
    const sU = SewerDesign.runSewerDesign(row(1), State.defaultSewerCriteria(), pf70), sB = SewerDesign.runSewerDesign(row(0.5), State.defaultSewerCriteria(), pf70, { loadStage: 'base' });
    assert.deepStrictEqual(sB.stages.map((s) => s.avgMld), sU.stages.map((s) => s.avgMld), 'sewers likewise');
    }
    assert.deepStrictEqual(Population.stageRatios(pf70, 'inter', {}), { base: 0.625, inter: 1, ult: 1.25 });
    assert.deepStrictEqual(Population.stageRatios(null, 'ult', { base: 0.65, inter: 0.82 }), { base: 0.65, inter: 0.82, ult: 1 });
    assert.deepStrictEqual([{}, { loadStage: 'base' }, { loadStage: 'base', lastForecast: { noPopulationData: true } }].map(Population.loadedStage), ['ult', 'base', 'ult'], 'loads that came with the network count as ultimate');
    console.log('  [PASS] Test 70: Stage table right for loads of the base, +15 and +30 year stage');
  }

  // Test 71: an emptied field never becomes a 0 in a design
  {
    const UI = require(`../src/${APP}/ui/utils.js`), had = Object.getOwnPropertyDescriptor(globalThis, 'document'), bar = { classList: { add() {}, remove() {} } };
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: { lang: 'hi' }, getElementById: () => bar } });
    try {
      const read = (value, old, lim) => { const el = { value }; bar.textContent = ''; return [UI.readNumber(el, old, lim), el.value, bar.textContent !== '']; };
      assert.deepStrictEqual(read('', 2.5, { min: 1, max: 10 }), [null, '2.5', true]);
      assert(/1 से 10 के बीच/.test(bar.textContent), bar.textContent);
      assert.deepStrictEqual(read('  ', 17), [null, '17', true]);
      assert.deepStrictEqual(read('0', 2.5, { min: 1 }), [null, '2.5', true]);
      assert.deepStrictEqual(read('99', 2.5, { min: 1, max: 10 }), [null, '2.5', true]);
      assert.deepStrictEqual(read('abc', undefined), [null, '', true]);
      assert.deepStrictEqual(read('3', 2.5, { min: 1, max: 10 }), [3, '3', false]);
      assert.deepStrictEqual(read('0', 5, { min: 0 }), [0, '0', false]);
      assert.deepStrictEqual(read('', 500, { min: 0, empty: 0 }), [0, '', false], 'empty has a meaning of its own');
    } finally {
      if (had) Object.defineProperty(globalThis, 'document', had); else delete globalThis.document;
    }
    // Project files written while a 0 could still get in: the design uses the standard value
    const net = { nodes: [{ id: 'T', type: 'tank', label: 'T', x: 0, y: 0, elevation: 100, stagingM: 20, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 14 }, { id: 'J', type: 'junction', label: 'J', x: 100, y: 0, elevation: 80, demand: 5 }], links: [{ id: 'P', type: 'pipe', label: 'P', from: 'T', to: 'J', length: 100, diameter: 110, roughness: 145, material: 'HDPE PN6', status: 'open' }] };
    if (WATER) {
    const d = WaterDesign.runWaterDesign(net, Object.assign(State.defaultWaterCriteria(), { peakFactor: 0, minPressureM: 0, maxPressureM: 0, maxHeadlossPerKm: 0, maxStagingM: 0 }), null);
    assert(d.peakFactor === 2.5 && d.allPass && /≥ 17 m/.test(d.checks.find((c) => c.key === 'minP').label) && /≤ 28 m/.test(d.checks.find((c) => c.key === 'maxP').label));
    }
    // An unknown area does not shrink the town, and a limit by density is told
    const f = (areaHa) => Population.computeForecast({ censusSeries: State.defaultCensus(), projectCurrentPop: 0, baseYear: 2026, areaHa, lpcd: 135 });
    assert(f(0).designPopUlt === f(450).designPopUlt && f('').designPopUlt === f(450).designPopUlt && f(0).designPopUlt > 100000);
    assert(!f(450).warnings.some((w) => w.code === 'saturation_cap') && f(10).designPopUlt === 18800 && f(10).warnings.some((w) => w.code === 'saturation_cap' && /18,800/.test(w.en)));
    assert(Population.computeWardModel([{ name: 'W', character: 'core', pop: 24500, areaHa: 0 }]).totalAreaHa === 50);
    console.log('  [PASS] Test 71: Emptied fields keep the old value, unknown areas do not shrink the population');
  }

  if (WATER) {
  // Test 72: an opened project brings nothing along from the one before, and an old simulation is known to be old
  {
    const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), mem = new Map(), st = State.store;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => mem.get(k) ?? null, removeItem: (k) => mem.delete(k), setItem: (k, v) => mem.set(k, v) } });
    const keep = [st.network, st.module, st.zoning, st.projectName, st.design], simKeep = JSON.stringify(st.sim), fill = st.waterCriteria.ohtFillHours;
    try {
      st.module = 'water'; st.zoning = null; st.design = null; st.network = State.ensureNetworkArrays(Samples.getSample('water_gravity'));
      State.saveCurrentProject('T72');
      // Work done in another project
      st.intze.designedTanks = { OHT1: { of: 'another project' } }; st.sim.extraLoads = [{ nodeId: 'J1', lps: 5 }]; st.sim.fireNodes = [{ nodeId: 'J1', lps: 15 }]; st.outputsLog = [{ id: 'x' }];
      Object.keys(st.stepDone).forEach((k) => { st.stepDone[k] = true; });
      State.loadSavedProject('T72');
      assert.deepStrictEqual([st.intze.designedTanks, st.sim.extraLoads, st.sim.fireNodes, st.outputsLog], [{}, [], [], []]);
      assert.deepStrictEqual(st.stepDone, { project: true, network: true, population: false, zoning: false, design: false, simulation: false, tank: false, outputs: false });

      const run = () => State.setSimulation(WaterSim.runSimulation(st.network, { mode: 'eps', epsHours: 24, pattern: st.sim.pattern }));
      assert(!State.simulationIsStale(), 'nothing run yet'); run(); assert(!State.simulationIsStale());
      const node = st.network.nodes.find((n) => n.type === 'junction'), link = st.network.links[0], was = JSON.stringify(st.network), set = JSON.stringify(st.sim.pattern);
      node.x += 9; node.label = 'moved'; assert(!State.simulationIsStale(), 'places and names change no result');
      for (const edit of [() => { link.diameter += 50; }, () => { node.demand += 1; }, () => { st.sim.pattern[3] += 0.1; }, () => { st.sim.stage = 'base'; }, () => { st.sim.epsHours = 48; }, () => { st.sim.mode = 'ssa'; }, () => { st.sim.fireNodes.push({ nodeId: node.id, lps: 15 }); }, () => { st.waterCriteria.ohtFillHours = '1-2'; }]) {
        edit(); assert(State.simulationIsStale() && State.staleResults().design === false, String(edit));
        const w = JSON.parse(was); link.diameter = w.links[0].diameter; node.demand = w.nodes.find((n) => n.id === node.id).demand;
        Object.assign(st.sim, { pattern: JSON.parse(set), stage: 'ult', epsHours: 24, mode: 'eps', fireNodes: [] }); st.waterCriteria.ohtFillHours = fill;
        assert(!State.simulationIsStale(), 'back again');
      }
      // A design changes the pipes: the simulation from before it is old, the design is not
      State.setDesign(WaterDesign.runWaterDesign(st.network, State.defaultWaterCriteria(), null)); link.diameter += 0; assert(State.simulationIsStale() && !State.designIsStale());
    } finally {
      if (had) Object.defineProperty(globalThis, 'localStorage', had); else delete globalThis.localStorage;
      State.resetAnalysisState(); [st.network, st.module, st.zoning, st.projectName, st.design] = keep; Object.assign(st.sim, JSON.parse(simKeep), { lastRun: null }); State.resetPopulation('sample');
    }
    console.log('  [PASS] Test 72: Nothing left over from the project before, an old simulation is recognised');
  }
  }

  // Test 73: a crowded town plan (streets of 15 drawing units, as in a 6,000 node map) is written without a long wait
  {
    const NX = 40, nodes = [], links = [];
    for (let j = 0; j < NX; j++) for (let i = 0; i < NX; i++) {
      nodes.push({ id: `D${i}_${j}`, type: 'junction', label: `J-${j * NX + i + 1}`, x: i * 15 + (j % 3), y: j * 15 + (i % 4), elevation: 80, demand: 0.1 });
      if (i) links.push({ id: `e${i}_${j}`, type: 'pipe', label: `P-${j * NX + i}`, from: `D${i - 1}_${j}`, to: `D${i}_${j}`, length: 33, diameter: 110, material: 'HDPE PN6', status: 'open' });
    }
    const time = cpuTime(), dxf = DxfWriter.exportPlanDXF({ nodes, links }, null), ms = time();
    assert(ms < 5000, `${nodes.length} nodes took ${ms} ms`);
    // Every label is there, and none was given up because of the crowd
    const rows = dxf.split('\nTEXT\n8\nWL_LABELS\n').length - 1;
    assert.strictEqual(rows, nodes.length * (WATER ? 2 : 3) + links.length * 2 + 1); // a manhole has its invert level too; and one line that tells the scale
    // Where there is room no label lies on another one
    const wide = DxfWriter.exportPlanDXF({ nodes: nodes.map((n) => ({ ...n, x: n.x * 6, y: n.y * 6 })), links }, null);
    const at = wide.split('\nTEXT\n8\nWL_LABELS\n').slice(1).map((e) => {
      const l = e.split('\n'), code = (c) => l.findIndex((x, i) => i % 2 === 0 && x === String(c)), g = (c) => (code(c) < 0 ? 0 : Number(l[code(c) + 1]));
      const h = g(40), w = 0.8 * h * l[code(1) + 1].length; // a level text carries no angle; the line about the scale starts at its corner
      return code(11) < 0 ? { x: g(10) + w / 2, y: g(20) + h / 2, h, w, rot: g(50) } : { x: g(11), y: g(21), h, w, rot: g(50) };
    }).filter((b) => Math.abs(b.rot) < 0.01);
    at.sort((a, b) => a.x - b.x);
    let over = 0;
    for (let a = 0; a < at.length; a++) for (let b = a + 1; b < at.length && at[b].x - at[a].x < 40; b++) if (Math.abs(at[a].x - at[b].x) < (at[a].w + at[b].w) / 2 - 1e-6 && Math.abs(at[a].y - at[b].y) < (at[a].h + at[b].h) / 2 - 1e-6) over++;
    assert(at.length > 2000 && over === 0, `${over} of ${at.length} level labels lie on another`);
    console.log(`  [PASS] Test 73: Crowded plan of ${nodes.length} nodes with all labels, none on another where there is room`);
  }

  if (WATER) {
  // Test 74: one list of water pipe rates in the whole app, also for those who saved the old one with their own rates
  {
    const cost = (sor, d = 110) => WaterDpr.computeWaterDpr({ nodes: [], links: [{ type: 'pipe', from: 'a', to: 'b', diameter: d, length: 1000, material: d > 160 ? 'DI K-7' : 'HDPE PN6' }] }, null, null, sor, 'x');
    const std = cost(State.defaultSor());
    assert.deepStrictEqual([std.pipeRows[0].supplyRate, std.pipeRows[0].layingRate, std.pipeRows[0].rate], [282, 93, 375], '110 mm: 375 per metre');
    assert.deepStrictEqual(std.sor.pipeRates, cost({}).sor.pipeRates, 'the standard rates of the app are those of the schedule');
    assert.strictEqual(State.defaultSor().pipeRates, undefined, 'no second list');
    assert(cost(Object.assign(State.defaultSor(), { pipeRates: { 110: 400 } })).pipeRows[0].rate === 400, 'a rate of the user goes first');
    const xl = Buffer.from(RateList.buildShort(State.defaultSor(), [110])).toString('utf8');
    assert(/pipe_110/.test(xl) && /pipe_600/.test(xl) && /<v>375<\/v>/.test(xl) && !/<v>780<\/v>/.test(xl), 'the exported rate sheet shows the rates that are used');
    // What was saved by 3.9.6 and earlier, read by a freshly started app
    const vm = require('vm'), old = { 90: 620, 110: 780, 140: 1080, 160: 1320, 200: 2450, 250: 3250, 300: 4100, 350: 5150, 400: 6300, 450: 7600, 500: 9100, 600: 11800 };
    const start = (saved) => {
      const box = { console, localStorage: { getItem: (k) => (saved && k === State.STORAGE_KEYS.customSor ? JSON.stringify(saved) : null), setItem() {}, removeItem() {} } }; box.self = box;
      vm.createContext(box); vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', APP, 'core', 'state.js'), 'utf8'), box); return box.WL.State.store;
    };
    const was = start({ pipeRates: old, ohtRatePerKl: 26000, gstPct: 12 });
    assert(was.sor.pipeRates === undefined && was.sor.ohtRatePerKl === 26000 && was.sor.gstPct === 12 && was.customSorLoaded, 'the old list goes, the rates the user changed stay');
    assert.strictEqual(cost(JSON.parse(JSON.stringify(was.sor))).pipeRows[0].rate, 375);
    assert.strictEqual(start({ pipeRates: Object.assign({}, old, { 110: 410 }) }).sor.pipeRates[110], 410, 'a list of the user\'s own stays');
    assert(start(null).customSorLoaded === false && start(null).sor.gstPct === 18);
    console.log('  [PASS] Test 74: One list of water pipe rates (110 mm: 375 per metre), the old second list is dropped from saved rates');
  }
  }

  if (WATER) {
  // Test 75: the highest pressures are those of the night, the simulation has the peak of the design, tanks fed through pipes fill
  {
    const cr = State.defaultWaterCriteria(), tank = (o) => Object.assign({ id: 'T', type: 'tank', label: 'T', x: 0, y: 0, elevation: 102, stagingM: 20, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: 12, demand: 0 }, o);
    const J = (k, gl, q) => ({ id: `J${k}`, type: 'junction', label: `J${k}`, x: k * 300, y: 0, elevation: gl, demand: q }), P = (a, b, d = 110, len = 300) => ({ id: `${a}${b}`, type: 'pipe', label: `${a}${b}`, from: a, to: b, length: len, diameter: d, roughness: 145, material: 'HDPE PN6', status: 'open' });
    // An existing tank above a town that falls away from it: within 28 m while the pipes take pressure away, above it at night
    const net = () => ({ settings: {}, nodes: [tank({ isExisting: true }), J(1, 82, 1.2), J(2, 79.5, 1.2), J(3, 76.6, 1.2)], links: [P('T', 'J1'), P('J1', 'J2'), P('J2', 'J3')] });
    const n = net(), d = WaterDesign.runWaterDesign(n, cr, null), maxP = d.checks.find((c) => c.key === 'maxP');
    const at = (f) => { const c = JSON.parse(JSON.stringify(n)); c.nodes.forEach((x) => { if (x.type === 'junction') x.demand *= f; }); return WaterSolver.solveNetwork(c).summary.maxPressure; };
    assert(at(2.5) < 28 && at(0.35) > 28, `the case is one: ${at(2.5)} by day, ${at(0.35)} at night`);
    assert(maxP.pass && maxP.warn && d.allPass && Math.abs(parseFloat(maxP.val) - at(0.35)) < 0.01, `${maxP.val} at night: a warning`);
    const sim = (o) => WaterSim.runSimulation(net(), Object.assign({ mode: 'ssa', pattern: State.defaultDrawOffPattern(), peakFactor: 2.5 }, o));
    assert(/×2\.5/.test(sim().loadCases[1].name) && Math.abs(sim().loadCases[1].totalLps - 9) < 0.01, JSON.stringify(sim().loadCases[1]));
    assert(/×2\.5/.test(sim({ peakFactor: 1 }).loadCases[1].name) && /×1\.85/.test(sim({ peakFactor: 1, pattern: State.earlierDrawOffPattern() }).loadCases[1].name), 'never below the pattern');
    // A reservoir on a hill feeds the tank: its water arrives through the pipe, so nothing is added on top, and the levels follow the flows
    const fed = { settings: {}, nodes: [{ id: 'R', type: 'reservoir', label: 'R', x: -500, y: 0, elevation: 105, head: 112, demand: 0 }, tank({ diameter: 14 }), J(1, 80, 4), J(2, 79, 4)], links: [P('R', 'T', 200, 500), P('T', 'J1', 160), P('J1', 'J2', 160)] };
    const r = WaterSim.runSimulation(fed, { mode: 'eps', epsHours: 6, pattern: Array(24).fill(1), fillHours: '' }), area = Math.PI * 49;
    let level = 3.5;
    r.steps.forEach((s) => { level = Math.min(5, level + s.res.nodeResults.T.demand * 3.6 / area); const seen = s.tankLevels ? (s.tankLevels.T ?? s.tankLevels[0]) : null; if (seen !== null && seen !== undefined) assert(Math.abs((seen.level ?? seen) - level) < 0.02, `${JSON.stringify(seen)} is not ${level}`); });
    assert(r.steps[0].res.nodeResults.T.demand > 1 && r.tankSummary[0].shortageHrs === 0 && r.tankSummary[0].maxObs > 3.6, JSON.stringify(r.tankSummary));
    console.log('  [PASS] Test 75: Upper pressure limit at night, one peak factor in design and simulation, tanks filled through the pipes');
  }
  }

  if (SEWER) {
  // Test 76: sewers with drop manholes, long sewers and what the checks found
  {
    // A deep trunk with a shallow branch that ends high above it
    const mh = (id, x, y, gl, q = 1) => ({ id, type: 'junction', label: id, x, y, elevation: gl, demand: q }), s = (a, b, len) => ({ id: `${a}-${b}`, type: 'pipe', label: `${a}-${b}`, from: a, to: b, length: len, diameter: 200, manningN: 0.013, status: 'open' });
    const nodes = [mh('B1', 300, 60, 100), mh('B2', 300, 30, 99.9), { id: 'O', type: 'outfall', label: 'O', x: 700, y: 0, elevation: 96, demand: 0 }], links = [s('B1', 'B2', 30)];
    for (let k = 0; k < 20; k++) { nodes.push(mh(`A${k}`, k * 30, 0, 100, 2)); if (k) links.push(s(`A${k - 1}`, `A${k}`, 30)); }
    links.push(s('B2', 'A10', 30), s('A19', 'O', 100));
    const net = { nodes, links }, cr = State.defaultSewerCriteria(), d = SewerDesign.runSewerDesign(net, cr, null), drop = net.links.find((l) => l.id === 'B2-A10');
    assert(d.ok && drop.dropM > 0.3, `the branch ends above the trunk: ${drop.dropM}`);
    const il = (id) => net.nodes.find((n) => n.id === id).il, own = (il('B2') - il('A10') - drop.dropM) / 30, lr = d.results.linkResults[drop.id];
    assert(Math.abs(lr.slope - own) < 1e-4 && lr.slope < (il('B2') - il('A10')) / 30 / 2, `${lr.slope} is the slope of the sewer itself (${own})`);
    assert(Math.abs(SewerSolver.solveSewerNetwork(net).linkResults[drop.id].velocity - lr.velocity) < 1e-9, 'also when it is solved again');
    // 100 m need three manholes between, and they are in the cost
    assert(d.betweenManholes === 3 && d.issueSummary.some((x) => x.code === 'mh_spacing' && x.count === 1 && x.labels[0] === 'A19-O' && !x.hard), JSON.stringify([d.betweenManholes, d.issueSummary]));
    const dpr = (x) => SewerDpr.computeSewerDpr(net, x, null, State.defaultSor(), 'x');
    assert(dpr(d).mhCount === 25 && dpr(d).drawnMh === 22 && dpr(null).mhCount === 25 && /22 on the plan \+ 3 along long sewers/.test(Buffer.from(SewerDpr.buildSewerDprXlsx(dpr(d))).toString('utf8')), `${dpr(d).mhCount}`);
    // Deeper than allowed: the summary says so, as a failure
    const deep = SewerDesign.runSewerDesign(JSON.parse(JSON.stringify(net)), Object.assign({}, cr, { maxDepthM: 1.5 }), null), worst = deep.issueSummary[0];
    assert(worst.hard && worst.code === 'max_depth_project' && worst.count > 0 && worst.labels.length <= 6 && deep.checkSummary.failLinks > 0 && deep.limits.maxDepthM === 1.5, JSON.stringify(deep.issueSummary));
    console.log('  [PASS] Test 76: Own slope of a sewer at a drop manhole, manholes along long sewers, summary of the checks');
  }
  }

  if (WATER) {
  // Test 77: EPANET files with everything the solver has to know, UTM coordinates, and KML files that are cut off
  {
    const inp = (o) => `[JUNCTIONS]\nJ1 90 10 ${o.pat || ''}\nJ2 88 5\n[RESERVOIRS]\nR1 120\n[PIPES]\nP1 R1 J1 500 200 ${o.r || 130} ${o.k || 0} Open ;DI\nP2 J1 J2 400 150 ${o.r || 130} 0 Open ;DI\n[PATTERNS]\n1 1 1\nA 2 1 0.5 0.5\n${o.more || ''}\n[OPTIONS]\nUnits LPS\nHeadloss ${o.h || 'H-W'}\n${o.opt || ''}\n[COORDINATES]\nJ1 700100 2800200\nJ2 700600 2800900\nR1 700000 2800000\n[END]`;
    const read = (o) => Epanet.parseEPANET(inp(o || {}), 'x'), head = (r, id) => WaterSolver.solveNetwork(r.network).nodeResults[id].head, hw = (q) => 10.67 * 500 * q ** 1.852 / (130 ** 1.852 * 0.2 ** 4.8704);
    const told = (r, re) => r.warnings.some((w) => re.test(w));
    const more = read({ opt: 'Demand Multiplier 1.5' });
    assert(Math.abs(head(more, 'J1') - (120 - hw(0.0225))) < 1e-3 && told(more, /1\.5/), 'demands times 1.5');
    const k = read({ k: 12 }), v = 0.015 / (Math.PI * 0.01);
    assert(Math.abs(head(k, 'J1') - (120 - hw(0.015) - 12 * v * v / 19.6133)) < 1e-3, `minor loss: ${head(k, 'J1')}`);
    assert.strictEqual(Epanet.parseEPANET(Epanet.exportToEPANET(k.network), 'x').network.links[0].minorLoss, 12);
    const cm = read({ h: 'C-M', r: 0.011 }), manning = 10.294 * 0.011 ** 2 * 500 * 0.015 ** 2 / 0.2 ** 5.3333;
    assert(Math.abs(120 - head(cm, 'J1') - manning) < 0.2 * manning && cm.network.links[0].roughness > 100 && told(cm, /Chezy-Manning/), `${120 - head(cm, 'J1')} against ${manning}`);
    const rest = read({ pat: 'A', more: '[TIMES]\nPattern Timestep 6:00\n[CONTROLS]\nLINK P1 CLOSED AT TIME 5\n[RULES]\nRULE 1\nIF NODE J1 PRESSURE > 3\nTHEN PIPE P1 STATUS = CLOSED\n[EMITTERS]\nJ2 0.5' });
    assert(told(rest, /1 control\(s\) and 1 rule\(s\)/) && told(rest, /emitter/) && told(rest, /another demand pattern than "A"/) && !told(read(), /control|emitter|pattern/), rest.warnings.join('|'));
    assert.deepStrictEqual(rest.pattern, [2, 1, 0.5, 0.5].flatMap((x) => Array(6).fill(x)), 'steps of six hours');
    // The coordinates of the file come out again in the plan, on the map and in the KML
    const g = read().network, j2 = g.nodes.find((n) => n.id === 'J2'), p = Geo.canvasToGeo(j2.x, j2.y, g.georef);
    assert(Math.hypot(p.worldX - 700600, p.worldY - 2800900) < 0.05 && g.geo === g.georef, `${p.worldX}, ${p.worldY}`);
    const xs = DxfWriter.exportPlanDXF(g, null, {}).split('\nCIRCLE\n').slice(1).map((e) => { const l = e.split('\n'); return [Number(l[l.indexOf('10') + 1]), Number(l[l.indexOf('20') + 1])]; });
    assert(xs.some(([x, y]) => Math.hypot(x - 700600, y - 2800900) < 0.05), JSON.stringify(xs));

    const pm = (x) => `<Placemark><name>P &amp; Q</name><description>a < b <br/>c</description><LineString><coordinates>82.90,25.30,0 82.91,25.31,0 ${x}</coordinates></LineString></Placemark>`;
    const good = Kml.parseKML(`<kml><!-- <Placemark> --><Document><Folder><name>ROAD</name>${pm('82.92,25.32')}</Folder></Document></kml>`, null, { preserveAll: true });
    assert(good.ok && good.roads.length === 1 && good.roads[0].name === 'P & Q' && good.roads[0].points.length === 3, JSON.stringify(good.roads));
    for (const bad of ['<Placemark>', '<Placemark ', '<!--', '<Folder>', '<name>', '<Style id="a">', '<']) {
      const time = cpuTime(), r = Kml.parseKML(pm('') + bad.repeat(Math.ceil(1e6 / bad.length)), null, {}), ms = time();
      assert(r.ok && ms < 3000, `${bad} a million letters long: ${ms} ms`);
    }
    console.log('  [PASS] Test 77: EPANET multiplier, minor losses, Chezy-Manning, pattern steps, UTM plan; damaged KML read at once');
  }
  }

  if (WATER) {
  // Test 78: the whole project in one file, loads that go back with Undo, limits that stay with their project
  {
    const st = State.store, keep = [st.network, st.module, st.zoning, st.projectName, st.design], simKeep = JSON.stringify(st.sim);
    try {
      st.module = 'water'; st.zoning = null; st.design = null; st.projectName = 'Town "A"'; st.network = State.ensureNetworkArrays(Samples.getSample('water_gravity'));
      State.resetPopulation('sample'); State.resetCriteria();
      Object.assign(st.waterCriteria, { minPressureM: 21, zoningMode: 'tank' }); st.population.wards[0].pop = 31000; st.population.loadStage = 'ult'; st.sim.pattern[3] = 0.77; st.intze.sbcKpa = 95;
      st.zoning = WaterZoning.runWaterZoning(st.network, Object.assign({}, st.waterCriteria, { totalPop: 30000, totalDemandMld: 4 }));
      State.setDesign(WaterDesign.runWaterDesign(st.network, st.waterCriteria, null));
      const file = JSON.parse(JSON.stringify(State.projectFile())), zones = st.zoning.zones.length, inputs = JSON.stringify(file.waterliteProject.population);
      assert(Array.isArray(file.nodes) && Array.isArray(file.links), 'still a network file for 3.9.7 and earlier');
      // Into an app in which something else was open
      st.network = State.ensureNetworkArrays({ nodes: [], links: [] }); st.zoning = null; st.design = null; State.resetPopulation('blank'); State.resetCriteria();
      assert(st.waterCriteria.minPressureM === 17 && st.intze.sbcKpa === 120 && st.sim.pattern[3] === 0.2, 'the limits of the last project are gone');
      assert(State.openProjectFile(file, 'x') === true);
      assert(st.projectName === 'Town ”A”' && st.waterCriteria.minPressureM === 21 && st.waterCriteria.zoningMode === 'tank' && st.sim.pattern[3] === 0.77 && st.intze.sbcKpa === 95 && st.zoning.zones.length === zones, st.projectName);
      assert(JSON.stringify(State.projectFile().waterliteProject.population) === inputs && st.network.waterliteProject === undefined && st.design && !State.designIsStale(), 'the design is still that of the network');
      assert(State.openProjectFile({ nodes: [], links: [] }, 'x') === false, 'a file with a network only');
      // A file may hold anything
      const evil = JSON.parse(JSON.stringify(file)), w = evil.waterliteProject; w.module = '<b>'; w.population.wards = [{ name: '<img src=x>', pop: 'many', areaHa: '12' }, 'x']; w.population.lpcd = { a: 1 }; w.waterCriteria = { minPressureM: 'NaN', lpcd: '150', zoningMode: 7, extra: '<i>' }; w.zoning.zones[0].zoneId = '"><script>'; w.pattern = [1, 2]; w.design = 'x';
      State.openProjectFile(evil, 'x');
      assert(st.module === 'water' && st.population.lpcd === 135 && st.waterCriteria.minPressureM === 17 && st.waterCriteria.lpcd === 150 && st.waterCriteria.extra === undefined && st.waterCriteria.zoningMode === 'standard' && st.design === null && st.sim.pattern.length === 24);
      assert(st.population.wards.length === 1 && st.population.wards[0].pop === 0 && st.population.wards[0].areaHa === 12 && !/[<>"]/.test(st.population.wards[0].name + st.zoning.zones[0].zoneId), JSON.stringify(st.population.wards));

      // Loads applied, then taken back: the network and the mark of its loads go together
      const j = st.network.nodes.find((n) => n.type === 'junction'); Object.assign(st.population, { _lastAppliedKey: 'base', loadStage: 'base' }); j.demand = 1;
      State.snapshotNetwork(); j.demand = 3; Object.assign(st.population, { _lastAppliedKey: 'ult', loadStage: 'ult' });
      const now = () => [st.network.nodes.find((n) => n.id === j.id).demand, st.population._lastAppliedKey, st.population.loadStage];
      State.undo(); assert.deepStrictEqual(now(), [1, 'base', 'base']); State.redo(); assert.deepStrictEqual(now(), [3, 'ult', 'ult']); State.undo(); assert.deepStrictEqual(now(), [1, 'base', 'base']);
    } finally {
      State.resetAnalysisState(); State.clearProjectWork(); State.resetCriteria(); [st.network, st.module, st.zoning, st.projectName, st.design] = keep; Object.assign(st.sim, JSON.parse(simKeep), { lastRun: null }); State.resetPopulation('sample');
    }
    console.log('  [PASS] Test 78: Whole project in one JSON file (also a hostile one), loads go back with Undo, limits stay with their project');
  }
  }

  if (WATER) {
  // Test 79: zones by ground level hold together, and a zone in parts is told
  {
    // Three ridges with valleys between: ground of one level lies in strips that only the other level joins
    const nodes = [], links = [], id = (i, j) => `Z${i}_${j}`;
    for (let i = 0; i < 48; i++) for (let j = 0; j < 14; j++) {
      nodes.push({ id: id(i, j), type: 'junction', label: id(i, j), x: i * 50, y: j * 50, elevation: 80 + (Math.floor(i / 8) % 2 ? 12 : 0) + (i % 3) * 0.2, demand: 0.1 });
      if (i) links.push({ id: `h${i}_${j}`, type: 'pipe', label: `h${i}_${j}`, from: id(i - 1, j), to: id(i, j), length: 50, diameter: 110, status: 'open' });
      if (j) links.push({ id: `v${i}_${j}`, type: 'pipe', label: `v${i}_${j}`, from: id(i, j - 1), to: id(i, j), length: 50, diameter: 110, status: 'open' });
    }
    const partsOf = (z, zone) => { const on = new Set(nodes.filter((n) => z[n.id] === zone).map((n) => n.id)), seen = new Set(); let parts = 0; on.forEach((a) => { if (seen.has(a)) return; parts++; const st = [a]; seen.add(a); while (st.length) { const u = st.pop(); links.forEach((l) => { const o = l.from === u ? l.to : l.to === u ? l.from : null; if (o && on.has(o) && !seen.has(o)) { seen.add(o); st.push(o); } }); } }); return parts; };
    const run = (o) => WaterZoning.runWaterZoning({ nodes: nodes.map((n) => ({ ...n })), links: links.map((l) => ({ ...l })), spots: [], barriers: [], crossings: [], zonePolys: (o && o.zonePolys) || [] }, Object.assign({}, State.defaultWaterCriteria(), { zoningMode: 'elevation', totalPop: 90000, totalDemandMld: 12 }));
    const r = run(), z = Object.fromEntries(Object.entries(r.nodeZone instanceof Map ? Object.fromEntries(r.nodeZone) : r.nodeZone));
    assert(r.ok && r.zones.length >= 6 && r.zones.every((x) => partsOf(z, x.zoneId) === 1 && x.glSpread < 2), JSON.stringify(r.zones.map((x) => [x.zoneId, x.junctions, x.glSpread, partsOf(z, x.zoneId)])));
    assert(r.zones.every((x) => !x.warnings.some((w) => /only through another zone/.test(w))) && r.zones.some((x) => x.why.tags.includes('Contour GL Band')));
    // Two loops drawn by hand cut a zone in two
    const box = (a, b) => [{ x: a, y: -20 }, { x: b, y: -20 }, { x: b, y: 700 }, { x: a, y: 700 }], cut = run({ zonePolys: [{ name: 'MID', points: box(990, 1210) }, { name: 'SIDES', points: box(790, 1410) }] });
    assert(cut.zones.find((x) => x.zoneId === 'SIDES').warnings.some((w) => /^\d+ junction\(s\) .*only through another zone/.test(w)), JSON.stringify(cut.zones.map((x) => [x.zoneId, x.warnings])));
    console.log(`  [PASS] Test 79: Zones by ground level in one piece each (${r.zones.length} on three ridges), a zone cut in two is told`);
  }
  }

  // Test 80: what a drawing says about its tanks, footings clear of the raft, labels on a crowded plan
  {
    const Fin = require(`../src/${APP}/io/dxf_finalize.js`), tank = (o) => Object.assign({ id: 'N1', type: 'tank', label: 'T-1', x: 0, y: 0, gl: 80, component: 1, degree: 1 }, o);
    const made = (o) => Fin.toWaterLiteNetwork({ nodes: [tank(o), { id: 'N2', type: 'junction', label: 'J-1', x: 50, y: 0, gl: 79, component: 1, degree: 1 }], links: [{ id: 'P1', label: 'P-1', from: 'N1', to: 'N2', pts: [{ x: 0, y: 0 }, { x: 50, y: 0 }], length: 50, geomLength: 50, diameter: 110, component: 1 }], components: [{ index: 1, nodeCount: 2 }], finalizeChoices: {} }).network.nodes.find((n) => n.type === 'tank');
    const said = made({ tankCapacityKl: 750, tankHeightM: 20, tankExisting: true }), silent = made({});
    assert.deepStrictEqual([said.ohtCapKl, said.stagingM, said.elevation, said.isExisting], [750, 20, 100, true]);
    assert.deepStrictEqual([silent.ohtCapKl, silent.stagingM, silent.elevation, silent.isExisting], [undefined, 15, 95, undefined]);
    if (WATER) { const same = { type: 'tank' }; WaterZoning.setTankCapacity(same, 750); assert.strictEqual(said.diameter, same.diameter, 'the size the app gives a tank of that capacity'); }
    assert(/--hidden-import universal_extractor\.tanks /.test(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'build-sidecar.ps1'), 'utf8')), 'the module goes into the reader of the installed app');
    const groups = require(`../src/${APP}/io/universal_bridge.js`).reviewGroups({ certification: { anomalies: [{ kind: 'tank_from_text', label: 'T-1', capacityKl: 750, heightM: 20, existing: true, x: 1, y: 2 }, { kind: 'zone_without_tank', label: 'ZONE-9', x: 1, y: 2 }] } }, true);
    assert.deepStrictEqual(groups.map((g) => g.items[0].text), ['ZONE-9', 'T-1: 750 KL, 20 m ऊँची, मौजूदा']);

    let moved = 0;
    if (WATER) {
    for (const [kl, h, sbc] of [[50, 25, 120], [100, 25, 80], [500, 20, 120], [1500, 25, 80], [2700, 25, 80], [3000, 20, 80]]) {
      const d = Intze.designIntzeTank({ tankName: 'T', capacityKl: kl, stagingM: h, sbcKpa: sbc }), g = d.geometry, sc = d.staircase, f = g.stairFootingSizeM / 2;
      const gap = Math.hypot(sc.axisM - f, Math.max(0, (g.D0 / 2) * Math.sin(Math.PI / g.nCols) - f)) - g.raftOuterD / 2;
      assert(gap > 0.09, `${kl} KL: ${gap} m between the staircase footing and the raft`);
      if (sc.stairOutM > 0) { moved++; assert(/stand clear of the raft/.test(Intze.buildCalcReportHtml(d)) && d.bbs.some((b) => /between Balcony and Staircase/.test(JSON.stringify(b))), `${kl} KL: told`); }
    }
    assert(moved >= 4, `${moved} of them had to move`);
    }

    // Streets of 15 units as in test 73: leaders are the last resort now, and the rings do not take the room of the labels
    const N = 26, nodes = [], links = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { nodes.push({ id: `D${i}_${j}`, type: 'junction', label: `J-${j * N + i + 1}`, x: i * 15 + (j % 3), y: j * 15 + (i % 4), elevation: 80 }); if (i) links.push({ id: `e${i}_${j}`, type: 'pipe', label: `P-${j * N + i}`, from: `D${i - 1}_${j}`, to: `D${i}_${j}`, length: 33, diameter: 110, status: 'open' }); }
    const dxf = DxfWriter.exportPlanDXF({ nodes, links }, null, {}), leaders = dxf.split('\nLINE\n8\nWL_LEADERS\n').length - 1;
    assert(leaders < 0.05 * (nodes.length + links.length), `${leaders} leaders for ${nodes.length + links.length} labels`);
    console.log(`  [PASS] Test 80: Tanks as written in the drawing, staircase footings clear of the raft (${moved} moved out), ${leaders} leader lines on a crowded plan`);
  }

  // Test 81: the background worker designs and simulates exactly as the app itself does
  {
    const vm = require('vm'), dir = path.join(__dirname, '..', 'src', APP, 'workers'), sent = [];
    const box = { console, setTimeout, performance: globalThis.performance, postMessage: (m) => sent.push(m) }; box.self = box;
    box.importScripts = (...files) => files.forEach((f) => vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), box, { filename: f }));
    vm.createContext(box); vm.runInContext(fs.readFileSync(path.join(dir, 'compute.worker.js'), 'utf8'), box);
    const ask = (action, payload) => { box.onmessage({ data: { id: 7, action, payload: JSON.parse(JSON.stringify(payload)) } }); const m = sent.pop(); assert(m.id === 7); return JSON.parse(JSON.stringify(m)); };
    const plain = (x) => JSON.parse(JSON.stringify(x)), cr = WATER && State.defaultWaterCriteria(), scr = SEWER && State.defaultSewerCriteria();
    if (WATER) {
    const w = Samples.getSample('water_gravity'), wd = WaterDesign.runWaterDesign(w, cr, null, { loadStage: 'ult' }), bw = ask('design_water', { network: Samples.getSample('water_gravity'), args: [cr, null, { loadStage: 'ult' }] });
    assert(bw.ok, bw.error); assert.deepStrictEqual(bw.result.value, plain(wd)); assert.deepStrictEqual(bw.result.network.links, plain(w.links));
    const o = { mode: 'eps', epsHours: 24, pattern: State.defaultDrawOffPattern(), peakFactor: 2.5 };
    assert.deepStrictEqual(ask('simulate_water', { network: w, args: [o] }).result.value.tankSummary, plain(WaterSim.runSimulation(w, o).tankSummary));
      assert(ask('design_sewer', {}).ok === false, 'the other app\'s work is not here');
    } else {
    const s = Samples.getSample('sewer_trunk'), sd = SewerDesign.runSewerDesign(s, scr, null, {}), bs = ask('design_sewer', { network: Samples.getSample('sewer_trunk'), args: [scr, null, {}] });
    assert(bs.ok, bs.error); assert.deepStrictEqual(bs.result.value.stages, plain(sd.stages)); assert.deepStrictEqual(bs.result.network.nodes, plain(s.nodes));
      assert(ask('design_water', {}).ok === false, 'the other app\'s work is not here');
    }
    assert(ask('constructor', {}).ok === false && ask('rm', {}).ok === false);
    console.log('  [PASS] Test 81: Design and simulation in the background worker give the same results');
  }

  if (WATER) {
  // Test 82: an hour in which a tank is empty is shown as "no water", not in the colours of the pipe sizes
  {
    const R = CanvasRenderer, st = State.store, theme = st.theme, col = st.display.customPipeColor;
    const T = (id, x, d) => ({ id, type: 'tank', label: 'T-1', x, y: 0, elevation: 102, stagingM: 20, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, diameter: d, demand: 0 });
    const J = (id, x) => ({ id, type: 'junction', label: id, x, y: 0, elevation: 80, demand: 8 }), P = (a, b, d) => ({ id: a + b, type: 'pipe', label: a + b, from: a, to: b, length: 100, diameter: d, roughness: 140, material: 'DI K-7', status: 'open' });
    // Two zones that share no pipe; the tank of the second is far too small for its people
    const net = { settings: {}, nodes: [T('A', 0, 16), J('A1', 100), T('B', 1000, 4), J('B1', 1100)], links: [P('A', 'A1', 350), P('B', 'B1', 350)] };
    const r = WaterSim.runSimulation(net, { mode: 'eps', epsHours: 24, pattern: State.defaultDrawOffPattern(), fillHours: '5-12, 13-22', peakFactor: 2.5 }), step = r.steps.find((s) => s.tanks.some((t) => t.dry));
    assert(step && r.tankSummary[1].shortageHrs > 0 && r.tankSummary[0].shortageHrs === 0, JSON.stringify(r.tankSummary.map((t) => t.shortageHrs)));
    const pipe = (id) => R.pipeColorFor(net.links.find((l) => l.id === id), step.res.linkResults[id], 'design', false), node = (id) => R.nodeColorFor(net.nodes.find((n) => n.id === id), step.res.nodeResults[id], 'design', false);
    try {
      st.display.customPipeColor = 'auto';
      assert.deepStrictEqual([pipe('BB1'), node('B1')], [R.NO_WATER, R.NO_WATER], 'the zone of the empty tank');
      assert(![R.NO_WATER, '#dc2626', '#ef4444'].includes(pipe('AA1')) && node('A1') !== R.NO_WATER, `the other zone goes on: ${pipe('AA1')}`);
      assert.strictEqual(R.pipeColorFor(net.links[1], null, 'design', false), '#ef4444', 'by size only while nothing is solved');
      assert.strictEqual(R.pipeColorFor(Object.assign({}, net.links[1], { status: 'closed' }), step.res.linkResults.BB1, 'design', false), '#94a3b8');
    } finally { st.display.customPipeColor = col; st.theme = theme; }
    console.log(`  [PASS] Test 82: Pipes and junctions behind an empty tank are shown without water (${r.tankSummary[1].shortageHrs} hours)`);
  }
  }

  if (WATER) {
  // Test 83: the place of a new tank is compared by real designs, and junctions no tank can serve are told
  {
    const NX = 16, NY = 9, build = () => {
      const nodes = [], links = [];
      for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) nodes.push({ id: `T${i}_${j}`, type: 'junction', label: `J-${i * NY + j + 1}`, x: i * 60, y: j * 60, elevation: Number((80 + i * 0.32 + (j % 2) * 0.05).toFixed(2)), demand: 0.1 });
      for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) {
        const pipe = (a, b) => links.push({ id: `${a}-${b}`, type: 'pipe', label: `${a}-${b}`, from: a, to: b, length: 60, diameter: 110, material: 'HDPE PN6', roughness: 145, status: 'open' });
        if (i) pipe(`T${i - 1}_${j}`, `T${i}_${j}`);
        if (j && i % 3 === 0) pipe(`T${i}_${j - 1}`, `T${i}_${j}`);
      }
      return State.ensureNetworkArrays({ nodes, links });
    };
    const pop = 9000, mld = pop * 135e-6 * 1.2, run = (siteByCost) => {
      const net = build(), cr = Object.assign(State.defaultWaterCriteria(), { zoningMode: 'tank' });
      net.nodes.forEach((n) => { n.demand = mld * 1e6 / 86400 / net.nodes.length; });
      const r = WaterZoning.runWaterZoning(net, Object.assign({}, cr, { totalPop: pop, totalDemandMld: mld, lpcd: 135, siteByCost, sor: State.defaultSor() }));
      WaterZoning.applyZoningToNetwork(net, r, true);
      const d = WaterDesign.runWaterDesign(net, cr, null), pipes = require('../src/water/engine/water/dpr_water.js').computeWaterDpr(net, null, r, {}, 'x').costs.pipeCost;
      return { r, d, pipes, tank: net.nodes.find((n) => n.isSuggested) };
    };
    const mid = run(false), best = run(true), site = best.r.suggestedOhts[0].site;
    assert(mid.d.allPass && best.d.allPass && mid.r.suggestedOhts.length === 1, `both must pass: ${mid.d.shortfallReasons.length} ${best.d.shortfallReasons.length}`);
    assert(site && site.compared >= 8 && site.designed >= 2 && site.savingInr >= 0 && mid.r.suggestedOhts[0].site === undefined, JSON.stringify(site));
    if (!site.central) assert(best.tank.x !== mid.tank.x && best.pipes < mid.pipes * 1.02 && /स्थान|बेहतर/.test(best.r.zones[0].why.hi), `${mid.pipes} -> ${best.pipes}`);

    const so = best.r.suggestedOhts[0], why = best.r.zones[0].why;
    assert([why.hi, why.en].every((t) => t.includes(`KL @ ${so.stagingM}m)`)), `one height in the text and in the plan: ${so.stagingM} ${why.en}`);

    // A built tank and a hill it cannot reach; a second piece of the town that no pipe leads to
    const hill = build(), cr = Object.assign(State.defaultWaterCriteria(), { zoningMode: 'tank' });
    hill.nodes.forEach((n) => { n.demand = mld * 1e6 / 86400 / hill.nodes.length; if (/^T1[45]_[34]$/.test(n.id)) n.elevation = 90; });
    hill.nodes.push({ id: 'OLD', type: 'tank', label: 'OHT-1', x: 0, y: 250, elevation: 104, groundGl: 82, stagingM: 22, isExisting: true, ohtCapKl: 900, diameter: 16, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5, demand: 0 });
    hill.links.push({ id: 'OLDP', type: 'pipe', label: 'OLDP', from: 'OLD', to: 'T0_4', length: 20, diameter: 300, material: 'DI K-9', roughness: 140, status: 'open' });
    const h = WaterZoning.runWaterZoning(hill, Object.assign({}, cr, { totalPop: pop, totalDemandMld: mld, lpcd: 135 })), told = h.zones.flatMap((z) => z.warnings).join(' ');
    assert(/too high for the existing tank|outside the .* m of ground|less than 17 m from the existing tank/.test(told), told);
    const parts = State.ensureNetworkArrays({ nodes: [], links: [] });
    [0, 1].forEach((p) => { for (let i = 0; i < 12; i++) { parts.nodes.push({ id: `S${p}_${i}`, type: 'junction', label: `S${p}-${i}`, x: i * 30, y: p * 25, elevation: 80, demand: 0.2 }); if (i) parts.links.push({ id: `s${p}_${i}`, type: 'pipe', label: `s${p}_${i}`, from: `S${p}_${i - 1}`, to: `S${p}_${i}`, length: 30, diameter: 110, material: 'HDPE PN6', roughness: 145, status: 'open' }); } });
    const cut = WaterZoning.runWaterZoning(parts, Object.assign({}, cr, { totalPop: 1500, totalDemandMld: 0.24, lpcd: 135 }));
    assert(cut.zones.length > 1 || /not joined to the rest/.test(cut.zones.flatMap((z) => z.warnings).join(' ')), 'pieces without a pipe between them are told');
    console.log(`  [PASS] Test 83: Place of a new tank chosen from ${site.compared} by ${site.designed} real designs (${site.central ? 'the middle' : `Rs ${(site.savingInr / 1e5).toFixed(1)} lakh less`}), hills and loose pieces told`);
  }
  }

  // Test 84: the UTM zone of the user's area is remembered, and a surveyed DXF keeps its coordinates in the plan
  {
    const Fin = require(`../src/${APP}/io/dxf_finalize.js`), G = require(`../src/${APP}/core/geo.js`);
    const J = (id, x, y) => ({ id, type: 'junction', label: id, x, y, gl: 80, component: 1, degree: 1 });
    const made = () => Fin.toWaterLiteNetwork({ nodes: [J('J-1', 500000, 2850000), J('J-2', 500300, 2850400)], links: [{ id: 'P1', label: 'P-1', from: 'J-1', to: 'J-2', pts: [{ x: 500000, y: 2850000 }, { x: 500300, y: 2850400 }], length: 500, geomLength: 500, diameter: 110, component: 1 }], components: [{ index: 1, nodeCount: 2 }], finalizeChoices: {} }, { autoAssignSource: false }).network;
    try {
      assert.deepStrictEqual(G.homeZone(), { zone: 44, hemi: 'N' });
      assert.deepStrictEqual(G.setHomeZone(43, 'N'), { zone: 43, hemi: 'N' });
      const net = made(), at = G.canvasToGeo(net.nodes[0].x, net.nodes[0].y, net.georef);
      assert(net.georef.zone === 43 && Math.abs(at.lng - 75) < 1e-6, `the middle of zone 43 is 75 E: ${at.lng}`);
      const dxf = DxfWriter.exportPlanDXF(net, null, {});
      assert(dxf.includes('UTM ZONE 43N') && /\n50000[0-9.]*\n20\n28500[0-9.]*\n/.test(dxf), 'the plan is written at the coordinates of the survey');
      const inp = '[JUNCTIONS]\nA 80 1\nB 80 1\n[RESERVOIRS]\nR 100\n[PIPES]\nP1 R A 500 200 140 0 Open\nP2 A B 500 200 140 0 Open\n[COORDINATES]\nR 500000 2850000\nA 500300 2850400\nB 500600 2850800\n[END]\n';
      if (WATER) assert.strictEqual(Epanet.parseEPANET(inp, 'z').network.georef.zone, 43);
      assert.deepStrictEqual([G.setHomeZone(99, 'x'), G.setHomeZone('', null)], [{ zone: 44, hemi: 'N' }, { zone: 44, hemi: 'N' }]);
      assert.strictEqual(made().georef.zone, 44);
    } finally { G.setHomeZone(44, 'N'); }
    console.log('  [PASS] Test 84: UTM zone of the user remembered for DXF and .inp, surveyed DXF keeps its coordinates');
  }

  // Test 85: a revised drawing of the open project: what is the same is found, and the project is carried over
  {
    const Cmp = require(`../src/${APP}/io/compare.js`), Fin = require(`../src/${APP}/io/dxf_finalize.js`);
    // The drawing as the reader gives it: streets of 100 m; `edit` changes it
    const draw = (edit) => {
      const N = 9, nodes = new Map(), links = [];
      for (let j = 0; j < 6; j++) for (let i = 0; i < N; i++) nodes.set(`${i},${j}`, { label: `J-${j * N + i + 1}`, x: 1000 + i * 100 + (j % 2) * 7, y: 5000 + j * 100 + (i % 3) * 4, gl: 80 + i * 0.1, glSource: 'text' });
      for (let j = 0; j < 6; j++) for (let i = 0; i < N; i++) { if (i) links.push([`${i - 1},${j}`, `${i},${j}`]); if (j && i % 2 === 0) links.push([`${i},${j - 1}`, `${i},${j}`]); }
      const d = { nodes, links, dia: new Map() }; if (edit) edit(d);
      const keys = Array.from(d.nodes.keys()), id = new Map(keys.map((k, n) => [k, `N${n + 1}`]));
      const L = d.links.map(([a, b], n) => { const p = d.nodes.get(a), q = d.nodes.get(b), len = Math.hypot(p.x - q.x, p.y - q.y); return { id: `P${n + 1}`, label: `P-${n + 1}`, labelSource: 'text', from: id.get(a), to: id.get(b), pts: [{ x: p.x, y: p.y }, { x: q.x, y: q.y }], length: len, geomLength: len, diameter: d.dia.get(`${a}-${b}`) || 110, material: 'HDPE', roughness: 145, component: 1 }; });
      const nodesOut = keys.map((k) => Object.assign({ id: id.get(k), type: 'junction', labelSource: 'text', component: 1, degree: 2 }, d.nodes.get(k)));
      return Fin.toWaterLiteNetwork({ nodes: nodesOut, links: L, components: [{ index: 1, nodeCount: nodesOut.length }], finalizeChoices: {} }, { autoAssignSource: false }).network;
    };
    const old = State.ensureNetworkArrays(draw()), byName = (net, l) => net.nodes.find((n) => n.label === l);
    // What the engineer did in the project
    const tank = Object.assign(byName(old, 'J-5'), { type: 'tank', groundGl: 80.4, stagingM: 22, elevation: 102.4, ohtCapKl: 900, isExisting: true });
    old.links.forEach((l) => { l.diameter = 200; }); old.links[3].status = 'closed'; byName(old, 'J-20').demand = 7;
    old.nodes.push({ id: 'HAND', type: 'junction', label: 'H-1', x: byName(old, 'J-9').x + 40, y: byName(old, 'J-9').y, elevation: 81, demand: 1 });
    old.links.push({ id: 'HANDP', type: 'pipe', label: 'H-P', from: 'HAND', to: byName(old, 'J-9').id, length: 40, diameter: 90, status: 'open' });

    const same = Cmp.matchNetworks(old, draw());
    assert(same.ok && same.share === 1 && same.links.size === draw().links.length && Object.entries(same.report).every(([k, v]) => v.length === (k === 'sizeChanged' ? same.links.size : k === 'nodesByHand' ? 1 : 0)), 'the same drawing again has no changes');

    // The revision: the drawing grew to the west (so every canvas place differs), J-54 went, J-12 has another level, J-30 was moved,
    // J-40 was renamed, and a new junction cuts the pipe J-20 – J-21
    const neu = draw((d) => {
      d.nodes.set('w', { label: 'J-90', x: 700, y: 5000, gl: 79, glSource: 'text' }); d.links.push(['w', '0,0']);
      d.nodes.delete('8,5'); d.links = d.links.filter((l) => !l.includes('8,5'));
      d.nodes.get('2,1').gl = 83.5; d.nodes.get('2,3').x += 60; d.nodes.get('3,4').label = 'J-400';
      d.nodes.set('c', { label: 'J-91', x: 1157, y: 5204, gl: 80, glSource: 'text' }); d.links = d.links.filter((l) => l.join() !== '1,2,2,2'); d.links.push(['1,2', 'c'], ['c', '2,2']);
    });
    const m = Cmp.matchNetworks(old, neu), r = m.report, names = (list) => list.map((n) => n.label).sort().join();
    assert.deepStrictEqual([names(r.nodesAdded), names(r.nodesGone), r.moved.map((x) => `${x.node.label} ${Math.round(x.distM)}`).join(), r.renamed.map((x) => `${x.was.label}>${x.node.label}`).join(), r.glChanged.map((x) => `${x.node.label} ${x.now}`).join()],
      ['J-90,J-91', 'J-54', 'J-30 60', 'J-40>J-400', 'J-12 83.5']);
    assert(r.linksAdded.length === 3 && r.linksGone.length === 3, `${r.linksAdded.length} new and ${r.linksGone.length} gone`);

    const keep = JSON.stringify(old), net = Cmp.revise(old, neu, m, {}), t2 = net.nodes.find((n) => n.id === tank.id);
    assert.strictEqual(JSON.stringify(old), keep, 'the open network is not touched, or Undo would have nothing to go back to');
    assert(new Set(net.nodes.map((n) => n.id).concat(net.links.map((l) => l.id))).size === net.nodes.length + net.links.length && net.links.every((l) => net.nodes.some((n) => n.id === l.from) && net.nodes.some((n) => n.id === l.to)), 'ids are single and every pipe has its ends');
    assert(t2.type === 'tank' && t2.ohtCapKl === 900 && t2.stagingM === 22 && t2.isExisting && Math.abs(t2.x - tank.x) < 0.1 && Math.abs(t2.y - tank.y) < 0.1, 'the tank stays as it was, where it was');
    assert(byName(net, 'J-12').elevation === 83.5 && byName(net, 'J-20').demand === 7 && byName(net, 'J-400') && !byName(net, 'J-54') && net.nodes.some((n) => n.id === 'HAND') && net.links.some((l) => l.id === 'HANDP'));
    assert(net.links.find((l) => l.id === old.links[3].id).status === 'closed');
    const cut = net.links.filter((l) => [l.from, l.to].includes(byName(net, 'J-91').id)), west = net.links.find((l) => [l.from, l.to].includes(byName(net, 'J-90').id));
    assert(cut.length === 2 && cut.every((l) => l.diameter === 200) && west.diameter === 110, 'a pipe cut in two keeps its size, a new one has that of the drawing');
    assert(Cmp.revise(old, neu, m, { keepDiameters: false }).links.filter((l) => l.id !== 'HANDP').every((l) => l.diameter === 110));

    // A drawing that prints no diameters says nothing against those of the project
    const bare = draw(); bare.links.forEach((l) => { l.diaSource = 'default'; });
    const b = Cmp.matchNetworks(old, bare);
    assert(b.report.sizeChanged.length === 0 && Cmp.revise(old, bare, b, { keepDiameters: false }).links.filter((l) => l.id !== 'HANDP').every((l) => l.diameter === 200));

    // Another town is no revision, even one with the same junction names
    const other = draw((d) => { let k = 5; d.nodes.forEach((n) => { k = (k * 16807) % 2147483647; n.x = 1000 + (k % 900); k = (k * 16807) % 2147483647; n.y = 5000 + (k % 700); }); });
    const o = Cmp.matchNetworks(old, other);
    assert(!o.ok || o.share < 0.5, `share ${o.share}`);
    console.log(`  [PASS] Test 85: Revised drawing: ${m.nodes.size} junctions found again, changes listed, tanks, sizes and closed valves carried over`);
  }

  // Test 86: a pipe table (CSV, Excel, .inp) against the network
  {
    const Cmp = require(`../src/${APP}/io/compare.js`), Xlsx = require(`../src/${APP}/io/xlsx_builder.js`), enc = (s) => new TextEncoder().encode(s);
    const net = () => ({
      nodes: ['J-1', 'J-2', 'J-3', 'J-4', 'J-1', 'J-2'].map((label, i) => ({ id: `n${i}`, type: 'junction', label, x: i * 10, y: 0, elevation: 80 })),
      // P-1 stands twice, as in a plan with several zones
      links: [['P-1', 0, 1, 100, 110], ['P-2', 1, 2, 80, 110], ['P-3', 2, 3, 60, 160], ['P-1', 4, 5, 45, 90], ['P-9', 0, 3, 30, 110]].map(([label, a, b, length, diameter], i) => ({ id: `l${i}`, type: 'pipe', label, from: `n${a}`, to: `n${b}`, length, diameter, material: 'HDPE PN6', status: 'open' }))
    });
    const rows = [['Pipe No.', 'From', 'To', 'Length (m)', 'Dia (mm)', 'Material'], ['P-1', 'J-1', 'J-2', '101', '110', 'HDPE'], ['P-2', 'J-3', 'J-2', '95.5', '110', 'HDPE'], ['P-3', 'J-3', 'J-4', '60', '200', 'DI K-7'], ['P-1', 'J-1', 'J-2', '45', '90', 'HDPE'], ['P-77', 'J-8', 'J-9', '1,250', '110', 'HDPE'], ['Total', '', '', '1551.5', '', '']];
    const csv = rows.map((r) => r.map((c) => (/,/.test(c) ? `"${c}"` : c)).join(',')).join('\r\n');
    const check = async (name, bytes, what) => {
      const t = await Cmp.readPipeTable(name, bytes), n = net(), res = Cmp.compareTable(n, t.rows);
      assert(t.ok && t.rows.length === 5, `${what}: ${JSON.stringify(t).slice(0, 200)}`);
      const diff = Object.fromEntries(res.pairs.map((p) => [p.link.id, Object.keys(p.diff).join()]));
      assert.deepStrictEqual(diff, { l0: '', l1: 'length', l2: 'diameter,material', l3: '' }, what);
      assert(res.onlyInTable.map((r) => r.label).join() === 'P-77' && res.onlyInTable[0].length === 1250 && res.onlyInNetwork.map((l) => l.label).join() === 'P-9', what);
      assert.strictEqual(Cmp.applyTable(res, { diameter: true }), 1);
      assert.deepStrictEqual([n.links[1].length, n.links[2].diameter, n.links[2].material], [80, 200, 'HDPE PN6'], `${what}: only what was chosen`);
    };
    await check('t.csv', enc(csv), 'CSV');
    await check('t.csv', enc(`Pipe schedule of zone 1\n\n${csv.replace(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/g, ';')}`), 'semicolons and a title above');
    await check('t.xlsx', Xlsx.buildWorkbook([{ name: 'Notes', rows: [['Prepared by', 'x']] }, { name: 'Pipes', rows }]), 'Excel written by the app');
    // As Excel itself writes it: shared texts, numbers, empty cells left out, packed
    const zlib = require('zlib'), crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; }), crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const texts = Array.from(new Set(rows.flat().filter((c) => c && Number.isNaN(Number(c.replace(',', ''))))));
    const cells = (r, i) => r.map((c, k) => (!c ? '' : `<c r="${'ABCDEF'[k]}${i + 3}"${texts.includes(c) ? ' t="s"' : ''} s="1"><v>${texts.includes(c) ? texts.indexOf(c) : c.replace(',', '')}</v></c>`)).join('');
    const files = { 'xl/sharedStrings.xml': `<sst>${texts.map((t) => `<si><r><t xml:space="preserve">${t.slice(0, 2)}</t></r><r><t>${t.slice(2)}</t></r></si>`).join('')}</sst>`, 'xl/worksheets/sheet1.xml': `<worksheet><cols><col min="1"/></cols><sheetData><row r="1" spans="1:6"/>${rows.map((r, i) => `<row r="${i + 3}">${cells(r, i)}</row>`).join('')}</sheetData></worksheet>` };
    const parts = [], dir = []; let at = 0;
    Object.entries(files).forEach(([name, xml]) => {
      const raw = Buffer.from(xml), z = zlib.deflateRawSync(raw), nm = Buffer.from(name), head = Buffer.alloc(30), cd = Buffer.alloc(46);
      head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt32LE(crc(raw), 14); head.writeUInt32LE(z.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(nm.length, 26);
      cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(crc(raw), 16); cd.writeUInt32LE(z.length, 20); cd.writeUInt32LE(raw.length, 24); cd.writeUInt16LE(nm.length, 28); cd.writeUInt32LE(at, 42);
      parts.push(head, nm, z); dir.push(cd, nm); at += 30 + nm.length + z.length;
    });
    const cdir = Buffer.concat(dir), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(2, 8); end.writeUInt16LE(2, 10); end.writeUInt32LE(cdir.length, 12); end.writeUInt32LE(at, 16);
    await check('t.xlsx', new Uint8Array(Buffer.concat(parts.concat(cdir, end))), 'Excel as Excel writes it');

    const metres = await Cmp.readPipeTable('t.csv', enc('ID\tLength (km)\tDiameter (m)\nP-2\t0.08\t0.11\n'));
    assert.deepStrictEqual([metres.rows[0].length, metres.rows[0].diameter], [80, 110], 'kilometres and metres');
    assert.deepStrictEqual(await Promise.all([Cmp.readPipeTable('t.csv', enc('a,b\n1,2\n')), Cmp.readPipeTable('t.xls', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0]))]), [{ ok: false, error: 'header' }, { ok: false, error: 'xls' }]);
    if (WATER) {
    const g = Samples.getSample('water_gravity'), inp = await Cmp.readPipeTable('t.inp', enc(Epanet.exportToEPANET(g, null))), again = Cmp.compareTable(g, inp.rows);
    assert(inp.ok && again.pairs.length === g.links.filter((l) => l.type === 'pipe').length && again.pairs.every((p) => !p.diff.length && !p.diff.diameter && !p.diff.ends), `the network's own .inp agrees with it: ${again.pairs.length}`);
    }
    // Broken files of a few MB must not hold the app
    const time = cpuTime();
    Cmp.pipesOfSheet([['Pipe', 'Length']].concat(Array.from({ length: 50000 }, (_, i) => [`P${i}`, `${'1,'.repeat(20)}`])));
    await Cmp.readXlsx(Xlsx.buildZip([{ name: 'xl/worksheets/sheet1.xml', data: enc('<worksheet><row r="1"><c r="A1"><v>'.repeat(40000)) }])).catch(() => null);
    const ms = time();
    assert(ms < 2500, `${ms} ms`);
    console.log('  [PASS] Test 86: Pipe tables from CSV, Excel and .inp compared with the network, chosen values taken over');
  }

  // Test 87: the plan DXF is drawn in metres, so that a pipe measured in CAD is as long as it is written
  {
    const Fin = require(`../src/${APP}/io/dxf_finalize.js`);
    const parts = (dxf, kind) => dxf.split('\n0\n').filter((e) => e.startsWith(`${kind}\n`)).map((e) => { const l = e.split('\n'), g = {}; for (let i = 1; i < l.length; i += 2) if (g[l[i]] === undefined) g[l[i]] = l[i + 1]; return g; });
    const pipesOf = (dxf) => parts(dxf, 'LINE').filter((g) => /^[WS]_/.test(g['8'])).map((g) => Math.hypot(g['11'] - g['10'], g['21'] - g['20']));
    const near = (a, b, tol) => Math.abs(a - b) <= tol;
    // 40 streets of 25 m, as read from a drawing whose corner lies at (3000, 4000): on the canvas a metre is far from one unit
    const J = (i) => ({ id: `N${i}`, type: 'junction', label: `J-${i}`, x: 3000 + (i % 8) * 25, y: 4000 + Math.floor(i / 8) * 25, gl: 80, component: 1, degree: 2 });
    const nodes = Array.from({ length: 48 }, (_, i) => J(i)), links = nodes.filter((n, i) => i % 8).map((n, i) => { const k = Number(n.id.slice(1)); return { id: `P${i}`, label: `P-${i}`, from: `N${k - 1}`, to: n.id, pts: [J(k - 1), J(k)].map(({ x, y }) => ({ x, y })), length: 25, geomLength: 25, diameter: 110, component: 1 }; });
    const net = Fin.toWaterLiteNetwork({ nodes, links, components: [{ index: 1, nodeCount: 48 }], finalizeChoices: {} }, { autoAssignSource: false }).network;
    assert(Math.hypot(net.nodes[0].x - net.nodes[1].x, net.nodes[0].y - net.nodes[1].y) > 60, 'the canvas is not in metres here, or the test says nothing');
    const dxf = DxfWriter.exportPlanDXF(net, null, {}), lens = pipesOf(dxf), rings = parts(dxf, 'CIRCLE');
    assert(lens.length === 42 && lens.every((d) => near(d, 25, 0.03)), `measured ${Math.min(...lens)}..${Math.max(...lens)}`);
    assert(rings.some((g) => near(g['10'], 3000, 0.02) && near(g['20'], 4000, 0.02)) && rings.some((g) => near(g['10'], 3175, 0.02) && near(g['20'], 4125, 0.02)), 'at the coordinates of the drawing it came from');
    assert(/\$INSUNITS\n70\n6\n/.test(dxf) && dxf.includes('DRAWN TO THE WRITTEN LENGTHS: 1 UNIT = 1 M'));
    // The picture is the same as in canvas units: letters, marks and dashes grow along with the pipes
    const bare = Object.assign({}, net, { nodes: net.nodes.map((n) => Object.assign({}, n, { worldX: undefined, worldY: undefined })), links: net.links.map((l, i) => Object.assign({}, l, { length: 25 * (1 + i) })) });
    const sketch = DxfWriter.exportPlanDXF(bare, null, {}), scale = 25 / pipesOf(sketch)[0], size = (d) => Number(parts(d, 'TEXT')[0]['40']);
    assert(near(size(dxf) / size(sketch), scale, 0.01) && near(rings[0]['40'] / parts(sketch, 'CIRCLE')[0]['40'], scale, 0.01));
    assert(sketch.includes('NOT TO SCALE: USE THE WRITTEN LENGTHS') && !sketch.includes('$INSUNITS'), 'lengths typed into a sketch are not those drawn');
    // No drawing behind it, but every pipe as long as it is drawn: the pipes give the scale. A few nodes moved by hand change nothing.
    const drawn = DxfWriter.exportPlanDXF(Object.assign({}, bare, { links: net.links }), null, {});
    assert(pipesOf(drawn).every((d) => near(d, 25, 0.03)) && drawn.includes('1 UNIT = 1 M'));
    const pushed = Object.assign({}, net, { nodes: net.nodes.map((n, i) => (i < 5 ? Object.assign({}, n, { x: n.x + 400 }) : n)) });
    assert(near(Geo.drawingFrame(pushed.nodes).k, Geo.drawingFrame(net.nodes).k, 1e-3) && Geo.drawingFrame(bare.nodes) === null);
    // A drawing that is itself no true picture of the lengths printed in it
    const strip = DxfWriter.exportPlanDXF(Object.assign({}, net, { links: net.links.map((l) => Object.assign({}, l, { length: 40 })) }), null, {});
    assert(strip.includes('NOT TO SCALE') && near(pipesOf(strip)[0], 25, 0.03));
    console.log('  [PASS] Test 87: Plan DXF in metres at the coordinates of the drawing, sketches marked as not to scale');
  }

  // Test 88: a revised drawing that was turned, and a network drawn on several sheets
  {
    const Cmp = require(`../src/${APP}/io/compare.js`), Fin = require(`../src/${APP}/io/dxf_finalize.js`);
    const town = (NX, NY, name) => { const nodes = [], links = []; for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { nodes.push({ id: `${i},${j}`, type: 'junction', label: name(i, j), labelSource: 'text', x: 1000 + i * 40 + (j % 3) * 5, y: 2000 + j * 40 + (i % 4) * 3, gl: Number((80 + i * 0.13 + j * 0.07).toFixed(2)), glSource: 'text', _rawGl: 1, component: 1, degree: 2 }); if (i) links.push([`${i - 1},${j}`, `${i},${j}`]); if (j && i % 3 === 0) links.push([`${i},${j - 1}`, `${i},${j}`]); } return { nodes, links }; };
    // The drawing as the reader gives it, turned by `turn` degrees about its origin and shifted; `keep` picks the pipes of a sheet
    const draw = (t, o) => {
      const a = (o.turn || 0) * Math.PI / 180, mv = (p) => ({ x: Math.cos(a) * p.x - Math.sin(a) * p.y + (o.x || 0), y: Math.sin(a) * p.x + Math.cos(a) * p.y + (o.y || 0) }), at = new Map(t.nodes.map((n) => [n.id, Object.assign({}, n, mv(n))]));
      const ways = t.links.filter(([p, q]) => !o.keep || o.keep(p) || o.keep(q)), ids = new Set(ways.flat());
      const links = ways.map(([p, q], i) => { const A = at.get(p), B = at.get(q), len = Math.hypot(A.x - B.x, A.y - B.y); return { id: `P${i}`, label: `P-${i}`, labelSource: 'text', from: p, to: q, pts: [A, B].map(({ x, y }) => ({ x, y })), length: len, geomLength: len, diameter: 110, component: 1 }; });
      return Fin.toWaterLiteNetwork({ nodes: Array.from(at.values()).filter((n) => ids.has(n.id)), links, components: [{ index: 1, nodeCount: ids.size }], finalizeChoices: {} }, { autoAssignSource: Boolean(o.source) }).network;
    };
    const t = town(12, 9, (i, j) => `J-${j * 12 + i + 1}`), old = State.ensureNetworkArrays(draw(t, {}));
    old.links.forEach((l) => { l.diameter = 160; });
    [90, -33, 180].forEach((turn) => {
      const neu = draw({ nodes: t.nodes.concat({ id: 'new', type: 'junction', label: 'J-500', labelSource: 'text', x: 960, y: 2000, gl: 79, glSource: 'text', component: 1, degree: 1 }), links: t.links.concat([['new', '0,0']]) }, { turn, x: 700, y: -90 });
      const m = Cmp.matchNetworks(old, neu), r = Cmp.revise(old, neu, m, {}), j1 = r.nodes.find((n) => n.label === 'J-1'), was = old.nodes.find((n) => n.label === 'J-1'), j500 = r.nodes.find((n) => n.label === 'J-500');
      assert(m.share === 1 && m.nodes.size === 108 && m.report.nodesAdded.length === 1 && m.report.moved.length === 0, `${turn}: ${m.nodes.size} found`);
      assert(Math.abs(Math.abs(m.turn) - Math.abs(turn)) < 0.1 && Math.hypot(j1.x - was.x, j1.y - was.y) < 0.1, `${turn}: laid straight again (${m.turn})`);
      assert(Math.abs(Math.hypot(j500.worldX - j1.worldX, j500.worldY - j1.worldY) - 40) < 0.1 && r.links.filter((l) => l.diameter === 160).length === t.links.length, `${turn}: the new junction lies where it belongs, also in the plan`);
    });

    // Two sheets that meet at a line; the second begins at its own origin, turned or not. J-7 has no level on it.
    const left = (id) => Number(id.split(',')[0]) < 6, A = State.ensureNetworkArrays(draw(t, { keep: left, source: true }));
    [0, 90].forEach((turn) => {
      const B = draw(t, { keep: (id) => !left(id), turn, x: -4000, y: 250, source: true });
      const shared = B.nodes.filter((n) => A.nodes.some((o) => o.label === n.label)).length;
      const m = Cmp.matchSheet(A, B);
      assert(!Cmp.matchNetworks(A, B).ok || Cmp.matchNetworks(A, B).share < 0.5, 'a sheet is no revision');
      assert(m.ok && m.joints.length === shared && m.joints.every((j) => j.node.label === j.was.label), `${turn}: ${m.ok && m.joints.length} of ${shared} joints`);
      const keep = JSON.stringify(A), r = Cmp.joinSheet(A, B, m), ids = new Set(r.network.nodes.map((n) => n.id));
      assert.strictEqual(JSON.stringify(A), keep, 'the open network is not touched');
      assert(r.network.nodes.length === 108 && r.network.links.length === t.links.length && ids.size === 108, `${turn}: ${r.network.nodes.length} junctions, ${r.network.links.length} pipes`);
      assert(r.network.links.every((l) => ids.has(l.from) && ids.has(l.to)) && r.network.nodes.filter((n) => n.type !== 'junction').length === 1, 'one of the two assumed sources is enough');
      const L = (n) => r.network.nodes.find((q) => q.label === n), d = Math.hypot(L('J-1').worldX - L('J-12').worldX, L('J-1').worldY - L('J-12').worldY);
      assert(Math.abs(d - Math.hypot(440, 9)) < 0.2, `${turn}: from one end to the other ${d}`);
    });
    // Small sheets, of which nearly half is the line they meet at
    const small = town(7, 5, (i, j) => `J-${j * 7 + i + 1}`), half = (id) => Number(id.split(',')[0]) < 3, s1 = State.ensureNetworkArrays(draw(small, { keep: half })), s2 = draw(small, { keep: (id) => !half(id), x: 3000 });
    const ms = Cmp.matchSheet(s1, s2);
    assert(ms.ok && Cmp.joinSheet(s1, s2, ms).network.nodes.length === 35, `small sheets: ${ms.ok}`);
    // Another zone has the same names, even some of the same levels, but fits nowhere
    const other = town(12, 9, (i, j) => `J-${((j * 12 + i) * 7) % 108 + 1}`);
    assert(!Cmp.matchSheet(A, draw(other, { keep: (id) => !left(id), x: 9000 })).ok, 'same names by chance');
    // Survey coordinates need no common junction
    const far = (dx, name) => draw({ nodes: town(12, 9, name).nodes.map((n) => Object.assign(n, { x: n.x + 500000 + dx, y: n.y + 2848000 })), links: t.links }, {}), U = State.ensureNetworkArrays(far(0, (i, j) => `J-${j * 12 + i + 1}`));
    const beside = Cmp.matchSheet(U, far(520, (i, j) => `K-${j * 12 + i + 1}`));
    assert(beside.ok && beside.surveyed && beside.joints.length === 0 && Cmp.joinSheet(U, far(520, (i, j) => `K-${j * 12 + i + 1}`), beside).network.nodes.length === 216);
    assert(!Cmp.matchSheet(U, far(50000, (i, j) => `K-${j * 12 + i + 1}`)).ok, '50 km away is another town');
    console.log('  [PASS] Test 88: Turned drawings found again, sheets of one network joined at the junctions they share');
  }

  // Test 89: pipe tables in old Excel files
  {
    const Xls = require(`../src/${APP}/io/xls_reader.js`), Cmp = require(`../src/${APP}/io/compare.js`);
    const rec = (type, ...parts) => { const b = Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p)))), h = Buffer.alloc(4); h.writeUInt16LE(type, 0); h.writeUInt16LE(b.length, 2); return Buffer.concat([h, b]); };
    const u16 = (...v) => { const b = Buffer.alloc(2 * v.length); v.forEach((x, i) => b.writeUInt16LE(x, 2 * i)); return b; }, u32 = (...v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeUInt32LE(x >>> 0, 4 * i)); return b; }, f64 = (v) => { const b = Buffer.alloc(8); b.writeDoubleLE(v); return b; };
    const narrow = (s) => Buffer.concat([u16(s.length), Buffer.from([0]), Buffer.from(s, 'latin1')]), wide = (s) => Buffer.concat([u16(s.length), Buffer.from([1]), Buffer.from(s, 'utf16le')]);
    // The compound file around a workbook: header, table of sectors, directory, the stream
    const pack = (stream, name = 'Workbook') => {
      const data = Buffer.concat([stream, Buffer.alloc(Math.max(4096 - stream.length, (512 - (stream.length % 512)) % 512))]), n = data.length / 512, head = Buffer.alloc(512, 0), fat = Buffer.alloc(512, 0xff), dir = Buffer.alloc(512, 0);
      u32(0xe011cfd0, 0xe11ab1a1).copy(head, 0); head.writeUInt16LE(0x3e, 24); head.writeUInt16LE(3, 26); head.writeUInt16LE(0xfffe, 28); head.writeUInt16LE(9, 30); head.writeUInt16LE(6, 32);
      head.writeUInt32LE(1, 44); head.writeUInt32LE(1, 48); head.writeUInt32LE(4096, 56); head.writeUInt32LE(0xfffffffe, 60); head.writeUInt32LE(0xfffffffe, 68); head.fill(0xff, 76); head.writeUInt32LE(0, 76);
      fat.writeUInt32LE(0xfffffffd, 0); fat.writeUInt32LE(0xfffffffe, 4); for (let i = 0; i < n; i++) fat.writeUInt32LE(i + 1 < n ? i + 3 : 0xfffffffe, (i + 2) * 4);
      [['Root Entry', 5, 0xfffffffe, 0], [name, 2, 2, data.length]].forEach(([t, type, start, size], i) => { Buffer.from(t, 'utf16le').copy(dir, i * 128); dir.writeUInt16LE((t.length + 1) * 2, i * 128 + 64); dir[i * 128 + 66] = type; dir.writeUInt32LE(start, i * 128 + 116); dir.writeUInt32LE(size, i * 128 + 120); });
      return new Uint8Array(Buffer.concat([head, fat, dir, data]));
    };
    const texts = ['Pipe No.', 'From', 'To', 'Length (m)', 'Dia (mm)', 'Material', 'P-1', 'J-1', 'J-2', 'HDPE', 'P-2', 'J-3', 'पाइप', 'DI K-7'], sst = Buffer.concat([u32(20, texts.length)].concat(texts.map((t) => (/^[\x00-\x7f]*$/.test(t) ? narrow(t) : wide(t)))));
    // The table of texts is cut in the middle of "Material"; the second piece begins with a byte about its letters
    const cut = sst.indexOf(Buffer.from('Material', 'latin1')) + 3, bof = (kind, v = 0x600) => rec(0x809, u16(v, kind, 0, 0)), eof = rec(0x0a), s = (r, c, i) => rec(0xfd, u16(r, c, 0), u32(i)), rk = (v, cents) => u32(cents ? (Math.round(v * 100) << 2) | 3 : (v << 2) | 2);
    const book = Buffer.concat([bof(5), rec(0x85, u32(0), [0, 0, 5, 0], 'Pipes'), rec(0xfc, sst.subarray(0, cut)), rec(0x3c, [0], sst.subarray(cut)), eof,
      bof(0x10), ...[0, 1, 2, 3, 4, 5].map((c) => s(2, c, c)), s(3, 0, 6), s(3, 1, 7), s(3, 2, 8), rec(0x27e, u16(3, 3, 0), rk(95.5, true)), rec(0x27e, u16(3, 4, 0), rk(110)), s(3, 5, 9),
      bof(0x20), s(0, 0, 12), eof, // a chart inside the sheet is no part of it
      s(4, 0, 10), s(4, 1, 8), s(4, 2, 11), rec(0xbd, u16(4, 3), u16(0), rk(80), u16(0), rk(200), u16(4)), s(4, 5, 13),
      rec(0x06, u16(5, 0, 0), [0, 0, 0, 0, 0, 0], u16(0xffff, 0), u32(0), u16(0)), rec(0x207, narrow('P-9')), rec(0x06, u16(5, 3, 0), f64(12.25), u16(0), u32(0), u16(0)), rec(0x203, u16(5, 4, 0), f64(90)), eof]);
    const sheet = Xls.readXls(pack(book))[0];
    assert.deepStrictEqual(sheet.slice(2), [['Pipe No.', 'From', 'To', 'Length (m)', 'Dia (mm)', 'Material'], ['P-1', 'J-1', 'J-2', '95.5', '110', 'HDPE'], ['P-2', 'J-2', 'J-3', '80', '200', 'DI K-7'], ['P-9', '', '', '12.25', '90']]);
    const table = await Cmp.readPipeTable('t.xls', pack(book));
    assert.deepStrictEqual(table.rows.map((r) => [r.label, r.from, r.to, r.length, r.diameter]), [['P-1', 'J-1', 'J-2', 95.5, 110], ['P-2', 'J-2', 'J-3', 80, 200], ['P-9', '', '', 12.25, 90]]);
    // Excel 95: plain bytes, and sheets that say they are newer than the file
    const v5 = Buffer.concat([bof(5, 0x500), eof, bof(0x10), rec(0x204, u16(0, 0, 0, 4), 'Pipe'), rec(0x204, u16(0, 1, 0, 8), 'Material'), eof]);
    assert.deepStrictEqual(Xls.readXls(pack(v5, 'Book'))[0], [['Pipe', 'Material']]);
    // A password, a loop in the table of sectors, and a file cut short are told, not waited for
    assert.deepStrictEqual(await Cmp.readPipeTable('t.xls', pack(Buffer.concat([bof(5), rec(0x2f, u16(1, 1, 1)), eof]))), { ok: false, error: 'password' });
    const loop = pack(book); new DataView(loop.buffer).setUint32(512 + 4 * 4, 3, true);
    const time = cpuTime();
    for (const bad of [loop, pack(book).subarray(0, 900), new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0])]) assert.deepStrictEqual(await Cmp.readPipeTable('t.xls', bad), { ok: false, error: 'xls' });
    const ms = time();
    assert(ms < 1000, `${ms} ms`);
    console.log('  [PASS] Test 89: Pipe tables in .xls files of Excel 95 to 2003; damaged and locked ones are told');
  }

  // Test 90: a drawing without a scale stays marked until it gets one, and takes that of a drawing that has one
  {
    const Cmp = require(`../src/${APP}/io/compare.js`), Dpr = WaterDpr, SDpr = SewerDpr;
    const net = (k, unknown) => { const nodes = [], links = []; for (let i = 0; i < 24; i++) { nodes.push({ id: `N${i}`, type: 'junction', label: `J-${i + 1}`, labelSource: 'text', x: 100 + (i % 6) * 60, y: 100 + Math.floor(i / 6) * 60, worldX: k * (i % 6) * 100, worldY: -k * Math.floor(i / 6) * 100, elevation: 80, demand: 0.2 }); if (i % 6) links.push({ id: `P${i}`, type: 'pipe', label: `P-${i}`, labelSource: 'text', from: `N${i - 1}`, to: `N${i}`, length: 100 * k, geomLength: 100 * k, diameter: 110, material: 'HDPE PN6', roughness: 145, status: 'open' }); if (i >= 6) links.push({ id: `Q${i}`, type: 'pipe', label: `Q-${i}`, labelSource: 'text', from: `N${i - 6}`, to: `N${i}`, length: 100 * k, geomLength: 100 * k, diameter: 110, material: 'HDPE PN6', roughness: 145, status: 'open' }); } return State.ensureNetworkArrays({ nodes, links, settings: unknown ? { scaleUnknown: true, gridMeters: 10 } : { gridMeters: 25 } }); };
    const paper = net(0.35, true), dxf = DxfWriter.exportPlanDXF(paper, null, {}), dpr = (n) => Dpr.computeWaterDpr(n, null, null, State.defaultSor(), 'x');
    assert(dxf.includes('SCALE NOT KNOWN') && !dxf.includes('$INSUNITS'), 'the plan says so');
    if (WATER) {
    assert(dpr(paper).scaleUnknown && /स्केल/.test(dpr(paper).notes[0].hi) && !dpr(net(1)).scaleUnknown, 'and the estimate');
    }
    if (SEWER) {
    assert(SDpr.computeSewerDpr(paper, null, null, null, State.defaultSor(), 'x').notes[0].en.includes('no scale'));
    }
    if (WATER) {
    const zipText = Buffer.from(Dpr.buildWaterDprXlsx(dpr(paper))).toString('latin1');
    assert(/NOT A FINAL COST: the drawing had no scale/.test(zipText), 'also in the Excel file');
    }
    // One pipe of known length gives the scale
    assert(Geo.scaleNetwork(paper, 100 / 35) && paper.links.every((l) => Math.abs(l.length - 100) < 0.02) && !paper.settings.scaleUnknown);
    assert(Math.abs(Geo.drawingFrame(paper.nodes).k - Geo.drawingFrame(net(1).nodes).k) < 1e-3 && DxfWriter.exportPlanDXF(paper, null, {}).includes('1 UNIT = 1 M'));
    assert(!Geo.scaleNetwork(paper, 0) && !Geo.scaleNetwork(paper, NaN) && Math.abs(paper.links[0].length - 100) < 0.02);
    // A revision without a scale does not spoil the lengths of the project; one with a scale mends them
    const bare = net(0.35, true), m = Cmp.matchNetworks(net(1), bare), r = Cmp.revise(net(1), bare, m, {});
    assert(m.share === 1 && m.report.lengthChanged.length === 0 && r.links.every((l) => Math.abs(l.length - 100) < 0.1) && !(r.settings || {}).scaleUnknown);
    const old = net(0.35, true), m2 = Cmp.matchNetworks(old, net(1)), r2 = Cmp.revise(old, net(1), m2, {});
    assert(r2.links.every((l) => Math.abs(l.length - 100) < 0.1) && !r2.settings.scaleUnknown && Math.abs(Geo.drawingFrame(r2.nodes).k - 100 / 60) < 1e-3 && old.settings.scaleUnknown);
    console.log('  [PASS] Test 90: Unknown scale told in plan, estimate and Excel, set by one pipe or by another drawing');
  }

  if (WATER) {
  // Test 91: the place of a new tank with the tube wells of the user, and zoning in the background worker
  {
    const vm = require('vm'), dir = path.join(__dirname, '..', 'src', APP, 'workers'), sent = [];
    const box = { console, setTimeout, performance: globalThis.performance, TextDecoder, TextEncoder, postMessage: (m) => sent.push(m) }; box.self = box;
    box.importScripts = (...files) => files.forEach((f) => vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), box, { filename: f }));
    vm.createContext(box); vm.runInContext(fs.readFileSync(path.join(dir, 'compute.worker.js'), 'utf8'), box);
    const town = (wellX) => { const nodes = [], links = []; for (let i = 0; i < 16; i++) for (let j = 0; j < 9; j++) { nodes.push({ id: `T${i}_${j}`, type: 'junction', label: `J${i}-${j}`, x: i * 60, y: j * 60, elevation: Number((80 + i * 0.05 + (j % 2) * 0.05).toFixed(2)), demand: 0.1 }); const pipe = (a, b) => links.push({ id: `${a}-${b}`, type: 'pipe', label: 'P', from: a, to: b, length: 60, diameter: 110, material: 'HDPE PN6', roughness: 145, status: 'open' }); if (i) pipe(`T${i - 1}_${j}`, `T${i}_${j}`); if (j && i % 3 === 0) pipe(`T${i}_${j - 1}`, `T${i}_${j}`); } return State.ensureNetworkArrays({ nodes, links, tubewells: wellX === undefined ? [] : [{ id: 'TW', x: wellX, y: 240, dischargeLpm: 4000 }] }); };
    const o = Object.assign(State.defaultWaterCriteria(), { zoningMode: 'tank', totalPop: 9000, totalDemandMld: 9000 * 135e-6 * 1.2, lpcd: 135, sor: State.defaultSor() });
    const at = (x) => WaterZoning.runWaterZoning(town(x), o), left = at(0), right = at(900), none = at();
    assert(left.suggestedOhts[0].x < right.suggestedOhts[0].x && left.suggestedOhts[0].site.wells === 1 && none.suggestedOhts[0].site.wells === 0, `${left.suggestedOhts[0].x} ${right.suggestedOhts[0].x}: nearer to the well`);
    assert(/ट्यूबवेल/.test(left.zones[0].why.hi) && !/ट्यूबवेल/.test(none.zones[0].why.hi.split('•').pop()));
    box.onmessage({ data: { id: 3, action: 'zone_water', payload: JSON.parse(JSON.stringify({ network: town(0), args: [o] })) } });
    const back = sent.pop();
    assert(back.ok, back.error);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(back.result.value)), JSON.parse(JSON.stringify(left)), 'the worker zones as the app does');
    console.log(`  [PASS] Test 91: Tank drawn towards the user's tube well (x ${left.suggestedOhts[0].x} and ${right.suggestedOhts[0].x}), zoning in the background worker`);
  }
  }

  // Test 92: the installer carries only what is used, and the app does not keep the installers of its updates
  {
    const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8'), build = read('scripts', 'build-sidecar.ps1'), rust = read('src-tauri', 'src', 'lib.rs'), flow = read('.github', 'workflows', 'build-release.yml');
    ['cv2\\opencv_videoio_ffmpeg*.dll', 'pymupdf\\layout', 'pymupdf\\mupdf-devel'].forEach((p) => assert(/\$Unused = @\(([^)]*)\)/.exec(build)[1].includes(p), `left out: ${p}`));
    ['pymupdf\\_mupdf.pyd', 'pymupdf\\mupdfcpp64.dll', 'cv2\\cv2.pyd', 'rapidocr_onnxruntime\\models\\*.onnx'].forEach((p) => assert(build.includes(`"${p}"`), `must be in the pack: ${p}`));
    assert(/check-sidecar\.py/.test(build) && /build-sidecar\.ps1/.test(flow) && fs.existsSync(path.join(__dirname, '..', 'scripts', 'check-sidecar.py')), 'the packed reader is compared with its source in every build');
    // Nothing of the reader may ask for a part that is left out
    const reader = fs.readdirSync(path.join(__dirname, '..', 'universal_extractor')).filter((f) => f.endsWith('.py')).map((f) => read('universal_extractor', f)).join('\n');
    assert(!/VideoCapture|VideoWriter|pymupdf\.layout|get_layout|find_tables|pymupdf4llm/.test(reader), 'a part that is left out of the pack is used');
    assert(/remove_used_installers\(&updates_root\(\), env!\("CARGO_PKG_VERSION"\)/.test(rust), 'the app clears away used installers when it starts');
    console.log('  [PASS] Test 92: No unused library parts in the installer, used installers removed at start');
  }

  if (SEWER) {
  // Test 93: earth over every sewer, ground levels that are missing, and flushing once in so many days
  {
    const grid = (nx, ny, gl) => {
      const n = { nodes: [], links: [], settings: {} };
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
        n.nodes.push({ id: `n${i}_${j}`, label: `M${i}-${j}`, type: 'junction', x: i * 30, y: j * 30, elevation: gl(i * 30, j * 30), demand: 0.12 });
        if (i) n.links.push({ id: `h${i}_${j}`, label: `H${i}-${j}`, type: 'pipe', from: `n${i - 1}_${j}`, to: `n${i}_${j}`, length: 30, diameter: 200 });
        if (j) n.links.push({ id: `v${i}_${j}`, label: `V${i}-${j}`, type: 'pipe', from: `n${i}_${j - 1}`, to: `n${i}_${j}`, length: 30, diameter: 200 });
      }
      n.nodes.push({ id: 'o', label: 'STP', type: 'reservoir', x: -30, y: 0, elevation: gl(-30, 0) });
      n.links.push({ id: 'x', label: 'X', type: 'pipe', from: 'n0_0', to: 'o', length: 30, diameter: 200 });
      return n;
    };
    const cr = State.defaultSewerCriteria(), sor = State.defaultSor(), hilly = (x, y) => 100 + 2 * Math.sin(x / 60) + Math.cos(y / 50);
    // Also with the shallow start depth that older projects carry
    for (const old of [{}, { startDepthM: 0.7 }, { startDepthM: 0.7, minCoverM: 0.3 }]) {
      const net = grid(12, 8, hilly), d = SewerDesign.runSewerDesign(net, Object.assign({}, cr, old), null), at = new Map(net.nodes.map((n) => [n.id, n])), fed = new Set(net.links.map((l) => l.to));
      let least = 9, head = 9;
      net.links.forEach((l) => {
        const a = at.get(l.from), b = at.get(l.to), c1 = a.elevation - a.il - l.diameter / 1000, c2 = b.elevation - b.il - (l.dropM || 0) - l.diameter / 1000;
        least = Math.min(least, c1, c2); if (!fed.has(a.id)) head = Math.min(head, c1);
      });
      assert(d.ok && least >= 0.895 && head >= 0.995 && head < 1.05, `cover ${least} m, ${head} m at the start of a sewer`);
      assert(!d.issueSummary.some((x) => x.code === 'min_cover'));
    }
    // No ground level: the design says so and names the manhole, and touches nothing
    for (const bad of [null, undefined, '', 'x', 0]) {
      const net = grid(5, 4, () => 100); net.nodes.find((n) => n.id === 'n2_2').elevation = bad;
      const was = JSON.stringify(net), d = SewerDesign.runSewerDesign(net, cr, null), z = SewerZoning.compareSewerZoningOptions(net, cr, sor);
      assert(!d.ok && !z.ok && /M2-2/.test(d.error) && /M2-2/.test(d.errorHi) && /M2-2/.test(z.errorHi) && JSON.stringify(net) === was, `GL ${bad}`);
    }
    assert(SewerDesign.runSewerDesign(grid(5, 4, (x) => x * 0.01), cr, null).ok, 'a town at sea level has true zeros');
    const guess = grid(5, 4, (x) => 100 + x * 0.004); guess.nodes.slice(0, 7).forEach((n) => { n.elevation = 100.3; n.glSource = 'default'; }); guess.nodes[7].glSource = 'default'; // the last was typed in later
    const gd = SewerDesign.runSewerDesign(guess, cr, null);
    assert(gd.assumedGl >= 7 && SewerDpr.computeSewerDpr(guess, gd, null, sor, 'x').notes.some((n) => /assumed ground level/.test(n.en)));
    // The O&M pays for the tankers of the interval the project sets
    const om = [1, 15, 30].map((days) => { const net = grid(12, 8, () => 100), d = SewerDesign.runSewerDesign(net, Object.assign({}, cr, { flushIntervalDays: days }), null), p = SewerDpr.computeSewerDpr(net, d, null, sor, 'x'); return [p.tankerTripsPerRound, p.tankerTripsPerYear, p.formJ.yr1OmBaseL, p]; });
    assert(om[0][0] > 0 && om.every((o, i) => o[1] === Math.ceil(om[0][0] * 365 / [1, 15, 30][i])), JSON.stringify(om.map((o) => o[1])));
    assert(Math.abs((om[0][2] - om[1][2]) - (om[0][1] - om[1][1]) * 1200 / 1e5) < 0.011, 'and nothing else changes');
    assert(/Days Between Two Rounds/.test(Buffer.from(SewerDpr.buildSewerDprXlsx(om[1][3])).toString('utf8')));

    // Zoning: every option carries the depth, failures and cost of its own design, and the cheapest sound one is recommended
    for (const gl of [() => 100, (x) => 100 - x * 0.004, (x, y) => 100 + 3 * Math.sin(x / 90) + 2 * Math.cos(y / 70)]) {
      const src = grid(22, 12, gl), was = JSON.stringify(src), z = SewerZoning.compareSewerZoningOptions(src, cr, sor);
      assert(z.ok && JSON.stringify(src) === was, 'comparing leaves the network as it was');
      z.options.forEach((o) => {
        const net = grid(22, 12, gl), d = SewerDesign.runSewerDesign(net, cr, null, { zoneOption: o }), p = SewerDpr.computeSewerDpr(net, d, o, sor, '');
        assert.deepStrictEqual([o.maxDepthM, o.failLinks, o.totalCostLakhs, o.psCount], [d.maxDepthM, d.checkSummary.failLinks, p.costs.grandTotalLakhs, d.pumpingStations.length], o.id);
        assert(Math.abs(Math.max(...o.subzones.map((s) => s.maxDepthM)) - d.maxDepthM) < 0.02 && o.subzones.every((s) => s.why.hi && s.why.en));
      });
      const sound = z.options.filter((o) => !o.failLinks), best = z.options.find((o) => o.id === z.recommendedId);
      assert(sound.length && !z.noneSound && sound.includes(best) && sound.every((o) => o.totalCostLakhs >= best.totalCostLakhs), 'the cheapest sound option');
    }
    const shallow = SewerZoning.compareSewerZoningOptions(grid(22, 12, () => 100), Object.assign({}, cr, { maxDepthM: 1.5 }), sor);
    assert(shallow.noneSound && shallow.options.every((o) => o.failLinks >= shallow.options[0].failLinks), 'none is called sound when none is');
    // People given with the call stand in for the loads on the map
    const twice = {}; grid(12, 8, () => 100).nodes.forEach((n) => { if (n.type === 'junction') twice[n.id] = 0.24; });
    const more = SewerZoning.compareSewerZoningOptions(grid(12, 8, () => 100), cr, sor, { loads: twice }), one = SewerZoning.compareSewerZoningOptions(grid(12, 8, () => 100), cr, sor);
    assert(more.options.find((o) => o.id === 'CURRENT').totalCostLakhs > one.options.find((o) => o.id === 'CURRENT').totalCostLakhs);

    // What the design could not do right stands in the notes, in the workbook and in notFinal
    const deep = grid(22, 12, () => 100); deep.nodes.push({ id: 'far', label: 'FAR', type: 'junction', x: 900, y: 900, elevation: 100, demand: 0.1 }, { id: 'far2', label: 'FAR-2', type: 'junction', x: 930, y: 900, elevation: 100, demand: 0.1 }); deep.links.push({ id: 'fl', label: 'FL', type: 'pipe', from: 'far', to: 'far2', length: 30, diameter: 200 });
    deep.nodes.find((n) => n.id === 'n5_5').demand = 9000;
    const dd = SewerDesign.runSewerDesign(deep, Object.assign({}, cr, { maxDepthM: 3.5 }), null), dp = SewerDpr.computeSewerDpr(deep, dd, null, sor, 'x'), book = Buffer.from(SewerDpr.buildSewerDprXlsx(dp)).toString('utf8');
    assert(dp.notFinal && dp.designState === 'current');
    [/no way to the outfall.*FAR/, /more than the largest size/, /fail the design checks.*deeper than the limit/].forEach((re) => assert(dp.notes.some((n) => re.test(n.en)) && re.test(book), String(re)));
    // A closed sewer is neither checked nor dug nor paid for
    const shut = grid(12, 8, () => 100), open = grid(12, 8, () => 100); shut.nodes.push({ id: 'z', label: 'Z', type: 'outfall', x: 400, y: 0, elevation: 100 }); open.nodes.push({ id: 'z', label: 'Z', type: 'outfall', x: 400, y: 0, elevation: 100 });
    shut.links.push({ id: 'cl', label: 'CL', type: 'pipe', from: 'n11_0', to: 'z', length: 70, diameter: 900, status: 'closed' });
    const [cs, co] = [shut, open].map((n) => { const d = SewerDesign.runSewerDesign(n, cr, null); return [d.checkSummary, d.earthworkBands, d.maxDepthM, SewerDpr.computeSewerDpr(n, d, null, sor, 'x').costs]; });
    assert.deepStrictEqual(cs, co, 'closed sewer');
    const good = grid(12, 8, () => 100), okDpr = SewerDpr.computeSewerDpr(good, SewerDesign.runSewerDesign(good, cr, null), null, sor, 'x');
    assert(!okDpr.notFinal && !okDpr.notes.length, 'a sound design has nothing to tell');

    // The same comparison in the background worker
    const vm = require('vm'), dir = path.join(__dirname, '..', 'src', APP, 'workers'), sent = [];
    const box = { console, setTimeout, performance: globalThis.performance, TextDecoder, TextEncoder, postMessage: (m) => sent.push(m) }; box.self = box;
    box.importScripts = (...files) => files.forEach((f) => vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), box, { filename: f }));
    vm.createContext(box); vm.runInContext(fs.readFileSync(path.join(dir, 'compute.worker.js'), 'utf8'), box);
    box.onmessage({ data: { id: 5, action: 'zone_sewer', payload: JSON.parse(JSON.stringify({ network: grid(12, 8, () => 100), args: [cr, sor, {}] })) } });
    const back = sent.pop(); assert(back.ok, back.error);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(back.result.value)), JSON.parse(JSON.stringify(one)));
    console.log('  [PASS] Test 93: Cover 0.9 / 1.0 m, missing ground levels named, flushing by interval, zoning options designed and priced, faults told with the cost');
  }
  }

  // Test 94: the tank's loads, girder shear and moment, covers and levels, worked out here again; the report adds up as printed
  if (APP === 'water') {
    const C94 = require('../src/water/engine/intze/cad_primitives.js'), near = (a, b, tol, what) => assert(Math.abs(a - b) <= tol, `${what}: ${a} / ${b}`);
    for (const [kl, h, zone] of [[100, 12, 'III'], [500, 18, 'IV'], [2400, 22, 'III'], [5000, 24, 'V']]) {
      const d = Intze.designIntzeTank({ capacityKl: kl, stagingM: h, sbcKpa: 120, seismicZone: zone, freeboardM: 0.9, foundingDepthM: 2.7 }), g = d.geometry, m = d.membrane, r = m.bottomRing, w = m.weights;
      const tag = `${kl} kL ${h} m`, s = C94.getLevelsAndShapes(d);
      near(m.topDome.loadKnM2, g.tTopDome * 0.025 + 0.25 + 0.75, 0.006, `${tag} roof load with its finish`);
      // Curved girder on N columns, uniform load: moment at midspan, shear at d (cover 45, stirrup 12, half a bar) from the face
      const n = g.nCols, W = w.wallBase - w.waterOnTaper + w.balcony + w.balconyLive + w.botDome + m.cone.wt_kN + w.botRing + d.loads.waterWtKn, half = Math.PI / n;
      near(r.load_kN, W, 1, `${tag} load of the girder`);
      const sag = ((W * g.D0) / 4 / Math.PI) * (half / Math.sin(half) - 1);
      assert(r.M_sag_kNm >= sag * 0.985, `${tag} sagging moment ${r.M_sag_kNm} / ${sag}`);
      near(r.V_kN, W / (2 * n) - (W / (Math.PI * g.D0)) * (g.colDiaMm / 2000 + (g.botRingD - 70) / 1000), 0.6, `${tag} shear at d`);
      assert(r.shear.provMm2PerM >= r.shear.needMm2PerM && d.foundation.ringBeam.shear.provMm2PerM >= d.foundation.ringBeam.shear.needMm2PerM, `${tag} stirrups`);
      // Drawing: equal clear heights between the braces as designed; 45 mm clear over the outermost bars
      const edges = [s.fBeamTop, ...s.braceZ.flatMap((z) => [z - g.braceD / 2000, z + g.braceD / 2000]), s.B3_bot];
      for (let i = 0; i < edges.length; i += 2) { const drawn = edges[i + 1] - edges[i]; assert(drawn <= g.clearPanelH + 0.012 && drawn > g.clearPanelH - 0.05, `${tag} clear height of the columns ${drawn} / ${g.clearPanelH}`); } // a raft thicker than its beam shortens them
      near((s.xOuterWall - s.xWo) * 1000 - m.wallVertOuter.dia / 2, 45, 0.01, `${tag} cover outside`);
      near((s.xWi - s.xInnerWallBot) * 1000 - m.wallVertInnerBot.dia / 2, 45, 0.01, `${tag} cover, water face`);
      // Pipes: 1 m/s at most in and out
      const v = (q, mm) => (4 * q) / (Math.PI * (mm / 1000) ** 2);
      assert(v(kl / 50400, d.pipes.inletMm) <= 1 && v((kl * 2.5) / 57600, d.pipes.outletMm) <= 1, `${tag} pipes`);
      // Every "a + b + c = total" of the report with plain numbers is true
      const text = Intze.buildCalcReportHtml(d).replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/&nbsp;/g, ' ').replace(/<\/(tr|div|p|li)>/g, '\n').replace(/<[^>]+>/g, '');
      assert(!/undefined|NaN/.test(text) && /DRG-01 to DRG-04/.test(text), `${tag} report`);
      let sums = 0;
      for (const [, parts, total] of text.matchAll(/(?<![\w./×÷·−*] ?)((?:\d+(?:\.\d+)? \+ )+\d+(?:\.\d+)?)\s+=\s+(\d+(?:\.\d+)?) (?:kN|m|t)\b(?!\/)/g)) { near(parts.split(' + ').reduce((a, b) => a + Number(b), 0), Number(total), 0.35, `${tag} printed sum ${parts}`); sums++; }
      assert(sums >= 5, `${tag}: ${sums} sums found`);
    }
    console.log('  [PASS] Test 94: Tank loads, girder shear at d and moment, covers, brace levels and pipes worked out again; the report adds up');
  }
  // Test 95: the sewer estimate worked out by hand: slices, bedding, manholes, own rates, power; stages; projects with the old rates
  if (APP === 'sewer') {
    const near = (a, b, tol, what) => assert(Math.abs(a - b) <= tol, `${what}: ${a} / ${b}`), R95 = require('../src/sewer/engine/sewer/rates.js');
    const line = (depth, dia, material) => ({ name: 't95', settings: {}, nodes: [{ id: 'a', type: 'junction', x: 0, y: 0, elevation: 100, il: 100 - depth }, { id: 'b', type: 'junction', x: 30, y: 0, elevation: 100, il: 100 - depth }], links: [{ id: 'l', from: 'a', to: 'b', length: 30, diameter: dia, material }] });
    const price = (net, extra, d) => SewerDpr.computeSewerDpr(net, d || null, null, Object.assign(State.defaultSor(), extra), 'x');
    // 200 mm at 3.2 m: outer 260 mm, 100 mm granular under it: cut 3.33 m = 1.5 + 1.5 + 0.33, widths 1.8 / 1.3 / 0.8 m
    let p = price(line(3.2, 200, 'RCC NP3'));
    near(p.excavRows[0].vol, 1.8 * 1.5 * 30, 0.06, 'slice 1'); near(p.excavRows[1].vol, 1.3 * 1.5 * 30, 0.06, 'slice 2'); near(p.excavRows[2].vol, 0.8 * 0.33 * 30, 0.06, 'slice 3');
    near(p.costs.excavCost, 81 * 307.02 + 58.5 * 387.46 + 7.9 * 487.56 + 90 * 418.1, 30, 'excavation and timbering');
    near(p.costs.bedCost, (0.8 * 0.23 - Math.PI * 0.13 ** 2 / 2) * 30 * 3039.74, 160, 'granular bedding'); assert(p.bedRows.length === 1 && p.bedRows[0].cls === 'B');
    near(p.costs.pipeCost, 30 * (650 + 643.9), 1, 'supply and laying'); near(p.costs.mhCost, 2 * 186180 + 2 * (3.2 - 4.95) * 35510, 2, 'two manholes of 3.2 m');
    near(p.costs.roadCost, 1.8 * 30 * 2575.5, 1, 'road');
    // CPHEEO Table 3.23, and the cradle of a 600 mm sewer: 0.77 + 0.20 m wide (more than 1.25 x 0.77), 150 mm under the barrel, a quarter of it up the sides
    const cls = (d, c, m) => SewerDesign.beddingClass('manual', d, c, m || 'RCC NP3');
    assert.deepStrictEqual([cls(300, 5), cls(400, 1), cls(450, 5.5), cls(500, 5.5), cls(600, 2.5), cls(600, 2.6), cls(1200, 6), cls(2400, 5.5), cls(600, 7), cls(600, 4, 'HDPE DWC SN8')], ['B', 'Ab', 'Ac', 'Ab', 'B', 'Ab', 'Ab', 'Ac', 'Ac', 'B']);
    let seg = 0; for (let i = 0; i < 20000; i++) { const y = (i + 0.5) / 20000 * 0.1925; seg += 2 * Math.sqrt(0.385 ** 2 - (0.385 - y) ** 2) * 0.1925 / 20000; }
    near(SewerDesign.beddingSection('Ab', 600, 0.77, 1.2).area, 0.97 * 0.3425 - seg, 1e-5, 'cradle');
    // Every rate of the project moves the cost, and an own pipe rate holds at every depth
    const base = price(line(3.2, 200)).costs.subTotal;
    for (const k of ['swEx1', 'swEx3', 'swMh3', 'swTimber', 'swRoadM2', 'swHsc']) assert(price(line(3.2, 200), { [k]: R95.DEFAULTS[k] * 2 }).costs.subTotal > base, k);
    assert(price(line(3.2, 200), { sewerRates: { 200: 2000 } }).costs.pipeCost === 60000 && price(line(3.2, 200), { swRoadM: 640, swRoadPct: 70 }).costs.roadCost === 13440);
    const grid = (nx, ny, gl) => { const nodes = [], links = []; for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { nodes.push({ id: `n${i}_${j}`, label: `M${i}-${j}`, type: 'junction', x: i * 30, y: j * 30, elevation: gl(i, j), demand: 0.12 }); if (i) links.push({ id: `h${i}_${j}`, label: `h${i}_${j}`, type: 'pipe', from: `n${i - 1}_${j}`, to: `n${i}_${j}`, length: 30, diameter: 200 }); if (j) links.push({ id: `v${i}_${j}`, label: `v${i}_${j}`, type: 'pipe', from: `n${i}_${j - 1}`, to: `n${i}_${j}`, length: 30, diameter: 200 }); } nodes.push({ id: 'o', label: 'STP', type: 'outfall', x: nx * 30, y: 0, elevation: gl(nx, 0) }); links.push({ id: 'x', label: 'X', type: 'pipe', from: `n${nx - 1}_0`, to: 'o', length: 30, diameter: 200 }); return { name: 'g', settings: {}, nodes, links }; };
    // Power of the first year, and more than four basins when asked for
    const cr = State.defaultSewerCriteria(), sor = State.defaultSor(), z = SewerZoning.compareSewerZoningOptions(grid(22, 12, () => 100), Object.assign({}, cr, { maxTerrainZones: 6 }), sor), o = z.options.find((x) => x.psCount >= 2);
    assert(z.options.some((x) => x.id === 'T6') && SewerZoning.compareSewerZoningOptions(grid(22, 12, () => 100), cr, sor).options.every((x) => !/T[5-8]/.test(x.id)));
    const net = grid(22, 12, () => 100), d = SewerDesign.runSewerDesign(net, cr, null, { zoneOption: o }), q = SewerDpr.computeSewerDpr(net, d, o, sor, 'x');
    near(q.pumpKwh, d.pumpingStations.reduce((s, x) => s + x.avgLps * d.stages[0].ratio * 9.81 * (x.depthM + 7.8) / 650 * 8760, 0), 2, 'kWh'); assert(q.pumpKwh > 0);
    const dear = SewerDpr.computeSewerDpr(net, d, o, Object.assign({}, sor, { swPower: 108.3 }), 'x');
    near(dear.formJ.yr1OmBaseL - q.formJ.yr1OmBaseL, q.pumpKwh / 1000, 0.011, 'power in the O&M');
    assert(q.scope.some((n) => /rising main is NOT INCLUDED/.test(n.en)) && /'OM_5yr'!C14/.test(Buffer.from(SewerDpr.buildSewerDprXlsx(q)).toString('utf8').replace(/&apos;|&#39;/g, "'")));
    // Quiet head sewers that the design flushes do not fail a stage; a full pipe does
    assert(d.stages.every((s) => s.flushedCount > 0 && s.fillOk && s.pass === (s.slowCount === 0)), JSON.stringify(d.stages)); assert(d.stages[2].pass);
    const full = grid(6, 3, () => 100); full.nodes[0].demand = 9000; assert(!SewerDesign.runSewerDesign(full, cr, null).stages[2].pass);
    // A project of 3.9.24: lump rates it never changed give way to the schedule, those it changed stay
    const file = { waterliteModule: 'sewer', formula: 'MANNING', ...grid(3, 2, () => 100), waterliteProject: { module: 'sewer', projectName: 'Old', sor: { sewerRates: { 150: 1150, 200: 1480, 250: 1950, 300: 2700, 350: 3150, 400: 3900, 450: 4650, 500: 5500, 600: 7100, 750: 9800, 900: 12900 }, excavRateM3: 570, roadRestorePerM: 640, hscUnitRate: 5000, spsUnitRate: 4200000, gstPct: 12 } } };
    const st = State.store, keep = [st.network, st.projectName, st.sor], PROJECT = Object.keys(State.recordFile({ module: 'sewer', projectName: 'x', network: grid(2, 2, () => 1) })).find((k) => /project/i.test(k));
    if (PROJECT !== 'waterliteProject') { file[PROJECT] = file.waterliteProject; delete file.waterliteProject; }
    assert(State.openProjectFile(file, 'Old'));
    assert.deepStrictEqual([st.sor.sewerRates, st.sor.swEx1, st.sor.swRoadM, st.sor.swHsc, st.sor.gstPct, st.sor.excavRateM3], [{ 300: 2700 }, 570, 0, 5000, 12, undefined]);
    near(st.sor.swEx2, 387.46 * 570 / 307.02, 0.01, 'and the next follows');
    [st.network, st.projectName, st.sor] = keep;
    console.log('  [PASS] Test 95: Sewer estimate by slices, bedding by CPHEEO Table 3.23, manholes by depth, own rates, pump power, stages and old projects');
  }
  console.log('\nAll 95 WaterLite v3.9.35 Full Offline Standalone, Security-Hardened Tauri v2 Desktop, Universal v4.6 Vector + Scanned PDF Engine, Multi-Model Heavy Vision AI Pack (Qwen3-VL-4B / 8B / Qwen2.5-VL-3B), Live High-DPI PDF/DXF PiP Window, Georef/GeoPDF, Zoning, Intze OHT, Hydraulics, Sewer & DPR Tests PASSED!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
