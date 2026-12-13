/**
 * WaterLite v3.0 — Reusable Modal Controllers
 * DXF Import Studio, Georef & Custom XYZ URL, Offline Maps, L-Section Viewer,
 * Selective 11-Folder KML/KMZ Export, Context Help, CPHEEO Reference & Optional Tour.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Modals = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const S = () => root.WL.State.store;
  const esc = (s) => root.WL.Spatial.escHtml(s);

  function openDxfStudio() {
    if (root.WL && root.WL.DxfStudio && root.WL.DxfStudio.open) {
      root.WL.DxfStudio.open();
    } else {
      root.WL.UI.toast('DXF Studio not loaded');
    }
  }

  function openGeorefModal() {
    const st = S();
    const g = (st.network && st.network.georef) || { enabled: true, mode: 'anchor', zone: 44, hemisphere: 'N', anchorLat: 25.3176, anchorLng: 82.9739, metersPerPixel: 1.0 };
    const body = root.WL.UI.openModal(
      '🌐 Georeferencing & Custom Map XYZ URL',
      `<div class="grid-3">
        <label class="field"><span>UTM Zone</span><input id="mgZone" type="number" min="1" max="60" value="${g.zone || 44}"/></label>
        <label class="field"><span>Anchor Lat</span><input id="mgLat" type="number" step="0.0001" value="${g.anchorLat || 25.3176}"/></label>
        <label class="field"><span>Anchor Lng</span><input id="mgLng" type="number" step="0.0001" value="${g.anchorLng || 82.9739}"/></label>
      </div>
      <label class="field"><span>Custom XYZ Tile URL (e.g. https://tile.openstreetmap.org/{z}/{x}/{y}.png)</span>
        <input id="mgCustomUrl" type="text" value="${esc(st.display.customMapUrl || '')}" placeholder="https://.../{z}/{x}/{y}.png"/>
      </label>`,
      [
        { label: 'Close', cls: 'btn', onClick: root.WL.UI.closeModal },
        {
          label: 'Apply Georef', cls: 'btn-primary',
          onClick: () => {
            const nextGeo = Object.assign({}, st.network.geo || g, {
              enabled: true,
              zone: Number(body.querySelector('#mgZone').value) || 44,
              anchorLat: Number(body.querySelector('#mgLat').value) || 25.3176,
              anchorLng: Number(body.querySelector('#mgLng').value) || 82.9739
            });
            st.network.georef = nextGeo;
            st.network.geo = nextGeo;
            st.display.customMapUrl = body.querySelector('#mgCustomUrl').value.trim();
            if (st.display.customMapUrl) {
              st.display.bgMap = 'custom';
              const sel = document.getElementById('bgMapSelect'); if (sel) sel.value = 'custom';
            }
            if (root.WL.Viewport && root.WL.Viewport.clearTileCache) root.WL.Viewport.clearTileCache();
            root.WL.UI.closeModal();
            root.WL.Canvas.render();
            root.WL.UI.toast('Georeferencing updated');
          }
        }
      ]
    );
  }

  function openOfflineMapModal() {
    const st = S();
    root.WL.UI.openModal(
      '📡 Offline Map Mode & Canvas Snapshot',
      `<label class="field-row" style="font-size:12px"><input id="moOffOnly" type="checkbox" ${st.display.offlineOnly ? 'checked' : ''} style="width:auto"/> Strict Offline Mode (never request online map tiles)</label>
       <div class="callout">Export high-resolution PNG snapshot of the current CAD view with all overlays and labels cleanly baked in.</div>`,
      [
        { label: 'Close', cls: 'btn', onClick: root.WL.UI.closeModal },
        {
          label: '⬇ Download PNG Snapshot', cls: 'btn',
          onClick: () => {
            const c = document.getElementById('networkCanvas');
            if (c) {
              const a = document.createElement('a');
              a.href = c.toDataURL('image/png');
              a.download = `${root.WL.UI.safeSlug(st.projectName)}-map.png`;
              a.click();
            }
          }
        },
        {
          label: 'Save Setting', cls: 'btn-primary',
          onClick: () => {
            st.display.offlineOnly = Boolean(document.getElementById('moOffOnly') && document.getElementById('moOffOnly').checked);
            root.WL.UI.closeModal();
            root.WL.Canvas.render();
          }
        }
      ]
    );
  }

  function openLSectionModal() {
    const st = S();
    const isSewer = st.module === 'sewer';
    const prof = root.WL.DxfWriter.extractTrunkProfile(st.network, st.results, { isSewer, vExag: 10 });
    if (!prof.ok) { root.WL.UI.toast(prof.error); return; }

    root.WL.UI.openModal(
      `📈 Longitudinal Section (${isSewer ? 'Gravity Sewer GL/IL/Depth' : 'Water Trunk + HGL'}) — ${prof.totalLengthM} m`,
      `<div class="kpi-grid">
         <div class="kpi hi"><div class="kpi-l">Trunk Length</div><div class="kpi-v">${prof.totalLengthM} m</div></div>
         <div class="kpi"><div class="kpi-l">Stations</div><div class="kpi-v">${prof.stationCount}</div></div>
         <div class="kpi"><div class="kpi-l">Max Depth</div><div class="kpi-v">${prof.maxDepth.toFixed(2)} m</div></div>
       </div>
       <div>${root.WL.DxfWriter.buildLSectionSVG(prof)}</div>`,
      [
        { label: 'Close', cls: 'btn', onClick: root.WL.UI.closeModal },
        {
          label: '⬇ Download AutoCAD L-Section DXF', cls: 'btn-primary',
          onClick: () => {
            root.WL.UI.downloadText(root.WL.DxfWriter.exportLSectionDXF(prof), `${root.WL.UI.safeSlug(st.projectName)}-lsection.dxf`, 'application/dxf');
            root.WL.State.registerOutput({ id: 'lsec_dxf', kind: 'DXF', title: 'L-Section DXF', detail: `${prof.totalLengthM} m` });
          }
        }
      ]
    );
  }

  function openKmlExportModal() {
    const st = S();
    const isHi = st.lang === 'hi';
    const nodeCount = (st.network && st.network.nodes && st.network.nodes.length) || 0;
    const cleanDefault = new Set(['network', 'tanks', 'tubewells', 'valves', 'prv', 'zones', 'dma', 'wards', 'barriers']);
    const labels = {
      network: isHi ? 'पाइप नेटवर्क (Pipes)' : 'Pipes / Network',
      junctions: isHi ? `जंक्शन बिंदु (${nodeCount})` : `Junctions (${nodeCount})`,
      tanks: isHi ? 'टैंक / OHT / स्रोत' : 'Tanks / OHT / Sources',
      tubewells: isHi ? 'ट्यूबवेल (Tubewells)' : 'Tubewells',
      valves: isHi ? 'वाल्व (Valves)' : 'Valves',
      prv: 'PRV',
      zones: isHi ? 'ज़ोन (OZ Zones)' : 'Zones (OZ)',
      dma: 'DMA',
      wards: isHi ? 'वार्ड (Wards)' : 'Wards',
      barriers: isHi ? 'नाला / बाधाएँ (Barriers)' : 'Barriers',
      arrows: isHi ? 'प्रवाह तीर (Flow Arrows)' : 'Flow Arrows'
    };
    const defaultChecked = (f) => (nodeCount > 120 ? cleanDefault.has(f) : true);
    const checks = root.WL.Kml.ALL_FOLDERS.map((f) =>
      `<label class="field-row" style="font-size:12px"><input type="checkbox" data-kf="${f}" ${defaultChecked(f) ? 'checked' : ''} style="width:auto"/> ${esc(labels[f] || f)}</label>`
    ).join('');
    const body = root.WL.UI.openModal(
      isHi ? '🌍 KML / KMZ में क्या शामिल करें चुनें' : '🌍 Selective KML / KMZ Export',
      `<div class="field-row" style="gap:6px;margin-bottom:8px;flex-wrap:wrap">
         <button type="button" id="kmPresetClean" class="btn-tiny">✨ ${isHi ? 'साफ़ मैप (पाइप + टैंक + ज़ोन)' : 'Clean Map (Pipes + Tanks)'}</button>
         <button type="button" id="kmPresetAll" class="btn-tiny">☑ ${isHi ? 'सभी 11 फ़ोल्डर' : 'Select All 11'}</button>
         <button type="button" id="kmPresetPipes" class="btn-tiny">〰 ${isHi ? 'केवल पाइप' : 'Pipes Only'}</button>
       </div>
       <div class="grid-3">${checks}</div>
       <label class="field-row" style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border-soft);font-size:12px">
         <input id="kmShowJuncLbl" type="checkbox" ${nodeCount <= 120 ? 'checked' : ''} style="width:auto"/>
         <span>🏷️ ${isHi ? 'जंक्शन लेबल दिखाएँ (J-1, J-2… बड़े नक्शे में बंद रखने से Google Earth साफ़ दिखता है)' : 'Show Junction Labels (turn OFF on large towns for clean Google Earth view)'}</span>
       </label>`,
      [
        { label: isHi ? 'बंद करें' : 'Close', cls: 'btn', onClick: root.WL.UI.closeModal },
        {
          label: '⬇ .KML', cls: 'btn',
          onClick: () => {
            const sel = Array.from(body.querySelectorAll('[data-kf]:checked')).map((c) => c.getAttribute('data-kf'));
            if (!sel.length) { root.WL.UI.toast(isHi ? 'कम से कम एक लेयर चुनें' : 'Select at least one layer'); return; }
            const showJunctionLabels = Boolean(body.querySelector('#kmShowJuncLbl') && body.querySelector('#kmShowJuncLbl').checked);
            root.WL.UI.downloadText(root.WL.Kml.exportKML(st.network, st.results, st.zoning, { folders: sel, showJunctionLabels, sewerSelectedOpt: st.sewerSelectedOpt }), `${root.WL.UI.safeSlug(st.projectName)}-georef.kml`, 'application/vnd.google-earth.kml+xml');
            root.WL.UI.closeModal();
          }
        },
        {
          label: isHi ? '⬇ .KMZ (कम्प्रेस्ड)' : '⬇ .KMZ (Compressed)', cls: 'btn-primary',
          onClick: () => {
            const sel = Array.from(body.querySelectorAll('[data-kf]:checked')).map((c) => c.getAttribute('data-kf'));
            if (!sel.length) { root.WL.UI.toast(isHi ? 'कम से कम एक लेयर चुनें' : 'Select at least one layer'); return; }
            const showJunctionLabels = Boolean(body.querySelector('#kmShowJuncLbl') && body.querySelector('#kmShowJuncLbl').checked);
            root.WL.UI.downloadBytes(root.WL.Kml.exportKMZ(st.network, st.results, st.zoning, { folders: sel, showJunctionLabels, sewerSelectedOpt: st.sewerSelectedOpt }), `${root.WL.UI.safeSlug(st.projectName)}-georef.kmz`, 'application/vnd.google-earth.kmz');
            root.WL.UI.closeModal();
          }
        }
      ]
    );
    if (!body) return;
    const setPreset = (set) => body.querySelectorAll('[data-kf]').forEach((cb) => { cb.checked = set.has(cb.getAttribute('data-kf')); });
    body.querySelector('#kmPresetClean').addEventListener('click', () => setPreset(cleanDefault));
    body.querySelector('#kmPresetAll').addEventListener('click', () => setPreset(new Set(root.WL.Kml.ALL_FOLDERS)));
    body.querySelector('#kmPresetPipes').addEventListener('click', () => setPreset(new Set(['network'])));
  }

  function openHelpModal() {
    const st = S();
    const isHi = st.lang === 'hi';
    const guide = root.WL.I18n.TAB_HELP[st.activeTab] || root.WL.I18n.TAB_HELP.project;
    root.WL.UI.openModal(
      `❓ ${isHi ? 'चरण मार्गदर्शिका' : 'Step Guide'} — ${st.activeTab.toUpperCase()}`,
      `<div class="callout" style="font-size:12.5px">${esc(isHi ? guide.hi : guide.en)}</div>
       <div class="callout"><b>Shortcuts:</b> <code>1</code> Layout • <code>2</code> Zones • <code>3</code> Design • <code>F</code> Fit View • <code>Ctrl+Z/Y</code> Undo/Redo • <code>Shift+Drag</code> Pan • <code>Double-Click</code> Finish Polyline/Polygon</div>`
    );
  }

  function openCpheeoModal() {
    const isHi = S().lang === 'hi';
    root.WL.UI.openModal(
      isHi ? '📘 CPHEEO जल आपूर्ति व सीवरेज मानक सारांश' : '📘 CPHEEO Water & Sewerage Reference',
      `<table class="wl-tbl"><thead><tr><th>Parameter</th><th>CPHEEO Standard</th></tr></thead><tbody>
        <tr><td>Urban 24×7 Supply</td><td>135–150 LPCD, Peak Factor 2.5, Loss ≤ 15%</td></tr>
        <tr><td>Min Residual Pressure</td><td>≥ 17 m (3+ storey) / ≥ 12 m (2-storey), Max ≤ 35 m</td></tr>
        <tr><td>Water Velocity &amp; Headloss</td><td>0.3 – 3.0 m/s, Max Unit Headloss ≤ 10 m/km</td></tr>
        <tr><td>Operational Zone (OZ)</td><td>≤ 50,000 Pop / ≤ 10,000 HSC; 1–4 DMAs (≤ 3,000 HSC/DMA)</td></tr>
        <tr><td>OHT &amp; CWR Storage</td><td>OHT ≥ 33% + 1/3 Fire; UPJN CWR 25% if &gt;3 New Tubewells</td></tr>
        <tr><td>Gravity Sewer</td><td>Manning n=0.013, Min V 0.6/0.8 m/s, Max d/D 0.80, MH ≤ 30 m</td></tr>
        <tr><td>Intze OHT Design</td><td>IS 3370:2021 (WSM), IS 456, IS 1893 Pt 2, IS 875 Pt 3</td></tr>
      </tbody></table>`
    );
  }

  function openTourModal() {
    const isHi = S().lang === 'hi';
    root.WL.UI.openModal(
      isHi ? '▶ WaterLite v3.0 कार्यप्रवाह टूर' : '▶ WaterLite v3.0 Guided Tour',
      `<ol style="line-height:1.8;margin:0;padding-left:18px;font-size:12.5px">
        <li><b>① Project:</b> Load a built-in CPHEEO sample or import DXF / EPANET .INP / KML-KMZ.</li>
        <li><b>② Network:</b> Draw Roads, Spots, Wards &amp; Barriers → Build Layout, Auto-Join (50m) &amp; Auto-Repair.</li>
        <li><b>③ Population:</b> Edit Wards (Annex 2.7) &amp; ULB Census → Pick from 6 CPHEEO methods &amp; Apply Nodal Loads.</li>
        <li><b>④ Zoning:</b> Run OZ/DMA Zoning (Water) or Compare Terrain PS Options (Sewer).</li>
        <li><b>⑤ Design:</b> Run Multi-Constraint Optimizer (+ PRV &amp; Surge) or Gravity Sewer Auto-Designer.</li>
        <li><b>⑥ Simulation:</b> Run SSA / 24-48-72h EPS with custom OHT filling windows &amp; fire flow.</li>
        <li><b>⑦ Tank Design:</b> Design every Intze OHT with 4 live in-browser drawing sheets, DXF, Calc &amp; BBS.</li>
        <li><b>⑧ Outputs:</b> Download Live-Formula DPR Excel (.xlsx), CAD DXF, L-Section, KML/KMZ &amp; Edit SOR Rates.</li>
      </ol>`
    );
  }

  return {
    openDxfStudio,
    openGeorefModal,
    openOfflineMapModal,
    openLSectionModal,
    openKmlExportModal,
    openHelpModal,
    openCpheeoModal,
    openTourModal
  };
});
