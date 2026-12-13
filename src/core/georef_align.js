/**
 * WaterLite v3.0 — Interactive Visual Georeferencing Engine (Move / Rotate / Stretch -> Locked WGS84 UTM)
 * Zero-dependency UMD module (Browser + Tauri v2 + Node.js)
 */
(function (root, factory) {
  const Geo = (root.WL && root.WL.Geo) || root.WaterLiteGeo || (typeof require === 'function' ? require('./geo.js') : null);
  const api = factory(Geo);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.GeorefAlign = api;
})(typeof self !== 'undefined' ? self : this, function (Geo) {
  'use strict';

  const DEG2RAD = Math.PI / 180;

  function computeNetworkBounds(network) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const add = (x, y) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    };
    ((network && network.nodes) || []).forEach((n) => add(n.x, n.y));
    ((network && network.links) || []).forEach((l) => {
      if (Array.isArray(l.vertices)) l.vertices.forEach((p) => add(p.x, p.y));
    });
    if (!Number.isFinite(minX)) return { minX: 0, maxX: 200, minY: 0, maxY: 200, cx0: 100, cy0: 100, hx0: 100, hy0: 100 };
    const cx0 = (minX + maxX) * 0.5;
    const cy0 = (minY + maxY) * 0.5;
    const hx0 = Math.max(10, (maxX - minX) * 0.5);
    const hy0 = Math.max(10, (maxY - minY) * 0.5);
    return { minX, maxX, minY, maxY, cx0, cy0, hx0, hy0 };
  }

  function initAlign(network) {
    const b = computeNetworkBounds(network);
    return {
      active: true,
      cx0: b.cx0,
      cy0: b.cy0,
      hx0: b.hx0,
      hy0: b.hy0,
      tx: 0,
      ty: 0,
      rotDeg: 0,
      sx: 1.0,
      sy: 1.0
    };
  }

  function transformPoint(x, y, al) {
    if (!al) return { x, y };
    const ux = (x - al.cx0) * (al.sx || 1);
    const uy = (y - al.cy0) * (al.sy || 1);
    const rad = (al.rotDeg || 0) * DEG2RAD;
    const c = Math.cos(rad), s = Math.sin(rad);
    return {
      x: al.cx0 + (al.tx || 0) + (ux * c - uy * s),
      y: al.cy0 + (al.ty || 0) + (ux * s + uy * c)
    };
  }

  // Inverse maps world point -> local unrotated, stretched coordinates relative to transformed center
  function worldToLocalStretched(wx, wy, al) {
    const cx = al.cx0 + (al.tx || 0);
    const cy = al.cy0 + (al.ty || 0);
    const dx = wx - cx;
    const dy = wy - cy;
    const rad = -(al.rotDeg || 0) * DEG2RAD;
    const c = Math.cos(rad), s = Math.sin(rad);
    return {
      lx: dx * c - dy * s,
      ly: dx * s + dy * c
    };
  }

  function getGizmoGeometry(al, rotKnobOffsetWorld) {
    const cx = al.cx0 + (al.tx || 0);
    const cy = al.cy0 + (al.ty || 0);
    const hx = Math.max(4, al.hx0 * Math.abs(al.sx || 1));
    const hy = Math.max(4, al.hy0 * Math.abs(al.sy || 1));
    const rad = (al.rotDeg || 0) * DEG2RAD;
    const c = Math.cos(rad), s = Math.sin(rad);
    const pt = (lx, ly) => ({ x: cx + lx * c - ly * s, y: cy + lx * s + ly * c });
    const knobOff = Math.max(rotKnobOffsetWorld || 24, 1);
    return {
      center: { x: cx, y: cy },
      hx, hy,
      corners: {
        tl: pt(-hx, -hy),
        tr: pt(hx, -hy),
        br: pt(hx, hy),
        bl: pt(-hx, hy)
      },
      edges: {
        t: pt(0, -hy),
        r: pt(hx, 0),
        b: pt(0, hy),
        l: pt(-hx, 0)
      },
      rotKnob: pt(0, -hy - knobOff)
    };
  }

  function jumpToLatLng(network, al, lat, lng) {
    if (!network || !Geo || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const base = (network.georef && network.georef.enabled)
      ? network.georef
      : Geo.createDefaultGeo(network);
    const cx = al ? (al.cx0 + (al.tx || 0)) : computeNetworkBounds(network).cx0;
    const cy = al ? (al.cy0 + (al.ty || 0)) : computeNetworkBounds(network).cy0;
    const zone = Math.max(1, Math.min(60, Math.floor((lng + 180) / 6) + 1));
    const hemi = lat >= 0 ? 'N' : 'S';
    const nextGeo = Object.assign({}, base, {
      enabled: true,
      mode: 'anchor',
      anchorLat: lat,
      anchorLng: lng,
      canvasOriginX: cx,
      canvasOriginY: cy,
      metersPerCanvasPx: base.metersPerCanvasPx || 1.0,
      rotationDeg: 0,
      zone,
      hemi,
      shiftEasting: 0,
      shiftNorthing: 0
    });
    network.georef = nextGeo;
    network.geo = nextGeo;
    return nextGeo;
  }

  function _transformPolyList(list, al) {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item) continue;
      if (Array.isArray(item.points)) {
        item.points = item.points.map((p) => {
          const t = transformPoint(p.x, p.y, al);
          return Object.assign({}, p, { x: Number(t.x.toFixed(3)), y: Number(t.y.toFixed(3)) });
        });
      } else if (Array.isArray(item.pts)) {
        item.pts = item.pts.map((p) => {
          const t = transformPoint(p.x, p.y, al);
          return Object.assign({}, p, { x: Number(t.x.toFixed(3)), y: Number(t.y.toFixed(3)) });
        });
      } else if (Number.isFinite(item.x) && Number.isFinite(item.y)) {
        const t = transformPoint(item.x, item.y, al);
        item.x = Number(t.x.toFixed(3));
        item.y = Number(t.y.toFixed(3));
      }
    }
  }

  function _transformUnderlay(u, al) {
    if (!u || u.kind !== 'vector') return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const track = (x, y) => {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    };
    if (Array.isArray(u.lines)) {
      for (let i = 0; i < u.lines.length; i++) {
        const ln = u.lines[i];
        if (!ln || !Array.isArray(ln.pts)) continue;
        let lMinX = Infinity, lMaxX = -Infinity, lMinY = Infinity, lMaxY = -Infinity;
        for (let j = 0; j < ln.pts.length; j++) {
          const t = transformPoint(ln.pts[j].x, ln.pts[j].y, al);
          ln.pts[j] = { x: t.x, y: t.y };
          track(t.x, t.y);
          if (t.x < lMinX) lMinX = t.x; if (t.x > lMaxX) lMaxX = t.x;
          if (t.y < lMinY) lMinY = t.y; if (t.y > lMaxY) lMaxY = t.y;
        }
        ln.minX = lMinX; ln.maxX = lMaxX; ln.minY = lMinY; ln.maxY = lMaxY;
      }
    }
    if (Array.isArray(u.texts)) {
      for (let i = 0; i < u.texts.length; i++) {
        const tx = u.texts[i];
        const t = transformPoint(tx.x, tx.y, al);
        tx.x = t.x; tx.y = t.y;
        track(t.x, t.y);
      }
    }
    if (Number.isFinite(minX)) {
      u.minX = minX; u.maxX = maxX; u.minY = minY; u.maxY = maxY;
      const cell = Math.max(8, Math.max(maxX - minX, maxY - minY) / 48);
      u.gridCell = cell;
      const lGrid = new Map();
      const tGrid = new Map();
      if (Array.isArray(u.lines)) {
        for (let i = 0; i < u.lines.length; i++) {
          const ln = u.lines[i];
          const gx0 = Math.floor(ln.minX / cell), gx1 = Math.floor(ln.maxX / cell);
          const gy0 = Math.floor(ln.minY / cell), gy1 = Math.floor(ln.maxY / cell);
          for (let gx = gx0; gx <= gx1; gx++) {
            for (let gy = gy0; gy <= gy1; gy++) {
              const k = `${gx},${gy}`;
              let a = lGrid.get(k); if (!a) { a = []; lGrid.set(k, a); }
              a.push(i);
            }
          }
        }
      }
      if (Array.isArray(u.texts)) {
        for (let i = 0; i < u.texts.length; i++) {
          const tx = u.texts[i];
          const k = `${Math.floor(tx.x / cell)},${Math.floor(tx.y / cell)}`;
          let a = tGrid.get(k); if (!a) { a = []; tGrid.set(k, a); }
          a.push(i);
        }
      }
      u.lineGrid = lGrid;
      u.textGrid = tGrid;
    }
  }

  /**
   * Permanently bake Move / Rotate / Stretch into ALL network coordinates & lock WGS84 UTM Georef.
   * Recomputes exact real-world WGS84 (lat, lng), UTM (worldX=Easting, worldY=Northing),
   * and geodesic/UTM pipe lengths so KML, UTM DXF & GeoPDF align 1:1 on satellite maps!
   */
  function bakeGeorefAlign(network, underlay, al) {
    if (!network || !al || !Geo) return { ok: false, error: 'Invalid network or alignment state' };
    const geoBefore = (network.georef && network.georef.enabled)
      ? network.georef
      : Geo.createDefaultGeo(network);

    const nodes = network.nodes || [];
    const links = network.links || [];
    const nodeMap = new Map();

    // 1. Transform all nodes & compute true WGS84 Lat/Lng + UTM Easting/Northing
    let sumLat = 0, sumLng = 0, validGeo = 0;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const t = transformPoint(n.x, n.y, al);
      n.x = Number(t.x.toFixed(3));
      n.y = Number(t.y.toFixed(3));
      nodeMap.set(n.id, n);
      const gPt = Geo.canvasToGeo(n.x, n.y, geoBefore);
      if (gPt) {
        n.lat = Number(gPt.lat.toFixed(7));
        n.lng = Number(gPt.lng.toFixed(7));
        sumLat += gPt.lat;
        sumLng += gPt.lng;
        validGeo++;
      }
    }

    const avgLat = validGeo ? sumLat / validGeo : (geoBefore.anchorLat ?? 25.3176);
    const avgLng = validGeo ? sumLng / validGeo : (geoBefore.anchorLng ?? 82.9739);
    const utmZone = Math.max(1, Math.min(60, Math.floor((avgLng + 180) / 6) + 1));
    const utmHemi = avgLat >= 0 ? 'N' : 'S';

    // Stamp exact unified UTM Easting/Northing onto every node
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (Number.isFinite(n.lat) && Number.isFinite(n.lng)) {
        const u = Geo.latLngToUtm(n.lat, n.lng, utmZone);
        n.worldX = Number(u.easting.toFixed(3));
        n.worldY = Number(u.northing.toFixed(3));
      }
    }

    // 2. Transform pipe vertices & update exact real-world meter lengths from UTM coordinates
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      if (Array.isArray(l.vertices) && l.vertices.length >= 2) {
        l.vertices = l.vertices.map((p) => {
          const t = transformPoint(p.x, p.y, al);
          return { x: Number(t.x.toFixed(3)), y: Number(t.y.toFixed(3)) };
        });
      }
      const a = nodeMap.get(l.from), b = nodeMap.get(l.to);
      if (a && b) {
        const pts = (Array.isArray(l.vertices) && l.vertices.length >= 2) ? l.vertices : [a, b];
        let utmLen = 0;
        let prevU = null;
        for (let k = 0; k < pts.length; k++) {
          const gp = Geo.canvasToGeo(pts[k].x, pts[k].y, geoBefore);
          if (!gp) continue;
          const curU = Geo.latLngToUtm(gp.lat, gp.lng, utmZone);
          if (prevU) utmLen += Math.hypot(curU.easting - prevU.easting, curU.northing - prevU.northing);
          prevU = curU;
        }
        if (utmLen >= 0.5) l.length = Number(utmLen.toFixed(2));
      }
    }

    // 3. Transform auxiliary layers & underlay
    _transformPolyList(network.roads, al);
    _transformPolyList(network.boundaries, al);
    _transformPolyList(network.wardsPoly, al);
    _transformPolyList(network.spots, al);
    _transformPolyList(network.barriers, al);
    _transformPolyList(network.crossings, al);
    _transformPolyList(network.zonePolys, al);
    if (underlay) _transformUnderlay(underlay, al);

    // 4. Lock calibrated WGS84 UTM Georef on network (preserves exact visual alignment on Canvas!)
    const originNode = nodes.find((n) => Number.isFinite(n.worldX) && Number.isFinite(n.worldY));
    const cOriginX = originNode ? originNode.x : (al.cx0 + (al.tx || 0));
    const cOriginY = originNode ? originNode.y : (al.cy0 + (al.ty || 0));
    const centerGeo = Geo.canvasToGeo(cOriginX, cOriginY, geoBefore);
    const centerUtm = centerGeo ? Geo.latLngToUtm(centerGeo.lat, centerGeo.lng, utmZone) : { easting: 500000, northing: 2800000 };
    // Compute exact local meters-per-canvas-unit by probing +100 canvas X
    const probeGeo = Geo.canvasToGeo(cOriginX + 100, cOriginY, geoBefore);
    const probeUtm = probeGeo ? Geo.latLngToUtm(probeGeo.lat, probeGeo.lng, utmZone) : null;
    const mPerPx = (probeUtm && centerUtm)
      ? Math.max(0.01, Math.hypot(probeUtm.easting - centerUtm.easting, probeUtm.northing - centerUtm.northing) / 100)
      : (geoBefore.metersPerCanvasPx || 1.0);

    const lockedGeo = {
      enabled: true,
      locked: true,
      mode: 'utm',
      zone: utmZone,
      hemi: utmHemi,
      anchorLat: Number(avgLat.toFixed(6)),
      anchorLng: Number(avgLng.toFixed(6)),
      canvasOriginX: cOriginX,
      canvasOriginY: cOriginY,
      worldOriginX: Number(centerUtm.easting.toFixed(3)),
      worldOriginY: Number(centerUtm.northing.toFixed(3)),
      metersPerCanvasPx: Number(mPerPx.toFixed(6)),
      rotationDeg: 0,
      shiftEasting: 0,
      shiftNorthing: 0
    };
    network.georef = lockedGeo;
    network.geo = lockedGeo;

    return {
      ok: true,
      georef: lockedGeo,
      nodeCount: nodes.length,
      linkCount: links.length,
      utmZone: `${utmZone}${utmHemi}`,
      centerLat: Number(avgLat.toFixed(6)),
      centerLng: Number(avgLng.toFixed(6))
    };
  }

  return {
    computeNetworkBounds,
    initAlign,
    transformPoint,
    worldToLocalStretched,
    getGizmoGeometry,
    jumpToLatLng,
    bakeGeorefAlign
  };
});
