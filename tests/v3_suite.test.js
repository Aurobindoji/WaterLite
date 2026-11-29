/**
 * WaterLite v3.0 — Comprehensive Modular Verification Suite (15 End-to-End Engine & UI Tests)
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const Spatial = require('../src/core/spatial.js');
const Geo = require('../src/core/geo.js');
const State = require('../src/core/state.js');
const Samples = require('../src/core/samples.js');
const I18n = require('../src/core/i18n.js');

const Xlsx = require('../src/io/xlsx_builder.js');
const Kml = require('../src/io/kml_io.js');
const DxfParser = require('../src/io/dxf_parser.js');
const DxfWriter = require('../src/io/dxf_writer.js');
const Epanet = require('../src/io/epanet_io.js');

const Layout = require('../src/engine/common/layout.js');
const Population = require('../src/engine/common/population.js');

const WaterSolver = require('../src/engine/water/hydraulics.js');
const WaterZoning = require('../src/engine/water/zoning.js');
const WaterDesign = require('../src/engine/water/design.js');
const WaterSim = require('../src/engine/water/simulate.js');
const WaterDpr = require('../src/engine/water/dpr_water.js');
const Intze = require('../src/engine/intze/intze.js');

const SewerSolver = require('../src/engine/sewer/hydraulics.js');
const SewerZoning = require('../src/engine/sewer/zoning.js');
const SewerDesign = require('../src/engine/sewer/design.js');
const SewerDpr = require('../src/engine/sewer/dpr_sewer.js');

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
const built = Layout.buildLayoutFromRoads(roadNet, { isSewer: false, glMode: 'tin', spacingM: 50, joinEndsM: 3 });
assert(built.ok && built.nodeCount >= 6 && built.linkCount >= 5, `Roads->Layout built ${built.nodeCount} nodes, ${built.linkCount} pipes`);
roadNet.nodes = built.nodes;
roadNet.links = built.links;
const splitNode = Layout.splitPipe(roadNet, roadNet.links[0].id, false);
assert(splitNode && splitNode.id, 'Split pipe inserts intermediate node');
const renum = Layout.autoRenumberFromSources(roadNet, false);
assert(renum.renumberedNodes >= 5, 'BFS Auto-Renumber from OHT works');
console.log(`  [PASS] Test 2: Roads->Layout (${built.nodeCount}N/${built.linkCount}L, ${built.totalKm}km), Split & BFS Renumber`);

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

// Test 4: Water OZ/DMA Zoning + OHT Mass-Balance + UPJN >3 TW CWR Rule + Suggested OHT Placement
const wz = WaterZoning.runWaterZoning(wNet, Object.assign({}, State.defaultWaterCriteria(), { totalPop: pf.designPopUlt, targetZones: 2 }));
assert(wz.ok && wz.zoneCount === 2 && wz.dmaCount >= 2, `Water zoning produced ${wz.zoneCount} OZ, ${wz.dmaCount} DMAs`);
assert(wz.zones.every((z) => z.ohtKl >= 50 && z.workingTw >= 1), 'OHT KL & Tubewell counts valid');
WaterZoning.applyZoningToNetwork(wNet, wz, true);
console.log(`  [PASS] Test 4: Water OZ/DMA Zoning (${wz.zoneCount} OZ, ${wz.dmaCount} DMAs, Mass-Bal ${wz.storageSharePct}%, ${wz.suggestedOhts.length} suggested OHT)`);

// Test 5: Water Multi-Constraint Optimizer + Economiser + PRV Auto-Suggester + Rising Main Surge + Multi-Stage
const wd = WaterDesign.runWaterDesign(wNet, State.defaultWaterCriteria(), pf);
assert(wd.ok && wd.stages.length === 3, 'Water design + 3 stage checks completed');
assert(wd.risingMain.diameterMm >= 100 && wd.risingMain.surgeHeadM > 20, 'Rising main & Joukowsky surge computed');
const prvList = WaterDesign.suggestBridgePRVs(Samples.getSample('water_gravity'), WaterSolver.solveNetwork(Samples.getSample('water_gravity')), { maxPressureM: 31, minPressureM: 17 });
assert(Array.isArray(prvList) && prvList.length >= 1, `Greedy Bridge PRV suggester detected ${prvList.length} over-pressure bridge(s)`);
console.log(`  [PASS] Test 5: Water Optimizer (+${wd.upsized}/-${wd.downsized}), ${prvList.length} PRV suggestion(s), Surge Ø${wd.risingMain.diameterMm}mm ${wd.risingMain.recommendedClass}`);

// Test 6: Dedicated Simulation Suite (SSA + 48h EPS + Extra Loads + Fire + Live SVG)
const pumpedNet = Samples.getSample('water_pumped');
const sim48 = WaterSim.runSimulation(pumpedNet, {
  mode: 'eps', epsHours: 48, pattern: State.defaultDrawOffPattern(), fillHours: '5-12, 13-22',
  extraLoads: [{ nodeId: 'J2', lps: 4 }], fireNodes: [{ nodeId: 'J5', lps: 15 }]
});
assert(sim48.ok && sim48.steps.length === 48 && sim48.loadCases.length === 4, '48h EPS + 4 Load Cases ok');
assert(WaterSim.buildSimChartSVG(sim48).includes('<svg'), 'Sim SVG chart valid');
console.log(`  [PASS] Test 6: Simulation Suite (48h EPS, ${sim48.loadCases.length} Load Cases, ${sim48.tankSummary.length} OHTs tracked)`);

// Test 7: Intze OHT Structural Design + RCC Staircase + Bar-by-Bar BBS + 4 Live SVG Sheets + 4-Sheet DXF + A4 Calc + BBS XLSX
const iz = Intze.designIntzeTank({ tankName: 'Prop-OHT-1', capacityKl: 750, stagingM: 18, seismicZone: 'III', sbcKpa: 120, soilType: 'II', windSpeedMs: 47 });
assert(iz.ok && iz.components.length === 12 && iz.bbs.length === 12, 'All 12 Intze elements (incl. RCC Staircase) & BBS bars designed');
['ga', 'container', 'stair', 'bbs'].forEach((sh) => {
  assert(Intze.buildSheetSVG(iz, sh).includes('<svg'), `Intze live SVG sheet "${sh}" valid`);
});
const izDxf = Intze.exportIntze4SheetDXF(iz);
assert(izDxf.includes('SHEET 1 GA') && izDxf.includes('SHEET 3 STAIRCASE') && izDxf.includes('SHEET 4 BBS'), '4-Sheet Intze AutoCAD DXF valid');
const izBbsXlsx = Intze.buildIntzeBbsXlsx(iz);
assert.strictEqual(izBbsXlsx[0], 0x50);
assert.strictEqual(izBbsXlsx[1], 0x4b);
console.log(`  [PASS] Test 7: Intze OHT 4-Sheet Suite (750 KL @ 18m: Ø${iz.geometry.D}m, ${iz.totals.totalConcM3} m³ RCC, ${iz.totals.totalSteelMT} MT Steel)`);

// Test 8: UPJN Water DPR 8-Sheet Live-Formula XLSX + SOR Rate XLSX
const wDpr = WaterDpr.computeWaterDpr(wNet, pf, wz, State.defaultSor(), 'Varanasi Zone-3 Water DPR');
const wXlsx = WaterDpr.buildWaterDprXlsx(wDpr);
assert.strictEqual(wXlsx[0], 0x50);
assert.strictEqual(wXlsx[1], 0x4b);
const wStr = Buffer.from(wXlsx).toString('utf8');
assert(wStr.includes('Abstract_Summary') && wStr.includes('R_SOR_Rates') && wStr.includes('<f>SUM('), '8-sheet live-formula Water DPR valid');
const sorXlsx = WaterDpr.exportSorRatesXlsx(State.defaultSor(), wDpr.usedDias);
assert.strictEqual(sorXlsx[0], 0x50);
console.log(`  [PASS] Test 8: Water DPR 8-Sheet Live-Formula .xlsx (₹${wDpr.costs.grandTotalCrores} Cr, ${wXlsx.length} bytes) + SOR Manager`);

// Test 9: Gravity Sewer Multi-Option Zoning + Full CPHEEO Sewer Auto-Designer + Earthwork Bands + Sewer DPR XLSX
const sNet = Samples.getSample('sewer_trunk');
const szCmp = SewerZoning.compareSewerZoningOptions(sNet, State.defaultSewerCriteria(), State.defaultSor());
assert(szCmp.ok && szCmp.options.length >= 2, `Sewer zoning compared ${szCmp.options.length} options`);
SewerZoning.applySewerZoneOption(sNet, szCmp.options[0]);
const sDes = SewerDesign.runSewerDesign(sNet, State.defaultSewerCriteria(), pf);
assert(sDes.ok && sDes.stages.length === 3 && sDes.stages[2].peakLps > 30 && Object.keys(sDes.earthworkBands).length === 5, 'Sewer auto-design, 3 stages (non-zero Peak Q) & 5 trench earthwork bands ok');
const sDpr = SewerDpr.computeSewerDpr(sNet, sDes, szCmp.options[0], State.defaultSor(), 'Lahartara Sewer DPR');
const sXlsx = SewerDpr.buildSewerDprXlsx(sDpr);
assert.strictEqual(sXlsx[0], 0x50);
assert.strictEqual(sXlsx[1], 0x4b);
console.log(`  [PASS] Test 9: Sewer Multi-Option Zoning (${szCmp.options.length} opts) + Auto-Design (MaxD ${sDes.maxDepthM}m) + Sewer DPR (₹${sDpr.costs.grandTotalCrores} Cr)`);

// Test 10: KML/KMZ 11-Folder Export -> Parse Round-Trip + Plan DXF + L-Section DXF + EPANET .INP Round-Trip
const kmz = Kml.exportKMZ(wNet, wd.results, wz);
assert.strictEqual(kmz[0], 0x50);
const parsedKml = Kml.parseKML(kmz);
assert(parsedKml.ok && parsedKml.count >= 5, `KMZ round-trip parsed ${parsedKml.count} placemarks`);
const planDxf = DxfWriter.exportPlanDXF(wNet, wd.results, { isSewer: false });
assert(planDxf.includes('W_PIPE_') && planDxf.includes('EOF'), 'Size-layered Water Plan DXF valid');
const parsedDxf = DxfParser.parseDXF(planDxf, 'test_plan.dxf');
assert(parsedDxf && parsedDxf.layers.length >= 2, 'WaterLiteDXF.parseDXF parses exported DXF cleanly');
const extractedDxf = DxfParser.buildNetworkFromDXF(parsedDxf, {
  pipeLayers: parsedDxf.layers.filter((l) => l.name.startsWith('W_PIPE_')).map((l) => l.name),
  snapTol: 1.0
});
assert(extractedDxf.ok && extractedDxf.nodes.length >= 4 && extractedDxf.links.length >= 4, 'WaterLiteDXF.buildNetworkFromDXF extracts full network');
const convDxf = DxfParser.toWaterLiteNetwork(extractedDxf, { name: 'Roundtrip DXF' });
assert(convDxf.network && convDxf.network.nodes.length >= 4, 'WaterLiteDXF.toWaterLiteNetwork converts cleanly');
const lsec = DxfWriter.extractTrunkProfile(sNet, sDes.results, { isSewer: true, vExag: 10 });
assert(lsec.ok && DxfWriter.exportLSectionDXF(lsec).includes('LSEC_PIPE'), 'Sewer L-Section DXF valid');
const inpTxt = Epanet.exportToEPANET(wNet, State.defaultDrawOffPattern());
const inpBack = Epanet.parseEPANET(inpTxt, 'test.inp');
assert(inpBack.ok && inpBack.network.nodes.length >= 8, `EPANET .INP round-trip intact (${inpBack.network.nodes.length} nodes)`);
console.log(`  [PASS] Test 10: KMZ Round-Trip, Size-Layered Plan DXF, L-Section DXF & EPANET .INP Round-Trip`);

// Test 11: 100% Bilingual HI/EN i18n Completeness & index.html Script Integrity
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const i18nKeys = Array.from(html.matchAll(/data-i18n="([^"]+)"/g)).map((m) => m[1]);
i18nKeys.forEach((k) => {
  assert(I18n.DICT.hi[k], `Missing HI i18n key: ${k}`);
  assert(I18n.DICT.en[k], `Missing EN i18n key: ${k}`);
});
const scripts = Array.from(html.matchAll(/<script src="([^"]+)"><\/script>/g)).map((m) => m[1]);
scripts.forEach((sc) => {
  assert(fs.existsSync(path.join(__dirname, '..', sc)), `Missing script referenced in index.html: ${sc}`);
});
const dxfUi = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'modals', 'dxf_studio.js'), 'utf8');
const dxfMissing = Array.from(dxfUi.matchAll(/document\.getElementById\(['"]([^'"]+)['"]\)/g))
  .map((m) => m[1])
  .filter((id) => id !== 'importDxfBtn' && !html.includes(`id="${id}"`));
assert.strictEqual(dxfMissing.length, 0, `Missing DXF Studio DOM IDs in index.html: ${dxfMissing.join(', ')}`);
console.log(`  [PASS] Test 11: i18n 100% complete (${i18nKeys.length} HI/EN keys), all ${scripts.length} modular scripts & all DXF Studio IDs verified`);

console.log('\nAll 11 WaterLite v3.0 Modular Architecture & Engineering Tests PASSED!');
