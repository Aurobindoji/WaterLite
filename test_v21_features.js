/**
 * WaterLite v2.1 Feature Test Suite
 * Verifies:
 *  1. EPANET 2.2 .INP Importer (SI roundtrip, US GPM/ft/in conversion, Pumps/Valves/Patterns, Coordinates/Vertices)
 *  2. Auto-Diameter / Pipe Sizing Assistant (high-velocity upsizing, low-pressure bottleneck upsizing, economy downsizing)
 *  3. Gravity Sewer / Manning's Equation Solver (exact circular partial flow math, cumulative routing, surcharge/silting/adverse checks)
 */
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const Solver = require('./solver.js');
const Geo = require('./geo.js');
const Export = require('./export_gis.js');
const EpanetImport = require('./epanet_importer.js');
const Sizer = require('./sizing.js');
const Sewer = require('./sewer_solver.js');

// Load samples.js
const sCtx = vm.createContext({ window: {} });
vm.runInContext(fs.readFileSync(path.join(__dirname, 'samples.js'), 'utf8'), sCtx);
const Samples = sCtx.window.WaterLiteSamples;

console.log('Running WaterLite v2.1 Feature Tests (EPANET .INP Import, Auto-Sizer, Gravity Sewer Manning)...\n');

// --- TEST 1: EPANET .INP Export -> Import -> Solve Roundtrip (Gravity, Pumped, PRV/FCV) ---
['gravityLoop', 'pumpedTank', 'prvFcvZone'].forEach((key) => {
  const orig = Samples[key];
  const origRes = Solver.solveNetwork(orig);
  assert(origRes.ok, `Original ${key} failed to solve`);

  const inpText = Export.exportToEPANET(orig, Geo.createDefaultGeo(orig));
  const imp = EpanetImport.parseEPANET(inpText, `${key}.inp`);
  assert(imp.ok, `parseEPANET failed for ${key}: ${imp.error}`);
  assert.strictEqual(imp.network.nodes.length, orig.nodes.length, `${key} node count mismatch`);
  assert.strictEqual(imp.network.links.length, orig.links.length, `${key} link count mismatch`);

  const impRes = Solver.solveNetwork(imp.network);
  assert(impRes.ok, `Imported ${key} failed to solve: ${(impRes.errors || []).join('; ')}`);
  assert(Math.abs(impRes.summary.totalDemandLps - origRes.summary.totalDemandLps) < 0.05, `${key} total demand mismatch`);
  assert(Math.abs(impRes.summary.minPressure - origRes.summary.minPressure) < 1.5, `${key} min pressure mismatch`);
});
console.log('  [PASS] Test 1: EPANET .INP Export -> Import -> Solve Roundtrip (Gravity, Pumped, PRV/FCV)');

// --- TEST 2: EPANET .INP US Units (GPM / ft / in / psi) + Lat/Lng Georef + Vertices ---
const usInp = `
[TITLE]
US GPM Sample Network

[OPTIONS]
Units GPM
Headloss H-W
Pattern P1

[RESERVOIRS]
R1 300

[JUNCTIONS]
J1 200 158.503
J2 180 158.503

[PIPES]
P1 R1 J1 1000 8 130 0 Open ; DI
P2 J1 J2 1000 6 140 0 Open ; HDPE

[PATTERNS]
P1 0.8 1.2 1.0

[COORDINATES]
R1 82.9700 25.3150
J1 82.9750 25.3150
J2 82.9800 25.3180

[VERTICES]
P2 82.9775 25.3170

[END]
`;
const usImp = EpanetImport.parseEPANET(usInp, 'us_gpm.inp');
assert(usImp.ok, 'US GPM INP parse failed');
assert.strictEqual(usImp.stats.units, 'GPM');
assert(usImp.stats.georeferenced, 'Lat/Lng EPANET coordinates should auto-enable UTM georeferencing');
const j1 = usImp.network.nodes.find((n) => n.id === 'J1');
const p1 = usImp.network.links.find((l) => l.id === 'P1');
const p2 = usImp.network.links.find((l) => l.id === 'P2');
assert(Math.abs(j1.demand - 10.0) < 0.05, `158.503 GPM should convert to ~10 L/s, got ${j1.demand}`);
assert(Math.abs(p1.length - 304.8) < 0.2, `1000 ft should convert to 304.8 m, got ${p1.length}`);
assert(Math.abs(p1.diameter - 203.2) < 0.2, `8 in should convert to 203.2 mm, got ${p1.diameter}`);
assert.strictEqual(p1.material, 'DI');
assert.strictEqual(p2.material, 'HDPE');
assert(Array.isArray(p2.vertices) && p2.vertices.length === 3, 'Pipe P2 should preserve intermediate [VERTICES]');
const usSolve = Solver.solveNetwork(usImp.network);
assert(usSolve.ok, 'Converted US GPM network should solve cleanly');
console.log(`  [PASS] Test 2: EPANET US Units (GPM/ft/in -> L/s/m/mm), Lat/Lng UTM Georef & Pipe Vertices`);

