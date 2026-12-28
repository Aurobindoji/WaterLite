/**
 * WaterLite v3.0 — Ready-to-Run Sewer Sample Projects
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Samples = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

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

  const getSample = () => clone(SEWER_GRAVITY_TRUNK);

  return {
    SEWER_GRAVITY_TRUNK,
    getSample
  };
});
