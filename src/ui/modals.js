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

  function openDxfStudio(ctxApi) {
    const isHi = S().lang === 'hi';
    let lastParsedDxf = null;
    let lastFileName = 'imported.dxf';

    const body = root.WL.UI.openModal(
      isHi ? '📐 AutoCAD DXF इम्पोर्ट स्टूडियो (100% Read-Only Rescue Engine)' : '📐 AutoCAD DXF Import Studio (100% Read-Only Rescue Engine)',
      `<div class="field-row">
         <input id="mDxfFile" type="file" accept=".dxf" style="flex:1"/>
         <label style="font-size:11px">Snap (m): <input id="mDxfWeld" type="number" value="0.5" step="0.1" style="width:54px"/></label>
         <label style="font-size:11px">Bridge (m): <input id="mDxfBridge" type="number" value="0" step="1" style="width:50px"/></label>
         <label style="font-size:11px"><input id="mDxfTSplit" type="checkbox" checked style="width:auto"/> T-Split</label>
         <label style="font-size:11px"><input id="mDxfXSplit" type="checkbox" style="width:auto"/> X-Split</label>
         <label style="font-size:11px"><input id="mDxfBoxFilt" type="checkbox" style="width:auto"/> Filter Boxes</label>
       </div>
       <div id="mDxfInfo" class="callout">${isHi ? 'कोई भी AutoCAD .DXF फ़ाइल चुनें — WaterLite मूल फ़ाइल को केवल पढ़ता है (Read-Only), कभी बदलता या करप्ट नहीं करता।' : 'Choose any AutoCAD .DXF file — WaterLite reads it strictly Read-Only in memory and never modifies your original drawing.'}</div>
       <div id="mDxfLayersBox" class="tbl-wrap" style="max-height:260px;display:none"></div>`,
      [
        { label: isHi ? 'बंद करें' : 'Close', cls: 'btn', onClick: root.WL.UI.closeModal },
        {
          label: isHi ? 'नेटवर्क इम्पोर्ट करें' : 'Import Network', cls: 'btn-primary',
          onClick: () => {
            if (!lastParsedDxf) { root.WL.UI.toast(isHi ? 'पहले कोई .DXF फ़ाइल चुनें' : 'Select a .DXF file first'); return; }
            const DXF = root.WaterLiteDXF;
            if (!DXF || !DXF.buildNetworkFromDXF) { root.WL.UI.toast('DXF engine unavailable'); return; }
            const pipeLayers = Array.from(body.querySelectorAll('input[data-dl-pipe]:checked')).map((c) => c.getAttribute('data-dl-pipe'));
            const nodeLayers = Array.from(body.querySelectorAll('input[data-dl-node]:checked')).map((c) => c.getAttribute('data-dl-node'));
            const levelLayers = Array.from(body.querySelectorAll('input[data-dl-lvl]:checked')).map((c) => c.getAttribute('data-dl-lvl'));

            const extracted = DXF.buildNetworkFromDXF(lastParsedDxf, {
              pipeLayers: pipeLayers.length ? pipeLayers : undefined,
              nodeLayers: nodeLayers.length ? nodeLayers : undefined,
              levelLayers: levelLayers.length ? levelLayers : undefined,
              snapTol: Number(body.querySelector('#mDxfWeld').value) || 0.5,
              bridgeGapTol: Number(body.querySelector('#mDxfBridge').value) || 0,
              splitTJunctions: body.querySelector('#mDxfTSplit').checked,
              splitXCrossings: body.querySelector('#mDxfXSplit').checked,
              filterClosedBoxes: body.querySelector('#mDxfBoxFilt').checked,
              explodeBlocks: 'auto'
            });
            if (!extracted || !extracted.ok) {
              body.querySelector('#mDxfInfo').innerHTML = `<span style="color:var(--err)"><b>DXF Error:</b> ${esc((extracted && extracted.error) || 'No valid pipes extracted — check Pipe layer checkboxes.')}</span>`;
              return;
            }
            const converted = DXF.toWaterLiteNetwork(extracted, {
              name: lastFileName.replace(/\.dxf$/i, ''),
              autoAssignSource: true
            });
            const builtNet = converted && converted.network;
            if (builtNet && builtNet.nodes && builtNet.nodes.length) {
              root.WL.State.snapshotNetwork();
              S().network = root.WL.State.ensureNetworkArrays(builtNet);
              S().projectName = builtNet.name || S().projectName;
              S().zoning = null; S().design = null; S().selected = null;
              root.WL.UI.closeModal();
              ctxApi.fullRefresh(true);
              root.WL.UI.toast(isHi
                ? `DXF इम्पोर्ट सफल: ${builtNet.nodes.length} नोड्स, ${builtNet.links.length} पाइप`
                : `Imported DXF: ${builtNet.nodes.length} nodes, ${builtNet.links.length} pipes`);
            } else {
              root.WL.UI.toast('No nodes found in selected DXF layers');
            }
          }
        }
      ]
    );

    body.querySelector('#mDxfFile').addEventListener('change', (ev) => {
      const f = ev.target.files && ev.target.files[0];
      if (!f) return;
      lastFileName = f.name;
      const infoEl = body.querySelector('#mDxfInfo');
      const lyrBox = body.querySelector('#mDxfLayersBox');
      infoEl.textContent = isHi ? `${f.name} पढ़ा जा रहा है…` : `Reading ${f.name}…`;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const DXF = root.WaterLiteDXF;
          if (!DXF || !DXF.parseDXF) throw new Error('WaterLiteDXF module not loaded');
          const text = String(reader.result || '');
          if (text.startsWith('AutoCAD Binary DXF') || text.startsWith('AC10')) {
            throw new Error(isHi ? 'यह Binary DXF / DWG फ़ाइल है — कृपया AutoCAD में ASCII DXF के रूप में Save As करें।' : 'Binary DXF/DWG detected — please Save As ASCII DXF in AutoCAD.');
          }
          lastParsedDxf = DXF.parseDXF(text, f.name);
          const layers = lastParsedDxf.layers || [];
          const totalLines = (lastParsedDxf.raw && lastParsedDxf.raw.lines ? lastParsedDxf.raw.lines.length : 0);
          const totalTexts = (lastParsedDxf.raw && lastParsedDxf.raw.texts ? lastParsedDxf.raw.texts.length : 0);
          infoEl.innerHTML = `<b>${esc(f.name)}</b>: <b>${layers.length}</b> layers • <b>${totalLines.toLocaleString()}</b> lines/polylines • <b>${totalTexts.toLocaleString()}</b> texts (Scale: ${lastParsedDxf.suggestedScale || 1}). ${isHi ? 'नीचे लेयर्स जाँचें और "नेटवर्क इम्पोर्ट करें" दबाएँ।' : 'Verify layers below and click "Import Network".'}`;

          const rows = layers.slice(0, 120).map((ly) => {
            const pChk = ly.suggestedRole === 'pipe' || (ly.lines > 0 && layers.length <= 3) ? 'checked' : '';
            const nChk = ly.suggestedRole === 'node' ? 'checked' : '';
            const tChk = ly.suggestedRole === 'level' || ly.texts > 0 ? 'checked' : '';
            return `<tr>
              <td><b>${esc(ly.name)}</b></td>
              <td>${ly.lines || 0}</td>
              <td>${ly.points || 0}</td>
              <td>${ly.texts || 0}</td>
              <td><input type="checkbox" data-dl-pipe="${esc(ly.name)}" ${pChk} style="width:auto"/></td>
              <td><input type="checkbox" data-dl-node="${esc(ly.name)}" ${nChk} style="width:auto"/></td>
              <td><input type="checkbox" data-dl-lvl="${esc(ly.name)}" ${tChk} style="width:auto"/></td>
            </tr>`;
          }).join('');
          lyrBox.innerHTML = `<table class="wl-tbl"><thead><tr><th>Layer</th><th>Lines</th><th>Pts</th><th>Texts</th><th>Pipe</th><th>Node</th><th>GL/Txt</th></tr></thead><tbody>${rows}</tbody></table>`;
          lyrBox.style.display = 'block';
        } catch (err) {
          lastParsedDxf = null;
          infoEl.innerHTML = `<span style="color:var(--err)">DXF parse error: ${esc(err.message)}</span>`;
        }
      };
      reader.readAsText(f);
    });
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
            st.network.georef = Object.assign({}, g, {
              enabled: true,
              zone: Number(body.querySelector('#mgZone').value) || 44,
              anchorLat: Number(body.querySelector('#mgLat').value) || 25.3176,
              anchorLng: Number(body.querySelector('#mgLng').value) || 82.9739
            });
            st.display.customMapUrl = body.querySelector('#mgCustomUrl').value.trim();
            if (st.display.customMapUrl) {
              st.display.bgMap = 'custom';
              const sel = document.getElementById('bgMapSelect'); if (sel) sel.value = 'custom';
            }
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
    const checks = root.WL.Kml.ALL_FOLDERS.map((f) => `<label class="field-row" style="font-size:11.5px"><input type="checkbox" data-kf="${f}" checked style="width:auto"/> ${f}</label>`).join('');
    const body = root.WL.UI.openModal(
      '🌍 Selective 11-Folder KML / KMZ Export',
      `<div class="grid-3">${checks}</div>`,
      [
        { label: 'Close', cls: 'btn', onClick: root.WL.UI.closeModal },
        {
          label: '⬇ Download .KML', cls: 'btn',
          onClick: () => {
            const sel = Array.from(body.querySelectorAll('[data-kf]:checked')).map((c) => c.getAttribute('data-kf'));
            root.WL.UI.downloadText(root.WL.Kml.exportKML(st.network, st.results, st.zoning, { folders: sel }), `${root.WL.UI.safeSlug(st.projectName)}.kml`, 'application/vnd.google-earth.kml+xml');
            root.WL.UI.closeModal();
          }
        },
        {
          label: '⬇ Download .KMZ (Compressed)', cls: 'btn-primary',
          onClick: () => {
            const sel = Array.from(body.querySelectorAll('[data-kf]:checked')).map((c) => c.getAttribute('data-kf'));
            root.WL.UI.downloadBytes(root.WL.Kml.exportKMZ(st.network, st.results, st.zoning, { folders: sel }), `${root.WL.UI.safeSlug(st.projectName)}.kmz`, 'application/vnd.google-earth.kmz');
            root.WL.UI.closeModal();
          }
        }
      ]
    );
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
