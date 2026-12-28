/**
 * WaterLite v3.0 — Intze OHT Sheets 1, 3 & 4 (DRG-01 GA/Staging, DRG-03 Staircase, DRG-04 BBS/BOQ)
 */
(function (root, factory) {
  const Prim = (root.WL && root.WL.IntzeCadPrimitives) || (typeof require === 'function' ? require('./cad_primitives.js') : null);
  const api = factory(Prim);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.IntzeSheetsGaStairBbs = api;
})(typeof self !== 'undefined' ? self : this, function (Prim) {
  'use strict';
  const { SW, SH, GAP, SCALES, LAYERS, CONCRETE, dxfAscii, esc, tw, dist, ord, fitScale, arcPts, CadSheet, CadView, getLevelsAndShapes, raftPoly } = Prim;

  // =========================================================================
  // SHEET 1 (DRG-01): STAGING AND FOUNDATION (True A1 Layout matching PDF!)
  // =========================================================================
  function buildSheet1_GA(des) {
    const sh = new CadSheet(0, 'WL-OHT/DRG-01', 'STAGING AND FOUNDATION', 4);
    const g = des.geometry, st = des.staging, f = des.foundation, inp = des.inputs, sc = des.staircase;
    const s = getLevelsAndShapes(des);
    const Ro = g.raftOuterD / 2, Ri = g.raftInnerD / 2;
    sh.frame(des);

    // ---------------------------------------------------------------------
    // 1. HALF SECTION (LEFT) / HALF ELEVATION + STAIRCASE (RIGHT)
    // ---------------------------------------------------------------------
    const totH = s.crownTop + 1.8 - s.raftBot;
    const stairOutX = sc.axisM + g.stairWidthMm / 1000 + 2.6;
    const scGA = fitScale(Ro + stairOutX + 2.0, totH, 232, 310);
    const gaAxisX = 160;
    const gaBaseY = 266;
    const V = new CadView(sh, gaAxisX, gaBaseY, scGA, 0, s.raftBot);

    // Centerline
    V.line([0, s.raftBot - 1.5], [0, s.crownTop + 2.4], 'CENTER');
    // Ventilator & Lightning Conductor at crown
    V.rect(-0.75, s.crownTop, 0.75, s.crownTop + 0.65, 'OUTLINE');
    V.line([-0.9, s.crownTop + 0.65], [0.9, s.crownTop + 0.65], 'OUTLINE');
    V.line([0, s.crownTop + 0.65], [0, s.crownTop + 1.9], 'OUTLINE');
    sh.leader(V.p(0, s.crownTop + 1.6), [V.p(0, s.crownTop + 1.6)[0] + 10, V.p(0, s.crownTop + 1.6)[1] + 2], 'LIGHTNING CONDUCTOR', 1.6, true);
    sh.leader(V.p(0.75, s.crownTop + 0.3), [V.p(0.75, s.crownTop + 0.3)[0] + 10, V.p(0.75, s.crownTop + 0.3)[1] - 2], 'VENTILATOR Ø1500', 1.6, true);

    // LEFT SIDE: HALF SECTION (mirrored merged container outline + FSL + earth)
    V.poly(s.out.map((pt) => [-pt[0], pt[1]]), 'OUTLINE', true, CONCRETE);
    V.line([-s.R, s.FSL], [0, s.FSL], 'WATER');
    sh.text('F.S.L.', [V.p(-s.R * 0.55, s.FSL)[0], V.p(0, s.FSL)[1] + 1.5], 1.6, 'BC', 'WATER');
    sh.dimH(V.p(-s.R, s.FSL - 0.8)[0], V.p(0, s.FSL - 0.8)[0], V.p(0, s.FSL - 0.8)[1], `R = ${Math.round(s.R * 1000)}`, null, 1.5);

    // RIGHT SIDE: HALF ELEVATION (outer shell silhouette)
    const outerElev = s.out.slice(0, 48); // crown down to B3_bot outer
    V.poly(outerElev, 'OUTLINE', false);
    V.line([0, s.B1_top], [s.xB1Out, s.B1_top], 'THIN');
    V.line([0, s.B2_top], [s.xBalcOut, s.B2_top], 'THIN');
    V.line([0, s.coneTop], [s.xBalcOut, s.coneTop], 'THIN');
    V.line([0, s.B3_bot], [s.xo3, s.B3_bot], 'THIN');

    // Staging Columns (true angular projection across circular ring!)
    const colR = g.colDiaMm / 2000;
    const nC = g.nCols;
    const cutCol = Math.ceil(nC / 2) - 1;
    for (let i = 0; i < nC; i++) {
      const ang = ((i + 0.5) * 2 * Math.PI) / nC;
      const rx = s.r0 * Math.cos(ang);
      if (Math.sin(ang) >= -0.05) {
        // on the left the outermost column is the one that is cut
        V.rect(rx - colR, s.fBeamTop, rx + colR, s.B3_bot, 'OUTLINE', i === cutCol ? CONCRETE : '');
      }
    }
    // Brace tiers (left section & right elevation). Their names stand between the columns and the line of the staging height,
    // which moves out for them as far as its own names leave room
    const bd = g.braceD / 1000, CHAR = 0.72, nameEnd = V.p(-s.r0 - 0.8, 0)[0];
    const widest = (rows, h) => Math.max(...rows.map((r) => r.length)) * h * CHAR;
    let braceNames = s.braceZ.map((zb, idx) => `${ord(idx + 1)} BRACE (RL +${zb.toFixed(2)}m)`);
    const lxMin = 18 + widest([`TOP OF DOME +${s.crownTop.toFixed(2)}m`], 1.55);
    const lx = Math.max(Math.min(V.p(-Ro - 1.2, 0)[0], nameEnd - widest(braceNames, 1.5) + 0.5), Math.min(lxMin, V.p(-Ro - 1.2, 0)[0]));
    if (nameEnd - widest(braceNames, 1.5) < lx - 1.5) braceNames = s.braceZ.map((zb, idx) => `${ord(idx + 1)} BR. +${zb.toFixed(2)}`);
    s.braceZ.forEach((zb, idx) => {
      V.rect(-s.r0, zb - bd / 2, s.r0, zb + bd / 2, 'OUTLINE');
      sh.text(braceNames[idx], [nameEnd, V.p(0, zb)[1]], 1.5, 'MR', 'TEXT');
    });

    // Tapered Annular Raft + 100 mm PCC + Ground Line
    V.poly(raftPoly(des, s, -1), 'OUTLINE', true, CONCRETE);
    V.poly(raftPoly(des, s, 1), 'OUTLINE', true);
    V.rect(-Ro, s.raftBot - 0.1, -Ri, s.raftBot, 'THIN');
    V.rect(Ri, s.raftBot - 0.1, Ro, s.raftBot, 'THIN');
    // Ground line with earth ticks
    V.line([-Ro - 1.5, 0], [stairOutX + 1.5, 0], 'LEVEL');
    for (let gx = -Ro; gx <= stairOutX; gx += 1.2) {
      const p1 = V.p(gx, 0);
      sh.line(p1, [p1[0] - 1.4, p1[1] - 1.8], 'HATCH');
    }

    // Dog-legged staircase seen along its landing beams: two rows of flights either side of its columns, a beam at each landing
    const xs = sc.axisM, fw = g.stairWidthMm / 1000, gapS = 0.1, bD = 0.30, xColOut = s.r0 * Math.cos(Math.PI / nC) + colR;
    V.rect(xs - 0.15, s.raftBot + 0.55, xs + 0.15, s.B1_top, 'OUTLINE');
    V.rect(xs - g.stairFootingSizeM / 2, s.raftBot, xs + g.stairFootingSizeM / 2, s.raftBot + 0.55, 'OUTLINE');
    sc.flights.forEach((fl) => {
      const x1 = fl.inner ? xs - gapS - fw : xs + gapS, x2 = x1 + fw;
      V.rect(x1, fl.from, x2, fl.to, 'OUTLINE');
      for (let k = 1; k < fl.risers; k++) { const z = fl.from + ((fl.to - fl.from) * k) / fl.risers; V.line([x1, z], [x2, z], 'THIN'); }
      const arm = sc.beams[fl.beam].armM, xIn = fl.beam === 'B1' ? xColOut : fl.beam === 'B4' ? xs - arm : xs - fl.spanM;
      V.rect(Math.min(xIn, xs - arm), fl.to - bD, xs + arm, fl.to, 'OUTLINE');
      sh.text(`${ord(fl.no)} FLIGHT, RL +${fl.to.toFixed(2)} (${fl.beam})`, V.p(xs + arm + 0.3, fl.to - bD / 2), 1.45, 'ML', 'TEXT');
    });

    // Left Level Triangles (standard elevation markers)
    sh.level(lx, V.p(0, s.crownTop)[1], `TOP OF DOME +${s.crownTop.toFixed(2)}m`, true, 1.55);
    sh.level(lx, V.p(0, s.B1_top)[1], `TOP RING +${s.B1_top.toFixed(2)}m`, true, 1.55);
    sh.level(lx, V.p(0, s.B2_top)[1], `BALCONY +${s.B2_top.toFixed(2)}m`, true, 1.55);
    sh.level(lx, V.p(0, s.LWL)[1], `L.W.L. +${s.LWL.toFixed(2)}m`, true, 1.55);
    sh.level(lx, V.p(0, 0)[1], 'M.G.L. ±0.00', true, 1.55);
    sh.level(lx, V.p(0, s.raftBot)[1], `FOUND. ${s.raftBot.toFixed(2)}m`, true, 1.55, true);
    sh.dimV(V.p(0, 0)[1], V.p(0, s.LWL)[1], lx - 2, `STAGING ${Math.round(g.stagingM * 1000)}`, null, 1.65);

    sh.heading('HALF SECTION  /  HALF ELEVATION', [gaAxisX, gaBaseY - 14], 2.5, `SCALE 1:${scGA}`);

    // ---------------------------------------------------------------------
    // 2. HALF FOUNDATION PLAN (LEFT) / HALF PLAN AT BRACE LEVEL (RIGHT)
    // ---------------------------------------------------------------------
    const scPlan = fitScale(Ro + Math.max(Ro, sc.axisM + g.stairWidthMm / 1000) + 2.0, Ro * 2 + 2.0, 225, 195);
    const planCx = 122, planCy = 124;
    const VP = new CadView(sh, planCx, planCy, scPlan, 0, 0);

    VP.line([0, -Ro - 1.5], [0, Ro + 1.5], 'CENTER');
    // Left half: Annular Raft OD & ID arcs
    VP.poly(arcPts(0, 0, Ro, Math.PI / 2, (3 * Math.PI) / 2, 48), 'OUTLINE');
    VP.poly(arcPts(0, 0, Ri, Math.PI / 2, (3 * Math.PI) / 2, 40), 'OUTLINE');
    VP.poly(arcPts(0, 0, s.r0 - s.bF / 2, Math.PI / 2, (3 * Math.PI) / 2, 40), 'HIDDEN');
    VP.poly(arcPts(0, 0, s.r0 + s.bF / 2, Math.PI / 2, (3 * Math.PI) / 2, 40), 'HIDDEN');
    // Right half: Staging circle + brace chords + all circular columns
    VP.circle([0, 0], s.r0, 'CENTER');
    const colPts = [];
    for (let i = 0; i < nC; i++) {
      const a = ((i + 0.5) * 2 * Math.PI) / nC;
      colPts.push([s.r0 * Math.cos(a), s.r0 * Math.sin(a)]);
    }
    colPts.forEach((cp, i) => {
      VP.circle(cp, colR, 'OUTLINE');
      const nxt = colPts[(i + 1) % nC];
      if (cp[0] >= -0.2 && nxt[0] >= -0.2) VP.line(cp, nxt, 'OUTLINE');
    });
    // Dog-legged staircase outside the balcony, its landing beams from the two nearest staging columns
    const yCol = Math.abs(colPts[0][1]), rLand = fw + gapS;
    [1, -1].forEach((d) => {
      VP.line([colPts[0][0], d * yCol - 0.125], [xs + rLand, d * yCol - 0.125], 'OUTLINE');
      VP.line([colPts[0][0], d * yCol + 0.125], [xs + rLand, d * yCol + 0.125], 'OUTLINE');
      VP.poly(arcPts(xs, d * yCol, rLand, d > 0 ? 0 : Math.PI, d > 0 ? Math.PI : 2 * Math.PI, 16), 'OUTLINE');
      VP.circle([xs, d * yCol], 0.15, 'OUTLINE');
    });
    [[xs - rLand, xs - gapS], [xs + gapS, xs + rLand]].forEach(([x1, x2]) => {
      VP.rect(x1, -yCol, x2, yCol, 'OUTLINE');
      for (let k = 1; k < sc.flights[0].risers; k++) { const y = -yCol + (2 * yCol * k) / sc.flights[0].risers; VP.line([x1, y], [x2, y], 'THIN'); }
    });

    sh.dimH(VP.p(-Ro, 0)[0], VP.p(-s.r0 - s.bF / 2, 0)[0], planCy, `${Math.round(g.outerProjM * 1000)}`, null, 1.5);
    sh.dimH(VP.p(-s.r0 + s.bF / 2, 0)[0], VP.p(-Ri, 0)[0], planCy, `${Math.round(g.innerProjM * 1000)}`, null, 1.5);
    sh.leader(VP.p(s.r0 * 0.7, s.r0 * 0.7), [planCx + 32, planCy + 64], [`${nC} NOS Ø${g.colDiaMm} COLS`, `ON R = ${Math.round(s.r0 * 1000)}`], 1.7, true);
    sh.heading('HALF FOUNDATION PLAN  /  HALF PLAN AT BRACE LEVEL', [planCx + 8, 22], 2.3, `SCALE 1:${scPlan}`);

    // ---------------------------------------------------------------------
    // 3. SECTION 2–2 (TAPERED ANNULAR RAFT & FOUNDATION RING BEAM — AUTO-CENTERED!)
    // ---------------------------------------------------------------------
    const scRaft = fitScale(g.raftWidthM + 0.6, s.tRaft + 2.6, 200, 78);
    const raftPaperW = (g.raftWidthM * 1000) / scRaft;
    const raftX0 = 445 - raftPaperW / 2;
    const VR = new CadView(sh, raftX0, 490, scRaft, Ri, s.raftBot);
    // Raft outline + PCC + column stub (with zig-zag break at top)
    VR.poly(raftPoly(des, s, 1), 'OUTLINE', true, CONCRETE);
    VR.rect(Ri, s.raftBot - 0.1, Ro, s.raftBot, 'THIN');
    VR.line([s.r0 - colR, s.raftBot + s.tRaft], [s.r0 - colR, s.raftBot + s.tRaft + 1.6], 'OUTLINE');
    VR.line([s.r0 + colR, s.raftBot + s.tRaft], [s.r0 + colR, s.raftBot + s.tRaft + 1.6], 'OUTLINE');
    sh.breakLine(VR.p(s.r0 - colR - 0.08, s.raftBot + s.tRaft + 1.6), VR.p(s.r0 + colR + 0.08, s.raftBot + s.tRaft + 1.6), 'THIN', 1.1);
    // Red Rebar: bottom radial with U-hooks at edges, top sloping mesh, foundation ring beam bars + stirrup + column L-hooks
    VR.poly([[Ri + 0.06, s.raftBot + s.teRaft - 0.05], [Ri + 0.06, s.raftBot + 0.07], [Ro - 0.06, s.raftBot + 0.07], [Ro - 0.06, s.raftBot + s.teRaft - 0.05]], 'REBAR');
    VR.line([Ri + 0.06, s.raftBot + s.teRaft - 0.05], [s.r0 - s.bF / 2, s.raftBot + s.tRaft - 0.06], 'REBAR2');
    VR.line([s.r0 + s.bF / 2, s.raftBot + s.tRaft - 0.06], [Ro - 0.06, s.raftBot + s.teRaft - 0.05], 'REBAR2');
    VR.rect(s.r0 - s.bF / 2 + 0.07, s.raftBot + 0.11, s.r0 + s.bF / 2 - 0.07, s.raftBot + s.tRaft - 0.08, 'REBAR2');
    VR.poly([[s.r0 - colR - 0.22, s.raftBot + 0.11], [s.r0 - colR + 0.05, s.raftBot + 0.11], [s.r0 - colR + 0.05, s.raftBot + s.tRaft + 1.55]], 'REBAR');
    VR.poly([[s.r0 + colR + 0.22, s.raftBot + 0.11], [s.r0 + colR - 0.05, s.raftBot + 0.11], [s.r0 + colR - 0.05, s.raftBot + s.tRaft + 1.55]], 'REBAR');
    for (let k = 1; k <= 6; k++) VR.line([s.r0 - colR + 0.04, s.raftBot + s.tRaft + k * 0.12], [s.r0 + colR - 0.04, s.raftBot + s.tRaft + k * 0.12], 'REBAR2');
    // Hoop dots along bottom (skip ring-beam core so dots never collide with beam/column bars!)
    for (let x = Ri + 0.25; x < Ro - 0.2; x += Math.max(0.28, g.raftWidthM / 18)) {
      if (Math.abs(x - s.r0) < s.bF / 2 + 0.10) continue;
      VR.dot([x, s.raftBot + 0.12], 0.36);
    }
    const nFbTopDots = f.ringBeam.topBars.nos;
    const nFbBotDots = f.ringBeam.botBars.nos;
    for (let i = 0; i < nFbTopDots; i++) {
      const bx = s.r0 - s.bF / 2 + 0.11 + (i * (s.bF - 0.22)) / Math.max(1, nFbTopDots - 1);
      VR.dot([bx, s.raftBot + s.tRaft - 0.13], 0.42);
    }
    for (let i = 0; i < nFbBotDots; i++) {
      const bx = s.r0 - s.bF / 2 + 0.11 + (i * (s.bF - 0.22)) / Math.max(1, nFbBotDots - 1);
      VR.dot([bx, s.raftBot + 0.165], 0.42);
    }
    const ryDim = VR.p(Ri, s.raftBot)[1] - 8;
    sh.dimH(VR.p(Ri, 0)[0], VR.p(s.r0 - s.bF / 2, 0)[0], ryDim, `IN ${Math.round(g.innerProjM * 1000)}`, VR.p(Ri, s.raftBot)[1], 1.6, true);
    sh.dimH(VR.p(s.r0 - s.bF / 2, 0)[0], VR.p(s.r0 + s.bF / 2, 0)[0], ryDim - 6.5, `B=${g.foundRingW}`, VR.p(s.r0, s.raftBot)[1], 1.55, true);
    sh.dimH(VR.p(s.r0 + s.bF / 2, 0)[0], VR.p(Ro, 0)[0], ryDim, `OUT ${Math.round(g.outerProjM * 1000)}`, VR.p(Ro, s.raftBot)[1], 1.6, true);
    sh.dimV(VR.p(0, s.raftBot)[1], VR.p(0, s.raftBot + s.teRaft)[1], VR.p(Ro, 0)[0] + 6, `${g.raftEdgeThickMm}`, VR.p(Ro, 0)[0], 1.6);
    sh.leader(VR.p(Ri + g.innerProjM * 0.45, s.raftBot + 0.07), [Math.min(390, raftX0 + 8), 550], [`${f.radBars.nos}-Ø${f.radBars.dia} RADIALLY @ ${f.radBars.spacingMm} C/C`, 'TOP MESH: Ø10 @ 200 C/C B/W'], 1.65, false);
    sh.leader(VR.p(s.r0 + s.bF / 2, s.raftBot + s.tRaft - 0.1), [Math.max(485, VR.p(s.r0, 0)[0] + 22), 556], [
      `FOUND. RING BEAM ${g.foundRingW}x${g.foundRingD}`,
      `TOP: ${f.ringBeam.topBars.nos}-Ø${f.ringBeam.topBars.dia} | BOT: ${f.ringBeam.botBars.nos}-Ø${f.ringBeam.botBars.dia}`,
      `RAFT TAPER: ${g.raftThickMm} -> ${g.raftEdgeThickMm} mm`
    ], 1.65, true);
    sh.heading('SECTION 2-2 (ANNULAR RAFT)', [445, 462], 2.4, `SCALE 1:${scRaft}`);

    // ---------------------------------------------------------------------
    // 4. PART REINFORCEMENT PLAN OF RAFT SLAB (BOTTOM — CURTAILED GRID!)
    // ---------------------------------------------------------------------
    const scRP = fitScale(g.raftWidthM + 1.0, Ro * 0.65, 225, 118);
    const rpOx = 385, rpOy = 365;
    const halfAng = 0.24; // ~27.5 deg sector
    const rToPx = (rM) => (rM - Ri) * (1000 / scRP);
    const rMinP = 68; // radial origin offset for clean sector curvature
    const rpCx = rpOx - rMinP;
    const radMap = (rM) => rMinP + rToPx(rM);
    const rInP = radMap(Ri), rBeamP = radMap(s.r0), rOutP = radMap(Ro);
    // Sector concrete outline
    sh.poly(arcPts(rpCx, rpOy, rInP, -halfAng, halfAng, 20), 'OUTLINE');
    sh.poly(arcPts(rpCx, rpOy, rOutP, -halfAng, halfAng, 28), 'OUTLINE');
    sh.line([rpCx + rInP * Math.cos(-halfAng), rpOy + rInP * Math.sin(-halfAng)], [rpCx + rOutP * Math.cos(-halfAng), rpOy + rOutP * Math.sin(-halfAng)], 'OUTLINE');
    sh.line([rpCx + rInP * Math.cos(halfAng), rpOy + rInP * Math.sin(halfAng)], [rpCx + rOutP * Math.cos(halfAng), rpOy + rOutP * Math.sin(halfAng)], 'OUTLINE');
    // Dense curtailed radial bars (N -> N/2 -> N/4)
    const nRadDraw = 24;
    for (let i = 0; i <= nRadDraw; i++) {
      const a = -halfAng + (2 * halfAng * i) / nRadDraw;
      const rStart = i % 4 === 0 ? rInP : i % 2 === 0 ? (rInP + rBeamP) * 0.5 : rBeamP * 0.88;
      sh.line([rpCx + rStart * Math.cos(a), rpOy + rStart * Math.sin(a)], [rpCx + rOutP * Math.cos(a), rpOy + rOutP * Math.sin(a)], 'REBAR2');
    }
    // Concentric bottom hoops
    for (let rr = rInP + 4; rr < rOutP - 2; rr += 5.5) {
      sh.poly(arcPts(rpCx, rpOy, rr, -halfAng, halfAng, 24), 'REBAR2');
    }
    sh.leader([rpCx + rBeamP, rpOy + rBeamP * Math.sin(halfAng * 0.8)], [rpCx + rBeamP + 18, 434], [
      `RADIAL CURTAILMENT: ${f.radBars.nos} -> ${Math.round(f.radBars.nos / 2)} -> ${Math.round(f.radBars.nos / 4)} (Ø${f.radBars.dia})`,
      `CONCENTRIC HOOPS: Ø12 @ 175 C/C (INNER & OUTER)`
    ], 1.65, true);
    sh.heading('PART REINFORCEMENT PLAN OF RAFT SLAB (BOTTOM)', [485, 294], 2.3, `R_in=${Ri.toFixed(2)}m | R_beam=${s.r0.toFixed(2)}m | R_out=${Ro.toFixed(2)}m`);

    // ---------------------------------------------------------------------
    // 5. PART L-SECTION OF FOUNDATION RING BEAM (Bottom-Mid!)
    // ---------------------------------------------------------------------
    const scFB = fitScale(g.Lb_cc + colR * 4, dF_val(s) + 2.4, 175, 92);
    const VFB = new CadView(sh, 360, 175, scFB, -colR * 2, 0);
    const spanFB = g.Lb_cc;
    const hFB = s.dF;
    VFB.line([-colR * 2, 0], [spanFB + colR * 2, 0], 'OUTLINE');
    VFB.line([-colR * 2, hFB], [-colR, hFB], 'OUTLINE');
    VFB.line([colR, hFB], [spanFB - colR, hFB], 'OUTLINE');
    VFB.line([spanFB + colR, hFB], [spanFB + colR * 2, hFB], 'OUTLINE');
    VFB.line([-colR, hFB], [-colR, hFB + 1.6], 'OUTLINE');
    VFB.line([colR, hFB], [colR, hFB + 1.6], 'OUTLINE');
    VFB.line([spanFB - colR, hFB], [spanFB - colR, hFB + 1.6], 'OUTLINE');
    VFB.line([spanFB + colR, hFB], [spanFB + colR, hFB + 1.6], 'OUTLINE');
    sh.breakLine(VFB.p(-colR * 2, -0.06), VFB.p(-colR * 2, hFB + 0.06), 'THIN', 1.1);
    sh.breakLine(VFB.p(spanFB + colR * 2, -0.06), VFB.p(spanFB + colR * 2, hFB + 0.06), 'THIN', 1.1);
    sh.breakLine(VFB.p(-colR - 0.08, hFB + 1.6), VFB.p(colR + 0.08, hFB + 1.6), 'THIN', 1.1);
    sh.breakLine(VFB.p(spanFB - colR - 0.08, hFB + 1.6), VFB.p(spanFB + colR + 0.08, hFB + 1.6), 'THIN', 1.1);
    // Main top & bottom bars
    VFB.line([-colR * 1.9, hFB - 0.08], [spanFB + colR * 1.9, hFB - 0.08], 'REBAR');
    VFB.line([-colR * 1.9, 0.08], [spanFB + colR * 1.9, 0.08], 'REBAR');
    // Extra support bars
    VFB.line([-colR * 1.9, hFB - 0.16], [spanFB * 0.30, hFB - 0.16], 'REBAR');
    VFB.line([spanFB * 0.70, hFB - 0.16], [spanFB + colR * 1.9, hFB - 0.16], 'REBAR');
    for (let k = 1, n = f.ringBeam.sideBars.nos; k <= n; k++) { const zb = 0.08 + ((hFB - 0.24) * k) / (n + 1); VFB.line([-colR * 1.9, zb], [spanFB + colR * 1.9, zb], 'REBAR'); }
    // Stirrups at their own spacing, closer at both ends
    const fst = f.ringBeam.stirrups, bst = st.brace.stirrups;
    fst.atM.forEach((x) => VFB.line([colR + x, 0.08], [colR + x, hFB - 0.08], 'REBAR2'));
    // Column vertical bars with compact 10D anchorage hooks cleanly above bottom beam bar + confining rings
    [0, spanFB].forEach((cx) => {
      VFB.poly([[cx - colR - 0.18, 0.14], [cx - colR + 0.06, 0.14], [cx - colR + 0.06, hFB + 1.55]], 'REBAR');
      VFB.poly([[cx + colR + 0.18, 0.14], [cx + colR - 0.06, 0.14], [cx + colR - 0.06, hFB + 1.55]], 'REBAR');
      for (let k = 1, dz = st.column.ties.endMm / 1000; k * dz < 1.5; k++) if (k < st.column.ties.nEnd) VFB.line([cx - colR + 0.05, hFB + k * dz], [cx + colR - 0.05, hFB + k * dz], 'REBAR2');
      // The rings go on into the foundation, 300 mm at least (IS 13920 Cl. 7.6.2)
      for (let z = hFB - 0.05; z > 0.15; z -= st.column.ties.endMm / 1000) VFB.line([cx - colR + 0.05, z], [cx + colR - 0.05, z], 'REBAR2');
    });
    // Route Top Bar leader cleanly ABOVE column tops so text never touches the right column!
    sh.leader(VFB.p(spanFB * 0.48, hFB - 0.08), [VFB.p(spanFB * 0.48, 0)[0] + 4, VFB.p(0, hFB + 1.6)[1] + 6], `${f.ringBeam.topBars.nos}-Ø${f.ringBeam.topBars.dia} TOP (OVERLAP NEAR SUPPORT ONLY)`, 1.6, true);
    sh.leader(VFB.p(spanFB * 0.5, 0.08), [VFB.p(spanFB * 0.5, 0)[0] + 10, VFB.p(0, 0)[1] - 12], `${f.ringBeam.botBars.nos}-Ø${f.ringBeam.botBars.dia} BOT (OVERLAP NEAR MIDSPAN ONLY) • ${f.ringBeam.legs}L-Ø${f.ringBeam.stirrDia} (${fst.text}) @ ${fst.endMm} ENDS / ${fst.midMm} MID • SIDE FACES ${f.ringBeam.sideBars.nos}-Ø${f.ringBeam.sideBars.dia} EACH`, 1.6, true);
    sh.dimH(VFB.p(0, 0)[0], VFB.p(spanFB, 0)[0], VFB.p(0, 0)[1] - 6, `C/C ${Math.round(spanFB * 1000)}`, VFB.p(0, 0)[1], 1.6, true);
    sh.heading('PART L-SECTION OF FOUNDATION RING BEAM', [442, 146], 2.3, `SCALE 1:${scFB}`);

    // ---------------------------------------------------------------------
    // 6. L-SECTION OF BRACE + SECTION 3-3 (BRACE) + SECTION 1-1 (COLUMN)
    // ---------------------------------------------------------------------
    const scBr = fitScale(g.Lb_cc + colR * 4, 2.2, 150, 78);
    const VBR = new CadView(sh, 646, 472, scBr, -colR * 2, 0);
    const bDm = g.braceD / 1000;
    VBR.line([-colR * 2, 0], [spanFB + colR * 2, 0], 'OUTLINE');
    VBR.line([-colR * 2, bDm], [spanFB + colR * 2, bDm], 'OUTLINE');
    [0, spanFB].forEach((cx) => {
      VBR.line([cx - colR, -0.8], [cx - colR, bDm + 0.8], 'OUTLINE');
      VBR.line([cx + colR, -0.8], [cx + colR, bDm + 0.8], 'OUTLINE');
      sh.breakLine(VBR.p(cx - colR - 0.08, bDm + 0.8), VBR.p(cx + colR + 0.08, bDm + 0.8), 'THIN', 1.1);
      sh.breakLine(VBR.p(cx - colR - 0.08, -0.8), VBR.p(cx + colR + 0.08, -0.8), 'THIN', 1.1);
    });
    sh.breakLine(VBR.p(-colR * 2, -0.06), VBR.p(-colR * 2, bDm + 0.06), 'THIN', 1.1);
    sh.breakLine(VBR.p(spanFB + colR * 2, -0.06), VBR.p(spanFB + colR * 2, bDm + 0.06), 'THIN', 1.1);
    VBR.line([-colR * 1.9, bDm - 0.05], [spanFB + colR * 1.9, bDm - 0.05], 'REBAR');
    VBR.line([-colR * 1.9, 0.05], [spanFB + colR * 1.9, 0.05], 'REBAR');
    bst.atM.forEach((x) => VBR.line([colR + x, 0.05], [colR + x, bDm - 0.05], 'REBAR2'));
    [0, spanFB].forEach((cx) => {
      VBR.line([cx - colR + 0.05, -0.75], [cx - colR + 0.05, bDm + 0.75], 'REBAR');
      VBR.line([cx + colR - 0.05, -0.75], [cx + colR - 0.05, bDm + 0.75], 'REBAR');
      // And through the joint itself (IS 13920 Cl. 9.2.1), as the bar schedule counts them
      const nJoint = Math.max(1, Math.ceil(g.braceD / st.column.ties.endMm) - 1);
      for (let k = 1; k <= nJoint; k++) VBR.line([cx - colR + 0.04, (bDm * k) / (nJoint + 1)], [cx + colR - 0.04, (bDm * k) / (nJoint + 1)], 'REBAR2');
      for (let k = 1; k <= 5; k++) {
        VBR.line([cx - colR + 0.04, bDm + k * st.column.ties.endMm / 1000], [cx + colR - 0.04, bDm + k * st.column.ties.endMm / 1000], 'REBAR2');
        VBR.line([cx - colR + 0.04, -k * st.column.ties.endMm / 1000], [cx + colR - 0.04, -k * st.column.ties.endMm / 1000], 'REBAR2');
      }
    });
    sh.leader(VBR.p(spanFB * 0.5, bDm - 0.05), [VBR.p(spanFB * 0.5, bDm)[0] + 6, 535], [`${st.brace.bars.nos}-Ø${st.brace.bars.dia} TOP & BOT`, `2L-Ø${st.brace.stirrDia} (${bst.text}) @ ${bst.endMm} ENDS / ${bst.midMm} MID`], 1.6, true);
    sh.dimV(VBR.p(0, 0)[1], VBR.p(0, bDm)[1], VBR.p(spanFB + colR * 2, 0)[0] + 6, `${g.braceD}`, VBR.p(spanFB + colR * 2, 0)[0], 1.6);
    sh.heading('L-SECTION OF BRACE', [718, 428], 2.2, `SCALE 1:${scBr}`);

    // Section 3-3 (Brace Cross-Section) & Section 1-1 (Column Cross-Section) at 1:15
    const VBX = new CadView(sh, 668, 338, 15, 0, 0);
    const bWm = g.braceW / 1000;
    VBX.rect(0, 0, bWm, bDm, 'OUTLINE', CONCRETE);
    sh.stirrup135(VBX.p(0.04, 0.04)[0], VBX.p(0, 0.04)[1], VBX.p(bWm - 0.04, 0)[0], VBX.p(0, bDm - 0.04)[1], 'REBAR2');
    for (let i = 0; i < st.brace.bars.nos; i++) {
      const bx = 0.05 + (i * (bWm - 0.10)) / Math.max(1, st.brace.bars.nos - 1);
      VBX.dot([bx, 0.05], 0.52);
      VBX.dot([bx, bDm - 0.05], 0.52);
    }
    sh.dimH(VBX.p(0, 0)[0], VBX.p(bWm, 0)[0], VBX.p(0, 0)[1] - 5, `${g.braceW}`, VBX.p(0, 0)[1], 1.6, true);
    sh.dimV(VBX.p(0, 0)[1], VBX.p(0, bDm)[1], VBX.p(0, 0)[0] - 5, `${g.braceD}`, VBX.p(0, 0)[0], 1.6);
    sh.heading('SECTION 3–3 (BRACE)', [678, 322], 2.0, 'SCALE 1:15');

    const VCX = new CadView(sh, 764, 358, 15, 0, 0);
    VCX.poly(arcPts(0, 0, colR, 0, 2 * Math.PI, 48).slice(0, -1), 'OUTLINE', true, CONCRETE);
    VCX.circle([0, 0], colR - 0.045, 'REBAR2');
    for (let i = 0; i < st.column.bars.nos; i++) {
      const a = (i * 2 * Math.PI) / st.column.bars.nos;
      VCX.dot([(colR - 0.055) * Math.cos(a), (colR - 0.055) * Math.sin(a)], 0.55);
    }
    sh.dimH(VCX.p(-colR, 0)[0], VCX.p(colR, 0)[0], VCX.p(0, -colR)[1] - 5, `Ø${g.colDiaMm}`, VCX.p(0, -colR)[1], 1.6, true);
    sh.leader(VCX.p(colR * 0.7, colR * 0.7), [782, 386], [`${st.column.bars.nos}-Ø${st.column.bars.dia}`, `Ø${st.column.ties.dia} @ ${st.column.ties.endMm}/${st.column.ties.midMm}`], 1.6, true);
    sh.heading('SECTION 1–1 (COLUMN)', [764, 322], 2.0, 'SCALE 1:15');

    // ---------------------------------------------------------------------
    // 7. GENERAL NOTES (Right-Bottom above Title Block)
    // ---------------------------------------------------------------------
    sh.text('NOTES:', [638, 286], 2.3, 'ML', 'TEXT', 0, true);
    sh.lines([
      '1. ALL DIMENSIONS ARE IN mm; LEVELS IN m ABOVE MGL.',
      `2. CONCRETE (IS 456:2000 & IS 3370:2021):`,
      `   WATER CONTAINER, STAGING & BRACES : ${inp.tankGrade}`,
      `   FOUNDATION RAFT & STAIRCASE : ${inp.foundGrade} (PCC M15 100mm)`,
      `3. REINFORCEMENT: ${inp.steelGrade} CONFORMING TO IS 1786:2008.`,
      '4. CLEAR COVERS: TANK WALL/DOMES 45mm | COL/BRACES 40mm |',
      '   RAFT 50mm | FOUND. RING BEAM 70mm | STAIRCASE 30mm.',
      '5. LAPS (STAGGERED <=5%): CONTAINER/STAGING 40Ø | OTHERS 50Ø.',
      `6. DESIGN DATA: NET SBC ${inp.sbcKpa} kN/m2 @ ${inp.foundingDepthM}m |`,
      `   SEISMIC ZONE ${inp.seismicZone} (IS 1893 Pt 2) | WIND Vb=${inp.windSpeedMs} m/s.`,
      '7. PROVIDE 230mm PVC WATERBAR AT ALL CONSTRUCTION JOINTS.',
      '8. DUCTILE DETAILING PER IS 13920:2016 (135° SEISMIC HOOKS).',
      '9. REFER DRG-02 (CONTAINER), DRG-03 (STAIR) & DRG-04 (BBS).'
    ], 638, 278, 1.72, 3.0);

    return sh;
  }
  const dF_val = (s) => s.dF;

  // =========================================================================
  // SHEET 3 (DRG-03): INDEPENDENT EXTERNAL RCC STAIRCASE TOWER (A1)
  // =========================================================================
  function buildSheet3_Stair(des) {
    const sh = new CadSheet(2, 'WL-OHT/DRG-03', 'STAIRCASE', 4);
    const g = des.geometry, sc = des.staircase;
    const s = getLevelsAndShapes(des);
    sh.frame(des);

    // ---------------------------------------------------------------------
    // 1. THREE TRUE STAIRCASE PLANS (GROUND / BALCONY / ROOF) — Left Column
    // ---------------------------------------------------------------------
    const drawStairPlan = (ox, oy, title, showWallArc, showRoofCut) => {
      const V = new CadView(sh, ox, oy, 75, 0, 0);
      const sp = sc.stairSpanM;
      const xCol = s.r0 * Math.cos(Math.PI / g.nCols), tieL = sc.axisM - xCol; // from the staging columns to the staircase's
      const colR = g.colDiaMm / 2000;
      // 2 Main Staging Columns on left
      V.circle([0, -sp / 2], colR, 'OUTLINE');
      V.circle([0, sp / 2], colR, 'OUTLINE');
      // Tie beams to Staircase Columns (Ø300)
      V.rect(colR, -sp / 2 - 0.125, tieL, -sp / 2 + 0.125, 'OUTLINE');
      V.rect(colR, sp / 2 - 0.125, tieL, sp / 2 + 0.125, 'OUTLINE');
      V.circle([tieL, -sp / 2], 0.15, 'OUTLINE');
      V.circle([tieL, sp / 2], 0.15, 'OUTLINE');
      // Dog-legged flights + semi-circular landings
      const fw = g.stairWidthMm / 1000 + 0.1;
      V.rect(tieL - fw, -sp / 2, tieL + fw, sp / 2, 'OUTLINE');
      V.line([tieL, -sp / 2], [tieL, sp / 2], 'THIN');
      V.poly(arcPts(tieL, sp / 2, fw, 0, Math.PI, 20), 'OUTLINE');
      V.poly(arcPts(tieL, -sp / 2, fw, Math.PI, 2 * Math.PI, 20), 'OUTLINE');
      const nR = sc.flights[0].risers;
      for (let i = 1; i < nR; i++) {
        const yy = -sp / 2 + (sp * i) / nR;
        V.line([tieL - fw, yy], [tieL + fw, yy], 'THIN');
      }
      if (showWallArc) {
        // Curved tank wall & balcony edge cleanly positioned on the tank side (left of staircase!)
        const ha = Math.asin(Math.min(0.9, (sp / 2 + 0.9) / s.xBalcOut));
        V.poly(arcPts(-xCol, 0, s.xOuterWall, -ha, ha, 24), 'OUTLINE');
        V.poly(arcPts(-xCol, 0, s.xBalcOut, -ha, ha, 24), 'THIN');
        if (sc.stairOutM > 0 && !showRoofCut) {
          // The landing reaches over to the balcony where the staircase stands further out
          V.rect(s.xBalcOut - xCol, sp / 2, tieL - fw + 0.2, sp / 2 + fw - 0.1, 'OUTLINE');
          sh.text(`LANDING + ${Math.round(sc.stairOutM * 1000)}`, V.p(tieL - fw, sp / 2 + fw + 0.1), 1.5, 'BC', 'DIM');
        }
      }
      if (showRoofCut) {
        // Horizontal Section 14-14 cut line with crisp SOLID arrows clear of wall arc & vertical dim
        const xCutL = V.p(s.xOuterWall - xCol - 0.7, 0)[0], xCutR = V.p(tieL + fw + 0.35, 0)[0], yCut = V.p(0, 0)[1];
        sh.line([xCutL, yCut], [xCutR, yCut], 'CENTER');
        [xCutL, xCutR].forEach((xc) => {
          sh.line([xc, yCut], [xc, yCut + 3.2], 'OUTLINE');
          sh.poly([[xc, yCut + 3.6], [xc - 0.85, yCut + 1.8], [xc + 0.85, yCut + 1.8]], 'OUTLINE', true, '#0f172a');
          sh.text('14', [xc, yCut + 4.8], 1.75, 'BC', 'DIM', 0, true);
        });
      }
      sh.dimH(V.p(0, 0)[0], V.p(tieL, 0)[0], V.p(0, -sp / 2 - fw)[1] - 5, `${Math.round(tieL * 1000)}`, null, 1.5, true);
      sh.dimV(V.p(0, -sp / 2)[1], V.p(0, sp / 2)[1], V.p(tieL + fw, 0)[0] + 6, `${Math.round(sp * 1000)}`, null, 1.5);
      sh.heading(title, [ox + 45, oy - 54], 2.0, 'SCALE 1:75');
    };

    drawStairPlan(46, 488, 'GROUND FLOOR PLAN (RL ±0.00)', false, false);
    drawStairPlan(46, 310, `BALCONY LEVEL PLAN (RL +${g.rlBalconyM}m)`, true, false);
    drawStairPlan(46, 132, `ROOF LEVEL PLAN (RL +${g.rlRoofM}m)`, true, true);

    // ---------------------------------------------------------------------
    // 2. TYPICAL L-SECTION OF STAIRCASE FLIGHT (Top-Mid)
    // ---------------------------------------------------------------------
    const VF = new CadView(sh, 260, 442, 40, 0, 0);
    const F1 = sc.flights[0], F2 = sc.flights[sc.nFlights - 1];
    const nT = F1.risers - 1, trM = sc.treadMm / 1000, riM = F1.riserMm / 1000, wM = g.waistMm / 1000;
    const fltPts = [[0, 0], [0.95, 0]];
    for (let i = 0; i < nT; i++) {
      fltPts.push([0.95 + i * trM, (i + 1) * riM]);
      fltPts.push([0.95 + (i + 1) * trM, (i + 1) * riM]);
    }
    const topX = 0.95 + nT * trM, topZ = (nT + 1) * riM;
    fltPts.push([topX, topZ], [topX + 1.0, topZ], [topX + 1.0, topZ - wM], [topX, topZ - wM], [0.95, -wM], [0, -wM]);
    VF.poly(fltPts, 'OUTLINE', true, CONCRETE);
    // Red main steel along waist soffit & landings
    VF.line([0.05, -wM + 0.03], [0.95, -wM + 0.03], 'REBAR');
    VF.line([0.95, -wM + 0.03], [topX, topZ - wM + 0.03], 'REBAR');
    VF.line([topX, topZ - wM + 0.03], [topX + 0.95, topZ - wM + 0.03], 'REBAR');
    // Handrail (ISA 50x50x6 + 3-Ø20 GI pipes)
    [0.95, 0.95 + 5 * trM, topX].forEach((hx, idx) => {
      const hz = idx === 0 ? riM : idx === 1 ? 6 * riM : topZ;
      VF.line([hx, hz], [hx, hz + 0.95], 'OUTLINE');
    });
    VF.line([0.95, riM + 0.90], [topX, topZ + 0.90], 'THIN');
    VF.line([0.95, riM + 0.60], [topX, topZ + 0.60], 'THIN');
    VF.line([0.95, riM + 0.30], [topX, topZ + 0.30], 'THIN');
    sh.leader(VF.p(0.95 + 4 * trM, 4 * riM - wM), [278, 536], [
      `MAIN: ${sc.flightBars.nos}-Ø${sc.flightBars.dia} | DIST: Ø8 @ 200 C/C`,
      `WAIST ${g.waistMm}mm | ${nT} TREADS (${sc.treadMm}) x ${F1.risers} RISERS (${F1.riserMm})`,
      `ABOVE BALCONY: ${F2.risers - 1} TREADS (${sc.treadMm}) x ${F2.risers} RISERS (${F2.riserMm})`
    ], 1.55, true);
    sh.dimH(VF.p(0.95, 0)[0], VF.p(topX, 0)[0], VF.p(0, -wM)[1] - 6, `${nT} TREADS @ ${sc.treadMm} = ${nT * sc.treadMm}`, null, 1.5, true);
    sh.dimV(VF.p(0, 0)[1], VF.p(0, topZ)[1], VF.p(topX + 1.0, 0)[0] + 6, `${F1.risers} x ${F1.riserMm} = ${Math.round((F1.to - F1.from) * 1000)}`, null, 1.5);
    sh.heading('TYPICAL L-SECTION OF STAIRCASE FLIGHT', [345, 412], 2.1, 'SCALE 1:40');

    // ---------------------------------------------------------------------
    // 3. COMPLETE FLIGHTS RL SCHEDULE TABLE (Top-Right — Exact PDF Match!)
    // ---------------------------------------------------------------------
    const tx0 = 515, ty0 = 562;
    sh.text('FLIGHTS SCHEDULE', [tx0 + 82, ty0 + 4], 2.2, 'BC', 'TEXT', 0, true);
    const colX = [0, 26, 56, 86, 122, 168];
    const nRows = sc.nFlights, rowH = Math.min(5.4, 150 / (nRows + 1));
    const headers = ['FLIGHT', 'FROM RL', 'TO RL', 'RISERS', 'SUPPORT BEAM'];
    sh.rect(tx0, ty0 - rowH, tx0 + 168, ty0, 'OUTLINE');
    headers.forEach((hd, i) => sh.text(hd, [tx0 + (colX[i] + colX[i + 1]) / 2, ty0 - rowH / 2], 1.5, 'MC', 'TEXT', 0, true));
    const rests = { B1: 'BEAM B1 (STAGING)', B3: 'BEAM B3 (CONE / BALCONY)', B4: 'BEAM B4 (STAIR COL)', B5: 'BEAM B5 (ROOF)' };
    sc.flights.forEach((fl, k) => {
      const yTop = ty0 - (k + 1) * rowH;
      sh.rect(tx0, yTop - rowH, tx0 + 168, yTop, 'THIN');
      [ord(fl.no), `+${fl.from.toFixed(2)}`, `+${fl.to.toFixed(2)}`, `${fl.risers} x ${fl.riserMm}`, rests[fl.beam]].forEach((v, i) => sh.text(v, [tx0 + (colX[i] + colX[i + 1]) / 2, yTop - rowH / 2], 1.45, 'MC'));
    });
    colX.slice(1, -1).forEach((dx) => sh.line([tx0 + dx, ty0], [tx0 + dx, ty0 - (nRows + 1) * rowH], 'THIN'));
    sh.lines([
      `BALCONY RL +${g.rlBalconyM}m | ROOF RL +${g.rlRoofM}m | WIDTH ${g.stairWidthMm}mm`,
      `CONCRETE ${des.inputs.foundGrade} | STEEL ${des.inputs.steelGrade} | CLEAR COVER 30mm (FLIGHTS) / 40mm (BEAMS)`
    ], tx0, ty0 - (nRows + 2) * rowH, 1.55, 2.7);

    // ---------------------------------------------------------------------
    // 4. INDIVIDUAL LANDING & TIE BEAMS: B1, B3 (ON CONE), B4 & SEC 14-14 (B5 AT ROOF)
    // ---------------------------------------------------------------------
    const drawBeamL = (x0, y0, title, leftKind, leftLbl, rightLbl, spanM, cantM) => {
      const V = new CadView(sh, x0, y0, 40, 0, 0);
      const bD = 0.30;
      if (leftKind === 'col') {
        V.line([-0.25, -0.5], [-0.25, 0.8], 'OUTLINE');
        V.line([0.25, -0.5], [0.25, 0.8], 'OUTLINE');
        sh.breakLine(V.p(-0.32, 0.8), V.p(0.32, 0.8), 'THIN', 1.0);
        sh.breakLine(V.p(-0.32, -0.5), V.p(0.32, -0.5), 'THIN', 1.0);
      } else if (leftKind === 'cone') {
        // Real 46 deg sloping conical wall / balcony support for Beam B3!
        V.poly([[-0.55, -0.55], [0.55, 0.55], [0.85, 0.55], [-0.25, -0.55]], 'OUTLINE', true, CONCRETE);
      } else if (leftKind === 'roof') {
        // Real Top Ring Beam + Tank Wall + Top Dome edge + Handrail for Section 14-14 (Beam B5 at Roof)!
        V.poly([[-0.55, 0.48], [0, 0.28], [0.25, 0.28], [0.25, 0], [0.20, 0], [0.20, -0.65], [0, -0.65], [0, 0.14], [-0.55, 0.36]], 'OUTLINE', true, CONCRETE);
        // Roof walkway handrail
        [0.35, spanM * 0.5, spanM + cantM - 0.1].forEach((hx) => V.line([hx, bD], [hx, bD + 0.90], 'OUTLINE'));
        V.line([0.35, bD + 0.86], [spanM + cantM - 0.1, bD + 0.86], 'THIN');
        V.line([0.35, bD + 0.56], [spanM + cantM - 0.1, bD + 0.56], 'THIN');
        V.line([0.35, bD + 0.28], [spanM + cantM - 0.1, bD + 0.28], 'THIN');
      }
      V.line([spanM - 0.15, -0.5], [spanM - 0.15, leftKind === 'roof' ? 0 : 0.8], 'OUTLINE');
      V.line([spanM + 0.15, -0.5], [spanM + 0.15, leftKind === 'roof' ? 0 : 0.8], 'OUTLINE');
      sh.breakLine(V.p(spanM - 0.22, -0.5), V.p(spanM + 0.22, -0.5), 'THIN', 1.0);
      if (leftKind !== 'roof') sh.breakLine(V.p(spanM - 0.22, 0.8), V.p(spanM + 0.22, 0.8), 'THIN', 1.0);
      if (leftKind === 'cone') {
        // Flush beam outline meeting 46 deg cone right face (x = y + 0.30)
        V.poly([[0.30, 0], [spanM + cantM, 0], [spanM + cantM, bD], [0.60, bD]], 'OUTLINE', false);
        // Bars terminate cleanly INSIDE 46 deg cone cover with 45 deg anchorage bends!
        V.poly([[0.18, 0.08], [0.36, bD - 0.04], [spanM + cantM - 0.04, bD - 0.04]], 'REBAR');
        V.poly([[-0.06, -0.14], [0.12, 0.04], [spanM + cantM - 0.04, 0.04]], 'REBAR');
      } else if (leftKind === 'roof') {
        V.rect(0.25, 0, spanM + cantM, bD, 'OUTLINE');
        // Bars terminate cleanly INSIDE Top Ring Beam (x >= 0.05) with 90 deg anchorage hooks!
        V.poly([[0.05, bD - 0.14], [0.05, bD - 0.04], [spanM + cantM - 0.04, bD - 0.04]], 'REBAR');
        V.poly([[0.05, 0.14], [0.05, 0.04], [spanM + cantM - 0.04, 0.04]], 'REBAR');
      } else if (leftKind === 'col') {
        V.rect(0, 0, spanM + cantM, bD, 'OUTLINE');
        V.poly([[-0.18, bD - 0.14], [-0.18, bD - 0.04], [spanM + cantM - 0.04, bD - 0.04]], 'REBAR');
        V.poly([[-0.18, 0.14], [-0.18, 0.04], [spanM + cantM - 0.04, 0.04]], 'REBAR');
      } else {
        V.rect(-cantM, 0, spanM + cantM, bD, 'OUTLINE');
        V.line([-cantM + 0.05, bD - 0.04], [spanM + cantM - 0.04, bD - 0.04], 'REBAR');
        V.line([-cantM + 0.05, 0.04], [spanM + cantM - 0.04, 0.04], 'REBAR');
      }
      const xStirrStart = leftKind === 'none' ? -cantM + 0.05 : leftKind === 'cone' ? 0.65 : 0.32;
      for (let x = xStirrStart; x < spanM + cantM - 0.04; x += 0.15) V.line([x, 0.04], [x, bD - 0.04], 'REBAR2');
      if (leftLbl) sh.text(leftLbl, [V.p(0, leftKind === 'roof' ? -0.78 : 0.92)[0], V.p(0, leftKind === 'roof' ? -0.78 : 0.92)[1]], 1.45, leftKind === 'roof' ? 'TC' : 'BC');
      if (rightLbl) {
        if (leftKind === 'roof') {
          sh.text(rightLbl, [V.p(spanM + 0.24, -0.26)[0], V.p(0, -0.26)[1]], 1.45, 'ML');
        } else {
          sh.text(rightLbl, [V.p(spanM, 0.92)[0], V.p(0, 0.92)[1]], 1.45, 'BC');
        }
      }
      const xBarLbl = leftKind === 'none' ? 0 : spanM / 2;
      const yBarLbl = leftKind === 'roof' ? bD + 1.05 : leftKind === 'none' ? -0.36 : bD + 0.24;
      sh.text('3-Ø12 TOP & BOT • 2L-Ø8 @ 150 C/C', [V.p(xBarLbl, yBarLbl)[0], V.p(0, yBarLbl)[1]], 1.42, 'BC', 'REBAR');
      if (leftKind === 'none') sh.dimH(V.p(-cantM, 0)[0], V.p(cantM, 0)[0], V.p(0, -0.5)[1] - 4.5, `${Math.round(2 * cantM * 1000)}`, null, 1.45, true);
      else sh.dimH(V.p(0, 0)[0], V.p(spanM, 0)[0], V.p(0, -0.5)[1] - 4.5, `${Math.round(spanM * 1000)}`, null, 1.45, true);
      sh.heading(title, [V.p(spanM / 2, 0)[0], y0 - 26], 1.85, 'SCALE 1:40');
    };

    const bm = sc.beams;
    if (bm.B1) drawBeamL(260, 326, 'LANDING BEAM B1 (ON STAGING COLUMN)', 'col', `STAGING COL Ø${g.colDiaMm}`, `STAIR COL Ø${g.stairColDiaMm}`, bm.B1.spanM, bm.B1.armM);
    if (bm.B5) drawBeamL(525, 316, 'SECTION 14-14 (BEAM B5 AT ROOF)', 'roof', 'TOP RING BEAM / WALL', `STAIR COL Ø${g.stairColDiaMm}`, bm.B5.spanM, bm.B5.armM);
    if (bm.B3) drawBeamL(525, 224, 'LANDING BEAM B3 (ON CONE / BALCONY)', 'cone', `CONE ${Math.round(g.coneAngleDeg)}°`, `STAIR COL Ø${g.stairColDiaMm}`, bm.B3.spanM, bm.B3.armM);
    if (bm.B4) drawBeamL(740, 224, 'LANDING BEAM B4 (STAIR COL)', 'none', '', `STAIR COL Ø${g.stairColDiaMm}`, 0, bm.B4.armM);

    // 4 Beam Cross-Sections (B1, B3, B4, B5) at Bottom-Right (with true 135° seismic stirrup hooks!)
    ['SEC B1', 'SEC B3', 'SEC B4', 'SEC B5'].forEach((lbl, idx) => {
      const bx = 515 + idx * 34, by = 110;
      sh.rect(bx, by, bx + 12, by + 16, 'OUTLINE', CONCRETE);
      sh.stirrup135(bx + 1.8, by + 1.8, bx + 10.2, by + 14.2, 'REBAR2');
      [2.6, 6, 9.4].forEach((dx) => { sh.dot([bx + dx, by + 2.6], 0.45); sh.dot([bx + dx, by + 13.4], 0.45); });
      sh.text(lbl, [bx + 6, by - 4], 1.55, 'TC', 'TEXT', 0, true);
      sh.text('250x300', [bx + 6, by - 8], 1.35, 'TC');
    });

    // ---------------------------------------------------------------------
    // 5. STAIRCASE COLUMN & SLOPED FOOTING PLAN + SECTION (Bottom-Mid)
    // ---------------------------------------------------------------------
    const fsM = sc.stairFootingSizeM, ftM = sc.stairFootThickMm / 1000;
    const VFP = new CadView(sh, 290, 145, 35, 0, 0);
    VFP.rect(-fsM / 2, -fsM / 2, fsM / 2, fsM / 2, 'OUTLINE');
    VFP.circle([0, 0], 0.15, 'OUTLINE');
    VFP.rect(-0.22, -0.22, 0.22, 0.22, 'THIN');
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => VFP.line([sx * 0.22, sy * 0.22], [sx * fsM / 2, sy * fsM / 2], 'THIN'));
    sh.dimH(VFP.p(-fsM / 2, 0)[0], VFP.p(fsM / 2, 0)[0], VFP.p(0, -fsM / 2)[1] - 5, `${Math.round(fsM * 1000)}`, null, 1.5, true);
    sh.heading('FOOTING PLAN (2 NOS)', [290, 92], 1.85, 'Ø10 @ 150 C/C B/W');

    const VFS = new CadView(sh, 415, 118, 35, 0, 0);
    VFS.poly([[-fsM / 2, 0], [fsM / 2, 0], [fsM / 2, 0.15], [0.22, ftM], [-0.22, ftM], [-fsM / 2, 0.15]], 'OUTLINE', true, CONCRETE);
    VFS.rect(-fsM / 2, -0.10, fsM / 2, 0, 'THIN');
    VFS.line([-0.15, ftM], [-0.15, ftM + 1.55], 'OUTLINE');
    VFS.line([0.15, ftM], [0.15, ftM + 1.55], 'OUTLINE');
    sh.breakLine(VFS.p(-0.22, ftM + 1.55), VFS.p(0.22, ftM + 1.55), 'THIN', 1.0);
    // Footing bottom mat with compact U-hooks + distribution dots + column starter L-hooks!
    VFS.poly([[-fsM / 2 + 0.06, 0.12], [-fsM / 2 + 0.06, 0.06], [fsM / 2 - 0.06, 0.06], [fsM / 2 - 0.06, 0.12]], 'REBAR');
    for (let dx = -fsM / 2 + 0.18; dx <= fsM / 2 - 0.17; dx += 0.22) {
      if (Math.abs(dx) < 0.12) continue;
      VFS.dot([dx, 0.095], 0.34);
    }
    VFS.poly([[-0.32, 0.10], [-0.10, 0.10], [-0.10, ftM + 1.50]], 'REBAR');
    VFS.poly([[0.32, 0.10], [0.10, 0.10], [0.10, ftM + 1.50]], 'REBAR');
    for (let z = ftM + 0.05; z < ftM + 1.5; z += z < ftM + 0.6 ? 0.10 : 0.19) VFS.line([-0.11, z], [0.11, z], 'REBAR2'); // 100 at the joint, then 190
    sh.dimV(VFS.p(0, 0)[1], VFS.p(0, ftM)[1], VFS.p(-fsM / 2, 0)[0] - 5, `${sc.stairFootThickMm}`, null, 1.5);
    sh.leader(VFS.p(0.15, ftM + 1.1), [445, 168], [`Ø${g.stairColDiaMm} STAIR COL`, `${sc.stairColBars.nos}-Ø${sc.stairColBars.dia} + Ø8 @ 100/190`], 1.5, true);
    sh.heading('FOOTING & COLUMN SECTION', [415, 92], 1.85, `SCALE 1:35 • q=${sc.stairFootQ_kPa}kPa`);

    return sh;
  }

  // =========================================================================
  // SHEET 4 (DRG-04): BAR BENDING SCHEDULE (BBS) & CONCRETE/STEEL BOQ (A1)
  // =========================================================================
  function buildSheet4_BBS(des) {
    const sh = new CadSheet(3, 'WL-OHT/DRG-04', 'BAR BENDING SCHEDULE (BBS) & BOQ', 4);
    const t = des.totals, inp = des.inputs;
    sh.frame(des);

    const x0 = 22, yTop = 562;
    sh.heading(`BAR BENDING SCHEDULE (ALL ${des.bbs.length} BAR MARKS — ${inp.steelGrade})`, [310, yTop + 6], 2.6);
    const cols = [0, 32, 185, 220, 260, 325, 470, 505, 545, 588, 632];
    const hdr = ['MARK', 'STRUCTURAL ELEMENT', 'GRADE', 'DIA', 'SHAPE', 'DETAILING', 'NOS', 'CUT (m)', 'TOT (m)', 'WT (kg)'];
    const nBars = des.bbs.length, rh = Math.min(14.5, (yTop - 80) / (nBars + 1)), ic = Math.min(1, rh / 14.5 * 1.15); // rows as high as the sheet allows
    sh.rect(x0, yTop - rh, x0 + 632, yTop, 'OUTLINE');
    hdr.forEach((h, i) => sh.text(h, [x0 + (cols[i] + cols[i + 1]) / 2, yTop - rh / 2], 2.3, 'MC', 'TEXT', 0, true));

    const maxRows = nBars;
    for (let i = 0; i < maxRows; i++) {
      const b = des.bbs[i];
      const y1 = yTop - (i + 1) * rh;
      const ym = y1 - rh / 2;
      sh.rect(x0, y1 - rh, x0 + 632, y1, 'THIN');
      sh.text(b.mark, [x0 + 4, ym], 2.3, 'ML', 'TEXT', 0, true);
      sh.text(b.element.slice(0, 68), [x0 + 35, ym], 2.0, 'ML');
      sh.text(b.grade || inp.tankGrade, [x0 + 202, ym], 2.2, 'MC');
      sh.text(`Ø${b.barDiaMm}`, [x0 + 240, ym], 2.3, 'MC', 'REBAR', 0, true);
      // Vector Bar Shape Icon
      const sx = x0 + 270;
      if (b.shape === 'hoop' || b.shape === 'ring') sh.circle([sx + 22, ym], 4.2 * ic, 'REBAR');
      else if (b.shape === 'stirrup') sh.rect(sx + 10, ym - 3.5 * ic, sx + 34, ym + 3.5 * ic, 'REBAR');
      else if (b.shape === 'L-bend') sh.poly([[sx + 4, ym + 3.5 * ic], [sx + 4, ym - 3 * ic], [sx + 40, ym - 3 * ic]], 'REBAR');
      else if (b.shape === 'U-hook') sh.poly([[sx + 4, ym + 3 * ic], [sx + 4, ym - 3 * ic], [sx + 40, ym - 3 * ic], [sx + 40, ym + 3 * ic]], 'REBAR');
      else if (b.shape === 'curved') sh.poly(arcPts(sx + 22, ym - 16.4, 18, Math.PI * 0.36, Math.PI * 0.64, 12), 'REBAR');
      else if (b.shape === 'cranked') sh.poly([[sx + 4, ym - 3 * ic], [sx + 14, ym - 3 * ic], [sx + 30, ym + 3 * ic], [sx + 40, ym + 3 * ic]], 'REBAR');
      else sh.line([sx + 4, ym], [sx + 40, ym], 'REBAR');

      sh.text(b.detail.slice(0, 46), [x0 + 328, ym], 2.1, 'ML');
      sh.text(String(b.nos), [x0 + 502, ym], 2.3, 'MR');
      sh.text(b.cutLenM.toFixed(2), [x0 + 542, ym], 2.3, 'MR');
      sh.text(b.totalLenM.toFixed(1), [x0 + 585, ym], 2.3, 'MR');
      sh.text(b.weightKg.toLocaleString(), [x0 + 629, ym], 2.35, 'MR', 'LEVEL', 0, true);
    }
    cols.slice(1, -1).forEach((dx) => sh.line([x0 + dx, yTop], [x0 + dx, yTop - (maxRows + 1) * rh], 'THIN'));

    // Right Column: Dia-Wise Steel & Grade-Wise Concrete Summary
    const rx = 670;
    sh.rect(rx, 86, SW - 16, yTop, 'OUTLINE');
    sh.heading('CONCRETE & STEEL BOQ', [rx + 78, yTop - 8], 2.3);
    let cy = yTop - 28;
    sh.text('CONCRETE QUANTITIES (m3):', [rx + 6, cy], 2.0, 'ML', 'TEXT', 0, true);
    cy -= 10;
    cy = sh.lines([
      `- ${inp.tankGrade} (Container / Staging) : ${t.concM30} m3`,
      `- ${inp.foundGrade} (Annular Raft / Stair) : ${t.concM25} m3`,
      `- TOTAL STRUCTURAL RCC : ${t.totalConcM3} m3`,
      `- PCC M15 (100mm Levelling) : ${t.concPcc} m3`
    ], rx + 6, cy, 1.9, 6.2);

    cy -= 8;
    sh.line([rx + 4, cy], [SW - 20, cy], 'THIN');
    cy -= 10;
    sh.text(`DIA-WISE STEEL (${inp.steelGrade}):`, [rx + 6, cy], 2.0, 'ML', 'TEXT', 0, true);
    cy -= 10;
    const dias = Object.keys(t.diaSummary).sort((a, b) => Number(a) - Number(b));
    dias.forEach((d) => {
      const wt = t.diaSummary[d];
      sh.text(`Ø${d} mm`, [rx + 8, cy], 1.95, 'ML', 'REBAR', 0, true);
      sh.text(`${wt.toLocaleString()} kg  (${(wt / 1000).toFixed(2)} MT)`, [SW - 22, cy], 1.9, 'MR');
      cy -= 8.5;
    });
    cy -= 6;
    sh.line([rx + 4, cy], [SW - 20, cy], 'THIN');
    cy -= 10;
    sh.text(`GRAND TOTAL STEEL: ${t.totalSteelMT} MT`, [rx + 8, cy], 2.2, 'ML', 'LEVEL', 0, true);
    cy -= 8;
    sh.text(`AVERAGE STEEL RATIO: ${t.steelRatioKgPerM3} kg/m3`, [rx + 8, cy], 1.95, 'ML', 'TEXT', 0, true);
    cy -= 16;
    sh.text('IS-CODE VERIFICATION SUMMARY:', [rx + 6, cy], 1.95, 'ML', 'DIM', 0, true);
    cy -= 9;
    sh.lines([
      `- IS 3370 Crack Width w_cr: ${des.checks.maxWallCrackMm} mm (<=0.20)`,
      `- IS 1893 Two-Mass Ti / Tc: ${des.staging.twoMass.Ti_full}s / ${des.staging.twoMass.Tc_full}s`,
      `- Sloshing Wave d_max: ${des.loads.sloshingWaveM}m (FB ${des.geometry.freeboard}m)`,
      `- Hydrodynamic Pressure: ${des.checks.hydroPct}% (<=33.3% OK)`,
      `- Governing Lateral Shear: ${des.loads.governingShearKn} kN`,
      `- Raft Bearing q_stat/q_max: ${des.foundation.qStatic_kPa}/${des.foundation.qMaxSeis_kPa} kPa`,
      `- Raft Empty Uplift q_min: ${des.foundation.qMinEmpty_kPa} kPa (>=0)`,
      `- Raft One-Way Shear: ${des.foundation.tauV_raft}/${des.foundation.tauC_raft} MPa`,
      `- IS 13920 SCWB Ratio: ${des.checks.scwbRatio} (>=1.4)`
    ], rx + 6, cy, 1.65, 5.2);

    return sh;
  }

  return { buildSheet1_GA, buildSheet3_Stair, buildSheet4_BBS };
});
