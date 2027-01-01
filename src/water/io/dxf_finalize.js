/**
 * WaterLite v3.0 — DXF Finalize Pipeline (GL Interpolation, WaterLite Network Conversion & CSV Export)
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.DxfFinalize = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const Geo = (root.WL && root.WL.Geo) || root.WaterLiteGeo || (typeof require === 'function' ? require('../core/geo.js') : null);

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
    const defDia = Number(cfg.defaultDiaValue ?? meta.defaultDia ?? 110);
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
      l.materialGuessed = !l._rawMaterial && matMode === 'auto';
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
      labelAutoCount: meta.labelAutoCount,
      pipeLabelAutoCount: meta.pipeLabelAutoCount || 0,
      effectiveTextSearchRadius: meta.effectiveTextSearchRadius || 12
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
      if (!nd.label) {
        nd.label = val;
        nd.cadLabel = val;
        nd.labelSource = 'attrib';
      }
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
        cadLabel: n.cadLabel || '',
        labelSource: n.labelSource || 'auto',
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
        // Height and capacity as written beside the tank in the drawing; else 15 m above GL
        base.groundGl = Number(effGl.toFixed(2));
        base.stagingM = Number(n.tankHeightM) > 0 ? Number(n.tankHeightM) : 15;
        base.elevation = Number((effGl + base.stagingM).toFixed(2));
        base.initialLevel = 3.5; // the size is a guess until the capacity is entered
        base.minLevel = 0.8;
        base.maxLevel = 5;
        base.diameter = 20.5;
        if (Number(n.tankCapacityKl) > 0) {
          const Zoning = (root.WL && root.WL.WaterZoning) || (typeof require === 'function' ? require('../engine/water/zoning.js') : null);
          Zoning.setTankCapacity(base, Number(n.tankCapacityKl));
        }
        if (n.tankExisting === true) base.isExisting = true;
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
        cadLabel: l.cadLabel || '',
        labelSource: l.labelSource || 'auto',
        from: l.from,
        to: l.to,
        length: Number(Math.max(l.length, 0.5).toFixed(2)),
        geomLength: Number(l.geomLength.toFixed(2)),
        textLength: l.textLength,
        diameter: l.diameter,
        diaSource: l.diaSource,
        material: l.material || '',
        materialGuessed: l.materialGuessed === true || undefined,
        roughness: l.roughness || 130,
        roughnessDW: 0.1,
        slope: l.slope || '',
        layer: l.layer,
        status: 'open',
        vertices: verts
      };
    });

    const home = Geo.homeZone();
    const geoMeta = Geo.looksLikeUtm(minX, maxX, minY, maxY)
      ? {
          enabled: true,
          mode: 'utm',
          zone: home.zone,
          hemi: home.hemi,
          canvasOriginX: 120,
          canvasOriginY: 120,
          worldOriginX: minX,
          worldOriginY: maxY,
          metersPerCanvasPx: 1 / scale,
          shiftEasting: 0,
          shiftNorthing: 0,
          rotationDeg: 0,
          locked: true // surveyed: drawings and maps are written at these coordinates
        }
      : null;

    return {
      truncated,
      coordTransform: { minX, maxX, minY, maxY, scale, offsetX: 120, offsetY: 120 },
      network: {
        name: opts.name || 'Imported DXF Network',
        geo: geoMeta,
        georef: geoMeta,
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

  // =========================================================================
  // SIMILAR SYMBOL CLUSTER DETECTOR & SAFE BULK-DELETE (NALA/CROSSING GUARD)
  // =========================================================================
  function _buildAdjAll(extracted) {
    const nodeMap = new Map();
    const adj = new Map();
    for (let i = 0; i < extracted.nodes.length; i++) {
      const n = extracted.nodes[i];
      nodeMap.set(n.id, n);
      adj.set(n.id, []);
    }
    for (let i = 0; i < extracted.links.length; i++) {
      const l = extracted.links[i];
      if (adj.has(l.from)) adj.get(l.from).push({ to: l.to, link: l });
      if (adj.has(l.to)) adj.get(l.to).push({ to: l.from, link: l });
    }
    return { nodeMap, adj };
  }

  function _computeClusterSignature(cNodeIds, cLinkIds, nodeMap, linkMap) {
    const pts = [];
    const lens = [];
    let totalLen = 0;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const deg = new Map();
    cNodeIds.forEach((id) => {
      deg.set(id, 0);
      const n = nodeMap.get(id);
      if (n) {
        pts.push(n);
        if (n.x < minX) minX = n.x; if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y; if (n.y > maxY) maxY = n.y;
      }
    });
    cLinkIds.forEach((lid) => {
      const l = linkMap.get(lid);
      if (!l) return;
      const gl = Number(l.geomLength ?? l.length) || 0;
      lens.push(gl);
      totalLen += gl;
      deg.set(l.from, (deg.get(l.from) || 0) + 1);
      deg.set(l.to, (deg.get(l.to) || 0) + 1);
      if (Array.isArray(l.pts)) {
        for (let i = 0; i < l.pts.length; i++) {
          const p = l.pts[i];
          pts.push(p);
          if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
        }
      }
    });
    // Rotation-invariant PCA principal extents (majorSpan, minorSpan)
    let cx = 0, cy = 0;
    for (let i = 0; i < pts.length; i++) { cx += pts[i].x; cy += pts[i].y; }
    if (pts.length > 0) { cx /= pts.length; cy /= pts.length; }
    let cxx = 0, cxy = 0, cyy = 0;
    for (let i = 0; i < pts.length; i++) {
      const dx = pts[i].x - cx, dy = pts[i].y - cy;
      cxx += dx * dx; cxy += dx * dy; cyy += dy * dy;
    }
    const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    const cosT = Math.cos(theta), sinT = Math.sin(theta);
    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const dx = pts[i].x - cx, dy = pts[i].y - cy;
      const u = dx * cosT + dy * sinT;
      const v = -dx * sinT + dy * cosT;
      if (u < uMin) uMin = u; if (u > uMax) uMax = u;
      if (v < vMin) vMin = v; if (v > vMax) vMax = v;
    }
    const spanU = Number.isFinite(uMax - uMin) ? (uMax - uMin) : 0;
    const spanV = Number.isFinite(vMax - vMin) ? (vMax - vMin) : 0;
    const majorSpan = Math.max(spanU, spanV);
    const minorSpan = Math.min(spanU, spanV);
    lens.sort((a, b) => a - b);
    const medEdge = lens.length ? lens[Math.floor(lens.length / 2)] : 0;
    const maxEdge = lens.length ? lens[lens.length - 1] : 0;
    const N = cNodeIds.size;
    const E = cLinkIds.size;
    return {
      nodeCount: N,
      linkCount: E,
      cycles: Math.max(0, E - N + 1),
      majorSpan,
      minorSpan,
      totalLen,
      medEdge,
      maxEdge,
      cx, cy,
      bbox: { minX, maxX, minY, maxY }
    };
  }

  function _classifyClusterSafety(cNodeIds, cLinkIds, sig, adj, nodeMap) {
    const anchors = new Set();
    const extDirs = [];
    cNodeIds.forEach((nid) => {
      const edges = adj.get(nid) || [];
      for (let i = 0; i < edges.length; i++) {
        const { to, link } = edges[i];
        if (!cLinkIds.has(link.id)) {
          anchors.add(nid);
          const na = nodeMap.get(nid), nb = nodeMap.get(to);
          if (na && nb) {
            const dx = nb.x - na.x, dy = nb.y - na.y;
            const d = Math.hypot(dx, dy);
            if (d > 1e-4) extDirs.push({ anchor: nid, dx: dx / d, dy: dy / d, len: Number(link.geomLength ?? link.length) || d });
          }
        }
      }
    });

    const anchorList = Array.from(anchors);
    if (anchorList.length === 0) {
      return { safe: true, protectedCrossing: false, anchors: anchorList, deleteNodeIds: Array.from(cNodeIds), deleteLinkIds: Array.from(cLinkIds) };
    }
    if (anchorList.length === 1) {
      // Hanging symbol attached at 1 junction -> keep anchor node so street pipe stays 100% continuous!
      const keep = anchorList[0];
      const delNodes = Array.from(cNodeIds).filter((id) => id !== keep);
      return { safe: true, protectedCrossing: false, anchors: anchorList, deleteNodeIds: delNodes, deleteLinkIds: Array.from(cLinkIds) };
    }

    // >= 2 external anchors -> Nala / Culvert / Through-Pipe Crossing Safety Guard!
    // Check 1: Does removing cLinkIds disconnect anchors in the remaining network (within 60 hops)?
    let disconnects = false;
    const startA = anchorList[0];
    const targetSet = new Set(anchorList.slice(1));
    const vis = new Set([startA]);
    const q = [{ id: startA, d: 0 }];
    let found = 0;
    for (let qi = 0; qi < q.length; qi++) {
      const cur = q[qi];
      if (cur.d >= 60) continue;
      const edges = adj.get(cur.id) || [];
      for (let i = 0; i < edges.length; i++) {
        const { to, link } = edges[i];
        if (cLinkIds.has(link.id)) continue;
        if (cNodeIds.has(to) && !anchors.has(to)) continue;
        if (vis.has(to)) continue;
        vis.add(to);
        if (targetSet.has(to)) found++;
        q.push({ id: to, d: cur.d + 1 });
      }
    }
    if (found < targetSet.size) disconnects = true;

    // Check 2: Even in a looped street grid, check if real street pipes enter & exit from opposite sides (culvert/bridge crossing)
    let oppositeThroughPipe = false;
    const minPipeLen = Math.max(sig.majorSpan * 0.75, 7.0);
    for (let i = 0; i < extDirs.length && !oppositeThroughPipe; i++) {
      for (let j = i + 1; j < extDirs.length; j++) {
        if (extDirs[i].anchor === extDirs[j].anchor) continue;
        const dot = extDirs[i].dx * extDirs[j].dx + extDirs[i].dy * extDirs[j].dy;
        if (dot < -0.35 && extDirs[i].len >= minPipeLen && extDirs[j].len >= minPipeLen) {
          oppositeThroughPipe = true;
          break;
        }
      }
    }

    if (disconnects || oppositeThroughPipe) {
      return { safe: false, protectedCrossing: true, anchors: anchorList, deleteNodeIds: [], deleteLinkIds: [] };
    }

    // Safe redundant side-contact: keep ALL anchor nodes intact, delete only interior symbol nodes/links
    const delNodes = Array.from(cNodeIds).filter((id) => !anchors.has(id));
    return { safe: true, protectedCrossing: false, anchors: anchorList, deleteNodeIds: delNodes, deleteLinkIds: Array.from(cLinkIds) };
  }

  function _signaturesMatch(tpl, cand, tol = 0.34) {
    if (!tpl || !cand) return false;
    if (cand.nodeCount < 1 || cand.linkCount < 1) return false;
    // If template is a single-node closed ring/circle/pond (N=1, E=1), match ONLY similar closed rings
    if (tpl.nodeCount === 1 && cand.nodeCount > 2) return false;
    const within = (a, b, rel, absFloor = 0) => Math.abs(a - b) <= Math.max(Math.max(a, b) * rel, absFloor);
    // Stricter match for tiny open (non-cyclic) fragments so plain street pieces are never over-matched
    const isTinyOpen = tpl.cycles === 0 && tpl.nodeCount <= 4;
    const tRel = isTinyOpen ? Math.min(tol, 0.22) : tol;
    if (!within(tpl.nodeCount, cand.nodeCount, tRel, isTinyOpen ? 0 : 2)) return false;
    if (!within(tpl.linkCount, cand.linkCount, tRel, isTinyOpen ? 0 : 2)) return false;
    if (!within(tpl.majorSpan, cand.majorSpan, tRel, isTinyOpen ? 0.8 : 1.5)) return false;
    if (!within(tpl.minorSpan, cand.minorSpan, tRel + 0.08, isTinyOpen ? 0.8 : 1.5)) return false;
    if (!within(tpl.totalLen, cand.totalLen, tRel + 0.06, isTinyOpen ? 1.0 : 2.5)) return false;
    if (!within(tpl.medEdge, cand.medEdge, tRel + 0.14, 0.8)) return false;
    // Topology guard: closed symbol (school/temple/mosque/church/pond/ring/handpump loop) must NOT match an open tree street!
    if (tpl.cycles >= 1 && cand.cycles === 0) return false;
    if (tpl.cycles === 0 && cand.cycles >= 2) return false;
    return true;
  }

  function extractLocalSymbolCluster(extracted, seedNodeId, graphCtx) {
    if (!extracted || !seedNodeId) return null;
    const { nodeMap, adj } = graphCtx || _buildAdjAll(extracted);
    const linkMap = new Map(extracted.links.map((l) => [l.id, l]));
    const seed = nodeMap.get(seedNodeId);
    if (!seed) return null;

    // 1. Explore connected component up to 180 nodes to see if this is already a compact isolated symbol
    const compNodes = new Set([seedNodeId]);
    const compLinks = new Set();
    const q = [seedNodeId];
    let hitCap = false;
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      const edges = adj.get(u) || [];
      for (let i = 0; i < edges.length; i++) {
        const { to, link } = edges[i];
        compLinks.add(link.id);
        if (!compNodes.has(to)) {
          if (compNodes.size >= 180) { hitCap = true; break; }
          compNodes.add(to);
          q.push(to);
        }
      }
      if (hitCap) break;
    }

    if (!hitCap) {
      const sig = _computeClusterSignature(compNodes, compLinks, nodeMap, linkMap);
      if (sig.majorSpan <= 115) {
        return { nodeIds: compNodes, linkIds: compLinks, sig, attached: false };
      }
    }

    // 2. Attached symbol on main network (e.g., handpump / school / temple snapped onto a street pipe!)
    // Compute local short-edge scale within 2 hops of seed
    const localLens = [];
    const hopVis = new Set([seedNodeId]);
    const hq = [{ id: seedNodeId, d: 0 }];
    for (let qi = 0; qi < hq.length; qi++) {
      const cur = hq[qi];
      if (cur.d >= 2) continue;
      const edges = adj.get(cur.id) || [];
      for (let i = 0; i < edges.length; i++) {
        const gl = Number(edges[i].link.geomLength ?? edges[i].link.length) || 0;
        localLens.push(gl);
        if (!hopVis.has(edges[i].to)) {
          hopVis.add(edges[i].to);
          hq.push({ id: edges[i].to, d: cur.d + 1 });
        }
      }
    }
    localLens.sort((a, b) => a - b);
    const p55 = localLens.length ? localLens[Math.floor(localLens.length * 0.55)] : 3.0;
    const shortCap = Math.max(1.5, Math.min(18.0, p55 * 2.15));
    const maxRadius = Math.max(12.0, Math.min(60.0, shortCap * 5.0));

    const cNodes = new Set([seedNodeId]);
    const cLinks = new Set();
    const bq = [seedNodeId];
    for (let qi = 0; qi < bq.length && cNodes.size < 140; qi++) {
      const u = bq[qi];
      const edges = adj.get(u) || [];
      // If u (other than seed) has a long external street pipe, treat u as a boundary anchor and do NOT flood past it
      const isStreetAnchor = u !== seedNodeId && edges.some((e) => (Number(e.link.geomLength ?? e.link.length) || 0) > shortCap * 1.15);
      for (let i = 0; i < edges.length; i++) {
        const { to, link } = edges[i];
        const gl = Number(link.geomLength ?? link.length) || 0;
        if (gl > shortCap) continue;
        const nb = nodeMap.get(to);
        if (!nb || Math.hypot(nb.x - seed.x, nb.y - seed.y) > maxRadius) continue;
        if (isStreetAnchor && !cNodes.has(to)) continue;
        cLinks.add(link.id);
        if (!cNodes.has(to)) {
          cNodes.add(to);
          bq.push(to);
        }
      }
    }
    const sig = _computeClusterSignature(cNodes, cLinks, nodeMap, linkMap);
    return { nodeIds: cNodes, linkIds: cLinks, sig, attached: true };
  }

  /**
   * Find ALL visually/geometrically similar symbol clusters (buildings, temples, handpumps, ponds)
   * across extracted DXF/PDF network while strictly protecting Nala/Culvert/Through-Pipe crossings!
   */
  function findSimilarClusters(extracted, seedNodeId, opts = {}) {
    if (!extracted || !seedNodeId) return { ok: false, error: 'Invalid selection' };
    const tol = Number(opts.tolerance) || 0.34;
    const graphCtx = _buildAdjAll(extracted);
    const { nodeMap, adj } = graphCtx;
    const linkMap = new Map(extracted.links.map((l) => [l.id, l]));

    const tpl = extractLocalSymbolCluster(extracted, seedNodeId, graphCtx);
    const isClosedRing = tpl && tpl.nodeIds.size === 1 && tpl.linkIds.size >= 1;
    if (!tpl || (!isClosedRing && tpl.nodeIds.size < 2) || tpl.linkIds.size < 1) {
      return { ok: false, error: 'Clicked node is not part of a recognizable symbol cluster' };
    }
    if (tpl.sig.majorSpan > 120 || tpl.nodeIds.size > 180) {
      return { ok: false, error: 'Selected network is too large to be a symbol icon' };
    }

    const candidates = [];
    const seenClusterKeys = new Set();
    const addCandidate = (cNodeIds, cLinkIds) => {
      if (cNodeIds.size < 1 || cLinkIds.size < 1) return;
      if (cNodeIds.size === 1 && cLinkIds.size < 1) return;
      const key = Array.from(cNodeIds).sort().slice(0, 6).join(',') + '|' + cNodeIds.size + '|' + cLinkIds.size;
      if (seenClusterKeys.has(key)) return;
      seenClusterKeys.add(key);
      const sig = _computeClusterSignature(cNodeIds, cLinkIds, nodeMap, linkMap);
      candidates.push({ nodeIds: cNodeIds, linkIds: cLinkIds, sig });
    };

    // Always include template first
    addCandidate(tpl.nodeIds, tpl.linkIds);

    // Pass 1: Scan all compact connected components (catches isolated red/blue symbols & self-loop rings of any rotation)
    const compVisited = new Set();
    const maxCompN = Math.max(180, Math.ceil(tpl.sig.nodeCount * 2.2));
    for (let i = 0; i < extracted.nodes.length; i++) {
      const startId = extracted.nodes[i].id;
      if (compVisited.has(startId)) continue;
      const cn = new Set([startId]);
      const cl = new Set();
      const q = [startId];
      compVisited.add(startId);
      let tooBig = false;
      for (let qi = 0; qi < q.length; qi++) {
        const u = q[qi];
        const edges = adj.get(u) || [];
        for (let j = 0; j < edges.length; j++) {
          cl.add(edges[j].link.id);
          const to = edges[j].to;
          if (!compVisited.has(to)) {
            compVisited.add(to);
            cn.add(to);
            q.push(to);
            if (cn.size > maxCompN) tooBig = true;
          }
        }
      }
      if (!tooBig && cl.size >= 1 && (cn.size >= 2 || cl.size >= 1)) addCandidate(cn, cl);
    }

    // Pass 2: Scan short-edge attached sub-clusters on main network (skip for tiny open non-cyclic street fragments!)
    const skipAttachedPass = tpl.sig.cycles === 0 && tpl.sig.nodeCount <= 4;
    if (!skipAttachedPass) {
      const shortThresh = Math.max(1.5, Math.min(35.0, Math.max(tpl.sig.maxEdge * 1.35, tpl.sig.medEdge * 2.4)));
      const shortAdj = new Map();
      for (let i = 0; i < extracted.links.length; i++) {
        const l = extracted.links[i];
        const gl = Number(l.geomLength ?? l.length) || 0;
        if (gl > shortThresh) continue;
        if (!shortAdj.has(l.from)) shortAdj.set(l.from, []);
        if (!shortAdj.has(l.to)) shortAdj.set(l.to, []);
        shortAdj.get(l.from).push({ to: l.to, link: l });
        shortAdj.get(l.to).push({ to: l.from, link: l });
      }
      const sVis = new Set();
      const maxShortN = Math.max(120, Math.ceil(tpl.sig.nodeCount * 2.2));
      shortAdj.forEach((_, startId) => {
        if (sVis.has(startId)) return;
        const cn = new Set([startId]);
        const cl = new Set();
        const q = [startId];
        sVis.add(startId);
        let tooBig = false;
        for (let qi = 0; qi < q.length; qi++) {
          const u = q[qi];
          const edges = shortAdj.get(u) || [];
          for (let j = 0; j < edges.length; j++) {
            cl.add(edges[j].link.id);
            const to = edges[j].to;
            if (!sVis.has(to)) {
              sVis.add(to);
              cn.add(to);
              q.push(to);
              if (cn.size > maxShortN) tooBig = true;
            }
          }
        }
        if (!tooBig && cl.size >= 1 && (cn.size >= 2 || cl.size >= 1)) addCandidate(cn, cl);
      });
    }

    // Filter matching candidates and run strict Nala/Culvert Crossing Safety Guard
    const matches = [];
    const protectedMatches = [];
    const deleteNodeIds = new Set();
    const deleteLinkIds = new Set();
    const protectedNodeIds = new Set();
    const protectedLinkIds = new Set();
    const claimedNodes = new Set();

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      const isTpl = i === 0;
      if (!isTpl && !_signaturesMatch(tpl.sig, cand.sig, tol)) continue;
      // Avoid double-counting overlapping pass1/pass2 clusters
      let overlap = 0;
      cand.nodeIds.forEach((id) => { if (claimedNodes.has(id)) overlap++; });
      if (!isTpl && overlap > cand.nodeIds.size * 0.4) continue;

      const safety = _classifyClusterSafety(cand.nodeIds, cand.linkIds, cand.sig, adj, nodeMap);
      cand.nodeIds.forEach((id) => claimedNodes.add(id));

      if (safety.safe) {
        matches.push({ nodeIds: Array.from(cand.nodeIds), linkIds: Array.from(cand.linkIds), sig: cand.sig, anchors: safety.anchors });
        safety.deleteNodeIds.forEach((id) => deleteNodeIds.add(id));
        safety.deleteLinkIds.forEach((id) => deleteLinkIds.add(id));
      } else if (safety.protectedCrossing) {
        protectedMatches.push({ nodeIds: Array.from(cand.nodeIds), linkIds: Array.from(cand.linkIds), sig: cand.sig, anchors: safety.anchors });
        cand.nodeIds.forEach((id) => protectedNodeIds.add(id));
        cand.linkIds.forEach((id) => protectedLinkIds.add(id));
      }
    }

    // Sweep tiny disconnected interior decorative details (e.g., clock hands inside a school, dots/crescent/cross inside temple/mosque/church, pond hatch ticks)
    // strictly contained inside any matched safe icon's bounding box (NEVER touches pipes/sources/crossings!)
    if (matches.length > 0) {
      const safeBoxes = matches
        .filter((m) => m.sig && m.sig.bbox && m.sig.majorSpan <= 55)
        .map((m) => m.sig.bbox);
      if (safeBoxes.length > 0) {
        const innerVis = new Set();
        for (let i = 0; i < extracted.nodes.length; i++) {
          const nd = extracted.nodes[i];
          if (innerVis.has(nd.id) || deleteNodeIds.has(nd.id) || protectedNodeIds.has(nd.id)) continue;
          if (nd.type === 'reservoir' || nd.type === 'tank') continue;
          const hitBox = safeBoxes.find((b) => nd.x >= b.minX - 0.8 && nd.x <= b.maxX + 0.8 && nd.y >= b.minY - 0.8 && nd.y <= b.maxY + 0.8);
          if (!hitBox) continue;
          // Flood tiny isolated component to confirm ENTIRE component sits strictly inside hitBox (0 external links!)
          const subN = new Set([nd.id]);
          const subL = new Set();
          const sq = [nd.id];
          innerVis.add(nd.id);
          let escaped = false;
          for (let qi = 0; qi < sq.length; qi++) {
            const u = sq[qi];
            const un = nodeMap.get(u);
            if (!un || un.type === 'reservoir' || un.type === 'tank' ||
                un.x < hitBox.minX - 1.0 || un.x > hitBox.maxX + 1.0 || un.y < hitBox.minY - 1.0 || un.y > hitBox.maxY + 1.0) {
              escaped = true;
              break;
            }
            const edges = adj.get(u) || [];
            for (let j = 0; j < edges.length; j++) {
              subL.add(edges[j].link.id);
              const to = edges[j].to;
              if (!subN.has(to)) {
                if (subN.size >= 16) { escaped = true; break; }
                subN.add(to);
                innerVis.add(to);
                sq.push(to);
              }
            }
            if (escaped) break;
          }
          if (!escaped) {
            subN.forEach((id) => deleteNodeIds.add(id));
            subL.forEach((id) => deleteLinkIds.add(id));
          }
        }
      }
    }

    return {
      ok: true,
      template: tpl,
      matches,
      protectedMatches,
      deleteNodeIds: Array.from(deleteNodeIds),
      deleteLinkIds: Array.from(deleteLinkIds),
      protectedNodeIds: Array.from(protectedNodeIds),
      protectedLinkIds: Array.from(protectedLinkIds),
      totalDeleteNodes: deleteNodeIds.size,
      totalDeleteLinks: deleteLinkIds.size
    };
  }

  /**
   * Delete matched safe clusters from extracted Studio network and re-compute components & finalize audit.
   */
  function deleteClustersFromExtracted(extracted, matchResult) {
    if (!extracted || !matchResult || !matchResult.ok) return null;
    const delN = new Set(matchResult.deleteNodeIds || []);
    const delL = new Set(matchResult.deleteLinkIds || []);
    if (delN.size === 0 && delL.size === 0) return null;

    // Shallow undo snapshot of nodes/links arrays
    const snapshot = {
      nodes: extracted.nodes.slice(),
      links: extracted.links.slice()
    };

    extracted.links = extracted.links.filter((l) => !delL.has(l.id) && !delN.has(l.from) && !delN.has(l.to));
    extracted.nodes = extracted.nodes.filter((n) => !delN.has(n.id));

    // Rebuild _adj (matching applyFinalizeOptions { to, link } schema) & node degrees
    const newAdj = new Map();
    extracted.nodes.forEach((n) => { newAdj.set(n.id, []); n.degree = 0; });
    extracted.links.forEach((l) => {
      if (newAdj.has(l.from) && newAdj.has(l.to)) {
        newAdj.get(l.from).push({ to: l.to, link: l });
        newAdj.get(l.to).push({ to: l.from, link: l });
      }
    });
    extracted.nodes.forEach((n) => { n.degree = (newAdj.get(n.id) || []).length; });
    extracted._adj = newAdj;

    // Recompute connected components sorted by size descending
    const vis = new Set();
    const comps = [];
    extracted.nodes.forEach((n) => {
      if (vis.has(n.id)) return;
      const arr = [];
      const q = [n.id];
      vis.add(n.id);
      for (let qi = 0; qi < q.length; qi++) {
        const u = q[qi];
        arr.push(u);
        const edges = newAdj.get(u) || [];
        for (let j = 0; j < edges.length; j++) {
          if (!vis.has(edges[j].to)) { vis.add(edges[j].to); q.push(edges[j].to); }
        }
      }
      comps.push(arr);
    });
    comps.sort((a, b) => b.length - a.length);
    const nodeComp = new Map();
    comps.forEach((arr, idx) => arr.forEach((id) => nodeComp.set(id, idx + 1)));
    extracted.nodes.forEach((n) => { n.component = nodeComp.get(n.id) || 1; });
    extracted.links.forEach((l) => { l.component = nodeComp.get(l.from) || 1; });
    extracted.components = comps.map((arr, idx) => {
      const cId = idx + 1;
      const cLinks = extracted.links.filter((l) => l.component === cId);
      const cNodes = extracted.nodes.filter((n) => n.component === cId);
      const lengthM = cLinks.reduce((s, l) => s + (l.length || 0), 0);
      const hasSource = cNodes.some((n) => n.type === 'reservoir' || n.type === 'tank');
      return { index: cId, nodeCount: arr.length, linkCount: cLinks.length, lengthM, hasSource };
    });
    if (extracted.stats) {
      extracted.stats.nodeCount = extracted.nodes.length;
      extracted.stats.linkCount = extracted.links.length;
      extracted.stats.totalLengthM = extracted.links.reduce((s, l) => s + (l.length || 0), 0);
      extracted.stats.componentCount = extracted.components.length;
    }

    applyFinalizeOptions(extracted, extracted.finalizeChoices || {});
    return snapshot;
  }

  return {
    applyFinalizeOptions, applyAttribToNode, toWaterLiteNetwork,
    exportNodesCSV, exportNetworkCSV,
    extractLocalSymbolCluster, findSimilarClusters, deleteClustersFromExtracted
  };
});
