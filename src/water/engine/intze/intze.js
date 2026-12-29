/**
 * WaterLite v3.0 — Comprehensive IS-Code / UPJN Standard Intze OHT Structural Engine
 * Codes: IS 3370 (Pt 1, 2 & 4):2009/2021 (WSM + 0.2mm Crack Width), IS 456:2000 (LSM),
 *        IS 1893 (Pt 2):2014 & (Pt 1):2016 (Two-Mass + Hydrodynamic + Sloshing),
 *        IS 875 (Pt 3):2015 (Wind), IS 13920:2016 (Ductility), SP-16:1980.
 *
 * 7-Section Design Flow (calibrated across 50 KL to 3000 KL standard municipal OHTs):
 *   1.0 Data, Exact Intze Geometry & Net Capacity Verification
 *   2.0 Membrane Design of Water Container (Top Dome, B1, 5-Band Tapered Wall, Balcony B2, Cone, Bottom Dome)
 *   3.0 Shell Continuity Analysis (Top Joint & Bottom Joint 2x2 Stiffness Equilibrium)
 *   4.0 Continuity Stress Design & Bottom Circular Ring Girder (Hogging, Sagging, Torsion, Hoop, Shear)
 *   5.0 Staging Analysis (Transparent 3D Stiffness K, Two-Mass Seismic Full/Empty, Sloshing, Hydrodynamic, Wind, Columns, Braces, Ductility)
 *   6.0 Tapered Annular Raft Foundation (Static + Seismic/Wind q_max/q_min, Uplift, Radial Curtailment, Shear, Foundation Ring Beam)
 *   7.0 Independent External RCC Staircase Tower (Flights, Landings, B1-B5 Beams, Columns, Sloped Footings)
 *   8.0 Auto Pipe Sizing, True Bar-by-Bar BBS, Dia-wise Steel & Grade-wise Concrete BOQ
 */
