/**
 * WaterLite v3.9.31 — Dual-Runtime GitHub Releases Updater (Tauri v2 + Offline Web)
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Updater = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const CURRENT_VERSION = '3.9.31';
  const REPO_OWNER = 'Aurobindoji';
  const REPO_NAME = 'WaterLite';
  const RELEASES_API_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
  const RELEASES_PAGE_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases`;
  const CACHE_TTL_MS = 5 * 60 * 1000;

  let cachedResult = null;
  let cachedAtMs = 0;

  function getTauriInvoke() {
    if (root.WL && root.WL.UI && typeof root.WL.UI.getTauriInvoke === 'function') {
      return root.WL.UI.getTauriInvoke();
    }
    if (typeof window !== 'undefined' && window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function') {
      return window.__TAURI__.core.invoke;
    }
    return null;
  }

  function cleanVersionStr(v) {
    return String(v == null ? '' : v).trim().replace(/^v/i, '');
  }

  function parseVersion(v) {
    const clean = cleanVersionStr(v);
    if (!clean) return [0, 0, 0];
    const parts = clean.split('.');
    return [0, 1, 2].map((idx) => {
      const seg = String(parts[idx] || '0').split(/[-+]/)[0].trim();
      const n = parseInt(seg, 10);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    });
  }

  function compareVersions(a, b) {
    const pa = parseVersion(a);
    const pb = parseVersion(b);
    for (let i = 0; i < 3; i++) {
      if (pa[i] > pb[i]) return 1;
      if (pa[i] < pb[i]) return -1;
    }
    return 0;
  }

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function pickReleaseAssets(assets) {
    let setup = null;
    let portable = null;
    const list = Array.isArray(assets) ? assets : [];
    for (let i = 0; i < list.length; i++) {
      const a = list[i] || {};
      const name = String(a.name || '');
      const url = String(a.browser_download_url || a.url || '');
      const lower = name.toLowerCase();
      if (!(lower.endsWith('.exe') || lower.endsWith('.zip')) || !/^https:\/\//i.test(url)) continue;
      const item = {
        name,
        url,
        size: Number.isFinite(Number(a.size)) ? Number(a.size) : null
      };
      if (!setup && lower.endsWith('.exe') && lower.includes('setup')) setup = item;
      else if (lower.includes('portable')) {
        if (!portable || (lower.endsWith('.zip') && !portable.name.toLowerCase().endsWith('.zip'))) {
          portable = item;
        }
      }
    }
    return { setup, portable };
  }

  function normalizeReleasePayload(raw, currentVersion, isPortableFallback) {
    const curVer = cleanVersionStr(currentVersion || CURRENT_VERSION) || CURRENT_VERSION;
    if (!raw || typeof raw !== 'object') {
      return {
        ok: false,
        currentVersion: curVer,
        latestVersion: null,
        updateAvailable: false,
        isPortable: Boolean(isPortableFallback),
        releaseName: null,
        releaseNotes: null,
        releaseUrl: RELEASES_PAGE_URL,
        publishedAt: null,
        setup: null,
        portable: null,
        error: 'Empty release response'
      };
    }

    // Rust Tauri check_app_update payload shape
    if ('current_version' in raw || 'update_available' in raw) {
      const latest = raw.latest_version ? cleanVersionStr(raw.latest_version) : null;
      const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : null);
      const sUrl = safeUrl(raw.setup_url);
      const pUrl = safeUrl(raw.portable_url);
      const setup = sUrl
        ? { name: raw.setup_name || 'WaterLite-Setup.exe', url: sUrl, size: raw.setup_size ?? null }
        : null;
      const portable = pUrl
        ? { name: raw.portable_name || 'WaterLite-Portable.zip', url: pUrl, size: raw.portable_size ?? null }
        : null;
      const cur = cleanVersionStr(raw.current_version || curVer) || curVer;
      const updateAvail = Boolean(raw.ok && latest && (raw.update_available || compareVersions(latest, cur) > 0));
      return {
        ok: Boolean(raw.ok),
        currentVersion: cur,
        latestVersion: latest,
        updateAvailable: updateAvail,
        isPortable: Boolean(raw.is_portable),
        releaseName: raw.release_name || (latest ? `WaterLite v${latest}` : null),
        releaseNotes: raw.release_notes || '',
        releaseUrl: raw.release_url || RELEASES_PAGE_URL,
        publishedAt: raw.published_at || null,
        setup,
        portable,
        error: raw.error || null
      };
    }

    // Standard GitHub REST API payload shape
    const tagClean = cleanVersionStr(raw.tag_name || raw.name || '');
    if (!tagClean) {
      return {
        ok: false,
        currentVersion: curVer,
        latestVersion: null,
        updateAvailable: false,
        isPortable: Boolean(isPortableFallback),
        releaseName: null,
        releaseNotes: null,
        releaseUrl: RELEASES_PAGE_URL,
        publishedAt: null,
        setup: null,
        portable: null,
        error: raw.message || 'Release tag missing'
      };
    }
    const picked = pickReleaseAssets(raw.assets);
    return {
      ok: true,
      currentVersion: curVer,
      latestVersion: tagClean,
      updateAvailable: compareVersions(tagClean, curVer) > 0,
      isPortable: Boolean(isPortableFallback),
      releaseName: raw.name || `WaterLite v${tagClean}`,
      releaseNotes: String(raw.body || '').slice(0, 4000),
      releaseUrl: raw.html_url || RELEASES_PAGE_URL,
      publishedAt: raw.published_at || null,
      setup: picked.setup,
      portable: picked.portable,
      error: null
    };
  }

  function getCachedResult() {
    return cachedResult;
  }

  async function checkForUpdates(opts) {
    const force = Boolean(opts && opts.force);
    const now = Date.now();
    if (!force && cachedResult && cachedResult.ok && (now - cachedAtMs) < CACHE_TTL_MS) {
      return cachedResult;
    }

    const offline = typeof globalThis !== 'undefined' && globalThis.WL && globalThis.WL.State && globalThis.WL.State.offlineReason ? globalThis.WL.State.offlineReason() : '';
    if (offline) return { ok: false, currentVersion: CURRENT_VERSION, latestVersion: null, updateAvailable: false, error: offline };
    const invoke = getTauriInvoke();
    if (invoke) {
      try {
        const res = await invoke('check_app_update');
        const norm = normalizeReleasePayload(res, CURRENT_VERSION, true);
        if (norm.ok) {
          cachedResult = norm;
          cachedAtMs = Date.now();
        }
        return norm;
      } catch (err) {
        return {
          ok: false,
          currentVersion: CURRENT_VERSION,
          latestVersion: null,
          updateAvailable: false,
          isPortable: true,
          releaseName: null,
          releaseNotes: null,
          releaseUrl: RELEASES_PAGE_URL,
          publishedAt: null,
          setup: null,
          portable: null,
          error: (err && err.message) ? err.message : String(err || 'Update check failed')
        };
      }
    }

    // Browser / offline file:// fallback using Fetch API
    if (typeof fetch !== 'function') {
      return {
        ok: false,
        currentVersion: CURRENT_VERSION,
        latestVersion: null,
        updateAvailable: false,
        isPortable: true,
        releaseName: null,
        releaseNotes: null,
        releaseUrl: RELEASES_PAGE_URL,
        publishedAt: null,
        setup: null,
        portable: null,
        error: 'Fetch API unavailable'
      };
    }

    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 12000) : null;
    try {
      const resp = await fetch(RELEASES_API_URL, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: ctrl ? ctrl.signal : undefined
      });
      if (!resp.ok) {
        throw new Error(`GitHub API HTTP ${resp.status}`);
      }
      const data = await resp.json();
      const norm = normalizeReleasePayload(data, CURRENT_VERSION, true);
      if (norm.ok) {
        cachedResult = norm;
        cachedAtMs = Date.now();
      }
      return norm;
    } catch (err) {
      return {
        ok: false,
        currentVersion: CURRENT_VERSION,
        latestVersion: null,
        updateAvailable: false,
        isPortable: true,
        releaseName: null,
        releaseNotes: null,
        releaseUrl: RELEASES_PAGE_URL,
        publishedAt: null,
        setup: null,
        portable: null,
        error: (err && err.name === 'AbortError')
          ? 'Request timed out'
          : ((err && err.message) ? err.message : String(err || 'Network error'))
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function getTauriListen() {
    const t = typeof window !== 'undefined' ? window.__TAURI__ : null;
    if (t && t.event && typeof t.event.listen === 'function') return t.event.listen;
    return null;
  }

  async function downloadUpdate(opts) {
    const url = opts && opts.url ? String(opts.url) : '';
    const filename = opts && opts.filename ? String(opts.filename) : 'WaterLite-Update.exe';
    const launch = Boolean(opts && opts.launch);
    const onProgress = opts && typeof opts.onProgress === 'function' ? opts.onProgress : null;
    if (!url) return { ok: false, path: null, launched: false, error: 'Missing download URL' };
    const offline = typeof globalThis !== 'undefined' && globalThis.WL && globalThis.WL.State && globalThis.WL.State.offlineReason ? globalThis.WL.State.offlineReason() : '';
    if (offline) return { ok: false, path: null, launched: false, error: offline };

    const invoke = getTauriInvoke();
    if (invoke) {
      let unlisten = null;
      const listen = getTauriListen();
      if (listen && onProgress) {
        try {
          unlisten = await listen('update-download-progress', (ev) => {
            if (ev && ev.payload) onProgress(ev.payload);
          });
        } catch (_) { /* ignore */ }
      }
      try {
        return await invoke('download_and_install_update', { url, filename, launch });
      } catch (err) {
        return {
          ok: false,
          path: null,
          launched: false,
          error: (err && err.message) ? err.message : String(err || 'Download failed')
        };
      } finally {
        if (typeof unlisten === 'function') {
          try { unlisten(); } catch (_) { /* ignore */ }
        }
      }
    }

    if (typeof document !== 'undefined') {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { if (a.parentNode) a.parentNode.removeChild(a); }, 1000);
      return { ok: true, path: null, launched: false, error: null };
    }
    return { ok: false, path: null, launched: false, error: 'Browser download unavailable' };
  }

  async function openReleasePage(url) {
    const target = (url && /^https:\/\/github\.com\/Aurobindoji\/WaterLite(\/|$)/i.test(url))
      ? url
      : RELEASES_PAGE_URL;
    const invoke = getTauriInvoke();
    if (invoke) {
      try {
        return await invoke('open_external_url', { url: target });
      } catch (err) {
        return { ok: false, error: (err && err.message) ? err.message : String(err) };
      }
    }
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(target, '_blank', 'noopener,noreferrer');
      return { ok: true };
    }
    return { ok: false, error: 'Cannot open external URL' };
  }

  async function cancelUpdateDownload() {
    const invoke = getTauriInvoke();
    if (!invoke) return { ok: false };
    try {
      return await invoke('cancel_update_download');
    } catch (err) {
      return { ok: false, error: (err && err.message) ? err.message : String(err) };
    }
  }

  return {
    CURRENT_VERSION,
    REPO_OWNER,
    REPO_NAME,
    RELEASES_API_URL,
    RELEASES_PAGE_URL,
    parseVersion,
    compareVersions,
    formatBytes,
    pickReleaseAssets,
    normalizeReleasePayload,
    getCachedResult,
    checkForUpdates,
    downloadUpdate,
    cancelUpdateDownload,
    openReleasePage
  };
});
