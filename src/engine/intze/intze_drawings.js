/**
 * WaterLite v3.0 — True-Scale A1 CAD Construction Drawing Engine (841 x 594 mm)
 * Standard IS 3370:2021 / IS 1893 (Pt 2):2014 / IS 13920:2016 / UPJN Intze OHT Construction Sheets:
 *   Unified Vector CAD Model (CadSheet + CadView) renders 1-to-1 to BOTH:
 *     1) Ultra-crisp Zoomable A1 SVG (in-browser preview, full-screen zoom viewer & PDF report)
 *     2) Multi-Layer AutoCAD R12 DXF (all 4 A1 sheets side-by-side in paper mm, 12 standard layers)
 *
 *   Sheet 1 (DRG-01): Staging & Foundation — Half-Section / Half-Elevation + Staircase, Half Foundation /
 *                     Half Brace Plan, Raft Sec 2-2, Curtailed Raft Reinf. Plan, Found. Ring Beam L-Sec,
 *                     Brace L-Sec + Sec 3-3, Column Sec 1-1, Notes & A1 Title Block.
 *   Sheet 2 (DRG-02): Container — True-Scale Section (Inner-Face Tapered Wall, Open Crown Curb, Dense
 *                     Hoop Dots & Continuity Anchorage Hooks), Top Ring Beam Detail (135° Stirrup),
 *                     Ventilator Detail (Mesh + Trident LA), Concrete Shuttering Outline Detail,
 *                     Meridional Rebar Continuity Bending Diagram, Open-Crown Top Dome & Full-Crown
 *                     Bottom Dome Curtailment Plans, Variable-Spacing Bottom Ring Beam L-Sec + Dynamic
 *                     Sec A-A, Hinged Manhole, True ISA Steel Ladder, Pipe Fixing Section + Plan.
 *   Sheet 3 (DRG-03): External RCC Staircase — Ground / Balcony / Roof Plans (with curved wall/balcony),
 *                     Typical Flight L-Section, Complete Flights RL Schedule Table, Landing Beams
 *                     B1 / B3 / B4 / B5 (Sec 14-14) L-Sections + Cross-Sections, Footing Plan & Section.
 *   Sheet 4 (DRG-04): Bar Bending Schedule (BBS) with Bar Shapes, Dia-wise Steel & Grade-wise Concrete BOQ.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.IntzeDrawings = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SW = 841.0; // A1 landscape width (mm)
  const SH = 594.0; // A1 landscape height (mm)
  const GAP = 100.0;
  const SCALES = [5, 10, 12, 15, 20, 25, 30, 35, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400];

  const LAYERS = {
    FRAME:   { aci: 7, col: '#0f172a', sw: 0.72, dash: '',              ltype: 'CONTINUOUS', dxfW: 0 },
    OUTLINE: { aci: 7, col: '#0f172a', sw: 0.28, dash: '',              ltype: 'CONTINUOUS', dxfW: 0 },
    THIN:    { aci: 7, col: '#334155', sw: 0.20, dash: '',              ltype: 'CONTINUOUS', dxfW: 0 },
    HIDDEN:  { aci: 8, col: '#64748b', sw: 0.20, dash: '2.2,1.2',       ltype: 'DASHED',     dxfW: 0 },
    CENTER:  { aci: 8, col: '#64748b', sw: 0.16, dash: '5,1.5,1.2,1.5', ltype: 'CENTER',     dxfW: 0 },
    HATCH:   { aci: 8, col: '#94a3b8', sw: 0.14, dash: '',              ltype: 'CONTINUOUS', dxfW: 0 },
    REBAR:   { aci: 1, col: '#dc2626', sw: 0.48, dash: '',              ltype: 'CONTINUOUS', dxfW: 0.20 },
    REBAR2:  { aci: 1, col: '#dc2626', sw: 0.26, dash: '',              ltype: 'CONTINUOUS', dxfW: 0.11 },
    DIM:     { aci: 5, col: '#1d4ed8', sw: 0.18, dash: '',              ltype: 'CONTINUOUS', dxfW: 0 },
    TEXT:    { aci: 7, col: '#0f172a', sw: 0.22, dash: '',              ltype: 'CONTINUOUS', dxfW: 0 },
    WATER:   { aci: 4, col: '#0284c7', sw: 0.24, dash: '4,2',           ltype: 'DASHED',     dxfW: 0 },
    LEVEL:   { aci: 3, col: '#15803d', sw: 0.24, dash: '',              ltype: 'CONTINUOUS', dxfW: 0 }
  };

  // Pure 7-bit ASCII sanitizer for AC1009 (R12) AutoCAD DXF (prevents UTF-8 mojibake like â€” / â€¢!)
  function dxfAscii(str) {
    return String(str == null ? '' : str)
      .replace(/[\r\n]+/g, ' ')
      .replace(/Ø/g, '%%c')
      .replace(/°/g, '%%d')
      .replace(/±/g, '%%p')
      .replace(/[—–]/g, '-')
      .replace(/•/g, '|')
      .replace(/×/g, 'x')
      .replace(/²/g, '2')
      .replace(/³/g, '3')
      .replace(/≤/g, '<=')
      .replace(/≥/g, '>=')
      .replace(/→/g, '->')
      .replace(/[^\x20-\x7E]/g, '');
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const tw = (s, h) => String(s || '').length * h * 0.62;
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const ord = (k) => `${k}${(k % 100 >= 10 && k % 100 <= 20) ? 'TH' : ({ 1: 'ST', 2: 'ND', 3: 'RD' }[k % 10] || 'TH')}`;

  function fitScale(realW, realH, boxW, boxH) {
    for (const s of SCALES) {
      if ((realW * 1000) / s <= boxW && (realH * 1000) / s <= boxH) return s;
    }
    return SCALES[SCALES.length - 1];
  }

  function arcPts(cx, cy, r, a0, a1, n = 36) {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return pts;
  }

  // =========================================================================
  // UNIFIED A1 VECTOR CAD SHEET & SCALED VIEW (1-to-1 SVG + AutoCAD R12 DXF)
  // =========================================================================
  class CadSheet {
    constructor(index, drgNo, title, totalSheets = 4) {
      this.index = index;
      this.ox = index * (SW + GAP);
      this.drgNo = drgNo;
      this.title = title;
      this.totalSheets = totalSheets;
      this.ents = [];
      this.dots = [];
    }

    line(p, q, layer = 'OUTLINE') {
      this.ents.push({ t: 'L', p, q, layer });
    }

    poly(pts, layer = 'OUTLINE', closed = false, fill = '') {
      if (!pts || pts.length < 2) return;
      this.ents.push({ t: 'P', pts, closed, layer, fill });
    }

    rect(x1, y1, x2, y2, layer = 'OUTLINE', fill = '') {
      this.poly([[x1, y1], [x2, y1], [x2, y2], [x1, y2]], layer, true, fill);
    }

    // Zig-zag concrete break line between p and q
    breakLine(p, q, layer = 'THIN', amp = 1.4) {
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const L = Math.hypot(dx, dy);
      if (L < 2) { this.line(p, q, layer); return; }
      const ux = dx / L, uy = dy / L;
      const nx = -uy, ny = ux;
      const m = [p[0] + dx * 0.5, p[1] + dy * 0.5];
      const z = Math.min(1.6, L * 0.14);
      this.poly([
        p,
        [m[0] - ux * z, m[1] - uy * z],
        [m[0] - ux * z * 0.35 + nx * amp, m[1] - uy * z * 0.35 + ny * amp],
        [m[0] + ux * z * 0.35 - nx * amp, m[1] + uy * z * 0.35 - ny * amp],
        [m[0] + ux * z, m[1] + uy * z],
        q
      ], layer, false);
    }

    // Closed rectangular stirrup with IS 13920 135-degree seismic hooks starting directly from top-left corner edges
    stirrup135(x1, y1, x2, y2, layer = 'REBAR2') {
      const lx = Math.min(x1, x2), rx = Math.max(x1, x2);
      const by = Math.min(y1, y2), ty = Math.max(y1, y2);
      this.rect(lx, by, rx, ty, layer);
      const off = Math.max(0.55, Math.min(1.1, Math.min(rx - lx, ty - by) * 0.12));
      const hk = Math.max(1.2, Math.min(2.8, Math.min(rx - lx, ty - by) * 0.26));
      this.line([lx, ty - off], [lx + hk * 0.78, ty - off - hk * 0.78], layer);
      this.line([lx + off, ty], [lx + off + hk * 0.78, ty - hk * 0.78], layer);
    }

    // Aligned (rotated) dimension between p1 and p2 offset along left normal by offMm
    dimAligned(p1, p2, offMm, label, h = 1.6, flipText = false) {
      const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
      const L = Math.hypot(dx, dy);
      if (L < 0.2) return;
      const ux = dx / L, uy = dy / L;
      const nx = -uy, ny = ux;
      const sgn = offMm >= 0 ? 1 : -1;
      const d1 = [p1[0] + nx * offMm, p1[1] + ny * offMm];
      const d2 = [p2[0] + nx * offMm, p2[1] + ny * offMm];
      if (Math.abs(offMm) > 0.3) {
        this.line(p1, [d1[0] + nx * sgn * 0.9, d1[1] + ny * sgn * 0.9], 'DIM');
        this.line(p2, [d2[0] + nx * sgn * 0.9, d2[1] + ny * sgn * 0.9], 'DIM');
      }
      this.line(d1, d2, 'DIM');
      // 45-deg tick marks aligned to segment
      const t = 0.65;
      [d1, d2].forEach((dp) => {
        this.line([dp[0] - (ux + nx) * t, dp[1] - (uy + ny) * t], [dp[0] + (ux + nx) * t, dp[1] + (uy + ny) * t], 'DIM');
      });
      let rot = (Math.atan2(uy, ux) * 180) / Math.PI;
      let tnx = nx, tny = ny;
      if (rot > 90 || rot <= -90) {
        rot += 180;
        tnx = -nx;
        tny = -ny;
      }
      if (flipText) { tnx = -tnx; tny = -tny; }
      const mid = [(d1[0] + d2[0]) / 2 + tnx * (h * 0.65 + 0.5), (d1[1] + d2[1]) / 2 + tny * (h * 0.65 + 0.5)];
      this.text(label, mid, h, 'MC', 'DIM', rot);
    }

    // Circular angle arc dimension (angles in degrees, standard CCW math convention)
    dimArc(cx, cy, rMm, a1Deg, a2Deg, label, h = 1.55) {
      const a1 = (a1Deg * Math.PI) / 180, a2 = (a2Deg * Math.PI) / 180;
      this.poly(arcPts(cx, cy, rMm, a1, a2, 16), 'DIM', false);
      const am = (a1 + a2) / 2;
      this.text(label, [cx + (rMm + 2.4) * Math.cos(am), cy + (rMm + 2.4) * Math.sin(am)], h, 'MC', 'DIM');
    }

    // Multi-prong / forked leader pointing from multiple points to a single elbow + label
    forkLeader(pts, elbow, label, h = 1.6, right = true, arrow = true) {
      const rows = Array.isArray(label) ? label : [label];
      const wMax = Math.max(...rows.map((r) => tw(r, h))) + 3.0;
      const ex = right ? Math.min(elbow[0], SW - 12 - wMax) : Math.max(elbow[0], 12 + wMax);
      const q2 = [ex, elbow[1]];
      pts.forEach((p) => {
        this.line(p, q2, 'DIM');
        if (arrow) {
          const dx = q2[0] - p[0], dy = q2[1] - p[1], L = Math.hypot(dx, dy) || 1;
          const ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
          this.poly([p, [p[0] + ux * 1.4 + nx * 0.45, p[1] + uy * 1.4 + ny * 0.45], [p[0] + ux * 1.4 - nx * 0.45, p[1] + uy * 1.4 - ny * 0.45]], 'DIM', true);
        }
      });
      this.line(q2, [q2[0] + (right ? 2.8 : -2.8), q2[1]], 'DIM');
      rows.forEach((r, i) => {
        this.text(r, [q2[0] + (right ? 3.4 : -3.4), q2[1] - i * h * 1.45], h, right ? 'ML' : 'MR', 'TEXT');
      });
    }

    // Section cut symbol (A -- A)
    sectionCut(x, yTop, yBot, label = 'A', dir = -1) {
      this.line([x, yBot], [x, yTop], 'CENTER');
      [yTop, yBot].forEach((y) => {
        this.line([x, y], [x + dir * 3.5, y], 'OUTLINE');
        this.poly([[x + dir * 3.5, y], [x + dir * 1.2, y + 1.1], [x + dir * 1.2, y - 1.1]], 'OUTLINE', true, '#0f172a');
        this.text(label, [x + dir * 5.2, y], 2.2, 'MC', 'TEXT', 0, true);
      });
    }

    circle(c, r, layer = 'OUTLINE') {
      this.ents.push({ t: 'C', c, r, layer });
    }

    dot(c, r = 0.48, layer = 'REBAR') {
      this.dots.push([c, r]);
      this.ents.push({ t: 'D', c, r, layer });
    }

    // Lightweight vector diagonal hatch lines inside simple bounding box / polygon
    hatchRect(x1, y1, x2, y2, step = 2.6, layer = 'HATCH') {
      const lx = Math.min(x1, x2), rx = Math.max(x1, x2);
      const by = Math.min(y1, y2), ty = Math.max(y1, y2);
      const w = rx - lx, h = ty - by;
      if (w < 0.5 || h < 0.5) return;
      for (let d = -h; d < w; d += step) {
        const ax = lx + Math.max(0, d);
        const ay = by + Math.max(0, -d);
        const bx = lx + Math.min(w, d + h);
        const by2 = by + Math.min(h, w - d);
        if (bx > ax + 0.1 && by2 > ay + 0.1) this.line([ax, ay], [bx, by2], layer);
      }
    }

    text(s, p, h = 2.1, align = 'ML', layer = 'TEXT', rot = 0, bold = false) {
      this.ents.push({ t: 'T', s: String(s == null ? '' : s), p, h, align, layer, rot, bold });
    }

    lines(rows, x, y, h = 2.0, step = null, align = 'ML', bold = false) {
      const st = step || h * 1.55;
      rows.forEach((r, i) => this.text(r, [x, y - i * st], h, align, 'TEXT', 0, bold));
      return y - rows.length * st;
    }

    heading(s, p, h = 2.8, sub = '') {
      this.text(s, p, h, 'BC', 'TEXT', 0, true);
      const w = Math.max(18, tw(s, h) * 1.06);
      this.line([p[0] - w / 2, p[1] - 0.8], [p[0] + w / 2, p[1] - 0.8], 'THIN');
      if (sub) this.text(sub, [p[0], p[1] - 1.7], h * 0.65, 'TC', 'TEXT', 0, false);
    }

    dimH(x1, x2, y, label, yFrom = null, h = 1.85, below = false) {
      if (yFrom !== null) {
        const ext = y > yFrom ? 1.1 : -1.1;
        this.line([x1, yFrom], [x1, y + ext], 'DIM');
        this.line([x2, yFrom], [x2, y + ext], 'DIM');
      }
      this.line([x1, y], [x2, y], 'DIM');
      [x1, x2].forEach((x) => this.line([x - 0.7, y - 0.7], [x + 0.7, y + 0.7], 'DIM'));
      const span = Math.abs(x2 - x1);
      if (tw(label, h) > span - 0.8 && span < 14) {
        this.text(label, [Math.min(x1, x2) - 0.9, y + (below ? -1.8 : 1.8)], h, below ? 'TR' : 'BR', 'DIM');
      } else {
        this.text(label, [(x1 + x2) / 2, y + (below ? -0.9 : 0.9)], h, below ? 'TC' : 'BC', 'DIM');
      }
    }

    dimV(y1, y2, x, label, xFrom = null, h = 1.85) {
      if (xFrom !== null) {
        const ext = x > xFrom ? 1.1 : -1.1;
        this.line([xFrom, y1], [x + ext, y1], 'DIM');
        this.line([xFrom, y2], [x + ext, y2], 'DIM');
      }
      this.line([x, y1], [x, y2], 'DIM');
      [y1, y2].forEach((y) => this.line([x - 0.7, y - 0.7], [x + 0.7, y + 0.7], 'DIM'));
      this.text(label, [x - 1.0, (y1 + y2) / 2], h, 'BC', 'DIM', 90);
    }

    level(x, y, label, left = false, h = 1.85, below = false) {
      const s = 1.5;
      this.poly([[x, y], [x - s, y + s * 1.5], [x + s, y + s * 1.5]], 'LEVEL', true);
      this.line([x - (left ? 8 : 0), y], [x + (left ? 0 : 8), y], 'LEVEL');
      const al = below ? (left ? 'TR' : 'TL') : (left ? 'BR' : 'BL');
      this.text(label, [x + (left ? -2.2 : 2.2), y + (below ? -0.7 : 0.7)], h, al, 'LEVEL');
    }

    leader(p, q, label, h = 1.85, right = true, ring = 0.4) {
      const rows = Array.isArray(label) ? label : [label];
      const wMax = Math.max(...rows.map((r) => tw(r, h))) + 3.5;
      const qx = right ? Math.min(q[0], SW - 12 - wMax) : Math.max(q[0], 12 + wMax);
      const q2 = [qx, q[1]];
      const L = dist(p, q2);
      const e = L > ring ? [p[0] + ((q2[0] - p[0]) * ring) / L, p[1] + ((q2[1] - p[1]) * ring) / L] : p;
      this.line(e, q2, 'DIM');
      this.circle(p, ring, 'DIM');
      this.line(q2, [q2[0] + (right ? 2.4 : -2.4), q2[1]], 'DIM');
      rows.forEach((r, i) => {
        this.text(r, [q2[0] + (right ? 3.0 : -3.0), q2[1] - i * h * 1.5], h, right ? 'ML' : 'MR', 'TEXT');
      });
    }

    frame(des) {
      const g = des.geometry, inp = des.inputs;
      this.rect(0, 0, SW, SH, 'THIN');
      this.rect(10, 10, SW - 10, SH - 10, 'FRAME');
      const x0 = SW - 10 - 192, y0 = 10, w = 192;
      this.rect(x0, y0, x0 + w, y0 + 62, 'FRAME');
      [50, 38, 26, 14].forEach((dy) => this.line([x0, y0 + dy], [x0 + w, y0 + dy], 'THIN'));
      this.text('WATER SUPPLY SCHEME — WATERLITE v3.0', [x0 + w / 2, y0 + 56], 2.9, 'MC', 'TEXT', 0, true);
      this.text(`${des.tankName}: R.C.C. INTZE TANK ${inp.capKl} KL ON ${g.stagingM} m STAGING`, [x0 + w / 2, y0 + 44], 2.4, 'MC');
      this.text(this.title, [x0 + w / 2, y0 + 32], 3.0, 'MC', 'TEXT', 0, true);
      this.text(`DRG. NO. ${this.drgNo}`, [x0 + 3, y0 + 20], 2.3, 'ML', 'TEXT', 0, true);
      this.text(`RCC ${des.totals.totalConcM3} m3 | STEEL ${des.totals.totalSteelMT} MT`, [x0 + w - 3, y0 + 20], 2.1, 'MR', 'LEVEL', 0, true);
      this.text('ALL DIMENSIONS IN mm, LEVELS IN m ABOVE MGL; SCALES AS SHOWN', [x0 + 3, y0 + 8], 1.9, 'ML');
      this.text(`Sheet ${this.index + 1} of ${this.totalSheets}`, [x0 + w - 3, y0 + 8], 2.2, 'MR', 'TEXT', 0, true);
      this.text('IS 3370:2021 • IS 1893 (Pt 2):2014 • IS 13920:2016 • IS 456:2000 — To be verified & signed by Structural Engineer before construction.', [14, 13.5], 2.1, 'ML', 'TEXT', 0, true);
    }

    toSVG() {
      const parts = [
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SW} ${SH}" width="100%" style="background:#ffffff;border:1px solid #cbd5e1;border-radius:6px;display:block;font-family:'Segoe UI',Arial,sans-serif">`,
        `<rect x="0" y="0" width="${SW}" height="${SH}" fill="#ffffff"/>`
      ];
      const ty = (y) => SH - y;
      const anchorMap = { L: 'start', C: 'middle', R: 'end' };
      const baseMap = { T: 'hanging', M: 'central', B: 'alphabetic' };

      for (const e of this.ents) {
        const ls = LAYERS[e.layer] || LAYERS.OUTLINE;
        const dash = ls.dash ? ` stroke-dasharray="${ls.dash}"` : '';
        const capJoin = (e.layer === 'REBAR' || e.layer === 'REBAR2') ? ' stroke-linecap="round" stroke-linejoin="round"' : '';
        if (e.t === 'L') {
          parts.push(`<line x1="${e.p[0].toFixed(2)}" y1="${ty(e.p[1]).toFixed(2)}" x2="${e.q[0].toFixed(2)}" y2="${ty(e.q[1]).toFixed(2)}" stroke="${ls.col}" stroke-width="${ls.sw}"${capJoin}${dash}/>`);
        } else if (e.t === 'P') {
          const ps = e.pts.map((pt) => `${pt[0].toFixed(2)},${ty(pt[1]).toFixed(2)}`).join(' ');
          const tag = e.closed ? 'polygon' : 'polyline';
          const fillAttr = e.closed && e.fill ? e.fill : 'none';
          parts.push(`<${tag} points="${ps}" fill="${fillAttr}" stroke="${ls.col}" stroke-width="${ls.sw}"${capJoin}${dash}/>`);
        } else if (e.t === 'C') {
          parts.push(`<circle cx="${e.c[0].toFixed(2)}" cy="${ty(e.c[1]).toFixed(2)}" r="${e.r.toFixed(2)}" fill="none" stroke="${ls.col}" stroke-width="${ls.sw}"${dash}/>`);
        } else if (e.t === 'D') {
          parts.push(`<circle cx="${e.c[0].toFixed(2)}" cy="${ty(e.c[1]).toFixed(2)}" r="${e.r.toFixed(2)}" fill="${ls.col}" stroke="none"/>`);
        } else if (e.t === 'T') {
          const x = e.p[0], y = ty(e.p[1]);
          const anch = anchorMap[e.align[1]] || 'start';
          const base = baseMap[e.align[0]] || 'central';
          const wt = e.bold ? ' font-weight="700"' : '';
          const tr = Math.abs(e.rot) > 0.1 ? ` transform="rotate(${(-e.rot).toFixed(1)} ${x.toFixed(2)} ${y.toFixed(2)})"` : '';
          parts.push(`<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-size="${(e.h * 1.05).toFixed(2)}" fill="${ls.col}" text-anchor="${anch}" dominant-baseline="${base}"${wt}${tr}>${esc(e.s)}</text>`);
        }
      }
      parts.push('</svg>');
      return parts.join('\n');
    }

    appendToDXF(out) {
      const ox = this.ox;
      const line = (lyr, x1, y1, x2, y2) => out.push('0', 'LINE', '8', lyr, '10', (ox + x1).toFixed(2), '20', y1.toFixed(2), '30', '0', '11', (ox + x2).toFixed(2), '21', y2.toFixed(2), '31', '0');
      // Constant-width AutoCAD R12 POLYLINE (renders bold solid steel bar thickness with mitered bends!)
      const thickPoly = (lyr, pts, closed, w) => {
        if (!pts || pts.length < 2) return;
        const ws = w.toFixed(2);
        out.push('0', 'POLYLINE', '8', lyr, '66', '1', '10', '0', '20', '0', '30', '0', '70', closed ? '1' : '0', '40', ws, '41', ws);
        for (let i = 0; i < pts.length; i++) {
          out.push('0', 'VERTEX', '8', lyr, '10', (ox + pts[i][0]).toFixed(2), '20', pts[i][1].toFixed(2), '30', '0', '40', ws, '41', ws);
        }
        out.push('0', 'SEQEND', '8', lyr);
      };
      // True 100% round filled circle AutoCAD R12 DONUT (closed 2-arc POLYLINE, ID=0, OD=2r — zero square corners at any zoom!)
      const donut = (lyr, cx, cy, r) => {
        const half = r * 0.5;
        const ws = r.toFixed(3);
        out.push('0', 'POLYLINE', '8', lyr, '66', '1', '10', '0', '20', '0', '30', '0', '70', '1', '40', ws, '41', ws);
        out.push('0', 'VERTEX', '8', lyr, '10', (cx - half).toFixed(3), '20', cy.toFixed(3), '30', '0', '40', ws, '41', ws, '42', '1.0');
        out.push('0', 'VERTEX', '8', lyr, '10', (cx + half).toFixed(3), '20', cy.toFixed(3), '30', '0', '40', ws, '41', ws, '42', '1.0');
        out.push('0', 'SEQEND', '8', lyr);
      };
      const hMap = { L: 0, C: 1, R: 2 };
      const vMap = { B: 1, M: 2, T: 3 };
      for (const e of this.ents) {
        const dxfW = (LAYERS[e.layer] && LAYERS[e.layer].dxfW) || 0;
        if (e.t === 'L') {
          if (dxfW > 0) thickPoly(e.layer, [e.p, e.q], false, dxfW);
          else line(e.layer, e.p[0], e.p[1], e.q[0], e.q[1]);
        } else if (e.t === 'P') {
          if (e.closed && e.fill === '#0f172a' && e.pts.length === 3) {
            // Solid filled section-cut arrow triangle in AutoCAD
            out.push(
              '0', 'SOLID', '8', e.layer,
              '10', (ox + e.pts[0][0]).toFixed(2), '20', e.pts[0][1].toFixed(2), '30', '0',
              '11', (ox + e.pts[1][0]).toFixed(2), '21', e.pts[1][1].toFixed(2), '31', '0',
              '12', (ox + e.pts[2][0]).toFixed(2), '22', e.pts[2][1].toFixed(2), '32', '0',
              '13', (ox + e.pts[2][0]).toFixed(2), '23', e.pts[2][1].toFixed(2), '33', '0'
            );
          } else if (dxfW > 0) {
            thickPoly(e.layer, e.pts, e.closed, dxfW);
          } else {
            for (let i = 0; i < e.pts.length - 1; i++) line(e.layer, e.pts[i][0], e.pts[i][1], e.pts[i + 1][0], e.pts[i + 1][1]);
            if (e.closed && e.pts.length > 2) line(e.layer, e.pts[e.pts.length - 1][0], e.pts[e.pts.length - 1][1], e.pts[0][0], e.pts[0][1]);
          }
        } else if (e.t === 'C') {
          out.push('0', 'CIRCLE', '8', e.layer, '10', (ox + e.c[0]).toFixed(2), '20', e.c[1].toFixed(2), '30', '0', '40', e.r.toFixed(2));
        } else if (e.t === 'D') {
          // 100% mathematically round solid rebar cross-section dot (AutoCAD R12 DONUT)
          donut(e.layer, ox + e.c[0], e.c[1], e.r);
        } else if (e.t === 'T') {
          const clean = dxfAscii(e.s);
          if (!clean) continue;
          const ha = hMap[e.align[1]] || 0;
          const va = vMap[e.align[0]] || 0;
          const px = (ox + e.p[0]).toFixed(2);
          const py = e.p[1].toFixed(2);
          out.push('0', 'TEXT', '8', e.layer, '10', px, '20', py, '30', '0', '40', e.h.toFixed(2), '1', clean);
          if (Math.abs(e.rot || 0) > 0.1) out.push('50', (e.rot || 0).toFixed(1));
          if (ha !== 0 || va !== 0) {
            out.push('72', String(ha), '11', px, '21', py, '31', '0', '73', String(va));
          }
        }
      }
    }
  }

  class CadView {
    constructor(sh, x0, y0, scale, X0 = 0, Z0 = 0, flipX = false) {
      this.sh = sh;
      this.x0 = x0;
      this.y0 = y0;
      this.s = scale;
      this.X0 = X0;
      this.Z0 = Z0;
      this.flipX = flipX;
      this.k = 1000.0 / scale; // paper mm per real metre
    }
    p(X, Z) {
      const dx = (X - this.X0) * this.k;
      return [this.x0 + (this.flipX ? -dx : dx), this.y0 + (Z - this.Z0) * this.k];
    }
    line(a, b, lyr = 'OUTLINE') { this.sh.line(this.p(a[0], a[1]), this.p(b[0], b[1]), lyr); }
    breakLine(a, b, lyr = 'THIN', amp = 1.4) { this.sh.breakLine(this.p(a[0], a[1]), this.p(b[0], b[1]), lyr, amp); }
    poly(pts, lyr = 'OUTLINE', closed = false, fill = '') { this.sh.poly(pts.map((q) => this.p(q[0], q[1])), lyr, closed, fill); }
    rect(x1, z1, x2, z2, lyr = 'OUTLINE', hatchOrFill = false) {
      const a = this.p(x1, z1), b = this.p(x2, z2);
      if (hatchOrFill === true) this.sh.hatchRect(a[0], a[1], b[0], b[1], 2.4);
      this.sh.rect(a[0], a[1], b[0], b[1], lyr, typeof hatchOrFill === 'string' ? hatchOrFill : '');
    }
    stirrup135(x1, z1, x2, z2, lyr = 'REBAR2') {
      const a = this.p(x1, z1), b = this.p(x2, z2);
      this.sh.stirrup135(a[0], a[1], b[0], b[1], lyr);
    }
    circle(c, rM, lyr = 'OUTLINE') { this.sh.circle(this.p(c[0], c[1]), rM * this.k, lyr); }
    dot(c, rMm = 0.45) { this.sh.dot(this.p(c[0], c[1]), rMm); }
  }

  // =========================================================================
  // EXACT REAL-METRE INTZE CONTAINER & RAFT GEOMETRY (SINGLE MERGED OUTLINE)
  // =========================================================================
  function getLevelsAndShapes(des) {
    const g = des.geometry, inp = des.inputs;
    const R = g.D_in / 2;
    const r0 = g.D0 / 2;
    const al = (g.coneAngleDeg * Math.PI) / 180;
    const sa = Math.sin(al), ta = Math.tan(al);
    const t1 = g.tTopDome / 1000, t1e = g.tTopDomeEdge / 1000;
    const t2 = g.tBotDome / 1000, t2e = g.tBotDomeEdge / 1000;
    const edgeTop = g.topDomeEdgeBandMm / 1000;
    const edgeBot = g.botDomeEdgeBandMm / 1000;
    const b1 = g.topRingW / 1000, d1b = g.topRingD / 1000;
    const twTop = g.tWallTop / 1000, twBot = g.tWallBot / 1000;
    const balW = g.balcW, balT = g.balcThickMm / 1000;
    const tCone = ((g.tConeTop + g.tConeBot) / 2) / 1000;
    const b3 = g.botRingW / 1000, d3 = g.botRingD / 1000;
    const bF = g.foundRingW / 1000, dF = g.foundRingD / 1000;
    const tRaft = g.raftThickMm / 1000, teRaft = g.raftEdgeThickMm / 1000;

    // Crown ventilator opening radius (750mm standard for D>=6m, scaled down gently for tiny tanks)
    const rVent = Math.min(0.75, Math.max(0.35, R * 0.22));
    const curbW = 0.20, curbH = 0.20;
    const rCurbOut = rVent + curbW;

    // Real levels above MGL (0.00 m)
    const raftBot = -inp.foundingFromMadeUpM;
    const fBeamTop = raftBot + Math.max(tRaft, dF);
    const B3_bot = g.stagingM - d3;
    const LWL = g.stagingM;
    const B2_top = g.rlBalconyM;
    const coneTop = B2_top - balT;
    const wallTop = g.rlRoofM - d1b;
    const B1_top = g.rlRoofM;
    const FSL = B1_top - g.freeboard;
    const crownTop = B1_top + g.hTopDome;

    // Plumb OUTER face of cylindrical wall (xOuterWall constant!), INNER face tapers inward from twTop to twBot!
    const xOuterWall = R + twTop;
    const xInnerWallBot = xOuterWall - twBot; // inner water face at bottom of cylindrical wall
    const xB1Out = R + Math.max(b1, twTop);   // Top Ring Beam projects outward by (b1 - twTop) e.g. 50mm
    const zTaper = Math.min(wallTop - 0.25, Math.max(B2_top + 0.5, wallTop - g.zConstM));
    const xBalcOut = xOuterWall + balW;

    // Top dome sphere (inner surface radius Rb1, center zc1)
    const Rb1 = (R * R + g.hTopDome * g.hTopDome) / (2 * g.hTopDome);
    const zc1 = B1_top + g.hTopDome - Rb1;
    const th1 = Math.asin(Math.min(0.98, R / Rb1));
    const thVent = Math.asin(Math.min(0.95, rVent / Rb1));
    const Ru = Rb1 + t1;
    const thCurbOut = Math.asin(Math.min(0.95, rCurbOut / Ru));
    const zVentIn = zc1 + Rb1 * Math.cos(thVent);
    const zCurbTop = zVentIn + curbH;

    // Bottom dome sphere (water face radius Rb2, center zc2)
    const Rb2 = (r0 * r0 + g.hBotDome * g.hBotDome) / (2 * g.hBotDome);
    const zc2 = LWL + g.hBotDome - Rb2;
    const th2 = Math.asin(Math.min(0.98, Math.max(0.1, (r0 - 0.07) / Rb2)));
    // Exact flat 140mm horizontal valley seat height where bottom dome water face meets r0 - 0.07
    const zValley = zc2 + Rb2 * Math.cos(th2);

    // Conical wall exact coordinates (inner face from [xInnerWallBot, B2_top - 0.026] to [r0 + 0.07, zValley])
    const xo3 = r0 + b3 / 2, xi3 = r0 - b3 / 2;
    const xConeInTop = xInnerWallBot;
    const zConeInTop = B2_top - 0.026;
    const xConeInBot = r0 + 0.07;
    const zConeInBot = zValley;
    const coneDx = Math.max(0.3, xConeInTop - xConeInBot);
    const coneDz = Math.max(0.4, zConeInTop - zConeInBot);
    const coneLen = Math.hypot(coneDx, coneDz);
    const coneSlopeRad = Math.atan2(coneDz, coneDx);
    const coneNx = coneDz / coneLen;   // outward unit normal x (+right)
    const coneNz = -coneDx / coneLen;  // outward unit normal z (-down)
    // Outer face line passes through (xConeInTop + coneNx*tCone, zConeInTop + coneNz*tCone) with slope coneSlopeRad
    const xConeOutRef = xConeInTop + coneNx * tCone;
    const zConeOutRef = zConeInTop + coneNz * tCone;
    const xConeOutAtBalc = Math.min(xBalcOut - 0.15, xConeOutRef - (zConeOutRef - coneTop) / Math.tan(coneSlopeRad));
    const zConeOutAtB3 = Math.max(B3_bot + 0.18, zConeOutRef - (xConeOutRef - xo3) * Math.tan(coneSlopeRad));

    // Merged single continuous concrete half-section outline (r >= 0) — Standard Intze profile!
    const out = [];
    // 1. Crown curb top & outer drop to top dome extrados
    out.push([rVent, zCurbTop], [rCurbOut, zCurbTop]);
    // 2. Top dome extrados from crown curb outer edge to top ring beam (flat horizontal top on 50mm outward beam step!)
    const ae = Math.asin(Math.min(0.98, xOuterWall / Ru));
    const zTopBeamExt = zc1 + Ru * Math.cos(ae);
    for (let i = 0; i <= 36; i++) {
      const a = thCurbOut + ((ae - thCurbOut) * i) / 36;
      out.push([Ru * Math.sin(a), zc1 + Ru * Math.cos(a)]);
    }
    // 3. Top Ring Beam (flat horizontal outward 50mm step) + Plumb Vertical Wall outer face + Balcony
    out.push([xB1Out, zTopBeamExt], [xB1Out, wallTop], [xOuterWall, wallTop]);
    out.push([xOuterWall, B2_top], [xBalcOut, B2_top], [xBalcOut, coneTop], [xConeOutAtBalc, coneTop]);
    // 4. Conical Wall outer face down to Bottom Ring Girder
    out.push([xo3, zConeOutAtB3], [xo3, B3_bot], [xi3, B3_bot]);
    // 5. Bottom dome soffit (haunch thickened t2e -> t2 over edgeBot) from xi3 up to C/L
    const soff2 = [];
    for (let i = 0; i <= 36; i++) {
      const a = th2 * (1 - i / 36);
      const ex = (t2e - t2) * Math.max(0, 1 - (Rb2 * (th2 - a)) / Math.max(0.2, edgeBot));
      const rr = Rb2 - t2 - ex;
      const x = rr * Math.sin(a);
      if (x <= xi3 + 0.01) soff2.push([x, zc2 + rr * Math.cos(a)]);
    }
    const zBotDomeSoffAtB3 = soff2.length ? soff2[0][1] : LWL - t2e;
    if (soff2.length) {
      out.push([xi3, zBotDomeSoffAtB3]);
      soff2.forEach((pt) => out.push(pt));
    }
    // 6. Bottom dome water face from C/L down to valley seat at r0 - 0.07
    for (let i = 0; i <= 36; i++) {
      const a = (th2 * i) / 36;
      out.push([Rb2 * Math.sin(a), zc2 + Rb2 * Math.cos(a)]);
    }
    // 7. Valley seat (140mm) + Conical wall inner face + Tapered inner wall face + Straight upper inner wall
    out.push([xConeInBot, zConeInBot], [xConeInTop, zConeInTop], [xInnerWallBot, B2_top], [R, zTaper], [R, wallTop]);
    // 8. Top dome soffit (haunch thickened t1e -> t1 over edgeTop) from R up to ventilator curb rVent
    for (let i = 0; i <= 36; i++) {
      const a = th1 - ((th1 - thVent) * i) / 36;
      const ex = (t1e - t1) * Math.max(0, 1 - (Rb1 * (th1 - a)) / Math.max(0.2, edgeTop));
      const rr = Rb1 - ex;
      out.push([rr * Math.sin(a), Math.max(wallTop, zc1 + rr * Math.cos(a))]);
    }
    out.push([rVent, zVentIn]);

    // Brace tier levels (c/c)
    const braceZ = [];
    const spanStag = B3_bot - fBeamTop;
    for (let i = 1; i <= g.nBraceTiers; i++) {
      braceZ.push(fBeamTop + (spanStag * i) / (g.nBraceTiers + 1));
    }

    return {
      R, r0, al, sa, ta, t1, t1e, t2, t2e, edge: edgeTop, edgeTop, edgeBot,
      b1, d1b, twTop, twBot, balW, balT, tCone, b3, d3, bF, dF, tRaft, teRaft,
      rVent, curbW, curbH, rCurbOut, zVentIn, zCurbTop, thVent, thCurbOut, Ru,
      xOuterWall, xInnerWallBot, xB1Out, xBalcOut,
      xo3, xi3, xConeInTop, zConeInTop, xConeInBot, zConeInBot, coneDx, coneDz, coneLen, coneSlopeRad, coneNx, coneNz,
      xConeOutAtBalc, zConeOutAtB3, zBotDomeSoffAtB3,
      raftBot, fBeamTop, B3_bot, LWL, zValley, coneTop, B2_top, wallTop, B1_top, zTopBeamExt, FSL, crownTop,
      Rb1, zc1, th1, Rb2, zc2, th2, zTaper, out, braceZ
    };
  }

  // Helper: Raft polygon on side sgn (+1 or -1)
  function raftPoly(des, s, sgn = 1) {
    const g = des.geometry;
    const Ro = g.raftOuterD / 2, Ri = g.raftInnerD / 2, r0 = s.r0, bF = s.bF, zb = s.raftBot;
    return [
      [sgn * Ro, zb], [sgn * Ri, zb], [sgn * Ri, zb + s.teRaft],
      [sgn * (r0 - bF / 2), zb + s.tRaft], [sgn * (r0 + bF / 2), zb + s.tRaft],
      [sgn * Ro, zb + s.teRaft]
    ];
  }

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
    const stairOutX = s.R + s.balW + 4.8;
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
    V.poly(s.out.map((pt) => [-pt[0], pt[1]]), 'OUTLINE', true, '#e5e7eb');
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
    for (let i = 0; i < nC; i++) {
      const ang = ((i + 0.5) * 2 * Math.PI) / nC;
      const rx = s.r0 * Math.cos(ang);
      if (Math.sin(ang) >= -0.05) {
        V.rect(rx - colR, s.fBeamTop, rx + colR, s.B3_bot, 'OUTLINE');
      }
    }
    // Brace tiers (left section & right elevation)
    const bd = g.braceD / 1000;
    s.braceZ.forEach((zb, idx) => {
      V.rect(-s.r0, zb - bd / 2, s.r0, zb + bd / 2, 'OUTLINE');
      sh.text(`${ord(idx + 1)} BRACE (RL +${zb.toFixed(2)}m)`, [V.p(-s.r0 - 0.8, zb)[0], V.p(0, zb)[1]], 1.5, 'MR', 'TEXT');
    });

    // Tapered Annular Raft + 100 mm PCC + Ground Line
    V.poly(raftPoly(des, s, -1), 'OUTLINE', true);
    V.poly(raftPoly(des, s, 1), 'OUTLINE', true);
    V.rect(-Ro, s.raftBot - 0.1, -Ri, s.raftBot, 'THIN');
    V.rect(Ri, s.raftBot - 0.1, Ro, s.raftBot, 'THIN');
    // Ground line with earth ticks
    V.line([-Ro - 1.5, 0], [stairOutX + 1.5, 0], 'LEVEL');
    for (let gx = -Ro; gx <= stairOutX; gx += 1.2) {
      const p1 = V.p(gx, 0);
      sh.line(p1, [p1[0] - 1.4, p1[1] - 1.8], 'HATCH');
    }

    // External Dog-Legged Staircase on RIGHT side of Elevation with Flight RLs!
    const stX1 = s.r0 + 0.5;
    const stX2 = s.R + s.balW + 2.6;
    V.rect(stX2 - 0.15, s.raftBot, stX2 + 0.15, s.B1_top, 'OUTLINE'); // external stair col
    V.rect(stX2 - 1.15, s.raftBot, stX2 + 1.15, s.raftBot + 0.55, 'OUTLINE'); // stair footing
    const nFlt = sc.nFlights;
    for (let k = 0; k < nFlt; k++) {
      const z1 = (s.B1_top * k) / nFlt;
      const z2 = (s.B1_top * (k + 1)) / nFlt;
      if (k % 2 === 0) V.line([stX1, z1], [stX2, z2], 'OUTLINE');
      else V.line([stX2, z1], [stX1, z2], 'OUTLINE');
      V.line([stX2 - 0.2, z2], [stX2 + 1.0, z2], 'THIN');
      if (k % 2 === 0 || k === nFlt - 1) {
        sh.text(`${ord(k + 1)} FLIGHT (RL +${z2.toFixed(2)})`, [V.p(stX2 + 1.3, z2)[0], V.p(0, z2)[1]], 1.45, 'ML', 'TEXT');
      }
    }

    // Left Level Triangles (standard elevation markers)
    const lx = V.p(-Ro - 1.2, 0)[0];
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
    const scPlan = fitScale(Ro * 2 + 5.0, Ro * 2 + 2.0, 225, 195);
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
    // Real Dog-Legged Staircase + Semi-Circular Landings attached on right of Plan!
    const stX0 = s.r0 + 2.8, stW = 2.2, stLen = 3.2;
    VP.line(colPts[0], [stX0, colPts[0][1]], 'OUTLINE');
    VP.line(colPts[nC - 1], [stX0, colPts[nC - 1][1]], 'OUTLINE');
    VP.rect(stX0, -stLen / 2, stX0 + stW, stLen / 2, 'OUTLINE');
    VP.poly(arcPts(stX0 + stW / 2, stLen / 2, stW / 2, 0, Math.PI, 16), 'OUTLINE');
    VP.poly(arcPts(stX0 + stW / 2, -stLen / 2, stW / 2, Math.PI, 2 * Math.PI, 16), 'OUTLINE');
    for (let t = -stLen / 2 + 0.3; t < stLen / 2; t += 0.3) VP.line([stX0, t], [stX0 + stW, t], 'THIN');
    VP.circle([stX0, stLen / 2], 0.25, 'OUTLINE');
    VP.circle([stX0, -stLen / 2], 0.25, 'OUTLINE');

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
    VR.poly(raftPoly(des, s, 1), 'OUTLINE', true);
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
    const nFbTopDots = Math.min(5, Math.max(3, f.ringBeam.topBars.nos));
    const nFbBotDots = Math.min(6, Math.max(4, f.ringBeam.botBars.nos));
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
    // 20 Stirrups (6+8+6)
    for (let i = 0; i < 20; i++) {
      const sx = colR + 0.08 + ((spanFB - 2 * colR - 0.16) * i) / 19;
      VFB.line([sx, 0.08], [sx, hFB - 0.08], 'REBAR2');
    }
    // Column vertical bars with compact 10D anchorage hooks cleanly above bottom beam bar + confining rings
    [0, spanFB].forEach((cx) => {
      VFB.poly([[cx - colR - 0.18, 0.14], [cx - colR + 0.06, 0.14], [cx - colR + 0.06, hFB + 1.55]], 'REBAR');
      VFB.poly([[cx + colR + 0.18, 0.14], [cx + colR - 0.06, 0.14], [cx + colR - 0.06, hFB + 1.55]], 'REBAR');
      for (let k = 1; k <= 7; k++) VFB.line([cx - colR + 0.05, hFB + k * 0.10], [cx + colR - 0.05, hFB + k * 0.10], 'REBAR2');
    });
    // Route Top Bar leader cleanly ABOVE column tops so text never touches the right column!
    sh.leader(VFB.p(spanFB * 0.48, hFB - 0.08), [VFB.p(spanFB * 0.48, 0)[0] + 4, VFB.p(0, hFB + 1.6)[1] + 6], `${f.ringBeam.topBars.nos}-Ø${f.ringBeam.topBars.dia} TOP (OVERLAP NEAR SUPPORT ONLY)`, 1.6, true);
    sh.leader(VFB.p(spanFB * 0.5, 0.08), [VFB.p(spanFB * 0.5, 0)[0] + 10, VFB.p(0, 0)[1] - 12], `${f.ringBeam.botBars.nos}-Ø${f.ringBeam.botBars.dia} BOT (OVERLAP NEAR MIDSPAN ONLY) • 2L-Ø12 (6+8+6)`, 1.6, true);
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
    for (let i = 0; i < 20; i++) {
      const sx = colR + 0.08 + ((spanFB - 2 * colR - 0.16) * i) / 19;
      VBR.line([sx, 0.05], [sx, bDm - 0.05], 'REBAR2');
    }
    [0, spanFB].forEach((cx) => {
      VBR.line([cx - colR + 0.05, -0.75], [cx - colR + 0.05, bDm + 0.75], 'REBAR');
      VBR.line([cx + colR - 0.05, -0.75], [cx + colR - 0.05, bDm + 0.75], 'REBAR');
      for (let k = 1; k <= 5; k++) {
        VBR.line([cx - colR + 0.04, bDm + k * 0.10], [cx + colR - 0.04, bDm + k * 0.10], 'REBAR2');
        VBR.line([cx - colR + 0.04, -k * 0.10], [cx + colR - 0.04, -k * 0.10], 'REBAR2');
      }
    });
    sh.leader(VBR.p(spanFB * 0.5, bDm - 0.05), [VBR.p(spanFB * 0.5, bDm)[0] + 6, 535], `${st.brace.bars.nos}-Ø${st.brace.bars.dia} TOP & BOT • 2L-Ø8 (6+8+6)`, 1.6, true);
    sh.dimV(VBR.p(0, 0)[1], VBR.p(0, bDm)[1], VBR.p(spanFB + colR * 2, 0)[0] + 6, `${g.braceD}`, VBR.p(spanFB + colR * 2, 0)[0], 1.6);
    sh.heading('L-SECTION OF BRACE', [718, 428], 2.2, `SCALE 1:${scBr}`);

    // Section 3-3 (Brace Cross-Section) & Section 1-1 (Column Cross-Section) at 1:15
    const VBX = new CadView(sh, 668, 338, 15, 0, 0);
    const bWm = g.braceW / 1000;
    VBX.rect(0, 0, bWm, bDm, 'OUTLINE');
    sh.stirrup135(VBX.p(0.04, 0.04)[0], VBX.p(0, 0.04)[1], VBX.p(bWm - 0.04, 0)[0], VBX.p(0, bDm - 0.04)[1], 'REBAR2');
    for (let i = 0; i < Math.min(4, st.brace.bars.nos); i++) {
      const bx = 0.05 + (i * (bWm - 0.10)) / Math.max(1, Math.min(4, st.brace.bars.nos) - 1);
      VBX.dot([bx, 0.05], 0.52);
      VBX.dot([bx, bDm - 0.05], 0.52);
    }
    sh.dimH(VBX.p(0, 0)[0], VBX.p(bWm, 0)[0], VBX.p(0, 0)[1] - 5, `${g.braceW}`, VBX.p(0, 0)[1], 1.6, true);
    sh.dimV(VBX.p(0, 0)[1], VBX.p(0, bDm)[1], VBX.p(0, 0)[0] - 5, `${g.braceD}`, VBX.p(0, 0)[0], 1.6);
    sh.heading('SECTION 3–3 (BRACE)', [678, 322], 2.0, 'SCALE 1:15');

    const VCX = new CadView(sh, 764, 358, 15, 0, 0);
    VCX.circle([0, 0], colR, 'OUTLINE');
    VCX.circle([0, 0], colR - 0.045, 'REBAR2');
    for (let i = 0; i < st.column.bars.nos; i++) {
      const a = (i * 2 * Math.PI) / st.column.bars.nos;
      VCX.dot([(colR - 0.055) * Math.cos(a), (colR - 0.055) * Math.sin(a)], 0.55);
    }
    sh.dimH(VCX.p(-colR, 0)[0], VCX.p(colR, 0)[0], VCX.p(0, -colR)[1] - 5, `Ø${g.colDiaMm}`, VCX.p(0, -colR)[1], 1.6, true);
    sh.leader(VCX.p(colR * 0.7, colR * 0.7), [782, 386], [`${st.column.bars.nos}-Ø${st.column.bars.dia}`, 'Ø8 @ 100/200'], 1.6, true);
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
      const tieL = 4.6;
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
      const fw = 1.0;
      V.rect(tieL - fw, -sp / 2, tieL + fw, sp / 2, 'OUTLINE');
      V.line([tieL, -sp / 2], [tieL, sp / 2], 'THIN');
      V.poly(arcPts(tieL, sp / 2, fw, 0, Math.PI, 20), 'OUTLINE');
      V.poly(arcPts(tieL, -sp / 2, fw, Math.PI, 2 * Math.PI, 20), 'OUTLINE');
      for (let i = 1; i <= 11; i++) {
        const yy = -sp / 2 + (sp * i) / 12;
        V.line([tieL - fw, yy], [tieL + fw, yy], 'THIN');
      }
      if (showWallArc) {
        // Curved tank wall & balcony edge cleanly positioned on the tank side (left of staircase!)
        V.poly(arcPts(-7.5, 0, 9.4, -0.30, 0.30, 24), 'OUTLINE');
        V.poly(arcPts(-7.5, 0, 10.4, -0.28, 0.28, 24), 'THIN');
      }
      if (showRoofCut) {
        // Horizontal Section 14-14 cut line with crisp SOLID arrows clear of wall arc & vertical dim
        const xCutL = V.p(1.4, 0)[0], xCutR = V.p(tieL + fw + 0.35, 0)[0], yCut = V.p(0, 0)[1];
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
    const nT = 11, trM = sc.treadMm / 1000, riM = sc.riserMm / 1000, wM = g.waistMm / 1000;
    const fltPts = [[0, 0], [0.95, 0]];
    for (let i = 0; i < nT; i++) {
      fltPts.push([0.95 + i * trM, (i + 1) * riM]);
      fltPts.push([0.95 + (i + 1) * trM, (i + 1) * riM]);
    }
    const topX = 0.95 + nT * trM, topZ = (nT + 1) * riM;
    fltPts.push([topX, topZ], [topX + 1.0, topZ], [topX + 1.0, topZ - wM], [topX, topZ - wM], [0.95, -wM], [0, -wM]);
    VF.poly(fltPts, 'OUTLINE', true);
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
      `WAIST ${g.waistMm}mm | ${nT} TREADS (${sc.treadMm}) x 12 RISERS (${sc.riserMm})`
    ], 1.55, true);
    sh.dimH(VF.p(0.95, 0)[0], VF.p(topX, 0)[0], VF.p(0, -wM)[1] - 6, `${nT} TREADS @ ${sc.treadMm} = ${nT * sc.treadMm}`, null, 1.5, true);
    sh.dimV(VF.p(0, 0)[1], VF.p(0, topZ)[1], VF.p(topX + 1.0, 0)[0] + 6, `12 x ${sc.riserMm} = ${12 * sc.riserMm}`, null, 1.5);
    sh.heading('TYPICAL L-SECTION OF STAIRCASE FLIGHT', [345, 412], 2.1, 'SCALE 1:40');

    // ---------------------------------------------------------------------
    // 3. COMPLETE FLIGHTS RL SCHEDULE TABLE (Top-Right — Exact PDF Match!)
    // ---------------------------------------------------------------------
    const tx0 = 515, ty0 = 562;
    sh.text('FLIGHTS SCHEDULE', [tx0 + 82, ty0 + 4], 2.2, 'BC', 'TEXT', 0, true);
    const colX = [0, 26, 56, 86, 122, 168];
    const rowH = 5.4;
    const headers = ['FLIGHT', 'FROM RL', 'TO RL', 'RISERS', 'SUPPORT BEAM'];
    sh.rect(tx0, ty0 - rowH, tx0 + 168, ty0, 'OUTLINE');
    headers.forEach((hd, i) => sh.text(hd, [tx0 + (colX[i] + colX[i + 1]) / 2, ty0 - rowH / 2], 1.5, 'MC', 'TEXT', 0, true));
    const nRows = Math.min(16, sc.nFlights);
    const fltRiseM = (12 * sc.riserMm) / 1000;
    for (let k = 0; k < nRows; k++) {
      const yTop = ty0 - (k + 1) * rowH;
      const z1 = Math.min(s.B1_top, k * fltRiseM);
      const z2 = k === nRows - 1 ? s.B1_top : Math.min(s.B1_top, (k + 1) * fltRiseM);
      const beam = k === sc.nFlights - 1 ? 'BEAM B5 (ROOF)' : k === sc.nFlightsToBalc - 1 ? 'BEAM B3 (BALCONY)' : k % 2 === 0 ? 'BEAM B1 (STAGING)' : 'BEAM B4 (STAIR COL)';
      sh.rect(tx0, yTop - rowH, tx0 + 168, yTop, 'THIN');
      const vals = [ord(k + 1), `+${z1.toFixed(2)}`, `+${z2.toFixed(2)}`, `12 x ${sc.riserMm}`, beam];
      vals.forEach((v, i) => sh.text(v, [tx0 + (colX[i] + colX[i + 1]) / 2, yTop - rowH / 2], 1.45, 'MC'));
    }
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
        V.poly([[-0.55, -0.55], [0.55, 0.55], [0.85, 0.55], [-0.25, -0.55]], 'OUTLINE', true);
      } else if (leftKind === 'roof') {
        // Real Top Ring Beam + Tank Wall + Top Dome edge + Handrail for Section 14-14 (Beam B5 at Roof)!
        V.poly([[-0.55, 0.48], [0, 0.28], [0.25, 0.28], [0.25, 0], [0.20, 0], [0.20, -0.65], [0, -0.65], [0, 0.14], [-0.55, 0.36]], 'OUTLINE', true);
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
      const xStirrStart = leftKind === 'none' ? -cantM + 0.15 : leftKind === 'cone' ? 0.65 : 0.32;
      for (let x = xStirrStart; x < spanM + cantM - 0.08; x += 0.22) V.line([x, 0.04], [x, bD - 0.04], 'REBAR2');
      if (leftLbl) sh.text(leftLbl, [V.p(0, leftKind === 'roof' ? -0.78 : 0.92)[0], V.p(0, leftKind === 'roof' ? -0.78 : 0.92)[1]], 1.45, leftKind === 'roof' ? 'TC' : 'BC');
      if (rightLbl) {
        if (leftKind === 'roof') {
          sh.text(rightLbl, [V.p(spanM + 0.24, -0.26)[0], V.p(0, -0.26)[1]], 1.45, 'ML');
        } else {
          sh.text(rightLbl, [V.p(spanM, 0.92)[0], V.p(0, 0.92)[1]], 1.45, 'BC');
        }
      }
      const xBarLbl = leftKind === 'none' ? -0.18 : spanM / 2;
      const yBarLbl = leftKind === 'roof' ? bD + 1.05 : leftKind === 'none' ? bD + 0.24 : bD + 0.24;
      sh.text('3-Ø12 TOP & BOT • 2L-Ø8 @ 150 C/C', [V.p(xBarLbl, yBarLbl)[0], V.p(0, yBarLbl)[1]], 1.42, 'BC', 'REBAR');
      sh.dimH(V.p(0, 0)[0], V.p(spanM, 0)[0], V.p(0, -0.5)[1] - 4.5, `${Math.round(spanM * 1000)}`, null, 1.45, true);
      sh.heading(title, [V.p(spanM / 2, 0)[0], y0 - 26], 1.85, 'SCALE 1:40');
    };

    drawBeamL(260, 326, 'LANDING BEAM B1 (ON STAGING COLUMN)', 'col', `STAGING COL Ø${g.colDiaMm}`, 'STAIR COL Ø300', 4.6, 1.0);
    drawBeamL(525, 316, 'SECTION 14-14 (BEAM B5 AT ROOF)', 'roof', 'TOP RING BEAM / WALL', 'STAIR COL Ø300', 3.2, 1.0);
    drawBeamL(525, 224, 'LANDING BEAM B3 (ON CONE / BALCONY)', 'cone', 'CONE 46°', 'STAIR COL Ø300', 3.4, 1.0);
    drawBeamL(725, 224, 'LANDING BEAM B4 (STAIR COL)', 'none', '', 'STAIR COL Ø300', 0.9, 1.0);

    // 4 Beam Cross-Sections (B1, B3, B4, B5) at Bottom-Right (with true 135° seismic stirrup hooks!)
    ['SEC B1', 'SEC B3', 'SEC B4', 'SEC B5'].forEach((lbl, idx) => {
      const bx = 515 + idx * 34, by = 110;
      sh.rect(bx, by, bx + 12, by + 16, 'OUTLINE');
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
    VFS.poly([[-fsM / 2, 0], [fsM / 2, 0], [fsM / 2, 0.15], [0.22, ftM], [-0.22, ftM], [-fsM / 2, 0.15]], 'OUTLINE', true);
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
    for (let k = 1; k <= 7; k++) VFS.line([-0.11, ftM + k * 0.18], [0.11, ftM + k * 0.18], 'REBAR2');
    sh.dimV(VFS.p(0, 0)[1], VFS.p(0, ftM)[1], VFS.p(-fsM / 2, 0)[0] - 5, `${sc.stairFootThickMm}`, null, 1.5);
    sh.leader(VFS.p(0.15, ftM + 1.1), [445, 168], ['Ø300 STAIR COL', '8-Ø12 + Ø8 @ 100/190'], 1.5, true);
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
    const rh = 14.5;
    sh.rect(x0, yTop - rh, x0 + 632, yTop, 'OUTLINE');
    hdr.forEach((h, i) => sh.text(h, [x0 + (cols[i] + cols[i + 1]) / 2, yTop - rh / 2], 2.3, 'MC', 'TEXT', 0, true));

    const maxRows = Math.min(34, des.bbs.length);
    for (let i = 0; i < maxRows; i++) {
      const b = des.bbs[i];
      const y1 = yTop - (i + 1) * rh;
      const ym = y1 - rh / 2;
      sh.rect(x0, y1 - rh, x0 + 632, y1, 'THIN');
      sh.text(b.mark, [x0 + 4, ym], 2.3, 'ML', 'TEXT', 0, true);
      sh.text(b.element.slice(0, 56), [x0 + 35, ym], 2.15, 'ML');
      sh.text(b.grade || inp.tankGrade, [x0 + 202, ym], 2.2, 'MC');
      sh.text(`Ø${b.barDiaMm}`, [x0 + 240, ym], 2.3, 'MC', 'REBAR', 0, true);
      // Vector Bar Shape Icon
      const sx = x0 + 270;
      if (b.shape === 'hoop' || b.shape === 'ring') sh.circle([sx + 22, ym], 4.2, 'REBAR');
      else if (b.shape === 'stirrup') sh.rect(sx + 10, ym - 3.5, sx + 34, ym + 3.5, 'REBAR');
      else if (b.shape === 'L-bend') sh.poly([[sx + 4, ym + 3.5], [sx + 4, ym - 3], [sx + 40, ym - 3]], 'REBAR');
      else if (b.shape === 'U-hook') sh.poly([[sx + 4, ym + 3], [sx + 4, ym - 3], [sx + 40, ym - 3], [sx + 40, ym + 3]], 'REBAR');
      else if (b.shape === 'curved') sh.poly(arcPts(sx + 22, ym - 14, 18, Math.PI * 0.32, Math.PI * 0.68, 12), 'REBAR');
      else if (b.shape === 'cranked') sh.poly([[sx + 4, ym - 3], [sx + 14, ym - 3], [sx + 30, ym + 3], [sx + 40, ym + 3]], 'REBAR');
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
      `- IS 13920 SCWB Ratio: ${des.checks.scwbRatio} (>=1.20)`
    ], rx + 6, cy, 1.65, 5.2);

    return sh;
  }

  function buildAllSheets(des) {
    return [
      buildSheet1_GA(des),
      buildSheet2_Container(des),
      buildSheet3_Stair(des),
      buildSheet4_BBS(des)
    ];
  }

  function buildSheetSVG(des, sheet = 'ga') {
    if (!des || !des.ok) return '';
    if (sheet === 'container') return buildSheet2_Container(des).toSVG();
    if (sheet === 'stair') return buildSheet3_Stair(des).toSVG();
    if (sheet === 'bbs') return buildSheet4_BBS(des).toSVG();
    return buildSheet1_GA(des).toSVG();
  }

  function exportIntze4SheetDXF(des) {
    if (!des || !des.ok) return '';
    const sheets = buildAllSheets(des);
    const lyrNames = Object.keys(LAYERS);
    const out = [
      '0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '9', '$LTSCALE', '40', '1.0', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'TABLES',
      // Proper AutoCAD R12 LTYPE table so DASHED and CENTER lines actually render dashed/center in AutoCAD!
      '0', 'TABLE', '2', 'LTYPE', '70', '3',
      '0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0.0',
      '0', 'LTYPE', '2', 'DASHED', '70', '0', '3', 'Dashed __ __ __', '72', '65', '73', '2', '40', '4.5', '49', '3.0', '49', '-1.5',
      '0', 'LTYPE', '2', 'CENTER', '70', '0', '3', 'Center ____ _ ____', '72', '65', '73', '4', '40', '10.0', '49', '6.0', '49', '-1.5', '49', '1.0', '49', '-1.5',
      '0', 'ENDTAB',
      '0', 'TABLE', '2', 'LAYER', '70', String(lyrNames.length)
    ];
    lyrNames.forEach((name) => {
      out.push('0', 'LAYER', '2', name, '70', '0', '62', String(LAYERS[name].aci), '6', LAYERS[name].ltype || 'CONTINUOUS');
    });
    out.push('0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES');
    sheets.forEach((sh) => sh.appendToDXF(out));
    out.push('0', 'ENDSEC', '0', 'EOF');
    return out.join('\n');
  }

  return {
    SW,
    SH,
    buildAllSheets,
    buildSheetSVG,
    exportIntze4SheetDXF
  };
});
