/**
 * WaterLite v3.0 — True-Scale A1 CAD Construction Drawing Engine (841 x 594 mm)
 * Modeled directly on IIT Roorkee / UPJN Intze OHT Construction Sheet Standards:
 *   Unified Vector CAD Model (CadSheet + CadView) renders 1-to-1 to BOTH:
 *     1) Ultra-crisp Zoomable A1 SVG (in-browser preview, full-screen zoom viewer & PDF report)
 *     2) Multi-Layer AutoCAD R12 DXF (all 4 A1 sheets side-by-side in paper mm, 12 standard layers)
 *
 *   Sheet 1 (DRG-01): Staging & Foundation — Half-Section / Half-Elevation + Staircase, Half Foundation /
 *                     Half Brace Plan, Raft Sec 2-2, Curtailed Raft Reinf. Plan, Found. Ring Beam L-Sec,
 *                     Brace L-Sec + Sec 3-3, Column Sec 1-1, Notes & A1 Title Block.
 *   Sheet 2 (DRG-02): Container — Merged True-Scale Half-Section (5 Wall Bands + Red Rebar Lines),
 *                     Enlarged Top Ring Beam Detail, Enlarged Wall-Balcony-Cone Joint, Top & Bottom Dome
 *                     Crown Reinf. Plans, Bottom Ring Beam L-Sec + Sec A-A, Ladder, Pipe Collar Plan,
 *                     Ventilator + LA & Manhole.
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
  const SCALES = [5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400];

  const LAYERS = {
    FRAME:   { aci: 7, col: '#0f172a', sw: 0.72, dash: '',             ltype: 'CONTINUOUS' },
    OUTLINE: { aci: 7, col: '#0f172a', sw: 0.44, dash: '',             ltype: 'CONTINUOUS' },
    THIN:    { aci: 7, col: '#334155', sw: 0.22, dash: '',             ltype: 'CONTINUOUS' },
    HIDDEN:  { aci: 8, col: '#64748b', sw: 0.22, dash: '2.2,1.2',      ltype: 'DASHED' },
    CENTER:  { aci: 8, col: '#64748b', sw: 0.18, dash: '5,1.5,1.2,1.5', ltype: 'CENTER' },
    HATCH:   { aci: 8, col: '#94a3b8', sw: 0.14, dash: '',             ltype: 'CONTINUOUS' },
    REBAR:   { aci: 1, col: '#dc2626', sw: 0.40, dash: '',             ltype: 'CONTINUOUS' },
    REBAR2:  { aci: 1, col: '#dc2626', sw: 0.22, dash: '',             ltype: 'CONTINUOUS' },
    DIM:     { aci: 5, col: '#1d4ed8', sw: 0.20, dash: '',             ltype: 'CONTINUOUS' },
    TEXT:    { aci: 7, col: '#0f172a', sw: 0.22, dash: '',             ltype: 'CONTINUOUS' },
    WATER:   { aci: 4, col: '#0284c7', sw: 0.26, dash: '4,2',          ltype: 'DASHED' },
    LEVEL:   { aci: 3, col: '#15803d', sw: 0.26, dash: '',             ltype: 'CONTINUOUS' }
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

    poly(pts, layer = 'OUTLINE', closed = false) {
      if (!pts || pts.length < 2) return;
      this.ents.push({ t: 'P', pts, closed, layer });
    }

    rect(x1, y1, x2, y2, layer = 'OUTLINE') {
      this.poly([[x1, y1], [x2, y1], [x2, y2], [x1, y2]], layer, true);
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
        if (e.t === 'L') {
          parts.push(`<line x1="${e.p[0].toFixed(2)}" y1="${ty(e.p[1]).toFixed(2)}" x2="${e.q[0].toFixed(2)}" y2="${ty(e.q[1]).toFixed(2)}" stroke="${ls.col}" stroke-width="${ls.sw}"${dash}/>`);
        } else if (e.t === 'P') {
          const ps = e.pts.map((pt) => `${pt[0].toFixed(2)},${ty(pt[1]).toFixed(2)}`).join(' ');
          const tag = e.closed ? 'polygon' : 'polyline';
          parts.push(`<${tag} points="${ps}" fill="none" stroke="${ls.col}" stroke-width="${ls.sw}"${dash}/>`);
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
      const hMap = { L: 0, C: 1, R: 2 };
      const vMap = { B: 1, M: 2, T: 3 };
      for (const e of this.ents) {
        if (e.t === 'L') {
          line(e.layer, e.p[0], e.p[1], e.q[0], e.q[1]);
        } else if (e.t === 'P') {
          for (let i = 0; i < e.pts.length - 1; i++) line(e.layer, e.pts[i][0], e.pts[i][1], e.pts[i + 1][0], e.pts[i + 1][1]);
          if (e.closed && e.pts.length > 2) line(e.layer, e.pts[e.pts.length - 1][0], e.pts[e.pts.length - 1][1], e.pts[0][0], e.pts[0][1]);
        } else if (e.t === 'C') {
          out.push('0', 'CIRCLE', '8', e.layer, '10', (ox + e.c[0]).toFixed(2), '20', e.c[1].toFixed(2), '30', '0', '40', e.r.toFixed(2));
        } else if (e.t === 'D') {
          // Solid filled rebar dot in AutoCAD using SOLID octagon/diamond + outer circle
          const cx = ox + e.c[0], cy = e.c[1], r = e.r;
          out.push('0', 'CIRCLE', '8', e.layer, '10', cx.toFixed(2), '20', cy.toFixed(2), '30', '0', '40', r.toFixed(2));
          out.push(
            '0', 'SOLID', '8', e.layer,
            '10', (cx - r * 0.85).toFixed(2), '20', (cy - r * 0.85).toFixed(2), '30', '0',
            '11', (cx + r * 0.85).toFixed(2), '21', (cy - r * 0.85).toFixed(2), '31', '0',
            '12', (cx - r * 0.85).toFixed(2), '22', (cy + r * 0.85).toFixed(2), '32', '0',
            '13', (cx + r * 0.85).toFixed(2), '23', (cy + r * 0.85).toFixed(2), '33', '0'
          );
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
    constructor(sh, x0, y0, scale, X0 = 0, Z0 = 0) {
      this.sh = sh;
      this.x0 = x0;
      this.y0 = y0;
      this.s = scale;
      this.X0 = X0;
      this.Z0 = Z0;
      this.k = 1000.0 / scale; // paper mm per real metre
    }
    p(X, Z) { return [this.x0 + (X - this.X0) * this.k, this.y0 + (Z - this.Z0) * this.k]; }
    line(a, b, lyr = 'OUTLINE') { this.sh.line(this.p(a[0], a[1]), this.p(b[0], b[1]), lyr); }
    poly(pts, lyr = 'OUTLINE', closed = false) { this.sh.poly(pts.map((q) => this.p(q[0], q[1])), lyr, closed); }
    rect(x1, z1, x2, z2, lyr = 'OUTLINE', hatch = false) {
      const a = this.p(x1, z1), b = this.p(x2, z2);
      if (hatch) this.sh.hatchRect(a[0], a[1], b[0], b[1], 2.4);
      this.sh.rect(a[0], a[1], b[0], b[1], lyr);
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
    const edge = g.topDomeEdgeBandMm / 1000;
    const b1 = g.topRingW / 1000, d1b = g.topRingD / 1000;
    const twTop = g.tWallTop / 1000, twBot = g.tWallBot / 1000;
    const balW = g.balcW, balT = g.balcThickMm / 1000;
    const tCone = ((g.tConeTop + g.tConeBot) / 2) / 1000;
    const b3 = g.botRingW / 1000, d3 = g.botRingD / 1000;
    const bF = g.foundRingW / 1000, dF = g.foundRingD / 1000;
    const tRaft = g.raftThickMm / 1000, teRaft = g.raftEdgeThickMm / 1000;

    // Real levels above MGL (0.00 m)
    const raftBot = -inp.foundingFromMadeUpM;
    const fBeamTop = raftBot + Math.max(tRaft, dF);
    const B3_bot = g.stagingM - d3;
    const LWL = g.stagingM;
    const coneTop = g.rlBalconyM - balT;
    const B2_top = g.rlBalconyM;
    const wallTop = g.rlRoofM - d1b;
    const B1_top = g.rlRoofM;
    const FSL = B1_top - g.freeboard;
    const crownTop = B1_top + g.hTopDome;

    // Top dome sphere (inner surface radius Rb1, center zc1)
    const Rb1 = (R * R + g.hTopDome * g.hTopDome) / (2 * g.hTopDome);
    const zc1 = B1_top + g.hTopDome - Rb1;
    const th1 = Math.asin(Math.min(0.98, R / Rb1));

    // Bottom dome sphere (top surface radius R2, center zc2)
    const Rb2 = (r0 * r0 + g.hBotDome * g.hBotDome) / (2 * g.hBotDome);
    const zc2 = LWL + g.hBotDome - Rb2;
    const th2 = Math.asin(Math.min(0.98, r0 / Rb2));

    // Merged single continuous concrete half-section outline (r >= 0) — exact IIT-R/UPJN profile!
    const Ru = Rb1 + t1;
    const xb1 = R + Math.max(b1, twTop);
    const out = [];
    const ae = Math.asin(Math.min(0.98, xb1 / Ru));
    for (let i = 0; i <= 36; i++) {
      const a = (ae * i) / 36;
      out.push([Ru * Math.sin(a), zc1 + Ru * Math.cos(a)]);
    }
    out.push([xb1, B1_top], [xb1, wallTop], [R + twTop, wallTop]);
    const zTaper = Math.min(B2_top + (g.Hcyl - g.zConstM), wallTop);
    out.push([R + twTop, zTaper], [R + twBot, B2_top], [R + twBot + balW, B2_top], [R + twBot + balW, coneTop]);
    const xConeOutTop = R + tCone / sa;
    out.push([xConeOutTop, coneTop]);
    const xo3 = r0 + b3 / 2, xi3 = r0 - b3 / 2;
    const zConeAtB3 = coneTop - (xConeOutTop - xo3) * ta;
    out.push([xo3, Math.max(zConeAtB3, B3_bot + 0.12)], [xo3, B3_bot], [xi3, B3_bot]);
    // Bottom dome soffit (edge -> crown)
    const soff2 = [];
    for (let i = 0; i <= 36; i++) {
      const a = th2 * (1 - i / 36);
      const ex = (t2e - t2) * Math.max(0, 1 - (Rb2 * (th2 - a)) / edge);
      const rr = Rb2 - t2 - ex;
      const x = rr * Math.sin(a);
      if (x <= xi3 + 0.01) soff2.push([x, zc2 + rr * Math.cos(a)]);
    }
    if (soff2.length) {
      out.push([xi3, soff2[0][1]]);
      soff2.forEach((pt) => out.push(pt));
    }
    // Bottom dome water face (crown -> r0)
    for (let i = 0; i <= 36; i++) {
      const a = (th2 * i) / 36;
      out.push([Rb2 * Math.sin(a), zc2 + Rb2 * Math.cos(a)]);
    }
    // Cone inner face, wall inner face, top dome soffit (edge -> crown)
    out.push([R, coneTop], [R, wallTop]);
    for (let i = 0; i <= 36; i++) {
      const a = th1 * (1 - i / 36);
      const ex = (t1e - t1) * Math.max(0, 1 - (Rb1 * (th1 - a)) / edge);
      const rr = Rb1 - ex;
      out.push([rr * Math.sin(a), Math.max(wallTop, zc1 + rr * Math.cos(a))]);
    }

    // Brace tier levels (c/c)
    const braceZ = [];
    const spanStag = B3_bot - fBeamTop;
    for (let i = 1; i <= g.nBraceTiers; i++) {
      braceZ.push(fBeamTop + (spanStag * i) / (g.nBraceTiers + 1));
    }

    return {
      R, r0, al, sa, ta, t1, t1e, t2, t2e, edge, b1, d1b, twTop, twBot, balW, balT, tCone, b3, d3, bF, dF, tRaft, teRaft,
      raftBot, fBeamTop, B3_bot, LWL, coneTop, B2_top, wallTop, B1_top, FSL, crownTop,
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
    V.poly(s.out.map((pt) => [-pt[0], pt[1]]), 'OUTLINE', true);
    V.line([-s.R, s.FSL], [0, s.FSL], 'WATER');
    sh.text('F.S.L.', [V.p(-s.R * 0.55, s.FSL)[0], V.p(0, s.FSL)[1] + 1.5], 1.6, 'BC', 'WATER');
    sh.dimH(V.p(-s.R, s.FSL - 0.8)[0], V.p(0, s.FSL - 0.8)[0], V.p(0, s.FSL - 0.8)[1], `R = ${Math.round(s.R * 1000)}`, null, 1.5);

    // RIGHT SIDE: HALF ELEVATION (outer shell silhouette)
    const outerElev = s.out.slice(0, 48); // crown down to B3_bot outer
    V.poly(outerElev, 'OUTLINE', false);
    V.line([0, s.B1_top], [s.R + s.twTop, s.B1_top], 'THIN');
    V.line([0, s.B2_top], [s.R + s.twBot + s.balW, s.B2_top], 'THIN');
    V.line([0, s.coneTop], [s.R + s.twBot + s.balW, s.coneTop], 'THIN');
    V.line([0, s.B3_bot], [s.r0 + s.b3 / 2, s.B3_bot], 'THIN');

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

    // Left Level Triangles (exact IIT-R style!)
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
    // Raft outline + PCC + column stub
    VR.poly(raftPoly(des, s, 1), 'OUTLINE', true);
    VR.rect(Ri, s.raftBot - 0.1, Ro, s.raftBot, 'THIN');
    VR.rect(s.r0 - colR, s.raftBot + s.tRaft, s.r0 + colR, s.raftBot + s.tRaft + 1.6, 'OUTLINE');
    // Red Rebar: bottom radial with U-hooks at edges, top sloping mesh, foundation ring beam bars + stirrup
    VR.poly([[Ri + 0.06, s.raftBot + s.teRaft - 0.05], [Ri + 0.06, s.raftBot + 0.07], [Ro - 0.06, s.raftBot + 0.07], [Ro - 0.06, s.raftBot + s.teRaft - 0.05]], 'REBAR');
    VR.line([Ri + 0.06, s.raftBot + s.teRaft - 0.05], [s.r0 - s.bF / 2, s.raftBot + s.tRaft - 0.06], 'REBAR2');
    VR.line([s.r0 + s.bF / 2, s.raftBot + s.tRaft - 0.06], [Ro - 0.06, s.raftBot + s.teRaft - 0.05], 'REBAR2');
    VR.rect(s.r0 - s.bF / 2 + 0.07, s.raftBot + 0.10, s.r0 + s.bF / 2 - 0.07, s.raftBot + s.tRaft - 0.08, 'REBAR2');
    VR.line([s.r0 - colR + 0.05, s.raftBot + 0.10], [s.r0 - colR + 0.05, s.raftBot + s.tRaft + 1.55], 'REBAR');
    VR.line([s.r0 + colR - 0.05, s.raftBot + 0.10], [s.r0 + colR - 0.05, s.raftBot + s.tRaft + 1.55], 'REBAR');
    for (let k = 1; k <= 6; k++) VR.line([s.r0 - colR + 0.04, s.raftBot + s.tRaft + k * 0.12], [s.r0 + colR - 0.04, s.raftBot + s.tRaft + k * 0.12], 'REBAR2');
    // Hoop dots along bottom
    for (let x = Ri + 0.25; x < Ro - 0.2; x += Math.max(0.28, g.raftWidthM / 18)) VR.dot([x, s.raftBot + 0.12], 0.36);
    for (let i = 0; i < 4; i++) {
      const bx = s.r0 - s.bF / 2 + 0.10 + (i * (s.bF - 0.20)) / 3;
      VR.dot([bx, s.raftBot + 0.14], 0.45);
      VR.dot([bx, s.raftBot + s.tRaft - 0.12], 0.45);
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
    VFB.rect(-colR * 2, 0, spanFB + colR * 2, hFB, 'OUTLINE');
    VFB.rect(-colR, hFB, colR, hFB + 1.6, 'OUTLINE');
    VFB.rect(spanFB - colR, hFB, spanFB + colR, hFB + 1.6, 'OUTLINE');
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
    // Column vertical bars + confining rings
    [0, spanFB].forEach((cx) => {
      VFB.line([cx - colR + 0.06, 0.08], [cx - colR + 0.06, hFB + 1.55], 'REBAR');
      VFB.line([cx + colR - 0.06, 0.08], [cx + colR - 0.06, hFB + 1.55], 'REBAR');
      for (let k = 1; k <= 7; k++) VFB.line([cx - colR + 0.05, hFB + k * 0.10], [cx + colR - 0.05, hFB + k * 0.10], 'REBAR2');
    });
    sh.leader(VFB.p(spanFB * 0.5, hFB - 0.08), [VFB.p(spanFB * 0.5, hFB)[0] + 10, VFB.p(0, hFB)[1] + 24], `${f.ringBeam.topBars.nos}-Ø${f.ringBeam.topBars.dia} TOP (OVERLAP NEAR SUPPORT ONLY)`, 1.6, true);
    sh.leader(VFB.p(spanFB * 0.5, 0.08), [VFB.p(spanFB * 0.5, 0)[0] + 10, VFB.p(0, 0)[1] - 12], `${f.ringBeam.botBars.nos}-Ø${f.ringBeam.botBars.dia} BOT (OVERLAP NEAR MIDSPAN ONLY) • 2L-Ø12 (6+8+6)`, 1.6, true);
    sh.dimH(VFB.p(0, 0)[0], VFB.p(spanFB, 0)[0], VFB.p(0, 0)[1] - 6, `C/C ${Math.round(spanFB * 1000)}`, VFB.p(0, 0)[1], 1.6, true);
    sh.heading('PART L-SECTION OF FOUNDATION RING BEAM', [442, 146], 2.3, `SCALE 1:${scFB}`);

    // ---------------------------------------------------------------------
    // 6. L-SECTION OF BRACE + SECTION 3-3 (BRACE) + SECTION 1-1 (COLUMN)
    // ---------------------------------------------------------------------
    const scBr = fitScale(g.Lb_cc + colR * 4, 2.2, 150, 78);
    const VBR = new CadView(sh, 646, 472, scBr, -colR * 2, 0);
    const bDm = g.braceD / 1000;
    VBR.rect(-colR * 2, 0, spanFB + colR * 2, bDm, 'OUTLINE');
    VBR.rect(-colR, -0.8, colR, bDm + 0.8, 'OUTLINE');
    VBR.rect(spanFB - colR, -0.8, spanFB + colR, bDm + 0.8, 'OUTLINE');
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
    VBX.rect(0.04, 0.04, bWm - 0.04, bDm - 0.04, 'REBAR2');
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
    const g = des.geometry, m = des.membrane, c = des.continuity, p = des.pipes;
    const s = getLevelsAndShapes(des);
    sh.frame(des);

    // ---------------------------------------------------------------------
    // 1. HUGE TRUE-SCALE HALF SECTION OF TANK CONTAINER (Left 55% of A1!)
    // ---------------------------------------------------------------------
    const contW = s.R + s.twBot + s.balW + 1.2;
    const contH = s.crownTop - (s.B3_bot - 1.5);
    const scC = fitScale(contW, contH, 395, 440);
    const VC = new CadView(sh, 38, 118, scC, 0, s.B3_bot - 1.0);

    // Centerline & Waterline
    VC.line([0, s.B3_bot - 1.2], [0, s.crownTop + 0.8], 'CENTER');
    sh.text('C/L OF TANK', [VC.p(0, s.crownTop + 0.6)[0] + 2, VC.p(0, s.crownTop + 0.6)[1]], 1.8, 'ML', 'CENTER');
    VC.line([0, s.FSL], [s.R, s.FSL], 'WATER');
    sh.text(`F.S.L. (+${s.FSL.toFixed(2)}m)`, [VC.p(s.R * 0.25, s.FSL)[0], VC.p(0, s.FSL)[1] + 1.6], 1.7, 'BL', 'WATER');

    // Merged Single Continuous Concrete Profile + Column Stub
    VC.poly(s.out, 'OUTLINE', true);
    const colR = g.colDiaMm / 2000;
    VC.line([s.r0 - colR, s.B3_bot], [s.r0 - colR, s.B3_bot - 1.3], 'OUTLINE');
    VC.line([s.r0 + colR, s.B3_bot], [s.r0 + colR, s.B3_bot - 1.3], 'OUTLINE');

    // CONTINUOUS RED REBAR LINES INSIDE EVERY SHELL MEMBER (exact PDF / SewerWater style!)
    // Top Dome rebar (upper & lower + thickened edge)
    VC.poly(arcPts(0, s.zc1, s.Rb1 + s.t1 * 0.55, Math.PI / 2 - s.th1, Math.PI / 2, 32), 'REBAR');
    VC.poly(arcPts(0, s.zc1, s.Rb1 - 0.03, Math.PI / 2 - s.th1, Math.PI / 2 - s.th1 * 0.72, 12), 'REBAR');
    // Wall inner & outer verticals (with 60% inner curtailment)
    VC.line([s.R + 0.05, s.B2_top - 0.25], [s.R + 0.05, s.B1_top - 0.06], 'REBAR');
    VC.line([s.R + s.twBot - 0.05, s.B2_top - 0.25], [s.R + s.twTop - 0.05, s.zTaper], 'REBAR');
    VC.line([s.R + s.twTop - 0.05, s.zTaper], [s.R + s.twTop - 0.05, s.B1_top - 0.06], 'REBAR');
    // Balcony top & bottom radial bars + B2 hoop dots
    VC.line([s.R + 0.05, s.B2_top - 0.05], [s.R + s.twBot + s.balW - 0.05, s.B2_top - 0.05], 'REBAR');
    VC.line([s.R + 0.05, s.coneTop + 0.05], [s.R + s.twBot + s.balW - 0.05, s.coneTop + 0.05], 'REBAR');
    for (let i = 0; i < 6; i++) VC.dot([s.R + 0.12 + i * 0.16, s.B2_top - 0.12], 0.42);
    // Conical wall inner & outer meridional rebar + hoop dots
    const tCn = s.tCone / s.sa;
    VC.line([s.r0 + 0.06, s.LWL - 0.15], [s.R + 0.06, s.coneTop + 0.15], 'REBAR');
    VC.line([s.r0 + tCn - 0.08, s.LWL - 0.15], [s.R + tCn - 0.08, s.coneTop + 0.15], 'REBAR');
    for (let k = 1; k <= 7; k++) {
      const fr = k / 8;
      VC.dot([s.r0 + 0.08 + (s.R - s.r0) * fr, s.LWL + (s.coneTop - s.LWL) * fr], 0.42);
      VC.dot([s.r0 + tCn - 0.10 + (s.R - s.r0) * fr, s.LWL + (s.coneTop - s.LWL) * fr], 0.42);
    }
    // Bottom Dome rebar (both faces + edge continuity top bars)
    VC.poly(arcPts(0, s.zc2, s.Rb2 - 0.05, Math.PI / 2 - s.th2, Math.PI / 2, 32), 'REBAR');
    VC.poly(arcPts(0, s.zc2, s.Rb2 - s.t2 + 0.05, Math.PI / 2 - s.th2, Math.PI / 2, 32), 'REBAR');
    // Bottom Ring Girder stirrup & top/bottom hoop dots
    VC.rect(s.r0 - s.b3 / 2 + 0.06, s.B3_bot + 0.06, s.r0 + s.b3 / 2 - 0.06, s.LWL - 0.06, 'REBAR2');
    for (let i = 0; i < 4; i++) {
      const rx = s.r0 - s.b3 / 2 + 0.10 + (i * (s.b3 - 0.20)) / 3;
      VC.dot([rx, s.LWL - 0.10], 0.48);
      VC.dot([rx, s.B3_bot + 0.10], 0.48);
    }
    // PVC Waterbars at Wall-Cone & Cone-BottomDome construction joints
    VC.rect(s.R + 0.08, s.B2_top - 0.08, s.R + 0.14, s.B2_top + 0.12, 'WATER');
    VC.rect(s.r0 + 0.04, s.LWL - 0.10, s.r0 + 0.10, s.LWL + 0.10, 'WATER');

    // ALL 5 CYLINDRICAL WALL HOOP BANDS DIMENSIONED ALONG WALL RIGHT!
    const xBandDim = VC.p(s.R + s.twBot + 0.45, 0)[0];
    m.wallBands.forEach((b) => {
      const zTopB = s.B1_top - b.zFromMm / 1000;
      const zBotB = s.B1_top - b.zToMm / 1000;
      const y1 = VC.p(0, zBotB)[1], y2 = VC.p(0, zTopB)[1];
      sh.dimV(y1, y2, xBandDim, `${b.zToMm - b.zFromMm}`, VC.p(s.R + s.twTop, 0)[0], 1.5);
      sh.text(`B${b.band} (${b.thickMm}mm): ${b.hoopNos}-Ø${b.hoopDiaMm} HOOPS (B/F)`, [xBandDim + 3.2, (y1 + y2) / 2], 1.55, 'ML', 'TEXT');
      VC.dot([s.R + 0.06, (zTopB + zBotB) / 2], 0.4);
      VC.dot([s.R + b.thickMm / 1000 - 0.06, (zTopB + zBotB) / 2], 0.4);
    });

    // Leaders for Top Dome, Wall Verticals, Balcony, Cone, Bottom Dome, Ring Girder
    sh.leader(VC.p(s.R * 0.45, s.zc1 + s.Rb1 * Math.cos(s.th1 * 0.45)), [VC.p(s.R * 0.55, s.crownTop)[0], VC.p(0, s.crownTop)[1] - 4], [
      `TOP DOME ${g.tTopDome}mm (${g.tTopDomeEdge}mm AT EDGE IN ${g.topDomeEdgeBandMm}mm)`,
      `Ø${m.topDome.bars.dia} @ ${m.topDome.bars.spacingMm} C/C B/W + ${c.topJoint.edgeHoopNos}-Ø10 EDGE HOOPS`
    ], 1.65, true);
    sh.leader(VC.p(s.R + 0.05, s.B2_top + g.Hcyl * 0.65), [VC.p(s.R * 0.58, 0)[0], VC.p(0, s.B2_top + g.Hcyl * 0.72)[1]], [
      `WALL ${g.tWallTop}mm TOP -> ${g.tWallBot}mm BASE`,
      `OUTER VERT: ${m.wallVertOuter.nos}-Ø${m.wallVertOuter.dia} @ ${m.wallVertOuter.spacingMm} C/C`,
      `INNER VERT: ${m.wallVertInnerBot.nos}-Ø${m.wallVertInnerBot.dia} @ ${m.wallVertInnerBot.spacingMm} C/C (CURT. 60%)`
    ], 1.6, false);
    sh.leader(VC.p(s.R + s.twBot + s.balW * 0.5, s.coneTop), [VC.p(s.R + s.twBot + 0.2, 0)[0], VC.p(0, s.coneTop - 1.2)[1]], [
      `BALCONY B2 (1000w x ${g.balcThickMm}): ${m.balcony.bars.nos}-Ø${m.balcony.bars.dia} HOOPS`,
      'RADIAL: Ø12 @ 180 C/C TOP & BOT + 230mm PVC WATERBAR'
    ], 1.55, true);
    sh.leader(VC.p((s.R + s.r0) / 2, (s.coneTop + s.LWL) / 2), [VC.p(s.r0 * 0.65, 0)[0], VC.p(0, (s.coneTop + s.LWL) / 2 + 0.7)[1]], [
      `CONICAL DOME (${g.coneAngleDeg}°, t=${g.tConeTop}->${g.tConeBot}mm)`,
      `${m.cone.hoops.nos}-Ø${m.cone.hoops.dia} HOOPS (${m.cone.hoops.nos / 2}/FACE)`,
      `MERID: ${m.cone.meridInner.nos}-Ø${m.cone.meridInner.dia} IN / ${m.cone.meridOuter.nos}-Ø${m.cone.meridOuter.dia} OUT`
    ], 1.55, false);
    sh.leader(VC.p(s.r0 * 0.55, s.zc2 + s.Rb2 * Math.cos(s.th2 * 0.55)), [VC.p(s.r0 * 0.35, 0)[0], VC.p(0, s.LWL + g.hBotDome * 0.25)[1]], [
      `BOTTOM DOME ${g.tBotDome}mm (${g.tBotDomeEdge}mm AT EDGE IN ${g.botDomeEdgeBandMm}mm)`,
      `Ø10 @ 200 C/C B/W + ${m.bottomDome.edgeRad.nos}-Ø${m.bottomDome.edgeRad.dia} EDGE`
    ], 1.55, false);
    sh.leader(VC.p(s.r0, s.B3_bot + 0.2), [VC.p(s.r0 + 1.5, 0)[0], VC.p(0, s.B3_bot - 0.5)[1]], [
      `BOTTOM RING BEAM ${g.botRingW}x${g.botRingD}`,
      `TOP: ${m.bottomRing.topBars.nos}-Ø${m.bottomRing.topBars.dia} | BOT: ${m.bottomRing.botBars.nos}-Ø${m.bottomRing.botBars.dia} | 2L-Ø${m.bottomRing.stirrDia}`
    ], 1.6, true);

    sh.dimH(VC.p(0, 0)[0], VC.p(s.r0, 0)[0], 86, `R_staging = ${Math.round(s.r0 * 1000)}`, VC.p(s.r0, s.B3_bot)[1], 1.75, true);
    sh.dimH(VC.p(0, 0)[0], VC.p(s.R, 0)[0], 72, `R_inner = ${Math.round(s.R * 1000)} (Ø${g.D_in}m)`, VC.p(s.R, s.coneTop)[1], 1.75, true);
    sh.heading('SECTION OF TANK CONTAINER', [225, 42], 2.6, `SCALE 1:${scC}`);

    // ---------------------------------------------------------------------
    // 2. ENLARGED DETAIL OF TOP RING BEAM (Top-Mid X=535..645, Y=468..575)
    // ---------------------------------------------------------------------
    const VT = new CadView(sh, 578, 520, 15, 0, 0);
    VT.poly([[-0.55, 0.35], [0.05, 0.06], [s.b1, 0.06], [s.b1, -s.d1b], [s.twTop, -s.d1b], [s.twTop, -0.52], [0, -0.52], [0, -0.08], [-0.55, 0.22]], 'OUTLINE', true);
    VT.rect(0.04, -s.d1b + 0.04, s.b1 - 0.04, 0.02, 'REBAR2');
    VT.dot([0.05, -0.01], 0.55); VT.dot([s.b1 - 0.05, -0.01], 0.55);
    VT.dot([0.05, -s.d1b + 0.06], 0.55); VT.dot([s.b1 - 0.05, -s.d1b + 0.06], 0.55);
    VT.line([-0.50, 0.29], [s.b1 - 0.05, -0.01], 'REBAR');
    VT.line([0.04, -0.50], [0.04, 0.01], 'REBAR');
    VT.line([s.twTop - 0.04, -0.50], [s.twTop - 0.04, 0.01], 'REBAR');
    sh.leader(VT.p(s.b1, -0.05), [608, 548], [`TOP RING ${g.topRingW}x${g.topRingD}`, `${m.topRing.bars.nos}-Ø${m.topRing.bars.dia} HOOPS`, '2L-Ø8 @ 200 C/C'], 1.75, true);
    sh.heading('DETAIL OF TOP RING BEAM', [586, 474], 2.1, 'SCALE 1:15');

    // ---------------------------------------------------------------------
    // 3. PART PLANS OF TOP DOME & BOTTOM DOME REINFORCEMENT (With Crown Ring!)
    // ---------------------------------------------------------------------
    const drawDomeCrownPlan = (cx, cy, Rlen, rCrown, title, lbls) => {
      sh.circle([cx, cy], rCrown, 'OUTLINE');
      sh.circle([cx, cy], rCrown * 0.65, 'REBAR2');
      // Crown cross bars
      for (let k = -2; k <= 2; k++) {
        const d = (k * rCrown * 0.6) / 2;
        const hL = Math.sqrt(Math.max(1, rCrown * rCrown - d * d));
        sh.line([cx - hL, cy + d], [cx + hL, cy + d], 'REBAR2');
        sh.line([cx + d, cy - hL], [cx + d, cy + hL], 'REBAR2');
      }
      // Radial sector extending left from crown ring
      const ha = 0.22;
      sh.poly(arcPts(cx, cy, Rlen, Math.PI - ha, Math.PI + ha, 22), 'OUTLINE');
      sh.line([cx - rCrown * Math.cos(ha), cy + rCrown * Math.sin(ha)], [cx - Rlen * Math.cos(ha), cy + Rlen * Math.sin(ha)], 'OUTLINE');
      sh.line([cx - rCrown * Math.cos(ha), cy - rCrown * Math.sin(ha)], [cx - Rlen * Math.cos(ha), cy - Rlen * Math.sin(ha)], 'OUTLINE');
      for (let i = 0; i <= 18; i++) {
        const a = Math.PI - ha + (2 * ha * i) / 18;
        const rs = i % 4 === 0 ? rCrown : i % 2 === 0 ? Rlen * 0.45 : Rlen * 0.78;
        sh.line([cx + rs * Math.cos(a), cy + rs * Math.sin(a)], [cx + Rlen * Math.cos(a), cy + Rlen * Math.sin(a)], 'REBAR2');
      }
      for (let rr = rCrown + 4; rr < Rlen - 2; rr += 4.5) {
        sh.poly(arcPts(cx, cy, rr, Math.PI - ha, Math.PI + ha, 16), 'REBAR2');
      }
      sh.lines(lbls, cx - Rlen, cy - Rlen * Math.sin(ha) - 4, 1.5, 2.5);
      sh.heading(title, [cx - Rlen * 0.48, cy - Rlen * Math.sin(ha) - 14], 1.9);
    };
    drawDomeCrownPlan(800, 538, 86, 11, 'PART PLAN OF TOP DOME REINF.', [
      `MAIN: Ø${m.topDome.bars.dia} @ ${m.topDome.bars.spacingMm} C/C B/W`,
      `EDGE (${g.topDomeEdgeBandMm}mm): ${c.topJoint.edgeHoopNos}-Ø10 HOOPS + Ø10@180 RAD`
    ]);
    drawDomeCrownPlan(786, 434, 175, 20, 'PART PLAN OF BOTTOM DOME REINF. (EACH FACE)', [
      `MAIN: Ø10 @ 200 C/C RAD & HOOPS (BOTH FACES)`,
      `EDGE (${g.botDomeEdgeBandMm}mm): ${m.bottomDome.edgeRad.nos}-Ø${m.bottomDome.edgeRad.dia}@${m.bottomDome.edgeRad.spacingMm} + ${m.bottomDome.edgeHoopNos}-Ø12 HOOPS`
    ]);

    // ---------------------------------------------------------------------
    // 4. PART L-SECTION & SECTION A–A OF BOTTOM RING BEAM (Mid-Right)
    // ---------------------------------------------------------------------
    const scBR = fitScale(g.Lb_cc + colR * 4, s.d3 + 1.8, 165, 76);
    const VBR = new CadView(sh, 545, 310, scBR, -colR * 2, 0);
    const spBR = g.Lb_cc;
    VBR.rect(-colR * 2, 0, spBR + colR * 2, s.d3, 'OUTLINE');
    VBR.rect(-colR, -1.2, colR, 0, 'OUTLINE');
    VBR.rect(spBR - colR, -1.2, spBR + colR, 0, 'OUTLINE');
    VBR.line([-colR * 1.9, s.d3 - 0.07], [spBR + colR * 1.9, s.d3 - 0.07], 'REBAR');
    VBR.line([-colR * 1.9, s.d3 - 0.14], [spBR * 0.30, s.d3 - 0.14], 'REBAR');
    VBR.line([spBR * 0.70, s.d3 - 0.14], [spBR + colR * 1.9, s.d3 - 0.14], 'REBAR');
    VBR.line([-colR * 1.9, 0.07], [spBR + colR * 1.9, 0.07], 'REBAR');
    for (let i = 0; i < 22; i++) {
      const sx = colR + 0.06 + ((spBR - 2 * colR - 0.12) * i) / 21;
      VBR.line([sx, 0.07], [sx, s.d3 - 0.07], 'REBAR2');
    }
    [0, spBR].forEach((cx) => {
      VBR.line([cx - colR + 0.05, -1.15], [cx - colR + 0.05, s.d3 - 0.07], 'REBAR');
      VBR.line([cx + colR - 0.05, -1.15], [cx + colR - 0.05, s.d3 - 0.07], 'REBAR');
      for (let k = 1; k <= 7; k++) VBR.line([cx - colR + 0.04, -k * 0.10], [cx + colR - 0.04, -k * 0.10], 'REBAR2');
    });
    sh.leader(VBR.p(spBR * 0.5, s.d3 - 0.07), [VBR.p(spBR * 0.5, s.d3)[0] + 5, VBR.p(0, s.d3)[1] + 14], `${m.bottomRing.topBars.nos}-Ø${m.bottomRing.topBars.dia} TOP (OVERLAP NEAR MIDSPAN)`, 1.5, true);
    sh.leader(VBR.p(spBR * 0.5, 0.07), [VBR.p(spBR * 0.5, 0)[0] + 5, VBR.p(0, 0)[1] - 12], `${m.bottomRing.botBars.nos}-Ø${m.bottomRing.botBars.dia} BOT • 2L-Ø${m.bottomRing.stirrDia} (6+10+6)`, 1.5, true);
    sh.heading('PART L-SECTION OF BOTTOM RING BEAM', [612, 260], 2.0, `SCALE 1:${scBR}`);

    // Section A-A
    const VAA = new CadView(sh, 766, 294, 20, 0, 0);
    VAA.rect(0, 0, s.b3, s.d3, 'OUTLINE');
    VAA.rect(0.05, 0.05, s.b3 - 0.05, s.d3 - 0.05, 'REBAR2');
    for (let i = 0; i < 4; i++) {
      const bx = 0.07 + (i * (s.b3 - 0.14)) / 3;
      VAA.dot([bx, 0.07], 0.55); VAA.dot([bx, s.d3 - 0.07], 0.55);
    }
    sh.dimH(VAA.p(0, 0)[0], VAA.p(s.b3, 0)[0], VAA.p(0, 0)[1] - 5, `${g.botRingW}`, VAA.p(0, 0)[1], 1.55, true);
    sh.dimV(VAA.p(0, 0)[1], VAA.p(0, s.d3)[1], VAA.p(0, 0)[0] - 5, `${g.botRingD}`, VAA.p(0, 0)[0], 1.55);
    sh.heading('SECTION A–A', [781, 276], 1.9, 'SCALE 1:20');

    // ---------------------------------------------------------------------
    // 5. ENLARGED DETAIL OF WALL, BALCONY & CONE JOINT (Lower-Mid-Right)
    // ---------------------------------------------------------------------
    const VJ = new CadView(sh, 728, 224, 25, 0, 0);
    VJ.poly([[0, 0.78], [s.twBot, 0.78], [s.twBot, 0], [s.twBot + s.balW, 0], [s.twBot + s.balW, -s.balT], [s.tCone / s.sa, -s.balT], [s.tCone / s.sa - 0.58, -s.balT - 0.60], [-0.58, -s.balT - 0.60], [0, -s.balT]], 'OUTLINE', true);
    VJ.line([0.05, 0.75], [0.05, -s.balT + 0.05], 'REBAR');
    VJ.line([s.twBot - 0.05, 0.75], [s.twBot - 0.05, -0.05], 'REBAR');
    VJ.line([0.05, -0.05], [s.twBot + s.balW - 0.05, -0.05], 'REBAR');
    VJ.line([0.05, -s.balT + 0.05], [s.twBot + s.balW - 0.05, -s.balT + 0.05], 'REBAR');
    VJ.line([-0.54, -s.balT - 0.55], [0.05, -s.balT + 0.05], 'REBAR');
    VJ.line([s.tCone / s.sa - 0.56, -s.balT - 0.55], [s.tCone / s.sa - 0.05, -s.balT + 0.05], 'REBAR');
    for (let i = 0; i < 6; i++) VJ.dot([0.12 + i * 0.17, -0.11], 0.48);
    VJ.rect(0.10, -0.08, 0.16, 0.14, 'WATER'); // PVC Waterbar
    sh.leader(VJ.p(s.twBot + 0.4, -0.05), [782, 240], [`B2: ${m.balcony.bars.nos}-Ø${m.balcony.bars.dia} HOOPS`, 'PVC WATERBAR 230mm'], 1.65, true);
    sh.heading('DETAIL OF WALL, BALCONY & CONE JOINT', [744, 174], 2.0, 'SCALE 1:25');

    // ---------------------------------------------------------------------
    // 6. ALL 4 STANDARD ACCESSORIES (Ladder, Pipe Collar Plan, Ventilator, Manhole)
    // ---------------------------------------------------------------------
    // (a) Steel Ladder
    const lx0 = 515, ly0 = 144;
    sh.line([lx0, ly0], [lx0 + 60, ly0], 'OUTLINE');
    sh.line([lx0, ly0 + 10], [lx0 + 60, ly0 + 10], 'OUTLINE');
    for (let i = 0; i < 6; i++) sh.line([lx0 + 6 + i * 9.5, ly0], [lx0 + 6 + i * 9.5, ly0 + 10], 'THIN');
    sh.text('Ø20 MS RUNGS @ 250 C/C • ISA 50x50x6', [lx0 + 30, ly0 + 14], 1.6, 'MC');
    sh.heading('STEEL LADDER (600 WIDE)', [lx0 + 30, ly0 - 8], 1.85);

    // (b) Pipe Fixing Detail — True Plan with 16 Radial Trim Bars around Circular Pipe Sleeve!
    const pcx = 636, pcy = 144, pr = 9.5;
    sh.circle([pcx, pcy], pr, 'OUTLINE');
    sh.circle([pcx, pcy], pr + 3.0, 'REBAR');
    sh.circle([pcx, pcy], pr + 4.8, 'REBAR2');
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      const dx = Math.cos(a), dy = Math.sin(a);
      const nx = -dy, ny = dx;
      for (const off of [-2.0, 2.0]) {
        sh.line([pcx + nx * (pr + off) - dx * 18, pcy + ny * (pr + off) - dy * 18], [pcx + nx * (pr + off) + dx * 18, pcy + ny * (pr + off) + dy * 18], 'REBAR');
      }
    }
    sh.leader([pcx + pr + 3.5, pcy + 3.5], [pcx + 24, pcy + 11], [
      `DI K-9: IN Ø${p.inletMm} | OUT Ø${p.outletMm}`,
      `OF Ø${p.overflowMm} | SCOUR Ø${p.scourMm} mm`,
      '16-Ø10 (1500 LONG) + 4-Ø10 HOOPS'
    ], 1.55, true);
    sh.heading('PIPE FIXING DETAIL', [pcx, pcy - 21], 1.85);

    // (c) Ventilator + Lightning Conductor
    const vx = 538, vy = 86;
    sh.rect(vx - 16, vy, vx + 16, vy + 14, 'OUTLINE');
    sh.poly([[vx - 22, vy + 14], [vx + 22, vy + 14], [vx + 18, vy + 17], [vx - 18, vy + 17]], 'OUTLINE', true);
    sh.line([vx, vy + 17], [vx, vy + 27], 'OUTLINE');
    sh.text('Ø1500 x 600 + FLY MESH + LA', [vx + 25, vy + 10], 1.6, 'ML');
    sh.heading('DETAILS OF VENTILATOR', [vx, vy - 7], 1.85);

    // (d) Manhole Ø600
    const mx = 648, my = 86;
    sh.line([mx - 18, my + 2], [mx + 18, my + 12], 'OUTLINE');
    sh.rect(mx - 8, my + 7, mx + 8, my + 14, 'OUTLINE');
    sh.line([mx - 10, my + 14], [mx + 10, my + 14], 'REBAR');
    sh.text('Ø600 • 18G GI COVER • 4-Ø8', [mx + 14, my + 10], 1.6, 'ML');
    sh.heading('MANHOLE DETAIL', [mx, my - 7], 1.85);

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
        sh.text('14', [V.p(tieL - fw - 0.6, 0)[0], V.p(0, 0)[1]], 1.8, 'MR', 'DIM', 0, true);
        sh.text('14', [V.p(tieL + fw + 0.6, 0)[0], V.p(0, 0)[1]], 1.8, 'ML', 'DIM', 0, true);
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
    sh.leader(VF.p(0.95 + 6 * trM, 6 * riM - wM), [378, 456], [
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
        V.rect(-0.25, -0.5, 0.25, 0.8, 'OUTLINE');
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
      V.rect(spanM - 0.15, -0.5, spanM + 0.15, leftKind === 'roof' ? 0 : 0.8, 'OUTLINE'); // stair col
      V.rect(leftKind === 'none' ? -cantM : 0, 0, spanM + cantM, bD, 'OUTLINE');
      const xBarL = leftKind === 'none' ? -cantM + 0.05 : -0.15;
      V.line([xBarL, bD - 0.04], [spanM + cantM - 0.04, bD - 0.04], 'REBAR');
      V.line([xBarL, 0.04], [spanM + cantM - 0.04, 0.04], 'REBAR');
      for (let x = (leftKind === 'none' ? -cantM + 0.15 : 0.25); x < spanM + cantM - 0.08; x += 0.22) V.line([x, 0.04], [x, bD - 0.04], 'REBAR2');
      if (leftLbl) sh.text(leftLbl, [V.p(0, leftKind === 'roof' ? -0.75 : 0.9)[0], V.p(0, leftKind === 'roof' ? -0.75 : 0.9)[1]], 1.45, leftKind === 'roof' ? 'TC' : 'BC');
      if (rightLbl) sh.text(rightLbl, [V.p(spanM, leftKind === 'roof' ? -0.60 : 0.9)[0], V.p(0, leftKind === 'roof' ? -0.60 : 0.9)[1]], 1.45, leftKind === 'roof' ? 'TC' : 'BC');
      sh.text('3-Ø12 TOP & BOT • 2L-Ø8 @ 150 C/C', [V.p(spanM / 2, bD + (leftKind === 'roof' ? 1.05 : 0.22))[0], V.p(0, bD + (leftKind === 'roof' ? 1.05 : 0.22))[1]], 1.45, 'BC', 'REBAR');
      sh.dimH(V.p(0, 0)[0], V.p(spanM, 0)[0], V.p(0, -0.5)[1] - 4, `${Math.round(spanM * 1000)}`, null, 1.45, true);
      sh.heading(title, [V.p(spanM / 2, 0)[0], y0 - 26], 1.85, 'SCALE 1:40');
    };

    drawBeamL(260, 326, 'LANDING BEAM B1 (ON STAGING COLUMN)', 'col', `STAGING COL Ø${g.colDiaMm}`, 'STAIR COL Ø300', 4.6, 1.0);
    drawBeamL(525, 316, 'SECTION 14-14 (BEAM B5 AT ROOF)', 'roof', 'TOP RING BEAM / WALL', 'STAIR COL Ø300', 3.2, 1.0);
    drawBeamL(525, 224, 'LANDING BEAM B3 (ON CONE / BALCONY)', 'cone', 'CONE 46°', 'STAIR COL Ø300', 3.4, 1.0);
    drawBeamL(725, 224, 'LANDING BEAM B4 (STAIR COL)', 'none', '', 'STAIR COL Ø300', 0.9, 1.0);

    // 4 Beam Cross-Sections (B1, B3, B4, B5) at Bottom-Right
    ['SEC B1', 'SEC B3', 'SEC B4', 'SEC B5'].forEach((lbl, idx) => {
      const bx = 515 + idx * 34, by = 110;
      sh.rect(bx, by, bx + 12, by + 16, 'OUTLINE');
      sh.rect(bx + 1.8, by + 1.8, bx + 10.2, by + 14.2, 'REBAR2');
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
    VFS.rect(-0.15, ftM, 0.15, ftM + 1.55, 'OUTLINE');
    VFS.line([-fsM / 2 + 0.06, 0.06], [fsM / 2 - 0.06, 0.06], 'REBAR');
    VFS.line([-0.10, 0.06], [-0.10, ftM + 1.50], 'REBAR');
    VFS.line([0.10, 0.06], [0.10, ftM + 1.50], 'REBAR');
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
      sh.text(b.element.slice(0, 36), [x0 + 35, ym], 2.25, 'ML');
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

      sh.text(b.detail.slice(0, 34), [x0 + 328, ym], 2.15, 'ML');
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
      `• ${inp.tankGrade} (Container / Staging) : ${t.concM30} m3`,
      `• ${inp.foundGrade} (Annular Raft / Stair) : ${t.concM25} m3`,
      `• TOTAL STRUCTURAL RCC : ${t.totalConcM3} m3`,
      `• PCC M15 (100mm Levelling) : ${t.concPcc} m3`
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
      `• IS 3370 Crack Width w_cr: ${des.checks.maxWallCrackMm} mm (<=0.20)`,
      `• IS 1893 Two-Mass Ti / Tc: ${des.staging.twoMass.Ti_full}s / ${des.staging.twoMass.Tc_full}s`,
      `• Sloshing Wave d_max: ${des.loads.sloshingWaveM}m (FB ${des.geometry.freeboard}m)`,
      `• Hydrodynamic Pressure: ${des.checks.hydroPct}% (<=33.3% OK)`,
      `• Governing Lateral Shear: ${des.loads.governingShearKn} kN`,
      `• Raft Bearing q_stat/q_max: ${des.foundation.qStatic_kPa}/${des.foundation.qMaxSeis_kPa} kPa`,
      `• Raft Empty Uplift q_min: ${des.foundation.qMinEmpty_kPa} kPa (>=0)`,
      `• Raft One-Way Shear: ${des.foundation.tauV_raft}/${des.foundation.tauC_raft} MPa`,
      `• IS 13920 SCWB Ratio: ${des.checks.scwbRatio} (>=1.20)`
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
