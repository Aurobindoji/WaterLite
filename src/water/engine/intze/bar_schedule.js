/**
 * WaterLite — Intze OHT detailing: staircase flights and landing beams, stirrups of a span, and the bar bending schedule.
 * The drawings read the same figures, so that a bar in the schedule is the bar on the sheet: one mark for each bar of one
 * shape, size and length (inner / outer face, top / bottom, radial / hoop, main / distribution are marks of their own).
 */
(function (root, factory) {
  const Prim = (root.WL && root.WL.IntzeCadPrimitives) || (typeof require === 'function' ? require('./cad_primitives.js') : null);
  const api = factory(Prim);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.IntzeBarSchedule = api;
})(typeof self !== 'undefined' ? self : this, function (Prim) {
  'use strict';

  const r1 = (v) => Number(Number(v).toFixed(1));
  const r2 = (v) => Number(Number(v).toFixed(2));
  const r3 = (v) => Number(Number(v).toFixed(3));
  const MAX_RISER_M = 0.19;
  const MAX_RISERS = 12; // in one flight

  /**
   * Flights from the ground to the balcony and from there to the roof: each part is divided evenly, so that a landing
   * comes exactly at the balcony and at the top ring beam, with no riser over 190 mm. The landing beam goes by what it can
   * rest on: B1 a staging column, B3 the cone / balcony, B4 only the staircase's column (above the balcony the wall holds
   * water), B5 the top ring beam. The staircase stands against the balcony, or further out where its footings would come upon
   * the raft (g.minAxisM); outM is how much further.
   */
  function stairLayout(g) {
    const R = g.D_in / 2, r0 = g.D0 / 2, w = g.stairWidthMm / 1000, arm = w + 0.1;
    const xBalc = R + g.tWallTop / 1000 + g.balcW, axis = Math.max(xBalc + arm, g.minAxisM || 0);
    const al = (g.coneAngleDeg * Math.PI) / 180, tConeAt = (z) => (g.tConeTop + (g.tConeBot - g.tConeTop) * Math.min(1, Math.max(0, (g.rlBalconyM - z) / (g.rlBalconyM - g.stagingM)))) / 1000;
    const ringBot = g.stagingM - g.botRingD / 1000, coneTop = g.rlBalconyM - g.balcThickMm / 1000, xRing = r0 + g.botRingW / 2000;
    const faceAt = (z) => (z >= coneTop ? xBalc : Math.max(xRing, R + (g.tWallTop - g.tWallBot) / 1000 + tConeAt(z) / Math.sin(al) - (g.rlBalconyM - z) / Math.tan(al)));
    const flights = [], beams = {};
    [[0, g.rlBalconyM], [g.rlBalconyM, g.rlRoofM]].forEach(([z0, z1], part) => {
      const h = z1 - z0, n = Math.max(1, Math.ceil(h / (MAX_RISERS * MAX_RISER_M) - 1e-6)), risers = Math.max(3, Math.ceil(h / n / MAX_RISER_M - 1e-6));
      for (let k = 1; k <= n; k++) {
        const to = k === n ? z1 : z0 + (h * k) / n, zBeam = to - 0.15;
        const beam = part && k === n ? 'B5' : part ? 'B4' : zBeam <= ringBot ? 'B1' : 'B3';
        const span = beam === 'B1' ? axis - r0 * Math.cos(Math.PI / g.nCols) : beam === 'B3' ? axis - faceAt(zBeam) : beam === 'B5' ? axis - R - Math.max(g.topRingW, g.tWallTop) / 1000 : 0;
        flights.push({ no: flights.length + 1, part, from: r3(z0 + (h * (k - 1)) / n), to: r3(to), risers, riserMm: r1((h / n / risers) * 1000), beam, spanM: r2(span), inner: part ? k % 2 === 0 : (n - k) % 2 === 0 }); // the last one up to the balcony is on the tank's side
        const b = beams[beam] || (beams[beam] = { nos: 0, spanM: 0, armM: arm, lenM: 0 });
        b.nos++;
        b.spanM = r2(Math.max(b.spanM, span));
        b.lenM = r2(b.spanM + (beam === 'B4' ? 2 : 1) * arm);
      }
    });
    const count = (part) => flights.filter((f) => f.part === part).length;
    return { flights, beams, axisM: r3(axis), outM: r2(axis - xBalc - arm), nToBalcony: count(0), nToRoof: count(1) };
  }

  /**
   * Stirrups of one clear span: nEnd close ones from 50 mm off each support, nMid between them; more between where they
   * would stand wider than half the depth or 300 mm. atM = their places from the face of the support.
   */
  function stirrupsOfSpan(clearM, depthMm, nEnd, nMid, endMaxM = 0.10) {
    const L = Math.max(0.4, clearM - 0.10), end = Math.min(endMaxM, L / (2 * nEnd + nMid - 1)), rest = L - 2 * (nEnd - 1) * end;
    let n = nMid;
    while (rest / (n + 1) > Math.max(end, Math.min(depthMm / 2000, 0.30)) + 1e-9) n++;
    const mid = rest / (n + 1), atM = [];
    for (let i = 0; i < nEnd; i++) atM.push(0.05 + i * end);
    for (let i = 1; i <= n; i++) atM.push(0.05 + (nEnd - 1) * end + i * mid);
    for (let i = nEnd - 1; i >= 0; i--) atM.push(clearM - 0.05 - i * end);
    return { nEnd, nMid: n, nos: 2 * nEnd + n, endMm: Math.round(end * 1000), midMm: Math.round(mid * 1000), atM: atM.map(r3), text: `${nEnd}+${n}+${nEnd}` };
  }

  // Top bars of the bottom ring girder: some go all round, the others lie over the columns only
  function ringGirderTopBars(nos, spanM) {
    const total = Math.max(4, nos), cont = Math.max(2, Math.ceil(total * 0.56));
    return { cont, extra: Math.max(2, total - cont), extraLenMm: Math.round(Math.max(1500, spanM * 1000 * 0.96) / 100) * 100 };
  }

  /**
   * The bar bending schedule of a designed tank: { bbs, kg } with kg = weight of each component (C1..C12).
   */
  function buildBarSchedule(des) {
    const g = des.geometry, m = des.membrane, c = des.continuity, st = des.staging, f = des.foundation, sc = des.staircase, inp = des.inputs;
    const s = Prim.getLevelsAndShapes(des);
    const len = (pts) => pts.reduce((a, p, i) => a + (i ? Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);
    const bbs = [], kg = {}, last = {};
    let comp = 'C1', grade = inp.tankGrade;
    const add = (prefix, element, shape, dia, detail, nos, cutLenM) => {
      const n = Math.round(nos);
      if (n < 1) return;
      // Rounded from whole centimetres: 5 × 68.83 is 344.15, which a computer holds a hair below and Excel rounds up
      const cl = r2(Math.max(0.3, cutLenM)), totalLenM = Math.round(n * Math.round(cl * 100) / 10) / 10, weightKg = Math.round((totalLenM * dia * dia) / 162.2);
      last[prefix] = (last[prefix] || 0) + 1;
      bbs.push({ mark: `${prefix}-${last[prefix]}`, comp, element, grade, shape, barDiaMm: dia, detail, nos: n, cutLenM: cl, totalLenM, weightKg });
      kg[comp] = (kg[comp] || 0) + weightKg;
    };
    // A hoop with laps, one to every 11.2 m of it
    const hoop = (rM, dia, laps = 40) => 2 * Math.PI * rM + Math.max(1, Math.ceil((2 * Math.PI * rM) / 11.2)) * (laps * dia) / 1000;
    const box = (wMm, dMm, hooksM) => (2 * (wMm + dMm)) / 1000 + hooksM;
    // Two 135 degree hooks with 8 diameters, 75 mm at least, beyond the bend (IS 13920 Cl. 3.5 as amended)
    const hooks135 = (dia) => (2 * (Math.max(8 * dia, 75) + 5 * dia)) / 1000;
    const at = (b) => `${b.nos}-Ø${b.dia} @ ${b.spacingMm} c/c`;
    // Radial bars of a dome, thinned out towards the crown: [share of the bars, radius where they stop]
    const radials = (prefix, name, dia, spacingMm, rEdge, arc, stops, anchorM, faces) => {
      const all = Math.ceil((2 * Math.PI * rEdge * 1000) / spacingMm);
      let left = all;
      stops.forEach(([share, rStop, where], i) => {
        const n = i === stops.length - 1 ? left : Math.round(all * share);
        left -= n;
        add(prefix, `${name}, ${where}`, 'curved', dia, `Ø${dia} @ ${spacingMm} at the edge`, n * faces, arc(rEdge) - arc(rStop) + anchorM);
      });
    };

    // C1 Top dome, crown curb
    const arcTop = (r) => s.Rb1 * Math.asin(Math.min(1, r / s.Rb1)), td = m.topDome.bars;
    const topStops = [[0.5, s.R / 2, 'up to R/2'], [0.25, s.R / 4, 'up to R/4']];
    if (s.R / 8 > s.rCurbOut + 0.1) topStops.push([0.125, s.R / 8, 'up to R/8']);
    topStops.push([0, s.rVent, 'up to the crown curb']);
    radials('TD', 'Top Dome — Radial', td.dia, td.spacingMm, s.R, arcTop, topStops, 0.35, 1);
    add('TD', 'Top Dome — Hoops', 'hoop', td.dia, `Ø${td.dia} @ ${td.spacingMm}, R ${r2(s.rCurbOut)}-${r2(s.R)} m (mean)`, Math.floor((arcTop(s.R) - arcTop(s.rCurbOut)) * 1000 / td.spacingMm) + 1, hoop((s.R + s.rCurbOut) / 2, td.dia));
    add('TD', 'Top Dome — Edge Hoops, top face', 'hoop', 10, `${c.topJoint.edgeHoopNos}-Ø10 in ${g.topDomeEdgeBandMm} mm`, c.topJoint.edgeHoopNos, hoop(s.R - s.edgeTop / 2, 10));
    add('TD', 'Crown Curb — Hoops', 'hoop', 8, '4-Ø8', 4, hoop(s.rVent + s.curbW / 2, 8));
    add('TD', 'Crown Curb — Stirrups', 'stirrup', 8, 'Ø8 @ 150 c/c', Math.ceil((2 * Math.PI * (s.rVent + s.curbW / 2)) / 0.15), box(s.curbW * 1000 - 64, s.curbH * 1000 - 64, 0.16));

    // C2 Top ring beam
    comp = 'C2';
    const rTopRing = g.D_cl_top / 2;
    add('B1', 'Top Ring Beam (B1) — Hoops', 'hoop', m.topRing.bars.dia, `${m.topRing.bars.nos}-Ø${m.topRing.bars.dia}`, m.topRing.bars.nos, hoop(rTopRing, m.topRing.bars.dia));
    add('B1', 'Top Ring Beam (B1) — Stirrups', 'stirrup', 8, '2L-Ø8 @ 200 c/c', Math.ceil((2 * Math.PI * rTopRing) / 0.20), box(g.topRingW - 60, g.topRingD - 60, 0.20));

    // C3 Cylindrical wall
    comp = 'C3';
    m.wallBands.forEach((b) => {
      const zone = `Band ${b.band} (${b.zFromMm}–${b.zToMm} mm)`, outer = Math.ceil(b.hoopNos / 2), inner = b.hoopNos - outer;
      add('W', `Wall Hoops, outer face — ${zone}`, 'hoop', b.hoopDiaMm, `${outer} of ${b.hoopNos}-Ø${b.hoopDiaMm}`, outer, hoop(s.xOuterWall - 0.068, b.hoopDiaMm));
      add('W', `Wall Hoops, inner face — ${zone}`, 'hoop', b.hoopDiaMm, `${inner} of ${b.hoopNos}-Ø${b.hoopDiaMm}`, inner, hoop(s.R + 0.068, b.hoopDiaMm));
    });
    const vo = m.wallVertOuter, vb = m.wallVertInnerBot, vt = m.wallVertInnerTop;
    add('W', 'Wall Verticals, outer face, bent into the top dome', 'L-bend', vo.dia, at(vo), vo.nos, s.B1_top - s.wallOuterFoot[0][1] + len(s.wallOuterFoot) + s.edgeTop + 0.10);
    add('W', 'Wall Verticals, inner face, upper part', 'L-bend', vt.dia, at(vt), vt.nos, s.zTopBeamExt - s.zTaper + (s.xB1Out - s.R) + 0.05);
    add('W', 'Wall Verticals, inner face, lower part, into the cone', 'L-bend', vb.dia, at(vb), vb.nos, (40 * vb.dia) / 1000 + (s.zTaper - s.wallInnerFoot[0][1]) + len(s.wallInnerFoot) + 0.05);

    // C4 Balcony and ring beam B2
    comp = 'C4';
    const b2 = m.balcony.bars, b2Top = Math.ceil(b2.nos / 2), rBalc = (s.xBalcOut + s.xInnerWallBot) / 2, nBalc = Math.ceil((2 * Math.PI * rBalc) / 0.18);
    add('B2', 'Balcony Ring Beam (B2) — Hoops, top', 'hoop', b2.dia, `${b2Top} of ${b2.nos}-Ø${b2.dia}`, b2Top, hoop(rBalc, b2.dia));
    add('B2', 'Balcony Ring Beam (B2) — Hoops, bottom', 'hoop', b2.dia, `${b2.nos - b2Top} of ${b2.nos}-Ø${b2.dia}`, b2.nos - b2Top, hoop(rBalc, b2.dia));
    add('B2', 'Balcony Slab — Radial, top, into the cone', 'cranked', 12, 'Ø12 @ 180 c/c', nBalc, s.xBalcOut - s.xInnerWallBot + s.lapM(12) + 0.08);
    add('B2', 'Balcony Slab — Radial, bottom', 'L-bend', 12, 'Ø12 @ 180 c/c', nBalc, s.xBalcOut - s.xInnerWallBot + 0.08);

    // C5 Conical wall
    comp = 'C5';
    const ch = m.cone.hoops, chOut = Math.ceil(ch.nos / 2), rCone = (s.xConeInBot + s.xConeInTop) / 2, ci = m.cone.meridInner, co = m.cone.meridOuter;
    const slope = Math.hypot(1, s.coneDz / s.coneDx);
    add('CN', 'Conical Wall — Hoops, inner face', 'hoop', ch.dia, `${ch.nos - chOut} of ${ch.nos}-Ø${ch.dia}`, ch.nos - chOut, hoop(rCone + s.coneNx * 0.075, ch.dia));
    add('CN', 'Conical Wall — Hoops, outer face', 'hoop', ch.dia, `${chOut} of ${ch.nos}-Ø${ch.dia}`, chOut, hoop(rCone + s.coneNx * (s.tCone - 0.075), ch.dia));
    add('CN', 'Conical Wall — Meridional, inner face', 'cranked', ci.dia, at(ci), ci.nos, s.ldM(ci.dia) + 0.03 + (s.xWo - s.xi3 - 0.073) * slope + Math.max(0.3, s.d3 * 0.5) + 0.05);
    add('CN', 'Conical Wall — Meridional, outer face', 'cranked', co.dia, at(co), co.nos, len(s.coneOuterBar));

    // C6 Bottom dome, pipe openings
    comp = 'C6';
    const arcBot = (r) => s.Rb2 * Math.asin(Math.min(1, r / s.Rb2)), rCrown = Math.max(0.8, s.xi3 * 0.125), be = m.bottomDome.edgeRad;
    radials('BD', 'Bottom Dome — Radial, both faces', m.bottomDome.bars.dia, m.bottomDome.bars.spacingMm, s.xi3, arcBot, [[0.5, s.xi3 / 2, 'up to R/2'], [0.25, s.xi3 / 4, 'up to R/4'], [0, rCrown * 0.25, 'over the crown']], 0.55, 2);
    add('BD', 'Bottom Dome — Hoops, both faces', 'hoop', m.bottomDome.bars.dia, `Ø${m.bottomDome.bars.dia} @ ${m.bottomDome.bars.spacingMm}, R 0.20-${r2(s.xi3)} m (mean)`, 2 * Math.floor(arcBot(s.xi3) * 1000 / m.bottomDome.bars.spacingMm), hoop(s.xi3 / 2 + 0.10, m.bottomDome.bars.dia));
    add('BD', 'Bottom Dome — Bars across the Crown', 'curved', 12, '2-Ø12', 2, 2 * rCrown + 1.0);
    add('BD', 'Bottom Dome — Edge Radial, top face', 'L-bend', be.dia, at(be), be.nos, g.botDomeEdgeBandMm / 1000 + s.b3 + s.d3 * 0.7);
    add('BD', 'Bottom Dome — Edge Hoops, top face', 'hoop', 12, `${m.bottomDome.edgeHoopNos}-Ø12 in ${g.botDomeEdgeBandMm} mm`, m.bottomDome.edgeHoopNos, hoop(s.xi3 - s.edgeBot / 2, 12));
    const pipes = [des.pipes.inletMm, des.pipes.outletMm, des.pipes.overflowMm, des.pipes.scourMm].filter((d) => d > 0), rPipe = pipes.reduce((a, d) => a + d, 0) / Math.max(1, pipes.length) / 2000;
    add('PC', `Pipe Openings (${pipes.length}) — Trimmers`, 'straight', 10, '16-Ø10 each', 16 * pipes.length, 1.50);
    add('PC', `Pipe Openings (${pipes.length}) — Collar Hoops`, 'hoop', 10, '4-Ø10 each (mean)', 4 * pipes.length, hoop(rPipe + 0.13, 10));
    add('PC', `Pipe Openings (${pipes.length}) — Collar Stirrups`, 'stirrup', 8, '12-Ø8 each', 12 * pipes.length, box(195, 164, 0.16));

    // C7 Bottom ring girder
    comp = 'C7';
    const br = m.bottomRing, bs = br.stirrups;
    add('RG', 'Bottom Ring Girder — Top Hoops', 'hoop', br.topBars.dia, `${br.top.cont}-Ø${br.topBars.dia} all round`, br.top.cont, hoop(s.r0, br.topBars.dia));
    add('RG', 'Bottom Ring Girder — Top Extra over the Columns', 'cranked', br.topBars.dia, `${br.top.extra}-Ø${br.topBars.dia} at each column`, br.top.extra * g.nCols, br.top.extraLenMm / 1000);
    add('RG', 'Bottom Ring Girder — Bottom Hoops', 'hoop', br.botBars.dia, `${br.botBars.nos}-Ø${br.botBars.dia} all round`, br.botBars.nos, hoop(s.r0, br.botBars.dia));
    add('RG', 'Bottom Ring Girder — Stirrups', 'stirrup', br.stirrDia, `${br.legs}L-Ø${br.stirrDia} (${bs.text}) @ ${bs.endMm} / ${bs.midMm}`, (g.nCols * bs.nos * br.legs) / 2, box(g.botRingW - 80, g.botRingD - 80, 0.28));
    add('RG', 'Bottom Ring Girder — Side Face Hoops', 'hoop', br.sideBars.dia, `${br.sideBars.nos}-Ø${br.sideBars.dia} each face`, 2 * br.sideBars.nos, hoop(s.r0, br.sideBars.dia));

    // C8 Staging columns
    comp = 'C8';
    const cb = st.column.bars, H = g.colTotalLenM;
    add('CL', `Staging Columns (${g.nCols}) — Main Bars`, 'L-bend', cb.dia, `${cb.nos}-Ø${cb.dia} each`, g.nCols * cb.nos, r2(H + 1.60 + Math.floor(H / 11) * (40 * cb.dia) / 1000));
    add('CL', `Staging Columns (${g.nCols}) — Ties`, 'ring', st.column.ties.dia, `Ø${st.column.ties.dia} @ ${st.column.ties.endMm} (${st.column.ties.l0Mm} mm at joints) / ${st.column.ties.midMm}`, g.nCols * st.column.ties.perColumn, Math.PI * (g.colDiaMm / 1000 - 0.08) + hooks135(st.column.ties.dia));

    // C9 Braces
    comp = 'C9';
    const bb = st.brace.bars, ss = st.brace.stirrups, nBr = g.nCols * g.nBraceTiers;
    ['top', 'bottom'].forEach((side) => add('BR', `Staging Braces (${g.nBraceTiers} tiers) — Main, ${side}`, 'straight', bb.dia, `${bb.nos}-Ø${bb.dia} each`, nBr * bb.nos, g.Lb_cc + 0.80));
    add('BR', `Staging Braces (${g.nBraceTiers} tiers) — Stirrups`, 'stirrup', st.brace.stirrDia, `2L-Ø${st.brace.stirrDia} (${ss.text}) @ ${ss.endMm} / ${ss.midMm}`, nBr * ss.nos, box(g.braceW - 80, g.braceD - 80, hooks135(st.brace.stirrDia)));

    // C10 Annular raft
    comp = 'C10'; grade = inp.foundGrade;
    const Ro = g.raftOuterD / 2, Ri = g.raftInnerD / 2, rb = f.radBars, hook = Math.max(0.08, s.teRaft - 0.12), stops = f.radStops, stop4 = stops.quarter > Ri, stop2 = stops.half > Ri;
    const full = stop4 ? Math.ceil(rb.nos / 4) : stop2 ? Math.ceil(rb.nos / 2) : rb.nos, half = stop4 ? Math.ceil(rb.nos / 2) - full : 0;
    const ringIn = s.r0 - s.bF / 2, ringOut = s.r0 + s.bF / 2, sides = [['inner', Ri, ringIn], ['outer', ringOut, Ro]];
    add('RF', 'Raft — Radial, bottom, full width', 'U-hook', rb.dia, `${full} of ${rb.nos}-Ø${rb.dia} @ ${rb.spacingMm}`, full, Ro - Ri - 0.12 + 2 * hook);
    if (half) add('RF', `Raft — Radial, bottom, from R ${r2(stops.quarter)} m`, 'L-bend', rb.dia, `${half} of ${rb.nos}-Ø${rb.dia} @ ${rb.spacingMm}`, half, Ro - 0.06 - stops.quarter + hook);
    if (rb.nos > full + half) add('RF', `Raft — Radial, bottom, from R ${r2(stops.half)} m`, 'L-bend', rb.dia, `${rb.nos - full - half} of ${rb.nos}-Ø${rb.dia} @ ${rb.spacingMm}`, rb.nos - full - half, Ro - 0.06 - stops.half + hook);
    sides.forEach(([name, a, b]) => add('RF', `Raft — Hoops, bottom, ${name} part`, 'hoop', 12, `Ø12 @ 175, R ${r2(a)}-${r2(b)} m (mean)`, Math.floor((b - a - 0.10) / 0.175) + 1, hoop((a + b) / 2, 12, 50)));
    sides.forEach(([name, a, b]) => add('RF', `Raft — Radial, top, ${name} part`, 'straight', 10, 'Ø10 @ 200 c/c (mean)', Math.ceil((Math.PI * (a + b)) / 0.20), b - a - 0.06 + 0.50));
    sides.forEach(([name, a, b]) => add('RF', `Raft — Hoops, top, ${name} part`, 'hoop', 10, `Ø10 @ 200, R ${r2(a)}-${r2(b)} m (mean)`, Math.floor((b - a - 0.10) / 0.20) + 1, hoop((a + b) / 2, 10, 50)));

    // C11 Foundation ring beam
    comp = 'C11';
    const fb = f.ringBeam, fs = fb.stirrups;
    add('FB', 'Foundation Ring Beam — Top Hoops', 'hoop', fb.topBars.dia, `${fb.topBars.nos}-Ø${fb.topBars.dia}`, fb.topBars.nos, hoop(s.r0, fb.topBars.dia, 50));
    add('FB', 'Foundation Ring Beam — Bottom Hoops', 'hoop', fb.botBars.dia, `${fb.botBars.nos}-Ø${fb.botBars.dia}`, fb.botBars.nos, hoop(s.r0, fb.botBars.dia, 50));
    add('FB', 'Foundation Ring Beam — Stirrups', 'stirrup', fb.stirrDia, `${fb.legs}L-Ø${fb.stirrDia} (${fs.text}) @ ${fs.endMm} / ${fs.midMm}`, (g.nCols * fs.nos * fb.legs) / 2, box(g.foundRingW - 140, g.foundRingD - 140, 0.28));
    add('FB', 'Foundation Ring Beam — Side Face Hoops', 'hoop', fb.sideBars.dia, `${fb.sideBars.nos}-Ø${fb.sideBars.dia} each face`, 2 * fb.sideBars.nos, hoop(s.r0, fb.sideBars.dia, 50));

    // C12 Staircase
    comp = 'C12';
    const w = g.stairWidthMm / 1000, slab = sc.flightBars;
    let nDist = 0;
    ['ground to balcony', 'balcony to roof'].forEach((where, part) => {
      const fl = sc.flights.filter((x) => x.part === part);
      if (!fl.length) return;
      const len = Math.hypot(((fl[0].risers - 1) * g.treadMm) / 1000, fl[0].to - fl[0].from);
      nDist += fl.length * (Math.ceil(len / 0.20) + 1);
      add('ST', `Flights, ${where} (${fl.length}) — Main`, 'cranked', slab.dia, `${slab.nos}-Ø${slab.dia} each`, fl.length * slab.nos, len + 1.85);
    });
    add('ST', `Flights (${sc.nFlights}) — Distribution`, 'straight', 8, 'Ø8 @ 200 c/c', nDist, w - 0.06);
    add('ST', `Landings (${sc.nFlights}) — Cross Bars`, 'straight', 8, 'Ø8 @ 200 c/c', sc.nFlights * (Math.ceil(w / 0.20) + 1), 2 * w + 0.14);
    if (sc.stairOutM > 0) {
      add('ST', 'Landing between Balcony and Staircase — Along', 'straight', 8, 'Ø8 @ 150 c/c', Math.ceil(w / 0.15) + 1, sc.stairOutM + 0.60);
      add('ST', 'Landing between Balcony and Staircase — Across', 'straight', 8, 'Ø8 @ 200 c/c', Math.ceil(sc.stairOutM / 0.20) + 1, w - 0.06);
    }
    let nStir = 0;
    Object.keys(sc.beams).sort().forEach((k) => {
      const b = sc.beams[k];
      nStir += b.nos * (Math.floor((b.lenM - 0.10) / 0.15) + 1);
      add('ST', `Landing Beams ${k} (${b.nos}) — Top and Bottom`, 'L-bend', 12, '3-Ø12 T + 3-Ø12 B, each beam', b.nos * 6, b.lenM + 0.12);
    });
    add('ST', 'Landing Beams — Stirrups', 'stirrup', 8, '2L-Ø8 @ 150 c/c', nStir, box(250 - 60, 300 - 60, 0.20));
    const Hs = g.rlRoofM + inp.foundingFromMadeUpM;
    add('ST', 'Staircase Columns (2) — Main Bars', 'L-bend', sc.stairColBars.dia, `${sc.stairColBars.nos}-Ø${sc.stairColBars.dia} each`, 2 * sc.stairColBars.nos, Hs + 0.20 + Math.floor(Hs / 11) * 0.60);
    add('ST', 'Staircase Columns (2) — Ties', 'ring', 8, 'Ø8 @ 100 (joints) / 190 c/c', 2 * (Math.ceil(Hs / 0.19) + sc.nFlights * 3), Math.PI * (g.stairColDiaMm / 1000 - 0.08) + 0.16);
    add('ST', 'Staircase Footings (2) — Mesh', 'U-hook', 10, 'Ø10 @ 150 c/c B/W', 4 * Math.ceil(g.stairFootingSizeM / 0.15), g.stairFootingSizeM - 0.12 + 0.24);

    return { bbs, kg };
  }

  return { checkText: Prim.checkText, checkSummary: Prim.checkSummary, coneRingShortM: (des) => Prim.getLevelsAndShapes(des).coneRingShortM, stairLayout, stirrupsOfSpan, ringGirderTopBars, buildBarSchedule };
});
