/**
 * WaterLite Hydraulic Network Solver
 * Implements the Global Gradient Algorithm (Todini & Pilati, 1988)
 * Supporting:
 *  - Hazen-Williams & Darcy-Weisbach headloss
 *  - Reservoirs, Elevated Tanks, Junctions, Pipes, Centrifugal Pumps
 *  - Control Valves: PRV (Pressure Reducing Valve) & FCV (Flow Control Valve)
 *  - Extended Period Simulation (24-Hour EPS with hourly demand pattern & tank level tracking)
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.WaterSolver = api;
  root.WaterLiteSolver = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * Depths of water in a tank, m: { least, first, full }, always in this order. One rule for every calculation and every file.
   * What a tank has of its own is kept, however small. What it does not have: 5 m when full (more if the others stand higher),
   * 70 % of that at the start, 0.8 m at the least (16 % of the full depth in a tank too shallow for it).
   */
  function tankDepths(t) {
    const own = (v) => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null), r2 = (v) => Number(v.toFixed(2));
    const min = own(t.minLevel), max = own(t.maxLevel), start = own(t.initialLevel);
    const full = max ?? Math.max(5, start ?? 0, min === null ? 0 : min + 1);
    const first = start ?? r2(Math.max(min === null ? 0 : Math.min(min, full), full * 0.7));
    return { least: Math.min(min ?? (first > 0.8 ? 0.8 : r2(full * 0.16)), first), first, full: Math.max(full, first) };
  }
  const firstDepth = (t) => tankDepths(t).first;

  const GRAVITY = 9.80665;          // m/s^2
  const WATER_DENSITY = 1000.0;     // kg/m^3
  const KINEMATIC_VISC = 1.004e-6;  // m^2/s at 20 C
  const Q_MIN = 1e-7;               // m^3/s regularization floor
  const DEFAULT_PUMP_EFF = 0.75;    // 75% efficiency
  const DEFAULT_PATTERN = [
    0.55, 0.45, 0.40, 0.42, 0.55, 0.85,
    1.25, 1.45, 1.35, 1.15, 1.00, 0.95,
    1.00, 0.95, 0.90, 0.95, 1.10, 1.30,
    1.40, 1.35, 1.15, 0.95, 0.75, 0.62
  ];

  /**
   * The highest pressure is no hard limit: up to OVER_LIMIT_OK_M above it is a warning ('warn'), more is a failure ('fail'), within
   * it ''. The least pressure has no such margin.
   */
  const OVER_LIMIT_OK_M = 5;
  const LOW_VELOCITY_MS = 0.3, SMALL_PIPE_MM = 110, MAX_VELOCITY_MS = 3; // a pipe up to SMALL_PIPE_MM may run slower: no smaller size is laid
  /** The velocity limits of a project, { min, max } in m/s; one left empty (0) is the app's own. */
  const velocityLimits = (criteria) => {
    const own = (k, standard) => (Number(criteria && criteria[k]) > 0 ? Number(criteria[k]) : standard);
    return { min: own('minVelocityMs', LOW_VELOCITY_MS), max: own('maxVelocityMs', MAX_VELOCITY_MS) };
  };
  /** 'high', 'low' or '' for the velocity of a link; a closed pipe, one without water, a pump and a valve are neither. */
  const velocitySide = (link, velocity, active, limits) => {
    if (!link || (link.type && link.type !== 'pipe') || link.status === 'closed' || active === false || !Number.isFinite(velocity)) return '';
    return velocity > limits.max ? 'high' : Number(velocity.toFixed(2)) < limits.min && (Number(link.diameter) || SMALL_PIPE_MM) > SMALL_PIPE_MM ? 'low' : '';
  };
  /** The pressure limits of a project, { minP, maxP } in m of water; one left empty is the app's own. */
  const pressureLimits = (criteria) => {
    const own = (k, standard) => { const v = criteria ? criteria[k] : null; return v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : standard; };
    return { minP: own('minPressureM', 17), maxP: own('maxPressureM', 28) };
  };
  const LEAST = 1e-6; // m, what a solution leaves open; no slack on the least pressure
  /** 'low', 'high' or '' (within the limits), the one rule of the map, the tables and the simulation. While fire water is drawn only zero counts. */
  const pressureSide = (pressure, limits, fire) => (pressure < (fire ? 0 : limits.minP) - LEAST ? 'low' : overLimit(pressure, limits.maxP) ? 'high' : '');
  /** The settings of a network with the limits of its project, for the warnings of the solver. */
  const withLimits = (settings, criteria) => Object.assign({}, settings, { minPressure: pressureLimits(criteria).minP, maxVelocity: velocityLimits(criteria).max });
  const overLimit = (pressure, limit) => (pressure > limit + OVER_LIMIT_OK_M + 0.005 ? 'fail' : pressure > limit + 0.005 ? 'warn' : '');

  function darcyFrictionFactor(Qabs, D, roughnessM) {
    const area = (Math.PI * D * D) / 4;
    const v = Qabs / area;
    const Re = (v * D) / KINEMATIC_VISC;

    if (Re <= 2000) return 64.0 / Math.max(Re, 1.0);

    const relRough = Math.max(roughnessM, 1e-7) / D;
    const swameeJain = (reVal) => {
      const term = relRough / 3.7 + 5.74 / Math.pow(reVal, 0.9);
      const logTerm = Math.log10(term);
      return 0.25 / (logTerm * logTerm);
    };

    if (Re >= 4000) return swameeJain(Re);
    const fLam = 64.0 / 2000.0;
    const fTurb = swameeJain(4000.0);
    return fLam + ((Re - 2000.0) / 2000.0) * (fTurb - fLam);
  }

  // CPHEEO March 2024 Sec. 6.6(iv) (p. 292): Actual Internal Diameter (ID) for IS 4984:2016 HDPE PE100 PN6 (SDR 21)
  const HDPE_OD_TO_ID_PN6 = {
    63: 56.6, 75: 67.6, 90: 81.4, 110: 99.4, 125: 113.0,
    140: 126.6, 160: 144.6, 180: 162.8, 200: 180.8, 225: 203.4, 250: 226.2, 280: 253.2, 315: 284.8
  };

  // Thicker classes: ID = OD x (1 - 2 / SDR)
  const HDPE_CLASS_SDR = [[/PN\s*-?\s*16/, 9], [/PN\s*-?\s*12\.?5/, 11], [/PN\s*-?\s*10/, 13.6], [/PN\s*-?\s*8/, 17]];

  // HDPE pressure pipe is named by OUTSIDE diameter. No material given: up to 160 mm counts as HDPE, as in the surge check and the BOQ.
  function isHdpePipe(link) {
    const m = String((link && link.material) || '').trim();
    if (!m) return (Number(link && link.diameter) || 110) <= 160;
    return /HDPE|MDPE|\bPE\b|\bPE\s*-?\s*(80|100)/i.test(m) && !/DWC|PVC/i.test(m);
  }

  /**
   * Inside diameter (mm) used for friction and velocity.
   * innerDia (from an EPANET file) wins while the pipe still has the size it was given for (innerDiaOf).
   */
  function effectivePipeInnerDiaMm(link, opts) {
    const rawD = Number(link && link.diameter) || 110;
    if ((opts && opts.useActualHdpeId === false) || !isHdpePipe(link)) return rawD;
    if (link && Number(link.innerDia) > 0 && Number(link.innerDiaOf) === rawD) return Number(link.innerDia);
    const tag = `${(link && link.pressureClass) || ''} ${(link && link.material) || ''}`.toUpperCase();
    const cls = HDPE_CLASS_SDR.find(([re]) => re.test(tag));
    if (cls) return Number((rawD * (1 - 2 / cls[1])).toFixed(1));
    return HDPE_OD_TO_ID_PN6[Math.round(rawD)] || Number((rawD * 0.904).toFixed(1));
  }

  /**
   * Losses at bends, tees and valves, as a share of the pipe's own friction loss (network.settings.minorLossPct; the design
   * sets it, 10 % by CPHEEO 2024 Sec. 6.6, p. 292: "the length of pipes can be increased by 10%"). Not given: none.
   */
  function pipeLossFactor(network) {
    return 1 + Math.max(0, Number(network && network.settings && network.settings.minorLossPct) || 0) / 100;
  }

  /**
   * Evaluate headloss (m) and derivative dh/dQ for Pipes, Pumps, Open PRVs, and FCVs
   */
  function evaluateLink(link, Q, formula, solveOpts) {
    if (link.type === 'pump') {
      const Hd = Math.max(Number(link.designHead) || 20, 0.1);
      const Qd = Math.max((Number(link.designFlow) || 20) / 1000.0, 1e-5);
      const Hfull = link.shutoffHead && Number(link.shutoffHead) > Hd
        ? Number(link.shutoffHead)
        : (4.0 / 3.0) * Hd;
      const a = (Hfull - Hd) / (Qd * Qd);
      // Another speed moves the curve: flow with the speed, head with its square, so H = s2 H0 - a Q2
      const H0 = Hfull * (link.speed2 === undefined ? 1 : link.speed2);

      if (Q < 0) {
        const steep = 1e7;
        return { h: -H0 + steep * Q, dh: steep, pumpHead: H0 };
      }
      const Hp = H0 - a * Q * Q;
      const dh = Math.max(2.0 * a * Math.max(Q, 1e-5), 1e-4);
      return { h: -Hp, dh, pumpHead: Hp };
    }

    if (link.type === 'valve') {
      const D = Math.max((Number(link.diameter) || 150) / 1000.0, 0.01);
      const area = (Math.PI * D * D) / 4;
      // Minor loss for fully open valve: K = 0.2 => h = K / (2g A^2) * |Q|Q
      const Ropen = 0.2 / (2.0 * GRAVITY * area * area);
      const Qabs = Math.abs(Q);
      const sign = Q >= 0 ? 1.0 : -1.0;

      if (link.valveType === 'FCV') {
        const Qset = Math.max((Number(link.setting) || 20) / 1000.0, 1e-6);
        if (Q > Qset) {
          // Steep throttling slope enforces Q <= Qset cleanly without creating singular matrices
          const Kthrottle = 5e6;
          const hOpenAtSet = Ropen * Qset * Qset;
          return {
            h: hOpenAtSet + Kthrottle * (Q - Qset),
            dh: Kthrottle
          };
        }
      }

      if (Qabs < Q_MIN) {
        const slope = Math.max(2.0 * Ropen * Q_MIN, 1e-4);
        return { h: slope * Q, dh: slope };
      }
      return {
        h: sign * Ropen * Qabs * Qabs,
        dh: Math.max(2.0 * Ropen * Qabs, 1e-4)
      };
    }

    // Pipe
    const L = Math.max(Number(link.length) || 100, 0.01) * ((solveOpts && solveOpts.lossFactor) || 1);
    const D = Math.max(effectivePipeInnerDiaMm(link, solveOpts) / 1000.0, 0.005);
    const Qabs = Math.abs(Q);
    const sign = Q >= 0 ? 1.0 : -1.0;
    // The pipe's own loss coefficient K (from an EPANET file): h = K V^2 / 2g
    const Rk = Number(link.minorLoss) > 0 ? (8.0 * Number(link.minorLoss)) / (Math.PI * Math.PI * GRAVITY * Math.pow(D, 4)) : 0;

    if (formula === 'DW') {
      const epsM = Math.max(Number(link.roughnessDW ?? 0.1), 0.0001) / 1000.0;
      const Qreg = Math.max(Qabs, Q_MIN);
      const f = darcyFrictionFactor(Qreg, D, epsM);
      const R = (8.0 * f * L) / (Math.PI * Math.PI * GRAVITY * Math.pow(D, 5)) + Rk;
      if (Qabs < Q_MIN) {
        const slope = 2.0 * R * Q_MIN;
        return { h: slope * Q, dh: Math.max(slope, 1e-6) };
      }
      return { h: sign * R * Qabs * Qabs, dh: Math.max(2.0 * R * Qabs, 1e-6) };
    }

    const C = Math.max(Number(link.roughness) || 130, 10);
    const n = 1.852;
    const R = (10.67 * L) / (Math.pow(C, n) * Math.pow(D, 4.8704));
    if (Qabs < Q_MIN) {
      const slope = n * R * Math.pow(Q_MIN, n - 1) + 2.0 * Rk * Q_MIN;
      return { h: slope * Q, dh: Math.max(slope, 1e-6) };
    }
    return { h: sign * (R * Math.pow(Qabs, n) + Rk * Qabs * Qabs), dh: Math.max(n * R * Math.pow(Qabs, n - 1) + 2.0 * Rk * Qabs, 1e-6) };
  }

  /**
   * Dense Gaussian elimination with partial pivoting for A * x = b
   */
  function solveLinearSystem(A, b) {
    const n = b.length;
    if (n === 0) return [];
    const M = A.map((row, i) => {
      const r = new Float64Array(n + 1);
      for (let j = 0; j < n; j++) r[j] = row[j];
      r[n] = b[i];
      return r;
    });

    for (let col = 0; col < n; col++) {
      let maxRow = col;
      let maxVal = Math.abs(M[col][col]);
      for (let row = col + 1; row < n; row++) {
        const val = Math.abs(M[row][col]);
        if (val > maxVal) {
          maxVal = val;
          maxRow = row;
        }
      }
      if (maxVal < 1e-15) return null;
      if (maxRow !== col) {
        const tmp = M[col];
        M[col] = M[maxRow];
        M[maxRow] = tmp;
      }
      const pivot = M[col][col];
      for (let row = col + 1; row < n; row++) {
        const factor = M[row][col] / pivot;
        if (factor === 0) continue;
        M[row][col] = 0;
        for (let k = col + 1; k <= n; k++) {
          M[row][k] -= factor * M[col][k];
        }
      }
    }

    const x = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      let sum = M[i][n];
      for (let j = i + 1; j < n; j++) sum -= M[i][j] * x[j];
      x[i] = sum / M[i][i];
    }
    return x;
  }

  /**
   * Exact Sparse Minimum-Degree Gaussian Elimination for A * x = b
   * Solves 16,000+ node hydraulic networks in milliseconds with machine precision (~1e-12),
   * supporting both symmetric (pipes/pumps/FCV) and non-symmetric (active PRV) matrices.
   */
  function solveSparseSystem(rows, colRows, b) {
    const n = b.length;
    if (n === 0) return [];

    // For tiny systems (<= 60 unknowns), dense partial-pivoting is even simpler and faster
    if (n <= 60) {
      const denseA = Array.from({ length: n }, () => new Float64Array(n));
      for (let i = 0; i < n; i++) {
        rows[i].forEach((val, j) => { denseA[i][j] = val; });
      }
      return solveLinearSystem(denseA, b);
    }

    const rhs = Float64Array.from(b);
    const eliminated = new Uint8Array(n);
    const order = new Int32Array(n);
    const buckets = [];
    let minDeg = n + 1;

    function pushBucket(i) {
      const d = rows[i].size;
      if (!buckets[d]) buckets[d] = [];
      buckets[d].push(i);
      if (d < minDeg) minDeg = d;
    }

    for (let i = 0; i < n; i++) pushBucket(i);

    for (let step = 0; step < n; step++) {
      let p = -1;
      while (minDeg < buckets.length) {
        const bkt = buckets[minDeg];
        if (!bkt || bkt.length === 0) { minDeg++; continue; }
        const cand = bkt.pop();
        if (eliminated[cand] || rows[cand].size !== minDeg) continue;
        const diag = rows[cand].get(cand) || 0;
        if (Math.abs(diag) > 1e-13) { p = cand; break; }
      }

      // Fallback linear scan if bucket pointer drifted
      if (p === -1) {
        let bestDeg = Infinity;
        for (let i = 0; i < n; i++) {
          if (eliminated[i]) continue;
          const diag = rows[i].get(i) || 0;
          if (Math.abs(diag) > 1e-13 && rows[i].size < bestDeg) {
            bestDeg = rows[i].size;
            p = i;
          }
        }
      }
      if (p === -1) return null; // Singular

      eliminated[p] = 1;
      order[step] = p;
      const pRow = rows[p];
      const pivVal = pRow.get(p);

      // Collect active off-diagonal entries of pivot row
      const offCols = [];
      pRow.forEach((val, col) => {
        if (col !== p && !eliminated[col] && val !== 0) offCols.push(col, val);
      });

      const affected = Array.from(colRows[p]);
      for (let aIdx = 0; aIdx < affected.length; aIdx++) {
        const r = affected[aIdx];
        if (r === p || eliminated[r]) continue;
        const rRow = rows[r];
        const rVal = rRow.get(p);
        if (!rVal) continue;

        const factor = rVal / pivVal;
        rRow.delete(p);
        colRows[p].delete(r);
        rhs[r] -= factor * rhs[p];

        for (let k = 0; k < offCols.length; k += 2) {
          const c = offCols[k];
          const pVal = offCols[k + 1];
          const nv = (rRow.get(c) || 0) - factor * pVal;
          if (Math.abs(nv) < 1e-15) {
            rRow.delete(c);
            colRows[c].delete(r);
          } else {
            rRow.set(c, nv);
            colRows[c].add(r);
          }
        }
        pushBucket(r);
      }
    }

    // Back-substitution in reverse elimination order
    const x = new Float64Array(n);
    for (let step = n - 1; step >= 0; step--) {
      const p = order[step];
      const pRow = rows[p];
      let sum = rhs[p];
      pRow.forEach((val, c) => {
        if (c !== p) sum -= val * x[c];
      });
      x[p] = sum / pRow.get(p);
    }
    return x;
  }

  // Last elimination order & factor pattern. A design run solves the same pipe layout dozens of times.
  let symCache = null;

  // Order the unknowns (minimum degree) and find the factor pattern for a network whose unknown-unknown links are ei[k]-ej[k]
  function analyseSymmetric(n, ei, ej) {
    const m = ei.length;
    if (symCache && symCache.n === n && symCache.ei.length === m) {
      let same = true;
      for (let k = 0; k < m; k++) if (symCache.ei[k] !== ei[k] || symCache.ej[k] !== ej[k]) { same = false; break; }
      if (same) return symCache;
    }
    const nb = Array.from({ length: n }, () => new Set());
    for (let k = 0; k < m; k++) { nb[ei[k]].add(ej[k]); nb[ej[k]].add(ei[k]); }
    const buckets = [], pos = new Int32Array(n).fill(-1);
    let minDeg = 0;
    const push = (i) => { const d = nb[i].size; (buckets[d] || (buckets[d] = [])).push(i); if (d < minDeg) minDeg = d; };
    for (let i = 0; i < n; i++) push(i);
    for (let step = 0; step < n;) {
      const bkt = buckets[minDeg];
      if (!bkt || !bkt.length) { minDeg++; continue; }
      const p = bkt.pop();
      if (pos[p] >= 0 || nb[p].size !== minDeg) continue;
      pos[p] = step++;
      const around = Array.from(nb[p]);
      for (let a = 0; a < around.length; a++) {
        const s = nb[around[a]];
        s.delete(p);
        for (let c = 0; c < around.length; c++) if (c !== a) s.add(around[c]);
      }
      around.forEach(push);
      nb[p] = null;
    }
    // Upper triangle by column (duplicates from parallel pipes are simply summed later)
    const Ap = new Int32Array(n + 1), Ai = new Int32Array(m), slot = new Int32Array(m);
    for (let k = 0; k < m; k++) Ap[Math.max(pos[ei[k]], pos[ej[k]]) + 1]++;
    for (let i = 0; i < n; i++) Ap[i + 1] += Ap[i];
    const next = Ap.slice();
    for (let k = 0; k < m; k++) {
      const a = pos[ei[k]], b = pos[ej[k]], q = next[Math.max(a, b)]++;
      Ai[q] = Math.min(a, b); slot[k] = q;
    }
    const parent = new Int32Array(n).fill(-1), flag = new Int32Array(n), cnt = new Int32Array(n);
    for (let k = 0; k < n; k++) {
      flag[k] = k;
      for (let p = Ap[k]; p < Ap[k + 1]; p++) {
        for (let i = Ai[p]; flag[i] !== k; i = parent[i]) { if (parent[i] === -1) parent[i] = k; cnt[i]++; flag[i] = k; }
      }
    }
    const Lp = new Int32Array(n + 1);
    for (let k = 0; k < n; k++) Lp[k + 1] = Lp[k] + cnt[k];
    symCache = { n, ei, ej, pos, Ap, Ai, slot, parent, Lp, Li: new Int32Array(Lp[n]), Lx: new Float64Array(Lp[n]) };
    return symCache;
  }

  // Exact sparse LDL' solve of a symmetric system: diag[i] on the diagonal, off[k] at (ei[k], ej[k]). null when singular.
  function solveSymmetric(sym, diag, off, b) {
    const { n, pos, Ap, Ai, slot, parent, Lp, Li, Lx } = sym;
    const Ax = new Float64Array(Ai.length), D = new Float64Array(n), Y = new Float64Array(n), x = new Float64Array(n);
    const flag = new Int32Array(n).fill(-1), used = new Int32Array(n), pat = new Int32Array(n);
    for (let k = 0; k < off.length; k++) Ax[slot[k]] = off[k];
    for (let i = 0; i < n; i++) { D[pos[i]] = diag[i]; x[pos[i]] = b[i]; }
    for (let k = 0; k < n; k++) {
      let top = n;
      flag[k] = k;
      for (let p = Ap[k]; p < Ap[k + 1]; p++) {
        let i = Ai[p], len = 0;
        Y[i] += Ax[p];
        for (; flag[i] !== k; i = parent[i]) { pat[len++] = i; flag[i] = k; }
        while (len > 0) pat[--top] = pat[--len];
      }
      const d0 = D[k];
      for (; top < n; top++) {
        const i = pat[top], yi = Y[i], end = Lp[i] + used[i];
        Y[i] = 0;
        for (let p = Lp[i]; p < end; p++) Y[Li[p]] -= Lx[p] * yi;
        const l = yi / D[i];
        D[k] -= l * yi;
        Li[end] = k; Lx[end] = l; used[i]++;
      }
      Y[k] = 0;
      if (!(D[k] > d0 * 1e-14)) return null;
    }
    for (let k = 0; k < n; k++) { const v = x[k]; for (let p = Lp[k]; p < Lp[k + 1]; p++) x[Li[p]] -= Lx[p] * v; }
    for (let k = n - 1; k >= 0; k--) { let v = x[k] / D[k]; for (let p = Lp[k]; p < Lp[k + 1]; p++) v -= Lx[p] * x[Li[p]]; x[k] = v; }
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) out[i] = x[pos[i]];
    return out;
  }

  /** What is said about a flow control valve that lets less water through than is needed behind it: one of a result's `valvesShort`. */
  function tightValveText(v, isHi) {
    const set = v.settingLps.toFixed(2), need = v.needLps.toFixed(2);
    return isHi ? `वॉल्व ${v.label} ${set} L/s ही जाने देता है, पर उसके पीछे ${need} L/s चाहिए: उसकी सेटिंग बढ़ाएँ या उस हिस्से को कहीं और से भी पानी दें`
      : `Valve ${v.label} lets only ${set} L/s through, but ${need} L/s are needed behind it: raise its setting or feed that part from elsewhere too`;
  }

  /**
   * One moment of the network. A tank that is full takes in no more than it gives: its inlet valves throttle, as EPANET shuts the
   * pipes into a full tank. Without that the water of a higher source would go on running into it and hold the pressure down. For
   * the solution the pipes that bring water into such a tank end at a point of their own, which takes what the tank passes on
   * through its other pipes (often nothing). `fullTanks` in the result: the ids of the tanks whose inlets are throttled.
   * Only a pipe that leads to another source can bring water into a tank. In all others the flow towards it is what the solution
   * leaves open (at no demand, say); they stay on the tank, which holds up the pressure there.
   */
  function solveNetwork(network, options = {}) {
    const pumps = (network.links || []).filter((l) => l.type === 'pump' && l.vfd === true && l.status !== 'closed');
    return pumps.length ? solveWithVfd(network, options, pumps) : solveAtFullSpeed(network, options);
  }

  /** The pressure a VFD pump holds, in m. */
  const vfdTarget = (l) => (Number(l.vfdTarget) > 0 ? Number(l.vfdTarget) : 19);

  /**
   * The junctions that get their water through this pump alone: its speed follows the lowest pressure among them. What lies behind
   * another VFD pump belongs to that one. null: a second way, a tank or a reservoir feeds them too, so this pump cannot hold their pressure.
   */
  function vfdArea(network, pump) {
    const byId = new Map(network.nodes.map((n) => [n.id, n])), next = new Map(), seen = new Set([pump.to]), ids = [pump.to];
    network.links.forEach((l) => {
      if (l === pump || l.status === 'closed') return;
      [[l.from, l.to], [l.to, l.from]].forEach(([a, b]) => { if (!next.has(a)) next.set(a, []); next.get(a).push({ to: b, l }); });
    });
    for (let i = 0; i < ids.length; i++) {
      const n = byId.get(ids[i]);
      if (!n || n.id === pump.from || n.type !== 'junction') return null;
      (next.get(n.id) || []).forEach(({ to, l }) => {
        if (seen.has(to) || (l.type === 'pump' && l.vfd === true && l.from === n.id)) return;
        seen.add(to); ids.push(to);
      });
    }
    return ids;
  }

  /**
   * Pumps with a variable frequency drive: each runs at the speed at which the lowest pressure of its area is the one it is set to,
   * never faster than its full speed. Where gravity alone gives that pressure it stands still and the water goes by its bypass:
   * a speed at which the pump neither lifts nor holds back. linkResults of the pump: speed (of the full one), vfd: 'holds' | 'full' | 'bypass'.
   */
  function solveWithVfd(network, options, pumps) {
    const at = pumps.map((l) => {
      const Hd = Math.max(Number(l.designHead) || 20, 0.1), Qd = Math.max(Number(l.designFlow) || 20, 0.01), H0 = Number(l.shutoffHead) > Hd ? Number(l.shutoffHead) : 4 / 3 * Hd;
      return { l, H0, a: (H0 - Hd) / (Qd * Qd), area: vfdArea(network, l), s2: 1, state: 'full', least: null };
    });
    let r = null;
    for (let round = 0; round < 40; round++) {
      const as = new Map(at.map((p) => [p.l, Object.assign({}, p.l, { speed2: p.s2 })]));
      r = solveAtFullSpeed(Object.assign({}, network, { links: network.links.map((l) => as.get(l) || l) }), options);
      if (!r.ok) return r;
      let moved = false;
      at.forEach((p) => {
        const lr = r.linkResults[p.l.id];
        if (!p.area || !lr || !lr.active) return;
        const q = Math.max(0, lr.flowLps), lift = p.s2 * p.H0 - p.a * q * q;
        p.least = null;
        p.area.forEach((id) => { const n = r.nodeResults[id]; if (n && n.connected && n.pressure !== null && (p.least === null || n.pressure < p.least)) p.least = n.pressure; });
        if (p.least === null) return;
        const want = Math.max(0, lift + vfdTarget(p.l) - p.least), s2 = Math.min(1, (want + p.a * q * q) / p.H0);
        p.state = s2 >= 1 ? 'full' : want > 0 ? 'holds' : 'bypass';
        if (Math.abs(s2 - p.s2) * p.H0 > 1e-4) { p.s2 = s2; moved = true; }
      });
      if (!moved) break;
    }
    at.forEach((p) => {
      const lr = r.linkResults[p.l.id];
      if (!lr || !lr.active) return;
      Object.assign(lr, { speed: Math.sqrt(p.s2), vfd: p.state, target: vfdTarget(p.l), least: p.least });
      if (p.state === 'bypass') { r.summary.totalPumpPowerKw -= lr.powerKw; lr.powerKw = 0; }
      if (!p.area) r.warnings.push(`Pump ${p.l.label || p.l.id}: its area is fed by another way too, so the VFD cannot hold the pressure there and runs at full speed.`);
      else if (p.state === 'full' && p.least !== null && p.least < vfdTarget(p.l) - 0.05) r.warnings.push(`Pump ${p.l.label || p.l.id} runs at full speed and still gives only ${p.least.toFixed(1)} m of the ${vfdTarget(p.l)} m it is set to.`);
    });
    return r;
  }

  /** One state of the network, pumps at the speed they have. */
  function solveAtFullSpeed(network, options = {}) {
    const open = solveOnce(network, options), levels = options.tankLevels;
    if (!open.ok) return open;
    const full = network.nodes.filter((n) => {
      if (n.type !== 'tank') return false;
      const d = tankDepths(n);
      return (levels && levels.has(n.id) ? levels.get(n.id) : d.first) > d.full - 1e-9;
    // ends: pipe -> where it ends instead of in the tank: '' the common point, its own id: a dead end, as it would carry water away
    }).map((tank) => ({ tank, links: network.links.filter((l) => (l.from === tank.id) !== (l.to === tank.id)), ends: new Map(), lps: 0 }));
    const pointOf = (t, l) => `${t.tank.id}\u0000${t.ends.get(l)}`;
    // The pipes of a tank that lead to another source: a tank, a reservoir or a junction that gives water, not by way of this tank
    const fedPipes = ({ tank, links }) => {
      const next = new Map(), mult = options.demandMultiplier !== undefined ? options.demandMultiplier : 1, seen = new Set([tank.id]), join = (a, b) => { if (!next.has(a)) next.set(a, []); next.get(a).push(b); };
      network.links.forEach((l) => { if (l.status !== 'closed') { join(l.from, l.to); join(l.to, l.from); } });
      const queue = network.nodes.filter((n) => n.id !== tank.id && (n.type === 'tank' || n.type === 'reservoir' || Number(n.demand) * mult < 0)).map((n) => n.id);
      queue.forEach((id) => seen.add(id));
      for (let i = 0; i < queue.length; i++) (next.get(queue[i]) || []).forEach((id) => { if (!seen.has(id)) { seen.add(id); queue.push(id); } });
      return new Set(links.filter((l) => { const far = l.from === tank.id ? l.to : l.from; return seen.has(far); }));
    };
    let r = open, released = false;
    for (let round = 0, changed = full.length > 0; changed && round < 150; round++) {
      changed = released; released = false;
      full.forEach((t) => {
        if (t.free || (changed && round > 15)) return; // they go round in a circle: one tank and one pipe at a time
        const level = r.nodeResults[t.tank.id].head, into = (l) => (l.to === t.tank.id ? 1 : -1) * r.linkResults[l.id].flowLps, sum = (list) => list.reduce((q, l) => q + into(l), 0), common = t.links.find((l) => t.ends.get(l) === '');
        if (common) {
          const head = r.nodeResults[pointOf(t, common)].head;
          if (head !== null && head < level - 1e-6) { t.ends.clear(); changed = true; return; } // the pipes no longer reach the level of the tank: it gives through them again
        } else if (sum(t.links) <= 1e-6) return;
        if (!t.fed) t.fed = fedPipes(t);
        t.links.forEach((l) => {
          if (changed && round > 15) return;
          const was = t.ends.get(l);
          let end = was;
          if (was === undefined) { if (into(l) > 1e-6 && t.fed.has(l)) end = ''; }
          else if (was === '') { if (into(l) < -1e-6) end = l.id; }
          else { const head = r.nodeResults[pointOf(t, l)].head; if (head !== null && head < level - 1e-6) end = undefined; } // the tank gives through this one
          if (end === was) return;
          changed = true;
          if (end === undefined) t.ends.delete(l); else t.ends.set(l, end);
        });
        const lps = Math.max(0, -sum(t.links.filter((l) => !t.ends.has(l))));
        if (Math.abs(lps - t.lps) > (round > 30 ? 1e-3 : 1e-6) * Math.max(1, lps)) { t.lps = lps; changed = true; }
      });
      if (!changed) break;
      const points = new Map(), links = network.links.map((l) => {
        const at = full.filter((t) => t.ends.has(l));
        if (!at.length) return l;
        const moved = Object.assign({}, l);
        at.forEach((t) => {
          const id = pointOf(t, l);
          points.set(id, { id, label: t.tank.label, type: 'junction', elevation: t.tank.elevation, demand: t.ends.get(l) === '' ? t.lps : 0, inlet: true });
          moved[l.to === t.tank.id ? 'to' : 'from'] = id;
        });
        return moved;
      });
      const next = points.size ? solveOnce(Object.assign({}, network, { nodes: network.nodes.concat(...points.values()), links }), options) : open;
      if (!next.ok) return open;
      r = next;
      // Two full tanks on one network without demand: one of them, the higher, has to hold up the pressure
      const cut = new Set(network.nodes.filter((n) => open.nodeResults[n.id].connected && !r.nodeResults[n.id].connected).map((n) => n.id));
      if (!cut.size) continue;
      const by = full.filter((t) => [...t.ends.keys()].some((l) => cut.has(l.from) || cut.has(l.to)));
      if (!by.length) return open;
      const top = by.reduce((a, b) => (r.nodeResults[b.tank.id].head > r.nodeResults[a.tank.id].head ? b : a));
      top.free = true; top.ends.clear(); changed = released = true;
    }
    const held = full.filter((t) => t.ends.size);
    held.forEach((t) => {
      t.ends.forEach((_, l) => { delete r.nodeResults[pointOf(t, l)]; });
      r.nodeResults[t.tank.id].demand += t.lps;
      r.summary.totalSupplyLps -= t.lps;
    });
    if (held.length) r.fullTanks = held.map((t) => t.tank.id);
    return r;
  }

  /**
   * Solve single steady-state snapshot (with PRV/FCV outer status loop)
   * @param {Object} network
   * @param {Object} [options] - { demandMultiplier: 1.0, tankLevels: Map<id, level> }
   */
  function solveOnce(network, options = {}) {
    const nodes = network.nodes || [];
    const links = network.links || [];
    const formula = (network.settings && network.settings.formula) || network.formula || 'HW';
    const demandMult = options.demandMultiplier !== undefined ? options.demandMultiplier : 1.0, demandOf = (n) => (Number(n.demand) || 0) * (n.inlet ? 1 : demandMult);
    const tankLevelsOverride = options.tankLevels || null;
    const linkOpts = Object.assign({}, options, { lossFactor: pipeLossFactor(network) });
    const warnings = [];
    const errors = [];

    if (nodes.length === 0) {
      return { ok: false, errors: ['Network is empty. Add a Reservoir/Tank and Junctions first.'], warnings, nodeResults: {}, linkResults: {} };
    }

    const nodeMap = new Map();
    nodes.forEach((n) => nodeMap.set(n.id, n));

    // Fixed-head sources (Reservoirs + Tanks)
    const fixedNodes = new Map();
    const currentTankLevels = {};
    nodes.forEach((n) => {
      if (n.type === 'reservoir') {
        fixedNodes.set(n.id, Number(n.head ?? n.elevation ?? 0));
      } else if (n.type === 'tank') {
        const elev = Number(n.elevation ?? 0);
        const lvl = tankLevelsOverride && tankLevelsOverride.has(n.id)
          ? tankLevelsOverride.get(n.id)
          : firstDepth(n);
        currentTankLevels[n.id] = lvl;
        fixedNodes.set(n.id, elev + lvl);
      }
    });

    if (fixedNodes.size === 0) {
      return {
        ok: false,
        errors: ['At least one Reservoir or Tank (fixed head source) is required to solve the network.'],
        warnings,
        nodeResults: {},
        linkResults: {}
      };
    }

    // Track PRV discrete states across outer status iterations: 'active' | 'open' | 'closed'
    const prvStates = new Map();
    links.forEach((l) => {
      if (l.type === 'valve' && l.valveType === 'PRV' && l.status !== 'closed') {
        // Start PRVs as ACTIVE if downstream node is a junction
        const downNode = nodeMap.get(l.to);
        prvStates.set(l.id, downNode && downNode.type === 'junction' ? 'active' : 'open');
      }
    });

    // Check-valve pipes pass water only from -> to; closed ones reopen when the head reverses
    const cvClosed = new Set();
    // The states are changed together while that leads on. Once a set of states comes back, or after ten rounds, they go round in a
    // circle: from then on one valve is changed at a time, the one changed least often first
    let maxStatusIters = 12, oneByOne = false;
    const statesSeen = new Set(), timesChanged = new Map();
    let finalSolve = null, unsettled = [];

    for (let sIter = 0; sIter < maxStatusIters; sIter++) {
      // Two PRVs into one node: the one with the higher setting holds it, and against that head no water passes the other
      const holder = new Map();
      links.forEach((l) => {
        if (prvStates.get(l.id) !== 'active' || fixedNodes.has(l.to) || (finalSolve && !finalSolve.reachable.has(l.from))) return;
        const other = holder.get(l.to), lower = other && Number(other.setting ?? 25) >= Number(l.setting ?? 25) ? l : other;
        if (lower) prvStates.set(lower.id, 'closed');
        if (lower !== l) holder.set(l.to, l);
      });

      // Determine links participating in connectivity (exclude closed pipes/pumps and CLOSED PRVs)
      const activeLinks = links.filter((l) => {
        if (!nodeMap.has(l.from) || !nodeMap.has(l.to) || l.from === l.to) return false;
        if (l.status === 'closed' || cvClosed.has(l.id)) return false;
        if (l.type === 'valve' && l.valveType === 'PRV' && prvStates.get(l.id) === 'closed') {
          return false;
        }
        return true;
      });

      // Connectivity BFS from fixed-head nodes
      const adj = new Map();
      nodes.forEach((n) => adj.set(n.id, []));
      activeLinks.forEach((l) => {
        adj.get(l.from).push(l.to);
        adj.get(l.to).push(l.from);
      });

      const reachable = new Set();
      const queue = [];
      fixedNodes.forEach((_, id) => {
        reachable.add(id);
        queue.push(id);
      });
      for (let qi = 0; qi < queue.length; qi++) {
        const curr = queue[qi];
        for (const nxt of adj.get(curr) || []) {
          if (!reachable.has(nxt)) {
            reachable.add(nxt);
            queue.push(nxt);
          }
        }
      }

      const unknownNodes = nodes.filter((n) => n.type === 'junction' && reachable.has(n.id));
      const unknownIndex = new Map();
      unknownNodes.forEach((n, idx) => unknownIndex.set(n.id, idx));

      const solvableLinks = activeLinks.filter((l) => reachable.has(l.from) && reachable.has(l.to));

      // Identify ACTIVE PRVs (enforce unique downstream node per active PRV)
      const activePrvIds = new Set();
      const usedPrvDown = new Set();
      solvableLinks.forEach((l) => {
        if (l.type === 'valve' && l.valveType === 'PRV' && prvStates.get(l.id) === 'active') {
          if (!fixedNodes.has(l.to) && !usedPrvDown.has(l.to)) {
            activePrvIds.add(l.id);
            usedPrvDown.add(l.to);
          } else {
            prvStates.set(l.id, 'open');
          }
        }
      });

      // A PRV carries what its lower node passes on. Of two in a row the lower one is worked out first, in whatever order they are listed
      const prvOrder = [], prvAt = new Map(), prvDone = new Set();
      solvableLinks.forEach((l, k) => {
        if (activePrvIds.has(l.id)) prvAt.set(l.from, (prvAt.get(l.from) || []).concat(k));
      });
      const lowerFirst = (k) => {
        if (prvDone.has(k)) return;
        prvDone.add(k);
        (prvAt.get(solvableLinks[k].to) || []).forEach(lowerFirst);
        prvOrder.push(k);
      };
      prvAt.forEach((ks) => ks.forEach(lowerFirst));

      const nu = unknownNodes.length;
      const Q = new Float64Array(solvableLinks.length);
      for (let k = 0; k < solvableLinks.length; k++) {
        const link = solvableLinks[k];
        if (link.type === 'pump') {
          Q[k] = Math.max(((Number(link.designFlow) || 20) / 1000.0) * 0.5, 0.005);
        } else if (link.type === 'valve' && link.valveType === 'FCV') {
          Q[k] = Math.max(((Number(link.setting) || 20) / 1000.0) * 0.5, 0.002);
        } else {
          const D = Math.max((Number(link.diameter) || 150) / 1000.0, 0.01);
          Q[k] = 0.4 * ((Math.PI * D * D) / 4);
        }
      }

      let avgFixedHead = 0;
      fixedNodes.forEach((h) => { avgFixedHead += h; });
      avgFixedHead /= fixedNodes.size;
      let H = new Array(nu).fill(avgFixedHead);

      const maxIter = 100;
      const tolFlow = 1e-6;
      const tolHead = 1e-5;
      let converged = false;
      let iterations = 0;
      let maxBalanceErr = 0;
      let singular = false;

      // End positions of every link: index among the unknowns, or -1 with the known head of a source
      const nl = solvableLinks.length;
      const endI = new Int32Array(nl), endJ = new Int32Array(nl), headI = new Float64Array(nl), headJ = new Float64Array(nl);
      for (let k = 0; k < nl; k++) {
        const { from, to } = solvableLinks[k];
        if (fixedNodes.has(from)) { endI[k] = -1; headI[k] = fixedNodes.get(from); } else endI[k] = unknownIndex.get(from);
        if (fixedNodes.has(to)) { endJ[k] = -1; headJ[k] = fixedNodes.get(to); } else endJ[k] = unknownIndex.get(to);
      }

      // Networks without an active PRV give a symmetric matrix: use the fast solver and keep its analysis between iterations
      let fast = null;
      if (activePrvIds.size === 0 && nu > 60) {
        const ends = [], owner = new Int32Array(solvableLinks.length).fill(-1);
        for (let k = 0; k < solvableLinks.length; k++) {
          const iu = endI[k], ju = endJ[k];
          if (iu >= 0 && ju >= 0) { owner[k] = ends.length / 2; ends.push(iu, ju); }
        }
        const m = ends.length / 2, ei = new Int32Array(m), ej = new Int32Array(m);
        for (let e = 0; e < m; e++) { ei[e] = ends[2 * e]; ej[e] = ends[2 * e + 1]; }
        fast = { sym: analyseSymmetric(nu, ei, ej), owner, diag: new Float64Array(nu), off: new Float64Array(m) };
      }

      for (let iter = 1; iter <= maxIter; iter++) {
        iterations = iter;

        // Sparse row-map matrix assembly (O(N) memory — handles 16,000+ nodes effortlessly!)
        const rows = fast ? null : Array.from({ length: nu }, () => new Map());
        const colRows = fast ? null : Array.from({ length: nu }, () => new Set());
        if (fast) fast.diag.fill(0);
        const b = new Float64Array(nu);

        const addA = (r, c, delta) => {
          if (delta === 0) return;
          if (fast) { if (r === c) fast.diag[r] += delta; return; }
          const nv = (rows[r].get(c) || 0) + delta;
          if (nv === 0) {
            rows[r].delete(c);
            colRows[c].delete(r);
          } else {
            rows[r].set(c, nv);
            colRows[c].add(r);
          }
        };

        for (let u = 0; u < nu; u++) {
          const demandLps = demandOf(unknownNodes[u]);
          b[u] = -(demandLps / 1000.0);
        }

        const evals = new Array(solvableLinks.length);
        for (let k = 0; k < solvableLinks.length; k++) {
          const link = solvableLinks[k];
          if (activePrvIds.has(link.id)) continue;

          const ev = evaluateLink(link, Q[k], formula, linkOpts);
          evals[k] = ev;

          const p = 1.0 / ev.dh;
          const y = ev.h / ev.dh;
          const qTerm = Q[k] - y;

          const iu = endI[k], ju = endJ[k];
          const iFixed = iu < 0, jFixed = ju < 0;

          if (!iFixed && !jFixed) {
            addA(iu, iu, p);
            addA(ju, ju, p);
            addA(iu, ju, -p);
            addA(ju, iu, -p);
            if (fast) fast.off[fast.owner[k]] = -p;
            b[iu] -= qTerm;
            b[ju] += qTerm;
          } else if (iFixed && !jFixed) {
            const Hi = headI[k];
            addA(ju, ju, p);
            b[ju] += p * Hi + qTerm;
          } else if (!iFixed && jFixed) {
            const Hj = headJ[k];
            addA(iu, iu, p);
            b[iu] += p * Hj - qTerm;
          }
        }

        // Snapshot original downstream sparse rows for ACTIVE PRVs
        const prvSnapshots = [];
        prvOrder.forEach((k) => {
          const link = solvableLinks[k];
          const ju = unknownIndex.get(link.to);
          const iu = fixedNodes.has(link.from) ? -1 : unknownIndex.get(link.from);
          const rowCopy = new Map(rows[ju]);
          const bCopy = b[ju];
          const downElev = Number(nodeMap.get(link.to).elevation ?? 0);
          const hSet = downElev + Number(link.setting ?? 25);

          prvSnapshots.push({ k, link, iu, ju, rowCopy, bCopy, hSet });

          if (iu >= 0) {
            rowCopy.forEach((val, c) => addA(iu, c, val));
            b[iu] += bCopy;
          }
        });

        // Apply exact Dirichlet head condition H_j = hSet for each ACTIVE PRV
        prvSnapshots.forEach(({ ju, hSet }) => {
          rows[ju].forEach((_, c) => colRows[c].delete(ju));
          rows[ju].clear();
          rows[ju].set(ju, 1.0);
          colRows[ju].add(ju);
          b[ju] = hSet;
        });

        let Hnew = [];
        if (nu > 0) {
          Hnew = fast ? solveSymmetric(fast.sym, fast.diag, fast.off, b) : solveSparseSystem(rows, colRows, b);
          if (!Hnew) {
            singular = true;
            break;
          }
        }

        let sumDeltaQ = 0;
        let sumAbsQ = 0;
        let maxDeltaQ = 0;
        let maxDeltaH = 0;
        for (let u = 0; u < nu; u++) {
          maxDeltaH = Math.max(maxDeltaH, Math.abs(Hnew[u] - H[u]));
        }

        const alpha = iter > 35 ? 0.65 : 1.0;

        for (let k = 0; k < solvableLinks.length; k++) {
          const link = solvableLinks[k];
          if (activePrvIds.has(link.id)) continue;
          const ev = evals[k];
          const Hi = endI[k] < 0 ? headI[k] : Hnew[endI[k]];
          const Hj = endJ[k] < 0 ? headJ[k] : Hnew[endJ[k]];

          const p = 1.0 / ev.dh;
          const y = ev.h / ev.dh;
          const Qtarget = (Q[k] - y) + p * (Hi - Hj);
          const Qnext = Q[k] + alpha * (Qtarget - Q[k]);

          sumDeltaQ += Math.abs(Qnext - Q[k]);
          maxDeltaQ = Math.max(maxDeltaQ, Math.abs(Qnext - Q[k]));
          sumAbsQ += Math.abs(Qnext);
          Q[k] = Qnext;
        }

        // Recover exact Q_PRV from sparse downstream row snapshot
        prvSnapshots.forEach(({ k, rowCopy, bCopy }) => {
          let val = -bCopy;
          rowCopy.forEach((v, c) => { val += v * Hnew[c]; });
          sumDeltaQ += Math.abs(val - Q[k]);
          maxDeltaQ = Math.max(maxDeltaQ, Math.abs(val - Q[k]));
          sumAbsQ += Math.abs(val);
          Q[k] = val;
        });

        H = Hnew;

        // Nodal mass balance error
        const netFlow = new Float64Array(nu);
        for (let k = 0; k < solvableLinks.length; k++) {
          if (endI[k] >= 0) netFlow[endI[k]] -= Q[k];
          if (endJ[k] >= 0) netFlow[endJ[k]] += Q[k];
        }
        maxBalanceErr = 0;
        for (let u = 0; u < nu; u++) {
          const demand = demandOf(unknownNodes[u]) / 1000.0;
          maxBalanceErr = Math.max(maxBalanceErr, Math.abs(netFlow[u] - demand));
        }

        const relFlowErr = sumDeltaQ / Math.max(sumAbsQ, 1e-9);
        // (next to no flow at all has no meaningful relative error: there every pipe has to be steady to 0.0001 L/s)
        if ((relFlowErr < tolFlow || maxDeltaQ < 1e-7) && maxDeltaH < tolHead && maxBalanceErr < 1e-6) {
          converged = true;
          break;
        }
      }

      if (singular) {
        // Fallback: if an active PRV caused singularity (e.g., series/parallel conflict), open PRVs and retry
        let changedAny = false;
        activePrvIds.forEach((id) => {
          prvStates.set(id, 'open');
          changedAny = true;
        });
        if (changedAny) continue;
        return {
          ok: false,
          errors: ['Hydraulic matrix is singular. Check closed pipes, valves, or disconnected loops.'],
          warnings,
          nodeResults: {},
          linkResults: {}
        };
      }

      // Valves whose state does not agree with this solution: `by` tells how far off they are
      const changes = [], prvTo = (link, state, by) => changes.push({ link, by, apply: () => prvStates.set(link.id, state) });
      const getHeadOf = (id) => (fixedNodes.has(id) ? fixedNodes.get(id) : H[unknownIndex.get(id)]);
      const setHeadOf = (link) => Number(nodeMap.get(link.to).elevation ?? 0) + Number(link.setting ?? 25);

      for (let k = 0; k < solvableLinks.length; k++) {
        const link = solvableLinks[k];
        if (link.type !== 'valve' || link.valveType !== 'PRV') continue;
        const st = prvStates.get(link.id), Hi = getHeadOf(link.from), Hj = getHeadOf(link.to), hSet = setHeadOf(link);
        if ((st === 'active' || st === 'open') && Q[k] < -1e-6) prvTo(link, 'closed', -Q[k] * 1000);
        else if (st === 'active' && Hi < hSet - 1e-3) prvTo(link, 'open', hSet - Hi);
        else if (st === 'open' && Hj > hSet + 1e-3 && !fixedNodes.has(link.to)) prvTo(link, 'active', Hj - hSet);
      }

      solvableLinks.forEach((link, k) => {
        if (link.checkValve && Q[k] < -1e-6) changes.push({ link, by: -Q[k] * 1000, apply: () => cvClosed.add(link.id) });
      });
      if (!changes.length && cvClosed.size) {
        links.forEach((link) => {
          if (!cvClosed.has(link.id) || !reachable.has(link.from) || !nodeMap.has(link.to)) return;
          const by = reachable.has(link.to) ? getHeadOf(link.from) - getHeadOf(link.to) : Infinity; // no water behind it at all
          if (by > 1e-3) changes.push({ link, by, apply: () => cvClosed.delete(link.id) });
        });
      }

      // A closed PRV opens again when water would pass it: it holds its setting where the head above suffices, else it stands open
      links.forEach((link) => {
        if (link.type !== 'valve' || link.valveType !== 'PRV' || link.status === 'closed') return;
        if (prvStates.get(link.id) !== 'closed') return;
        if (!reachable.has(link.from) || !nodeMap.has(link.to)) return;
        const Hi = getHeadOf(link.from), Hj = reachable.has(link.to) ? getHeadOf(link.to) : -Infinity, hSet = setHeadOf(link);
        if (Hi > Hj + 1e-3 && Hj < hSet - 1e-3) prvTo(link, Hi < hSet - 1e-3 ? 'open' : 'active', Math.min(Hi, hSet) - Hj);
      });

      finalSolve = { reachable, unknownNodes, unknownIndex, solvableLinks, Q, H, converged, iterations, maxBalanceErr };
      unsettled = changes.map((c) => c.link);
      if (!changes.length) break;

      const states = JSON.stringify([[...prvStates], [...cvClosed].sort()]);
      if (!oneByOne && (statesSeen.has(states) || sIter === 9)) {
        oneByOne = true;
        maxStatusIters = sIter + 1 + Math.min(100, 8 * (prvStates.size + links.filter((l) => l.checkValve).length));
      }
      statesSeen.add(states);
      const times = (c) => timesChanged.get(c.link.id) || 0;
      const now = oneByOne ? [changes.reduce((q, c) => (times(c) < times(q) || (times(c) === times(q) && c.by > q.by) ? c : q))] : changes;
      now.forEach((c) => { timesChanged.set(c.link.id, times(c) + 1); c.apply(); });
    }

    if (!finalSolve) {
      return {
        ok: false,
        errors: ['Hydraulic solver could not converge to a non-singular network state. Check valves and source connectivity.'],
        warnings,
        nodeResults: {},
        linkResults: {}
      };
    }
    const { reachable, solvableLinks, Q, H, unknownIndex, iterations, maxBalanceErr } = finalSolve;
    const converged = finalSolve.converged && !unsettled.length; // a result with a valve in the wrong state is no solution

    const disconnectedNodes = nodes.filter((n) => !reachable.has(n.id) && !n.inlet);
    if (disconnectedNodes.length > 0) {
      warnings.push(
        `${disconnectedNodes.length} node(s) disconnected from water source: ${disconnectedNodes.map((n) => n.label).join(', ')}`
      );
    }

    if (unsettled.length) {
      warnings.push(`No steady state found for ${unsettled.length} valve(s): ${unsettled.map((l) => l.label || l.id).join(', ')}.`);
    }
    if (!finalSolve.converged) {
      warnings.push(`Solver reached max iterations (mass error: ${(maxBalanceErr * 1000).toFixed(4)} L/s).`);
    }

    // Assemble node results
    const nodeResults = {};
    const sourceNetFlow = new Map();
    fixedNodes.forEach((_, id) => sourceNetFlow.set(id, 0));

    for (let k = 0; k < solvableLinks.length; k++) {
      const link = solvableLinks[k];
      if (sourceNetFlow.has(link.from)) sourceNetFlow.set(link.from, sourceNetFlow.get(link.from) - Q[k]);
      if (sourceNetFlow.has(link.to)) sourceNetFlow.set(link.to, sourceNetFlow.get(link.to) + Q[k]);
    }

    let minPressure = Infinity;
    let maxPressure = -Infinity;
    let totalDemandLps = 0;
    let totalSupplyLps = 0;
    let negPressureCount = 0;
    let lowPressureCount = 0;
    const minPressThreshold = (network.settings && network.settings.minPressure) ?? 17;

    nodes.forEach((n) => {
      const elev = Number(n.elevation ?? 0);
      if (!reachable.has(n.id)) {
        nodeResults[n.id] = {
          connected: false,
          head: null,
          pressure: null,
          pressureKpa: null,
          demand: demandOf(n),
          tankLevel: n.type === 'tank' ? currentTankLevels[n.id] : null,
          status: 'disconnected'
        };
        return;
      }

      let head;
      let demandLps;
      if (fixedNodes.has(n.id)) {
        head = fixedNodes.get(n.id);
        const supplyLps = -(sourceNetFlow.get(n.id) || 0) * 1000.0;
        demandLps = -supplyLps; // positive = inflow to tank, negative = supply from source
        if (supplyLps > 0) totalSupplyLps += supplyLps;
      } else {
        head = H[unknownIndex.get(n.id)];
        demandLps = demandOf(n);
        if (!n.inlet) totalDemandLps += demandLps;
      }

      const pressure = head - elev;
      const pressureKpa = (pressure * WATER_DENSITY * GRAVITY) / 1000.0;
      let status = 'ok';
      if (n.type === 'junction' && !n.inlet) {
        minPressure = Math.min(minPressure, pressure);
        maxPressure = Math.max(maxPressure, pressure);
        if (pressure < 0) {
          status = 'negative';
          negPressureCount++;
        } else if (pressure < minPressThreshold) {
          status = 'low';
          lowPressureCount++;
        }
      }

      nodeResults[n.id] = {
        connected: true,
        head,
        pressure,
        pressureKpa,
        demand: demandLps,
        tankLevel: n.type === 'tank' ? currentTankLevels[n.id] : null,
        status
      };
    });

    if (negPressureCount > 0) {
      warnings.push(`${negPressureCount} junction(s) have negative pressure (< 0 m).`);
    } else if (lowPressureCount > 0) {
      warnings.push(`${lowPressureCount} junction(s) have low pressure (< ${minPressThreshold} m).`);
    }

    // Assemble link results
    const linkResults = {};
    const solvableMap = new Map();
    solvableLinks.forEach((l, idx) => solvableMap.set(l.id, idx));

    let maxVelocity = 0;
    let totalPumpPowerKw = 0;
    let highVelCount = 0;
    const valvesShort = [];
    const maxVelThreshold = (network.settings && network.settings.maxVelocity) ?? MAX_VELOCITY_MS;

    links.forEach((l) => {
      if (l.status === 'closed' || !solvableMap.has(l.id)) {
        const isClosedPrv = cvClosed.has(l.id) || (l.type === 'valve' && l.valveType === 'PRV' && prvStates.get(l.id) === 'closed');
        linkResults[l.id] = {
          active: false,
          flowLps: 0,
          velocity: 0,
          headloss: 0,
          unitHeadloss: 0,
          pumpHead: 0,
          powerKw: 0,
          valveState: isClosedPrv ? 'closed' : (l.status === 'closed' ? 'closed' : 'disconnected'),
          status: isClosedPrv ? 'closed' : (l.status === 'closed' ? 'closed' : 'disconnected')
        };
        return;
      }

      const idx = solvableMap.get(l.id);
      const qM3s = Q[idx];
      const flowLps = qM3s * 1000.0;
      const Hi = nodeResults[l.from].head;
      const Hj = nodeResults[l.to].head;
      const headDiff = Hi - Hj;

      if (l.type === 'pump') {
        const pumpHead = Hj - Hi;
        const qPos = Math.max(qM3s, 0);
        const hydKw = (WATER_DENSITY * GRAVITY * qPos * Math.max(pumpHead, 0)) / 1000.0;
        const given = Number(l.efficiency || DEFAULT_PUMP_EFF), eff = Math.min(Math.max(given > 1 ? given / 100 : given, 0.1), 1.0); // 0.76 or 76 %
        const powerKw = hydKw / eff;
        totalPumpPowerKw += powerKw;
        if (qM3s <= 1e-6) warnings.push(`Pump ${l.label} is at shutoff / zero flow.`);

        linkResults[l.id] = {
          active: true,
          flowLps,
          velocity: 0,
          headloss: -pumpHead,
          unitHeadloss: 0,
          pumpHead,
          powerKw,
          status: qM3s <= 1e-6 ? 'shutoff' : 'ok'
        };
      } else if (l.type === 'valve') {
        const D = Math.max((Number(l.diameter) || 150) / 1000.0, 0.01);
        const area = (Math.PI * D * D) / 4;
        const velocity = Math.abs(qM3s) / area;
        let valveState = 'open';
        if (l.valveType === 'PRV') {
          valveState = prvStates.get(l.id) || 'open';
        } else if (l.valveType === 'FCV') {
          const Qset = (Number(l.setting) || 20);
          valveState = flowLps >= Qset - 0.05 ? 'active' : 'open';
          // The solver gives every junction its demand: where a valve is set too low for that, more than the setting is pressed through it
          // (0.01 L/s stands for 50 m of head) and the pressure behind it falls below zero
          if (flowLps > Qset + 0.01 && Hj < Number(nodeMap.get(l.to).elevation || 0)) valvesShort.push({ id: l.id, label: l.label || l.id, settingLps: Qset, needLps: flowLps });
        }
        linkResults[l.id] = {
          active: true,
          flowLps,
          velocity,
          headloss: Math.abs(headDiff),
          unitHeadloss: 0,
          pumpHead: 0,
          powerKw: 0,
          valveState,
          status: valveState === 'active' ? 'active' : 'ok'
        };
      } else {
        const L = Math.max(Number(l.length) || 100, 0.01);
        const D = Math.max(effectivePipeInnerDiaMm(l, options) / 1000.0, 0.005);
        const area = (Math.PI * D * D) / 4;
        const velocity = Math.abs(qM3s) / area;
        const headloss = Math.abs(headDiff);
        const unitHeadloss = (headloss / L) * 1000.0;

        maxVelocity = Math.max(maxVelocity, velocity);
        let status = 'ok';
        if (velocity > maxVelThreshold) {
          status = 'high';
          highVelCount++;
        }

        linkResults[l.id] = {
          active: true,
          flowLps,
          velocity,
          headloss,
          unitHeadloss,
          pumpHead: 0,
          powerKw: 0,
          status
        };
      }
    });

    if (highVelCount > 0) {
      warnings.push(`${highVelCount} pipe(s) exceed maximum velocity (${maxVelThreshold} m/s).`);
    }

    valvesShort.forEach((v) => warnings.unshift(`${tightValveText(v, false)}.`));

    return {
      ok: true,
      converged,
      iterations,
      formula,
      demandMultiplier: demandMult,
      maxBalanceErrorLps: maxBalanceErr * 1000.0,
      errors,
      warnings,
      summary: {
        totalDemandLps,
        totalSupplyLps,
        minPressure: minPressure === Infinity ? null : minPressure,
        maxPressure: maxPressure === -Infinity ? null : maxPressure,
        maxVelocity,
        totalPumpPowerKw
      },
      nodeResults,
      linkResults,
      valvesShort
    };
  }

  /**
   * Run 24-Hour Extended Period Simulation (EPS)
   * Updates Tank water levels hourly using mass continuity: dLevel = (Q_in * dt) / Area
   */
  function solveEPS(network) {
    const pattern = (network.settings && Array.isArray(network.settings.pattern) && network.settings.pattern.length === 24)
      ? network.settings.pattern
      : DEFAULT_PATTERN;

    const tankLevels = new Map();
    const tanks = (network.nodes || []).filter((n) => n.type === 'tank');
    tanks.forEach((t) => tankLevels.set(t.id, firstDepth(t)));

    const steps = [];
    const globalWarnings = [];
    const dt = 3600; // 1 hour in seconds

    for (let hour = 0; hour < 24; hour++) {
      const mult = Math.max(Number(pattern[hour]) || 0, 0);
      const stepRes = solveNetwork(network, {
        demandMultiplier: mult,
        tankLevels: new Map(tankLevels)
      });

      if (!stepRes.ok) {
        return {
          ok: false,
          isEPS: true,
          errors: stepRes.errors,
          warnings: stepRes.warnings,
          steps: []
        };
      }

      stepRes.hour = hour;
      steps.push(stepRes);

      // Update tank levels for next hour based on net inflow (demandLps > 0 means water entering tank!)
      tanks.forEach((t) => {
        const nr = stepRes.nodeResults[t.id];
        if (!nr || !nr.connected) return;
        const D = Number(t.diameter) > 0 ? Number(t.diameter) : 12;
        const area = (Math.PI * D * D) / 4;
        const qInM3s = (nr.demand || 0) / 1000.0; // positive = filling tank, negative = draining tank
        const { least: minL, full: maxL } = tankDepths(t);
        let nextLvl = tankLevels.get(t.id) + (qInM3s * dt) / area;

        if (nextLvl <= minL) {
          nextLvl = minL;
          const msg = `Tank ${t.label} reached minimum level (${minL} m) at ${String(hour + 1).padStart(2, '0')}:00.`;
          if (!globalWarnings.includes(msg)) globalWarnings.push(msg);
        } else if (nextLvl >= maxL) {
          nextLvl = maxL;
          const msg = `Tank ${t.label} reached maximum level (${maxL} m) at ${String(hour + 1).padStart(2, '0')}:00.`;
          if (!globalWarnings.includes(msg)) globalWarnings.push(msg);
        }
        tankLevels.set(t.id, nextLvl);
      });
    }

    return {
      ok: true,
      isEPS: true,
      pattern: pattern.slice(),
      steps,
      globalWarnings
    };
  }

  return {
    solveNetwork,
    vfdArea,
    vfdTarget,
    firstDepth,
    tankDepths,
    solveEPS,
    tightValveText,
    OVER_LIMIT_OK_M, SMALL_PIPE_MM, velocityLimits, velocitySide,
    overLimit, pressureLimits, pressureSide, withLimits,
    evaluateLink,
    pipeLossFactor,
    darcyFrictionFactor,
    effectivePipeInnerDiaMm,
    isHdpePipe,
    HDPE_OD_TO_ID_PN6,
    HDPE_OD_TO_ID_PN6,
    DEFAULT_PATTERN
  };
});
