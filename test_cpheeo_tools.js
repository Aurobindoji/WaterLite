/**
 * Unit Tests for WaterLite CPHEEO Engineering Tools Engine (cpheeo_tools.js)
 * Verifies exact formulas from CPHEEO Manual on Water Supply & Treatment (Part A — Engineering):
 *  1. Design & Demand (Tables 2.4 & 2.7, Eq. 2.1 Fire Demand 100*sqrt(P), 15%/11% Loss, Peak Factor)
 *  2. Zoning (Sec 12.2.5 ΔGL > 20m Pressure Zones, Cross-Connections, Sec 12.11.3 Commanding LSL)
 *  3. DMA & NRW Audit (Sec 14.7 500–3000 HSC, Eq. 12.16–12.18 NRW, NNF = MNF - LNF, Commercial Loss)
 *  4. CWR & IS 1710 Sump (Sec 2.8.1.17 25% ESR, Sec 5.3b 1.5 hr sump, Sec 5.2.7 V <= 0.3 m/s & clearances)
 *  5. OHT / ESR (Table 2.7 Sl. 12: 33% urban / 50% rural, SWD 3/4/5m, 1/3 Fire reserve, LSL Staging)
 *  6. Tubewell & Rising Main (Sec 2.8.1.17 11% loss + 25% CWR, Eq. 4.3 K=Q/h, Lea's Eco Dia, kW/HP)
 */
const assert = require('assert');
global.window = {};
require('./samples.js');
const Samples = global.window.WaterLiteSamples;
const C = require('./cpheeo_tools.js');
const Solver = require('./solver.js');

console.log('Running WaterLite CPHEEO Engineering Tools Tests...\n');

// Test 1: CPHEEO Design & Demand + Fire Eq. 2.1 + Live Network Audit
const net = JSON.parse(JSON.stringify(Samples.gravityLoop));
const solved = Solver.solveNetwork(net);
const des = C.computeDesignAndAudit({
  cityClass: 'metro',
  population: 100000,
  cityPopulation: 400000,
  lpcd: 150,
  peakFactor: 2.5,
  sourceType: 'surface',
  floatingPct: 5,
  semiCommPct: 5,
  terrain: 'plain'
}, net, solved);

assert.strictEqual(des.domesticKld, 15000, '100k * 150 LPCD = 15,000 KLD');
// City fire = 100 * sqrt(400) = 2000 m3/day; OZ share = 100k/400k = 500 KLD; 1/3 ESR fire = 166.67 KL
assert(Math.abs(des.cityFireKld - 2000) < 0.01, `City fire Eq. 2.1 should be 2000 KLD, got ${des.cityFireKld}`);
assert(Math.abs(des.ozFireKld - 500) < 0.01, `OZ fire should be 500 KLD, got ${des.ozFireKld}`);
assert(Math.abs(des.esrFireReserveKl - 500 / 3) < 0.1, 'ESR fire reserve should be 1/3 of OZ fire');
assert.strictEqual(des.lossPct, 15, 'Surface source max loss = 15%');
assert.strictEqual(des.minResidualM, 17, 'Metro min residual pressure = 17 m');
assert.strictEqual(des.minPipeDiaMm, 100, 'Plain urban min primary dia = 100 mm');
assert(des.peakFlowLps > des.avgFlowLps * 2.49, 'Peak flow = 2.5x avg');
assert(des.audit.hasResults && des.audit.complianceScore >= 0 && des.audit.complianceScore <= 100, 'Audit score valid');
console.log(`  [PASS] Test 1: CPHEEO Design & Fire Eq. 2.1 (Gross=${des.totalDesignMld.toFixed(2)} MLD, Fire=${des.ozFireKld} KLD, Audit=${des.audit.complianceScore}%)`);

