/**
 * Built-in Sample Hydraulic Networks & 24-Hour Demand Patterns for WaterLite
 */
window.WaterLitePatterns = {
  residential: [
    0.55, 0.45, 0.40, 0.42, 0.55, 0.85,
    1.25, 1.45, 1.35, 1.15, 1.00, 0.95,
    1.00, 0.95, 0.90, 0.95, 1.10, 1.30,
    1.40, 1.35, 1.15, 0.95, 0.75, 0.62
  ],
  commercial: [
    0.30, 0.25, 0.25, 0.25, 0.30, 0.45,
    0.70, 0.95, 1.25, 1.45, 1.50, 1.50,
    1.40, 1.45, 1.50, 1.40, 1.25, 1.05,
    0.85, 0.65, 0.50, 0.40, 0.35, 0.30
  ],
  constant: Array(24).fill(1.0)
};

window.WaterLiteSamples = {
  gravityLoop: {
    name: 'Gravity Looped Town Network',
    settings: {
      formula: 'HW',
      gridMeters: 50,
      minPressure: 15,
      maxVelocity: 2.5,
      pattern: window.WaterLitePatterns.residential.slice()
    },
    nodes: [
      { id: 'R1', type: 'reservoir', label: 'R-1', x: 140, y: 240, elevation: 120, head: 145 },
      { id: 'J1', type: 'junction', label: 'J-1', x: 320, y: 240, elevation: 100, demand: 15 },
      { id: 'J2', type: 'junction', label: 'J-2', x: 520, y: 140, elevation: 98, demand: 25 },
      { id: 'J3', type: 'junction', label: 'J-3', x: 520, y: 340, elevation: 95, demand: 20 },
      { id: 'J4', type: 'junction', label: 'J-4', x: 740, y: 140, elevation: 94, demand: 18 },
      { id: 'J5', type: 'junction', label: 'J-5', x: 740, y: 340, elevation: 92, demand: 22 },
      { id: 'J6', type: 'junction', label: 'J-6', x: 920, y: 240, elevation: 90, demand: 15 }
    ],
    links: [
      { id: 'P1', type: 'pipe', label: 'P-1', from: 'R1', to: 'J1', length: 450, diameter: 300, material: 'DI', roughness: 130, roughnessDW: 0.1, status: 'open' },
      { id: 'P2', type: 'pipe', label: 'P-2', from: 'J1', to: 'J2', length: 400, diameter: 250, material: 'DI', roughness: 130, roughnessDW: 0.1, status: 'open' },
      { id: 'P3', type: 'pipe', label: 'P-3', from: 'J1', to: 'J3', length: 400, diameter: 250, material: 'DI', roughness: 130, roughnessDW: 0.1, status: 'open' },
      { id: 'P4', type: 'pipe', label: 'P-4', from: 'J2', to: 'J3', length: 350, diameter: 150, material: 'HDPE', roughness: 120, roughnessDW: 0.15, status: 'open' },
      { id: 'P5', type: 'pipe', label: 'P-5', from: 'J2', to: 'J4', length: 420, diameter: 200, material: 'DI', roughness: 130, roughnessDW: 0.1, status: 'open' },
      { id: 'P6', type: 'pipe', label: 'P-6', from: 'J3', to: 'J5', length: 420, diameter: 200, material: 'DI', roughness: 130, roughnessDW: 0.1, status: 'open' },
      { id: 'P7', type: 'pipe', label: 'P-7', from: 'J4', to: 'J5', length: 350, diameter: 150, material: 'HDPE', roughness: 120, roughnessDW: 0.15, status: 'open' },
      { id: 'P8', type: 'pipe', label: 'P-8', from: 'J4', to: 'J6', length: 380, diameter: 150, material: 'HDPE', roughness: 130, roughnessDW: 0.1, status: 'open' },
      { id: 'P9', type: 'pipe', label: 'P-9', from: 'J5', to: 'J6', length: 380, diameter: 150, material: 'HDPE', roughness: 130, roughnessDW: 0.1, status: 'open' }
    ]
  },

  pumpedTank: {
    name: 'Pumped Supply + Overhead Tank',
    settings: {
      formula: 'HW',
      gridMeters: 50,
      minPressure: 15,
      maxVelocity: 2.5,
      pattern: window.WaterLitePatterns.residential.slice()
    },
    nodes: [
      { id: 'R1', type: 'reservoir', label: 'Sump-1', x: 120, y: 300, elevation: 50, head: 52 },
      { id: 'J1', type: 'junction', label: 'J-1', x: 260, y: 300, elevation: 52, demand: 0 },
      { id: 'J2', type: 'junction', label: 'J-2', x: 460, y: 300, elevation: 62, demand: 18 },
      { id: 'J3', type: 'junction', label: 'J-3', x: 660, y: 200, elevation: 65, demand: 22 },
      { id: 'J4', type: 'junction', label: 'J-4', x: 660, y: 400, elevation: 60, demand: 20 },
      { id: 'J5', type: 'junction', label: 'J-5', x: 860, y: 300, elevation: 64, demand: 15 },
      { id: 'T1', type: 'tank', label: 'OHT-1', x: 660, y: 80, elevation: 95, initialLevel: 5, minLevel: 1, maxLevel: 8, diameter: 14 }
    ],
    links: [
      { id: 'P1', type: 'pipe', label: 'Suction', from: 'R1', to: 'J1', length: 30, diameter: 300, material: 'DI', roughness: 140, roughnessDW: 0.05, status: 'open' },
      { id: 'U1', type: 'pump', label: 'PMP-1', from: 'J1', to: 'J2', designHead: 55, designFlow: 80, shutoffHead: 72, efficiency: 0.78, status: 'open' },
      { id: 'P2', type: 'pipe', label: 'P-2', from: 'J2', to: 'J3', length: 450, diameter: 250, material: 'DI', roughness: 130, roughnessDW: 0.1, status: 'open' },
      { id: 'P3', type: 'pipe', label: 'P-3', from: 'J2', to: 'J4', length: 450, diameter: 200, material: 'DI', roughness: 130, roughnessDW: 0.1, status: 'open' },
      { id: 'P4', type: 'pipe', label: 'P-4', from: 'J3', to: 'J5', length: 400, diameter: 200, material: 'HDPE', roughness: 130, roughnessDW: 0.1, status: 'open' },
      { id: 'P5', type: 'pipe', label: 'P-5', from: 'J4', to: 'J5', length: 400, diameter: 200, material: 'HDPE', roughness: 130, roughnessDW: 0.1, status: 'open' },
      { id: 'P6', type: 'pipe', label: 'Riser', from: 'J3', to: 'T1', length: 180, diameter: 250, material: 'DI', roughness: 135, roughnessDW: 0.08, status: 'open' }
    ]
  },

  prvFcvZone: {
    name: 'PRV & FCV Control Zones',
    settings: {
      formula: 'HW',
      gridMeters: 50,
      minPressure: 15,
      maxVelocity: 2.5,
      pattern: window.WaterLitePatterns.residential.slice()
    },
    nodes: [
      { id: 'R1', type: 'reservoir', label: 'Hill-Res', x: 120, y: 240, elevation: 150, head: 165 },
      { id: 'J1', type: 'junction', label: 'High-1', x: 320, y: 240, elevation: 115, demand: 15 },
      { id: 'J2', type: 'junction', label: 'Low-In', x: 540, y: 140, elevation: 80, demand: 12 },
      { id: 'J3', type: 'junction', label: 'Low-End', x: 780, y: 140, elevation: 78, demand: 18 },
      { id: 'J4', type: 'junction', label: 'Feed-In', x: 540, y: 340, elevation: 95, demand: 10 },
      { id: 'J5', type: 'junction', label: 'Zone-End', x: 780, y: 340, elevation: 92, demand: 14 },
      { id: 'T1', type: 'tank', label: 'Town-OHT', x: 960, y: 340, elevation: 112, initialLevel: 4, minLevel: 1, maxLevel: 8, diameter: 14 }
    ],
    links: [
      { id: 'P1', type: 'pipe', label: 'Trunk', from: 'R1', to: 'J1', length: 400, diameter: 300, material: 'DI', roughness: 135, roughnessDW: 0.08, status: 'open' },
      { id: 'V1', type: 'valve', label: 'PRV-1', from: 'J1', to: 'J2', valveType: 'PRV', setting: 28, diameter: 200, status: 'open' },
      { id: 'P2', type: 'pipe', label: 'Low-M', from: 'J2', to: 'J3', length: 350, diameter: 200, material: 'DI', roughness: 130, roughnessDW: 0.1, status: 'open' },
      { id: 'V2', type: 'valve', label: 'FCV-1', from: 'J1', to: 'J4', valveType: 'FCV', setting: 30, diameter: 200, status: 'open' },
      { id: 'P3', type: 'pipe', label: 'Br-1', from: 'J4', to: 'J5', length: 350, diameter: 200, material: 'HDPE', roughness: 130, roughnessDW: 0.1, status: 'open' },
      { id: 'P4', type: 'pipe', label: 'Tank-Feed', from: 'J5', to: 'T1', length: 260, diameter: 200, material: 'DI', roughness: 135, roughnessDW: 0.08, status: 'open' }
    ]
  },

  simpleBranch: {
    name: 'Simple Rural Gravity Branch',
    settings: {
      formula: 'HW',
      gridMeters: 50,
      minPressure: 12,
      maxVelocity: 2.0,
      pattern: window.WaterLitePatterns.residential.slice()
    },
    nodes: [
      { id: 'T1', type: 'tank', label: 'OHT-1', x: 160, y: 240, elevation: 115, initialLevel: 5, minLevel: 1, maxLevel: 6, diameter: 10 },
      { id: 'J1', type: 'junction', label: 'J-1', x: 380, y: 240, elevation: 95, demand: 8 },
      { id: 'J2', type: 'junction', label: 'J-2', x: 600, y: 150, elevation: 90, demand: 10 },
      { id: 'J3', type: 'junction', label: 'J-3', x: 600, y: 330, elevation: 92, demand: 9 },
      { id: 'J4', type: 'junction', label: 'J-4', x: 820, y: 150, elevation: 88, demand: 7 }
    ],
    links: [
      { id: 'P1', type: 'pipe', label: 'Main-1', from: 'T1', to: 'J1', length: 300, diameter: 200, material: 'HDPE', roughness: 140, roughnessDW: 0.05, status: 'open' },
      { id: 'P2', type: 'pipe', label: 'Br-1', from: 'J1', to: 'J2', length: 350, diameter: 150, material: 'HDPE', roughness: 140, roughnessDW: 0.05, status: 'open' },
      { id: 'P3', type: 'pipe', label: 'Br-2', from: 'J1', to: 'J3', length: 320, diameter: 150, material: 'HDPE', roughness: 140, roughnessDW: 0.05, status: 'open' },
      { id: 'P4', type: 'pipe', label: 'Br-3', from: 'J2', to: 'J4', length: 280, diameter: 100, material: 'PVC', roughness: 140, roughnessDW: 0.05, status: 'open' }
    ]
  },

  empty: {
    name: 'Empty Canvas',
    settings: {
      formula: 'HW',
      gridMeters: 50,
      minPressure: 15,
      maxVelocity: 2.5,
      pattern: window.WaterLitePatterns.residential.slice()
    },
    nodes: [],
    links: []
  }
};
