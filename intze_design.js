/**
 * WaterLite Intze OHT Structural Design Engine (intze_design.js)
 * 100% Offline, Zero-Dependency UMD Module (Tauri v2 + Browser + Node.js)
 *
 * Working Stress & Limit State RCC Design per Indian Standards:
 *  - IS 3370 (Part 1, 2 & 4) : 2021 — Concrete Structures for Retaining Aqueous Liquids (M30, Fe500D)
 *  - IS 456 : 2000                  — Plain & Reinforced Concrete
 *  - IS 1893 (Part 2) : 2014        — Seismic Criteria for Liquid Retaining Elevated Tanks
 *  - IS 875 (Part 3) : 2015         — Wind Loads on Elevated Intze Structures
 *
 * Outputs:
 *  1. Complete member-by-member structural dimensions, forces, stresses & rebar schedule:
 *     Top Dome, Top Ring Beam (B1), Cylindrical Wall, Conical Dome, Bottom Dome,
 *     Wall-Cone Ring Beam (B2), Circular Ring Girder (B3), Staging Columns & Braces, Annular Raft
 *  2. Live interactive SVG cross-section GA drawing
 *  3. AutoCAD R12 (.dxf) General Arrangement Cross-Section + Plan + Reinforcement Table
 *  4. Live-Formula Microsoft Excel (.xlsx) Bar Bending Schedule (BBS) & BOQ Quantities
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root.WaterLiteDprSuite || require('./dpr_suite.js'));
  } else {
    root.WaterLiteIntze = factory(root.WaterLiteDprSuite);
  }
})(typeof self !== 'undefined' ? self : this, function (DprSuite) {
  'use strict';

  const GAMMA_W = 9.81;   // kN/m^3 water unit weight
  const GAMMA_C = 25.0;   // kN/m^3 RCC unit weight

  // IS 1893 (Part 1 & 2) Seismic Zone Factors Z
  const SEISMIC_Z = { II: 0.10, III: 0.16, IV: 0.24, V: 0.36 };
  // IS 3370:2021 Permissible concrete direct tension (MPa) & rebar stress (MPa)
  const CONCRETE_PROPS = {
    M30: { fck: 30, sigmaCtDirect: 1.5, sigmaCtBend: 2.0, sigmaCc: 10.0, tauC: 0.36 },
    M35: { fck: 35, sigmaCtDirect: 1.6, sigmaCtBend: 2.2, sigmaCc: 11.5, tauC: 0.38 }
  };

  // Standard Circular Ring Girder Moment/Torsion Coefficients (Reynolds / IS 3370)
  const GIRDER_COEFFS = {
    4:  { cNeg: 0.137, cPos: 0.070, cTor: 0.033 },
    6:  { cNeg: 0.089, cPos: 0.045, cTor: 0.021 },
    8:  { cNeg: 0.066, cPos: 0.033, cTor: 0.015 },
    10: { cNeg: 0.054, cPos: 0.027, cTor: 0.012 },
    12: { cNeg: 0.044, cPos: 0.022, cTor: 0.010 }
  };

  function num(v, fb) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fb;
  }

  function ceilTo(v, step) {
    return Math.ceil(v / step) * step;
  }

  function pickBarSpacing(astReqMm2PerM, barDiaMm, minSpacingMm = 90, maxSpacingMm = 200) {
    const aBar = (Math.PI * barDiaMm * barDiaMm) / 4;
    let sp = Math.floor((aBar * 1000) / Math.max(astReqMm2PerM, 1) / 10) * 10;
    sp = Math.max(minSpacingMm, Math.min(maxSpacingMm, sp));
    const astProv = (aBar * 1000) / sp;
    return { dia: barDiaMm, spacing: sp, astProv: Math.round(astProv), text: `Ø${barDiaMm} @ ${sp} c/c` };
  }

  function pickBarCount(astReqMm2, barDiaMm, minBars = 4) {
    const aBar = (Math.PI * barDiaMm * barDiaMm) / 4;
    const n = Math.max(minBars, Math.ceil(astReqMm2 / aBar));
    const evenN = n % 2 === 0 ? n : n + 1;
    return { dia: barDiaMm, count: evenN, astProv: Math.round(evenN * aBar), text: `${evenN}-Ø${barDiaMm}` };
  }

  /**
   * Complete Intze OHT Structural Design (IS 3370 / IS 456 / IS 1893 Pt 2 / IS 875 Pt 3)
   */
  function designIntzeTank(params) {
    const p = params || {};
    const capacityKl = Math.max(50, Math.min(5000, num(p.capacityKl, 500)));
    const stagingM = Math.max(8, Math.min(30, num(p.stagingM, 16)));
    const seismicZone = SEISMIC_Z[p.seismicZone] ? p.seismicZone : 'III';
    const windSpeedMs = Math.max(33, Math.min(55, num(p.windSpeedMs, 47)));
    const sbcKpa = Math.max(60, Math.min(400, num(p.sbcKpa, 120)));
    const gradeKey = CONCRETE_PROPS[p.concreteGrade] ? p.concreteGrade : 'M30';
    const conc = CONCRETE_PROPS[gradeKey];
    const fy = num(p.steelGrade, 500); // Fe500D
    // IS 3370:2021 permissible steel stress in direct tension / liquid face = 130 MPa (0.2mm crack width)
    const sigmaSt = 130;
    const freeboardM = 0.30;

    // 1. Optimal Intze Geometry Proportions (CPHEEO Max SWD: 3/4/5m)
    const swdM = capacityKl <= 100 ? 3.0 : capacityKl <= 1000 ? 4.0 : 5.0;
    // Cylinder + Conical Bottom - Bottom Dome ~ V_req (iteratively size diameter D)
    let D = Math.sqrt((4 * capacityKl) / (Math.PI * (swdM * 0.85)));
    D = Math.max(4.5, ceilTo(D, 0.25));

    const D0 = Number((D * 0.65).toFixed(2));       // Ring girder diameter (~0.65 D balances inward/outward thrusts)
    const hCone = Number(((D - D0) / 2).toFixed(2)); // 45 deg conical dome vertical height
    const hBot = Number((D0 / 5).toFixed(2));        // Bottom spherical dome rise (D0/5)
    const hTop = Number((D / 5).toFixed(2));         // Top spherical dome rise (D/5)

    // Volume of conical frustum minus bottom spherical cap
    const vCone = (Math.PI * hCone / 12) * (D * D + D * D0 + D0 * D0);
    const vBotDome = (Math.PI * hBot / 6) * (3 * (D0 / 2) * (D0 / 2) + hBot * hBot);
    const vBottomNet = Math.max(5, vCone - vBotDome);

    // Solve required cylindrical water depth H_cyl_water so total volume >= capacityKl
    const areaCyl = (Math.PI * D * D) / 4;
    let hCylWater = Math.max(1.5, (capacityKl - vBottomNet) / areaCyl);
    // Keep total side water depth within practical limits
    if (hCylWater > swdM + 0.5) {
      D = ceilTo(Math.sqrt((4 * (capacityKl - vBottomNet)) / (Math.PI * swdM)), 0.25);
      hCylWater = Math.max(1.5, (capacityKl - vBottomNet) / ((Math.PI * D * D) / 4));
    }
    const hCyl = Number((ceilTo(hCylWater + freeboardM, 0.1)).toFixed(2));
    const actualCapKl = Math.round(((Math.PI * D * D) / 4) * (hCyl - freeboardM) + vBottomNet);

    // Column count per diameter (standard Indian PHE practice)
    const numCols = D <= 7.5 ? 6 : D <= 11.5 ? 8 : D <= 15.0 ? 10 : 12;
    const gCoeff = GIRDER_COEFFS[numCols] || GIRDER_COEFFS[8];

    // 2. Top Spherical Dome (IS 3370: min 100mm thick)
    const rTop = ((D / 2) * (D / 2) + hTop * hTop) / (2 * hTop);
    const sinThetaTop = (D / 2) / rTop;
    const cosThetaTop = (rTop - hTop) / rTop;
    const tTopMm = Math.max(100, ceilTo(D * 9, 10));
    const wTopKpa = (tTopMm / 1000) * GAMMA_C + 1.5 + 1.0; // Self + LL 1.5 + finish 1.0 kN/m2
    const t1Top = (wTopKpa * rTop) / (1 + cosThetaTop);    // Meridional thrust kN/m
    const sigmaTopMpa = t1Top / tTopMm;                    // Direct compression MPa
    const astTopMin = 0.003 * tTopMm * 1000;               // 0.3% min IS 3370
    const topDomeBar = pickBarSpacing(astTopMin, 8, 100, 180);
    const topDomeSurfArea = 2 * Math.PI * rTop * hTop;
    const topDomeConcM3 = topDomeSurfArea * (tTopMm / 1000);

    // 3. Top Ring Beam (B1)
    const hThrustB1 = t1Top * cosThetaTop;                 // Horizontal outward thrust kN/m
    const hoopTenB1 = hThrustB1 * (D / 2);                 // kN
    const astB1 = Math.max((hoopTenB1 * 1000) / sigmaSt, 320);
    const b1WidthMm = Math.max(200, tTopMm + 100);
    const b1DepthMm = Math.max(250, ceilTo(hoopTenB1 * 3.5, 50));
    const b1Main = pickBarCount(astB1, 12, 4);
    const b1ConcM3 = Math.PI * D * (b1WidthMm / 1000) * (b1DepthMm / 1000);

    // 4. Cylindrical Tank Wall (IS 3370 Direct Tension Check)
    const maxHoopWallKn = GAMMA_W * hCyl * (D / 2);        // kN/m at base
    // Uncracked concrete direct tension check: T / (1000*t + (m-1)*Ast) <= sigmaCtDirect
    const tWallReqMm = (maxHoopWallKn * 1000) / (conc.sigmaCtDirect * 1000) * 0.85;
    const tWallMm = Math.max(180, ceilTo(Math.max(tWallReqMm, 150 + hCyl * 25), 10));
    const astWallBot = Math.max((maxHoopWallKn * 1000) / sigmaSt, 0.0035 * tWallMm * 1000);
    const astWallMid = Math.max(astWallBot * 0.60, 0.003 * tWallMm * 1000);
    const astWallVert = 0.003 * tWallMm * 1000;
    const wallDia = astWallBot > 1400 ? 16 : 12;
    const wallBotBar = pickBarSpacing(astWallBot / 2, wallDia, 90, 180); // Each face (2 faces!)
    const wallVertBar = pickBarSpacing(astWallVert / 2, 10, 120, 200);
    const sigmaWallDirectMpa = (maxHoopWallKn * 1000) / (1000 * tWallMm + 8 * astWallBot);
    const wallConcM3 = Math.PI * D * hCyl * (tWallMm / 1000);

    // 5. Ring Beam (B2) at Wall-Cone Junction
    const wTopTotalKn = topDomeSurfArea * wTopKpa + b1ConcM3 * GAMMA_C;
    const wWallTotalKn = wallConcM3 * GAMMA_C;
    const vLoadPerM = (wTopTotalKn + wWallTotalKn) / (Math.PI * D); // Vertical load on B2 (kN/m)
    const pWaterB2 = GAMMA_W * hCyl;
    // Outward thrust from 45 deg cone reaction + water pressure
    const hoopTenB2 = (vLoadPerM + pWaterB2 * 0.5) * (D / 2);
    const b2WidthMm = Math.max(300, tWallMm + 150);
    const b2DepthMm = Math.max(350, ceilTo(Math.sqrt(hoopTenB2 * 800), 50));
    const astB2 = Math.max((hoopTenB2 * 1000) / sigmaSt, 0.0035 * b2WidthMm * b2DepthMm);
    const b2Main = pickBarCount(astB2, 16, 6);
    const b2ConcM3 = Math.PI * D * (b2WidthMm / 1000) * (b2DepthMm / 1000);

    // 6. Conical Dome (45 deg)
    const slantCone = Math.hypot((D - D0) / 2, hCone);
    const dAvgCone = (D + D0) / 2;
    const tConeMm = Math.max(200, ceilTo(tWallMm + 40, 10));
    const coneArea = Math.PI * dAvgCone * slantCone;
    const coneConcM3 = coneArea * (tConeMm / 1000);
    const pAvgCone = GAMMA_W * (hCyl + hCone / 2);
    const hoopConeKn = (pAvgCone / Math.SQRT2 + (tConeMm / 1000) * GAMMA_C * 0.5) * (dAvgCone / 2) * Math.SQRT2;
    const astConeHoop = Math.max((hoopConeKn * 1000) / sigmaSt, 0.0035 * tConeMm * 1000);
    const coneHoopBar = pickBarSpacing(astConeHoop / 2, 12, 90, 180); // Both faces
    const coneMeridBar = pickBarSpacing(0.003 * tConeMm * 1000 / 2, 10, 120, 200);

    // 7. Bottom Spherical Dome
    const rBot = ((D0 / 2) * (D0 / 2) + hBot * hBot) / (2 * hBot);
    const cosThetaBot = (rBot - hBot) / rBot;
    const tBotMm = Math.max(180, ceilTo(tTopMm + 80, 10));
    const botDomeArea = 2 * Math.PI * rBot * hBot;
    const botDomeConcM3 = botDomeArea * (tBotMm / 1000);
    const wWaterBotKn = (actualCapKl * GAMMA_W) * (D0 * D0 / (D * D));
    const wBotTotalKn = botDomeConcM3 * GAMMA_C + wWaterBotKn;
    const t1Bot = wBotTotalKn / (Math.PI * D0 * Math.max(0.35, Math.sqrt(1 - cosThetaBot * cosThetaBot)));
    const sigmaBotMpa = t1Bot / tBotMm;
    const botDomeBar = pickBarSpacing(0.0035 * tBotMm * 1000 / 2, 10, 100, 180);

    // 8. Bottom Circular Ring Girder (B3) — Supported on N Columns
    const totalWaterWtKn = actualCapKl * GAMMA_W;
    const containerDeadWtKn = (topDomeConcM3 + b1ConcM3 + wallConcM3 + b2ConcM3 + coneConcM3 + botDomeConcM3) * GAMMA_C;
    const wGirderLoadKn = totalWaterWtKn + containerDeadWtKn;
    const rGirder = D0 / 2;
    const mSupportKnM = gCoeff.cNeg * wGirderLoadKn * rGirder;
    const mSpanKnM = gCoeff.cPos * wGirderLoadKn * rGirder;
    const tMaxKnM = gCoeff.cTor * wGirderLoadKn * rGirder;
    const vMaxKn = wGirderLoadKn / (2 * numCols);

    const b3WidthMm = Math.max(350, ceilTo(D * 38, 50));
    const b3DepthMm = Math.max(600, ceilTo(Math.sqrt((mSupportKnM * 1.5e6) / (0.138 * conc.fck * b3WidthMm)) + 75, 50));
    const dEffB3 = b3DepthMm - 60;
    const mEqB3 = mSupportKnM + tMaxKnM * (1 + b3DepthMm / b3WidthMm) / 1.7;
    const astB3 = Math.max((mEqB3 * 1.5e6) / (0.87 * fy * 0.85 * dEffB3), 0.003 * b3WidthMm * b3DepthMm);
    const b3Main = pickBarCount(astB3, 20, 6);
    const b3ConcM3 = Math.PI * D0 * (b3WidthMm / 1000) * (b3DepthMm / 1000);

    // 9. Staging Columns & Braces — IS 1893 (Part 2) Seismic + IS 875 (Part 3) Wind
    const numPanels = Math.max(3, Math.round(stagingM / 3.8));
    const panelH = Number((stagingM / numPanels).toFixed(2));
    const colDiaMm = Math.max(400, ceilTo(Math.sqrt((wGirderLoadKn / numCols) * 1.45 / (0.4 * conc.fck * 0.785)) * 22, 50));
    const colAreaM2 = (Math.PI * (colDiaMm / 1000) * (colDiaMm / 1000)) / 4;
    const colsConcM3 = numCols * colAreaM2 * stagingM;

    const braceWidthMm = 300;
    const braceDepthMm = Math.max(400, ceilTo(colDiaMm * 0.85, 50));
    const braceChordM = D0 * Math.sin(Math.PI / numCols);
    const bracesConcM3 = (numPanels - 1) * numCols * braceChordM * (braceWidthMm / 1000) * (braceDepthMm / 1000);

    const totalFullWtKn = wGirderLoadKn + (b3ConcM3 + colsConcM3 + bracesConcM3) * GAMMA_C;
    const cgHeightM = stagingM + hCone * 0.6 + hCyl * 0.45;

    // IS 1893 (Part 2) Impulsive Seismic Base Shear (I = 1.5 Important Structure, R = 4.0 SMRF Staging)
    const Z = SEISMIC_Z[seismicZone];
    const I_imp = 1.5;
    const R_resp = 4.0;
    const saByG = 2.0; // Conservative spectral acceleration for medium soil T ~ 0.6-1.0s
    const ah = (Z / 2) * (I_imp / R_resp) * saByG;
    const seismicShearKn = ah * (totalFullWtKn - 0.35 * (colsConcM3 + bracesConcM3) * GAMMA_C);
    const seismicMomentKnM = seismicShearKn * cgHeightM;

    // IS 875 (Part 3) Wind Force (k1=1.0, k2=1.05, k3=1.0, Cf=0.7 cylinder)
    const vz = windSpeedMs * 1.05;
    const pzKpa = (0.6 * vz * vz) / 1000;
    const projAreaTank = D * (hCyl + hTop * 0.65 + hCone * 0.8);
    const projAreaCols = numCols * 0.65 * (colDiaMm / 1000) * stagingM;
    const windShearKn = pzKpa * (0.7 * projAreaTank + 0.8 * projAreaCols);
    const windMomentKnM = windShearKn * (stagingM + hCyl * 0.5);

    const governingLatShearKn = Math.max(seismicShearKn, windShearKn);
    const governingLatMomKnM = Math.max(seismicMomentKnM, windMomentKnM);
    const governingCase = seismicShearKn >= windShearKn ? `Seismic Zone ${seismicZone} (IS 1893 Pt 2)` : `Wind ${windSpeedMs} m/s (IS 875 Pt 3)`;

    // Column design axial load + lateral bending
    const puColKn = (totalFullWtKn / numCols) + (2 * governingLatMomKnM) / (numCols * rGirder);
    const muColKnM = (governingLatShearKn / numCols) * (panelH / 2);
    const astColReq = Math.max(0.012 * colAreaM2 * 1e6, (muColKnM * 1.5e6) / (0.87 * fy * 0.7 * colDiaMm));
    const colMain = pickBarCount(astColReq, 20, 8);

    const muBraceKnM = muColKnM * 1.15;
    const astBrace = Math.max((muBraceKnM * 1.5e6) / (0.87 * fy * 0.85 * (braceDepthMm - 45)), 0.003 * braceWidthMm * braceDepthMm);
    const braceMain = pickBarCount(astBrace, 16, 4);

    // 10. Annular Raft Foundation (IS 456)
    const raftTotalLoadKn = totalFullWtKn * 1.10; // incl. 10% raft + soil self-weight
    const reqRaftAreaM2 = raftTotalLoadKn / sbcKpa;
    const raftWidthM = Number(Math.max(1.6, ceilTo(reqRaftAreaM2 / (Math.PI * D0), 0.2)).toFixed(2));
    const raftOuterDiaM = Number((D0 + raftWidthM).toFixed(2));
    const raftInnerDiaM = Number(Math.max(1.0, D0 - raftWidthM).toFixed(2));
    const actualRaftAreaM2 = (Math.PI / 4) * (raftOuterDiaM * raftOuterDiaM - raftInnerDiaM * raftInnerDiaM);
    const zRaft = (Math.PI / 32) * (Math.pow(raftOuterDiaM, 4) - Math.pow(raftInnerDiaM, 4)) / (raftOuterDiaM / 2);
    const qMaxKpa = raftTotalLoadKn / actualRaftAreaM2 + governingLatMomKnM / Math.max(zRaft, 1);
    const qMinKpa = raftTotalLoadKn / actualRaftAreaM2 - governingLatMomKnM / Math.max(zRaft, 1);
    const sbcPermSeismic = sbcKpa * 1.25;
    const sbcSafe = qMaxKpa <= sbcPermSeismic && qMinKpa >= 0;

    const raftCantM = (raftWidthM - b3WidthMm / 1000) / 2;
    const muRaftKnM = (qMaxKpa * raftCantM * raftCantM) / 2 * 1.5;
    const tRaftMm = Math.max(350, ceilTo(Math.sqrt((muRaftKnM * 1e6) / (0.138 * conc.fck * 1000)) + 90, 50));
    const astRaft = Math.max((muRaftKnM * 1e6) / (0.87 * fy * 0.88 * (tRaftMm - 70)), 0.0018 * tRaftMm * 1000);
    const raftBar = pickBarSpacing(astRaft, 16, 100, 180);
    const raftConcM3 = actualRaftAreaM2 * (tRaftMm / 1000) + Math.PI * D0 * 0.5 * 0.65; // slab + foundation ring beam
    const stairConcM3 = Number((stagingM * 0.42).toFixed(1));

    // 11. Component-Wise Concrete (m3) & Steel BBS Quantities (kg)
    const components = [
      { code: 'INT-01', name: 'Top Spherical Dome', dims: `t=${tTopMm}mm, rise=${hTop}m`, rebar: `${topDomeBar.text} both ways`, concM3: topDomeConcM3, steelKgPerM3: 85 },
      { code: 'INT-02', name: 'Top Ring Beam (B1)', dims: `${b1WidthMm}×${b1DepthMm} mm`, rebar: `${b1Main.text} + Ø8@150`, concM3: b1ConcM3, steelKgPerM3: 115 },
      { code: 'INT-03', name: 'Cylindrical Tank Wall', dims: `Ø${D}m × H=${hCyl}m, t=${tWallMm}mm`, rebar: `Hoop: ${wallBotBar.text} (EF) | Vert: ${wallVertBar.text}`, concM3: wallConcM3, steelKgPerM3: 125 },
      { code: 'INT-04', name: 'Wall-Cone Ring Beam (B2)', dims: `${b2WidthMm}×${b2DepthMm} mm`, rebar: `${b2Main.text} + Ø8@150`, concM3: b2ConcM3, steelKgPerM3: 130 },
      { code: 'INT-05', name: 'Conical Dome (45°)', dims: `t=${tConeMm}mm, h=${hCone}m`, rebar: `Hoop: ${coneHoopBar.text} (EF) | Merid: ${coneMeridBar.text}`, concM3: coneConcM3, steelKgPerM3: 120 },
      { code: 'INT-06', name: 'Bottom Spherical Dome', dims: `Ø${D0}m, t=${tBotMm}mm, rise=${hBot}m`, rebar: `${botDomeBar.text} both ways (EF)`, concM3: botDomeConcM3, steelKgPerM3: 95 },
      { code: 'INT-07', name: 'Bottom Circular Ring Girder (B3)', dims: `${b3WidthMm}×${b3DepthMm} mm`, rebar: `${b3Main.text} (T&B) + Ø10@120 4L`, concM3: b3ConcM3, steelKgPerM3: 155 },
      { code: 'INT-08', name: `Staging Columns (${numCols} Nos.)`, dims: `Ø${colDiaMm}mm × ${stagingM}m`, rebar: `${colMain.text} + Ø8@150 helical`, concM3: colsConcM3, steelKgPerM3: 145 },
      { code: 'INT-09', name: `Horizontal Braces (${numPanels - 1} Levels)`, dims: `${braceWidthMm}×${braceDepthMm} mm`, rebar: `${braceMain.text} (T&B) + Ø8@150`, concM3: bracesConcM3, steelKgPerM3: 135 },
      { code: 'INT-10', name: 'Annular Raft Foundation & Ring Beam', dims: `OD ${raftOuterDiaM}m / ID ${raftInnerDiaM}m, t=${tRaftMm}mm`, rebar: `${raftBar.text} radial & circ. (EF)`, concM3: raftConcM3, steelKgPerM3: 105 },
      { code: 'INT-11', name: 'RCC Dog-Legged / Spiral Staircase', dims: `Height ${stagingM}m, 1.0m wide`, rebar: 'Ø12@130 main + Ø8@180 dist', concM3: stairConcM3, steelKgPerM3: 100 }
    ].map((c) => {
      const m3 = Number(c.concM3.toFixed(2));
      const kg = Math.round(m3 * c.steelKgPerM3);
      return Object.assign(c, { concM3: m3, steelKg: kg });
    });

    const totalConcM3 = Number(components.reduce((s, c) => s + c.concM3, 0).toFixed(2));
    const totalSteelKg = components.reduce((s, c) => s + c.steelKg, 0);
    const totalSteelMT = Number((totalSteelKg / 1000).toFixed(2));
    const avgSteelRatio = Number((totalSteelKg / Math.max(1, totalConcM3)).toFixed(1));

    return {
      ok: true,
      inputs: { capacityKl, stagingM, seismicZone, windSpeedMs, sbcKpa, concreteGrade: gradeKey, steelGrade: fy },
      geometry: {
        D, D0, stagingM, hCyl, hCylWater: Number(hCylWater.toFixed(2)), freeboardM,
        hTop, hCone, hBot, swdM, actualCapKl,
        totalHeightM: Number((stagingM + hCone + hCyl + hTop).toFixed(2)),
        numCols, numPanels, panelH, colDiaMm,
        raftOuterDiaM, raftInnerDiaM, raftWidthM, tRaftMm
      },
      checks: {
        wallStressMpa: Number(sigmaWallDirectMpa.toFixed(2)),
        wallStressLimitMpa: conc.sigmaCtDirect,
        wallCrackSafe: sigmaWallDirectMpa <= conc.sigmaCtDirect,
        topDomeStressMpa: Number(sigmaTopMpa.toFixed(2)),
        botDomeStressMpa: Number(sigmaBotMpa.toFixed(2)),
        seismicShearKn: Number(seismicShearKn.toFixed(1)),
        windShearKn: Number(windShearKn.toFixed(1)),
        governingCase,
        mSupportKnM: Number(mSupportKnM.toFixed(1)),
        tMaxKnM: Number(tMaxKnM.toFixed(1)),
        puColKn: Number(puColKn.toFixed(1)),
        qMaxKpa: Number(qMaxKpa.toFixed(1)),
        qMinKpa: Number(qMinKpa.toFixed(1)),
        sbcPermSeismic: Number(sbcPermSeismic.toFixed(1)),
        sbcSafe
      },
      components,
      totals: {
        totalConcM3,
        totalSteelKg,
        totalSteelMT,
        avgSteelRatio
      }
    };
  }

  /**
   * Live Interactive SVG Cross-Section Drawing of the Designed Intze Tank
   */
  function buildIntzeSVG(des) {
    if (!des || !des.ok) return '';
    const g = des.geometry;
    const W = 540, H = 290;
    const totalH = g.totalHeightM + 2.2;
    const totalW = Math.max(g.D, g.raftOuterDiaM) + 6;
    const scale = Math.min((H - 44) / totalH, (W * 0.56) / totalW);
    const cx = W * 0.36;
    const groundY = H - 30;
    const sy = (elevM) => groundY - elevM * scale;

    const yRaftBot = groundY + 10;
    const yRaftTop = groundY + 2;
    const yLsl = sy(g.stagingM);
    const yWallBot = sy(g.stagingM + g.hCone);
    const yWallTop = sy(g.stagingM + g.hCone + g.hCyl);
    const yDomeApex = sy(g.stagingM + g.hCone + g.hCyl + g.hTop);
    const yBotDomeApex = sy(g.stagingM + g.hBot);

    const halfD = (g.D / 2) * scale;
    const halfD0 = (g.D0 / 2) * scale;
    const halfRaftO = (g.raftOuterDiaM / 2) * scale;
    const halfRaftI = (g.raftInnerDiaM / 2) * scale;
    const waterTopY = sy(g.stagingM + g.hCone + g.hCylWater);

    // Bracing horizontal lines
    let bracesSvg = '';
    for (let p = 1; p < g.numPanels; p++) {
      const by = sy(p * g.panelH);
      bracesSvg += `<line x1="${(cx - halfD0).toFixed(1)}" y1="${by.toFixed(1)}" x2="${(cx + halfD0).toFixed(1)}" y2="${by.toFixed(1)}" stroke="#475569" stroke-width="3"/>`;
    }

    // Staging columns (outer left, inner-left, inner-right, outer right)
    const colOffsets = [-1, -0.45, 0.45, 1];
    const colsSvg = colOffsets.map((f) => {
      const x = cx + f * halfD0;
      return `<line x1="${x.toFixed(1)}" y1="${yLsl.toFixed(1)}" x2="${x.toFixed(1)}" y2="${yRaftTop.toFixed(1)}" stroke="#334155" stroke-width="${Math.abs(f) === 1 ? 4.2 : 3.2}"/>`;
    }).join('');

    const rightX = W * 0.69;
    return `
      <svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" style="background:#ffffff;border:1px solid #cbd5e1;border-radius:8px">
        <!-- Ground Line -->
        <line x1="20" y1="${groundY}" x2="${(W * 0.64).toFixed(1)}" y2="${groundY}" stroke="#16a34a" stroke-width="1.5" stroke-dasharray="5,3"/>
        <text x="24" y="${groundY - 4}" font-size="9" fill="#15803d" font-weight="600">GL</text>

        <!-- Annular Raft Foundation -->
        <rect x="${(cx - halfRaftO).toFixed(1)}" y="${yRaftTop}" width="${(halfRaftO - halfRaftI).toFixed(1)}" height="${(yRaftBot - yRaftTop).toFixed(1)}" fill="#94a3b8" stroke="#1e293b" stroke-width="1.2"/>
        <rect x="${(cx + halfRaftI).toFixed(1)}" y="${yRaftTop}" width="${(halfRaftO - halfRaftI).toFixed(1)}" height="${(yRaftBot - yRaftTop).toFixed(1)}" fill="#94a3b8" stroke="#1e293b" stroke-width="1.2"/>

        <!-- Staging Columns & Braces -->
        ${bracesSvg}
        ${colsSvg}

        <!-- Water Fill Inside Container -->
        <path d="M ${(cx - halfD).toFixed(1)},${waterTopY.toFixed(1)} L ${(cx + halfD).toFixed(1)},${waterTopY.toFixed(1)} L ${(cx + halfD).toFixed(1)},${yWallBot.toFixed(1)} L ${(cx + halfD0).toFixed(1)},${yLsl.toFixed(1)} Q ${cx.toFixed(1)},${(yBotDomeApex - (yLsl - yBotDomeApex)).toFixed(1)} ${(cx - halfD0).toFixed(1)},${yLsl.toFixed(1)} L ${(cx - halfD).toFixed(1)},${yWallBot.toFixed(1)} Z" fill="#bae6fd" opacity="0.72"/>

        <!-- Intze Container Shell (Top Dome + Cylinder + Conical Dome + Bottom Dome) -->
        <path d="M ${(cx - halfD).toFixed(1)},${yWallTop.toFixed(1)} Q ${cx.toFixed(1)},${(yDomeApex - (yWallTop - yDomeApex)).toFixed(1)} ${(cx + halfD).toFixed(1)},${yWallTop.toFixed(1)}" fill="none" stroke="#0f172a" stroke-width="2.4"/>
        <line x1="${(cx - halfD).toFixed(1)}" y1="${yWallTop.toFixed(1)}" x2="${(cx - halfD).toFixed(1)}" y2="${yWallBot.toFixed(1)}" stroke="#0f172a" stroke-width="2.6"/>
        <line x1="${(cx + halfD).toFixed(1)}" y1="${yWallTop.toFixed(1)}" x2="${(cx + halfD).toFixed(1)}" y2="${yWallBot.toFixed(1)}" stroke="#0f172a" stroke-width="2.6"/>
        <line x1="${(cx - halfD).toFixed(1)}" y1="${yWallBot.toFixed(1)}" x2="${(cx - halfD0).toFixed(1)}" y2="${yLsl.toFixed(1)}" stroke="#0f172a" stroke-width="2.6"/>
        <line x1="${(cx + halfD).toFixed(1)}" y1="${yWallBot.toFixed(1)}" x2="${(cx + halfD0).toFixed(1)}" y2="${yLsl.toFixed(1)}" stroke="#0f172a" stroke-width="2.6"/>
        <path d="M ${(cx - halfD0).toFixed(1)},${yLsl.toFixed(1)} Q ${cx.toFixed(1)},${(yBotDomeApex - (yLsl - yBotDomeApex)).toFixed(1)} ${(cx + halfD0).toFixed(1)},${yLsl.toFixed(1)}" fill="none" stroke="#0f172a" stroke-width="2.4"/>
        <!-- Ring Girder B3 -->
        <rect x="${(cx - halfD0 - 3).toFixed(1)}" y="${(yLsl - 2).toFixed(1)}" width="${(halfD0 * 2 + 6).toFixed(1)}" height="5" fill="#1e3a8a"/>

        <!-- Dimension Callouts -->
        <text x="${cx.toFixed(1)}" y="${(yDomeApex - 6).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#0369a1">Ø${g.D} m (Intze ${g.actualCapKl} KL)</text>
        <text x="${(cx + halfD + 8).toFixed(1)}" y="${((yWallTop + yWallBot) / 2 + 3).toFixed(1)}" font-size="9" fill="#0f172a">H=${g.hCyl}m</text>
        <text x="${(cx + halfD0 + 8).toFixed(1)}" y="${((yLsl + groundY) / 2).toFixed(1)}" font-size="9.5" font-weight="600" fill="#334155">Staging ${g.stagingM}m</text>
        <text x="${cx.toFixed(1)}" y="${H - 5}" text-anchor="middle" font-size="9" fill="#475569">Annular Raft OD ${g.raftOuterDiaM}m / ID ${g.raftInnerDiaM}m (${g.numCols} Cols Ø${g.colDiaMm}mm)</text>

        <!-- Right Spec Legend Box -->
        <rect x="${rightX.toFixed(1)}" y="14" width="156" height="256" rx="6" fill="#f8fafc" stroke="#cbd5e1"/>
        <text x="${(rightX + 10).toFixed(1)}" y="34" font-size="10.5" font-weight="700" fill="#0f172a">IS 3370 / 456 / 1893</text>
        <text x="${(rightX + 10).toFixed(1)}" y="54" font-size="9.5" fill="#334155">Capacity: ${g.actualCapKl} KL</text>
        <text x="${(rightX + 10).toFixed(1)}" y="71" font-size="9.5" fill="#334155">Concrete: ${des.inputs.concreteGrade} / Fe${des.inputs.steelGrade}</text>
        <text x="${(rightX + 10).toFixed(1)}" y="88" font-size="9.5" fill="#334155">Total H: ${g.totalHeightM} m</text>
        <text x="${(rightX + 10).toFixed(1)}" y="105" font-size="9.5" fill="#334155">Ring Girder: Ø${g.D0} m</text>
        <text x="${(rightX + 10).toFixed(1)}" y="122" font-size="9.5" fill="#334155">Columns: ${g.numCols} × Ø${g.colDiaMm}mm</text>
        <text x="${(rightX + 10).toFixed(1)}" y="139" font-size="9.5" fill="#334155">Braces: ${g.numPanels - 1} levels @ ${g.panelH}m</text>
        <line x1="${(rightX + 8).toFixed(1)}" y1="150" x2="${(rightX + 148).toFixed(1)}" y2="150" stroke="#e2e8f0"/>
        <text x="${(rightX + 10).toFixed(1)}" y="168" font-size="9.5" font-weight="700" fill="#0369a1">Total RCC: ${des.totals.totalConcM3} m³</text>
        <text x="${(rightX + 10).toFixed(1)}" y="186" font-size="9.5" font-weight="700" fill="#0369a1">Total Steel: ${des.totals.totalSteelMT} MT</text>
        <text x="${(rightX + 10).toFixed(1)}" y="204" font-size="9" fill="#475569">(${des.totals.avgSteelRatio} kg/m³)</text>
        <line x1="${(rightX + 8).toFixed(1)}" y1="215" x2="${(rightX + 148).toFixed(1)}" y2="215" stroke="#e2e8f0"/>
        <text x="${(rightX + 10).toFixed(1)}" y="233" font-size="9" font-weight="600" fill="${des.checks.wallCrackSafe ? '#15803d' : '#b91c1c'}">Wall Crack: ${des.checks.wallStressMpa}/${des.checks.wallStressLimitMpa} MPa</text>
        <text x="${(rightX + 10).toFixed(1)}" y="250" font-size="9" font-weight="600" fill="${des.checks.sbcSafe ? '#15803d' : '#b91c1c'}">Soil qMax: ${des.checks.qMaxKpa}/${des.checks.sbcPermSeismic} kPa</text>
      </svg>`;
  }

  /**
   * AutoCAD R12 (.dxf) General Arrangement Drawing for the Intze OHT (Elevation + Column Plan + BBS Table)
   */
  function exportIntzeGADxf(des) {
    if (!des || !des.ok) return '';
    const g = des.geometry;
    const out = [];
    const add = (...vals) => { for (let i = 0; i < vals.length; i++) out.push(String(vals[i])); };
    const line = (layer, col, x1, y1, x2, y2) => {
      add(0, 'LINE', 8, layer, 62, col, 10, x1.toFixed(3), 20, y1.toFixed(3), 30, '0.0', 11, x2.toFixed(3), 21, y2.toFixed(3), 31, '0.0');
    };
    const circle = (layer, col, cx, cy, r) => {
      add(0, 'CIRCLE', 8, layer, 62, col, 10, cx.toFixed(3), 20, cy.toFixed(3), 30, '0.0', 40, r.toFixed(3));
    };
    const text = (layer, col, x, y, h, str) => {
      add(0, 'TEXT', 8, layer, 62, col, 10, x.toFixed(3), 20, y.toFixed(3), 30, '0.0', 40, h.toFixed(3), 1, String(str));
    };

    add(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 0, 'ENDSEC');
    add(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, 5);
    [['INTZE_SHELL', 5], ['INTZE_STAGING', 7], ['INTZE_RAFT', 8], ['INTZE_DIM', 3], ['INTZE_TEXT', 2]]
      .forEach(([nm, col]) => add(0, 'LAYER', 2, nm, 70, 0, 62, col, 6, 'CONTINUOUS'));
    add(0, 'ENDTAB', 0, 'ENDSEC');
    add(0, 'SECTION', 2, 'ENTITIES');

    // 1. Sectional Elevation centered at X = 0, GL = 0
    const rD = g.D / 2;
    const rD0 = g.D0 / 2;
    const rRO = g.raftOuterDiaM / 2;
    const rRI = g.raftInnerDiaM / 2;
    const yLsl = g.stagingM;
    const yWallBot = yLsl + g.hCone;
    const yWallTop = yWallBot + g.hCyl;

    // Ground & Annular Raft
    line('INTZE_DIM', 3, -rRO - 3, 0, rRO + 3, 0);
    line('INTZE_RAFT', 8, -rRO, -1.5, -rRI, -1.5);
    line('INTZE_RAFT', 8, -rRO, -1.5 - g.tRaftMm / 1000, -rRI, -1.5 - g.tRaftMm / 1000);
    line('INTZE_RAFT', 8, rRI, -1.5, rRO, -1.5);
    line('INTZE_RAFT', 8, rRI, -1.5 - g.tRaftMm / 1000, rRO, -1.5 - g.tRaftMm / 1000);

    // Columns & Braces
    [-rD0, -rD0 * 0.45, rD0 * 0.45, rD0].forEach((cx) => line('INTZE_STAGING', 7, cx, -1.5, cx, yLsl));
    for (let p = 1; p < g.numPanels; p++) {
      const by = p * g.panelH;
      line('INTZE_STAGING', 7, -rD0, by, rD0, by);
    }

    // Intze Shell (Conical Dome, Cylinder, Top & Bottom Dome approximations)
    line('INTZE_SHELL', 5, -rD0, yLsl, -rD, yWallBot);
    line('INTZE_SHELL', 5, rD0, yLsl, rD, yWallBot);
    line('INTZE_SHELL', 5, -rD, yWallBot, -rD, yWallTop);
    line('INTZE_SHELL', 5, rD, yWallBot, rD, yWallTop);
    // Top dome 8-segment arc
    const segs = 12;
    for (let i = 0; i < segs; i++) {
      const t0 = -1 + (2 * i) / segs, t1 = -1 + (2 * (i + 1)) / segs;
      line('INTZE_SHELL', 5, t0 * rD, yWallTop + g.hTop * (1 - t0 * t0), t1 * rD, yWallTop + g.hTop * (1 - t1 * t1));
      line('INTZE_SHELL', 5, t0 * rD0, yLsl + g.hBot * (1 - t0 * t0), t1 * rD0, yLsl + g.hBot * (1 - t1 * t1));
    }

    text('INTZE_TEXT', 2, -rD, yWallTop + g.hTop + 1.4, 0.75, `INTZE OHT ${g.actualCapKl} KL @ ${g.stagingM}m STAGING (${des.inputs.concreteGrade}/Fe${des.inputs.steelGrade})`);
    text('INTZE_DIM', 3, rD + 1.0, (yWallBot + yWallTop) / 2, 0.55, `D=${g.D}m, H=${g.hCyl}m`);
    text('INTZE_DIM', 3, rD0 + 1.0, yLsl / 2, 0.55, `STAGING=${g.stagingM}m (${g.numCols} COLS Ø${g.colDiaMm}mm)`);

    // 2. Column & Annular Raft Plan to the right of elevation
    const planCx = rRO * 2.6 + 6;
    const planCy = yLsl * 0.55;
    circle('INTZE_RAFT', 8, planCx, planCy, rRO);
    circle('INTZE_RAFT', 8, planCx, planCy, rRI);
    circle('INTZE_SHELL', 5, planCx, planCy, rD);
    circle('INTZE_STAGING', 7, planCx, planCy, rD0);
    for (let k = 0; k < g.numCols; k++) {
      const ang = (2 * Math.PI * k) / g.numCols;
      circle('INTZE_STAGING', 1, planCx + rD0 * Math.cos(ang), planCy + rD0 * Math.sin(ang), (g.colDiaMm / 1000) / 2);
    }
    text('INTZE_TEXT', 2, planCx - rD * 0.8, planCy + rRO + 1.2, 0.65, `COLUMN & ANNULAR RAFT PLAN (${g.numCols} COLS)`);

    // 3. Member Reinforcement Schedule Table
    const tabX = planCx + rRO + 4;
    let tabY = yWallTop + g.hTop;
    text('INTZE_TEXT', 2, tabX, tabY, 0.65, 'STRUCTURAL REINFORCEMENT SCHEDULE (IS 3370 / IS 456)');
    tabY -= 1.2;
    des.components.forEach((c) => {
      text('INTZE_TEXT', 7, tabX, tabY, 0.42, `${c.code} | ${c.name} | ${c.dims} | ${c.rebar} | ${c.concM3} m3 | ${c.steelKg} kg`);
      tabY -= 0.95;
    });
    text('INTZE_DIM', 3, tabX, tabY - 0.5, 0.55, `TOTAL RCC: ${des.totals.totalConcM3} m3 | TOTAL STEEL: ${des.totals.totalSteelMT} MT (${des.totals.avgSteelRatio} kg/m3)`);

    add(0, 'ENDSEC', 0, 'EOF');
    return out.join('\n') + '\n';
  }

  /**
   * Live-Formula Excel (.xlsx) Bar Bending Schedule & Structural Quantities Workbook
   */
  function buildIntzeBbsXlsxBytes(des) {
    if (!des || !des.ok) return new Uint8Array(0);
    const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const colL = (i) => String.fromCharCode(65 + i);

    const buildSheet = (rows, widths) => {
      const cols = `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`;
      const body = rows.map((row, ri) => {
        const rn = ri + 1;
        const cells = row.map((c, ci) => {
          if (c === null || c === undefined) return '';
          const ref = `${colL(ci)}${rn}`;
          const st = c.s ? ` s="${c.s}"` : '';
          if (typeof c === 'object' && c.f) return `<c r="${ref}"${st}><f>${esc(c.f)}</f><v>${Number(c.v || 0)}</v></c>`;
          const v = typeof c === 'object' ? c.v : c;
          if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${st}><v>${v}</v></c>`;
          return `<c r="${ref}" t="inlineStr"${st}><is><t>${esc(v)}</t></is></c>`;
        }).join('');
        return `<row r="${rn}">${cells}</row>`;
      }).join('');
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols}<sheetData>${body}</sheetData></worksheet>`;
    };

    const bbsRows = [
      [{ v: `INTZE OHT ${des.geometry.actualCapKl} KL @ ${des.geometry.stagingM}m STAGING — RCC & BBS QUANTITIES (IS 3370 / IS 456)`, s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }],
      [{ v: 'Code', s: 2 }, { v: 'Structural Component', s: 2 }, { v: 'Dimensions', s: 2 }, { v: 'Reinforcement Details', s: 2 }, { v: 'Concrete (m3)', s: 2 }, { v: 'Steel Ratio (kg/m3)', s: 2 }, { v: 'Steel Qty (kg)', s: 2 }]
    ];
    des.components.forEach((c, idx) => {
      const r = idx + 3;
      bbsRows.push([c.code, c.name, c.dims, c.rebar, { v: c.concM3, s: 6 }, { v: c.steelKgPerM3, s: 4 }, { f: `ROUND(E${r}*F${r},0)`, v: c.steelKg, s: 4 }]);
    });
    const lastR = bbsRows.length;
    bbsRows.push(['', { v: 'TOTAL RCC CONCRETE & REINFORCEMENT STEEL', s: 3 }, '', '', { f: `SUM(E3:E${lastR})`, v: des.totals.totalConcM3, s: 6 }, { f: `G${lastR + 1}/E${lastR + 1}`, v: des.totals.avgSteelRatio, s: 6 }, { f: `SUM(G3:G${lastR})`, v: des.totals.totalSteelKg, s: 5 }]);
    bbsRows.push(['', { v: 'TOTAL STEEL IN METRIC TONNES (MT)', s: 2 }, '', '', '', '', { f: `G${lastR + 1}/1000`, v: des.totals.totalSteelMT, s: 6 }]);

    const ch = des.checks;
    const chkRows = [
      [{ v: 'INTZE OHT DESIGN SUMMARY & SAFETY CHECKS', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }],
      [{ v: 'Design Parameter / Check', s: 2 }, { v: 'Computed Value', s: 2 }, { v: 'IS Code Limit / Status', s: 2 }],
      ['Tank Capacity / Staging', `${des.geometry.actualCapKl} KL / ${des.geometry.stagingM} m`, 'CPHEEO Table 2.7'],
      ['Concrete / Steel Grade', `${des.inputs.concreteGrade} / Fe${des.inputs.steelGrade}`, 'IS 3370:2021'],
      ['Cylinder Dia / Water Depth', `Ø${des.geometry.D} m / ${des.geometry.hCylWater} m (+0.3m FB)`, 'Intze Proportions'],
      ['Wall Direct Tensile Stress', `${ch.wallStressMpa} MPa`, `<= ${ch.wallStressLimitMpa} MPa (${ch.wallCrackSafe ? 'SAFE' : 'CHECK'})`],
      ['Governing Lateral Load', ch.governingCase, `Seismic ${ch.seismicShearKn} kN vs Wind ${ch.windShearKn} kN`],
      ['Ring Girder Support Moment / Torsion', `${ch.mSupportKnM} kNm / ${ch.tMaxKnM} kNm`, `${des.geometry.numCols} Columns Ø${des.geometry.colDiaMm}mm`],
      ['Annular Raft Max Soil Pressure', `${ch.qMaxKpa} kPa (min ${ch.qMinKpa} kPa)`, `<= ${ch.sbcPermSeismic} kPa (${ch.sbcSafe ? 'SAFE' : 'INCREASE RAFT'})`]
    ];

    // Reuse minimal valid OOXML ZIP builder via tiny inline CRC32 + store ZIP
    const crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); crcTable[i] = c >>> 0; }
    const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const enc = (s) => (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s) : Uint8Array.from(Buffer.from(s, 'utf8')));

    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0"/><numFmt numFmtId="165" formatCode="#,##0.00"/></numFmts><fonts count="3"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font></fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE0F2FE"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`;
    const entries = [
      { name: '[Content_Types].xml', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>` },
      { name: '_rels/.rels', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
      { name: 'xl/workbook.xml', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Intze_BBS_BOQ" sheetId="1" r:id="rId1"/><sheet name="Design_Checks" sheetId="2" r:id="rId2"/></sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>` },
      { name: 'xl/_rels/workbook.xml.rels', content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      { name: 'xl/styles.xml', content: stylesXml },
      { name: 'xl/worksheets/sheet1.xml', content: buildSheet(bbsRows, [10, 34, 28, 38, 15, 16, 16]) },
      { name: 'xl/worksheets/sheet2.xml', content: buildSheet(chkRows, [36, 30, 34]) }
    ];

    const locals = [], centrals = [];
    let offset = 0;
    for (let i = 0; i < entries.length; i++) {
      const nb = enc(entries[i].name), db = enc(entries[i].content), cr = crc32(db);
      const lh = new Uint8Array(30 + nb.length), ldv = new DataView(lh.buffer);
      ldv.setUint32(0, 0x04034b50, true); ldv.setUint16(4, 20, true); ldv.setUint16(6, 0x0800, true); ldv.setUint16(12, 0x5421, true);
      ldv.setUint32(14, cr, true); ldv.setUint32(18, db.length, true); ldv.setUint32(22, db.length, true); ldv.setUint16(26, nb.length, true);
      lh.set(nb, 30);
      const ch = new Uint8Array(46 + nb.length), cdv = new DataView(ch.buffer);
      cdv.setUint32(0, 0x02014b50, true); cdv.setUint16(4, 20, true); cdv.setUint16(6, 20, true); cdv.setUint16(8, 0x0800, true); cdv.setUint16(12, 0x5421, true);
      cdv.setUint32(16, cr, true); cdv.setUint32(20, db.length, true); cdv.setUint32(24, db.length, true); cdv.setUint16(28, nb.length, true); cdv.setUint32(42, offset, true);
      ch.set(nb, 46);
      locals.push(lh, db); centrals.push(ch); offset += lh.length + db.length;
    }
    const cSize = centrals.reduce((s, a) => s + a.length, 0);
    const eocd = new Uint8Array(22), edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true); edv.setUint16(8, entries.length, true); edv.setUint16(10, entries.length, true);
    edv.setUint32(12, cSize, true); edv.setUint32(16, offset, true);
    const out = new Uint8Array(offset + cSize + 22);
    let pos = 0;
    locals.forEach((a) => { out.set(a, pos); pos += a.length; });
    centrals.forEach((a) => { out.set(a, pos); pos += a.length; });
    out.set(eocd, pos);
    return out;
  }

  return {
    SEISMIC_Z,
    designIntzeTank,
    buildIntzeSVG,
    exportIntzeGADxf,
    buildIntzeBbsXlsxBytes
  };
});