// Test 2: Pressure Zoning (Sec 12.2.5: ΔGL > 20m triggers multi-zone split + cross-connection detection)
const hillyNet = {
  nodes: [
    { id: 'R1', type: 'reservoir', label: 'R1', x: 0, y: 0, elevation: 150, head: 155, demand: 0 },
    { id: 'J1', type: 'junction', label: 'J1', x: 50, y: 0, elevation: 145, demand: 5 },
    { id: 'J2', type: 'junction', label: 'J2', x: 100, y: 0, elevation: 120, demand: 5 },
    { id: 'J3', type: 'junction', label: 'J3', x: 150, y: 0, elevation: 95, demand: 5 }
  ],
  links: [
    { id: 'P1', type: 'pipe', label: 'P1', from: 'R1', to: 'J1', length: 200, diameter: 200, roughnessHW: 140 },
    { id: 'P2', type: 'pipe', label: 'P2', from: 'J1', to: 'J2', length: 200, diameter: 150, roughnessHW: 140 },
    { id: 'P3', type: 'pipe', label: 'P3', from: 'J2', to: 'J3', length: 200, diameter: 150, roughnessHW: 140 }
  ],
  settings: { formula: 'HW', minPressure: 17, maxVelocity: 2.0 }
};
const zPlan = C.computeZoningPlan({ method: 'elevation', maxElevDiff: 20, minResidualHead: 17, headlossAllowance: 5 }, hillyNet, null);
assert(zPlan.needsPressureZoning === true, 'ΔGL=50m > 20m must trigger Pressure Zoning');
assert(zPlan.zones.length >= 3, `Expected >= 3 pressure zones for 50m GL spread, got ${zPlan.zones.length}`);
assert(zPlan.crossConnections.length >= 2, 'Cross-connection pipes between elevation zones detected');
console.log(`  [PASS] Test 2: CPHEEO Pressure Zoning (ΔGL=${zPlan.networkGlSpread}m → ${zPlan.zones.length} Zones, ${zPlan.crossConnections.length} cross-connections)`);

// Test 3: DMA Planning & Eq. 12.16–12.18 Water Audit
const dmaPlan = C.computeDmaPlan({
  targetConnections: 1500,
  personsPerHH: 5,
  lpcd: 135,
  dmaInflowMld: 2.0,
  billedConsumptionMld: 1.7,
  mnfLps: 3.5,
  lnfLps: 1.5,
  terrain: 'plain'
}, net, solved);
assert(dmaPlan.dmas.length >= 1, 'At least 1 DMA formed');
assert(Math.abs(dmaPlan.waterAudit.totalNrwMld - 0.3) < 1e-6, 'NRW = Inflow - Billed = 0.3 MLD');
assert(Math.abs(dmaPlan.waterAudit.totalNrwPct - 15.0) < 1e-4, 'NRW% = 15%');
assert(dmaPlan.waterAudit.compliant10Pct === false, '15% NRW exceeds CPHEEO 10% DMA limit');
assert(Math.abs(dmaPlan.waterAudit.nnfLps - 2.0) < 1e-6, 'NNF = MNF(3.5) - LNF(1.5) = 2.0 L/s');
console.log(`  [PASS] Test 3: CPHEEO DMA & Water Audit (${dmaPlan.dmas.length} DMAs, NRW=${dmaPlan.waterAudit.totalNrwPct.toFixed(1)}%, NNF=${dmaPlan.waterAudit.nnfLps.toFixed(1)} L/s)`);

// Test 4: CWR & IS 1710 Sump Hydraulics
const cwr = C.computeCwrDesign({
  dailyDemandMld: 6.0,
  cwrRule: 'tubewell25esr',
  pumpingHours: 22,
  shape: 'circular',
  swd: 4.0,
  tdhM: 30,
  pumpConfig: '1W+1S',
  bellMouthDiaMm: 300
});
// 6 MLD -> ESR = ceil(2000, 50) = 2000 KL -> CWR = 25% = 500 KL
assert.strictEqual(cwr.designCapKl, 500, `CWR 25% of 2000 KL ESR should be 500 KL, got ${cwr.designCapKl}`);
assert(cwr.is1710.velocityOk === true, 'Approach velocity <= 0.3 m/s');
assert(Math.abs(cwr.is1710.floorClearanceM - 0.15) < 1e-6, 'Bell-mouth floor clearance = D/2 = 0.15 m');
assert(cwr.kwPerPump > 25 && cwr.kwPerPump < 45, `Pump kW reasonable, got ${cwr.kwPerPump.toFixed(1)}`);
console.log(`  [PASS] Test 4: CPHEEO CWR & IS 1710 Sump (${cwr.designCapKl} KL, Ø${cwr.circularDiaM.toFixed(2)}m, V=${cwr.is1710.approachVelMs.toFixed(3)} m/s, ${cwr.kwPerPump.toFixed(1)} kW)`);

