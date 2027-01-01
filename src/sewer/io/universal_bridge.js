/**
 * WaterLite Universal v4 Extractor Bridge (Tauri Sidecar + Universal Exporters + 5-Gate Certification UI)
 * Connects WaterLite's DXF/PDF Import Studio to the sovereign Python Universal v4 Engine (`universal_extractor/`),
 * while providing pure-JS EPANET .inp / SWMM .inp / GeoJSON export fallbacks even in standalone browser mode.
 */
(function (root, factory) {
  // Looked up when used: in the page the solver script loads after this one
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

  function getTauriListen() {
    const t = typeof window !== 'undefined' ? window.__TAURI__ : null;
    if (t && t.event && typeof t.event.listen === 'function') return t.event.listen;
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
        visionPack: (parsed && parsed.visionPack) || null,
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
      ocrMode: opts.ocrMode || 'auto',
      useVisionAi: Boolean(opts.useVisionAi),
      scanMode: opts.scanMode || 'auto'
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

  /** Stop a running PDF/DXF extraction (its promise then resolves with a [CANCELLED] error). */
  async function cancelExtract() {
    const invoke = getTauriInvoke();
    if (!invoke) return { ok: false };
    try {
      return await invoke('cancel_universal_extract');
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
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

  /** The full water DPR, or with rates its rate list, written by the desktop app: { ok, path, notes } or { ok: false, error }. */
  async function openWritten(path) {
    const invoke = getTauriInvoke();
    if (!invoke || !path) return { ok: false, error: 'desktop' };
    return invoke('open_written_file', { path });
  }

  async function checkVisionPack() {
    const invoke = getTauriInvoke();
    if (!invoke) return { ok: false, installed: false, expected_mb: 3314, recommended_model: 'qwen3-4b', models: [] };
    try {
      return await invoke('check_vision_pack_status');
    } catch (e) {
      return { ok: false, installed: false, error: String((e && e.message) || e) };
    }
  }

  function getActiveVisionModelId() {
    return (_cachedStatus && _cachedStatus.visionPack && _cachedStatus.visionPack.activeModel) || null;
  }

  function getActiveVisionModelLabel(fallback = 'Qwen3-VL-4B') {
    const raw = (_cachedStatus && _cachedStatus.visionPack && _cachedStatus.visionPack.activeModelLabel) || fallback;
    return String(raw || fallback).replace(/-Instruct$/i, '');
  }

  async function downloadVisionPack(onProgress, modelId = 'qwen3-4b') {
    const invoke = getTauriInvoke();
    if (!invoke) return { ok: false, error: 'Heavy Vision AI Pack requires WaterLite Desktop (Tauri).' };
    const offline = typeof globalThis !== 'undefined' && globalThis.WL && globalThis.WL.State && globalThis.WL.State.offlineReason ? globalThis.WL.State.offlineReason() : '';
    if (offline) return { ok: false, error: offline };
    let unlisten = null;
    const listen = getTauriListen();
    if (listen && typeof onProgress === 'function') {
      try {
        unlisten = await listen('vision-pack-progress', (ev) => {
          if (ev && ev.payload) onProgress(ev.payload);
        });
      } catch (_) { /* ignore */ }
    }
    try {
      const res = await invoke('download_vision_pack', { modelId: modelId || 'qwen3-4b' });
      _cachedStatus = null;
      return res;
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    } finally {
      if (typeof unlisten === 'function') {
        try { unlisten(); } catch (_) { /* ignore */ }
      }
    }
  }

  async function setActiveVisionModel(modelId) {
    const invoke = getTauriInvoke();
    if (!invoke) return { ok: false, error: 'Heavy Vision AI Pack requires WaterLite Desktop (Tauri).' };
    try {
      const res = await invoke('set_active_vision_model', { modelId });
      _cachedStatus = null;
      return res;
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  async function removeVisionModel(modelId) {
    const invoke = getTauriInvoke();
    if (!invoke) return { ok: false, error: 'Heavy Vision AI Pack requires WaterLite Desktop (Tauri).' };
    try {
      const res = await invoke('remove_vision_model', { modelId });
      _cachedStatus = null;
      return res;
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  async function cancelVisionPackDownload() {
    const invoke = getTauriInvoke();
    if (!invoke) return { ok: false };
    try {
      return await invoke('cancel_vision_pack_download');
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  async function removeVisionPack() {
    const invoke = getTauriInvoke();
    if (!invoke) return { ok: false };
    try {
      const res = await invoke('remove_vision_pack');
      _cachedStatus = null;
      return res;
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  /**
   * Run local Qwen-VL (Qwen3-VL-4B / 8B / Qwen2.5-VL-3B) surgical crop recovery on missing GL nodes & missing Dia pipes.
   */
  async function recoverMissingElements(ext, opts = {}) {
    const invoke = getTauriInvoke();
    const pdfPath = ext && ext._u4Artifacts && ext._u4Artifacts.sourcePdfPath;
    if (!invoke || !pdfPath) {
      return { ok: false, error: 'Source PDF session not available for Qwen Vision AI recovery.' };
    }
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    let unlisten = null;
    const listen = getTauriListen();
    if (listen && onProgress) {
      try {
        unlisten = await listen('qwen-recover-progress', (ev) => {
          if (ev && ev.payload) onProgress(ev.payload);
        });
      } catch (_) { /* ignore */ }
    }
    // Strip non-serializable _adj / _u4Artifacts before sending JSON to Python
    const cleanPayload = Object.assign({}, ext);
    delete cleanPayload._adj;
    delete cleanPayload._u4Artifacts;
    try {
      const res = await invoke('run_qwen_recover_missing', {
        pdfPath,
        waterliteJson: JSON.stringify(cleanPayload),
        pageIndex: Number((ext.metrics && ext.metrics.pageIndex) || 0),
        maxItems: Number(opts.maxItems || 60)
      });
      if (!res || !res.ok || !res.waterlite_json) {
        return { ok: false, error: (res && res.error) || 'Qwen Vision AI recovery failed.' };
      }
      const updated = hydrateExtracted(JSON.parse(res.waterlite_json));
      updated._u4Artifacts = ext._u4Artifacts;
      updated._buildMs = ext._buildMs;
      if (typeof window !== 'undefined' && window.WaterLiteDXF && window.WaterLiteDXF.applyFinalizeOptions) {
        window.WaterLiteDXF.applyFinalizeOptions(updated, ext.finalizeChoices || updated.recommended || {});
      }
      let summary = null;
      if (res.summary_json) {
        try { summary = JSON.parse(res.summary_json); } catch (_) { /* ignore */ }
      }
      return { ok: true, extracted: updated, summary };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    } finally {
      if (typeof unlisten === 'function') {
        try { unlisten(); } catch (_) { /* ignore */ }
      }
    }
  }

  async function cancelRecoverMissing() {
    const invoke = getTauriInvoke();
    if (!invoke) return { ok: false };
    try {
      return await invoke('cancel_qwen_recover');
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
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

  const isOutfall = (n) => n.domainType === 'outfall' || n.type === 'reservoir';
  /**
   * SWMM takes one pipe at an outfall, and only into it. Ids of the outfalls that do not fit: several pipes meet there, or the one pipe comes
   * from another outfall. They are written as a manhole with a short pipe to an outfall of its own.
   */
  function crowdedOutfalls(nodes, links) {
    const ends = new Map(nodes.filter(isOutfall).map((n) => [n.id, []])), known = new Set(nodes.map((n) => n.id)), out = new Set();
    links.filter((l) => known.has(l.from) && known.has(l.to)).forEach((l) => [l.from, l.to].forEach((id) => ends.has(id) && ends.get(id).push(l)));
    ends.forEach((ls, id) => { if (ls.length > 1 || (ls.length === 1 && ls[0].from === id && ends.has(ls[0].to))) out.add(id); });
    return out;
  }

  /** What the network file of a drawing lacks before it can be run as a model: told in the file and when it is saved. */
  function inpNotes(extracted, compIndex = 0) {
    const mine = (list) => (compIndex > 0 ? list.filter((x) => x.component === compIndex) : list), nodes = mine(extracted.nodes), links = mine(extracted.links);
    const unread = (list, raw, key) => list.filter((x) => (raw in x ? x[raw] : x[key]) == null).length, out = [];
    out.push({ hi: 'किसी मैनहोल पर बहाव नहीं दिया है', en: 'No inflow is given at any manhole' });
    if (!nodes.some(isOutfall)) out.push({ hi: 'कोई आउटफ़ॉल नहीं है, उसे जोड़े बिना SWMM नहीं चलेगा', en: 'No outfall: SWMM does not run it before one is added' });
    const il = nodes.filter((n) => n.il == null && (n.gl == null || n.depth == null)).length, dia = unread(links, '_rawDia', 'diameter');
    if (il) out.push({ hi: `${nodes.length} में से ${il} IL नक्शे में नहीं मिले, अनुमान से हैं`, en: `Invert levels of ${il} of ${nodes.length} not read: they are estimates` });
    if (dia) out.push({ hi: `${links.length} में से ${dia} व्यास नक्शे में नहीं मिले, अनुमान से हैं`, en: `Pipe diameters of ${dia} of ${links.length} not read: they are estimates` });
    const many = crowdedOutfalls(nodes, links).size;
    if (many) out.push({ hi: `${many} आउटफ़ॉल पर एक से ज़्यादा पाइप मिलते हैं; SWMM एक ही लेता है, इसलिए वहाँ 10 m का पाइप और "_OUT" नाम का आउटफ़ॉल जोड़ा गया`, en: `${many} outfall(s) where several pipes meet: SWMM takes one, so a pipe of 10 m to an outfall named "_OUT" was added there` });
    return out;
  }
  /** The [TITLE] of that file; a line with ; is a comment to the program that reads it. */
  const inpTitle = (extracted, compIndex) => ['[TITLE]', 'Network read from a drawing', 'NOT A FINISHED MODEL: complete what is listed below before running it',
    `; Reading of the drawing: ${String((extracted.certification || {}).grade || 'N/A').replace(/[\r\n]+/g, ' ')}`].concat(inpNotes(extracted, compIndex).map((x) => `; - ${x.en}`));

  // Six hours on a day of no meaning: without an end SWMM stops at once
  const RUN_TIMES = ['START_DATE 01/01/2026', 'START_TIME 00:00:00', 'REPORT_START_DATE 01/01/2026', 'REPORT_START_TIME 00:00:00', 'END_DATE 01/01/2026', 'END_TIME 06:00:00', 'REPORT_STEP 00:15:00', 'WET_STEP 00:05:00', 'DRY_STEP 01:00:00', 'ROUTING_STEP 5'];

  function exportSwmmInpJS(extracted, compIndex = 0) {
    const nodes = compIndex > 0 ? extracted.nodes.filter((n) => n.component === compIndex) : extracted.nodes;
    const links = compIndex > 0 ? extracted.links.filter((l) => l.component === compIndex) : extracted.links;
    const defGl = (extracted.finalizeChoices && extracted.finalizeChoices.defaultGlValue) || 80;
    const nIds = _uniqueIds(nodes, 'MH');
    const lIds = _uniqueIds(links, 'CO');
    const idMap = new Map();
    nodes.forEach((n, i) => idMap.set(n.id, nIds[i]));

    const out = inpTitle(extracted, compIndex).concat(['', '[OPTIONS]', 'FLOW_UNITS LPS', 'FLOW_ROUTING DYNWAVE', ...RUN_TIMES, '', '[JUNCTIONS]', ';;Name Elev MaxDepth InitDepth SurDepth Aponded']);
    const outfalls = [], crowded = crowdedOutfalls(nodes, links), added = [], free = (base, used) => { let id = base, k = 2; while (used.includes(id)) id = `${base}_${k++}`; return id; };
    nodes.forEach((n, i) => {
      const gl = n.gl !== null && n.gl !== undefined ? Number(n.gl) : defGl;
      const il = n.il !== null && n.il !== undefined ? Number(n.il) : gl - (n.depth !== null && n.depth !== undefined ? Number(n.depth) : 1.5);
      const dep = Math.max(0.5, n.depth !== null && n.depth !== undefined ? Number(n.depth) : gl - il);
      if (crowded.has(n.id)) {
        const own = links.filter((l) => l.from === n.id || l.to === n.id), id = free(`${nIds[i]}_OUT`, nIds.concat(added.map((a) => a.node)));
        added.push({ node: id, pipe: free(id, lIds.concat(added.map((a) => a.pipe))), from: nIds[i], dia: Math.max(...own.map((l) => Number(l.diameter || 200))), x: Number(n.x) + 10, y: Number(n.y) });
        outfalls.push([id, il - 0.05]);
      }
      if (isOutfall(n) && !crowded.has(n.id)) outfalls.push([nIds[i], il]);
      else out.push(`${nIds[i]} ${il.toFixed(3)} ${dep.toFixed(3)} 0 0 0`);
    });
    out.push('', '[OUTFALLS]', ';;Name Elev Type Stage Gated RouteTo');
    outfalls.forEach(([id, il]) => out.push(`${id} ${il.toFixed(3)} FREE NO`));
    const into = new Set(nodes.filter((n) => isOutfall(n) && !crowded.has(n.id)).map((n) => n.id)), turned = (l) => into.has(l.from);
    out.push('', '[CONDUITS]', ';;Name From To Length Roughness InOff OutOff InitFlow MaxFlow');
    links.forEach((l, i) => {
      let u = idMap.get(l.from), v = idMap.get(l.to);
      if (!u || !v) return;
      if (turned(l)) [u, v] = [v, u]; // drawn from the outfall
      out.push(`${lIds[i]} ${u} ${v} ${Math.max(Number(l.length || 1), 0.5).toFixed(2)} 0.013 0 0 0 0`);
    });
    added.forEach((a) => out.push(`${a.pipe} ${a.from} ${a.node} 10.00 0.013 0 0 0 0`));
    out.push('', '[XSECTIONS]', ';;Link Shape Geom1 Geom2 Geom3 Geom4 Barrels');
    links.forEach((l, i) => {
      if (!idMap.has(l.from) || !idMap.has(l.to)) return;
      out.push(`${lIds[i]} CIRCULAR ${(Number(l.diameter || 200) / 1000).toFixed(4)} 0 0 0 1`);
    });
    added.forEach((a) => out.push(`${a.pipe} CIRCULAR ${(a.dia / 1000).toFixed(4)} 0 0 0 1`));
    out.push('', '[COORDINATES]', ';;Node X Y');
    nodes.forEach((n, i) => out.push(`${nIds[i]} ${Number(n.x).toFixed(3)} ${Number(n.y).toFixed(3)}`));
    added.forEach((a) => out.push(`${a.node} ${a.x.toFixed(3)} ${a.y.toFixed(3)}`));
    out.push('', '[VERTICES]', ';;Link X Y');
    links.forEach((l, i) => {
      if (Array.isArray(l.pts) && l.pts.length > 2) {
        const bends = l.pts.slice(1, -1); if (turned(l)) bends.reverse();
        bends.forEach((p) => out.push(`${lIds[i]} ${Number(p.x).toFixed(3)} ${Number(p.y).toFixed(3)}`));
      }
    });
    out.push('');
    return out.join('\n');
  }

  function escHtml(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // --- What to check after a drawing was read: the certification's findings in the user's language, most urgent first ---
  const m1 = (v) => Number(v || 0).toFixed(1);
  const REVIEW_KINDS = [
    ['file_damaged', 'PDF फ़ाइल खराब या अधूरी है', 'The PDF file is damaged or cut short',
      () => 'जितना पढ़ा जा सका, यहाँ है; नक्शे के हिस्से छूटे हो सकते हैं। पूरी फ़ाइल दोबारा लाकर पढ़ें', () => 'What could be read is here; parts of the drawing may be missing. Get the whole file again and read that'],
    ['unused_line', 'नेटवर्क में न आई लाइनें', 'Lines left out',
      (a) => `${a.label} के पास ${m1(a.value)} m की पाइप जैसी लाइन`, (a) => `${m1(a.value)} m line drawn like a pipe near ${a.label}`],
    ['unused_junction_label', 'किसी जंक्शन से न जुड़े लेबल', 'Junction labels left out', (a) => a.label, (a) => a.label],
    ['unused_pipe_label', 'किसी पाइप से न जुड़े लेबल', 'Pipe labels left out', (a) => a.label, (a) => a.label],
    ['unused_tank_label', 'नेटवर्क में न आई टंकियाँ', 'Tanks left out', (a) => a.label, (a) => a.label],
    ['zone_without_tank', 'ज़ोन जिनकी टंकी नक्शे में नहीं मिली', 'Zones whose tank is not in the drawing', (a) => a.label, (a) => a.label],
    ['tank_from_text', 'टंकियाँ जिनकी क्षमता/ऊँचाई नक्शे से ली गई', 'Tanks with capacity or height taken from the drawing',
      (a) => `${a.label}: ${[a.capacityKl ? `${a.capacityKl} KL` : '', a.heightM ? `${a.heightM} m ऊँची` : '', a.existing ? 'मौजूदा' : ''].filter(Boolean).join(', ')}`,
      (a) => `${a.label}: ${[a.capacityKl ? `${a.capacityKl} KL` : '', a.heightM ? `${a.heightM} m high` : '', a.existing ? 'existing' : ''].filter(Boolean).join(', ')}`],
    ['doubtful_label', 'शक वाले जंक्शन नंबर', 'Junction numbers to check',
      (a) => a.other ? `${a.label} और ${a.other} आपस में बदले हो सकते हैं` : `${a.label} पास वाले बिना नंबर के जंक्शन का हो सकता है`,
      (a) => a.other ? `${a.label} and ${a.other} may be the other way round` : `${a.label} may belong to the junction without a number beside it`],
    ['labels_crowded', 'पास-पास लिखे जंक्शन नंबर', 'Junction numbers written close together',
      (a) => `लगभग ${a.value} और नंबर पास वाले जंक्शन के हो सकते हैं, जैसे ${a.label}`, (a) => `about ${a.value} more number(s) may belong to the next junction, e.g. ${a.label}`],
    ['stray_link', 'बिना नाम की बहुत छोटी लाइनें', 'Very short lines without a name',
      (a) => `${a.label}: ${m1(a.value)} m, शायद पाइप नहीं; ज़रूरत न हो तो मिटा दें`, (a) => `${a.label}: ${m1(a.value)} m, perhaps not a pipe; delete it if so`],
    ['no_source', 'बिना टंकी वाले हिस्से', 'Parts without a tank', (a) => `${a.label} वाला हिस्सा`, (a) => `The part with ${a.label}`],
    ['gl_neighbour', 'आसपास से अलग GL', 'Ground levels unlike their neighbours',
      (a) => `${a.label}: GL ${a.value} m, आसपास लगभग ${a.expected} m`, (a) => `${a.label}: GL ${a.value} m, about ${a.expected} m around it`],
    ['gl_outlier', 'पूरे नक्शे से अलग GL', 'Ground levels outside the range of the drawing', (a) => a.label, (a) => a.label],
    ['length_mismatch', 'लिखी और खिंची लंबाई में बड़ा फ़र्क', 'Printed and drawn length differ', (a) => a.label, (a) => a.label],
    ['gl_il_depth_mismatch', 'GL, IL और गहराई का मेल नहीं', 'GL, IL and depth do not agree', (a) => a.label, (a) => a.label],
    ['adverse_slope', 'उल्टी ढलान वाले पाइप', 'Pipes sloping the wrong way', (a) => a.label, (a) => a.label],
    ['missing_gl', 'बिना GL वाले जंक्शन', 'Junctions without a ground level', (a) => a.label, (a) => a.label],
    ['missing_dia', 'पाइप जिनका व्यास नहीं मिला', 'Pipes without a diameter', (a) => a.label, (a) => a.label],
    ['auto_join', 'app के खुद जोड़े हुए जोड़', 'Gaps the reader closed',
      (a) => `${a.label} के पास ${m1(a.value)} m का गैप`, (a) => `${m1(a.value)} m gap near ${a.label}`]
  ];

  /** [{ kind, title, count, items: [{ index, text, x, y }] }]; `index` points into certification.anomalies. */
  function reviewGroups(ext, isHi) {
    const cert = (ext && ext.certification) || {};
    const byKind = new Map();
    (cert.anomalies || []).forEach((a, index) => {
      if (!byKind.has(a.kind)) byKind.set(a.kind, []);
      byKind.get(a.kind).push({ a, index });
    });
    const known = REVIEW_KINDS.filter(([kind]) => byKind.has(kind));
    const others = Array.from(byKind.keys()).filter((k) => !REVIEW_KINDS.some(([kind]) => kind === k))
      .map((k) => [k, k, k, (a) => a.message, (a) => a.message]);
    return known.concat(others).map(([kind, hi, en, textHi, textEn]) => {
      const rows = byKind.get(kind);
      return {
        kind,
        title: isHi ? hi : en,
        count: Math.max(rows.length, Number(cert.anomalyKinds && cert.anomalyKinds[kind]) || 0),
        items: rows.map(({ a, index }) => ({ index, text: String((isHi ? textHi : textEn)(a) || a.message || ''), x: a.x, y: a.y }))
      };
    });
  }

  function renderReviewList(ext, isHi) {
    const groups = reviewGroups(ext, isHi);
    if (groups.length === 0) return '';
    return `
      <div class="dxf-review">
        <div class="dxf-review-head">📋 ${isHi ? 'जाँचने की जगहें — क्लिक करने पर नक्शा वहीं पहुँचेगा' : 'Places to check: click one to see it on the map'}</div>
        ${groups.map((g, i) => `
          <details ${i === 0 ? 'open' : ''}>
            <summary>${escHtml(g.title)} (${g.count.toLocaleString()})</summary>
            <div class="dxf-review-items">${g.items.map((it) => `<button type="button" data-review="${it.index}">${escHtml(it.text)}</button>`).join('')}</div>
            ${g.count > g.items.length ? `<div class="dxf-review-more">${isHi ? `सूची में पहली ${g.items.length} जगहें हैं` : `The list shows the first ${g.items.length}`}</div>` : ''}
          </details>`).join('')}
      </div>`;
  }

  /** True when no printed length proves the drawing's scale and nobody has set it yet. */
  function needsScale(ext) {
    return Boolean(ext && ext.certification && ext.certification.scaleKnown === false);
  }

  function renderScaleNotice(ext, isHi) {
    const set = ext && ext.certification && ext.certification.scaleSetByUser;
    if (set) {
      return `<div class="dxf-scale-note ok">📏 ${isHi ? `स्केल दो बिंदुओं से तय किया गया (${set.meters} m)` : `Scale set from two points (${set.meters} m)`}</div>`;
    }
    if (!needsScale(ext)) return '';
    return `
      <div class="dxf-scale-note">
        <span>📏 <b>${isHi ? 'स्केल अज्ञात है।' : 'The scale is unknown.'}</b> ${isHi
          ? 'नक्शे में इतने पाइप की लंबाई नहीं मिली कि स्केल पक्का हो, इसलिए अभी दिख रही लंबाइयाँ ग़लत हो सकती हैं। ऐसे दो बिंदु चुनें जिनके बीच की असली दूरी आपको पता हो।'
          : 'Too few pipe lengths are printed in the drawing to prove its scale, so the lengths shown may be wrong. Pick two points whose real distance you know.'}</span>
        <button type="button" id="dxfSetScaleBtn" class="dxf-preset-btn active">${isHi ? 'दो बिंदुओं से स्केल दें' : 'Set scale from two points'}</button>
      </div>`;
  }

  /**
   * Set the true size of an extracted network: two points drawn `drawn` m apart are really `meters` m apart.
   * Printed pipe lengths stay as they are. Returns the factor, or 0 when the numbers cannot give one.
   */
  function setScaleFromTwoPoints(ext, drawn, meters) {
    const f = Number(meters) / Number(drawn);
    if (!ext || !(Number(drawn) > 0) || !(Number(meters) > 0) || !Number.isFinite(f)) return 0;
    const r = (v, digits) => Number((v * f).toFixed(digits));
    ext.nodes.forEach((n) => { n.x = r(n.x, 4); n.y = r(n.y, 4); });
    const perComp = new Map();
    let total = 0;
    ext.links.forEach((l) => {
      l.pts.forEach((p) => { p.x = r(p.x, 4); p.y = r(p.y, 4); });
      l.geomLength = r(l.geomLength || 0, 2);
      if (l.textLength === null || l.textLength === undefined) l.length = Math.max(l.geomLength, 0.5);
      total += l.length || 0;
      perComp.set(l.component, (perComp.get(l.component) || 0) + (l.length || 0));
    });
    (ext.components || []).forEach((c) => { c.lengthM = Number((perComp.get(c.index) || 0).toFixed(2)); });
    if (ext._rawMeta) ext._rawMeta.totalLengthM = Number(total.toFixed(2));
    ext.scaleMetersPerUnit = (Number(ext.scaleMetersPerUnit) || 1) * f;

    const cert = ext.certification;
    if (cert) {
      (cert.anomalies || []).forEach((a) => {
        a.x = r(a.x, 3); a.y = r(a.y, 3);
        if (['unused_line', 'auto_join', 'stray_link'].includes(a.kind)) a.value = r(a.value, 2);
      });
      const g3 = (cert.gates || []).find((g) => g.id === 'G3');
      if (g3 && cert.scaleKnown === false) Object.assign(g3, { passed: true, score: 100, detail: 'Scale set from two points by the user' });
      if (cert.whenScaleSet) Object.assign(cert, cert.whenScaleSet);
      delete cert.whenScaleSet;
      cert.scaleKnown = true;
      cert.scaleSetByUser = { meters: Number(meters) };
      if (cert.summary) cert.summary.totalGeomKm = Number((ext.links.reduce((s, l) => s + l.geomLength, 0) / 1000).toFixed(3));
    }
    // Files written by the reader still have the old size: the app's own exporters take over
    if (ext._u4Artifacts) ['epanetPath', 'swmmPath', 'cleanDxfPath', 'geojsonPath'].forEach((k) => { ext._u4Artifacts[k] = null; });
    return f;
  }

  /** Pipes that come into the project with the default size, since the drawing gave none. */
  function renderDiaNotice(ext, isHi) {
    const links = (ext && ext.links) || [], n = links.filter((l) => l._rawDia === null || l._rawDia === undefined).length;
    if (!n) return '';
    return `
      <div class="dxf-scale-note">
        <span>⌀ <b>${n === links.length ? (isHi ? 'नक्शे में पाइप के व्यास नहीं मिले।' : 'No pipe diameter was found in the drawing.')
          : (isHi ? `${links.length} में से ${n} पाइप का व्यास नहीं मिला।` : `No diameter was found at ${n} of ${links.length} pipes.`)}</b> ${isHi
          ? 'इन पर नीचे दिया डिफ़ॉल्ट व्यास लगेगा। नया डिज़ाइन चलाने पर app खुद व्यास चुनता है; बने हुए नेटवर्क में इन्हें भरें।'
          : 'They get the default size set below. A new design chooses its own sizes; for a network that exists already, enter them.'}</span>
      </div>`;
  }

  function renderCertificationBanner(ext, isHi) {
    const sd = ext && (ext.scannedDiagnostics || (ext.metrics && ext.metrics.scannedDiagnostics));
    if (sd && sd.isScanned) {
      const isVlm = Boolean(sd.vlmUsed);
      const isInst = Boolean(sd.visionPackInstalled);
      const bg = isVlm ? '#ecfdf5' : '#eff6ff';
      const bdr = isVlm ? '#059669' : '#2563eb';
      const badgeBg = isVlm ? '#059669' : '#1d4ed8';
      const modeLbl = sd.isColor
        ? (isHi ? 'रंगीन स्कैन कॉरिडोर' : 'Color Scan Corridor')
        : (isHi ? 'B&W फोटोकॉपी ट्रेसर' : 'B&W Photocopy Tracer');
      const scaleLbl = escHtml(sd.detectedScale || (isHi ? 'अनुमानित (स्केल कैलिब्रेट करें)' : 'Estimated (calibrate scale)'));
      const reasonTxt = escHtml(isHi ? (sd.recommendationReasonHi || '') : (sd.recommendationReasonEn || ''));
      const colorChips = Object.entries(sd.colorFamilies || {})
        .slice(0, 5)
        .map(([k, v]) => `${escHtml(k)}:${Number(v) || 0}`)
        .join(' • ');
      const qaBtn = (ext._u4Artifacts && ext._u4Artifacts.qaHtmlPath)
        ? `<button type="button" id="dxfInlineQaBtn" class="dxf-preset-btn" style="font-size:11px">🔍 ${isHi ? 'Visual QA खोलें' : 'Open Visual QA'}</button>`
        : '';
      const scanActiveId = sd.vlmModel || getActiveVisionModelId() || 'qwen3-4b';
      const scanActiveLbl = escHtml(String(sd.vlmModelLabel || getActiveVisionModelLabel('Qwen3-VL-4B')).replace(/-Instruct$/i, ''));
      const scanUpgradeBtn = (isInst && scanActiveId === 'qwen25-3b')
        ? `<button type="button" id="dxfQwenUpgradeBtn" class="dxf-preset-btn" style="font-size:11px;border-color:#8b5cf6;color:#6d28d9;background:#f5f3ff">✨ ${isHi ? 'Qwen3-VL-4B पर अपग्रेड (+15–25% बेहतर OCR)' : 'Upgrade to Qwen3-VL-4B (+15–25% better OCR)'}</button>`
        : '';
      const vpControls = isInst
        ? (isVlm
          ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:7px;align-items:center">
              <span style="background:#059669;color:#fff;padding:3px 9px;border-radius:6px;font-weight:700;font-size:11px">✅ ${isHi ? `${scanActiveLbl} विश्लेषण पूर्ण` : `${scanActiveLbl} Analysis Complete`}</span>
              <button type="button" id="dxfVpRerunBtn" class="dxf-preset-btn" style="font-size:11px">🔄 ${isHi ? 'पुनः चलाएँ' : 'Re-run Qwen'}</button>
              ${scanUpgradeBtn}
              <button type="button" id="dxfVpUnderlayBtn" class="dxf-preset-btn" style="font-size:11px">🖼️ ${isHi ? 'केवल स्कैन अंडरले (मैनुअल ट्रेस)' : 'Open Scan Underlay (Manual Trace)'}</button>
              ${qaBtn}
            </div>
            ${sd.vlmTitle ? `<div style="font-size:10.5px;color:#065f46;margin-top:4px">📋 <b>${isHi ? `शीर्षक (${scanActiveLbl}):` : `Title (${scanActiveLbl}):`}</b> ${escHtml(sd.vlmTitle)}</div>` : ''}
            <div style="font-size:10px;color:#475569;margin-top:4px">ℹ️ ${isHi ? 'मॉडल बदलने (Qwen3-VL 4B / 8B / 2.5-3B) या हटाने हेतु मेनू बार में <b>सहायता → 🧠 Heavy Vision AI Pack प्रबंधन…</b> खोलें।' : 'To switch (Qwen3-VL 4B / 8B / 2.5-3B) or remove models, open <b>Help → 🧠 Manage Heavy Vision AI Pack…</b> from the menu bar.'}</div>`
          : `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:7px;align-items:center">
              <button type="button" id="dxfVpRerunBtn" class="dxf-preset-btn active" style="font-size:11px;background:#7c3aed;border-color:#7c3aed;color:#fff">🧠 ${isHi ? `${scanActiveLbl} Heavy Vision AI से निकालें (~45–60s)` : `Extract with ${scanActiveLbl} Vision AI (~45–60s)`}</button>
              ${scanUpgradeBtn}
              <button type="button" id="dxfVpUnderlayBtn" class="dxf-preset-btn" style="font-size:11px">🖼️ ${isHi ? 'केवल स्कैन अंडरले (मैनुअल ट्रेस)' : 'Open Scan Underlay (Manual Trace)'}</button>
              ${qaBtn}
            </div>
            <div style="font-size:10px;color:#475569;margin-top:4px">ℹ️ ${isHi ? 'मॉडल बदलने (Qwen3-VL 4B / 8B / 2.5-3B) या हटाने हेतु मेनू बार में <b>सहायता → 🧠 Heavy Vision AI Pack प्रबंधन…</b> खोलें।' : 'To switch (Qwen3-VL 4B / 8B / 2.5-3B) or remove models, open <b>Help → 🧠 Manage Heavy Vision AI Pack…</b> from the menu bar.'}</div>`)
        : `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:7px">
            <button type="button" id="dxfVpDownloadBtn" class="dxf-preset-btn active" style="font-size:11px;background:linear-gradient(135deg,#7c3aed,#2563eb);border-color:#6d28d9;color:#fff">⬇️ ${isHi ? 'Qwen3-VL-4B डाउनलोड करें (⭐ अनुशंसित • +15–25% बेहतर OCR • ~3.3 GB)' : 'Download Qwen3-VL-4B (⭐ Recommended • +15–25% better OCR • ~3.3 GB)'}</button>
            <button type="button" id="dxfQwenOpenMgrBtn" class="dxf-preset-btn" style="font-size:11px;border-color:#8b5cf6;color:#6d28d9">⚙️ ${isHi ? 'सभी AI मॉडल चुनें (4B / 8B / 3B)…' : 'Compare All Models (4B / 8B / 3B)…'}</button>
            <button type="button" id="dxfVpUnderlayBtn" class="dxf-preset-btn" style="font-size:11px">🖼️ ${isHi ? 'केवल स्कैन अंडरले (मैनुअल ट्रेस)' : 'Open Scan Underlay (Manual Trace)'}</button>
            ${qaBtn}
          </div>
          <div id="dxfVpProgressWrap" class="hidden" style="margin-top:7px;padding:7px 9px;background:#fff;border:1px solid #c4b5fd;border-radius:6px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:#312e81">
              <span id="dxfVpProgTxt">${isHi ? 'डाउनलोड शुरू हो रहा है…' : 'Starting download…'}</span>
              <button type="button" id="dxfVpCancelBtn" class="dxf-preset-btn" style="font-size:10px;padding:1px 7px;color:#b91c1c;border-color:#fca5a5">${isHi ? 'रद्द करें' : 'Cancel'}</button>
            </div>
            <div style="height:7px;background:#e2e8f0;border-radius:99px;overflow:hidden;margin-top:5px">
              <div id="dxfVpBar" style="height:100%;width:2%;background:linear-gradient(90deg,#7c3aed,#2563eb);transition:width 0.2s"></div>
            </div>
          </div>`;
      return `
        <div class="dxf-u4-cert dxf-u4-scanned" style="background:${bg};border:1px solid ${bdr};border-left:4px solid ${bdr};border-radius:7px;padding:10px 12px;margin-bottom:9px;color:#0f172a">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <strong style="font-size:12.5px">🖼️ ${isHi ? 'स्कैन्ड PDF इंजन (Universal v4.6)' : 'Scanned PDF Engine (Universal v4.6)'} • ${modeLbl} (${Number(ext.elapsedSec) || 0}s)</strong>
            <span style="background:${badgeBg};color:#fff;padding:2px 9px;border-radius:99px;font-weight:700;font-size:11px">${isVlm ? '🧠 SCANNED VISION AI' : '⚡ BUILT-IN SCAN TRACE'}</span>
          </div>
          <div style="font-size:11px;margin-top:5px;color:#334155;display:flex;flex-wrap:wrap;gap:10px">
            <span>📐 <b>${Number(sd.imageWidth) || 0}×${Number(sd.imageHeight) || 0} px</b> (${Number(sd.megapixels) || 0} MP • ${Number(sd.effectiveDpi) || 0} DPI)</span>
            <span>🔗 <b>${(Number(sd.tracedNodes) || 0).toLocaleString()} N / ${(Number(sd.tracedLinks) || 0).toLocaleString()} P</b> (${Number(sd.totalLengthKm) || 0} km • +${Number(sd.gapsBridged) || 0} gaps healed)</span>
            <span>📏 ${isHi ? 'स्केल' : 'Scale'}: <b>${scaleLbl}</b></span>
            ${sd.upsideDownDetected ? `<span>🔄 <b>${isHi ? 'उल्टा स्कैन (180°)' : 'Upside-Down (180°)'}</b></span>` : ''}
          </div>
          ${colorChips ? `<div style="font-size:10.5px;margin-top:3px;color:#475569">🎨 ${isHi ? 'पाइप रंग समूह' : 'Pipe Color Groups'}: ${colorChips}</div>` : ''}
          <div style="font-size:11px;margin-top:6px;padding:6px 8px;background:rgba(255,255,255,0.78);border-radius:5px;border:1px solid rgba(37,99,235,0.2);color:#1e293b">
            <b>${isInst ? '🧠' : '💡'} ${isHi ? 'ऐप सुझाव:' : 'Engine Diagnosis:'}</b> ${reasonTxt}
          </div>
          ${renderScaleNotice(ext, isHi)}
          ${vpControls}
          ${renderReviewList(ext, isHi)}
        </div>
      `;
    }

    const cert = ext && ext.certification;
    if (!cert || !cert.grade) return '';
    const isPass = cert.grade.indexOf('CERTIFIED') >= 0;
    const bg = isPass ? '#ecfdf5' : '#fffbeb';
    const bdr = isPass ? '#16a34a' : '#d97706';
    const badgeBg = isPass ? '#16a34a' : '#d97706';
    const domLbl = ext.domain === 'sewer' ? (isHi ? 'ग्रैविटी सीवर' : 'Gravity Sewer') : (isHi ? 'पेयजल (Water)' : 'Water Supply');
    const gatesHtml = (cert.gates || []).map((g) =>
      `<div style="font-size:11px;margin-top:3px"><b>${g.passed ? '✅' : '⚠️'} ${escHtml(g.id)} ${escHtml(g.name)} (${Number(g.score) || 0}%):</b> <span style="color:#475569">${escHtml(g.detail)}</span></div>`
    ).join('');
    const qaBtn = (ext._u4Artifacts && ext._u4Artifacts.qaHtmlPath)
      ? `<button type="button" id="dxfInlineQaBtn" class="dxf-preset-btn active">🔍 ${isHi ? 'इंटरैक्टिव Visual QA Overlay खोलें' : 'Open Interactive Visual QA Overlay'}</button>`
      : '';
    const missGl = (ext.nodes || []).filter((n) => n._rawGl === null || n._rawGl === undefined).length;
    const missDia = (ext.links || []).filter((l) => l._rawDia === null || l._rawDia === undefined).length;
    const unchkGl = (ext.nodes || []).filter((n) => (n._rawGl === null || n._rawGl === undefined) && !n._qwenChecked).length;
    const unchkDia = (ext.links || []).filter((l) => (l._rawDia === null || l._rawDia === undefined) && !l._qwenChecked).length;
    const hasUnchecked = (unchkGl > 0 || unchkDia > 0);
    const hasSrcPdf = Boolean(ext.sourceKind === 'pdf' && ext._u4Artifacts && ext._u4Artifacts.sourcePdfPath);
    const vpInfo = _cachedStatus && _cachedStatus.visionPack;
    const vpReady = Boolean(vpInfo && vpInfo.vlmReady);
    const qr = ext.qwenRecovery;
    const vecActiveId = (qr && qr.modelId) || (vpInfo && vpInfo.activeModel) || null;
    const vecActiveLbl = escHtml(String((qr && qr.modelLabel) || (vpInfo && vpInfo.activeModelLabel) || 'Qwen3-VL-4B').replace(/-Instruct$/i, ''));
    const vecUpgradeBtn = (hasSrcPdf && vpReady && vecActiveId === 'qwen25-3b')
      ? `<button type="button" id="dxfQwenUpgradeBtn" class="dxf-preset-btn" style="border-color:#8b5cf6;color:#6d28d9;background:#f5f3ff">✨ ${isHi ? 'Qwen3-VL-4B पर अपग्रेड (+15–25% बेहतर)' : 'Upgrade to Qwen3-VL-4B (+15–25% better)'}</button>`
      : '';
    const qwenBtn = (hasSrcPdf && hasUnchecked)
      ? (vpReady
          ? `<button type="button" id="dxfQwenRecoverBtn" class="dxf-preset-btn active" style="background:linear-gradient(135deg,#7c3aed,#4f46e5);border-color:#6d28d9;color:#fff">🧠 ${isHi
              ? ((qr && qr.ran) ? `बचे अनजाँचे (${unchkGl} GL, ${unchkDia} Dia) पर ${vecActiveLbl} चलाएँ` : `छूटे तत्वों (${unchkGl} GL, ${unchkDia} Dia) पर ${vecActiveLbl} चलाएँ`)
              : ((qr && qr.ran) ? `Check Remaining Unchecked (${unchkGl} GL, ${unchkDia} Dia) with ${vecActiveLbl}` : `Recover Missing (${unchkGl} GL, ${unchkDia} Dia) with ${vecActiveLbl}`)}</button>`
          : `<button type="button" id="dxfQwenOpenMgrBtn" class="dxf-preset-btn" style="border-color:#8b5cf6;color:#6d28d9">🧠 ${isHi ? `छूटे तत्वों (${unchkGl} GL, ${unchkDia} Dia) हेतु Qwen3-VL Vision Pack चुनें…` : `Get Qwen3-VL Vision Pack for Missing (${unchkGl} GL, ${unchkDia} Dia)…`}</button>`)
      : '';
    const qrRejected = Number(qr && qr.rejected) || 0;
    const qrRejTxt = qrRejected > 0
      ? (isHi ? ` • ${qrRejected} में AI का उत्तर ड्राइंग के टेक्स्ट से पुष्ट नहीं हुआ, इसलिए खाली छोड़े` : ` • ${qrRejected} AI answers did not match the drawing text and were left blank`)
      : '';
    const qrBadge = (qr && qr.ran)
      ? (!hasUnchecked
          ? `<div style="margin-top:5px;padding:4px 8px;border-radius:5px;background:#ecfdf5;border:1px solid #86efac;font-size:11px;color:#065f46">✅ <b>${isHi ? `${vecActiveLbl} जाँच पूर्ण:` : `${vecActiveLbl} Complete:`}</b> ${isHi
              ? `सभी ${qr.checked} छूटे तत्व जाँचे गए (${qr.elapsedSec}s) → <b>+${qr.recoveredGl} GL</b>, <b>+${qr.recoveredDia} Dia</b> मिले${(missGl > 0 || missDia > 0) ? (qrRejTxt || ' • शेष पर मूल ड्राइंग में टेक्स्ट नहीं मिला') : ' • 100% पूर्ण!'}`
              : `All ${qr.checked} missing crops inspected (${qr.elapsedSec}s) → recovered <b>+${qr.recoveredGl} GL</b>, <b>+${qr.recoveredDia} Dia</b>${(missGl > 0 || missDia > 0) ? (qrRejTxt || ' • remaining have no label in CAD PDF') : ' • 100% complete!'}`}</div>`
          : `<div style="margin-top:5px;padding:4px 8px;border-radius:5px;background:#f5f3ff;border:1px solid #c4b5fd;font-size:11px;color:#4c1d95">🧠 <b>${vecActiveLbl}:</b> ${isHi
              ? `${qr.checked} छूटे तत्व जाँचे गए (${qr.elapsedSec}s) → <b>+${qr.recoveredGl} GL</b>, <b>+${qr.recoveredDia} Dia</b> मिले • अभी <b>${unchkGl} GL, ${unchkDia} Dia</b> अनजाँचे बचे हैं${qrRejTxt}${qr.cancelled ? ' (रोका गया)' : ''}`
              : `Inspected ${qr.checked} missing crops (${qr.elapsedSec}s) → recovered <b>+${qr.recoveredGl} GL</b>, <b>+${qr.recoveredDia} Dia</b> • <b>${unchkGl} GL, ${unchkDia} Dia</b> unchecked left${qrRejTxt}${qr.cancelled ? ' (cancelled)' : ''}`}</div>`)
      : '';
    const qrProgHtml = (hasSrcPdf && hasUnchecked && vpReady)
      ? `<div id="dxfQrProgWrap" class="hidden" style="margin-top:6px;padding:7px 9px;background:#fff;border:1px solid #c4b5fd;border-radius:6px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:#312e81">
            <span id="dxfQrProgTxt">${isHi ? `${vecActiveLbl} शुरू हो रहा है…` : `Starting ${vecActiveLbl}…`}</span>
            <button type="button" id="dxfQrCancelBtn" class="dxf-preset-btn" style="font-size:10px;padding:1px 7px;color:#b91c1c;border-color:#fca5a5">${isHi ? 'रोकें (मिले डेटा रखें)' : 'Stop (Keep Recovered)'}</button>
          </div>
          <div style="height:7px;background:#e2e8f0;border-radius:99px;overflow:hidden;margin-top:5px">
            <div id="dxfQrBar" style="height:100%;width:2%;background:linear-gradient(90deg,#7c3aed,#4f46e5);transition:width 0.2s"></div>
          </div>
        </div>`
      : '';
    return `
      <div class="dxf-u4-cert" style="background:${bg};border:1px solid ${bdr};border-left:4px solid ${bdr};border-radius:7px;padding:9px 11px;margin-bottom:9px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <strong style="font-size:12.5px;color:#0f172a">⚡ Universal v4.6 Engine • ${domLbl} (${Number(ext.elapsedSec) || 0}s)</strong>
          <span style="background:${badgeBg};color:#fff;padding:2px 9px;border-radius:99px;font-weight:700;font-size:11px">${escHtml(cert.grade)} (${Number(cert.overallScore) || 0}/100)</span>
        </div>
        ${renderScaleNotice(ext, isHi)}
        ${renderDiaNotice(ext, isHi)}
        <div style="margin-top:5px">${gatesHtml}</div>
        ${renderReviewList(ext, isHi)}
        ${qrBadge}
        ${(qaBtn || qwenBtn || vecUpgradeBtn) ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${qaBtn}${qwenBtn}${vecUpgradeBtn}</div>` : ''}
        ${qrProgHtml}
      </div>
    `;
  }

  return {
    isTauri,
    checkAvailable,
    hydrateExtracted,
    extractFile,
    cancelExtract,
    openQaOverlay,
    saveSessionArtifact,
    openWritten,
    renderPdfTile,
    checkVisionPack,
    getActiveVisionModelId,
    getActiveVisionModelLabel,
    downloadVisionPack,
    setActiveVisionModel,
    removeVisionModel,
    cancelVisionPackDownload,
    removeVisionPack,
    recoverMissingElements,
    cancelRecoverMissing,
    exportSwmmInpJS,
    inpNotes,
    reviewGroups,
    needsScale,
    setScaleFromTwoPoints,
    renderCertificationBanner
  };
});
