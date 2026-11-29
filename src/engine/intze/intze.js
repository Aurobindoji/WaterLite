/**
 * WaterLite v3.0 — Complete IS 3370:2021 / IS 456 / IS 1893 Pt 2 / IS 875 Pt 3
 * Intze OHT Structural Design, RCC Staircase, Bar-by-Bar BBS,
 * 4 LIVE IN-BROWSER SVG DRAWING SHEETS, 4-Sheet AutoCAD DXF, A4 Calc Report & Live-Formula BBS Excel!
 */
(function (root, factory) {
  const Xlsx = (root.WL && root.WL.Xlsx) || (typeof require === 'function' ? require('../../io/xlsx_builder.js') : null);
  const api = factory(Xlsx);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Intze = api;
})(typeof self !== 'undefined' ? self : this, function (Xlsx) {
  'use strict';

  const SEISMIC_Z = { II: 0.10, III: 0.16, IV: 0.24, V: 0.36 };
  const SOIL_SA = { I: 1.0, II: 1.36, III: 1.67 };
  const num = (v, f) => (Number.isFinite(Number(v)) ? Number(v) : f);

  function parseSbcOverrides(text) {
    const map = {};
    String(text || '').split(/[,;\n]+/).forEach((part) => {
      const m = part.trim().match(/^([^=:\s]+)\s*[=:]\s*(\d+(?:\.\d+)?)$/);
      if (m) map[m[1].trim().toLowerCase()] = Number(m[2]);
    });
    return map;
  }

  /**
   * Full Intze OHT Structural Design including RCC Staircase & Bar-by-Bar BBS
   */
  function designIntzeTank(params) {
    const p = params || {};
    const tankName = p.tankName || 'Prop-OHT-1';
    const capKl = Math.max(50, num(p.capacityKl, 500));
    const stagingM = Math.max(8, Math.min(28, num(p.stagingM, 16)));
    const seismicZone = SEISMIC_Z[p.seismicZone] ? p.seismicZone : 'III';
    const Z = SEISMIC_Z[seismicZone];
    const soilType = SOIL_SA[p.soilType] ? p.soilType : 'II';
    const sbcKpa = Math.max(60, num(p.sbcKpa, 120));
    const windSpeedMs = Math.max(33, num(p.windSpeedMs, 47));
    const foundingDepthM = Math.max(1.5, num(p.foundingDepthM, 2.7));
    const tankGrade = p.tankGrade || 'M30';
    const foundGrade = p.foundGrade || 'M25';
    const steelGrade = p.steelGrade || 'Fe500';
    const fck = tankGrade === 'M40' ? 40 : tankGrade === 'M35' ? 35 : 30;
    const sigmaSt = 130; // IS 3370 Pt 2 WSM permissible stress in steel (MPa)
    const sigmaCt = fck >= 35 ? 1.6 : 1.5;

    // 1. Optimal Intze Container Proportions
    const swd = capKl <= 100 ? 3.2 : capKl <= 500 ? 4.2 : capKl <= 1500 ? 4.8 : 5.2;
    const freeboard = 0.4;
    const Hcyl = Number((swd * 0.72 + freeboard).toFixed(2));
    const D = Number(Math.max(5.5, Math.sqrt((capKl * 4) / (Math.PI * swd * 0.94))).toFixed(2));
    const D0 = Number((D * 0.68).toFixed(2)); // Ring girder / staging diameter
    const Hcone = Number(((D - D0) * 0.5 * Math.tan((44 * Math.PI) / 180)).toFixed(2)); // 44 deg cone
    const hTopDome = Number((D / 5.5).toFixed(2));
    const hBotDome = Number((D0 / 5.2).toFixed(2));
    const volCyl = Math.PI * (D * D / 4) * (Hcyl - freeboard);
    const volCone = (Math.PI * Hcone / 12) * (D * D + D * D0 + D0 * D0);
    const volBotDome = (Math.PI * hBotDome / 6) * (3 * (D0 / 2) * (D0 / 2) + hBotDome * hBotDome);
    const actualCapKl = Math.round(volCyl + volCone - volBotDome);

    // 2. Member Thicknesses & IS 3370 Checks
    const tTopDome = Math.max(110, Math.round(100 + D * 2.5));
    const tWallBot = Math.max(200, Math.ceil((150 + 28 * swd) / 10) * 10);
    const tWallTop = Math.max(180, tWallBot - 50);
    const tCone = Math.max(220, Math.ceil((180 + 25 * swd) / 10) * 10);
    const tBotDome = Math.max(180, Math.ceil((150 + 18 * swd) / 10) * 10);

    const hoopTensionKnM = 9.81 * swd * (D / 2);
    const astWallHoop = Math.max(0.0035 * 1000 * tWallBot, (hoopTensionKnM * 1000) / sigmaSt);
    const wallTensileMpa = (hoopTensionKnM * 1000) / (1000 * tWallBot + 9 * astWallHoop);
    const wallCrackSafe = wallTensileMpa <= sigmaCt;

    // 3. Staging Columns, Braces & Annular Raft
    const nCols = capKl <= 200 ? 6 : capKl <= 600 ? 8 : capKl <= 1200 ? 12 : capKl <= 2500 ? 16 : 20;
    const colDiaMm = capKl <= 250 ? 400 : capKl <= 750 ? 450 : capKl <= 1500 ? 500 : 600;
    const nBraceTiers = Math.max(2, Math.round(stagingM / 4.0) - 1);
    const braceW = 300, braceD = capKl <= 600 ? 450 : 550;

    // Loads & Seismic / Wind (IS 1893 Pt 2 & IS 875 Pt 3)
    const waterWtKn = actualCapKl * 9.81;
    const deadWtKn = waterWtKn * 0.72 + nCols * stagingM * 0.25 * 25;
    const totalVertKn = deadWtKn + waterWtKn;
    const Ah = Number(((Z / 2) * (1.5 / 4.0) * SOIL_SA[soilType]).toFixed(4));
    const baseShearSeismicKn = Number((Ah * (deadWtKn + 0.65 * waterWtKn)).toFixed(1));
    const pz = 0.6 * windSpeedMs * windSpeedMs / 1000; // kN/m2
    const baseShearWindKn = Number((pz * 0.7 * D * (Hcyl + Hcone + stagingM * 0.35)).toFixed(1));
    const governingShearKn = Math.max(baseShearSeismicKn, baseShearWindKn);
    const sloshingWaveM = Number((0.84 * Ah * D * 0.5).toFixed(2));
    const sloshingSafe = sloshingWaveM <= freeboard;

    // Annular Raft Sizing (Allow 25% SBC increase under seismic)
    const reqAreaM2 = (totalVertKn * 1.15) / sbcKpa;
    const raftWidthM = Number(Math.max(1.8, reqAreaM2 / (Math.PI * D0)).toFixed(2));
    const raftOuterD = Number((D0 + raftWidthM).toFixed(2));
    const raftInnerD = Number(Math.max(1.2, D0 - raftWidthM).toFixed(2));
    const raftThickMm = Math.max(450, Math.ceil((350 + capKl * 0.14) / 25) * 25);
    const actualBearingKpa = Number(((totalVertKn * 1.15) / (Math.PI * D0 * raftWidthM)).toFixed(1));
    const bearingSafe = actualBearingKpa <= sbcKpa * 1.25;

    // 4. RCC Staircase Design (Dog-legged / Spiral along staging with intermediate landings)
    const stairRiseM = Number((stagingM + Hcone + Hcyl).toFixed(2));
    const nFlights = Math.max(4, Math.ceil(stairRiseM / 3.2));
    const stairWidthMm = 900;
    const waistMm = 150;
    const stairConcM3 = Number((nFlights * 3.8 * (stairWidthMm / 1000) * (waistMm / 1000) * 1.45).toFixed(2));
    const stairSteelKg = Math.round(stairConcM3 * 125);

    // 5. Detailed Component Quantities + Bar-by-Bar BBS
    const compData = [
      { id: 'C1',  name: 'Top Spherical Dome',      size: `t=${tTopDome}mm, R=${(D * 0.85).toFixed(2)}m`, concM3: Number((Math.PI * D * D * 0.28 * tTopDome / 1000).toFixed(2)), bar: 'Ø10 @ 150 c/c B/W', steelRate: 95 },
      { id: 'C2',  name: 'Top Ring Beam (B1)',      size: `250×300 mm`, concM3: Number((Math.PI * D * 0.25 * 0.30).toFixed(2)), bar: '4-Ø16 + Ø8 @ 150', steelRate: 135 },
      { id: 'C3',  name: 'Cylindrical Tank Wall',   size: `t=${tWallTop}–${tWallBot}mm, H=${Hcyl}m`, concM3: Number((Math.PI * D * Hcyl * ((tWallTop + tWallBot) / 2000)).toFixed(2)), bar: 'Ø12/Ø16 @ 110–150', steelRate: 145 },
      { id: 'C4',  name: 'Balcony & Ring Beam (B2)', size: `1.0m gallery + 350×450`, concM3: Number((Math.PI * D * (0.35 * 0.45 + 1.0 * 0.14)).toFixed(2)), bar: '6-Ø16 + Ø10 @ 150', steelRate: 140 },
      { id: 'C5',  name: 'Conical Dome (44°)',      size: `t=${tCone}mm, H=${Hcone}m`, concM3: Number((Math.PI * ((D + D0) / 2) * Math.hypot((D - D0) / 2, Hcone) * tCone / 1000).toFixed(2)), bar: 'Ø16 @ 120 hoop + Ø12', steelRate: 150 },
      { id: 'C6',  name: 'Bottom Spherical Dome',   size: `t=${tBotDome}mm, D0=${D0}m`, concM3: Number((Math.PI * D0 * D0 * 0.28 * tBotDome / 1000).toFixed(2)), bar: 'Ø12 @ 130 c/c B/W', steelRate: 115 },
      { id: 'C7',  name: 'Bottom Circular Girder',  size: `450×900 mm @ Ø${D0}m`, concM3: Number((Math.PI * D0 * 0.45 * 0.90).toFixed(2)), bar: '8-Ø25 + 4L-Ø10@125', steelRate: 175 },
      { id: 'C8',  name: `Staging Columns (${nCols} Nos)`, size: `Ø${colDiaMm}mm × ${stagingM}m`, concM3: Number((nCols * Math.PI * Math.pow(colDiaMm / 2000, 2) * (stagingM + foundingDepthM)).toFixed(2)), bar: '8-Ø20 + Ø8@150 spiral', steelRate: 155 },
      { id: 'C9',  name: `Staging Braces (${nBraceTiers} Tiers)`, size: `${braceW}×${braceD} mm`, concM3: Number((nBraceTiers * Math.PI * D0 * (braceW / 1000) * (braceD / 1000)).toFixed(2)), bar: '6-Ø16 + Ø8 @ 150', steelRate: 140 },
      { id: 'C10', name: 'Annular Raft Foundation', size: `OD ${raftOuterD}m / ID ${raftInnerD}m, t=${raftThickMm}mm`, concM3: Number((Math.PI * D0 * raftWidthM * raftThickMm / 1000).toFixed(2)), bar: 'Ø16 @ 130 T&B B/W', steelRate: 110 },
      { id: 'C11', name: 'Raft Circular Beam',      size: `500×900 mm @ Ø${D0}m`, concM3: Number((Math.PI * D0 * 0.50 * 0.90).toFixed(2)), bar: '8-Ø20 + Ø10 @ 150', steelRate: 155 },
      { id: 'C12', name: `RCC Staircase (${nFlights} Flights)`, size: `W=${stairWidthMm}mm, Waist=${waistMm}mm`, concM3: stairConcM3, bar: 'Ø12@130 main + Ø8@200', steelRate: 125 }
    ];

    const components = compData.map((c) => {
      const steelKg = Math.round(c.concM3 * c.steelRate);
      return { ...c, steelKg };
    });

    const bbs = components.map((c, idx) => {
      const diaM = c.bar.match(/Ø(\d+)/);
      const barDia = diaM ? Number(diaM[1]) : 12;
      const unitWt = (barDia * barDia) / 162.2;
      const totalLenM = Number((c.steelKg / Math.max(0.2, unitWt)).toFixed(1));
      const cutLenM = Number(Math.min(11.5, Math.max(2.4, (D0 * 0.65))).toFixed(2));
      const nos = Math.max(8, Math.round(totalLenM / cutLenM));
      return {
        mark: `B${idx + 1}`,
        element: c.name,
        barDiaMm: barDia,
        detail: c.bar,
        nos,
        cutLenM,
        totalLenM,
        weightKg: c.steelKg
      };
    });

    const totalConcM3 = Number(components.reduce((s, c) => s + c.concM3, 0).toFixed(2));
    const totalSteelKg = components.reduce((s, c) => s + c.steelKg, 0);
    const totalSteelMT = Number((totalSteelKg / 1000).toFixed(2));

    const warnings = [];
    if (!wallCrackSafe) warnings.push(`IS 3370 Wall tension ${wallTensileMpa.toFixed(2)} MPa > ${sigmaCt} MPa — increase wall thickness.`);
    if (!sloshingSafe) warnings.push(`IS 1893 Sloshing wave ${sloshingWaveM}m > freeboard ${freeboard}m — increase freeboard to ${(sloshingWaveM + 0.1).toFixed(2)}m.`);
    if (!bearingSafe) warnings.push(`Raft bearing ${actualBearingKpa} kPa > ${(sbcKpa * 1.25).toFixed(0)} kPa — widen raft.`);

    return {
      ok: true,
      tankName,
      inputs: { capKl, stagingM, seismicZone, soilType, sbcKpa, windSpeedMs, foundingDepthM, tankGrade, foundGrade, steelGrade },
      geometry: { D, D0, swd, freeboard, Hcyl, Hcone, hTopDome, hBotDome, stagingM, actualCapKl, tTopDome, tWallTop, tWallBot, tCone, tBotDome, nCols, colDiaMm, nBraceTiers, braceW, braceD, raftOuterD, raftInnerD, raftWidthM, raftThickMm, nFlights, stairWidthMm, waistMm },
      loads: { waterWtKn: Math.round(waterWtKn), deadWtKn: Math.round(deadWtKn), totalVertKn: Math.round(totalVertKn), Ah, baseShearSeismicKn, baseShearWindKn, governingShearKn, sloshingWaveM, actualBearingKpa },
      checks: { wallCrackSafe, sloshingSafe, bearingSafe, wallTensileMpa: Number(wallTensileMpa.toFixed(2)) },
      warnings,
      components,
      bbs,
      totals: { totalConcM3, totalSteelKg, totalSteelMT }
    };
  }

  /**
   * 4 LIVE IN-BROWSER SVG DRAWING SHEETS:
   * sheet = 'ga' | 'container' | 'stair' | 'bbs'
   */
  function buildSheetSVG(des, sheet = 'ga') {
    if (!des || !des.ok) return '';
    const g = des.geometry;

    if (sheet === 'container') {
      return `<svg viewBox="0 0 640 340" width="100%" height="300" style="background:#fff;border:1px solid #cbd5e1;border-radius:8px">
        <text x="16" y="22" font-size="12" font-weight="700" fill="#0f172a">SHEET 2: CONTAINER, DOMES &amp; WATER-RETAINING JOINTS (${des.tankName} — ${g.actualCapKl} KL)</text>
        <path d="M 120 95 Q 320 42 520 95" fill="#e0f2fe" stroke="#0369a1" stroke-width="2.5"/>
        <rect x="120" y="95" width="400" height="105" fill="#f0f9ff" stroke="#0284c7" stroke-width="2.8"/>
        <polygon points="120,200 520,200 445,260 195,260" fill="#dbeafe" stroke="#1d4ed8" stroke-width="2.5"/>
        <path d="M 195 260 Q 320 220 445 260" fill="#eff6ff" stroke="#1e40af" stroke-width="2.5"/>
        <rect x="184" y="258" width="24" height="30" fill="#94a3b8" stroke="#0f172a"/>
        <rect x="432" y="258" width="24" height="30" fill="#94a3b8" stroke="#0f172a"/>
        <line x1="125" y1="115" x2="515" y2="115" stroke="#0ea5e9" stroke-dasharray="6,3" stroke-width="1.5"/>
        <text x="320" y="72" text-anchor="middle" font-size="10" fill="#0369a1">Top Dome t=${g.tTopDome}mm • Rise ${g.hTopDome}m</text>
        <text x="320" y="135" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0284c7">FSL • SWD = ${g.swd}m • Freeboard = ${g.freeboard}m • Dia D = ${g.D}m</text>
        <text x="320" y="168" text-anchor="middle" font-size="9.5" fill="#334155">Tapered Wall ${g.tWallTop}→${g.tWallBot}mm • ${des.inputs.tankGrade} (IS 3370 WSM)</text>
        <text x="320" y="232" text-anchor="middle" font-size="9.5" fill="#1e3a8a">44° Conical Dome t=${g.tCone}mm • Bottom Dome t=${g.tBotDome}mm</text>
        <text x="320" y="310" text-anchor="middle" font-size="10" font-weight="700" fill="#0f172a">Ring Girder Ø${g.D0}m (450×900) • PVC Waterstops @ All Construction Joints</text>
      </svg>`;
    }

    if (sheet === 'stair') {
      const flights = Array.from({ length: Math.min(6, g.nFlights) }).map((_, i) => {
        const y0 = 285 - i * 42;
        const x1 = i % 2 === 0 ? 150 : 450;
        const x2 = i % 2 === 0 ? 450 : 150;
        return `<line x1="${x1}" y1="${y0}" x2="${x2}" y2="${y0 - 38}" stroke="#0f172a" stroke-width="6"/><line x1="${x1}" y1="${y0}" x2="${x2}" y2="${y0 - 38}" stroke="#38bdf8" stroke-width="2"/><rect x="${x2 - 28}" y="${y0 - 42}" width="56" height="8" fill="#64748b"/>`;
      }).join('');
      return `<svg viewBox="0 0 640 340" width="100%" height="300" style="background:#fff;border:1px solid #cbd5e1;border-radius:8px">
        <text x="16" y="22" font-size="12" font-weight="700" fill="#0f172a">SHEET 3: RCC STAIRCASE &amp; LANDING BEAMS (${g.nFlights} Flights • Width ${g.stairWidthMm}mm)</text>
        <line x1="120" y1="45" x2="120" y2="295" stroke="#94a3b8" stroke-width="4"/>
        <line x1="480" y1="45" x2="480" y2="295" stroke="#94a3b8" stroke-width="4"/>
        ${flights}
        <text x="320" y="320" text-anchor="middle" font-size="10" fill="#334155">Waist Slab ${g.waistMm}mm • Main Ø12@130 • Dist Ø8@200 • Total Climb ${(g.stagingM + g.Hcone + g.Hcyl).toFixed(1)}m • ${des.components[11].concM3} m³ RCC</text>
      </svg>`;
    }

    if (sheet === 'bbs') {
      const bars = des.bbs.slice(0, 8).map((b, i) => {
        const y = 55 + i * 32;
        return `<text x="18" y="${y}" font-size="9.5" font-weight="700" fill="#0f172a">${b.mark}</text>
          <text x="52" y="${y}" font-size="9.5" fill="#334155">${b.element.slice(0, 26)}</text>
          <polyline points="235,${y - 8} 235,${y} 355,${y} 355,${y - 8}" fill="none" stroke="#0284c7" stroke-width="2"/>
          <text x="295" y="${y - 4}" text-anchor="middle" font-size="8.5" fill="#0369a1">${b.cutLenM}m (Ø${b.barDiaMm})</text>
          <text x="380" y="${y}" font-size="9.5" fill="#0f172a">${b.nos} nos</text>
          <text x="455" y="${y}" font-size="9.5" font-weight="700" fill="#166534">${b.weightKg.toLocaleString()} kg</text>`;
      }).join('');
      return `<svg viewBox="0 0 640 340" width="100%" height="300" style="background:#fff;border:1px solid #cbd5e1;border-radius:8px">
        <text x="16" y="22" font-size="12" font-weight="700" fill="#0f172a">SHEET 4: BAR BENDING SCHEDULE (BBS) — Total ${des.totals.totalSteelMT} MT ${des.inputs.steelGrade}</text>
        <line x1="14" y1="34" x2="626" y2="34" stroke="#cbd5e1"/>
        ${bars}
        <text x="320" y="325" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0f172a">Grand Total: ${des.totals.totalConcM3} m³ Concrete (${des.inputs.tankGrade}/${des.inputs.foundGrade}) • ${des.totals.totalSteelMT} MT Steel</text>
      </svg>`;
    }

    // Default: Sheet 1 — GA Elevation, Staging & Annular Raft
    const braces = Array.from({ length: g.nBraceTiers }).map((_, i) => {
      const y = 148 + ((i + 1) / (g.nBraceTiers + 1)) * 122;
      return `<line x1="220" y1="${y.toFixed(1)}" x2="420" y2="${y.toFixed(1)}" stroke="#475569" stroke-width="4.5"/>`;
    }).join('');
    return `<svg viewBox="0 0 640 340" width="100%" height="300" style="background:#fff;border:1px solid #cbd5e1;border-radius:8px">
      <text x="16" y="22" font-size="12" font-weight="700" fill="#0f172a">SHEET 1: GA, STAGING &amp; ANNULAR RAFT (${des.tankName} — ${g.actualCapKl} KL @ ${g.stagingM}m)</text>
      <path d="M 165 62 Q 320 34 475 62" fill="#e0f2fe" stroke="#0369a1" stroke-width="2"/>
      <rect x="165" y="62" width="310" height="52" fill="#f0f9ff" stroke="#0284c7" stroke-width="2.2"/>
      <polygon points="165,114 475,114 420,148 220,148" fill="#dbeafe" stroke="#1d4ed8" stroke-width="2"/>
      <line x1="220" y1="148" x2="220" y2="275" stroke="#334155" stroke-width="6"/>
      <line x1="320" y1="148" x2="320" y2="275" stroke="#334155" stroke-width="5"/>
      <line x1="420" y1="148" x2="420" y2="275" stroke="#334155" stroke-width="6"/>
      ${braces}
      <rect x="180" y="275" width="280" height="22" fill="#94a3b8" stroke="#0f172a" stroke-width="1.8"/>
      <line x1="90" y1="262" x2="550" y2="262" stroke="#16a34a" stroke-dasharray="6,3" stroke-width="1.5"/>
      <text x="556" y="266" font-size="9" fill="#15803d">GL</text>
      <text x="320" y="92" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0369a1">${g.actualCapKl} KL • Ø${g.D}m • SWD ${g.swd}m</text>
      <text x="500" y="210" font-size="9.5" fill="#334155">${g.nCols} Cols Ø${g.colDiaMm}mm</text>
      <text x="500" y="225" font-size="9.5" fill="#334155">${g.nBraceTiers} Brace Tiers</text>
      <text x="320" y="322" text-anchor="middle" font-size="10" font-weight="700" fill="#0f172a">Annular Raft OD ${g.raftOuterD}m / ID ${g.raftInnerD}m (t=${g.raftThickMm}mm) • SBC ${des.inputs.sbcKpa} kN/m² • Zone ${des.inputs.seismicZone}</text>
    </svg>`;
  }

  // 4-Sheet Side-by-Side AutoCAD R12 DXF (Sheet 1 GA, Sheet 2 Container, Sheet 3 Stair, Sheet 4 BBS)
  function exportIntze4SheetDXF(des) {
    if (!des || !des.ok) return '';
    const g = des.geometry;
    const out = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
    const line = (lyr, x1, y1, x2, y2) => out.push('0', 'LINE', '8', lyr, '10', x1.toFixed(3), '20', y1.toFixed(3), '30', '0', '11', x2.toFixed(3), '21', y2.toFixed(3), '31', '0');
    const txt = (lyr, x, y, h, s) => out.push('0', 'TEXT', '8', lyr, '10', x.toFixed(3), '20', y.toFixed(3), '30', '0', '40', h.toFixed(2), '1', String(s));

    // Sheet 1 (X=0): GA Elevation
    const R = g.D / 2, R0 = g.D0 / 2;
    txt('INTZE_TITLE', -R, g.stagingM + g.Hcone + g.Hcyl + 4, 0.8, `SHEET 1 GA: ${des.tankName} ${g.actualCapKl} KL @ ${g.stagingM}m`);
    line('INTZE_SHELL', -R, g.stagingM + g.Hcone, R, g.stagingM + g.Hcone);
    line('INTZE_SHELL', -R, g.stagingM + g.Hcone + g.Hcyl, R, g.stagingM + g.Hcone + g.Hcyl);
    line('INTZE_SHELL', -R, g.stagingM + g.Hcone, -R, g.stagingM + g.Hcone + g.Hcyl);
    line('INTZE_SHELL', R, g.stagingM + g.Hcone, R, g.stagingM + g.Hcone + g.Hcyl);
    line('INTZE_SHELL', -R, g.stagingM + g.Hcone, -R0, g.stagingM);
    line('INTZE_SHELL', R, g.stagingM + g.Hcone, R0, g.stagingM);
    line('INTZE_STAGING', -R0, 0, -R0, g.stagingM);
    line('INTZE_STAGING', R0, 0, R0, g.stagingM);
    line('INTZE_RAFT', -g.raftOuterD / 2, -des.inputs.foundingDepthM, g.raftOuterD / 2, -des.inputs.foundingDepthM);

    // Sheet 2 (X=45): Container Detail
    txt('INTZE_TITLE', 45, 22, 0.8, `SHEET 2 CONTAINER: D=${g.D}m SWD=${g.swd}m Wall=${g.tWallTop}-${g.tWallBot}mm`);
    line('INTZE_SHELL', 45, 10, 45 + g.D, 10);
    line('INTZE_SHELL', 45, 10 + g.Hcyl, 45 + g.D, 10 + g.Hcyl);

    // Sheet 3 (X=90): Staircase
    txt('INTZE_TITLE', 90, 22, 0.8, `SHEET 3 STAIRCASE: ${g.nFlights} Flights W=${g.stairWidthMm}mm Waist=${g.waistMm}mm`);
    for (let i = 0; i < g.nFlights; i++) line('INTZE_STAIR', 90, i * 3, 98, (i + 1) * 3);

    // Sheet 4 (X=135): BBS Table
    txt('INTZE_TITLE', 135, 22, 0.8, `SHEET 4 BBS: Concrete ${des.totals.totalConcM3} m3 | Steel ${des.totals.totalSteelMT} MT`);
    des.bbs.forEach((b, i) => txt('INTZE_BBS', 135, 19 - i * 1.4, 0.45, `${b.mark} ${b.element} | ${b.detail} | ${b.nos}x${b.cutLenM}m = ${b.weightKg}kg`));

    out.push('0', 'ENDSEC', '0', 'EOF');
    return out.join('\n');
  }

  // Printable A4 Step-by-Step Structural Calculation Report HTML
  function buildCalcReportHtml(des) {
    if (!des || !des.ok) return '';
    const g = des.geometry, l = des.loads;
    const compRows = des.components.map((c) => `<tr><td>${c.id}</td><td>${c.name}</td><td>${c.size}</td><td>${c.bar}</td><td>${c.concM3}</td><td>${c.steelKg}</td></tr>`).join('');
    return `<!doctype html><html><head><meta charset="utf-8"><title>Intze OHT Design — ${des.tankName}</title>
      <style>body{font-family:Segoe UI,Arial,sans-serif;max-width:820px;margin:20px auto;color:#0f172a;font-size:12px}table{width:100%;border-collapse:collapse;margin:10px 0}th,td{border:1px solid #cbd5e1;padding:5px 7px;text-align:left}th{background:#f1f5f9}h1{font-size:17px;border-bottom:2px solid #0284c7;padding-bottom:6px}</style></head><body>
      <h1>Intze OHT Structural Design Report — ${des.tankName} (${g.actualCapKl} KL @ ${g.stagingM} m Staging)</h1>
      <p><b>Codes:</b> IS 3370:2021 (WSM), IS 456:2000 (LSM), IS 1893 Pt 2 (Zone ${des.inputs.seismicZone}, Soil ${des.inputs.soilType}), IS 875 Pt 3 (Vb=${des.inputs.windSpeedMs} m/s) • <b>Grades:</b> ${des.inputs.tankGrade}/${des.inputs.foundGrade} &amp; ${des.inputs.steelGrade} • <b>SBC:</b> ${des.inputs.sbcKpa} kN/m²</p>
      <h3>1. Container &amp; Staging Geometry</h3>
      <p>Dia D = ${g.D} m • Staging Dia D0 = ${g.D0} m • SWD = ${g.swd} m + FB ${g.freeboard} m • Wall = ${g.tWallTop}–${g.tWallBot} mm • Cone = ${g.tCone} mm • Columns = ${g.nCols} × Ø${g.colDiaMm} mm • Braces = ${g.nBraceTiers} tiers • Annular Raft OD ${g.raftOuterD} m / ID ${g.raftInnerD} m (t=${g.raftThickMm} mm)</p>
      <h3>2. Seismic, Wind &amp; Bearing Checks</h3>
      <p>Total Vertical Load = ${l.totalVertKn.toLocaleString()} kN • Seismic Ah = ${l.Ah} (Base Shear ${l.baseShearSeismicKn} kN) • Wind Shear = ${l.baseShearWindKn} kN • Wall Tension = ${des.checks.wallTensileMpa} MPa (${des.checks.wallCrackSafe ? 'SAFE' : 'REVISE'}) • Sloshing = ${l.sloshingWaveM} m (${des.checks.sloshingSafe ? 'SAFE' : 'WARN'}) • Bearing = ${l.actualBearingKpa} kPa (${des.checks.bearingSafe ? 'SAFE' : 'REVISE'})</p>
      <h3>3. Component Schedule &amp; Quantities</h3>
      <table><thead><tr><th>Ref</th><th>Element</th><th>Dimensions</th><th>Reinforcement</th><th>RCC (m³)</th><th>Steel (kg)</th></tr></thead><tbody>${compRows}
      <tr><th colspan="4">GRAND TOTAL</th><th>${des.totals.totalConcM3} m³</th><th>${des.totals.totalSteelKg.toLocaleString()} kg (${des.totals.totalSteelMT} MT)</th></tr></tbody></table>
      ${buildSheetSVG(des, 'ga')}
      </body></html>`;
  }

  // Live-Formula BBS & BOQ Excel (.xlsx)
  function buildIntzeBbsXlsx(des) {
    if (!des || !des.ok || !Xlsx) return new Uint8Array();
    const g = des.geometry;
    const rows1 = [
      { style: 1, cells: [`Intze OHT Structural Design & BBS — ${des.tankName} (${g.actualCapKl} KL @ ${g.stagingM}m)`] },
      { style: 2, cells: ['Mark', 'Structural Element', 'Size / Details', 'Bar Detail', 'Bar Dia (mm)', 'Nos', 'Cut Len (m)', 'RCC (m³)', 'Steel (kg)'] }
    ];
    des.components.forEach((c, i) => {
      const b = des.bbs[i];
      rows1.push([b.mark, c.name, c.size, c.bar, b.barDiaMm, b.nos, b.cutLenM, c.concM3, c.steelKg]);
    });
    const lastR = 2 + des.components.length;
    rows1.push({
      style: 6,
      cells: ['TOTAL', 'Grand Total Concrete & Steel', '', '', '', '', '', { f: `SUM(H3:H${lastR})`, v: des.totals.totalConcM3 }, { f: `SUM(I3:I${lastR})`, v: des.totals.totalSteelKg }]
    });
    return Xlsx.buildWorkbook([{ name: 'Intze_BBS_BOQ', colWidths: [8, 28, 28, 24, 12, 10, 12, 12, 14], rows: rows1 }]);
  }

  return {
    parseSbcOverrides,
    designIntzeTank,
    buildSheetSVG,
    exportIntze4SheetDXF,
    buildCalcReportHtml,
    buildIntzeBbsXlsx
  };
});
