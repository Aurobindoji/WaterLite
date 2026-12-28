/**
 * WaterLite Offline Map Engine (IndexedDB Tile Cache + Area Downloader + .wlmap Pack Import/Export)
 * Allows WaterLite to run 100% offline with cached Satellite (without markings) or Hybrid/Road/OSM (with markings) tiles.
 */
(function (root, factory) {
  const Geo = (root.WL && root.WL.Geo) || root.WaterLiteGeo || (typeof require === 'function' ? require('./geo.js') : null);
  const api = factory(Geo);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.OfflineMap = api;
  root.WaterLiteOfflineMap = api;
})(typeof self !== 'undefined' ? self : this, function (Geo) {
  'use strict';

  const DB_NAME = 'WaterLiteOfflineMaps';
  const DB_VERSION = 1;
  const STORE_NAME = 'tiles';
  const MAX_BATCH_TILES = 1500;

  let _dbPromise = null;
  const _knownKeys = new Set();
  let _keysSynced = false;
  let _syncPromise = null;

  function isIndexedDBAvailable() {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  }

  function syncKnownKeys() {
    if (!isIndexedDBAvailable()) return Promise.resolve(_knownKeys);
    if (_keysSynced) return Promise.resolve(_knownKeys);
    if (_syncPromise) return _syncPromise;
    _syncPromise = openDB().then((db) => {
      if (!db) return _knownKeys;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).getAllKeys();
          req.onsuccess = () => {
            const keys = req.result || [];
            for (let i = 0; i < keys.length; i++) _knownKeys.add(keys[i]);
            _keysSynced = true;
            resolve(_knownKeys);
          };
          req.onerror = () => resolve(_knownKeys);
        } catch (_) {
          resolve(_knownKeys);
        }
      });
    });
    return _syncPromise;
  }

  function hasCachedKey(basemapId, z, x, y) {
    return _knownKeys.has(makeTileKey(basemapId, z, x, y));
  }

  function openDB() {
    if (!isIndexedDBAvailable()) return Promise.resolve(null);
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise((resolve, reject) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
            store.createIndex('basemap', 'basemap', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          _dbPromise = null;
          reject(req.error);
        };
      } catch (err) {
        _dbPromise = null;
        resolve(null);
      }
    });
    return _dbPromise;
  }

  function makeTileKey(basemapId, z, x, y) {
    return `${basemapId}/${z}/${x}/${y}`;
  }

  async function getTileBlob(basemapId, z, x, y) {
    const db = await openDB();
    if (!db) return null;
    const key = makeTileKey(basemapId, z, x, y);
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result ? req.result.blob : null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function putTileBlob(basemapId, z, x, y, blob) {
    const db = await openDB();
    if (!db || !blob) return false;
    const key = makeTileKey(basemapId, z, x, y);
    const size = blob.size || 0;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({
          key,
          basemap: basemapId,
          z,
          x,
          y,
          blob,
          size,
          savedAt: Date.now()
        });
        tx.oncomplete = () => {
          _knownKeys.add(key);
          resolve(true);
        };
        tx.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  async function getCacheStats() {
    const db = await openDB();
    if (!db) return { count: 0, totalBytes: 0, byBasemap: {} };
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const stats = { count: 0, totalBytes: 0, byBasemap: {} };
        const req = store.openCursor();
        req.onsuccess = (e) => {
          const cursor = e.target.result;
          if (cursor) {
            const val = cursor.value;
            const sz = val.size || (val.blob && val.blob.size) || 0;
            stats.count++;
            stats.totalBytes += sz;
            const bm = val.basemap || 'unknown';
            if (!stats.byBasemap[bm]) stats.byBasemap[bm] = { count: 0, bytes: 0 };
            stats.byBasemap[bm].count++;
            stats.byBasemap[bm].bytes += sz;
            cursor.continue();
          } else {
            resolve(stats);
          }
        };
        req.onerror = () => resolve(stats);
      } catch (_) {
        resolve({ count: 0, totalBytes: 0, byBasemap: {} });
      }
    });
  }

  async function clearCache(basemapId = null) {
    const db = await openDB();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        if (!basemapId) {
          store.clear();
        } else {
          const idx = store.index('basemap');
          const req = idx.openKeyCursor(IDBKeyRange.only(basemapId));
          req.onsuccess = (e) => {
            const cursor = e.target.result;
            if (cursor) {
              store.delete(cursor.primaryKey);
              cursor.continue();
            }
          };
        }
        tx.oncomplete = () => {
          if (!basemapId) {
            _knownKeys.clear();
          } else {
            const prefix = `${basemapId}/`;
            _knownKeys.forEach((k) => { if (k.startsWith(prefix)) _knownKeys.delete(k); });
          }
          resolve(true);
        };
        tx.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  /**
   * Compute slippy tile coordinates covering a Mercator bounding box across [minZoom..maxZoom]
   */
  function computeTileList(basemapId, mercBounds, minZoom, maxZoom) {
    if (!Geo || !mercBounds) return [];
    const bm = Geo.BASEMAPS[basemapId];
    if (!bm || !bm.url) return [];
    const maxAllowedZ = bm.maxZoom || 19;
    const z0 = Math.max(2, Math.min(maxAllowedZ, Math.floor(minZoom)));
    const z1 = Math.max(z0, Math.min(maxAllowedZ, Math.floor(maxZoom)));
    const tiles = [];

    for (let z = z0; z <= z1; z++) {
      const tl = Geo.mercatorToTileXY(mercBounds.minMx, mercBounds.maxMy, z);
      const br = Geo.mercatorToTileXY(mercBounds.maxMx, mercBounds.minMy, z);
      const xMin = Math.min(tl.x, br.x);
      const xMax = Math.max(tl.x, br.x);
      const yMin = Math.min(tl.y, br.y);
      const yMax = Math.max(tl.y, br.y);
      for (let x = xMin; x <= xMax; x++) {
        for (let y = yMin; y <= yMax; y++) {
          tiles.push({ basemapId, z, x, y });
          if (tiles.length > MAX_BATCH_TILES) return tiles;
        }
      }
    }
    return tiles;
  }

  /**
   * Estimate tile count and approximate download size (MB) without enumerating huge arrays
   */
  function estimateTileBatch(basemapId, mercBounds, minZoom, maxZoom) {
    if (!Geo || !mercBounds) return { count: 0, estMb: 0, capped: false };
    const bm = Geo.BASEMAPS[basemapId];
    if (!bm || !bm.url) return { count: 0, estMb: 0, capped: false };
    const maxAllowedZ = bm.maxZoom || 19;
    const z0 = Math.max(2, Math.min(maxAllowedZ, Math.floor(minZoom)));
    const z1 = Math.max(z0, Math.min(maxAllowedZ, Math.floor(maxZoom)));
    let count = 0;
    for (let z = z0; z <= z1; z++) {
      const tl = Geo.mercatorToTileXY(mercBounds.minMx, mercBounds.maxMy, z);
      const br = Geo.mercatorToTileXY(mercBounds.maxMx, mercBounds.minMy, z);
      count += (Math.abs(br.x - tl.x) + 1) * (Math.abs(br.y - tl.y) + 1);
    }
    const avgKb = basemapId.includes('sat') || basemapId.includes('hybrid') ? 32 : 22;
    return {
      count,
      estMb: (count * avgKb) / 1024,
      capped: count > MAX_BATCH_TILES,
      maxAllowed: MAX_BATCH_TILES
    };
  }

  /**
   * Fetch a tile cleanly using Tauri v2's allowlisted secure IPC proxy when available,
   * or standard CORS fetch in a web browser.
   */
  async function fetchTileBlobSafe(url, signal = null) {
    const offline = typeof globalThis !== 'undefined' && globalThis.WL && globalThis.WL.State && globalThis.WL.State.offlineReason ? globalThis.WL.State.offlineReason() : '';
    if (offline) throw new Error(offline);
    const invoke = (typeof window !== 'undefined' && window.WL && window.WL.UI && window.WL.UI.getTauriInvoke)
      ? window.WL.UI.getTauriInvoke()
      : (typeof window !== 'undefined' && window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function'
        ? window.__TAURI__.core.invoke : null);
    if (invoke) {
      const res = await invoke('fetch_tile_bytes', { url });
      if (!res || !res.ok || !res.bytes) throw new Error((res && res.error) || 'Tauri tile fetch failed');
      return new Blob([new Uint8Array(res.bytes)], { type: res.mime || 'image/png' });
    }
    const resp = await fetch(url, { mode: 'cors', signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.blob();
  }

  /**
   * Download all tiles in list into IndexedDB with bounded concurrency and progress callback
   */
  async function downloadTiles(tiles, { concurrency = 6, onProgress = null, signal = null } = {}) {
    const list = tiles.slice(0, MAX_BATCH_TILES);
    const total = list.length;
    let done = 0;
    let downloaded = 0;
    let skipped = 0;
    let failed = 0;
    let bytes = 0;
    let cursor = 0;

    async function worker() {
      while (cursor < total) {
        if (signal && signal.aborted) break;
        const item = list[cursor++];
        const existing = await getTileBlob(item.basemapId, item.z, item.x, item.y);
        if (existing) {
          skipped++;
          bytes += existing.size || 0;
        } else {
          const url = Geo.getTileUrl(item.basemapId, item.z, item.x, item.y);
          try {
            const blob = await fetchTileBlobSafe(url, signal);
            await putTileBlob(item.basemapId, item.z, item.x, item.y, blob);
            downloaded++;
            bytes += blob.size || 0;
          } catch (err) {
            if (signal && signal.aborted) break;
            failed++;
          }
        }
        done++;
        if (onProgress) {
          onProgress({ done, total, downloaded, skipped, failed, bytes });
        }
      }
    }

    const workers = [];
    const nWorkers = Math.min(concurrency, Math.max(1, total));
    for (let i = 0; i < nWorkers; i++) workers.push(worker());
    await Promise.all(workers);
    return { done, total, downloaded, skipped, failed, bytes, aborted: Boolean(signal && signal.aborted) };
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = String(reader.result || '');
        const idx = res.indexOf(',');
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  function base64ToBlob(b64, mime = 'image/png') {
    const bin = atob(b64);
    const len = bin.length;
    const arr = new Uint8Array(len);
    for (let i = 0; i < len; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  /**
   * Serialize all cached tiles (or a single basemap) into a portable JSON pack (.wlmap)
   */
  async function exportOfflinePack(basemapFilter = null) {
    const db = await openDB();
    if (!db) throw new Error('IndexedDB unavailable');
    const records = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });

    const filtered = basemapFilter ? records.filter((r) => r.basemap === basemapFilter) : records;
    const packedTiles = [];
    for (let i = 0; i < filtered.length; i++) {
      const r = filtered[i];
      if (!r.blob) continue;
      const b64 = await blobToBase64(r.blob);
      packedTiles.push({
        basemap: r.basemap,
        z: r.z,
        x: r.x,
        y: r.y,
        type: r.blob.type || 'image/png',
        data: b64
      });
    }
    return JSON.stringify({
      format: 'waterlite-offline-map-pack',
      version: 1,
      exportedAt: new Date().toISOString(),
      tileCount: packedTiles.length,
      tiles: packedTiles
    });
  }

  /**
   * Import a portable .wlmap pack JSON string directly into IndexedDB
   */
  async function importOfflinePack(jsonText) {
    const parsed = JSON.parse(jsonText);
    if (!parsed || parsed.format !== 'waterlite-offline-map-pack' || !Array.isArray(parsed.tiles)) {
      throw new Error('Invalid .wlmap offline map pack file');
    }
    let imported = 0;
    for (let i = 0; i < parsed.tiles.length; i++) {
      const item = parsed.tiles[i];
      if (!item.basemap || !item.data) continue;
      const blob = base64ToBlob(item.data, item.type || 'image/png');
      const ok = await putTileBlob(item.basemap, item.z, item.x, item.y, blob);
      if (ok) imported++;
    }
    return { imported, total: parsed.tiles.length };
  }

  return {
    MAX_BATCH_TILES,
    isIndexedDBAvailable,
    syncKnownKeys,
    hasCachedKey,
    makeTileKey,
    getTileBlob,
    putTileBlob,
    getCacheStats,
    clearCache,
    computeTileList,
    estimateTileBatch,
    fetchTileBlobSafe,
    downloadTiles,
    exportOfflinePack,
    importOfflinePack
  };
});
