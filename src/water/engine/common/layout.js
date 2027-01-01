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
    const roads = (network && network.roads) || [];
    if (!roads.length) return { ok: false, error: 'Draw at least 1 road centreline first (or import DXF/KML).' };

    const spots = (network && network.spots) || [];
    const glMode = o.glMode || 'tin'; // 'tin' | 'flat' | 'none'
    const flatGl = num(o.flatGl, 100);
    const spacingM = Math.max(0, num(o.spacingM, 0));
    const joinEndsM = Math.max(0.5, num(o.joinEndsM, 5));
    const jPrefix = o.nodePrefix || 'J-';
    const pPrefix = o.linkPrefix || 'P-';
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
            diameter: 110,
            roughness: 145,
            manningN: 0.013,
            material: 'HDPE',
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
          from: sCopy.id,
          to: nearest.id,
          length: Math.max(10, Number((bestD / pxPerM).toFixed(1))),
          diameter: 250,
          roughness: 140,
          manningN: 0.013,
          material: 'DI K-9',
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
  function getLinkPolyline(l, nodeMap) {
    const u = nodeMap.get(l.from), v = nodeMap.get(l.to);
    if (!u || !v) return [];
    if (!Array.isArray(l.vertices) || l.vertices.length < 2) {
      return [{ x: u.x, y: u.y }, { x: v.x, y: v.y }];
    }
    const pts = l.vertices.map((p) => ({ x: p.x, y: p.y }));
    const dForward = Spatial.dist2D(pts[0].x, pts[0].y, u.x, u.y) + Spatial.dist2D(pts[pts.length - 1].x, pts[pts.length - 1].y, v.x, v.y);
    const dReverse = Spatial.dist2D(pts[0].x, pts[0].y, v.x, v.y) + Spatial.dist2D(pts[pts.length - 1].x, pts[pts.length - 1].y, u.x, u.y);
    if (dReverse < dForward) pts.reverse();
    return pts;
  }

  function projectPointToPolyline(px, py, pts) {
    let bestDist = Infinity, bestX = px, bestY = py, bestSeg = 0, bestAlong = 0;
    let totalLen = 0;
    for (let s = 0; s < pts.length - 1; s++) {
      const a = pts[s], b = pts[s + 1];
      const segLen = Spatial.dist2D(a.x, a.y, b.x, b.y);
      const pr = Spatial.projectPointToSeg(px, py, a.x, a.y, b.x, b.y);
      if (pr.dist < bestDist) {
        bestDist = pr.dist;
        bestX = pr.x;
        bestY = pr.y;
        bestSeg = s;
        bestAlong = totalLen + pr.t * segLen;
      }
      totalLen += segLen;
    }
    const arcFrac = totalLen > 1e-6 ? bestAlong / totalLen : 0.5;
    return { x: bestX, y: bestY, dist: bestDist, segIdx: bestSeg, arcFrac, totalLen, distAlong: bestAlong };
  }

  function splitPolylineAt(pts, segIdx, sx, sy) {
    const splitPt = { x: Number(sx.toFixed(2)), y: Number(sy.toFixed(2)) };
    const clean = (arr) => {
      const out = [];
      for (let i = 0; i < arr.length; i++) {
        const p = arr[i];
        if (!out.length || Spatial.dist2D(out[out.length - 1].x, out[out.length - 1].y, p.x, p.y) > 0.05) {
          out.push({ x: Number(p.x.toFixed(2)), y: Number(p.y.toFixed(2)) });
        }
      }
      return out.length > 2 ? out : undefined;
    };
    const raw1 = pts.slice(0, segIdx + 1).concat([splitPt]);
    const raw2 = [splitPt].concat(pts.slice(segIdx + 1));
    return { verts1: clean(raw1), verts2: clean(raw2) };
  }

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

    // A head manhole where the sewer design cut a loop (cutOf) ends there on purpose: joining it would close the loop again
    const deadEnds = nodes.filter((n) => (deg.get(n.id) || 0) <= 1 && !n.cutOf);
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
        const pts = getLinkPolyline(l, nodeMap);
        if (pts.length < 2) continue;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (let p = 0; p < pts.length; p++) {
          if (pts[p].x < minX) minX = pts[p].x;
          if (pts[p].x > maxX) maxX = pts[p].x;
          if (pts[p].y < minY) minY = pts[p].y;
          if (pts[p].y > maxY) maxY = pts[p].y;
        }
        const x0 = Math.floor(minX / cellSz);
        const x1 = Math.floor(maxX / cellSz);
        const y0 = Math.floor(minY / cellSz);
        const y1 = Math.floor(maxY / cellSz);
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
          const pts = getLinkPolyline(l, nodeMap);
          if (pts.length < 2) return;
          const pr = projectPointToPolyline(a.x, a.y, pts);
          if (pr.arcFrac > 0.05 && pr.arcFrac < 0.95 && pr.dist <= maxDistM && pr.dist > 0.5) {
            if (respectBarriers && crossesBarrier(network.barriers, network.crossings, a.x, a.y, pr.x, pr.y)) {
              skippedByBarrier++;
              return;
            }
            candidates.push({ kind: 'tsnap', from: a, link: l, x: pr.x, y: pr.y, dist: pr.dist, segIdx: pr.segIdx, arcFrac: pr.arcFrac });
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
          elevation: Number((num(u.elevation, 100) + (num(v.elevation, 100) - num(u.elevation, 100)) * (c.arcFrac ?? 0.5)).toFixed(2)),
          demand: 0
        };
        addedNodes.push(tNode);
        addedLinks.push({
          id: `AJT_${Date.now()}_${i}`, type: 'pipe', label: `AJ-${addedLinks.length + 1}`,
          from: c.from.id, to: tId, length: Math.max(1, Number(c.dist.toFixed(1))),
          diameter: c.link.diameter || 110, roughness: c.link.roughness || 145, manningN: 0.013,
          material: c.link.material || 'HDPE', status: 'open',
          _splitTarget: c.link.id, _tNode: tNode, _segIdx: c.segIdx, _arcFrac: c.arcFrac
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
            const pts = getLinkPolyline(orig, nodeMap);
            const pr = pts.length >= 2 ? projectPointToPolyline(l._tNode.x, l._tNode.y, pts) : null;
            const frac = Math.max(0.05, Math.min(0.95, l._arcFrac != null ? l._arcFrac : (pr ? pr.arcFrac : 0.5)));
            const segIdx = l._segIdx != null ? l._segIdx : (pr ? pr.segIdx : 0);
            const sp = pts.length >= 2 ? splitPolylineAt(pts, segIdx, l._tNode.x, l._tNode.y) : { verts1: undefined, verts2: undefined };
            const l1 = Object.assign({}, orig, {
              id: `${orig.id}_a`, label: `${orig.label}a`, to: l._tNode.id,
              length: Math.max(1, Number((orig.length * frac).toFixed(1))),
              vertices: sp.verts1
            });
            const l2 = Object.assign({}, orig, {
              id: `${orig.id}_b`, label: `${orig.label}b`, from: l._tNode.id,
              length: Math.max(1, Number((orig.length * (1 - frac)).toFixed(1))),
              vertices: sp.verts2
            });
            network.links.splice(origIdx, 1, l1, l2);
          }
          delete l._splitTarget;
          delete l._tNode;
          delete l._segIdx;
          delete l._arcFrac;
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
      const u = nodeMap.get(l.from);
      const v = nodeMap.get(l.to);
      if (!u || !v) {
        const anchor = u || v || (Array.isArray(l.vertices) && l.vertices[0]) || null;
        problems.push({
          kind: 'broken_link', severity: 'error', id: l.id, linkId: l.id, label: l.label || l.id,
          x: anchor && Number.isFinite(anchor.x) ? anchor.x : undefined,
          y: anchor && Number.isFinite(anchor.y) ? anchor.y : undefined,
          msg: `Broken endpoint on ${l.label}`
        });
        return;
      }
      if (l.from === l.to || (l.type !== 'pump' && l.type !== 'valve' && num(l.length, 0) <= 0.1)) { // a pump or a valve has no length
        problems.push({
          kind: 'zero_len', severity: 'warn', id: l.id, linkId: l.id, nodeId: u.id, label: l.label || l.id,
          x: (u.x + v.x) * 0.5, y: (u.y + v.y) * 0.5,
          msg: `Zero/self length pipe ${l.label}`
        });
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
        problems.push({
          kind: 'isolated_node', severity: 'warn', id: n.id, nodeId: n.id, label: n.label || n.id,
          x: n.x, y: n.y, msg: `Isolated node ${n.label}`
        });
      }
      if (n.elevation == null || n.elevation === '' || !Number.isFinite(Number(n.elevation))) {
        problems.push({
          kind: 'missing_gl', severity: 'error', id: n.id, nodeId: n.id, label: n.label || n.id,
          x: n.x, y: n.y, msg: `Missing GL on ${n.label}`
        });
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
          id: `${gap.a.id}-${gap.b.id}`,
          nodeId: gap.a.id, nodeId2: gap.b.id,
          label: gap.a.label || gap.a.id, label2: gap.b.label || gap.b.id,
          x1: gap.a.x, y1: gap.a.y, x2: gap.b.x, y2: gap.b.y,
          distM: gap.distM,
          x: (gap.a.x + gap.b.x) * 0.5, y: (gap.a.y + gap.b.y) * 0.5,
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

    // Repair any detached polyline vertices so l.vertices endpoints ALWAYS anchor to fromNode / toNode
    network.links.forEach((l) => {
      if (!Array.isArray(l.vertices) || l.vertices.length < 2) return;
      const u = nodeMap.get(l.from), v = nodeMap.get(l.to);
      if (!u || !v) return;
      const pts = getLinkPolyline(l, nodeMap);
      const d0 = Spatial.dist2D(pts[0].x, pts[0].y, u.x, u.y);
      const d1 = Spatial.dist2D(pts[pts.length - 1].x, pts[pts.length - 1].y, v.x, v.y);
      if (d0 > 1.0 || d1 > 1.0) {
        pts[0] = { x: u.x, y: u.y };
        pts[pts.length - 1] = { x: v.x, y: v.y };
        l.vertices = pts;
        fixed++;
      }
    });

    // Interpolate missing GLs from neighbors or spots
    const hasGl = (n) => n.elevation != null && n.elevation !== '' && Number.isFinite(Number(n.elevation));
    const validNodes = network.nodes.filter(hasGl);
    const glSpots = (network.spots || []).concat(validNodes.map((n) => ({ x: n.x, y: n.y, gl: Number(n.elevation) })));
    network.nodes.forEach((n) => {
      if (!hasGl(n)) {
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
  function autoRenumberFromSources(network) {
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

    const jPref = 'J-';
    const pPref = 'P-';
    order.forEach((n, i) => { n.label = `${jPref}${i + 1}`; });
    links.forEach((l, i) => { if (l.type === 'pipe') l.label = `${pPref}${i + 1}`; });
    return { renumberedNodes: order.length, renumberedLinks: links.length };
  }

  // Merge two nodes (keep A, redirect all B links to A, delete B)
  function mergeNodes(network, keepId, removeId) {
    if (!keepId || !removeId || keepId === removeId) return false;
    const nodeMap = new Map((network.nodes || []).map((n) => [n.id, n]));
    const keepNd = nodeMap.get(keepId);
    network.links.forEach((l) => {
      const movedFrom = l.from === removeId;
      const movedTo = l.to === removeId;
      if (movedFrom || movedTo) {
        if (Array.isArray(l.vertices) && l.vertices.length >= 2 && keepNd) {
          const pts = getLinkPolyline(l, nodeMap);
          if (movedFrom) pts[0] = { x: keepNd.x, y: keepNd.y };
          if (movedTo) pts[pts.length - 1] = { x: keepNd.x, y: keepNd.y };
          l.vertices = pts.length > 2 ? pts : undefined;
        }
        if (movedFrom) l.from = keepId;
        if (movedTo) l.to = keepId;
      }
    });
    network.links = network.links.filter((l) => l.from !== l.to);
    network.nodes = network.nodes.filter((n) => n.id !== removeId);
    return true;
  }

  // Split a pipe at the point of it nearest to `at`, or in the middle (bends stay). Not closer than 2 % of its length to an end.
  function splitPipe(network, linkId, at) {
    const idx = network.links.findIndex((l) => l.id === linkId);
    if (idx < 0) return null;
    const l = network.links[idx];
    const nodeMap = new Map((network.nodes || []).map((n) => [n.id, n]));
    const a = nodeMap.get(l.from);
    const b = nodeMap.get(l.to);
    if (!a || !b) return null;

    const pts = getLinkPolyline(l, nodeMap);
    let totalL = 0;
    for (let s = 0; s < pts.length - 1; s++) totalL += Spatial.dist2D(pts[s].x, pts[s].y, pts[s + 1].x, pts[s + 1].y);
    let share = 0.5;
    if (at && totalL > 0) {
      let best = Infinity, run = 0;
      for (let s = 0; s < pts.length - 1; s++) {
        const segL = Spatial.dist2D(pts[s].x, pts[s].y, pts[s + 1].x, pts[s + 1].y);
        const pr = Spatial.projectPointToSeg(at.x, at.y, pts[s].x, pts[s].y, pts[s + 1].x, pts[s + 1].y);
        if (pr.dist < best) { best = pr.dist; share = (run + segL * pr.t) / totalL; }
        run += segL;
      }
      share = Math.max(0.02, Math.min(0.98, share));
    }
    let target = totalL * share, acc = 0, midX = (a.x + b.x) * 0.5, midY = (a.y + b.y) * 0.5, splitSeg = 0;
    for (let s = 0; s < pts.length - 1; s++) {
      const segL = Spatial.dist2D(pts[s].x, pts[s].y, pts[s + 1].x, pts[s + 1].y);
      if (acc + segL >= target || s === pts.length - 2) {
        const f = segL > 1e-6 ? Math.max(0, Math.min(1, (target - acc) / segL)) : 0.5;
        midX = pts[s].x + (pts[s + 1].x - pts[s].x) * f;
        midY = pts[s].y + (pts[s + 1].y - pts[s].y) * f;
        splitSeg = s;
        break;
      }
      acc += segL;
    }

    const groundOf = (n) => (n.type === 'tank' || n.type === 'reservoir' ? num(n.groundGl, num(n.elevation, 100)) : num(n.elevation, 100));
    const midId = `N_${Date.now()}`;
    const midNode = {
      id: midId,
      type: 'junction',
      label: `J-${network.nodes.length + 1}`,
      x: Number(midX.toFixed(2)),
      y: Number(midY.toFixed(2)),
      elevation: Number((groundOf(a) * (1 - share) + groundOf(b) * share).toFixed(2)),
      demand: 0
    };
    network.nodes.push(midNode);
    const whole = num(l.length, 50), firstL = Math.max(0.1, Number((whole * share).toFixed(2))), restL = Math.max(0.1, Number((whole - firstL).toFixed(2)));
    const sp = splitPolylineAt(pts, splitSeg, midX, midY);
    const l1 = Object.assign({}, l, { id: `${l.id}_1`, label: `${l.label}a`, to: midId, length: firstL, vertices: sp.verts1 });
    const l2 = Object.assign({}, l, { id: `${l.id}_2`, label: `${l.label}b`, from: midId, length: restL, vertices: sp.verts2 });
    network.links.splice(idx, 1, l1, l2);
    return midNode;
  }

  /** The ground at a node. The level of a tank is that of its floor, up on the staging. */
  const groundAt = (n) => (n.type !== 'tank' ? num(n.elevation, 100) : Number.isFinite(Number(n.groundGl)) && n.groundGl !== null ? Number(n.groundGl) : num(n.elevation, 100) - num(n.stagingM, 0));

  /**
   * Put a PRV or a pump INTO a pipe: the pipe keeps its name and its whole length, so its quantity and cost stay.
   * A PRV stands at the end the water runs to (its setting is the pressure there), a pump at the end it comes from.
   * device: { id, type, label, ... }; downId: the end node of the pipe the water runs to. Returns the new node, or null.
   */
  function insertInPipe(network, linkId, device, downId) {
    const l = (network.links || []).find((x) => x.id === linkId);
    if (!l || l.type !== 'pipe' || (downId !== l.from && downId !== l.to)) return null;
    const nodeMap = new Map((network.nodes || []).map((n) => [n.id, n]));
    const upId = downId === l.to ? l.from : l.to;
    const atId = device.type === 'pump' ? upId : downId, at = nodeMap.get(atId);
    if (!at || !nodeMap.get(upId) || !nodeMap.get(downId)) return null;
    let pts = getLinkPolyline(l, nodeMap);
    const fromEnd = atId === l.to;
    if (fromEnd) pts = pts.slice().reverse();
    // A little way along the pipe from that end, so that the valve can be seen and picked
    let total = 0;
    for (let s = 0; s < pts.length - 1; s++) total += Spatial.dist2D(pts[s].x, pts[s].y, pts[s + 1].x, pts[s + 1].y);
    let left = Math.min(total * 0.25, 20), seg = 0, x = at.x, y = at.y;
    for (; seg < pts.length - 1; seg++) {
      const d = Spatial.dist2D(pts[seg].x, pts[seg].y, pts[seg + 1].x, pts[seg + 1].y);
      if (left <= d || seg === pts.length - 2) {
        const f = d > 1e-6 ? Math.min(1, left / d) : 0;
        x = pts[seg].x + (pts[seg + 1].x - pts[seg].x) * f; y = pts[seg].y + (pts[seg + 1].y - pts[seg].y) * f;
        break;
      }
      left -= d;
    }
    let mid = pts.slice(seg + 1, -1).map((p) => ({ x: p.x, y: p.y }));
    if (fromEnd) mid = mid.reverse();
    const used = new Set(network.nodes.map((n) => n.label));
    let no = network.nodes.length + 1;
    while (used.has(`J-${no}`)) no++;
    const node = { id: `N_${device.id}`, type: 'junction', label: `J-${no}`, x: Number(x.toFixed(2)), y: Number(y.toFixed(2)), elevation: groundAt(at), demand: 0 };
    ['zone', 'dma'].forEach((k) => { if (at[k] !== undefined) node[k] = at[k]; });
    network.nodes.push(node);
    if (fromEnd) l.to = node.id; else l.from = node.id;
    if (Array.isArray(l.vertices)) l.vertices = mid;
    network.links.push(Object.assign({ status: 'open' }, device, device.type === 'pump' ? { from: upId, to: node.id } : { from: node.id, to: downId }));
    return node;
  }

  // Shift entire network by (dx, dy)
  function shiftNetwork(network, dx, dy) {
    (network.nodes || []).forEach((n) => { n.x = Number((n.x + dx).toFixed(2)); n.y = Number((n.y + dy).toFixed(2)); });
    (network.links || []).forEach((l) => {
      if (Array.isArray(l.vertices)) l.vertices.forEach((v) => { v.x += dx; v.y += dy; });
    });
    ['roads', 'boundaries', 'wardsPoly', 'barriers', 'zonePolys', 'oldPipes'].forEach((k) => {
      (network[k] || []).forEach((it) => (it.points || []).forEach((p) => { p.x += dx; p.y += dy; }));
    });
    (network.spots || []).forEach((s) => { s.x += dx; s.y += dy; });
  }

  /**
   * Import Survey / DEM Spot-Level CSV (X,Y,GL / Easting,Northing,RL / Point,E,N,Z / Lat,Lon,Elev)
   * Auto-aligns to DXF worldX/worldY or canvas coordinates, populates network.spots, and updates all node GLs via O(N) spatial-grid IDW.
   */
  function importSpotLevelsCSV(network, csvText, opts) {
    const o = opts || {};
    const applyToNodes = o.applyToNodes !== false;
    const rows = String(csvText || '').split(/\r?\n/).map((l, i) => ({ t: l.trim(), at: i + 1 })).filter((l) => l.t && !l.t.startsWith('#')), rawLines = rows.map((l) => l.t);
    const Check = (globalThis.WL && globalThis.WL.ImportCheck) || require('../../io/import_check.js'), notes = [], L = Check.RANGE.elevation;
    const leftOut = (list, hi, en) => { if (list.length) notes.push(Check.note('row', Check.listed(list), null, null, `${list.length} पंक्ति छोड़ दी गई, ${hi}: ${Check.listed(list).replace(/line (?=\d)/g, 'पंक्ति ')}।`, `${list.length} row(s) left out, ${en}: ${Check.listed(list)}.`)); };
    const unread = [], beyond = [];
    if (!rawLines.length) return { ok: false, error: 'CSV file is empty.' };

    const splitCols = (line) => (line.includes(',') ? line.split(',') : line.includes(';') ? line.split(';') : line.includes('\t') ? line.split('\t') : line.split(/\s+/)).map((s) => s.trim().replace(/^["']|["']$/g, ''));

    // Detect header column mapping
    const firstCols = splitCols(rawLines[0]);
    const hasHeader = firstCols.some((c) => /[a-zA-Z]/.test(c));
    let idxX = -1, idxY = -1, idxZ = -1, isLatLon = false;
    if (hasHeader) {
      firstCols.forEach((c, idx) => {
        const k = c.toLowerCase();
        if (idxX < 0 && /^(x|e|easting|east|lon|lng|longitude)$/.test(k)) { idxX = idx; if (/^(lon|lng|longitude)$/.test(k)) isLatLon = true; }
        else if (idxY < 0 && /^(y|n|northing|north|lat|latitude)$/.test(k)) { idxY = idx; if (/^(lat|latitude)$/.test(k)) isLatLon = true; }
        else if (idxZ < 0 && /^(z|gl|rl|el|elev|elevation|level|height|ground_?level|spot_?gl|gl_?m)$/.test(k)) idxZ = idx;
      });
    }

    const startRow = hasHeader ? 1 : 0;
    const rawPts = [];
    for (let i = startRow; i < rawLines.length; i++) {
      const cols = splitCols(rawLines[i]);
      if (cols.length < 3) { unread.push(`line ${rows[i].at}`); continue; }
      let vx, vy, vz;
      if (idxX >= 0 && idxY >= 0 && idxZ >= 0) {
        vx = parseFloat(cols[idxX]); vy = parseFloat(cols[idxY]); vz = parseFloat(cols[idxZ]);
      } else if (cols.length >= 4 && (Number.isNaN(parseFloat(cols[0])) || (Number.isFinite(parseFloat(cols[1])) && Number.isFinite(parseFloat(cols[2])) && Number.isFinite(parseFloat(cols[3]))))) {
        // PointID, Easting/X, Northing/Y, GL/Z
        vx = parseFloat(cols[1]); vy = parseFloat(cols[2]); vz = parseFloat(cols[3]);
      } else {
        vx = parseFloat(cols[0]); vy = parseFloat(cols[1]); vz = parseFloat(cols[2]);
      }
      if (!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(vz)) unread.push(`line ${rows[i].at}`);
      else if (Check.numberOf(vz, L.min, L.max) === null) beyond.push(`line ${rows[i].at} = ${vz} m`);
      else rawPts.push({ x: vx, y: vy, gl: vz, at: rows[i].at });
    }
    leftOut(unread, 'क्योंकि उनमें X, Y और GL के अंक नहीं हैं', 'as they have no numbers for X, Y and GL');
    leftOut(beyond, 'क्योंकि ऐसा लेवल नहीं हो सकता', 'as such a level cannot be');
    if (!rawPts.length) return { ok: false, error: 'No valid (X, Y, GL) numeric rows found in CSV.', notes };

    // Elevation IQR outlier filter (keeps real slopes, drops typo spikes)
    let pts = rawPts;
    if (rawPts.length >= 10) {
      const zs = rawPts.map((p) => p.gl).sort((a, b) => a - b);
      const q1 = zs[Math.floor(zs.length * 0.25)], q3 = zs[Math.floor(zs.length * 0.75)];
      const spread = Math.max(q3 - q1, 10);
      const lo = q1 - 4 * spread, hi = q3 + 4 * spread;
      const clean = rawPts.filter((p) => p.gl >= lo && p.gl <= hi);
      if (clean.length >= 3) { leftOut(rawPts.filter((p) => !(p.gl >= lo && p.gl <= hi)).map((p) => `line ${p.at} = ${p.gl} m`), 'क्योंकि उनका लेवल बाकी सबसे बहुत अलग है', 'as their level is far from all the others'); pts = clean; }
    }

    // Auto-align coordinate system: worldX/worldY (DXF) -> canvas, or geo lat/lon -> canvas, or direct canvas
    const nodes = (network && network.nodes) || [];
    let coordMode = 'canvas';
    let mapPt = (p) => ({ x: p.x, y: p.y, gl: p.gl });

    const wNodes = nodes.filter((n) => Number.isFinite(Number(n.worldX)) && Number.isFinite(Number(n.worldY)));
    if (!isLatLon && wNodes.length >= 2) {
      let wMinX = Infinity, wMaxX = -Infinity, wMinY = Infinity, wMaxY = -Infinity;
      let nRefA = wNodes[0], nRefB = wNodes[1], bestSpan = 0;
      for (let i = 0; i < wNodes.length; i++) {
        const n = wNodes[i];
        if (n.worldX < wMinX) wMinX = n.worldX; if (n.worldX > wMaxX) wMaxX = n.worldX;
        if (n.worldY < wMinY) wMinY = n.worldY; if (n.worldY > wMaxY) wMaxY = n.worldY;
        const d = Math.abs(n.worldX - nRefA.worldX) + Math.abs(n.worldY - nRefA.worldY);
        if (d > bestSpan) { bestSpan = d; nRefB = n; }
      }
      const pMedX = pts[Math.floor(pts.length / 2)].x;
      const pMedY = pts[Math.floor(pts.length / 2)].y;
      const padX = Math.max(wMaxX - wMinX, 500) * 0.75;
      const padY = Math.max(wMaxY - wMinY, 500) * 0.75;
      const matchesWorld = pMedX >= wMinX - padX && pMedX <= wMaxX + padX && pMedY >= wMinY - padY && pMedY <= wMaxY + padY;
      if (matchesWorld) {
        const dWx = nRefB.worldX - nRefA.worldX, dWy = nRefB.worldY - nRefA.worldY;
        const scale = Math.abs(dWx) > Math.abs(dWy)
          ? (nRefB.x - nRefA.x) / (dWx || 1)
          : -(nRefB.y - nRefA.y) / (dWy || 1);
        if (Number.isFinite(scale) && Math.abs(scale) > 1e-9) {
          coordMode = 'dxf-world';
          const sx = Math.abs(scale);
          mapPt = (p) => ({
            x: Number((nRefA.x + (p.x - nRefA.worldX) * sx).toFixed(2)),
            y: Number((nRefA.y - (p.y - nRefA.worldY) * sx).toFixed(2)),
            gl: Number(p.gl.toFixed(3))
          });
        }
      }
    }

    const gScope = typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : null);
    if (coordMode === 'canvas' && isLatLon && gScope && gScope.WL && gScope.WL.Geo && (network.georef || network.geo)) {
      const geoObj = network.georef || network.geo;
      coordMode = 'latlon';
      mapPt = (p) => {
        const cp = gScope.WL.Geo.geoToCanvas(p.y, p.x, geoObj);
        return cp ? { x: Number(cp.x.toFixed(2)), y: Number(cp.y.toFixed(2)), gl: Number(p.gl.toFixed(3)) } : { x: p.x, y: p.y, gl: Number(p.gl.toFixed(3)) };
      };
    }

    let mapped = pts.map((p, idx) => Object.assign({ id: `SP_CSV_${Date.now()}_${idx}` }, mapPt(p)));
    // Points of another place, or in other coordinates, say nothing about this network
    if (nodes.length) {
      const range = (k) => nodes.reduce((r, n) => [Math.min(r[0], n[k]), Math.max(r[1], n[k])], [Infinity, -Infinity]), [x0, x1] = range('x'), [y0, y1] = range('y');
      const off = (s) => Math.hypot(Math.max(x0 - s.x, 0, s.x - x1), Math.max(y0 - s.y, 0, s.y - y1)), room = 5 * Math.max(Math.hypot(x1 - x0, y1 - y0), 1000);
      const near = mapped.filter((s) => off(s) <= room), away = near.length < mapped.length ? pts.filter((_, i) => off(mapped[i]) > room) : [];
      if (!near.length) {
        const km = Math.round(mapped.reduce((d, s) => Math.min(d, off(s)), Infinity) / 1000).toLocaleString('en-US');
        notes.push(Check.note('place', '', km, null, `CSV के सारे बिंदु इस नेटवर्क से करीब ${km} km दूर पड़ते हैं, इसलिए कोई लेवल नहीं लगाया गया। CSV के X, Y उसी नक्शे के होने चाहिए।`, `All points of the CSV lie about ${km} km away from this network, so no level was put on it. X and Y of the CSV have to be those of the same map.`));
        return { ok: false, error: 'The points of the CSV lie far away from this network.', notes };
      }
      if (away.length) { leftOut(away.map((p) => `line ${p.at}`), 'क्योंकि वे इस नेटवर्क से बहुत दूर हैं', 'as they lie far away from this network'); mapped = near; }
    }
    network.spots = Array.isArray(network.spots) ? network.spots.concat(mapped) : mapped.slice();

    let updatedNodes = 0;
    if (applyToNodes && nodes.length > 0 && mapped.length > 0) {
      // Build O(N) spatial grid on mapped spots for fast IDW even on 50k-node networks
      let sMinX = Infinity, sMaxX = -Infinity, sMinY = Infinity, sMaxY = -Infinity;
      for (let i = 0; i < mapped.length; i++) {
        if (mapped[i].x < sMinX) sMinX = mapped[i].x; if (mapped[i].x > sMaxX) sMaxX = mapped[i].x;
        if (mapped[i].y < sMinY) sMinY = mapped[i].y; if (mapped[i].y > sMaxY) sMaxY = mapped[i].y;
      }
      const span = Math.max(sMaxX - sMinX, sMaxY - sMinY, 100);
      const cell = Math.max(20, span / Math.max(8, Math.min(80, Math.sqrt(mapped.length))));
      const grid = new Map();
      for (let i = 0; i < mapped.length; i++) {
        const sp = mapped[i];
        const k = `${Math.floor(sp.x / cell)},${Math.floor(sp.y / cell)}`;
        let arr = grid.get(k);
        if (!arr) { arr = []; grid.set(k, arr); }
        arr.push(sp);
      }

      const idwFromList = (nx, ny, list) => {
        let wSum = 0, vSum = 0;
        const near = [];
        for (let i = 0; i < list.length; i++) {
          const sp = list[i];
          const d2 = (sp.x - nx) * (sp.x - nx) + (sp.y - ny) * (sp.y - ny);
          if (d2 < 1e-6) return sp.gl;
          near.push({ d2, gl: sp.gl });
        }
        near.sort((a, b) => a.d2 - b.d2);
        const topK = near.slice(0, 6);
        for (let i = 0; i < topK.length; i++) {
          const w = 1 / topK[i].d2;
          wSum += w;
          vSum += w * topK[i].gl;
        }
        return wSum > 0 ? Number((vSum / wSum).toFixed(2)) : null;
      };

      for (let i = 0; i < nodes.length; i++) {
        const nd = nodes[i];
        const cx = Math.floor(nd.x / cell), cy = Math.floor(nd.y / cell);
        let cands = [];
        for (let ring = 1; ring <= 4 && cands.length < 4; ring++) {
          cands = [];
          for (let dx = -ring; dx <= ring; dx++) {
            for (let dy = -ring; dy <= ring; dy++) {
              const bucket = grid.get(`${cx + dx},${cy + dy}`);
              if (bucket) for (let b = 0; b < bucket.length; b++) cands.push(bucket[b]);
            }
          }
        }
        const gl = cands.length > 0 ? idwFromList(nd.x, nd.y, cands) : (mapped.length <= 400 ? idwFromList(nd.x, nd.y, mapped) : null);
        if (gl !== null && Number.isFinite(gl)) {
          const prevGl = Number.isFinite(Number(nd.groundGl)) ? Number(nd.groundGl) : num(nd.elevation, gl);
          if (nd.type === 'reservoir') {
            const headOffset = Number.isFinite(Number(nd.head)) ? Math.max(5, Number(nd.head) - prevGl) : 22;
            nd.groundGl = gl;
            nd.elevation = gl;
            nd.head = Number((gl + headOffset).toFixed(2));
          } else if (nd.type === 'tank') {
            const stg = Number.isFinite(Number(nd.stagingM)) ? Number(nd.stagingM) : 15;
            nd.groundGl = gl;
            nd.stagingM = stg;
            nd.elevation = Number((gl + stg).toFixed(2));
          } else {
            nd.elevation = gl;
          }
          nd.glSource = 'spot-csv';
          updatedNodes++;
        }
      }
    }

    const gls = mapped.map((p) => p.gl);
    return {
      ok: true,
      importedSpots: mapped.length,
      notes,
      updatedNodes,
      coordMode,
      minGl: Number(Math.min(...gls).toFixed(2)),
      maxGl: Number(Math.max(...gls).toFixed(2))
    };
  }

  /**
   * W-NET-2 / W-NET-4: Prune degree-2 pass-through junctions ("junctions only where pipes join")
   * Preserves all tanks/reservoirs/OHTs/tube wells/bulk consumers, diameter/material transitions,
   * polyline bends (kept in vertices), and conserves 100% of nodal demands!
   */
  function prunePassThroughJunctions(network, opts) {
    if (!network || !Array.isArray(network.nodes) || !Array.isArray(network.links)) {
      return { ok: false, prunedNodes: 0, mergedLinks: 0 };
    }
    const o = opts || {};
    const keepIds = new Set(o.keepIds || []);
    const sameDiaOnly = o.sameDiaOnly !== false;
    let prunedNodes = 0;
    let mergedLinks = 0;

    const getPts = (l, nodeMap) => {
      if (Array.isArray(l.vertices) && l.vertices.length >= 2) return l.vertices.map((p) => ({ x: p.x, y: p.y }));
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      return a && b ? [{ x: a.x, y: a.y }, { x: b.x, y: b.y }] : [];
    };

    const orientPts = (l, startNode, endNode, nodeMap) => {
      const raw = getPts(l, nodeMap);
      if (raw.length >= 2 && startNode && endNode) {
        const d0 = Math.hypot(raw[0].x - startNode.x, raw[0].y - startNode.y);
        const dn = Math.hypot(raw[raw.length - 1].x - startNode.x, raw[raw.length - 1].y - startNode.y);
        if (dn < d0) raw.reverse();
      }
      return raw;
    };

    for (let pass = 0; pass < 16; pass++) {
      const nodeMap = new Map(network.nodes.map((n) => [n.id, n]));
      const inc = new Map(network.nodes.map((n) => [n.id, []]));
      const pairSet = new Set();
      network.links.forEach((l) => {
        if (inc.has(l.from)) inc.get(l.from).push(l);
        if (inc.has(l.to)) inc.get(l.to).push(l);
        const k = l.from < l.to ? `${l.from}|${l.to}` : `${l.to}|${l.from}`;
        pairSet.add(k);
      });

      const removedNodes = new Set();
      const removedLinks = new Set();
      let passPruned = 0;

      for (let i = 0; i < network.nodes.length; i++) {
        const nd = network.nodes[i];
        if (nd.type !== 'junction' || nd.isBulkConsumer || nd.isExistingTw || nd.isNewTw || nd.protected || keepIds.has(nd.id)) continue;
        const edges = (inc.get(nd.id) || []).filter((l) => !removedLinks.has(l.id));
        if (edges.length !== 2) continue;
        const [e1, e2] = edges;
        if (e1.type !== 'pipe' || e2.type !== 'pipe') continue;
        if (e1.status === 'closed' || e2.status === 'closed') continue;
        const m1 = String(e1.material || '').trim().toUpperCase();
        const m2 = String(e2.material || '').trim().toUpperCase();
        const matDiff = m1 && m2 && m1 !== m2;
        if (sameDiaOnly && (num(e1.diameter, 110) !== num(e2.diameter, 110) || matDiff)) continue;

        const uId = e1.from === nd.id ? e1.to : e1.from;
        const vId = e2.from === nd.id ? e2.to : e2.from;
        if (uId === vId || removedNodes.has(uId) || removedNodes.has(vId)) continue;
        const pairKey = uId < vId ? `${uId}|${vId}` : `${vId}|${uId}`;
        if (pairSet.has(pairKey)) continue; // avoid parallel duplicate link

        // Merge e2 into e1 while preserving exact oriented bend polyline geometry & total length + demand!
        const uNode = nodeMap.get(uId), vNode = nodeMap.get(vId);
        const pts1 = orientPts(e1, uNode, nd, nodeMap);
        const pts2 = orientPts(e2, nd, vNode, nodeMap);
        const mergedPts = pts1.concat(pts2.slice(1));

        e1.from = uId;
        e1.to = vId;
        if (!e1.material && e2.material) e1.material = e2.material;
        e1.length = Number((num(e1.length, 0) + num(e2.length, 0)).toFixed(2));
        if (mergedPts.length >= 2) e1.vertices = mergedPts;

        // Conserve 100% nodal demand cleanly onto endpoints
        const dSplit = num(nd.demand, 0) * 0.5;
        if (uNode && uNode.type === 'junction') uNode.demand = Number((num(uNode.demand, 0) + dSplit).toFixed(4));
        if (vNode && vNode.type === 'junction') vNode.demand = Number((num(vNode.demand, 0) + dSplit).toFixed(4));

        removedNodes.add(nd.id);
        removedLinks.add(e2.id);
        pairSet.add(pairKey);
        passPruned++;
        prunedNodes++;
        mergedLinks++;
      }

      if (!passPruned) break;
      network.nodes = network.nodes.filter((n) => !removedNodes.has(n.id));
      network.links = network.links.filter((l) => !removedLinks.has(l.id));
    }

    return { ok: true, prunedNodes, mergedLinks };
  }

  /**
   * Bilingual (HI/EN) human-readable problem diagnosis + actionable engineering fix suggestion
   * Used by animated canvas pinpoint hover tooltips across Tab 2 QA, FlexTables Alerts & Weak Spots.
   */
  function describeProblemAdvice(problem, lang = 'hi') {
    const isHi = lang !== 'en';
    const p = problem || {};
    const kind = p.kind || 'issue';
    const lbl = p.label || p.id || '';
    const lbl2 = p.label2 || '';
    const nodeWordHi = 'जंक्शन';
    const nodeWordEn = 'Junction';
    const linkWordHi = 'पाइप';
    const linkWordEn = 'Pipe';

    if (kind === 'near_gap') {
      const dist = Number.isFinite(Number(p.distM)) ? Number(p.distM) : null;
      const distTxt = dist != null ? `${dist} m` : '';
      const pairTxt = (lbl && lbl2) ? `${lbl} ↔ ${lbl2}` : (p.msg || '');
      const sugDist = dist != null ? Math.max(2, Math.ceil(dist + 1)) : 10;
      const autoRepPartHi = dist != null && dist <= 5 ? '🔧 Auto-Repair चलाएँ (≤5m गैप ऑटो जुड़ता है), या ' : '';
      const autoRepPartEn = dist != null && dist <= 5 ? 'Run 🔧 Auto-Repair (auto-heals ≤5m gaps), or ' : '';
      return {
        severity: p.severity || 'warn',
        badge: 'near_gap',
        title: isHi ? `टूटा हुआ नेटवर्क गैप (${pairTxt})` : `Disconnected Gap (${pairTxt})`,
        problemText: isHi
          ? `नेटवर्क के दो अलग हिस्से ${distTxt} की दूरी पर टूटे हुए हैं (${pairTxt})। जब तक ये जुड़ेंगे नहीं, इस हिस्से में पानी/प्रेशर नहीं पहुँचेगा।`
          : `Two separate network sub-parts have a ${distTxt} gap between ${pairTxt}. Flow cannot pass across this break.`,
        fixText: isHi
          ? `${autoRepPartHi}🔗 Auto-Join दूरी ≥ ${sugDist} m रखकर चलाएँ, या ╱ ${linkWordHi} टूल से ${lbl} और ${lbl2} को सीधे जोड़ दें (यदि बीच में नाला/रेलवे है तो 🚧 Barrier खींचें)।`
          : `${autoRepPartEn}run 🔗 Auto-Join with distance ≥ ${sugDist} m, or connect ${lbl} & ${lbl2} directly using the ╱ ${linkWordEn} tool (draw a 🚧 Barrier if separated by a nala/railway).`
      };
    }

    if (kind === 'isolated_node') {
      return {
        severity: p.severity || 'warn',
        badge: 'isolated_node',
        title: isHi ? `अकेला ${nodeWordHi} (${lbl})` : `Isolated ${nodeWordEn} (${lbl})`,
        problemText: isHi
          ? `${nodeWordHi} ${lbl} किसी भी ${linkWordHi} से जुड़ा नहीं है (0 कनेक्शन), इसलिए यह नेटवर्क से कटा हुआ है।`
          : `${nodeWordEn} ${lbl} is not connected to any ${linkWordEn.toLowerCase()} (0 connections).`,
        fixText: isHi
          ? `यदि यह अनावश्यक है तो इसे क्लिक कर Delete दबाएँ, या ╱ ${linkWordHi} / 🔗 Auto-Join से नज़दीकी नेटवर्क में जोड़ें।`
          : `Select it and press Delete if unneeded, or connect it to the nearest line using ╱ ${linkWordEn} or 🔗 Auto-Join.`
      };
    }

    if (kind === 'missing_gl') {
      return {
        severity: p.severity || 'error',
        badge: 'missing_gl',
        title: isHi ? `मिसिंग ग्राउंड लेवल — GL (${lbl})` : `Missing Ground Level — GL (${lbl})`,
        problemText: isHi
          ? `${nodeWordHi} ${lbl} का ग्राउंड लेवल (GL / Elevation) खाली या अमान्य है। बिना GL के सही प्रेशर नहीं निकल सकता।`
          : `${nodeWordEn} ${lbl} has no valid Ground Level (GL). Accurate nodal pressures cannot be computed.`,
        fixText: isHi
          ? `🔧 Auto-Repair चलाएँ (आसपास के नोड्स/स्पॉट से GL ऑटो भर जाएगा), या इस नोड पर क्लिक कर बाएँ Inspector में GL (m) दर्ज करें / 📍 GL CSV इम्पोर्ट करें।`
          : `Run 🔧 Auto-Repair to auto-interpolate GL from neighbors/spots, enter GL (m) in the left Inspector, or import 📍 GL CSV.`
      };
    }

    if (kind === 'zero_len') {
      return {
        severity: p.severity || 'warn',
        badge: 'zero_len',
        title: isHi ? `शून्य लंबाई / सेल्फ़-लूप ${linkWordHi} (${lbl})` : `Zero-Length / Self-Loop ${linkWordEn} (${lbl})`,
        problemText: isHi
          ? `${linkWordHi} ${lbl} की लंबाई लगभग 0 m है या इसके दोनों सिरे एक ही ${nodeWordHi} पर जुड़े हैं। इससे सॉल्वर में अस्थिरता आ सकती है।`
          : `${linkWordEn} ${lbl} has near-zero length or connects a node to itself, which can destabilize the hydraulic solver.`,
        fixText: isHi
          ? `🔧 Auto-Repair चलाएँ (अमान्य शून्य/सेल्फ़-लूप लाइन ऑटो हट जाएगी), या इसे चुनकर Delete दबाएँ / सही लंबाई (m) लिखें।`
          : `Run 🔧 Auto-Repair to automatically clean up zero-length/self-loop lines, or select and Delete / enter a valid length (m).`
      };
    }

    if (kind === 'broken_link') {
      return {
        severity: p.severity || 'error',
        badge: 'broken_link',
        title: isHi ? `टूटा हुआ ${linkWordHi} सिरा (${lbl})` : `Broken ${linkWordEn} Endpoint (${lbl})`,
        problemText: isHi
          ? `${linkWordHi} ${lbl} का एक या दोनों ${nodeWordHi} नेटवर्क में मौजूद नहीं हैं।`
          : `${linkWordEn} ${lbl} references one or more missing ${nodeWordEn.toLowerCase()} endpoints.`,
        fixText: isHi
          ? `🔧 Auto-Repair चलाएँ — यह टूटे हुए लिंक को सुरक्षित रूप से हटाकर नेटवर्क साफ़ कर देगा।`
          : `Run 🔧 Auto-Repair to safely remove broken link references.`
      };
    }

    if (kind === 'high_surge' || kind === 'vacuum_risk') {
      const sH = Number.isFinite(Number(p.surgeHeadM)) ? `+${Number(p.surgeHeadM).toFixed(1)} m` : '';
      const pkH = Number.isFinite(Number(p.maxTotalHeadM)) ? `${Number(p.maxTotalHeadM).toFixed(1)} m` : '';
      const mnH = Number.isFinite(Number(p.minTransientHeadM)) ? `${Number(p.minTransientHeadM).toFixed(1)} m` : '';
      const mop = Number.isFinite(Number(p.allowableMopM)) ? `${Number(p.allowableMopM).toFixed(1)} m` : '';
      const cls = p.pipeClass || '';
      const isVac = kind === 'vacuum_risk';
      return {
        severity: p.overMop || isVac ? 'error' : 'warn',
        badge: isVac ? 'vacuum_risk' : 'water_hammer',
        title: isHi
          ? (isVac ? `वैक्यूम / नेगेटिव सर्ज जोखिम (${lbl}: ${mnH})` : `वाटर हैमर / सर्ज प्रेशर (${lbl}: ${pkH})`)
          : (isVac ? `Vacuum / Downsurge Risk (${lbl}: ${mnH})` : `Water Hammer / Surge (${lbl}: ${pkH})`),
        problemText: isHi
          ? (isVac
              ? `पाइप ${lbl} (${cls}) में अचानक पंप बंद होने / तेज़ वाल्व क्लोज़र से नेगेटिव सर्ज ${mnH} तक गिर सकता है (< -5 m), जिससे वैक्यूम व कॉलम सेपरेशन का खतरा है (सर्ज ${sH})।`
              : `पाइप ${lbl} (${cls}) पर संचालन दाब + वाटर हैमर (${sH}) मिलाकर अधिकतम सर्ज हेड ${pkH} पहुँच रहा है (क्लास सीमा MOP: ${mop})।`)
          : (isVac
              ? `Pipe ${lbl} (${cls}) experiences a negative downsurge to ${mnH} (< -5 m) on pump trip / rapid closure, risking vacuum & column separation (hammer ${sH}).`
              : `Pipe ${lbl} (${cls}) reaches ${pkH} peak transient head (operating + ${sH} water hammer vs class MOP ${mop}).`),
        fixText: isHi
          ? (isVac
              ? `इस पाइप का व्यास बढ़ाकर वेग कम करें, उच्च बिंदु पर Double-Acting Air-Vacuum Valve लगाएँ, और पंप पर Air Vessel / Slow-Closing NRV उपयोग करें।`
              : `पाइप का व्यास बढ़ाकर वेग (v) घटाएँ, उच्च प्रेशर क्लास (${cls.includes('HDPE') ? 'HDPE PN10/PN12.5' : 'DI K-9'}) चुनें, या वाल्व क्लोज़र समय बढ़ाएँ / Surge Anticipation Valve (SAV) लगाएँ।`)
          : (isVac
              ? `Upsize the pipe to reduce flow velocity, install Double-Acting Air-Vacuum Valves at high points, and use an Air Vessel / Slow-Closing NRV at pumps.`
              : `Upsize the pipe to cut velocity (ΔH = a·v/g), upgrade pressure class (${cls.includes('HDPE') ? 'HDPE PN10/PN12.5' : 'DI K-9'}), slow valve closure time, or add a Surge Anticipation Valve (SAV).`)
      };
    }

    const atHi = p.at ? ` ${p.at} बजे` : '', atEn = p.at ? ` at ${p.at}` : ''; // the hour of the day in which it is so
    if (kind === 'high_velocity' || kind === 'low_velocity') {
      const high = kind === 'high_velocity', v = `${Number(p.velocity).toFixed(2)} m/s`, lim = `${Number(p.limitMs)} m/s`;
      return {
        severity: 'warn',
        badge: kind,
        title: isHi ? `${high ? 'तेज़' : 'धीमा'} बहाव (${lbl}: ${v})` : `${high ? 'High' : 'Low'} Velocity (${lbl}: ${v})`,
        problemText: high
          ? (isHi ? `पाइप ${lbl} में बहाव${atHi} ${v} तक जाता है, जो अधिकतम सीमा (${lim}) से तेज़ है।` : `The velocity in pipe ${lbl} goes up to ${v}${atEn}, above the highest allowed (${lim}).`)
          : (isHi ? `पाइप ${lbl} में बहाव ज़्यादा से ज़्यादा ${v} है${p.at ? ` (${p.at} बजे)` : ''}, जो ${lim} से कम है।` : `The velocity in pipe ${lbl} reaches only ${v}${p.at ? ` (at ${p.at})` : ''}, below ${lim}.`),
        fixText: high ? (isHi ? 'इस पाइप का व्यास बढ़ाएँ।' : 'Enlarge this pipe.')
          : (isHi ? 'दबाव ठीक रहे तो व्यास घटाएँ; नहीं तो पाइप के सिरे पर scour valve रखें।' : 'Reduce the size if the pressure allows it; otherwise provide a scour valve at the end of the pipe.')
      };
    }

    if (kind === 'high_pressure') {
      const pVal = `${Number(p.pressure).toFixed(2)} m`, maxP = `${Number(p.maxPressureM)} m`;
      return {
        severity: p.severity || 'warn',
        badge: 'high_pressure',
        title: isHi ? `ज़्यादा प्रेशर (${lbl}: ${pVal})` : `High Pressure (${lbl}: ${pVal})`,
        problemText: isHi ? `जंक्शन ${lbl} पर प्रेशर${atHi} ${pVal} तक जाता है, जो अधिकतम सीमा (${maxP}) से ज़्यादा है।` : `The pressure at ${lbl} goes up to ${pVal}${atEn}, above the highest allowed (${maxP}).`,
        fixText: isHi ? 'OHT की स्टेजिंग ऊँचाई घटाएँ (न्यूनतम प्रेशर जाँचते हुए), या इस हिस्से में PRV लगाएँ।' : 'Lower the OHT staging (keeping the least pressure in view), or put a PRV on this part.'
      };
    }

    if (kind === 'low_pressure') {
      const pVal = Number.isFinite(Number(p.pressure)) ? `${Number(p.pressure).toFixed(2)} m` : '';
      const minP = Number.isFinite(Number(p.minPressureM)) ? `${Number(p.minPressureM)} m` : '17 m';
      return {
        severity: 'error',
        badge: 'low_pressure',
        title: isHi ? `कम प्रेशर (${lbl}: ${pVal})` : `Low Pressure (${lbl}: ${pVal})`,
        problemText: isHi
          ? `जंक्शन ${lbl} पर रेज़िडुअल प्रेशर${atHi} ${pVal} है, जो न्यूनतम लक्ष्य (${minP}) से कम है${Number.isFinite(Number(p.gl)) ? ` (GL ${Number(p.gl).toFixed(2)} m)` : ''}।`
          : `Residual pressure at ${lbl} is ${pVal}${atEn}, below the minimum target (${minP})${Number.isFinite(Number(p.gl)) ? ` (GL ${Number(p.gl).toFixed(2)} m)` : ''}.`,
        fixText: isHi
          ? `टैब ⑤ में CPHEEO डिज़ाइन चलाएँ, इस हिस्से के फ़ीडर पाइप का व्यास बढ़ाएँ, या OHT की स्टेजिंग ऊँचाई / ज़ोन विभाजन जाँचें।`
          : `Run CPHEEO Auto-Design in Tab ⑤, upsize the upstream feeder pipe, or increase OHT staging / check zone split.`
      };
    }

    return {
      severity: p.severity || 'warn',
      badge: kind,
      title: lbl ? `${kind} (${lbl})` : kind,
      problemText: p.msg || (isHi ? 'इस स्थान पर नेटवर्क समस्या मिली है।' : 'A network issue was detected at this location.'),
      fixText: isHi
        ? '🔧 Auto-Repair चलाएँ या नजदीकी जंक्शन व पाइप कनेक्शन की जाँच करें।'
        : 'Run 🔧 Auto-Repair or inspect nearby junction and pipe connections.'
    };
  }

  /**
   * Fast ranked search across Junctions/Manholes/Sources AND Pipes/Conduits for Canvas Search (Ctrl+F).
   * Supports exact label, prefix, numeric suffix ("13" -> J-13 before J-130), ID, zone, material & diameter.
   */
  function searchNetworkFeatures(network, query, opts) {
    const qRaw = String(query || '').trim();
    if (!network || !qRaw) return [];
    const q = qRaw.toLowerCase();
    const o = opts || {};
    const limit = Math.max(1, Math.min(40, o.limit || 14));
    const results = o.results || null;
    const isNumQ = /^\d+$/.test(q);
    const hits = [];

    const scoreText = (labelLow, idLow, extraLow) => {
      if (labelLow === q || idLow === q) return 100;
      if (labelLow.startsWith(q)) return 84 - Math.min(12, labelLow.length - q.length);
      if (isNumQ) {
        const m = labelLow.match(/(\d+)(?:[a-z]?)$/);
        if (m && m[1] === q) return 78;
      }
      if (idLow.startsWith(q)) return 72;
      const idx = labelLow.indexOf(q);
      if (idx >= 0) return 60 - Math.min(15, idx);
      if (idLow.indexOf(q) >= 0) return 46;
      if (extraLow && extraLow.indexOf(q) >= 0) return 28;
      return 0;
    };

    const nodes = network.nodes || [];
    const nodeMap = new Map();
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      nodeMap.set(n.id, n);
      const lbl = String(n.label || n.id || '');
      const lblLow = lbl.toLowerCase();
      const idLow = String(n.id || '').toLowerCase();
      const extraLow = `${n.type || ''} ${n.zone || ''}`.toLowerCase();
      const sc = scoreText(lblLow, idLow, extraLow);
      if (sc > 0) {
        const nr = results && results.nodeResults ? results.nodeResults[n.id] : null;
        hits.push({
          kind: 'node',
          id: n.id,
          label: lbl,
          subType: n.type || 'junction',
          zone: n.zone || '',
          gl: Number.isFinite(Number(n.elevation)) ? Number(n.elevation) : null,
          pressure: (nr && Number.isFinite(nr.pressure)) ? nr.pressure : null,
          x: n.x,
          y: n.y,
          score: sc + (n.type !== 'junction' ? 2 : 0)
        });
      }
    }

    const links = network.links || [];
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      const lbl = String(l.label || l.id || '');
      const lblLow = lbl.toLowerCase();
      const idLow = String(l.id || '').toLowerCase();
      const diaStr = l.diameter != null ? `${l.diameter}mm ${l.diameter}` : '';
      const extraLow = `${l.material || ''} ${diaStr} ${l.zone || ''} ${l.type || ''}`.toLowerCase();
      const sc = scoreText(lblLow, idLow, extraLow);
      if (sc > 0) {
        const lr = results && results.linkResults ? results.linkResults[l.id] : null;
        const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
        hits.push({
          kind: 'link',
          id: l.id,
          label: lbl,
          subType: l.type || 'pipe',
          diameter: l.diameter,
          length: l.length,
          material: l.material || '',
          zone: l.zone || '',
          fromLabel: a ? (a.label || a.id) : l.from,
          toLabel: b ? (b.label || b.id) : l.to,
          velocity: (lr && Number.isFinite(lr.velocity)) ? lr.velocity : null,
          score: sc
        });
      }
    }

    hits.sort((a, b) => (b.score - a.score) || a.label.localeCompare(b.label, undefined, { numeric: true }));
    return hits.slice(0, limit);
  }

  return {
    crossesBarrier,
    buildLayoutFromRoads,
    autoJoinPipes,
    inspectProblems,
    describeProblemAdvice,
    searchNetworkFeatures,
    autoRepair,
    autoRenumberFromSources,
    mergeNodes,
    splitPipe,
    insertInPipe,
    groundAt,
    shiftNetwork,
    importSpotLevelsCSV,
    prunePassThroughJunctions
  };
});