// Test 5: OHT / ESR Capacity, Max SWD Rule (3/4/5m) & Staging Height
const ohtSmall = C.computeOhtDesign({ dailyDemandMld: 0.25, schemeType: 'urban', ohtSiteGl: 100, maxZoneGl: 101, minResidualHead: 17, headlossM: 5, ozPopulation: 1500, cityPopulation: 1500 }, null, null);
assert.strictEqual(ohtSmall.maxAllowedSwd, 3.0, 'OHT <= 100 KL max SWD must be 3.0 m');
const ohtMed = C.computeOhtDesign({ dailyDemandMld: 2.0, schemeType: 'urban', ohtSiteGl: 100, maxZoneGl: 102, minResidualHead: 17, headlossM: 5, ozPopulation: 15000, cityPopulation: 100000 }, null, null);
assert.strictEqual(ohtMed.maxAllowedSwd, 4.0, 'OHT 101–1000 KL max SWD must be 4.0 m');
assert.strictEqual(ohtMed.requiredLsl, 124, 'LSL = 102 + 17 + 5 = 124 m');
assert.strictEqual(ohtMed.recommendedStaging, 24, 'Staging = 124 - 100 = 24 m');
const ohtLarge = C.computeOhtDesign({ dailyDemandMld: 5.0, schemeType: 'urban', ohtSiteGl: 100, maxZoneGl: 100, minResidualHead: 17, headlossM: 5, ozPopulation: 35000, cityPopulation: 100000 }, null, null);
assert.strictEqual(ohtLarge.maxAllowedSwd, 5.0, 'OHT > 1000 KL max SWD must be 5.0 m');
console.log(`  [PASS] Test 5: CPHEEO OHT / ESR (Small SWD=${ohtSmall.maxAllowedSwd}m, Med=${ohtMed.designCapKl} KL @ ${ohtMed.recommendedStaging}m staging, Large SWD=${ohtLarge.maxAllowedSwd}m)`);

// Test 6: Tubewell Field & Economical Rising Main
const tw = C.computeTubewellDesign({
  dailyDemandMld: 3.0,
  gwLossPct: 11,
  safeYieldLpm: 1500,
  pumpingHours: 16,
  staticWaterDepth: 15,
  seasonalDrop: 3,
  drawdown: 6,
  twGl: 80,
  deliveryGl: 82,
  deliveryHeight: 20,
  risingMainLen: 600,
  hazenC: 140
});
assert(tw.workingWells >= 3, `3 MLD / (1500 LPM * 16h = 1440 KLD) with 11% loss needs >= 3 working wells, got ${tw.workingWells}`);
assert(tw.standbyWells >= 1, 'At least 1 standby tubewell required');
assert.strictEqual(tw.specificCapacityLpmPerM, 250, 'Specific Capacity K = 1500 / 6 = 250 LPM/m');
assert(tw.risingVelMs <= 1.8, `Rising main velocity must stay <= 1.8 m/s, got ${tw.risingVelMs.toFixed(2)}`);
assert(tw.tdhM > 45 && tw.kwPerPump > 15, 'Submersible pump TDH & kW valid');
console.log(`  [PASS] Test 6: CPHEEO Tubewell & Rising Main (${tw.workingWells}W+${tw.standbyWells}S, Ø${tw.risingDiaMm}mm V=${tw.risingVelMs.toFixed(2)}m/s, TDH=${tw.tdhM.toFixed(1)}m, ${tw.kwPerPump.toFixed(1)} kW, CWR=${tw.recommendedCwrKl} KL)`);

// Test 7: Pre-Solver Barrier Line — blocks crossing pipes & splits Automatic Zoning BEFORE Solver
const barNet = {
  nodes: [
    { id: 'R1', type: 'reservoir', label: 'R1', x: 50, y: 150, elevation: 100, head: 130, demand: 0 },
    { id: 'J1', type: 'junction', label: 'J1', x: 120, y: 150, elevation: 100, demand: 5 },
    { id: 'J2', type: 'junction', label: 'J2', x: 280, y: 150, elevation: 100, demand: 5 },
    { id: 'J3', type: 'junction', label: 'J3', x: 360, y: 150, elevation: 100, demand: 5 }
  ],
  links: [
    { id: 'P1', type: 'pipe', label: 'P1', from: 'R1', to: 'J1', length: 200, diameter: 200, roughness: 130, status: 'open' },
    { id: 'P2', type: 'pipe', label: 'P2', from: 'J1', to: 'J2', length: 200, diameter: 200, roughness: 130, status: 'open' },
    { id: 'P3', type: 'pipe', label: 'P3', from: 'J2', to: 'J3', length: 200, diameter: 200, roughness: 130, status: 'open' }
  ],
  barriers: [
    { id: 'B1', label: 'Railway', points: [{ x: 200, y: 50 }, { x: 200, y: 250 }] }
  ],
  crossings: [],
  zonePolygons: [],
  settings: { formula: 'HW', minPressure: 15, maxVelocity: 2.5 }
};
// Zoning BEFORE Solver (results = null!)
const preZone = C.computeZoningPlan({ method: 'elevation', maxElevDiff: 20 }, barNet, null);
assert.strictEqual(preZone.zones.length, 2, `Barrier line must split flat network into 2 zones BEFORE solver, got ${preZone.zones.length}`);
assert.strictEqual(preZone.blockedByBarrierCount, 1, 'Pipe P2 crossing barrier must be detected as blocked');
assert(preZone.nodeZoneMap.get('J1') !== preZone.nodeZoneMap.get('J2'), 'Nodes on opposite sides of Barrier Line must be in different zones');
// Sync barriers -> P2 closed -> Design Solver AFTER zoning respects blocked barrier!
const syncBlocked = C.syncNetworkBarriers(barNet);
assert.strictEqual(syncBlocked.totalBlocked, 1);
assert.strictEqual(barNet.links[1].status, 'closed', 'Pipe P2 must be auto-closed by Barrier Line');
assert.strictEqual(barNet.links[1].closedByBarrier, true);
const postSolveBlocked = Solver.solveNetwork(barNet);
assert(postSolveBlocked.ok, 'Solver runs cleanly after barrier cut');
assert.strictEqual(postSolveBlocked.nodeResults.J2.connected, false, 'Nodes behind uncrossed barrier must not receive flow');
console.log(`  [PASS] Test 7: Pre-Solver Barrier Line (${preZone.zones.length} auto zones BEFORE solver, ${syncBlocked.totalBlocked} pipe blocked)`);

