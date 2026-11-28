/**
 * Automated Verification Suite for WaterLite Hydraulic Solver
 * Tests: Hazen-Williams, Darcy-Weisbach, Loops, Pumps, PRV, FCV, and 24h EPS
 * Run with: node test_solver.js
 */
const assert = require('assert');
const { solveNetwork, solveEPS } = require('./solver.js');

global.window = {};
require('./samples.js');
const samples = global.window.WaterLiteSamples;

function approxEqual(a, b, tol, msg) {
  assert(Math.abs(a - b) <= tol, `${msg}: expected ${b} (±${tol}), got ${a}`);
}

console.log('Running WaterLite Hydraulic Solver Tests...\n');

// Test 1: Exact Single Pipe Hazen-Williams Analytical Check
{
  const Q_lps = 50;
  const Q = Q_lps / 1000;
  const L = 500;
  const D_mm = 200;
  const D = D_mm / 1000;
  const C = 130;
  const expectedHf = (10.67 * L * Math.pow(Q, 1.852)) / (Math.pow(C, 1.852) * Math.pow(D, 4.8704));
  const expectedVel = Q / ((Math.PI * D * D) / 4);

  const net = {
    settings: { formula: 'HW' },
    nodes: [
      { id: 'R1', type: 'reservoir', label: 'R-1', elevation: 100, head: 150 },
      { id: 'J1', type: 'junction', label: 'J-1', elevation: 100, demand: Q_lps }
    ],
    links: [
      { id: 'P1', type: 'pipe', label: 'P-1', from: 'R1', to: 'J1', length: L, diameter: D_mm, roughness: C, status: 'open' }
    ]
  };

  const res = solveNetwork(net);
  assert(res.ok && res.converged, 'Single pipe HW should converge');
  approxEqual(res.linkResults.P1.flowLps, Q_lps, 1e-4, 'Flow');
  approxEqual(res.linkResults.P1.headloss, expectedHf, 1e-4, 'Hazen-Williams headloss');
  approxEqual(res.linkResults.P1.velocity, expectedVel, 1e-4, 'Velocity');
  approxEqual(res.nodeResults.J1.pressure, 50 - expectedHf, 1e-4, 'Junction Pressure');
  console.log(`  [PASS] Test 1: Exact Hazen-Williams check (hf = ${expectedHf.toFixed(3)} m)`);
}

// Test 2: Darcy-Weisbach Formula Check
{
  const net = {
    settings: { formula: 'DW' },
    nodes: [
      { id: 'R1', type: 'reservoir', label: 'R-1', elevation: 100, head: 150 },
      { id: 'J1', type: 'junction', label: 'J-1', elevation: 100, demand: 50 }
    ],
    links: [
      { id: 'P1', type: 'pipe', label: 'P-1', from: 'R1', to: 'J1', length: 500, diameter: 200, roughnessDW: 0.1, status: 'open' }
    ]
  };
  const res = solveNetwork(net);
  assert(res.ok && res.converged, 'Single pipe DW should converge');
  approxEqual(res.linkResults.P1.flowLps, 50, 1e-4, 'DW Flow');
  assert(res.linkResults.P1.headloss > 3 && res.linkResults.P1.headloss < 10, 'DW headloss realistic');
  console.log(`  [PASS] Test 2: Darcy-Weisbach check (hf = ${res.linkResults.P1.headloss.toFixed(3)} m)`);
}

// Test 3: Gravity Looped Network
{
  const res = solveNetwork(samples.gravityLoop);
  assert(res.ok && res.converged, 'Gravity looped network should converge');
  approxEqual(res.summary.totalDemandLps, 115, 1e-4, 'Total demand');
  approxEqual(res.summary.totalSupplyLps, 115, 1e-3, 'Total supply = demand');
  assert(res.maxBalanceErrorLps < 1e-4, 'Mass balance error tiny');
  console.log(`  [PASS] Test 3: Gravity Looped Network (${res.iterations} iters, maxV = ${res.summary.maxVelocity.toFixed(2)} m/s)`);
}

// Test 4: Pumped Network + Overhead Tank
{
  const net = samples.pumpedTank;
  const res = solveNetwork(net);
  assert(res.ok && res.converged, 'Pumped + OHT network should converge');
  const pumpRes = res.linkResults.U1;
  const pump = net.links.find((l) => l.id === 'U1');
  const a = (pump.shutoffHead - pump.designHead) / Math.pow(pump.designFlow / 1000, 2);
  const Q = pumpRes.flowLps / 1000;
  approxEqual(pumpRes.pumpHead, pump.shutoffHead - a * Q * Q, 1e-3, 'Pump curve match');
  console.log(`  [PASS] Test 4: Pumped + OHT Network (Q = ${pumpRes.flowLps.toFixed(2)} L/s, +H = ${pumpRes.pumpHead.toFixed(2)} m)`);
}

