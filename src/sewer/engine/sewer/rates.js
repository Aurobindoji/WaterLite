/**
 * Rates and trench rules of the sewer estimate (UPJN SOR 2025-26). GST, cess and contingency come on top.
 * Rates by depth go in slices of 1.5 m below ground; the last slice holds all that is deeper.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.SewerRates = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  const SLICE_M = 1.5;
  const SLICES = ['0-1.5m', '1.5-3.0m', '3.0-4.5m', '4.5-6.0m', '6.0-7.5m', '7.5-9.0m', '9.0-10.5m', '>10.5m'];
  const sliceOf = (depthM) => Math.min(SLICES.length, Math.max(1, Math.ceil(depthM / SLICE_M - 1e-9))) - 1;

  // Supply, Rs per m by inner diameter in mm
  const SUPPLY = {
    RCC: { 150: 600, 200: 650, 250: 725, 300: 1150, 350: 1350, 400: 1600, 450: 1950, 500: 2250, 600: 2700, 700: 3650, 800: 4700, 900: 5950, 1000: 7050, 1100: 8200, 1200: 9500, 1400: 12100, 1600: 17300, 1800: 20950 },
    DWC: { 150: 420, 200: 520, 250: 570, 300: 620, 400: 1150, 500: 1700, 600: 2700, 800: 5450, 1000: 8900 }
  };
  // Carting, lowering, laying, jointing and testing, Rs per m by diameter and slice
  const LAYING = {
    150: [441.84, 470.34, 499.5, 533.52, 581.24, 645.75, 706.94, 773.22],
    200: [569.57, 606.31, 643.9, 687.76, 749.27, 832.43, 911.31, 996.75],
    250: [591.78, 629.95, 669.01, 714.57, 778.49, 864.89, 946.85, 1035.62],
    300: [730.21, 777.31, 825.5, 881.73, 960.59, 1067.2, 1168.34, 1277.87],
    350: [885.4, 942.51, 1000.94, 1069.12, 1164.74, 1294.01, 1416.64, 1549.45],
    400: [966.49, 1028.83, 1092.62, 1167.04, 1271.42, 1412.53, 1546.38, 1691.36],
    450: [1150.94, 1225.18, 1301.14, 1389.76, 1514.06, 1682.1, 1841.5, 2014.14],
    500: [1283.68, 1366.48, 1451.2, 1550.04, 1688.68, 1876.1, 2053.89, 2246.44],
    600: [1476.19, 1571.4, 1668.83, 1782.5, 1941.93, 2157.45, 2361.9, 2583.33],
    700: [1640.39, 1746.2, 1854.46, 1980.77, 2157.93, 2397.43, 2624.62, 2870.68],
    800: [2539.49, 2703.29, 2870.89, 3066.43, 3340.7, 3711.46, 4063.18, 4444.11],
    900: [2915.36, 3103.4, 3295.81, 3520.3, 3835.16, 4260.8, 4664.58, 5101.88],
    1000: [3343.25, 3558.89, 3779.54, 4036.97, 4398.05, 4886.16, 5349.2, 5850.69],
    1100: [3920.19, 4173.04, 4431.77, 4733.63, 5157.01, 5729.36, 6272.3, 6860.33],
    1200: [4515.01, 4806.23, 5104.22, 5451.87, 5939.5, 6598.69, 7224.02, 7901.27],
    1400: [5647.51, 6011.77, 6384.51, 6819.37, 7429.3, 8253.84, 9036.02, 9883.14],
    1600: [6961.18, 7410.18, 7869.61, 8405.62, 9157.43, 10173.76, 11137.89, 12182.07],
    1800: [8644.91, 9202.51, 9773.07, 10438.73, 11372.38, 12634.54, 13831.86, 15128.59]
  };
  // Bedding, Rs per m3 by slice: B granular, Ab plain concrete cradle, Ac concrete cradle with 0.4 % steel
  const BEDDING = {
    B: [2840.88, 2926.11, 3039.74, 3181.79, 3409.06, 3693.14, 4034.05, 4460.18],
    Ab: [7092.44, 7305.21, 7588.91, 7943.53, 8510.93, 9220.17, 9929.42, 10638.66],
    Ac: [12042.22, 12403.49, 12885.18, 13487.29, 14450.67, 15654.89, 17099.96, 18906.29]
  };
  // Circular brick manholes: the class goes by depth; extraPerM for every metre deeper (or less) than unitDepthM
  const MANHOLES = [
    { key: 'swMh1', diaMm: 900, uptoM: 1.65, unitDepthM: 1.65, extraPerM: 8010 },
    { key: 'swMh2', diaMm: 1200, uptoM: 2.3, unitDepthM: 2.3, extraPerM: 10770 },
    { key: 'swMh3', diaMm: 1500, uptoM: 4.95, unitDepthM: 4.95, extraPerM: 35510 },
    { key: 'swMh4', diaMm: 1500, uptoM: 9.0, unitDepthM: 9.0, extraPerM: 67980 },
    { key: 'swMh5', diaMm: 1500, uptoM: Infinity, unitDepthM: 12.0, extraPerM: 89660 }
  ];

  // The rates a project may change. All names begin with sw: the storage of the app is shared with the water app
  const DEFAULTS = {
    swEx1: 307.02,
    swEx2: 387.46,
    swEx3: 487.56,
    swEx4: 570.12,
    swEx5: 747.0,
    swEx6: 980.55,
    swEx7: 1402.59,
    swEx8: 1786.89,
    swMh1: 24140,
    swMh2: 43400,
    swMh3: 186180,
    swMh4: 575540,
    swMh5: 764330,
    swTimber: 418.1, // open timbering, Rs per m2
    swRoadM2: 2575.5, // cutting and making good a CC road, Rs per m2
    swRoadM: 0, // own rate per m of sewer; 0 = by the width of the trench
    swRoadPct: 100, // part of the sewers under a paved road
    swHsc: 5500,
    swPower: 8.3 // Rs per kWh
  };

  return { SLICE_M, SLICES, sliceOf, SUPPLY, LAYING, BEDDING, MANHOLES, DEFAULTS };
});
