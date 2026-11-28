/**
 * WaterLite EPANET 2.0 / 2.2 (.INP) Network Importer
 * Parses standard EPANET & WaterGEMS-exported .INP files directly into WaterLite networks:
 *  - [TITLE], [OPTIONS] (SI & US flow/length units auto-converted to m / mm / L/s)
 *  - [JUNCTIONS], [RESERVOIRS], [TANKS], [PIPES], [PUMPS], [VALVES]
 *  - [CURVES] (pump head curves), [PATTERNS] (24h EPS pattern), [STATUS]
 *  - [COORDINATES] & [VERTICES] (auto-scaled to canvas with UTM / Lat-Lng georef detection)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./geo.js'));
  } else {
    root.WaterLiteEpanetImport = factory(root.WaterLiteGeo);
  }
})(typeof self !== 'undefined' ? self : this, function (Geo) {
  'use strict';

  const GRID_PX = 40;

  // Flow unit conversion factors to L/s
  const FLOW_TO_LPS = {
    LPS: 1.0,
    LPM: 1.0 / 60.0,
    MLD: 1000000.0 / 86400.0,
    CMH: 1000.0 / 3600.0,
    CMD: 1000.0 / 86400.0,
    GPM: 0.0630901964,
    CFS: 28.3168466,
    MGD: 43.8126364,
    IMGD: 52.6167824,
    AFD: 14.2764102
  };

  const US_UNITS = new Set(['CFS', 'GPM', 'MGD', 'IMGD', 'AFD']);

  function splitLineAndComment(rawLine) {
    const idx = rawLine.indexOf(';');
    if (idx === -1) return { body: rawLine.trim(), comment: '' };
    return {
      body: rawLine.slice(0, idx).trim(),
      comment: rawLine.slice(idx + 1).trim()
    };
  }

  function tokenize(str) {
    if (!str) return [];
    const tokens = [];
    const re = /"([^"]*)"|(\S+)/g;
    let m;
    while ((m = re.exec(str)) !== null) {
      tokens.push(m[1] !== undefined ? m[1] : m[2]);
    }
    return tokens;
  }

  function extractMaterialFromComment(comment, diaMm) {
    if (comment) {
      const m = /\b(HDPE|uPVC|PVC|DI|CI|GI|MS|RCC|AC|SW|PE|STEEL)\b/i.exec(comment);
      if (m) return m[1].toUpperCase() === 'UPVC' ? 'uPVC' : m[1].toUpperCase();
    }
    return Number(diaMm) <= 200 ? 'HDPE' : 'DI';
  }

  function normalizePatternTo24(arr) {
    if (!Array.isArray(arr) || arr.length === 0) return null;
    const nums = arr.map((v) => Number(v)).filter((v) => Number.isFinite(v) && v >= 0);
    if (nums.length === 0) return null;
    const out = [];
    for (let i = 0; i < 24; i++) {
      out.push(nums[i % nums.length]);
    }
    return out;
  }

  function parsePumpCurve(pts, flowToLps, headToM) {
    if (!Array.isArray(pts) || pts.length === 0) {
      return { designHead: 35, designFlow: 40, shutoffHead: 47 };
    }
    const sorted = pts
      .map((p) => ({ q: Number(p.x) * flowToLps, h: Number(p.y) * headToM }))
      .filter((p) => Number.isFinite(p.q) && Number.isFinite(p.h))
      .sort((a, b) => a.q - b.q);

    if (sorted.length === 1) {
      const p = sorted[0];
      const qd = Math.max(p.q, 1);
      const hd = Math.max(p.h, 1);
      return { designFlow: qd, designHead: hd, shutoffHead: +(hd * 1.33).toFixed(2) };
    }

    // 3-point or multi-point curve: first point near Q=0 is shutoff, middle point is design
    let shutoffHead = sorted[0].q <= 1e-4 ? sorted[0].h : sorted[0].h * 1.15;
    let designPt = sorted[Math.floor(sorted.length / 2)];
    if (designPt.q <= 1e-4 && sorted.length > 1) designPt = sorted[1];
    if (designPt.h <= 1e-4 && sorted.length > 1) designPt = sorted[Math.max(0, sorted.length - 2)];
    const qd = Math.max(designPt.q, 1);
    const hd = Math.max(designPt.h, 1);
    if (shutoffHead <= hd) shutoffHead = hd * 1.33;
    return {
      designFlow: +qd.toFixed(2),
      designHead: +hd.toFixed(2),
      shutoffHead: +shutoffHead.toFixed(2)
    };
  }

  /**
   * Parse an EPANET 2.0 / 2.2 .INP file string into a full WaterLite network object.
   * Returns { ok, network, stats, warnings }
   */
  function parseEPANET(inpText, fileName = '') {
    if (typeof inpText !== 'string' || !inpText.trim()) {
      return { ok: false, error: 'Empty EPANET .INP file' };
    }

    const lines = inpText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    let section = '';

    const titleLines = [];
    const options = {
      units: 'LPS',
      headloss: 'H-W',
      pattern: ''
    };

    const rawJunctions = [];
    const rawReservoirs = [];
    const rawTanks = [];
    const rawPipes = [];
    const rawPumps = [];
    const rawValves = [];
    const curves = new Map();       // id -> [{ x, y }]
    const patterns = new Map();     // id -> [mult...]
    const statusMap = new Map();    // linkId -> 'open'|'closed'
    const coords = new Map();       // nodeId -> { x, y }
    const verticesMap = new Map();  // linkId -> [{ x, y }]
    const demandsMap = new Map();   // nodeId -> summed base demand from [DEMANDS]
    const warnings = [];

    for (let i = 0; i < lines.length; i++) {
      const { body, comment } = splitLineAndComment(lines[i]);
      if (!body) continue;

      const secMatch = /^\[([A-Za-z0-9_\- ]+)\]$/.exec(body);
      if (secMatch) {
        section = secMatch[1].trim().toUpperCase();
        continue;
      }

      if (section === 'TITLE') {
        titleLines.push(body);
        continue;
      }

      const tok = tokenize(body);
      if (tok.length === 0) continue;

      switch (section) {
        case 'OPTIONS': {
          const k = tok[0].toUpperCase();
          if (k === 'UNITS' && tok[1]) options.units = tok[1].toUpperCase();
          else if (k === 'HEADLOSS' && tok[1]) options.headloss = tok[1].toUpperCase();
          else if (k === 'PATTERN' && tok[1]) options.pattern = tok[1];
          break;
        }
        case 'JUNCTIONS': {
          if (tok.length < 2) break;
          rawJunctions.push({
            id: tok[0],
            elev: parseFloat(tok[1]) || 0,
            demand: tok.length >= 3 ? (parseFloat(tok[2]) || 0) : 0,
            pattern: tok[3] || ''
          });
          break;
        }
        case 'DEMANDS': {
          if (tok.length < 2) break;
          const nid = tok[0];
          const val = parseFloat(tok[1]);
          if (Number.isFinite(val)) {
            demandsMap.set(nid, (demandsMap.get(nid) || 0) + val);
          }
          break;
        }
        case 'RESERVOIRS': {
          if (tok.length < 2) break;
          rawReservoirs.push({
            id: tok[0],
            head: parseFloat(tok[1]) || 100
          });
          break;
        }
        case 'TANKS': {
          if (tok.length < 6) break;
          rawTanks.push({
            id: tok[0],
            elev: parseFloat(tok[1]) || 100,
            initLevel: parseFloat(tok[2]) || 5,
            minLevel: parseFloat(tok[3]) || 1,
            maxLevel: parseFloat(tok[4]) || 8,
            diameter: parseFloat(tok[5]) || 12
          });
          break;
        }
        case 'PIPES': {
          if (tok.length < 6) break;
          const stRaw = (tok[7] || 'Open').toLowerCase();
          rawPipes.push({
            id: tok[0],
            from: tok[1],
            to: tok[2],
            length: parseFloat(tok[3]) || 100,
            diameter: parseFloat(tok[4]) || 150,
            roughness: parseFloat(tok[5]) || 130,
            minorLoss: tok.length >= 7 ? (parseFloat(tok[6]) || 0) : 0,
            status: stRaw === 'closed' ? 'closed' : 'open',
            comment
          });
          break;
        }
        case 'PUMPS': {
          if (tok.length < 3) break;
          let curveId = '';
          let power = null;
          for (let k = 3; k < tok.length - 1; k++) {
            const key = tok[k].toUpperCase();
            if (key === 'HEAD') { curveId = tok[k + 1]; k++; }
            else if (key === 'POWER') { power = parseFloat(tok[k + 1]); k++; }
          }
          rawPumps.push({
            id: tok[0],
            from: tok[1],
            to: tok[2],
            curveId,
            power
          });
          break;
        }
        case 'VALVES': {
          if (tok.length < 6) break;
          rawValves.push({
            id: tok[0],
            from: tok[1],
            to: tok[2],
            diameter: parseFloat(tok[3]) || 150,
            valveType: tok[4].toUpperCase(),
            setting: parseFloat(tok[5]) || 25
          });
          break;
        }
        case 'CURVES': {
          if (tok.length < 3) break;
          const cid = tok[0];
          const x = parseFloat(tok[1]);
          const y = parseFloat(tok[2]);
          if (Number.isFinite(x) && Number.isFinite(y)) {
            if (!curves.has(cid)) curves.set(cid, []);
            curves.get(cid).push({ x, y });
          }
          break;
        }
        case 'PATTERNS': {
          if (tok.length < 2) break;
          const pid = tok[0];
          if (!patterns.has(pid)) patterns.set(pid, []);
          const arr = patterns.get(pid);
          for (let k = 1; k < tok.length; k++) {
            const v = parseFloat(tok[k]);
            if (Number.isFinite(v)) arr.push(v);
          }
          break;
        }
        case 'STATUS': {
          if (tok.length < 2) break;
          const val = tok[1].toLowerCase();
          if (val === 'closed' || val === '0') statusMap.set(tok[0], 'closed');
          else if (val === 'open') statusMap.set(tok[0], 'open');
          break;
        }
        case 'COORDINATES': {
          if (tok.length < 3) break;
          const x = parseFloat(tok[1]);
          const y = parseFloat(tok[2]);
          if (Number.isFinite(x) && Number.isFinite(y)) {
            coords.set(tok[0], { x, y });
          }
          break;
        }
        case 'VERTICES': {
          if (tok.length < 3) break;
          const x = parseFloat(tok[1]);
          const y = parseFloat(tok[2]);
          if (Number.isFinite(x) && Number.isFinite(y)) {
            if (!verticesMap.has(tok[0])) verticesMap.set(tok[0], []);
            verticesMap.get(tok[0]).push({ x, y });
          }
          break;
        }
        default:
          break;
      }
    }

    const totalNodes = rawJunctions.length + rawReservoirs.length + rawTanks.length;
    if (totalNodes === 0) {
      return { ok: false, error: 'No valid EPANET nodes ([JUNCTIONS]/[RESERVOIRS]/[TANKS]) found in file.' };
    }

    // Unit conversions to WaterLite SI (m, mm, L/s)
    const isUS = US_UNITS.has(options.units);
    const flowToLps = FLOW_TO_LPS[options.units] || 1.0;
    const lenToM = isUS ? 0.3048 : 1.0;       // ft -> m
    const diaToMm = isUS ? 25.4 : 1.0;        // in -> mm
    const pressToM = isUS ? 0.70307 : 1.0;    // psi -> m head
    const isDW = options.headloss === 'D-W' || options.headloss === 'DW';

    if (isUS) {
      warnings.push(`Auto-converted US units (${options.units}, ft, in, psi) to WaterLite SI (L/s, m, mm).`);
    }

    // Determine coordinate system & world-to-canvas transform
    const allRawCoords = Array.from(coords.values());
    verticesMap.forEach((vList) => vList.forEach((v) => allRawCoords.push(v)));

    let hasCoords = allRawCoords.length >= 2;
    let isLatLng = false;
    let isUtmLike = false;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

    if (hasCoords) {
      for (let i = 0; i < allRawCoords.length; i++) {
        const c = allRawCoords[i];
        if (c.x < minX) minX = c.x;
        if (c.x > maxX) maxX = c.x;
        if (c.y < minY) minY = c.y;
        if (c.y > maxY) maxY = c.y;
      }
      // Check if coordinates are Geographic Lng/Lat (degrees)
      if (minX >= -180 && maxX <= 180 && minY >= -90 && maxY <= 90 && (maxX - minX) < 10 && (maxY - minY) < 10 && (Math.abs(minX) > 1 || Math.abs(minY) > 1)) {
        isLatLng = true;
      } else if (minX > 100000 && maxX < 950000 && minY > 100000 && maxY < 10000000) {
        isUtmLike = true;
      }
    }

    // If geographic Lng/Lat, project to WGS84 UTM first so meters & canvas aspect ratio are exact!
    let utmZone = 44;
    let utmHemi = 'N';
    const worldCoords = new Map(); // raw key -> { wx, wy }
    let wMinX = Infinity, wMaxX = -Infinity, wMinY = Infinity, wMaxY = -Infinity;

    if (hasCoords) {
      if (isLatLng && Geo && Geo.latLngToUtm) {
        const midLng = (minX + maxX) / 2;
        const midLat = (minY + maxY) / 2;
        utmZone = Math.max(1, Math.min(60, Math.floor((midLng + 180) / 6) + 1));
        utmHemi = midLat >= 0 ? 'N' : 'S';
        const toUtm = (pt) => {
          const u = Geo.latLngToUtm(pt.y, pt.x, utmZone);
          return { wx: u.easting, wy: u.northing };
        };
        coords.forEach((pt, id) => {
          const u = toUtm(pt);
          worldCoords.set(id, u);
          if (u.wx < wMinX) wMinX = u.wx; if (u.wx > wMaxX) wMaxX = u.wx;
          if (u.wy < wMinY) wMinY = u.wy; if (u.wy > wMaxY) wMaxY = u.wy;
        });
      } else {
        coords.forEach((pt, id) => {
          const wx = pt.x * (isUtmLike ? 1 : lenToM);
          const wy = pt.y * (isUtmLike ? 1 : lenToM);
          worldCoords.set(id, { wx, wy });
          if (wx < wMinX) wMinX = wx; if (wx > wMaxX) wMaxX = wx;
          if (wy < wMinY) wMinY = wy; if (wy > wMaxY) wMaxY = wy;
        });
      }
    }

    const spanX = Math.max(wMaxX - wMinX, 1);
    const spanY = Math.max(wMaxY - wMinY, 1);
    const targetSpan = 900;
    const scale = hasCoords ? targetSpan / Math.max(spanX, spanY) : 1;
    const padX = 120;
    const padY = 100;
    const worldToCanvas = (wx, wy) => ({
      x: padX + (wx - wMinX) * scale,
      y: padY + (wMaxY - wy) * scale
    });

    // Build nodes
    const nodes = [];
    const nodeIdMap = new Map(); // original EPANET ID -> WaterLite node.id
    let autoIdx = 0;
    const gridCols = Math.max(3, Math.ceil(Math.sqrt(totalNodes)));

    function placeNodeCoord(origId) {
      const wc = worldCoords.get(origId);
      if (wc && hasCoords) {
        const c = worldToCanvas(wc.wx, wc.wy);
        return { x: +c.x.toFixed(2), y: +c.y.toFixed(2), worldX: wc.wx, worldY: wc.wy };
      }
      const col = autoIdx % gridCols;
      const row = Math.floor(autoIdx / gridCols);
      autoIdx++;
      return { x: 120 + col * 140, y: 120 + row * 120 };
    }

    rawReservoirs.forEach((r) => {
      const pos = placeNodeCoord(r.id);
      const headM = +(r.head * lenToM).toFixed(3);
      const node = Object.assign({
        id: r.id,
        type: 'reservoir',
        label: r.id,
        elevation: +(headM - 5).toFixed(3),
        head: headM
      }, pos);
      nodes.push(node);
      nodeIdMap.set(r.id, node.id);
    });

    rawTanks.forEach((tk) => {
      const pos = placeNodeCoord(tk.id);
      const node = Object.assign({
        id: tk.id,
        type: 'tank',
        label: tk.id,
        elevation: +(tk.elev * lenToM).toFixed(3),
        initialLevel: +(tk.initLevel * lenToM).toFixed(3),
        minLevel: +(tk.minLevel * lenToM).toFixed(3),
        maxLevel: +(tk.maxLevel * lenToM).toFixed(3),
        diameter: +(tk.diameter * lenToM).toFixed(3)
      }, pos);
      nodes.push(node);
      nodeIdMap.set(tk.id, node.id);
    });

    rawJunctions.forEach((j) => {
      const pos = placeNodeCoord(j.id);
      const baseDemRaw = demandsMap.has(j.id) ? demandsMap.get(j.id) : j.demand;
      const node = Object.assign({
        id: j.id,
        type: 'junction',
        label: j.id,
        elevation: +(j.elev * lenToM).toFixed(3),
        demand: +(baseDemRaw * flowToLps).toFixed(5)
      }, pos);
      nodes.push(node);
      nodeIdMap.set(j.id, node.id);
    });

    // Build links (pipes, pumps, valves)
    const links = [];
    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    function buildVertices(origLinkId, n1, n2) {
      const vRaw = verticesMap.get(origLinkId);
      if (!vRaw || vRaw.length === 0 || !hasCoords) return undefined;
      const pts = [{ x: n1.x, y: n1.y }];
      vRaw.forEach((vp) => {
        let wx, wy;
        if (isLatLng && Geo && Geo.latLngToUtm) {
          const u = Geo.latLngToUtm(vp.y, vp.x, utmZone);
          wx = u.easting; wy = u.northing;
        } else {
          wx = vp.x * (isUtmLike ? 1 : lenToM);
          wy = vp.y * (isUtmLike ? 1 : lenToM);
        }
        const c = worldToCanvas(wx, wy);
        pts.push({ x: +c.x.toFixed(2), y: +c.y.toFixed(2) });
      });
      pts.push({ x: n2.x, y: n2.y });
      return pts;
    }

    rawPipes.forEach((p) => {
      const n1 = nodeById.get(p.from);
      const n2 = nodeById.get(p.to);
      if (!n1 || !n2) {
        warnings.push(`Skipped pipe ${p.id}: missing endpoint (${p.from} -> ${p.to}).`);
        return;
      }
      const diaMm = +(p.diameter * diaToMm).toFixed(1);
      const lenM = Math.max(0.5, +(p.length * lenToM).toFixed(2));
      const roughHW = isDW ? 130 : Math.max(20, Math.min(160, p.roughness || 130));
      const roughDW = isDW ? Math.max(0.001, +(p.roughness * (isUS ? 0.3048 : 1.0)).toFixed(4)) : 0.1;
      const st = statusMap.has(p.id) ? statusMap.get(p.id) : p.status;
      const link = {
        id: p.id,
        type: 'pipe',
        label: p.id,
        from: n1.id,
        to: n2.id,
        length: lenM,
        diameter: diaMm,
        material: extractMaterialFromComment(p.comment, diaMm),
        roughness: roughHW,
        roughnessDW: roughDW,
        status: st
      };
      const verts = buildVertices(p.id, n1, n2);
      if (verts) link.vertices = verts;
      links.push(link);
    });

    rawPumps.forEach((pmp) => {
      const n1 = nodeById.get(pmp.from);
      const n2 = nodeById.get(pmp.to);
      if (!n1 || !n2) {
        warnings.push(`Skipped pump ${pmp.id}: missing endpoint.`);
        return;
      }
      let spec;
      if (pmp.curveId && curves.has(pmp.curveId)) {
        spec = parsePumpCurve(curves.get(pmp.curveId), flowToLps, lenToM);
      } else if (pmp.power && pmp.power > 0) {
        const kw = isUS ? pmp.power * 0.7457 : pmp.power;
        const hd = 35;
        const qd = Math.max(5, +(kw * 0.75 * 1000 / (9.80665 * hd)).toFixed(1));
        spec = { designHead: hd, designFlow: qd, shutoffHead: +(hd * 1.33).toFixed(1) };
      } else {
        spec = { designHead: 35, designFlow: 40, shutoffHead: 47 };
      }
      links.push({
        id: pmp.id,
        type: 'pump',
        label: pmp.id,
        from: n1.id,
        to: n2.id,
        designHead: spec.designHead,
        designFlow: spec.designFlow,
        shutoffHead: spec.shutoffHead,
        efficiency: 0.75,
        status: statusMap.has(pmp.id) ? statusMap.get(pmp.id) : 'open'
      });
    });

    rawValves.forEach((v) => {
      const n1 = nodeById.get(v.from);
      const n2 = nodeById.get(v.to);
      if (!n1 || !n2) {
        warnings.push(`Skipped valve ${v.id}: missing endpoint.`);
        return;
      }
      const diaMm = +(v.diameter * diaToMm).toFixed(1);
      if (v.valveType === 'PRV' || v.valveType === 'FCV') {
        const setting = v.valveType === 'PRV'
          ? +(v.setting * pressToM).toFixed(2)
          : +(v.setting * flowToLps).toFixed(2);
        links.push({
          id: v.id,
          type: 'valve',
          label: v.id,
          from: n1.id,
          to: n2.id,
          valveType: v.valveType,
          setting: Math.max(0.5, setting),
          diameter: diaMm,
          status: statusMap.has(v.id) ? statusMap.get(v.id) : 'open'
        });
      } else {
        warnings.push(`Valve ${v.id} (${v.valveType}) imported as an open short pipe (WaterLite natively models PRV & FCV).`);
        links.push({
          id: v.id,
          type: 'pipe',
          label: v.id,
          from: n1.id,
          to: n2.id,
          length: 5,
          diameter: diaMm,
          material: 'DI',
          roughness: 130,
          roughnessDW: 0.1,
          status: statusMap.has(v.id) ? statusMap.get(v.id) : 'open'
        });
      }
    });

    // Choose default 24-hour pattern if present
    let chosenPattern = null;
    if (options.pattern && patterns.has(options.pattern)) {
      chosenPattern = normalizePatternTo24(patterns.get(options.pattern));
    } else if (patterns.size > 0) {
      chosenPattern = normalizePatternTo24(patterns.values().next().value);
    }

    const baseName = titleLines[0]
      || (fileName ? fileName.replace(/\.inp$/i, '') : '')
      || 'EPANET Imported Network';

    const gridMeters = hasCoords ? Math.max(1, +(GRID_PX / scale).toFixed(2)) : 50;

    const network = {
      name: baseName.slice(0, 80),
      settings: {
        formula: isDW ? 'DW' : 'HW',
        gridMeters,
        minPressure: 15,
        maxVelocity: 2.5,
        pattern: chosenPattern || [
          0.55, 0.45, 0.40, 0.42, 0.55, 0.85,
          1.25, 1.45, 1.35, 1.15, 1.00, 0.95,
          1.00, 0.95, 0.90, 0.95, 1.10, 1.30,
          1.40, 1.35, 1.15, 0.95, 0.75, 0.62
        ]
      },
      nodes,
      links
    };

    // Attach automatic georeferencing if UTM or Lat/Lng coordinates were detected
    if (hasCoords && (isUtmLike || isLatLng)) {
      network.geo = {
        enabled: true,
        mode: 'utm',
        zone: utmZone,
        hemi: utmHemi,
        worldMinX: wMinX,
        worldMaxY: wMaxY,
        canvasOriginX: padX,
        canvasOriginY: padY,
        canvasScale: scale,
        shiftEasting: 0,
        shiftNorthing: 0,
        rotationDeg: 0
      };
    }

    return {
      ok: true,
      network,
      warnings,
      stats: {
        junctions: rawJunctions.length,
        reservoirs: rawReservoirs.length,
        tanks: rawTanks.length,
        pipes: links.filter((l) => l.type === 'pipe').length,
        pumps: links.filter((l) => l.type === 'pump').length,
        valves: links.filter((l) => l.type === 'valve').length,
        units: options.units,
        formula: network.settings.formula,
        georeferenced: Boolean(network.geo && network.geo.enabled)
      }
    };
  }

  return {
    parseEPANET,
    FLOW_TO_LPS
  };
});