// Test 5: Closed Pipe & Disconnected Node Safety
{
  const net = {
    settings: { formula: 'HW' },
    nodes: [
      { id: 'R1', type: 'reservoir', label: 'R-1', elevation: 100, head: 130 },
      { id: 'J1', type: 'junction', label: 'J-1', elevation: 100, demand: 10 },
      { id: 'J2', type: 'junction', label: 'J-2', elevation: 100, demand: 5 }
    ],
    links: [
      { id: 'P1', type: 'pipe', label: 'P-1', from: 'R1', to: 'J1', length: 200, diameter: 150, roughness: 130, status: 'open' },
      { id: 'P2', type: 'pipe', label: 'P-2', from: 'J1', to: 'J2', length: 200, diameter: 150, roughness: 130, status: 'closed' }
    ]
  };
  const res = solveNetwork(net);
  assert(res.ok && res.converged, 'Closed pipe network should solve');
  assert.strictEqual(res.nodeResults.J2.connected, false, 'J2 disconnected');
  assert.strictEqual(res.linkResults.P2.flowLps, 0, 'Closed pipe zero flow');
  console.log('  [PASS] Test 5: Closed pipe & disconnected node safety');
}

// Test 6: PRV Active Pressure Regulation & FCV Flow Control (prvFcvZone sample)
{
  const res = solveNetwork(samples.prvFcvZone);
  assert(res.ok && res.converged, 'PRV + FCV zone network should converge');

  // PRV-1 regulates J2 (elev 80 m) to exactly 28.0 m pressure (HGL = 108.0 m)
  const prvRes = res.linkResults.V1;
  assert.strictEqual(prvRes.valveState, 'active', 'PRV-1 should be ACTIVE');
  approxEqual(res.nodeResults.J2.pressure, 28.0, 1e-3, 'PRV downstream pressure matches exact setting');
  // Flow through PRV-1 must equal J2 (12) + J3 (18) = 30 L/s
  approxEqual(prvRes.flowLps, 30.0, 1e-3, 'PRV mass conservation');

  // FCV-1 limits flow from J1 -> J4 (feeding J4 + J5 + Tank T1) to <= 30.0 L/s
  const fcvRes = res.linkResults.V2;
  assert.strictEqual(fcvRes.valveState, 'active', 'FCV-1 should be ACTIVE throttling flow to tank');
  approxEqual(fcvRes.flowLps, 30.0, 0.05, 'FCV caps flow right at 30 L/s setting');
  assert(res.maxBalanceErrorLps < 1e-3, 'Mass balance preserved with both PRV & FCV active');
  console.log(`  [PASS] Test 6: PRV & FCV Control Zones (PRV P_down = ${res.nodeResults.J2.pressure.toFixed(2)} m, FCV Q = ${fcvRes.flowLps.toFixed(2)} L/s)`);
}

// Test 7: PRV Auto-Open When Upstream Head Below Setting
{
  const net = {
    settings: { formula: 'HW' },
    nodes: [
      { id: 'R1', type: 'reservoir', label: 'R-1', elevation: 100, head: 115 },
      { id: 'J1', type: 'junction', label: 'J-1', elevation: 100, demand: 5 },
      { id: 'J2', type: 'junction', label: 'J-2', elevation: 100, demand: 10 }
    ],
    links: [
      { id: 'P1', type: 'pipe', label: 'P-1', from: 'R1', to: 'J1', length: 200, diameter: 200, roughness: 130, status: 'open' },
      { id: 'V1', type: 'valve', label: 'PRV-1', from: 'J1', to: 'J2', valveType: 'PRV', setting: 30, diameter: 150, status: 'open' }
    ]
  };
  const res = solveNetwork(net);
  assert(res.ok && res.converged, 'PRV low-upstream test should converge');
  assert.strictEqual(res.linkResults.V1.valveState, 'open', 'PRV should switch to OPEN when upstream pressure < setting');
  assert(res.nodeResults.J2.pressure < 15.1, 'PRV must NOT artificially add head');
  console.log(`  [PASS] Test 7: PRV auto-open safety (P_down = ${res.nodeResults.J2.pressure.toFixed(2)} m, state = ${res.linkResults.V1.valveState})`);
}

// Test 8: 24-Hour Extended Period Simulation (EPS) + Tank Continuity Check
{
  const eps = solveEPS(samples.pumpedTank);
  assert(eps.ok && eps.steps.length === 24, '24h EPS should return 24 hourly steps');
  eps.steps.forEach((s, hr) => {
    assert(s.ok && s.converged, `Hour ${hr} should converge`);
  });

  // Verify Tank level changes from hour 0 -> hour 1 match exact continuity dL = (Q_in * 3600) / Area
  const tank = samples.pumpedTank.nodes.find((n) => n.id === 'T1');
  const area = (Math.PI * tank.diameter * tank.diameter) / 4;
  const lvl0 = eps.steps[0].nodeResults.T1.tankLevel;
  const qIn0 = eps.steps[0].nodeResults.T1.demand / 1000.0; // m^3/s entering tank
  const expectedLvl1 = Math.min(tank.maxLevel, Math.max(tank.minLevel, lvl0 + (qIn0 * 3600) / area));
  const actualLvl1 = eps.steps[1].nodeResults.T1.tankLevel;
  approxEqual(actualLvl1, expectedLvl1, 1e-4, 'Tank hourly water level continuity');

  const demands = eps.steps.map((s) => s.summary.totalDemandLps);
  const minD = Math.min(...demands);
  const maxD = Math.max(...demands);
  assert(maxD > minD * 2.5, 'Diurnal demand pattern varies across 24 hours');
  console.log(`  [PASS] Test 8: 24-Hour EPS & Tank Continuity (Demand: ${minD.toFixed(1)}–${maxD.toFixed(1)} L/s, Tank 00h=${lvl0.toFixed(2)}m → 01h=${actualLvl1.toFixed(2)}m)`);
}

console.log('\nAll 8 hydraulic solver tests passed!');
