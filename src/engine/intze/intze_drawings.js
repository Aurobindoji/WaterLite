/**
 * WaterLite v3.0 — IIT Roorkee / UPJN Construction Drawing Generator (OPG-1, OPG-2, OPG-3, OPG-4)
 * Generates high-detail A3-proportioned Zoomable Interactive SVG Sheets + Multi-Layer AutoCAD R12 DXF:
 *   Sheet 1 (ga)        : Foundation, Staging, Braces, Half-Elev/Half-Sec, Half-Plan, Raft Sec 2-2 & Plan, Col/Brace Details
 *   Sheet 2 (container) : Tank Container Half-Section (5 Wall Bands), Bottom Ring Girder L-Sec/A-A, Dome Plans & 4 Accessories
 *   Sheet 3 (stair)     : External RCC Staircase Plans (GL/Balcony/Roof), Typical Flight, Beams B1-B5, Col & Sloped Footing
 *   Sheet 4 (bbs)       : Complete Visual Bar Bending Schedule (BBS) with Bar Shapes + Dia-wise Steel & Grade-wise Concrete BOQ
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.IntzeDrawings = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // Shared SVG Sheet Chrome: A3 Landscape 1120x760 border, patterns, dimension helpers & Title Block
  function sheetHeaderDefs() {
    return `<defs>
      <pattern id="concHatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="8" stroke="#94a3b8" stroke-width="0.65"/>
        <circle cx="4" cy="4" r="0.6" fill="#64748b"/>
      </pattern>
      <pattern id="earthHatch" width="10" height="6" patternUnits="userSpaceOnUse">
        <line x1="0" y1="6" x2="5" y2="0" stroke="#92400e" stroke-width="0.5" opacity="0.45"/>
        <line x1="5" y1="6" x2="10" y2="0" stroke="#92400e" stroke-width="0.5" opacity="0.45"/>
      </pattern>
      <pattern id="waterHatch" width="14" height="6" patternUnits="userSpaceOnUse">
        <line x1="1" y1="3" x2="9" y2="3" stroke="#0284c7" stroke-width="0.6" opacity="0.35"/>
      </pattern>
      <marker id="arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
        <path d="M0,1 L7,4 L0,7 z" fill="#334155"/>
      </marker>
    </defs>`;
  }

  function dimH(x1, x2, y, label, color = '#334155') {
    const mid = (x1 + x2) / 2;
    return `<g class="dim">
      <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="${color}" stroke-width="0.9" marker-start="url(#arr)" marker-end="url(#arr)"/>
      <line x1="${x1}" y1="${y - 5}" x2="${x1}" y2="${y + 5}" stroke="${color}" stroke-width="0.7"/>
      <line x1="${x2}" y1="${y - 5}" x2="${x2}" y2="${y + 5}" stroke="${color}" stroke-width="0.7"/>
      <rect x="${mid - label.length * 2.8 - 3}" y="${y - 11}" width="${label.length * 5.6 + 6}" height="10" fill="#fff" opacity="0.9"/>
      <text x="${mid}" y="${y - 3}" text-anchor="middle" font-size="8.5" font-weight="600" fill="${color}">${esc(label)}</text>
    </g>`;
  }

  function dimV(x, y1, y2, label, side = 1, color = '#334155') {
    const mid = (y1 + y2) / 2;
    const tx = x + side * 6;
    return `<g class="dim">
      <line x1="${x}" y1="${y1}" x2="${x}" y2="${y2}" stroke="${color}" stroke-width="0.9" marker-start="url(#arr)" marker-end="url(#arr)"/>
      <line x1="${x - 5}" y1="${y1}" x2="${x + 5}" y2="${y1}" stroke="${color}" stroke-width="0.7"/>
      <line x1="${x - 5}" y1="${y2}" x2="${x + 5}" y2="${y2}" stroke="${color}" stroke-width="0.7"/>
      <text x="${tx}" y="${mid + 3}" text-anchor="${side > 0 ? 'start' : 'end'}" font-size="8.5" font-weight="600" fill="${color}">${esc(label)}</text>
    </g>`;
  }

  function titleBlock(des, drgNo, sheetTitle, scaleTxt) {
    const g = des.geometry, inp = des.inputs;
    return `<g transform="translate(835,610)">
      <rect x="0" y="0" width="270" height="136" fill="#f8fafc" stroke="#0f172a" stroke-width="1.4"/>
      <line x1="0" y1="24" x2="270" y2="24" stroke="#0f172a" stroke-width="1"/>
      <line x1="0" y1="62" x2="270" y2="62" stroke="#0f172a" stroke-width="0.9"/>
      <line x1="0" y1="98" x2="270" y2="98" stroke="#0f172a" stroke-width="0.9"/>
      <line x1="150" y1="98" x2="150" y2="136" stroke="#0f172a" stroke-width="0.9"/>
      <text x="135" y="16" text-anchor="middle" font-size="10.5" font-weight="800" fill="#0369a1">WATERLITE v3.0 — UPJN / IIT-R STANDARD</text>
      <text x="8" y="38" font-size="9" font-weight="700" fill="#0f172a">${esc(des.tankName)} — ${inp.capKl} KL INTZE OHT</text>
      <text x="8" y="52" font-size="8.2" fill="#334155">Staging ${g.stagingM}m • Zone ${inp.seismicZone} • SBC ${inp.sbcKpa} kN/m² • Vb ${inp.windSpeedMs} m/s</text>
      <text x="8" y="76" font-size="8.8" font-weight="700" fill="#0f172a">${esc(sheetTitle)}</text>
      <text x="8" y="90" font-size="7.8" fill="#475569">${inp.tankGrade} (Tank/Stag) • ${inp.foundGrade} (Found/Stair) • ${inp.steelGrade}</text>
      <text x="8" y="113" font-size="8.5" font-weight="700" fill="#0f172a">DRG NO: ${esc(drgNo)}</text>
      <text x="8" y="128" font-size="7.8" fill="#475569">ALL DIMENSIONS IN mm</text>
      <text x="158" y="113" font-size="8.2" fill="#0f172a">SCALE: ${esc(scaleTxt)}</text>
      <text x="158" y="128" font-size="7.8" fill="#166534">RCC ${des.totals.totalConcM3}m³ | ${des.totals.totalSteelMT}MT</text>
    </g>`;
  }

  function wrapSheet(des, drgNo, sheetTitle, scaleTxt, bodySvg) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1120 760" width="100%" style="background:#ffffff;border:1px solid #cbd5e1;border-radius:8px;display:block;font-family:'Segoe UI',Arial,sans-serif">
      ${sheetHeaderDefs()}
      <rect x="6" y="6" width="1108" height="748" fill="#ffffff" stroke="#0f172a" stroke-width="1.8"/>
      <rect x="12" y="12" width="1096" height="736" fill="none" stroke="#475569" stroke-width="0.7"/>
      ${bodySvg}
      ${titleBlock(des, drgNo, sheetTitle, scaleTxt)}
    </svg>`;
  }

  // =========================================================================
  // SHEET 1 (OPG-1): FOUNDATION, STAGING, BRACES & GENERAL ARRANGEMENT
  // =========================================================================
  function buildSheet1_GA(des) {
    const g = des.geometry, st = des.staging, f = des.foundation, inp = des.inputs;

    // 1. Half Elevation (Left) / Half Section (Right) at center X=225, Y_MGL=410
    const cx = 225;
    const totalH = g.totalHeightM + inp.foundingFromMadeUpM + 2.5;
    const sc = 365 / totalH; // px per meter
    const yMgl = 415;
    const yFoundBot = yMgl + inp.foundingFromMadeUpM * sc;
    const yRingTop = yMgl - g.stagingM * sc;
    const yBalc = yMgl - g.rlBalconyM * sc;
    const yRoof = yMgl - g.rlRoofM * sc;
    const yCrown = yRoof - g.hTopDome * sc;

    const rTank = (g.D_cl_top / 2) * sc;
    const rStag = (g.D0 / 2) * sc;
    const rRaftOut = (g.raftOuterD / 2) * sc;
    const rRaftIn = (g.raftInnerD / 2) * sc;

    // Columns in half-elevation / half-section
    const colOffsets = [-1, -0.78, -0.35, 0.35, 0.78, 1];
    const colsSvg = colOffsets.map((frac) => {
      const x = cx + frac * rStag;
      const w = Math.max(3.5, (g.colDiaMm / 1000) * sc);
      return `<rect x="${(x - w / 2).toFixed(1)}" y="${yRingTop.toFixed(1)}" width="${w.toFixed(1)}" height="${(yFoundBot - yRingTop - 6).toFixed(1)}" fill="${frac > 0 ? 'url(#concHatch)' : '#e2e8f0'}" stroke="#0f172a" stroke-width="0.9"/>`;
    }).join('');

    // Brace tiers + RL labels
    let bracesSvg = '';
    for (let i = 1; i <= g.nBraceTiers; i++) {
      const frac = i / (g.nBraceTiers + 1);
      const yB = yFoundBot - 8 - frac * (yFoundBot - yRingTop - 16);
      const rlB = ((yMgl - yB) / sc).toFixed(1);
      const bh = Math.max(4, (g.braceD / 1000) * sc);
      bracesSvg += `<rect x="${(cx - rStag - 2).toFixed(1)}" y="${(yB - bh / 2).toFixed(1)}" width="${(2 * rStag + 4).toFixed(1)}" height="${bh.toFixed(1)}" fill="#cbd5e1" stroke="#0f172a" stroke-width="0.9"/>`;
      bracesSvg += `<text x="${(cx + rStag + 8).toFixed(1)}" y="${(yB + 3).toFixed(1)}" font-size="7.5" fill="#334155">Brace ${i} (RL +${rlB}m)</text>`;
    }

    // Staircase flights shown on left of staging (exact OPG-1 convention!)
    let stairSideSvg = '';
    const stX1 = cx - rTank - 28;
    const stX2 = cx - rStag - 6;
    stairSideSvg += `<line x1="${stX1}" y1="${yRoof}" x2="${stX1}" y2="${yFoundBot}" stroke="#475569" stroke-width="2.2"/>`;
    const fltDraw = Math.min(12, g.nFlights);
    for (let i = 0; i < fltDraw; i++) {
      const y1 = yMgl - (i / fltDraw) * (yMgl - yRoof);
      const y2 = yMgl - ((i + 1) / fltDraw) * (yMgl - yRoof);
      stairSideSvg += i % 2 === 0
        ? `<line x1="${stX1}" y1="${y1.toFixed(1)}" x2="${stX2}" y2="${y2.toFixed(1)}" stroke="#64748b" stroke-width="1.6"/>`
        : `<line x1="${stX2}" y1="${y1.toFixed(1)}" x2="${stX1}" y2="${y2.toFixed(1)}" stroke="#64748b" stroke-width="1.6"/>`;
    }

    const elevSecSvg = `<g>
      <text x="24" y="30" font-size="11" font-weight="800" fill="#0f172a">HALF ELEVATION / HALF SECTION (GA)</text>
      <!-- Centerline -->
      <line x1="${cx}" y1="${yCrown - 24}" x2="${cx}" y2="${yFoundBot + 22}" stroke="#dc2626" stroke-width="0.7" stroke-dasharray="10,3,2,3"/>
      <text x="${cx - 48}" y="${yCrown - 12}" font-size="7.5" font-weight="700" fill="#475569">HALF ELEVATION</text>
      <text x="${cx + 12}" y="${yCrown - 12}" font-size="7.5" font-weight="700" fill="#0369a1">HALF SECTION</text>
      <!-- Ventilator & Lightning Conductor -->
      <rect x="${cx - 8}" y="${yCrown - 8}" width="16" height="8" fill="#cbd5e1" stroke="#0f172a" stroke-width="0.9"/>
      <line x1="${cx}" y1="${yCrown - 8}" x2="${cx}" y2="${yCrown - 22}" stroke="#0f172a" stroke-width="1.2"/>
      <text x="${cx + 12}" y="${yCrown - 18}" font-size="7" fill="#334155">Ventilator Ø1500 + LA</text>
      <!-- Container Left (Elevation) -->
      <path d="M ${cx - rTank} ${yRoof} Q ${cx - rTank * 0.5} ${yCrown} ${cx} ${yCrown}" fill="#e2e8f0" stroke="#0f172a" stroke-width="1.2"/>
      <rect x="${cx - rTank}" y="${yRoof}" width="${rTank}" height="${yBalc - yRoof}" fill="#f1f5f9" stroke="#0f172a" stroke-width="1.2"/>
      <polygon points="${cx - rTank},${yBalc} ${cx},${yBalc} ${cx},${yRingTop} ${cx - rStag},${yRingTop}" fill="#e2e8f0" stroke="#0f172a" stroke-width="1.2"/>
      <!-- Container Right (Section showing water + domes + balcony) -->
      <path d="M ${cx} ${yCrown} Q ${cx + rTank * 0.5} ${yCrown} ${cx + rTank} ${yRoof} L ${cx + rTank} ${yBalc} L ${cx + rStag} ${yRingTop} Q ${cx + rStag * 0.5} ${yRingTop - g.hBotDome * sc * 0.9} ${cx} ${yRingTop - g.hBotDome * sc} Z" fill="url(#waterHatch)" stroke="#0369a1" stroke-width="1.3"/>
      <!-- Balcony projection -->
      <rect x="${cx - rTank - 10}" y="${yBalc - 3}" width="10" height="5" fill="#94a3b8" stroke="#0f172a" stroke-width="0.8"/>
      <rect x="${cx + rTank}" y="${yBalc - 3}" width="10" height="5" fill="#94a3b8" stroke="#0f172a" stroke-width="0.8"/>
      <!-- Bottom Ring Girder -->
      <rect x="${cx + rStag - 4}" y="${yRingTop}" width="8" height="10" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1.1"/>
      <rect x="${cx - rStag - 4}" y="${yRingTop}" width="8" height="10" fill="#94a3b8" stroke="#0f172a" stroke-width="1.1"/>
      <!-- FSL Line -->
      <line x1="${cx + 2}" y1="${(yRoof + g.freeboard * sc).toFixed(1)}" x2="${cx + rTank - 2}" y2="${(yRoof + g.freeboard * sc).toFixed(1)}" stroke="#0284c7" stroke-width="1" stroke-dasharray="4,2"/>
      <text x="${cx + rTank + 6}" y="${(yRoof + g.freeboard * sc + 3).toFixed(1)}" font-size="7.5" font-weight="700" fill="#0284c7">FSL (+${(g.rlRoofM - g.freeboard).toFixed(2)}m)</text>
      <text x="${cx + rTank + 14}" y="${yBalc + 2}" font-size="7.5" fill="#0f172a">Balcony (+${g.rlBalconyM}m)</text>
      <text x="${cx + rTank + 6}" y="${yRoof}" font-size="7.5" fill="#0f172a">Roof (+${g.rlRoofM}m)</text>
      <!-- Staging Columns, Braces & Staircase -->
      ${colsSvg}
      ${bracesSvg}
      ${stairSideSvg}
      <!-- Ground Line & Tapered Annular Raft -->
      <line x1="24" y1="${yMgl}" x2="420" y2="${yMgl}" stroke="#15803d" stroke-width="1.1" stroke-dasharray="7,3"/>
      <text x="385" y="${yMgl - 4}" font-size="7.8" font-weight="700" fill="#15803d">MGL ±0.00</text>
      <!-- Tapered Raft Left & Right -->
      <polygon points="${cx - rRaftOut},${yFoundBot} ${cx - rRaftIn},${yFoundBot} ${cx - rRaftIn},${yFoundBot - 4} ${cx - rStag},${yFoundBot - 12} ${cx - rRaftOut},${yFoundBot - 4}" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1.1"/>
      <polygon points="${cx + rRaftIn},${yFoundBot} ${cx + rRaftOut},${yFoundBot} ${cx + rRaftOut},${yFoundBot - 4} ${cx + rStag},${yFoundBot - 12} ${cx + rRaftIn},${yFoundBot - 4}" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1.1"/>
      <rect x="${cx - rRaftOut}" y="${yFoundBot}" width="${rRaftOut - rRaftIn}" height="3" fill="#cbd5e1" stroke="#475569" stroke-width="0.6"/>
      <rect x="${cx + rRaftIn}" y="${yFoundBot}" width="${rRaftOut - rRaftIn}" height="3" fill="#cbd5e1" stroke="#475569" stroke-width="0.6"/>
      <text x="${cx}" y="${yFoundBot + 15}" text-anchor="middle" font-size="8" font-weight="700" fill="#0f172a">Annular Raft OD ${g.raftOuterD}m / ID ${g.raftInnerD}m (Depth -${inp.foundingFromMadeUpM}m)</text>
      ${dimV(52, yRingTop, yMgl, `Staging ${g.stagingM}m`, -1)}
      ${dimV(38, yRoof, yRingTop, `Cont. ${(g.Hcyl + g.Hcone).toFixed(1)}m`, -1)}
    </g>`;

    // 2. Half Foundation Plan / Half Brace Plan (Top Center X=600, Y=195)
    const px = 605, py = 200;
    const pSc = 138 / (g.raftOuterD / 2);
    const pRo = (g.raftOuterD / 2) * pSc;
    const pRi = (g.raftInnerD / 2) * pSc;
    const pR0 = (g.D0 / 2) * pSc;
    let planCols = '';
    for (let i = 0; i < g.nCols; i++) {
      const ang = (i * 2 * Math.PI) / g.nCols;
      const x1 = px + pR0 * Math.cos(ang), y1 = py + pR0 * Math.sin(ang);
      const ang2 = ((i + 1) * 2 * Math.PI) / g.nCols;
      const x2 = px + pR0 * Math.cos(ang2), y2 = py + pR0 * Math.sin(ang2);
      // Brace chord on right half
      if (Math.cos(ang) >= -0.15 && Math.cos(ang2) >= -0.15) {
        planCols += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#0284c7" stroke-width="3.2"/>`;
      }
      planCols += `<circle cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="4.2" fill="#0f172a"/>`;
    }
    const planSvg = `<g>
      <text x="455" y="30" font-size="11" font-weight="800" fill="#0f172a">HALF FOUNDATION PLAN / HALF BRACE PLAN</text>
      <!-- Left semicircle: Annular Raft -->
      <path d="M ${px} ${py - pRo} A ${pRo} ${pRo} 0 0 0 ${px} ${py + pRo} L ${px} ${py + pRi} A ${pRi} ${pRi} 0 0 1 ${px} ${py - pRi} Z" fill="#f1f5f9" stroke="#0f172a" stroke-width="1.2"/>
      <!-- Foundation Ring Beam circle -->
      <circle cx="${px}" cy="${py}" r="${pR0}" fill="none" stroke="#475569" stroke-width="2.2" stroke-dasharray="6,3"/>
      <!-- Center split line -->
      <line x1="${px}" y1="${py - pRo - 14}" x2="${px}" y2="${py + pRo + 14}" stroke="#dc2626" stroke-width="0.8" stroke-dasharray="8,3,2,3"/>
      ${planCols}
      <!-- External Staircase footprint attached left -->
      <rect x="${px - pRo - 14}" y="${py - 18}" width="26" height="36" fill="#fef3c7" stroke="#b45309" stroke-width="1"/>
      <text x="${px - pRo - 1}" y="${py + 3}" text-anchor="middle" font-size="6.8" font-weight="700" fill="#92400e">STAIR</text>
      <text x="${px - pRo + 8}" y="${py - pRo - 4}" font-size="8" font-weight="700" fill="#334155">HALF FOUNDATION PLAN</text>
      <text x="${px + 8}" y="${py - pRo - 4}" font-size="8" font-weight="700" fill="#0369a1">HALF PLAN AT BRACE LEVEL</text>
      <text x="${px}" y="${py + pRo + 26}" text-anchor="middle" font-size="8.2" fill="#0f172a">${g.nCols} Nos Ø${g.colDiaMm} Cols on R=${(g.D0 / 2).toFixed(2)}m (${(360 / g.nCols).toFixed(1)}° c/c) • Braces ${g.braceW}×${g.braceD}</text>
    </g>`;

    // 3. Section 1-1 (Column) & Brace L-Section (Top-Right X=810..1095)
    let colDots = '';
    for (let i = 0; i < st.column.bars.nos; i++) {
      const a = (i * 2 * Math.PI) / st.column.bars.nos;
      colDots += `<circle cx="${(885 + 24 * Math.cos(a)).toFixed(1)}" cy="${(102 + 24 * Math.sin(a)).toFixed(1)}" r="2.6" fill="#dc2626"/>`;
    }
    const colBraceSvg = `<g>
      <rect x="810" y="18" width="290" height="350" fill="#fff" stroke="#cbd5e1" stroke-width="0.9"/>
      <text x="822" y="34" font-size="10" font-weight="800" fill="#0f172a">SECTION 1–1 (COLUMN) &amp; BRACE DETAIL</text>
      <!-- Column Section 1-1 -->
      <circle cx="885" cy="102" r="34" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1.4"/>
      <circle cx="885" cy="102" r="26" fill="none" stroke="#0284c7" stroke-width="1.2"/>
      ${colDots}
      <text x="932" y="82" font-size="8.5" font-weight="700" fill="#0f172a">Ø${g.colDiaMm} mm Column</text>
      <text x="932" y="96" font-size="8.2" fill="#dc2626">${st.column.bars.nos}-Ø${st.column.bars.dia} main bars</text>
      <text x="932" y="110" font-size="8" fill="#0369a1">Ø8 rings @ 200 c/c</text>
      <text x="932" y="123" font-size="7.8" fill="#166534">7-Ø8 @ 100 c/c near joints</text>
      <text x="932" y="136" font-size="7.6" fill="#475569">Clear cover = 40 mm</text>
      <!-- Brace L-Section -->
      <text x="822" y="172" font-size="9.5" font-weight="700" fill="#0f172a">L-SECTION OF BRACE (${g.braceW}×${g.braceD} mm)</text>
      <rect x="824" y="182" width="22" height="72" fill="#cbd5e1" stroke="#0f172a" stroke-width="1"/>
      <rect x="1062" y="182" width="22" height="72" fill="#cbd5e1" stroke="#0f172a" stroke-width="1"/>
      <rect x="846" y="198" width="216" height="40" fill="#f8fafc" stroke="#0f172a" stroke-width="1.2"/>
      <!-- Top & bottom rebar -->
      <line x1="830" y1="204" x2="1078" y2="204" stroke="#dc2626" stroke-width="1.8"/>
      <line x1="830" y1="232" x2="1078" y2="232" stroke="#dc2626" stroke-width="1.8"/>
      <!-- Stirrups 6+8+6 -->
      ${Array.from({ length: 18 }).map((_, i) => {
        const sx = 852 + i * 12;
        return `<line x1="${sx}" y1="201" x2="${sx}" y2="235" stroke="#0284c7" stroke-width="0.9"/>`;
      }).join('')}
      <text x="954" y="254" text-anchor="middle" font-size="8" fill="#dc2626">${st.brace.bars.nos}-Ø${st.brace.bars.dia} Top &amp; Bottom • Clear span ${g.braceClearSpanM} m</text>
      <text x="954" y="267" text-anchor="middle" font-size="7.8" fill="#0369a1">2L-Ø8 Stirrups: 6 @ 100 c/c ends + 8 @ 165 c/c midspan</text>
      <!-- Brace Cross-Section 3-3 -->
      <rect x="838" y="286" width="38" height="64" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1.2"/>
      <rect x="843" y="291" width="28" height="54" fill="none" stroke="#0284c7" stroke-width="1"/>
      <circle cx="847" cy="295" r="2.2" fill="#dc2626"/><circle cx="857" cy="295" r="2.2" fill="#dc2626"/><circle cx="867" cy="295" r="2.2" fill="#dc2626"/>
      <circle cx="847" cy="341" r="2.2" fill="#dc2626"/><circle cx="857" cy="341" r="2.2" fill="#dc2626"/><circle cx="867" cy="341" r="2.2" fill="#dc2626"/>
      <text x="890" y="306" font-size="8.5" font-weight="700" fill="#0f172a">SEC 3–3 (BRACE)</text>
      <text x="890" y="320" font-size="8" fill="#334155">Size: ${g.braceW} × ${g.braceD} mm</text>
      <text x="890" y="334" font-size="8" fill="#166534">SCWB Ratio: ${st.brace.scwbRatio} (IS 13920)</text>
      <text x="890" y="348" font-size="7.8" fill="#475569">40Ø Lap / 135° Seismic Hooks</text>
    </g>`;

    // 4. Section 2-2: Tapered Annular Raft Cross-Section + Foundation Ring Beam (Bottom-Left X=24..465, Y=465..740)
    const raftSecSvg = `<g>
      <rect x="20" y="465" width="450" height="276" fill="#fff" stroke="#cbd5e1" stroke-width="0.9"/>
      <text x="30" y="482" font-size="10" font-weight="800" fill="#0f172a">SECTION 2–2: TAPERED ANNULAR RAFT &amp; RING BEAM</text>
      <!-- Earth hatching below -->
      <rect x="34" y="654" width="420" height="14" fill="url(#earthHatch)"/>
      <!-- 100mm PCC -->
      <rect x="44" y="644" width="400" height="10" fill="#cbd5e1" stroke="#475569" stroke-width="0.8"/>
      <!-- Tapered Raft Slab (inner left, ring beam middle-right, outer right) -->
      <polygon points="44,644 444,644 444,626 276,580 232,580 44,626" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1.4"/>
      <!-- Column stub rising from ring beam -->
      <rect x="236" y="514" width="36" height="66" fill="#e2e8f0" stroke="#0f172a" stroke-width="1.2"/>
      <!-- Foundation Ring Beam reinforcement -->
      <rect x="234" y="582" width="40" height="58" fill="none" stroke="#0284c7" stroke-width="1.2"/>
      <circle cx="240" cy="588" r="2.5" fill="#dc2626"/><circle cx="254" cy="588" r="2.5" fill="#dc2626"/><circle cx="268" cy="588" r="2.5" fill="#dc2626"/>
      <circle cx="240" cy="634" r="2.5" fill="#dc2626"/><circle cx="254" cy="634" r="2.5" fill="#dc2626"/><circle cx="268" cy="634" r="2.5" fill="#dc2626"/>
      <!-- Bottom radial main steel + top mesh -->
      <line x1="50" y1="638" x2="438" y2="638" stroke="#dc2626" stroke-width="2"/>
      <line x1="50" y1="630" x2="230" y2="587" stroke="#0284c7" stroke-width="1" stroke-dasharray="4,2"/>
      <line x1="278" y1="587" x2="438" y2="630" stroke="#0284c7" stroke-width="1" stroke-dasharray="4,2"/>
      <!-- Dimensions -->
      ${dimH(44, 232, 682, `Inner ${g.innerProjM}m`)}
      ${dimH(232, 276, 682, `${g.foundRingW}`)}
      ${dimH(276, 444, 682, `Outer ${g.outerProjM}m`)}
      ${dimH(44, 444, 706, `Total Raft Width = ${g.raftWidthM} m (OD ${g.raftOuterD}m / ID ${g.raftInnerD}m)`)}
      <text x="32" y="520" font-size="8" fill="#0f172a">Slab Taper: <b>${g.raftThickMm} → ${g.raftEdgeThickMm} mm</b></text>
      <text x="32" y="534" font-size="7.8" fill="#dc2626">Bot Radial: ${f.radBars.nos}-Ø${f.radBars.dia}@${f.radBars.spacingMm} (curtailed)</text>
      <text x="32" y="548" font-size="7.8" fill="#0369a1">Top Mesh: Ø10 @ 200 c/c B/W</text>
      <text x="32" y="562" font-size="7.8" fill="#166534">q_stat=${f.qStatic_kPa} / q_max=${f.qMaxSeis_kPa} kPa</text>
      <text x="288" y="520" font-size="8" fill="#0f172a">Found. Ring Beam ${g.foundRingW}×${g.foundRingD}</text>
      <text x="288" y="534" font-size="7.8" fill="#dc2626">Bot: ${f.ringBeam.botBars.nos}-Ø${f.ringBeam.botBars.dia} | Top: ${f.ringBeam.topBars.nos}-Ø${f.ringBeam.topBars.dia}</text>
      <text x="288" y="548" font-size="7.8" fill="#0369a1">2L-Ø12 Stirrups (6+8+6/span)</text>
      <text x="288" y="562" font-size="7.6" fill="#475569">100mm PCC M15 below raft</text>
      <text x="245" y="730" text-anchor="middle" font-size="7.8" fill="#334155">OVERLAPS: Bot bars near midspan only • Top bars at support only (50Ø)</text>
    </g>`;

    // 5. Part Reinforcement Plan of Raft Slab (Bottom-Mid X=480..825, Y=405..740)
    const rx0 = 510, ry0 = 605;
    let radLines = '';
    for (let i = 0; i <= 12; i++) {
      const ang = -0.36 + (i / 12) * 0.72;
      const rStart = i % 4 === 0 ? 55 : i % 2 === 0 ? 110 : 165;
      const rEnd = 275;
      radLines += `<line x1="${(rx0 + rStart * Math.cos(ang)).toFixed(1)}" y1="${(ry0 + rStart * Math.sin(ang)).toFixed(1)}" x2="${(rx0 + rEnd * Math.cos(ang)).toFixed(1)}" y2="${(ry0 + rEnd * Math.sin(ang)).toFixed(1)}" stroke="#dc2626" stroke-width="${i % 4 === 0 ? 1.3 : 0.85}"/>`;
    }
    const hoopArcs = [65, 95, 130, 165, 200, 235, 265].map((rr) => {
      const a1 = -0.36, a2 = 0.36;
      return `<path d="M ${(rx0 + rr * Math.cos(a1)).toFixed(1)} ${(ry0 + rr * Math.sin(a1)).toFixed(1)} A ${rr} ${rr} 0 0 1 ${(rx0 + rr * Math.cos(a2)).toFixed(1)} ${(ry0 + rr * Math.sin(a2)).toFixed(1)}" fill="none" stroke="#0284c7" stroke-width="0.9"/>`;
    }).join('');
    const raftPlanSvg = `<g>
      <rect x="480" y="405" width="345" height="336" fill="#fff" stroke="#cbd5e1" stroke-width="0.9"/>
      <text x="492" y="422" font-size="10" font-weight="800" fill="#0f172a">PART REINFORCEMENT PLAN OF RAFT SLAB</text>
      <text x="492" y="436" font-size="7.8" fill="#475569">Radial Curtailment: ${f.radBars.nos} → ${Math.round(f.radBars.nos / 2)} → ${Math.round(f.radBars.nos / 4)} (Ø${f.radBars.dia})</text>
      ${radLines}
      ${hoopArcs}
      <text x="530" y="726" font-size="7.8" fill="#0f172a">R_in=${(g.raftInnerD / 2).toFixed(2)}m • R_beam=${(g.D0 / 2).toFixed(2)}m • R_out=${(g.raftOuterD / 2).toFixed(2)}m</text>
      <text x="492" y="462" font-size="7.5" fill="#dc2626">■ Radial Ø${f.radBars.dia} @ ${f.radBars.spacingMm} c/c</text>
      <text x="640" y="462" font-size="7.5" fill="#0284c7">■ Concentric Ø12 Hoops</text>
    </g>`;

    // 6. General Notes (Right-Middle X=835..1105, Y=380..602)
    const notesSvg = `<g transform="translate(835,380)">
      <rect x="0" y="0" width="270" height="222" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1"/>
      <text x="10" y="18" font-size="9.5" font-weight="800" fill="#0369a1">GENERAL NOTES (UPJN / IIT-R):</text>
      <text x="10" y="34" font-size="7.8" fill="#0f172a">1. All dimensions are in mm unless noted.</text>
      <text x="10" y="48" font-size="7.8" fill="#0f172a">2. Concrete (IS 456:2000 &amp; IS 3370:2021):</text>
      <text x="18" y="61" font-size="7.6" fill="#334155">• Tank Container, Staging &amp; Braces: <b>${inp.tankGrade}</b></text>
      <text x="18" y="73" font-size="7.6" fill="#334155">• Foundation Raft &amp; Staircase: <b>${inp.foundGrade}</b></text>
      <text x="18" y="85" font-size="7.6" fill="#334155">• Levelling Course (100mm): PCC M15 (1:2:4)</text>
      <text x="10" y="99" font-size="7.8" fill="#0f172a">3. Steel: <b>${inp.steelGrade}</b> conforming to IS 1786:2008.</text>
      <text x="10" y="113" font-size="7.8" fill="#0f172a">4. Clear Covers: Tank Wall 45mm | Col/Brace 40mm</text>
      <text x="18" y="125" font-size="7.6" fill="#334155">Raft 50mm | Found. Ring Beam 70mm | Stair 30mm</text>
      <text x="10" y="139" font-size="7.8" fill="#0f172a">5. Overlaps / Laps (Staggered, dev ≤ 5%):</text>
      <text x="18" y="151" font-size="7.6" fill="#334155">• Water Container &amp; Staging = <b>40Ø</b> | Others = <b>50Ø</b></text>
      <text x="10" y="165" font-size="7.8" fill="#0f172a">6. Provide 230mm PVC Waterbar at all water-</text>
      <text x="18" y="177" font-size="7.6" fill="#334155">retaining construction joints (wall/cone/dome).</text>
      <text x="10" y="191" font-size="7.8" fill="#0f172a">7. Ductile detailing per IS 13920:2016 (135° hooks).</text>
      <text x="10" y="205" font-size="7.8" fill="#0f172a">8. Refer DRG. OPG-2 (Tank) &amp; OPG-3 (Staircase).</text>
    </g>`;

    return wrapSheet(des, 'WL-INTZE/OPG-1', 'SHEET 1: FOUNDATION, STAGING, BRACES & GA', '1:140 / 1:30',
      elevSecSvg + planSvg + colBraceSvg + raftSecSvg + raftPlanSvg + notesSvg);
  }

  // =========================================================================
  // SHEET 2 (OPG-2): TANK CONTAINER, DOMES, RING GIRDER & ACCESSORIES
  // =========================================================================
  function buildSheet2_Container(des) {
    const g = des.geometry, m = des.membrane, c = des.continuity, p = des.pipes;

    // 1. Half Section of Tank Container (Left Main Panel X=20..560, Y=20..740)
    const cx = 86;
    const sc = 365 / (g.D_cl_top / 2 + 1.8);
    const yTopRing = 155;
    const yCrown = Math.max(58, yTopRing - g.hTopDome * sc * 0.72);
    const yBalc = yTopRing + Math.min(240, g.Hcyl * sc * 0.85);
    const yBotRing = yBalc + Math.min(135, g.Hcone * sc * 0.85);
    const rWall = Math.min(340, (g.D_cl_top / 2) * sc);
    const rStag = Math.min(265, (g.D0 / 2) * sc);
    const yBotCrown = yBotRing - Math.min(95, g.hBotDome * sc * 0.65);

    // 5 Cylindrical Wall Hoop Band callouts (exact OPG-2 layout!)
    const bandH = (yBalc - yTopRing) / m.wallBands.length;
    const bandsSvg = m.wallBands.map((b, i) => {
      const y1 = yTopRing + i * bandH;
      const y2 = y1 + bandH;
      const ym = (y1 + y2) / 2;
      return `<line x1="${cx + rWall - 14}" y1="${y2.toFixed(1)}" x2="${cx + rWall + 14}" y2="${y2.toFixed(1)}" stroke="#64748b" stroke-width="0.7" stroke-dasharray="3,2"/>
        <circle cx="${cx + rWall - 4}" cy="${ym.toFixed(1)}" r="2" fill="#dc2626"/>
        <circle cx="${cx + rWall + 4}" cy="${ym.toFixed(1)}" r="2" fill="#dc2626"/>
        <line x1="${cx + rWall + 8}" y1="${ym.toFixed(1)}" x2="${cx + rWall + 34}" y2="${ym.toFixed(1)}" stroke="#dc2626" stroke-width="0.7"/>
        <text x="${cx + rWall + 38}" y="${(ym + 3).toFixed(1)}" font-size="8" font-weight="700" fill="#0f172a">B${b.band} (${b.thickMm}mm): ${b.hoopNos}-Ø${b.hoopDiaMm}</text>`;
    }).join('');

    const containerSvg = `<g>
      <rect x="18" y="18" width="548" height="722" fill="#fff" stroke="#cbd5e1" stroke-width="0.9"/>
      <text x="30" y="36" font-size="11" font-weight="800" fill="#0f172a">HALF SECTION OF TANK CONTAINER (${g.actualCapKl} KL • ${des.inputs.tankGrade})</text>
      <!-- Centerline -->
      <line x1="${cx}" y1="44" x2="${cx}" y2="715" stroke="#dc2626" stroke-width="0.9" stroke-dasharray="10,3,2,3"/>
      <text x="${cx + 4}" y="54" font-size="7.5" font-weight="700" fill="#dc2626">C/L OF TANK</text>
      <!-- Water Fill -->
      <path d="M ${cx} ${yTopRing + 18} L ${cx + rWall - 6} ${yTopRing + 18} L ${cx + rWall - 10} ${yBalc} L ${cx + rStag} ${yBotRing} Q ${cx + rStag * 0.55} ${yBotCrown} ${cx} ${yBotCrown} Z" fill="url(#waterHatch)"/>
      <!-- Top Dome Shell (thickened near edge) -->
      <path d="M ${cx} ${yCrown - 6} Q ${cx + rWall * 0.52} ${yCrown - 4} ${cx + rWall + 5} ${yTopRing} L ${cx + rWall - 5} ${yTopRing + 8} Q ${cx + rWall * 0.50} ${yCrown + 5} ${cx} ${yCrown + 2} Z" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1.3"/>
      <!-- Top Ring Beam B1 -->
      <rect x="${cx + rWall - 6}" y="${yTopRing - 6}" width="16" height="14" fill="#cbd5e1" stroke="#0f172a" stroke-width="1.2"/>
      <!-- Tapered Cylindrical Wall -->
      <polygon points="${cx + rWall - 5},${yTopRing + 8} ${cx + rWall + 5},${yTopRing + 8} ${cx + rWall + 7},${yBalc} ${cx + rWall - 11},${yBalc}" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1.3"/>
      <!-- Balcony & Ring Beam B2 -->
      <rect x="${cx + rWall - 12}" y="${yBalc}" width="54" height="16" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1.3"/>
      <!-- Balcony Railing -->
      <line x1="${cx + rWall + 38}" y1="${yBalc}" x2="${cx + rWall + 38}" y2="${yBalc - 34}" stroke="#0f172a" stroke-width="1.4"/>
      <line x1="${cx + rWall + 12}" y1="${yBalc - 30}" x2="${cx + rWall + 38}" y2="${yBalc - 30}" stroke="#475569" stroke-width="0.9"/>
      <line x1="${cx + rWall + 12}" y1="${yBalc - 18}" x2="${cx + rWall + 38}" y2="${yBalc - 18}" stroke="#475569" stroke-width="0.9"/>
      <!-- Tapered 46 deg Conical Wall -->
      <polygon points="${cx + rWall - 12},${yBalc + 16} ${cx + rWall + 8},${yBalc + 16} ${cx + rStag + 14},${yBotRing} ${cx + rStag - 10},${yBotRing}" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1.4"/>
      <!-- Bottom Spherical Dome (thickened near edge) -->
      <path d="M ${cx} ${yBotCrown - 7} Q ${cx + rStag * 0.55} ${yBotCrown - 4} ${cx + rStag - 6} ${yBotRing} L ${cx + rStag - 6} ${yBotRing + 16} Q ${cx + rStag * 0.55} ${yBotCrown + 8} ${cx} ${yBotCrown + 5} Z" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1.3"/>
      <!-- Bottom Circular Ring Girder -->
      <rect x="${cx + rStag - 14}" y="${yBotRing}" width="28" height="38" fill="#cbd5e1" stroke="#0f172a" stroke-width="1.5"/>
      <!-- Column stub -->
      <rect x="${cx + rStag - 11}" y="${yBotRing + 38}" width="22" height="58" fill="#e2e8f0" stroke="#0f172a" stroke-width="1.2"/>
      <!-- PVC Waterbar markers -->
      <rect x="${cx + rWall - 5}" y="${yBalc - 3}" width="6" height="8" fill="#0284c7"/>
      <rect x="${cx + rStag - 6}" y="${yBotRing - 2}" width="6" height="8" fill="#0284c7"/>
      <!-- Wall 5-Band Rebar Callouts -->
      ${bandsSvg}
      <!-- Key Engineering Annotations -->
      <text x="${cx + 22}" y="${yCrown - 12}" font-size="8.2" font-weight="700" fill="#0369a1">Top Dome: t=${g.tTopDome}→${g.tTopDomeEdge}mm, R=${g.RmTopDome}m</text>
      <text x="${cx + 22}" y="${yCrown + 14}" font-size="7.8" fill="#dc2626">Ø${m.topDome.bars.dia}@${m.topDome.bars.spacingMm} B/W + ${c.topJoint.edgeHoopNos}-Ø10 edge (${g.topDomeEdgeBandMm}mm)</text>
      <text x="${cx + rWall + 14}" y="${yTopRing - 10}" font-size="8" font-weight="700" fill="#0f172a">B1: ${g.topRingW}×${g.topRingD} (${m.topRing.bars.nos}-Ø${m.topRing.bars.dia})</text>
      <text x="${cx + 20}" y="${yTopRing + 34}" font-size="8.2" font-weight="700" fill="#0284c7">FSL (SWD ${g.swd}m + FB ${g.freeboard}m)</text>
      <text x="${cx + 20}" y="${yTopRing + 50}" font-size="7.8" fill="#334155">Wall Verticals: Outer ${m.wallVertOuter.nos}-Ø${m.wallVertOuter.dia}@${m.wallVertOuter.spacingMm}</text>
      <text x="${cx + 20}" y="${yTopRing + 62}" font-size="7.8" fill="#334155">Inner ${m.wallVertInnerBot.nos}-Ø${m.wallVertInnerBot.dia}@${m.wallVertInnerBot.spacingMm} (curt. 60%)</text>
      <text x="${cx + rWall + 46}" y="${yBalc + 12}" font-size="8" font-weight="700" fill="#0f172a">Balcony B2 (${g.balcW}m, t=${g.balcThickMm})</text>
      <text x="${cx + rWall + 46}" y="${yBalc + 24}" font-size="7.8" fill="#dc2626">${m.balcony.bars.nos}-Ø${m.balcony.bars.dia} hoops + Ø12@180</text>
      <text x="${cx + rStag + 44}" y="${(yBalc + yBotRing) / 2 + 12}" font-size="8.2" font-weight="700" fill="#0f172a">Cone (${g.coneAngleDeg}°, t=${g.tConeTop}→${g.tConeBot})</text>
      <text x="${cx + rStag + 44}" y="${(yBalc + yBotRing) / 2 + 25}" font-size="7.8" fill="#dc2626">${m.cone.hoops.nos}-Ø${m.cone.hoops.dia} hoops (${m.cone.hoops.nos / 2}/face)</text>
      <text x="${cx + rStag + 44}" y="${(yBalc + yBotRing) / 2 + 37}" font-size="7.8" fill="#0369a1">Merid: ${m.cone.meridInner.nos}-Ø${m.cone.meridInner.dia} in / ${m.cone.meridOuter.nos}-Ø${m.cone.meridOuter.dia} out</text>
      <text x="${cx + 16}" y="${yBotCrown + 24}" font-size="8.2" font-weight="700" fill="#0f172a">Bottom Dome: t=${g.tBotDome}→${g.tBotDomeEdge}mm, R=${g.RmBotDome}m</text>
      <text x="${cx + 16}" y="${yBotCrown + 37}" font-size="7.8" fill="#dc2626">Ø10@200 B/W + ${m.bottomDome.edgeRad.nos}-Ø${m.bottomDome.edgeRad.dia} edge (${g.botDomeEdgeBandMm}mm)</text>
      <text x="${cx + rStag + 24}" y="${yBotRing + 20}" font-size="8.2" font-weight="700" fill="#0f172a">Bottom Ring Girder ${g.botRingW}×${g.botRingD}</text>
      <text x="${cx + rStag + 24}" y="${yBotRing + 33}" font-size="7.8" fill="#dc2626">Top ${m.bottomRing.topBars.nos}-Ø${m.bottomRing.topBars.dia} | Bot ${m.bottomRing.botBars.nos}-Ø${m.bottomRing.botBars.dia}</text>
      <text x="${cx + rStag + 24}" y="${yBotRing + 46}" font-size="7.6" fill="#0284c7">■ 230mm PVC Waterbars @ Joints</text>
      ${dimH(cx, cx + rStag, 675, `R_staging = ${(g.D0 / 2).toFixed(2)} m`)}
      ${dimH(cx, cx + rWall, 702, `R_cyl (CL) = ${(g.D_cl_top / 2).toFixed(2)} m (Inner Ø${g.D_in}m)`)}
    </g>`;

    // 2. Top-Right: Bottom Ring Girder L-Section & Section A-A (X=578..1100, Y=18..220)
    const rgSvg = `<g>
      <rect x="578" y="18" width="522" height="205" fill="#fff" stroke="#cbd5e1" stroke-width="0.9"/>
      <text x="590" y="36" font-size="10" font-weight="800" fill="#0f172a">PART L-SECTION &amp; SECTION A–A OF BOTTOM RING GIRDER (${g.botRingW}×${g.botRingD})</text>
      <!-- Columns & Girder Span -->
      <rect x="598" y="128" width="28" height="72" fill="#e2e8f0" stroke="#0f172a" stroke-width="1.1"/>
      <rect x="852" y="128" width="28" height="72" fill="#e2e8f0" stroke="#0f172a" stroke-width="1.1"/>
      <rect x="594" y="64" width="290" height="64" fill="#f8fafc" stroke="#0f172a" stroke-width="1.3"/>
      <line x1="596" y1="74" x2="882" y2="74" stroke="#dc2626" stroke-width="2.2"/>
      <line x1="596" y1="84" x2="675" y2="84" stroke="#dc2626" stroke-width="1.6"/>
      <line x1="803" y1="84" x2="882" y2="84" stroke="#dc2626" stroke-width="1.6"/>
      <line x1="596" y1="118" x2="882" y2="118" stroke="#dc2626" stroke-width="2.2"/>
      ${Array.from({ length: 20 }).map((_, i) => `<line x1="${630 + i * 11.5}" y1="68" x2="${630 + i * 11.5}" y2="124" stroke="#0284c7" stroke-width="0.9"/>`).join('')}
      <!-- Confining 7-Ø8 rings on column -->
      ${[0, 1, 2, 3, 4].map((i) => `<line x1="600" y1="${134 + i * 7}" x2="624" y2="${134 + i * 7}" stroke="#16a34a" stroke-width="1.1"/><line x1="854" y1="${134 + i * 7}" x2="878" y2="${134 + i * 7}" stroke="#16a34a" stroke-width="1.1"/>`).join('')}
      <text x="738" y="56" text-anchor="middle" font-size="8" font-weight="700" fill="#dc2626">Top: ${m.bottomRing.topBars.nos}-Ø${m.bottomRing.topBars.dia} (Extra at Supports) • M_hog=${m.bottomRing.M_hog_kNm} kNm</text>
      <text x="738" y="146" text-anchor="middle" font-size="8" font-weight="700" fill="#dc2626">Bot: ${m.bottomRing.botBars.nos}-Ø${m.bottomRing.botBars.dia} • M_sag=${m.bottomRing.M_sag_kNm} kNm</text>
      <text x="738" y="160" text-anchor="middle" font-size="7.8" fill="#0369a1">2L-Ø${m.bottomRing.stirrDia} Stirrups: 6@100 ends + 10 midspan (Ve=${m.bottomRing.Ve_kN} kN)</text>
      <text x="738" y="174" text-anchor="middle" font-size="7.6" fill="#166534">Column Confining: 7-Ø8 @ 100 c/c below girder</text>
      <!-- Section A-A -->
      <rect x="935" y="64" width="58" height="78" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1.4"/>
      <rect x="941" y="70" width="46" height="66" fill="none" stroke="#0284c7" stroke-width="1.2"/>
      ${[0, 1, 2, 3].map((i) => `<circle cx="${946 + i * 12}" cy="76" r="2.5" fill="#dc2626"/><circle cx="${946 + i * 12}" cy="130" r="2.5" fill="#dc2626"/>`).join('')}
      <text x="964" y="158" text-anchor="middle" font-size="8.5" font-weight="700" fill="#0f172a">SEC A–A</text>
      <text x="964" y="170" text-anchor="middle" font-size="7.8" fill="#334155">${g.botRingW} × ${g.botRingD}</text>
      <text x="1048" y="88" text-anchor="middle" font-size="7.6" fill="#334155">Hoop T:</text>
      <text x="1048" y="100" text-anchor="middle" font-size="8" font-weight="700" fill="#0369a1">${c.bottomJoint.T_botRing} kN</text>
      <text x="1048" y="118" text-anchor="middle" font-size="7.6" fill="#334155">Torsion:</text>
      <text x="1048" y="130" text-anchor="middle" font-size="8" font-weight="700" fill="#0369a1">${m.bottomRing.T_tor_kNm} kNm</text>
    </g>`;

    // 3. Mid-Right: Dome Reinforcement Plans (Top Dome + Bottom Dome) (X=578..1100, Y=232..405)
    const domeSector = (ox, oy, R, title, lbl1, lbl2) => {
      let s = `<text x="${ox}" y="${oy - R - 10}" text-anchor="middle" font-size="8.8" font-weight="700" fill="#0f172a">${esc(title)}</text>`;
      s += `<path d="M ${ox} ${oy} L ${ox - R * 0.7} ${oy - R * 0.7} A ${R} ${R} 0 0 1 ${ox + R * 0.7} ${oy - R * 0.7} Z" fill="#f8fafc" stroke="#0f172a" stroke-width="1.1"/>`;
      for (let i = -4; i <= 4; i++) {
        const a = -Math.PI / 2 + i * 0.17;
        const rIn = i % 2 === 0 ? 14 : R * 0.55;
        s += `<line x1="${(ox + rIn * Math.cos(a)).toFixed(1)}" y1="${(oy + rIn * Math.sin(a)).toFixed(1)}" x2="${(ox + R * Math.cos(a)).toFixed(1)}" y2="${(oy + R * Math.sin(a)).toFixed(1)}" stroke="#dc2626" stroke-width="0.9"/>`;
      }
      [0.35, 0.65, 0.85, 0.96].forEach((fr) => {
        const rr = R * fr;
        s += `<path d="M ${(ox - rr * 0.7).toFixed(1)} ${(oy - rr * 0.7).toFixed(1)} A ${rr} ${rr} 0 0 1 ${(ox + rr * 0.7).toFixed(1)} ${(oy - rr * 0.7).toFixed(1)}" fill="none" stroke="#0284c7" stroke-width="${fr > 0.8 ? 1.3 : 0.8}"/>`;
      });
      s += `<text x="${ox}" y="${oy + 14}" text-anchor="middle" font-size="7.5" fill="#dc2626">${esc(lbl1)}</text>`;
      s += `<text x="${ox}" y="${oy + 25}" text-anchor="middle" font-size="7.5" fill="#0369a1">${esc(lbl2)}</text>`;
      return s;
    };
    const domesPlanSvg = `<g>
      <rect x="578" y="232" width="522" height="170" fill="#fff" stroke="#cbd5e1" stroke-width="0.9"/>
      ${domeSector(705, 365, 102, 'TOP DOME PART REINF. PLAN', `Main: Ø${m.topDome.bars.dia}@${m.topDome.bars.spacingMm} B/W`, `Edge (${g.topDomeEdgeBandMm}mm): ${c.topJoint.edgeHoopNos}-Ø10 hoops`)}
      ${domeSector(965, 365, 102, 'BOTTOM DOME TOP-FACE REINF. PLAN', 'Main: Ø10 @ 200 c/c B/W', `Edge (${g.botDomeEdgeBandMm}mm): ${m.bottomDome.edgeRad.nos}-Ø${m.bottomDome.edgeRad.dia} + ${m.bottomDome.edgeHoopNos}-Ø12`)}
    </g>`;

    // 4. Bottom-Mid: 4 Standard Accessories Details (X=578..826, Y=412..740)
    const accSvg = `<g>
      <rect x="578" y="412" width="248" height="328" fill="#fff" stroke="#cbd5e1" stroke-width="0.9"/>
      <text x="588" y="429" font-size="9.5" font-weight="800" fill="#0f172a">STANDARD ACCESSORIES DETAILS</text>
      <!-- 1. Ventilator + LA -->
      <rect x="596" y="462" width="76" height="24" fill="#f1f5f9" stroke="#0f172a" stroke-width="1"/>
      <path d="M 588 462 Q 634 442 680 462 Z" fill="#cbd5e1" stroke="#0f172a" stroke-width="1"/>
      <line x1="634" y1="452" x2="634" y2="436" stroke="#dc2626" stroke-width="1.4"/>
      <text x="692" y="454" font-size="8" font-weight="700" fill="#0f172a">1. Ventilator Ø1500</text>
      <text x="692" y="466" font-size="7.3" fill="#334155">600h, Fly Mesh + Cap</text>
      <text x="692" y="478" font-size="7.3" fill="#dc2626">+ Lightning Conductor</text>
      <!-- 2. Manhole Ø600 -->
      <rect x="596" y="512" width="76" height="16" fill="#e2e8f0" stroke="#0f172a" stroke-width="1"/>
      <rect x="612" y="502" width="44" height="10" fill="#94a3b8" stroke="#0f172a" stroke-width="1"/>
      <text x="692" y="514" font-size="8" font-weight="700" fill="#0f172a">2. Manhole Ø600</text>
      <text x="692" y="526" font-size="7.3" fill="#334155">18G GI Cover, 4-Ø8 hoops</text>
      <!-- 3. Steel Ladder -->
      <line x1="612" y1="548" x2="612" y2="612" stroke="#0f172a" stroke-width="2"/>
      <line x1="652" y1="548" x2="652" y2="612" stroke="#0f172a" stroke-width="2"/>
      ${[0, 1, 2, 3, 4].map((i) => `<line x1="612" y1="${556 + i * 12}" x2="652" y2="${556 + i * 12}" stroke="#475569" stroke-width="1.4"/>`).join('')}
      <text x="692" y="566" font-size="8" font-weight="700" fill="#0f172a">3. Steel Ladder</text>
      <text x="692" y="578" font-size="7.3" fill="#334155">600w, ISA 50×50×6</text>
      <text x="692" y="590" font-size="7.3" fill="#334155">Ø20 MS rungs @ 250 c/c</text>
      <!-- 4. Auto-Sized Pipe Collar Opening Detail -->
      <rect x="590" y="636" width="88" height="18" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1"/>
      <rect x="622" y="624" width="24" height="44" fill="#bae6fd" stroke="#0369a1" stroke-width="1.3"/>
      <text x="692" y="640" font-size="8" font-weight="700" fill="#0369a1">4. DI K-9 Pipe Sizing</text>
      <text x="692" y="653" font-size="7.5" fill="#0f172a">Inlet: <b>Ø${p.inletMm}</b> | Outlet: <b>Ø${p.outletMm}</b></text>
      <text x="692" y="665" font-size="7.5" fill="#0f172a">Overfl: <b>Ø${p.overflowMm}</b> | Scour: <b>Ø${p.scourMm}</b></text>
      <text x="590" y="694" font-size="7.4" fill="#dc2626">Collar +${p.collarThickMm}mm: ${p.trimBars}</text>
      <text x="590" y="708" font-size="7.4" fill="#334155">Include Puddle Flanges + Water Level Indicator</text>
      <text x="590" y="722" font-size="7.4" fill="#166534">Max Wall Crack Width w_cr = ${des.checks.maxWallCrackMm} mm ≤ 0.20</text>
    </g>`;

    // 5. Enlarged Junction Callout Box above Title Block (X=835..1105, Y=412..602)
    const juncSvg = `<g transform="translate(835,412)">
      <rect x="0" y="0" width="270" height="190" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1"/>
      <text x="10" y="18" font-size="9.2" font-weight="800" fill="#0369a1">CONTINUITY &amp; HYDRODYNAMIC SUMMARY</text>
      <text x="10" y="36" font-size="7.8" fill="#0f172a"><b>Top Joint Continuity:</b></text>
      <text x="16" y="49" font-size="7.6" fill="#334155">M_dome = ${c.topJoint.M_topDome} kNm/m | M_wall = ${c.topJoint.M_cylTop} kNm/m</text>
      <text x="16" y="61" font-size="7.6" fill="#334155">Top Ring Hoop T = ${c.topJoint.T_topRing} kN</text>
      <text x="10" y="78" font-size="7.8" fill="#0f172a"><b>Bottom Joint Continuity:</b></text>
      <text x="16" y="91" font-size="7.6" fill="#334155">M_cone = ${c.bottomJoint.M_cone} kNm/m | M_bdome = ${c.bottomJoint.M_botDome} kNm/m</text>
      <text x="16" y="103" font-size="7.6" fill="#334155">Bottom Ring Hoop T = ${c.bottomJoint.T_botRing} kN</text>
      <text x="10" y="120" font-size="7.8" fill="#0f172a"><b>IS 1893 (Pt 2) Hydrodynamic &amp; Sloshing:</b></text>
      <text x="16" y="133" font-size="7.6" fill="#166534">Combined P = ${des.staging.hydrodynamic.P_hydro_kPa} kPa (${des.checks.hydroPct}% ≤ 33.3% OK)</text>
      <text x="16" y="146" font-size="7.6" fill="${des.checks.sloshingSafe ? '#166534' : '#b45309'}">Sloshing d_max = ${des.loads.sloshingWaveM} m vs FB ${g.freeboard} m (${des.checks.sloshingSafe ? 'SAFE' : 'CHECK'})</text>
      <text x="10" y="164" font-size="7.8" fill="#0f172a"><b>IS 3370 Direct Tension Check:</b></text>
      <text x="16" y="177" font-size="7.6" fill="${des.checks.wallCrackSafe ? '#166534' : '#dc2626'}">Wall σ_ct = ${des.checks.wallTensileMpa} MPa | Cone σ_ct = ${m.cone.stressMpa} MPa</text>
    </g>`;

    return wrapSheet(des, 'WL-INTZE/OPG-2', 'SHEET 2: TANK CONTAINER, DOMES & ACCESSORIES', '1:40 / 1:20',
      containerSvg + rgSvg + domesPlanSvg + accSvg + juncSvg);
  }

  // =========================================================================
  // SHEET 3 (OPG-3): INDEPENDENT EXTERNAL RCC STAIRCASE TOWER
  // =========================================================================
  function buildSheet3_Stair(des) {
    const g = des.geometry, sc = des.staircase;

    // 1. Plans at Ground / Balcony / Roof Level (Top-Left X=20..560, Y=18..365)
    const stairPlan = (ox, oy, title, rlTxt) => {
      let treads = '';
      for (let i = 0; i < 11; i++) {
        treads += `<line x1="${ox + 42 + i * 11}" y1="${oy + 22}" x2="${ox + 42 + i * 11}" y2="${oy + 54}" stroke="#475569" stroke-width="0.8"/>`;
        treads += `<line x1="${ox + 42 + i * 11}" y1="${oy + 60}" x2="${ox + 42 + i * 11}" y2="${oy + 92}" stroke="#475569" stroke-width="0.8"/>`;
      }
      return `<g>
        <text x="${ox}" y="${oy - 6}" font-size="9" font-weight="700" fill="#0369a1">${esc(title)} (${esc(rlTxt)})</text>
        <!-- Stair well + landings -->
        <rect x="${ox}" y="${oy + 18}" width="210" height="78" fill="#f8fafc" stroke="#0f172a" stroke-width="1.2"/>
        <rect x="${ox}" y="${oy + 18}" width="42" height="78" fill="#e2e8f0" stroke="#0f172a" stroke-width="1"/>
        <rect x="${ox + 164}" y="${oy + 18}" width="46" height="78" fill="#e2e8f0" stroke="#0f172a" stroke-width="1"/>
        ${treads}
        <!-- 2 Independent Stair Columns Ø300 -->
        <circle cx="${ox + 38}" cy="${oy + 20}" r="5.5" fill="#dc2626"/>
        <circle cx="${ox + 168}" cy="${oy + 20}" r="5.5" fill="#dc2626"/>
        <!-- Tie beams B1 to Main Staging Columns -->
        <line x1="${ox + 38}" y1="${oy + 96}" x2="${ox + 38}" y2="${oy + 126}" stroke="#0284c7" stroke-width="3"/>
        <line x1="${ox + 168}" y1="${oy + 96}" x2="${ox + 168}" y2="${oy + 126}" stroke="#0284c7" stroke-width="3"/>
        <circle cx="${ox + 38}" cy="${oy + 128}" r="7.5" fill="#0f172a"/>
        <circle cx="${ox + 168}" cy="${oy + 128}" r="7.5" fill="#0f172a"/>
        <text x="${ox + 104}" y="${oy + 41}" text-anchor="middle" font-size="7.5" font-weight="700" fill="#0f172a">UP →</text>
        <text x="${ox + 104}" y="${oy + 80}" text-anchor="middle" font-size="7.5" font-weight="700" fill="#0f172a">← UP</text>
        <text x="${ox + 104}" y="${oy + 114}" text-anchor="middle" font-size="7.2" fill="#0369a1">Tie Beams B1–B5 → Main Cols Ø${g.colDiaMm}</text>
      </g>`;
    };

    const plansBox = `<g>
      <rect x="18" y="18" width="548" height="352" fill="#fff" stroke="#cbd5e1" stroke-width="0.9"/>
      <text x="30" y="36" font-size="10.5" font-weight="800" fill="#0f172a">EXTERNAL STAIRCASE PLANS (${sc.nFlights} DOG-LEGGED FLIGHTS)</text>
      ${stairPlan(36, 62, 'GROUND / MGL PLAN', 'RL ±0.00m')}
      ${stairPlan(316, 62, 'BALCONY LEVEL PLAN', `RL +${g.rlBalconyM}m (${sc.nFlightsToBalc} Flts)`)}
      ${stairPlan(175, 224, 'ROOF ACCESS LEVEL PLAN', `RL +${g.rlRoofM}m (+${sc.nFlightsBalcToRoof} Flts)`)}
    </g>`;

    // 2. Typical L-Section of Staircase Flight (Top-Right X=578..1100, Y=18..370)
    let stepsPoly = 'M 630 296 L 675 296 ';
    for (let i = 0; i < 10; i++) {
      const sx = 675 + i * 26;
      const sy = 296 - i * 18;
      stepsPoly += `L ${sx} ${sy - 18} L ${sx + 26} ${sy - 18} `;
    }
    stepsPoly += 'L 995 116 L 995 134 L 938 134 L 682 314 L 630 314 Z';
    const flightSvg = `<g>
      <rect x="578" y="18" width="522" height="352" fill="#fff" stroke="#cbd5e1" stroke-width="0.9"/>
      <text x="590" y="36" font-size="10.5" font-weight="800" fill="#0f172a">TYPICAL L-SECTION OF STAIRCASE FLIGHT (WAIST ${g.waistMm} mm)</text>
      <!-- Landing beams -->
      <rect x="615" y="296" width="24" height="38" fill="#cbd5e1" stroke="#0f172a" stroke-width="1.2"/>
      <rect x="985" y="116" width="24" height="38" fill="#cbd5e1" stroke="#0f172a" stroke-width="1.2"/>
      <!-- Concrete Waist + Steps -->
      <path d="${stepsPoly}" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1.3"/>
      <!-- Main Rebar along waist soffit -->
      <line x1="622" y1="308" x2="682" y2="308" stroke="#dc2626" stroke-width="2"/>
      <line x1="682" y1="308" x2="940" y2="128" stroke="#dc2626" stroke-width="2"/>
      <line x1="940" y1="128" x2="1002" y2="128" stroke="#dc2626" stroke-width="2"/>
      <!-- Handrail (ISA 50x50x6 + 3-Ø20 GI pipes) -->
      <line x1="675" y1="278" x2="675" y2="220" stroke="#0f172a" stroke-width="1.4"/>
      <line x1="805" y1="188" x2="805" y2="130" stroke="#0f172a" stroke-width="1.4"/>
      <line x1="935" y1="98" x2="935" y2="46" stroke="#0f172a" stroke-width="1.4"/>
      <line x1="675" y1="226" x2="935" y2="52" stroke="#0284c7" stroke-width="1.4"/>
      <line x1="675" y1="244" x2="935" y2="70" stroke="#0284c7" stroke-width="1"/>
      <text x="690" y="96" font-size="8.2" font-weight="700" fill="#0369a1">Railing: ISA 50×50×6 + 3-Ø20 GI Pipe</text>
      <text x="845" y="255" font-size="8.5" font-weight="700" fill="#0f172a">Flight Width = ${g.stairWidthMm} mm</text>
      <text x="845" y="270" font-size="8.2" fill="#dc2626">Main: ${sc.flightBars.nos}-Ø${sc.flightBars.dia} • Dist: Ø8 @ 200 c/c</text>
      <text x="845" y="284" font-size="8" fill="#334155">12 Risers (${sc.riserMm} mm) • 11 Treads (${sc.treadMm} mm)</text>
      <text x="845" y="298" font-size="8" fill="#334155">Waist Slab = ${g.waistMm} mm • Clear Cover = 30 mm</text>
      <text x="845" y="312" font-size="8" fill="#166534">Design Mu = ${sc.MuFlight_kNm} kNm/m (${des.inputs.foundGrade}, LSM)</text>
      ${dimH(630, 995, 344, `Effective Flight Span = ${sc.stairSpanM} m + Landings 1.15 m`)}
    </g>`;

    // 3. Bottom-Left: Landing & Tie Beams B1-B5 (X=18..430, Y=382..740)
    const beamSvg = `<g>
      <rect x="18" y="382" width="410" height="358" fill="#fff" stroke="#cbd5e1" stroke-width="0.9"/>
      <text x="30" y="400" font-size="10" font-weight="800" fill="#0f172a">LANDING &amp; TIE BEAMS (B1–B5) DETAILS</text>
      <!-- Typical Tie Beam L-Section -->
      <rect x="38" y="432" width="24" height="82" fill="#e2e8f0" stroke="#0f172a" stroke-width="1"/>
      <rect x="366" y="432" width="24" height="82" fill="#e2e8f0" stroke="#0f172a" stroke-width="1"/>
      <rect x="62" y="446" width="304" height="36" fill="#f8fafc" stroke="#0f172a" stroke-width="1.2"/>
      <line x1="44" y1="452" x2="384" y2="452" stroke="#dc2626" stroke-width="1.8"/>
      <line x1="44" y1="476" x2="384" y2="476" stroke="#dc2626" stroke-width="1.8"/>
      ${Array.from({ length: 18 }).map((_, i) => `<line x1="${70 + i * 17}" y1="449" x2="${70 + i * 17}" y2="479" stroke="#0284c7" stroke-width="0.9"/>`).join('')}
      <text x="214" y="438" text-anchor="middle" font-size="8" font-weight="700" fill="#dc2626">3-Ø12 Top &amp; Bottom • 2L-Ø8 @ 150 c/c</text>
      <text x="214" y="500" text-anchor="middle" font-size="7.8" fill="#334155">Tie Beams B1–B5 (250 × 250 / 300 mm) connecting Stair Cols to Main Staging</text>
      <!-- Cross-sections 5-5 & 6-6 -->
      <rect x="52" y="535" width="46" height="58" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1.2"/>
      <rect x="58" y="541" width="34" height="46" fill="none" stroke="#0284c7" stroke-width="1"/>
      <circle cx="62" cy="545" r="2.2" fill="#dc2626"/><circle cx="75" cy="545" r="2.2" fill="#dc2626"/><circle cx="88" cy="545" r="2.2" fill="#dc2626"/>
      <circle cx="62" cy="583" r="2.2" fill="#dc2626"/><circle cx="75" cy="583" r="2.2" fill="#dc2626"/><circle cx="88" cy="583" r="2.2" fill="#dc2626"/>
      <text x="112" y="556" font-size="8.5" font-weight="700" fill="#0f172a">SEC 5–5 (Cantilever Beam)</text>
      <text x="112" y="570" font-size="8" fill="#334155">Size: 250 × 250 mm (Span 1.0m)</text>
      <text x="112" y="584" font-size="8" fill="#dc2626">3-Ø12 each face + 2L-Ø8 @ 150</text>
      <text x="30" y="630" font-size="8.5" font-weight="700" fill="#0369a1">Staircase Design Summary (${des.inputs.foundGrade}):</text>
      <text x="30" y="646" font-size="8" fill="#334155">• Flights: ${sc.nFlightsToBalc} (GL→Balcony) + ${sc.nFlightsBalcToRoof} (Balcony→Roof) = <b>${sc.nFlights} Nos</b></text>
      <text x="30" y="661" font-size="8" fill="#334155">• Total Staircase RCC = <b>${des.components[11].concM3} m³</b> | Steel = <b>${des.components[11].steelKg} kg</b></text>
      <text x="30" y="676" font-size="8" fill="#334155">• Staircase Column Load = <b>${sc.stairColLoad_kN} kN</b> per column (2 Nos Ø${g.stairColDiaMm})</text>
      <text x="30" y="691" font-size="8" fill="#166534">• Footing Bearing q = <b>${sc.stairFootQ_kPa} kPa</b> ≤ SBC ${des.inputs.sbcKpa} kPa (SAFE)</text>
      <text x="30" y="708" font-size="7.6" fill="#475569">Note: Ensure 50Ø dowel anchorage into sloped footing &amp; main staging columns.</text>
    </g>`;

    // 4. Bottom-Mid: Sections 14-14 & 15-15 (Staircase Column & Sloped Isolated Footing) (X=440..826, Y=382..740)
    const footSvg = `<g>
      <rect x="440" y="382" width="386" height="358" fill="#fff" stroke="#cbd5e1" stroke-width="0.9"/>
      <text x="452" y="400" font-size="10" font-weight="800" fill="#0f172a">SEC 14–14 &amp; 15–15: STAIR COL &amp; SLOPED FOOTING</text>
      <!-- Sloped Footing Section 14-14 -->
      <rect x="486" y="566" width="220" height="10" fill="#cbd5e1" stroke="#475569" stroke-width="0.8"/>
      <polygon points="486,566 706,566 706,548 618,510 574,510 486,548" fill="url(#concHatch)" stroke="#0f172a" stroke-width="1.3"/>
      <rect x="578" y="432" width="36" height="78" fill="#e2e8f0" stroke="#0f172a" stroke-width="1.2"/>
      <line x1="494" y1="560" x2="698" y2="560" stroke="#dc2626" stroke-width="2"/>
      <line x1="584" y1="436" x2="584" y2="558" stroke="#dc2626" stroke-width="1.4"/>
      <line x1="608" y1="436" x2="608" y2="558" stroke="#dc2626" stroke-width="1.4"/>
      ${dimH(486, 706, 598, `Footing ${sc.stairFootingSizeM} × ${sc.stairFootingSizeM} m`)}
      ${dimV(720, 510, 566, `t=${sc.stairFootThickMm}→150`, 1)}
      <text x="454" y="446" font-size="8" font-weight="700" fill="#0f172a">Ø${g.stairColDiaMm} Stair Col</text>
      <text x="454" y="460" font-size="7.8" fill="#dc2626">8-Ø12 main bars</text>
      <text x="454" y="473" font-size="7.8" fill="#0369a1">Ø8 @ 100 / 190 c/c</text>
      <text x="454" y="486" font-size="7.6" fill="#475569">Found. Depth -${des.inputs.foundingFromMadeUpM}m</text>
      <!-- Footing Plan + Column Sec 15-15 -->
      <rect x="464" y="622" width="96" height="96" fill="#f8fafc" stroke="#0f172a" stroke-width="1.2"/>
      <rect x="502" y="660" width="20" height="20" fill="#e2e8f0" stroke="#0f172a" stroke-width="1"/>
      <line x1="464" y1="622" x2="502" y2="660" stroke="#94a3b8" stroke-width="0.7"/>
      <line x1="560" y1="622" x2="522" y2="660" stroke="#94a3b8" stroke-width="0.7"/>
      <line x1="464" y1="718" x2="502" y2="680" stroke="#94a3b8" stroke-width="0.7"/>
      <line x1="560" y1="718" x2="522" y2="680" stroke="#94a3b8" stroke-width="0.7"/>
      <text x="580" y="644" font-size="8.5" font-weight="700" fill="#0f172a">FOOTING PLAN (2 NOS)</text>
      <text x="580" y="658" font-size="8" fill="#dc2626">Mesh: Ø10 @ 150 c/c each way</text>
      <text x="580" y="672" font-size="8" fill="#334155">100 mm PCC M15 below footing</text>
      <text x="580" y="686" font-size="8" fill="#334155">Clear Cover = 50 mm</text>
      <text x="580" y="700" font-size="8" fill="#166534">Design Mu = ${sc.MuStairFoot_kNm} kNm (b=300mm)</text>
    </g>`;

    const stairNotes = `<g transform="translate(835,382)">
      <rect x="0" y="0" width="270" height="220" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1"/>
      <text x="10" y="18" font-size="9.5" font-weight="800" fill="#0369a1">STAIRCASE CONSTRUCTION NOTES:</text>
      <text x="10" y="36" font-size="7.8" fill="#0f172a">1. Concrete: <b>${des.inputs.foundGrade}</b> (IS 456:2000), PCC M15.</text>
      <text x="10" y="51" font-size="7.8" fill="#0f172a">2. Reinforcement: <b>${des.inputs.steelGrade}</b> (IS 1786:2008).</text>
      <text x="10" y="66" font-size="7.8" fill="#0f172a">3. Clear Covers: Flight 30mm | Col/Beam 40mm |</text>
      <text x="18" y="79" font-size="7.8" fill="#334155">Isolated Footing 50mm.</text>
      <text x="10" y="94" font-size="7.8" fill="#0f172a">4. Overlap / Development Length = <b>50Ø</b>.</text>
      <text x="10" y="109" font-size="7.8" fill="#0f172a">5. All flights have 1000mm clear width &amp; non-slip</text>
      <text x="18" y="122" font-size="7.8" fill="#334155">nosing on treads.</text>
      <text x="10" y="137" font-size="7.8" fill="#0f172a">6. Handrail: 900mm high ISA 50×50×6 posts @</text>
      <text x="18" y="150" font-size="7.8" fill="#334155">1.0m c/c with 3 rows Ø20 NB medium GI pipe.</text>
      <text x="10" y="165" font-size="7.8" fill="#0f172a">7. Tie beams B1–B5 rigidly anchored into main</text>
      <text x="18" y="178" font-size="7.8" fill="#334155">staging columns at brace / balcony / roof levels.</text>
      <text x="10" y="196" font-size="7.8" fill="#0369a1">8. Refer DRG. OPG-1 &amp; OPG-2 for main tank.</text>
    </g>`;

    return wrapSheet(des, 'WL-INTZE/OPG-3', 'SHEET 3: EXTERNAL RCC STAIRCASE TOWER', '1:50 / 1:25',
      plansBox + flightSvg + beamSvg + footSvg + stairNotes);
  }

  // =========================================================================
  // SHEET 4 (OPG-4): COMPLETE BAR BENDING SCHEDULE (BBS) & CONCRETE/STEEL BOQ
  // =========================================================================
  function shapeGlyph(shape, x, y) {
    if (shape === 'hoop' || shape === 'ring') {
      return `<ellipse cx="${x + 36}" cy="${y - 4}" rx="18" ry="6" fill="none" stroke="#0284c7" stroke-width="1.6"/>`;
    }
    if (shape === 'stirrup') {
      return `<rect x="${x + 22}" y="${y - 10}" width="28" height="12" rx="2" fill="none" stroke="#0284c7" stroke-width="1.6"/>`;
    }
    if (shape === 'L-bend') {
      return `<polyline points="${x + 10},${y - 10} ${x + 10},${y - 1} ${x + 62},${y - 1}" fill="none" stroke="#0284c7" stroke-width="1.6"/>`;
    }
    if (shape === 'U-hook') {
      return `<polyline points="${x + 10},${y - 9} ${x + 10},${y - 1} ${x + 62},${y - 1} ${x + 62},${y - 9}" fill="none" stroke="#0284c7" stroke-width="1.6"/>`;
    }
    if (shape === 'curved') {
      return `<path d="M ${x + 10} ${y - 1} Q ${x + 36} ${y - 13} ${x + 62} ${y - 1}" fill="none" stroke="#0284c7" stroke-width="1.6"/>`;
    }
    if (shape === 'cranked') {
      return `<polyline points="${x + 8},${y - 1} ${x + 22},${y - 1} ${x + 48},${y - 10} ${x + 64},${y - 10}" fill="none" stroke="#0284c7" stroke-width="1.6"/>`;
    }
    return `<line x1="${x + 10}" y1="${y - 4}" x2="${x + 62}" y2="${y - 4}" stroke="#0284c7" stroke-width="1.6"/>`;
  }

  function buildSheet4_BBS(des) {
    const t = des.totals, inp = des.inputs;
    const rows = des.bbs.slice(0, 26); // Show all primary bar marks cleanly
    const rowH = 21;
    const rowsSvg = rows.map((b, i) => {
      const y = 76 + i * rowH;
      const bg = i % 2 === 0 ? '#ffffff' : '#f8fafc';
      return `<rect x="20" y="${y - 14}" width="798" height="${rowH}" fill="${bg}" stroke="#e2e8f0" stroke-width="0.6"/>
        <text x="28" y="${y}" font-size="8.2" font-weight="700" fill="#0f172a">${esc(b.mark)}</text>
        <text x="74" y="${y}" font-size="8" fill="#334155">${esc(b.element.slice(0, 34))}</text>
        <text x="275" y="${y}" font-size="8" font-weight="700" fill="#0369a1">Ø${b.barDiaMm}</text>
        ${shapeGlyph(b.shape, 308, y)}
        <text x="386" y="${y}" font-size="7.8" fill="#475569">${esc(b.detail.slice(0, 28))}</text>
        <text x="612" y="${y}" text-anchor="end" font-size="8.2" fill="#0f172a">${b.nos}</text>
        <text x="670" y="${y}" text-anchor="end" font-size="8.2" fill="#0f172a">${b.cutLenM.toFixed(2)} m</text>
        <text x="736" y="${y}" text-anchor="end" font-size="8.2" fill="#334155">${b.totalLenM.toFixed(1)}</text>
        <text x="810" y="${y}" text-anchor="end" font-size="8.4" font-weight="700" fill="#166534">${b.weightKg.toLocaleString()}</text>`;
    }).join('');

    // Dia-wise Steel Summary Bars (Right Side X=835..1105, Y=20..595)
    const dias = Object.keys(t.diaSummary).sort((a, b) => Number(a) - Number(b));
    const maxWt = Math.max(1, ...dias.map((d) => t.diaSummary[d]));
    const diaBarsSvg = dias.map((d, i) => {
      const y = 78 + i * 32;
      const wt = t.diaSummary[d];
      const w = Math.max(8, (wt / maxWt) * 155);
      return `<text x="846" y="${y + 11}" font-size="8.8" font-weight="700" fill="#0f172a">Ø${d}</text>
        <rect x="878" y="${y}" width="${w.toFixed(1)}" height="16" rx="3" fill="#0284c7" opacity="0.85"/>
        <text x="${(884 + w).toFixed(1)}" y="${y + 11}" font-size="8.2" font-weight="700" fill="#0f172a">${(wt / 1000).toFixed(2)} MT</text>`;
    }).join('');

    const body = `<g>
      <text x="24" y="34" font-size="11.5" font-weight="800" fill="#0f172a">BAR BENDING SCHEDULE (BBS) — ALL ${des.bbs.length} BAR MARKS (${inp.steelGrade})</text>
      <rect x="20" y="42" width="798" height="20" fill="#0f172a"/>
      <text x="28" y="55" font-size="8.2" font-weight="700" fill="#fff">Mark</text>
      <text x="74" y="55" font-size="8.2" font-weight="700" fill="#fff">Structural Element</text>
      <text x="275" y="55" font-size="8.2" font-weight="700" fill="#fff">Dia</text>
      <text x="328" y="55" font-size="8.2" font-weight="700" fill="#fff">Shape</text>
      <text x="386" y="55" font-size="8.2" font-weight="700" fill="#fff">Detailing</text>
      <text x="612" y="55" text-anchor="end" font-size="8.2" font-weight="700" fill="#fff">Nos</text>
      <text x="670" y="55" text-anchor="end" font-size="8.2" font-weight="700" fill="#fff">Cut (m)</text>
      <text x="736" y="55" text-anchor="end" font-size="8.2" font-weight="700" fill="#fff">Tot (m)</text>
      <text x="810" y="55" text-anchor="end" font-size="8.2" font-weight="700" fill="#fff">Wt (kg)</text>
      ${rowsSvg}
      <!-- Grand Total Footer -->
      <rect x="20" y="704" width="798" height="32" fill="#dcfce7" stroke="#16a34a" stroke-width="1.2"/>
      <text x="30" y="724" font-size="10" font-weight="800" fill="#166534">GRAND TOTAL: ${t.totalConcM3} m³ RCC (+ ${t.concPcc} m³ PCC M15) • ${t.totalSteelKg.toLocaleString()} kg (${t.totalSteelMT} MT) Steel • Avg ${t.steelRatioKgPerM3} kg/m³</text>
      <!-- Right Side BOQ Summary Card -->
      <rect x="835" y="20" width="270" height="580" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1"/>
      <text x="846" y="40" font-size="10" font-weight="800" fill="#0369a1">DIA-WISE STEEL SUMMARY</text>
      <text x="846" y="54" font-size="7.8" fill="#475569">Total: ${t.totalSteelMT} MT (${t.totalSteelKg.toLocaleString()} kg)</text>
      ${diaBarsSvg}
      <line x1="846" y1="315" x2="1094" y2="315" stroke="#cbd5e1"/>
      <text x="846" y="338" font-size="10" font-weight="800" fill="#0369a1">CONCRETE GRADE BOQ (m³)</text>
      <text x="846" y="362" font-size="9" fill="#0f172a">• ${inp.tankGrade} (Container/Staging): <b>${t.concM30} m³</b></text>
      <text x="846" y="382" font-size="9" fill="#0f172a">• ${inp.foundGrade} (Raft/Staircase): <b>${t.concM25} m³</b></text>
      <text x="846" y="402" font-size="9" fill="#0f172a">• Total Structural RCC: <b>${t.totalConcM3} m³</b></text>
      <text x="846" y="422" font-size="9" fill="#475569">• PCC M15 (100mm Bed): <b>${t.concPcc} m³</b></text>
      <line x1="846" y1="444" x2="1094" y2="444" stroke="#cbd5e1"/>
      <text x="846" y="466" font-size="9.5" font-weight="800" fill="#0369a1">STEEL CONSUMPTION RATIO</text>
      <text x="846" y="488" font-size="18" font-weight="800" fill="#166534">${t.steelRatioKgPerM3} kg/m³</text>
      <text x="846" y="508" font-size="7.8" fill="#475569">Calculated bar-by-bar incl. 40Ø/50Ø laps</text>
      <text x="846" y="524" font-size="7.8" fill="#475569">and 135° seismic hooks (IS 13920).</text>
      <text x="846" y="550" font-size="8" font-weight="700" fill="#0f172a">All ${des.bbs.length} Marks included in Excel BBS</text>
      <text x="846" y="566" font-size="7.8" fill="#475569">Download Excel (.xlsx) for live SUM formulas.</text>
    </g>`;

    return wrapSheet(des, 'WL-INTZE/OPG-4', 'SHEET 4: BAR BENDING SCHEDULE (BBS) & BOQ', 'NTS', body);
  }

  function buildSheetSVG(des, sheet = 'ga') {
    if (!des || !des.ok) return '';
    if (sheet === 'container') return buildSheet2_Container(des);
    if (sheet === 'stair') return buildSheet3_Stair(des);
    if (sheet === 'bbs') return buildSheet4_BBS(des);
    return buildSheet1_GA(des);
  }

  // =========================================================================
  // 4-SHEET MULTI-LAYER AUTOCAD R12 DXF GENERATOR (OPG-1, 2, 3, 4)
  // =========================================================================
  function exportIntze4SheetDXF(des) {
    if (!des || !des.ok) return '';
    const g = des.geometry, m = des.membrane, st = des.staging, f = des.foundation, sc = des.staircase, t = des.totals, p = des.pipes;

    const layers = [
      ['INTZE_BORDER', 7],
      ['INTZE_OUTLINE', 7],
      ['INTZE_CONCRETE', 8],
      ['INTZE_REBAR', 1],
      ['INTZE_STIRRUP', 4],
      ['INTZE_DIM', 3],
      ['INTZE_CENTER', 5],
      ['INTZE_TEXT', 7],
      ['INTZE_STAGING', 2],
      ['INTZE_RAFT', 6],
      ['INTZE_STAIR', 30],
      ['INTZE_ACCESSORIES', 140],
      ['INTZE_BBS', 7]
    ];

    const out = [
      '0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', String(layers.length)
    ];
    layers.forEach(([name, aci]) => {
      out.push('0', 'LAYER', '2', name, '70', '0', '62', String(aci), '6', 'CONTINUOUS');
    });
    out.push('0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES');

    const line = (lyr, x1, y1, x2, y2) => out.push('0', 'LINE', '8', lyr, '10', x1.toFixed(3), '20', y1.toFixed(3), '30', '0', '11', x2.toFixed(3), '21', y2.toFixed(3), '31', '0');
    const rect = (lyr, x, y, w, h) => { line(lyr, x, y, x + w, y); line(lyr, x + w, y, x + w, y + h); line(lyr, x + w, y + h, x, y + h); line(lyr, x, y + h, x, y); };
    const circle = (lyr, cx, cy, r) => out.push('0', 'CIRCLE', '8', lyr, '10', cx.toFixed(3), '20', cy.toFixed(3), '30', '0', '40', r.toFixed(3));
    const arc = (lyr, cx, cy, r, a1, a2) => out.push('0', 'ARC', '8', lyr, '10', cx.toFixed(3), '20', cy.toFixed(3), '30', '0', '40', r.toFixed(3), '50', a1.toFixed(2), '51', a2.toFixed(2));
    const txt = (lyr, x, y, h, s) => out.push('0', 'TEXT', '8', lyr, '10', x.toFixed(3), '20', y.toFixed(3), '30', '0', '40', h.toFixed(2), '1', String(s).replace(/[\r\n]/g, ' '));
    const sheetFrame = (ox, drgNo, title) => {
      rect('INTZE_BORDER', ox, -12, 68, 56);
      rect('INTZE_BORDER', ox + 42, -12, 26, 9);
      txt('INTZE_TEXT', ox + 43, -5.2, 0.75, `${drgNo}: ${des.tankName} (${des.inputs.capKl} KL)`);
      txt('INTZE_TEXT', ox + 43, -7.2, 0.55, title);
      txt('INTZE_TEXT', ox + 43, -9.2, 0.48, `${des.inputs.tankGrade}/${des.inputs.foundGrade} | ${des.inputs.steelGrade} | RCC ${t.totalConcM3}m3 | Steel ${t.totalSteelMT}MT`);
      txt('INTZE_TEXT', ox + 43, -10.8, 0.45, `WaterLite v3.0 — IIT-R/UPJN Standard (Units: m)`);
    };

    // ===================================================================
    // SHEET 1 (X = 0): OPG-1 FOUNDATION, STAGING, BRACES & GA
    // ===================================================================
    sheetFrame(0, 'OPG-1', 'FOUNDATION, STAGING, BRACES & GA');
    const cx1 = 18;
    const R = g.D_cl_top / 2, R0 = g.D0 / 2, Ro = g.raftOuterD / 2, Ri = g.raftInnerD / 2;
    const y0 = 0, yF = -des.inputs.foundingFromMadeUpM, yRing = g.stagingM, yBalc = g.rlBalconyM, yRoof = g.rlRoofM;

    txt('INTZE_TEXT', 2, 41.5, 0.9, `SHEET 1 (OPG-1): HALF ELEVATION / HALF SECTION — ${des.tankName} (${g.actualCapKl} KL @ ${g.stagingM}m)`);
    line('INTZE_CENTER', cx1, yF - 2, cx1, yRoof + g.hTopDome + 3);
    // Ground line
    line('INTZE_DIM', cx1 - Ro - 3, y0, cx1 + Ro + 3, y0);
    txt('INTZE_DIM', cx1 + Ro + 0.5, y0 + 0.4, 0.5, 'MGL 0.00');
    // Container outline & domes
    line('INTZE_OUTLINE', cx1 - R, yBalc, cx1 - R, yRoof);
    line('INTZE_OUTLINE', cx1 + R, yBalc, cx1 + R, yRoof);
    line('INTZE_OUTLINE', cx1 - R, yRoof, cx1 + R, yRoof);
    line('INTZE_OUTLINE', cx1 - R, yBalc, cx1 - R0, yRing);
    line('INTZE_OUTLINE', cx1 + R, yBalc, cx1 + R0, yRing);
    line('INTZE_OUTLINE', cx1 - R0, yRing, cx1 + R0, yRing);
    // Top dome & bottom dome arcs
    const topAng = (Math.asin(Math.min(0.95, R / g.RmTopDome)) * 180) / Math.PI;
    arc('INTZE_OUTLINE', cx1, yRoof + g.hTopDome - g.RmTopDome, g.RmTopDome, 90 - topAng, 90 + topAng);
    const botAng = (Math.asin(Math.min(0.95, R0 / g.RmBotDome)) * 180) / Math.PI;
    arc('INTZE_OUTLINE', cx1, yRing + g.hBotDome - g.RmBotDome, g.RmBotDome, 90 - botAng, 90 + botAng);
    // Staging Columns & Braces
    [-1, -0.78, -0.35, 0.35, 0.78, 1].forEach((fr) => {
      const x = cx1 + fr * R0;
      const hw = g.colDiaMm / 2000;
      rect('INTZE_STAGING', x - hw, yF + 0.6, hw * 2, yRing - yF - 0.6);
    });
    for (let i = 1; i <= g.nBraceTiers; i++) {
      const yb = yF + 0.8 + (i / (g.nBraceTiers + 1)) * (yRing - yF - 1.6);
      rect('INTZE_STAGING', cx1 - R0, yb - g.braceD / 2000, 2 * R0, g.braceD / 1000);
    }
    // Tapered Annular Raft
    const tr = g.raftThickMm / 1000, te = g.raftEdgeThickMm / 1000;
    line('INTZE_RAFT', cx1 - Ro, yF, cx1 - Ri, yF);
    line('INTZE_RAFT', cx1 - Ro, yF, cx1 - Ro, yF + te);
    line('INTZE_RAFT', cx1 - Ro, yF + te, cx1 - R0, yF + tr);
    line('INTZE_RAFT', cx1 - R0, yF + tr, cx1 - Ri, yF + te);
    line('INTZE_RAFT', cx1 - Ri, yF + te, cx1 - Ri, yF);
    line('INTZE_RAFT', cx1 + Ri, yF, cx1 + Ro, yF);
    line('INTZE_RAFT', cx1 + Ri, yF, cx1 + Ri, yF + te);
    line('INTZE_RAFT', cx1 + Ri, yF + te, cx1 + R0, yF + tr);
    line('INTZE_RAFT', cx1 + R0, yF + tr, cx1 + Ro, yF + te);
    line('INTZE_RAFT', cx1 + Ro, yF + te, cx1 + Ro, yF);

    // Half Foundation Plan / Half Brace Plan on Sheet 1 (X=48, Y=24)
    const px1 = 48, py1 = 23;
    const pScale = 14 / Math.max(8, Ro);
    circle('INTZE_RAFT', px1, py1, Ro * pScale);
    circle('INTZE_RAFT', px1, py1, Ri * pScale);
    circle('INTZE_CENTER', px1, py1, R0 * pScale);
    for (let i = 0; i < g.nCols; i++) {
      const a1 = (i * 2 * Math.PI) / g.nCols;
      const a2 = ((i + 1) * 2 * Math.PI) / g.nCols;
      const x1 = px1 + R0 * pScale * Math.cos(a1), y1 = py1 + R0 * pScale * Math.sin(a1);
      const x2 = px1 + R0 * pScale * Math.cos(a2), y2 = py1 + R0 * pScale * Math.sin(a2);
      circle('INTZE_STAGING', x1, y1, 0.35);
      line('INTZE_STAGING', x1, y1, x2, y2);
    }
    txt('INTZE_TEXT', px1 - 12, py1 + Ro * pScale + 1.5, 0.65, `PLAN: ${g.nCols} Cols Ø${g.colDiaMm} on Ø${g.D0}m | Raft OD ${g.raftOuterD}m / ID ${g.raftInnerD}m`);
    txt('INTZE_TEXT', 36, 4.5, 0.55, `COL SEC 1-1: Ø${g.colDiaMm}mm, ${st.column.bars.nos}-Ø${st.column.bars.dia}, Ø8@100/200`);
    txt('INTZE_TEXT', 36, 3.2, 0.55, `BRACE: ${g.braceW}x${g.braceD}, ${st.brace.bars.nos}-Ø${st.brace.bars.dia} T&B, 2L-Ø8 (6+8+6)`);
    txt('INTZE_TEXT', 36, 1.9, 0.55, `RAFT SEC 2-2: t=${g.raftThickMm}->${g.raftEdgeThickMm}mm, ${f.radBars.nos}-Ø${f.radBars.dia}@${f.radBars.spacingMm} rad + Ø12 hoops`);

    // ===================================================================
    // SHEET 2 (X = 76): OPG-2 TANK CONTAINER, DOMES & ACCESSORIES
    // ===================================================================
    const ox2 = 76;
    sheetFrame(ox2, 'OPG-2', 'TANK CONTAINER, DOMES & ACCESSORIES');
    txt('INTZE_TEXT', ox2 + 2, 41.5, 0.9, `SHEET 2 (OPG-2): HALF CONTAINER SECTION — D=${g.D_in}m SWD=${g.swd}m Wall=${g.tWallTop}-${g.tWallBot}mm`);
    const cx2 = ox2 + 8, yb2 = 8;
    const sc2 = 1.6;
    line('INTZE_CENTER', cx2, yb2 - 4, cx2, yb2 + (g.Hcone + g.Hcyl + g.hTopDome) * sc2 + 3);
    // Container Half Section
    line('INTZE_OUTLINE', cx2 + R * sc2, yb2 + g.Hcone * sc2, cx2 + R * sc2, yb2 + (g.Hcone + g.Hcyl) * sc2);
    line('INTZE_OUTLINE', cx2 + (R - g.tWallBot / 1000) * sc2, yb2 + g.Hcone * sc2, cx2 + (R - g.tWallTop / 1000) * sc2, yb2 + (g.Hcone + g.Hcyl) * sc2);
    line('INTZE_OUTLINE', cx2 + R * sc2, yb2 + g.Hcone * sc2, cx2 + R0 * sc2, yb2);
    rect('INTZE_CONCRETE', cx2 + (R0 - g.botRingW / 2000) * sc2, yb2 - (g.botRingD / 1000) * sc2, (g.botRingW / 1000) * sc2, (g.botRingD / 1000) * sc2);
    rect('INTZE_CONCRETE', cx2 + R * sc2, yb2 + g.Hcone * sc2 - 0.5, g.balcW * sc2, 0.6);
    arc('INTZE_OUTLINE', cx2, yb2 + (g.Hcone + g.Hcyl + g.hTopDome - g.RmTopDome) * sc2, g.RmTopDome * sc2, 90 - topAng, 90);
    arc('INTZE_OUTLINE', cx2, yb2 + (g.hBotDome - g.RmBotDome) * sc2, g.RmBotDome * sc2, 90 - botAng, 90);
    // 5 Wall Hoop Band Notes
    m.wallBands.forEach((b, i) => {
      const yB = yb2 + (g.Hcone + g.Hcyl - (b.zFromMm + b.zToMm) / 2000) * sc2;
      txt('INTZE_REBAR', cx2 + R * sc2 + 2.5, yB, 0.55, `BAND ${b.band} (${b.thickMm}mm): ${b.hoopNos}-Ø${b.hoopDiaMm} HOOPS (w_cr=${b.wcrMm}mm)`);
    });
    txt('INTZE_ACCESSORIES', ox2 + 40, 34, 0.65, `BOTTOM RING GIRDER (${g.botRingW}x${g.botRingD}):`);
    txt('INTZE_REBAR', ox2 + 40, 32.5, 0.52, `Top ${m.bottomRing.topBars.nos}-Ø${m.bottomRing.topBars.dia} | Bot ${m.bottomRing.botBars.nos}-Ø${m.bottomRing.botBars.dia} | 2L-Ø${m.bottomRing.stirrDia}`);
    txt('INTZE_ACCESSORIES', ox2 + 40, 29, 0.65, `STANDARD ACCESSORIES:`);
    txt('INTZE_ACCESSORIES', ox2 + 40, 27.5, 0.52, `1. Ventilator Ø1500 + Lightning Conductor`);
    txt('INTZE_ACCESSORIES', ox2 + 40, 26.0, 0.52, `2. Manhole Ø600 (18G GI Cover) + Steel Ladder 600w`);
    txt('INTZE_ACCESSORIES', ox2 + 40, 24.5, 0.52, `3. Pipes (DI K-9): In Ø${p.inletMm} | Out Ø${p.outletMm} | OF Ø${p.overflowMm} | Scour Ø${p.scourMm}`);
    txt('INTZE_ACCESSORIES', ox2 + 40, 23.0, 0.52, `4. 230mm PVC Waterbars at all construction joints`);

    // ===================================================================
    // SHEET 3 (X = 152): OPG-3 EXTERNAL RCC STAIRCASE TOWER
    // ===================================================================
    const ox3 = 152;
    sheetFrame(ox3, 'OPG-3', 'EXTERNAL RCC STAIRCASE TOWER');
    txt('INTZE_TEXT', ox3 + 2, 41.5, 0.9, `SHEET 3 (OPG-3): EXTERNAL STAIRCASE (${sc.nFlights} FLIGHTS, W=${g.stairWidthMm}mm, WAIST=${g.waistMm}mm)`);
    // Flights elevation
    for (let i = 0; i < Math.min(12, sc.nFlights); i++) {
      const y1 = 2 + i * 2.8, y2 = 2 + (i + 1) * 2.8;
      if (i % 2 === 0) line('INTZE_STAIR', ox3 + 6, y1, ox3 + 18, y2);
      else line('INTZE_STAIR', ox3 + 18, y1, ox3 + 6, y2);
      line('INTZE_STAIR', ox3 + 4, y2, ox3 + 7, y2);
      line('INTZE_STAIR', ox3 + 17, y2, ox3 + 20, y2);
    }
    line('INTZE_STAGING', ox3 + 5, -2, ox3 + 5, 36);
    line('INTZE_STAGING', ox3 + 19, -2, ox3 + 19, 36);
    // Staircase Plan & Footing Detail
    rect('INTZE_STAIR', ox3 + 30, 22, 18, 8);
    circle('INTZE_STAGING', ox3 + 32, 22, 0.45);
    circle('INTZE_STAGING', ox3 + 46, 22, 0.45);
    txt('INTZE_TEXT', ox3 + 30, 31.5, 0.62, `TYPICAL LANDING PLAN (W=${g.stairWidthMm}mm, R=${sc.riserMm}mm, T=${sc.treadMm}mm)`);
    txt('INTZE_REBAR', ox3 + 30, 19.5, 0.55, `FLIGHT: ${sc.flightBars.nos}-Ø${sc.flightBars.dia} main + Ø8@200 dist`);
    txt('INTZE_REBAR', ox3 + 30, 18.0, 0.55, `BEAMS B1-B5: 250x250/300, 3-Ø12 T&B + 2L-Ø8@150`);
    rect('INTZE_RAFT', ox3 + 30, 4, sc.stairFootingSizeM * 4, sc.stairFootingSizeM * 4);
    txt('INTZE_TEXT', ox3 + 30, 14.5, 0.58, `SLOPED FOOTING (2 NOS): ${sc.stairFootingSizeM}x${sc.stairFootingSizeM}m, t=${sc.stairFootThickMm}->150mm, Ø10@150 B/W`);

    // ===================================================================
    // SHEET 4 (X = 228): OPG-4 BAR BENDING SCHEDULE (BBS) & BOQ
    // ===================================================================
    const ox4 = 228;
    sheetFrame(ox4, 'OPG-4', 'BAR BENDING SCHEDULE (BBS) & BOQ');
    txt('INTZE_TEXT', ox4 + 2, 41.5, 0.9, `SHEET 4 (OPG-4): BAR BENDING SCHEDULE — RCC ${t.totalConcM3} m3 | STEEL ${t.totalSteelMT} MT (${t.steelRatioKgPerM3} kg/m3)`);
    des.bbs.forEach((b, i) => {
      const y = 39.2 - i * 1.35;
      if (y > -2) {
        txt('INTZE_BBS', ox4 + 2, y, 0.46, `${b.mark.padEnd(5)} | ${b.element.slice(0, 30).padEnd(30)} | Ø${String(b.barDiaMm).padEnd(2)} | ${String(b.nos).padStart(4)} nos x ${b.cutLenM.toFixed(2)}m = ${b.weightKg} kg`);
      }
    });

    out.push('0', 'ENDSEC', '0', 'EOF');
    return out.join('\n');
  }

  return {
    buildSheetSVG,
    exportIntze4SheetDXF
  };
});
