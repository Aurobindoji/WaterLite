/**
 * Automated Verification Suite for Georeferencing (geo.js) and DXF/KML Exporters (export_gis.js)
 * Run with: node test_geo_export.js
 */
const assert = require('assert');
const Geo = require('./geo.js');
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

  assert(dxfStr.includes('AC1015') && dxfStr.includes('WL_PIPES') && dxfStr.includes('WL_NODE_TEXT'), 'DXF header & layers present');
  assert(dxfStr.includes('LWPOLYLINE') && dxfStr.includes('GL-100.00 m'), 'DXF contains pipes and GL labels');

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
  assert(kml.includes('PRV-1') && kml.includes('FCV-1') && kml.includes('Pressure:'), 'Contains hydraulic valve & pressure metadata');
  console.log(`  [PASS] Test 4: Google Earth KML Export (${kml.length} bytes, valid KML 2.2 with styles & popups)`);
}

// Test 5: Basemap Tile URL Catalog (OpenSource + Google Maps)
{
  for (const id of ['osm', 'carto', 'opentopo', 'esri_sat', 'gmap_road', 'gmap_sat', 'gmap_hybrid']) {
    const u = Geo.getTileUrl(id, 15, 23934, 14098);
    assert(u && u.startsWith('https://') && u.includes('15') && u.includes('23934') && u.includes('14098'), `Valid tile URL for ${id}`);
  }
  console.log('  [PASS] Test 5: All 7 OpenSource & Google Maps tile URL templates verified');
}

console.log('\nAll 5 Georeferencing & GIS Export tests passed!');
