/**
 * WaterLite v2 Core Utilities — Strict XSS Escaping, Formatting & Safe Sanitization
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WaterLiteCore = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ESC_MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  };

  function escHtml(val) {
    if (val === null || val === undefined) return '';
    return String(val).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
  }

  function fmt(v, digits = 2) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    return Number(v).toFixed(digits);
  }

  function fmtHour(h) {
    return `${String(Math.max(0, Math.min(23, Number(h) || 0))).padStart(2, '0')}:00`;
  }

  function safeFilename(name, fallback = 'waterlite-network') {
    const clean = String(name || fallback)
      .toLowerCase()
      .replace(/[^a-z0-9\u0900-\u097f_-]+/gi, '-')
      .replace(/^-+|-+$/g, '');
    return clean || fallback;
  }

  function clone(obj) {
    if (typeof structuredClone === 'function') {
      try { return structuredClone(obj); } catch (_) { /* fallback below */ }
    }
    return JSON.parse(JSON.stringify(obj));
  }

  /**
   * High-speed O(1) Spatial Grid Index for 50,000+ node/link viewport culling & hit-testing
   */
  class SpatialViewportIndex {
    constructor() {
      this.cellSize = 120;
      this.nodeCells = new Map();
      this.linkCells = new Map();
      this.nodeMap = new Map();
      this.linkMap = new Map();
      this._version = -1;
      this._refNodes = null;
      this._refLinks = null;
      this._nodeCount = -1;
      this._linkCount = -1;
    }

    _key(cx, cy) {
      return `${cx},${cy}`;
    }

    invalidate() {
      this._version = -1;
    }

    ensure(network, versionToken) {
      if (!network) return;
      const nodes = network.nodes || [];
      const links = network.links || [];
      if (
        this._version === versionToken &&
        this._refNodes === nodes &&
        this._refLinks === links &&
        this._nodeCount === nodes.length &&
        this._linkCount === links.length
      ) {
        return;
      }

      this.nodeCells.clear();
      this.linkCells.clear();
      this.nodeMap.clear();
      this.linkMap.clear();

      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        this.nodeMap.set(n.id, n);
        if (n.x < minX) minX = n.x; if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y; if (n.y > maxY) maxY = n.y;
      }

      const span = Math.max(maxX - minX, maxY - minY, 200);
      // Target ~35-50 grid cells across the network extent for O(1) queries at every scale
      const targetCells = Math.max(12, Math.min(90, Math.round(Math.sqrt(Math.max(nodes.length, 1)) * 0.7)));
      this.cellSize = Math.max(20, span / targetCells);
      const invCell = 1 / this.cellSize;

      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const k = this._key(Math.floor(n.x * invCell), Math.floor(n.y * invCell));
        let bucket = this.nodeCells.get(k);
        if (!bucket) { bucket = []; this.nodeCells.set(k, bucket); }
        bucket.push(n);
      }

      for (let i = 0; i < links.length; i++) {
        const l = links[i];
        this.linkMap.set(l.id, l);
        const a = this.nodeMap.get(l.from);
        const b = this.nodeMap.get(l.to);
        if (!a || !b) continue;
        let lMinX = Math.min(a.x, b.x), lMaxX = Math.max(a.x, b.x);
        let lMinY = Math.min(a.y, b.y), lMaxY = Math.max(a.y, b.y);
        if (l.vertices && l.vertices.length > 2) {
          for (let v = 1; v < l.vertices.length - 1; v++) {
            const p = l.vertices[v];
            if (p.x < lMinX) lMinX = p.x; if (p.x > lMaxX) lMaxX = p.x;
            if (p.y < lMinY) lMinY = p.y; if (p.y > lMaxY) lMaxY = p.y;
          }
        }
        l._bbox = { minX: lMinX, maxX: lMaxX, minY: lMinY, maxY: lMaxY };

        const cx0 = Math.floor(lMinX * invCell);
        const cx1 = Math.floor(lMaxX * invCell);
        const cy0 = Math.floor(lMinY * invCell);
        const cy1 = Math.floor(lMaxY * invCell);
        // Clamp giant outlier links so a single spanning pipe doesn't flood thousands of cells
        const maxSpan = 16;
        const stepX = (cx1 - cx0) > maxSpan ? Math.ceil((cx1 - cx0) / maxSpan) : 1;
        const stepY = (cy1 - cy0) > maxSpan ? Math.ceil((cy1 - cy0) / maxSpan) : 1;
        for (let cx = cx0; cx <= cx1; cx += stepX) {
          for (let cy = cy0; cy <= cy1; cy += stepY) {
            const k = this._key(cx, cy);
            let bucket = this.linkCells.get(k);
            if (!bucket) { bucket = []; this.linkCells.set(k, bucket); }
            bucket.push(l);
          }
        }
      }

      this._version = versionToken;
      this._refNodes = nodes;
      this._refLinks = links;
      this._nodeCount = nodes.length;
      this._linkCount = links.length;
    }

    getNode(id) {
      return this.nodeMap.get(id) || null;
    }

    getLink(id) {
      return this.linkMap.get(id) || null;
    }

    queryNodesInRect(minX, minY, maxX, maxY, fallbackNodes) {
      const invCell = 1 / this.cellSize;
      const cx0 = Math.floor(minX * invCell);
      const cx1 = Math.floor(maxX * invCell);
      const cy0 = Math.floor(minY * invCell);
      const cy1 = Math.floor(maxY * invCell);
      if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 1200 && fallbackNodes) {
        const out = [];
        for (let i = 0; i < fallbackNodes.length; i++) {
          const n = fallbackNodes[i];
          if (n.x >= minX && n.x <= maxX && n.y >= minY && n.y <= maxY) out.push(n);
        }
        return out;
      }
      const out = [];
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let cy = cy0; cy <= cy1; cy++) {
          const bucket = this.nodeCells.get(this._key(cx, cy));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const n = bucket[i];
            if (n.x >= minX && n.x <= maxX && n.y >= minY && n.y <= maxY) out.push(n);
          }
        }
      }
      return out;
    }

    queryLinksInRect(minX, minY, maxX, maxY, fallbackLinks) {
      const invCell = 1 / this.cellSize;
      const cx0 = Math.floor(minX * invCell);
      const cx1 = Math.floor(maxX * invCell);
      const cy0 = Math.floor(minY * invCell);
      const cy1 = Math.floor(maxY * invCell);
      if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 1200 && fallbackLinks) {
        const out = [];
        for (let i = 0; i < fallbackLinks.length; i++) {
          const l = fallbackLinks[i];
          const b = l._bbox;
          if (b && b.maxX >= minX && b.minX <= maxX && b.maxY >= minY && b.minY <= maxY) out.push(l);
        }
        return out;
      }
      const seen = new Set();
      const out = [];
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let cy = cy0; cy <= cy1; cy++) {
          const bucket = this.linkCells.get(this._key(cx, cy));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const l = bucket[i];
            if (seen.has(l.id)) continue;
            seen.add(l.id);
            const b = l._bbox;
            if (b && b.maxX >= minX && b.minX <= maxX && b.maxY >= minY && b.minY <= maxY) out.push(l);
          }
        }
      }
      return out;
    }
  }

  /**
   * Auto-Save & Crash Recovery Engine (IndexedDB snapshot of active project)
   */
  const RECOVERY_DB = 'WaterLiteProjectStore';
  const RECOVERY_STORE = 'autosave';
  let _recDbPromise = null;

  function openRecoveryDB() {
    if (typeof indexedDB === 'undefined' || !indexedDB) return Promise.resolve(null);
    if (_recDbPromise) return _recDbPromise;
    _recDbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(RECOVERY_DB, 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(RECOVERY_STORE)) {
            db.createObjectStore(RECOVERY_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => { _recDbPromise = null; resolve(null); };
      } catch (_) {
        _recDbPromise = null;
        resolve(null);
      }
    });
    return _recDbPromise;
  }

  async function saveRecoverySnapshot(network, meta = {}) {
    const db = await openRecoveryDB();
    if (!db || !network) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(RECOVERY_STORE, 'readwrite');
        tx.objectStore(RECOVERY_STORE).put({
          id: 'latest',
          savedAt: Date.now(),
          nodeCount: (network.nodes || []).length,
          linkCount: (network.links || []).length,
          name: network.name || 'WaterLite Network',
          meta,
          network
        });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  async function loadRecoverySnapshot() {
    const db = await openRecoveryDB();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(RECOVERY_STORE, 'readonly');
        const req = tx.objectStore(RECOVERY_STORE).get('latest');
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function clearRecoverySnapshot() {
    const db = await openRecoveryDB();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(RECOVERY_STORE, 'readwrite');
        tx.objectStore(RECOVERY_STORE).delete('latest');
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  return {
    escHtml,
    fmt,
    fmtHour,
    safeFilename,
    clone,
    SpatialViewportIndex,
    saveRecoverySnapshot,
    loadRecoverySnapshot,
    clearRecoverySnapshot
  };
});
