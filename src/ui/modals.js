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
    let lastExtracted = null;
    let lastFileName = 'imported.dxf';
    let hoveredLayer = null;
    let previewMode = 'layers'; // 'layers' | 'extracted'
    let pv = { x: 0, y: 0, zoom: 1, minX: 0, maxX: 100, minY: 0, maxY: 100 };

    const body = root.WL.UI.openModal(
      isHi ? '📐 AutoCAD DXF इम्पोर्ट स्टूडियो (लाइव प्रीव्यू + Read-Only Rescue Engine)' : '📐 AutoCAD DXF Import Studio (Live Preview + Read-Only Rescue Engine)',
      `<div class="field-row">
         <input id="mDxfFile" type="file" accept=".dxf" style="flex:1"/>
         <label style="font-size:11px">Snap (m): <input id="mDxfWeld" type="number" value="0.5" step="0.1" style="width:52px"/></label>
         <label style="font-size:11px">Bridge (m): <input id="mDxfBridge" type="number" value="0" step="1" style="width:48px"/></label>
         <label style="font-size:11px"><input id="mDxfTSplit" type="checkbox" checked style="width:auto"/> T-Split</label>
         <label style="font-size:11px"><input id="mDxfXSplit" type="checkbox" style="width:auto"/> X-Split</label>
         <label style="font-size:11px"><input id="mDxfBoxFilt" type="checkbox" style="width:auto"/> Filter Boxes</label>
       </div>
       <div id="mDxfInfo" class="callout">${isHi ? 'कोई भी AutoCAD .DXF फ़ाइल चुनें — लेयर्स टिक/अनटिक करते ही दाईं ओर लाइव ज़ूम/पैन प्रीव्यू तुरंत अपडेट होगा (मूल फ़ाइल 100% सुरक्षित व Read-Only रहती है)।' : 'Choose any AutoCAD .DXF file — toggling layers updates the live 60× zoom/pan preview on the right immediately (original file stays 100% Read-Only).'}</div>
       <div id="mDxfSplit" class="dxf-split">
         <div class="dxf-left-col">
           <div class="field-row" style="justify-content:space-between">
             <span style="font-size:11px;font-weight:700">${isHi ? 'लेयर चयन (होवर करें = हाइलाइट)' : 'Layers (Hover = Highlight)'}</span>
             <div class="field-row">
               <button id="mDxfAllPipes" type="button" class="btn-tiny">${isHi ? 'सभी पाइप' : 'All Pipes'}</button>
               <button id="mDxfNoPipes" type="button" class="btn-tiny">${isHi ? 'कोई नहीं' : 'None'}</button>
             </div>
           </div>
           <div id="mDxfLayersBox" class="tbl-wrap" style="flex:1;max-height:none">
             <div style="padding:18px;text-align:center;color:var(--text-dim)">${isHi ? 'DXF फ़ाइल चुनने पर सभी लेयर्स यहाँ दिखेंगी।' : 'Select a DXF file to inspect layers.'}</div>
           </div>
         </div>
         <div class="dxf-preview-wrap">
           <canvas id="mDxfCanvas"></canvas>
           <div id="mDxfPvBadge" class="dxf-preview-badge">${isHi ? 'लाइव DXF प्रीव्यू (Scroll = Zoom, Drag = Pan)' : 'Live DXF Preview (Scroll = Zoom, Drag = Pan)'}</div>
           <div class="dxf-preview-bar">
             <button id="mDxfPvZIn" type="button" class="btn-tiny">+</button>
             <button id="mDxfPvZOut" type="button" class="btn-tiny">−</button>
             <button id="mDxfPvFit" type="button" class="btn-tiny">⤢ Fit</button>
             <button id="mDxfPvExp" type="button" class="btn-tiny" title="Expand Preview">⛶</button>
           </div>
         </div>
       </div>`,
      [
        { label: isHi ? 'बंद करें' : 'Close', cls: 'btn', onClick: root.WL.UI.closeModal },
        {
          label: isHi ? '🔍 नेटवर्क प्रीव्यू (Extract)' : '🔍 Preview Extracted Network', cls: 'btn',
          onClick: () => runExtract(false)
        },
        {
          label: isHi ? '✓ कैनवास पर इम्पोर्ट करें' : '✓ Import to Canvas', cls: 'btn-primary',
          onClick: () => runExtract(true)
        }
      ],
      { wide: true }
    );

    const pvCanvas = body.querySelector('#mDxfCanvas');
    const pvCtx = pvCanvas.getContext('2d');
    const pvBadge = body.querySelector('#mDxfPvBadge');

    function getCheckedLayers(attr) {
      return new Set(Array.from(body.querySelectorAll(`input[${attr}]:checked`)).map((c) => c.getAttribute(attr)));
    }

    function fitPreview() {
      const rect = pvCanvas.parentElement.getBoundingClientRect();
      const w = Math.max(200, rect.width || 520), h = Math.max(200, rect.height || 360);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      pvCanvas.width = Math.round(w * dpr);
      pvCanvas.height = Math.round(h * dpr);
      pvCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      const pipeSet = getCheckedLayers('data-dl-pipe');
      const lines = (lastParsedDxf && lastParsedDxf.raw && lastParsedDxf.raw.lines) || [];
      const useLines = lines.filter((l) => !pipeSet.size || pipeSet.has(l.layer));
      const src = useLines.length ? useLines : lines;
      for (let i = 0; i < src.length; i++) {
        const pts = src[i].pts;
        for (let j = 0; j < pts.length; j++) {
          const x = pts[j].x, y = -pts[j].y;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
      if (!Number.isFinite(minX)) { minX = 0; maxX = 100; minY = 0; maxY = 100; }
      const spanX = Math.max(1e-3, maxX - minX), spanY = Math.max(1e-3, maxY - minY);
      const zoom = Math.min((w - 36) / spanX, (h - 36) / spanY);
      pv = {
        minX, maxX, minY, maxY, zoom,
        x: (w - spanX * zoom) * 0.5 - minX * zoom,
        y: (h - spanY * zoom) * 0.5 - minY * zoom
      };
      drawPreview();
    }

    function drawPreview() {
      const rect = pvCanvas.parentElement.getBoundingClientRect();
      const w = Math.max(200, rect.width || 520), h = Math.max(200, rect.height || 360);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (pvCanvas.width !== Math.round(w * dpr) || pvCanvas.height !== Math.round(h * dpr)) {
        pvCanvas.width = Math.round(w * dpr);
        pvCanvas.height = Math.round(h * dpr);
      }
      pvCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const isDark = S().theme === 'dark';
      pvCtx.fillStyle = isDark ? '#0b1220' : '#f8fafc';
      pvCtx.fillRect(0, 0, w, h);

      if (!lastParsedDxf) return;
      const sx = (x) => x * pv.zoom + pv.x;
      const sy = (y) => (-y) * pv.zoom + pv.y;

      if (previewMode === 'extracted' && lastExtracted && lastExtracted.ok) {
        const nm = new Map(lastExtracted.nodes.map((n) => [n.id, n]));
        const sc = lastParsedDxf.suggestedScale || 1;
        pvCtx.beginPath();
        lastExtracted.links.forEach((l) => {
          const pts = l.pts && l.pts.length >= 2 ? l.pts : [nm.get(l.from), nm.get(l.to)];
          if (!pts[0] || !pts[pts.length - 1]) return;
          pvCtx.moveTo(sx(pts[0].x / sc), sy(pts[0].y / sc));
          for (let k = 1; k < pts.length; k++) pvCtx.lineTo(sx(pts[k].x / sc), sy(pts[k].y / sc));
        });
        pvCtx.strokeStyle = '#0284c7';
        pvCtx.lineWidth = 1.8;
        pvCtx.stroke();

        pvCtx.fillStyle = '#22c55e';
        const step = Math.max(1, Math.floor(lastExtracted.nodes.length / 4000));
        for (let i = 0; i < lastExtracted.nodes.length; i += step) {
          const n = lastExtracted.nodes[i];
          pvCtx.fillRect(sx(n.x / sc) - 1.5, sy(n.y / sc) - 1.5, 3, 3);
        }
        pvBadge.textContent = `Extracted Preview: ${lastExtracted.nodes.length.toLocaleString()} nodes • ${lastExtracted.links.length.toLocaleString()} pipes • ${lastExtracted.components.length} component(s)`;
        return;
      }

      const DXF = root.WaterLiteDXF;
      const pipeSet = getCheckedLayers('data-dl-pipe');
      const lines = (lastParsedDxf.raw && lastParsedDxf.raw.lines) || [];

      pvCtx.beginPath();
      let dimCnt = 0;
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i];
        if (pipeSet.has(ln.layer) || ln.layer === hoveredLayer) continue;
        const pts = ln.pts;
        pvCtx.moveTo(sx(pts[0].x), sy(pts[0].y));
        for (let j = 1; j < pts.length; j++) pvCtx.lineTo(sx(pts[j].x), sy(pts[j].y));
        dimCnt++;
      }
      if (dimCnt) {
        pvCtx.strokeStyle = isDark ? 'rgba(148,163,184,0.16)' : 'rgba(148,163,184,0.28)';
        pvCtx.lineWidth = 1;
        pvCtx.stroke();
      }

      const byCol = new Map();
      let shownCnt = 0;
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i];
        if (!pipeSet.has(ln.layer)) continue;
        const col = (DXF && DXF.aciToHex) ? DXF.aciToHex(ln.color) : '#0284c7';
        const effCol = (isDark && col === '#1e293b') ? '#38bdf8' : col;
        let arr = byCol.get(effCol);
        if (!arr) { arr = []; byCol.set(effCol, arr); }
        arr.push(ln.pts);
        shownCnt++;
      }
      byCol.forEach((polyList, col) => {
        pvCtx.beginPath();
        for (let i = 0; i < polyList.length; i++) {
          const pts = polyList[i];
          pvCtx.moveTo(sx(pts[0].x), sy(pts[0].y));
          for (let j = 1; j < pts.length; j++) pvCtx.lineTo(sx(pts[j].x), sy(pts[j].y));
        }
        pvCtx.strokeStyle = col;
        pvCtx.lineWidth = 1.4;
        pvCtx.stroke();
      });

      if (hoveredLayer) {
        pvCtx.beginPath();
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].layer !== hoveredLayer) continue;
          const pts = lines[i].pts;
          pvCtx.moveTo(sx(pts[0].x), sy(pts[0].y));
          for (let j = 1; j < pts.length; j++) pvCtx.lineTo(sx(pts[j].x), sy(pts[j].y));
        }
        pvCtx.strokeStyle = '#facc15';
        pvCtx.lineWidth = 2.6;
        pvCtx.stroke();
      }

      pvBadge.textContent = `${isHi ? 'दिख रही लाइन्स' : 'Selected Lines'}: ${shownCnt.toLocaleString()} / ${lines.length.toLocaleString()}${hoveredLayer ? ` • Highlight: ${hoveredLayer}` : ''}`;
    }

    function runExtract(importNow) {
      if (!lastParsedDxf) { root.WL.UI.toast(isHi ? 'पहले कोई .DXF फ़ाइल चुनें' : 'Select a .DXF file first'); return; }
      const DXF = root.WaterLiteDXF;
      const pipeLayers = Array.from(getCheckedLayers('data-dl-pipe'));
      const nodeLayers = Array.from(getCheckedLayers('data-dl-node'));
      const levelLayers = Array.from(getCheckedLayers('data-dl-lvl'));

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
        body.querySelector('#mDxfInfo').innerHTML = `<span style="color:var(--err)"><b>DXF Error:</b> ${esc((extracted && extracted.error) || 'No valid pipes extracted — check Pipe layers.')}</span>`;
        return;
      }
      lastExtracted = extracted;
      previewMode = 'extracted';
      body.querySelector('#mDxfInfo').innerHTML = `✅ <b>Extracted:</b> <b>${extracted.nodes.length.toLocaleString()}</b> nodes • <b>${extracted.links.length.toLocaleString()}</b> pipes • <b>${(extracted.stats.totalLengthM / 1000).toFixed(2)} km</b> • <b>${extracted.components.length}</b> component(s). ${extracted.qaWarnings && extracted.qaWarnings[0] ? esc(extracted.qaWarnings[0]) : ''}`;
      drawPreview();

      if (!importNow) return;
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
      }
    }

    let pvPan = false, pvStart = { x: 0, y: 0 };
    pvCanvas.addEventListener('mousedown', (e) => { pvPan = true; pvStart = { x: e.clientX - pv.x, y: e.clientY - pv.y }; });
    window.addEventListener('mousemove', (e) => { if (!pvPan) return; pv.x = e.clientX - pvStart.x; pv.y = e.clientY - pvStart.y; drawPreview(); });
    window.addEventListener('mouseup', () => { pvPan = false; });
    pvCanvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = pvCanvas.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const wx = (mx - pv.x) / pv.zoom, wy = (my - pv.y) / pv.zoom;
      const f = e.deltaY < 0 ? 1.25 : 0.8;
      pv.zoom = Math.max(1e-5, pv.zoom * f);
      pv.x = mx - wx * pv.zoom;
      pv.y = my - wy * pv.zoom;
      drawPreview();
    }, { passive: false });

    body.querySelector('#mDxfPvZIn').addEventListener('click', () => { pv.zoom *= 1.35; drawPreview(); });
    body.querySelector('#mDxfPvZOut').addEventListener('click', () => { pv.zoom *= 0.74; drawPreview(); });
    body.querySelector('#mDxfPvFit').addEventListener('click', fitPreview);
    body.querySelector('#mDxfPvExp').addEventListener('click', () => {
      body.querySelector('#mDxfSplit').classList.toggle('expanded');
      setTimeout(fitPreview, 40);
    });
    body.querySelector('#mDxfAllPipes').addEventListener('click', () => {
      body.querySelectorAll('input[data-dl-pipe]').forEach((c) => { c.checked = true; });
      previewMode = 'layers'; drawPreview();
    });
    body.querySelector('#mDxfNoPipes').addEventListener('click', () => {
      body.querySelectorAll('input[data-dl-pipe]').forEach((c) => { c.checked = false; });
      previewMode = 'layers'; drawPreview();
    });

    body.querySelector('#mDxfFile').addEventListener('change', (ev) => {
      const f = ev.target.files && ev.target.files[0];
      if (!f) return;
      lastFileName = f.name;
      lastExtracted = null;
      previewMode = 'layers';
      const infoEl = body.querySelector('#mDxfInfo');
      const lyrBox = body.querySelector('#mDxfLayersBox');
      infoEl.textContent = isHi ? `${f.name} पढ़ा जा रहा है…` : `Reading ${f.name}…`;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const DXF = root.WaterLiteDXF;
          const text = String(reader.result || '');
          if (text.startsWith('AutoCAD Binary DXF') || text.startsWith('AC10')) {
            throw new Error(isHi ? 'यह Binary DXF / DWG फ़ाइल है — AutoCAD में ASCII DXF के रूप में Save As करें।' : 'Binary DXF/DWG detected — please Save As ASCII DXF.');
          }
          lastParsedDxf = DXF.parseDXF(text, f.name);
          const layers = lastParsedDxf.layers || [];
          const totalLines = (lastParsedDxf.raw && lastParsedDxf.raw.lines ? lastParsedDxf.raw.lines.length : 0);
          const totalTexts = (lastParsedDxf.raw && lastParsedDxf.raw.texts ? lastParsedDxf.raw.texts.length : 0);
          infoEl.innerHTML = `<b>${esc(f.name)}</b>: <b>${layers.length}</b> layers • <b>${totalLines.toLocaleString()}</b> lines • <b>${totalTexts.toLocaleString()}</b> texts. ${isHi ? 'लेयर्स टिक/अनटिक कर दाईं ओर लाइव प्रीव्यू देखें।' : 'Toggle layers to inspect live preview on the right.'}`;

          const rows = layers.slice(0, 120).map((ly) => {
            const pChk = ly.suggestedRole === 'pipe' || (ly.lines > 0 && layers.length <= 3) ? 'checked' : '';
            const nChk = ly.suggestedRole === 'node' ? 'checked' : '';
            const tChk = ly.suggestedRole === 'level' || ly.texts > 0 ? 'checked' : '';
            const firstColor = (ly.colors && ly.colors[0] != null && DXF.aciToHex) ? DXF.aciToHex(ly.colors[0]) : '#0284c7';
            return `<tr data-hoverly="${esc(ly.name)}">
              <td><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${firstColor};margin-right:5px"></span><b>${esc(ly.name)}</b></td>
              <td>${ly.lines || 0}</td>
              <td>${ly.texts || 0}</td>
              <td><input type="checkbox" data-dl-pipe="${esc(ly.name)}" ${pChk} style="width:auto"/></td>
              <td><input type="checkbox" data-dl-node="${esc(ly.name)}" ${nChk} style="width:auto"/></td>
              <td><input type="checkbox" data-dl-lvl="${esc(ly.name)}" ${tChk} style="width:auto"/></td>
            </tr>`;
          }).join('');
          lyrBox.innerHTML = `<table class="wl-tbl"><thead><tr><th>Layer</th><th>Lines</th><th>Txts</th><th>Pipe</th><th>Node</th><th>GL</th></tr></thead><tbody>${rows}</tbody></table>`;

          lyrBox.querySelectorAll('input[data-dl-pipe]').forEach((chk) => chk.addEventListener('change', () => {
            previewMode = 'layers';
            drawPreview();
          }));
          lyrBox.querySelectorAll('tr[data-hoverly]').forEach((tr) => {
            tr.addEventListener('mouseenter', () => { hoveredLayer = tr.getAttribute('data-hoverly'); if (previewMode === 'layers') drawPreview(); });
            tr.addEventListener('mouseleave', () => { hoveredLayer = null; if (previewMode === 'layers') drawPreview(); });
          });

          setTimeout(fitPreview, 30);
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