// --- TEST 3: Auto-Diameter / Pipe Sizing Assistant (Undersized -> Fix Velocity & Pressure) ---
const undersized = JSON.parse(JSON.stringify(Samples.gravityLoop));
undersized.links.forEach((l) => { if (l.type === 'pipe') l.diameter = 100; }); // deliberately way too small!
const beforeBad = Solver.solveNetwork(undersized);
assert(beforeBad.ok);
assert(beforeBad.summary.maxVelocity > 3.0 || beforeBad.summary.minPressure < 10, 'Undersized test case should violate velocity/pressure');

const sizeRes = Sizer.autoSizeNetwork(undersized, {
  minVelocity: 0.6,
  maxVelocity: 2.0,
  minPressure: 15,
  minDiameter: 75,
  maxDiameter: 600,
  autoMaterial: true
});
assert(sizeRes.ok, `Auto-sizer failed: ${sizeRes.error}`);
assert(sizeRes.summary.upsized > 0, 'Auto-sizer should upsize bottleneck pipes');
assert(sizeRes.after.maxVelocity <= 2.05, `After sizing maxV should be <= 2.05 m/s, got ${sizeRes.after.maxVelocity}`);
assert(sizeRes.after.minPressure >= 15.0, `After sizing minP should be >= 15 m, got ${sizeRes.after.minPressure}`);

const appliedCount = Sizer.applySizingResult(undersized, sizeRes);
assert.strictEqual(appliedCount, sizeRes.summary.pipesChanged);
const verifyRes = Solver.solveNetwork(undersized);
assert(verifyRes.ok && verifyRes.summary.minPressure >= 15.0 && verifyRes.summary.maxVelocity <= 2.05);
console.log(`  [PASS] Test 3: Auto-Diameter Upsizing (minP ${beforeBad.summary.minPressure.toFixed(1)}m -> ${verifyRes.summary.minPressure.toFixed(1)}m, maxV ${beforeBad.summary.maxVelocity.toFixed(2)} -> ${verifyRes.summary.maxVelocity.toFixed(2)} m/s, ${appliedCount} pipes)`);

// --- TEST 4: Auto-Diameter Economy Downsizing (Oversized -> Optimize) ---
const oversized = JSON.parse(JSON.stringify(Samples.simpleBranch));
oversized.links.forEach((l) => { if (l.type === 'pipe') l.diameter = 500; }); // wildly oversized
const downRes = Sizer.autoSizeNetwork(oversized, {
  minVelocity: 0.6,
  maxVelocity: 2.0,
  minPressure: 12,
  minDiameter: 75,
  maxDiameter: 600,
  allowDownsize: true
});
assert(downRes.ok);
assert(downRes.summary.downsized > 0, 'Oversized network should be downsized for economy');
assert(downRes.after.minPressure >= 12.0 && downRes.after.maxVelocity <= 2.05, 'Downsized network must still satisfy constraints');
console.log(`  [PASS] Test 4: Auto-Diameter Economy Downsizing (${downRes.summary.downsized} oversized pipes optimized)`);

// --- TEST 5: Exact Manning's Circular Pipe Partial Flow Mathematics ---
// D = 0.30 m, n = 0.013, S = 0.005 (1:200)
const D = 0.30, n = 0.013, S = 0.005;
const aFull = (Math.PI * D * D) / 4;
const rFull = D / 4;
const expectedVFull = (1 / n) * Math.pow(rFull, 2 / 3) * Math.sqrt(S);
const expectedQFull = aFull * expectedVFull; // m3/s
// At exact half-full (d/D = 0.50), hydraulic radius R = R_full, so V = V_full and Q = 0.5 * Q_full!
const halfSol = Sewer.solveCircularPipeManning(expectedQFull * 0.5, D, n, S);
assert(Math.abs(halfSol.qFullLps - expectedQFull * 1000) < 0.05, 'Q_full exact formula check');
assert(Math.abs(halfSol.depthRatio - 0.5) < 0.002, `Half-flow d/D should be 0.500, got ${halfSol.depthRatio}`);
assert(Math.abs(halfSol.velocity - expectedVFull) < 0.01, `Half-flow V should equal V_full (${expectedVFull.toFixed(3)}), got ${halfSol.velocity.toFixed(3)}`);
assert(!halfSol.surcharged);

