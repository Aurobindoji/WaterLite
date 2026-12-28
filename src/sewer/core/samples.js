/**
 * WaterLite v3.0 — Ready-to-Run Water & Sewer Sample Projects
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Samples = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  const WATER_GRAVITY_TOWN = {
    name: 'Gravity Looped Town (CPHEEO)',
    formula: 'HW',
    gridMeters: 50,
    georef: { enabled: true, mode: 'anchor', zone: 44, hemisphere: 'N', anchorLat: 25.3176, anchorLng: 82.9739, anchorX: 120, anchorY: 220, metersPerPixel: 1.0 },
    settings: { minPressure: 17, maxPressure: 35, maxVelocity: 3.0, minVelocity: 0.3 },
    nodes: [
      { id: 'R1', type: 'reservoir', label: 'OHT-1', x: 80, y: 220, elevation: 100, head: 132, demand: 0, ohtCapKl: 650, stagingM: 18 },
      { id: 'J1', type: 'junction', label: 'J-1', x: 220, y: 220, elevation: 99.5, demand: 8.5 },
      { id: 'J2', type: 'junction', label: 'J-2', x: 370, y: 120, elevation: 98.2, demand: 12.0 },
      { id: 'J3', type: 'junction', label: 'J-3', x: 370, y: 320, elevation: 97.5, demand: 14.5 },
      { id: 'J4', type: 'junction', label: 'J-4', x: 540, y: 120, elevation: 96.4, demand: 11.0 },
      { id: 'J5', type: 'junction', label: 'J-5', x: 540, y: 320, elevation: 95.8, demand: 13.0 },
      { id: 'J6', type: 'junction', label: 'J-6', x: 700, y: 220, elevation: 94.5, demand: 10.0 },
      { id: 'J7', type: 'junction', label: 'J-7', x: 840, y: 140, elevation: 81.0, demand: 9.0 },
      { id: 'J8', type: 'junction', label: 'J-8', x: 840, y: 300, elevation: 79.5, demand: 8.0 }
    ],
    links: [
      { id: 'P1', type: 'pipe', label: 'P-1', from: 'R1', to: 'J1', length: 320, diameter: 300, roughness: 140, material: 'DI K-9', status: 'open' },
      { id: 'P2', type: 'pipe', label: 'P-2', from: 'J1', to: 'J2', length: 380, diameter: 200, roughness: 140, material: 'DI K-7', status: 'open' },
      { id: 'P3', type: 'pipe', label: 'P-3', from: 'J1', to: 'J3', length: 380, diameter: 200, roughness: 140, material: 'DI K-7', status: 'open' },
      { id: 'P4', type: 'pipe', label: 'P-4', from: 'J2', to: 'J3', length: 350, diameter: 140, roughness: 145, material: 'HDPE', status: 'open' },
      { id: 'P5', type: 'pipe', label: 'P-5', from: 'J2', to: 'J4', length: 400, diameter: 160, roughness: 145, material: 'HDPE', status: 'open' },
      { id: 'P6', type: 'pipe', label: 'P-6', from: 'J3', to: 'J5', length: 400, diameter: 160, roughness: 145, material: 'HDPE', status: 'open' },
      { id: 'P7', type: 'pipe', label: 'P-7', from: 'J4', to: 'J5', length: 350, diameter: 110, roughness: 145, material: 'HDPE', status: 'open' },
      { id: 'P8', type: 'pipe', label: 'P-8', from: 'J4', to: 'J6', length: 380, diameter: 140, roughness: 145, material: 'HDPE', status: 'open' },
      { id: 'P9', type: 'pipe', label: 'P-9', from: 'J5', to: 'J6', length: 380, diameter: 140, roughness: 145, material: 'HDPE', status: 'open' },
      { id: 'P10', type: 'pipe', label: 'P-10', from: 'J6', to: 'J7', length: 340, diameter: 140, roughness: 145, material: 'HDPE', status: 'open' },
      { id: 'P11', type: 'pipe', label: 'P-11', from: 'J7', to: 'J8', length: 320, diameter: 110, roughness: 145, material: 'HDPE', status: 'open' }
    ],
    roads: [], boundaries: [], wardsPoly: [], spots: [], barriers: [], crossings: [], zonePolys: []
  };

  const WATER_PUMPED_OHT = {
    name: 'Pumped CWR + OHT Dual-Zone Town',
    formula: 'HW',
    gridMeters: 50,
    georef: { enabled: true, mode: 'anchor', zone: 44, hemisphere: 'N', anchorLat: 25.320, anchorLng: 82.980, anchorX: 120, anchorY: 220, metersPerPixel: 1.0 },
    settings: { minPressure: 17, maxPressure: 35, maxVelocity: 3.0, minVelocity: 0.3 },
    nodes: [
      { id: 'R1', type: 'reservoir', label: 'CWR-Sump', x: 70, y: 240, elevation: 95, head: 98, demand: 0 },
      { id: 'T1', type: 'tank', label: 'Prop-OHT-1', x: 260, y: 120, elevation: 116, initialLevel: 3.5, minLevel: 0.8, maxLevel: 5.0, diameter: 14.5, demand: 0, ohtCapKl: 800, stagingM: 18 },
      { id: 'J1', type: 'junction', label: 'J-1', x: 260, y: 240, elevation: 98, demand: 6.0 },
      { id: 'J2', type: 'junction', label: 'J-2', x: 440, y: 160, elevation: 97, demand: 14.0 },
      { id: 'J3', type: 'junction', label: 'J-3', x: 440, y: 310, elevation: 96, demand: 15.0 },
      { id: 'J4', type: 'junction', label: 'J-4', x: 640, y: 160, elevation: 95, demand: 12.0 },
      { id: 'J5', type: 'junction', label: 'J-5', x: 640, y: 310, elevation: 94, demand: 11.0 },
      { id: 'T2', type: 'tank', label: 'Prop-OHT-2', x: 780, y: 240, elevation: 114, initialLevel: 3.2, minLevel: 0.8, maxLevel: 4.5, diameter: 12.0, demand: 0, ohtCapKl: 500, stagingM: 16 }
    ],
    links: [
      { id: 'PMP1', type: 'pump', label: 'CWR-Pump', from: 'R1', to: 'J1', designFlow: 65, designHead: 32, efficiency: 76, status: 'open' },
      { id: 'P1', type: 'pipe', label: 'RM-1', from: 'J1', to: 'T1', length: 240, diameter: 250, roughness: 140, material: 'DI K-9', status: 'open' },
      { id: 'P2', type: 'pipe', label: 'P-2', from: 'J1', to: 'J2', length: 360, diameter: 200, roughness: 140, material: 'DI K-7', status: 'open' },
      { id: 'P3', type: 'pipe', label: 'P-3', from: 'J1', to: 'J3', length: 360, diameter: 200, roughness: 140, material: 'DI K-7', status: 'open' },
      { id: 'P4', type: 'pipe', label: 'P-4', from: 'J2', to: 'J3', length: 320, diameter: 140, roughness: 145, material: 'HDPE', status: 'open' },
      { id: 'P5', type: 'pipe', label: 'P-5', from: 'J2', to: 'J4', length: 420, diameter: 160, roughness: 145, material: 'HDPE', status: 'open' },
      { id: 'P6', type: 'pipe', label: 'P-6', from: 'J3', to: 'J5', length: 420, diameter: 160, roughness: 145, material: 'HDPE', status: 'open' },
      { id: 'P7', type: 'pipe', label: 'P-7', from: 'J4', to: 'J5', length: 320, diameter: 140, roughness: 145, material: 'HDPE', status: 'open' },
      { id: 'P8', type: 'pipe', label: 'P-8', from: 'J4', to: 'T2', length: 300, diameter: 200, roughness: 140, material: 'DI K-7', status: 'open' },
      { id: 'P9', type: 'pipe', label: 'P-9', from: 'J5', to: 'T2', length: 300, diameter: 200, roughness: 140, material: 'DI K-7', status: 'open' }
    ],
    roads: [], boundaries: [], wardsPoly: [], spots: [], barriers: [], crossings: [], zonePolys: []
  };

  const SEWER_GRAVITY_TRUNK = {
    name: 'Gravity Sewer Trunk Network (CPHEEO)',
    formula: 'MANNING',
    gridMeters: 30,
    georef: { enabled: true, mode: 'anchor', zone: 44, hemisphere: 'N', anchorLat: 25.315, anchorLng: 82.975, anchorX: 120, anchorY: 220, metersPerPixel: 1.0 },
    settings: { minPressure: 0, maxPressure: 10, maxVelocity: 3.0, minVelocity: 0.6 },
    nodes: [
      { id: 'MH1', type: 'junction', label: 'MH-1', x: 100, y: 120, elevation: 82.40, il: 81.40, demand: 3.5 },
      { id: 'MH2', type: 'junction', label: 'MH-2', x: 250, y: 120, elevation: 82.00, il: 80.75, demand: 4.5 },
      { id: 'MH3', type: 'junction', label: 'MH-3', x: 100, y: 300, elevation: 82.20, il: 81.20, demand: 4.0 },
      { id: 'MH4', type: 'junction', label: 'MH-4', x: 250, y: 300, elevation: 81.80, il: 80.55, demand: 5.0 },
      { id: 'MH5', type: 'junction', label: 'MH-5', x: 400, y: 210, elevation: 81.20, il: 79.80, demand: 6.5 },
      { id: 'MH6', type: 'junction', label: 'MH-6', x: 560, y: 210, elevation: 80.60, il: 79.05, demand: 7.5 },
      { id: 'MH7', type: 'junction', label: 'MH-7', x: 720, y: 210, elevation: 80.10, il: 78.30, demand: 5.0 },
      { id: 'STP1', type: 'reservoir', label: 'STP-Outfall', x: 860, y: 210, elevation: 79.50, il: 77.50, head: 77.50, demand: 0 }
    ],
    links: [
      { id: 'C1', type: 'pipe', label: 'CO-1', from: 'MH1', to: 'MH2', length: 90, diameter: 200, manningN: 0.013, material: 'RCC NP3', status: 'open' },
      { id: 'C2', type: 'pipe', label: 'CO-2', from: 'MH3', to: 'MH4', length: 90, diameter: 200, manningN: 0.013, material: 'RCC NP3', status: 'open' },
      { id: 'C3', type: 'pipe', label: 'CO-3', from: 'MH2', to: 'MH5', length: 120, diameter: 250, manningN: 0.013, material: 'RCC NP3', status: 'open' },
      { id: 'C4', type: 'pipe', label: 'CO-4', from: 'MH4', to: 'MH5', length: 120, diameter: 250, manningN: 0.013, material: 'RCC NP3', status: 'open' },
      { id: 'C5', type: 'pipe', label: 'CO-5', from: 'MH5', to: 'MH6', length: 140, diameter: 300, manningN: 0.013, material: 'RCC NP3', status: 'open' },
      { id: 'C6', type: 'pipe', label: 'CO-6', from: 'MH6', to: 'MH7', length: 140, diameter: 350, manningN: 0.013, material: 'RCC NP3', status: 'open' },
      { id: 'C7', type: 'pipe', label: 'CO-7', from: 'MH7', to: 'STP1', length: 130, diameter: 400, manningN: 0.013, material: 'RCC NP3', status: 'open' }
    ],
    roads: [], boundaries: [], wardsPoly: [], spots: [], barriers: [], crossings: [], zonePolys: []
  };

  function getSample(key) {
    if (key === 'water_pumped') return clone(WATER_PUMPED_OHT);
    if (key === 'sewer_trunk') return clone(SEWER_GRAVITY_TRUNK);
    return clone(WATER_GRAVITY_TOWN);
  }

  return {
    WATER_GRAVITY_TOWN,
    WATER_PUMPED_OHT,
    SEWER_GRAVITY_TRUNK,
    getSample
  };
});
