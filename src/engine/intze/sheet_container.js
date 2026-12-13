/**
 * WaterLite v3.0 — Intze OHT Sheet 2 (DRG-02: Container, Enlarged Joints & Accessories)
 */
(function (root, factory) {
  const Prim = (root.WL && root.WL.IntzeCadPrimitives) || (typeof require === 'function' ? require('./cad_primitives.js') : null);
  const api = factory(Prim);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.IntzeSheetContainer = api;
})(typeof self !== 'undefined' ? self : this, function (Prim) {
  'use strict';
  const { SW, SH, GAP, SCALES, LAYERS, dxfAscii, esc, tw, dist, ord, fitScale, arcPts, CadSheet, CadView, getLevelsAndShapes, raftPoly } = Prim;

  // =========================================================================
  // SHEET 2 (DRG-02): TANK CONTAINER, ENLARGED JOINTS & ACCESSORIES (A1)
  // =========================================================================
  function buildSheet2_Container(des) {
    const sh = new CadSheet(1, 'WL-OHT/DRG-02', 'CONTAINER, DOMES & ACCESSORIES', 4);
    const g = des.geometry, m = des.membrane, c = des.continuity, st = des.staging, p = des.pipes, inp = des.inputs;
    const s = getLevelsAndShapes(des);
    const colR = g.colDiaMm / 2000;
    const GREY = '#e5e7eb';
    sh.frame(des);

    // ---------------------------------------------------------------------
    // 1. TRUE-SCALE SECTION OF TANK (C/L on RIGHT at X=512, extending LEFT)
    //    Fits SCALE 1:40 for 2500-2700 KL inside X=75..512, Y=146..468!
    // ---------------------------------------------------------------------
    const contW = s.xBalcOut + 1.5;
    const contH = (s.zCurbTop + 0.20) - s.B3_bot;
    const scC = fitScale(contW, contH, 448, 336);
    const clX = 512;
    const baseY = 148;
    const VC = new CadView(sh, clX, baseY, scC, 0, s.B3_bot, true);

    // Centerline of Tank & Rise Dimension
    VC.line([0, s.B3_bot - 0.8], [0, s.zCurbTop + 0.65], 'CENTER');
    sh.text('C/L OF TANK', [clX + 1.8, VC.p(0, s.zCurbTop + 0.45)[1]], 1.75, 'ML', 'CENTER', 0, true);
    // Horizontal reference dashed lines (FSL, Wall Top, Bottom Dome Springing)
    VC.line([0, s.FSL], [s.R, s.FSL], 'WATER');
    sh.text(`F.S.L. (+${s.FSL.toFixed(2)}m)`, [VC.p(s.R * 0.45, s.FSL)[0], VC.p(0, s.FSL)[1] + 1.4], 1.55, 'BC', 'WATER');
    VC.line([0, s.B1_top], [s.R, s.B1_top], 'HIDDEN');
    VC.line([0, s.LWL], [s.r0 - s.b3 / 2, s.LWL], 'HIDDEN');

    // Merged Single Continuous Concrete Profile (Light Grey Fill in SVG, Crisp Outline in DXF!)
    VC.poly(s.out, 'OUTLINE', true, GREY);

    // ---- 1A. TOP DOME REBAR, CROWN CURB (200x200), DENSE HOOP DOTS & RADIAL DIMS ----
    // Crown curb closed stirrup + 4-8# HOOPS + 90-deg upward hook of dome radial bar (clean cover inside stirrup!)
    VC.rect(s.rVent + 0.032, s.zVentIn + 0.032, s.rCurbOut - 0.032, s.zCurbTop - 0.032, 'REBAR2');
    const cc1 = [s.rVent + 0.052, s.zCurbTop - 0.052], cc2 = [s.rCurbOut - 0.052, s.zCurbTop - 0.052];
    const cc3 = [s.rVent + 0.052, s.zVentIn + 0.052], cc4 = [s.rCurbOut - 0.052, s.zVentIn + 0.052];
    [cc1, cc2, cc3, cc4].forEach((pt) => VC.dot(pt, 0.30));
    sh.forkLeader([VC.p(cc1[0], cc1[1]), VC.p(cc2[0], cc2[1])], [VC.p(s.rVent, 0)[0] + 6, VC.p(0, s.zCurbTop)[1] + 6.5], '4 - Ø8 HOOPS', 1.45, true, false);
    // Crown opening horizontal dims (200 | R=750) & vertical curb depth (200) & Top Dome Rise
    const yCurbDim = VC.p(0, s.zVentIn)[1] - 5.5;
    sh.dimH(VC.p(s.rCurbOut, 0)[0], VC.p(s.rVent, 0)[0], yCurbDim, `${Math.round(s.curbW * 1000)}`, VC.p(s.rCurbOut, s.zVentIn)[1], 1.4, true);
    sh.dimH(VC.p(s.rVent, 0)[0], VC.p(0, 0)[0], yCurbDim, `R = ${Math.round(s.rVent * 1000)}`, VC.p(s.rVent, s.zVentIn)[1], 1.4, true);
    sh.dimV(VC.p(0, s.zVentIn)[1], VC.p(0, s.zCurbTop)[1], clX + 5.5, `${Math.round(s.curbH * 1000)}`, clX, 1.4);
    sh.dimV(VC.p(0, s.B1_top)[1], VC.p(0, s.zVentIn)[1], clX + 6.5, `${Math.round(g.hTopDome * 1000)}`, clX, 1.5);

    // Top Dome Bottom Radial Rebar — strictly parallel to soffit (35mm cover), runs cleanly INSIDE curb stirrup & anchors into Top Ring Beam with short 35mm bend!
    const rTdRad = s.Rb1 + 0.036;
    const aTdStart = Math.asin(Math.min(0.95, (s.rVent + 0.068) / rTdRad));
    const zTdStart = s.zc1 + rTdRad * Math.cos(aTdStart);
    const tdRadPts = [[s.rVent + 0.068, s.zCurbTop - 0.062], [s.rVent + 0.068, zTdStart]];
    for (let i = 0; i <= 32; i++) {
      const a = aTdStart + ((s.th1 - aTdStart) * i) / 32;
      tdRadPts.push([rTdRad * Math.sin(a), s.zc1 + rTdRad * Math.cos(a)]);
    }
    const zTdRingEntry = Math.min(s.zTopBeamExt - 0.055, s.zc1 + rTdRad * Math.cos(s.th1));
    tdRadPts.push([s.xB1Out - 0.042, zTdRingEntry], [s.xB1Out - 0.042, s.wallTop + 0.045], [s.xB1Out - 0.072, s.wallTop + 0.068]);
    VC.poly(tdRadPts, 'REBAR');

    // Dense Hoop Rebar Dots sitting cleanly on TOP of Top Dome Radial Bar (zero wall touch!)
    const nTdHoops = Math.max(12, Math.min(28, Math.round((s.Rb1 * (s.th1 - aTdStart)) / 0.45)));
    const tdHoopPts = [];
    for (let i = 1; i < nTdHoops; i++) {
      const a = aTdStart + ((s.th1 - aTdStart) * i) / nTdHoops;
      const pt = [(s.Rb1 + 0.056) * Math.sin(a), s.zc1 + (s.Rb1 + 0.056) * Math.cos(a)];
      tdHoopPts.push(pt);
      VC.dot(pt, 0.30);
    }
    // Separate crisp callouts for Radial bar & 2-prong forked leader for Hoop dots (stacked cleanly!)
    const midIdx = Math.floor(tdHoopPts.length * 0.44);
    const pRadCall = VC.p((s.Rb1 + 0.028) * Math.sin(s.thVent + (s.th1 - s.thVent) * 0.40), s.zc1 + (s.Rb1 + 0.028) * Math.cos(s.thVent + (s.th1 - s.thVent) * 0.40));
    sh.leader(pRadCall, [pRadCall[0] - 12, pRadCall[1] + 13], `Ø${m.topDome.bars.dia} RADIALLY @ ${m.topDome.bars.spacingMm} C/C`, 1.55, false, 0.3);
    if (tdHoopPts.length > midIdx + 2) {
      const hA = VC.p(tdHoopPts[midIdx][0], tdHoopPts[midIdx][1]);
      const hB = VC.p(tdHoopPts[midIdx + 1][0], tdHoopPts[midIdx + 1][1]);
      sh.forkLeader([hA, hB], [pRadCall[0] - 12, pRadCall[1] + 6.5], `Ø${m.topDome.bars.dia} HOOPS @ ${m.topDome.bars.spacingMm} C/C`, 1.55, false, false);
    }
    // Perpendicular thickness dim (100) & spherical radius R along normal
    const aNorm1 = s.thVent + (s.th1 - s.thVent) * 0.56;
    const pIn1 = VC.p(s.Rb1 * Math.sin(aNorm1), s.zc1 + s.Rb1 * Math.cos(aNorm1));
    const pOut1 = VC.p(s.Ru * Math.sin(aNorm1), s.zc1 + s.Ru * Math.cos(aNorm1));
    sh.dimAligned(pIn1, pOut1, 3.0, `${g.tTopDome}`, 1.35);
    const pRadArrow = VC.p((s.Rb1 - 1.3) * Math.sin(aNorm1), s.zc1 + (s.Rb1 - 1.3) * Math.cos(aNorm1));
    sh.line(pIn1, pRadArrow, 'DIM');
    sh.text(`R = ${Math.round(s.Rb1 * 1000)}`, [(pIn1[0] + pRadArrow[0]) / 2 + 2.2, (pIn1[1] + pRadArrow[1]) / 2 - 1.5], 1.35, 'ML', 'DIM', -Math.round((aNorm1 * 180) / Math.PI));

    // ---- 1B. TOP DOME EDGE HAUNCH (1400mm, 120->100) + WALL-TOP DOME CONTINUITY ----
    const thEdgeTop = Math.max(aTdStart + 0.04, s.th1 - s.edgeTop / s.Rb1);
    const rTdTop = s.Ru - 0.030;
    const aOutWall = Math.asin(Math.min(0.98, (s.xOuterWall - 0.040) / rTdTop));
    const tdEdgeTopPts = [];
    // Outer wall vertical bar (strict 40mm cover!) ends with compact 32mm bend at balcony bottom, rises plumb & cranks strictly parallel along Top Dome top face!
    tdEdgeTopPts.push([s.xOuterWall - 0.070, s.coneTop + 0.068], [s.xOuterWall - 0.040, s.coneTop + 0.045]);
    tdEdgeTopPts.push([s.xOuterWall - 0.040, s.zc1 + rTdTop * Math.cos(aOutWall)]);
    for (let i = 1; i <= 12; i++) {
      const a = aOutWall - ((aOutWall - thEdgeTop) * i) / 12;
      tdEdgeTopPts.push([rTdTop * Math.sin(a), s.zc1 + rTdTop * Math.cos(a)]);
    }
    // Compact 30mm perpendicular inward end bend strictly AFTER the last hoop dot
    const pTipE = tdEdgeTopPts[tdEdgeTopPts.length - 1];
    tdEdgeTopPts.push([pTipE[0] - Math.sin(thEdgeTop) * 0.030, pTipE[1] - Math.cos(thEdgeTop) * 0.030]);
    VC.poly(tdEdgeTopPts, 'REBAR');

    // Edge top-face hoops (7 - Ø10 HOOPS) strictly inside 1400mm haunch BEFORE the end bend!
    const nEdgeTopH = Math.min(10, Math.max(4, c.topJoint.edgeHoopNos));
    const edgeTopDots = [];
    for (let i = 1; i <= nEdgeTopH; i++) {
      const a = aOutWall - ((aOutWall - thEdgeTop) * (i * 0.90)) / (nEdgeTopH + 0.4);
      const pt = [(s.Ru - 0.056) * Math.sin(a), s.zc1 + (s.Ru - 0.056) * Math.cos(a)];
      edgeTopDots.push(pt);
      VC.dot(pt, 0.28);
    }
    // Edge haunch aligned dim (1400) OUTSIDE/ABOVE Top Dome & AT TOP callout
    const pE1 = VC.p(s.Ru * Math.sin(s.th1), s.zc1 + s.Ru * Math.cos(s.th1));
    const pE2 = VC.p(s.Ru * Math.sin(thEdgeTop), s.zc1 + s.Ru * Math.cos(thEdgeTop));
    sh.dimAligned(pE1, pE2, 5.5, `${g.topDomeEdgeBandMm}`, 1.45, false);
    if (edgeTopDots.length >= 2) {
      const edA = VC.p(edgeTopDots[Math.floor(nEdgeTopH / 2)][0], edgeTopDots[Math.floor(nEdgeTopH / 2)][1]);
      const edB = VC.p(edgeTopDots[Math.min(nEdgeTopH - 1, Math.floor(nEdgeTopH / 2) + 1)][0], edgeTopDots[Math.min(nEdgeTopH - 1, Math.floor(nEdgeTopH / 2) + 1)][1]);
      sh.forkLeader([edA, edB], [edB[0] + 8, edA[1] - 11], [
        `${c.topJoint.edgeHoopNos} - Ø10 HOOPS (AT TOP)`,
        `${m.wallVertOuter.nos} - Ø${m.wallVertOuter.dia} RADIALLY @ ${m.wallVertOuter.spacingMm} C/C`
      ], 1.38, true, false);
    }

    // ---- 1C. VERTICAL WALL (PLUMB OUTER + INNER-FACE TAPER + PARALLEL LAP + 45°/135° HOOKS + 5 BAND DENSE HOOP DOTS) ----
    const cInOff = 0.045;
    const cOutOff = s.tCone - 0.045;
    const coneTx = -s.coneDx / s.coneLen; // unit tangent along cone downward-inward
    const coneTz = -s.coneDz / s.coneLen;
    // Upper inner vertical bar (356 - Ø10 @ 220): strictly parallel 38mm cover, compact 32mm hooks at Top Ring Beam & zTaper!
    VC.poly([
      [s.xB1Out - 0.098, s.zTopBeamExt - 0.088],
      [s.xB1Out - 0.075, s.zTopBeamExt - 0.065],
      [s.R + 0.038, s.zTopBeamExt - 0.065],
      [s.R + 0.038, s.zTaper],
      [s.R + 0.072, s.zTaper + 0.022]
    ], 'REBAR');
    // Lower heavier inner vertical bar (712 - Ø12 @ 110): parallel lap above zTaper, strictly parallel to tapered wall & inner cone face, compact 36mm end bend!
    const pIvEnd = [s.xConeInTop + coneTx * 0.72 + s.coneNx * cInOff, s.zConeInTop + coneTz * 0.72 + s.coneNz * cInOff];
    VC.poly([
      [s.R + 0.054, s.zTaper + 0.28],
      [s.R + 0.054, s.zTaper],
      [s.xInnerWallBot + 0.038, s.B2_top],
      [s.xConeInTop + s.coneNx * cInOff, s.zConeInTop + s.coneNz * cInOff],
      pIvEnd,
      [pIvEnd[0] + s.coneNx * 0.038, pIvEnd[1] + s.coneNz * 0.038]
    ], 'REBAR');

    // Dense Hoop Rebar Dots on BOTH inner & outer faces across all 5 Wall Bands + Left Vertical Band Dimensions!
    const xBandDimL = VC.p(s.xBalcOut + 0.35, 0)[0];
    const xTotWallDimL = xBandDimL - 10;
    const wallTotH = s.B1_top - s.B2_top;
    m.wallBands.forEach((b) => {
      const zTopB = s.B1_top - b.zFromMm / 1000;
      const zBotB = Math.max(s.B2_top, s.B1_top - b.zToMm / 1000);
      const y1 = VC.p(0, zBotB)[1], y2 = VC.p(0, zTopB)[1];
      sh.dimV(y1, y2, xBandDimL, `${b.zToMm - b.zFromMm}`, VC.p(s.xOuterWall, 0)[0], 1.35);
      sh.text(`${b.hoopNos}-Ø${b.hoopDiaMm} HOOPS`, [xBandDimL - 4.2, (y1 + y2) / 2], 1.35, 'BC', 'TEXT', 90);
      // Draw true proportional dense round hoop dots tucked neatly INSIDE vertical bars!
      const dotsPerFace = Math.max(3, Math.min(11, Math.round(b.hoopNos / 2)));
      for (let k = 0; k < dotsPerFace; k++) {
        const zDot = zTopB - ((zTopB - zBotB) * (k + 0.5)) / dotsPerFace;
        const xInDot = zDot >= s.zTaper
          ? s.R
          : s.R - ((s.R - s.xInnerWallBot) * (s.zTaper - zDot)) / Math.max(0.1, s.zTaper - s.B2_top);
        VC.dot([s.xOuterWall - 0.068, zDot], 0.25);
        VC.dot([xInDot + 0.068, zDot], 0.25);
      }
    });
    sh.dimV(VC.p(0, s.B2_top)[1], VC.p(0, s.B1_top)[1], xTotWallDimL, `${Math.round(wallTotH * 1000)}`, xBandDimL, 1.4);
    // Inside-tank wall height breakdown (constant upper zConstM + lower tapered zone = Hcyl)
    const xInDim = VC.p(s.xInnerWallBot - 1.15, 0)[0];
    sh.dimV(VC.p(0, s.zTaper)[1], VC.p(0, s.wallTop)[1], xInDim, `${Math.round((s.wallTop - s.zTaper) * 1000)}`, VC.p(s.R, 0)[0], 1.35);
    sh.dimV(VC.p(0, s.B2_top)[1], VC.p(0, s.zTaper)[1], xInDim, `${Math.round((s.zTaper - s.B2_top) * 1000)}`, VC.p(s.xInnerWallBot, 0)[0], 1.35);
    sh.dimV(VC.p(0, s.B2_top)[1], VC.p(0, s.wallTop)[1], xInDim + 7.5, `${Math.round((s.wallTop - s.B2_top) * 1000)}`, xInDim, 1.4);
    // Wall thickness dims (200 top & 200 at taper bend — label cleanly OUTSIDE wall to the left!)
    const drawWallThickDim = (zPos) => {
      const xL = VC.p(s.xOuterWall, 0)[0], xR = VC.p(s.R, 0)[0], yP = VC.p(0, zPos)[1];
      sh.line([xL - 8.8, yP], [xR + 1.2, yP], 'DIM');
      [xL, xR].forEach((x) => sh.line([x - 0.65, yP - 0.65], [x + 0.65, yP + 0.65], 'DIM'));
      sh.text(`${g.tWallTop}`, [xL - 3.0, yP + 1.0], 1.3, 'BR', 'DIM');
    };
    drawWallThickDim(s.wallTop - 0.40);
    drawWallThickDim(s.zTaper);
    sh.leader(VC.p(s.xOuterWall - 0.04, s.B2_top + wallTotH * 0.52), [xBandDimL - 1.5, VC.p(0, s.B2_top + wallTotH * 0.52)[1]], `${m.wallVertOuter.nos}-Ø${m.wallVertOuter.dia}@${m.wallVertOuter.spacingMm}`, 1.35, false, 0.25);
    sh.leader(VC.p(s.R + 0.038, s.zTaper + 0.55), [VC.p(s.R - 0.55, 0)[0], VC.p(0, s.zTaper + 0.55)[1]], `${m.wallVertInnerTop.nos}-Ø${m.wallVertInnerTop.dia}@${m.wallVertInnerTop.spacingMm}`, 1.35, true, 0.25);
    sh.leader(VC.p(s.xInnerWallBot + 0.06, s.zTaper - 0.35), [VC.p(s.R - 0.55, 0)[0], VC.p(0, s.zTaper - 0.35)[1]], `${m.wallVertInnerBot.nos}-Ø${m.wallVertInnerBot.dia}@${m.wallVertInnerBot.spacingMm}`, 1.35, true, 0.25);

    // ---- 1D. BALCONY (1000 x 390) + WALL-BALCONY-CONE OPENING-CORNER ANCHORAGE (COMPACT 35-40mm OBTUSE BENDS!) ----
    // Balcony Top bar: compact outward-down 35mm end bend -> strictly parallel along top -> parallel inside inner cone face + compact 38mm bend!
    const pBalTopEnd = [s.xConeInTop + coneTx * 0.52 + s.coneNx * (cInOff + 0.022), s.zConeInTop + coneTz * 0.52 + s.coneNz * (cInOff + 0.022)];
    VC.poly([
      [s.xBalcOut - 0.022, s.B2_top - 0.078],
      [s.xBalcOut - 0.045, s.B2_top - 0.045],
      [s.xInnerWallBot + 0.055, s.B2_top - 0.045],
      pBalTopEnd,
      [pBalTopEnd[0] + s.coneNx * 0.038, pBalTopEnd[1] + s.coneNz * 0.038]
    ], 'REBAR');
    // Balcony Bottom bar: compact outward-up 35mm end bend -> parallel along bottom -> bends strictly parallel inside outer cone face + compact 38mm bend!
    const cBalBotOff = cOutOff - 0.026;
    const pCoRef = [s.xConeInTop + s.coneNx * cBalBotOff, s.zConeInTop + s.coneNz * cBalBotOff];
    const tBalBotJoin = (pCoRef[1] - (s.coneTop + 0.045)) / (-coneTz);
    const pBalBotJoin = [pCoRef[0] + coneTx * tBalBotJoin, s.coneTop + 0.045];
    const pBalBotEnd = [pBalBotJoin[0] + coneTx * 0.48, pBalBotJoin[1] + coneTz * 0.48];
    VC.poly([
      [s.xBalcOut - 0.022, s.coneTop + 0.078],
      [s.xBalcOut - 0.045, s.coneTop + 0.045],
      pBalBotJoin,
      pBalBotEnd,
      [pBalBotEnd[0] - s.coneNx * 0.038, pBalBotEnd[1] - s.coneNz * 0.038]
    ], 'REBAR');
    // Balcony B2 Round Hoop Dots on BOTH top & bottom faces + clean bracket callout below!
    const nBalDots = Math.max(5, Math.min(11, Math.round(m.balcony.bars.nos / 2)));
    for (let i = 0; i < nBalDots; i++) {
      const xb = s.xBalcOut - 0.09 - ((s.balW + s.twBot - 0.18) * i) / Math.max(1, nBalDots - 1);
      VC.dot([xb, s.B2_top - 0.075], 0.25);
      VC.dot([xb, s.coneTop + 0.075], 0.25);
    }
    sh.dimV(VC.p(0, s.coneTop)[1], VC.p(0, s.B2_top)[1], VC.p(s.xBalcOut + 0.25, 0)[0], `${g.balcThickMm}`, VC.p(s.xBalcOut, 0)[0], 1.35);
    const yBalDim = VC.p(0, s.B2_top + 0.22)[1];
    sh.dimH(VC.p(s.xBalcOut, 0)[0], VC.p(s.xOuterWall, 0)[0], yBalDim, `${Math.round(s.balW * 1000)}`, null, 1.3);
    sh.dimH(VC.p(s.xOuterWall, 0)[0], VC.p(s.xInnerWallBot, 0)[0], yBalDim, `${g.tWallBot}`, null, 1.3);
    sh.dimH(VC.p(s.xInnerWallBot, 0)[0], VC.p(s.xConeInBot, 0)[0], yBalDim, `${Math.round(s.coneDx * 1000)}`, null, 1.3);
    sh.dimH(VC.p(s.xBalcOut, 0)[0], VC.p(s.xInnerWallBot, 0)[0], VC.p(0, s.coneTop - 0.35)[1], `${m.balcony.bars.nos}-Ø${m.balcony.bars.dia} HOOPS`, VC.p(s.xBalcOut, s.coneTop)[1], 1.35, true);

    // ---- 1E. CONICAL WALL (100% STRAIGHT ZERO-KINK PARALLEL BARS + COMPACT 35-45mm HOOKS + DENSE ROUND DOTS) ----
    // Exact analytical straight line intersections for INNER cone bar (cInOff) & OUTER cone bar (cOutOff)!
    const pCiRef = [s.xConeInTop + s.coneNx * cInOff, s.zConeInTop + s.coneNz * cInOff];
    const zCiWallMeet = pCiRef[1] + (s.xOuterWall - 0.058 - pCiRef[0]) * (s.coneDz / s.coneDx);
    const zCiWallTop = Math.min(zCiWallMeet + 0.28, s.B2_top + 0.50); // stays strictly INSIDE wall stub in VJ too!
    const zCiRingMeet = pCiRef[1] - (pCiRef[0] - (s.xi3 + 0.055)) * (s.coneDz / s.coneDx);
    const coneInnerBarPts = [
      [s.xOuterWall - 0.095, zCiWallTop + 0.020],
      [s.xOuterWall - 0.058, zCiWallTop],
      [s.xOuterWall - 0.058, zCiWallMeet],
      [s.xi3 + 0.055, zCiRingMeet],
      [s.xi3 + 0.055, s.B3_bot + 0.065],
      [s.xi3 + 0.100, s.B3_bot + 0.085]
    ];
    VC.poly(coneInnerBarPts, 'REBAR');

    const pCoBarRef = [s.xConeInTop + s.coneNx * cOutOff, s.zConeInTop + s.coneNz * cOutOff];
    const tCoTop = (s.B2_top - 0.068 - pCoBarRef[1]) / (-coneTz);
    const xCoBalcMeet = pCoBarRef[0] - coneTx * tCoTop;
    const zCoBotEnd = s.B3_bot + 0.18;
    const tCoBot = (pCoBarRef[1] - zCoBotEnd) / (-coneTz);
    const xCoBotEnd = pCoBarRef[0] + coneTx * tCoBot;
    const coneOuterBarPts = [
      [xCoBalcMeet + 0.28, s.B2_top - 0.100],
      [xCoBalcMeet + 0.24, s.B2_top - 0.068],
      [xCoBalcMeet, s.B2_top - 0.068],
      [xCoBotEnd, zCoBotEnd],
      [xCoBotEnd - 0.040, zCoBotEnd + 0.040]
    ];
    VC.poly(coneOuterBarPts, 'REBAR');

    // Dense Round Conical Wall Hoop Dots on BOTH faces (actual n/2 up to 25 per face!)
    const nConeFace = Math.max(8, Math.min(25, Math.round(m.cone.hoops.nos / 2)));
    for (let k = 1; k <= nConeFace; k++) {
      const fr = k / (nConeFace + 1);
      const bx = s.xConeInBot + (s.xConeInTop - s.xConeInBot) * fr;
      const bz = s.zConeInBot + (s.zConeInTop - s.zConeInBot) * fr;
      VC.dot([bx + s.coneNx * 0.075, bz + s.coneNz * 0.075], 0.25);
      VC.dot([bx + s.coneNx * (s.tCone - 0.075), bz + s.coneNz * (s.tCone - 0.075)], 0.25);
    }
    // Rotated parallel callout cleanly OUTSIDE/ABOVE cone (+7.5mm normal!) + vertical cone rise dim + clean 140mm valley seat!
    const pC1 = VC.p(s.xConeInTop, s.zConeInTop);
    const pC2 = VC.p(s.xConeInBot, s.zConeInBot);
    sh.dimAligned(pC1, pC2, 7.5, `${m.cone.hoops.nos}-Ø${m.cone.hoops.dia} HOOPS (${Math.round(m.cone.hoops.nos / 2)} ON EACH FACE)`, 1.4, false);
    sh.dimV(VC.p(0, s.zValley)[1], VC.p(0, s.B2_top)[1], VC.p(s.xConeInBot - 0.15, 0)[0] + 6, `${Math.round(s.coneDz * 1000)}`, VC.p(s.xConeInBot, 0)[0], 1.4);
    sh.dimH(VC.p(s.r0 + 0.07, 0)[0], VC.p(s.r0 - 0.07, 0)[0], VC.p(0, s.zValley)[1] + 2.6, '140', null, 1.15);
    // Crisp Cone Meridional Callouts at Top & Bottom of Cone (matching reference!)
    sh.leader(VC.p(s.xConeInTop - s.coneDx * 0.12 + s.coneNx * cInOff, s.zConeInTop - s.coneDz * 0.12 + s.coneNz * cInOff), [VC.p(s.xInnerWallBot - 0.75, 0)[0], VC.p(0, s.B2_top - 0.15)[1]], `${m.cone.meridInner.nos}-Ø${m.cone.meridInner.dia}@${m.cone.meridInner.spacingMm}`, 1.3, true, 0.22);
    sh.leader(VC.p(s.xConeInBot + s.coneDx * 0.18 + s.coneNx * cOutOff, s.zConeInBot + s.coneDz * 0.18 + s.coneNz * cOutOff), [VC.p(s.xo3 + 0.55, 0)[0], VC.p(0, s.B3_bot + 0.55)[1]], `${m.cone.meridOuter.nos}-Ø${m.cone.meridOuter.dia}@${m.cone.meridOuter.spacingMm}`, 1.3, false, 0.22);

    // ---- 1F. BOTTOM DOME (350->200 HAUNCH IN 1400mm + ZERO-KINK RING BEAM HOOKS + DENSE ROUND DOTS) ----
    // Bottom Dome Soffit Radial Bar: strictly parallel to soffit -> straight tangent into ring beam center + crisp 90° bend!
    const bdBotPts = [];
    for (let i = 0; i <= 28; i++) {
      const a = (s.th2 * i) / 28;
      const ex = (s.t2e - s.t2) * Math.max(0, 1 - (s.Rb2 * (s.th2 - a)) / Math.max(0.2, s.edgeBot));
      const rr = s.Rb2 - s.t2 - ex + 0.042;
      const x = rr * Math.sin(a);
      if (x <= s.xi3 + 0.02) bdBotPts.push([x, s.zc2 + rr * Math.cos(a)]);
    }
    const pBdBLast = bdBotPts[bdBotPts.length - 1];
    const pBdBPrev = bdBotPts[Math.max(0, bdBotPts.length - 3)];
    const bdSlB = (pBdBLast[1] - pBdBPrev[1]) / Math.max(0.01, pBdBLast[0] - pBdBPrev[0]); // negative slope going +x
    const xBdBEnd = s.r0 + 0.05;
    const zBdBEnd = Math.max(s.B3_bot + 0.22, pBdBLast[1] + (xBdBEnd - pBdBLast[0]) * bdSlB);
    bdBotPts.push([xBdBEnd, zBdBEnd], [xBdBEnd + 0.040, zBdBEnd + 0.040]);
    VC.poly(bdBotPts, 'REBAR');

    // Bottom Dome Top-Face Continuity Bar in 1400mm haunch -> straight across ring beam to outer face -> compact 45mm corner bend!
    const thEdgeBot = Math.max(0.08, s.th2 - s.edgeBot / s.Rb2);
    const pBdT0 = [(s.Rb2 - 0.042) * Math.sin(s.th2), s.zc2 + (s.Rb2 - 0.042) * Math.cos(s.th2)];
    const pBdT1 = [(s.Rb2 - 0.042) * Math.sin(s.th2 - 0.02), s.zc2 + (s.Rb2 - 0.042) * Math.cos(s.th2 - 0.02)];
    const bdSlT = (pBdT0[1] - pBdT1[1]) / Math.max(0.01, pBdT0[0] - pBdT1[0]);
    const zBdTRing = Math.max(s.B3_bot + 0.35, pBdT0[1] + ((s.xo3 - 0.055) - pBdT0[0]) * bdSlT);
    const bdTopPts = [[s.xo3 - 0.100, s.B3_bot + 0.085], [s.xo3 - 0.055, s.B3_bot + 0.065], [s.xo3 - 0.055, zBdTRing]];
    for (let i = 0; i <= 12; i++) {
      const a = s.th2 - ((s.th2 - thEdgeBot) * i) / 12;
      bdTopPts.push([(s.Rb2 - 0.042) * Math.sin(a), s.zc2 + (s.Rb2 - 0.042) * Math.cos(a)]);
    }
    const pBdTip = bdTopPts[bdTopPts.length - 1];
    // Compact 32mm perpendicular downward end bend AFTER the last hoop dot!
    bdTopPts.push([pBdTip[0] - Math.sin(thEdgeBot) * 0.032, pBdTip[1] - Math.cos(thEdgeBot) * 0.032]);
    VC.poly(bdTopPts, 'REBAR');

    // Dense Round Hoop Dots along Bottom Dome soffit (~260mm spacing) + Edge Top-Face Hoops strictly BEFORE end bend!
    const nBdBotH = Math.max(14, Math.min(36, Math.round((s.Rb2 * s.th2) / 0.28)));
    const bdSoffDots = [];
    for (let i = 1; i < nBdBotH; i++) {
      const a = (s.th2 * i) / nBdBotH;
      const ex = (s.t2e - s.t2) * Math.max(0, 1 - (s.Rb2 * (s.th2 - a)) / Math.max(0.2, s.edgeBot));
      const rr = s.Rb2 - s.t2 - ex + 0.070;
      const x = rr * Math.sin(a);
      if (x <= s.xi3 - 0.02) {
        const pt = [x, s.zc2 + rr * Math.cos(a)];
        bdSoffDots.push(pt);
        VC.dot(pt, 0.25);
      }
    }
    const nBdEdgeH = Math.min(12, Math.max(5, m.bottomDome.edgeHoopNos));
    const bdEdgeDots = [];
    for (let i = 1; i <= nBdEdgeH; i++) {
      const a = s.th2 - ((s.th2 - thEdgeBot) * (i * 0.88)) / (nBdEdgeH + 0.5);
      const pt = [(s.Rb2 - 0.072) * Math.sin(a), s.zc2 + (s.Rb2 - 0.072) * Math.cos(a)];
      bdEdgeDots.push(pt);
      VC.dot(pt, 0.26);
    }
    // Bottom Dome callouts, 1400 haunch dim, 350 edge thickness, 200 mid thickness & R_botDome
    const pB1 = VC.p(s.Rb2 * Math.sin(s.th2), s.zc2 + s.Rb2 * Math.cos(s.th2));
    const pB2 = VC.p(s.Rb2 * Math.sin(thEdgeBot), s.zc2 + s.Rb2 * Math.cos(thEdgeBot));
    sh.dimAligned(pB1, pB2, 5.2, `${g.botDomeEdgeBandMm}`, 1.38);
    // 350mm haunch thickness dim right at ring beam springing face!
    sh.dimAligned(
      VC.p(s.xi3, s.zBotDomeSoffAtB3),
      VC.p(s.r0 - 0.07, s.zValley),
      -3.8, `${g.tBotDomeEdge}`, 1.25, true
    );
    if (bdEdgeDots.length >= 2) {
      const be1 = VC.p(bdEdgeDots[Math.floor(nBdEdgeH * 0.5)][0], bdEdgeDots[Math.floor(nBdEdgeH * 0.5)][1]);
      const be2 = VC.p(bdEdgeDots[Math.min(nBdEdgeH - 1, Math.floor(nBdEdgeH * 0.5) + 1)][0], bdEdgeDots[Math.min(nBdEdgeH - 1, Math.floor(nBdEdgeH * 0.5) + 1)][1]);
      // Place cleanly below dashed LWL line so ZERO line passes through text!
      const yAtTop = Math.min(be1[1] - 10, VC.p(0, s.LWL)[1] - 4.2);
      sh.forkLeader([be1, be2], [be2[0] + 6, yAtTop], [
        `${m.bottomDome.edgeHoopNos} - Ø12 HOOPS (AT TOP)`,
        `${m.bottomDome.edgeRad.nos}-Ø${m.bottomDome.edgeRad.dia} RAD @ ${m.bottomDome.edgeRad.spacingMm} C/C`
      ], 1.35, true, false);
    }
    if (bdSoffDots.length >= 6) {
      const bsIdx = Math.floor(bdSoffDots.length * 0.42);
      const bs1 = VC.p(bdSoffDots[bsIdx][0], bdSoffDots[bsIdx][1]);
      const bs2 = VC.p(bdSoffDots[bsIdx + 1][0], bdSoffDots[bsIdx + 1][1]);
      sh.forkLeader([bs1, bs2], [bs1[0] - 8, bs1[1] + 9], ['Ø10 RADIALLY @ 200 C/C', 'Ø10 HOOPS @ 200 C/C'], 1.38, false, false);
    }
    const aBdN = s.th2 * 0.55;
    sh.dimAligned(
      VC.p((s.Rb2 - s.t2) * Math.sin(aBdN), s.zc2 + (s.Rb2 - s.t2) * Math.cos(aBdN)),
      VC.p(s.Rb2 * Math.sin(aBdN), s.zc2 + s.Rb2 * Math.cos(aBdN)),
      5.0, `${g.tBotDome}`, 1.3
    );
    sh.text(`R = ${Math.round(s.Rb2 * 1000)}`, [VC.p(s.r0 * 0.35, s.LWL + g.hBotDome * 0.48)[0], VC.p(0, s.LWL + g.hBotDome * 0.48)[1]], 1.4, 'MC', 'DIM');

    // Bottom horizontal radii: 600 | R_in (9700) | R_staging (10000) & Bottom Dome Rise
    sh.dimH(VC.p(s.xo3, 0)[0], VC.p(s.xi3, 0)[0], baseY - 6.5, `${g.botRingW}`, baseY, 1.4, true);
    sh.dimH(VC.p(s.xi3, 0)[0], clX, baseY - 6.5, `R = ${Math.round(s.xi3 * 1000)}`, baseY, 1.4, true);
    sh.dimH(VC.p(s.r0, 0)[0], clX, baseY - 14.5, `R = ${Math.round(s.r0 * 1000)}`, baseY - 10.5, 1.45, true);
    sh.dimV(VC.p(0, s.B3_bot)[1], VC.p(0, s.LWL)[1], clX + 6.5, `${g.botRingD}`, clX, 1.4);
    sh.dimV(VC.p(0, s.LWL)[1], VC.p(0, s.LWL + g.hBotDome)[1], clX + 6.5, `${Math.round(g.hBotDome * 1000)}`, clX, 1.45);
    sh.heading('SECTION OF TANK', [438, 128], 2.5, `SCALE 1:${scC}`);

    // ---------------------------------------------------------------------
    // 2. ENLARGED DETAIL OF TOP RING BEAM (Top-Left: X=24..108, Y=476..576)
    // ---------------------------------------------------------------------
    const VT = new CadView(sh, 54, 526, 12, 0, 0);
    const tbStep = Math.max(0.05, s.b1 - s.twTop);
    VT.poly([
      [-tbStep, 0.05], [0.02, 0.05], [0.42, 0.29], [0.47, 0.21],
      [s.twTop, -0.05], [s.twTop, -0.45], [0, -0.45], [0, -s.d1b + 0.05], [-tbStep, -s.d1b + 0.05]
    ], 'OUTLINE', true, GREY);
    // Zig-zag break lines at bottom of wall & right edge of dome
    VT.breakLine([0, -0.45], [s.twTop, -0.45], 'THIN', 1.2);
    VT.breakLine([0.42, 0.29], [0.47, 0.21], 'THIN', 1.1);
    // Closed stirrup with IS 13920 135-degree seismic hooks + 4 corner hoop dots
    VT.stirrup135(-tbStep + 0.03, -s.d1b + 0.08, s.twTop - 0.03, 0.02, 'REBAR');
    const trDots = [
      [-tbStep + 0.05, 0.00], [s.twTop - 0.05, 0.00],
      [-tbStep + 0.05, -s.d1b + 0.10], [s.twTop - 0.05, -s.d1b + 0.10]
    ];
    trDots.forEach((pt) => VT.dot(pt, 0.58));
    // Crisp dimensions: 200 (outer depth), 150 (inner drop), 250 (beam width)
    sh.dimV(VT.p(0, -s.d1b + 0.05)[1], VT.p(0, 0.05)[1], VT.p(-tbStep, 0)[0] - 5.5, `${g.topRingD}`, VT.p(-tbStep, 0)[0], 1.45);
    sh.dimV(VT.p(0, -s.d1b + 0.05)[1], VT.p(0, -0.05)[1], VT.p(s.twTop, 0)[0] + 5.5, `${Math.max(100, g.topRingD - 50)}`, VT.p(s.twTop, 0)[0], 1.45);
    sh.dimH(VT.p(-tbStep, 0)[0], VT.p(s.twTop, 0)[0], VT.p(0, -s.d1b - 0.05)[1], `${g.topRingW}`, VT.p(0, -s.d1b + 0.05)[1], 1.45, true);
    // Separate forked leaders for Hoops & Stirrup
    sh.forkLeader([VT.p(trDots[0][0], trDots[0][1]), VT.p(trDots[1][0], trDots[1][1])], [VT.p(s.twTop, 0)[0] + 6, 558], `${m.topRing.bars.nos} - Ø${m.topRing.bars.dia} HOOPS`, 1.5, true, false);
    sh.leader(VT.p(0.05, 0.02), [VT.p(s.twTop, 0)[0] + 6, 565], 'Ø8 STR. @ 200 C/C (135° HOOKS)', 1.5, true, 0.25);
    sh.heading('TOP RING BEAM', [62, 480], 2.0, 'SCALE 1:12');

    // ---------------------------------------------------------------------
    // 3. ENLARGED DETAILS OF VENTILATOR (Top-Mid-Left: X=142..335, Y=476..576)
    // ---------------------------------------------------------------------
    const VV = new CadView(sh, 214, 502, 22, 0, 0);
    // Curved Top Dome stubs + 200x200 Crown Curbs (both sides)
    VV.poly([[-1.25, -0.05], [-0.95, 0.02], [-0.95, 0.14], [-0.75, 0.14], [-0.75, -0.06], [-1.25, -0.15]], 'OUTLINE', true, GREY);
    VV.poly([[1.25, -0.05], [0.95, 0.02], [0.95, 0.14], [0.75, 0.14], [0.75, -0.06], [1.25, -0.15]], 'OUTLINE', true, GREY);
    VV.breakLine([-1.25, -0.05], [-1.25, -0.15], 'THIN', 1.0);
    VV.breakLine([1.25, -0.05], [1.25, -0.15], 'THIN', 1.0);
    VV.line([-0.75, -0.06], [0.75, -0.06], 'THIN');
    // 600mm tall Double-Line Side Posts + Top ISA 50x50x6 Horizontal Ring
    VV.rect(-0.85, 0.14, -0.79, 0.74, 'OUTLINE');
    VV.rect(0.79, 0.14, 0.85, 0.74, 'OUTLINE');
    VV.line([-0.79, 0.70], [0.79, 0.70], 'THIN'); // ISA 50x50x6 ring
    // Tapered Overhang Roof Slab (100mm center -> 80mm edge) with Grey Fill + Mesh Bar & 12 Dots!
    VV.poly([[-1.02, 0.74], [1.02, 0.74], [1.02, 0.82], [0, 0.84], [-1.02, 0.82]], 'OUTLINE', true, GREY);
    VV.line([-0.98, 0.765], [0.98, 0.765], 'REBAR');
    const vDots = [];
    for (let i = 0; i < 11; i++) {
      const vx = -0.88 + (1.76 * i) / 10;
      vDots.push([vx, 0.785]);
      VV.dot([vx, 0.785], 0.30);
    }
    // Conical Mast Base + 3-Point Trident Lightning Conductor Finial
    VV.poly([[-0.06, 0.84], [0.06, 0.84], [0.015, 1.18], [-0.015, 1.18]], 'OUTLINE', true, GREY);
    VV.line([0, 1.18], [0, 1.34], 'OUTLINE');
    VV.line([0, 1.22], [-0.08, 1.32], 'OUTLINE');
    VV.line([0, 1.22], [0.08, 1.32], 'OUTLINE');
    // Exact Ventilator Dimensions (200 | DIA=1500 | 200, 200 curb, 600 height, 100 & 80 roof)
    const yVdim = VV.p(0, -0.22)[1];
    sh.dimH(VV.p(-0.95, 0)[0], VV.p(-0.75, 0)[0], yVdim, '200', VV.p(-0.95, -0.06)[1], 1.35, true);
    sh.dimH(VV.p(-0.75, 0)[0], VV.p(0.75, 0)[0], yVdim, 'DIA = 1500', VV.p(-0.75, -0.06)[1], 1.4, true);
    sh.dimH(VV.p(0.75, 0)[0], VV.p(0.95, 0)[0], yVdim, '200', VV.p(0.95, -0.06)[1], 1.35, true);
    sh.dimV(VV.p(0, -0.06)[1], VV.p(0, 0.14)[1], VV.p(-1.32, 0)[0], '200', VV.p(-0.95, 0)[0], 1.35);
    sh.dimV(VV.p(0, 0.14)[1], VV.p(0, 0.74)[1], VV.p(-1.32, 0)[0], '600', VV.p(-0.85, 0)[0], 1.35);
    sh.dimV(VV.p(0, 0.74)[1], VV.p(0, 0.84)[1], VV.p(-1.32, 0)[0], '100', VV.p(-1.02, 0)[0], 1.3);
    sh.dimV(VV.p(0, 0.74)[1], VV.p(0, 0.82)[1], VV.p(-1.14, 0)[0], '80', VV.p(-1.02, 0)[0], 1.25);
    // Crisp Ventilator Callouts
    sh.leader(VV.p(0.03, 1.24), [VV.p(1.15, 0)[0], VV.p(0, 1.24)[1]], 'LIGHTNING CONDUCTOR', 1.45, true, 0.25);
    sh.forkLeader([VV.p(vDots[6][0], vDots[6][1]), VV.p(vDots[7][0], vDots[7][1]), VV.p(vDots[8][0], vDots[8][1])], [VV.p(1.15, 0)[0], VV.p(0, 1.05)[1]], 'Ø8 @ 200 MESH C/C', 1.45, true, false);
    sh.leader(VV.p(0.45, 0.70), [VV.p(1.15, 0)[0], VV.p(0, 0.56)[1]], 'ISA 50x50x6 FRAME', 1.4, true, 0.25);
    sh.leader(VV.p(0.85, 0.44), [VV.p(1.15, 0)[0], VV.p(0, 0.40)[1]], 'FLY MESH OVER EXPANDED METAL', 1.4, true, 0.25);
    sh.leader(VV.p(0.85, 0.24), [VV.p(1.15, 0)[0], VV.p(0, 0.22)[1]], ['9 ISA 50x50x6 POSTS', 'OR 125x125 R.C.C. POSTS'], 1.38, true, 0.25);
    sh.heading('DETAILS OF VENTILATOR', [214, 480], 2.0, 'SCALE 1:22');

    // ---------------------------------------------------------------------
    // 4. CLEAN CONCRETE SHUTTERING GEOMETRY DETAIL (Bottom-Left: X=20..216, Y=22..182)
    //    ZERO REBAR — Pure Shuttering Dimensions & Intersecting Shell Centerlines!
    // ---------------------------------------------------------------------
    const gSpanW = s.balW + s.twBot + s.coneDx + s.b3 * 0.5 + 1.35;
    const gSpanH = s.coneDz + s.d3 + 1.15;
    const scG = fitScale(gSpanW, gSpanH, 168, 122);
    const VG = new CadView(sh, 194, 48, scG, s.r0 - s.b3 / 2 - 1.15, s.B3_bot, true);
    // Clean Concrete Outline Polygon of Wall Base + Balcony + Cone + Ring Beam + Bottom Dome Haunch
    const aBdG = Math.max(0.08, s.th2 - s.edgeBot / s.Rb2);
    const pBdTopEnd = [s.Rb2 * Math.sin(aBdG), s.zc2 + s.Rb2 * Math.cos(aBdG)];
    const pBdBotEnd = [(s.Rb2 - s.t2) * Math.sin(aBdG), s.zc2 + (s.Rb2 - s.t2) * Math.cos(aBdG)];
    const zWallStub = s.B2_top + 0.65;
    VG.poly([
      [s.xOuterWall, zWallStub], [s.xOuterWall, s.B2_top], [s.xBalcOut, s.B2_top],
      [s.xBalcOut, s.coneTop], [s.xConeOutAtBalc, s.coneTop],
      [s.xo3, s.zConeOutAtB3], [s.xo3, s.B3_bot], [s.xi3, s.B3_bot],
      [s.xi3, s.zBotDomeSoffAtB3], pBdBotEnd, pBdTopEnd,
      [s.r0 - 0.07, s.zValley], [s.xConeInBot, s.zConeInBot],
      [s.xConeInTop, s.zConeInTop], [s.xInnerWallBot, s.B2_top], [s.xInnerWallBot, zWallStub]
    ], 'OUTLINE', true, GREY);
    VG.breakLine([s.xOuterWall, zWallStub], [s.xInnerWallBot, zWallStub], 'THIN', 1.1);
    VG.breakLine(pBdBotEnd, pBdTopEnd, 'THIN', 1.1);
    // Intersecting Shell Centerlines (Balcony, Wall, Cone, Bottom Dome)
    VG.line([s.xBalcOut, s.B2_top - s.balT / 2], [s.xInnerWallBot + s.twBot * 0.5, s.B2_top - s.balT / 2], 'CENTER');
    VG.line([s.xOuterWall - s.twBot / 2, zWallStub], [s.xOuterWall - s.twBot / 2, s.B2_top - s.balT / 2], 'CENTER');
    VG.line([s.xOuterWall - s.twBot / 2, s.B2_top - s.balT / 2], [s.r0, s.LWL - s.d3 * 0.35], 'CENTER');
    VG.line([s.r0, s.LWL - s.d3 * 0.35], [(pBdTopEnd[0] + pBdBotEnd[0]) / 2, (pBdTopEnd[1] + pBdBotEnd[1]) / 2], 'CENTER');
    // Shuttering Dimensions
    const yGdTop = VG.p(0, s.B2_top + 0.16)[1];
    sh.dimH(VG.p(s.xBalcOut, 0)[0], VG.p(s.xOuterWall, 0)[0], yGdTop, `${Math.round(s.balW * 1000)}`, VG.p(s.xBalcOut, s.B2_top)[1], 1.3);
    sh.dimH(VG.p(s.xOuterWall, 0)[0], VG.p(s.xInnerWallBot, 0)[0], yGdTop, `${g.tWallBot}`, VG.p(s.xInnerWallBot, s.B2_top)[1], 1.3);
    sh.dimH(VG.p(s.xInnerWallBot, 0)[0], VG.p(s.xConeInBot, 0)[0], yGdTop, `${Math.round(s.coneDx * 1000)}`, VG.p(s.xConeInBot, s.LWL)[1], 1.3);
    sh.dimV(VG.p(0, s.coneTop)[1], VG.p(0, s.B2_top)[1], VG.p(s.xBalcOut + 0.25, 0)[0], `${g.balcThickMm}`, VG.p(s.xBalcOut, 0)[0], 1.3);
    sh.dimH(VG.p(s.xBalcOut, 0)[0], VG.p(s.xConeOutAtBalc, 0)[0], VG.p(0, s.coneTop - 0.22)[1], `${Math.round((s.xBalcOut - s.xConeOutAtBalc) * 1000)}`, VG.p(s.xBalcOut, s.coneTop)[1], 1.25, true);
    sh.dimAligned(VG.p(s.xConeOutAtBalc, s.coneTop), VG.p(s.xo3, s.zConeOutAtB3), 6.0, `${Math.round(s.coneLen * 1000)}`, 1.3, false);
    sh.dimV(VG.p(0, s.LWL)[1], VG.p(0, s.B2_top)[1], VG.p(s.xConeInBot, 0)[0] + 5.5, `${Math.round(s.coneDz * 1000)}`, VG.p(s.xConeInBot, 0)[0], 1.3);
    sh.dimH(VG.p(s.xo3, 0)[0], VG.p(s.xi3, 0)[0], VG.p(0, s.B3_bot)[1] - 5.2, `${g.botRingW}`, VG.p(s.xo3, s.B3_bot)[1], 1.35, true);
    const dropL = Math.round((s.zConeOutAtB3 - s.B3_bot) * 1000);
    const dropR = Math.round((s.zBotDomeSoffAtB3 - s.B3_bot) * 1000);
    sh.dimV(VG.p(0, s.B3_bot)[1], VG.p(0, s.zConeOutAtB3)[1], VG.p(s.xo3, 0)[0] - 4.5, `${dropL}`, VG.p(s.xo3, 0)[0], 1.25);
    sh.dimV(VG.p(0, s.B3_bot)[1], VG.p(0, s.zBotDomeSoffAtB3)[1], VG.p(s.xi3, 0)[0] + 4.5, `${dropR}`, VG.p(s.xi3, 0)[0], 1.25);
    sh.dimV(VG.p(0, s.B3_bot)[1], VG.p(0, s.LWL)[1], VG.p(s.xi3, 0)[0] + 10.5, `${g.botRingD}`, VG.p(s.xi3, 0)[0], 1.3);
    sh.dimAligned(VG.p(s.r0 - 0.07, s.LWL), VG.p(pBdTopEnd[0], pBdTopEnd[1]), 4.5, `${g.botDomeEdgeBandMm}`, 1.25);
    sh.dimAligned(VG.p(pBdBotEnd[0], pBdBotEnd[1]), VG.p(pBdTopEnd[0], pBdTopEnd[1]), -3.2, `${g.tBotDome}`, 1.2, true);
    // 46-degree Cone Angle Arc
    const pAngV = VG.p(s.xo3, s.zConeOutAtB3);
    sh.dimArc(pAngV[0], pAngV[1], 10.0, 134, 180, `${g.coneAngleDeg}°`, 1.45);
    sh.heading('CONCRETE GEOMETRY DETAIL', [108, 22], 1.9, `SCALE 1:${scG} (NO REBAR)`);

    // ---------------------------------------------------------------------
    // 5. MANHOLE DETAIL (Bottom-Mid: X=230..368, Y=24..102)
    // ---------------------------------------------------------------------
    const VM = new CadView(sh, 292, 62, 16, 0, 0);
    const mAng = 0.28, mC = Math.cos(mAng), mS = Math.sin(mAng);
    const mPt = (u, v) => [u * mC - v * mS, u * mS + v * mC]; // rotated along dome slope
    // Left & Right Top Dome sloping concrete slabs + 200mm collar curb
    VM.poly([mPt(-0.85, -0.05), mPt(-0.30, -0.05), mPt(-0.30, 0.11), mPt(-0.44, 0.11), mPt(-0.44, 0.05), mPt(-0.85, 0.05)], 'OUTLINE', true, GREY);
    VM.poly([mPt(0.30, -0.05), mPt(0.85, -0.05), mPt(0.85, 0.05), mPt(0.44, 0.05), mPt(0.44, 0.11), mPt(0.30, 0.11)], 'OUTLINE', true, GREY);
    VM.breakLine(mPt(-0.85, -0.05), mPt(-0.85, 0.05), 'THIN', 0.9);
    VM.breakLine(mPt(0.85, -0.05), mPt(0.85, 0.05), 'THIN', 0.9);
    // Opening frame lines + ISA 50x50x6 corner angles + 6 dia anchor bars (300 long)
    VM.line(mPt(-0.30, -0.05), mPt(0.30, -0.05), 'THIN');
    VM.line(mPt(-0.30, 0.11), mPt(0.30, 0.11), 'THIN');
    VM.poly([mPt(-0.35, 0.11), mPt(-0.30, 0.11), mPt(-0.30, 0.05)], 'OUTLINE');
    VM.poly([mPt(0.35, 0.11), mPt(0.30, 0.11), mPt(0.30, 0.05)], 'OUTLINE');
    VM.poly([mPt(-0.34, 0.09), mPt(-0.56, 0.00), mPt(-0.54, -0.03)], 'REBAR2');
    VM.poly([mPt(0.34, 0.09), mPt(0.56, 0.00), mPt(0.54, -0.03)], 'REBAR2');
    // 4-8# HOOPS (2 dots each side inside collar)
    const mhD1 = mPt(-0.35, 0.07), mhD2 = mPt(-0.35, -0.01), mhD3 = mPt(0.35, 0.07), mhD4 = mPt(0.35, -0.01);
    [mhD1, mhD2, mhD3, mhD4].forEach((pt) => VM.dot(pt, 0.42));
    // Hinged Open 18 Gauge G.I. Sheet Cover (Curved Arc Symbol!)
    const pHinge = VM.p(mPt(0.30, 0.12)[0], mPt(0.30, 0.12)[1]);
    const rCov = 0.62 * VM.k;
    sh.poly(arcPts(pHinge[0] - rCov * 0.85, pHinge[1] - rCov * 0.45, rCov, 0.45, 1.48, 18), 'OUTLINE');
    sh.dimAligned(VM.p(mPt(-0.30, -0.05)[0], mPt(-0.30, -0.05)[1]), VM.p(mPt(0.30, -0.05)[0], mPt(0.30, -0.05)[1]), -4.8, 'DIA = 600', 1.4, true);
    sh.leader(VM.p(mPt(-0.30, 0.11)[0], mPt(-0.30, 0.11)[1]), [260, 82], 'ISA 50x50x6', 1.38, false, 0.25);
    sh.leader(VM.p(mPt(-0.72, 0.02)[0], mPt(-0.72, 0.02)[1]), [252, 68], 'TOP DOME', 1.35, false, 0.25);
    sh.forkLeader([VM.p(mhD1[0], mhD1[1]), VM.p(mhD2[0], mhD2[1])], [268, 44], '4 - Ø8 HOOPS', 1.38, false, false);
    sh.leader([pHinge[0] - 11, pHinge[1] + 10], [312, 92], ['18 GAUGE G.I.', 'SHEET COVER'], 1.38, true, 0.25);
    sh.leader(VM.p(mPt(0.48, 0.01)[0], mPt(0.48, 0.01)[1]), [326, 48], ['Ø6 ANCHOR BARS', '300 LONG'], 1.35, true, 0.25);
    sh.heading('MANHOLE', [296, 24], 1.9, 'SCALE 1:16');

    // ---------------------------------------------------------------------
    // 6. STEEL LADDER — TRUE CROSS-SECTION PLAN (SCALE = 1:10, X=390..495, Y=24..96)
    // ---------------------------------------------------------------------
    const VL = new CadView(sh, 444, 62, 10, 0, 0);
    // True L-shaped ISA 50x50x6 Side Angles (600mm outer width) + Ø20 MS Rung Bar
    VL.poly([[-0.30, 0.05], [-0.30, 0], [-0.25, 0], [-0.25, 0.008], [-0.292, 0.008], [-0.292, 0.05]], 'OUTLINE', true, GREY);
    VL.poly([[0.30, 0.05], [0.30, 0], [0.25, 0], [0.25, 0.008], [0.292, 0.008], [0.292, 0.05]], 'OUTLINE', true, GREY);
    VL.rect(-0.292, 0.014, 0.292, 0.034, 'OUTLINE');
    sh.dimH(VL.p(-0.30, 0)[0], VL.p(0.30, 0)[0], VL.p(0, 0)[1] - 9.5, '600', VL.p(-0.30, 0)[1], 1.45, true);
    sh.leader(VL.p(-0.18, 0.034), [428, 78], 'Ø20 M.S. BARS @ 250 C/C', 1.4, true, 0.25);
    sh.leader(VL.p(-0.27, 0.00), [424, 57.6], 'ISA 50x50x6', 1.4, true, 0.25);
    sh.heading('STEEL LADDER', [444, 24], 1.9, 'SCALE 1:10');

    // ---------------------------------------------------------------------
    // 7. PART PLAN OF TOP DOME REINFORCEMENT (Right-Top: X=540..822, Y=492..576)
    //    OPEN Crown Ventilator Opening (R=750 + 200 Curb) on Right C/L!
    // ---------------------------------------------------------------------
    const drawTopDomePartPlan = () => {
      const cx = 818, cy = 538;
      const totR_m = s.R + s.b1;
      const scP = fitScale(totR_m + 0.4, totR_m * 0.32, 276, 68);
      const kP = 1000 / scP;
      const rP = (mVal) => mVal * kP;
      const ha = 0.135; // clean ~15.5 deg wedge sector
      const rOut = rP(s.R + s.b1), rIn = rP(s.R), rEdge = rP(s.R - s.edgeTop);
      const rCurbO = rP(s.rCurbOut), rVentP = rP(s.rVent);
      // Curtailment radii (R/2, R/4, R/8)
      const r1 = rP(s.R * 0.5), r2 = rP(s.R * 0.25), r3 = rP(s.R * 0.125);
      // Centerline at right tip
      sh.line([cx, cy - 16], [cx, cy + 20], 'CENTER');
      sh.text('C/L', [cx, cy + 22], 1.45, 'BC', 'CENTER');
      // Dashed extension lines to center apex
      sh.line([cx, cy], [cx - rVentP * Math.cos(ha), cy + rVentP * Math.sin(ha)], 'HIDDEN');
      sh.line([cx, cy], [cx - rVentP * Math.cos(ha), cy - rVentP * Math.sin(ha)], 'HIDDEN');
      // Grey Top Ring Beam outer strip (250mm) + Open Crown Curb (200mm)
      const ringStrip = [...arcPts(cx, cy, rOut, Math.PI - ha, Math.PI + ha, 12), ...arcPts(cx, cy, rIn, Math.PI + ha, Math.PI - ha, 12)];
      sh.poly(ringStrip, 'OUTLINE', true, GREY);
      const curbStrip = [...arcPts(cx, cy, rCurbO, Math.PI - ha, Math.PI + ha, 6), ...arcPts(cx, cy, rVentP, Math.PI + ha, Math.PI - ha, 6)];
      sh.poly(curbStrip, 'OUTLINE', true, GREY);
      // Sector boundary edges (from ventilator curb to outer ring beam)
      sh.line([cx - rVentP * Math.cos(ha), cy + rVentP * Math.sin(ha)], [cx - rOut * Math.cos(ha), cy + rOut * Math.sin(ha)], 'OUTLINE');
      sh.line([cx - rVentP * Math.cos(ha), cy - rVentP * Math.sin(ha)], [cx - rOut * Math.cos(ha), cy - rOut * Math.sin(ha)], 'OUTLINE');
      // Curtailed radial bars (halving at R/2, R/4, R/8, stopping at ventilator curb rVentP!)
      const nRad = 16;
      for (let i = 0; i <= nRad; i++) {
        const a = Math.PI - ha + (2 * ha * i) / nRad;
        const rStart = i % 8 === 0 ? rVentP : i % 4 === 0 ? r3 : i % 2 === 0 ? r2 : r1;
        sh.line([cx + rStart * Math.cos(a), cy + rStart * Math.sin(a)], [cx + rIn * Math.cos(a), cy + rIn * Math.sin(a)], 'REBAR2');
      }
      // Extra dense top-face edge radials in 1400mm zone
      for (let i = 0; i < nRad; i++) {
        const a = Math.PI - ha + (2 * ha * (i + 0.5)) / nRad;
        sh.line([cx + rEdge * Math.cos(a), cy + rEdge * Math.sin(a)], [cx + rOut * Math.cos(a), cy + rOut * Math.sin(a)], 'REBAR');
      }
      // Concentric hoops (dense in 1400mm edge zone + regular across main dome)
      for (let rr = rEdge; rr < rIn; rr += Math.max(2.0, (rIn - rEdge) / Math.max(4, c.topJoint.edgeHoopNos))) {
        sh.poly(arcPts(cx, cy, rr, Math.PI - ha, Math.PI + ha, 10), 'REBAR');
      }
      for (let rr = rCurbO + 3.5; rr < rEdge - 1; rr += 5.2) {
        sh.poly(arcPts(cx, cy, rr, Math.PI - ha, Math.PI + ha, 12), 'REBAR2');
      }
      // Exact Curtailment Zone Dimensions cleanly separated (Top edge: 250, 1400, R/2, R/4, R/8, rem; Bottom tip: 200, 750)
      const pTop = (rr) => [cx - rr * Math.cos(ha), cy + rr * Math.sin(ha)];
      const pBot = (rr) => [cx - rr * Math.cos(ha), cy - rr * Math.sin(ha)];
      sh.dimAligned(pTop(rOut), pTop(rIn), -4.8, `${g.topRingW}`, 1.25, true);
      sh.dimAligned(pTop(rIn), pTop(rEdge), -4.8, `${g.topDomeEdgeBandMm}`, 1.3, true);
      sh.dimAligned(pTop(rIn), pTop(r1), -10.5, `${Math.round(s.R * 500)}`, 1.35, true);
      sh.dimAligned(pTop(r1), pTop(r2), -10.5, `${Math.round(s.R * 250)}`, 1.35, true);
      sh.dimAligned(pTop(r2), pTop(r3), -10.5, `${Math.round(s.R * 125)}`, 1.35, true);
      const remMm = Math.max(100, Math.round((s.R * 0.125 - s.rCurbOut) * 1000));
      if (r3 > rCurbO + 3) sh.dimAligned(pTop(r3), pTop(rCurbO), -10.5, `${remMm}`, 1.25, true);
      sh.dimAligned(pBot(rCurbO), pBot(rVentP), 5.2, `${Math.round(s.curbW * 1000)}`, 1.25, false);
      sh.dimAligned(pBot(rVentP), [cx, cy], 5.2, `${Math.round(s.rVent * 1000)}`, 1.25, false);
      // Clean callouts below
      sh.leader([cx - (rIn + rEdge) * 0.5, cy - 8], [cx - rIn + 14, 506], [`${c.topJoint.edgeHoopNos}-Ø10 HOOPS + ${m.wallVertOuter.nos}-Ø${m.wallVertOuter.dia}@${m.wallVertOuter.spacingMm} (AT TOP)`], 1.4, true, 0.22);
      sh.leader([cx - (rEdge + r1) * 0.55, cy - 6], [cx - r1 - 12, 515], [`Ø${m.topDome.bars.dia} HOOPS & RAD @ ${m.topDome.bars.spacingMm} C/C`], 1.4, true, 0.22);
      sh.heading('PART PLAN OF TOP DOME REINFORCEMENT', [680, 493], 1.9, `SCALE 1:${scP}`);
    };
    drawTopDomePartPlan();

    // ---------------------------------------------------------------------
    // 8. PART PLAN OF BOTTOM DOME TOP FACE REINFORCEMENT (X=540..822, Y=398..488)
    //    FULL 360° CIRCULAR CROWN DETAIL + "2 - Ø12 BARS ACROSS THE CROWN"!
    // ---------------------------------------------------------------------
    const drawBottomDomePartPlan = () => {
      const rCrownReal = Math.max(0.8, s.xi3 * 0.125);
      const scP = fitScale(s.xo3 + rCrownReal + 0.5, Math.max(rCrownReal * 2.2, s.xo3 * 0.35), 268, 66);
      const kP = 1000 / scP;
      const rP = (mVal) => mVal * kP;
      const rCrown = Math.max(12, Math.min(24, rP(rCrownReal)));
      const cx = 820 - rCrown - 3, cy = 442;
      const ha = 0.155;
      const rOut = rP(s.xo3), rIn = rP(s.xi3), rEdge = rP(Math.max(rCrownReal + 0.3, s.xi3 - s.edgeBot));
      const r1 = rP(s.xi3 * 0.5), r2 = rP(s.xi3 * 0.25);

      // Full 360-degree Circular Crown Detail on Right!
      sh.circle([cx, cy], rCrown, 'OUTLINE');
      sh.line([cx, cy - rCrown - 3], [cx, cy + rCrown + 3], 'CENTER');
      sh.text('C/L', [cx, cy + rCrown + 4.5], 1.35, 'BC', 'CENTER');
      // Concentric hoops inside circular crown
      for (let f = 0.25; f < 0.96; f += 0.22) sh.circle([cx, cy], rCrown * f, 'REBAR2');
      // Full 360-degree curtailed radial spider bars inside crown
      for (let i = 0; i < 24; i++) {
        const a = (i * 2 * Math.PI) / 24;
        const rInner = i % 2 === 0 ? rCrown * 0.25 : rCrown * 0.52;
        sh.line([cx + rInner * Math.cos(a), cy + rInner * Math.sin(a)], [cx + rCrown * Math.cos(a), cy + rCrown * Math.sin(a)], 'REBAR2');
      }
      // 2 - Ø12 BARS GOING DIRECTLY ACROSS THE CROWN!
      sh.line([cx - rCrown * 0.96, cy], [cx + rCrown * 0.96, cy], 'REBAR');
      sh.line([cx, cy - rCrown * 0.96], [cx, cy + rCrown * 0.96], 'REBAR');
      sh.forkLeader([[cx, cy + rCrown * 0.55], [cx + rCrown * 0.45, cy]], [cx - rCrown - 6, cy + rCrown + 5], ['2 - Ø12 BARS HAVE TO GO', 'ACROSS THE CROWN'], 1.32, false, false);

      // Grey Bottom Ring Beam Strip (600mm) on Left + Sector extending to Crown
      const ringStrip = [...arcPts(cx, cy, rOut, Math.PI - ha, Math.PI + ha, 12), ...arcPts(cx, cy, rIn, Math.PI + ha, Math.PI - ha, 12)];
      sh.poly(ringStrip, 'OUTLINE', true, GREY);
      sh.line([cx - rCrown * Math.cos(ha), cy + rCrown * Math.sin(ha)], [cx - rOut * Math.cos(ha), cy + rOut * Math.sin(ha)], 'OUTLINE');
      sh.line([cx - rCrown * Math.cos(ha), cy - rCrown * Math.sin(ha)], [cx - rOut * Math.cos(ha), cy - rOut * Math.sin(ha)], 'OUTLINE');
      const nRad = 16;
      for (let i = 0; i <= nRad; i++) {
        const a = Math.PI - ha + (2 * ha * i) / nRad;
        const rStart = i % 4 === 0 ? rCrown : i % 2 === 0 ? r2 : r1;
        sh.line([cx + rStart * Math.cos(a), cy + rStart * Math.sin(a)], [cx + rIn * Math.cos(a), cy + rIn * Math.sin(a)], 'REBAR2');
      }
      for (let i = 0; i < nRad; i++) {
        const a = Math.PI - ha + (2 * ha * (i + 0.5)) / nRad;
        sh.line([cx + rEdge * Math.cos(a), cy + rEdge * Math.sin(a)], [cx + rOut * Math.cos(a), cy + rOut * Math.sin(a)], 'REBAR');
      }
      for (let rr = rEdge; rr < rIn; rr += Math.max(1.8, (rIn - rEdge) / Math.max(5, m.bottomDome.edgeHoopNos))) {
        sh.poly(arcPts(cx, cy, rr, Math.PI - ha, Math.PI + ha, 10), 'REBAR');
      }
      for (let rr = rCrown + 3.5; rr < rEdge - 1; rr += 5.0) {
        sh.poly(arcPts(cx, cy, rr, Math.PI - ha, Math.PI + ha, 12), 'REBAR2');
      }
      // Curtailment Dimensions along Top Edge: 600 | 1400 | R/2 | R/4 | R/8 | rCrown
      const pTop = (rr) => [cx - rr * Math.cos(ha), cy + rr * Math.sin(ha)];
      sh.dimAligned(pTop(rOut), pTop(rIn), -4.8, `${g.botRingW}`, 1.2, true);
      sh.dimAligned(pTop(rIn), pTop(rEdge), -4.8, `${g.botDomeEdgeBandMm}`, 1.25, true);
      sh.dimAligned(pTop(rIn), pTop(r1), -10.2, `${Math.round(s.xi3 * 500)}`, 1.25, true);
      sh.dimAligned(pTop(r1), pTop(r2), -10.2, `${Math.round(s.xi3 * 250)}`, 1.25, true);
      sh.dimAligned(pTop(r2), pTop(rCrown), -10.2, `${Math.round((s.xi3 * 0.25 - rCrownReal) * 1000)}`, 1.2, true);
      sh.leader([cx - (rIn + rEdge) * 0.5, cy - 8], [cx - rIn + 10, 412], [`${m.bottomDome.edgeHoopNos}-Ø12 HOOPS + ${m.bottomDome.edgeRad.nos}-Ø${m.bottomDome.edgeRad.dia}@${m.bottomDome.edgeRad.spacingMm} (AT TOP)`], 1.3, true, 0.22);
      sh.leader([cx - (rEdge + r1) * 0.55, cy - 5], [cx - r1 - 12, 420], ['Ø10 HOOPS & RAD @ 200 C/C'], 1.3, true, 0.22);
      sh.heading('PART PLAN OF BOTTOM DOME TOP FACE REINF.', [668, 400], 1.85, `SCALE 1:${scP}`);
    };
    drawBottomDomePartPlan();

    // ---------------------------------------------------------------------
    // 9. PART L-SECTION OF BOTTOM RING BEAM + DYNAMIC SECTION A-A (Y=274..390)
    // ---------------------------------------------------------------------
    const nTopTot = Math.max(4, m.bottomRing.topBars.nos);
    const nTopCont = Math.max(2, Math.ceil(nTopTot * 0.56));
    const nTopExtra = Math.max(2, nTopTot - nTopCont);
    const nBotTot = Math.max(4, m.bottomRing.botBars.nos);
    const extraLenMm = Math.round(Math.max(1500, g.Lb_cc * 1000 * 0.96) / 100) * 100;
    const spBR = g.Lb_cc;
    const clearSpanM = Math.max(0.8, spBR - g.colDiaMm / 1000);
    const scBR = fitScale(spBR + colR * 4.4, s.d3 + 1.6, 170, 72);
    const VBR = new CadView(sh, 550, 326, scBR, -colR * 2.1, 0);

    // Concrete outline + clean dashed junction line (keeps top beam edge solid!) + break lines on BOTH ends & column bottoms
    VBR.rect(-colR * 2.1, 0, spBR + colR * 2.1, s.d3, 'OUTLINE');
    VBR.line([-colR * 2.1, s.d3 * 0.62], [spBR + colR * 2.1, s.d3 * 0.62], 'HIDDEN');
    VBR.rect(-colR, -1.15, colR, 0, 'OUTLINE');
    VBR.rect(spBR - colR, -1.15, spBR + colR, 0, 'OUTLINE');
    VBR.breakLine([-colR * 2.1, 0], [-colR * 2.1, s.d3], 'THIN', 1.0);
    VBR.breakLine([spBR + colR * 2.1, 0], [spBR + colR * 2.1, s.d3], 'THIN', 1.0);
    VBR.breakLine([-colR, -1.15], [colR, -1.15], 'THIN', 1.0);
    VBR.breakLine([spBR - colR, -1.15], [spBR + colR, -1.15], 'THIN', 1.0);

    // Longitudinal top continuous (Layer 1: -55mm), extra support bars (Layer 2: -120mm with 45° end bends!) & bottom continuous hoops (+65mm) — CRISP VISIBLE GAP BETWEEN ALL 3 LAYERS!
    const zTopL1 = s.d3 - 0.055;
    const zTopL2 = s.d3 - 0.120;
    const zColHook = s.d3 - 0.185; // 65mm clear gap below extra support bar!
    VBR.line([-colR * 2.0, zTopL1], [spBR + colR * 2.0, zTopL1], 'REBAR');
    const xExt = Math.min(spBR * 0.42, extraLenMm / 2000);
    VBR.poly([[-colR * 2.04, zTopL2 - 0.045], [-colR * 2.0, zTopL2], [xExt, zTopL2], [xExt + 0.045, zTopL2 - 0.045]], 'REBAR');
    VBR.poly([[spBR - xExt - 0.045, zTopL2 - 0.045], [spBR - xExt, zTopL2], [spBR + colR * 2.0, zTopL2], [spBR + colR * 2.04, zTopL2 - 0.045]], 'REBAR');
    VBR.line([-colR * 2.0, 0.065], [spBR + colR * 2.0, 0.065], 'REBAR');

    // TRUE VARIABLE STIRRUP SPACING (6 + 10 + 6): 5 tight end gaps + 11 midspan gaps + horizontal tick chain!
    const spEndM = Math.min(0.10, clearSpanM / 22);
    const spMidM = Math.max(spEndM, (clearSpanM - 10 * spEndM - 0.10) / 11);
    const stirrX = [];
    for (let k = 0; k <= 5; k++) stirrX.push(colR + 0.05 + k * spEndM);
    for (let k = 1; k <= 10; k++) stirrX.push(colR + 0.05 + 5 * spEndM + k * spMidM);
    for (let k = 0; k <= 5; k++) stirrX.push(spBR - colR - 0.05 - (5 - k) * spEndM);
    stirrX.forEach((sx) => VBR.line([sx, 0.065], [sx, zTopL1], 'REBAR2'));
    // Support stirrups extending outside columns too
    for (let sx = -colR * 1.9; sx < colR; sx += spEndM * 1.2) VBR.line([sx, 0.065], [sx, zTopL1], 'REBAR2');
    for (let sx = spBR - colR + 0.1; sx <= spBR + colR * 1.9; sx += spEndM * 1.2) VBR.line([sx, 0.065], [sx, zTopL1], 'REBAR2');
    // Crisp horizontal stirrup spacing tick-chain line + rotated spacing numbers above!
    const yTickSt = VBR.p(0, s.d3 * 0.30)[1];
    sh.line([VBR.p(stirrX[0], 0)[0], yTickSt], [VBR.p(stirrX[stirrX.length - 1], 0)[0], yTickSt], 'DIM');
    stirrX.forEach((sx) => {
      const px = VBR.p(sx, 0)[0];
      sh.line([px - 0.5, yTickSt - 0.5], [px + 0.5, yTickSt + 0.5], 'DIM');
    });
    sh.text(`${Math.round(spEndM * 1000)}`, [VBR.p(colR + 0.05 + spEndM * 2.5, 0)[0], yTickSt + 3.2], 1.15, 'MC', 'DIM', 90);
    sh.text(`${Math.round(spMidM * 1000)}`, [VBR.p(spBR * 0.5, 0)[0], yTickSt + 3.2], 1.15, 'MC', 'DIM', 90);
    sh.text(`${Math.round(spEndM * 1000)}`, [VBR.p(spBR - colR - 0.05 - spEndM * 2.5, 0)[0], yTickSt + 3.2], 1.15, 'MC', 'DIM', 90);

    // Columns: 4 visible vertical bars per col WITH NON-OVERLAPPING 10D anchorage hooks cleanly BELOW Layer 2 (zColHook)!
    // Outer 2 bars bend OUTWARD (10D) with short 45° tips; inner 2 bars bend slightly INWARD with short 45° tips (exact Ref Image 9!)
    [0, spBR].forEach((cx) => {
      const colB = [
        { fr: -0.82, dir: -0.18, inner: false },
        { fr: -0.28, dir: 0.065, inner: true },
        { fr: 0.28,  dir: -0.065, inner: true },
        { fr: 0.82,  dir: 0.18,  inner: false }
      ];
      colB.forEach(({ fr, dir, inner }) => {
        const bx = cx + fr * (colR - 0.045);
        if (inner) {
          VBR.poly([[bx, -1.10], [bx, zColHook], [bx + dir * 0.45, zColHook], [bx + dir, zColHook - 0.075]], 'REBAR');
        } else {
          VBR.poly([[bx, -1.10], [bx, zColHook], [bx + dir, zColHook], [bx + dir + Math.sign(dir) * 0.035, zColHook - 0.040]], 'REBAR');
        }
      });
      for (let k = 1; k <= 7; k++) VBR.line([cx - colR + 0.04, -k * 0.10], [cx + colR - 0.04, -k * 0.10], 'REBAR2');
      for (let k = 1; k <= 2; k++) VBR.line([cx - colR + 0.04, -0.70 - k * 0.20], [cx + colR - 0.04, -0.70 - k * 0.20], 'REBAR2');
    });
    sh.dimH(VBR.p(-colR - 0.18, 0)[0], VBR.p(-colR + 0.04, 0)[0], VBR.p(0, zColHook - 0.16)[1], '10D', VBR.p(-colR - 0.18, zColHook)[1], 1.15);

    // Exact L-Section Dimensions, Section Cut A-A & Clean Non-Overlapping Callouts!
    sh.sectionCut(VBR.p(spBR + colR * 1.15, 0)[0], VBR.p(0, s.d3 + 0.25)[1], VBR.p(0, -0.22)[1], 'A', -1);
    const yBeamTop = VBR.p(0, s.d3)[1];
    // Start 3000 dim ticks cleanly ABOVE the OVERLAP text so zero line crosses any text!
    sh.dimH(VBR.p(spBR - xExt, 0)[0], VBR.p(spBR + colR * 2.0, 0)[0], yBeamTop + 16.5, `${extraLenMm}`, yBeamTop + 13.5, 1.35);
    sh.dimV(VBR.p(0, 0)[1], yBeamTop, VBR.p(spBR + colR * 2.1, 0)[0] + 4.5, `${g.botRingD}`, VBR.p(spBR + colR * 2.1, 0)[0], 1.35);
    const yColBot = VBR.p(0, -1.15)[1];
    sh.dimH(VBR.p(-colR, 0)[0], VBR.p(colR, 0)[0], yColBot - 5.2, `${g.colDiaMm}`, yColBot, 1.3, true);
    sh.dimH(VBR.p(colR, 0)[0], VBR.p(spBR - colR, 0)[0], yColBot - 5.2, `${Math.round(clearSpanM * 1000)}`, yColBot, 1.35, true);
    sh.dimH(VBR.p(spBR - colR, 0)[0], VBR.p(spBR + colR, 0)[0], yColBot - 5.2, `${g.colDiaMm}`, yColBot, 1.3, true);
    sh.dimH(VBR.p(colR, 0)[0], VBR.p(spBR - colR, 0)[0], VBR.p(0, -0.82)[1], `(6+10+6) - Ø${m.bottomRing.stirrDia} STIRRUPS`, null, 1.3);
    sh.leader(VBR.p(-colR * 1.5, s.d3 - 0.06), [550, yBeamTop + 7.5], `${nTopCont}-Ø${m.bottomRing.topBars.dia} HOOPS + ${nTopExtra}-Ø${m.bottomRing.topBars.dia}, ${extraLenMm} LONG`, 1.28, true, 0.22);
    sh.leader(VBR.p(spBR * 0.45, s.d3 - 0.06), [VBR.p(spBR * 0.46, 0)[0], yBeamTop + 11.2], [`${nTopCont}-Ø${m.bottomRing.topBars.dia} HOOPS`, '(OVERLAP NEAR MIDSPAN ONLY)'], 1.25, true, 0.22);
    sh.leader(VBR.p(spBR * 0.35, 0.065), [VBR.p(spBR * 0.38, 0)[0], VBR.p(0, -0.35)[1]], [`${nBotTot}-Ø${m.bottomRing.botBars.dia} HOOPS`, '(OVERLAP NEAR SUPPORT ONLY)'], 1.25, true, 0.22);
    // Left column bars tick line + clean unclipped label inside X=532..565
    const yColBarL = VBR.p(0, -0.82)[1];
    sh.line([VBR.p(-colR - 0.22, 0)[0], yColBarL], [VBR.p(colR - 0.04, 0)[0], yColBarL], 'DIM');
    [-0.82, -0.28, 0.28, 0.82].forEach((fr) => {
      const px = VBR.p(fr * (colR - 0.045), 0)[0];
      sh.line([px - 0.5, yColBarL - 0.5], [px + 0.5, yColBarL + 0.5], 'DIM');
    });
    sh.text(`${st.column.bars.nos}-Ø${st.column.bars.dia}`, [VBR.p(-colR - 0.26, 0)[0], yColBarL], 1.28, 'MR', 'TEXT');
    // Right column confining zone (7-Ø8 @ 100) + lower zone (Ø8 @ 200) with separate zone arrows
    const xRcTick = VBR.p(spBR + colR + 0.14, 0)[0];
    sh.line([VBR.p(spBR - colR + 0.04, 0)[0], VBR.p(0, -0.40)[1]], [xRcTick + 2, VBR.p(0, -0.40)[1]], 'DIM');
    sh.text('7-Ø8 RINGS @ 100 C/C', [xRcTick + 2.6, VBR.p(0, -0.40)[1]], 1.18, 'ML', 'TEXT');
    sh.line([VBR.p(spBR + colR - 0.04, 0)[0], VBR.p(0, -0.85)[1]], [xRcTick + 2, VBR.p(0, -0.85)[1]], 'DIM');
    sh.text('Ø8 RINGS @ 200 C/C', [xRcTick + 2.6, VBR.p(0, -0.85)[1]], 1.18, 'ML', 'TEXT');
    sh.heading('PART L-SECTION OF BOTTOM RING BEAM', [632, 275], 1.85, `SCALE 1:${scBR}`);

    // ---- 9B. DYNAMIC SECTION A-A (Cone & Dome Stubs + 120 Dim + 135° Stirrup + Symmetric Combed Bars!) ----
    const VAA = new CadView(sh, 764, 304, 22, 0, 0);
    // Concrete outline with sloping Cone stub (left) & Bottom Dome stub (right) + break lines
    VAA.poly([
      [0, 0], [s.b3, 0], [s.b3, s.d3 * 0.56], [s.b3 + 0.36, s.d3 * 0.85], [s.b3 + 0.25, s.d3 * 1.04],
      [s.b3 * 0.62, s.d3], [s.b3 * 0.38, s.d3], [-0.22, s.d3 * 1.12], [-0.38, s.d3 * 0.90], [0, s.d3 * 0.52]
    ], 'OUTLINE', true, GREY);
    VAA.breakLine([-0.22, s.d3 * 1.12], [-0.38, s.d3 * 0.90], 'THIN', 0.9);
    VAA.breakLine([s.b3 + 0.36, s.d3 * 0.85], [s.b3 + 0.25, s.d3 * 1.04], 'THIN', 0.9);
    // 120mm cone chamfer dimension on left stub
    sh.dimAligned(VAA.p(-0.14, s.d3 * 0.65), VAA.p(0, s.d3 * 0.52), -3.2, '120', 1.15, true);
    // Closed stirrup with 135-degree seismic hooks
    VAA.stirrup135(0.055, 0.055, s.b3 - 0.055, s.d3 - 0.055, 'REBAR');
    // EXACT DYNAMIC TOP DOTS (nTopCont + nTopExtra) & SYMMETRICALLY SPACED COMBED LEADERS!
    const topPtsAA = [];
    for (let i = 0; i < nTopTot; i++) {
      const bx = 0.08 + ((s.b3 - 0.16) * i) / Math.max(1, nTopTot - 1);
      const pt = [bx, s.d3 - 0.085];
      topPtsAA.push(pt);
      VAA.dot(pt, 0.44);
    }
    const exIdxSet = new Set();
    for (let k = 0; k < nTopExtra; k++) {
      const idx = Math.min(nTopTot - 2, Math.max(1, Math.round(((k + 1) * (nTopTot - 1)) / (nTopExtra + 1))));
      exIdxSet.add(idx);
    }
    for (let idx = 1; exIdxSet.size < nTopExtra && idx < nTopTot - 1; idx++) exIdxSet.add(idx);
    const yComb1 = VAA.p(0, s.d3)[1] + 9.5;
    const yComb2 = VAA.p(0, s.d3)[1] + 16.0;
    let minExX = 9999;
    topPtsAA.forEach((pt, idx) => {
      const pp = VAA.p(pt[0], pt[1]);
      const isEx = exIdxSet.has(idx);
      if (isEx && pp[0] < minExX) minExX = pp[0];
      sh.line(pp, [pp[0], isEx ? yComb2 : yComb1], 'DIM');
    });
    sh.line([VAA.p(0.08, 0)[0], yComb1], [VAA.p(s.b3 + 0.18, 0)[0], yComb1], 'DIM');
    sh.text(`${nTopCont}-Ø${m.bottomRing.topBars.dia} HOOPS`, [VAA.p(s.b3 + 0.20, 0)[0], yComb1], 1.22, 'ML', 'TEXT');
    sh.line([Math.min(minExX, VAA.p(0.14, 0)[0]), yComb2], [VAA.p(s.b3 + 0.18, 0)[0], yComb2], 'DIM');
    sh.text(`${nTopExtra}-Ø${m.bottomRing.topBars.dia},`, [VAA.p(s.b3 + 0.20, 0)[0], yComb2 + 1.2], 1.22, 'ML', 'TEXT');
    sh.text(`${extraLenMm} LONG`, [VAA.p(s.b3 + 0.20, 0)[0], yComb2 - 1.4], 1.18, 'ML', 'TEXT');

    // EXACT DYNAMIC BOTTOM DOTS (nBotTot) & COMBED VERTICAL LEADERS!
    const yBotComb = VAA.p(0, 0)[1] - 4.8;
    for (let i = 0; i < nBotTot; i++) {
      const bx = 0.08 + ((s.b3 - 0.16) * i) / Math.max(1, nBotTot - 1);
      const pp = VAA.p(bx, 0.085);
      VAA.dot([bx, 0.085], 0.44);
      sh.line(pp, [pp[0], yBotComb], 'DIM');
    }
    sh.line([VAA.p(0.08, 0)[0], yBotComb], [VAA.p(s.b3 + 0.18, 0)[0], yBotComb], 'DIM');
    sh.text(`${nBotTot}-Ø${m.bottomRing.botBars.dia} HOOPS`, [VAA.p(s.b3 + 0.20, 0)[0], yBotComb], 1.22, 'ML', 'TEXT');
    sh.leader(VAA.p(s.b3 - 0.055, s.d3 * 0.48), [VAA.p(s.b3 + 0.20, 0)[0], VAA.p(0, s.d3 * 0.48)[1]], `Ø${m.bottomRing.stirrDia} STR.`, 1.28, true, 0.2);
    sh.dimH(VAA.p(0, 0)[0], VAA.p(s.b3, 0)[0], VAA.p(0, 0)[1] - 10.5, `${g.botRingW}`, VAA.p(0, 0)[1], 1.35, true);
    sh.heading('SECTION A - A', [780, 275], 1.85, 'SCALE 1:22');

    // ---------------------------------------------------------------------
    // 10. DETAILS FOR FIXING INLET/OUTLET PIPE (SECTION + PLAN, X=534..648, Y=82..264)
    // ---------------------------------------------------------------------
    // (10a) Section through Sloping Bottom Dome (Top: Y=192..262) — True Slope-Aligned Parallelogram Stirrups!
    const VPS = new CadView(sh, 586, 224, 18, 0, 0);
    const slP = 0.37, tSlP = 0.22, covP = 0.028;
    const zBotP = (x) => slP * x - 0.06;
    const zTopP = (x) => zBotP(x) + tSlP;
    // Left & Right sloping Bottom Dome slab sections around vertical pipe sleeve
    VPS.poly([[-0.72, zBotP(-0.72)], [-0.18, zBotP(-0.18)], [-0.18, zTopP(-0.18)], [-0.72, zTopP(-0.72)]], 'OUTLINE', true, GREY);
    VPS.poly([[0.18, zBotP(0.18)], [0.72, zBotP(0.72)], [0.72, zTopP(0.72)], [0.18, zTopP(0.18)]], 'OUTLINE', true, GREY);
    VPS.breakLine([-0.72, zBotP(-0.72)], [-0.72, zTopP(-0.72)], 'THIN', 0.9);
    VPS.breakLine([0.72, zBotP(0.72)], [0.72, zTopP(0.72)], 'THIN', 0.9);
    // Vertical pipe passing straight through dome (break lines at top & bottom)
    VPS.line([-0.18, -0.44], [-0.18, 0.56], 'OUTLINE');
    VPS.line([0.18, -0.44], [0.18, 0.56], 'OUTLINE');
    VPS.breakLine([-0.18, 0.56], [0.18, 0.56], 'THIN', 0.9);
    VPS.breakLine([-0.18, -0.44], [0.18, -0.44], 'THIN', 0.9);
    // Slope-Aligned Closed Ø8 Stirrups (135° hooks) & 4-Ø10 Hoops strictly INSIDE sloping dome concrete!
    const drawPipeStirrup = (xa, xb) => {
      const pBL = [xa, zBotP(xa) + covP], pBR = [xb, zBotP(xb) + covP];
      const pTR = [xb, zTopP(xb) - covP], pTL = [xa, zTopP(xa) - covP];
      VPS.poly([pBL, pBR, pTR, pTL], 'REBAR', true);
      // 135-deg seismic hooks starting directly ON the left & top stirrup edges (zero gap at 5000% zoom!)
      VPS.line([pTL[0], pTL[1] - 0.022], [pTL[0] + 0.056, pTL[1] - 0.070], 'REBAR');
      VPS.line([pTL[0] + 0.024, pTL[1] + slP * 0.024], [pTL[0] + 0.074, pTL[1] + slP * 0.024 - 0.048], 'REBAR');
      // 4 corner hoop dots strictly inside parallelogram corners
      const d = 0.020;
      const dots = [
        [xa + d, zBotP(xa + d) + covP + d], [xb - d, zBotP(xb - d) + covP + d],
        [xb - d, zTopP(xb - d) - covP - d], [xa + d, zTopP(xa + d) - covP - d]
      ];
      dots.forEach((pt) => VPS.dot(pt, 0.34));
      return dots;
    };
    drawPipeStirrup(-0.405, -0.210);
    const rPipeDots = drawPipeStirrup(0.210, 0.405);
    sh.dimH(VPS.p(-0.405, 0)[0], VPS.p(-0.18, 0)[0], VPS.p(0, -0.46)[1], '225', VPS.p(-0.405, zBotP(-0.405))[1], 1.25, true);
    sh.dimH(VPS.p(0.18, 0)[0], VPS.p(0.405, 0)[0], VPS.p(0, -0.46)[1], '225', VPS.p(0.405, zBotP(0.405))[1], 1.25, true);
    sh.leader(VPS.p(0.31, zTopP(0.31) - covP), [614, 258], 'Ø8 STIRRUPS', 1.25, true, 0.2);
    sh.leader(VPS.p(0.50, zTopP(0.50)), [614, 251], 'BOTTOM DOME', 1.25, true, 0.2);
    sh.forkLeader([VPS.p(rPipeDots[0][0], rPipeDots[0][1]), VPS.p(rPipeDots[1][0], rPipeDots[1][1])], [614, 212], '4 - Ø10 HOOPS', 1.25, true, false);
    sh.heading('DETAILS FOR FIXING INLET/OUTLET PIPE', [590, 186], 1.65);

    // (10b) Plan of Pipe Collar (Bottom: Y=84..180)
    const pcx = 586, pcy = 136, prIn = 9.5, prPipe = 11.2, prCol = 16.5;
    // Cut-out slab border with zig-zag break ticks on all 4 sides
    const pb = 32;
    sh.breakLine([pcx - pb, pcy - pb], [pcx + pb, pcy - pb], 'THIN', 1.4);
    sh.breakLine([pcx - pb, pcy + pb], [pcx + pb, pcy + pb], 'THIN', 1.4);
    sh.breakLine([pcx - pb, pcy - pb], [pcx - pb, pcy + pb], 'THIN', 1.4);
    sh.breakLine([pcx + pb, pcy - pb], [pcx + pb, pcy + pb], 'THIN', 1.4);
    // Grey Concrete Collar Ring + Double Pipe Wall Circles + 4-10# Concentric Hoops
    sh.poly(arcPts(pcx, pcy, prCol, 0, Math.PI * 2, 32), 'OUTLINE', true, GREY);
    sh.poly(arcPts(pcx, pcy, prPipe, 0, Math.PI * 2, 28), 'OUTLINE', true, '#ffffff');
    sh.circle([pcx, pcy], prIn, 'OUTLINE');
    sh.circle([pcx, pcy], prPipe + 1.8, 'REBAR');
    sh.circle([pcx, pcy], prCol - 1.5, 'REBAR');
    // 12 Radial 8# Stirrup links bridging inner & outer hoops around collar!
    for (let i = 0; i < 12; i++) {
      const a = (i * 2 * Math.PI) / 12;
      sh.line([pcx + (prPipe + 1.5) * Math.cos(a), pcy + (prPipe + 1.5) * Math.sin(a)], [pcx + (prCol - 1.2) * Math.cos(a), pcy + (prCol - 1.2) * Math.sin(a)], 'REBAR2');
    }
    // 16 - Ø10, 1500 LONG (4 pairs of ±45° trimmer bars) + 4-Prong Forked Leader!
    const trimTips = [];
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      const dx = Math.cos(a), dy = Math.sin(a), nx = -dy, ny = dx;
      for (const off of [-2.2, 2.2]) {
        const p1 = [pcx + nx * (prPipe + off) - dx * 25, pcy + ny * (prPipe + off) - dy * 25];
        const p2 = [pcx + nx * (prPipe + off) + dx * 25, pcy + ny * (prPipe + off) + dy * 25];
        sh.line(p1, p2, 'REBAR');
        if (i === 0 || i === 1) trimTips.push(p2[1] > pcy ? p2 : p1);
      }
    }
    sh.forkLeader(trimTips.slice(0, 4), [pcx + 12, pcy + 36], '16 - Ø10, 1500 LONG', 1.32, true, false);
    sh.leader([pcx + (prCol - 2) * 0.72, pcy + (prCol - 2) * 0.72], [pcx + 25, pcy + 20], 'Ø8 STIRRUPS', 1.25, true, 0.2);
    sh.leader([pcx + (prCol - 1.5) * 0.72, pcy - (prCol - 1.5) * 0.72], [pcx + 25, pcy - 20], '4 - Ø10 HOOPS', 1.25, true, 0.2);
    sh.leader([pcx - prPipe * 0.7, pcy - prPipe * 0.7], [pcx - 24, pcy - 22], 'PIPE', 1.25, false, 0.2);
    sh.heading('PLAN (PIPE COLLAR)', [pcx, 96], 1.7, `DI K-9: IN Ø${p.inletMm} | OUT Ø${p.outletMm} | OF Ø${p.overflowMm} | SC Ø${p.scourMm}`);

    // ---------------------------------------------------------------------
    // 11. SEPARATE MERIDIONAL CONTINUITY REBAR BENDING DIAGRAM (X=658..824, Y=114..264)
    //     BOTH JOINTS TOGETHER — NO HOOP DOTS, PURE BAR BENDING & HOOK PATHS!
    // ---------------------------------------------------------------------
    const scJ = fitScale(gSpanW + 0.6, gSpanH + 0.4, 154, 128);
    const VJ = new CadView(sh, 804, 134, scJ, s.r0 - s.b3 / 2 - 1.05, s.B3_bot, true);
    VJ.poly([
      [s.xOuterWall, zWallStub], [s.xOuterWall, s.B2_top], [s.xBalcOut, s.B2_top],
      [s.xBalcOut, s.coneTop], [s.xConeOutAtBalc, s.coneTop],
      [s.xo3, s.zConeOutAtB3], [s.xo3, s.B3_bot], [s.xi3, s.B3_bot],
      [s.xi3, s.zBotDomeSoffAtB3], pBdBotEnd, pBdTopEnd,
      [s.r0 - 0.07, s.zValley], [s.xConeInBot, s.zConeInBot],
      [s.xConeInTop, s.zConeInTop], [s.xInnerWallBot, s.B2_top], [s.xInnerWallBot, zWallStub]
    ], 'OUTLINE', true, GREY);
    VJ.breakLine([s.xOuterWall, zWallStub], [s.xInnerWallBot, zWallStub], 'THIN', 1.0);
    VJ.breakLine(pBdBotEnd, pBdTopEnd, 'THIN', 1.0);
    // All 8 Exact Straight Parallel Longitudinal / Continuity Bending Bars (COMPACT 35-40mm BENDS, 100% INSIDE WALL STUB!)
    // 1. Outer Wall Vertical -> straight down to balcony bottom & compact 35mm bend
    VJ.poly([[s.xOuterWall - 0.040, zWallStub - 0.04], [s.xOuterWall - 0.040, s.coneTop + 0.045], [s.xInnerWallBot + 0.045, s.coneTop + 0.045], [s.xInnerWallBot + 0.045, s.coneTop + 0.080]], 'REBAR');
    // 2. Balcony Top bar -> compact outward-down 35mm bend -> strictly parallel along top -> parallel inside inner cone face + 38mm bend
    VJ.poly([
      [s.xBalcOut - 0.022, s.B2_top - 0.078], [s.xBalcOut - 0.045, s.B2_top - 0.045],
      [s.xInnerWallBot + 0.055, s.B2_top - 0.045], pBalTopEnd,
      [pBalTopEnd[0] + s.coneNx * 0.038, pBalTopEnd[1] + s.coneNz * 0.038]
    ], 'REBAR');
    // 3. Balcony Bottom bar -> compact outward-up 35mm bend -> strictly parallel along bottom -> parallel inside outer cone face + 38mm bend
    VJ.poly([
      [s.xBalcOut - 0.022, s.coneTop + 0.078], [s.xBalcOut - 0.045, s.coneTop + 0.045],
      pBalBotJoin, pBalBotEnd,
      [pBalBotEnd[0] - s.coneNx * 0.038, pBalBotEnd[1] - s.coneNz * 0.038]
    ], 'REBAR');
    // 4. Inner Wall Vertical -> bends strictly parallel inside inner cone face + 38mm bend
    VJ.poly([
      [s.xInnerWallBot + 0.038, zWallStub - 0.04], [s.xInnerWallBot + 0.038, s.B2_top],
      [s.xConeInTop + s.coneNx * cInOff, s.zConeInTop + s.coneNz * cInOff], pIvEnd,
      [pIvEnd[0] + s.coneNx * 0.038, pIvEnd[1] + s.coneNz * 0.038]
    ], 'REBAR');
    // 5 & 6. Inner & Outer Cone Straight Zero-Kink Continuous Bars (reusing exact coneInnerBarPts & coneOuterBarPts — strictly inside zWallStub!)
    VJ.poly(coneInnerBarPts, 'REBAR');
    VJ.poly(coneOuterBarPts, 'REBAR');
    // 7. Bottom Dome Top-Face Continuity Bar (straight across ring beam to outer face + compact 45mm corner bend!)
    const lerp2 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const bdTopStart = lerp2(pBdTopEnd, [s.r0 - 0.07, s.zValley], 0.12);
    const bdTopBarStart = [bdTopStart[0], bdTopStart[1] - 0.042];
    const bdTopBarJoin = [s.r0 - 0.07, s.zValley - 0.042];
    VJ.poly([
      [bdTopBarStart[0] - Math.sin(thEdgeBot) * 0.032, bdTopBarStart[1] - Math.cos(thEdgeBot) * 0.032],
      bdTopBarStart, bdTopBarJoin,
      [s.xo3 - 0.055, zBdTRing], [s.xo3 - 0.055, s.B3_bot + 0.065], [s.xo3 - 0.100, s.B3_bot + 0.085]
    ], 'REBAR');
    // 8. Bottom Dome Soffit Radial Bar (straight into ring beam center + compact 40mm bend!)
    const bdBotStart = lerp2(pBdBotEnd, [s.xi3, s.zBotDomeSoffAtB3], 0.06);
    const bdBotBarStart = [bdBotStart[0], bdBotStart[1] + 0.042];
    const bdBotBarJoin = [s.xi3, s.zBotDomeSoffAtB3 + 0.042];
    VJ.poly([
      bdBotBarStart, bdBotBarJoin,
      [xBdBEnd, zBdBEnd], [xBdBEnd + 0.040, zBdBEnd + 0.040]
    ], 'REBAR');
    // PVC Waterbars strictly centered inside concrete construction joints!
    VJ.rect(s.xOuterWall - 0.16, s.B2_top - 0.08, s.xOuterWall - 0.10, s.B2_top + 0.08, 'WATER');
    VJ.rect(s.r0 - 0.03, s.zValley - 0.14, s.r0 + 0.03, s.zValley - 0.01, 'WATER');
    // Clean Bar Callouts pointing EXACTLY onto each red bar (zero floating leaders!)
    const pConeInMid = [s.xConeInTop - s.coneDx * 0.20 + s.coneNx * cInOff, s.zConeInTop - s.coneDz * 0.20 + s.coneNz * cInOff];
    const pConeOutMid = [s.xConeInBot + s.coneDx * 0.24 + s.coneNx * cOutOff, s.zConeInBot + s.coneDz * 0.24 + s.coneNz * cOutOff];
    const pBdTopMid = lerp2(bdTopBarStart, bdTopBarJoin, 0.45);
    const pBdBotMid = lerp2(bdBotBarStart, bdBotBarJoin, 0.45);
    sh.leader(VJ.p(s.xOuterWall - 0.045, zWallStub - 0.20), [VJ.p(s.xBalcOut, 0)[0] + 6, VJ.p(0, zWallStub - 0.20)[1]], `${m.wallVertOuter.nos}-Ø${m.wallVertOuter.dia}@${m.wallVertOuter.spacingMm}`, 1.22, false, 0.2);
    sh.leader(VJ.p(s.xInnerWallBot + 0.045, zWallStub - 0.22), [VJ.p(s.xInnerWallBot - 0.55, 0)[0], VJ.p(0, zWallStub - 0.15)[1]], `${m.wallVertInnerBot.nos}-Ø${m.wallVertInnerBot.dia}@${m.wallVertInnerBot.spacingMm}`, 1.22, true, 0.2);
    sh.leader(VJ.p(pConeInMid[0], pConeInMid[1]), [VJ.p(s.xInnerWallBot - 0.75, 0)[0], VJ.p(0, s.B2_top - 0.35)[1]], `${m.cone.meridInner.nos}-Ø${m.cone.meridInner.dia}@${m.cone.meridInner.spacingMm}`, 1.22, true, 0.2);
    sh.leader(VJ.p(pConeOutMid[0], pConeOutMid[1]), [VJ.p(s.xo3 + 0.65, 0)[0], VJ.p(0, s.B3_bot + 0.35)[1]], `${m.cone.meridOuter.nos}-Ø${m.cone.meridOuter.dia}@${m.cone.meridOuter.spacingMm}`, 1.22, false, 0.2);
    sh.leader(VJ.p(pBdTopMid[0], pBdTopMid[1]), [VJ.p(pBdTopMid[0], 0)[0] - 8, VJ.p(0, pBdTopMid[1])[1] + 13], `${m.bottomDome.edgeRad.nos}-Ø${m.bottomDome.edgeRad.dia}@${m.bottomDome.edgeRad.spacingMm}`, 1.22, true, 0.2);
    sh.leader(VJ.p(pBdBotMid[0], pBdBotMid[1]), [VJ.p(pBdBotMid[0], 0)[0] + 4, VJ.p(0, pBdBotMid[1])[1] - 9], 'Ø10 RAD @ 200 C/C', 1.22, true, 0.2);
    sh.heading('JUNCTION REBAR BENDING DETAIL', [742, 118], 1.75, `SCALE 1:${scJ} (CONTINUITY HOOKS)`);

    // ---------------------------------------------------------------------
    // 12. CONTAINER NOTES STRIP (Bottom-Right above Title Block: Y=76..108)
    // ---------------------------------------------------------------------
    sh.text('NOTES:', [658, 105], 1.85, 'ML', 'TEXT', 0, true);
    sh.lines([
      `1. ALL DIMENSIONS ARE IN mm. CONCRETE: ${inp.tankGrade} (IS 3370:2021) | STEEL: ${inp.steelGrade}.`,
      '2. CLEAR COVER TO WATER-RETAINING FACES = 45mm (DOMES 30mm). STAGGER LAPS (40Ø).',
      '3. PROVIDE 230mm PVC WATERBAR & 75mm KICKER AT ALL CONSTRUCTION JOINTS.',
      '4. REFER DRG-01 (STAGING/RAFT), DRG-03 (STAIRCASE) & DRG-04 (BBS/BOQ).'
    ], 658, 99.5, 1.38, 4.8);

    return sh;
  }

  return { buildSheet2_Container };
});
