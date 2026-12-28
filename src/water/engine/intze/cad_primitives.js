/**
 * WaterLite v3.0 — Intze OHT True-Scale A1 CAD Primitives (CadSheet, CadView, Geometry & R12 DXF/SVG Emitter)
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.IntzeCadPrimitives = api;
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

  const CONCRETE = 'concrete'; // fill of concrete that is cut through: hatched, on light grey on the screen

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

    // Hatch of a closed outline of cut concrete: lines at 45 degrees, left open where a text stands. R12 has no HATCH entity.
    hatchOf(pts, step = 2.2) {
      const q = Math.SQRT1_2, lines = [];
      const uv = pts.map(([x, y]) => [(x + y) * q, (y - x) * q]); // along and across the hatch
      const vs = uv.map((p) => p[1]), us = uv.map((p) => p[0]), uMin = Math.min(...us), uMax = Math.max(...us), vMin = Math.min(...vs), vMax = Math.max(...vs);
      const texts = this.ents.filter((e) => e.t === 'T' && e.s).map((e) => {
        const w = tw(e.s, e.h), r = (e.rot * Math.PI) / 180, dx = { L: w / 2, C: 0, R: -w / 2 }[e.align[1]] || 0, dy = { B: e.h / 2, M: 0, T: -e.h / 2 }[e.align[0]] || 0;
        const x = e.p[0] + dx * Math.cos(r) - dy * Math.sin(r), y = e.p[1] + dx * Math.sin(r) + dy * Math.cos(r), a = Math.PI / 4 - r;
        return { u: (x + y) * q, v: (y - x) * q, reach: Math.hypot(w, e.h) / 2 + 0.6, hw: w / 2 + 0.6, hh: e.h / 2 + 0.6, c: Math.cos(a), s: Math.sin(a) };
      }).filter((b) => b.u + b.reach > uMin && b.u - b.reach < uMax && b.v + b.reach > vMin && b.v - b.reach < vMax);
      for (let v = (Math.floor(vMin / step) + 0.5) * step; v < vMax; v += step) {
        const cutsAt = [];
        for (let i = 0; i < uv.length; i++) {
          const a = uv[i], b = uv[(i + 1) % uv.length];
          if ((a[1] <= v) !== (b[1] <= v)) cutsAt.push(a[0] + ((v - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
        }
        cutsAt.sort((a, b) => a - b);
        for (let i = 0; i + 1 < cutsAt.length; i += 2) {
          let runs = [[cutsAt[i], cutsAt[i + 1]]];
          texts.forEach((b) => {
            if (Math.abs(v - b.v) >= b.reach) return;
            // where the line is inside the box of the text
            let lo = -Infinity, hi = Infinity;
            [[b.c, -(v - b.v) * b.s, b.hw], [b.s, (v - b.v) * b.c, b.hh]].forEach(([k, off, half]) => {
              if (Math.abs(k) < 1e-9) { if (Math.abs(off) > half) hi = -Infinity; return; }
              const t1 = (-half - off) / k, t2 = (half - off) / k;
              lo = Math.max(lo, Math.min(t1, t2)); hi = Math.min(hi, Math.max(t1, t2));
            });
            if (hi <= lo) return;
            const from = b.u + lo, to = b.u + hi;
            runs = runs.flatMap(([a1, a2]) => (to <= a1 || from >= a2 ? [[a1, a2]] : [[a1, from], [to, a2]].filter(([x1, x2]) => x2 - x1 > 0.15)));
          });
          runs.forEach(([a1, a2]) => { if (a2 - a1 > 0.15) lines.push([(a1 - v) * q, (a1 + v) * q, (a2 - v) * q, (a2 + v) * q]); });
        }
      }
      return lines;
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
          const fillAttr = !(e.closed && e.fill) ? 'none' : e.fill === CONCRETE ? '#e5e7eb' : e.fill;
          parts.push(`<${tag} points="${ps}" fill="${fillAttr}" stroke="${ls.col}" stroke-width="${ls.sw}"${capJoin}${dash}/>`);
          if (e.closed && e.fill === CONCRETE) {
            const d = this.hatchOf(e.pts).map(([x1, y1, x2, y2]) => `M${x1.toFixed(1)} ${ty(y1).toFixed(1)}L${x2.toFixed(1)} ${ty(y2).toFixed(1)}`).join('');
            if (d) parts.push(`<path d="${d}" fill="none" stroke="${LAYERS.HATCH.col}" stroke-width="${LAYERS.HATCH.sw}"/>`);
          }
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
            if (e.closed && e.fill === CONCRETE) this.hatchOf(e.pts).forEach(([x1, y1, x2, y2]) => line('HATCH', x1, y1, x2, y2));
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
    // The cone tapers, thick at the balcony and thinner at the ring girder: outer face from pOutTop to pOutBot
    const tConeT = g.tConeTop / 1000, tConeB = g.tConeBot / 1000;
    const pOutTop = [xConeInTop + coneNx * tConeT, zConeInTop + coneNz * tConeT], pOutBot = [xConeInBot + coneNx * tConeB, zConeInBot + coneNz * tConeB];
    const outTan = (pOutTop[1] - pOutBot[1]) / (pOutTop[0] - pOutBot[0]), outLen = Math.hypot(1, outTan);
    const outTx = -1 / outLen, outTz = -outTan / outLen;   // along the outer face, down and inward
    const outNx = outTan / outLen, outNz = -1 / outLen;    // out of the concrete
    // A line inside the outer face with the given cover: its x at a level, its level at an x
    const outX = (z, cover = 0) => pOutTop[0] - outNx * cover - (pOutTop[1] - outNz * cover - z) / outTan;
    const outZ = (x, cover = 0) => pOutTop[1] - outNz * cover - (pOutTop[0] - outNx * cover - x) * outTan;
    const xConeOutAtBalc = Math.min(xBalcOut - 0.15, outX(coneTop));
    const coneRootM = outZ(xo3) - B3_bot;
    const zConeOutAtB3 = Math.max(B3_bot + 0.18, outZ(xo3));
    // Anchorage (m) as the container is designed, by working stress: 130 MPa in the bar, bond of IS 456 Table 21 with 60 %
    // more for ribbed bars; a lap in direct tension is 2 Ld or 30 diameters (IS 456 Cl. 26.2.5.1)
    const mem = des.membrane, bond = 1.6 * ({ 35: 1.1, 40: 1.2 }[inp.fckTank] || 1.0);
    const ldM = (dia) => (130 * dia) / (4 * bond) / 1000, lapM = (dia) => Math.max(2 * ldM(dia), 0.03 * dia);
    // Outer meridional bar of the cone: straight along the outer face into the ring girder, Ld from its face and at least
    // to its middle, short hook. coneRingShortM: how much too shallow the girder is for that bar
    // Every bar next to a face lies with its middle at the cover plus half its diameter
    const off = (dia, coverMm = 45) => (coverMm + dia / 2) / 1000, cOut = off(mem.cone.meridOuter.dia);
    const hook = (p, nx, nz) => [p, [p[0] + nx * 0.038, p[1] + nz * 0.038]];
    const xWant = Math.max(xi3 + 0.055, Math.min(r0, xo3 - ldM(mem.cone.meridOuter.dia) / outLen));
    const coneRingShortM = B3_bot + 0.065 - outZ(xWant, cOut);
    const xBarEnd = Math.max(xWant, outX(B3_bot + 0.065, cOut)), xBarTop = outX(B2_top - 0.068, cOut);
    const coneOuterBar = [[xBarTop + 0.28, B2_top - 0.100], [xBarTop + 0.24, B2_top - 0.068], [xBarTop, B2_top - 0.068],
      ...hook([xBarEnd, outZ(xBarEnd, cOut)], -0.75, 0.66)];
    // Feet of the wall's verticals: the outer ones run on along the cone's outer face for a lap with its bars; the inner
    // ones go straight down through the joint, a lap's length from the balcony's top, the last part along the cone
    const xWo = xOuterWall - off(mem.wallVertOuter.dia), pWo = [xWo, Math.min(outZ(xWo, cOut + 0.022), B2_top - 0.05)];
    const lWo = lapM(mem.wallVertOuter.dia), wallOuterFoot = [pWo, ...hook([pWo[0] + outTx * lWo, pWo[1] + outTz * lWo], -outNx, -outNz)];
    const xWi = xInnerWallBot + off(mem.wallVertInnerBot.dia), zWi = Math.max(coneTop - 0.05, outZ(xWi, cOut + 0.022));
    const lWi = Math.max(0.13, lapM(mem.wallVertInnerBot.dia) - (B2_top - zWi));
    const wallInnerFoot = [[xWi, zWi], ...hook([xWi + outTx * lWi, zWi + outTz * lWi], -outNx, -outNz)];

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

    // Brace levels (c/c): the same clear height between all of them, as the columns are designed for
    const braceZ = [], hBrace = g.braceD / 1000, clearH = (B3_bot - fBeamTop - g.nBraceTiers * hBrace) / (g.nBraceTiers + 1);
    for (let i = 1; i <= g.nBraceTiers; i++) {
      braceZ.push(fBeamTop + clearH * i + hBrace * (i - 0.5));
    }

    return {
      R, r0, al, sa, ta, t1, t1e, t2, t2e, edge: edgeTop, edgeTop, edgeBot,
      b1, d1b, twTop, twBot, balW, balT, tCone, b3, d3, bF, dF, tRaft, teRaft,
      rVent, curbW, curbH, rCurbOut, zVentIn, zCurbTop, thVent, thCurbOut, Ru,
      xOuterWall, xInnerWallBot, xB1Out, xBalcOut,
      xo3, xi3, xConeInTop, zConeInTop, xConeInBot, zConeInBot, coneDx, coneDz, coneLen, coneSlopeRad, coneNx, coneNz,
      xConeOutAtBalc, zConeOutAtB3, coneRootM, coneRingShortM, ldM, lapM, coneOuterBar, wallOuterFoot, wallInnerFoot, outX, off, cOut, xWo, xWi, tConeT, tConeB, zBotDomeSoffAtB3,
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

  // Two numbers and the sign between them, as they are written everywhere: "0.13 mm ≤ 0.20 mm"
  function checkText(x, ascii) {
    const n = (v) => (v === null || v === undefined ? '?' : String(v)), u = x.unit ? (x.unit === '%' ? '%' : ` ${x.unit}`) : '';
    const t = `${n(x.value)}${u} ${x.op === '<=' ? '≤' : '≥'} ${n(x.limit)}${u}`;
    const bad = x.pass ? t : t.replace('≤', '>').replace('≥', '<');
    return ascii ? bad.replace('≤', '<=').replace('≥', '>=').replace(/²/g, '2') : bad;
  }

  // One line for each check: the row that failed, else the one nearest to its limit
  function checkSummary(des) {
    const near = (x) => (x.limit === 0 ? 0 : x.op === '<=' ? x.value / x.limit : x.limit / x.value), best = new Map();
    des.checkRows.forEach((x) => { const b = best.get(x.key); if (!b || (b.pass && (!x.pass || near(x) > near(b)))) best.set(x.key, x); });
    return [...best.values()];
  }

  return {
    SW, SH, GAP, SCALES, LAYERS, CONCRETE,
    dxfAscii, esc, tw, dist, ord, fitScale, arcPts,
    CadSheet, CadView, getLevelsAndShapes, raftPoly, checkText, checkSummary
  };
});