// Test 8: Pipe Crossing Gate over Barrier Line — allows pipe to pass & reopens blocked pipe!
barNet.crossings.push({ id: 'CR1', label: 'CR-1', x1: 175, y1: 150, x2: 225, y2: 150, width: 28 });
const evalCrossed = C.evaluateSegmentAgainstBarriers([{ x: 120, y: 150 }, { x: 280, y: 150 }], barNet.barriers, barNet.crossings, 24);
assert.strictEqual(evalCrossed.blocked, false, 'Pipe passing through Crossing Gate must NOT be blocked');
assert.strictEqual(evalCrossed.crossedViaGate, true, 'Pipe must be recognized as crossing via Crossing Gate');
const evalOutsideGate = C.evaluateSegmentAgainstBarriers([{ x: 120, y: 80 }, { x: 280, y: 80 }], barNet.barriers, barNet.crossings, 24);
assert.strictEqual(evalOutsideGate.blocked, true, 'Pipe crossing barrier away from Crossing Gate must remain BLOCKED');
const syncCrossed = C.syncNetworkBarriers(barNet);
assert.strictEqual(syncCrossed.totalBlocked, 0);
assert.strictEqual(syncCrossed.totalAllowed, 1);
assert.strictEqual(barNet.links[1].status, 'open', 'Previously barrier-blocked pipe must auto-reopen when Crossing Gate is drawn over it');
// Zoning STILL keeps the two sides of the Barrier Line as separate zones, while Solver passes water through CR-1!
const zoneWithGate = C.computeZoningPlan({ method: 'elevation', maxElevDiff: 20 }, barNet, null);
assert.strictEqual(zoneWithGate.zones.length, 2, 'Barrier Line still defines the Zoning boundary even with a feeder Crossing Gate');
const postSolveOpen = Solver.solveNetwork(barNet);
assert(postSolveOpen.ok && postSolveOpen.nodeResults.J2.connected && postSolveOpen.nodeResults.J3.connected, 'Solver supplies J2 & J3 through Crossing Gate CR-1');
console.log(`  [PASS] Test 8: Pipe Crossing Gate over Barrier (CR-1 reopened P2, J3 P=${postSolveOpen.nodeResults.J3.pressure.toFixed(1)}m, Zoning still respects Barrier)`);

// Test 9: Manual Zone Polygon ("घेरा") turns enclosed area into a dedicated Zone!
barNet.zonePolygons.push({
  id: 'ZM1', label: 'ZM-1', name: 'VIP Ward', color: '#9333ea',
  points: [{ x: 250, y: 100 }, { x: 400, y: 100 }, { x: 400, y: 200 }, { x: 250, y: 200 }]
});
assert.strictEqual(C.pointInPolygon(280, 150, barNet.zonePolygons[0].points), true, 'J2 inside polygon');
assert.strictEqual(C.pointInPolygon(120, 150, barNet.zonePolygons[0].points), false, 'J1 outside polygon');
const polyZone = C.computeZoningPlan({ method: 'elevation', maxElevDiff: 20 }, barNet, null);
const vipZone = polyZone.zones.find((z) => z.zoneId === 'VIP Ward');
assert(vipZone && vipZone.manual === true, 'Manual Zone Polygon must create dedicated Zone "VIP Ward"');
assert.strictEqual(vipZone.junctionCount, 2, 'VIP Ward polygon must capture both J2 & J3');
assert.strictEqual(polyZone.zones.length, 2, 'Nodes outside polygon remain auto-zoned cleanly');
console.log(`  [PASS] Test 9: Manual Zone Polygon ("${vipZone.zoneId}" = ${vipZone.junctionCount} junctions, total ${polyZone.zones.length} zones)`);

