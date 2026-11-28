/**
 * Comprehensive Test & Benchmark Suite for WaterLiteDXF
 * 1. Synthetic extreme CAD edge-case tests (bulge arcs, classic POLYLINE/VERTEX,
 *    INSERT+ATTRIB blocks, multi-line MTEXT, T-junction splits, X-crossing splits,
 *    mm-to-m unit scaling, single-layer ACI color filter, 3D Z & IDW elevation fallback,
 *    FLOWARROW orientation, WaterLite solver end-to-end compatibility!)
 * 2. Real-world benchmark against all DXF files in C:\Users\share\Desktop\dwg (if present)
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const DXF = require('./dxf_importer.js');
const { solveNetwork } = require('./solver.js');

console.log('Running WaterLiteDXF Unit & Edge-Case Tests...\n');

// Test 1: Synthetic Extreme CAD DXF (T-Junction + X-Crossing + Bulge Arc + Multi-line MTEXT + INSERT+ATTRIB + FLOWARROW + 3D Z + IDW)
{
  const syntheticDxf = [
    '0', 'SECTION', '2', 'HEADER',
    '9', '$ACADVER', '1', 'AC1032',
    '9', '$INSUNITS', '70', '6',
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    // Pipe 1: Horizontal trunk (0,0) -> (100,0) on PIPE layer
    '0', 'LWPOLYLINE', '8', 'PIPE', '62', '5', '90', '2', '70', '0', '38', '0',
    '10', '0', '20', '0', '10', '100', '20', '0',
    // Pipe 2: T-junction touching middle of Pipe 1 at (50, 0.2) -> (50, 60) [tiny 0.2m CAD gap!]
    '0', 'LINE', '8', 'PIPE', '62', '5',
    '10', '50', '20', '0.2', '30', '0', '11', '50', '21', '60', '31', '0',
    // Pipe 3: Curved LWPOLYLINE with bulge from (100,0) -> (100,60)
    '0', 'LWPOLYLINE', '8', 'PIPE', '62', '5', '90', '2', '70', '0',
    '10', '100', '20', '0', '42', '0.3', '10', '100', '20', '60',
    // Pipe 4: Classic R12 POLYLINE/VERTEX closing top loop (50,60) -> (100,60)
    '0', 'POLYLINE', '8', 'PIPE', '62', '5', '70', '0',
    '0', 'VERTEX', '8', 'PIPE', '10', '50', '20', '60', '30', '82.5',
    '0', 'VERTEX', '8', 'PIPE', '10', '100', '20', '60', '30', '81.0',
    '0', 'SEQEND',
    // Duplicate of Pipe 1 (should be removed!)
    '0', 'LINE', '8', 'PIPE', '62', '5', '10', '0', '20', '0', '11', '50', '21', '0',
    // Reservoir INSERT with ATTRIB tags at (0,0)
    '0', 'INSERT', '8', 'NODE', '2', 'RESERVOIR', '10', '0', '20', '0', '30', '0',
    '0', 'ATTRIB', '8', 'NODE', '2', 'NODE_ID', '1', 'OHT-MAIN', '10', '0', '20', '1',
    '0', 'ATTRIB', '8', 'NODE', '2', 'GL', '1', '95.5', '10', '0', '20', '2',
    '0', 'SEQEND',
    // Multi-line MTEXT near T-junction (50,0) with MH + GL + IL + Depth all in ONE string!
    '0', 'MTEXT', '8', 'NODE', '10', '50.5', '20', '1.0',
    '1', '{\\fArial;MH-101\\PGL-84.20 m\\PIL-81.10 m\\PD-3.10 m}',
    // Pipe texts: 110HD + L-50m near Pipe 1a (25,0) and 200DI near Pipe 2 (50,30)
    '0', 'TEXT', '8', 'PIPE', '10', '25', '20', '1', '1', '200DI',
    '0', 'TEXT', '8', 'PIPE', '10', '25', '20', '-1', '1', 'P-101',
    '0', 'TEXT', '8', 'PIPE', '10', '51', '20', '30', '1', '110HD',
    // FLOWARROW pointing LEFT (180 deg) on Pipe 4 (75,60) -> should orient Pipe 4 from (100,60) to (50,60)
    '0', 'INSERT', '8', 'PIPE', '2', 'FLOWARROW', '10', '75', '20', '60', '50', '180',
    // Spot level near (100,0) for IDW interpolation (node has no GL text & Z=0)
    '0', 'POINT', '8', 'Level', '10', '102', '20', '1', '30', '83.0',
    // Clutter on FREME layer (should be ignored!)
    '0', 'LINE', '8', 'FREME', '10', '-5000', '20', '-5000', '11', '-4000', '21', '-4000',
    '0', 'ENDSEC', '0', 'EOF'
  ].join('\n');

  const parsed = DXF.parseDXF(syntheticDxf);
  assert(parsed.layers.some((l) => l.name === 'PIPE' && l.suggestedRole === 'pipe'), 'PIPE auto-detected');
  assert(parsed.layers.some((l) => l.name === 'FREME' && l.suggestedRole === 'ignore'), 'FREME auto-ignored');

  const ext = DXF.buildNetworkFromDXF(parsed, { snapTol: 0.5, splitTJunctions: true });
  assert(ext.ok, 'Build succeeded');
  assert.strictEqual(ext.stats.tJunctionSplits, 1, 'T-junction split Trunk pipe into 2 segments');
  assert.strictEqual(ext.stats.nodeCount, 5, `Expected 5 welded nodes, got ${ext.stats.nodeCount}`);
  assert.strictEqual(ext.stats.linkCount, 5, `Expected 5 links after T-split & dedupe, got ${ext.stats.linkCount}`);
  assert.strictEqual(ext.stats.componentCount, 1, 'Entire network forms 1 connected component');

  const oht = ext.nodes.find((n) => n.label === 'OHT-MAIN');
  assert(oht && oht.type === 'reservoir' && Math.abs(oht.gl - 95.5) < 0.01, 'INSERT+ATTRIB reservoir extracted');

  const mh = ext.nodes.find((n) => n.label === 'MH-101');
  assert(mh && Math.abs(mh.gl - 84.2) < 0.01 && Math.abs(mh.il - 81.1) < 0.01 && Math.abs(mh.depth - 3.1) < 0.01, 'Multi-line MTEXT extracted all 4 node attributes');

  const idwNode = ext.nodes.find((n) => Math.abs(n.x - 100) < 1 && Math.abs(n.y) < 1);
  assert(idwNode && (idwNode.glSource === 'pipe-interp' || idwNode.glSource === 'idw') && idwNode.gl > 80 && idwNode.gl < 86, 'Missing GL filled via Pipe-Path or IDW');

  const zNode = ext.nodes.find((n) => Math.abs(n.x - 50) < 1 && Math.abs(n.y - 60) < 1);
  assert(zNode && zNode.glSource === '3d-z' && Math.abs(zNode.gl - 82.5) < 0.01, '3D Z-coordinate fallback worked');

  const p101 = ext.links.find((l) => l.label === 'P-101');
  assert(p101 && p101.diameter === 200 && p101.material === 'DI' && p101.roughness === 130, '200DI parsed to dia+material+C');

  const hdPipe = ext.links.find((l) => l.diameter === 110 && l.material === 'HDPE');
  assert(hdPipe && hdPipe.diameter === 110 && hdPipe.roughness === 145, '110HD parsed to dia+HDPE+C=145');

  const curved = ext.links.find((l) => l.pts.length > 2);
  assert(curved && curved.geomLength > 61, `Bulge arc tessellated with true arc length > 60m (got ${curved.geomLength.toFixed(2)}m)`);

  // End-to-end: Convert to WaterLite & solve hydraulically!
  const { network } = DXF.toWaterLiteNetwork(ext);
  const sim = solveNetwork(network);
  assert(sim.ok && sim.converged, 'Converted DXF network solves cleanly in WaterLite hydraulic engine!');
  console.log(`  [PASS] Test 1: Synthetic extreme DXF (T-split, Bulge Arc, Classic POLYLINE, ATTRIB, Multi-line MTEXT, 3D-Z, IDW, WaterLite Solve in ${sim.iterations} iters)`);
}

// Test 2: X-Crossing Split + Single-Layer Color Filter
{
  const xDxf = [
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'LINE', '8', '0', '62', '5', '10', '0', '20', '50', '11', '100', '21', '50',
    '0', 'LINE', '8', '0', '62', '5', '10', '50', '20', '0', '11', '50', '21', '100',
    // Red road edge on same Layer 0 (color 1 -> should be excluded when filtering color 5!)
    '0', 'LINE', '8', '0', '62', '1', '10', '0', '20', '55', '11', '100', '21', '55',
    '0', 'ENDSEC', '0', 'EOF'
  ].join('\n');
  const p = DXF.parseDXF(xDxf);
  const ext = DXF.buildNetworkFromDXF(p, { pipeLayers: ['0'], allowedColors: [5], splitXCrossings: true });
  assert(ext.ok && ext.stats.xCrossingSplits === 1 && ext.stats.nodeCount === 5 && ext.stats.linkCount === 4, 'X-crossing split + ACI color filter exact');
  console.log('  [PASS] Test 2: Single-layer ACI color filter + X-crossing auto-split');
}

// Test 2b: Exact Pipe-Path Distance-Weighted Linear Interpolation & Interactive Finalize Toggle
{
  // Chain: A (0,0, GL=78.0) --30m--> B (30,0, no GL) --70m--> C (100,0, GL=77.0)
  // Exact linear interpolation by pipe distance: B = 78.0 - (30/100)*(78.0-77.0) = 77.700 m!
  const chainDxf = [
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'LINE', '8', 'PIPE', '10', '0', '20', '0', '11', '30', '21', '0',
    '0', 'LINE', '8', 'PIPE', '10', '30', '20', '0', '11', '100', '21', '0',
    '0', 'TEXT', '8', 'NODE', '10', '0', '20', '1', '1', 'GL-78.00 m',
    '0', 'TEXT', '8', 'NODE', '10', '100', '20', '1', '1', 'GL-77.00 m',
    '0', 'ENDSEC', '0', 'EOF'
  ].join('\n');
  const p = DXF.parseDXF(chainDxf);
  const ext = DXF.buildNetworkFromDXF(p);
  const nodeB = ext.nodes.find((n) => Math.abs(n.x - 30) < 1);
  assert(nodeB && nodeB.glSource === 'pipe-interp', `Expected pipe-interp, got ${nodeB && nodeB.glSource}`);
  assert(Math.abs(nodeB.gl - 77.70) < 0.005, `Expected exact linear GL 77.70m, got ${nodeB.gl}`);
  assert(ext.audit && ext.audit.found.directGl === 2 && ext.audit.missing.directGl === 1, 'Audit Found/Missing counts exact');

  // Toggle Pipe-Path Interpolation OFF and fillDefaultGl OFF -> nodeB should become explicitly missing!
  DXF.applyFinalizeOptions(ext, { usePipeInterp: false, useIdw: false, fillDefaultGl: false });
  assert.strictEqual(nodeB.gl, null, 'Disabling interpolation & default leaves GL null');
  assert.strictEqual(nodeB.glSource, 'missing', 'Disabling interpolation marks node missing');

  // Re-enable optimal defaults -> recovers 77.70m!
  DXF.applyFinalizeOptions(ext, ext.recommended);
  assert.strictEqual(nodeB.glSource, 'pipe-interp');
  assert(Math.abs(nodeB.gl - 77.70) < 0.005);
  console.log('  [PASS] Test 2b: Exact Pipe-Path Linear GL Interpolation (78.0 --30m--> 77.70 --70m--> 77.0) & Live Finalize Toggle');
}

// Test 2c: Worst-Case Nightmare Messy DXF Torture Test
// (Pipes trapped in BLOCK, SPLINE pipe, 3m undershoot gap, 1.5m overshoot dangle, 7m disconnected island,
//  shattered 4-piece line soup, closed house box clutter, diameter in layer name PIPE152 & off-layer 6" DI text!)
{
  const nightmareDxf = [
    '0', 'SECTION', '2', 'BLOCKS',
    '0', 'BLOCK', '2', 'TRAPPED_ZONE', '10', '0', '20', '0', '30', '0',
    // Shattered 3-segment line soup trunk inside BLOCK: (0,0)->(30,0)->(60,0)->(100,0)
    '0', 'LINE', '8', 'PIPE152', '10', '0', '20', '0', '11', '30', '21', '0',
    '0', 'LINE', '8', 'PIPE152', '10', '30', '20', '0', '11', '60', '21', '0',
    '0', 'LINE', '8', 'PIPE152', '10', '60', '20', '0', '11', '100', '21', '0',
    // Overshoot stub sticking 1.5m below trunk at (50,0) -> (50,-1.5)
    '0', 'LINE', '8', 'PIPE152', '10', '50', '20', '0', '11', '50', '21', '-1.5',
    '0', 'ENDBLK',
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    // Insert the trapped block at (10,10)
    '0', 'INSERT', '8', 'PIPE152', '2', 'TRAPPED_ZONE', '10', '10', '20', '10', '30', '0', '41', '1', '42', '1', '50', '0',
    // Branch pipe with 3.0m undershoot gap! Stops at (60, 13) instead of touching trunk at (60, 10)
    '0', 'LINE', '8', 'PIPE152', '10', '60', '20', '13', '11', '60', '21', '60',
    // Curved SPLINE pipe from (110, 10) -> (110, 60)
    '0', 'SPLINE', '8', 'PIPE152', '70', '0',
    '10', '110', '20', '10', '30', '0',
    '10', '125', '20', '35', '30', '0',
    '10', '110', '20', '60', '30', '0',
    // Disconnected island 7m away from (60, 60): starts at (67, 60) -> (110, 60)
    '0', 'LINE', '8', 'PIPE152', '10', '67', '20', '60', '11', '110', '21', '60',
    // Closed house box clutter dumped right on PIPE152 layer! (5m x 5m square)
    '0', 'LWPOLYLINE', '8', 'PIPE152', '70', '1',
    '10', '20', '20', '30', '10', '25', '20', '30', '10', '25', '20', '35', '10', '20', '20', '35',
    // Off-layer imperial diameter text ("6\" DI") on separate ANNO_TEXT layer near branch pipe (60, 35)
    '0', 'TEXT', '8', 'ANNO_TEXT', '10', '61', '20', '35', '1', '6" DI',
    '0', 'ENDSEC', '0', 'EOF'
  ].join('\n');

  const p = DXF.parseDXF(nightmareDxf);
  assert(p.meta.splineCount === 1 && p.meta.blockDefsCount === 1, 'Parser detected SPLINE & BLOCK definition');

  const ext = DXF.buildNetworkFromDXF(p, {
    pipeLayers: ['PIPE152'],
    snapTol: 1.0,
    bridgeGapTol: 4.0,
    bridgeComponentsDist: 10.0,
    explodeBlocks: true,
    splitTJunctions: true,
    splitXCrossings: true,
    trimTinyDangles: true,
    filterClosedBoxes: true,
    mergeLineFragments: true,
    scanAllTextLayers: true
  });
  assert(ext.ok, 'Nightmare messy DXF built successfully');
  assert.strictEqual(ext.stats.blocksExploded, 1, 'Exploded trapped BLOCK');
  assert.strictEqual(ext.stats.splinesParsed, 1, 'Parsed SPLINE pipe');
  assert.strictEqual(ext.stats.boxesFiltered, 1, 'Filtered closed house box clutter');
  assert(ext.stats.gapsBridged >= 1, `Bridged 3m undershoot gap (got ${ext.stats.gapsBridged})`);
  assert(ext.stats.danglesRemoved >= 1, `Trimmed 1.5m overshoot dangle (got ${ext.stats.danglesRemoved})`);
  assert(ext.stats.fragmentsMerged >= 1, `Merged shattered degree-2 line fragments (got ${ext.stats.fragmentsMerged})`);
  assert.strictEqual(ext.stats.componentCount, 1, `Entire nightmare DXF healed into 1 connected network (got ${ext.stats.componentCount})`);
  assert(ext.stats.layerDiaMatched >= 1, 'Recovered diameter 150mm from layer name PIPE152');
  assert(ext.links.some((l) => l.diameter === 152 && l.material === 'DI'), 'Recovered 6" DI (152mm DI) from separate ANNO_TEXT layer');

  const { network } = DXF.toWaterLiteNetwork(ext, { autoAssignSource: true });
  const sim = solveNetwork(network);
  assert(sim.ok && sim.converged, `Healed nightmare DXF must solve cleanly in WaterLite! Errors: ${(sim.errors || []).join('; ')}`);
  console.log(`  [PASS] Test 2c: Nightmare Messy DXF Rescue (Block+Spline+3m Gap+7m Island+Dangle+Box+Fragments+LayerDia -> 1 Comp, Health ${ext.stats.healthScore}%, Solved!)`);
}

// Test 2d: AutoCAD OFF / FROZEN Layers (TABLES->LAYER) & Paper Space (67=1) Filtering
{
  const hiddenLayerDxf = [
    '0', 'SECTION', '2', 'TABLES',
    '0', 'TABLE', '2', 'LAYER',
    '0', 'LAYER', '2', 'PIPE', '70', '0', '62', '7',        // Visible!
    '0', 'LAYER', '2', 'PIPE152', '70', '0', '62', '-7',    // OFF (negative color)!
    '0', 'LAYER', '2', 'OLD_PIPE', '70', '1', '62', '5',    // FROZEN (flag bit 1)!
    '0', 'ENDTAB',
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'LINE', '8', 'PIPE', '10', '0', '20', '0', '11', '50', '21', '0',
    '0', 'LINE', '8', 'PIPE', '10', '50', '20', '0', '11', '100', '21', '0',
    // Paper space line on PIPE layer (code 67 = 1 -> must be skipped!)
    '0', 'LINE', '8', 'PIPE', '67', '1', '10', '0', '20', '500', '11', '100', '21', '500',
    // OFF layer clutter
    '0', 'LINE', '8', 'PIPE152', '10', '0', '20', '200', '11', '500', '21', '200',
    // FROZEN layer clutter
    '0', 'LINE', '8', 'OLD_PIPE', '10', '0', '20', '300', '11', '500', '21', '300',
    '0', 'ENDSEC', '0', 'EOF'
  ].join('\n');

  const p = DXF.parseDXF(hiddenLayerDxf);
  const pipeL = p.layers.find((l) => l.name === 'PIPE');
  const offL = p.layers.find((l) => l.name === 'PIPE152');
  const frzL = p.layers.find((l) => l.name === 'OLD_PIPE');
  assert(pipeL && pipeL.suggestedRole === 'pipe' && !pipeL.isOff && !pipeL.isFrozen, 'Visible PIPE auto-selected');
  assert(offL && offL.isOff && offL.suggestedRole === 'ignore', 'OFF layer (color < 0) auto-ignored');
  assert(frzL && frzL.isFrozen && frzL.suggestedRole === 'ignore', 'FROZEN layer (flags & 1) auto-ignored');
  assert.strictEqual(p.meta.paperSpaceSkipped, 1, 'Paper Space (67=1) entity skipped');

  const ext = DXF.buildNetworkFromDXF(p);
  assert.strictEqual(ext.stats.linkCount, 2, `Only 2 visible Model Space pipes should import (got ${ext.stats.linkCount})`);
  console.log('  [PASS] Test 2d: AutoCAD TABLES->LAYER OFF/FROZEN & Paper Space (67=1) Filtering');
}

// Test 3: Real-world benchmark across ALL 9 DXF files in C:\Users\share\Desktop\dwg
const REAL_DIR = 'C:\\Users\\share\\Desktop\\dwg';
if (fs.existsSync(REAL_DIR)) {
  console.log('\nBenchmarking ALL real DXF files in ' + REAL_DIR + ':\n');
  const files = fs.readdirSync(REAL_DIR).filter((f) => f.toLowerCase().endsWith('.dxf')).sort();
  for (const fname of files) {
    const fpath = path.join(REAL_DIR, fname);
    const t0 = Date.now();
    const raw = fs.readFileSync(fpath, 'latin1');
    const parsed = DXF.parseDXF(raw);

    // For ZONE-4 (single layer 0), filter top color 5 (blue) as realistic test; otherwise use auto-detected layers
    const opts = {};
    if (fname === 'ZONE-4.dxf') {
      opts.pipeLayers = ['0'];
      opts.allowedColors = [5];
    }

    const ext = DXF.buildNetworkFromDXF(parsed, opts);
    const ms = Date.now() - t0;
    assert(ext.ok, `Failed on ${fname}: ${ext.error}`);

    const s = ext.stats;
    const glPct = Math.round(((s.nodeCount - s.glFromDefault) / Math.max(s.nodeCount, 1)) * 100);
    const diaPct = Math.round((s.diaMatched / Math.max(s.linkCount, 1)) * 100);
    console.log(
      `  [PASS] ${fname.padEnd(28)} | ${ms}ms | Nodes:${String(s.nodeCount).padStart(5)} | Links:${String(s.linkCount).padStart(5)} | ` +
      `Len:${(s.totalLengthM / 1000).toFixed(2)}km | Comps:${s.componentCount} | GL:${glPct}% (txt:${s.glFromText},z:${s.glFromZ},idw:${s.glFromIdw}) | ` +
      `IL:${s.ilCount} | Dia:${diaPct}% | T-splits:${s.tJunctionSplits}`
    );

    // For manageable water supply networks (< 500 nodes), also verify WaterLite hydraulic solve end-to-end!
    if (s.nodeCount <= 500) {
      const wl = DXF.toWaterLiteNetwork(ext, { componentIndex: 1, autoAssignSource: true });
      const sim = solveNetwork(wl.network);
      assert(sim.ok, `WaterLite solve failed on imported ${fname}: ${sim.errors}`);
      console.log(`         └─> WaterLite Hydraulic Solve (Comp #1, ${wl.network.nodes.length} nodes): OK (${sim.iterations} iters, P=${sim.summary.minPressure?.toFixed(1)}–${sim.summary.maxPressure?.toFixed(1)} m)`);
    }
  }
}

console.log('\nAll DXF Importer tests & real-world benchmarks passed!');
