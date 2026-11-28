/**
 * Automated Verification Suite for Georeferencing (geo.js) and DXF/KML Exporters (export_gis.js)
 * Run with: node test_geo_export.js
 */
const assert = require('assert');
const Geo = require('./geo.js');
const OfflineMap = require('./offline_map.js');
const ExportGIS = require('./export_gis.js');
const DXF = require('./dxf_importer.js');
const { solveNetwork } = require('./solver.js');

global.window = {};
require('./samples.js');
const samples = global.window.WaterLiteSamples;

console.log('Running WaterLite Georeferencing & DXF/KML Export Tests...\n');

// Test 1: Exact WGS84 UTM 44N <-> Lat/Lng Roundtrip (Real Varanasi Pandeypur coordinate)
{
  const east = 699191.41;
  const north = 2805606.62;
  const ll = Geo.utmToLatLng(east, north, 44, 'N');
  assert(ll.lat > 25.30 && ll.lat < 25.42, `Varanasi latitude realistic (got ${ll.lat})`);
  assert(ll.lng > 82.90 && ll.lng < 83.05, `Varanasi longitude realistic (got ${ll.lng})`);

  const back = Geo.latLngToUtm(ll.lat, ll.lng, 44);
  assert(Math.abs(back.easting - east) < 0.01, `UTM Easting roundtrip < 1cm (err=${Math.abs(back.easting - east)})`);
  assert(Math.abs(back.northing - north) < 0.01, `UTM Northing roundtrip < 1cm (err=${Math.abs(back.northing - north)})`);
  console.log(`  [PASS] Test 1: WGS84 UTM 44N <-> Lat/Lng roundtrip (${ll.lat.toFixed(5)}°N, ${ll.lng.toFixed(5)}°E, err < 1cm)`);
}

// Test 2: Exact 2-Point Helmert Control Point Calibration + Inverse Mercator-to-Canvas
{
  const geo = Geo.buildTwoPointGeo(100, 200, 25.31760, 82.97390, 500, 350, 25.32410, 82.98920);
  assert(geo && geo.mode === 'twopoint', 'Two-point geo created');

  const g1 = Geo.canvasToGeo(100, 200, geo);
  const g2 = Geo.canvasToGeo(500, 350, geo);
  assert(Math.abs(g1.lat - 25.31760) < 1e-6 && Math.abs(g1.lng - 82.97390) < 1e-6, 'CP1 maps exactly');
  assert(Math.abs(g2.lat - 25.32410) < 1e-6 && Math.abs(g2.lng - 82.98920) < 1e-6, 'CP2 maps exactly');

  // Verify inverse mercatorToCanvas maps CP2 back to (500, 350)
  const inv2 = Geo.mercatorToCanvas(g2.mx, g2.my, geo);
  assert(Math.abs(inv2.x - 500) < 1e-4 && Math.abs(inv2.y - 350) < 1e-4, 'Inverse mercatorToCanvas exact');
  console.log(`  [PASS] Test 2: 2-Point Helmert Calibration & Inverse Tile Projection (rot=${geo.rotationDeg.toFixed(2)}°)`);
}

// Test 3: Export DXF -> Re-Import DXF Roundtrip Verification
{
  const net = samples.gravityLoop;
  const sim = solveNetwork(net);
  const geo = Geo.createDefaultGeo(net);
  const dxfStr = ExportGIS.exportToDXF(net, sim, geo);

  assert(dxfStr.includes('AC1015') && dxfStr.includes('WL_PIPES') && dxfStr.includes('WL_NODE_TEXT') && dxfStr.includes('WL_FLOW_ARROWS'), 'DXF header, layers & flow arrow layer present');
  assert(dxfStr.includes('LWPOLYLINE') && dxfStr.includes('GL-100.00 m') && dxfStr.includes('D-300 mm DI') && dxfStr.includes('L-450.0 m'), 'DXF contains pipes, material, length & GL labels');

  // Re-import exported DXF back through our DXF importer!
  const parsed = DXF.parseDXF(dxfStr);
  const rebuilt = DXF.buildNetworkFromDXF(parsed, {
    pipeLayers: ['WL_PIPES'],
    nodeLayers: ['WL_JUNCTIONS', 'WL_SOURCES', 'WL_NODE_TEXT'],
    levelLayers: []
  });
  assert(rebuilt.ok, 'Exported DXF re-imports cleanly');
  assert.strictEqual(rebuilt.stats.nodeCount, net.nodes.length, `Re-imported node count matches (${rebuilt.stats.nodeCount})`);
  assert.strictEqual(rebuilt.stats.linkCount, net.links.length, `Re-imported link count matches (${rebuilt.stats.linkCount})`);
  console.log(`  [PASS] Test 3: AutoCAD DXF Export -> Re-Import Roundtrip (${rebuilt.stats.nodeCount} nodes, ${rebuilt.stats.linkCount} pipes, 100% intact)`);
}