// Test 10 & 11: Auto-Join Nearby Pipes (50 m default + custom distance + T-Snap + Barrier protection)
const joinNet = {
  nodes: [
    { id: 'R1', type: 'reservoir', label: 'R1', x: 0, y: 100, elevation: 100, head: 130, demand: 0 },
    { id: 'J1', type: 'junction', label: 'J1', x: 100, y: 100, elevation: 100, demand: 2 },
    // Island 2: 30m away from J1 (within 50m -> should auto-join!)
    { id: 'J2', type: 'junction', label: 'J2', x: 130, y: 100, elevation: 100, demand: 2 },
    { id: 'J3', type: 'junction', label: 'J3', x: 230, y: 100, elevation: 96, demand: 2 },
    // Open stub 20m below midpoint of P2 (x=180, y=100) -> should T-Snap onto P2!
    { id: 'J4', type: 'junction', label: 'J4', x: 180, y: 120, elevation: 98, demand: 2 },
    // Far island 70m away from J3 -> skipped at 50m, joined at 100m!
    { id: 'J5', type: 'junction', label: 'J5', x: 300, y: 100, elevation: 95, demand: 2 },
    // Node 25m across a Barrier Line above J1 -> must be skipped by Barrier!
    { id: 'J6', type: 'junction', label: 'J6', x: 100, y: 75, elevation: 100, demand: 2 }
  ],
  links: [
    { id: 'P1', type: 'pipe', label: 'P1', from: 'R1', to: 'J1', length: 100, diameter: 200, material: 'DI', roughness: 130, status: 'open' },
    { id: 'P2', type: 'pipe', label: 'P2', from: 'J2', to: 'J3', length: 100, diameter: 150, material: 'DI', roughness: 130, status: 'open' }
  ],
  barriers: [
    { id: 'B1', label: 'B-1', points: [{ x: 60, y: 88 }, { x: 145, y: 88 }] }
  ],
  crossings: [],
  zonePolygons: [],
  geo: { enabled: true, mode: 'utm', metersPerCanvasPx: 1.0 },
  settings: { formula: 'HW', gridMeters: 40, minPressure: 15, maxVelocity: 2.5 }
};

const prev50 = C.previewAutoJoinPipes(joinNet, { maxDistMeters: 50, mode: 'allEnds', allowTSnap: true, respectBarriers: true });
assert.strictEqual(prev50.nodeToNodeCount, 1, `At 50m, only J1-J2 (30m) direct join expected, got ${prev50.nodeToNodeCount}`);
assert.strictEqual(prev50.tSnapCount, 1, `At 50m, J4 (20m) T-snap onto P2 expected, got ${prev50.tSnapCount}`);
assert(prev50.skippedByBarrier >= 1, 'J1-J6 (25m) across Barrier Line must be skipped');
console.log(`  [PASS] Test 10: Auto-Join 50m Preview (${prev50.nodeToNodeCount} direct + ${prev50.tSnapCount} T-snap, ${prev50.skippedByBarrier} blocked by Barrier)`);

const prev100 = C.previewAutoJoinPipes(joinNet, { maxDistMeters: 100, mode: 'allEnds', allowTSnap: true, respectBarriers: true });
assert.strictEqual(prev100.nodeToNodeCount, 2, `At 100m, both J1-J2 (30m) and J3-J5 (70m) must join, got ${prev100.nodeToNodeCount}`);
const applied = C.applyAutoJoinPipes(joinNet, prev100);
assert.strictEqual(applied.addedPipes, 3, '3 connecting pipes added (2 direct + 1 T-snap)');
assert.strictEqual(applied.addedTJunctions, 1, '1 T-junction node created on P2');
const solvedJoined = Solver.solveNetwork(joinNet);
assert(solvedJoined.ok && solvedJoined.nodeResults.J4.connected && solvedJoined.nodeResults.J5.connected, 'Solver supplies J4 & J5 after Auto-Join');
assert.strictEqual(solvedJoined.nodeResults.J6.connected, false, 'J6 behind Barrier Line remains unconnected');
console.log(`  [PASS] Test 11: Auto-Join 100m Applied & Solved (+${applied.addedPipes} pipes, +${applied.addedTJunctions} T-node, J5 P=${solvedJoined.nodeResults.J5.pressure.toFixed(1)}m)`);

