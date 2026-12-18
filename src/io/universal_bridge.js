/**
 * WaterLite Universal v4 Extractor Bridge (Tauri Sidecar + Universal Exporters + 5-Gate Certification UI)
 * Connects WaterLite's DXF/PDF Import Studio to the sovereign Python Universal v4 Engine (`universal_extractor/`),
 * while providing pure-JS EPANET .inp / SWMM .inp / GeoJSON export fallbacks even in standalone browser mode.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Universal = api;
  root.WaterLiteUniversal = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  let _cachedStatus = null;

  function getTauriInvoke() {
    const t = typeof window !== 'undefined' ? window.__TAURI__ : null;
    if (t && t.core && typeof t.core.invoke === 'function') return t.core.invoke;
    if (t && typeof t.invoke === 'function') return t.invoke;
    return null;
  }

  function isTauri() {
    return Boolean(getTauriInvoke());
  }

  function uint8ToBase64(bytes) {
    const CHUNK = 0x8000;
    const parts = [];
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
      parts.push(String.fromCharCode.apply(null, sub));
    }
    return btoa(parts.join(''));
  }

  async function checkAvailable(force = false) {
    if (_cachedStatus && !force) return _cachedStatus;
    const invoke = getTauriInvoke();
    if (!invoke) {
      _cachedStatus = { ok: false, available: false, mode: 'browser', ocrAvailable: false };
      return _cachedStatus;
    }
    try {
      const res = await invoke('check_universal_extractor');
      let parsed = null;
      if (res && res.status_json) {
        try { parsed = JSON.parse(res.status_json); } catch (_) { /* ignore */ }
      }
      _cachedStatus = {
        ok: Boolean(res && res.ok),
        available: Boolean(res && res.available),
        mode: (res && res.mode) || 'python',
        python: parsed && parsed.python,
        ocrAvailable: Boolean(parsed && parsed.ocr && parsed.ocr.available),
        ocrHint: parsed && parsed.ocr && parsed.ocr.installHint,
        error: res && res.error
      };
    } catch (e) {
      _cachedStatus = { ok: false, available: false, mode: 'error', error: String(e && e.message || e) };
    }
    return _cachedStatus;
  }

  /**
   * Hydrate the `_adj` adjacency Map on a JSON-deserialized WaterLite `extracted` payload
   * so `dxf_finalize.js` (`applyFinalizeOptions`, `toWaterLiteNetwork`, `detectSimilarClusters`) works seamlessly!
   */
  function hydrateExtracted(wlExt) {
    const adj = new Map();
    const nodes = wlExt.nodes || [];
    const links = wlExt.links || [];
    for (let i = 0; i < nodes.length; i++) {
      adj.set(nodes[i].id, []);
    }
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      if (adj.has(l.from)) adj.get(l.from).push({ to: l.to, link: l });
      if (adj.has(l.to)) adj.get(l.to).push({ to: l.from, link: l });
    }
    wlExt._adj = adj;
    return wlExt;
  }

  /**
   * Run Universal v4 Extraction via Tauri Rust sidecar on raw file bytes (PDF or DXF).
   */
  async function extractFile(filename, uint8Bytes, opts = {}) {
    const invoke = getTauriInvoke();
    if (!invoke) {
      return { ok: false, error: 'Universal v4 Sidecar requires WaterLite Desktop (Tauri).' };
    }
    const bytes_b64 = uint8ToBase64(uint8Bytes);
    const res = await invoke('run_universal_extract', {
      filename,
      bytesB64: bytes_b64,
      pageIndex: opts.pageIndex || 0,
      domain: opts.domain || 'auto',
      ocrMode: opts.ocrMode || 'auto'
    });
    if (!res || !res.ok || !res.waterlite_json) {
      return { ok: false, error: (res && res.error) || 'Universal v4 extraction failed.' };
    }
    const wlExt = hydrateExtracted(JSON.parse(res.waterlite_json));
    wlExt._u4Artifacts = {
      qaHtmlPath: res.qa_html_path || null,
      epanetPath: res.epanet_path || null,
      swmmPath: res.swmm_path || null,
      cleanDxfPath: res.clean_dxf_path || null,
      geojsonPath: res.geojson_path || null,
      sourcePdfPath: res.source_pdf_path || null,
      pipImageDataUrl: res.pip_image_data_url || null
    };
    if (typeof window !== 'undefined' && window.WaterLiteDXF && window.WaterLiteDXF.applyFinalizeOptions) {
      window.WaterLiteDXF.applyFinalizeOptions(wlExt, wlExt.recommended || {});
    }
    if (wlExt.stats && wlExt.certification && typeof wlExt.certification.overallScore === 'number') {
      wlExt.stats.healthScore = Math.round(wlExt.certification.overallScore);
    }
    return { ok: true, extracted: wlExt };
  }

  async function openQaOverlay(qaHtmlPath) {
    const invoke = getTauriInvoke();
    if (!invoke || !qaHtmlPath) return { ok: false, error: 'QA HTML not available' };
    return invoke('open_local_qa_report', { path: qaHtmlPath });
  }

  async function saveSessionArtifact(srcPath, filename) {
    const invoke = getTauriInvoke();
    if (!invoke || !srcPath) return { ok: false, error: 'Artifact not available' };
    return invoke('save_session_artifact', { srcPath, filename });
  }

  async function renderPdfTile(opts) {
    const invoke = getTauriInvoke();
    if (!invoke || !opts || !opts.pdfPath) return { ok: false, error: 'PDF tile renderer unavailable' };
    try {
      const res = await invoke('render_u4_pdf_tile', {
        pdfPath: opts.pdfPath,
        pageIndex: opts.pageIndex || 0,
        x0: Number(opts.x0) || 0,
        y0: Number(opts.y0) || 0,
        x1: Number(opts.x1) || 100,
        y1: Number(opts.y1) || 100,
        width: Math.round(opts.width || 960),
        height: Math.round(opts.height || 700)
      });
      if (!res || !res.ok || !res.data_url) return { ok: false, error: (res && res.error) || 'Tile failed' };
      return {
        ok: true,
        dataUrl: res.data_url,
        clip: res.clip || null,
        width: res.width || 0,
        height: res.height || 0
      };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  // --- Pure-JS Fallback Exporters (work in browser mode OR when exporting filtered component!) ---
  function _safeId(raw, fallback) {
    const s = String(raw || '').trim().replace(/\s+/g, '_').replace(/[^A-Za-z0-9_\-.]/g, '');
    return s || fallback;
  }

  function _uniqueIds(items, prefix) {
    const used = new Set();
    return items.map((it, i) => {
      const base = _safeId(it.label || it.id, `${prefix}${i + 1}`);
      let cand = base, k = 2;
      while (used.has(cand)) cand = `${base}_${k++}`;
      used.add(cand);
      return cand;
    });
  }

  function exportEpanetInpJS(extracted, compIndex = 0) {
    const nodes = compIndex > 0 ? extracted.nodes.filter((n) => n.component === compIndex) : extracted.nodes;
    const links = compIndex > 0 ? extracted.links.filter((l) => l.component === compIndex) : extracted.links;
    const defGl = (extracted.finalizeChoices && extracted.finalizeChoices.defaultGlValue) || 100;
    const nIds = _uniqueIds(nodes, 'J');
    const lIds = _uniqueIds(links, 'P');
    const idMap = new Map();
    nodes.forEach((n, i) => idMap.set(n.id, nIds[i]));

    const out = ['[TITLE]', 'WaterLite Universal v4 Network', '', '[JUNCTIONS]', ';ID Elev Demand Pattern'];
    const tanks = [], resv = [];
    nodes.forEach((n, i) => {
      const gl = n.gl !== null && n.gl !== undefined ? n.gl : defGl;
      if (n.type === 'tank') tanks.push([nIds[i], gl]);
      else if (n.type === 'reservoir') resv.push([nIds[i], gl + 20]);
      else out.push(`${nIds[i]} ${Number(gl).toFixed(3)} ${Number(n.demand || 0).toFixed(3)} ;`);
    });
    out.push('', '[RESERVOIRS]', ';ID Head Pattern');
    resv.forEach(([id, h]) => out.push(`${id} ${Number(h).toFixed(3)} ;`));
    out.push('', '[TANKS]', ';ID Elev InitLvl MinLvl MaxLvl Dia MinVol');
    tanks.forEach(([id, gl]) => out.push(`${id} ${(Number(gl) + 15).toFixed(3)} 4.0 0.5 6.0 12.0 0 ;`));
    out.push('', '[PIPES]', ';ID Node1 Node2 Length Diameter Roughness MinorLoss Status');
    links.forEach((l, i) => {
      const u = idMap.get(l.from), v = idMap.get(l.to);
      if (!u || !v) return;
      out.push(`${lIds[i]} ${u} ${v} ${Math.max(Number(l.length || 1), 0.5).toFixed(2)} ${Number(l.diameter || 110).toFixed(1)} ${Number(l.roughness || 140)} 0 Open ;`);
    });
    out.push('', '[OPTIONS]', ' Units LPS', ' Headloss H-W', '', '[COORDINATES]', ';Node X Y');
    nodes.forEach((n, i) => out.push(`${nIds[i]} ${Number(n.x).toFixed(3)} ${Number(n.y).toFixed(3)}`));
    out.push('', '[VERTICES]', ';Link X Y');
    links.forEach((l, i) => {
      if (Array.isArray(l.pts) && l.pts.length > 2) {
        for (let k = 1; k < l.pts.length - 1; k++) {
          out.push(`${lIds[i]} ${Number(l.pts[k].x).toFixed(3)} ${Number(l.pts[k].y).toFixed(3)}`);
        }
      }
    });
    out.push('', '[END]', '');
    return out.join('\n');
  }

  function exportSwmmInpJS(extracted, compIndex = 0) {
    const nodes = compIndex > 0 ? extracted.nodes.filter((n) => n.component === compIndex) : extracted.nodes;
    const links = compIndex > 0 ? extracted.links.filter((l) => l.component === compIndex) : extracted.links;
    const defGl = (extracted.finalizeChoices && extracted.finalizeChoices.defaultGlValue) || 80;
    const nIds = _uniqueIds(nodes, 'MH');
    const lIds = _uniqueIds(links, 'CO');
    const idMap = new Map();
    nodes.forEach((n, i) => idMap.set(n.id, nIds[i]));

    const out = ['[TITLE]', 'WaterLite Universal v4 Sewer Network', '', '[OPTIONS]', 'FLOW_UNITS LPS', 'FLOW_ROUTING DYNWAVE', '', '[JUNCTIONS]', ';;Name Elev MaxDepth InitDepth SurDepth Aponded'];
    const outfalls = [];
    nodes.forEach((n, i) => {
      const gl = n.gl !== null && n.gl !== undefined ? Number(n.gl) : defGl;
      const il = n.il !== null && n.il !== undefined ? Number(n.il) : gl - (n.depth !== null && n.depth !== undefined ? Number(n.depth) : 1.5);
      const dep = Math.max(0.5, n.depth !== null && n.depth !== undefined ? Number(n.depth) : gl - il);
      if (n.domainType === 'outfall' || n.type === 'reservoir') outfalls.push([nIds[i], il]);
      else out.push(`${nIds[i]} ${il.toFixed(3)} ${dep.toFixed(3)} 0 0 0`);
    });
    out.push('', '[OUTFALLS]', ';;Name Elev Type Stage Gated RouteTo');
    outfalls.forEach(([id, il]) => out.push(`${id} ${il.toFixed(3)} FREE NO`));
    out.push('', '[CONDUITS]', ';;Name From To Length Roughness InOff OutOff InitFlow MaxFlow');
    links.forEach((l, i) => {
      const u = idMap.get(l.from), v = idMap.get(l.to);
      if (!u || !v) return;
      out.push(`${lIds[i]} ${u} ${v} ${Math.max(Number(l.length || 1), 0.5).toFixed(2)} 0.013 0 0 0 0`);
    });
    out.push('', '[XSECTIONS]', ';;Link Shape Geom1 Geom2 Geom3 Geom4 Barrels');
    links.forEach((l, i) => {
      if (!idMap.has(l.from) || !idMap.has(l.to)) return;
      out.push(`${lIds[i]} CIRCULAR ${(Number(l.diameter || 200) / 1000).toFixed(4)} 0 0 0 1`);
    });
    out.push('', '[COORDINATES]', ';;Node X Y');
    nodes.forEach((n, i) => out.push(`${nIds[i]} ${Number(n.x).toFixed(3)} ${Number(n.y).toFixed(3)}`));
    out.push('', '[VERTICES]', ';;Link X Y');
    links.forEach((l, i) => {
      if (Array.isArray(l.pts) && l.pts.length > 2) {
        for (let k = 1; k < l.pts.length - 1; k++) {
          out.push(`${lIds[i]} ${Number(l.pts[k].x).toFixed(3)} ${Number(l.pts[k].y).toFixed(3)}`);
        }
      }
    });
    out.push('');
    return out.join('\n');
  }

  function renderCertificationBanner(ext, isHi) {
    const cert = ext && ext.certification;
    if (!cert || !cert.grade) return '';
    const isPass = cert.grade.indexOf('CERTIFIED') >= 0;
    const bg = isPass ? '#ecfdf5' : '#fffbeb';
    const bdr = isPass ? '#16a34a' : '#d97706';
    const badgeBg = isPass ? '#16a34a' : '#d97706';
    const domLbl = ext.domain === 'sewer' ? (isHi ? 'ग्रैविटी सीवर' : 'Gravity Sewer') : (isHi ? 'पेयजल (Water)' : 'Water Supply');
    const gatesHtml = (cert.gates || []).map((g) =>
      `<div style="font-size:11px;margin-top:3px"><b>${g.passed ? '✅' : '⚠️'} ${g.id} ${g.name} (${g.score}%):</b> <span style="color:#475569">${g.detail}</span></div>`
    ).join('');
    const qaBtn = (ext._u4Artifacts && ext._u4Artifacts.qaHtmlPath)
      ? `<button type="button" id="dxfInlineQaBtn" class="dxf-preset-btn active" style="margin-top:6px">🔍 ${isHi ? 'इंटरैक्टिव Visual QA Overlay खोलें' : 'Open Interactive Visual QA Overlay'}</button>`
      : '';
    return `
      <div class="dxf-u4-cert" style="background:${bg};border:1px solid ${bdr};border-left:4px solid ${bdr};border-radius:7px;padding:9px 11px;margin-bottom:9px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <strong style="font-size:12.5px;color:#0f172a">⚡ Universal v4 Engine • ${domLbl} (${ext.elapsedSec || 0}s)</strong>
          <span style="background:${badgeBg};color:#fff;padding:2px 9px;border-radius:99px;font-weight:700;font-size:11px">${cert.grade} (${cert.overallScore}/100)</span>
        </div>
        <div style="margin-top:5px">${gatesHtml}</div>
        ${qaBtn}
      </div>
    `;
  }

  return {
    isTauri,
    checkAvailable,
    hydrateExtracted,
    extractFile,
    openQaOverlay,
    saveSessionArtifact,
    renderPdfTile,
    exportEpanetInpJS,
    exportSwmmInpJS,
    renderCertificationBanner
  };
});