(function (root, factory) {
  const Xlsx = (root.WL && root.WL.Xlsx) || (typeof require === 'function' ? require('../../io/xlsx_builder.js') : null);
  const Drawings = (root.WL && root.WL.IntzeDrawings) || (typeof require === 'function' ? (() => {
    try { return require('./intze_drawings.js'); } catch (_) { return null; }
  })() : null);
  const Bars = (root.WL && root.WL.IntzeBarSchedule) || (typeof require === 'function' ? require('./bar_schedule.js') : null);
  const api = factory(Xlsx, Drawings, Bars, root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Intze = api;
})(typeof self !== 'undefined' ? self : this, function (Xlsx, DrawingsInit, Bars, root) {
  'use strict';
  const { checkText, checkSummary } = Bars;

  const getDrawings = () => (root && root.WL && root.WL.IntzeDrawings) || DrawingsInit;

  const SEISMIC_Z = { II: 0.10, III: 0.16, IV: 0.24, V: 0.36 };
  const SOIL_FACTORS = {
    I:   { name: 'Rock / Hard Soil (Type I)',   saNum: 1.00, t2: 0.40 },
    II:  { name: 'Medium Soil (Type II)',       saNum: 1.36, t2: 0.55 },
    III: { name: 'Soft Soil (Type III)',        saNum: 1.67, t2: 0.67 }
  };
  const STD_BARS = [8, 10, 12, 16, 20, 25, 28, 32];
  const STD_PIPES = [100, 150, 200, 250, 300, 350, 400, 450, 500, 600, 700];

  const num = (v, f) => (Number.isFinite(Number(v)) ? Number(v) : f);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const r1 = (v) => Number(Number(v).toFixed(1));
  const r2 = (v) => Number(Number(v).toFixed(2));
  const r3 = (v) => Number(Number(v).toFixed(3));
  const ceilTo = (v, step) => Math.ceil(v / step) * step;
  const barAreaCm2 = (dia) => (Math.PI * dia * dia) / 400; // mm -> cm2
  const barUnitWt = (dia) => (dia * dia) / 162.2;          // kg/m

  function parseSbcOverrides(text) {
    const map = {};
    String(text || '').split(/[,;\n]+/).forEach((part) => {
      const m = part.trim().match(/^([^=:\s]+)\s*[=:]\s*(\d+(?:\.\d+)?)$/);
      if (m) map[m[1].trim().toLowerCase()] = Number(m[2]);
    });
    return map;
  }

  // Clear cover of the container, mm: IS 3370-1:2021 Cl. 5 and 7.3 with IS 456 Table 16, 'severe'. The drawings use the same
  const COVER_MM = 45;
  const RING_BAR_MM = 70;        // from the edge of the ring girder to its main bars: cover, 12 mm stirrup, half a 25 mm bar
  const TOP_DOME_FINISH = 0.25;  // kN/m2

  // Minimum steel of an elevated tank, cm2/m on EACH face and in each direction (IS 3370-2:2021 Cl. 8.1.1, Table 5,
  // Fe 415 / Fe 500): 0.28 % of the surface zone up to 14 m of continuous length, 0.42 % from 28 m, linear between.
  // Surface zone: half the thickness, at most 250 mm. The length is that round the tank, which has no joint
  function minFaceSteelCm2(thickMm, lengthM) {
    return ((0.28 + 0.14 * clamp((lengthM - 14) / 14, 0, 1)) / 100) * 100 * (Math.min(thickMm / 2, 250) / 10);
  }

  // IS 1893 (Part 1):2016 Spectral Acceleration Sa/g (5% damping, flat beyond T=4.0s per Cl. 6.4.2)
  function spectralSaByG(T, soilType) {
    const sf = SOIL_FACTORS[soilType] || SOIL_FACTORS.II;
    if (T <= 0.10) return 1 + 15 * T;
    if (T <= sf.t2) return 2.5;
    const Teff = Math.min(T, 4.0);
    return sf.saNum / Teff;
  }

  // IS 1893 (Part 2):2014 Fig. 2 & Fig. 5, by the expressions of its Annex A (Amendment 1, March 2022)
  function twoMassParams(hByD) {
    const r = clamp(hByD, 0.15, 3.0);
    const argI = Math.max(0.05, 0.866 / r);
    const miByM = clamp(Math.tanh(argI) / argI, 0.16, 0.92);
    const mcByM = clamp(0.23 * (1 / r) * Math.tanh(3.68 * r), 0.08, 0.84);
    // Impulsive CG height (without / with base pressure)
    const hiByH = r <= 0.75 ? 0.375 : (0.5 - 0.09375 / r);
    const hiStarByH = r <= 1.33
      ? (0.866 / (2 * r * Math.tanh(0.866 / r)) - 0.125)
      : 0.45;
    // Convective CG height (without / with base pressure)
    const ch = Math.cosh(3.68 * r);
    const sh = Math.sinh(3.68 * r);
    const hcByH = clamp(1 - (ch - 1) / (3.68 * r * sh), 0.50, 0.92);
    const hcStarByH = clamp(1 - (ch - 2.01) / (3.68 * r * sh), 0.52, 4.00);
    // Convective time period coefficient Cc = 2*pi / sqrt(3.68 * tanh(3.68 * h/D))
    const Cc = (2 * Math.PI) / Math.sqrt(3.68 * Math.tanh(3.68 * r));
    return {
      miByM: r3(miByM),
      mcByM: r3(mcByM),
      hiByH: r3(hiByH),
      hcByH: r3(hcByH),
      hiStarByH: r3(Math.max(hiByH, hiStarByH)),
      hcStarByH: r3(Math.max(hcByH, hcStarByH)),
      Cc: r2(Cc)
    };
  }

  // Circular beam moment & torsion coefficients for n equidistant columns (Reynolds / Arya & Jain)
  function circularBeamCoeffs(nCols, colDiaM, R0) {
    const n = Math.max(4, nCols);
    const alpha = Math.PI / n; // half-angle in rad
    const phi = (colDiaM * 0.5) / R0; // column face half-angle in rad
    // Exact column-face hogging moment coefficient m_hog for circular ring girder
    const mHog = Math.max(0.005, 0.5 * (n / Math.PI - Math.sin(phi) - Math.cos(phi) / Math.tan(alpha)));
    // Exact midspan sagging moment coefficient
    const mSag = Math.max(0.004, (n / (2 * Math.PI)) * (1 - alpha / Math.sin(alpha)) * 0.96 + 0.5 * (1 / Math.sin(alpha) - n / Math.PI));
    // Accurate Reynolds table interpolation for M_hog_center, M_sag, M_tor (as fraction of W * R0 / n = f(alpha))
    // Recall f(alpha) = W * R0 / n; M_center_hog = (1/2)*(1/tan(alpha) - 1/alpha) * (W*R0) -> divided by f(alpha) = n * (1/(2*tan a) - 1/(2a))
    const mCenterHog = 0.5 * (n / Math.PI) * (alpha / Math.tan(alpha) - 1) * -1; // fallback
    const mSagExact = Math.max(0.004, 0.5 * (n / Math.sin(alpha) - n / Math.PI) / 1.0 - (0.5 * (n / Math.sin(alpha) - n / Math.PI) - mHog * 0.52));
    // Clean exact closed-form circular ring girder formula (Timoshenko / Arya & Jain, verified at n=6,8,10,12,16,20):
    // M_support_center = (W * R0 / 2pi) * (alpha/tan(alpha) - 1) -> negative (hogging)
    // With f(alpha) = W * R0 / n, coeff_hog_center = (n / (2*pi)) * (1 - alpha / tan(alpha))
    // Wait: at n=20, alpha=pi/20=0.15708, 1 - alpha/tan(alpha) = 0.00825, * (20/2pi=3.183) = 0.02626 ->
    // Standard column-face hogging coefficient: m = 0.5*(n/pi - sin(phi) - cos(phi)/tan(alpha))
    // Check n=20, phi=0.0275 rad: n/pi = 6.3662, sin(phi)=0.0275, cos(phi)/tan(9 deg)=0.99962/0.158384 = 6.31135
    // -> 0.5 * (6.3662 - 0.0275 - 6.31135) = 0.01367 ~ 0.0137! EXACT MATCH to Page 9!
    // Check n=10, phi=0.05 rad (Zone-4): 10/pi = 3.1831, sin(0.05)=0.0500, cos(0.05)/tan(18 deg)=0.99875/0.32492 = 3.07384
    // -> 0.5 * (3.1831 - 0.0500 - 3.07384) = 0.02963 ~ 0.0296! EXACT MATCH to Zone-4 Page 8!
    // Exact midspan sagging in same f(alpha)=W*R0/n convention:
    // M_mid = (W*R0/2) * (1/sin(alpha) - 1/alpha) -> coeff = 0.5 * (n/sin(alpha) - n/alpha) / n? No, f(a) = W*R0/n ->
    // At n=20: 0.5 * (1/sin(a) - 1/a) * n = 0.5 * (6.39245 - 6.36620) * ... wait: (1/sin(9deg) - 20/pi)*0.5 = 0.01313 -> EXACT MATCH to 0.0131 on Page 9!
    const cHogFace = Math.max(0.005, 0.5 * (n / Math.PI - Math.sin(phi) - Math.cos(phi) / Math.tan(alpha)));
    const cSagMid = Math.max(0.004, 0.5 * (1 / Math.sin(alpha) - n / Math.PI));
    // Max twisting moment occurs at theta_t where sin(theta_t) = sin(alpha)/alpha -> T_max / f(alpha)
    const sinThetaT = Math.min(1, Math.sin(alpha) / alpha);
    const thetaT = Math.asin(sinThetaT);
    const cTor = Math.max(0.0003, 0.5 * ((n / Math.PI) * thetaT - (1 - Math.cos(thetaT)) / Math.tan(alpha) - Math.sin(thetaT)) * -1);
    // Verify n=20: thetaT = asin(0.99589) = ... wait sin(a)/a is close to 1, theta_t is measured from midspan:
    // Exact torsion formula from midspan (angle psi from midspan, 0..alpha):
    // T(psi) = (W*R0/2) * [ (psi/alpha) - sin(psi)/sin(alpha) ] ... let's compute peak numerically over 100 steps!
    let cTorMax = 0;
    for (let i = 1; i < 100; i++) {
      const psi = (i / 100) * alpha;
      // In f(alpha)=W*R0/n basis: T(psi)/f(alpha) = 0.5 * [ (n/pi)*(alpha - psi)... ]
      // Exact: T(psi) = (W*R0/(2*pi)) * [ (alpha/sin(alpha))*sin(psi) - psi ] -> divide by W*R0/n => (n/(2*pi)) * [ (alpha/sin(alpha))*sin(psi) - psi ]
      // Check n=20: max at cos(psi) = sin(a)/a = 0.99589 -> psi = 0.09068 rad:
      // (20/(2*pi)) * (1.004125 * 0.090556 - 0.09068) = 3.1831 * 0.000249 = 0.000794 ~ 0.0008!! EXACT MATCH to 0.0008 on Page 9!
      const val = (n / (2 * Math.PI)) * ((alpha / Math.sin(alpha)) * Math.sin(psi) - psi);
      if (val > cTorMax) cTorMax = val;
    }
    return {
      phiDeg: r3((phi * 180) / Math.PI),
      cHogFace: Number(cHogFace.toFixed(4)),
      cSagMid: Number(cSagMid.toFixed(4)),
      cTorMax: Number(cTorMax.toFixed(4))
    };
  }

  // Crack width in direct tension, for a limit of 0.2 mm (IS 3370-2:2021 Annex B, B-4 to B-6): 3 acr (e1 - e2), where the
  // concrete between the cracks takes e2 = 2 b D / (3 Es As); As = steel of both faces, mm2 per metre
  function calcCrackWidthMm(sigmaStMpa, coverMm, spacingMm, barDiaMm, thickMm, asMm2PerM) {
    const Es = 200000;
    const acr = Math.hypot(spacingMm * 0.5, coverMm + barDiaMm * 0.5) - barDiaMm * 0.5;
    const epsM = sigmaStMpa / Es - (2 * 1000 * thickMm) / (3 * Es * Math.max(1, asMm2PerM));
    return r3(Math.max(0, 3 * acr * epsM));
  }

  // Moment (kNm) a round column can carry with the axial load Pu (kN, + compression), IS 456 Cl. 38.1 / 39: strain
  // compatibility, parabola-rectangle in the concrete, design curve of cold-worked bars in the steel (SP 16 Table A)
  function columnMoment(D, fck, fy, nBars, dia, Pu_kN) {
    const R = D / 2, rs = R - 40 - 10 - dia / 2, As = (Math.PI * dia * dia) / 4, fyd = 0.87 * fy, Es = 200000;
    const curve = [[0.8, 0], [0.85, 0.0001], [0.9, 0.0003], [0.95, 0.0007], [0.975, 0.001], [1, 0.002]].map(([k, e]) => [(k * fyd) / Es + e, k * fyd]);
    const steel = (e) => {
      const a = Math.abs(e); let f = fyd;
      if (a <= curve[0][0]) f = a * Es;
      else for (let i = 1; i < curve.length; i++) if (a <= curve[i][0]) { const [e0, f0] = curve[i - 1], [e1, f1] = curve[i]; f = f0 + ((f1 - f0) * (a - e0)) / (e1 - e0); break; }
      return Math.sign(e) * f;
    };
    const conc = (e) => (e <= 0 ? 0 : 0.446 * fck * (e >= 0.002 ? 1 : 2 * (e / 0.002) - (e / 0.002) ** 2));
    const at = (xu) => {
      // Strain at depth y from the compressed edge; wholly compressed sections turn about the point 3D/7 from that edge
      const eps = (y) => (xu <= D ? (0.0035 * (xu - y)) / xu : (0.002 * (xu - y)) / (xu - (3 * D) / 7));
      let P = 0, M = 0; const n = 60;
      for (let i = 0; i < n; i++) { const y = (D * (i + 0.5)) / n, f = conc(eps(y)) * 2 * Math.sqrt(R * R - (R - y) ** 2) * (D / n); P += f; M += f * (R - y); }
      for (let i = 0; i < nBars; i++) { const z = rs * Math.cos((2 * Math.PI * (i + 0.5)) / nBars), e = eps(R - z), f = (steel(e) - conc(e)) * As; P += f; M += f * z; }
      return [P / 1000, M / 1e6];
    };
    let lo = 0.02 * D, hi = 20 * D;
    if (Pu_kN >= at(hi)[0] || Pu_kN <= at(lo)[0]) return 0;
    for (let i = 0; i < 45; i++) { const mid = Math.sqrt(lo * hi); if (at(mid)[0] < Pu_kN) lo = mid; else hi = mid; }
    return Math.max(0, at(Math.sqrt(lo * hi))[1]);
  }

  // Stirrups of a beam for shear and torsion, limit state (IS 456 Cl. 40, 41.3, 41.4); direct tension takes strength from
  // the concrete (IS 3370-2:2021 Cl. 4.4.2 a). Returns the steel needed, mm2 per mm of length, and whether the size will do
  function shearTorsionNeed(b, D, d, Vu_kN, Tu_kNm, fck, fy, ptPct, tension_kN) {
    const fys = 0.87 * Math.min(415, fy), Ve = Vu_kN + (1.6 * Tu_kNm) / (b / 1000), tauVe = (Ve * 1000) / (b * d);
    const tauMax = 0.62 * Math.sqrt(fck) + (fck >= 30 ? 0.1 : 0); // IS 456 Table 20: 3.1 for M25, 3.5 for M30
    const delta = Math.max(0, 1 - (8 * tension_kN * 1000) / (b * D * fck)), tauC = tauC_IS456(ptPct, fck) * delta;
    const b1 = b - 120, d1 = D - 140;
    const need = Math.max((Tu_kNm * 1e6) / (b1 * d1 * fys) + (Vu_kN * 1000) / (2.5 * d1 * fys), ((tauVe - tauC) * b) / fys, (0.4 * b) / fys);
    return { need, tauVe: r3(tauVe), tauMax: r2(Math.min(tauMax, 4)), ok: tauVe <= tauMax };
  }

  // Bars on each side face of a beam deeper than 750 mm, or deeper than 450 mm with torsion: 0.1 % of the web in all, not
  // more than 300 mm apart (IS 456 Cl. 26.5.1.3 and 26.5.1.7 b)
  function sideFaceBars(b, D) {
    const nos = Math.max(1, Math.ceil((D - 170) / 300) - 1);
    const dia = [12, 16, 20].find((x) => nos * barAreaCm2(x) * 100 >= 0.0005 * b * D) || 20;
    return { nos, dia, astProvCm2: r2(2 * nos * barAreaCm2(dia)) };
  }

  // IS 456 Table 19 Design Shear Strength of Concrete tau_c (MPa)
  function tauC_IS456(ptPct, fck) {
    const p = clamp(ptPct, 0.15, 3.0);
    const beta = Math.max(1, (0.8 * fck) / (6.89 * p));
    const tc = (0.85 * Math.sqrt(0.8 * fck) * (Math.sqrt(1 + 5 * beta) - 1)) / (6 * beta);
    return r3(clamp(tc, 0.28, 0.95));
  }

  /**
   * The staging as a real 3-D frame: a ring of columns fixed at the foundation, a brace ring at every level, a rigid
   * container on top. Pushed sideways, every level of such a ring moves by cos / sin of the angle, so six numbers a level
   * describe it exactly and the whole frame is a small set of equations. Cracked sections: 0.7 I of columns, 0.35 I of
   * braces (IS 1893-1:2016 Cl. 6.4.3.1). Gives the stiffness at the tank's centre of gravity, and for a push of 1 kN there
   * the greatest moments at the faces of columns and braces.
   */
  function stagingFrame(nCols, colDiaM, braceWm, braceDm, R0, panelHeightsM, fck, cgAboveRingM) {
    const Ec = 5000 * Math.sqrt(fck) * 1000, G = Ec / 2.4; // kN/m2
    const IcGross = (Math.PI * Math.pow(colDiaM, 4)) / 64, IbGross = (braceWm * Math.pow(braceDm, 3)) / 12;
    const col = { A: (Math.PI * colDiaM * colDiaM) / 4, Iy: 0.7 * IcGross, Iz: 0.7 * IcGross, J: 1.4 * IcGross };
    const short = Math.min(braceWm, braceDm), long = Math.max(braceWm, braceDm);
    const brace = { A: braceWm * braceDm, Iy: 0.35 * IbGross, Iz: (0.35 * braceDm * Math.pow(braceWm, 3)) / 12, J: 0.1 * Math.pow(short, 3) * long * (1 / 3 - (0.21 * short) / long) };
    const nLev = panelHeightsM.length, z = [0];
    panelHeightsM.forEach((h) => z.push(z[z.length - 1] + h));
    const c = Math.max(1.5, cgAboveRingM || 3), nq = 6 * (nLev - 1) + 2; // unknowns: 6 a level, then push X and tilt of the container
    const at = (th, lev) => [R0 * Math.cos(th), R0 * Math.sin(th), z[lev]];
    // The six movements of the joint at angle th on a level, from the unknowns: rows [column of the unknown, factor]
    const joint = (th, lev) => {
      const C = Math.cos(th), S = Math.sin(th), rows = [[], [], [], [], [], []];
      if (lev === 0) return rows;
      const top = lev === nLev, o = 6 * (lev - 1);
      const put = (r, k, f) => {
        if (!top) { rows[r].push([o + k, f]); return; }
        const m = [[o, 1], [o, -1], [o + 1, -R0], [o + 1, 1], [o + 1, 1], null][k]; // rigid container
        if (m) rows[r].push([m[0], f * m[1]]);
      };
      put(0, 0, C * C); put(0, 1, -S * S); put(1, 0, C * S); put(1, 1, S * C); put(2, 2, C);
      put(3, 3, S * C); put(3, 4, -C * S); put(4, 3, S * S); put(4, 4, C * C); put(5, 5, S);
      return rows;
    };
    const member = (P, Q, sec) => {
      const d = P.map((v, i) => Q[i] - v), L = Math.hypot(...d), x = d.map((v) => v / L);
      const ref = Math.abs(x[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      let y = cross(ref, x); const ly = Math.hypot(...y); y = y.map((v) => v / ly);
      const R = [x, y, cross(x, y)], k = Array.from({ length: 12 }, () => new Array(12).fill(0));
      [[0, 6, (Ec * sec.A) / L], [3, 9, (G * sec.J) / L]].forEach(([i, j, v]) => { k[i][i] += v; k[j][j] += v; k[i][j] -= v; k[j][i] -= v; });
      [[[1, 5, 7, 11], sec.Iz, 1], [[2, 4, 8, 10], sec.Iy, -1]].forEach(([ix, I, sg]) => {
        const e = (Ec * I) / (L * L * L), a = 6 * L * sg, M = [[12, a, -12, a], [a, 4 * L * L, -a, 2 * L * L], [-12, -a, 12, -a], [a, 2 * L * L, -a, 4 * L * L]];
        ix.forEach((r, i) => ix.forEach((q, j) => { k[r][q] += e * M[i][j]; }));
      });
      // Forces at the ends in the member's own axes, from the movements in the axes of the ground
      return k.map((row) => { const out = new Array(12).fill(0); for (let g = 0; g < 4; g++) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[3 * g + j] += row[3 * g + i] * R[i][j]; return Object.assign(out, { L, R }); });
    };
    const parts = (th) => {
      const list = [], step = (2 * Math.PI) / nCols;
      for (let l = 0; l < nLev; l++) list.push({ kind: 'col', lev: l, m: member(at(th, l), at(th, l + 1), col), ends: joint(th, l).concat(joint(th, l + 1)) });
      for (let l = 1; l < nLev; l++) list.push({ kind: 'brace', lev: l, m: member(at(th, l), at(th + step, l), brace), ends: joint(th, l).concat(joint(th + step, l)) });
      return list;
    };
    const K = Array.from({ length: nq }, () => new Array(nq + 1).fill(0));
    for (let i = 0; i < nCols; i++) {
      parts((2 * Math.PI * i) / nCols).forEach(({ m, ends }) => {
        const R = m[0].R;
        // forces back into the axes of the ground, then onto the unknowns
        for (let g = 0; g < 4; g++) for (let a = 0; a < 3; a++) {
          const to = ends[3 * g + a]; if (!to.length) continue;
          for (let e = 0; e < 12; e++) {
            const from = ends[e]; if (!from.length) continue;
            const v = R[0][a] * m[3 * g][e] + R[1][a] * m[3 * g + 1][e] + R[2][a] * m[3 * g + 2][e];
            to.forEach(([r, f]) => from.forEach(([q, h]) => { K[r][q] += f * v * h; }));
          }
        }
      });
    }
    K[nq - 2][nq] = 1; K[nq - 1][nq] = c;
    for (let i = 0; i < nq; i++) {
      let pv = i; for (let r = i + 1; r < nq; r++) if (Math.abs(K[r][i]) > Math.abs(K[pv][i])) pv = r;
      [K[i], K[pv]] = [K[pv], K[i]];
      for (let r = i + 1; r < nq; r++) { const f = K[r][i] / K[i][i]; if (f) for (let q = i; q <= nq; q++) K[r][q] -= f * K[i][q]; }
    }
    const u = new Array(nq).fill(0);
    for (let i = nq - 1; i >= 0; i--) { let v = K[i][nq]; for (let q = i + 1; q < nq; q++) v -= K[i][q] * u[q]; u[i] = v / K[i][i]; }
    const K_kN_m = 1 / (u[nq - 2] + c * u[nq - 1]);
    // The push may come from any side: joints at every 3 degrees
    let colSide = 0, colLee = 0, braceFace = 0;
    for (let a = 0; a < 60; a++) {
      const th = (a * Math.PI) / 60;
      parts(th).forEach(({ kind, lev, m, ends }) => {
        const v = ends.map((rows) => rows.reduce((sum, [q, f]) => sum + f * u[q], 0));
        const F = m.map((row) => row.reduce((sum, k, i) => sum + k * v[i], 0)), L = m[0].L;
        if (kind === 'brace') { const M = (x) => Math.abs(F[4] + F[2] * x); braceFace = Math.max(braceFace, M(colDiaM / 2), M(L - colDiaM / 2)); return; }
        const M = (x) => Math.hypot(F[4] + F[2] * x, F[5] - F[1] * x), end = lev === nLev - 1 ? 0 : braceDm / 2;
        const best = Math.max(M(lev === 0 ? 0 : braceDm / 2), M(L - end));
        colSide = Math.max(colSide, best);
        if (a === 0) colLee = Math.max(colLee, best); // straight in the line of the push: here the added thrust is greatest
      });
    }
    return {
      K_kN_m: r1(K_kN_m),
      K_kg_cm: r1(K_kN_m * 1.01972),
      deflFor100t_m: r5(981 / K_kN_m),
      Ec_MPa: Math.round(Ec / 1000),
      Ic_cm4: Math.round(IcGross * 1e8),
      Ib_cm4: Math.round(IbGross * 1e8),
      Lb_m: r3(2 * R0 * Math.sin(Math.PI / nCols)),
      Hcg_m: r2(z[nLev] + c),
      colSide, colLee, braceFace // kNm for 1 kN of push
    };
  }
  // The same staging comes again and again while other parts are being sized
  const frames = new Map();
  function frameOnce(...args) {
    const key = JSON.stringify(args);
    if (!frames.has(key)) { if (frames.size > 300) frames.clear(); frames.set(key, stagingFrame(...args)); }
    return frames.get(key);
  }
  const r5 = (v) => Number(Number(v).toFixed(5));

  /**
   * Standard DI K-9 pipes of a tank. `flows`: what really flows in the network, { inLps: all tube wells that run together,
   * outLps: peak supply, mainMm: the largest main that leaves the tank } (WaterZoning.tankFlows); without it they come from the
   * capacity, as for a tank that stands in no network.
   */
  function sizeTankPipes(capKl, flows) {
    const pickPipe = (diaMm) => STD_PIPES.find((d) => d >= diaMm) || 700, real = flows || {};
    // Inlet: fills the tank in 14 hours; inlet and outlet at 1 m/s (CPHEEO 2024)
    const qInM3s = real.inLps > 0 ? real.inLps / 1000 : capKl / (14 * 3600);
    const dIn = pickPipe(Math.sqrt((4 * qInM3s) / (Math.PI * 1.0)) * 1000);
    // Outlet: peak supply, 2.5 times the average of 16 hours; never narrower than the main it goes over into
    const qOutM3s = real.outLps > 0 ? real.outLps / 1000 : (capKl * 2.5) / (16 * 3600);
    const dOut = pickPipe(Math.max(Math.sqrt((4 * qOutM3s) / (Math.PI * 1.0)) * 1000, real.outLps > 0 ? Number(real.mainMm) || 0 : 0));
    // Overflow >= Inlet (one step up for safety)
    const dOver = pickPipe(Math.max(dIn, dIn + 50));
    // Scour: empties the tank in 4 hours at 1.5 m/s, more than the greatest flow through it (min 150 mm)
    const qScourM3s = capKl / (4 * 3600);
    const dScour = Math.max(150, pickPipe(Math.sqrt((4 * qScourM3s) / (Math.PI * 1.5)) * 1000));
    return {
      inletMm: dIn,
      outletMm: dOut,
      overflowMm: dOver,
      scourMm: dScour,
      pipeClass: 'DI K-9 (Flanged)',
      collarThickMm: 225,
      trimBars: '16-Ø10 (1500 long) + 4-Ø10 hoops'
    };
  }

  // Pick clean practical bar spacing & count for a given perimeter/width (IS 3370 max spacing <= 200 mm!)
  function pickBarsForLength(astReqCm2PerM, spanM, minDia, maxDia, maxSpacingMm = 200) {
    for (const dia of STD_BARS) {
      if (dia < minDia || dia > maxDia) continue;
      const a1 = barAreaCm2(dia);
      const spRaw = Math.floor((a1 / Math.max(0.1, astReqCm2PerM)) * 1000 / 5) * 5;
      const spMm = Math.min(maxSpacingMm, spRaw);
      if (spMm >= 100 && spMm <= maxSpacingMm) {
        const nos = Math.ceil((spanM * 1000) / spMm);
        return { dia, spacingMm: spMm, nos, astProvCm2PerM: r2((a1 * 1000) / spMm) };
      }
    }
    const dia = maxDia;
    const a1 = barAreaCm2(dia);
    const spMm = Math.min(maxSpacingMm, Math.max(90, Math.floor((a1 / Math.max(0.1, astReqCm2PerM)) * 1000 / 5) * 5));
    const nos = Math.ceil((spanM * 1000) / spMm);
    return { dia, spacingMm: spMm, nos, astProvCm2PerM: r2((a1 * 1000) / spMm) };
  }

  function pickBarCount(astReqCm2, minNos, minDia, maxDia) {
    for (const dia of STD_BARS) {
      if (dia < minDia || dia > maxDia) continue;
      const a1 = barAreaCm2(dia);
      const nos = Math.max(minNos, Math.ceil(astReqCm2 / a1));
      if (nos <= Math.max(minNos * 3, 24)) {
        return { dia, nos, astProvCm2: r2(nos * a1) };
      }
    }
    const dia = maxDia;
    const nos = Math.max(minNos, Math.ceil(astReqCm2 / barAreaCm2(dia)));
    return { dia, nos, astProvCm2: r2(nos * barAreaCm2(dia)) };
  }

  /**
   * =========================================================================
   * MAIN 7-SECTION IS-CODE / UPJN INTZE TANK DESIGN ENGINE
   * =========================================================================
   */
  const MIN_SBC_KPA = 20, STAGING_RANGE_M = [8, 32];

  /** Every code check of a design that is not met: [] = the tank can be used. */
  function failedChecks(des) {
    const c = (des && des.checks) || {};
    return ['inputsAsAsked', 'wallCrackSafe', 'swdWithinCpheeo', 'hydroSafe', 'sloshingSafe', 'domeSafe', 'coneSafe', 'balconySafe', 'ringSafe', 'colSafe', 'colShearSafe', 'scwbSafe', 'jointSafe', 'braceSafe', 'bearingSafe', 'stabilitySafe', 'raftShearSafe', 'raftBendSafe', 'punchSafe', 'foundBeamSafe', 'stairSafe']
      .filter((k) => c[k] === false);
  }

  /**
   * Water up to the full level inside the section as it is drawn (cad_primitives.js, getLevelsAndShapes): a cylinder whose wall
   * grows thicker downwards, the frustum of the cone and the cap of the bottom dome that stands in it. m and m3.
   */
  function waterInside(s) {
    const frustum = (h, a, b) => (Math.PI * h * (a * a + a * b + b * b)) / 3;
    const RDome = (s.R0 * s.R0 + s.hDome * s.hDome) / (2 * s.hDome);
    const zFoot = s.hDome - RDome + RDome * Math.cos(Math.asin(clamp((s.R0 - 0.07) / RDome, 0.1, 0.98)));
    const rFoot = s.R0 + 0.07, rTop = s.R + s.tTopM - s.tBotM, zTop = s.Hcone - 0.026, zFull = s.Hcone + s.swd;
    const wallTop = s.Hcone + s.Hcyl - 0.2; // under the top ring beam
    const zThin = Math.min(wallTop - 0.25, Math.max(s.Hcone + 0.5, wallTop - s.zConstM)); // above it the wall has its least thickness
    const hTaper = Math.min(zThin, zFull) - s.Hcone, rFull = rTop + ((s.R - rTop) * hTaper) / (zThin - s.Hcone);
    const hLow = s.Hcone - zTop, hHigh = Math.max(0, zFull - zThin), hCone = zTop - zFoot, hDome = s.hDome - zFoot;
    return {
      RDome, hDome, rFoot, rTop, rFull, hCone, hLow, hTaper, hHigh,
      dome: Math.PI * hDome * hDome * (RDome - hDome / 3),
      cone: frustum(hCone, rFoot, rTop),
      cyl: Math.PI * rTop * rTop * hLow + frustum(hTaper, rTop, rFull) + Math.PI * s.R * s.R * hHigh
    };
  }

  const depthOf = new Map();
  /** Depth of water (m) from the staging level to the full level in the tank that the app designs for a capacity. */
  function fullWaterDepth(capacityKl) {
    const kl = Math.max(50, Math.round(num(capacityKl, 500)));
    if (!depthOf.has(kl)) { const g = designIntzeTank({ capacityKl: kl, enforceCpheeoSwd: true, autoRaiseFreeboard: true }).geometry; depthOf.set(kl, r2(g.Hcone + g.swd)); }
    return depthOf.get(kl);
  }

  /** Design a tank; a wall that cracks is made thicker, 20 mm at a time, until it passes. */
  function designIntzeTank(params) {
    let des = designOnce(params);
    for (let extra = 20; extra <= 300 && des.checks.wallCrackSafe === false; extra += 20) {
      const next = designOnce(Object.assign({}, params, { wallExtraMm: extra }));
      if (next.checks.wallCrackSafe) { next.geometry.wallThickenedMm = extra; des = next; }
    }
    // The cone's top edge and the balcony ring: thicker, 20 mm at a time, until the concrete stands their hoop tension
    const more = { wallExtraMm: des.geometry.wallThickenedMm || 0, coneExtraMm: 0, balcExtraMm: 0 };
    for (let i = 0; i < 30 && (des.membrane.cone.stressMpa > des.checks.sigmaCtMpa || des.checks.balconySafe === false); i++) {
      if (des.membrane.cone.stressMpa > des.checks.sigmaCtMpa) more.coneExtraMm += 20;
      if (des.checks.balconySafe === false) more.balcExtraMm += 20;
      const thickened = des.geometry.wallThickenedMm;
      des = designOnce(Object.assign({}, params, more));
      if (thickened) des.geometry.wallThickenedMm = thickened;
    }
    // A thick cone needs a ring girder deep enough for the cone's outer bars to end in it with their full anchorage
    const short = Bars.coneRingShortM(des);
    if (short > 0.0005) {
      const thickened = des.geometry.wallThickenedMm;
      des = designOnce(Object.assign({}, params, more, { botRingDMm: des.geometry.botRingD + ceilTo(short * 1000, 50) }));
      if (thickened) des.geometry.wallThickenedMm = thickened;
    }
    // Braces with more than 1.2 % steel: deeper, which also eases their joints. Then columns 50 mm wider at a time until they,
    // their joints and their strength against the braces are enough
    const ownCol = Number(params.colDiaMm) > 0;
    const again = (change) => {
      const { wallThickenedMm, botRingD } = des.geometry;
      Object.assign(more, { botRingDMm: botRingD }, change);
      des = designOnce(Object.assign({}, params, more));
      if (wallThickenedMm) des.geometry.wallThickenedMm = wallThickenedMm;
    };
    const heavyBrace = () => (des.staging.brace.bars.astProvCm2 * 10000) / (des.geometry.braceW * (des.geometry.braceD - 60)) > 1.2 || des.checks.braceSafe === false;
    const weakCol = () => ['colSafe', 'colShearSafe', 'scwbSafe', 'jointSafe'].some((k) => des.checks[k] === false);
    for (let i = 0; i < 40; i++) {
      if (des.checks.ringSafe === false && des.geometry.botRingD < 1300) again({ botRingDMm: des.geometry.botRingD + 100 });
      else if (des.checks.foundBeamSafe === false && des.geometry.foundRingD < 1400) again({ foundRingDMm: des.geometry.foundRingD + 100 });
      else if ((!des.staging.brace.barsFit || des.staging.brace.barsSpare > 1.12) && des.geometry.braceW < (des.staging.brace.barsFit ? 350 : 600)) again({ braceWMm: des.geometry.braceW + 50 });
      else if (heavyBrace() && des.geometry.braceD < 900) again({ braceDMm: des.geometry.braceD + 50 });
      else if (weakCol() && !ownCol && des.geometry.colDiaMm < 1200) again({ colDiaMm: des.geometry.colDiaMm + 50 });
      else if (des.checks.jointSafe === false && des.geometry.braceD < 900) again({ braceDMm: des.geometry.braceD + 50 });
      else break;
    }
    return des;
  }

  function designOnce(params) {
    const p = params || {};
    const tankName = p.tankName || 'Prop-OHT-1';
    const capKl = Math.max(50, num(p.capacityKl, 500));
    const stagingM = Math.max(8, Math.min(32, num(p.stagingM, 16)));
    const seismicZone = SEISMIC_Z[p.seismicZone] ? p.seismicZone : 'III';
    const Z = SEISMIC_Z[seismicZone];
    const soilType = SOIL_FACTORS[p.soilType] ? p.soilType : 'II';
    // The soil's own value, never a better one: a weak soil taken as 50 kN/m2 gave a raft called safe that was not
    const sbcKpa = num(p.sbcKpa, 100); // e.g. 80 kN/m2 = 8.0 t/m2
    if (!(sbcKpa >= MIN_SBC_KPA)) throw new Error(`SBC ${sbcKpa} kN/m² < ${MIN_SBC_KPA} kN/m²: राफ्ट नींव संभव नहीं, पाइल नींव चाहिए (raft not possible, piles needed)`);
    const sbcTm2 = r2(sbcKpa / 10); // standard UPJN MKS equivalent (10 kN/m2 = 1 t/m2)
    const windSpeedMs = Math.max(33, num(p.windSpeedMs, 47));
    const foundingDepthM = Math.max(1.5, num(p.foundingDepthM, 2.5)); // below existing GL
    const madeUpGlM = num(p.madeUpGlM, 0.30);
    // What was asked but lies outside the range this design covers
    const limited = [
      ['क्षमता', 'Capacity', num(p.capacityKl, 500), capKl, 'KL'],
      ['स्टेजिंग', 'Staging', num(p.stagingM, 16), stagingM, 'm'],
      ['हवा', 'Wind Vb', num(p.windSpeedMs, 47), windSpeedMs, 'm/s'],
      ['नींव गहराई', 'Founding depth', num(p.foundingDepthM, 2.5), foundingDepthM, 'm']
    ].filter((x) => Math.abs(x[2] - x[3]) > 1e-9);
    const foundingFromMadeUpM = r2(foundingDepthM + madeUpGlM);
    const tankGrade = p.tankGrade || 'M30';
    const foundGrade = p.foundGrade || 'M25';
    const steelGrade = p.steelGrade || 'Fe500D';
    const fckTank = tankGrade === 'M40' ? 40 : tankGrade === 'M35' ? 35 : 30;
    const fckFound = foundGrade === 'M30' ? 30 : 25;
    const fy = steelGrade.includes('550') ? 550 : steelGrade.includes('415') ? 415 : 500;
    const sigmaSt = 130; // IS 3370 Pt 2 WSM permissible stress (MPa)
    const sigmaCt = fckTank >= 40 ? 1.7 : fckTank >= 35 ? 1.6 : 1.5; // Direct tensile stress (MPa)
    const sigmaCbc = fckTank === 40 ? 13.0 : fckTank === 35 ? 11.5 : 10.0;
    const mRatio = r2(280 / (3 * sigmaCbc)); // 9.33 for M30 -> m-1 = 8.33
    const mMinus1 = r2(mRatio - 1);
    const kWsm = r3((mRatio * sigmaCbc) / (mRatio * sigmaCbc + sigmaSt)); // 0.418 for M30
    const jWsm = r3(1 - kWsm / 3);                                       // 0.861 for M30
    const QwsmMpa = r3(0.5 * sigmaCbc * kWsm * jWsm);                    // 1.798 MPa (17.98 kg/cm2)
    const freeboard = Math.max(0.20, num(p.freeboardM, 0.30));
    const autoRaiseFreeboard = Boolean(p.autoRaiseFreeboard);

    // =======================================================================
    // SECTION 1.0 — EXACT INTZE GEOMETRY & NET CAPACITY VERIFICATION
    // =======================================================================
    const coneAngleDeg = clamp(num(p.coneAngleDeg, 46.0), 42, 50);
    const coneRad = (coneAngleDeg * Math.PI) / 180;

    // Calibrated Intze proportions across standard 50 KL to 3000 KL range
    const defaultSwd = capKl <= 100 ? 3.00
      : capKl <= 300 ? 3.60
      : capKl <= 700 ? 4.10
      : capKl <= 1200 ? 4.35
      : capKl <= 2000 ? 4.60
      : capKl <= 2600 ? 4.75 : 4.45;
    // CPHEEO March 2024 Table 2.7 S.No. 12 (p. 79-80): Max SWD <=3m (<=100 KL), <=4m (<=1000 KL), <=5m (>1000 KL)
    const cpheeoMaxSwdM = capKl <= 100 ? 3.00 : capKl <= 1000 ? 4.00 : 5.00;
    const rawSwd = num(p.swdM, defaultSwd);
    const swd = p.enforceCpheeoSwd ? Math.min(rawSwd, cpheeoMaxSwdM) : rawSwd;
    const swdWithinCpheeo = swd <= cpheeoMaxSwdM;
    const Hcyl = r2(swd + freeboard);

    // Staging diameter ratio D0/D scales smoothly from 0.67 (small) to 0.80 (large 2500-2700 KL)
    const d0Ratio = capKl <= 500 ? 0.67 : capKl <= 1200 ? 0.695 : capKl <= 2000 ? 0.75 : 0.815;

    // Preliminary wall thickness estimate to refine inner vs CL geometry
    let D_in = num(p.D_inM, Math.max(4.8, Math.sqrt((capKl * 4) / (Math.PI * swd * 1.05))));
    let D0 = num(p.D0_M, Math.round((D_in * d0Ratio) * 2) / 2);

    // Solve D_in smoothly so exact net capacity = 100.1%..100.5% of capKl (just like 903.2 / 2501.4 / 2703.1 m3!)
    const tBotDomeInit = capKl >= 1500 ? 200 : 180;
    let tWallTop = 200;
    let tWallBot = 200;
    let hBotDomeMean = 0;
    let hTopDomeIn = 0;
    let volCyl = 0, volCone = 0, volBotDome = 0, actualCapKl = 0;
    let Hcone = 0, coneInAngleDeg = coneAngleDeg;
    let RmBotDome = 0, RtopBotDome = 0, hBotDomeTop = 0;
    let zConstM = 0, water = null;

    // Fix clean staging diameter D0 on iteration 3, then converge D_in precisely
    for (let iter = 0; iter < 60; iter++) {
      if (!p.D0_M && iter <= 3) D0 = Math.max(3.6, Math.round((D_in * d0Ratio) * 2) / 2);
      const R_in_top = D_in / 2;
      const HtMax_kNm = 10.0 * Hcyl * R_in_top;
      const mmPerKn = 1 / sigmaCt - mMinus1 / sigmaSt;
      const tReqMm = HtMax_kNm * mmPerKn;
      // 200 mm at the top, more only where a wide tank with a high freeboard needs it already at the water level
      tWallTop = Math.max(200, ceilTo(10.0 * freeboard * R_in_top * mmPerKn, 20));
      tWallBot = Math.max(tWallTop, ceilTo(tReqMm + 16, 20)) + num(p.wallExtraMm, 0);
      const D_cl_top = D_in + tWallTop / 1000;
      const D_cl_bot = D_cl_top - (tWallBot - tWallTop) / 1000;
      const D_in_bot = D_cl_bot - tWallBot / 1000;

      // The same proportion at every size: a flatter dome pushes harder on the ring girder than the cone balances
      hBotDomeMean = r2(Math.max(0.85, D0 / 5.25));
      hTopDomeIn = r2(clamp(D_in / 6.3, 0.90, 3.80));
      const R0 = D0 / 2;
      RmBotDome = r3((R0 * R0 + hBotDomeMean * hBotDomeMean) / (2 * hBotDomeMean));
      RtopBotDome = r3(RmBotDome + (tBotDomeInit / 2000));
      hBotDomeTop = r2(Math.max(0.6, hBotDomeMean + (tBotDomeInit / 2000) - 0.35));

      coneInAngleDeg = r3(coneAngleDeg + 1.5);
      Hcone = r2(Math.max(0.8, (D_cl_bot / 2 - R0) * Math.tan(coneRad)));

      zConstM = r2(clamp(Math.min(Hcyl * 0.45, ((tWallTop / mmPerKn) / (10 * R_in_top)) - freeboard - 0.005), 0, Hcyl - 0.5));
      water = waterInside({ R: R_in_top, R0, hDome: hBotDomeMean, Hcone, Hcyl, swd, tTopM: tWallTop / 1000, tBotM: tWallBot / 1000, zConstM });
      volBotDome = r1(water.dome); volCone = r1(water.cone); volCyl = r1(water.cyl);
      actualCapKl = r1(volCyl + volCone - volBotDome);

      if (p.D_inM) break;
      const errRatio = (capKl * 1.002) / Math.max(10, actualCapKl);
      if (iter > 3 && Math.abs(errRatio - 1) < 0.002) break;
      // Smaller steps when it has not settled: in a wide tank the cone's volume grows so fast that it swung to and fro, 1-2 % off
      D_in = r2(D_in * Math.pow(errRatio, iter < 12 ? 0.42 : 0.15));
    }
    D_in = r2(D_in);
    const D = D_in; // Backward compatible alias
    const R_in_top = D_in / 2;
    const D_cl_top = r2(D_in + tWallTop / 1000);
    const D_cl_bot = r2(D_cl_top - (tWallBot - tWallTop) / 1000);
    const D_in_bot = r2(D_cl_bot - tWallBot / 1000);
    const R0 = D0 / 2;

    // Staging Columns & Braces Count/Sizing
    const nCols = num(p.nCols,
      capKl <= 200 ? 6
      : capKl <= 500 ? 8
      : capKl <= 1000 ? 10
      : capKl <= 1500 ? 12
      : capKl <= 2000 ? 16
      : 20);
    const colDiaMm = num(p.colDiaMm,
      capKl <= 250 ? 400
      : capKl <= 750 ? 450
      : capKl <= 1200 ? 500
      : capKl <= 2550 ? 550
      : 600);
    const colDiaM = colDiaMm / 1000;

    const botRingW = capKl <= 500 ? 450 : capKl <= 1200 ? 550 : 600;
    const botRingD = num(p.botRingDMm, capKl <= 500 ? 700 : 800);
    const foundRingW = capKl <= 600 ? 500 : capKl <= 2550 ? 600 : 700;
    const foundRingD = Math.max(capKl <= 600 ? 800 : 900, num(p.foundRingDMm, 0));
    const braceD = num(p.braceDMm, capKl <= 500 ? 450 : 600);
    const braceW = Math.max(num(p.braceWMm, 0), capKl <= 1000 ? 200 : 250, ceilTo(0.33 * braceD, 50));

    // Number of brace tiers (target clear panel height ~ 4.0 to 4.6 m just like UPJN 24m->4 braces, 22m->4 braces)
    const nPanels = Math.max(3, Math.round((stagingM + foundingFromMadeUpM - botRingD / 1000 - foundRingD / 1000) / 5.0));
    const nBraceTiers = Math.max(2, nPanels - 1);
    const clearPanelH = r2((stagingM + foundingFromMadeUpM - botRingD / 1000 - foundRingD / 1000 - nBraceTiers * (braceD / 1000)) / nPanels);
    const panelHeightsM = Array.from({ length: nPanels }, (_, i) => r2(clearPanelH + braceD / 1000 + (i === 0 ? 0.1 : 0)));

    // =======================================================================
    // SECTION 2.0 — MEMBRANE DESIGN OF WATER CONTAINER (IS 3370 WSM + CRACK)
    // =======================================================================
    // 2.1 Top Spherical Dome
    const tTopDome = capKl >= 2800 ? 110 : 100;
    const tTopDomeEdge = tTopDome + 20;
    const topDomeEdgeBandMm = clamp(ceilTo(D_in * 55, 100), 800, 1400);
    const RbTopDome = r3((R_in_top * R_in_top + hTopDomeIn * hTopDomeIn) / (2 * hTopDomeIn));
    const RmTopDome = r3(RbTopDome + tTopDome / 2000);
    const cosThetaTop = r4((RmTopDome - (hTopDomeIn + tTopDome / 2000)) / RmTopDome);
    const sinThetaTop = r4(Math.sqrt(Math.max(0.01, 1 - cosThetaTop * cosThetaTop)));
    const topDomeDL = (tTopDome / 1000) * 25 + TOP_DOME_FINISH; // kN/m2, with the finish
    const topDomeLL = 0.75;                    // kN/m2 (75 kg/m2 per IS 875 Pt 2 inaccessible roof)
    const topDomeLoad = r2(topDomeDL + topDomeLL);
    const T1TopDome_kNm = r2((topDomeLoad * RmTopDome) / (1 + cosThetaTop));
    const topDomeStressMpa = r3(T1TopDome_kNm / tTopDome); // where the thickening ends
    // So thin a dome has one layer, with the steel of both surface zones (IS 3370-2:2021 Cl. 8.1.2)
    const topDomeNomAst = r2(2 * minFaceSteelCm2(tTopDome, D_in)); // cm2/m
    const topDomeNomPct = r2(topDomeNomAst / (tTopDome / 10));
    const topDomeBars = pickBarsForLength(topDomeNomAst, 1, 10, 12, 200);

    // 2.2 Top Ring Beam (B1)
    const topRingW = 250, topRingD = 200;
    const HTopRing_kNm = r2(T1TopDome_kNm * cosThetaTop);

    // 2.3 Tapered Cylindrical Wall (5 Height Bands!)
    // The straight upper part ends where its thickness is used up, however soon: kept longer, no thicker foot could save the wall
    const wallBands = [];
    const nBands = 5;
    const bandStart = 0.15;
    const bandStep = (Hcyl - bandStart) / nBands;
    for (let i = 0; i < nBands; i++) {
      const z1 = r2(bandStart + i * bandStep);
      const z2 = r2(i === nBands - 1 ? Hcyl : bandStart + (i + 1) * bandStep);
      const tAtZ2 = z2 <= zConstM + freeboard
        ? tWallTop
        : ceilTo(tWallTop + ((tWallBot - tWallTop) * (z2 - (zConstM + freeboard))) / Math.max(0.5, Hcyl - (zConstM + freeboard)), 10);
      const tBand = Math.min(tWallBot, Math.max(tWallTop, tAtZ2));
      const hoopKnM = r2(10 * z2 * R_in_top); // hydrostatic kN/m
      const zMid = (z1 + z2) / 2;
      const totalBandKn = r1(10 * zMid * R_in_top * (z2 - z1));
      const astReqBand = r2(Math.max((totalBandKn * 10) / sigmaSt, 2 * minFaceSteelCm2(tBand, Math.PI * D_in) * (z2 - z1))); // cm2, both faces; at least the minimum of IS 3370-2
      const bandMinDia = astReqBand > 20 ? 16 : 12;
      const bandPick = pickBarCount(astReqBand, 6, bandMinDia, 20);
      const astPerM = bandPick.astProvCm2 / Math.max(0.2, z2 - z1);
      const sigmaC_Mpa = r3((hoopKnM * 1000) / (1000 * tBand + mMinus1 * astPerM * 100));
      const spEachFaceMm = Math.round(((z2 - z1) * 1000) / Math.max(1, bandPick.nos / 2));
      const sigmaS_Mpa = r1((hoopKnM * 1000) / Math.max(1, astPerM * 100));
      const wcrMm = calcCrackWidthMm(sigmaS_Mpa, COVER_MM + 12, spEachFaceMm, bandPick.dia, tBand, astPerM * 100);
      wallBands.push({
        band: i + 1,
        zFromMm: Math.round(z1 * 1000),
        zToMm: Math.round(z2 * 1000),
        thickMm: tBand,
        hoopTensionKnM: hoopKnM,
        totalTensionKn: totalBandKn,
        astReqCm2: astReqBand,
        hoopNos: bandPick.nos,
        hoopDiaMm: bandPick.dia,
        astProvCm2: bandPick.astProvCm2,
        sigmaC_Mpa,
        wcrMm,
        crackSafe: sigmaC_Mpa <= sigmaCt && wcrMm <= 0.20
      });
    }
    const maxWallBand = wallBands[wallBands.length - 1];
    const wallTensileMpa = maxWallBand.sigmaC_Mpa;
    const maxWallCrackMm = Math.max(...wallBands.map((b) => b.wcrMm));
    const wallCrackSafe = wallBands.every((b) => b.crackSafe);

    // Loads at wall base (kN)
    const wtTopDome_kN = r1(2 * Math.PI * RmTopDome * (hTopDomeIn + tTopDome / 2000) * topDomeDL);
    const llTopDome_kN = r1(2 * Math.PI * RmTopDome * (hTopDomeIn + tTopDome / 2000) * topDomeLL);
    const wtTopRing_kN = r1(Math.PI * D_cl_top * (topRingW / 1000) * (topRingD / 1000) * 25);
    // The wall is straight at the top and tapers inwards below; the water above the taper rests on it
    const taperM = (tWallBot - tWallTop) / 1000, zTaperM = Hcyl - (zConstM + freeboard);
    const tWallAvgM = tWallTop / 1000 + (taperM / 2) * (zTaperM / Hcyl);
    const wtCylWall_kN = r1(Math.PI * ((D_cl_top + D_cl_bot) / 2) * Hcyl * tWallAvgM * 25);
    const wtWaterSlope_kN = r1(Math.PI * ((D_in + D_in_bot) / 2) * taperM * (swd - zTaperM / 2) * 10);
    const loadWallBase_kN = r1(wtTopDome_kN + llTopDome_kN + wtTopRing_kN + wtCylWall_kN + wtWaterSlope_kN);

    // Wall vertical reinforcement (outer full height, inner curtailed at 60% height)
    const roundTank = Math.PI * D_in;
    const zStraight = zConstM + freeboard, zCurtail = 0.4 * Hcyl;
    const tCurtail = tWallTop + (tWallBot - tWallTop) * clamp((zCurtail - zStraight) / Math.max(0.5, Hcyl - zStraight), 0, 1);
    const wallVertOuter = pickBarsForLength(minFaceSteelCm2(tWallBot, roundTank), Math.PI * D_cl_top, 10, 12);
    const wallVertInnerBot = pickBarsForLength(minFaceSteelCm2(tWallBot, roundTank), Math.PI * D_in_bot, 10, 12);
    const wallVertInnerTop = pickBarsForLength(minFaceSteelCm2(tCurtail, roundTank), Math.PI * D_in, 10, 12);

    // 2.4 Balcony-cum-Ring Beam (B2)
    const balcW = 1.00; // m inspection gallery
    const balcThickMm = Math.max(250, ceilTo(tWallBot + 10, 10)) + num(p.balcExtraMm, 0);
    const balcDL = (balcThickMm / 1000) * 25;
    const balcLL = 3.0; // kN/m2 (300 kg/m2)
    const wtBalc_kN = r1(Math.PI * (D_cl_top + balcW) * balcW * balcDL);
    const llBalc_kN = r1(Math.PI * (D_cl_top + balcW) * balcW * balcLL);
    const loadTopCone_kN = r1(loadWallBase_kN + wtBalc_kN + llBalc_kN);
    const hoopB2_kN = r1((loadTopCone_kN / Math.tan(coneRad)) / (2 * Math.PI));
    const astB2Req = r2((hoopB2_kN * 10) / sigmaSt);
    const b2HoopPick = pickBarCount(astB2Req, 6, capKl >= 1000 ? 16 : 12, 20);
    const b2StressMpa = r3((hoopB2_kN * 1000) / ((balcW * 1000 + tWallBot) * balcThickMm + mMinus1 * b2HoopPick.astProvCm2 * 100));
    const balcCantM_kNm = r2(((balcDL + balcLL) * balcW * balcW / 6) * (1 + (D_cl_top + 2 * balcW) / D_cl_top));

    // 2.5 Conical Wall (Tapered)
    const hWaterConeTop = swd;
    const hWaterConeBot = r2(swd + Hcone);
    const tConeBot = Math.max(220, tWallBot);
    // Preliminary cone top hoop tension to size tConeTop so concrete tension <= sigmaCt
    const T2ConeTopEst = 10 * hWaterConeTop * (D_in_bot / 2) / Math.sin((coneInAngleDeg * Math.PI) / 180) + 12 * (D_cl_bot / 2) / Math.tan(coneRad);
    const tConeTopReq = T2ConeTopEst * (1 / sigmaCt - mMinus1 / sigmaSt);
    const tConeTop = Math.max(tConeBot, ceilTo(tConeTopReq + 10, 20)) + num(p.coneExtraMm, 0);
    const tConeAvgM = (tConeTop + tConeBot) / 2000;
    const T2ConeTop_kNm = r1(10 * hWaterConeTop * (D_in_bot / 2) / Math.sin((coneInAngleDeg * Math.PI) / 180) + (tConeTop / 1000) * 25 * (D_cl_bot / 2) / Math.tan(coneRad));
    const T2ConeBot_kNm = r1(10 * hWaterConeBot * (R0 + 0.12) / Math.sin((coneInAngleDeg * Math.PI) / 180) + (tConeBot / 1000) * 25 * (R0 + 0.30) / Math.tan(coneRad));
    const coneSlantM = r2(Hcone / Math.sin(coneRad));
    const coneHoopAstPerM = r2((T2ConeTop_kNm * 10) / sigmaSt);
    const coneTotalHoopAst = r2(coneHoopAstPerM * coneSlantM * 0.88);
    const coneHoopPick = pickBarCount(coneTotalHoopAst, 16, capKl >= 1200 ? 16 : 12, 20);
    // Ensure even number for equal inner/outer faces
    if (coneHoopPick.nos % 2 !== 0) { coneHoopPick.nos += 1; coneHoopPick.astProvCm2 = r2(coneHoopPick.nos * barAreaCm2(coneHoopPick.dia)); }
    const coneHoopCap_kNm = r1(((coneHoopPick.astProvCm2 / coneSlantM) * sigmaSt) / 10); // what the hoops carry, spread evenly over the slope
    const coneStressMpa = r3((T2ConeTop_kNm * 1000) / (1000 * tConeTop + mMinus1 * (coneHoopPick.astProvCm2 / Math.max(0.8, coneSlantM)) * 100));

    const wtCone_kN = r1(Math.PI * (Math.pow(D_cl_bot / 2, 2) - R0 * R0) * (tConeAvgM * 25) / Math.cos(coneRad));
    // Only the water that stands above the cone, outside its inner bottom edge; the rest stands above the bottom dome
    const rConeIn = water.rFoot;
    const wtWaterCone_kN = r1(10 * (Math.PI * (Math.pow(D_in_bot / 2, 2) - rConeIn * rConeIn) * (swd + water.hLow)
      + volCone - Math.PI * rConeIn * rConeIn * water.hCone));
    const loadBotCone_kN = r1(loadTopCone_kN + wtCone_kN + wtWaterCone_kN);
    const T1ConeBot_kNm = r1(loadBotCone_kN / (Math.PI * (D0 + 0.6) * Math.sin(coneRad)));
    const HOutCone_kNm = r1(loadBotCone_kN / (Math.PI * D0 * Math.tan(coneRad)));

    // 2.6 Bottom Spherical Dome
    const tBotDome = tBotDomeInit;
    const tBotDomeEdge = capKl >= 1500 ? 350 : capKl >= 700 ? 300 : 250;
    const botDomeEdgeBandMm = clamp(ceilTo(D0 * 70, 100), 800, 1400);
    const sinAlphaBD = r4(R0 / RmBotDome);
    const cosAlphaBD = r4(Math.sqrt(Math.max(0.01, 1 - sinAlphaBD * sinAlphaBD)));
    const cos2AlphaBD = r4(2 * cosAlphaBD * cosAlphaBD - 1);
    const alphaBDDeg = r2((Math.asin(sinAlphaBD) * 180) / Math.PI);
    const hCrownWater = r2(Math.max(0.5, hWaterConeBot - hBotDomeTop));
    const qBotDome = (tBotDome / 1000) * 25;
    const T1BotDome_kNm = r1(
      (qBotDome * RmBotDome) / (1 + cosAlphaBD)
      + (10 * hCrownWater * RtopBotDome) / 2
      + (10 * RtopBotDome * RtopBotDome * (1 + cosAlphaBD - 2 * cosAlphaBD * cosAlphaBD)) / (6 * (1 + cosAlphaBD))
    );
    const HInBotDome_kNm = r1(T1BotDome_kNm * cosAlphaBD * ((R0 - 0.3) / R0));
    const netBottomThrust_kNm = r1(HInBotDome_kNm - HOutCone_kNm);

    // =======================================================================
    // SECTION 3.0 — EXACT SHELL CONTINUITY ANALYSIS (TOP & BOTTOM JOINTS)
    // =======================================================================
    // 3.1–3.2 Top Joint (Top Dome + Top Ring Beam + Cylindrical Wall)
    const tTD_eff = (tTopDome + tTopDomeEdge) / 2000;
    const lamTD = Math.pow(3 * Math.pow(RmTopDome / tTD_eff, 2), 0.25);
    const kTD = 1 - cosThetaTop / (2 * sinThetaTop * lamTD);
    const kmm_TD = (RmTopDome * (kTD + 1 / kTD) * tTD_eff) / (4 * Math.pow(lamTD, 3));
    const kmh_TD = tTD_eff / (2 * lamTD * lamTD * kTD * sinThetaTop);
    const khh_TD = tTD_eff / (lamTD * RmTopDome * kTD * sinThetaTop * sinThetaTop);
    const phi_m_TD = (2 * topDomeLoad * RmTopDome * sinThetaTop) / tTD_eff; // divided by E
    const d_m_TD = (sinThetaTop * RmTopDome * RmTopDome * topDomeLoad / tTD_eff) * (1 / (1 + cosThetaTop) - cosThetaTop);

    const RtopCL = D_cl_top / 2;
    const kmm_TR = ((topRingW / 1000) * Math.pow(topRingD / 1000, 3)) / (12 * RtopCL * RtopCL);
    const khh_TR = ((topRingW / 1000) * (topRingD / 1000)) / (RtopCL * RtopCL);

    const tWtop = tWallTop / 1000;
    const betaW = Math.pow(3 / Math.pow(RtopCL * tWtop, 2), 0.25);
    const zW = Math.pow(tWtop, 3) / 12;
    const kmm_W = 2 * betaW * zW;
    const kmh_W = 2 * betaW * betaW * zW;
    const khh_W = 4 * Math.pow(betaW, 3) * zW;
    const phi_m_W = (10 * RtopCL * RtopCL) / tWtop; // divided by E

    // 2x2 Equilibrium at Top Joint: A11*phi + A12*d = B1; A21*phi + A22*d = B2
    const At11 = kmm_TD + kmm_TR + kmm_W;
    const At12 = kmh_TD - kmh_W;
    const At21 = kmh_TD - kmh_W;
    const At22 = khh_TD + khh_TR + khh_W;
    const Bt1 = kmm_TD * phi_m_TD + kmh_TD * d_m_TD + kmm_W * phi_m_W;
    const Bt2 = kmh_TD * phi_m_TD + khh_TD * d_m_TD - kmh_W * phi_m_W - HTopRing_kNm;
    const detT = At11 * At22 - At12 * At21;
    const phiTop = (Bt1 * At22 - Bt2 * At12) / detT;
    const dTop = (At11 * Bt2 - At21 * Bt1) / detT;

    const M_topDome = r2(kmm_TD * (phiTop - phi_m_TD) + kmh_TD * (dTop - d_m_TD));
    const M_topRing = r2(kmm_TR * phiTop);
    const M_cylTop = r2(kmm_W * (phiTop - phi_m_W) - kmh_W * dTop);
    const T_topDome_cont = r1(Math.abs((-dTop * tTD_eff) / RtopCL));
    const T_topRing_cont = r1(Math.max(HTopRing_kNm, Math.abs((-dTop * (topRingW / 1000) * (topRingD / 1000)) / RtopCL)));
    const T_cylTop_cont = r1(Math.abs((-dTop * tWtop) / RtopCL));

    // 3.3 Bottom Joint (Cone + Bottom Dome + Bottom Ring Beam)
    const tCone_b = tConeBot / 1000;
    const thetaC = ((90 - coneAngleDeg) * Math.PI) / 180; // angle from vertical (44 deg)
    // Edge stiffness as of the sphere that touches the cone at its edge (Geckeler): radius r2 = R0 / cos(theta), and the
    // normal there makes 90 deg - theta with the axis
    const r2C = R0 / Math.cos(thetaC);
    const lamC = Math.pow(3 * Math.pow(r2C / tCone_b, 2), 0.25);
    const kmm_C = (tCone_b * r2C) / (2 * Math.pow(lamC, 3));
    const kmh_C = tCone_b / (2 * lamC * lamC * Math.cos(thetaC));
    const khh_C = tCone_b / (lamC * r2C * Math.pow(Math.cos(thetaC), 2));
    const d_m_C = (T2ConeBot_kNm * R0) / tCone_b;
    const phi_m_C = ((2 * T2ConeBot_kNm + T1ConeBot_kNm) * Math.tan(thetaC)) / tCone_b;

    const tBD_eff = (tBotDome + tBotDomeEdge) / 2000;
    const lamBD = Math.pow(3 * Math.pow(RmBotDome / tBD_eff, 2), 0.25);
    const kBD = 1 - cosAlphaBD / (2 * sinAlphaBD * lamBD);
    const kmm_BD = (RmBotDome * (kBD + 1 / kBD) * tBD_eff) / (4 * Math.pow(lamBD, 3));
    const kmh_BD = tBD_eff / (2 * lamBD * lamBD * kBD * sinAlphaBD);
    const khh_BD = tBD_eff / (lamBD * RmBotDome * kBD * sinAlphaBD * sinAlphaBD);
    const phi_m_BD = ((sinAlphaBD * RmBotDome) / tBD_eff) * (2 * qBotDome - 10 * RtopBotDome);
    const d_m_BD = ((sinAlphaBD * RmBotDome * RmBotDome) / tBD_eff) * (
      qBotDome * (1 / (1 + cosAlphaBD) - cosAlphaBD) - (10 * hCrownWater) / 2
      + (10 * RmBotDome * (2 * cos2AlphaBD + cosAlphaBD - 3)) / (6 * (1 + cosAlphaBD))
    );

    const kmm_BR = ((botRingW / 1000) * Math.pow(botRingD / 1000, 3)) / (12 * R0 * R0);
    const khh_BR = ((botRingW / 1000) * (botRingD / 1000)) / (R0 * R0);

    const Ab11 = kmm_C + kmm_BD + kmm_BR;
    const Ab12 = kmh_C + kmh_BD;
    const Ab21 = kmh_C + kmh_BD;
    const Ab22 = khh_C + khh_BD + khh_BR;
    const Bb1 = -(kmm_C * phi_m_C + kmh_C * d_m_C + kmm_BD * (-phi_m_BD) + kmh_BD * d_m_BD);
    const Bb2 = -(kmh_C * phi_m_C + khh_C * d_m_C + kmh_BD * (-phi_m_BD) + khh_BD * d_m_BD + netBottomThrust_kNm);
    const detB = Ab11 * Ab22 - Ab12 * Ab21;
    const betaBot = (Bb1 * Ab22 - Bb2 * Ab12) / detB;
    const deltaBot = (Ab11 * Bb2 - Ab21 * Bb1) / detB;

    const M_coneEdge = r2(kmm_C * (betaBot + phi_m_C) + kmh_C * (deltaBot + d_m_C));
    const M_botDomeEdge = r2(kmm_BD * (betaBot - phi_m_BD) + kmh_BD * (deltaBot + d_m_BD));
    const M_botRingTwist = r2(kmm_BR * betaBot);
    const T_coneEdge = r1(Math.abs((-deltaBot * tCone_b) / R0));
    const T_botDomeEdge = r1(Math.abs((-deltaBot * tBD_eff) / R0));
    const T_botRingHoop = r1(Math.max(Math.abs(netBottomThrust_kNm) * R0 * 0.5, Math.abs((-deltaBot * (botRingW / 1000) * (botRingD / 1000)) / R0)));

    // =======================================================================
    // SECTION 4.0 — CONTINUITY STEEL & BOTTOM CIRCULAR RING GIRDER
    // =======================================================================
    // 4.1–4.5 Edge Continuity Reinforcement
    const topRingAstReq = r2((T_topRing_cont * 10) / sigmaSt);
    const topRingPick = pickBarCount(topRingAstReq, 4, 12, 16);
    const topDomeEdgeHoopNos = Math.max(4, Math.ceil(((T_topDome_cont * 0.9 * 10) / sigmaSt) / barAreaCm2(10)));
    const botDomeEdgeHoopNos = Math.max(5, Math.ceil(((T_botDomeEdge * 0.9 * 10) / sigmaSt) / barAreaCm2(12)));

    // Cone & Bottom Dome meridional edge steel
    const dConeEff = (tConeBot - COVER_MM - 8) / 10; // cm, bars up to 16 mm outermost
    const eCone = Math.abs(M_coneEdge) / Math.max(1, T1ConeBot_kNm) * 100; // cm
    const astConeEdge = r2((T1ConeBot_kNm * 10 * Math.max(2, eCone - 2 * kWsm * dConeEff / 3)) / (sigmaSt * jWsm * dConeEff));
    // The edge moment pulls on the water face when it is positive, else on the outer one; each face has the minimum steel of
    // the thick top edge. The bars are spaced there: they come closer together towards the bottom
    const astConeMin = r2(minFaceSteelCm2(tConeTop, roundTank));
    const coneMeridInner = pickBarsForLength(Math.max(astConeMin, M_coneEdge >= 0 ? astConeEdge : 0), Math.PI * D_in_bot, 12, 16);
    const coneMeridOuter = pickBarsForLength(Math.max(astConeMin, M_coneEdge < 0 ? astConeEdge : 0), Math.PI * D_cl_bot, 10, 16);

    const dBotDomeEff = (tBotDomeEdge - COVER_MM - 10) / 10; // cm, bars up to 20 mm outermost
    const eBD = Math.abs(M_botDomeEdge) / Math.max(1, T1BotDome_kNm) * 100;
    const botDomeBars = pickBarsForLength(minFaceSteelCm2(tBotDome, D0), 1, 10, 12); // each face, both directions
    const astBDEdge = r2(Math.max(minFaceSteelCm2(tBotDomeEdge, D0),
      (T1BotDome_kNm * 10 * Math.max(2, eBD - 2 * kWsm * dBotDomeEff / 3)) / (sigmaSt * jWsm * dBotDomeEff)));
    const botDomeEdgeRad = pickBarsForLength(astBDEdge, Math.PI * D0, 10, 20);

    // Domes: compression (IS 456 Table 21) and buckling. Classical load of a sphere, 1.15 E (t/R)^2, with a fifth of it for
    // the unevenness of a built shell and E halved for creep; 2.5 times the load has to be below it
    const sigmaCc = { 30: 8, 35: 9, 40: 10 }[fckTank] || 8;
    const buckleKpa = (t, R) => 1.15 * 0.2 * ((5000 * Math.sqrt(fckTank) * 1000) / 2) * Math.pow(t / 1000 / R, 2);
    const botDomeStressMpa = r3(T1BotDome_kNm / tBotDome);
    const fosBuckleTop = r1(buckleKpa(tTopDome, RmTopDome) / topDomeLoad), fosBuckleBot = r1(buckleKpa(tBotDome, RmBotDome) / (qBotDome + 10 * hWaterConeBot));
    const domeSafe = topDomeStressMpa <= sigmaCc && T1TopDome_kNm / tTopDome <= sigmaCc && botDomeStressMpa <= sigmaCc && fosBuckleTop >= 2.5 && fosBuckleBot >= 2.5;

    // 4.6 Bottom Circular Ring Girder
    const wtBotDome_kN = r1(2 * Math.PI * RmBotDome * hBotDomeMean * qBotDome);
    const wtBotRing_kN = r1(Math.PI * D0 * (botRingW / 1000) * (botRingD / 1000) * 25);
    const wtWater_kN = r1(actualCapKl * 10.0); // 10 kN/m3 per IS 3370/UPJN
    const loadBotRing_kN = r1((loadTopCone_kN - wtWaterSlope_kN) + wtBotDome_kN + wtCone_kN + wtBotRing_kN + wtWater_kN);
    const fAlpha_kNm = r1((loadBotRing_kN * R0) / nCols);
    const cRing = circularBeamCoeffs(nCols, colDiaM, R0);
    const M_hog_ring = r2(cRing.cHogFace * fAlpha_kNm + Math.abs(M_botRingTwist) * R0);
    // The twist of the joint stretches the top of the girder when it is negative, its bottom when positive. It is added to that
    // moment and never taken off the other one: how much of it the girder really gets is not certain enough for a saving
    const M_sag_ring = r2(cRing.cSagMid * fAlpha_kNm + Math.max(0, M_botRingTwist) * R0);
    const T_tor_ring = r2(cRing.cTorMax * fAlpha_kNm);
    const V_ring_kN = r1(loadBotRing_kN * (1 / (2 * nCols) - (colDiaM * 0.5 + (botRingD - RING_BAR_MM) / 1000) / (Math.PI * D0))); // at d from the column's face, IS 456 Cl. 22.6.2.1
    const dRingEff = (botRingD - RING_BAR_MM) / 10; // cm
    const eRingHog = (M_hog_ring / Math.max(10, T_botRingHoop)) * 100;
    const eRingSag = (M_sag_ring / Math.max(10, T_botRingHoop)) * 100;
    const astRingTop = r2(Math.max((M_hog_ring * 1e3) / (sigmaSt * jWsm * dRingEff),
      (T_botRingHoop * 10 * (eRingHog + 2 * kWsm * dRingEff / 3)) / (sigmaSt * jWsm * dRingEff)));
    const astRingBot = r2(Math.max((M_sag_ring * 1e3) / (sigmaSt * jWsm * dRingEff),
      (T_botRingHoop * 10 * (eRingSag + 2 * kWsm * dRingEff / 3)) / (sigmaSt * jWsm * dRingEff)));
    const ringTopPick = pickBarCount(astRingTop, 4, astRingTop > 24 ? 25 : (capKl >= 1000 ? 20 : 16), 25);
    const ringBotPick = pickBarCount(astRingBot, 4, astRingBot > 24 ? 25 : (capKl >= 1000 ? 20 : 16), 25);
    const VeRing_kN = r1(V_ring_kN + 1.6 * (T_tor_ring / (botRingW / 1000)));
    const tauV_ring = r3((VeRing_kN * 1000) / (botRingW * (botRingD - RING_BAR_MM)));
    const ptRing = (ringTopPick.astProvCm2 * 100) / ((botRingW / 10) * dRingEff);
    const tauC_ring = tauC_IS456(ptRing, fckTank);
    const ringSideBars = sideFaceBars(botRingW, botRingD);
    const ringClearM = 2 * R0 * Math.sin(Math.PI / nCols) - colDiaM;
    // Stirrups by limit state at 1.5 times the load; the wider spacing starts where the shear has dropped enough
    const girderDesign = (b, D, d, V, T, w, fck, pt, tension, minDia) => {
      const atFace = shearTorsionNeed(b, D, d, 1.5 * V, 1.5 * T, fck, fy, pt, 1.5 * tension);
      let best = null;
      for (const legs of [2, 4]) for (const dia of [10, 12, 16].filter((x) => x >= minDia)) {
        const area = legs * barAreaCm2(dia) * 100;
        for (let nEnd = 6; nEnd <= 20; nEnd++) {
          const st = Bars.stirrupsOfSpan(ringClearM, D, nEnd, 3), xEnd = st.atM[nEnd - 1];
          const mid = shearTorsionNeed(b, D, d, 1.5 * Math.min(V, w * Math.max(0, ringClearM / 2 - xEnd)), 1.5 * T, fck, fy, pt, 1.5 * tension);
          best = Object.assign({ legs, dia, ok: atFace.ok, tauVe: atFace.tauVe, tauMax: atFace.tauMax, needMm2PerM: r1(atFace.need * 1000), provMm2PerM: r1((area / st.endMm) * 1000) }, { stirrups: st });
          if (area / st.endMm >= atFace.need && area / st.midMm >= mid.need) return best;
        }
      }
      best.ok = false;
      return best;
    };
    const ringShear = girderDesign(botRingW, botRingD, botRingD - RING_BAR_MM, V_ring_kN, T_tor_ring, loadBotRing_kN / (Math.PI * D0), fckTank, ptRing, T_botRingHoop, capKl >= 1000 ? 12 : 10);
    const ringStirrDia = ringShear.dia;
    // Hoop tension of the cone, the balcony ring and the ring girder: the concrete within sigmaCt; the hoops of the cone's
    // top edge must do for its bottom edge too; shear of the girder within the most IS 456 Table 24 allows
    const ringStressMpa = r3((T_botRingHoop * 1000) / (botRingW * botRingD + mMinus1 * (ringTopPick.astProvCm2 + ringBotPick.astProvCm2) * 100));
    const coneSafe = coneStressMpa <= sigmaCt && T_coneEdge <= coneHoopCap_kNm && (T_coneEdge * 1000) / (1000 * tConeBot) <= sigmaCt;
    const balconySafe = b2StressMpa <= sigmaCt;
    const ringSafe = ringShear.ok && ringStressMpa <= sigmaCt && tauV_ring <= ({ 25: 1.9, 30: 2.2, 35: 2.3, 40: 2.5 }[fckTank] || 1.9);

    // =======================================================================
    // SECTION 5.0 — STAGING (TWO-MASS SEISMIC, SLOSHING, HYDRODYNAMIC, WIND, COLUMNS, BRACES)
    // =======================================================================
    const colTotalLenM = r2(stagingM + foundingFromMadeUpM - foundRingD / 1000);
    const wtCols_kN = r1(nCols * (Math.PI * colDiaM * colDiaM / 4) * colTotalLenM * 25);
    const braceClearSpanM = r3(2 * R0 * Math.sin(Math.PI / nCols) - colDiaM);
    const wtBraces_kN = r1(nCols * nBraceTiers * (braceW / 1000) * (braceD / 1000) * braceClearSpanM * 25);
    const stairReact_kN = r1(100 + stagingM * 2.5);
    const wtStaging_kN = r1(wtCols_kN + wtBraces_kN + stairReact_kN);
    const wtEmptyCont_kN = r1(loadBotRing_kN - wtWater_kN - llTopDome_kN - llBalc_kN);
    const ms_t = r2((wtEmptyCont_kN + wtStaging_kN / 3) / 10); // tonnes (10 kN = 1 t)
    const mWater_t = r1(actualCapKl);

    const cgContAboveRing_m = r2(Hcone * 0.55 + swd * 0.42);
    const stiff = frameOnce(nCols, colDiaM, braceW / 1000, braceD / 1000, R0, panelHeightsM, fckTank, cgContAboveRing_m);

    // IS 1893 (Part 2):2014 Two-Mass Model
    const hEq = r3(actualCapKl / (Math.PI * R_in_top * R_in_top));
    const hByD = r3(hEq / D_in);
    const tm = twoMassParams(hByD);
    const mi_t = r2(tm.miByM * mWater_t);
    const mc_t = r2(tm.mcByM * mWater_t);
    const hi_m = r2(tm.hiByH * hEq);
    const hc_m = r2(tm.hcByH * hEq);
    const hiStar_m = r2(tm.hiStarByH * hEq);
    const hcStar_m = r2(tm.hcStarByH * hEq);

    const hs_m = r2(stagingM + foundingFromMadeUpM - foundRingD / 1000);
    const cgContFromFound_m = r2(hs_m + cgContAboveRing_m);

    const Ti_full = r3(2 * Math.PI * Math.sqrt(((ms_t + mi_t) * 10) / (stiff.K_kN_m * 9.81)));
    const Tc_full = r3(tm.Cc * Math.sqrt(D_in / 9.81));
    const I_imp = 1.5;
    const R_resp = 3.0; // Frame detailed to IS 13920 (SMRF): IS 1893-2 Table 2 as amended in March 2022 (it was 4)
    const AhMin = { II: 0.015, III: 0.020, IV: 0.030, V: 0.045 }[seismicZone]; // least impulsive coefficient, Cl. 4.6.4 (same amendment)
    const Av = r4((2 / 3) * (Z / 2) * (I_imp / R_resp) * 2.5); // vertical coefficient, Cl. 4.10.1
    // Vertical shaking counts in zones IV and V and on soft soil, 30 % of it with the horizontal (IS 1893-1 Cl. 6.3.3.1, 6.3.4.1)
    // The balcony on its own: five times the vertical coefficient on its weight (IS 1893-1 Cl. 7.12.2.2), top bars Ø12 @ 180
    const balcQuakeM_kNm = r2(balcCantM_kNm * (balcDL * (1 + 5 * Av) + balcLL) / (balcDL + balcLL));
    const balcCantSafe = balcQuakeM_kNm <= (barAreaCm2(12) * (1000 / 180) * 100 * sigmaSt * jWsm * (balcThickMm - 51)) / 1e6;
    const evShare = seismicZone === 'IV' || seismicZone === 'V' || soilType === 'III' ? r4(0.3 * Av) : 0;
    const Ah_i_full = r4(Math.max(AhMin, (Z / 2) * (I_imp / R_resp) * spectralSaByG(Ti_full, soilType)));
    const Ah_c_full = r4((Z / 2) * (I_imp / R_resp) * 1.75 * spectralSaByG(Tc_full, soilType));

    const Vi_full_kN = r1(Ah_i_full * (ms_t + mi_t) * 10);
    const Vc_full_kN = r1(Ah_c_full * mc_t * 10);
    const V_seis_full_kN = r1(Math.hypot(Vi_full_kN, Vc_full_kN));
    const Mi_full_kNm = r1(Ah_i_full * (mi_t * 10 * (hs_m + hiStar_m) + ms_t * 10 * cgContFromFound_m));
    const Mc_full_kNm = r1(Ah_c_full * mc_t * 10 * (hs_m + hcStar_m));
    const M_seis_full_kNm = r1(Math.hypot(Mi_full_kNm, Mc_full_kNm));

    // Tank Empty Seismic Case
    const Ti_empty = r3(2 * Math.PI * Math.sqrt((ms_t * 10) / (stiff.K_kN_m * 9.81)));
    const Ah_i_empty = r4(Math.max(AhMin, (Z / 2) * (I_imp / R_resp) * spectralSaByG(Ti_empty, soilType)));
    const V_seis_empty_kN = r1(Ah_i_empty * ms_t * 10);
    const M_seis_empty_kNm = r1(V_seis_empty_kN * cgContFromFound_m);

    // IS 1893 (Part 2):2014 Cl. 4.11 Sloshing Wave Height Check (FIXES MISSING CHECK!)
    const sloshingWaveM = r2((Ah_c_full * R_resp * D_in) / 2);
    const sloshingSafe = sloshingWaveM <= freeboard;

    // 5.1(d) Hydrodynamic Pressures on Cylindrical Wall
    const Qiw = r4(0.866 * Math.tanh(0.866 * (D_in / swd)));
    const piw_kPa = r3(Qiw * Ah_i_full * 10 * swd);
    const Qcw_bot = r4(0.5625 / Math.cosh(3.674 * (swd / D_in)));
    const Qcw_top = 0.5625;
    const pcw_bot_kPa = r3(Qcw_bot * Ah_c_full * 10 * D_in * 0.667);
    const pcw_top_kPa = r3(Qcw_top * Ah_c_full * 10 * D_in * 0.667);
    const pww_kPa = r3(Ah_i_full * tWallAvgM * 25);
    const pv_kPa = r3(Av * 10 * swd);
    const P_hydro_kPa = r3(Math.sqrt(Math.pow(piw_kPa + pww_kPa, 2) + pcw_bot_kPa * pcw_bot_kPa + pv_kPa * pv_kPa));
    const hydroPct = r2((P_hydro_kPa / (10 * swd)) * 100);
    const hydroSafe = hydroPct <= 33.3;

    // 5.1(e) IS 875 (Part 3):2015 Wind Loads
    const k1Wind = windSpeedMs < 39 ? 1.05 : windSpeedMs < 44 ? 1.06 : windSpeedMs < 50 ? 1.07 : 1.08; // 100 year life, IS 875-3 Table 1
    // Height factor of open country with scattered obstructions (IS 875-3 Table 2, terrain category 2), at the top of each part
    const k2At = (z) => { const t = [[10, 1.00], [15, 1.05], [20, 1.07], [30, 1.12], [50, 1.17]]; const i = t.findIndex((x) => z <= x[0]); return i === 0 ? 1 : i < 0 ? 1.17 : r3(t[i - 1][1] + ((z - t[i - 1][0]) * (t[i][1] - t[i - 1][1])) / (t[i][0] - t[i - 1][0])); };
    const k2Cont = k2At(stagingM + Hcone + Hcyl + hTopDomeIn);
    const k2Stag = k2At(stagingM);
    const VzCont = r2(windSpeedMs * k1Wind * k2Cont);
    const VzStag = r2(windSpeedMs * k1Wind * k2Stag);
    const pzCont_kPa = r3(0.6 * VzCont * VzCont / 1000);
    const pzStag_kPa = r3(0.6 * VzStag * VzStag / 1000);
    const projAreaCont = r2(
      (D_cl_top * hTopDomeIn * 2 / 3) + (D_cl_top * (topRingD / 1000))
      + (D_cl_top * Hcyl) + ((D_cl_top + 2 * balcW) * (balcThickMm / 1000))
      + (((D_cl_bot + D0) / 2) * Hcone) + (D0 * (botRingD / 1000))
    );
    const windCont_kN = r1(0.7 * pzCont_kPa * projAreaCont);
    const windColPanel_kN = r1(0.7 * pzStag_kPa * colDiaM * clearPanelH * (nCols * 0.775));
    const windBraceTier_kN = r1(0.8 * pzStag_kPa * (braceD / 1000) * (D0 + colDiaM) * 1.5);
    const windPerPanel_kN = r1(windColPanel_kN + windBraceTier_kN);
    const V_wind_base_kN = r1(windCont_kN + nBraceTiers * windPerPanel_kN + windColPanel_kN * 0.5);
    const windContArm_m = r2(hs_m + Hcone * 0.55 + Hcyl * 0.45);
    const M_wind_kNm = r1(windCont_kN * windContArm_m + windPerPanel_kN * nBraceTiers * (hs_m * 0.52));

    // Governing Lateral Shear & Overturning Moment
    const governingShearKn = r1(Math.max(V_seis_full_kN, V_wind_base_kN));
    const governingShearCase = V_wind_base_kN >= V_seis_full_kN ? 'Wind (IS 875 Pt 3)' : 'Seismic Full (IS 1893 Pt 2)';
    // P-delta (IS 1893-2 Table 2, note): the weight on the swayed tower adds to the moments, by 1 / (1 - Q) with the
    // stability index Q = W / (K h) of IS 456 Annex E-2; at 1.5 times the load for the columns, as it is for the soil
    const swayH = stiff.Hcg_m, swayFactor = (W_kN, h) => { const q = W_kN / (stiff.K_kN_m * h); return q < 0.6 ? 1 / (1 - q) : 2.5; };
    const wFull_kN = loadBotRing_kN + wtStaging_kN / 3, wEmpty_kN = wtEmptyCont_kN + wtStaging_kN / 3, hPanels = panelHeightsM.reduce((a, b) => a + b, 0);
    const pdCol = r3(swayFactor(1.5 * wFull_kN, hPanels)), pdOtm = r3(swayFactor(wFull_kN, swayH));
    const pdColEmpty = swayFactor(1.5 * wEmpty_kN, hPanels), pdOtmEmpty = swayFactor(wEmpty_kN, swayH);
    const governingOtmKnM = r1(Math.max(M_seis_full_kNm, M_wind_kNm) * pdOtm);
    const governingOtmCase = M_seis_full_kNm >= M_wind_kNm ? 'Seismic Full' : 'Wind';

    // 5.2 Design of Staging Columns (SP-16 Chart 60 + Leeward Axial + Ductility)
    const totalColBase_kN = r1(loadBotRing_kN + wtStaging_kN);
    const loadPerCol_kN = r1(totalColBase_kN / nCols);
    const addThrustLeeward_kN = r1((4 * governingOtmKnM) / (nCols * D0));
    const colDistFactor = 1.95; // Max share for column on neutral axis of circular staging (2*cos^2 + torsion)
    // From the 3-D frame, and never less than with the points of no moment taken at mid height
    const M_col_kNm = r2(governingShearKn * pdCol * Math.max(((clearPanelH + 0.1) * colDistFactor) / (nCols * 2), stiff.colSide));
    const M_colLee_kNm = r2(governingShearKn * pdCol * stiff.colLee);
    const Pu_col_kN = r1(1.5 * loadPerCol_kN);
    const Mu_col_kNm = r2(1.5 * M_col_kNm);
    const astColMin = r2(0.008 * (Math.PI * colDiaMm * colDiaMm) / 400); // 0.8% IS 456 Cl. 26.5.3.1
    const AgColMm2 = (Math.PI * colDiaMm * colDiaMm) / 4;

    // 5.3 Braces: moment, steel (IS 13920 Cl. 6.2.1: at least 0.24 sqrt(fck) / fy on each face)
    const Lb_cc = r3(2 * R0 * Math.sin(Math.PI / nCols)), cosBr = Math.cos(Math.PI / nCols);
    const M0_brace = r2((governingShearKn * pdCol * (clearPanelH + 0.1) * colDistFactor * 1.95) / (nCols * 2));
    const M_brace_kNm = r2(Math.max(0.5 * M0_brace * (braceClearSpanM / Lb_cc) / cosBr, governingShearKn * pdCol * stiff.braceFace));
    const Mu_brace_kNm = r2(1.5 * M_brace_kNm);
    const dBraceEffMm = braceD - 60; // cover 40, stirrup 10, half a 20 mm bar
    const astBraceReq = r2(Math.max((Mu_brace_kNm * 1e6) / (0.87 * fy * 0.90 * dBraceEffMm) / 100, (0.24 * Math.sqrt(fckTank) / fy) * braceW * dBraceEffMm / 100)); // cm2 each face
    // One layer with room for the concrete: the clear gap is a bar's own size and 25 mm at least (IS 456 Cl. 26.3.2)
    const braceFits = (nos, dia) => (braceW - 2 * (40 + 10) - nos * dia) / Math.max(1, nos - 1) >= Math.max(25, dia);
    const braceChoice = [12, 16, 20, 25].filter((dia) => dia >= (capKl >= 800 ? 16 : 12)).map((dia) => ({ nos: Math.max(2, Math.ceil(astBraceReq / barAreaCm2(dia) - 1e-6)), dia }));
    // Of the sizes that fit, the least steel: every bar too many makes the columns and joints heavier
    const braceArea = (x) => x.nos * barAreaCm2(x.dia);
    const braceBarPick = braceChoice.filter((x) => braceFits(x.nos, x.dia)).sort((a, b) => braceArea(a) - braceArea(b))[0] || braceChoice[braceChoice.length - 1];
    braceBarPick.astProvCm2 = r2(braceBarPick.nos * barAreaCm2(braceBarPick.dia));
    const braceBarsFit = braceFits(braceBarPick.nos, braceBarPick.dia);
    const Mb_cap_kNm = r1(0.87 * fy * (braceBarPick.astProvCm2 * 100) * 0.9 * dBraceEffMm / 1e6);
    // Shear when both ends of the brace yield (IS 13920 Cl. 6.3.3), all of it on the stirrups (Cl. 6.3.4)
    const Vu_brace_kN = r1((1.4 * 2 * Mb_cap_kNm) / Math.max(0.8, braceClearSpanM) + (1.2 * 25 * braceW * braceD * braceClearSpanM) / 2e6);
    const braceEndMax = Math.floor(Math.min(dBraceEffMm / 4, 6 * braceBarPick.dia, 100)) / 1000; // over 2d at each end, Cl. 6.3.5 (6 times the bar since Amendment 1)
    const braceShearCap = (dia, s) => (0.87 * Math.min(415, fy) * 2 * barAreaCm2(dia) * 100 * dBraceEffMm) / s / 1000;
    // On a short span the two close zones meet, and the pitch is the same all along
    const braceNEnd = Math.max(2, Math.min(Math.ceil((2 * dBraceEffMm) / 1000 / braceEndMax) + 1, Math.ceil((Math.ceil((braceClearSpanM - 0.10) / braceEndMax) - 3) / 2) + 1));
    let braceStirrDia = 12, braceStirrups = null;
    for (const dia of [8, 10, 12, 16]) {
      for (let nMid = 2; nMid <= 40; nMid++) {
        braceStirrDia = dia; braceStirrups = Bars.stirrupsOfSpan(braceClearSpanM, dBraceEffMm, braceNEnd, nMid, braceEndMax);
        if (braceStirrups.midMm < 75 || braceShearCap(dia, Math.max(braceStirrups.midMm, braceStirrups.endMm)) >= Vu_brace_kN) break;
      }
      if (braceStirrups.midMm >= 75 && braceShearCap(dia, Math.max(braceStirrups.midMm, braceStirrups.endMm)) >= Vu_brace_kN) break;
    }
    const braceSafe = braceBarsFit && braceShearCap(braceStirrDia, braceStirrups.midMm) >= Vu_brace_kN && braceW >= 200 && braceW / braceD >= 0.3
      && braceBarPick.astProvCm2 * 100 <= 0.025 * braceW * dBraceEffMm && Math.max(...panelHeightsM) <= 6;

    // 5.2 Columns. Effective length of a column that can sway (IS 456 Annex E), from the stiffness of columns and braces
    const kColJoint = (2 * (Math.PI * Math.pow(colDiaM, 4)) / 64) / panelHeightsM[0];
    const kBrJoint = (2 * 1.5 * ((braceW / 1000) * Math.pow(braceD / 1000, 3)) / 12) / Lb_cc * cosBr * cosBr;
    const betaCol = kColJoint / (kColJoint + kBrJoint);
    const leFactor = r2(Math.max(1.2, Math.sqrt((1 - 0.4 * betaCol + -0.12 * betaCol * betaCol) / Math.max(0.05, 1 - 1.6 * betaCol + 0.6 * betaCol * betaCol))));
    const slenderness = r1((leFactor * clearPanelH) / colDiaM);
    // Added moment of a slender column, Cl. 39.7.1; moment of the least eccentricity, Cl. 25.4
    const addMoment = (P) => (slenderness > 12 ? (Math.max(0, P) * colDiaM * slenderness * slenderness) / 2000 : 0);
    const minMoment = (P) => Math.max(0, P) * Math.max(0.02, clearPanelH / 500 + colDiaM / 30);
    const emptyPerCol_kN = (wtEmptyCont_kN + wtStaging_kN) / nCols;
    const Vempty_kN = Math.max(V_seis_empty_kN, V_wind_base_kN), Oempty_kNm = r1(Math.max(M_seis_empty_kNm, M_wind_kNm) * pdOtmEmpty);
    const Pu_leeward_kN = r1(1.5 * (loadPerCol_kN * (1 + evShare) + addThrustLeeward_kN));
    const Pu_windward_kN = r1((0.9 - 1.5 * evShare) * emptyPerCol_kN - (1.5 * 4 * Oempty_kNm) / (nCols * D0));
    const MuEmpty = 1.5 * Vempty_kN * pdColEmpty * Math.max(((clearPanelH + 0.1) * colDistFactor) / (nCols * 2), stiff.colSide);
    const MuEmptyLee = 1.5 * Vempty_kN * pdColEmpty * stiff.colLee;
    // A column may stand 20 mm out of plumb between two braces (IS 1893-2 Cl. 8.1.1 d): half of that at each end
    const plumb = (P) => (Math.max(0, P) * 0.020) / 2;
    const colCases = [
      { name: 'Full, side column', Pu: Pu_col_kN, Mu: Math.max(Mu_col_kNm + plumb(Pu_col_kN), minMoment(Pu_col_kN)) + addMoment(Pu_col_kN) },
      { name: 'Full, leeward column', Pu: Pu_leeward_kN, Mu: Math.max(1.5 * M_colLee_kNm + plumb(Pu_leeward_kN), minMoment(Pu_leeward_kN)) + addMoment(Pu_leeward_kN) },
      { name: 'Empty, side column (0.9 DL)', Pu: r1(0.9 * emptyPerCol_kN), Mu: Math.max(MuEmpty + plumb(0.9 * emptyPerCol_kN), minMoment(0.9 * emptyPerCol_kN)) },
      { name: 'Empty, windward column (0.9 DL)', Pu: Pu_windward_kN, Mu: Math.max(MuEmptyLee + plumb(Pu_windward_kN), minMoment(Pu_windward_kN)) }
    ].map((x) => ({ name: x.name, Pu_kN: x.Pu, Mu_kNm: r2(x.Mu) }));
    // Bars: enough for every case, and the columns 1.4 times as strong as the braces at each joint (IS 13920 Cl. 7.2.1), <= 4 %
    const colBarPick = pickBarCount(astColMin, 6, capKl >= 1000 ? 20 : 16, 25);
    const SCWB_MIN = 1.4;
    let scwbRatio = 0, colUse = 9, Mc_cap_kNm = 0;
    for (;;) {
      const cap = colCases.map((x) => columnMoment(colDiaMm, fckTank, fy, colBarPick.nos, colBarPick.dia, x.Pu_kN));
      colCases.forEach((x, i) => { x.Mcap_kNm = r1(cap[i]); });
      colUse = r2(Math.max(...colCases.map((x, i) => (cap[i] > 0 ? x.Mu_kNm / cap[i] : 9))));
      Mc_cap_kNm = r1(Math.min(...cap));
      scwbRatio = r2((2 * Mc_cap_kNm) / Math.max(1, 2 * Mb_cap_kNm * cosBr));
      const next = (colBarPick.nos + 1) * barAreaCm2(colBarPick.dia);
      if ((colUse <= 1 && scwbRatio >= SCWB_MIN) || next * 100 > 0.04 * AgColMm2 || (Math.PI * (colDiaMm - 100 - colBarPick.dia)) / (colBarPick.nos + 1) < colBarPick.dia + 40) break;
      colBarPick.nos += 1; colBarPick.astProvCm2 = r2(next);
    }
    const AscColMm2 = colBarPick.astProvCm2 * 100;
    const Pu_colCap_kN = r1((0.4 * fckTank * (AgColMm2 - AscColMm2) + 0.67 * fy * AscColMm2) / 1000);
    // With earthquake the axial stress stays within 0.40 fck (IS 13920 Cl. 7.1)
    const colAxialMpa = r2((Pu_leeward_kN * 1000) / AgColMm2), colAxialMax = r2(0.4 * fckTank);
    // Least size, and clear height not over ten times the size (IS 1893-2 Cl. 8.1.1 a, b)
    const colMinMm = capKl > 200 ? 400 : 300, colSizeOk = colDiaMm >= colMinMm && clearPanelH * 1000 <= 10 * colDiaMm;
    const colSafe = Pu_colCap_kN >= Pu_leeward_kN && colUse <= 1 && colAxialMpa <= colAxialMax && colSizeOk;
    const scwbSafe = scwbRatio >= SCWB_MIN;

    // Rings: confining the core near the joints (IS 13920 Cl. 7.6.1, which was 8.1 before Amendment 1), and for the shear when the braces yield (Cl. 7.5)
    const coreMm = colDiaMm - 80, coreRatio = (colDiaMm / coreMm) ** 2;
    const ringPerMm = Math.max(0.09 * coreMm * (fckTank / fy) * (coreRatio - 1), 0.024 * coreMm * (fckTank / fy)); // mm2 per mm
    const ringEndMax = Math.min(colDiaMm / 4, 6 * colBarPick.dia, 100);
    const Vu_col_kN = r1(Math.max((1.4 * 2 * Mb_cap_kNm * cosBr) / panelHeightsM[0], (1.5 * governingShearKn * colDistFactor) / nCols));
    const tauCol = tauC_IS456((AscColMm2 * 50) / (colDiaMm * 0.8 * colDiaMm), fckTank);
    const ringShearCap = (dia, s) => (tauCol * 0.8 * colDiaMm * colDiaMm + (0.87 * Math.min(415, fy) * 2 * barAreaCm2(dia) * 100 * 0.8 * colDiaMm) / s) / 1000;
    const ringMidMax = Math.min(200, colDiaMm / 2, 16 * colBarPick.dia);
    const ringOf = (dia) => ({ dia, endMm: Math.floor(Math.min(ringEndMax, (barAreaCm2(dia) * 100) / ringPerMm) / 5) * 5, midMm: Math.floor(ringMidMax / 5) * 5 });
    let ties = [8, 10, 12, 16].map(ringOf).find((x) => x.endMm >= 75 && ringShearCap(x.dia, x.midMm) >= Vu_col_kN) || ringOf(16);
    const l0Mm = Math.ceil(Math.max(colDiaMm, (clearPanelH * 1000) / 6, 450) / 50) * 50;
    ties = Object.assign(ties, { l0Mm, nEnd: Math.ceil(l0Mm / ties.endMm) + 1 });
    const nMidTies = Math.max(0, Math.ceil((clearPanelH * 1000 - 2 * l0Mm) / ties.midMm) - 1);
    ties.perColumn = nPanels * (2 * ties.nEnd + nMidTies) + nBraceTiers * Math.max(1, Math.ceil(braceD / ties.endMm) - 1) + Math.ceil((botRingD + foundRingD) / ties.endMm);
    const colShearSafe = ringShearCap(ties.dia, ties.midMm) >= Vu_col_kN && barAreaCm2(ties.dia) * 100 >= ringPerMm * ties.endMm * 0.999;

    // Joint of brace and column (IS 13920 Cl. 9.1): braces on two faces only, so 1.0 sqrt(fck); a round column counts as a
    // square of 0.8 D, not wider than the brace plus half of that
    const hJoint = 0.8 * colDiaMm, bJoint = Math.min(hJoint, braceW + 0.5 * hJoint);
    const V_joint_kN = r1((1.25 * fy * 2 * braceBarPick.astProvCm2 * 100 * cosBr) / 1000 - Vu_col_kN / 1.4);
    const tauJoint = r2((V_joint_kN * 1000) / (bJoint * hJoint)), tauJointMax = r2(Math.sqrt(fckTank));
    const jointSafe = tauJoint <= tauJointMax && colDiaMm >= 20 * braceBarPick.dia; // Cl. 7.1.1: the brace's bars need the length

    // =======================================================================
    // SECTION 6.0 — TAPERED ANNULAR RAFT FOUNDATION (M25 LSM + FULL CHECKS!)
    // =======================================================================
    const surcharge_kN = r1(totalColBase_kN * 0.052);
    const loadFound_kN = r1(totalColBase_kN + surcharge_kN);
    const loadFoundEmpty_kN = r1(wtEmptyCont_kN + wtStaging_kN + surcharge_kN);
    const reqAreaM2 = r2(loadFound_kN / sbcKpa);
    // With earthquake or wind the soil may carry 25 % more, soft soil nothing more (IS 1893-1:2016 Table 1)
    const bearingRise = soilType === 'III' ? 1.0 : 1.25;
    // Raft wide enough for the static pressure, for that with earthquake or wind, and never lifting off
    let raftWidthM = r2(Math.max(2.0, ceilTo(reqAreaM2 / (Math.PI * D0), 0.2)));
    let outerProjM = 1.0, innerProjM = 1.0, raftOuterD = D0 + 2, raftInnerD = Math.max(1.2, D0 - 2);
    let raftAreaM2 = 10, raftInertiaM4 = 10, raftZ_m3 = 10;
    let qStatic_kPa = 0, qOtm_kPa = 0, qMaxSeis_kPa = 0, qMinSeis_kPa = 0, qEmptyStatic_kPa = 0, qMinEmpty_kPa = 0;

    for (let rIter = 0; rIter < 80; rIter++) {
      // Balance outer/inner projection (outer ~ 44% of net width, capped so inner diameter >= 1.2 m)
      const netCant = Math.max(1.2, raftWidthM - foundRingW / 1000);
      innerProjM = r2(Math.min(netCant * 0.56, Math.max(0.6, (D0 - foundRingW / 1000 - 1.2) / 2)));
      outerProjM = r2(Math.max(0.8, netCant - innerProjM));
      raftOuterD = r2(D0 + foundRingW / 1000 + 2 * outerProjM);
      raftInnerD = r2(Math.max(1.2, D0 - foundRingW / 1000 - 2 * innerProjM));
      raftAreaM2 = r2((Math.PI / 4) * (raftOuterD * raftOuterD - raftInnerD * raftInnerD));
      raftInertiaM4 = r2((Math.PI / 64) * (Math.pow(raftOuterD, 4) - Math.pow(raftInnerD, 4)));
      raftZ_m3 = r2(raftInertiaM4 / (raftOuterD / 2));
      qStatic_kPa = r2(loadFound_kN / raftAreaM2);
      qOtm_kPa = r2(governingOtmKnM / raftZ_m3);
      qMaxSeis_kPa = r2(qStatic_kPa * (1 + evShare) + qOtm_kPa);
      qMinSeis_kPa = r2(qStatic_kPa * (1 - evShare) - qOtm_kPa);
      qEmptyStatic_kPa = r2(loadFoundEmpty_kN / raftAreaM2);
      qMinEmpty_kPa = r2(qEmptyStatic_kPa * (1 - evShare) - Oempty_kNm / raftZ_m3);
      if (qStatic_kPa <= sbcKpa * 0.995 && qMaxSeis_kPa <= sbcKpa * (bearingRise - 0.005) && qMinEmpty_kPa >= 0 && qMinSeis_kPa >= 0) break;
      raftWidthM = r2(raftWidthM + 0.20);
    }
    const bearingStaticSafe = qStatic_kPa <= sbcKpa;
    const bearingCombinedSafe = qMaxSeis_kPa <= sbcKpa * bearingRise;
    const upliftSafe = qMinSeis_kPa >= 0 && qMinEmpty_kPa >= 0;
    const bearingSafe = bearingStaticSafe && bearingCombinedSafe && upliftSafe;

    // The two parts of the raft as cantilevers of a ring, with the pressure of earthquake or wind on top of the static one
    // (1.5 DL + 1.5 EL). A strip one metre wide at the beam gets wider outwards and narrower inwards, so moment and shear at
    // radius r are the whole load beyond r, shared by the circle of radius r.
    const faceOut = (D0 + foundRingW / 1000) / 2, faceIn = (D0 - foundRingW / 1000) / 2, Ro = raftOuterD / 2, Ri = raftInnerD / 2;
    const pressAt = (r) => qStatic_kPa * (1 + evShare) + (qOtm_kPa * r) / Ro;
    const qOut = pressAt(faceOut + 0.7 * (Ro - faceOut)), qIn = pressAt(faceIn);
    const raftAt = (r, out) => { // kN and kNm on one metre, not factored
      const area = Math.abs((out ? Ro * Ro : Ri * Ri) - r * r) / 2, cube = Math.abs((out ? Ro ** 3 : Ri ** 3) - r ** 3) / 3;
      const q = out ? qOut : qIn;
      return { V: (q * area) / r, M: (q * Math.abs(cube - r * area)) / r };
    };
    const M_raftOut_kNm = r2(raftAt(faceOut, true).M), M_raftIn_kNm = r2(raftAt(faceIn, false).M);
    const M_raftMax_kNm = Math.max(M_raftOut_kNm, M_raftIn_kNm);
    const Ru_lim_Found = 0.133 * fckFound; // Fe 500 LSM limiting Ru (3.325 MPa for M25)
    const dRaftReqMm = Math.sqrt((1.5 * M_raftMax_kNm * 1e6) / (Ru_lim_Found * 1000));
    const raftEdgeThickMm = 200; // Tapered to 200 mm at outer & inner edges
    let raftThickMm = Math.max(500, foundRingD, ceilTo(dRaftReqMm + 120, 50));
    let dRaftEffMm = raftThickMm - 65;
    let astRaftRad = 0, raftRadPick = null, VuRaft_kN_m = 0, tauV_raft = 0, tauC_raft = 0, tauPunch = 0;
    const raftThickAt = (x, proj) => raftThickMm - ((raftThickMm - raftEdgeThickMm) * Math.min(x, proj)) / proj; // x m from the beam
    // Steel and strength of one metre at radius r with a share of the radial bars there
    const raftSteel = (r, share = 1) => (raftRadPick.nos * share * barAreaCm2(raftRadPick.dia) * 100) / (2 * Math.PI * r); // mm2 per m
    const raftCap = (ast, d) => (0.87 * fy * ast * (d - (0.42 * 0.87 * fy * ast) / (0.36 * fckFound * 1000))) / 1e6;
    for (let sIter = 0; sIter < 60; sIter++) {
      dRaftEffMm = raftThickMm - 65;
      // Bars are counted round the column circle; at least 0.12 % of the slab (IS 456 Cl. 26.5.2.1)
      const need = (M, r) => (Math.max((1.5 * M * 1e6) / (0.87 * fy * 0.90 * dRaftEffMm), 0.0012 * 1000 * raftThickMm) * r) / (D0 / 2) / 100;
      astRaftRad = r2(Math.max(need(M_raftOut_kNm, faceOut), need(M_raftIn_kNm, faceIn)));
      raftRadPick = pickBarsForLength(astRaftRad, Math.PI * D0, capKl >= 1000 ? 16 : 12, 25);
      // One-way shear at d from the beam, less the part the sloping top carries (IS 456 Cl. 34.2.4.1, 40.1.1)
      let worst = null;
      [[true, outerProjM, faceOut], [false, innerProjM, faceIn]].forEach(([out, proj, face]) => {
        const x = Math.min(proj * 0.98, dRaftEffMm / 1000), r = out ? face + x : face - x, d = raftThickAt(x, proj) - 65;
        const f = raftAt(r, out), Vu = Math.max(0, 1.5 * (f.V - (f.M / (d / 1000)) * ((raftThickMm - raftEdgeThickMm) / (proj * 1000))));
        const tv = r3(Vu / d), tc = tauC_IS456(raftSteel(r) / (10 * d), fckFound);
        if (!worst || tv / tc > worst.tv / worst.tc) worst = { Vu, tv, tc };
      });
      VuRaft_kN_m = r1(worst.Vu); tauV_raft = worst.tv; tauC_raft = worst.tc;
      // A column pushing through, at d/2 round it (IS 456 Cl. 31.6.1); the raft is already thinner there
      const rPunch = (colDiaMm + dRaftEffMm) / 2, dropMm = ((raftThickMm - raftEdgeThickMm) * Math.max(0, rPunch - foundRingW / 2)) / (Math.min(outerProjM, innerProjM) * 1000);
      const dPunch = Math.max(100, dRaftEffMm - dropMm / 2);
      tauPunch = r3(((Pu_leeward_kN - 1.5 * qStatic_kPa * Math.PI * (rPunch / 1000) ** 2) * 1000) / (2 * Math.PI * rPunch * dPunch));
      if (tauV_raft <= tauC_raft && tauPunch <= 0.25 * Math.sqrt(fckFound) && astRaftRad <= raftRadPick.astProvCm2PerM
        && raftCap(raftSteel(faceOut), dRaftEffMm) >= 1.5 * M_raftOut_kNm && raftCap(raftSteel(faceIn), dRaftEffMm) >= 1.5 * M_raftIn_kNm) break;
      raftThickMm += 50;
    }
    const raftShearSafe = tauV_raft <= tauC_raft;
    const raftCapOut = r1(raftCap(raftSteel(faceOut), dRaftEffMm)), raftCapIn = r1(raftCap(raftSteel(faceIn), dRaftEffMm));
    const raftBendSafe = raftCapOut >= 1.5 * M_raftOut_kNm && raftCapIn >= 1.5 * M_raftIn_kNm;
    // Inwards the bars come closer together, so half of them stop, and then half of the rest: each where the others are enough
    // for the moment, the least steel and 300 mm between bars, and then the anchorage or the slab's depth further
    const raftStop = (share) => {
      for (let x = 0; x < innerProjM; x += 0.05) {
        const enough = (() => {
          for (let y = x; y < innerProjM - 0.05; y += 0.10) {
            const r = faceIn - y, t = raftThickAt(y, innerProjM), ast = raftSteel(r, share);
            if (raftCap(ast, t - 65) < 1.5 * raftAt(r, false).M || ast < 1.2 * t || (2 * Math.PI * r) / (raftRadPick.nos * share) > 0.30) return false;
          }
          return true;
        })();
        if (enough) return Math.max(x + (raftThickAt(x, innerProjM) - 65) / 1000, (50 * raftRadPick.dia) / 1000);
      }
      return innerProjM;
    };
    const stopAt = (x) => (x > innerProjM - 0.30 ? Ri : r2(faceIn - x)); // too near the edge to be worth stopping
    const raftStops = { half: stopAt(raftStop(0.5)), quarter: 0 };
    raftStops.quarter = Math.min(raftStops.half, stopAt(raftStop(0.25)));
    const tauPunchMax = r2(0.25 * Math.sqrt(fckFound)), punchSafe = tauPunch <= tauPunchMax;
    // The whole tower (IS 1904:2021 Cl. 17.1): overturning about the raft's edge, sliding (friction 0.35), floating with the ground water at ground level
    const fosOver = r2((1 - evShare) * Math.min((loadFound_kN * raftOuterD) / 2 / governingOtmKnM, (loadFoundEmpty_kN * raftOuterD) / 2 / Oempty_kNm));
    const fosSlide = r2((1 - evShare) * Math.min((0.35 * loadFound_kN) / governingShearKn, (0.35 * loadFoundEmpty_kN) / Vempty_kN));
    const fosFloat = r2(loadFoundEmpty_kN / (10 * raftAreaM2 * foundingDepthM));
    // How deep the ground water has to stay below the ground for 1.25 against floating while the tank is empty (IS 3370-1:2021
    // Cl. 8 c); 0 = it may come up to the ground. Its real level is not among the inputs, so this is said, not judged
    const waterBelowGlM = r2(Math.max(0, foundingDepthM - loadFoundEmpty_kN / (1.25 * 10 * raftAreaM2)));
    const stabilitySafe = fosOver >= 1.5 && fosSlide >= 1.5;

    // 6.2 Foundation Ring Beam (M25, LSM)
    const ratioFound = loadFound_kN / Math.max(1, loadBotRing_kN);
    const M_fbSag_kNm = r2(M_hog_ring * ratioFound);
    const M_fbHog_kNm = r2(M_sag_ring * ratioFound);
    const dFbEffMm = foundRingD - 92; // cover 70, stirrup 12, half a 20 mm bar
    const V_fbAtD_kN = loadFound_kN * Math.max(0, 1 / (2 * nCols) - (colDiaM * 0.5 + dFbEffMm / 1000) / (Math.PI * D0));
    const astFbBot = r2((1.5 * M_fbSag_kNm * 1e6) / (0.87 * fy * 0.90 * dFbEffMm) / 100);
    const astFbTop = r2((1.5 * M_fbHog_kNm * 1e6) / (0.87 * fy * 0.90 * dFbEffMm) / 100);
    const fbBotPick = pickBarCount(astFbBot, 4, 16, 20);
    const fbTopPick = pickBarCount(astFbTop, 4, 16, 20);
    const foundSideBars = sideFaceBars(foundRingW, foundRingD);
    const foundShear = girderDesign(foundRingW, foundRingD, dFbEffMm, V_fbAtD_kN, T_tor_ring * ratioFound, loadFound_kN / (Math.PI * D0), fckFound,
      (fbBotPick.astProvCm2 * 10000) / (foundRingW * dFbEffMm), 0, 12);
    const V_fb_kN = r1(V_fbAtD_kN + 1.6 * ((T_tor_ring * ratioFound) / (foundRingW / 1000)));

    // =======================================================================
    // SECTION 7.0 — INDEPENDENT EXTERNAL RCC STAIRCASE TOWER (M25, LSM)
    // =======================================================================
    const stairWidthMm = 1000;
    const waistMm = 120;
    const rlBalconyM = r2(stagingM + Hcone);
    const rlRoofM = r2(stagingM + Hcone + Hcyl);
    // Flights that land exactly on the balcony and on the roof, and what each landing beam rests on
    const stairShape = { D_in, D0, balcW, balcThickMm, tWallTop, tWallBot, tConeTop, tConeBot, coneAngleDeg, botRingW, botRingD, topRingW, stagingM, nCols, rlBalconyM, rlRoofM, stairWidthMm };
    let stair = Bars.stairLayout(stairShape);
    const nFlightsToBalc = stair.nToBalcony, nFlightsBalcToRoof = stair.nToRoof, nFlights = stair.flights.length;
    const riserMm = stair.flights[0].riserMm;
    const treadMm = 262;
    const stairSpanM = r3(Math.max(2.6, Math.min(3.4, Lb_cc)));
    const landingSpanM = 1.15;
    const dlFlight = 5.5, llFlight = 3.0; // kN/m2
    const MuFlight_kNm = r2(1.5 * ((dlFlight + llFlight) * stairSpanM * stairSpanM / 8 - 3.0 * landingSpanM * landingSpanM / 2));
    const astFlight = r2((MuFlight_kNm * 1e6) / (0.87 * fy * 0.80 * (waistMm - 35)) / 100);
    const flightBarPick = pickBarCount(astFlight, 7, 10, 12);

    // Staircase columns (2 Nos) & sloped footings
    const loadPerLanding_kN = r1(((dlFlight + llFlight) * stairSpanM / 2 + 6.0 * landingSpanM + 1.0) * 2);
    const nLandingsPerCol = Math.ceil(nFlights / 2);
    // Held at every second landing: least eccentricity and the added moment of a slender column (IS 456 Cl. 25.4, 39.7.1);
    // 50 mm wider at a time until that is carried
    const stairLe = (2 * Math.max(...stair.flights.map((x) => x.risers * x.riserMm))) / 1000;
    let stairColDiaMm = 300, stairColBars = null, wtStairCol_kN = 0, stairColLoad_kN = 0, stairMu = 0, stairColCap = 0;
    for (; ; stairColDiaMm += 50) {
      const D = stairColDiaMm / 1000, ld = stairLe / D;
      const dia = 8 * barAreaCm2(12) * 100 >= 0.008 * (Math.PI * stairColDiaMm * stairColDiaMm) / 4 ? 12 : 16;
      stairColBars = { nos: 8, dia, astProvCm2: r2(8 * barAreaCm2(dia)) };
      wtStairCol_kN = r1((Math.PI * D * D / 4) * (rlRoofM + foundingFromMadeUpM) * 25);
      stairColLoad_kN = r1(loadPerLanding_kN * nLandingsPerCol + wtStairCol_kN);
      stairMu = 1.5 * stairColLoad_kN * (Math.max(0.02, stairLe / 500 + D / 30) + (ld > 12 ? (D * ld * ld) / 2000 : 0));
      stairColCap = columnMoment(stairColDiaMm, fckFound, fy, 8, dia, 1.5 * stairColLoad_kN);
      if (stairMu <= stairColCap || stairColDiaMm >= 500) break;
    }
    const stairFootingAreaM2 = r2((stairColLoad_kN * 1.03) / sbcKpa);
    const stairFootingSizeM = r2(Math.max(1.4, ceilTo(Math.sqrt(stairFootingAreaM2), 0.05)));
    const stairFootQ_kPa = r2(stairColLoad_kN / (stairFootingSizeM * stairFootingSizeM));
    const stairFootCantM = r2((stairFootingSizeM - stairColDiaMm / 1000) / 2);
    const MuStairFoot_kNm = r2(1.5 * stairFootQ_kPa * stairFootingSizeM * stairFootCantM * stairFootCantM / 2);
    const dStairFootReqMm = Math.sqrt((MuStairFoot_kNm * 1e6) / (Ru_lim_Found * stairColDiaMm));
    // Thick enough also against its column pushing through and against shear at d (IS 456 Cl. 31.6.1, 34.2.4.1)
    let stairFootThickMm = Math.max(400, ceilTo(dStairFootReqMm + 80, 50)), stairTauPunch = 9, stairTauV = 9;
    for (; stairFootThickMm <= 1200; stairFootThickMm += 50) {
      const d = stairFootThickMm - 60, rp = (stairColDiaMm + d) / 2, slope = (x) => Math.max(90, d - ((stairFootThickMm - 150) * Math.max(0, x)) / (stairFootCantM * 1000));
      stairTauPunch = r3((1.5 * (stairColLoad_kN - stairFootQ_kPa * Math.PI * (rp / 1000) ** 2) * 1000) / (2 * Math.PI * rp * slope(d / 2)));
      const dv = slope(d), bv = Math.min(stairFootingSizeM * 1000, stairColDiaMm + 2 * d);
      stairTauV = r3((1.5 * stairFootQ_kPa * stairFootingSizeM * Math.max(0, stairFootCantM - d / 1000) * 1000) / (bv * dv));
      if (stairTauPunch <= tauPunchMax && stairTauV <= tauC_IS456(0.15, fckFound)) break;
    }
    const stairSafe = stairMu <= stairColCap && stairFootThickMm <= 1200 && stairFootQ_kPa <= sbcKpa;
    // The footings stand clear of the raft (100 mm between them): on soft ground or under a high tank the raft reaches out so
    // far that the staircase has to go further out than the edge of the balcony. Its heights and loads stay the same.
    const footSide = Math.max(0, (D0 / 2) * Math.sin(Math.PI / nCols) - stairFootingSizeM / 2);
    const minAxisM = stairFootingSizeM / 2 + Math.sqrt(Math.max(0, Math.pow(raftOuterD / 2 + 0.10, 2) - footSide * footSide));
    if (minAxisM > stair.axisM) stair = Bars.stairLayout(Object.assign({ minAxisM: ceilTo(minAxisM, 0.01) }, stairShape));
    const stairOutM = stair.outM;

    // =======================================================================
    // SECTION 8.0 — AUTO PIPE SIZING, EXACT CONCRETE BOQ & TRUE BAR-BY-BAR BBS
    // =======================================================================
    const pipes = sizeTankPipes(capKl), given = params.pipes || {}; // given: the sizes for the flows of the network
    ['inletMm', 'outletMm', 'overflowMm', 'scourMm'].forEach((k) => { if (Number(given[k]) > 0) { pipes[k] = STD_PIPES.find((d) => d >= Number(given[k])) || 700; pipes.byFlow = true; } });

    // Exact Element Concrete Volumes (m3)
    const c_topDome = r2(2 * Math.PI * RmTopDome * (hTopDomeIn + tTopDome / 2000) * ((tTopDome + tTopDomeEdge * 0.25) / 1250));
    const c_topRing = r2(Math.PI * D_cl_top * (topRingW / 1000) * (topRingD / 1000));
    const c_cylWall = r2(Math.PI * ((D_cl_top + D_cl_bot) / 2) * Hcyl * tWallAvgM);
    const c_balc = r2(Math.PI * (D_cl_top + balcW) * balcW * (balcThickMm / 1000));
    const c_cone = r2(Math.PI * ((D_cl_bot + D0) / 2) * coneSlantM * tConeAvgM);
    const c_botDome = r2(2 * Math.PI * RmBotDome * hBotDomeMean * ((tBotDome + tBotDomeEdge * 0.3) / 1300));
    const c_botRing = r2(Math.PI * D0 * (botRingW / 1000) * (botRingD / 1000));
    const c_cols = r2(nCols * (Math.PI * colDiaM * colDiaM / 4) * colTotalLenM);
    const c_braces = r2(nCols * nBraceTiers * (braceW / 1000) * (braceD / 1000) * braceClearSpanM);
    // Tapered annular raft volume (trapezoidal cross section from raftThickMm at ring beam to raftEdgeThickMm at edges)
    const tRaftAvgM = (raftThickMm + raftEdgeThickMm) / 2000;
    const c_raft = r2(raftAreaM2 * tRaftAvgM);
    const c_foundRing = r2(Math.PI * D0 * (foundRingW / 1000) * ((foundRingD - raftThickMm * 0.5) / 1000));
    const c_pcc = r2((raftAreaM2 + 2 * stairFootingSizeM * stairFootingSizeM) * 0.10);
    const c_stairFlights = r2(nFlights * (stairSpanM * (stairWidthMm / 1000) * (waistMm / 1000) * 1.45 + 1.15 * 1.15 * (waistMm / 1000)) + stairOutM * (stairWidthMm / 1000) * (waistMm / 1000));
    const c_stairBeamsColsFoot = r2(
      2 * (Math.PI * 0.15 * 0.15) * (rlRoofM + foundingFromMadeUpM)
      + Object.values(stair.beams).reduce((sum, b) => sum + b.nos * b.lenM, 0) * 0.25 * 0.30
      + 2 * stairFootingSizeM * stairFootingSizeM * ((stairFootThickMm + 150) / 2000)
    );
    const c_stair = r2(c_stairFlights + c_stairBeamsColsFoot);

    // Stirrups of one span of each beam between the columns, and the top bars of the ring girder: the sheets draw these
    const foundStirrups = foundShear.stirrups;
    const girderStirrups = ringShear.stirrups;
    const girderTop = Bars.ringGirderTopBars(ringTopPick.nos, Lb_cc);

    const components = [
      { id: 'C1',  name: 'Top Spherical Dome',           grade: tankGrade,  size: `t=${tTopDome}→${tTopDomeEdge}mm, R=${RmTopDome}m, Rise=${hTopDomeIn}m`, bar: `Ø${topDomeBars.dia}@${topDomeBars.spacingMm} B/W + ${topDomeEdgeHoopNos}-Ø10 edge`, concM3: c_topDome, steelKg: 0 },
      { id: 'C2',  name: 'Top Ring Beam (B1)',           grade: tankGrade,  size: `${topRingW}×${topRingD} mm @ Ø${D_cl_top}m`, bar: `${topRingPick.nos}-Ø${topRingPick.dia} + Ø8@200`, concM3: c_topRing, steelKg: 0 },
      { id: 'C3',  name: 'Cylindrical Tank Wall (5-Band)', grade: tankGrade, size: `t=${tWallTop}→${tWallBot}mm, H=${Hcyl}m, Ø${D_in}m`, bar: `5 Bands ${[...new Set(wallBands.map((b) => b.hoopDiaMm))].sort((a, b) => a - b).map((x) => `Ø${x}`).join('/')} + Ø${wallVertInnerBot.dia}@${wallVertInnerBot.spacingMm} vert`, concM3: c_cylWall, steelKg: 0 },
      { id: 'C4',  name: 'Balcony & Ring Beam (B2)',     grade: tankGrade,  size: `W=1.0m, t=${balcThickMm}mm`, bar: `${b2HoopPick.nos}-Ø${b2HoopPick.dia} hoops + Ø12@180 rad`, concM3: c_balc, steelKg: 0 },
      { id: 'C5',  name: `Conical Wall (${coneAngleDeg}°)`, grade: tankGrade, size: `t=${tConeTop}→${tConeBot}mm, H=${Hcone}m`, bar: `${coneHoopPick.nos}-Ø${coneHoopPick.dia} hoops + Ø${coneMeridInner.dia}@${coneMeridInner.spacingMm}`, concM3: c_cone, steelKg: 0 },
      { id: 'C6',  name: 'Bottom Spherical Dome',        grade: tankGrade,  size: `t=${tBotDome}→${tBotDomeEdge}mm, R=${RmBotDome}m, Rise=${hBotDomeMean}m`, bar: `Ø${botDomeBars.dia}@${botDomeBars.spacingMm} B/W + ${botDomeEdgeRad.nos}-Ø${botDomeEdgeRad.dia} edge`, concM3: c_botDome, steelKg: 0 },
      { id: 'C7',  name: 'Bottom Circular Ring Girder',  grade: tankGrade,  size: `${botRingW}×${botRingD} mm @ Ø${D0}m`, bar: `${ringTopPick.nos}-Ø${ringTopPick.dia}T / ${ringBotPick.nos}-Ø${ringBotPick.dia}B + Ø${ringStirrDia}`, concM3: c_botRing, steelKg: 0 },
      { id: 'C8',  name: `Staging Columns (${nCols} Nos)`, grade: tankGrade, size: `Ø${colDiaMm}mm × ${colTotalLenM}m`, bar: `${colBarPick.nos}-Ø${colBarPick.dia} + Ø${ties.dia}@${ties.endMm}/${ties.midMm} rings`, concM3: c_cols, steelKg: 0 },
      { id: 'C9',  name: `Staging Braces (${nBraceTiers} Tiers)`, grade: tankGrade, size: `${braceW}×${braceD} mm (span ${braceClearSpanM}m)`, bar: `${braceBarPick.nos}-Ø${braceBarPick.dia} T&B + Ø${braceStirrDia}@${braceStirrups.endMm}/${braceStirrups.midMm}`, concM3: c_braces, steelKg: 0 },
      { id: 'C10', name: 'Tapered Annular Raft Slab',    grade: foundGrade, size: `OD ${raftOuterD}m / ID ${raftInnerD}m, t=${raftThickMm}→${raftEdgeThickMm}mm`, bar: `${raftRadPick.nos}-Ø${raftRadPick.dia}@${raftRadPick.spacingMm} rad + Ø12 hoops`, concM3: c_raft, steelKg: 0 },
      { id: 'C11', name: 'Foundation Ring Beam',         grade: foundGrade, size: `${foundRingW}×${foundRingD} mm @ Ø${D0}m`, bar: `${fbBotPick.nos}-Ø${fbBotPick.dia}B / ${fbTopPick.nos}-Ø${fbTopPick.dia}T + ${foundShear.legs}L-Ø${foundShear.dia}`, concM3: c_foundRing, steelKg: 0 },
      { id: 'C12', name: `External RCC Staircase (${nFlights} Flt)`, grade: foundGrade, size: `W=${stairWidthMm}mm, Waist=${waistMm}mm, 2×Ø${stairColDiaMm} Col`, bar: `${flightBarPick.nos}-Ø${flightBarPick.dia} main + B1–B5 + ${stairFootingSizeM}m ftg`, concM3: c_stair, steelKg: 0 }
    ];

    // Grade-wise Concrete Summary
    const concM30 = r2(components.filter((c) => c.grade === tankGrade).reduce((s, c) => s + c.concM3, 0));
    const concM25 = r2(components.filter((c) => c.grade === foundGrade).reduce((s, c) => s + c.concM3, 0));
    const totalConcM3 = r2(concM30 + concM25);

    // W-INT-2 (IS 1893 Pt 2 Cl. 4.11): If autoRaiseFreeboard is enabled and sloshing wave exceeds freeboard,
    // automatically raise freeboard in 5 cm steps to >= sloshingWaveM and re-design (again while the wider tank's wave is still higher) so every element & drawing stays consistent!
    if (autoRaiseFreeboard && !sloshingSafe && (p._fbRaisedPass || 0) < 5 && sloshingWaveM > freeboard) {
      const raisedFb = r2(Math.ceil(sloshingWaveM / 0.05) * 0.05);
      if (raisedFb > freeboard && raisedFb <= 2.5) {
        const raisedDes = designOnce(Object.assign({}, p, { freeboardM: raisedFb, _fbRaisedPass: (p._fbRaisedPass || 0) + 1 }));
        if (raisedDes && raisedDes.geometry) raisedDes.geometry.freeboardAutoRaisedFrom = freeboard;
        return raisedDes;
      }
    }

    // Comprehensive Engineering Warnings (catching EVERY real-world deficiency!)
    const warnings = [], warn = (hi, en) => warnings.push({ hi, en }); // the screen shows them in the language of the app, the report in English
    limited.forEach(([hi, en, asked, used, unit]) => warn(`${hi}: ${asked} ${unit} माँगा, डिज़ाइन ${used} ${unit} पर हुआ — यह डिज़ाइन आपकी माँग का नहीं है।`, `${en}: ${asked} ${unit} was asked for, the design is for ${used} ${unit}: it is not the design you asked for.`));
    if (sbcKpa < 50) warn(`SBC ${sbcKpa} kN/m² बहुत कम है — राफ्ट के साथ पाइल नींव या मिट्टी सुधार की जाँच कराएँ।`, `SBC ${sbcKpa} kN/m² is very low: have piles or ground improvement checked along with the raft.`);
    const worstBand = wallBands.find((b) => !b.crackSafe) || maxWallBand;
    if (!wallCrackSafe) warn(`IS 3370 वॉल टेंशन/क्रैक (${worstBand.sigmaC_Mpa} MPa, w_cr=${worstBand.wcrMm} mm) सीमा ${sigmaCt} MPa / 0.20 mm से अधिक, पानी की गहराई ${r1(worstBand.zToMm / 1000)} m पर — क्षमता घटाएँ या दो टंकियाँ लें।`, `Wall tension / crack to IS 3370 (${worstBand.sigmaC_Mpa} MPa, w_cr = ${worstBand.wcrMm} mm) above the limit of ${sigmaCt} MPa / 0.20 mm at ${r1(worstBand.zToMm / 1000)} m of water: reduce the capacity or take two tanks.`);
    if (!swdWithinCpheeo) warn(`CPHEEO 2024 Table 2.7 S.No. 12: SWD (${swd} m) > अधिकतम अनुशंसित सीमा ${cpheeoMaxSwdM} m (${capKl} KL टैंक हेतु)।`, `CPHEEO 2024 Table 2.7 S.No. 12: SWD (${swd} m) > recommended maximum of ${cpheeoMaxSwdM} m (for a tank of ${capKl} KL).`);
    if (!sloshingSafe) warn(`IS 1893 Pt 2 स्लॉशिंग वेव ऊँचाई d_max = ${sloshingWaveM} m > Freeboard ${freeboard} m — Freeboard बढ़ाकर ≥${r2(sloshingWaveM + 0.1)} m करें या टॉप डोम अपलिफ्ट चेक करें।`, `IS 1893 Pt 2: sloshing wave d_max = ${sloshingWaveM} m > freeboard ${freeboard} m: raise the freeboard to ≥ ${r2(sloshingWaveM + 0.1)} m or check the top dome for uplift.`);
    if (!hydroSafe) warn(`हाइड्रोडायनामिक दाब (${hydroPct}%) > 33.3% हाइड्रोस्टैटिक — वॉल सरिया बढ़ाएँ।`, `Hydrodynamic pressure (${hydroPct}%) > 33.3% of the hydrostatic one: more wall steel is needed.`);
    if (!colSafe) warn(`कॉलम: क्षमता का ${Math.round(colUse * 100)}% लग रहा है, लीवर्ड भार ${Pu_leeward_kN} kN (सीमा ${Pu_colCap_kN} kN) — कॉलम व्यास बढ़ाएँ।`, `Columns: ${Math.round(colUse * 100)}% of the capacity is used, leeward load ${Pu_leeward_kN} kN (limit ${Pu_colCap_kN} kN): increase the column diameter.`);
    if (!colShearSafe) warn(`कॉलम के छल्ले Ø${ties.dia} @ ${ties.endMm} काफ़ी नहीं — कॉलम व्यास बढ़ाएँ।`, `Column rings Ø${ties.dia} @ ${ties.endMm} are not enough for shear / confinement: increase the column diameter.`);
    if (!jointSafe) warn(`ब्रेस-कॉलम जोड़ का शीयर ${tauJoint} MPa > ${tauJointMax} MPa — कॉलम व्यास बढ़ाएँ।`, `Shear at the brace-column joint ${tauJoint} MPa > ${tauJointMax} MPa (IS 13920): increase the column diameter.`);
    if (!braceSafe) warn(`ब्रेस ${braceW}×${braceD} mm: शीयर ${Vu_brace_kN} kN या IS 13920 की नाप की सीमा पूरी नहीं।`, `Brace ${braceW}×${braceD} mm: the shear of ${Vu_brace_kN} kN or the size limits of IS 13920 are not met.`);
    if (!domeSafe) warn(`गुंबद का दबाव या बकलिंग सीमा से बाहर: ऊपर FOS ${fosBuckleTop}, नीचे FOS ${fosBuckleBot}।`, `Compression or buckling of a dome beyond its limit: FOS ${fosBuckleTop} at the top, ${fosBuckleBot} at the bottom.`);
    if (!punchSafe) warn(`राफ्ट पंचिंग शीयर ${tauPunch} MPa > ${tauPunchMax} MPa — राफ्ट मोटाई बढ़ाएँ।`, `Punching shear of the raft ${tauPunch} MPa > ${tauPunchMax} MPa: increase the raft thickness.`);
    if (!stabilitySafe) warn(`पलटने का FOS ${fosOver}, खिसकने का FOS ${fosSlide}; कम से कम 1.5 चाहिए।`, `FOS against overturning ${fosOver}, against sliding ${fosSlide}; at least 1.5 is needed.`);
    if (!foundShear.ok) warn(`नींव की रिंग बीम: शीयर + मरोड़ ${foundShear.tauVe} MPa (सीमा ${foundShear.tauMax})।`, `Foundation ring beam: shear + torsion ${foundShear.tauVe} MPa (limit ${foundShear.tauMax}).`);
    if (!stairSafe) warn(`सीढ़ी के कॉलम या फ़ुटिंग की क्षमता कम है।`, 'The column or the footing of the staircase is not strong enough.');
    if (waterBelowGlM > 0) warn(`भूजल ज़मीन से कम से कम ${waterBelowGlM} m नीचे रहे, नहीं तो खाली टंकी में floatation का FOS 1.25 से कम होगा (IS 3370-1 Cl. 8). भूजल का स्तर app को मालूम नहीं।`, `Ground water has to stay at least ${waterBelowGlM} m below ground, or the FOS against floatation of the empty tank is below 1.25 (IS 3370-1 Cl. 8). The level of the ground water is not known to the app.`);
    if (!scwbSafe) warn(`IS 13920 Strong-Column Weak-Beam अनुपात ${scwbRatio} < 1.4 — कॉलम सेक्शन/सरिया बढ़ाएँ।`, `IS 13920 strong column, weak beam: ratio ${scwbRatio} < 1.4: increase the column section or its steel.`);
    if (!coneSafe) warn(`शंकु दीवार का रिंग तनाव सीमा से अधिक: ऊपर ${coneStressMpa} MPa (सीमा ${sigmaCt}), नीचे ${T_coneEdge} kN/m — staging व्यास बढ़ाएँ।`, `Hoop tension of the conical wall beyond its limit: ${coneStressMpa} MPa at the top (limit ${sigmaCt}), ${T_coneEdge} kN/m at the bottom: increase the staging diameter.`);
    if (!balcCantSafe) warn('बालकनी का ऊपरी सरिया खड़े भूकंप में कम है।', 'The top steel of the balcony is short in a vertical earthquake.');
    if (!balconySafe) warn(`बालकनी रिंग का तनाव ${b2StressMpa} MPa > ${sigmaCt} MPa।`, `Tension of the balcony ring ${b2StressMpa} MPa > ${sigmaCt} MPa.`);
    if (!ringSafe) warn(`नीचे की रिंग बीम: तनाव ${ringStressMpa} MPa (सीमा ${sigmaCt}), शीयर + मरोड़ ${ringShear.tauVe} MPa (सीमा ${ringShear.tauMax}) — staging व्यास बढ़ाएँ।`, `Bottom ring girder: tension ${ringStressMpa} MPa (limit ${sigmaCt}), shear + torsion ${ringShear.tauVe} MPa (limit ${ringShear.tauMax}): increase the staging diameter.`);
    if (!bearingStaticSafe) warn(`राफ्ट स्टैटिक दाब ${qStatic_kPa} kPa > SBC ${sbcKpa} kPa — राफ्ट चौड़ाई बढ़ाएँ।`, `Static pressure under the raft ${qStatic_kPa} kPa > SBC ${sbcKpa} kPa: widen the raft.`);
    if (!bearingCombinedSafe) warn(`राफ्ट संयुक्त दाब (EQ/Wind) ${qMaxSeis_kPa} kPa > ${bearingRise}×SBC (${r1(sbcKpa * bearingRise)} kPa) — राफ्ट चौड़ाई बढ़ाएँ।`, `Combined pressure under the raft (EQ/Wind) ${qMaxSeis_kPa} kPa > ${bearingRise}×SBC (${r1(sbcKpa * bearingRise)} kPa): widen the raft.`);
    if (!upliftSafe) warn(`राफ्ट न्यूनतम दाब ${Math.min(qMinSeis_kPa, qMinEmpty_kPa)} kPa < 0 (टैंक खाली/भूकंप में अपलिफ्ट) — राफ्ट व्यास बढ़ाएँ।`, `Least pressure under the raft ${Math.min(qMinSeis_kPa, qMinEmpty_kPa)} kPa < 0 (uplift with the tank empty / in an earthquake): increase the raft diameter.`);
    if (!raftShearSafe) warn(`राफ्ट वन-वे शीयर ${tauV_raft} MPa > τ_c ${tauC_raft} MPa — राफ्ट मोटाई बढ़ाएँ।`, `One-way shear of the raft ${tauV_raft} MPa > τ_c ${tauC_raft} MPa: increase the raft thickness.`);

    // =======================================================================
    // EVERY CHECK, WITH ITS VALUE, ITS LIMIT AND ITS CLAUSE. The result comes from the two numbers here and from nowhere
    // else; the report, the screen and the drawing all show this list
    // =======================================================================
    const checkRows = [];
    const row = (key, hi, en, value, op, limit, unit, clause, digits = 2) => {
      const pass = Number.isFinite(value) && Number.isFinite(limit) && (op === '<=' ? value <= limit : value >= limit);
      // Shown so that a value just past its limit never looks equal to it
      let d = digits; while (!pass && d < 5 && Number(value).toFixed(d) === Number(limit).toFixed(d)) d += 1;
      checkRows.push({ key, hi, en, value: Number.isFinite(value) ? Number(value.toFixed(d)) : null, op, limit: Number.isFinite(limit) ? Number(limit.toFixed(d)) : null, unit, clause, pass });
    };
    const worstSigma = Math.max(...wallBands.map((b) => b.sigmaC_Mpa)), C456 = 'IS 456 Cl. ', C139 = 'IS 13920 Cl. ', C1893 = 'IS 1893-2 Cl. ';
    const CT = 'IS 3370-2:2009 Table 1'; // the 2021 edition limits the crack only; the older limit on the concrete is kept as well
    row('inputsAsAsked', 'माँग के जो मान बदलने पड़े', 'Values asked for that had to be changed', limited.length, '<=', 0, '', 'WaterLite', 0);
    row('inputsAsAsked', 'क्षमता, माँग के मुकाबले', 'Capacity against the one asked for', (actualCapKl / capKl) * 100, '>=', 99, '%', 'WaterLite', 1);
    row('wallCrackSafe', 'दीवार: कंक्रीट में तनाव', 'Wall: tension in the concrete', worstSigma, '<=', sigmaCt, 'MPa', CT);
    row('wallCrackSafe', 'दीवार: दरार की चौड़ाई', 'Wall: crack width', maxWallCrackMm, '<=', 0.20, 'mm', 'IS 3370-2:2021 Cl. 4.4.3, Annex B', 3);
    row('swdWithinCpheeo', 'पानी की गहराई', 'Depth of water', swd, '<=', cpheeoMaxSwdM, 'm', 'CPHEEO 2024 Table 2.7 (12)');
    row('hydroSafe', 'भूकंप में पानी का दाब, स्थिर दाब के मुकाबले', 'Hydrodynamic pressure against the static one', hydroPct, '<=', 33.3, '%', 'IS 1893-2 Cl. 4.10.2; 33 %: IITK-GSDMA', 1);
    row('sloshingSafe', 'पानी की लहर, freeboard के मुकाबले', 'Sloshing wave against the freeboard', sloshingWaveM, '<=', freeboard, 'm', C1893 + '4.11');
    row('domeSafe', 'ऊपर का गुंबद: दबाव', 'Top dome: compression', topDomeStressMpa, '<=', sigmaCc, 'MPa', 'IS 456 Annex B, Table 21');
    row('domeSafe', 'नीचे का गुंबद: दबाव', 'Bottom dome: compression', botDomeStressMpa, '<=', sigmaCc, 'MPa', 'IS 456 Annex B, Table 21');
    row('domeSafe', 'ऊपर का गुंबद: बकलिंग FOS', 'Top dome: buckling, factor of safety', fosBuckleTop, '>=', 2.5, '', 'IS 2210 Cl. 9.4', 1);
    row('domeSafe', 'नीचे का गुंबद: बकलिंग FOS', 'Bottom dome: buckling, factor of safety', fosBuckleBot, '>=', 2.5, '', 'IS 2210 Cl. 9.4', 1);
    row('coneSafe', 'शंकु, ऊपर: कंक्रीट में तनाव', 'Cone, top: tension in the concrete', coneStressMpa, '<=', sigmaCt, 'MPa', CT);
    row('coneSafe', 'शंकु, नीचे: कंक्रीट में तनाव', 'Cone, bottom: tension in the concrete', T_coneEdge / tConeBot, '<=', sigmaCt, 'MPa', CT);
    row('coneSafe', 'शंकु, नीचे: रिंग तनाव, छल्लों की ताकत के मुकाबले', 'Cone, bottom: hoop tension against what its hoops carry', T_coneEdge, '<=', coneHoopCap_kNm, 'kN/m', 'IS 3370-2:2021 Table 2', 1);
    row('coneSafe', 'शंकु के छल्ले', 'Cone: hoops provided', coneHoopPick.astProvCm2, '>=', coneTotalHoopAst, 'cm²', 'IS 3370-2:2021 Table 2, 130 MPa', 1);
    row('coneSafe', 'शंकु का खड़ा सरिया, पानी की तरफ़', 'Cone: sloping bars, water face', coneMeridInner.astProvCm2PerM, '>=', Math.max(astConeMin, M_coneEdge >= 0 ? astConeEdge : 0), 'cm²/m', 'IS 3370-2:2021 Cl. 8.1.1, Table 2, 5');
    row('coneSafe', 'शंकु का खड़ा सरिया, बाहर की तरफ़', 'Cone: sloping bars, outer face', coneMeridOuter.astProvCm2PerM, '>=', Math.max(astConeMin, M_coneEdge < 0 ? astConeEdge : 0), 'cm²/m', 'IS 3370-2:2021 Cl. 8.1.1, Table 2, 5');
    row('domeSafe', 'नीचे का गुंबद: किनारे का सरिया', 'Bottom dome: bars at the edge', botDomeEdgeRad.astProvCm2PerM, '>=', astBDEdge, 'cm²/m', 'IS 3370-2:2021 Cl. 8.1.1, Table 2, 5');
    row('balconySafe', 'बालकनी रिंग: कंक्रीट में तनाव', 'Balcony ring: tension in the concrete', b2StressMpa, '<=', sigmaCt, 'MPa', CT);
    row('balconySafe', 'बालकनी रिंग के छल्ले', 'Balcony ring: hoops provided', b2HoopPick.astProvCm2, '>=', astB2Req, 'cm²', 'IS 3370-2:2021 Table 2, 130 MPa', 1);
    row('balconySafe', 'बालकनी: खड़े भूकंप में bending', 'Balcony: bending in a vertical earthquake', balcQuakeM_kNm, '<=', (barAreaCm2(12) * (1000 / 180) * 100 * sigmaSt * jWsm * (balcThickMm - 51)) / 1e6, 'kNm/m', 'IS 1893-1 Cl. 7.12.2.2');
    row('ringSafe', 'नीचे की रिंग बीम: कंक्रीट में तनाव', 'Ring girder: tension in the concrete', ringStressMpa, '<=', sigmaCt, 'MPa', CT);
    row('ringSafe', 'रिंग बीम: shear + मरोड़', 'Ring girder: shear + torsion', ringShear.tauVe, '<=', ringShear.tauMax, 'MPa', C456 + '41.3, Table 20');
    row('ringSafe', 'रिंग बीम: shear + मरोड़, चलते भार पर', 'Ring girder: shear + torsion at working load', tauV_ring, '<=', { 25: 1.9, 30: 2.2, 35: 2.3, 40: 2.5 }[fckTank] || 1.9, 'MPa', 'IS 456 Annex B, Table 24');
    row('ringSafe', 'रिंग बीम के stirrups', 'Ring girder: stirrups provided', ringShear.provMm2PerM, '>=', ringShear.needMm2PerM, 'mm²/m', C456 + '41.4.3', 0);
    row('ringSafe', 'रिंग बीम का ऊपर का सरिया', 'Ring girder: top bars', ringTopPick.astProvCm2, '>=', astRingTop, 'cm²', 'IS 3370-2:2021 Table 2, 130 MPa', 1);
    row('ringSafe', 'रिंग बीम का नीचे का सरिया', 'Ring girder: bottom bars', ringBotPick.astProvCm2, '>=', astRingBot, 'cm²', 'IS 3370-2:2021 Table 2, 130 MPa', 1);
    row('colSafe', 'कॉलम: भार + bending, क्षमता के मुकाबले', 'Column: load + bending against its capacity', colUse * 100, '<=', 100, '%', C456 + '39.5, 39.7.1, 25.4', 0);
    row('colSafe', 'कॉलम पर भार', 'Column: greatest load', Pu_leeward_kN, '<=', Pu_colCap_kN, 'kN', C456 + '39.3', 0);
    row('colSafe', 'कॉलम पर दबाव, भूकंप में', 'Column: compression in an earthquake', colAxialMpa, '<=', colAxialMax, 'MPa', C139 + '7.1');
    row('colSafe', 'कॉलम का व्यास', 'Column: diameter', colDiaMm, '>=', colMinMm, 'mm', C1893 + '8.1.1 a', 0);
    row('colSafe', 'कॉलम की खुली ऊँचाई ÷ व्यास', 'Column: clear height ÷ diameter', (clearPanelH * 1000) / colDiaMm, '<=', 10, '', C1893 + '8.1.1 b', 1);
    row('colShearSafe', 'कॉलम का shear', 'Column: shear', Vu_col_kN, '<=', ringShearCap(ties.dia, ties.midMm), 'kN', C139 + '7.5; ' + C456 + '40', 0);
    row('colShearSafe', 'कॉलम के छल्लों की दूरी, जोड़ के पास', 'Column: ring spacing near the joints', ties.endMm, '<=', Math.min(ringEndMax, (barAreaCm2(ties.dia) * 100) / ringPerMm), 'mm', C139 + '7.6.1 (Amd. 1), 8.1', 0);
    row('scwbSafe', 'कॉलम की ताकत ÷ ब्रेस की ताकत', 'Column strength ÷ brace strength', scwbRatio, '>=', SCWB_MIN, '', C139 + '7.2.1');
    row('jointSafe', 'ब्रेस-कॉलम जोड़ का shear', 'Brace-column joint: shear', tauJoint, '<=', tauJointMax, 'MPa', C139 + '9.1');
    row('jointSafe', 'कॉलम का व्यास ÷ ब्रेस का सरिया', 'Column diameter ÷ brace bar', colDiaMm / braceBarPick.dia, '>=', 20, '', C139 + '7.1.1', 1);
    row('braceSafe', 'ब्रेस की bending', 'Brace: bending', Mu_brace_kNm, '<=', Mb_cap_kNm, 'kNm', C456 + '38; ' + C139 + '6.2', 1);
    row('braceSafe', 'ब्रेस का shear, सिरों पर', 'Brace: shear at the ends', Vu_brace_kN, '<=', braceShearCap(braceStirrDia, braceStirrups.endMm), 'kN', C139 + '6.3.3, 6.3.4', 0);
    row('braceSafe', 'ब्रेस का shear, बीच में', 'Brace: shear in the middle', Vu_brace_kN, '<=', braceShearCap(braceStirrDia, braceStirrups.midMm), 'kN', C139 + '6.3.3, 6.3.4', 0);
    row('braceSafe', 'ब्रेस के छल्लों की दूरी, सिरों पर', 'Brace: stirrup spacing at the ends', braceStirrups.endMm, '<=', braceEndMax * 1000, 'mm', C139 + '6.3.5 (Amd. 1)', 0);
    row('braceSafe', 'ब्रेस की चौड़ाई', 'Brace: width', braceW, '>=', Math.max(200, (braceClearSpanM * 1000) / 30), 'mm', C139 + '6.1.2; ' + C1893 + '8.1.2 a', 0);
    row('braceSafe', 'ब्रेस की चौड़ाई ÷ गहराई', 'Brace: width ÷ depth', braceW / braceD, '>=', 0.3, '', C139 + '6.1.1');
    row('braceSafe', 'ब्रेस का सरिया, सबसे ज़्यादा', 'Brace: bars, at most', (braceBarPick.astProvCm2 * 10000) / (braceW * dBraceEffMm), '<=', 2.5, '%', C139 + '6.2.2');
    row('braceSafe', 'ब्रेस के सरियों के बीच जगह', 'Brace: gap between bars', (braceW - 100 - braceBarPick.nos * braceBarPick.dia) / Math.max(1, braceBarPick.nos - 1), '>=', Math.max(25, braceBarPick.dia), 'mm', C456 + '26.3.2', 0);
    row('braceSafe', 'दो ब्रेस के बीच ऊँचाई', 'Height between braces', clearPanelH + braceD / 1000, '<=', 6, 'm', 'IS 11682 Cl. 7.2.1');
    row('bearingSafe', 'मिट्टी पर दाब, रोज़ का', 'Soil pressure, every day', qStatic_kPa, '<=', sbcKpa, 'kPa', 'IS 11682 Cl. 7.3; SBC', 1);
    row('bearingSafe', 'मिट्टी पर दाब, भूकंप या हवा में', 'Soil pressure with earthquake or wind', qMaxSeis_kPa, '<=', sbcKpa * bearingRise, 'kPa', 'IS 1893-1 Cl. 6.3.5.2, Table 1', 1);
    row('upliftSafe', 'सबसे कम दाब, टंकी भरी', 'Least soil pressure, tank full', qMinSeis_kPa, '>=', 0, 'kPa', 'IS 11682 Cl. 7.3.3', 1);
    row('upliftSafe', 'सबसे कम दाब, टंकी खाली', 'Least soil pressure, tank empty', qMinEmpty_kPa, '>=', 0, 'kPa', 'IS 11682 Cl. 7.3.3', 1);
    row('stabilitySafe', 'पलटने का FOS', 'Overturning, factor of safety', fosOver, '>=', 1.5, '', 'IS 1904 Cl. 17.1.2');
    row('stabilitySafe', 'खिसकने का FOS', 'Sliding, factor of safety', fosSlide, '>=', 1.5, '', 'IS 1904 Cl. 17.1.1');
    row('raftShearSafe', 'राफ्ट का shear', 'Raft: one-way shear', tauV_raft, '<=', tauC_raft, 'MPa', C456 + '34.2.4.1, Table 19', 3);
    row('raftBendSafe', 'राफ्ट, बाहरी हिस्सा: bending', 'Raft, outer part: bending', 1.5 * M_raftOut_kNm, '<=', raftCapOut, 'kNm/m', C456 + '34.2.3, 38', 1);
    row('raftBendSafe', 'राफ्ट, अंदर का हिस्सा: bending', 'Raft, inner part: bending', 1.5 * M_raftIn_kNm, '<=', raftCapIn, 'kNm/m', C456 + '34.2.3, 38', 1);
    row('punchSafe', 'राफ्ट में कॉलम का punching shear', 'Raft: a column punching through', tauPunch, '<=', tauPunchMax, 'MPa', C456 + '31.6.1, 31.6.3');
    row('foundBeamSafe', 'नींव की रिंग बीम: shear + मरोड़', 'Foundation ring beam: shear + torsion', foundShear.tauVe, '<=', foundShear.tauMax, 'MPa', C456 + '41.3, Table 20');
    row('foundBeamSafe', 'नींव की रिंग बीम के stirrups', 'Foundation ring beam: stirrups provided', foundShear.provMm2PerM, '>=', foundShear.needMm2PerM, 'mm²/m', C456 + '41.4.3', 0);
    row('foundBeamSafe', 'नींव की रिंग बीम का ऊपर का सरिया', 'Foundation ring beam: top bars', fbTopPick.astProvCm2, '>=', astFbTop, 'cm²', C456 + '38', 1);
    row('foundBeamSafe', 'नींव की रिंग बीम का नीचे का सरिया', 'Foundation ring beam: bottom bars', fbBotPick.astProvCm2, '>=', astFbBot, 'cm²', C456 + '38', 1);
    row('stairSafe', 'सीढ़ी के कॉलम की bending', 'Staircase column: bending', stairMu, '<=', stairColCap, 'kNm', C456 + '39.5, 39.7.1', 1);
    row('stairSafe', 'सीढ़ी की फ़ुटिंग: मिट्टी पर दाब', 'Staircase footing: soil pressure', stairFootQ_kPa, '<=', sbcKpa, 'kPa', C456 + '34.1; SBC', 1);
    row('stairSafe', 'सीढ़ी की फ़ुटिंग: punching shear', 'Staircase footing: punching shear', stairTauPunch, '<=', tauPunchMax, 'MPa', C456 + '31.6.1, 31.6.3');
    row('stairSafe', 'सीढ़ी की फ़ुटिंग: shear', 'Staircase footing: one-way shear', stairTauV, '<=', tauC_IS456(0.15, fckFound), 'MPa', C456 + '34.2.4.1, Table 19', 3);
    row('stairSafe', 'सीढ़ी की slab का सरिया', 'Staircase slab: bars', flightBarPick.astProvCm2, '>=', astFlight, 'cm²', C456 + '38', 1);
    const rowsPass = (key) => checkRows.filter((x) => x.key === key).every((x) => x.pass);
    // One result for the whole tank: a row that fails without a message of its own above gets one here
    const told = { inputsAsAsked: limited.length === 0, wallCrackSafe, swdWithinCpheeo, hydroSafe, sloshingSafe, domeSafe, coneSafe, balconySafe: balconySafe && balcCantSafe, ringSafe, colSafe, colShearSafe, scwbSafe, jointSafe, braceSafe, bearingSafe, upliftSafe, stabilitySafe, raftShearSafe, raftBendSafe: true, punchSafe, foundBeamSafe: foundShear.ok, stairSafe };
    checkRows.filter((x) => !x.pass && told[x.key]).forEach((x) => warn(`${x.hi}: ${x.value} ${x.unit}, सीमा ${x.limit} ${x.unit} (${x.clause})`, `${x.en}: ${x.value} ${x.unit}, limit ${x.limit} ${x.unit} (${x.clause})`));

    const des = {
      ok: true,
      standard: 'IS 3370:2021 + IS 1893 (Pt 2):2014 + IS 875 (Pt 3):2015 + IS 13920:2016 + IS 456:2000 (CPHEEO / UPJN)',
      tankName,
      inputs: {
        capKl, stagingM, seismicZone, soilType, sbcKpa, sbcTm2,
        windSpeedMs, foundingDepthM, madeUpGlM, foundingFromMadeUpM,
        tankGrade, foundGrade, steelGrade, fckTank, fckFound, fy
      },
      geometry: {
        D, D_in, D_cl_top, D_cl_bot, D_in_bot, D0, swd, freeboard, Hcyl, Hcone, coneAngleDeg, coneInAngleDeg, coneSlantM,
        hTopDome: hTopDomeIn, hBotDome: hBotDomeMean, hBotDomeTop, RmTopDome, RbTopDome, RmBotDome, RtopBotDome,
        stagingM, rlBalconyM, rlRoofM, totalHeightM: r2(rlRoofM + hTopDomeIn),
        actualCapKl, volCyl, volCone, volBotDome, water,
        tTopDome, tTopDomeEdge, topDomeEdgeBandMm, topRingW, topRingD,
        tWallTop, tWallBot, zConstM, balcW, balcThickMm,
        tConeTop, tConeBot, tBotDome, tBotDomeEdge, botDomeEdgeBandMm,
        botRingW, botRingD, foundRingW, foundRingD,
        nCols, colDiaMm, colTotalLenM, nPanels, nBraceTiers, clearPanelH, braceW, braceD, braceClearSpanM, Lb_cc,
        raftOuterD, raftInnerD, raftWidthM, outerProjM, innerProjM, raftThickMm, raftEdgeThickMm, raftAreaM2, raftInertiaM4,
        nFlights, nFlightsToBalc, nFlightsBalcToRoof, stairWidthMm, waistMm, riserMm, treadMm, stairSpanM,
        stairColDiaMm, stairFootingSizeM, stairFootThickMm
      },
      membrane: {
        weights: { topDome: wtTopDome_kN, topDomeLive: llTopDome_kN, topRing: wtTopRing_kN, wall: wtCylWall_kN, waterOnTaper: wtWaterSlope_kN, wallBase: loadWallBase_kN, balcony: wtBalc_kN, balconyLive: llBalc_kN, botDome: wtBotDome_kN, botRing: wtBotRing_kN, wallAvgMm: Math.round(tWallAvgM * 1000) },
        topDome: { loadKnM2: topDomeLoad, T1_kNm: T1TopDome_kNm, stressMpa: topDomeStressMpa, nomPct: topDomeNomPct, bars: topDomeBars },
        topRing: { H_kNm: HTopRing_kNm, bars: topRingPick },
        wallBands,
        wallVertOuter, wallVertInnerBot, wallVertInnerTop,
        balcony: { loadTopCone_kN, hoopB2_kN, astB2Req, bars: b2HoopPick, stressMpa: b2StressMpa, cantM_kNm: balcCantM_kNm, quakeM_kNm: balcQuakeM_kNm },
        cone: { wt_kN: wtCone_kN, water_kN: wtWaterCone_kN, minFaceCm2PerM: astConeMin, edgeCm2PerM: astConeEdge, T2Top_kNm: T2ConeTop_kNm, T2Bot_kNm: T2ConeBot_kNm, T1Bot_kNm: T1ConeBot_kNm, HOut_kNm: HOutCone_kNm, hoops: coneHoopPick, meridInner: coneMeridInner, meridOuter: coneMeridOuter, stressMpa: coneStressMpa },
        bottomDome: { alphaDeg: alphaBDDeg, hCrownWater, T1_kNm: T1BotDome_kNm, HIn_kNm: HInBotDome_kNm, netThrust_kNm: netBottomThrust_kNm, bars: botDomeBars, edgeRad: botDomeEdgeRad, edgeHoopNos: botDomeEdgeHoopNos, stressMpa: botDomeStressMpa, fosBuckle: fosBuckleBot, fosBuckleTop, sigmaCc },
        bottomRing: {
          load_kN: loadBotRing_kN, fAlpha_kNm, coeffs: cRing,
          M_hog_kNm: M_hog_ring, M_sag_kNm: M_sag_ring, T_tor_kNm: T_tor_ring,
          V_kN: V_ring_kN, Ve_kN: VeRing_kN, tauV_Mpa: tauV_ring, tauC_Mpa: tauC_ring,
          topBars: ringTopPick, botBars: ringBotPick, stirrDia: ringStirrDia, stirrups: girderStirrups, legs: ringShear.legs, shear: ringShear, sideBars: ringSideBars, top: girderTop
        }
      },
      continuity: {
        topJoint: { M_topDome, M_topRing, M_cylTop, T_topDome: T_topDome_cont, T_topRing: T_topRing_cont, T_cylTop: T_cylTop_cont, edgeHoopNos: topDomeEdgeHoopNos },
        bottomJoint: { M_cone: M_coneEdge, M_botDome: M_botDomeEdge, M_botRingTwist, T_cone: T_coneEdge, T_botDome: T_botDomeEdge, T_botRing: T_botRingHoop }
      },
      staging: {
        stiff, R_resp, AhMin, Av, evShare, pdCol, pdOtm,
        wtEmptyCont_kN, wtStaging_kN, ms_t, mWater_t,
        twoMass: { hEq, hByD, ...tm, mi_t, mc_t, hi_m, hc_m, hiStar_m, hcStar_m, Ti_full, Tc_full, Ah_i_full, Ah_c_full, Vi_full_kN, Vc_full_kN, V_seis_full_kN, M_seis_full_kNm, Ti_empty, Ah_i_empty, V_seis_empty_kN, M_seis_empty_kNm },
        hydrodynamic: { Qiw, piw_kPa, Qcw_bot, pcw_bot_kPa, pcw_top_kPa, pww_kPa, pv_kPa, P_hydro_kPa, hydroPct, hydroSafe },
        wind: { VzCont, VzStag, pzCont_kPa, pzStag_kPa, projAreaCont, windCont_kN, windColPanel_kN, windBraceTier_kN, windPerPanel_kN, V_wind_base_kN, M_wind_kNm },
        column: { totalColBase_kN, loadPerCol_kN, addThrustLeeward_kN, M_col_kNm, Pu_col_kN, Mu_col_kNm, cases: colCases, use: colUse, slenderness, leFactor, ties, Vu_col_kN, tauJoint, tauJointMax, astColMin, bars: colBarPick, Pu_leeward_kN, Pu_colCap_kN, axialMpa: colAxialMpa, axialMax: colAxialMax, colSafe },
        brace: { M_brace_kNm, Mu_brace_kNm, Vu_brace_kN, astBraceReq, bars: braceBarPick, stirrDia: braceStirrDia, stirrups: braceStirrups, scwbRatio, scwbSafe, Mb_cap_kNm, Mc_cap_kNm, barsFit: braceBarsFit, barsSpare: r2(braceBarPick.astProvCm2 / astBraceReq) }
      },
      foundation: {
        surcharge_kN, loadFound_kN, loadFoundEmpty_kN, reqAreaM2, raftAreaM2, raftInertiaM4, raftZ_m3,
        qStatic_kPa, qOtm_kPa, qMaxSeis_kPa, qMinSeis_kPa, qEmptyStatic_kPa, qMinEmpty_kPa,
        M_raftOut_kNm, M_raftIn_kNm, raftCapOut, raftCapIn, qOut_kPa: r2(qOut), qIn_kPa: r2(qIn), astRaftRad, radBars: raftRadPick, radStops: raftStops,
        VuRaft_kN_m, tauV_raft, tauC_raft, raftShearSafe, bearingRise, tauPunch, tauPunchMax, fosOver, fosSlide, fosFloat, waterBelowGlM,
        ringBeam: { stirrDia: foundShear.dia, legs: foundShear.legs, shear: foundShear, sideBars: foundSideBars, ratioFound: r3(ratioFound), M_sag_kNm: M_fbSag_kNm, M_hog_kNm: M_fbHog_kNm, V_kN: V_fb_kN, botBars: fbBotPick, topBars: fbTopPick, stirrups: foundStirrups }
      },
      staircase: {
        nFlights, nFlightsToBalc, nFlightsBalcToRoof, flights: stair.flights, beams: stair.beams, axisM: stair.axisM, stairOutM, riserMm, treadMm, stairSpanM,
        MuFlight_kNm, astFlight, flightBars: flightBarPick,
        stairColLoad_kN, stairFootingSizeM, stairFootQ_kPa, MuStairFoot_kNm, stairFootThickMm, stairTauPunch, stairTauV, stairColBars, stairMu: r1(stairMu), stairColCap: r1(stairColCap)
      },
      pipes,
      loads: {
        waterWtKn: Math.round(wtWater_kN),
        deadWtKn: Math.round(wtEmptyCont_kN + wtStaging_kN),
        totalVertKn: Math.round(loadFound_kN),
        Ah: Ah_i_full,
        Ah_c: Ah_c_full,
        baseShearSeismicKn: V_seis_full_kN,
        baseShearWindKn: V_wind_base_kN,
        governingShearKn,
        governingShearCase,
        governingOtmKnM,
        governingOtmCase,
        sloshingWaveM,
        actualBearingKpa: qStatic_kPa,
        maxBearingCombinedKpa: qMaxSeis_kPa,
        minBearingEmptyKpa: qMinEmpty_kPa
      },
      checks: {
        ...Object.fromEntries(Object.keys(told).map((k) => [k, told[k] && rowsPass(k)])),
        wallTensileMpa, maxWallCrackMm, cpheeoMaxSwdM, hydroPct, scwbRatio, ringStressMpa, sigmaCtMpa: sigmaCt, bearingStaticSafe, bearingCombinedSafe
      },
      checkRows,
      warnings,
      components,
      bbs: [],
      totals: { concM30, concM25, concPcc: c_pcc, totalConcM3 }
    };

    // Bar bending schedule, and the steel of every component from it
    const { bbs, kg } = Bars.buildBarSchedule(des);
    des.bbs = bbs;
    components.forEach((c) => { c.steelKg = kg[c.id] || 0; });
    const diaSummary = {};
    bbs.forEach((b) => { diaSummary[b.barDiaMm] = (diaSummary[b.barDiaMm] || 0) + b.weightKg; });
    const totalSteelKg = bbs.reduce((sum, b) => sum + b.weightKg, 0);
    Object.assign(des.totals, { totalSteelKg, totalSteelMT: r2(totalSteelKg / 1000), steelRatioKgPerM3: r1(totalSteelKg / Math.max(1, totalConcM3)), diaSummary });
    return des;
  }
  const r4 = (v) => Number(Number(v).toFixed(4));

  // Delegate 4-Sheet Live Zoomable Engineering Drawings & Multi-Layer DXF to intze_drawings.js
  function buildSheetSVG(des, sheet = 'ga') {
    const drw = getDrawings();
    if (drw && typeof drw.buildSheetSVG === 'function') return drw.buildSheetSVG(des, sheet);
    return '<div class="callout warn">Drawing renderer not loaded.</div>';
  }

  function exportIntze4SheetDXF(des) {
    const drw = getDrawings();
    if (drw && typeof drw.exportIntze4SheetDXF === 'function') return drw.exportIntze4SheetDXF(des);
    return '';
  }

  /**
   * Compact Line-by-Line Printable A4 Structural Calculation Sheet (HTML/PDF)
   * Pure black-and-white engineering sheet format with substituted numeric formulas,
   * stacked fractions, ruled tables & minimal A4 page count — zero third-party/local references.
   */
  function buildCalcReportHtml(des) {
    if (!des || !des.ok) return '';
    const g = des.geometry, m = des.membrane, c = des.continuity, st = des.staging, f = des.foundation, sc = des.staircase, t = des.totals, chk = des.checks;
    const inp = des.inputs;
    const f1 = (v) => Number(v || 0).toFixed(1);
    const f2 = (v) => Number(v || 0).toFixed(2);
    const f3 = (v) => Number(v || 0).toFixed(3);
    const f4 = (v) => Number(v || 0).toFixed(4);
    const ok = (pass) => pass ? '<b>OK.</b>' : '<b style="color:#b91c1c">CHECK / REVISE.</b>';
    const fr = (numHtml, denHtml) => `<span class="fr"><span class="fn">${numHtml}</span><span class="fd">${denHtml}</span></span>`;
    const ln = (label, expr, res) => `<div class="ln"><span class="lb">${label}</span><span class="eq">=</span><span class="ex">${expr}${res != null ? ` &nbsp;=&nbsp; ${res}` : ''}</span></div>`;

    // Results come from the list of checks: rows of a key whose name begins so
    const okRow = (key, ...names) => { const x = des.checkRows.filter((q) => q.key === key && names.some((n) => q.en.startsWith(n))); return ok(x.length >= names.length && x.every((q) => q.pass)); };
    const chkRowsHtml = des.checkRows.map((x, i) => `<tr><td class="c">${i + 1}</td><td>${x.en}</td><td class="r">${x.value === null ? '?' : x.value} ${x.unit}</td><td class="r">${x.op === '<=' ? '≤' : '≥'} ${x.limit === null ? '?' : x.limit} ${x.unit}</td><td>${x.clause}</td><td class="c">${ok(x.pass)}</td></tr>`).join('');
    const nFail = des.checkRows.filter((x) => !x.pass).length;
    const rIn = r3(g.D_in / 2);
    const r0 = r3(g.D0 / 2);
    const rConeTopIn = r3(g.D_in_bot / 2);
    const rConeBotIn = r3(r0 + 0.12);
    const cosTh = r4((g.RmTopDome - (g.hTopDome + g.tTopDome / 2000)) / Math.max(0.1, g.RmTopDome));
    const sinTh = r4(Math.sqrt(Math.max(0.01, 1 - cosTh * cosTh)));
    const alphaRad = (m.bottomDome.alphaDeg * Math.PI) / 180;
    const cosAl = r4(Math.cos(alphaRad)), sinAl = r4(Math.sin(alphaRad));
    const colI_cm4 = Math.round((Math.PI * Math.pow(g.colDiaMm / 10, 4)) / 64);
    const sigmaStMpa = 130; // IS 3370 WSM permissible steel stress (MPa)
    const maxWallBand = m.wallBands[m.wallBands.length - 1] || {};
    const zVal = SEISMIC_Z[inp.seismicZone] || 0.16;
    const soilName = (SOIL_FACTORS[inp.soilType] && SOIL_FACTORS[inp.soilType].name) || 'Medium Soil';

    // Derived line-by-line values for clean substituted display
    const w = m.weights;
    const balcSelfKnM2 = r2((g.balcThickMm / 1000) * 25);
    const balcD_cl = r2(g.D_cl_top + g.balcW);
    const balcWt_kN = r1(Math.PI * balcD_cl * g.balcW * balcSelfKnM2);
    const balcLive_kN = r1(Math.PI * balcD_cl * g.balcW * 3.0);
    const wallBaseWt_kN = r1(Math.max(10, m.balcony.loadTopCone_kN - balcWt_kN - balcLive_kN));
    const wallBaseStress = r2((wallBaseWt_kN * 1000) / Math.max(1, Math.PI * g.D_cl_top * 1000 * g.tWallBot));
    const colWt_kN = r1(g.nCols * (Math.PI * Math.pow(g.colDiaMm / 2000, 2)) * g.colTotalLenM * 25);
    const braceWt_kN = r1(g.nCols * g.nBraceTiers * (g.braceW / 1000) * (g.braceD / 1000) * g.braceClearSpanM * 25);
    const stairWt_kN = r1(Math.max(0, st.wtStaging_kN - colWt_kN - braceWt_kN));

    const bandRows = m.wallBands.map((b) => `<tr>
      <td class="c">${b.zFromMm}</td><td class="c">${b.zToMm}</td><td class="c">${b.thickMm}</td>
      <td class="r">${f1(b.hoopTensionKnM)}</td><td class="r">${f1(b.totalTensionKn)}</td>
      <td class="r">${f2(b.astReqCm2)}</td><td class="c">${b.hoopNos}</td><td class="c">Ø${b.hoopDiaMm}</td>
      <td class="r">${f2(b.astProvCm2)}</td><td class="c">${f2(b.sigmaC_Mpa)} / ${f2(b.wcrMm)} ${b.crackSafe ? 'OK' : 'CHK'}</td>
    </tr>`).join('');

    const compRows = des.components.map((x) => `<tr>
      <td class="c">${x.id}</td><td>${x.name}</td><td class="c">${x.grade}</td><td>${x.size}</td><td>${x.bar}</td>
      <td class="r">${f2(x.concM3)}</td><td class="r">${x.steelKg.toLocaleString()}</td>
    </tr>`).join('');

    const bbsRows = des.bbs.map((b) => `<tr>
      <td class="c" style="white-space:nowrap"><b>${b.mark}</b></td><td>${b.element}</td><td class="c">${b.grade}</td><td class="c">Ø${b.barDiaMm}</td>
      <td>${b.detail}</td><td class="r">${b.nos}</td><td class="r">${f2(b.cutLenM)}</td>
      <td class="r">${f1(b.totalLenM)}</td><td class="r"><b>${b.weightKg.toLocaleString()}</b></td>
    </tr>`).join('');

    const diaSummaryStr = Object.keys(t.diaSummary).sort((a, b) => Number(a) - Number(b))
      .map((d) => `Ø${d}mm: <b>${(t.diaSummary[d] / 1000).toFixed(2)} MT</b>`).join(' &nbsp;|&nbsp; ');

    const escRep = (v) => String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const safeTankName = escRep(des.tankName);

    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; object-src 'none'; base-uri 'none';"><title>Design Calculations — ${safeTankName} (${inp.capKl} kL @ ${g.stagingM} m)</title>
      <style>
        @page { size: A4 portrait; margin: 10mm 12mm 11mm 12mm; }
        * { box-sizing: border-box; }
        body { font-family: Arial, Helvetica, sans-serif; max-width: 780px; margin: 8px auto; color: #000; background: #fff; font-size: 9.2pt; line-height: 1.36; }
        .hdr { text-align: center; border-bottom: 1.5px solid #000; padding-bottom: 4px; margin-bottom: 7px; }
        .hdr .t1 { font-size: 11pt; font-weight: 700; }
        .hdr .t2 { font-size: 8.6pt; margin-top: 1px; }
        .sec { font-size: 9.8pt; font-weight: 700; margin: 9px 0 3px; text-transform: uppercase; border-bottom: 0.8px solid #000; padding-bottom: 1px; page-break-after: avoid; }
        .sub { font-size: 9.3pt; font-weight: 700; margin: 6px 0 2px; page-break-after: avoid; }
        .sub2 { font-size: 9pt; font-weight: 700; margin: 4px 0 1px; padding-left: 10px; page-break-after: avoid; }
        .ln { display: flex; align-items: baseline; padding-left: 14px; margin: 1px 0; }
        .ln .lb { width: 236px; flex-shrink: 0; padding-right: 6px; }
        .ln .eq { width: 14px; text-align: center; flex-shrink: 0; }
        .ln .ex { flex: 1; min-width: 0; }
        .txt { padding-left: 14px; margin: 2px 0; }
        .fr { display: inline-flex; flex-direction: column; align-items: center; vertical-align: middle; margin: 0 3px; line-height: 1.1; font-size: 8.6pt; }
        .fr .fn { border-bottom: 0.9px solid #000; padding: 0 3px 1px; }
        .fr .fd { padding: 1px 3px 0; }
        table { width: 100%; border-collapse: collapse; margin: 4px 0 6px; font-size: 8.5pt; }
        th, td { border: 0.8px solid #000; padding: 2px 4px; vertical-align: middle; }
        th { font-weight: 700; text-align: center; background: #f3f4f6; }
        td.c { text-align: center; } td.r { text-align: right; }
        .dim-tbl { width: 88%; margin: 3px 0 5px 14px; border: none; }
        .dim-tbl th, .dim-tbl td { border: none; padding: 1.5px 6px; background: transparent; }
        .dim-tbl th { border-bottom: 0.8px solid #000; text-align: center; }
        .warn { border: 1px solid #000; padding: 4px 8px; margin: 5px 0; font-size: 8.6pt; }
        .pb { page-break-before: always; }
        .ftr { margin-top: 10px; padding-top: 4px; border-top: 0.8px solid #000; font-size: 8.2pt; display: flex; justify-content: space-between; }
        .drg-wrap { display: none; }
        .drg-wrap.show { display: block; }
        .toolbar { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 6px 10px; margin-bottom: 8px; border: 1px solid #cbd5e1; border-radius: 6px; background: #f8fafc; font-size: 11px; }
        @media print {
          body { margin: 0; max-width: none; }
          .no-print { display: none !important; }
          th { background: #fff !important; }
          tr, .sub, .sub2 { break-inside: avoid; }
        }
      </style></head><body>

      <div class="no-print toolbar">
        <label style="cursor:pointer;display:flex;align-items:center;gap:5px"><input id="chkIncDrg" type="checkbox" onchange="document.getElementById('drgSec').classList.toggle('show', this.checked)"/> Include Construction Drawings (DRG-01..04) in Print</label>
        <button onclick="window.print()" style="padding:5px 14px;background:#0f172a;color:#fff;border:none;border-radius:5px;cursor:pointer;font-weight:700">🖨 Print / Save A4 PDF</button>
      </div>

      <div class="hdr">
        <div class="t1">Design of ${inp.capKl} kL Intze Tank on ${g.stagingM} m Staging — ${safeTankName}</div>
        <div class="t2">Standards: IS 3370:2021 (WSM + Crack Width) &bull; IS 1893 (Pt 2):2014 &bull; IS 875 (Pt 3):2015 &bull; IS 13920:2016 &bull; IS 456:2000 &nbsp;|&nbsp; WaterLite Engineering Studio</div>
      </div>

      ${des.warnings.length ? `<div class="warn"><b>Engineering Verification Notes:</b><br/>${des.warnings.map((w) => `&bull; ${escRep(w.en)}`).join('<br/>')}</div>` : ''}

      <div class="sec">0.0 ALL CHECKS (${des.checkRows.length}) — ${nFail ? `<span style="color:#b91c1c">${nFail} DO NOT PASS: DO NOT BUILD FROM THIS DESIGN</span>` : 'ALL PASS'}</div>
      <table>
        <thead><tr><th>No.</th><th>Check</th><th>Value</th><th>Limit</th><th>Clause</th><th>Result</th></tr></thead>
        <tbody>${chkRowsHtml}</tbody>
      </table>
      <div class="txt">IS 3370-2:2021 limits the width of the crack only; the tension in the concrete is held to the limit of its 2009 edition as well. A structural engineer has to check the design before it is built.</div>

      <div class="sec">1.0 DATA</div>
      ${ln('Capacity of Tank', `<b>${inp.capKl} kL</b>`)}
      ${ln('Staging height', `<b>${g.stagingM} m</b> above made-up GL`)}
      ${ln('Foundation depth', `${inp.foundingDepthM} m below existing GL (${inp.foundingFromMadeUpM} m below made-up GL)`)}
      ${ln('Net safe bearing capacity (SBC)', `${inp.sbcKpa} kN/m² (${inp.sbcTm2} t/m²) &nbsp;;&nbsp; Soil Type: ${soilName}`)}
      ${ln('Seismic Zone', `Zone <b>${inp.seismicZone}</b> (Z = ${zVal}, I = 1.5, R = 3.0 by Amendment 1 of 2022) &nbsp;;&nbsp; Basic Wind Speed V<sub>b</sub> = ${inp.windSpeedMs} m/s`)}
      ${ln('Material Grades', `Container &amp; Staging: <b>${inp.tankGrade}</b>, Foundation &amp; Staircase: <b>${inp.foundGrade}</b>, Steel: <b>${inp.steelGrade}</b>`)}

      <div class="sub">1.1 Dimensions of Tank</div>
      <div class="txt">Intze tank with dimensions as given below has been adopted for design:</div>
      <table class="dim-tbl">
        <thead><tr><th style="text-align:left">Parameter</th><th>Centre Line Dimensions</th><th>Inner Dimensions</th></tr></thead>
        <tbody>
          <tr><td>1. Diameter of staging (D<sub>0</sub>)</td><td class="c">${f2(g.D0)} m</td><td class="c">—</td></tr>
          <tr><td>2. Diameter of cylindrical portion (D)</td><td class="c">${f2(g.D_cl_top)} m (top) / ${f2(g.D_cl_bot)} m (bot)</td><td class="c">${f2(g.D_in)} m</td></tr>
          <tr><td>3. Mean rise of bottom dome</td><td class="c">${f2(g.hBotDome)} m</td><td class="c">${f2(g.hBotDomeTop)} m (top surface)</td></tr>
          <tr><td>4. Angle of cone from horizontal</td><td class="c">${f2(g.coneAngleDeg)}°</td><td class="c">${f2(g.coneInAngleDeg)}° (H<sub>cone</sub> = ${f2(g.Hcone)} m)</td></tr>
          <tr><td>5. Rise of bottom surface of top dome</td><td class="c">—</td><td class="c">${f2(g.hTopDome)} m</td></tr>
          <tr><td>6. Water depth in cylindrical portion (SWD)</td><td class="c" colspan="2">${f2(g.swd)} m &nbsp;&nbsp;;&nbsp;&nbsp; 7. Free board = ${f2(g.freeboard)} m &nbsp;(Total H<sub>cyl</sub> = ${f2(g.Hcyl)} m)</td></tr>
        </tbody>
      </table>

      <div class="sub">1.2 Checking for Capacity</div>
      ${ln('Mean radius of bottom dome, R<sub>m</sub>', `( ${f2(r0)}² + ${f2(g.hBotDome)}² ) / ( 2 × ${f2(g.hBotDome)} )`, `${f3(g.RmBotDome)} m`)}
      ${ln('Radius of top surface, R<sub>t</sub>', `${f3(g.RmBotDome)} + ${f3(g.tBotDome / 2000)}`, `${f3(g.RtopBotDome)} m`)}
      ${ln('Capacity replaced by bottom dome', `π × ${f2(g.water.hDome)}² × ( ${f3(g.water.RDome)} − ${f2(g.water.hDome)} / 3 )`, `${f1(g.volBotDome)} m³`)}
      ${ln('Capacity of conical portion', `(π × ${f2(g.water.hCone)} / 3) × ( ${f2(g.water.rFoot)}² + ${f2(g.water.rFoot)} × ${f2(g.water.rTop)} + ${f2(g.water.rTop)}² )`, `${f1(g.volCone)} m³`)}
      ${ln('Capacity of cylindrical portion', `π × ${f2(g.water.rTop)}² × ${f2(g.water.hLow)} + (π × ${f2(g.water.hTaper)} / 3) × ( ${f2(g.water.rTop)}² + ${f2(g.water.rTop)} × ${f2(g.water.rFull)} + ${f2(g.water.rFull)}² ) + π × ${f2(rIn)}² × ${f2(g.water.hHigh)}`, `${f1(g.volCyl)} m³`)}
      ${ln('<b>Net Capacity of Tank</b>', `${f1(g.volCyl)} + ${f1(g.volCone)} − ${f1(g.volBotDome)}`, `<b>${f1(g.actualCapKl)} m³</b> ≥ ${inp.capKl} m³, ${okRow('inputsAsAsked', 'Capacity')}`)}

      <div class="sec">2.0 DESIGN OF TANK (${inp.tankGrade} Concrete, ${inp.steelGrade} Steel — IS 3370 WSM)</div>

      <div class="sub">2.1 Top Dome (${inp.tankGrade} Concrete)</div>
      <div class="txt">Thickness provided = <b>${g.tTopDome} mm</b> throughout, thickened gradually to <b>${g.tTopDomeEdge} mm</b> at edge over ${g.topDomeEdgeBandMm} mm band.</div>
      ${ln('Radius of bottom surface, R<sub>b</sub>', `( ${f2(rIn)}² + ${f2(g.hTopDome)}² ) / ( 2 × ${f2(g.hTopDome)} )`, `${f3(g.RbTopDome)} m`)}
      ${ln('Mean radius of top dome, R<sub>m</sub>', `${f3(g.RbTopDome)} + ${f3(g.tTopDome / 2000)} = ${f3(g.RmTopDome)} m &nbsp;;&nbsp; cos θ = ${cosTh} &nbsp;;&nbsp; sin θ = ${sinTh}`)}
      ${ln('Design load (DL + Finish + LL)', `${f2(g.tTopDome / 1000 * 25)} + ${f2(TOP_DOME_FINISH)} + 0.75`, `${f2(m.topDome.loadKnM2)} kN/m²`)}
      ${ln('Meridional thrust at edge, T<sub>1</sub>', `${f2(m.topDome.loadKnM2)} × ${f3(g.RmTopDome)} / ( 1 + ${cosTh} )`, `<b>${f1(m.topDome.T1_kNm)} kN/m</b>`)}
      ${ln('Meridional compressive stress (where the thickening ends)', `${f1(m.topDome.T1_kNm)} / ${g.tTopDome}`, `${f2(m.topDome.stressMpa)} MPa, ${okRow('domeSafe', 'Top dome: compression')}`)}
      <div class="txt">Provide nominal reinforcement @ ${m.topDome.nomPct}%, i.e., <b>Ø${m.topDome.bars.dia} @ ${m.topDome.bars.spacingMm} mm c/c</b> in both meridional &amp; circumferential directions.</div>

      <div class="sub">2.2 Top Ring Beam (B1 — ${inp.tankGrade} Concrete)</div>
      ${ln('Horizontal thrust on ring beam, H', `${f1(m.topDome.T1_kNm)} × ${cosTh}`, `<b>${f1(m.topRing.H_kNm)} kN/m</b>`)}
      <div class="txt">Provide <b>${g.topRingW} mm × ${g.topRingD} mm</b> ring beam. Hoops: <b>${m.topRing.bars.nos}-Ø${m.topRing.bars.dia}</b> + 2L-Ø8 @ 200 c/c (verified after Continuity Analysis).</div>

      <div class="sub">2.3 Cylindrical Wall (${inp.tankGrade} Concrete, Tapered ${g.tWallTop} mm → ${g.tWallBot} mm)</div>
      ${ln('Maximum hoop tension, H<sub>T</sub>', `10 × ${f2(g.Hcyl)} × ${f2(rIn)}`, `<b>${f1(maxWallBand.hoopTensionKnM)} kN/m</b>`)}
      <div class="txt">Details of wall thickness, hoop tension, hoop reinforcement &amp; IS 3370:2021 crack-width check (w<sub>cr</sub> ≤ 0.20 mm):</div>
      <table>
        <thead>
          <tr><th colspan="2">Depth below top (mm)</th><th rowspan="2">Wall Thick (mm)</th><th rowspan="2">Hoop T (kN/m)</th><th rowspan="2">Total T (kN)</th><th rowspan="2">A<sub>st</sub> Req (cm²)</th><th colspan="3">Provided Hoops (Both Faces)</th><th rowspan="2">σ<sub>ct</sub> (MPa) / w<sub>cr</sub> (mm)</th></tr>
          <tr><th>From</th><th>To</th><th>Nos</th><th>Dia</th><th>A<sub>st</sub> (cm²)</th></tr>
        </thead>
        <tbody>${bandRows}</tbody>
      </table>
      ${ln('Weight of top dome (DL + LL)', `${f1(w.topDome)} + ${f1(w.topDomeLive)}`, `${f1(w.topDome + w.topDomeLive)} kN`)}
      ${ln('Weight of cylindrical wall &amp; top beam', `π × ${f2((g.D_cl_top + g.D_cl_bot) / 2)} × ${f2(g.Hcyl)} × ${f3(w.wallAvgMm / 1000)} × 25 + ${f1(w.topRing)} (B1)`, `${f1(w.wall + w.topRing)} kN`)}
      ${ln('Water standing on the taper of the wall', `π × ${f2((g.D_in + g.D_in_bot) / 2)} × ${f3((g.tWallBot - g.tWallTop) / 1000)} × mean depth × 10`, `${f1(w.waterOnTaper)} kN`)}
      ${ln('<b>Total vertical weight at wall base</b>', `<b>${f1(wallBaseWt_kN)} kN</b> &nbsp;;&nbsp; Meridional stress = ${f2(wallBaseStress)} MPa ≤ ${m.bottomDome.sigmaCc} MPa, ${ok(wallBaseStress <= m.bottomDome.sigmaCc)}`)}
      <div class="txt">Vertical reinforcement: Outer face <b>${m.wallVertOuter.nos}-Ø${m.wallVertOuter.dia} @ ${m.wallVertOuter.spacingMm} c/c</b> throughout; Inner water face <b>${m.wallVertInnerBot.nos}-Ø${m.wallVertInnerBot.dia} @ ${m.wallVertInnerBot.spacingMm} c/c</b> (curtailed to ${m.wallVertInnerTop.nos}-Ø${m.wallVertInnerTop.dia} above 60% height).</div>

      <div class="sub">2.4 Balcony Cum Ring Beam (B2 — ${inp.tankGrade} Concrete)</div>
      ${ln('Width &amp; Thickness of balcony', `${Math.round(g.balcW * 1000)} mm wide × ${g.balcThickMm} mm thick &nbsp;;&nbsp; Self wt = ${balcSelfKnM2} kN/m² &nbsp;;&nbsp; LL = 3.00 kN/m²`)}
      ${ln('Weight of balcony (DL + LL)', `${f1(balcWt_kN)} + ${f1(balcLive_kN)}`, `${f1(balcWt_kN + balcLive_kN)} kN`)}
      ${ln('<b>Total load at top of cone</b>', `${f1(wallBaseWt_kN)} + ${f1(balcWt_kN)} + ${f1(balcLive_kN)}`, `<b>${f1(m.balcony.loadTopCone_kN)} kN</b>`)}
      ${ln('Hoop tension in ring beam', `${f1(m.balcony.loadTopCone_kN)} / (2π × tan ${f1(g.coneAngleDeg)}°)`, `<b>${f1(m.balcony.hoopB2_kN)} kN</b>`)}
      ${ln('Hoop reinforcement required, A<sub>st</sub>', `${fr(`${f1(m.balcony.hoopB2_kN)} × 10`, `${sigmaStMpa}`)}`, `${f2(m.balcony.astB2Req)} cm²`)}
      <div class="txt">Provide <b>${m.balcony.bars.nos}-Ø${m.balcony.bars.dia} hoops</b> (A<sub>st</sub> prov = ${f2(m.balcony.bars.astProvCm2)} cm², σ<sub>ct</sub> = ${f2(m.balcony.stressMpa)} MPa, ${okRow('balconySafe', 'Balcony ring: tension', 'Balcony ring: hoops')}). Cantilever M = ${f2(m.balcony.cantM_kNm)} kNm/m.</div>

      <div class="sub">2.5 Conical Wall (${inp.tankGrade} Concrete, Tapered ${g.tConeTop} mm top → ${g.tConeBot} mm bottom)</div>
      ${ln('(a) Hoop tension at top edge, T<sub>2,top</sub>', `10 × ${f2(g.swd)} × ${f2(g.D_in_bot / 2)} / sin ${f2(g.coneInAngleDeg)}° + sw/tan α`, `<b>${f1(m.cone.T2Top_kNm)} kN/m</b>`)}
      ${ln('(b) Hoop tension at bottom edge, T<sub>2,bot</sub>', `10 × ${f2(g.swd + g.Hcone)} × ${f2(rConeBotIn)} / sin ${f2(g.coneInAngleDeg)}° + sw/tan α`, `<b>${f1(m.cone.T2Bot_kNm)} kN/m</b>`)}
      <div class="txt">Provide <b>${m.cone.hoops.nos}-Ø${m.cone.hoops.dia} hoops</b> (${Math.round(m.cone.hoops.nos / 2)}/face, σ<sub>ct</sub> = ${f2(m.cone.stressMpa)} MPa, ${okRow('coneSafe', 'Cone, top', 'Cone: hoops')}).</div>
      ${ln('(c) Load at bottom edge: top of cone + cone + water on cone', `${f1(m.balcony.loadTopCone_kN)} + ${f1(m.cone.wt_kN)} + ${f1(m.cone.water_kN)}`, `${f1(m.balcony.loadTopCone_kN + m.cone.wt_kN + m.cone.water_kN)} kN`)}
      ${ln('Meridional thrust at bottom edge, T<sub>1</sub>', `Total load / (π × ${f2(g.D0 + 0.6)} × sin ${f1(g.coneAngleDeg)}°)`, `<b>${f1(m.cone.T1Bot_kNm)} kN/m</b>`)}
      ${ln('Horizontal outward thrust on bottom ring', `Total load / (π × ${f2(g.D0)} × tan ${f1(g.coneAngleDeg)}°)`, `<b>${f1(m.cone.HOut_kNm)} kN/m</b>`)}

      <div class="sub">2.6 Bottom Spherical Dome (${inp.tankGrade} Concrete, ${g.tBotDome} mm → ${g.tBotDomeEdge} mm at edge)</div>
      ${ln('Geometry &amp; Crown water head', `R<sub>m</sub> = ${f3(g.RmBotDome)} m &nbsp;;&nbsp; α = ${f2(m.bottomDome.alphaDeg)}° (cos α = ${cosAl}, sin α = ${sinAl}) &nbsp;;&nbsp; h<sub>crown</sub> = ${f2(m.bottomDome.hCrownWater)} m`)}
      ${ln('Meridional thrust at edge, T<sub>1</sub>', `<b>${f1(m.bottomDome.T1_kNm)} kN/m</b> &nbsp;;&nbsp; Inward thrust H<sub>in</sub> = <b>${f1(m.bottomDome.HIn_kNm)} kN/m</b>`)}
      ${ln('Net horizontal thrust at bottom junction', `${f1(m.bottomDome.HIn_kNm)} − ${f1(m.cone.HOut_kNm)}`, `<b>${f1(m.bottomDome.netThrust_kNm)} kN/m</b>`)}

      <div class="sec">3.0 CONTINUITY ANALYSIS</div>
      <div class="sub">3.1 Continuity Analysis of Top Joint (Top Dome – Top Ring Beam – Cylindrical Wall)</div>
      <table>
        <thead><tr><th>Component</th><th>Clockwise Moment (kNm/m)</th><th>Continuity Hoop Tension</th><th>Edge Detailing</th></tr></thead>
        <tbody>
          <tr><td>Top Dome</td><td class="r">${f2(c.topJoint.M_topDome)}</td><td class="r">${f1(c.topJoint.T_topDome)} kN/m</td><td>${c.topJoint.edgeHoopNos}-Ø10 hoops + Ø${m.wallVertOuter.dia}@${m.wallVertOuter.spacingMm} radial, the wall's outer bars bent in (${g.topDomeEdgeBandMm} mm band)</td></tr>
          <tr><td>Top Ring Beam (B1)</td><td class="r">${f2(c.topJoint.M_topRing)}</td><td class="r">${f1(c.topJoint.T_topRing)} kN</td><td>${m.topRing.bars.nos}-Ø${m.topRing.bars.dia} hoops + 2L-Ø8@200</td></tr>
          <tr><td>Cylindrical Wall (Top)</td><td class="r">${f2(c.topJoint.M_cylTop)}</td><td class="r">${f1(c.topJoint.T_cylTop)} kN/m</td><td>Covered by Outer Verticals + Band-1 Hoops</td></tr>
        </tbody>
      </table>

      <div class="sub">3.2 Continuity Analysis of Bottom Joint (Cone – Bottom Dome – Bottom Ring Beam)</div>
      <table>
        <thead><tr><th>Component</th><th>Clockwise Moment (kNm/m)</th><th>Hoop Compression / Force</th><th>Edge Detailing</th></tr></thead>
        <tbody>
          <tr><td>Conical Wall (Bottom Edge)</td><td class="r">${f2(c.bottomJoint.M_cone)}</td><td class="r">${f1(c.bottomJoint.T_cone)} kN/m</td><td>${m.cone.meridInner.nos}-Ø${m.cone.meridInner.dia} water face + ${m.cone.meridOuter.nos}-Ø${m.cone.meridOuter.dia} outer face</td></tr>
          <tr><td>Bottom Dome (Edge)</td><td class="r">${f2(c.bottomJoint.M_botDome)}</td><td class="r">${f1(c.bottomJoint.T_botDome)} kN/m</td><td>${m.bottomDome.edgeRad.nos}-Ø${m.bottomDome.edgeRad.dia}@${m.bottomDome.edgeRad.spacingMm} + ${m.bottomDome.edgeHoopNos}-Ø12 hoops</td></tr>
          <tr><td>Bottom Ring Beam (B3)</td><td class="r">${f2(c.bottomJoint.M_botRingTwist)}</td><td class="r">${f1(c.bottomJoint.T_botRing)} kN</td><td>Included in Bottom Ring Girder below</td></tr>
        </tbody>
      </table>

      <div class="sec">4.0 DESIGN OF TANK FOR CONTINUITY STRESSES &amp; BOTTOM RING GIRDER</div>
      <div class="sub">4.1–4.5 Edge Continuity Detailing (${inp.tankGrade} Concrete)</div>
      <div class="txt">&bull; <b>Top Dome Edge:</b> T<sub>1</sub> = ${f1(m.topDome.T1_kNm)} kN/m, M = ${f2(c.topJoint.M_topDome)} kNm/m, Hoop = ${f1(c.topJoint.T_topDome)} kN/m → <b>${c.topJoint.edgeHoopNos}-Ø10 hoops</b> + Ø${m.wallVertOuter.dia}@${m.wallVertOuter.spacingMm} top radial (the wall's outer bars bent in) over ${g.topDomeEdgeBandMm} mm.</div>
      <div class="txt">&bull; <b>Cone Meridional Edge:</b> T<sub>1</sub> = ${f1(m.cone.T1Bot_kNm)} kN/m, M = ${f2(c.bottomJoint.M_cone)} kNm/m → <b>${m.cone.meridInner.nos}-Ø${m.cone.meridInner.dia}</b> (water face) + <b>${m.cone.meridOuter.nos}-Ø${m.cone.meridOuter.dia}</b> (outer face). Edge moment needs ${f2(m.cone.edgeCm2PerM)} cm²/m on the ${c.bottomJoint.M_cone >= 0 ? 'water' : 'outer'} face; minimum ${f2(m.cone.minFaceCm2PerM)} cm²/m on each face (IS 3370-2:2021 Table 5), ${okRow('coneSafe', 'Cone: sloping bars, water', 'Cone: sloping bars, outer')}</div>
      <div class="txt">&bull; <b>Bottom Dome Edge:</b> T<sub>1</sub> = ${f1(m.bottomDome.T1_kNm)} kN/m, M = ${f2(c.bottomJoint.M_botDome)} kNm/m → <b>${m.bottomDome.edgeRad.nos}-Ø${m.bottomDome.edgeRad.dia} @ ${m.bottomDome.edgeRad.spacingMm} c/c</b> + ${m.bottomDome.edgeHoopNos}-Ø12 hoops over ${g.botDomeEdgeBandMm} mm, ${okRow('domeSafe', 'Bottom dome: bars')}</div>

      <div class="sub">4.6 Bottom Ring Beam / Girder (B3 — ${g.botRingW} mm × ${g.botRingD} mm on ${g.nCols} Columns of Ø${g.colDiaMm} mm)</div>
      ${ln('(a) Loads on Bottom Ring Beam', `Top of cone without the water on the taper (${f1(m.balcony.loadTopCone_kN)} − ${f1(w.waterOnTaper)}) + Dome (${f1(w.botDome)}) + Cone (${f1(m.cone.wt_kN)}) + Ring (${f1(w.botRing)}) + All water (${f1(des.loads.waterWtKn)})`, `<b>${f1(m.bottomRing.load_kN)} kN</b>`)}
      ${ln('(b) Circular Beam Factor f(α) = W·R / N', `${fr(`${f1(m.bottomRing.load_kN)} × ${f2(r0)}`, `${g.nCols}`)}`, `${f1(m.bottomRing.fAlpha_kNm)} kNm`)}
      ${ln('Design Moments (Hog / Sag / Torsion)', `M<sub>hog</sub> = <b>${f1(m.bottomRing.M_hog_kNm)} kNm</b> &nbsp;;&nbsp; M<sub>sag</sub> = <b>${f1(m.bottomRing.M_sag_kNm)} kNm</b> &nbsp;;&nbsp; T<sub>tor</sub> = ${f1(m.bottomRing.T_tor_kNm)} kNm`)}
      ${ln('(c) Flexural Steel (Top / Bottom)', `Top: <b>${m.bottomRing.topBars.nos}-Ø${m.bottomRing.topBars.dia}</b> (${f2(m.bottomRing.topBars.astProvCm2)} cm²) &nbsp;;&nbsp; Bot: <b>${m.bottomRing.botBars.nos}-Ø${m.bottomRing.botBars.dia}</b> (${f2(m.bottomRing.botBars.astProvCm2)} cm²), ${okRow('ringSafe', 'Ring girder: top bars', 'Ring girder: bottom bars')}`)}
      ${ln('(d) Equivalent Shear, V<sub>e</sub>', `V at d from the column + 1.6·T / b = ${f1(m.bottomRing.V_kN)} + 1.6×${f1(m.bottomRing.T_tor_kNm)}/${f2(g.botRingW / 1000)}`, `<b>${f1(m.bottomRing.Ve_kN)} kN</b> (τ<sub>v</sub> = ${f2(m.bottomRing.tauV_Mpa)} MPa)`)}
      ${ln('(e) Hoop Tension in Ring Girder', `${f1(c.bottomJoint.T_botRing)} kN on concrete + transformed steel`, `${f2(chk.ringStressMpa)} MPa, ${ok(chk.ringSafe)}`)}
      ${ln('(f) Shear + Torsion, Limit State (IS 456 Cl. 41, 1.5 × load)', `τ<sub>ve</sub> = ${f2(m.bottomRing.shear.tauVe)} MPa ≤ ${f2(m.bottomRing.shear.tauMax)} MPa &nbsp;;&nbsp; stirrups needed ${f1(m.bottomRing.shear.needMm2PerM)} mm²/m, given ${f1(m.bottomRing.shear.provMm2PerM)} mm²/m, ${ok(m.bottomRing.shear.ok)}`)}
      <div class="txt">Provide <b>${m.bottomRing.legs}L-Ø${m.bottomRing.stirrDia} stirrups</b> @ ${m.bottomRing.stirrups.endMm} c/c near column supports &amp; ${m.bottomRing.stirrups.midMm} c/c at midspan, and <b>${m.bottomRing.sideBars.nos}-Ø${m.bottomRing.sideBars.dia}</b> on each side face (IS 456 Cl. 26.5.1.3).</div>
      ${ln('4.7 Domes: Compression &amp; Buckling', `σ<sub>c</sub> top ${f2(m.topDome.stressMpa)}, bottom ${f2(m.bottomDome.stressMpa)} ≤ ${m.bottomDome.sigmaCc} MPa &nbsp;;&nbsp; buckling FOS top ${f1(m.bottomDome.fosBuckleTop)}, bottom ${f1(m.bottomDome.fosBuckle)} ≥ 2.5 (0.2 × 1.15·E·(t/R)², E halved for creep), ${ok(chk.domeSafe)}`)}

      <div class="sec">5.0 STAGING — TWO-MASS SEISMIC (IS 1893 Pt 2), HYDRODYNAMIC &amp; WIND (IS 875 Pt 3)</div>
      ${ln('Staging Geometry', `Height = ${g.stagingM} m &nbsp;;&nbsp; ${g.nCols} Columns Ø${g.colDiaMm} mm (I = ${colI_cm4.toLocaleString()} cm⁴) &nbsp;;&nbsp; ${g.nBraceTiers} Brace Tiers ${g.braceW}×${g.braceD} mm &nbsp;;&nbsp; braces ${f2(g.clearPanelH + g.braceD / 1000)} m c/c, clear ${f2(g.clearPanelH)} m`)}

      <div class="sub">5.1(a) Vertical Loads</div>
      ${ln('Weight of Columns + Braces + Staircase', `${f1(colWt_kN)} + ${f1(braceWt_kN)} + ${f1(stairWt_kN)}`, `<b>${f1(st.wtStaging_kN)} kN</b> (Empty Container = ${f1(st.wtEmptyCont_kN)} kN)`)}

      <div class="sub">5.1(b) Seismic Load — Tank Full (IS 1893 Part 2:2014 Two-Mass Model)</div>
      ${ln('Structural mass, m<sub>s</sub>', `Empty container + (1/3) staging = ${fr(`${f1(st.wtEmptyCont_kN)} + ${f1(st.wtStaging_kN)} / 3`, '10')}`, `<b>${f2(st.ms_t)} t</b> (1 t = 10 kN) &nbsp;;&nbsp; Water mass m = ${f1(st.mWater_t)} t`)}
      ${ln('Equivalent tank parameters', `h<sub>eq</sub> = ${f2(st.twoMass.hEq)} m &nbsp;;&nbsp; h/D = ${f2(st.twoMass.hByD)} &nbsp;→&nbsp; m<sub>i</sub> = <b>${f1(st.twoMass.mi_t)} t</b>, m<sub>c</sub> = <b>${f1(st.twoMass.mc_t)} t</b> &nbsp;;&nbsp; h<sub>i</sub>* = ${f2(st.twoMass.hiStar_m)} m, h<sub>c</sub>* = ${f2(st.twoMass.hcStar_m)} m`)}
      ${ln('3D Cracked Staging Stiffness, K', `δ<sub>100t</sub> = ${f4(st.stiff.deflFor100t_m)} m &nbsp;→&nbsp; K = <b>${st.stiff.K_kN_m} kN/m</b> (${st.stiff.K_kg_cm} kg/cm)`)}
      ${ln('Time period — Impulsive, T<sub>i</sub>', `2π × [ ${fr(`(${f1(st.ms_t)} + ${f1(st.twoMass.mi_t)}) × 10`, `9.81 × ${st.stiff.K_kN_m}`)} ]<sup>0.5</sup>`, `<b>${f3(st.twoMass.Ti_full)} sec</b>`)}
      ${ln('Time period — Convective, T<sub>c</sub>', `C<sub>c</sub> × (${f2(g.D_in)} / 9.81)<sup>0.5</sup>`, `<b>${f3(st.twoMass.Tc_full)} sec</b>`)}
      ${ln('Design Horizontal Coeffs (A<sub>h</sub>)<sub>i</sub> &amp; (A<sub>h</sub>)<sub>c</sub>', `(A<sub>h</sub>)<sub>i</sub> = ${fr(`Z·I·(S<sub>a</sub>/g)`, `2·R`)} = <b>${f4(st.twoMass.Ah_i_full)}</b> &nbsp;;&nbsp; (A<sub>h</sub>)<sub>c</sub> (0.5% damp, ×1.75) = <b>${f4(st.twoMass.Ah_c_full)}</b>`)}
      ${ln('Base Shear (V<sub>i</sub>, V<sub>c</sub> &amp; Total)', `V<sub>i</sub> = ${f1(st.twoMass.Vi_full_kN)} kN, V<sub>c</sub> = ${f1(st.twoMass.Vc_full_kN)} kN &nbsp;→&nbsp; V<sub>seis</sub> = √(V<sub>i</sub>² + V<sub>c</sub>²)`, `<b>${f1(st.twoMass.V_seis_full_kN)} kN</b>`)}
      ${ln('Total Overturning Moment (Full)', `M<sub>seis</sub> = √(M<sub>i</sub>² + M<sub>c</sub>²)`, `<b>${f1(st.twoMass.M_seis_full_kNm)} kNm</b>`)}
      ${ln('<b>Sloshing Wave Height (Cl. 4.11)</b>', `d<sub>max</sub> = (A<sub>h</sub>)<sub>c</sub> × R × D / 2 = <b>${f2(des.loads.sloshingWaveM)} m</b> vs Freeboard ${f2(g.freeboard)} m, ${ok(chk.sloshingSafe)}`)}

      <div class="sub">5.1(c) Seismic Load — Tank Empty</div>
      ${ln('Empty Impulsive Period &amp; Shear', `T<sub>i</sub> = ${f3(st.twoMass.Ti_empty)} s &nbsp;;&nbsp; (A<sub>h</sub>)<sub>i</sub> = ${f4(st.twoMass.Ah_i_empty)} &nbsp;;&nbsp; V<sub>empty</sub> = <b>${f1(st.twoMass.V_seis_empty_kN)} kN</b> &nbsp;;&nbsp; OTM = <b>${f1(st.twoMass.M_seis_empty_kNm)} kNm</b>`)}

      <div class="sub">5.1(d) Hydrodynamic Pressure on Cylindrical Wall</div>
      ${ln('Components (at wall base)', `p<sub>iw</sub> = ${f2(st.hydrodynamic.piw_kPa)}, p<sub>cw</sub> = ${f2(st.hydrodynamic.pcw_bot_kPa)}, p<sub>ww</sub> = ${f2(st.hydrodynamic.pww_kPa)}, p<sub>v</sub> = ${f2(st.hydrodynamic.pv_kPa)} kPa`)}
      ${ln('Combined Hydrodynamic Pressure, P', `√[ (p<sub>iw</sub>+p<sub>ww</sub>)² + p<sub>cw</sub>² + p<sub>v</sub>² ] = <b>${f2(st.hydrodynamic.P_hydro_kPa)} kPa</b> (${f2(st.hydrodynamic.hydroPct)}% of hydrostatic ≤ 33.3%), ${ok(chk.hydroSafe)}`)}

      <div class="sub">5.1(e–f) Wind Loads (IS 875 Part 3:2015) &amp; Governing Lateral Case</div>
      ${ln('Design Wind Speed &amp; Pressure', `V<sub>z</sub> (cont / stag) = ${f2(st.wind.VzCont)} / ${f2(st.wind.VzStag)} m/s &nbsp;→&nbsp; p<sub>z</sub> = ${f2(st.wind.pzCont_kPa)} / ${f2(st.wind.pzStag_kPa)} kPa`)}
      ${ln('Wind Force &amp; Base Shear', `Container = ${f1(st.wind.windCont_kN)} kN &nbsp;;&nbsp; Panel = ${f1(st.wind.windPerPanel_kN)} kN &nbsp;→&nbsp; V<sub>wind</sub> = <b>${f1(st.wind.V_wind_base_kN)} kN</b>, OTM = <b>${f1(st.wind.M_wind_kNm)} kNm</b>`)}
      ${ln('<b>Governing Lateral Load</b>', `Base Shear = <b>${f1(des.loads.governingShearKn)} kN</b> (${des.loads.governingShearCase}) &nbsp;;&nbsp; OTM = <b>${f1(des.loads.governingOtmKnM)} kNm</b> (${des.loads.governingOtmCase})`)}
      ${ln('P-Δ and vertical earthquake', `sway adds ×${f3(st.pdCol)} to the column moments, ×${f3(st.pdOtm)} to the overturning (included) &nbsp;;&nbsp; 0.3 A<sub>v</sub> = ${f3(st.evShare)} on the weight`)}

      <div class="sub">5.2 Design of Staging Columns (${g.nCols} Nos × Ø${g.colDiaMm} mm, ${inp.tankGrade})</div>
      ${ln('Total vertical load &amp; Load / column', `${f1(st.column.totalColBase_kN)} / ${g.nCols}`, `<b>${f1(st.column.loadPerCol_kN)} kN</b> (+ Leeward ΔP = ${f1(st.column.addThrustLeeward_kN)} kN)`)}
      ${ln('Factored Axial &amp; Moment (Bending Axis)', `P<sub>u</sub> = <b>${f1(st.column.Pu_col_kN)} kN</b> &nbsp;;&nbsp; M<sub>u</sub> = <b>${f1(st.column.Mu_col_kNm)} kNm</b> (M<sub>col</sub> = ${f1(st.column.M_col_kNm)} kNm)`)}
      ${ln('Slenderness (IS 456 Annex E, sway)', `l<sub>e</sub> = ${f2(st.column.leFactor)} × ${f2(g.clearPanelH)} m &nbsp;;&nbsp; l<sub>e</sub>/D = ${f1(st.column.slenderness)} ${st.column.slenderness > 12 ? '&gt; 12: added moment P<sub>u</sub>·D/2000·(l<sub>e</sub>/D)² included' : '≤ 12: short column'}`)}
      <table>
        <thead><tr><th>Load case (strain compatibility, IS 456 Cl. 39)</th><th>P<sub>u</sub> (kN)</th><th>M<sub>u</sub> (kNm)</th><th>M capacity at P<sub>u</sub> (kNm)</th></tr></thead>
        <tbody>${st.column.cases.map((x) => `<tr><td>${x.name}</td><td class="r">${f1(x.Pu_kN)}</td><td class="r">${f1(x.Mu_kNm)}</td><td class="r">${f1(x.Mcap_kNm)}</td></tr>`).join('')}</tbody>
      </table>
      ${ln('Leeward Column, Axial', `P<sub>u,leeward</sub> = <b>${f1(st.column.Pu_leeward_kN)} kN</b> ≤ Axial Capacity <b>${f1(st.column.Pu_colCap_kN)} kN</b> &nbsp;;&nbsp; ${f2(st.column.axialMpa)} ≤ 0.40 f<sub>ck</sub> = ${f2(st.column.axialMax)} MPa &nbsp;;&nbsp; highest use ${Math.round(st.column.use * 100)}%, ${ok(chk.colSafe)}`)}
      ${ln('Rings: Confinement &amp; Shear (IS 13920 Cl. 7)', `V<sub>u</sub> when the braces yield = ${f1(st.column.Vu_col_kN)} kN &nbsp;;&nbsp; Ø${st.column.ties.dia} @ ${st.column.ties.endMm} over ${st.column.ties.l0Mm} mm, ${ok(chk.colShearSafe)}`)}
      <div class="txt">Provide <b>${st.column.bars.nos}-Ø${st.column.bars.dia}</b> longitudinal bars (${f2(st.column.bars.astProvCm2)} cm²) + Ø${st.column.ties.dia} rings @ ${st.column.ties.endMm} c/c over ${st.column.ties.l0Mm} mm above and below every joint &amp; ${st.column.ties.midMm} c/c between.</div>

      <div class="sub">5.3 Design of Staging Braces (${g.nBraceTiers} Tiers × ${g.braceW} mm × ${g.braceD} mm)</div>
      ${ln('Design Forces &amp; Steel', `M<sub>u</sub> = <b>${f1(st.brace.Mu_brace_kNm)} kNm</b> &nbsp;;&nbsp; V<sub>u</sub> = <b>${f1(st.brace.Vu_brace_kN)} kN</b> &nbsp;;&nbsp; A<sub>st</sub> req = ${f2(st.brace.astBraceReq)} cm²`)}
      ${ln('<b>IS 13920 Strong-Column Weak-Beam</b>', `ΣM<sub>c</sub> / ΣM<sub>b</sub> = <b>${f2(st.brace.scwbRatio)}</b> ≥ 1.4 &nbsp;;&nbsp; M<sub>c</sub> = ${f1(st.brace.Mc_cap_kNm)}, M<sub>b</sub> = ${f1(st.brace.Mb_cap_kNm)} kNm, ${ok(chk.scwbSafe)}`)}
      ${ln('Brace shear when its ends yield (Cl. 6.3.3)', `V<sub>u</sub> = ${f1(st.brace.Vu_brace_kN)} kN on the stirrups alone, ${ok(chk.braceSafe)}`)}
      ${ln('Beam–Column Joint Shear (Cl. 9.1)', `τ<sub>j</sub> = ${f2(st.column.tauJoint)} ≤ ${f2(st.column.tauJointMax)} MPa, ${ok(chk.jointSafe)}`)}
      <div class="txt">Provide <b>${st.brace.bars.nos}-Ø${st.brace.bars.dia}</b> top &amp; bottom + 2L-Ø${st.brace.stirrDia} stirrups (${st.brace.stirrups.text}) @ ${st.brace.stirrups.endMm} / ${st.brace.stirrups.midMm} c/c.</div>

      <div class="sec">6.0 FOUNDATION — TAPERED ANNULAR RAFT &amp; RING BEAM (${inp.foundGrade}, LSM)</div>
      ${ln('Total Vertical Load at Foundation', `Container + Staging + Foundation + Backfill surcharge`, `<b>${f1(f.loadFound_kN)} kN</b>`)}
      ${ln('Annular Raft Dimensions', `OD = <b>${f2(g.raftOuterD)} m</b>, ID = <b>${f2(g.raftInnerD)} m</b> (W = ${f2(g.raftWidthM)} m) &nbsp;;&nbsp; A = ${f2(f.raftAreaM2)} m² &nbsp;;&nbsp; Z = ${f2(f.raftZ_m3)} m³`)}
      ${ln('Static Bearing Pressure, q', `${fr(`${f1(f.loadFound_kN)}`, `${f2(f.raftAreaM2)}`)} = <b>${f2(f.qStatic_kPa)} kPa</b> ≤ SBC (${inp.sbcKpa} kPa), ${ok(chk.bearingStaticSafe)}`)}
      ${ln('Combined EQ/Wind Pressure, q<sub>max</sub>', `${f2(f.qStatic_kPa)}${st.evShare ? ` × ${f3(1 + st.evShare)}` : ''} + ${f2(f.qOtm_kPa)} = <b>${f2(f.qMaxSeis_kPa)} kPa</b> ≤ ${f.bearingRise}×SBC (${f1(inp.sbcKpa * f.bearingRise)} kPa), ${ok(chk.bearingCombinedSafe)}`)}
      ${ln('Overturning, Sliding, Floating', `FOS ${f2(f.fosOver)} / ${f2(f.fosSlide)} ≥ 1.5, ${ok(chk.stabilitySafe)} &nbsp;;&nbsp; ground water ${f.waterBelowGlM > 0 ? `has to stay ${f2(f.waterBelowGlM)} m below ground while the tank is empty` : 'may rise to the ground'} (FOS 1.25)`)}
      ${ln('Punching Shear at Columns (IS 456 Cl. 31.6)', `τ<sub>v</sub> = ${f2(f.tauPunch)} ≤ ${f2(f.tauPunchMax)} MPa, ${ok(chk.punchSafe)}`)}
      ${ln('Ring Beam: Shear + Torsion (IS 456 Cl. 41)', `τ<sub>ve</sub> = ${f2(f.ringBeam.shear.tauVe)} ≤ ${f2(f.ringBeam.shear.tauMax)} MPa &nbsp;;&nbsp; ${f.ringBeam.legs}L-Ø${f.ringBeam.stirrDia} @ ${f.ringBeam.stirrups.endMm} / ${f.ringBeam.stirrups.midMm}, side faces ${f.ringBeam.sideBars.nos}-Ø${f.ringBeam.sideBars.dia} each, ${ok(chk.foundBeamSafe)}`)}
      ${ln('Staircase Columns &amp; Footing', `M<sub>u</sub> = ${f1(sc.stairMu)} ≤ ${f1(sc.stairColCap)} kNm &nbsp;;&nbsp; footing punching ${f2(sc.stairTauPunch)}, one-way ${f2(sc.stairTauV)} MPa, ${ok(chk.stairSafe)}`)}
      ${ln('Tank Empty + EQ/Wind Uplift Check', `q<sub>min,empty</sub> = <b>${f2(f.qMinEmpty_kPa)} kPa</b> ≥ 0 (No uplift), ${ok(chk.upliftSafe)}`)}
      ${ln('Cantilever Moments &amp; Tapered Slab', `M<sub>out</sub> = ${f1(f.M_raftOut_kNm)} kNm/m &nbsp;;&nbsp; M<sub>in</sub> = ${f1(f.M_raftIn_kNm)} kNm/m &nbsp;;&nbsp; Slab t = <b>${g.raftThickMm} → ${g.raftEdgeThickMm} mm</b>`)}
      ${ln('One-Way Shear Check', `V<sub>u</sub> = ${f1(f.VuRaft_kN_m)} kN/m &nbsp;→&nbsp; τ<sub>v</sub> = <b>${f2(f.tauV_raft)} MPa</b> ≤ τ<sub>c</sub> = ${f2(f.tauC_raft)} MPa, ${ok(chk.raftShearSafe)}`)}
      <div class="txt">Provide bottom radial steel <b>${f.radBars.nos}-Ø${f.radBars.dia} @ ${f.radBars.spacingMm} c/c</b> (${f.radStops.half > g.raftInnerD / 2 ? `half of them stop at R = ${f2(f.radStops.half)} m${f.radStops.quarter > g.raftInnerD / 2 ? `, a quarter at R = ${f2(f.radStops.quarter)} m` : ''}` : 'all of them over the full width'}) + Ø12 distribution hoops + Ø10@200 top mesh.</div>
      <div class="sub">6.1 Foundation Ring Beam (${g.foundRingW} mm × ${g.foundRingD} mm)</div>
      ${ln('Design Forces &amp; Bars', `M<sub>hog</sub> = ${f1(f.ringBeam.M_hog_kNm)} kNm, M<sub>sag</sub> = ${f1(f.ringBeam.M_sag_kNm)} kNm, V = ${f1(f.ringBeam.V_kN)} kN &nbsp;→&nbsp; Top <b>${f.ringBeam.topBars.nos}-Ø${f.ringBeam.topBars.dia}</b>, Bot <b>${f.ringBeam.botBars.nos}-Ø${f.ringBeam.botBars.dia}</b>, 2L-Ø12.`)}

      <div class="sec">7.0 STAIR CASE (${inp.foundGrade}) &amp; HYDRAULIC PIPING</div>
      ${ln('Staircase Layout', `Width = ${g.stairWidthMm} mm &nbsp;;&nbsp; RL Balcony = ${f2(g.rlBalconyM)} m, RL Roof = ${f2(g.rlRoofM)} m &nbsp;;&nbsp; ${sc.nFlights} Flights (${sc.nFlightsToBalc} + ${sc.nFlightsBalcToRoof}), Risers ${[...new Set(sc.flights.map((x) => `${x.risers} × ${x.riserMm} mm`))].join(' / ')}, Tread ${sc.treadMm} mm`)}
      ${ln('7.1 Flights &amp; Landings (Waist ' + g.waistMm + ' mm)', `Span = ${f2(sc.stairSpanM)} m &nbsp;;&nbsp; M<sub>u</sub> = ${f2(sc.MuFlight_kNm)} kNm &nbsp;;&nbsp; A<sub>st</sub> = ${f2(sc.astFlight)} cm² &nbsp;→&nbsp; <b>${sc.flightBars.nos}-Ø${sc.flightBars.dia}</b> main + Ø8@200 dist, ${okRow('stairSafe', 'Staircase slab')}`)}
      ${ln('7.2 Columns &amp; Isolated Footing', `2 Nos Ø${g.stairColDiaMm} mm (Load = ${f1(sc.stairColLoad_kN)} kN, ${sc.stairColBars.nos}-Ø${sc.stairColBars.dia} + Ø8@100/190) &nbsp;;&nbsp; Footing <b>${f2(sc.stairFootingSizeM)}×${f2(sc.stairFootingSizeM)} m</b> (t=${sc.stairFootThickMm}→150 mm, q=${f1(sc.stairFootQ_kPa)} kPa), Ø10@150 B/W.${sc.stairOutM > 0 ? ` Staircase set <b>${f2(sc.stairOutM)} m</b> out from the balcony so that its footings stand clear of the raft; the landing reaches across.` : ''}`)}
      ${ln('7.3 Auto-Sized Pipes (' + des.pipes.pipeClass + ')', `${des.pipes.byFlow ? 'For the flows of the network design' : 'From the capacity'}, 1 m/s in and out: Inlet <b>Ø${des.pipes.inletMm} mm</b> &nbsp;;&nbsp; Outlet <b>Ø${des.pipes.outletMm} mm</b> &nbsp;;&nbsp; Overflow <b>Ø${des.pipes.overflowMm} mm</b> &nbsp;;&nbsp; Scour <b>Ø${des.pipes.scourMm} mm</b>`)}

      <div class="sec">8.0 QUANTITY SCHEDULE &amp; BAR BENDING SCHEDULE (BBS)</div>
      <table>
        <thead><tr><th>Ref</th><th>Structural Element</th><th>Grade</th><th>Size / Dimensions</th><th>Reinforcement</th><th>RCC (m³)</th><th>Steel (kg)</th></tr></thead>
        <tbody>
          ${compRows}
          <tr><th colspan="5" style="text-align:left">GRAND TOTAL — ${inp.tankGrade}: ${t.concM30} m³ &bull; ${inp.foundGrade}: ${t.concM25} m³ &bull; PCC M15: ${t.concPcc} m³</th><th class="r">${f2(t.totalConcM3)}</th><th class="r">${t.totalSteelKg.toLocaleString()} (${t.totalSteelMT} MT)</th></tr>
        </tbody>
      </table>
      <div class="txt" style="margin-bottom:5px"><b>Dia-Wise Steel (${t.steelRatioKgPerM3} kg/m³ avg):</b> &nbsp; ${diaSummaryStr}</div>

      <div class="sub">Bar Bending Schedule (${des.bbs.length} Bar Marks — ${inp.steelGrade})</div>
      <table>
        <thead><tr><th>Mark</th><th>Element</th><th>Grade</th><th>Dia</th><th>Detail</th><th>Nos</th><th>Cut (m)</th><th>Total (m)</th><th>Wt (kg)</th></tr></thead>
        <tbody>
          ${bbsRows}
          <tr><th colspan="8" style="text-align:left">TOTAL REINFORCEMENT STEEL (${inp.steelGrade})</th><th class="r">${t.totalSteelKg.toLocaleString()} kg (${t.totalSteelMT} MT)</th></tr>
        </tbody>
      </table>

      <div class="ftr">
        <span>Generated by WaterLite Engineering Studio (IS 3370 / IS 1893 / IS 875 / IS 13920 / IS 456)</span>
        <span>${safeTankName} — ${inp.capKl} kL @ ${g.stagingM} m Staging</span>
      </div>

      <div id="drgSec" class="drg-wrap">
        <div class="pb"></div>
        <div class="sec">9.0 CONSTRUCTION DRAWING SHEETS (DRG-01 to DRG-04)</div>
        <div style="margin-bottom:8px">${buildSheetSVG(des, 'ga')}</div>
        <div class="pb"></div>
        <div style="margin-bottom:8px">${buildSheetSVG(des, 'container')}</div>
        <div class="pb"></div>
        <div style="margin-bottom:8px">${buildSheetSVG(des, 'stair')}</div>
        <div class="pb"></div>
        <div>${buildSheetSVG(des, 'bbs')}</div>
      </div>
      </body></html>`;
  }

  /**
   * Live-Formula Bar-by-Bar BBS & Concrete BOQ Excel (.xlsx) — 2 Sheets!
   */
  function buildIntzeBbsXlsx(des) {
    if (!des || !des.ok || !Xlsx) return new Uint8Array();
    const g = des.geometry, t = des.totals;
    const rows1 = [
      { style: 1, cells: [`Intze OHT Component BOQ — ${des.tankName} (${des.inputs.capKl} KL @ ${g.stagingM}m Staging)`] },
      { style: 2, cells: ['Ref', 'Structural Element', 'Grade', 'Size / Details', 'Reinforcement Summary', 'RCC (m³)', 'Steel (kg)'] }
    ];
    des.components.forEach((c) => {
      rows1.push([c.id, c.name, c.grade, c.size, c.bar, c.concM3, c.steelKg]);
    });
    const lastR1 = 2 + des.components.length;
    rows1.push({
      style: 6,
      cells: ['TOTAL', `RCC (${des.inputs.tankGrade}: ${t.concM30}m³, ${des.inputs.foundGrade}: ${t.concM25}m³) + PCC ${t.concPcc}m³`, '', '', '', { f: `SUM(F3:F${lastR1})`, v: t.totalConcM3 }, { f: `SUM(G3:G${lastR1})`, v: t.totalSteelKg }]
    });

    const rows2 = [
      { style: 1, cells: [`Detailed Bar Bending Schedule (BBS) — ${des.tankName} (${des.inputs.steelGrade})`] },
      { style: 2, cells: ['Bar Mark', 'Element', 'Grade', 'Shape', 'Dia (mm)', 'Detail', 'Nos', 'Cut Len (m)', 'Total Len (m)', 'Weight (kg)'] }
    ];
    des.bbs.forEach((b, i) => {
      const r = 3 + i;
      rows2.push([
        b.mark, b.element, b.grade, b.shape, b.barDiaMm, b.detail, b.nos, b.cutLenM,
        { f: `ROUND(G${r}*H${r},1)`, v: b.totalLenM },
        { f: `ROUND(I${r}*E${r}*E${r}/162.2,0)`, v: b.weightKg }
      ]);
    });
    const lastR2 = 2 + des.bbs.length;
    rows2.push({
      style: 6,
      cells: ['TOTAL', 'Grand Total Reinforcement Steel', '', '', '', '', '', '', { f: `SUM(I3:I${lastR2})`, v: r1(des.bbs.reduce((s, b) => s + b.totalLenM, 0)) }, { f: `SUM(J3:J${lastR2})`, v: t.totalSteelKg }]
    });

    return Xlsx.buildWorkbook([
      { name: 'Intze_BOQ_Summary', colWidths: [8, 30, 8, 32, 30, 12, 14], rows: rows1 },
      { name: 'Intze_Bar_by_Bar_BBS', colWidths: [10, 52, 8, 10, 10, 38, 10, 12, 13, 14], rows: rows2 }
    ]);
  }

  return {
    parseSbcOverrides,
    designIntzeTank, sizeTankPipes, fullWaterDepth, failedChecks, checkText, checkSummary, stagingFrame, MIN_SBC_KPA, STAGING_RANGE_M,
    buildSheetSVG,
    exportIntze4SheetDXF,
    buildCalcReportHtml,
    buildIntzeBbsXlsx
  };
});