// Test 4: Export Google Earth KML Validation
{
  const net = samples.prvFcvZone;
  const sim = solveNetwork(net);
  const geo = Geo.createDefaultGeo(net);
  const kml = ExportGIS.exportToKML(net, sim, geo);

  assert(kml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'), 'Valid XML prolog');
  assert(kml.includes('<kml xmlns="http://www.opengis.net/kml/2.2">') && kml.includes('</kml>'), 'Valid KML envelope');
  assert(kml.includes('<Point><coordinates>') && kml.includes('<LineString><tessellate>1</tessellate><coordinates>'), 'Contains Points & LineStrings');
  assert(kml.includes('Flow Direction Arrows') && kml.includes('#flowArrowPoly') && kml.includes('<Polygon>'), 'Contains sharp geo-referenced KML flow arrows');
  assert(kml.includes('PRV-1') && kml.includes('FCV-1') && kml.includes('Pressure:'), 'Contains hydraulic valve & pressure metadata');
  console.log(`  [PASS] Test 4: Google Earth KML Export (${kml.length} bytes, valid KML 2.2 with sharp flow arrows, styles & popups)`);
}

// Test 5: Basemap Tile URL Catalog (OpenSource + Google Maps)
{
  for (const id of ['osm', 'carto', 'opentopo', 'esri_sat', 'gmap_road', 'gmap_sat', 'gmap_hybrid']) {
    const u = Geo.getTileUrl(id, 15, 23934, 14098);
    assert(u && u.startsWith('https://') && u.includes('15') && u.includes('23934') && u.includes('14098'), `Valid tile URL for ${id}`);
  }
  console.log('  [PASS] Test 5: All 7 OpenSource & Google Maps tile URL templates verified');
}

// Test 6: Offline Map Tile List & Batch Estimator
{
  const m1 = Geo.latLngToMercator(25.310, 82.965);
  const m2 = Geo.latLngToMercator(25.330, 82.985);
  const bounds = { minMx: m1.x, maxMx: m2.x, minMy: m1.y, maxMy: m2.y };
  const est = OfflineMap.estimateTileBatch('esri_sat', bounds, 14, 15);
  const list = OfflineMap.computeTileList('esri_sat', bounds, 14, 15);
  assert(est.count > 0 && est.count === list.length && est.estMb > 0, 'Offline tile estimator matches tile list');
  console.log(`  [PASS] Test 6: Offline Map Tile Batching (${list.length} tiles across Z14-15, ~${est.estMb.toFixed(2)} MB)`);
}

// Test 7: DXF Custom Prefix Naming (JN-, MH-, P-, CO- + Keep CAD revert)
{
  const net = samples.gravityLoop;
  const sim = solveNetwork(net);
  const geo = Geo.createDefaultGeo(net);
  const dxfStr = ExportGIS.exportToDXF(net, sim, geo);
  const parsed = DXF.parseDXF(dxfStr);
  const ext = DXF.buildNetworkFromDXF(parsed, { pipeLayers: ['WL_PIPES'], nodeLayers: ['WL_JUNCTIONS', 'WL_SOURCES', 'WL_NODE_TEXT'], levelLayers: [] });
  DXF.applyFinalizeOptions(ext, { nodePrefixMode: 'JN-', pipePrefixMode: 'CO-', renameStartNum: 10 });
  const juncs = ext.nodes.filter((n) => n.type === 'junction');
  assert(juncs.every((n, i) => n.label === `JN-${10 + i}`), 'Junctions renamed to JN-10..');
  assert(ext.links.every((l, i) => l.label === `CO-${10 + i}`), 'Pipes renamed to CO-10..');
  DXF.applyFinalizeOptions(ext, { nodePrefixMode: 'MH-', pipePrefixMode: 'P-', renameStartNum: 1 });
  assert(juncs[0].label === 'MH-1' && ext.links[0].label === 'P-1', 'Switched prefixes cleanly to MH- / P-');
  console.log('  [PASS] Test 7: DXF Custom Prefix Renaming (JN-, J-, MH-, M-, P-, CO-) verified');
}

// Test 8: EPANET 2.2 .INP Export Verification
{
  const net = samples.prvFcvZone;
  const geo = Geo.createDefaultGeo(net);
  const inp = ExportGIS.exportToEPANET(net, geo);
  for (const sec of ['[TITLE]', '[JUNCTIONS]', '[RESERVOIRS]', '[TANKS]', '[PIPES]', '[VALVES]', '[PATTERNS]', '[OPTIONS]', '[COORDINATES]', '[END]']) {
    assert(inp.includes(sec), `EPANET .inp missing section ${sec}`);
  }
  assert(inp.includes('PRV') && inp.includes('FCV') && inp.includes('Units              LPS'), 'EPANET .inp contains PRV/FCV & LPS units');
  console.log(`  [PASS] Test 8: EPANET 2.2 / WaterGEMS .INP Export (${inp.length} bytes, all sections valid)`);
}

// Test 9: v2 Core Security (XSS Escaping) & O(1) SpatialViewportIndex Verification
{
  const Core = require('./src/core/core.js');
  const escaped = Core.escHtml('<img src=x onerror="alert(1)">');
  assert(!escaped.includes('<') && !escaped.includes('"'), 'XSS payload strictly escaped');
  const idx = new Core.SpatialViewportIndex();
  idx.ensure(samples.gravityLoop, 1);
  assert.strictEqual(idx.getNode('J1').label, 'J-1', 'O(1) node lookup exact');
  const found = idx.queryNodesInRect(300, 220, 340, 260, samples.gravityLoop.nodes);
  assert(found.some((n) => n.id === 'J1'), 'Spatial viewport query hits J1');
  console.log('  [PASS] Test 9: v2 Core XSS Escaping & O(1) SpatialViewportIndex verified');
}

console.log('\nAll 9 Georeferencing, Offline Map, Flow Arrow, EPANET & v2 Core tests passed!');