// Surcharged check: Q = 1.25 * Q_full
const surSol = Sewer.solveCircularPipeManning(expectedQFull * 1.25, D, n, S);
assert(surSol.surcharged && surSol.depthRatio > 1.0, 'Q > Q_full must trigger surcharge');
console.log(`  [PASS] Test 5: Exact Manning's Circular Pipe Math (Q_full=${halfSol.qFullLps.toFixed(2)} L/s, half d/D=${halfSol.depthRatio.toFixed(3)}, V=${halfSol.velocity.toFixed(3)} m/s)`);

// --- TEST 6: Gravity Sewer Sample Network Cumulative Flow & Design Checks ---
const sewerRes = Sewer.solveSewerNetwork(Samples.gravitySewer);
assert(sewerRes.ok && sewerRes.isSewer, 'Gravity sewer sample should solve cleanly');
assert(Math.abs(sewerRes.summary.totalDemandLps - 36.0) < 0.01, `Expected 36.0 L/s total sewage inflow, got ${sewerRes.summary.totalDemandLps}`);
assert(Math.abs(sewerRes.summary.totalSupplyLps - 36.0) < 0.01, `Outfall discharge should conserve total inflow 36.0 L/s, got ${sewerRes.summary.totalSupplyLps}`);
const s6 = sewerRes.linkResults['S6'];
assert(Math.abs(s6.flowLps - 36.0) < 0.01, 'Final trunk CO-6 should carry full 36.0 L/s');
assert(s6.depthRatio > 0.2 && s6.depthRatio < 0.85, `Trunk d/D should be realistic, got ${s6.depthRatio}`);
assert(s6.velocity >= 0.6 && s6.velocity <= 3.0, `Trunk V should satisfy self-cleansing, got ${s6.velocity}`);
console.log(`  [PASS] Test 6: Gravity Sewer Trunk Routing (Inflow=Outfall=36.0 L/s, Trunk d/D=${s6.depthRatio.toFixed(2)}, V=${s6.velocity.toFixed(2)} m/s)`);

// --- TEST 7: Gravity Sewer Warnings (Surcharge, Silting, Adverse Slope) ---
const badSewer = {
  name: 'Bad Sewer Check',
  settings: { sewerPeakFactor: 1.0, minSelfCleanVel: 0.6, maxFillRatio: 0.8 },
  nodes: [
    { id: 'M1', type: 'junction', label: 'MH-1', x: 0, y: 0, elevation: 80, il: 79.0, demand: 0.2 },
    { id: 'M2', type: 'junction', label: 'MH-2', x: 100, y: 0, elevation: 80, il: 79.0, demand: 80.0 },
    { id: 'M3', type: 'reservoir', label: 'OUT', x: 200, y: 0, elevation: 79.5, il: 78.8 }
  ],
  links: [
    { id: 'L1', type: 'pipe', label: 'Flat-1', from: 'M1', to: 'M2', length: 50, diameter: 200, material: 'RCC', status: 'open' },
    { id: 'L2', type: 'pipe', label: 'Small-2', from: 'M2', to: 'M3', length: 100, diameter: 150, material: 'RCC', status: 'open' }
  ]
};
const badRes = Sewer.solveSewerNetwork(badSewer);
assert(badRes.ok);
assert.strictEqual(badRes.linkResults['L1'].status, 'adverse', 'Equal IL pipe should be flagged adverse');
assert.strictEqual(badRes.linkResults['L2'].status, 'surcharged', 'Overloaded 150mm sewer should be flagged surcharged');
assert(badRes.warnings.length >= 2, 'Expected adverse + surcharge warnings');
console.log(`  [PASS] Test 7: Gravity Sewer Hazard Detection (${badRes.warnings.length} warnings: adverse slope & surcharge)`);

console.log('\nAll 7 WaterLite v2.1 feature tests passed!');