// Test 12: Large Flat-Plain Connected City (Post Auto-Join, ΔGL < 20m) MUST auto-split into balanced OHT Zones!
const flatCity = {
  nodes: [],
  links: [],
  barriers: [],
  crossings: [],
  zonePolygons: [],
  geo: { enabled: true, mode: 'utm', metersPerCanvasPx: 1.0 },
  settings: { formula: 'HW', gridMeters: 40, minPressure: 15, maxVelocity: 2.5 }
};
const G = 12;
for (let r = 0; r < G; r++) {
  for (let col = 0; col < G; col++) {
    const id = `N_${r}_${col}`;
    flatCity.nodes.push({
      id, type: (r === 0 && col === 0) ? 'reservoir' : 'junction',
      label: id, x: col * 400, y: r * 400, elevation: 80 + ((r + col) % 4), head: 110, demand: 0.5
    });
    if (col > 0) flatCity.links.push({ id: `LH_${r}_${col}`, type: 'pipe', label: `LH_${r}_${col}`, from: `N_${r}_${col - 1}`, to: id, length: 400, diameter: 150, roughness: 130, status: 'open' });
    if (r > 0) flatCity.links.push({ id: `LV_${r}_${col}`, type: 'pipe', label: `LV_${r}_${col}`, from: `N_${r - 1}_${col}`, to: id, length: 400, diameter: 150, roughness: 130, status: 'open' });
  }
}
const autoCityZones = C.computeZoningPlan({ method: 'elevation', maxElevDiff: 20, targetZones: 0, maxZonePipeKm: 35 }, flatCity, null);
assert(autoCityZones.zones.length >= 3, `Flat connected 105 km city must auto-split into >= 3 OHT zones (not 1 green blob!), got ${autoCityZones.zones.length}`);
assert(autoCityZones.zones.every((z) => z.nodeCount >= 10 && Number.isFinite(z.cx)), 'All auto-split city zones must be balanced with valid centroids');
const fixed5Zones = C.computeZoningPlan({ method: 'elevation', maxElevDiff: 20, targetZones: 5 }, flatCity, null);
assert.strictEqual(fixed5Zones.zones.length, 5, `Explicit targetZones=5 must yield 5 zones, got ${fixed5Zones.zones.length}`);
console.log(`  [PASS] Test 12: Large Flat-City Auto-Zoning (105 km flat city → Auto ${autoCityZones.zones.length} balanced OHT Zones; Fixed=5 verified)`);

// Tests 13–16: PravaahForge Top-3 Capabilities inside WaterLite (dpr_suite.js)
const D = require('./dpr_suite.js');

// Test 13: CPHEEO 6-Method Population Forecast + Saturation Density Check
const pf = D.computePopulationForecast({
  censusText: '1981:28000, 1991:36500, 2001:47200, 2011:60500, 2021:76000',
  baseYear: 2026,
  areaHa: 450,
  maxDensityPpha: 350,
  lpcd: 135,
  lossPct: 15,
  peakFactor: 2.5
});
assert.strictEqual(pf.methods.length, 6, 'All 6 CPHEEO projection methods must be computed');
assert(pf.designPopUlt > pf.designPopInter && pf.designPopInter > pf.designPopBase, 'Population increases Base < Inter < Ultimate');
assert(pf.designPopUlt <= pf.saturationPop, 'Design population capped at saturation ceiling');
assert(pf.ultMld > 15 && pf.ultMld < 40, `Expected reasonable Ultimate MLD, got ${pf.ultMld.toFixed(2)}`);
console.log(`  [PASS] Test 13: CPHEEO 6-Method Population Forecast (Ult ${pf.ultYear}=${pf.designPopUlt.toLocaleString()}, ${pf.ultMld.toFixed(2)} MLD, Rec=${pf.recommendedKey})`);

// Test 14: 3-Method Nodal Load Allocation (Pipe-Length, Thiessen Voronoi, Equal)
const allocNet = JSON.parse(JSON.stringify(Samples.gravityLoop));
['pipeLength', 'thiessen', 'equal'].forEach((m) => {
  const al = D.allocateNodalDemands(allocNet, { method: m, totalDemandLps: 60 });
  let sumQ = 0;
  al.allocations.forEach((q) => { sumQ += q; });
  assert(Math.abs(sumQ - 60) < 0.05, `${m} load allocation must conserve total demand 60 L/s, got ${sumQ.toFixed(3)}`);
});
const plAlloc = D.allocateNodalDemands(allocNet, { method: 'pipeLength', totalDemandLps: 60 });
const upd = D.applyNodalDemands(allocNet, plAlloc);
assert(upd === 6, `Applied demands to 6 junctions, got ${upd}`);
console.log(`  [PASS] Test 14: Nodal Load Allocation (Pipe-Length, Thiessen Voronoi & Equal conserve 60.00 L/s across ${upd} junctions)`);

