/**
 * WaterLite v3.1 — Camera Viewport, High-Range Zoom (0.2% – 10,000%) & Bulletproof Basemap Tile Engine
 * Clean ground-up module: exact Web Mercator tile projection, adaptive zoom, over-zoom scaling,
 * LRU cache, Tauri Rust tile proxy + browser direct fallback, zero render crashes.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Viewport = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  const MIN_ZOOM = 0.002;   // Fits 25+ km municipal networks comfortably
  const MAX_ZOOM = 100.0;   // 10,000% street/manhole detail zoom-in!
  const MAX_TILE_CACHE = 450;

  const tileCache = new Map(); // key -> { img, loading, failed, ts }
  let onTileLoadedCb = null;
  let activeTileLoads = 0;
  let lastTileStatus = '';

  function S() { return root.WL.State.store; }

  function clampZoom(z) {
    if (!Number.isFinite(z)) return 1.0;
    return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
  }

  function worldToScreen(wx, wy) {
    const v = S().view;
    return { x: wx * v.zoom + v.x, y: wy * v.zoom + v.y };
  }

  function screenToWorld(sx, sy) {
    const v = S().view;
    const z = Math.max(MIN_ZOOM, v.zoom || 1);
    return { x: (sx - v.x) / z, y: (sy - v.y) / z };
  }

  function zoomAtScreen(sx, sy, factor) {
    const v = S().view;
    const oldZ = clampZoom(v.zoom || 1);
    const newZ = clampZoom(oldZ * factor);
    if (Math.abs(newZ - oldZ) < 1e-9) return false;
    const wx = (sx - v.x) / oldZ;
    const wy = (sy - v.y) / oldZ;
    v.zoom = newZ;
    v.x = sx - wx * newZ;
    v.y = sy - wy * newZ;
    return true;
  }

  function fitPoints(pts, w, h) {
    const v = S().view;
    if (!pts || !pts.length) {
      S().view = { x: w * 0.15, y: h * 0.15, zoom: 1.0 };
      return;
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const step = pts.length > 4000 ? Math.floor(pts.length / 4000) : 1;
    const xs = [], ys = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (i % step === 0) { xs.push(p.x); ys.push(p.y); }
    }
    if (!Number.isFinite(minX)) {
      S().view = { x: w * 0.15, y: h * 0.15, zoom: 1.0 };
      return;
    }
    // Robust outlier guard: if stray far-away coords blow up bbox >8x the P2..P98 core cluster, fit the core cluster!
    if (xs.length >= 20) {
      xs.sort((a, b) => a - b);
      ys.sort((a, b) => a - b);
      const lo = Math.floor(xs.length * 0.02);
      const hi = Math.min(xs.length - 1, Math.floor(xs.length * 0.98));
      const cMinX = xs[lo], cMaxX = xs[hi], cMinY = ys[lo], cMaxY = ys[hi];
      const cSpanX = Math.max(40, cMaxX - cMinX);
      const cSpanY = Math.max(40, cMaxY - cMinY);
      if ((maxX - minX) > cSpanX * 8 || (maxY - minY) > cSpanY * 8) {
        minX = cMinX; maxX = cMaxX; minY = cMinY; maxY = cMaxY;
      }
    }
    const spanX = Math.max(40, maxX - minX);
    const spanY = Math.max(40, maxY - minY);
    const padX = Math.min(160, w * 0.16);
    const padY = Math.min(140, h * 0.16);
    const z = clampZoom(Math.min((w - padX) / spanX, (h - padY) / spanY));
    v.zoom = z;
    v.x = (w - spanX * z) * 0.5 - minX * z;
    v.y = (h - spanY * z) * 0.5 - minY * z;
  }

  function zoomToWorld(wx, wy, w, h, targetZoom) {
    const v = S().view;
    const z = clampZoom(Math.max(v.zoom || 1, targetZoom || 1.8));
    v.zoom = z;
    v.x = w * 0.5 - wx * z;
    v.y = h * 0.5 - wy * z;
  }

  function ensureNetworkGeo(net) {
    if (!net || !root.WaterLiteGeo) return null;
    if (net.georef && net.georef.enabled && (net.georef.metersPerCanvasPx || net.georef.metersPerPixel)) {
      if (!net.georef.metersPerCanvasPx) net.georef.metersPerCanvasPx = net.georef.metersPerPixel || 1;
      net.geo = net.georef;
      return net.geo;
    }
    if (net.geo && net.geo.enabled) return net.geo;
    net.geo = root.WaterLiteGeo.createDefaultGeo(net);
    return net.geo;
  }

  function tileUrlFor(bg, z, x, y) {
    if (bg === 'custom' && S().display.customMapUrl) {
      return S().display.customMapUrl
        .replace(/\{z\}/gi, z)
        .replace(/\{x\}/gi, x)
        .replace(/\{y\}/gi, y);
    }
    const Geo = root.WaterLiteGeo;
    if (Geo && typeof Geo.getTileUrl === 'function') return Geo.getTileUrl(bg, z, x, y);
    const bm = Geo && Geo.BASEMAPS && Geo.BASEMAPS[bg];
    return bm && bm.url ? bm.url.replace('{z}', z).replace('{x}', x).replace('{y}', y) : null;
  }

  function pruneTileCache() {
    if (tileCache.size <= MAX_TILE_CACHE) return;
    const entries = Array.from(tileCache.entries()).sort((a, b) => (a[1].ts || 0) - (b[1].ts || 0));
    const drop = entries.length - Math.floor(MAX_TILE_CACHE * 0.8);
    for (let i = 0; i < drop; i++) {
      const [k, ent] = entries[i];
      if (ent.blobUrl) { try { URL.revokeObjectURL(ent.blobUrl); } catch (_) {} }
      tileCache.delete(k);
    }
  }

  function loadTileDirect(entry, url) {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => {
      entry.img = im;
      entry.loading = false;
      entry.failed = false;
      entry.ts = Date.now();
      activeTileLoads = Math.max(0, activeTileLoads - 1);
      if (onTileLoadedCb) onTileLoadedCb();
    };
    im.onerror = () => {
      // Retry once without crossOrigin header (some tile servers reject CORS anonymous but allow standard <img>)
      if (im.crossOrigin) {
        const im2 = new Image();
        im2.onload = () => {
          entry.img = im2;
          entry.loading = false;
          entry.failed = false;
          entry.ts = Date.now();
          activeTileLoads = Math.max(0, activeTileLoads - 1);
          if (onTileLoadedCb) onTileLoadedCb();
        };
        im2.onerror = () => {
          entry.loading = false;
          entry.failed = true;
          activeTileLoads = Math.max(0, activeTileLoads - 1);
        };
        im2.src = url;
        return;
      }
      entry.loading = false;
      entry.failed = true;
      activeTileLoads = Math.max(0, activeTileLoads - 1);
    };
    im.src = url;
  }

  function loadTileImage(key, url) {
    pruneTileCache();
    const entry = { img: null, blobUrl: null, loading: true, failed: false, ts: Date.now() };
    tileCache.set(key, entry);
    activeTileLoads++;

    const invoke = root.WL && root.WL.UI && root.WL.UI.getTauriInvoke ? root.WL.UI.getTauriInvoke() : null;
    if (invoke) { // in the desktop app the page itself cannot go online; the app fetches every tile
      invoke('fetch_tile_bytes', { url }).then((resp) => {
        if (resp && resp.ok && resp.bytes && resp.bytes.length > 0) {
          const blob = new Blob([new Uint8Array(resp.bytes)], { type: resp.mime || 'image/png' });
          const blobUrl = URL.createObjectURL(blob);
          entry.blobUrl = blobUrl;
          const im = new Image();
          im.onload = () => {
            entry.img = im;
            entry.loading = false;
            entry.failed = false;
            entry.ts = Date.now();
            activeTileLoads = Math.max(0, activeTileLoads - 1);
            if (onTileLoadedCb) onTileLoadedCb();
          };
          im.onerror = () => {
            loadTileDirect(entry, url);
          };
          im.src = blobUrl;
        } else {
          loadTileDirect(entry, url);
        }
      }).catch(() => {
        loadTileDirect(entry, url);
      });
    } else {
      loadTileDirect(entry, url);
    }
  }

  function clearTileCache() {
    tileCache.forEach((ent) => { if (ent.blobUrl) { try { URL.revokeObjectURL(ent.blobUrl); } catch (_) {} } });
    tileCache.clear();
  }

  function setOnTileLoaded(fn) {
    onTileLoadedCb = fn;
  }

  /**
   * Draw live slippy-map basemap tiles aligned accurately behind the CAD/GIS network.
   * Safe against any projection edge case or network failure (never throws!).
   */
  function drawBasemap(targetCtx, w, h) {
    const st = S();
    const bg = st.display && st.display.bgMap;
    const net = st.network;
    if (!bg || bg === 'none' || !net || !root.WaterLiteGeo) return;

    try {
      const Geo = root.WaterLiteGeo;
      const geo = ensureNetworkGeo(net);
      if (!geo || !geo.enabled) return;

      const tlW = screenToWorld(0, 0);
      const brW = screenToWorld(w, h);
      const trW = screenToWorld(w, 0);
      const blW = screenToWorld(0, h);
      const corners = [
        Geo.canvasToGeo(tlW.x, tlW.y, geo),
        Geo.canvasToGeo(brW.x, brW.y, geo),
        Geo.canvasToGeo(trW.x, trW.y, geo),
        Geo.canvasToGeo(blW.x, blW.y, geo)
      ].filter((c) => c && Number.isFinite(c.lat) && Number.isFinite(c.lng) && Number.isFinite(c.mx) && Number.isFinite(c.my));
      if (corners.length < 2) return;

      const bm = Geo.BASEMAPS && Geo.BASEMAPS[bg];
      const maxNativeZ = (bm && bm.maxZoom) || 19;
      const avgLat = corners.reduce((s, c) => s + c.lat, 0) / corners.length;
      const mPerScreenPx = (geo.metersPerCanvasPx || 1.0) / Math.max(MIN_ZOOM, st.view.zoom || 1);
      const latCos = Math.max(0.15, Math.cos((avgLat * Math.PI) / 180));
      const zFloat = Math.log2((156543.03392 * latCos) / Math.max(0.02, mPerScreenPx));
      // Over-zoom smoothly: clamp z to maxNativeZ so tiles scale up cleanly at 100x CAD zoom!
      let z = Math.max(2, Math.min(maxNativeZ, Math.round(zFloat)));

      let minMx = Infinity, maxMx = -Infinity, minMy = Infinity, maxMy = -Infinity;
      for (let i = 0; i < corners.length; i++) {
        if (corners[i].mx < minMx) minMx = corners[i].mx;
        if (corners[i].mx > maxMx) maxMx = corners[i].mx;
        if (corners[i].my < minMy) minMy = corners[i].my;
        if (corners[i].my > maxMy) maxMy = corners[i].my;
      }

      // Automatically step zoom down if viewport would require too many tiles (never goes blank!)
      let tA, tB, tx0, tx1, ty0, ty1;
      while (true) {
        const nPow = Math.pow(2, z);
        tA = Geo.mercatorToTileXY(minMx, maxMy, z);
        tB = Geo.mercatorToTileXY(maxMx, minMy, z);
        tx0 = Math.max(0, Math.min(tA.x, tB.x) - 1);
        tx1 = Math.min(nPow - 1, Math.max(tA.x, tB.x) + 1);
        ty0 = Math.max(0, Math.min(tA.y, tB.y) - 1);
        ty1 = Math.min(nPow - 1, Math.max(tA.y, tB.y) + 1);
        if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) <= 81 || z <= 2) break;
        z--;
      }

      targetCtx.save();
      // ALWAYS draw tiles at full alpha = 1.0 so tiny sub-pixel overlaps NEVER create bright/dark seams!
      targetCtx.globalAlpha = 1.0;
      targetCtx.imageSmoothingEnabled = true;
      let drawnCount = 0;
      for (let tx = tx0; tx <= tx1; tx++) {
        for (let ty = ty0; ty <= ty1; ty++) {
          const key = `${bg}/${z}/${tx}/${ty}`;
          let entry = tileCache.get(key);
          if (!entry && !st.display.offlineOnly) {
            const url = tileUrlFor(bg, z, tx, ty);
            if (url) loadTileImage(key, url);
            entry = tileCache.get(key);
          }
          if (entry && entry.img && entry.img.complete && entry.img.naturalWidth > 0) {
            entry.ts = Date.now();
            const tb = Geo.tileBoundsMercator(tx, ty, z);
            // Project 3 corners (TL, TR, BL) so UTM grid convergence (~0.85° in India)
            // & 2-point georef rotations render as an exact seamless mosaic with ZERO gaps or grid lines!
            const cTL = Geo.mercatorToCanvas(tb.minX, tb.maxY, geo);
            const cTR = Geo.mercatorToCanvas(tb.maxX, tb.maxY, geo);
            const cBL = Geo.mercatorToCanvas(tb.minX, tb.minY, geo);
            if (!cTL || !cTR || !cBL) continue;
            const pTL = worldToScreen(cTL.x, cTL.y);
            const pTR = worldToScreen(cTR.x, cTR.y);
            const pBL = worldToScreen(cBL.x, cBL.y);

            const iw = entry.img.naturalWidth || 256;
            const ih = entry.img.naturalHeight || 256;
            const ux = pTR.x - pTL.x, uy = pTR.y - pTL.y;
            const vx = pBL.x - pTL.x, vy = pBL.y - pTL.y;
            const lenU = Math.hypot(ux, uy), lenV = Math.hypot(vx, vy);
            if (lenU < 0.5 || lenV < 0.5) continue;

            // 0.6 screen-px bleed in tile-local space prevents anti-aliased hairline cracks between rotated tiles
            const bleedU = (0.6 / lenU) * iw;
            const bleedV = (0.6 / lenV) * ih;

            targetCtx.save();
            targetCtx.transform(ux / iw, uy / iw, vx / ih, vy / ih, pTL.x, pTL.y);
            targetCtx.drawImage(
              entry.img,
              -bleedU * 0.5,
              -bleedV * 0.5,
              iw + bleedU,
              ih + bleedV
            );
            targetCtx.restore();
            drawnCount++;
          }
        }
      }
      targetCtx.restore();

      // Apply uniform opacity dimming ONCE over the entire stitched map (never per-tile!)
      const op = st.display.mapOpacity ?? 0.88;
      if (drawnCount > 0 && op < 0.99) {
        targetCtx.save();
        targetCtx.fillStyle = st.theme === 'dark'
          ? `rgba(15, 23, 42, ${(1 - op).toFixed(2)})`
          : `rgba(248, 250, 252, ${(1 - op).toFixed(2)})`;
        targetCtx.fillRect(0, 0, w, h);
        targetCtx.restore();
      }

      lastTileStatus = `${bm ? bm.name : bg} • Z${z}${drawnCount ? ` (${drawnCount} tiles)` : (activeTileLoads ? ' loading…' : '')}`;
    } catch (err) {
      // Never allow basemap errors to break CAD rendering or zoom!
      console.warn('[WL.Viewport.drawBasemap]', err);
    }
  }

  function getLastTileStatus() { return lastTileStatus; }

  return {
    MIN_ZOOM,
    MAX_ZOOM,
    clampZoom,
    worldToScreen,
    screenToWorld,
    zoomAtScreen,
    fitPoints,
    zoomToWorld,
    ensureNetworkGeo,
    drawBasemap,
    clearTileCache,
    setOnTileLoaded,
    getLastTileStatus
  };
});
