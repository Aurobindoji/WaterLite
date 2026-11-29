/**
 * WaterLite v3.0 — Roads-to-Layout PFR Builder, Auto-Join, Auto-Repair, QA Inspector & BFS Auto-Renumber
 * Zero-dependency UMD module (Water & Sewer compatible)
 */
(function (root, factory) {
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../../core/spatial.js') : null);
  const api = factory(Spatial);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Layout = api;
})(typeof self !== 'undefined' ? self : this, function (Spatial) {
  'use strict';

  const num = Spatial.num;

  function crossesBarrier(barriers, crossings, ax, ay, bx, by) {
    if (!Array.isArray(barriers) || !barriers.length) return false;
    let blocked = false;
    for (let i = 0; i < barriers.length; i++) {
      if (Spatial.polylineCrossesSeg(barriers[i].points, ax, ay, bx, by)) { blocked = true; break; }
    }
    if (!blocked) return false;
    if (Array.isArray(crossings)) {
      for (let i = 0; i < crossings.length; i++) {
        const cr = crossings[i];
        const pts = cr.points || (cr.ax != null ? [{ x: cr.ax, y: cr.ay }, { x: cr.bx, y: cr.by }] : []);
        if (pts.length >= 2) {
          const hit = Spatial.polylineCrossesSeg(pts, ax, ay, bx, by);
          if (hit) return false;
          const midX = (ax + bx) * 0.5, midY = (ay + by) * 0.5;
          const pr = Spatial.projectPointToSeg(midX, midY, pts[0].x, pts[0].y, pts[1].x, pts[1].y);
          if (pr.dist <= (cr.tolM || 20)) return false;
        }
      }
    }
    return true;
  }

  /**
   * Build Network Layout from drawn Roads + Spot Levels + Sources (PravaahForge Tab 2 "Make Layout")
   */
  function buildLayoutFromRoads(network, opts) {
    const o = opts || {};
    const isSewer = Boolean(o.isSewer);
    const roads = (network && network.roads) || [];
    if (!roads.length) return { ok: false, error: 'Draw at least 1 road centreline first (or import DXF/KML).' };

    const spots = (network && network.spots) || [];
    const glMode = o.glMode || 'tin'; // 'tin' | 'flat' | 'none'
    const flatGl = num(o.flatGl, 100);
    const spacingM = Math.max(0, num(o.spacingM, isSewer ? 30 : 0));
    const joinEndsM = Math.max(0.5, num(o.joinEndsM, 5));
    const jPrefix = o.nodePrefix || (isSewer ? 'MH-' : 'J-');
    const pPrefix = o.linkPrefix || (isSewer ? 'CO-' : 'P-');
    const pxPerM = (network.georef && network.georef.metersPerPixel) ? (1 / network.georef.metersPerPixel) : 1;
    const snapPx = joinEndsM * pxPerM;

    // 1. Break roads into segments & split at mutual intersections
    const rawSegs = [];
    roads.forEach((rd) => {
      const pts = rd.points || [];
      for (let i = 0; i < pts.length - 1; i++) {
        if (Spatial.dist2D(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y) > 0.5) {
          rawSegs.push({ a: pts[i], b: pts[i + 1], splits: [0, 1] });
        }
      }
    });

    for (let i = 0; i < rawSegs.length; i++) {
      for (let j = i + 1; j < rawSegs.length; j++) {
        const s1 = rawSegs[i], s2 = rawSegs[j];
        const hit = Spatial.segIntersect(s1.a.x, s1.a.y, s1.b.x, s1.b.y, s2.a.x, s2.a.y, s2.b.x, s2.b.y);
        if (hit) {
          if (hit.t > 0.02 && hit.t < 0.98) s1.splits.push(hit.t);
          if (hit.u > 0.02 && hit.u < 0.98) s2.splits.push(hit.u);
        }
      }
    }

    const nodes = [];
    const links = [];
    const findOrAddNode = (x, y) => {
      for (let i = 0; i < nodes.length; i++) {
        if (Spatial.dist2D(nodes[i].x, nodes[i].y, x, y) <= snapPx) return nodes[i];
      }
      const gl = glMode === 'tin' && spots.length
        ? Spatial.interpolateGL(x, y, spots, flatGl)
        : (glMode === 'flat' ? flatGl : 100);
      const idx = nodes.length + 1;
      const n = {
        id: `N${idx}`,
        type: 'junction',
        label: `${jPrefix}${idx}`,
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        elevation: gl,
        il: isSewer ? Number((gl - 1.0).toFixed(2)) : undefined,
        demand: 0
      };
      nodes.push(n);
      return n;
    };

    // 2. Create welded segments + intermediate junctions at spacingM
    let linkSeq = 0;
    const seenEdge = new Set();
    rawSegs.forEach((seg) => {
      const ts = Array.from(new Set(seg.splits.map((t) => Number(t.toFixed(4))))).sort((a, b) => a - b);
      for (let k = 0; k < ts.length - 1; k++) {
        const t0 = ts[k], t1 = ts[k + 1];
        const ax = seg.a.x + t0 * (seg.b.x - seg.a.x);
        const ay = seg.a.y + t0 * (seg.b.y - seg.a.y);
        const bx = seg.a.x + t1 * (seg.b.x - seg.a.x);
        const by = seg.a.y + t1 * (seg.b.y - seg.a.y);
        const segLenM = Spatial.dist2D(ax, ay, bx, by) / pxPerM;
        const nSub = spacingM > 2 ? Math.max(1, Math.ceil(segLenM / spacingM)) : 1;

        let prevNode = findOrAddNode(ax, ay);
        for (let s = 1; s <= nSub; s++) {
          const f = s / nSub;
          const cx = ax + f * (bx - ax);
          const cy = ay + f * (by - ay);
          const curNode = findOrAddNode(cx, cy);
          if (curNode.id === prevNode.id) continue;
          const ek = prevNode.id < curNode.id ? `${prevNode.id}|${curNode.id}` : `${curNode.id}|${prevNode.id}`;
          if (seenEdge.has(ek)) { prevNode = curNode; continue; }
          seenEdge.add(ek);
          linkSeq++;
          const lenM = Math.max(1, Number((Spatial.dist2D(prevNode.x, prevNode.y, curNode.x, curNode.y) / pxPerM).toFixed(1)));
          links.push({
            id: `L${linkSeq}`,
            type: 'pipe',
            label: `${pPrefix}${linkSeq}`,
            from: prevNode.id,
            to: curNode.id,
            length: lenM,
            diameter: isSewer ? 200 : 110,
            roughness: 145,
            manningN: 0.013,
            material: isSewer ? 'RCC NP3' : 'HDPE',
            status: 'open'
          });
          prevNode = curNode;
        }
      }
    });

    // 3. Attach existing OHT / Reservoir / STP nodes to nearest junction
    const existingSrc = (network.nodes || []).filter((n) => n.type !== 'junction');
    existingSrc.forEach((src) => {
      const sCopy = JSON.parse(JSON.stringify(src));
      nodes.push(sCopy);
      let nearest = null, bestD = Infinity;
      nodes.forEach((n) => {
        if (n.type !== 'junction') return;
        const d = Spatial.dist2D(n.x, n.y, sCopy.x, sCopy.y);
        if (d < bestD) { bestD = d; nearest = n; }
      });
      if (nearest) {
        linkSeq++;
        links.push({
          id: `L${linkSeq}`,
          type: 'pipe',
          label: `${pPrefix}${linkSeq}`,
          from: isSewer ? nearest.id : sCopy.id,
          to: isSewer ? sCopy.id : nearest.id,
          length: Math.max(10, Number((bestD / pxPerM).toFixed(1))),
          diameter: isSewer ? 300 : 250,
          roughness: 140,
          manningN: 0.013,
          material: isSewer ? 'RCC NP3' : 'DI K-9',
          status: 'open'
        });
      }
    });

    const totalKm = links.reduce((s, l) => s + num(l.length, 0), 0) / 1000;
    return { ok: true, nodes, links, nodeCount: nodes.length, linkCount: links.length, totalKm: Number(totalKm.toFixed(2)) };
  }

  /**
   * Auto-Join Nearby Disconnected Pipe Ends (default 50 m — customizable, barrier-aware + T-snap)
   */
  function autoJoinPipes(network, opts) {
    const o = opts || {};
    const maxDistM = Math.max(1, num(o.maxDistM, 50));
    const respectBarriers = o.respectBarriers !== false;
    const allowTSnap = o.allowTSnap !== false;
    const nodes = network.nodes || [];
    const links = network.links || [];
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const deg = new Map(nodes.map((n) => [n.id, 0]));
    const adj = new Set();
    links.forEach((l) => {
      deg.set(l.from, (deg.get(l.from) || 0) + 1);
      deg.set(l.to, (deg.get(l.to) || 0) + 1);
      adj.add(`${l.from}|${l.to}`);
      adj.add(`${l.to}|${l.from}`);
    });

    const deadEnds = nodes.filter((n) => (deg.get(n.id) || 0) <= 1);
    const candidates = [];
    let skippedByBarrier = 0;

    // Spatial grid hash for O(N) dead-end & T-snap lookup (scales cleanly to 50,000+ nodes)
    const cellSz = Math.max(1, maxDistM);
    const deGrid = new Map();
    for (let i = 0; i < deadEnds.length; i++) {
      const a = deadEnds[i];
      const k = `${Math.floor(a.x / cellSz)},${Math.floor(a.y / cellSz)}`;
      let arr = deGrid.get(k);
      if (!arr) { arr = []; deGrid.set(k, arr); }
      arr.push(i);
    }

    const linkGrid = new Map();
    const globalLinks = [];
    if (allowTSnap) {
      for (let k = 0; k < links.length; k++) {
        const l = links[k];
        const u = nodeMap.get(l.from), v = nodeMap.get(l.to);
        if (!u || !v) continue;
        const x0 = Math.floor(Math.min(u.x, v.x) / cellSz);
        const x1 = Math.floor(Math.max(u.x, v.x) / cellSz);
        const y0 = Math.floor(Math.min(u.y, v.y) / cellSz);
        const y1 = Math.floor(Math.max(u.y, v.y) / cellSz);
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) {
          globalLinks.push(k);
        } else {
          for (let cx = x0; cx <= x1; cx++) {
            for (let cy = y0; cy <= y1; cy++) {
              const gk = `${cx},${cy}`;
              let arr = linkGrid.get(gk);
              if (!arr) { arr = []; linkGrid.set(gk, arr); }
              arr.push(k);
            }
          }
        }
      }
    }

    const seenTLink = new Set();
    for (let i = 0; i < deadEnds.length; i++) {
      const a = deadEnds[i];
      const cx = Math.floor(a.x / cellSz);
      const cy = Math.floor(a.y / cellSz);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const bucket = deGrid.get(`${cx + dx},${cy + dy}`);
          if (!bucket) continue;
          for (let m = 0; m < bucket.length; m++) {
            const j = bucket[m];
            if (j <= i) continue;
            const b = deadEnds[j];
            if (adj.has(`${a.id}|${b.id}`)) continue;
            const d = Spatial.dist2D(a.x, a.y, b.x, b.y);
            if (d <= maxDistM && d > 0.1) {
              if (respectBarriers && crossesBarrier(network.barriers, network.crossings, a.x, a.y, b.x, b.y)) {
                skippedByBarrier++;
                continue;
              }
              candidates.push({ kind: 'node', from: a, to: b, dist: d });
            }
          }
        }
      }
      if (allowTSnap) {
        seenTLink.clear();
        const checkLinkIdx = (k) => {
          if (seenTLink.has(k)) return;
          seenTLink.add(k);
          const l = links[k];
          if (l.from === a.id || l.to === a.id) return;
          const u = nodeMap.get(l.from), v = nodeMap.get(l.to);
          if (!u || !v) return;
          const pr = Spatial.projectPointToSeg(a.x, a.y, u.x, u.y, v.x, v.y);
          if (pr.t > 0.08 && pr.t < 0.92 && pr.dist <= maxDistM && pr.dist > 0.5) {
            if (respectBarriers && crossesBarrier(network.barriers, network.crossings, a.x, a.y, pr.x, pr.y)) {
              skippedByBarrier++;
              return;
            }
            candidates.push({ kind: 'tsnap', from: a, link: l, x: pr.x, y: pr.y, dist: pr.dist });
          }
        };
        for (let g = 0; g < globalLinks.length; g++) checkLinkIdx(globalLinks[g]);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const bucket = linkGrid.get(`${cx + dx},${cy + dy}`);
            if (!bucket) continue;
            for (let m = 0; m < bucket.length; m++) checkLinkIdx(bucket[m]);
          }
        }
      }
    }

    candidates.sort((x, y) => x.dist - y.dist);
    const usedNodes = new Set();
    const addedLinks = [];
    const addedNodes = [];
    const splitLinks = new Set();

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (c.kind === 'node') {
        if (usedNodes.has(c.from.id) || usedNodes.has(c.to.id)) continue;
        usedNodes.add(c.from.id);
        usedNodes.add(c.to.id);
        addedLinks.push({
          id: `AJ_${Date.now()}_${i}`,
          type: 'pipe',
          label: `AJ-${addedLinks.length + 1}`,
          from: c.from.id,
          to: c.to.id,
          length: Math.max(1, Number(c.dist.toFixed(1))),
          diameter: 110,
          roughness: 145,
          manningN: 0.013,
          material: 'HDPE',
          status: 'open'
        });
      } else if (c.kind === 'tsnap') {
        if (usedNodes.has(c.from.id) || splitLinks.has(c.link.id)) continue;
        usedNodes.add(c.from.id);
        splitLinks.add(c.link.id);
        const tId = `TJ_${Date.now()}_${i}`;
        const u = nodeMap.get(c.link.from), v = nodeMap.get(c.link.to);
        const tNode = {
          id: tId, type: 'junction', label: `TJ-${addedNodes.length + 1}`,
          x: Number(c.x.toFixed(2)), y: Number(c.y.toFixed(2)),
          elevation: Number(((num(u.elevation, 100) + num(v.elevation, 100)) * 0.5).toFixed(2)),
          demand: 0
        };
        addedNodes.push(tNode);
        addedLinks.push({
          id: `AJT_${Date.now()}_${i}`, type: 'pipe', label: `AJ-${addedLinks.length + 1}`,
          from: c.from.id, to: tId, length: Math.max(1, Number(c.dist.toFixed(1))),
          diameter: c.link.diameter || 110, roughness: c.link.roughness || 145, manningN: 0.013,
          material: c.link.material || 'HDPE', status: 'open', _splitTarget: c.link.id, _tNode: tNode
        });
      }
    }

    if (!o.previewOnly) {
      addedNodes.forEach((n) => network.nodes.push(n));
      addedLinks.forEach((l) => {
        if (l._splitTarget && l._tNode) {
          const origIdx = network.links.findIndex((x) => x.id === l._splitTarget);
          if (origIdx >= 0) {
            const orig = network.links[origIdx];
            const a = nodeMap.get(orig.from), b = nodeMap.get(orig.to);
            const d1 = Math.max(1, Spatial.dist2D(a.x, a.y, l._tNode.x, l._tNode.y));
            const d2 = Math.max(1, Spatial.dist2D(l._tNode.x, l._tNode.y, b.x, b.y));
            const frac = d1 / (d1 + d2);
            const l1 = Object.assign({}, orig, { id: `${orig.id}_a`, label: `${orig.label}a`, to: l._tNode.id, length: Number((orig.length * frac).toFixed(1)) });
            const l2 = Object.assign({}, orig, { id: `${orig.id}_b`, label: `${orig.label}b`, from: l._tNode.id, length: Number((orig.length * (1 - frac)).toFixed(1)) });
            network.links.splice(origIdx, 1, l1, l2);
          }
          delete l._splitTarget;
          delete l._tNode;
        }
        network.links.push(l);
      });
    }

    return { joins: addedLinks, tNodes: addedNodes, skippedByBarrier };
  }

  /**
   * Categorized QA Problems Inspector + Disconnected Sub-Network Gap Detector (nearParts)
   */
  function inspectProblems(network, gapWarnM = 50) {
    const problems = [];
    const nodes = (network && network.nodes) || [];
    const links = (network && network.links) || [];
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const deg = new Map(nodes.map((n) => [n.id, 0]));
    const adj = new Map(nodes.map((n) => [n.id, []]));

    links.forEach((l) => {
      if (!nodeMap.has(l.from) || !nodeMap.has(l.to)) {
        problems.push({ kind: 'broken_link', severity: 'error', id: l.id, msg: `Broken endpoint on ${l.label}` });
        return;
      }
      if (l.from === l.to || num(l.length, 0) <= 0.1) {
        problems.push({ kind: 'zero_len', severity: 'warn', id: l.id, msg: `Zero/self length pipe ${l.label}` });
      }
      deg.set(l.from, (deg.get(l.from) || 0) + 1);
      deg.set(l.to, (deg.get(l.to) || 0) + 1);
      if (l.status !== 'closed') {
        adj.get(l.from).push(l.to);
        adj.get(l.to).push(l.from);
      }
    });

    nodes.forEach((n) => {
      if ((deg.get(n.id) || 0) === 0) {
        problems.push({ kind: 'isolated_node', severity: 'warn', id: n.id, x: n.x, y: n.y, msg: `Isolated node ${n.label}` });
      }
      if (!Number.isFinite(Number(n.elevation))) {
        problems.push({ kind: 'missing_gl', severity: 'error', id: n.id, x: n.x, y: n.y, msg: `Missing GL on ${n.label}` });
      }
    });

    // Connected components (O(V+E) index-pointer BFS) & O(N) spatial-grid nearby disconnected gaps
    const compOf = new Map();
    const comps = [];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (compOf.has(n.id)) continue;
      const cid = comps.length;
      const list = [];
      const q = [n.id];
      let head = 0;
      compOf.set(n.id, cid);
      while (head < q.length) {
        const u = q[head++];
        list.push(nodeMap.get(u));
        const nbrs = adj.get(u);
        if (nbrs) {
          for (let k = 0; k < nbrs.length; k++) {
            const v = nbrs[k];
            if (!compOf.has(v)) { compOf.set(v, cid); q.push(v); }
          }
        }
      }
      comps.push(list);
    }

    const nearGaps = [];
    if (comps.length > 1) {
      const warnM = Math.max(1, num(gapWarnM, 50));
      const warnM2 = warnM * warnM;
      const grid = new Map();
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) continue;
        const gk = `${Math.floor(n.x / warnM)},${Math.floor(n.y / warnM)}`;
        let arr = grid.get(gk);
        if (!arr) { arr = []; grid.set(gk, arr); }
        arr.push(n);
      }

      const bestByPair = new Map();
      for (let i = 0; i < nodes.length; i++) {
        const u = nodes[i];
        if (!Number.isFinite(u.x) || !Number.isFinite(u.y)) continue;
        const cu = compOf.get(u.id);
        const cx = Math.floor(u.x / warnM);
        const cy = Math.floor(u.y / warnM);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const cell = grid.get(`${cx + dx},${cy + dy}`);
            if (!cell) continue;
            for (let m = 0; m < cell.length; m++) {
              const v = cell[m];
              const cv = compOf.get(v.id);
              if (cv <= cu) continue;
              const ddx = u.x - v.x;
              if (ddx > warnM || ddx < -warnM) continue;
              const ddy = u.y - v.y;
              if (ddy > warnM || ddy < -warnM) continue;
              const d2 = ddx * ddx + ddy * ddy;
              if (d2 > warnM2) continue;
              const pk = `${cu}|${cv}`;
              const prev = bestByPair.get(pk);
              if (!prev || d2 < prev.d2) {
                bestByPair.set(pk, { a: u, b: v, d2 });
              }
            }
          }
        }
      }

      bestByPair.forEach((rec) => {
        const distM = Number(Math.sqrt(rec.d2).toFixed(1));
        const gap = { a: rec.a, b: rec.b, distM };
        nearGaps.push(gap);
        problems.push({
          kind: 'near_gap', severity: 'warn',
          id: `${gap.a.id}-${gap.b.id}`, x: (gap.a.x + gap.b.x) * 0.5, y: (gap.a.y + gap.b.y) * 0.5,
          msg: `Disconnected parts gap ${gap.distM} m (${gap.a.label} ↔ ${gap.b.label})`
        });
      });
    }

    return { problems, componentCount: comps.length, nearGaps };
  }

  /**
   * 1-Click Auto-Repair: heals missing GL via neighbor/spot interpolation, removes broken/zero links, heals small gaps
   */
  function autoRepair(network, gapM = 5) {
    let fixed = 0;
    const nodeMap = new Map((network.nodes || []).map((n) => [n.id, n]));
    const beforeLinks = network.links.length;
    network.links = network.links.filter((l) => nodeMap.has(l.from) && nodeMap.has(l.to) && l.from !== l.to);
    fixed += beforeLinks - network.links.length;

    // Interpolate missing GLs from neighbors or spots
    const validNodes = network.nodes.filter((n) => Number.isFinite(Number(n.elevation)));
    const glSpots = (network.spots || []).concat(validNodes.map((n) => ({ x: n.x, y: n.y, gl: n.elevation })));
    network.nodes.forEach((n) => {
      if (!Number.isFinite(Number(n.elevation))) {
        n.elevation = Spatial.interpolateGL(n.x, n.y, glSpots, 100);
        fixed++;
      }
    });

    // Heal small gaps
    const aj = autoJoinPipes(network, { maxDistM: gapM, respectBarriers: true, allowTSnap: true });
    fixed += aj.joins.length;
    return { fixed, joinsAdded: aj.joins.length };
  }

  /**
   * Auto-Renumber Junctions/Manholes & Pipes via BFS starting from Sources (OHT / STP)
   */
  function autoRenumberFromSources(network, isSewer) {
    const nodes = network.nodes || [];
    const links = network.links || [];
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const adj = new Map(nodes.map((n) => [n.id, []]));
    links.forEach((l) => {
      if (adj.has(l.from) && adj.has(l.to)) {
        adj.get(l.from).push(l.to);
        adj.get(l.to).push(l.from);
      }
    });

    const sources = nodes.filter((n) => n.type !== 'junction');
    const seeds = sources.length ? sources.map((s) => s.id) : (nodes[0] ? [nodes[0].id] : []);
    const visited = new Set();
    const order = [];

    const bfs = (startId) => {
      const q = [startId];
      let head = 0;
      visited.add(startId);
      while (head < q.length) {
        const u = q[head++];
        const nd = nodeMap.get(u);
        if (nd && nd.type === 'junction') order.push(nd);
        const nbrs = adj.get(u);
        if (nbrs) {
          for (let k = 0; k < nbrs.length; k++) {
            const v = nbrs[k];
            if (!visited.has(v)) { visited.add(v); q.push(v); }
          }
        }
      }
    };

    seeds.forEach((s) => { if (!visited.has(s)) bfs(s); });
    nodes.forEach((n) => { if (!visited.has(n.id)) bfs(n.id); });

    const jPref = isSewer ? 'MH-' : 'J-';
    const pPref = isSewer ? 'CO-' : 'P-';
    order.forEach((n, i) => { n.label = `${jPref}${i + 1}`; });
    links.forEach((l, i) => { if (l.type === 'pipe') l.label = `${pPref}${i + 1}`; });
    return { renumberedNodes: order.length, renumberedLinks: links.length };
  }

  // Merge two nodes (keep A, redirect all B links to A, delete B)
  function mergeNodes(network, keepId, removeId) {
    if (!keepId || !removeId || keepId === removeId) return false;
    network.links.forEach((l) => {
      if (l.from === removeId) l.from = keepId;
      if (l.to === removeId) l.to = keepId;
    });
    network.links = network.links.filter((l) => l.from !== l.to);
    network.nodes = network.nodes.filter((n) => n.id !== removeId);
    return true;
  }

  // Split a pipe at its midpoint with a new junction/manhole
  function splitPipe(network, linkId, isSewer) {
    const idx = network.links.findIndex((l) => l.id === linkId);
    if (idx < 0) return null;
    const l = network.links[idx];
    const a = network.nodes.find((n) => n.id === l.from);
    const b = network.nodes.find((n) => n.id === l.to);
    if (!a || !b) return null;
    const midId = `N_${Date.now()}`;
    const midNode = {
      id: midId,
      type: 'junction',
      label: `${isSewer ? 'MH-' : 'J-'}${network.nodes.length + 1}`,
      x: Number(((a.x + b.x) * 0.5).toFixed(2)),
      y: Number(((a.y + b.y) * 0.5).toFixed(2)),
      elevation: Number(((num(a.elevation, 100) + num(b.elevation, 100)) * 0.5).toFixed(2)),
      il: isSewer ? Number((((a.il ?? (a.elevation - 1)) + (b.il ?? (b.elevation - 1))) * 0.5).toFixed(2)) : undefined,
      demand: 0
    };
    network.nodes.push(midNode);
    const halfL = Math.max(1, Number((num(l.length, 50) * 0.5).toFixed(1)));
    const l1 = Object.assign({}, l, { id: `${l.id}_1`, label: `${l.label}a`, to: midId, length: halfL, vertices: undefined });
    const l2 = Object.assign({}, l, { id: `${l.id}_2`, label: `${l.label}b`, from: midId, length: halfL, vertices: undefined });
    network.links.splice(idx, 1, l1, l2);
    return midNode;
  }

  // Shift entire network by (dx, dy)
  function shiftNetwork(network, dx, dy) {
    (network.nodes || []).forEach((n) => { n.x = Number((n.x + dx).toFixed(2)); n.y = Number((n.y + dy).toFixed(2)); });
    (network.links || []).forEach((l) => {
      if (Array.isArray(l.vertices)) l.vertices.forEach((v) => { v.x += dx; v.y += dy; });
    });
    ['roads', 'boundaries', 'wardsPoly', 'barriers', 'zonePolys'].forEach((k) => {
      (network[k] || []).forEach((it) => (it.points || []).forEach((p) => { p.x += dx; p.y += dy; }));
    });
    (network.spots || []).forEach((s) => { s.x += dx; s.y += dy; });
  }

  return {
    crossesBarrier,
    buildLayoutFromRoads,
    autoJoinPipes,
    inspectProblems,
    autoRepair,
    autoRenumberFromSources,
    mergeNodes,
    splitPipe,
    shiftNetwork
  };
});