// Test 15: AutoCAD L-Section DXF + Live SVG (BOTH Water Trunk HGL & Gravity Sewer!)
const waterRes = Solver.solveNetwork(Samples.gravityLoop);
const waterProf = D.extractTrunkProfile(Samples.gravityLoop, waterRes, { isSewer: false, vExag: 10 });
assert(waterProf.ok && waterProf.stations.length >= 3, 'Water trunk L-Section extracted');
const waterSvg = D.buildLSectionSVG(waterProf);
assert(waterSvg.includes('<svg') && waterSvg.includes('polyline'), 'Live SVG L-Section preview valid');
const waterDxf = D.exportLSectionDXF(waterProf);
assert(waterDxf.includes('AC1009') && waterDxf.includes('LSEC_GL') && waterDxf.includes('LSEC_PIPE') && waterDxf.includes('LSEC_HGL') && waterDxf.includes('EOF'), 'Water Trunk L-Section DXF valid with HGL layer');

const sewerProf = D.extractTrunkProfile(Samples.gravitySewer, null, { isSewer: true, vExag: 10 });
assert(sewerProf.ok && sewerProf.stations.length >= 3, 'Gravity Sewer L-Section extracted');
const sewerDxf = D.exportLSectionDXF(sewerProf);
assert(sewerDxf.includes('SLOPE / d/D RATIO') && sewerDxf.includes('INVERT LEVEL IL'), 'Sewer L-Section DXF includes 7-row PHE datum table');
console.log(`  [PASS] Test 15: AutoCAD L-Section DXF + SVG (Water Trunk=${waterProf.totalLengthM}m, Sewer=${sewerProf.totalLengthM}m, ${waterDxf.length} bytes DXF)`);

// Test 16: Live-Formula DPR Cost Estimate Excel (.xlsx) with Editable SOR
const dprEst = D.computeDprEstimate(Samples.gravityLoop, waterRes, { projectName: 'Test Town Water DPR', popForecast: pf });
assert(dprEst.costs.grandTotalInr > 1e7, 'DPR Grand Total realistic');
const xlsxBytes = D.buildDprXlsxBytes(dprEst);
assert(xlsxBytes instanceof Uint8Array && xlsxBytes.length > 5000, 'XLSX binary built cleanly');
assert.strictEqual(xlsxBytes[0], 0x50); // 'P'
assert.strictEqual(xlsxBytes[1], 0x4b); // 'K'
const xlsxAscii = Buffer.from(xlsxBytes).toString('utf8');
assert(xlsxAscii.includes('Abstract_Summary') && xlsxAscii.includes('SOR_Rates') && xlsxAscii.includes('Pipe_BOQ'), 'All 5 DPR sheets present');
assert(xlsxAscii.includes('<f>SUM(') && xlsxAscii.includes("'SOR_Rates'!C3"), 'Live Excel cross-sheet & SUM formulas present');
console.log(`  [PASS] Test 16: Live-Formula DPR Excel .xlsx (₹${dprEst.costs.grandTotalCrores.toFixed(2)} Cr, 5 linked sheets, ${xlsxBytes.length} bytes)`);

