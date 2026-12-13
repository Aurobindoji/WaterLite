/**
 * WaterLite v3.0 — DXF Finalize Pipeline (GL Interpolation, WaterLite Network Conversion & CSV Export)
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.DxfFinalize = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * Apply (or re-apply instantaneously) the user's Finalize improvement selections:
   *  - Pipe-Path Linear/Harmonic GL Interpolation along connected pipes (weighted by 1/L)
   *  - IDW Spot-Level GL Interpolation
   *  - IL / IL+Depth GL Fallback
   *  - Smart Median Default GL or Keep Missing
   *  - Default Pipe Diameter Fill
   * Computes crisp Found / Missing / Applied-Fixes Audit summary.
   */
  function applyFinalizeOptions(extracted, choices = {}) {
    const cfg = Object.assign({}, extracted.recommended, choices);
    extracted.finalizeChoices = cfg;
    const nodes = extracted.nodes;
    const links = extracted.links;
    const adj = extracted._adj;
    const meta = extracted._rawMeta;

    // 1. Seed directly observed CAD elevations (text / attrib / 3d-z)
    const isSeeded = new Set();
    nodes.forEach((nd) => {
      nd.type = nd._rawType;
      nd.il = nd._rawIl;
      nd.depth = nd._rawDepth;

      if (nd._rawGl !== null) {
        nd.gl = nd._rawGl;
        nd.glSource = nd._rawGlSrc || 'text';
        isSeeded.add(nd.id);
      } else if (nd._rawZ !== null) {
        nd.gl = nd._rawZ;
        nd.glSource = '3d-z';
        isSeeded.add(nd.id);
      } else {
        nd.gl = null;
        nd.glSource = 'missing';
      }
    });

    // 2. If IDW is enabled and a spot level is very close (< 15m), seed it before or after Pipe-Path?
    // Strategy: Pipe-Path Linear Interpolation first for nodes inside components with >=2 known GLs (exact street grade!),
    // then IDW for nodes near spot levels, then a second Pipe-Path pass to bridge any remaining connected gaps!
    function runPipePathInterpolation(requireTwoSeedsInComp) {
      const compSeedCounts = new Map();
      nodes.forEach((n) => {
        if (n.gl !== null) compSeedCounts.set(n.component, (compSeedCounts.get(n.component) || 0) + 1);
      });

      const unknowns = nodes.filter((n) => {
        if (n.gl !== null) return false;
        const seeds = compSeedCounts.get(n.component) || 0;
        return requireTwoSeedsInComp ? seeds >= 2 : seeds >= 1;
      });
      if (unknowns.length === 0) return;

      // Initialize unknowns to component average known GL for fast convergence
      const compSum = new Map(), compCnt = new Map();
      nodes.forEach((n) => {
        if (n.gl !== null) {
          compSum.set(n.component, (compSum.get(n.component) || 0) + n.gl);
          compCnt.set(n.component, (compCnt.get(n.component) || 0) + 1);
        }
      });

      const workGl = new Map();
      nodes.forEach((n) => {
        if (n.gl !== null) workGl.set(n.id, n.gl);
      });
      unknowns.forEach((n) => {
        workGl.set(n.id, compSum.get(n.component) / compCnt.get(n.component));
      });

      // Gauss-Seidel distance-weighted harmonic relaxation: z_u = sum(z_v / L_k) / sum(1 / L_k)
      // On any pipe chain A --L1-- B --L2-- C, this converges to EXACT linear interpolation by pipe distance!
      const maxSweeps = unknowns.length > 3000 ? 35 : 80;
      for (let sweep = 0; sweep < maxSweeps; sweep++) {
        let maxDiff = 0;
        for (let i = 0; i < unknowns.length; i++) {
          const u = unknowns[i];
          const edges = adj.get(u.id) || [];
          let wSum = 0, vSum = 0;
          for (let e = 0; e < edges.length; e++) {
            const nbGl = workGl.get(edges[e].to);
            if (nbGl === undefined) continue;
            const len = Math.max(edges[e].link.length || edges[e].link.geomLength || 1, 0.1);
            const w = 1.0 / len;
            wSum += w;
            vSum += w * nbGl;
          }
          if (wSum > 0) {
            const nextVal = vSum / wSum;
            const diff = Math.abs(nextVal - workGl.get(u.id));
            if (diff > maxDiff) maxDiff = diff;
            workGl.set(u.id, nextVal);
          }
        }
        if (maxDiff < 1e-4) break;
      }

      unknowns.forEach((u) => {
        // If IDW is also ON and this unknown node is a dead-end with a close spot level (< 15m), prefer IDW over constant extrapolation
        if (cfg.useIdw && u.degree === 1 && u._rawIdw !== null && u._rawIdwDist <= 15) return;
        u.gl = Number(workGl.get(u.id).toFixed(3));
        u.glSource = 'pipe-interp';
      });
    }

    // 2. Real per-node CAD IL / IL+Depth levels FIRST (must precede pipe interpolation so 1-2 stray GL texts never wipe out thousands of measured IL nodes, and missing T-junctions interpolate cleanly from measured IL neighbors!)
    if (cfg.useIlFallback) {
      nodes.forEach((nd) => {
        if (nd.gl !== null) return;
        if (nd._rawIl !== null && nd._rawDepth !== null) {
          nd.gl = Number((nd._rawIl + nd._rawDepth).toFixed(3));
          nd.glSource = 'il+depth';
        } else if (nd._rawIl !== null) {
          nd.gl = Number(nd._rawIl.toFixed(3));
          nd.glSource = 'il-only';
        }
      });
    }

    // 3. Pipe-path harmonic interpolation for remaining unknown nodes (>=2 seeds per component)
    if (cfg.usePipeInterp) {
      runPipePathInterpolation(true);
    }

    // 4. IDW Spot-Level Interpolation
    if (cfg.useIdw) {
      nodes.forEach((nd) => {
        if (nd.gl === null && nd._rawIdw !== null) {
          nd.gl = nd._rawIdw;
          nd.glSource = 'idw';
        }
      });
    }

    // 5. Second Pipe-Path pass (bridges any remaining connected nodes where >=1 neighbor now has GL)
    if (cfg.usePipeInterp) {
      runPipePathInterpolation(false);
    }

    // 6. Default GL Fill (or keep explicitly missing)
    const defGl = Number(cfg.defaultGlValue ?? meta.smartDefaultGl ?? 100);
    nodes.forEach((nd) => {
      if (nd.gl === null && cfg.fillDefaultGl) {
        nd.gl = defGl;
        nd.glSource = 'default';
      }
      if (nd.depth === null && nd.gl !== null && nd.il !== null) {
        nd.depth = Number((nd.gl - nd.il).toFixed(3));
      }
    });

    // 7. Pipe Diameter & Material Fill
    const defDia = Number(cfg.defaultDiaValue ?? meta.defaultDia ?? 150);
    const matMode = cfg.defaultMaterialMode || 'auto';
    links.forEach((l) => {
      if (l._rawDia !== null) {
        l.diameter = l._rawDia;
        l.diaSource = 'text';
      } else {
        l.diameter = cfg.fillDefaultDia ? defDia : defDia;
        l.diaSource = 'default';
      }
      if (l._rawMaterial) {
        l.material = l._rawMaterial;
      } else if (matMode === 'auto') {
        l.material = Number(l.diameter) <= 200 ? 'HDPE' : 'DI';
      } else {
        l.material = matMode;
      }
    });

    // 8. Custom Junction & Pipe Naming (Keep CAD or apply JN-, J-, MH-, M-, P-, CO- / Custom prefix)
    const startNum = Math.max(1, parseInt(cfg.renameStartNum, 10) || 1);
    const nMode = cfg.nodePrefixMode || 'keep';
    const nPrefix = nMode === 'custom' ? (cfg.nodeCustomPrefix || 'JN-') : nMode;
    let jSeq = startNum;
    nodes.forEach((nd) => {
      if (nMode === 'keep' || nd.type !== 'junction') {
        if (nd._rawLabel !== undefined) nd.label = nd._rawLabel;
      } else {
        nd.label = `${nPrefix}${jSeq++}`;
      }
    });

    const pMode = cfg.pipePrefixMode || 'keep';
    const pPrefix = pMode === 'custom' ? (cfg.pipeCustomPrefix || 'P-') : pMode;
    let pSeq = startNum;
    links.forEach((l) => {
      if (pMode === 'keep') {
        if (l._rawLabel !== undefined) l.label = l._rawLabel;
      } else {
        l.label = `${pPrefix}${pSeq++}`;
      }
    });

    // Tallies after finalize choices
    let glFromText = 0, glFromZ = 0, glFromPipeInterp = 0, glFromIdw = 0, glFromIl = 0, glFromDefault = 0, glMissing = 0;
    nodes.forEach((n) => {
      if (n.glSource === 'text' || n.glSource === 'attrib') glFromText++;
      else if (n.glSource === '3d-z') glFromZ++;
      else if (n.glSource === 'pipe-interp') glFromPipeInterp++;
      else if (n.glSource === 'idw') glFromIdw++;
      else if (n.glSource === 'il+depth' || n.glSource === 'il-only') glFromIl++;
      else if (n.glSource === 'default') glFromDefault++;
      else glMissing++;
    });

    const missingDirectGl = nodes.length - (meta.directGlCount + meta.directZCount);
    const missingDiaCount = links.length - meta.diaMatched;

    extracted.stats = {
      nodeCount: nodes.length,
      linkCount: links.length,
      totalLengthM: meta.totalLengthM,
      componentCount: extracted.components.length,
      sourcesCount: meta.rawSourcesCount,
      deadEnds: meta.deadEnds,
      weldedCount: meta.weldedCount,
      tJunctionSplits: meta.tJunctionSplits,
      xCrossingSplits: meta.xCrossingSplits,
      duplicatesRemoved: meta.duplicatesRemoved,
      danglesRemoved: meta.danglesRemoved,
      outliersRemoved: meta.outliersRemoved,
      splinesParsed: meta.splinesParsed || 0,
      blocksExploded: meta.blocksExploded || 0,
      boxesFiltered: meta.boxesFiltered || 0,
      gapsBridged: meta.gapsBridged || 0,
      islandsBridged: meta.islandsBridged || 0,
      fragmentsMerged: meta.fragmentsMerged || 0,
      layerDiaMatched: meta.layerDiaMatched || 0,
      glOutliersRejected: meta.glOutliersRejected || 0,
      candSpotRecovered: meta.candSpotRecovered || 0,
      glFromText: glFromText + glFromIl,
      glFromDirectText: glFromText,
      glFromZ,
      glFromPipeInterp,
      glFromIdw,
      glFromIl,
      glFromDefault,
      glMissing,
      ilCount: meta.ilRawCount,
      isIlOnly: glFromIl > 0 && (glFromText + glFromZ + glFromIdw) < nodes.length * 0.15,
      diaMatched: meta.diaMatched,
      materialMatched: meta.materialMatched,
      slopeMatched: meta.slopeMatched,
      lenTextMatched: meta.lenTextMatched,
      labelAutoCount: meta.labelAutoCount
    };

    // Compute Network Health Score (0-100): connectivity (40) + GL coverage (30) + Dia coverage (20) + Source (10)
    const mainCompFrac = extracted.components.length > 0
      ? extracted.components[0].linkCount / Math.max(links.length, 1)
      : 0;
    const resolvedGlFrac = (nodes.length - (glFromDefault + glMissing)) / Math.max(nodes.length, 1);
    const diaFrac = meta.diaMatched / Math.max(links.length, 1);
    const hasSrcScore = (meta.rawSourcesCount > 0 || cfg.autoAssignSource) ? 10 : 0;
    const healthScore = Math.round(mainCompFrac * 40 + resolvedGlFrac * 30 + diaFrac * 20 + hasSrcScore);
    extracted.stats.healthScore = Math.max(0, Math.min(100, healthScore));

    // Build structured 3-part Audit Report: Found / Missing / Recommended Fixes
    extracted.audit = {
      healthScore: extracted.stats.healthScore,
      isIlOnly: extracted.stats.isIlOnly,
      glOutliersRejected: meta.glOutliersRejected || 0,
      candSpotRecovered: meta.candSpotRecovered || 0,
      symbolsFiltered: meta.symbolsFiltered || 0,
      detectedScale: meta.detectedScale || null,
      nearGapSummary: meta.nearGapSummary || { count: 0, minM: 0, maxM: 0, suggestedBridgeM: 0 },
      found: {
        nodes: nodes.length,
        links: links.length,
        lengthKm: Number((meta.totalLengthM / 1000).toFixed(2)),
        directGl: meta.directGlCount,
        zElev: meta.directZCount,
        spotLevels: meta.spotPointsCount,
        candSpotRecovered: meta.candSpotRecovered || 0,
        glOutliersRejected: meta.glOutliersRejected || 0,
        il: meta.ilRawCount,
        dia: meta.diaMatched,
        layerDia: meta.layerDiaMatched || 0,
        material: meta.materialMatched,
        lenText: meta.lenTextMatched,
        slope: meta.slopeMatched,
        sources: meta.rawSourcesCount,
        tSplits: meta.tJunctionSplits,
        xSplits: meta.xCrossingSplits || 0,
        welds: meta.weldedCount,
        splines: meta.splinesParsed || 0,
        blocksExploded: meta.blocksExploded || 0,
        boxesFiltered: meta.boxesFiltered || 0,
        gapsBridged: meta.gapsBridged || 0,
        islandsBridged: meta.islandsBridged || 0,
        fragmentsMerged: meta.fragmentsMerged || 0
      },
      missing: {
        directGl: missingDirectGl,
        stillUnresolvedGl: glFromDefault + glMissing,
        dia: missingDiaCount,
        sourcesMissing: meta.rawSourcesCount === 0,
        disconnectedComps: Math.max(0, extracted.components.length - 1),
        deadEnds: meta.deadEnds,
        demandsMissing: true
      }
    };

    const qaWarnings = [];
    if (extracted.stats.isIlOnly) {
      qaWarnings.push(`IL-only sewer drawing detected (${glFromIl} IL nodes, ${glFromText} GL nodes) — for Water Supply mode, import road Spot-Level CSV in Tab ②.`);
    }
    if ((meta.glOutliersRejected || 0) > 0) {
      qaWarnings.push(`Sanitized ${meta.glOutliersRejected} bogus near-zero 3D-Z / extreme elevation outlier(s).`);
    }
    if (extracted.components.length > 1) {
      qaWarnings.push(`${extracted.components.length} disconnected sub-networks (largest: #1 with ${extracted.components[0].nodeCount} nodes, ${extracted.components[0].linkCount} pipes).`);
    }
    if (meta.rawSourcesCount === 0) {
      qaWarnings.push(cfg.autoAssignSource
        ? 'No Reservoir/OHT in DXF — highest-elevation node will be auto-assigned as Reservoir on load.'
        : 'No Reservoir/OHT in DXF — add a Reservoir/Tank before running hydraulic Compute.');
    }
    if (glFromDefault + glMissing > 0) {
      qaWarnings.push(`${glFromDefault + glMissing} node(s) still had no GL after interpolation (${cfg.fillDefaultGl ? `default ${defGl} m applied` : 'left missing'}) — highlighted on canvas for review.`);
    }
    if (missingDiaCount > 0) {
      qaWarnings.push(`${missingDiaCount} pipe(s) had no Diameter text — default Ø${defDia} mm applied.`);
    }
    extracted.qaWarnings = qaWarnings;
    return extracted;
  }

  function applyAttribToNode(nd, tag, val) {
    if (/^(mh|node|jn|id|name|label)/i.test(tag)) {
      if (!nd.label) nd.label = val;
    } else if (/^(gl|el|elev|rl|ground)/i.test(tag)) {
      const f = parseFloat(val);
      if (!Number.isNaN(f)) { nd.gl = f; nd.glSource = 'attrib'; }
    } else if (/^(il|inv|invert)/i.test(tag)) {
      const f = parseFloat(val);
      if (!Number.isNaN(f)) nd.il = f;
    } else if (/^(dep|depth)/i.test(tag)) {
      const f = parseFloat(val);
      if (!Number.isNaN(f)) nd.depth = f;
    }
  }

  /**
   * Convert extracted DXF network (all or selected component) into WaterLite native network format
   */
  function toWaterLiteNetwork(extracted, opts = {}) {
    const compFilter = opts.componentIndex || 0; // 0 = all
    const maxNodes = opts.maxNodes || 50000;
    const autoAssignSource = opts.autoAssignSource !== false;

    let selNodes = compFilter > 0
      ? extracted.nodes.filter((n) => n.component === compFilter)
      : extracted.nodes.slice();
    let selLinks = compFilter > 0
      ? extracted.links.filter((l) => l.component === compFilter)
      : extracted.links.slice();

    let truncated = false;
    if (selNodes.length > maxNodes) {
      // Keep BFS neighborhood of maxNodes starting from first node of largest component
      truncated = true;
      const keepIds = new Set(selNodes.slice(0, maxNodes).map((n) => n.id));
      selNodes = selNodes.filter((n) => keepIds.has(n.id));
      selLinks = selLinks.filter((l) => keepIds.has(l.from) && keepIds.has(l.to));
    }

    // Normalize world coordinates into clean canvas coordinates (Y flipped so North is UP!)
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    selNodes.forEach((n) => {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    });
    const span = Math.max(maxX - minX, maxY - minY, 10);
    // Scale so network spans ~1400 world canvas pixels cleanly
    const targetSpan = Math.min(Math.max(selNodes.length * 14, 900), 3200);
    const scale = targetSpan / span;
    const mapX = (wx) => 120 + (wx - minX) * scale;
    const mapY = (wy) => 120 + (maxY - wy) * scale; // Flip Y so North is UP!

    const hasSource = selNodes.some((n) => n.type === 'reservoir' || n.type === 'tank');
    let highestNodeId = null;
    if (!hasSource && autoAssignSource && selNodes.length > 0) {
      // Pick highest-elevation node INSIDE the largest connected component (#1), preferring street junctions (degree >= 2)
      const mainPool = compFilter > 0 ? selNodes : selNodes.filter((n) => n.component === 1);
      const pool = mainPool.length > 0 ? mainPool : selNodes;
      const junctionPool = pool.filter((n) => (n.degree || 0) >= 2);
      const candPool = junctionPool.length > 0 ? junctionPool : pool;
      let maxGl = -Infinity;
      candPool.forEach((n) => {
        if ((n.gl ?? -Infinity) > maxGl) { maxGl = n.gl ?? -Infinity; highestNodeId = n.id; }
      });
      if (!highestNodeId) highestNodeId = pool[0].id;
    }

    const wlNodes = selNodes.map((n) => {
      let type = n.type;
      const isAutoSrc = n.id === highestNodeId;
      if (isAutoSrc) type = 'reservoir';
      const fallbackElev = Number(extracted.finalizeChoices?.defaultGlValue ?? 100);
      const effGl = n.gl !== null ? n.gl : fallbackElev;
      const base = {
        id: n.id,
        type,
        label: n.label,
        x: Number(mapX(n.x).toFixed(2)),
        y: Number(mapY(n.y).toFixed(2)),
        worldX: Number(n.x.toFixed(3)),
        worldY: Number(n.y.toFixed(3)),
        elevation: Number(effGl.toFixed(2)),
        il: n.il,
        depth: n.depth,
        glSource: n.glSource
      };
      if (type === 'reservoir') {
        base.groundGl = Number(effGl.toFixed(2));
        base.head = Number((effGl + 22).toFixed(2));
        if (isAutoSrc) base.isAutoSource = true;
      } else if (type === 'tank') {
        // Overhead tank staging height (+15m above GL)
        base.groundGl = Number(effGl.toFixed(2));
        base.stagingM = 15;
        base.elevation = Number((effGl + 15).toFixed(2));
        base.initialLevel = 6;
        base.minLevel = 1;
        base.maxLevel = 10;
        base.diameter = 14;
      } else {
        base.demand = Number(n.demand || 0.25);
      }
      return base;
    });

    const wlLinks = selLinks.map((l) => {
      const verts = l.pts.length > 2
        ? l.pts.map((p) => ({ x: Number(mapX(p.x).toFixed(2)), y: Number(mapY(p.y).toFixed(2)) }))
        : null;
      return {
        id: l.id,
        type: 'pipe',
        label: l.label,
        from: l.from,
        to: l.to,
        length: Number(Math.max(l.length, 0.5).toFixed(2)),
        geomLength: Number(l.geomLength.toFixed(2)),
        textLength: l.textLength,
        diameter: l.diameter,
        material: l.material || '',
        roughness: l.roughness || 130,
        roughnessDW: 0.1,
        slope: l.slope || '',
        layer: l.layer,
        status: 'open',
        vertices: verts
      };
    });

    const isUtm = minX > 100000 && maxX < 900000 && minY > 500000 && maxY < 9500000;
    const geoMeta = isUtm
      ? {
          enabled: true,
          mode: 'utm',
          zone: 44,
          hemi: 'N',
          canvasOriginX: 120,
          canvasOriginY: 120,
          worldOriginX: minX,
          worldOriginY: maxY,
          metersPerCanvasPx: 1 / scale,
          shiftEasting: 0,
          shiftNorthing: 0,
          rotationDeg: 0
        }
      : null;

    return {
      truncated,
      coordTransform: { minX, maxX, minY, maxY, scale, offsetX: 120, offsetY: 120 },
      network: {
        name: opts.name || 'Imported DXF Network',
        geo: geoMeta,
        settings: {
          formula: 'HW',
          gridMeters: Math.max(5, Math.round(40 / scale)),
          minPressure: 12,
          maxVelocity: 2.5
        },
        nodes: wlNodes,
        links: wlLinks
      }
    };
  }

  /**
   * Export Structured Point/Node Table as CSV
   */
  function exportNodesCSV(extracted, componentIndex = 0) {
    const rows = componentIndex > 0
      ? extracted.nodes.filter((n) => n.component === componentIndex)
      : extracted.nodes;
    const out = ['Node_ID,Label,Type,X,Y,GL_m,IL_m,Depth_m,Degree,Component,GL_Source'];
    for (let i = 0; i < rows.length; i++) {
      const n = rows[i];
      out.push([
        n.id,
        `"${(n.label || '').replace(/"/g, '""')}"`,
        n.type,
        n.x.toFixed(3),
        n.y.toFixed(3),
        n.gl !== null ? n.gl.toFixed(3) : '',
        n.il !== null ? n.il.toFixed(3) : '',
        n.depth !== null ? n.depth.toFixed(3) : '',
        n.degree,
        n.component,
        n.glSource
      ].join(','));
    }
    return out.join('\n');
  }

  /**
   * Export Structured Network Connectivity Table as CSV
   */
  function exportNetworkCSV(extracted, componentIndex = 0) {
    const nodeLabelMap = new Map();
    extracted.nodes.forEach((n) => nodeLabelMap.set(n.id, n.label));
    const rows = componentIndex > 0
      ? extracted.links.filter((l) => l.component === componentIndex)
      : extracted.links;
    const out = ['Pipe_ID,Label,From_Node_ID,From_Label,To_Node_ID,To_Label,Length_Design_m,Length_Geom_m,Length_Text_m,Dia_mm,Material,Roughness_C,Slope,Bends,Component,Layer'];
    for (let i = 0; i < rows.length; i++) {
      const l = rows[i];
      out.push([
        l.id,
        `"${(l.label || '').replace(/"/g, '""')}"`,
        l.from,
        `"${(nodeLabelMap.get(l.from) || l.from).replace(/"/g, '""')}"`,
        l.to,
        `"${(nodeLabelMap.get(l.to) || l.to).replace(/"/g, '""')}"`,
        l.length.toFixed(2),
        l.geomLength.toFixed(2),
        l.textLength !== null ? l.textLength.toFixed(2) : '',
        l.diameter,
        l.material || '',
        l.roughness,
        `"${(l.slope || '').replace(/"/g, '""')}"`,
        Math.max(0, l.pts.length - 2),
        l.component,
        `"${(l.layer || '').replace(/"/g, '""')}"`
      ].join(','));
    }
    return out.join('\n');
  }

  return {
    applyFinalizeOptions, applyAttribToNode, toWaterLiteNetwork,
    exportNodesCSV, exportNetworkCSV
  };
});
