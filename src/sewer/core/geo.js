/**
 * WaterLite Georeferencing & Live Map Projection Engine
 * Pure zero-dependency geodesy:
 *  - Exact WGS84 Ellipsoidal UTM <-> Lat/Lng (Zones 1-60, N/S)
 *  - Exact Web Mercator (EPSG:3857) <-> Lat/Lng & Slippy Map Tile Coordinates
 *  - 3 Georeferencing Modes:
 *      1) UTM / Geographic CRS (with optional fine dx/dy shift in meters)
 *      2) 1-Point Anchor (Node or Origin -> Lat/Lng + Scale + Rotation)
 *      3) 2-Point Control Point Calibration (Exact Helmert Similarity Transform in Web Mercator!)
 *  - Basemap Catalog: OpenStreetMap, OpenTopoMap, CartoDB Positron, Google Maps Road/Satellite/Hybrid, Esri Satellite
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Geo = api;
  root.WaterLiteGeo = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const WGS84_A = 6378137.0;
  const WGS84_F = 1 / 298.257223563;
  const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F;
  const WGS84_EP2 = WGS84_E2 / (1 - WGS84_E2);
  const UTM_K0 = 0.9996;
  const MERC_MAX = 20037508.342789244;
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;

  const BASEMAPS = {
    none: { id: 'none', name: 'Off (CAD Grid)', url: null, maxZoom: 20, attribution: '' },
    osm: {
      id: 'osm',
      name: 'OpenStreetMap (OSM)',
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors'
    },
    carto: {
      id: 'carto',
      name: 'CartoDB Light (Open)',
      url: 'https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
      maxZoom: 20,
      attribution: '© OpenStreetMap, © CARTO'
    },
    opentopo: {
      id: 'opentopo',
      name: 'OpenTopoMap (Terrain)',
      url: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
      maxZoom: 17,
      attribution: '© OpenTopoMap (CC-BY-SA)'
    },
    esri_sat: {
      id: 'esri_sat',
      name: 'Esri Satellite (Open)',
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      maxZoom: 19,
      attribution: '© Esri, Maxar, Earthstar Geographics'
    },
    gmap_road: {
      id: 'gmap_road',
      name: 'Google Maps (Road)',
      url: 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
      maxZoom: 20,
      attribution: 'Map data © Google'
    },
    gmap_sat: {
      id: 'gmap_sat',
      name: 'Google Satellite',
      url: 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
      maxZoom: 20,
      attribution: 'Imagery © Google'
    },
    gmap_hybrid: {
      id: 'gmap_hybrid',
      name: 'Google Hybrid (Sat + Labels)',
      url: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
      maxZoom: 20,
      attribution: 'Imagery © Google'
    }
  };

  // --- Web Mercator (EPSG:3857) ---
  function latLngToMercator(lat, lng) {
    const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
    const x = (lng * MERC_MAX) / 180.0;
    const y = Math.log(Math.tan(((90 + clampedLat) * Math.PI) / 360)) * WGS84_A;
    return { x, y };
  }

  function mercatorToLatLng(mx, my) {
    const lng = (mx / MERC_MAX) * 180.0;
    const lat = (2 * Math.atan(Math.exp(my / WGS84_A)) - Math.PI / 2) * RAD2DEG;
    return { lat, lng };
  }

  // --- Exact WGS84 UTM <-> Lat/Lng ---
  function utmToLatLng(easting, northing, zone, hemi = 'N') {
    const x = easting - 500000.0;
    const y = hemi === 'S' ? northing - 10000000.0 : northing;

    const e2 = WGS84_E2;
    const e4 = e2 * e2;
    const e6 = e4 * e2;
    const M = y / UTM_K0;
    const mu = M / (WGS84_A * (1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256));

    const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
    const phi1 =
      mu +
      ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
      ((21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32) * Math.sin(4 * mu) +
      ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu) +
      ((1097 * Math.pow(e1, 4)) / 512) * Math.sin(8 * mu);

    const sinP = Math.sin(phi1);
    const cosP = Math.cos(phi1);
    const tanP = Math.tan(phi1);
    const N1 = WGS84_A / Math.sqrt(1 - e2 * sinP * sinP);
    const T1 = tanP * tanP;
    const C1 = WGS84_EP2 * cosP * cosP;
    const R1 = (WGS84_A * (1 - e2)) / Math.pow(1 - e2 * sinP * sinP, 1.5);
    const D = x / (N1 * UTM_K0);

    const latRad =
      phi1 -
      ((N1 * tanP) / R1) *
        ((D * D) / 2 -
          ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * WGS84_EP2) * Math.pow(D, 4)) / 24 +
          ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * WGS84_EP2 - 3 * C1 * C1) * Math.pow(D, 6)) / 720);

    const lon0 = ((zone - 1) * 6 - 180 + 3) * DEG2RAD;
    const lonRad =
      lon0 +
      (D -
        ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
        ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * WGS84_EP2 + 24 * T1 * T1) * Math.pow(D, 5)) / 120) /
        cosP;

    return { lat: latRad * RAD2DEG, lng: lonRad * RAD2DEG };
  }

  function latLngToUtm(lat, lng, forcedZone = null) {
    const zone = forcedZone || Math.floor((lng + 180) / 6) + 1;
    const hemi = lat >= 0 ? 'N' : 'S';
    const latRad = lat * DEG2RAD;
    const lonRad = lng * DEG2RAD;
    const lon0 = ((zone - 1) * 6 - 180 + 3) * DEG2RAD;

    const e2 = WGS84_E2;
    const e4 = e2 * e2;
    const e6 = e4 * e2;
    const sinP = Math.sin(latRad);
    const cosP = Math.cos(latRad);
    const tanP = Math.tan(latRad);

    const N = WGS84_A / Math.sqrt(1 - e2 * sinP * sinP);
    const T = tanP * tanP;
    const C = WGS84_EP2 * cosP * cosP;
    const A = cosP * (lonRad - lon0);

    const M =
      WGS84_A *
      ((1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * latRad -
        ((3 * e2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * latRad) +
        ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * latRad) -
        ((35 * e6) / 3072) * Math.sin(6 * latRad));

    const easting =
      UTM_K0 *
        N *
        (A +
          ((1 - T + C) * Math.pow(A, 3)) / 6 +
          ((5 - 18 * T + T * T + 72 * C - 58 * WGS84_EP2) * Math.pow(A, 5)) / 120) +
      500000.0;

    let northing =
      UTM_K0 *
      (M +
        N *
          tanP *
          ((A * A) / 2 +
            ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
            ((61 - 58 * T + T * T + 600 * C - 330 * WGS84_EP2) * Math.pow(A, 6)) / 720));
    if (hemi === 'S') northing += 10000000.0;

    return { easting, northing, zone, hemi };
  }

  /**
   * The UTM zone of the user's area. Drawings and .inp files with UTM coordinates do not say in which zone they lie, so the
   * zone the user chose last is taken for the next one; 44 N until then.
   */
  const ZONE_KEY = 'wl3_utm_zone_v1';
  let home = null;
  function cleanZone(zone, hemi) {
    const z = Math.round(Number(zone));
    return { zone: z >= 1 && z <= 60 ? z : 44, hemi: String(hemi || 'N').toUpperCase() === 'S' ? 'S' : 'N' };
  }
  function homeZone() {
    if (!home) {
      let kept = null;
      try { kept = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(ZONE_KEY) || 'null') : null; } catch (_) { /* no storage */ }
      home = cleanZone(kept && kept.zone, kept && kept.hemi);
    }
    return Object.assign({}, home);
  }
  function setHomeZone(zone, hemi) {
    home = cleanZone(zone, hemi);
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(ZONE_KEY, JSON.stringify(home)); } catch (_) { /* no storage */ }
    return Object.assign({}, home);
  }

  /**
   * Where the canvas lies in the drawing a network was read from: { k, x0, y0 } with drawing = (x0 + k x, y0 - k y), k in
   * metres per canvas unit; null when the nodes do not know their place there. The usual node decides, so that some nodes
   * moved by hand afterwards change nothing.
   */
  function drawingFrame(nodes) {
    const known = (nodes || []).filter((n) => Number.isFinite(n.worldX) && Number.isFinite(n.worldY) && Number.isFinite(n.x) && Number.isFinite(n.y));
    if (known.length < 2) return null;
    const mid = (list) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)];
    const inRow = known.slice().sort((a, b) => a.x + a.y - b.x - b.y), half = Math.floor(inRow.length / 2), ratios = [];
    for (let i = 0; i + half < inRow.length; i++) {
      const a = inRow[i], b = inRow[i + half], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > 1e-6) ratios.push(Math.hypot(a.worldX - b.worldX, a.worldY - b.worldY) / d);
    }
    const k = ratios.length ? mid(ratios) : 0;
    if (!(k > 0)) return null;
    const x0 = mid(known.map((n) => n.worldX - k * n.x)), y0 = mid(known.map((n) => n.worldY + k * n.y));
    const near = known.filter((n) => Math.hypot(x0 + k * n.x - n.worldX, y0 - k * n.y - n.worldY) <= Math.max(1, 2 * k)).length;
    return near >= known.length / 2 ? { k, x0, y0 } : null;
  }

  /**
   * Gives a network its true size: every length, and what is known of the size of its drawing, times `factor`. For networks
   * loaded from a drawing without a scale (settings.scaleUnknown), whose lengths are only those of the paper.
   */
  function scaleNetwork(network, factor) {
    const f = Number(factor), r = (v, d) => Number((v * f).toFixed(d));
    if (!network || !(f > 0) || !Number.isFinite(f)) return false;
    (network.links || []).forEach((l) => {
      if (l.type && l.type !== 'pipe') return;
      if (l.length > 0) l.length = Math.max(0.5, r(l.length, 2));
      if (l.geomLength > 0) l.geomLength = r(l.geomLength, 2);
    });
    (network.nodes || []).forEach((n) => { if (Number.isFinite(n.worldX) && Number.isFinite(n.worldY)) { n.worldX = r(n.worldX, 3); n.worldY = r(n.worldY, 3); } });
    (network.risingMains || []).forEach((m) => { if (m.lengthM > 0) m.lengthM = r(m.lengthM, 1); });
    new Set([network.geo, network.georef]).forEach((g) => { if (g && !g.locked && g.metersPerCanvasPx > 0) g.metersPerCanvasPx *= f; });
    network.settings = Object.assign({}, network.settings);
    if (network.settings.gridMeters > 0) network.settings.gridMeters = Math.max(1, Math.round(network.settings.gridMeters * f));
    delete network.settings.scaleUnknown;
    return true;
  }

  /** Do these ranges look like UTM metres (easting 100-900 km, northing 500-9500 km)? */
  function looksLikeUtm(minX, maxX, minY, maxY) {
    return minX > 100000 && maxX < 900000 && minY > 500000 && maxY < 9500000;
  }

  // Where a network without coordinates is put, so that it can be drawn over a map until its real place is given
  const ASSUMED = { lat: 25.3176, lng: 82.9739 };

  /** Is the place on earth that of the network, or only the assumed one? */
  function placeKnown(geo) {
    if (!geo || !geo.enabled) return false;
    if ((geo.mode || 'anchor') !== 'anchor' || geo.locked) return true;
    const at = (v, assumed) => v === undefined || v === null || Math.abs(Number(v) - assumed) < 1e-9;
    return !(at(geo.anchorLat, ASSUMED.lat) && at(geo.anchorLng, ASSUMED.lng) && !Number(geo.shiftEasting) && !Number(geo.shiftNorthing) && !Number(geo.rotationDeg));
  }

  /** The place of a network as the screen takes it. */
  function geoOf(network) {
    const g = network && network.georef && network.georef.enabled ? network.georef : createDefaultGeo(network);
    return Object.assign({}, g, { metersPerCanvasPx: g.metersPerCanvasPx || g.metersPerPixel || 1 });
  }

  /**
   * Build default georeference transform for a network (auto-detecting UTM DXF coords if present!)
   */
  function createDefaultGeo(network) {
    const nodes = (network && network.nodes) || [];
    // Check if network already carries DXF worldTransform metadata
    if (network && network.geo && network.geo.enabled) {
      return Object.assign({}, network.geo);
    }

    // Check if nodes carry UTM-like worldX / worldY (Easting 100k-900k, Northing 500k-9.5M)
    const sample = nodes.find((n) => typeof n.worldX === 'number' && typeof n.worldY === 'number');
    if (sample && sample.worldX > 100000 && sample.worldX < 900000 && sample.worldY > 500000 && sample.worldY < 9500000) {
      // Compute linear canvas <-> world mapping from two separated nodes
      let nA = sample;
      let nB = sample;
      let maxD = 0;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (typeof n.worldX !== 'number') continue;
        const d = Math.hypot(n.x - nA.x, n.y - nA.y);
        if (d > maxD) { maxD = d; nB = n; }
      }
      const scaleWPerPx = maxD > 1e-4 ? Math.hypot(nB.worldX - nA.worldX, nB.worldY - nA.worldY) / maxD : 1.0;
      return {
        enabled: true,
        mode: 'utm',
        zone: homeZone().zone,
        hemi: homeZone().hemi,
        canvasOriginX: nA.x,
        canvasOriginY: nA.y,
        worldOriginX: nA.worldX,
        worldOriginY: nA.worldY,
        metersPerCanvasPx: scaleWPerPx,
        shiftEasting: 0,
        shiftNorthing: 0,
        rotationDeg: 0
      };
    }

    // Sample and hand-drawn networks have no place of their own
    const gridM = (network && network.settings && network.settings.gridMeters) || 50;
    const mPerPx = gridM / 40.0; // GRID_PX = 40
    let cx = 450, cy = 240;
    if (nodes.length > 0) {
      cx = nodes.reduce((s, n) => s + n.x, 0) / nodes.length;
      cy = nodes.reduce((s, n) => s + n.y, 0) / nodes.length;
    }
    return {
      enabled: true,
      mode: 'anchor',
      anchorLat: ASSUMED.lat,
      anchorLng: ASSUMED.lng,
      canvasOriginX: cx,
      canvasOriginY: cy,
      metersPerCanvasPx: mPerPx,
      rotationDeg: 0,
      zone: 44,
      hemi: 'N',
      shiftEasting: 0,
      shiftNorthing: 0
    };
  }

  /**
   * Fit an exact 2-Point Helmert Similarity Transform (Canvas (x,y) -> Web Mercator (mx,my))
   * Maps Control Point 1 (cx1,cy1)->(lat1,lng1) and Control Point 2 (cx2,cy2)->(lat2,lng2) exactly!
   */
  function buildTwoPointGeo(cx1, cy1, lat1, lng1, cx2, cy2, lat2, lng2) {
    const m1 = latLngToMercator(lat1, lng1);
    const m2 = latLngToMercator(lat2, lng2);
    const dcx = cx2 - cx1;
    const dcy = cy2 - cy1; // Canvas Y goes DOWN
    const dmx = m2.x - m1.x;
    const dmy = m2.y - m1.y; // Mercator Y goes UP

    const cLen = Math.hypot(dcx, dcy);
    const mLen = Math.hypot(dmx, dmy);
    if (cLen < 1e-6 || mLen < 1e-6) return null;

    // In standard non-rotated orientation: dx_merc = s * dx_canvas, dy_merc = -s * dy_canvas
    const angC = Math.atan2(-dcy, dcx);
    const angM = Math.atan2(dmy, dmx);
    const rotRad = angM - angC;
    const mercScale = mLen / cLen;
    const cosLat = Math.cos(((lat1 + lat2) / 2) * DEG2RAD);

    return {
      enabled: true,
      mode: 'twopoint',
      cp1: { cx: cx1, cy: cy1, lat: lat1, lng: lng1 },
      cp2: { cx: cx2, cy: cy2, lat: lat2, lng: lng2 },
      canvasOriginX: cx1,
      canvasOriginY: cy1,
      mercOriginX: m1.x,
      mercOriginY: m1.y,
      mercPerCanvasPx: mercScale,
      metersPerCanvasPx: mercScale * cosLat,
      rotationDeg: rotRad * RAD2DEG,
      zone: Math.floor(((lng1 + lng2) / 2 + 180) / 6) + 1,
      hemi: (lat1 + lat2) / 2 >= 0 ? 'N' : 'S'
    };
  }

  /**
   * Convert WaterLite canvas (cx, cy) -> WGS84 { lat, lng, worldX, worldY, mx, my }
   */
  function canvasToGeo(cx, cy, geo) {
    if (!geo || !geo.enabled) return null;

    if (geo.mode === 'twopoint') {
      const dx = cx - geo.canvasOriginX;
      const dy = -(cy - geo.canvasOriginY); // Flip Y to North-up
      const rad = (geo.rotationDeg || 0) * DEG2RAD;
      const cosR = Math.cos(rad), sinR = Math.sin(rad);
      const s = geo.mercPerCanvasPx;
      const mx = geo.mercOriginX + s * (dx * cosR - dy * sinR);
      const my = geo.mercOriginY + s * (dx * sinR + dy * cosR);
      const ll = mercatorToLatLng(mx, my);
      const utm = latLngToUtm(ll.lat, ll.lng, geo.zone);
      return { lat: ll.lat, lng: ll.lng, mx, my, worldX: utm.easting, worldY: utm.northing };
    }

    const dx = cx - (geo.canvasOriginX || 0);
    const dy = -(cy - (geo.canvasOriginY || 0)); // Canvas Y down -> North up
    const rad = (geo.rotationDeg || 0) * DEG2RAD;
    const cosR = Math.cos(rad), sinR = Math.sin(rad);
    const rx = dx * cosR - dy * sinR;
    const ry = dx * sinR + dy * cosR;
    const mPerPx = geo.metersPerCanvasPx || 1.25;

    if (geo.mode === 'utm') {
      const easting = (geo.worldOriginX || 500000) + rx * mPerPx + (geo.shiftEasting || 0);
      const northing = (geo.worldOriginY || 2800000) + ry * mPerPx + (geo.shiftNorthing || 0);
      const ll = utmToLatLng(easting, northing, geo.zone || 44, geo.hemi || 'N');
      const m = latLngToMercator(ll.lat, ll.lng);
      return { lat: ll.lat, lng: ll.lng, mx: m.x, my: m.y, worldX: easting, worldY: northing };
    }

    // Default: 'anchor' mode (1-point Lat/Lng + Scale + Rotation)
    const anchorM = latLngToMercator(geo.anchorLat ?? 25.3176, geo.anchorLng ?? 82.9739);
    const cosLat = Math.max(Math.cos(((geo.anchorLat ?? 25.3176) * DEG2RAD)), 0.1);
    const mercPerM = 1.0 / cosLat;
    const mx = anchorM.x + (rx * mPerPx + (geo.shiftEasting || 0)) * mercPerM;
    const my = anchorM.y + (ry * mPerPx + (geo.shiftNorthing || 0)) * mercPerM;
    const ll = mercatorToLatLng(mx, my);
    const utm = latLngToUtm(ll.lat, ll.lng, geo.zone || null);
    return { lat: ll.lat, lng: ll.lng, mx, my, worldX: utm.easting, worldY: utm.northing };
  }

  /**
   * Inverse: Web Mercator (mx, my) -> WaterLite canvas (cx, cy)
   * Used to draw live map tiles directly in exact alignment behind the network!
   */
  function mercatorToCanvas(mx, my, geo) {
    if (!geo || !geo.enabled) return null;

    if (geo.mode === 'twopoint') {
      const dmx = (mx - geo.mercOriginX) / geo.mercPerCanvasPx;
      const dmy = (my - geo.mercOriginY) / geo.mercPerCanvasPx;
      const rad = -(geo.rotationDeg || 0) * DEG2RAD;
      const cosR = Math.cos(rad), sinR = Math.sin(rad);
      const dx = dmx * cosR - dmy * sinR;
      const dy = dmx * sinR + dmy * cosR;
      return { x: geo.canvasOriginX + dx, y: geo.canvasOriginY - dy };
    }

    const mPerPx = geo.metersPerCanvasPx || 1.25;
    const rad = -(geo.rotationDeg || 0) * DEG2RAD;
    const cosR = Math.cos(rad), sinR = Math.sin(rad);

    if (geo.mode === 'utm') {
      const ll = mercatorToLatLng(mx, my);
      const utm = latLngToUtm(ll.lat, ll.lng, geo.zone || 44);
      const rx = (utm.easting - (geo.worldOriginX || 500000) - (geo.shiftEasting || 0)) / mPerPx;
      const ry = (utm.northing - (geo.worldOriginY || 2800000) - (geo.shiftNorthing || 0)) / mPerPx;
      const dx = rx * cosR - ry * sinR;
      const dy = rx * sinR + ry * cosR;
      return { x: (geo.canvasOriginX || 0) + dx, y: (geo.canvasOriginY || 0) - dy };
    }

    const anchorM = latLngToMercator(geo.anchorLat ?? 25.3176, geo.anchorLng ?? 82.9739);
    const cosLat = Math.max(Math.cos(((geo.anchorLat ?? 25.3176) * DEG2RAD)), 0.1);
    const rx = ((mx - anchorM.x) * cosLat - (geo.shiftEasting || 0)) / mPerPx;
    const ry = ((my - anchorM.y) * cosLat - (geo.shiftNorthing || 0)) / mPerPx;
    const dx = rx * cosR - ry * sinR;
    const dy = rx * sinR + ry * cosR;
    return { x: (geo.canvasOriginX || 0) + dx, y: (geo.canvasOriginY || 0) - dy };
  }

  /**
   * Direct WGS84 (lat, lng) -> WaterLite canvas (x, y)
   */
  function geoToCanvas(lat, lng, geo) {
    if (!geo || !geo.enabled) return null;
    const m = latLngToMercator(lat, lng);
    return mercatorToCanvas(m.x, m.y, geo);
  }

  /**
   * Slippy Map Tile Helpers
   */
  function tileBoundsMercator(tx, ty, z) {
    const n = Math.pow(2, z);
    const tileSpan = (2 * MERC_MAX) / n;
    const minX = -MERC_MAX + tx * tileSpan;
    const maxX = minX + tileSpan;
    const maxY = MERC_MAX - ty * tileSpan;
    const minY = maxY - tileSpan;
    return { minX, maxX, minY, maxY };
  }

  function mercatorToTileXY(mx, my, z) {
    const n = Math.pow(2, z);
    const x = Math.floor(((mx + MERC_MAX) / (2 * MERC_MAX)) * n);
    const y = Math.floor(((MERC_MAX - my) / (2 * MERC_MAX)) * n);
    return {
      x: Math.max(0, Math.min(n - 1, x)),
      y: Math.max(0, Math.min(n - 1, y))
    };
  }

  function getTileUrl(basemapId, z, x, y) {
    const bm = BASEMAPS[basemapId];
    if (!bm || !bm.url) return null;
    return bm.url.replace('{z}', z).replace('{x}', x).replace('{y}', y);
  }

  return {
    BASEMAPS,
    latLngToMercator,
    mercatorToLatLng,
    utmToLatLng,
    latLngToUtm,
    createDefaultGeo, placeKnown, geoOf,
    homeZone, setHomeZone, looksLikeUtm, drawingFrame, scaleNetwork,
    buildTwoPointGeo,
    canvasToGeo,
    mercatorToCanvas,
    geoToCanvas,
    tileBoundsMercator,
    mercatorToTileXY,
    getTileUrl
  };
});
