/**
 * WaterLite v3.0 — Ready-to-Run Water Sample Projects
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

  function getSample(key) {
    if (key === 'water_pumped') return clone(WATER_PUMPED_OHT);
    return clone(WATER_GRAVITY_TOWN);
  }

  return {
    WATER_GRAVITY_TOWN,
    WATER_PUMPED_OHT,
    getSample
  };
});