// Test 17: Intze OHT Structural Design (IS 3370/456/1893/875) + Live SVG + AutoCAD GA DXF + BBS XLSX
const Intze = require('./intze_design.js');
const intzeDes = Intze.designIntzeTank({ capacityKl: 500, stagingM: 16, seismicZone: 'III', windSpeedMs: 47, sbcKpa: 120, concreteGrade: 'M30' });
assert(intzeDes.ok && intzeDes.geometry.actualCapKl >= 480, `Intze actual capacity valid: ${intzeDes.geometry.actualCapKl}`);
assert.strictEqual(intzeDes.components.length, 11, 'All 11 Intze structural components designed');
assert(intzeDes.checks.wallCrackSafe, 'IS 3370 uncracked wall tension check safe');
assert(intzeDes.totals.totalConcM3 > 100 && intzeDes.totals.totalSteelMT > 10, 'Realistic RCC concrete & steel totals');
const intzeSvg = Intze.buildIntzeSVG(intzeDes);
assert(intzeSvg.includes('<svg') && intzeSvg.includes('Annular Raft'), 'Intze live SVG cross-section valid');
const intzeDxf = Intze.exportIntzeGADxf(intzeDes);
assert(intzeDxf.includes('AC1009') && intzeDxf.includes('INTZE_SHELL') && intzeDxf.includes('EOF'), 'Intze AutoCAD GA DXF valid');
const intzeXlsx = Intze.buildIntzeBbsXlsxBytes(intzeDes);
assert.strictEqual(intzeXlsx[0], 0x50);
assert.strictEqual(intzeXlsx[1], 0x4b);
const intzeXlsxStr = Buffer.from(intzeXlsx).toString('utf8');
assert(intzeXlsxStr.includes('Intze_BBS_BOQ') && intzeXlsxStr.includes('<f>SUM('), 'Intze BBS XLSX contains live SUM formulas');
console.log(`  [PASS] Test 17: Intze OHT Structural Design (${intzeDes.geometry.actualCapKl} KL @ 16m: Ø${intzeDes.geometry.D}m, ${intzeDes.totals.totalConcM3} m³ RCC, ${intzeDes.totals.totalSteelMT} MT steel, GA DXF + BBS XLSX)`);

// Test 18: Ward-Wise Population Model (CPHEEO Annex 2.7), Annex 2.8 S>0 Warning & 6-Curve SVG Chart
const sampleWards = [
  { no: 1, name: 'Old Core', pop: 32000, pctCovered: 100, areaHa: 45 },      // 711/ha -> core
  { no: 2, name: 'Civil Lines', pop: 22000, pctCovered: 100, areaHa: 60 },   // 367/ha -> high
  { no: 3, name: 'Station Rd', pop: 18000, pctCovered: 100, areaHa: 90 },    // 200/ha -> medium
  { no: 4, name: 'Outer Ext', pop: 15000, pctCovered: 100, areaHa: 180 }     // 83/ha  -> low
];
const classifiedWards = D.autoClassifyWardsByDensity(sampleWards);
assert.strictEqual(classifiedWards[0].character, 'core', 'Ward >585/ha classified as core');
assert.strictEqual(classifiedWards[1].character, 'high', 'Ward >310/ha classified as high');
assert.strictEqual(classifiedWards[2].character, 'medium', 'Ward >170/ha classified as medium');
assert.strictEqual(classifiedWards[3].character, 'low', 'Ward <=170/ha classified as low');

const wardModel = D.computeWardPopulationModel(classifiedWards, null, { saturationDensity: 1880 });
assert.strictEqual(wardModel.totalCurPop, 87000, 'Ward total current pop matches');
assert.strictEqual(wardModel.totalAreaHa, 375, 'Ward total area matches');
assert(wardModel.totalUlt > wardModel.totalCurPop * 1.3, 'Character-weighted +30yr projection increases realistically');

// Accelerating census series -> triggers CPHEEO Annex 2.8 S > 0 warning
const pfAcc = D.computePopulationForecast({
  censusSeries: [
    { year: 1971, pop: 100000 },
    { year: 1981, pop: 120000 },
    { year: 1991, pop: 150000 },
    { year: 2001, pop: 198000 },
    { year: 2011, pop: 280000 }
  ],
  projectCurrentPop: wardModel.totalCurPop,
  baseYear: 2026,
  areaHa: wardModel.totalAreaHa,
  maxDensityPpha: 1880,
  floatingPct: 10,
  lpcd: 135
});
assert(pfAcc.sAvgChangePct > 0, `Accelerating growth rate yields S > 0 (got ${pfAcc.sAvgChangePct})`);
assert(pfAcc.warnings.some((w) => w.code === 'decr_not_declining'), 'CPHEEO Annex 2.8 warning emitted when S > 0');
assert(pfAcc.methods.every((m) => m.projectUlt > 0 && m.ratioToLast > 1 && m.cagrPct > 0), 'All 6 methods report Project/City projections, ratio & CAGR');
const popSvg = D.buildPopulationChartSVG(pfAcc);
assert(popSvg.includes('<svg') && (popSvg.match(/<polyline/g) || []).length === 7, 'Population SVG renders 1 historical + 6 method polylines');
console.log(`  [PASS] Test 18: Ward-Wise Annex 2.7 + Annex 2.8 S=+${pfAcc.sAvgChangePct}% warning + 6-Curve SVG (${wardModel.wardCount} wards, ${pfAcc.warnings.length} warnings)`);

console.log('\nAll 18 CPHEEO, DPR, Ward Population & Intze Structural tests passed!');
