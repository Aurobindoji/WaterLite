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
    if (root.WL.OldNetworkUI) root.WL.OldNetworkUI.forget(); // an old drawing asked for earlier and not read
    if (root.WL && root.WL.DxfStudio && root.WL.DxfStudio.open) {
      root.WL.DxfStudio.open();
    } else {
      root.WL.UI.toast('DXF Studio not loaded');
    }
  }

  function openGeorefModal() {
    const st = S();
    const Geo = root.WL.Geo, home = Geo.homeZone();
    const g = (st.network && (st.network.georef || st.network.geo)) || Geo.createDefaultGeo(st.network);
    const south = (g.hemi || home.hemi) === 'S';
    const body = root.WL.UI.openModal(
      '🌐 Georeferencing & Custom Map XYZ URL',
      `<div class="grid-3">
        <label class="field"><span>UTM Zone</span><span style="display:flex;gap:4px"><input id="mgZone" type="number" min="1" max="60" value="${esc(Number(g.zone) || home.zone)}"/><select id="mgHemi" style="width:auto"><option value="N" ${south ? '' : 'selected'}>N</option><option value="S" ${south ? 'selected' : ''}>S</option></select></span></label>
        <label class="field"><span>Anchor Lat</span><input id="mgLat" type="number" step="0.0001" value="${esc(Number(g.anchorLat) || 25.3176)}"/></label>
        <label class="field"><span>Anchor Lng</span><input id="mgLng" type="number" step="0.0001" value="${esc(Number(g.anchorLng) || 82.9739)}"/></label>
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
              ...Geo.setHomeZone(body.querySelector('#mgZone').value, body.querySelector('#mgHemi').value),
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
      st.lang === 'hi' ? '📡 ऑफ़लाइन रहना और नक्शे का चित्र' : '📡 Offline Mode & Canvas Snapshot',
      `<label class="field-row" style="font-size:12px"><input id="moOffOnly" type="checkbox" ${st.display.offlineOnly ? 'checked' : ''} style="width:auto"/> ${st.lang === 'hi' ? 'पूरी तरह ऑफ़लाइन: न ऑनलाइन नक्शा, न अपडेट की जाँच, न AI मॉडल का download। App दोबारा खोलने पर भी चालू रहेगा।' : 'Strict Offline: no online map, no look for updates, no AI model download. Stays on when the app is opened again.'}</label>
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
            root.WL.State.savePrefs();
            root.WL.UI.closeModal();
            root.WL.Canvas.render();
          }
        }
      ]
    );
  }

  function openLSectionModal() {
    const st = S();
    const prof = root.WL.DxfWriter.extractTrunkProfile(st.network, st.results, { vExag: 10 });
    if (!prof.ok) { root.WL.UI.toast(prof.error); return; }

    root.WL.UI.openModal(
      `📈 Longitudinal Section (Water Trunk + HGL) — ${prof.totalLengthM} m`,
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

  /** The network of one tank solved by hand, step by step (Hardy Cross), as a sheet to print. */
  function openHandSolutionModal(onSaved) {
    const st = S(), isHi = st.lang === 'hi', tr = (hi, en) => (isHi ? hi : en), Hand = root.WL.HandSolution, UI = root.WL.UI, state = root.WL.State.waterDesignState();
    if (state !== 'current') {
      UI.toast(state === 'missing' ? tr('⚠ पहले "डिज़ाइन" में CPHEEO डिज़ाइन चलाएँ; हल उसी के पीक घंटे का बनता है।', '⚠ Run the CPHEEO design first; the solution is made for its peak hour.')
        : tr('⚠ डिज़ाइन के बाद कुछ बदला है। पहले डिज़ाइन दोबारा चलाएँ।', '⚠ Something changed after the design. Run the design again first.'), 7000);
      return;
    }
    const des = st.design, results = des.results && des.results.ok ? des.results : Hand.peakHour(st.network, des.peakFactor), parts = results.ok ? Hand.supplies(st.network, results) : [];
    if (!parts.length) { UI.toast(tr('⚠ किसी टंकी से जुड़ा कोई जंक्शन नहीं मिला।', '⚠ No junction is connected to a tank.'), 6000); return; }
    const stage = { base: 'demand of the base year', inter: 'demand after 15 years', ult: 'demand after 30 years' }[des.loadStage] || '';
    const make = (i) => {
      const part = parts[i], slug = UI.safeSlug(part.name), s = Hand.solve(st.network, part, results, des.peakFactor);
      if (s.reason === 'cut') { UI.toast(tr('⚠ यहाँ FCV या PRV ऐसे लगे हैं कि उनके पीछे पानी का तल हाथ से तय नहीं होता, इसलिए शीट नहीं बनी।', '⚠ FCVs or PRVs stand here so that the water level behind them cannot be found by hand; no sheet was made.'), 9000); return; }
      const html = Hand.html(s, { project: st.projectName, stage, minP: Number(st.waterCriteria.minPressureM), allPass: des.allPass });
      UI.downloadText(html, `${UI.safeSlug(st.projectName)}-${slug === 'waterlite' ? `tank-${i + 1}` : slug}${des.allPass ? '' : '-FAILED-CHECKS'}-hand-solution.html`, 'text/html;charset=utf-8');
      root.WL.State.registerOutput({ id: `hand_${part.key}`, kind: 'HTML', title: `${tr('हाथ से हल', 'Solved by hand')}: ${part.name}`, detail: `${part.junctions.length} junctions` });
      if (onSaved) onSaved();
    };
    UI.openModal(`🧮 ${tr('नेटवर्क का हाथ से हल (Hardy Cross)', 'Network solved by hand (Hardy Cross)')}`,
      `<label class="field"><span>${tr('किस टंकी का नेटवर्क', 'Network of which tank')}</span><select id="hsPart">${parts.map((p, i) => `<option value="${i}">${root.WL.Spatial.escHtml(p.name)}: ${p.junctions.length} ${tr('जंक्शन', 'junctions')}, ${p.links.length} ${tr('पाइप', 'pipes')}</option>`).join('')}</select></label>
       <div style="font-size:12px;margin-top:8px;line-height:1.6">${tr('शीट में क्रम से: दी हुई बातें, हर पाइप का r, माना हुआ बहाव, लूप का सुधार (ΔQ), अंतिम बहाव, दबाव और app के नतीजे से मिलान। बड़े नेटवर्क की शीट लंबी होती है।',
    'In the sheet, in order: what is given, r of every pipe, the assumed flows, the correction of the loops (ΔQ), the final flows, the pressures and the comparison with the app. The sheet of a large network is long.')}</div>`,
      [{ label: tr('बंद करें', 'Close'), cls: 'btn', onClick: UI.closeModal }, { label: `⬇ ${tr('शीट बनाएँ', 'Make the sheet')}`, cls: 'btn-primary', onClick: (body) => {
        const i = Number(body.querySelector('#hsPart').value) || 0;
        UI.closeModal();
        UI.showBusy(tr('हाथ का हल बन रहा है…', 'Working out the solution by hand…'));
        setTimeout(() => { try { make(i); } catch (e) { UI.toast(`⚠ ${tr('शीट नहीं बनी', 'The sheet was not made')}: ${e.message}`, 7000); } finally { UI.hideBusy(); } }, 40);
      } }]);
  }

  /** What to say when the network stands on the map at an assumed place only; '' when its place is known. */
  function placeWarning() {
    const st = S(), Geo = root.WL.Geo;
    if (Geo.placeKnown(Geo.geoOf(st.network))) return '';
    return st.lang === 'hi'
      ? 'इस नेटवर्क की असली जगह पता नहीं है। सही जगह के लिए पहले "🌐 Georef" से उसे नक्शे पर बैठाएँ।'
      : 'The real place of this network is not known. To have it at its true place, first put it on the map with "🌐 Georef".';
  }

  /** The network as an EPANET file, with the extra demand and the fire water of the simulation; says what is in it beside the network. */
  function downloadInp() {
    const st = S(), isHi = st.lang === 'hi', sim = st.sim, at = new Set((st.network.nodes || []).filter((n) => n.type === 'junction').map((n) => n.id));
    const sum = (list, there) => Number((list || []).filter((x) => at.has(x.nodeId) === there).reduce((q, x) => q + (Number(x.lps) || 0), 0).toFixed(3));
    const extra = sum(sim.extraLoads, true), fire = sum(sim.fireNodes, true), lost = sum((sim.extraLoads || []).concat(sim.fireNodes || []), false);
    const scale = root.WL.Population.stageRatios(st.population.lastForecast, root.WL.Population.loadedStage(st.population), { base: 0.65, inter: 0.82 })[sim.stage] || 1;
    const fireAt = `${String(root.WL.WaterSim.fireHourOf(sim.pattern, sim.fireHour)).padStart(2, '0')}:00`;
    const says = [], tell = (hi, en) => says.push(isHi ? hi : en);
    if (extra > 0) tell(`इसमें सिमुलेशन की अतिरिक्त मांग ${extra} L/s भी है।`, `It has the extra demand of the simulation too, ${extra} L/s.`);
    if (fire > 0) tell(`इसमें आग का पानी ${fire} L/s भी है (${fireAt} बजे)।`, `It has the fire water too, ${fire} L/s at ${fireAt}.`);
    if (lost > 0) tell(`⚠ ${lost} L/s इसमें नहीं है: वहाँ कोई जंक्शन नहीं है।`, `⚠ ${lost} L/s are not in it: there is no junction there.`);
    if (Math.abs(scale - 1) > 1e-3) tell('⚠ इसमें जंक्शनों पर लिखी मांग है; सिमुलेशन दूसरे वर्ष पर चुना है।', '⚠ It has the demand written on the junctions; the simulation is set to another year.');
    const text = root.WaterLiteEpanet.exportToEPANET(st.network, sim.pattern, st.waterCriteria.ohtFillHours, { extraLoads: sim.extraLoads, fireNodes: sim.fireNodes, fireHour: sim.fireHour, scale });
    root.WL.UI.downloadText(text, `${root.WL.UI.safeSlug(st.projectName)}.inp`, 'text/plain', says.join(' '));
  }

  // The choices of the last map, kept while the app is open
  const mapPdfChoice = { sheet: 'A3', turn: '', pipeNames: false, lengths: false, names: null, levels: false, pressures: false };

  /** Asks for the sheet and what to write on the map, then saves it; onSaved: once the file is made. */
  function downloadMapPdf(onSaved) {
    const st = S(), isHi = st.lang === 'hi', c = mapPdfChoice, count = (st.network.nodes || []).length, solved = Boolean(st.results && st.results.nodeResults);
    const t = (hi, en) => esc(isHi ? hi : en), option = (v, text, now) => `<option value="${v}" ${v === now ? 'selected' : ''}>${text}</option>`;
    const check = (id, on, text, off) => `<label class="field-row" style="font-size:12px;margin-top:6px"><input type="checkbox" id="${id}" ${on && !off ? 'checked' : ''} ${off ? 'disabled' : ''} style="width:auto"/> ${text}</label>`;
    const body = root.WL.UI.openModal(isHi ? '🗺️ नक्शा (PDF)' : '🗺️ Map (PDF)',
      `<div class="grid-2">
         <label style="font-size:12px">${t('शीट', 'Sheet')}<select id="mpSheet">${root.WL.PdfWriter.SHEETS.map((v) => option(v, v, c.sheet)).join('')}</select></label>
         <label style="font-size:12px">${t('पेज', 'Page')}<select id="mpTurn">${option('', t('अपने-आप (नक्शा जितना बड़ा आए)', 'Automatic (largest map)'), c.turn)}${option('portrait', t('खड़ा', 'Portrait'), c.turn)}${option('landscape', t('आड़ा', 'Landscape'), c.turn)}</select></label>
       </div>
       <div style="margin-top:10px;font-size:12px;font-weight:700">${t('नक्शे पर यह भी लिखें', 'Write on the map too')}</div>
       ${check('mpPipes', c.pipeNames, t('पाइप नंबर', 'Number of each pipe'))}
       ${check('mpLen', c.lengths, t('पाइप की लंबाई', 'Length of each pipe'))}
       ${check('mpNames', c.names === null ? count <= 350 : c.names, t('जंक्शन के नाम', 'Names of the junctions'))}
       ${check('mpGl', c.levels, t('जंक्शन का GL', 'Ground level of the junctions'))}
       ${check('mpP', c.pressures, t(solved ? 'जंक्शन का प्रेशर' : 'जंक्शन का प्रेशर (पहले डिज़ाइन या सिमुलेशन चलाएँ)', solved ? 'Pressure at the junctions' : 'Pressure at the junctions (run the design or the simulation first)'), !solved)}
       <div class="callout" style="font-size:12px;margin-top:10px">${t('जगह कम हो तो अक्षर छोटे हो जाते हैं; फिर भी न समाए तो वह छूट जाता है। घने नक्शे के लिए A1 या A0 चुनें।', 'Letters get smaller where there is little room; what still finds none is left out. Choose A1 or A0 for a crowded map.')}</div>`,
      [{ label: isHi ? 'बंद करें' : 'Close', cls: 'btn', onClick: root.WL.UI.closeModal },
        { label: isHi ? '⬇ PDF बनाएँ' : '⬇ Make the PDF', cls: 'btn-primary', onClick: () => {
          const on = (id) => body.querySelector(id).checked;
          Object.assign(c, { sheet: body.querySelector('#mpSheet').value, turn: body.querySelector('#mpTurn').value, pipeNames: on('#mpPipes'), lengths: on('#mpLen'), names: on('#mpNames'), levels: on('#mpGl') });
          if (solved) c.pressures = on('#mpP');
          root.WL.UI.closeModal();
          saveMapPdf(Object.assign({}, c, { pressures: c.pressures && solved }));
          if (typeof onSaved === 'function') onSaved();
        } }]);
  }

  function saveMapPdf(choice) {
    const st = S(), isHi = st.lang === 'hi', warn = placeWarning(), told = {}, says = [];
    const bytes = root.WL.PdfWriter.exportGeoPDF(st.network, st.results, Object.assign({ title: st.projectName, zoning: st.zoning, told }, choice));
    if (warn) says.push(`${isHi ? 'PDF बिना coordinates के बनी।' : 'The PDF was made without coordinates.'} ${warn}`);
    if (!st.results) says.push(isHi ? 'बहाव के तीर इसमें नहीं हैं: पहले डिज़ाइन या सिमुलेशन चलाएँ।' : 'It has no flow arrows: run the design or the simulation first.');
    if ((choice.pipeNames || choice.lengths) && told.whole < told.pipes) says.push(isHi ? `${told.pipes} में से ${told.whole} पाइपों पर चुनी हुई पूरी जानकारी लिखी है।` : `${told.whole} of ${told.pipes} pipes have all you asked for.`);
    if (told.sized < told.pipes) says.push(isHi ? `${told.pipes} में से ${told.sized} पाइपों पर साइज़ लिखा है, बाकी पर जगह नहीं थी।` : `The size stands at ${told.sized} of ${told.pipes} pipes; the others had no room.`);
    if ((choice.names || choice.levels || choice.pressures) && told.written < told.junctions) says.push(isHi ? `${told.junctions} में से ${told.written} जंक्शनों की जानकारी लिखी है।` : `${told.written} of ${told.junctions} junctions have their details.`);
    root.WL.UI.downloadBytes(bytes, `${root.WL.UI.safeSlug(st.projectName)}-${warn ? 'map' : 'georef'}${told.sheet === 'A3' ? '' : `-${told.sheet}`}.pdf`, 'application/pdf', says.join(' '));
    root.WL.State.registerOutput({ id: 'georef_pdf', kind: warn ? 'PDF' : 'GeoPDF', title: warn ? 'Network Map PDF (no coordinates)' : 'Georeferenced Vector GeoPDF', detail: `${told.sheet}, ${(st.network.links || []).length} links` });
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
    const warn = placeWarning(), kmlName = `${root.WL.UI.safeSlug(st.projectName)}-${warn ? 'assumed-place' : 'georef'}`;
    const body = root.WL.UI.openModal(
      isHi ? '🌍 KML / KMZ में क्या शामिल करें चुनें' : '🌍 Selective KML / KMZ Export',
      `${warn ? `<div class="callout warn" id="kmPlaceWarn">⚠ ${esc(isHi ? 'Google Earth में यह नेटवर्क एक मानी हुई जगह पर दिखेगा।' : 'Google Earth will show this network at an assumed place.')} ${esc(warn)}</div>` : ''}
       <div class="field-row" style="gap:6px;margin-bottom:8px;flex-wrap:wrap">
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
            root.WL.UI.downloadText(root.WL.Kml.exportKML(st.network, st.results, st.zoning, { folders: sel, showJunctionLabels }), `${kmlName}.kml`, 'application/vnd.google-earth.kml+xml');
            root.WL.UI.closeModal();
          }
        },
        {
          label: isHi ? '⬇ .KMZ (कम्प्रेस्ड)' : '⬇ .KMZ (Compressed)', cls: 'btn-primary',
          onClick: () => {
            const sel = Array.from(body.querySelectorAll('[data-kf]:checked')).map((c) => c.getAttribute('data-kf'));
            if (!sel.length) { root.WL.UI.toast(isHi ? 'कम से कम एक लेयर चुनें' : 'Select at least one layer'); return; }
            const showJunctionLabels = Boolean(body.querySelector('#kmShowJuncLbl') && body.querySelector('#kmShowJuncLbl').checked);
            root.WL.UI.downloadBytes(root.WL.Kml.exportKMZ(st.network, st.results, st.zoning, { folders: sel, showJunctionLabels }), `${kmlName}.kmz`, 'application/vnd.google-earth.kmz');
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
    const st = S();
    const isHi = st.lang === 'hi';
    const initialTab = 'water';

    const secHdr = (icon, titleHi, titleEn) =>
      `<div style="margin:12px 0 5px;padding:5px 9px;border-left:3px solid var(--accent,#38bdf8);background:rgba(56,189,248,0.08);border-radius:4px;font-weight:700;font-size:12.5px">${icon} ${isHi ? titleHi : titleEn}</div>`;

    const mkTable = (rows) =>
      `<div class="tbl-wrap" style="margin-bottom:8px;max-height:none;overflow:visible"><table class="wl-tbl" style="font-size:11.8px;table-layout:fixed;width:100%"><thead><tr><th style="width:21%;white-space:normal"> ${isHi ? 'विषय / पैरामीटर' : 'Parameter / Stage'}</th><th style="width:55%;white-space:normal">${isHi ? 'विस्तृत मानक व इंजीनियरिंग नियम' : 'Detailed Engineering Standard & Rule'}</th><th style="width:24%;white-space:normal">${isHi ? 'सटीक संदर्भ (Reference)' : 'Verified Reference'}</th></tr></thead><tbody>${rows.map(([p, v, r]) => `<tr><td style="white-space:normal;vertical-align:top;line-height:1.45"><b>${p}</b></td><td style="white-space:normal;vertical-align:top;line-height:1.45">${v}</td><td style="white-space:normal;vertical-align:top;line-height:1.4;color:var(--text-dim);font-size:11px">${r}</td></tr>`).join('')}</tbody></table></div>`;

    const waterHtml = `
      <div class="callout" style="font-size:11.8px;margin-bottom:8px">
        <b>${isHi ? 'स्रोत ग्रंथ:' : 'Authoritative Source:'}</b> ${isHi
          ? 'CPHEEO / MoHUA — <i>Manual on Water Supply and Treatment Systems (Drink from Tap), Part A: Engineering, 4th Edition (March 2024)</i>।'
          : 'CPHEEO / MoHUA — <i>Manual on Water Supply and Treatment Systems (Drink from Tap), Part A: Engineering, 4th Edition (March 2024)</i>.'}
      </div>
      ${secHdr('①', 'सर्वे डेटा, बेस मैप व GIS तैयारी (Survey & Base Data)', '1. Survey Data, Base Map & GIS Preparation')}
      ${mkTable([
        [isHi ? 'सैटेलाइट व टोपोग्राफिक सर्वे' : 'Satellite & Topographic Survey',
          isHi ? '0.5 m रेज़ोल्यूशन सैटेलाइट इमेज (या 3D स्टीरियो) + रोड सेंटरलाइन पर Total Station सर्वे (≈30 m चेनेज) व 1 m कंटूर; DGPS सत्यापन (1 बिंदु/km²)।' : '0.5 m satellite imagery / 3D stereo + Total Station road levels (~30 m chainage) for 1 m contours; DGPS validation (1 pt/km²).',
          'Sec. 2.8.1.20–21, Table 2.7 S.No. 40 (p. 32–34, 92)'],
        [isHi ? 'मौजूदा पाइप व कंडीशन सर्वे' : 'Existing Pipes & Condition Survey',
          isHi ? 'As-built ड्राइंग, वाल्व ऑपरेटर/स्थानीय सर्वे, पाइप लोकेटर / GPR व ट्रायल पिट से व्यास, सामग्री, वर्ष व खराब वाल्व चिह्नित कर GIS पर मैप करें।' : 'Map existing pipes/valves on GIS using as-built drawings, staff survey, pipe locators/GPR & trial pits (dia, material, age).',
          'Sec. 2.7.2, 2.8.1.20(v), Table 2.7 S.No. 41 (p. 33, 93)'],
        [isHi ? 'उपभोक्ता व लैंड-यूज़ सर्वे' : 'Consumer & Land-Use Survey',
          isHi ? 'ग्रिड-आधारित डोर-टू-डोर उपभोक्ता सर्वे अनिवार्य (कॉमर्शियल/संस्थान/उद्योग बल्क लोड, अवैध कनेक्शन, मीटर GIS जियो-टैगिंग) व CDP लैंड-यूज़ पॉलीगॉन।' : 'Mandatory grid door-to-door consumer survey (bulk commercial/institutional/industrial loads, illegal connections, GIS meter tagging) & CDP land-use.',
          'Sec. 2.8.1.23, Table 2.7 S.No. 6, 15, 39 (p. 34, 74, 82, 92)'],
        [isHi ? 'जल स्रोत व गुणवत्ता जाँच' : 'Source Reliability & Water Quality',
          isHi ? 'स्रोत की 95% विश्वसनीयता (dependability) व पेयजल गुणवत्ता BIS IS 10500:2012 के अनुरूप (आयरन/फ्लोराइड/आर्सेनिक/सैलिनिटी हेतु उपचार)।' : '95% source reliability/dependability; potable water quality strictly per BIS IS 10500:2012 (hot-spot treatment where needed).',
          'Sec. 2.8.1.17–18, Table 2.7 S.No. 37 (p. 31, 91)']
      ])}
      ${secHdr('②', 'डिज़ाइन अवधि, आबादी प्रक्षेपण व जल माँग (Design Period, Population & Demand)', '2. Design Period, Population Forecast & Water Demand')}
      ${mkTable([
        [isHi ? 'डिज़ाइन अवधि (Design Period)' : 'Design Period Stages',
          isHi ? 'Base (पूर्णता वर्ष), Intermediate (+15 वर्ष: WTP, CWR, नलकूप, पंप/मोटर — भूमि 30 वर्ष हेतु), Ultimate (+30 वर्ष: ESR/OHT, ट्रांसमिशन व डिस्ट्रिब्यूशन पाइप), Headworks/Dam: 50 वर्ष।' : 'Base (commissioning), Intermediate (+15 yr: WTP, CWR, TWs, pumps — land for 30 yr), Ultimate (+30 yr: ESR/OHT, transmission & distribution pipes), Headworks/Dam: 50 yr.',
          'Sec. 2.8.2.1, Table 2.2, Table 2.7 S.No. 1 (p. 35–37, 72)'],
        [isHi ? 'आबादी व वार्ड घनत्व' : 'Population & Ward Density',
          isHi ? '3–5 दशक जनगणना से 6+ विधियाँ (Arithmetic, Incremental, Geometric, Decreasing, Graphical, Logistic); वार्ड-वार इक्विवेलेंट एरिया (100% आवासीय, 25% पब्लिक, 10% उद्योग/कृषि) व Thiessen पॉलीगॉन नोडल लोड।' : '3–5 decade census with 6+ methods; ward-wise Equivalent Area (100% residential, 25% public, 10% industrial/agri) & Thiessen nodal demand allocation.',
          'Sec. 2.8.1.24, 2.8.2.2, 12.10.9, Annex 2.7 (p. 35, 37, 701, 968)'],
        [isHi ? 'घरेलू आपूर्ति (LPCD)' : 'Domestic Supply (LPCD)',
          isHi ? '≥10 लाख शहर (सीवरेज सहित): <b>150 LPCD</b> • &lt;10 लाख शहर/कस्बे: <b>135 LPCD</b> (पीना 5, खाना 5, स्नान 50, फ्लश 30, बर्तन 15, घर 10, कपड़े 20) • जल-संकट/बिना सीवरेज (5 वर्ष): <b>100 LPCD</b>।' : '≥10L cities (with sewerage): <b>150 LPCD</b> • &lt;10L towns: <b>135 LPCD</b> • Water-scarce towns (no sewerage in 5 yr): <b>100 LPCD</b>.',
          'Tables 2.3–2.4, Table 2.7 S.No. 4 (p. 38–39, 73)'],
        [isHi ? 'अस्थायी व संस्थानिक माँग' : 'Floating & Institutional Demand',
          isHi ? 'Floating: स्नान सहित 45, बिना स्नान 25, केवल पब्लिक सुविधा 15 LPCD (डिफ़ॉल्ट Class-I 2–5%, हिल/तटीय 5–10%, छोटे कस्बे 1–3%)। Semi-commercial: 5–10% (+1%/वर्ष)। अस्पताल 340–450, होटल 180, स्कूल/ऑफ़िस 45 L/head।' : 'Floating: 45 (bathing) / 25 / 15 LPCD; Semi-commercial 5–10% (+1%/yr) if survey absent; Hospitals 340–450, Hotels 180, Day Schools/Offices 45 L/head.',
          'Tables 2.5–2.6, Table 2.7 S.No. 5–6 (p. 40–41, 74)'],
        [isHi ? 'सिस्टम लॉस / NRW सीमा' : 'System Losses / NRW Limits',
          isHi ? '<b>Surface Water (WTP सहित): अधिकतम 15%</b> (HW→WTP ≤1%, WTP ≤3%, WTP→ESR ≤1% [>20 km पर 1%/10km], वितरण ≤10%)। <b>Groundwater (बिना WTP): अधिकतम 11%</b> (वितरण ≤10% + 1%)।' : '<b>Surface (with WTP): ≤15%</b> (HW→WTP ≤1%, WTP ≤3%, WTP→ESR ≤1%, Dist ≤10%). <b>Groundwater (no WTP): ≤11%</b> (Dist ≤10% + 1%).',
          'Sec. 2.8.1.17, 2.8.2.5(v), Table 2.7 S.No. 6 (p. 31, 42, 75–76)'],
        [isHi ? 'अग्निशमन माँग (Fire Demand)' : 'Fire Fighting Demand',
          isHi ? '<b>&gt;50,000 शहर:</b> 100√P (m³/day, P हज़ार में) • <b>&lt;50,000 कस्बे:</b> पहले 50,000 (707.1 m³/d) निकालकर Pop/50,000 से अनुपातिक घटाएँ। प्रत्येक OZ का <b>1/3 फ़ायर रिज़र्व</b> ESR में; पाइपों के पीक बहाव में नहीं जुड़ता।' : '<b>&gt;50k cities:</b> 100√P (m³/d, P in thousands) • <b>&lt;50k towns:</b> compute for 50k (707.1 m³/d) & scale by Pop/50k. <b>1/3 of OZ fire demand</b> stored in ESR; not part of the peak flow of the pipes.',
          'Sec. 2.8.2.5(iv) Eq. 2.1, Table 2.7 S.No. 13 (p. 41, 80–81)']
      ])}
      ${secHdr('③', 'ऑपरेशनल ज़ोन (OZ), प्रेशर ज़ोन व DMA विभाजन (Zoning & DMAs)', '3. Operational Zones (OZ), Pressure Zones & DMAs')}
      ${mkTable([
        [isHi ? '1 ESR = 1 OZ व मौजूदा टैंक' : '1 ESR = 1 OZ & Existing Tanks',
          isHi ? 'प्रत्येक ESR का 1 हाइड्रॉलिकली पृथक OZ; पहले मौजूदा ESR की इष्टतम सेवा क्षमता (≤3× टैंक वॉल्यूम) से उसकी सीमा तय करें, फिर शेष असंचालित क्षेत्र में नए ESR प्रस्तावित करें।' : 'One hydraulically discrete OZ per ESR; fix existing ESR command boundaries (≤3× tank volume) first, then propose new ESRs in unserved areas.',
          'Sec. 2.8.1.9, 12.11.2–3, Table 2.7 S.No. 18–19 (p. 28, 83–84, 703–705)'],
        [isHi ? 'OZ आकार सीमा (मैदान / पहाड़ी)' : 'Max OZ Size (Plain / Hilly)',
          isHi ? '<b>मैदान:</b> ≤50,000 आबादी या ≤10,000 HSC • <b>पहाड़ी:</b> ≤30,000 आबादी या ≤6,000 HSC • <b>घने संतृप्त शहर (भूमि अभाव):</b> उचित कारण सहित 75,000–1,00,000 तक (अधिक DMAs बनाकर, प्रत्येक ≤3,000 HSC)।' : '<b>Plains:</b> ≤50,000 pop / ≤10,000 HSC • <b>Hilly:</b> ≤30,000 pop / ≤6,000 HSC • <b>Saturated core:</b> up to 75k–100k with justification & extra DMAs (≤3,000 HSC each).',
          'Sec. 2.8.1.9, Table 2.7 S.No. 20 (p. 28, 84–85)'],
        [isHi ? 'प्राकृतिक सीमा व ऊँचाई अंतर (ΔGL)' : 'Natural Barriers & ΔGL Limit',
          isHi ? 'OZ/DMA सीमा सड़क (≥6 m), रेलवे, नहर, नदी, नाला के साथ रखें। मैदानी OZ/DMA में <b>ΔGL ≤ 5 m</b>; 20–25 m से अधिक ऊँचाई अंतर पर अलग प्रेशर ज़ोन (कंटूर/IDW)।' : 'Follow roads, railway, canal, river, nala. Keep <b>ΔGL ≤ 5 m</b> within plain OZ/DMA; form separate contour pressure zones where ΔGL &gt; 20–25 m.',
          'Sec. 2.8.2.7, 12.2.4–5, 12.12.1, Table 2.7 S.No. 18 (p. 42, 84, 680, 709)'],
        [isHi ? 'DMA संख्या, HSC व इनलेट क्रम' : 'DMA Size & Inlet Assembly',
          isHi ? '1–4 DMAs/OZ (अधिमानतः 2–3), <b>500–3,000 HSC</b> (मैदान) / <b>300–1,500 HSC</b> (पहाड़ी), एकल इनलेट (फ़ीडर पर घरेलू कनेक्शन नहीं)। इनलेट क्रम: <code>Isolation Valve → Bulk Meter → (PRV) → FCV (SCADA)</code>।' : '1–4 DMAs/OZ (pref. 2–3), <b>500–3,000 HSC</b> (plain) / <b>300–1,500 HSC</b> (hilly), single inlet. Sequence: <code>Isolation Valve → Bulk Meter → (PRV) → FCV (SCADA)</code>.',
          'Sec. 2.8.1.9, 12.12, 12.14.1, Table 2.7 S.No. 21, 24, 26 (p. 28, 85–87, 708, 715)'],
        [isHi ? 'Sub-DMA आइसोलेशन वॉल्व' : 'Sub-DMA Isolation Valves',
          isHi ? 'मरम्मत/STEP टेस्ट हेतु आइसोलेशन वॉल्व ऐसे लगाएँ कि <b>50–250 HSC</b> (मैदान) या <b>≤50 HSC</b> (पहाड़ी) ही बंद हों।' : 'Place isolation valves to isolate <b>50–250 HSC</b> (plains) or <b>≤50 HSC</b> (hilly) per repair/STEP test segment.',
          'Table 2.7 S.No. 30 (p. 88)']
      ])}
      ${secHdr('④', 'भंडारण (ESR/OHT, CWR, MBR) व पंपिंग स्टेशन (Storage & Pumping)', '4. Storage Reservoirs (ESR/CWR/MBR) & Pumping')}
      ${mkTable([
        [isHi ? 'ESR/OHT क्षमता व Max SWD' : 'ESR Capacity & Max SWD',
          isHi ? 'शहरी: <b>max(Mass Balance, 33% Ultimate OZ माँग, आग के पानी के बिना)</b> + 1/3 Fire (ग्रामीण: 50%), <b>अधिकतम SWD:</b> ≤100 KL → <b>3 m</b>, ≤1,000 KL → <b>4 m</b>, &gt;1,000 KL → <b>5 m</b>' : 'Urban: <b>max(Mass Balance, 33% Ultimate OZ demand without fire)</b> + 1/3 Fire (Rural: 50%), <b>Max SWD:</b> ≤100 KL → <b>3 m</b>, ≤1,000 KL → <b>4 m</b>, &gt;1,000 KL → <b>5 m</b>',
          'Table 2.7 S.No. 12, Sec. 12.4.2 (p. 79–80, 683)'],
        [isHi ? 'LSL, इनलेट/आउटलेट व फ़ायर ब्रिगेड' : 'ESR LSL, Pipes & Fire Outlet',
          isHi ? 'LSL ≈ Max GL + मिनिमम रेज़िडुअल हेड + घर्षण हानि (≈5 m)। इनलेट/आउटलेट धातु पाइप <b>v = 1.0 m/s</b> पर, आउटलेट फ़्लोर से 15 cm ऊपर, <b>150 mm</b> फ़ायर ब्रिगेड फ़िलिंग ऑफ़सेट, इनलेट पर लेवल कंट्रोल FCV।' : 'LSL ≈ Max GL + min residual + friction (~5 m). Metallic inlet/outlet at <b>v = 1.0 m/s</b>, outlet 15 cm above floor, <b>150 mm</b> fire brigade offset, inlet level-control FCV.',
          'Sec. 12.3.1, 12.3.5, 12.4.4 (p. 681–683, 704)'],
        [isHi ? 'CWR, WTP Sump, MBR व ZBR' : 'CWR, Sump, MBR & ZBR',
          isHi ? 'नलकूप स्कीम में सीधा वितरण वर्जित — सामान्य <b>CWR = ESR का 25%</b>, WTP Sump: <b>2 घंटे</b>, MBR: <b>3 घंटे</b> Ultimate माँग, ग्रामीण ZBR: <b>2 घंटे</b>, प्लिंथ GL से +0.75–1 m या HFL से +1–2 m (जो अधिक हो)।' : 'No direct TW distribution — common <b>CWR = 25% of ESR</b>, WTP Sump: <b>2 hr</b>, MBR: <b>3 hr</b> ult. demand, Rural ZBR: <b>2 hr</b>, Plinth ≥0.75–1 m above GL or 1–2 m above HFL.',
          'Sec. 2.8.1.17, 5.2.6, Table 2.7 S.No. 28–29, 31 (p. 31, 87–89, 204)'],
        [isHi ? 'पंपिंग घंटे, स्टैंडबाय व पावर' : 'Pumping Hours, Standby & Power',
          isHi ? 'ट्रांसमिशन/राइज़िंग मेन (WTP/CWR→ESR): <b>22 घंटे/दिन</b> (24×7 सप्लाई हेतु; ग्रामीण हिस्सा: 16–20 घंटे), ट्यूबवेल पंपिंग (फील्ड/UPJN मानक): <b>16 घंटे/दिन</b> (एक्विफर रिक्यूपरेशन हेतु), पंप स्टैंडबाय: <b>1W+1S</b>, <b>2W+1S</b> (बड़ी: 2W+2S), <b>3–5W+2S</b>, <b>6–10W+3S</b>, स्टेशन लॉस 1–2 m, <b>11 kV+ Express Feeder</b> अनिवार्य (≤50 BHP हेतु DG)।' : 'Transmission/Rising main (WTP/CWR→ESR): <b>22 hr/day</b> (for 24×7 supply; rural part: 16–20 hr), Tubewell pumping (field/UPJN norm): <b>16 hr/day</b> (aquifer recuperation), Pump standby: <b>1W+1S</b>, <b>2W+1S</b> (large: 2W+2S), <b>3–5W+2S</b>, <b>6–10W+3S</b>, Station loss 1–2 m, Mandatory <b>11 kV+ Express Feeder</b>.',
          'Sec. 5.7.2, 5.7.5, 16.15, Table 2.7 S.No. 7, 38 (p. 76, 92, 236, 245–246, 869)']
      ])}
      ${secHdr('⑤', 'हाइड्रॉलिक डिज़ाइन, पाइप, राइज़िंग मेन व लेइंग नियम (Hydraulic & Pipe Design)', '5. Hydraulic Design, Pipes, Rising Main & Laying')}
      ${mkTable([
        [isHi ? 'पीक फैक्टर व रेज़िडुअल हेड' : 'Peak Factor & Residual Head',
          isHi ? 'शहरी वितरण <b>Peak Factor = 2.5</b> (ग्रामीण 3.0)। फ़ेरूल पर न्यूनतम रेज़िडुअल प्रेशर: <b>17–21 m</b> (Class I & II शहर — ≤3 मंज़िल में UG टैंक हटाएँ) व <b>12–15 m</b> (अन्य कस्बे)।' : 'Urban <b>Peak Factor = 2.5</b> (Rural 3.0). Min residual head at ferrule: <b>17–21 m</b> (Class I & II cities — eliminate UG tanks for ≤3 floors) & <b>12–15 m</b> (other towns).',
          'Table 2.7 S.No. 7, 10, 35, Sec. 12.14.2 (p. 76–78, 90, 716)'],
        [isHi ? 'न्यूनतम व्यास व वास्तविक ID' : 'Min Dia & Actual Internal Dia',
          isHi ? 'मैदान: <b>≥100 mm</b> (मौजूदा 80 mm रख सकते हैं) • पहाड़ी: <b>≥80 mm</b> (सँकरी गली HSC 32–63 mm)। <b>सभी हाइड्रॉलिक गणनाओं में OD नहीं बल्कि वास्तविक आंतरिक व्यास (Actual ID) अनिवार्य।</b>' : 'Plains: <b>≥100 mm</b> (retain existing 80 mm) • Hilly: <b>≥80 mm</b> (lanes 32–63 mm). <b>All hydraulic calculations MUST use Actual Internal Diameter (ID), not OD.</b>',
          'Table 2.7 S.No. 8, Sec. 6.6(iv), 12.11.4 (p. 76, 292, 706)'],
        [isHi ? 'वेग (Velocity) व हेड-लॉस ग्रेडिएंट' : 'Velocity & Headloss Gradient',
          isHi ? 'न्यूनतम वेग: <b>0.4–0.6 m/s</b> (अनिवार्य स्थिति में ≥<b>0.3 m/s</b>, स्काउर सहित)। अधिकतम वेग: <b>2.5 m/s</b> (कच्चा जल), <b>3.0 m/s</b> (शुद्ध जल), <b>4.0 m/s</b> (पहाड़ी/ESR ब्रांच लाइन्ड MS/DI)। <b>hf ≤ 10 m/km</b>; माइनर लॉस <b>10%</b>।' : 'Min velocity: <b>0.4–0.6 m/s</b> (≥<b>0.3 m/s</b> if unavoidable). Max velocity: <b>2.5 m/s</b> (raw), <b>3.0 m/s</b> (filtered), <b>4.0 m/s</b> (hilly/ESR lined MS/DI). <b>hf ≤ 10 m/km</b>; minor losses <b>10%</b>.',
          'Sec. 6.6(i–vi), 12.10.8, Table 2.7 S.No. 22 (p. 86, 292, 700)'],
        [isHi ? 'रफ़नेस गुणांक (HW C / DW k)' : 'Roughness (HW C / DW k)',
          isHi ? '<b>Hazen-Williams Design C:</b> सेंट्रीफ्यूगली लाइन्ड DI/CI/MS ≤1200 mm = <b>140</b> (&gt;1200 = 145), HDPE/MDPE/PVC/GRP = <b>145</b>, RCC/PSC = <b>140</b>, Unlined CI/DI/MS = <b>100</b>, <b>DW k:</b> Lined DI/MS = 0.035 mm, HDPE/PVC = 0.03 mm' : '<b>HW Design C:</b> Lined DI/CI/MS ≤1200 mm = <b>140</b> (&gt;1200 = 145), HDPE/PVC/GRP = <b>145</b>, RCC/PSC = <b>140</b>, Unlined = <b>100</b>, <b>DW k:</b> Lined 0.035 mm, Plastic 0.03 mm',
          'Tables 6.1–6.2, Table 2.7 S.No. 36 (p. 91, 285–287)'],
        [isHi ? 'राइज़िंग मेन इकोनॉमिक्स व सर्ज' : 'Rising Main Economics & Surge',
          isHi ? '30-वर्षीय पाइप + 15-वर्षीय पंप + 2-चरण ऊर्जा NPV न्यूनतम कर इष्टतम व्यास चुनें; लाइन्ड मेटैलिक पाइप (DI/MS) को प्राथमिकता व पंपिंग मेन पर <b>सर्ज विश्लेषण</b> अनिवार्य (Air Vessel / Surge Tank / ZVV / SAV)।' : 'Minimize 30-yr Pipe + 15-yr Pump + 2-stage Energy NPV; prefer lined metallic pipes (DI/MS) with mandatory <b>Surge Analysis</b> (Air Vessel / Surge Tank / ZVV / SAV).',
          'Sec. 6.7, 6.16, Table 6.11, Table 2.7 S.No. 32, Annex 6.1 (p. 89, 293, 319–339, 1021)'],
        [isHi ? 'कवर, सड़क, एयर वॉल्व व सीवर दूरी' : 'Cover, Roads, Air Valves & Sewer Sep.',
          isHi ? 'न्यूनतम अर्थ कवर <b>≥0.9 m</b>, <b>≥6 m चौड़ी सड़क</b> पर दोनों तरफ़ पाइप, एयर वॉल्व (आइसोलेशन सहित): ≤200→<b>50</b>, 225–350→<b>80</b>, 400–500→<b>100</b>, 600–900→<b>150</b>, 1000–1200→<b>200 mm</b>, सीवर से दूरी: <b>≥3.0 m हॉरिज़ॉन्टल</b> व क्रॉसिंग पर <b>≥0.5 m ऊपर</b> (3 m दोनों तरफ़)।' : 'Min cover <b>≥0.9 m</b>, dual-side pipes on <b>≥6 m roads</b>, Air valve (with isolator): ≤200→50, 225–350→80, 400–500→100, 600–900→150, 1000–1200→200 mm, Sewer separation: <b>≥3.0 m horizontal</b>, <b>≥0.5 m above</b> at crossings.',
          'Table 2.7 S.No. 33–34, Table 11.4, Sec. 12.9.1–2 (p. 90, 632, 695–696)']
      ])}
      ${secHdr('⑥', 'Intze OHT संरचनात्मक मानक (Structural IS Codes)', '6. Intze OHT Structural Design Codes')}
      ${mkTable([
        [isHi ? 'टैंक व स्टेजिंग IS कोड्स' : 'OHT & Staging IS Codes',
          isHi ? '<b>IS 3370:2021</b> (क्रैक चौड़ाई w_cr ≤ 0.20 mm, 230 mm PVC वॉटरबार), <b>IS 1893 Pt 2:2014</b> (Two-Mass भूकंप व स्लॉशिंग वेव d_max ≤ Freeboard), <b>IS 1893 Pt 1:2016</b> (क्रैक्ड स्टिफ़नेस 0.7 Ig / 0.35 Ig), <b>IS 13920:2016</b> (कॉलम स्टील ≥0.8%, SCWB ≥1.4, 135° हुक), <b>IS 875 Pt 3</b> (विंड), <b>IS 456 / IS 1904</b> (Annular Raft OTM/Uplift/Shear)।' : '<b>IS 3370:2021</b> (w_cr ≤ 0.20 mm, 230 mm waterbars), <b>IS 1893 Pt 2:2014</b> (Two-Mass & Sloshing d_max ≤ FB), <b>IS 1893 Pt 1:2016</b> (0.7 Ig / 0.35 Ig), <b>IS 13920:2016</b> (≥0.8% col steel, SCWB ≥1.4, 135° hooks), <b>IS 875 Pt 3</b> (Wind), <b>IS 456 / IS 1904</b> (Raft).',
          'CPHEEO Sec. 12.4.3 Box 1 (p. 683–684); IS 3370 / 1893 / 13920 / 456']
      ])}`;

    const sewerHtml = `
      <div class="callout" style="font-size:11.8px;margin-bottom:8px">
        <b>${isHi ? 'स्रोत ग्रंथ:' : 'Authoritative Source:'}</b> ${isHi
          ? 'CPHEEO / MoUD — <i>Manual on Sewerage and Sewage Treatment Systems, Part A: Engineering (2013)</i>।'
          : 'CPHEEO / MoUD — <i>Manual on Sewerage and Sewage Treatment Systems, Part A: Engineering (2013)</i>.'}
      </div>
      ${secHdr('①', 'सर्वे डेटा, स्थलाकृति व मानचित्र स्केल (Survey, Topography & Drawings)', '1. Survey Data, Topography & Plan Scales')}
      ${mkTable([
        [isHi ? 'स्थलाकृति व ट्रिब्यूटरी एरिया' : 'Topography & Tributary Area',
          isHi ? 'प्राकृतिक ढलान/घाटी (Valley), सड़क सेंटरलाइन पर टोटल स्टेशन GL सर्वे, भूमिगत जल-स्तर (WT), मिट्टी/चट्टान जाँच व मौजूदा नालियों/सीवर के इनवर्ट लेवल (IL) मैप करें।' : 'Total Station GL along road centrelines, natural valleys/drainage basins, groundwater table & soil/rock strata, existing drain/sewer invert levels (IL).',
          'CPHEEO 2013 Sec. 3.4, 3.20.3, 3.20.7 (p. 3-3, 3-41, 3-46)'],
        [isHi ? 'मानक ड्राइंग स्केल' : 'Standard Drawing Scales',
          isHi ? 'Index Plan: <code>1:100,000–200,000</code> • Key Plan: <code>1:10,000–20,000</code> • Zonal Plan: <code>1:2,500–5,000</code> • L-Section: <code>1:500–2,500</code> • Structural: <code>1:20–200</code>।' : 'Index Plan: 1:100k–200k • Key Plan: 1:10k–20k • Zonal Plan: 1:2.5k–5k • L-Section: 1:500–2.5k • Structural: 1:20–200.',
          'CPHEEO 2013 Sec. 3.20.2–3 (p. 3-41)']
      ])}
      ${secHdr('②', 'डिज़ाइन अवधि, आबादी व सीवेज प्रवाह गणना (Population & Sewage Flow)', '2. Design Period, Population & Sewage Flow')}
      ${mkTable([
        [isHi ? 'डिज़ाइन अवधि (Design Period)' : 'Component Design Periods',
          isHi ? '<b>कलेक्शन व ट्रंक सीवर:</b> 30 वर्ष • <b>पंपिंग स्टेशन सिविल / राइज़िंग मेन:</b> 30 वर्ष • <b>पंपिंग मशीनरी व STP इकाइयाँ:</b> 15 वर्ष (भूमि 30 वर्ष हेतु)।' : '<b>Collection & Trunk Sewers:</b> 30 yr • <b>SPS Civil / Rising Main:</b> 30 yr • <b>Pumping Machinery & STP units:</b> 15 yr (land for 30 yr).',
          'CPHEEO 2013 Ch. 2 & Sec. 3.3 (p. 3-2)'],
        [isHi ? 'आबादी घनत्व व प्रति व्यक्ति सीवेज' : 'Density & Sewage Return Factor',
          isHi ? 'मास्टर प्लान / FAR आधारित घनत्व या Table 3.1 मानक। <b>सीवेज रिटर्न फैक्टर = जल आपूर्ति (LPCD) का 80%</b> (जैसे 135 LPCD पर 108 LPCD सीवेज)।' : 'Master plan / FAR density or Table 3.1 norms. <b>Sewage Return Factor = 80%</b> of water supply LPCD (e.g. 108 LPCD for 135 LPCD supply).',
          'CPHEEO 2013 Sec. 3.3 Table 3.1, Sec. 3.5 (p. 3-2, 3-3)'],
        [isHi ? 'पीक फैक्टर (Contributory Pop)' : 'Peak Factors by Population',
          isHi ? 'योगदान आबादी के अनुसार: <b>≤20,000 → 3.0</b> • <b>20,001–50,000 → 2.5</b> • <b>50,001–7,50,000 → 2.25</b> • <b>&gt;7,50,000 → 2.0</b>। न्यूनतम प्रवाह = औसत का 1/3 से 1/2।' : 'By contributory pop: <b>≤20k → 3.0</b> • <b>20k–50k → 2.5</b> • <b>50k–750k → 2.25</b> • <b>&gt;750k → 2.0</b>. Min flow = 1/3 to 1/2 avg.',
          'CPHEEO 2013 Table 3.2 (p. 3-3–3-4)'],
        [isHi ? 'भूजल रिसाव (Infiltration)' : 'Groundwater Infiltration',
          isHi ? 'जोड़ों से भूजल रिसाव Table 3.3 के अनुसार, परंतु डिज़ाइन में <b>अधिकतम 10% सीवेज प्रवाह</b> तक सीमित। उच्च जल-स्तर/तटीय क्षेत्र में SWG के बजाय DI/CI/HDPE पाइप (फ़्लोटेशन सुरक्षा सहित)।' : 'Allowance per Table 3.3 capped at <b>max 10% of design sewage flow</b>. High WT/coastal areas: use DI/CI/HDPE with anti-flotation instead of SWG.',
          'CPHEEO 2013 Sec. 3.6, Table 3.3 (p. 3-4)']
      ])}
      ${secHdr('③', 'वाटरशेड ज़ोनिंग, लेआउट व गहराई सीमा (Watershed Zoning & Depth Limit)', '3. Watershed Zoning, Layout & Max Depth')}
      ${mkTable([
        [isHi ? 'घाटी / वाटरशेड ज़ोनिंग' : 'Valley Watershed Zoning',
          isHi ? 'मुख्य व ट्रंक सीवर प्राकृतिक घाटी (Valley) में व सड़क के मध्य में रखें; आउटफ़ॉल/STP की ओर प्राकृतिक ढलान के अनुसार सब-ज़ोन/बेसिन बनाएँ।' : 'Align trunk/main sewers along natural valleys & road centrelines; partition sub-zones by natural gravity drainage toward STP/SPS.',
          'CPHEEO 2013 Sec. 3.20.3 (p. 3-41)'],
        [isHi ? 'अधिकतम गहराई व SPS लिफ्ट' : 'Max Depth & Lift Station (SPS)',
          isHi ? 'सामान्यतः <b>अधिकतम गहराई 6.0 m</b> (GL से नीचे); 6.0 m पार होने पर <b>Lift Station / SPS</b> लगाकर सीवेज को वापस <b>0.9 m प्रारंभिक कवर</b> पर उठाएँ (आउटफ़ॉल हेतु विशेष DPR औचित्य संभव)।' : '<b>Max depth 6.0 m below GL</b>; beyond 6.0 m insert <b>Lift Station / SPS</b> lifting back to <b>0.9 m initial cover</b> (deeper only with DPR justification at outfall).',
          'CPHEEO 2013 Table 3.15 Note (p. 3-46)'],
        [isHi ? 'चट्टानी / तंग क्षेत्र लेआउट' : 'Rocky / Walled-City Precaution',
          isHi ? 'चट्टानी या विरासत क्षेत्रों में गहरी खुदाई/ब्लास्टिंग से बचने हेतु सड़क के दोनों तरफ़ शैलो सीवर अपनाएँ।' : 'In rocky strata or dense heritage areas, adopt shallow sewers on both sides of the road to avoid blasting & herringbone road cutting.',
          'CPHEEO 2013 Sec. 3.20.7 (p. 3-46)']
      ])}
      ${secHdr('④', 'ग्रैविटी सीवर हाइड्रॉलिक डिज़ाइन (Hydraulic Design Rules)', '4. Gravity Sewer Hydraulic Design')}
      ${mkTable([
        [isHi ? 'न्यूनतम सीवर व्यास' : 'Minimum Sewer Diameter',
          isHi ? '<b>&gt;1 लाख आबादी शहर:</b> न्यूनतम <b>200 mm</b> (सीमित वृद्धि गली में 150 mm), <b>&lt;1 लाख कस्बे व पहाड़ी क्षेत्र:</b> <b>150 mm</b>, <b>हाउस सीवर कनेक्शन (HSC):</b> न्यूनतम <b>100 mm</b>' : '<b>&gt;1L cities:</b> <b>200 mm</b> (150 mm in low-growth lanes), <b>&lt;1L towns & hilly:</b> <b>150 mm</b>, <b>House Sewer Connection:</b> <b>≥100 mm</b>',
          'CPHEEO 2013 Sec. 3.14 (p. 3-25)'],
        [isHi ? 'स्व-सफ़ाई व अधिकतम वेग' : 'Self-Cleansing & Max Velocity',
          isHi ? 'न्यूनतम स्व-सफ़ाई वेग (Shield’s सूत्र): <b>0.60 m/s</b> (वर्तमान पीक) व <b>0.80 m/s</b> (अंतिम पीक)। अधिकतम वेग: <b>≤ 3.0 m/s</b> (पहाड़ी क्षेत्र में &gt;3 m/s पर DI/CI अपहिल सॉकेट या ड्रॉप मैनहोल)।' : 'Min self-cleansing velocity: <b>0.60 m/s</b> (present peak) & <b>0.80 m/s</b> (ultimate peak). Max velocity: <b>≤ 3.0 m/s</b> (DI/CI uphill sockets or drop MHs in steep hills).',
          'CPHEEO 2013 Sec. 3.15.1–3, Table 3.9 (p. 3-26–3-27)'],
        [isHi ? 'Manning n व अधिकतम भराव (d/D)' : 'Manning n & Max Flow Depth d/D',
          isHi ? '<b>Manning n:</b> RCC/SWG/लाइन्ड DI = <b>0.013</b>, HDPE/uPVC/चिकने प्लास्टिक = <b>0.011</b>, अनलाइन्ड मेटैलिक = <b>0.015</b>। अधिकतम भराव अनुपात: <b>d/D ≤ 0.80</b> (आंशिक प्रवाह, वायु स्थान हेतु)। पंपिंग मेन HW <b>C = 140</b>।' : '<b>Manning n:</b> RCC/SWG/Lined DI = <b>0.013</b>, HDPE/uPVC = <b>0.011</b>, Unlined = <b>0.015</b>. Max depth ratio <b>d/D ≤ 0.80</b>. Sewage rising main HW <b>C = 140</b>.',
          'CPHEEO 2013 Tables 3.11, 3.14, Sec. 3.16 (p. 3-29, 3-33)'],
        [isHi ? 'न्यूनतम ढलान (Minimum Slopes)' : 'Minimum Sanitary Sewer Slopes',
          isHi ? '<code>Ø150: 1/170</code> • <code>Ø200: 1/250</code> • <code>Ø250: 1/360</code> • <code>Ø300: 1/450</code> • <code>Ø375: 1/670</code> • <code>Ø450: 1/830</code> • <code>≥Ø525: 1/1000</code>।' : '<code>Ø150: 1/170</code> • <code>Ø200: 1/250</code> • <code>Ø250: 1/360</code> • <code>Ø300: 1/450</code> • <code>Ø375: 1/670</code> • <code>Ø450: 1/830</code> • <code>≥Ø525: 1/1000</code>.',
          'CPHEEO 2013 Table 3.13 (p. 3-31)']
      ])}
      ${secHdr('⑤', 'ट्रांज़िशन, मैनहोल, ड्रॉप व फ़्लशिंग (Transitions, Manholes & Flushing)', '5. Transitions, Manholes, Drops & Flushing')}
      ${mkTable([
        [isHi ? 'क्राउन मिलान व व्यास नियम' : 'Crown Matching & Non-Decreasing Dia',
          isHi ? 'व्यास परिवर्तन पर <b>Crown-to-Crown मिलान</b> अनिवार्य (बैकवॉटर रोकने हेतु); <b>डाउनस्ट्रीम में सीवर व्यास कभी कम नहीं किया जाएगा</b> और इनवर्ट कभी ऊपर नहीं उठेगा।' : 'Mandatory <b>Crown-to-Crown matching</b> at size transitions; <b>no downstream diameter reduction</b> and never raise invert downstream.',
          'CPHEEO 2013 Sec. 3.17.1 (p. 3-34)'],
        [isHi ? 'बेंड ड्रॉप व ड्रॉप मैनहोल' : 'Bend Drop & Drop Manholes',
          isHi ? '<b>&gt;10° मोड़ या जंक्शन</b> पर हेड-लॉस हेतु <b>30 mm इनवर्ट ड्रॉप</b>। जब शाखा व मुख्य सीवर का इनवर्ट अंतर <b>&gt; 0.60 m</b> हो तो <b>Drop Manhole</b> अनिवार्य।' : '<b>30 mm invert drop</b> at bends &gt;10° or junctions; mandatory <b>Drop Manhole</b> whenever invert difference exceeds <b>0.60 m</b>.',
          'CPHEEO 2013 Sec. 3.20.3, Sec. 3.25'],
        [isHi ? 'मैनहोल दूरी व प्रकार' : 'Manhole Spacing & Types',
          isHi ? 'हर मोड़, जंक्शन, ढलान/व्यास परिवर्तन पर व सीधी लाइन में <b>≤ 30 m</b> अंतराल पर (छोटे सीवर)। गहराई अनुसार आयताकार (&lt;0.9m, 0.9–2.5m) / गोलाकार RCC मैनहोल (Table 3.15, Fig. 3.22–3.28)।' : 'At every bend, junction, slope/dia change & <b>≤ 30 m</b> straight spacing (small sewers). Rectangular (&lt;0.9 m, 0.9–2.5 m) / Circular RCC MHs by depth.',
          'CPHEEO 2013 Table 3.15, Fig. 3.22–3.28 (p. 3-46–3-52)'],
        [isHi ? 'फ़्लशिंग मैनहोल व टैंकर' : 'Flushing Manholes & Tanker',
          isHi ? 'जहाँ शुरुआती फ्लैट ब्रांच में स्व-सफ़ाई वेग न मिले, वहाँ हेड-एंड पर <b>Flushing Manhole</b> व <b>6,000 L फ़्लशिंग टैंकर</b> (Table 3.16, IS 4111 Pt 2) की व्यवस्था।' : 'At flat head-ends where self-cleansing velocity cannot be met, provide <b>Flushing Manhole</b> & <b>6,000 L flushing tanker</b> trips per Table 3.16 (IS 4111 Pt 2).',
          'CPHEEO 2013 Sec. 3.29, Table 3.16 (p. 3-56)']
      ])}`;

    const body = root.WL.UI.openModal(
      isHi ? '📘 CPHEEO इंजीनियरिंग मानक व विस्तृत गाइडलाइन (सर्वे से डिज़ाइन तक)' : '📘 CPHEEO Detailed Engineering Guidelines (Survey to Design)',
      `<div style="display:flex;gap:8px;margin-bottom:10px;border-bottom:1px solid var(--border-soft);padding-bottom:8px">
        <button type="button" id="cpTabWater" class="${initialTab === 'water' ? 'btn-primary' : 'btn-sm'}" style="flex:1;padding:7px 10px;font-weight:700">💧 ${isHi ? 'पेयजल आपूर्ति (CPHEEO March 2024)' : 'Water Supply (CPHEEO March 2024)'}</button>
        <button type="button" id="cpTabSewer" class="${initialTab === 'sewer' ? 'btn-primary' : 'btn-sm'}" style="flex:1;padding:7px 10px;font-weight:700">🚰 ${isHi ? 'सीवरेज व ग्रैविटी सीवर (CPHEEO 2013)' : 'Sewerage & Gravity Sewer (CPHEEO 2013)'}</button>
      </div>
      <div id="cpPaneWater" style="max-height:66vh;overflow-y:auto;padding-right:4px;${initialTab === 'water' ? '' : 'display:none'}">${waterHtml}</div>
      <div id="cpPaneSewer" style="max-height:66vh;overflow-y:auto;padding-right:4px;${initialTab === 'sewer' ? '' : 'display:none'}">${sewerHtml}</div>`,
      [{ label: isHi ? 'बंद करें' : 'Close', cls: 'btn-primary', onClick: root.WL.UI.closeModal }],
      { wide: true }
    );
    if (!body) return;
    const btnW = body.querySelector('#cpTabWater');
    const btnS = body.querySelector('#cpTabSewer');
    const paneW = body.querySelector('#cpPaneWater');
    const paneS = body.querySelector('#cpPaneSewer');
    const switchTab = (which) => {
      const isW = which === 'water';
      if (paneW) paneW.style.display = isW ? '' : 'none';
      if (paneS) paneS.style.display = isW ? 'none' : '';
      if (btnW) btnW.className = isW ? 'btn-primary' : 'btn-sm';
      if (btnS) btnS.className = isW ? 'btn-sm' : 'btn-primary';
    };
    if (btnW) btnW.addEventListener('click', () => switchTab('water'));
    if (btnS) btnS.addEventListener('click', () => switchTab('sewer'));
  }

  function openAutoJoinConfirmModal(initialDistM, onConfirm) {
    const st = S();
    const net = st.network || { nodes: [], links: [] };
    const isHi = st.lang === 'hi';
    let curDist = Math.max(1, Number(initialDistM) || 10);

    const previewFor = (d) => {
      if (!root.WL.Layout || !root.WL.Layout.autoJoinPipes) return { joins: [], tNodes: [], skippedByBarrier: 0 };
      return root.WL.Layout.autoJoinPipes(net, { maxDistM: d, respectBarriers: true, allowTSnap: true, previewOnly: true });
    };

    const animSvg = `
      <svg viewBox="0 0 690 190" width="100%" style="display:block;width:100%;height:auto;border-radius:8px;border:1px solid var(--border);background:var(--canvas-bg)">
        <style>
          @keyframes wlAjPulse { 0%,8% { r: 5; opacity: 0.95; } 32% { r: 34; opacity: 0.25; } 48%,100% { r: 34; opacity: 0; } }
          @keyframes wlAjDraw  { 0%,18% { stroke-dashoffset: 60; opacity: 0; } 42%,88% { stroke-dashoffset: 0; opacity: 1; } 96%,100% { stroke-dashoffset: 0; opacity: 0; } }
          @keyframes wlAjPop   { 0%,36% { transform: scale(0); opacity: 0; } 46%,88% { transform: scale(1); opacity: 1; } 96%,100% { transform: scale(0); opacity: 0; } }
          @keyframes wlAjWarn  { 0%,22% { stroke-dashoffset: 48; opacity: 0; } 46%,88% { stroke-dashoffset: 0; opacity: 0.95; } 96%,100% { stroke-dashoffset: 0; opacity: 0; } }
          @keyframes wlAjBlock { 0%,34% { opacity: 0; } 46%,88% { opacity: 1; } 96%,100% { opacity: 0; } }
          .aj-pulse { animation: wlAjPulse 3.6s ease-out infinite; fill: none; stroke: #38bdf8; stroke-width: 1.6; stroke-dasharray: 4 3; }
          .aj-draw  { animation: wlAjDraw 3.6s ease-in-out infinite; stroke-dasharray: 60; }
          .aj-pop   { animation: wlAjPop 3.6s ease-out infinite; transform-box: fill-box; transform-origin: center; }
          .aj-warn  { animation: wlAjWarn 3.6s ease-in-out infinite; stroke-dasharray: 48; }
          .aj-blk   { animation: wlAjBlock 3.6s ease-in-out infinite; }
        </style>
        <!-- Panel dividers -->
        <rect x="6" y="6" width="218" height="178" rx="7" fill="rgba(56,189,248,0.04)" stroke="var(--border-soft)" />
        <rect x="236" y="6" width="218" height="178" rx="7" fill="rgba(34,197,94,0.04)" stroke="var(--border-soft)" />
        <rect x="466" y="6" width="218" height="178" rx="7" fill="rgba(245,158,11,0.05)" stroke="var(--border-soft)" />

        <!-- PANEL 1: Dead-End <-> Dead-End -->
        <text x="115" y="24" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">${isHi ? '① खुला सिरा ↔ खुला सिरा' : '1. Dead-End ↔ Dead-End'}</text>
        <line x1="22" y1="98" x2="84" y2="98" stroke="#64748b" stroke-width="3.5" stroke-linecap="round"/>
        <line x1="142" y1="98" x2="206" y2="98" stroke="#64748b" stroke-width="3.5" stroke-linecap="round"/>
        <circle cx="84" cy="98" r="5" class="aj-pulse"/>
        <line x1="84" y1="98" x2="142" y2="98" stroke="#22c55e" stroke-width="3.6" stroke-linecap="round" class="aj-draw"/>
        <circle cx="84" cy="98" r="5" fill="#f59e0b" stroke="#fff" stroke-width="1.5"/>
        <circle cx="142" cy="98" r="5" fill="#f59e0b" stroke="#fff" stroke-width="1.5"/>
        <text x="113" y="86" text-anchor="middle" font-size="10" font-weight="700" fill="#22c55e" class="aj-blk">+ AJ-1 (≤ d m)</text>
        <text x="115" y="154" text-anchor="middle" font-size="10" fill="var(--text-dim)">${isHi ? 'सबसे नज़दीकी खुले सिरे से' : 'Joins nearest open end'}</text>
        <text x="115" y="169" text-anchor="middle" font-size="10" fill="var(--text-dim)">${isHi ? 'नया Ø110 पाइप जुड़ता है' : 'with new Ø110 pipe'}</text>

        <!-- PANEL 2: Dead-End -> T-Snap -->
        <text x="345" y="24" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">${isHi ? '② खुला सिरा → T-जंक्शन' : '2. Dead-End → T-Snap'}</text>
        <line x1="254" y1="68" x2="436" y2="68" stroke="#64748b" stroke-width="4" stroke-linecap="round"/>
        <line x1="345" y1="138" x2="345" y2="108" stroke="#64748b" stroke-width="3.5" stroke-linecap="round"/>
        <circle cx="345" cy="108" r="5" class="aj-pulse"/>
        <line x1="345" y1="108" x2="345" y2="68" stroke="#38bdf8" stroke-width="3.5" stroke-linecap="round" class="aj-draw"/>
        <circle cx="345" cy="108" r="5" fill="#f59e0b" stroke="#fff" stroke-width="1.5"/>
        <circle cx="345" cy="68" r="5.5" fill="#38bdf8" stroke="#fff" stroke-width="1.6" class="aj-pop"/>
        <text x="360" y="61" font-size="10" font-weight="700" fill="#38bdf8" class="aj-blk">TJ-1</text>
        <text x="345" y="156" text-anchor="middle" font-size="10" fill="var(--text-dim)">${isHi ? 'पास से गुज़रते पाइप पर लंबवत' : 'Snaps perpendicularly to'}</text>
        <text x="345" y="170" text-anchor="middle" font-size="10" fill="var(--text-dim)">${isHi ? 'T-जंक्शन (TJ) बनाकर जुड़ता है' : 'nearby pipe (creates TJ)'}</text>

        <!-- PANEL 3: 360° Parallel Street Caution + Barrier -->
        <text x="575" y="24" text-anchor="middle" font-size="11.5" font-weight="700" fill="#f59e0b">${isHi ? '③ ⚠️ 360° दिशा व बैरियर' : '3. ⚠️ 360° Direction & Barrier'}</text>
        <!-- Parallel street caution (top) -->
        <line x1="482" y1="54" x2="668" y2="54" stroke="#64748b" stroke-width="3" stroke-linecap="round"/>
        <line x1="482" y1="88" x2="554" y2="88" stroke="#64748b" stroke-width="3" stroke-linecap="round"/>
        <circle cx="554" cy="88" r="4.5" class="aj-pulse" style="stroke:#f59e0b"/>
        <line x1="554" y1="88" x2="554" y2="54" stroke="#f59e0b" stroke-width="3" stroke-linecap="round" class="aj-warn"/>
        <circle cx="554" cy="88" r="4.5" fill="#f59e0b" stroke="#fff" stroke-width="1.3"/>
        <text x="615" y="75" text-anchor="middle" font-size="9.5" font-weight="700" fill="#f59e0b" class="aj-blk">${isHi ? 'बगल की गली!' : 'Side lane!'}</text>
        <!-- Barrier shield (bottom) -->
        <line x1="482" y1="112" x2="668" y2="112" stroke="#ef4444" stroke-width="2.2" stroke-dasharray="6 4"/>
        <text x="575" y="108" text-anchor="middle" font-size="9" font-weight="700" fill="#ef4444">${isHi ? '🚧 बैरियर (जोड़ रोकता है)' : '🚧 Barrier (blocks join)'}</text>
        <line x1="482" y1="136" x2="554" y2="136" stroke="#64748b" stroke-width="3" stroke-linecap="round"/>
        <circle cx="554" cy="136" r="4.5" fill="#94a3b8" stroke="#fff" stroke-width="1.3"/>
        <text x="554" y="127" text-anchor="middle" font-size="13" font-weight="800" fill="#ef4444" class="aj-blk">✕</text>
        <text x="575" y="156" text-anchor="middle" font-size="10" fill="var(--text-dim)">${isHi ? 'अधिक दूरी पर बगल गली जुड़ सकती है' : 'Large distance can cross lanes'}</text>
        <text x="575" y="170" text-anchor="middle" font-size="10" fill="var(--text-dim)">${isHi ? 'सुरक्षित दूरी: 5–15 m रखें' : 'Safe default: 5–15 m'}</text>
      </svg>`;

    const initPrev = previewFor(curDist);
    const fmtStats = (r, d) => {
      const tCnt = (r.tNodes || []).length;
      const deCnt = Math.max(0, (r.joins || []).length - tCnt);
      return isHi
        ? `दूरी <b>${d} m</b> के भीतर: <b style="color:var(--accent-hi,var(--accent))">+${r.joins.length} नए पाइप</b> जुड़ेंगे (${deCnt} सिरे-से-सिरे, ${tCnt} T-जंक्शन${r.skippedByBarrier ? `, ${r.skippedByBarrier} बैरियर द्वारा रोके गए` : ''})।`
        : `Within <b>${d} m</b>: <b style="color:var(--accent-hi,var(--accent))">+${r.joins.length} new pipes</b> will be added (${deCnt} end-to-end, ${tCnt} T-snaps${r.skippedByBarrier ? `, ${r.skippedByBarrier} barrier-blocked` : ''}).`;
    };

    const body = root.WL.UI.openModal(
      isHi ? '⚠️ Auto-Join चेतावनी व एनिमेटेड पूर्वावलोकन' : '⚠️ Auto-Join Warning & Animated Preview',
      `<div style="margin-bottom:8px">${animSvg}</div>
       <div class="callout warn" style="font-size:11.8px;line-height:1.5;margin-bottom:8px">
         <b>⚠️ ${isHi ? 'ध्यान दें (360° जुड़ाव):' : 'Caution (360° Omnidirectional Join):'}</b> ${isHi
           ? 'Auto-Join किसी एक सीधी दिशा में नहीं, बल्कि चारों ओर (360°) सबसे नज़दीकी खुले सिरे या पाइप से जुड़ता है। समानांतर गलियों से अनचाहे जोड़ से बचने हेतु <b>5–15 m</b> दूरी रखें या बीच में <b>🚧 बैरियर</b> खींचें। <i>(बाद में Ctrl+Z से Undo किया जा सकता है।)</i>'
           : 'Auto-Join connects open dead-ends in <b>any 360° direction</b> to the nearest open end or pipe. Keep distance small (<b>5–15 m</b>) or draw a <b>🚧 Barrier</b> to prevent cross-lane joins. <i>(Fully undoable via Ctrl+Z.)</i>'}
       </div>
       <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 10px;border-radius:7px;background:rgba(56,189,248,0.08);border:1px solid rgba(56,189,248,0.25)">
         <label style="display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600">
           <span>${isHi ? 'दूरी (m):' : 'Distance (m):'}</span>
           <input id="ajModalDist" type="number" min="1" max="500" value="${curDist}" style="width:72px;padding:4px 6px" />
         </label>
         <div id="ajModalPreviewTxt" style="font-size:12px;flex:1">${fmtStats(initPrev, curDist)}</div>
       </div>`,
      [
        { label: isHi ? 'रद्द करें' : 'Cancel', cls: 'btn-sm', onClick: root.WL.UI.closeModal },
        {
          label: isHi ? '✅ हाँ, Auto-Join लागू करें' : '✅ Yes, Apply Auto-Join',
          cls: 'btn-primary',
          onClick: () => {
            const inp = document.getElementById('ajModalDist');
            const finalD = Math.max(1, Number(inp ? inp.value : curDist) || curDist);
            root.WL.UI.closeModal();
            if (typeof onConfirm === 'function') onConfirm(finalD);
          }
        }
      ],
      { wide: true }
    );
    if (!body) return;
    const distInp = body.querySelector('#ajModalDist');
    const prevTxt = body.querySelector('#ajModalPreviewTxt');
    if (distInp && prevTxt) {
      distInp.addEventListener('input', () => {
        const d = Math.max(1, Number(distInp.value) || 1);
        curDist = d;
        const r = previewFor(d);
        prevTxt.innerHTML = fmtStats(r, d);
      });
    }
  }

  function openTourModal() {
    const isHi = S().lang === 'hi';
    root.WL.UI.openModal(
      isHi ? '▶ WaterLite कार्यप्रवाह टूर' : '▶ WaterLite Guided Tour',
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

  function openMaterialLibraryModal(ctxApi) {
    const st = S();
    const isHi = st.lang === 'hi';
    let draft = (st.materials || root.WL.State.defaultMaterialLibrary()).map((m) => Object.assign({}, m));
    let catFilter = 'all';
    let searchQ = '';

    const body = root.WL.UI.openModal(
      isHi ? '📚 मटेरियल लाइब्रेरी (Pipe Material Library)' : '📚 Pipe Material Library (Water & Sewer)',
      `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
        <input id="mlSearch" type="text" placeholder="${isHi ? 'मटेरियल खोजें (HDPE, DI, RCC, MS...)' : 'Search material (HDPE, DI, RCC, MS...)'}" style="flex:1;min-width:160px;padding:5px 8px;font-size:12px"/>
        <div class="seg-pill" id="mlCatBar">
          <button type="button" data-cat="all" class="active">${isHi ? 'सभी' : 'All'}</button>
          <button type="button" data-cat="water">${isHi ? 'पेयजल' : 'Water'}</button>
          <button type="button" data-cat="sewer">${isHi ? 'सीवर' : 'Sewer'}</button>
        </div>
        <button type="button" id="mlAddBtn" class="btn-sm">+ ${isHi ? 'नया मटेरियल' : 'Add Material'}</button>
      </div>
      <div id="mlTableWrap" class="tbl-wrap" style="max-height:360px;overflow:auto"></div>
      <div style="font-size:11px;color:var(--text-dim);margin-top:6px">
        💡 ${isHi
          ? 'Hazen-Williams <b>C</b>, Manning <b>n</b>, Darcy <b>ε (mm)</b>, Elastic Modulus <b>E (GPa)</b> व <b>MOP (m)</b> सीधे संपादित करें — "नेटवर्क पर लागू करें" से सभी मिलान पाइपों का गुणांक तुरंत अपडेट हो जाएगा (Undo समर्थित)।'
          : 'Edit Hazen-Williams <b>C</b>, Manning <b>n</b>, Darcy <b>ε (mm)</b>, Elastic Modulus <b>E (GPa)</b> &amp; <b>MOP (m)</b> inline — click "Apply to Network" to sync roughness to matching pipes (Undoable).'}
      </div>`,
      [
        {
          label: isHi ? '↻ डिफ़ॉल्ट रीसेट' : '↻ Reset Defaults',
          cls: 'btn',
          onClick: () => {
            draft = root.WL.State.resetMaterialLibrary().map((m) => Object.assign({}, m));
            renderRows();
            root.WL.UI.toast(isHi ? 'मटेरियल लाइब्रेरी डिफ़ॉल्ट पर रीसेट हुई' : 'Material Library reset to defaults');
          }
        },
        {
          label: isHi ? '⚡ नेटवर्क पर लागू करें' : '⚡ Apply to Network',
          cls: 'btn',
          onClick: () => {
            root.WL.State.saveMaterialLibrary(draft);
            const net = st.network;
            if (!net || !Array.isArray(net.links) || !net.links.length) {
              root.WL.UI.toast(isHi ? 'नेटवर्क में कोई पाइप नहीं है' : 'No pipes in active network');
              return;
            }
            root.WL.State.snapshotNetwork();
            let updated = 0;
            net.links.forEach((l) => {
              if (l.type && l.type !== 'pipe' && l.type !== 'conduit') return;
              const match = root.WL.State.findMaterial(l.material);
              if (!match) return;
              if (Number(l.roughness) !== match.hazenC) { l.roughness = match.hazenC; updated++; }
            });
            root.WL.State.bus.emit('network:changed', { reason: 'material_library' });
            if (ctxApi && ctxApi.quickSolve) ctxApi.quickSolve();
            root.WL.UI.toast(isHi
              ? `✅ लाइब्रेरी सेव हुई • ${updated.toLocaleString()} पाइपों पर Hazen-W C लागू`
              : `✅ Library saved • Synced Hazen-W C to ${updated.toLocaleString()} pipe(s)`, 3600);
          }
        },
        {
          label: isHi ? '💾 सेव और बंद करें' : '💾 Save & Close',
          cls: 'btn-primary',
          onClick: () => {
            root.WL.State.saveMaterialLibrary(draft);
            root.WL.UI.closeModal();
            root.WL.UI.toast(isHi ? '📚 मटेरियल लाइब्रेरी सेव की गई' : '📚 Material Library saved');
          }
        }
      ]
    );

    const wrap = body.querySelector('#mlTableWrap');
    const renderRows = () => {
      const q = searchQ.trim().toLowerCase();
      const rows = draft.map((m, idx) => ({ m, idx })).filter(({ m }) => {
        if (catFilter !== 'all' && m.category !== catFilter && m.category !== 'both') return false;
        if (q && !m.id.toLowerCase().includes(q) && !m.name.toLowerCase().includes(q) && !String(m.std || '').toLowerCase().includes(q)) return false;
        return true;
      });
      wrap.innerHTML = `<table class="wl-tbl" style="font-size:11.5px">
        <thead><tr>
          <th>${isHi ? 'कोड / नाम' : 'Code / Material'}</th>
          <th>${isHi ? 'श्रेणी' : 'Cat'}</th>
          <th>Hazen C</th>
          <th>Manning n</th>
          <th>Darcy ε (mm)</th>
          <th>E (GPa)</th>
          <th>MOP (m)</th>
          <th>IS / Std</th>
          <th></th>
        </tr></thead>
        <tbody>${rows.map(({ m, idx }) => `<tr data-mlidx="${idx}">
          <td><input data-mf="id" type="text" value="${esc(m.id)}" style="width:95px;font-weight:600" title="${esc(m.name)}"/></td>
          <td><select data-mf="category" style="padding:2px 4px;font-size:11px">
            <option value="water" ${m.category === 'water' ? 'selected' : ''}>Water</option>
            <option value="sewer" ${m.category === 'sewer' ? 'selected' : ''}>Sewer</option>
            <option value="both" ${m.category === 'both' ? 'selected' : ''}>Both</option>
          </select></td>
          <td><input data-mf="hazenC" type="number" step="1" min="40" max="180" value="${m.hazenC}" style="width:54px"/></td>
          <td><input data-mf="manningN" type="number" step="0.001" min="0.005" max="0.05" value="${m.manningN}" style="width:62px"/></td>
          <td><input data-mf="darcyMm" type="number" step="0.005" min="0.001" max="20" value="${m.darcyMm}" style="width:62px"/></td>
          <td><input data-mf="modulusGpa" type="number" step="0.5" min="0.1" max="500" value="${m.modulusGpa}" style="width:56px"/></td>
          <td><input data-mf="mopM" type="number" step="1" min="0" max="500" value="${m.mopM}" style="width:56px"/></td>
          <td><input data-mf="std" type="text" value="${esc(m.std || '')}" style="width:68px"/></td>
          <td>${m.builtin ? '' : `<button type="button" class="btn-tiny btn-danger" data-mldel="${idx}" title="${isHi ? 'हटाएँ' : 'Delete'}">×</button>`}</td>
        </tr>`).join('')}</tbody>
      </table>`;

      wrap.querySelectorAll('[data-mf]').forEach((el) => {
        el.addEventListener('change', () => {
          const tr = el.closest('tr');
          const i = Number(tr.getAttribute('data-mlidx'));
          const f = el.getAttribute('data-mf');
          if (!draft[i]) return;
          if (['hazenC', 'manningN', 'darcyMm', 'modulusGpa', 'mopM'].includes(f)) {
            draft[i][f] = Number(el.value);
          } else {
            draft[i][f] = el.value.trim();
            if (f === 'id') draft[i].name = el.value.trim();
          }
        });
      });
      wrap.querySelectorAll('[data-mldel]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const i = Number(btn.getAttribute('data-mldel'));
          draft.splice(i, 1);
          renderRows();
        });
      });
    };

    body.querySelector('#mlSearch').addEventListener('input', (e) => { searchQ = e.target.value; renderRows(); });
    body.querySelectorAll('#mlCatBar [data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        catFilter = btn.getAttribute('data-cat');
        body.querySelectorAll('#mlCatBar [data-cat]').forEach((b) => b.classList.toggle('active', b === btn));
        renderRows();
      });
    });
    body.querySelector('#mlAddBtn').addEventListener('click', () => {
      const n = draft.filter((m) => !m.builtin).length + 1;
      draft.push({
        id: `CUSTOM-${n}`, name: `Custom Pipe ${n}`,
        category: 'water',
        hazenC: 140, manningN: 0.012, darcyMm: 0.05, modulusGpa: 50, mopM: 100, std: 'Custom', builtin: false
      });
      catFilter = 'all';
      body.querySelectorAll('#mlCatBar [data-cat]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-cat') === 'all'));
      renderRows();
      wrap.scrollTop = wrap.scrollHeight;
    });
    renderRows();
  }

  function syncUpdateBadge(info) {
    if (typeof document === 'undefined') return;
    const avail = Boolean(info && info.ok && info.updateAvailable);
    const verLabel = avail && info.latestVersion ? ` (v${info.latestVersion})` : '';
    ['btnUpdateTop', 'splashUpdateBtn'].forEach((id) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.classList.toggle('has-update', avail);
      btn.title = avail
        ? `नया अपडेट उपलब्ध: v${info.latestVersion} / Update available`
        : 'अपडेट जाँचें / Check for Updates';
      const baseTitle = id === 'btnUpdateTop' ? 'अपडेट' : 'अपडेट';
      const span = btn.querySelector('[data-i18n="btnUpdate"]');
      if (span) {
        const st = S();
        const lang = (st && st.lang) || 'hi';
        const dictTxt = root.WL.I18n ? root.WL.I18n.t('btnUpdate', lang) : baseTitle;
        span.textContent = avail ? `${dictTxt}${verLabel}` : dictTxt;
      }
    });
  }

  function openUpdateModal() {
    const st = S();
    const isHi = st.lang === 'hi';
    const Updater = root.WL && root.WL.Updater;
    const curVer = (Updater && Updater.CURRENT_VERSION) || '3.9.35';
    const invoke = root.WL.UI && root.WL.UI.getTauriInvoke ? root.WL.UI.getTauriInvoke() : null;
    const closeLabel = isHi ? 'बंद करें' : 'Close';
    const ghLabel = isHi ? '🌐 GitHub रिलीज़' : '🌐 GitHub Releases';

    const titleText = isHi ? '🔄 WaterLite सॉफ्टवेयर अपडेट' : '🔄 WaterLite Software Update';
    const bodyEl = root.WL.UI.openModal(
      titleText,
      `<div class="upd-status-card">
        <div>
          <strong>${isHi ? 'GitHub से नवीनतम रिलीज़ जाँची जा रही है…' : 'Checking GitHub for the latest release…'}</strong>
          <div style="font-size:11px;color:var(--text-dim);margin-top:2px">${isHi ? 'वर्तमान संस्करण' : 'Current version'}: <code>v${esc(curVer)}</code></div>
        </div>
        <div class="busy-spinner" style="width:22px;height:22px;border-width:2.5px"></div>
      </div>`,
      [{ label: closeLabel, cls: 'btn', onClick: root.WL.UI.closeModal }]
    );
    if (!bodyEl || !Updater) return;
    // The switch for looking by itself; the button above always looks
    const autoRow = () => `<label class="field-row" style="font-size:12px;margin-top:8px"><input id="updAuto" type="checkbox" ${st.display.autoUpdateCheck === false ? '' : 'checked'} style="width:auto"/> ${isHi
      ? 'नया version अपने-आप देखें (app खुलने पर और हर 2 घंटे में GitHub से)' : 'Look for a new version by itself (on GitHub, at the start and every 2 hours)'}</label>`;
    bodyEl.onchange = (e) => {
      if (!e.target || e.target.id !== 'updAuto') return;
      st.display.autoUpdateCheck = e.target.checked;
      root.WL.State.savePrefs();
    };

    const setFooterButtons = (defs) => {
      const fEl = document.getElementById('wlModalFoot');
      if (!fEl) return;
      fEl.innerHTML = '';
      defs.forEach((btnDef) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = btnDef.cls || 'btn';
        b.textContent = btnDef.label;
        if (btnDef.disabled) b.disabled = true;
        b.addEventListener('click', () => btnDef.onClick && btnDef.onClick(b));
        fEl.appendChild(b);
      });
    };

    const runCheck = () => {
      Updater.checkForUpdates({ force: true }).then((info) => {
        const modal = document.getElementById('wlModal');
        if (!modal || modal.classList.contains('hidden')) return;
        syncUpdateBadge(info);

        if (!info || !info.ok) {
          const errMsg = (info && info.error) || (isHi ? 'इंटरनेट कनेक्शन उपलब्ध नहीं है या GitHub तक पहुँच नहीं हो पाई।' : 'Unable to reach GitHub Releases.');
          bodyEl.innerHTML = `
            <div class="callout warn">
              <strong>${isHi ? 'अपडेट जाँच पूरी नहीं हो सकी' : 'Update check failed'}</strong><br/>
              <span style="font-size:11px">${esc(errMsg)}</span>
            </div>
            <div class="upd-meta-grid">
              <div class="kpi"><div class="kpi-l">${isHi ? 'वर्तमान संस्करण' : 'Current Version'}</div><div class="kpi-v">v${esc(curVer)}</div></div>
              <div class="kpi"><div class="kpi-l">${isHi ? 'नवीनतम संस्करण' : 'Latest Version'}</div><div class="kpi-v">—</div></div>
              <div class="kpi"><div class="kpi-l">${isHi ? 'मोड' : 'Mode'}</div><div class="kpi-v">${invoke ? 'Desktop' : 'Web'}</div></div>
            </div>
            <div class="callout">${isHi
              ? 'सुझाव: इंटरनेट कनेक्शन जाँचें या नीचे "🌐 GitHub रिलीज़" बटन से ब्राउज़र में नवीनतम रिलीज़ देखें।'
              : 'Tip: Check your internet connection or open "🌐 GitHub Releases" below to inspect releases manually.'}</div>${autoRow()}`;
          setFooterButtons([
            { label: closeLabel, cls: 'btn', onClick: root.WL.UI.closeModal },
            { label: ghLabel, cls: 'btn', onClick: () => Updater.openReleasePage(Updater.RELEASES_PAGE_URL) },
            { label: isHi ? '🔄 पुनः जाँचें' : '🔄 Retry', cls: 'btn-primary', onClick: () => openUpdateModal() }
          ]);
          return;
        }

        const pubDate = info.publishedAt ? String(info.publishedAt).slice(0, 10) : '—';
        const modeLabel = invoke
          ? (info.isPortable ? (isHi ? 'Portable ZIP' : 'Portable ZIP') : (isHi ? 'Installed (Setup)' : 'Installed (Setup)'))
          : (isHi ? 'ऑफ़लाइन वेब' : 'Offline Web');
        const notesHtml = info.releaseNotes
          ? `<div style="font-size:11.5px;font-weight:700">${isHi ? 'रिलीज़ विवरण (Release Notes):' : 'Release Notes:'}</div><div class="upd-notes">${esc(info.releaseNotes)}</div>`
          : '';

        if (!info.updateAvailable) {
          bodyEl.innerHTML = `
            <div class="upd-status-card">
              <div>
                <strong>✅ ${isHi ? 'आपका WaterLite बिल्कुल अप-टू-डेट है!' : 'WaterLite is up to date!'}</strong>
                <div style="font-size:11px;color:var(--text-dim);margin-top:2px">${esc(info.releaseName || `WaterLite v${info.latestVersion || curVer}`)}</div>
              </div>
              <span class="badge ok">${isHi ? 'नवीनतम' : 'Up to date'}</span>
            </div>
            <div class="upd-meta-grid">
              <div class="kpi ok"><div class="kpi-l">${isHi ? 'वर्तमान संस्करण' : 'Current Version'}</div><div class="kpi-v">v${esc(info.currentVersion)}</div></div>
              <div class="kpi"><div class="kpi-l">${isHi ? 'GitHub नवीनतम' : 'GitHub Latest'}</div><div class="kpi-v">v${esc(info.latestVersion || info.currentVersion)}</div></div>
              <div class="kpi"><div class="kpi-l">${isHi ? 'रिलीज़ तिथि / मोड' : 'Date / Mode'}</div><div class="kpi-v" style="font-size:12px">${esc(pubDate)} • ${esc(modeLabel)}</div></div>
            </div>
            ${notesHtml}${autoRow()}`;
          setFooterButtons([
            { label: closeLabel, cls: 'btn', onClick: root.WL.UI.closeModal },
            { label: ghLabel, cls: 'btn', onClick: () => Updater.openReleasePage(info.releaseUrl) },
            { label: isHi ? '🔄 फिर जाँचें' : '🔄 Re-check', cls: 'btn-primary', onClick: () => openUpdateModal() }
          ]);
          return;
        }

        const primaryAsset = info.isPortable
          ? (info.portable || info.setup)
          : (info.setup || info.portable);
        const assetSize = primaryAsset && primaryAsset.size ? Updater.formatBytes(primaryAsset.size) : '—';
        const isSetupAsset = Boolean(primaryAsset && info.setup && primaryAsset.url === info.setup.url);

        bodyEl.innerHTML = `
          <div class="upd-status-card avail">
            <div>
              <strong>🎉 ${isHi ? `नया संस्करण उपलब्ध है: v${esc(info.latestVersion)}` : `New update available: v${esc(info.latestVersion)}`}</strong>
              <div style="font-size:11px;margin-top:2px">${esc(info.releaseName || `WaterLite v${info.latestVersion}`)}</div>
            </div>
            <span class="badge ok">v${esc(info.currentVersion)} → v${esc(info.latestVersion)}</span>
          </div>
          <div class="upd-meta-grid">
            <div class="kpi"><div class="kpi-l">${isHi ? 'वर्तमान → नया' : 'Current → Latest'}</div><div class="kpi-v" style="font-size:12.5px">v${esc(info.currentVersion)} → v${esc(info.latestVersion)}</div></div>
            <div class="kpi hi"><div class="kpi-l">${isHi ? 'रनटाइम मोड' : 'Detected Mode'}</div><div class="kpi-v" style="font-size:12px">${esc(modeLabel)}</div></div>
            <div class="kpi"><div class="kpi-l">${isHi ? 'फ़ाइल आकार / तिथि' : 'Size / Date'}</div><div class="kpi-v" style="font-size:12px">${esc(assetSize)} • ${esc(pubDate)}</div></div>
          </div>
          ${notesHtml}${autoRow()}
          <div id="updActionStatus" class="callout hidden"></div>`;

        const triggerDownload = async (launchNow) => {
          if (!primaryAsset || !primaryAsset.url) {
            Updater.openReleasePage(info.releaseUrl);
            return;
          }
          const statusBox = bodyEl.querySelector('#updActionStatus');
          let kept = null;
          if (launchNow) try { kept = await root.WL.Projects.keepForUpdate(info.currentVersion); } catch (_) { kept = { ok: false }; }
          if (kept && !kept.ok) {
            // The installer closes the app, so never start it while the open project could not be stored
            if (statusBox) {
              statusBox.className = 'callout err';
              statusBox.classList.remove('hidden');
              statusBox.textContent = isHi
                ? '⚠ प्रोजेक्ट सेव नहीं हो सका (स्टोरेज भरा है), इसलिए अपडेट रोका गया। पहले Tab ① से "⬇ JSON" करें, फिर "केवल डाउनलोड करें" चुनें।'
                : '⚠ Project could not be saved (storage full), so the update was stopped. Use "⬇ JSON" in Tab ① first, then choose "Download Only".';
            }
            return;
          }
          const fEl = document.getElementById('wlModalFoot');
          if (fEl) fEl.querySelectorAll('button').forEach((b) => { b.disabled = true; });
          if (statusBox) {
            statusBox.className = 'callout';
            statusBox.classList.remove('hidden');
            statusBox.innerHTML = `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px">
                <span id="updProgTxt">${isHi ? `⬇️ ${esc(primaryAsset.name)} डाउनलोड शुरू हो रहा है…` : `⬇️ Starting download of ${esc(primaryAsset.name)}…`}</span>
                ${invoke ? `<button type="button" id="updCancelBtn" class="btn-tiny" style="color:#dc2626;border-color:#fca5a5">${isHi ? 'रद्द करें' : 'Cancel'}</button>` : ''}
              </div>
              <div style="height:8px;background:var(--border);border-radius:99px;overflow:hidden;margin-top:6px">
                <div id="updProgBar" style="height:100%;width:2%;background:linear-gradient(90deg,#0284c7,#10b981);transition:width 0.16s"></div>
              </div>`;
            const cBtn = statusBox.querySelector('#updCancelBtn');
            if (cBtn && typeof Updater.cancelUpdateDownload === 'function') {
              cBtn.addEventListener('click', () => {
                cBtn.disabled = true;
                Updater.cancelUpdateDownload();
                const pTxt = statusBox.querySelector('#updProgTxt');
                if (pTxt) pTxt.textContent = isHi ? 'डाउनलोड रद्द किया जा रहा है…' : 'Cancelling download…';
              });
            }
          }
          const dlRes = await Updater.downloadUpdate({
            url: primaryAsset.url,
            filename: primaryAsset.name,
            launch: launchNow,
            onProgress: (p) => {
              if (!statusBox) return;
              const bar = statusBox.querySelector('#updProgBar');
              const pTxt = statusBox.querySelector('#updProgTxt');
              const pct = Math.max(2, Math.min(100, Number(p.percent) || 0));
              if (bar) bar.style.width = `${pct}%`;
              if (pTxt) {
                const dlMb = (Number(p.downloaded_bytes || 0) / 1048576).toFixed(1);
                const totMb = p.total_bytes ? (Number(p.total_bytes) / 1048576).toFixed(1) : '?';
                const spd = Number(p.speed_mbps || 0).toFixed(1);
                pTxt.textContent = isHi
                  ? `⬇️ ${primaryAsset.name} • ${dlMb} MB / ${totMb} MB (${pct.toFixed(1)}%) • ${spd} MB/s`
                  : `⬇️ ${primaryAsset.name} • ${dlMb} MB / ${totMb} MB (${pct.toFixed(1)}%) • ${spd} MB/s`;
              }
            }
          });
          if (dlRes && dlRes.ok) {
            if (dlRes.launched) {
              if (statusBox) {
                statusBox.textContent = isHi
                  ? '✅ डाउनलोड पूरा, आपका काम सुरक्षित रख लिया गया है। WaterLite अभी बंद होगी, नया version install होगा, और वही काम अपने-आप खुल जाएगा।'
                  : '✅ Downloaded, and your work is kept. WaterLite now closes, installs the new version and opens the same work again by itself.';
              }
            } else {
              if (kept) await root.WL.Projects.dropForUpdate();
              if (fEl) fEl.querySelectorAll('button').forEach((b) => { b.disabled = false; });
              const savedNote = dlRes.path
                ? (isHi ? `✅ डाउनलोड पूर्ण: ${dlRes.path}` : `✅ Saved to: ${dlRes.path}`)
                : (isHi ? `✅ ब्राउज़र डाउनलोड शुरू: ${primaryAsset.name}` : `✅ Browser download started: ${primaryAsset.name}`);
              if (statusBox) statusBox.textContent = savedNote;
              root.WL.UI.toast(savedNote, 6000);
            }
          } else {
            if (kept) await root.WL.Projects.dropForUpdate();
            if (fEl) fEl.querySelectorAll('button').forEach((b) => { b.disabled = false; });
            const errTxt = dlRes && dlRes.error === 'OTHER_APP_OPEN'
              ? (isHi ? `WaterLite का सीवर app भी खुला है। उसका काम सेव करके उसे बंद करें, फिर अपडेट दोबारा दबाएँ।` : `The Sewer app of WaterLite is open too. Save its work, close it, then press update again.`)
              : (dlRes && dlRes.error) || (isHi ? 'डाउनलोड विफल रहा' : 'Download failed');
            if (statusBox) {
              statusBox.className = 'callout err';
              statusBox.classList.remove('hidden');
              statusBox.textContent = `⚠ ${errTxt}`;
            }
          }
        };

        const footBtns = [
          { label: closeLabel, cls: 'btn', onClick: root.WL.UI.closeModal },
          { label: ghLabel, cls: 'btn', onClick: () => Updater.openReleasePage(info.releaseUrl) }
        ];
        if (primaryAsset && primaryAsset.url) {
          if (invoke) {
            footBtns.push({
              label: isHi ? '💾 केवल डाउनलोड करें' : '💾 Download Only',
              cls: 'btn',
              onClick: () => triggerDownload(false)
            });
            footBtns.push({
              label: isSetupAsset
                ? (isHi ? '⬇️ डाउनलोड व इंस्टॉल करें (Setup)' : '⬇️ Download & Install (Setup)')
                : (isHi ? '⬇️ नया Portable डाउनलोड व खोलें' : '⬇️ Download & Launch Portable'),
              cls: 'btn-primary',
              onClick: () => triggerDownload(true)
            });
          } else {
            footBtns.push({
              label: isHi ? `⬇️ डाउनलोड करें (${assetSize})` : `⬇️ Download (${assetSize})`,
              cls: 'btn-primary',
              onClick: () => triggerDownload(false)
            });
          }
        }
        setFooterButtons(footBtns);
      });
    };

    runCheck();
  }

  function openVisionPackModal(opts) {
    const onChanged = opts && typeof opts.onChanged === 'function' ? opts.onChanged : null;
    const notifyChanged = () => {
      const done = () => { if (onChanged) try { onChanged(); } catch (_) {} };
      if (U4 && typeof U4.checkAvailable === 'function') {
        U4.checkAvailable(true).then(done).catch(done);
      } else {
        done();
      }
    };
    const st = S();
    const isHi = st.lang === 'hi';
    const U4 = (root.WL && root.WL.Universal) || root.WaterLiteUniversal;
    const isDesktop = Boolean(U4 && U4.isTauri && U4.isTauri());
    const closeLabel = isHi ? 'बंद करें' : 'Close';

    const MODEL_META = {
      'qwen3-4b': {
        badgeHi: '⭐ अनुशंसित • सर्वश्रेष्ठ संतुलन',
        badgeEn: '⭐ Recommended • Best Balance',
        gainHi: '🚀 Qwen2.5-VL-3B से +15–25% बेहतर OCR व क्रॉप सटीकता (OCRBench ~850–873 बनाम ~736–785 • पुराने 7B जैसा प्रदर्शन)',
        gainEn: '🚀 +15–25% higher OCR & crop accuracy over Qwen2.5-VL-3B (OCRBench ~850–873 vs ~736–785 • matches old 7B)',
        descHi: 'DeepStack + F16 विज़न प्रोजेक्टर — छोटे दशमलव GL (जैसे 81.24), तिरछे/घने सीवर लेबल व लाल रिंग/मैजेंटा बॉक्स ग्राउंडिंग में सर्वाधिक भरोसेमंद।',
        descEn: 'DeepStack + F16 Vision Projector — sharpest reading for tiny decimal GLs (e.g. 81.24), tilted/dense sewer labels & red-ring/magenta-box grounding.',
        speedHi: '~9–11 सेकंड/क्रॉप',
        speedEn: '~9–11 s/crop',
        ram: '8 GB+ RAM'
      },
      'qwen3-8b': {
        badgeHi: '🏆 अधिकतम शुद्धता • Pro',
        badgeEn: '🏆 Max Accuracy • Pro',
        gainHi: '🏆 सर्वोच्च शुद्धता (OCRBench >880+ • +25–35% बेहतर) — बेहद धुंधले/फोटोकॉपी स्कैन व अत्यंत घनी सीवर ड्राइंग्स के लिए',
        gainEn: '🏆 Peak accuracy (OCRBench >880+ • +25–35% better) — ideal for very faint photocopies & ultra-dense sewer drawings',
        descHi: '8B विज़न+भाषा मॉडल — अत्यंत उलझे हुए/टूटे हुए लेबल्स व कठिन स्केल/लेजेंड पढ़ने में न्यूनतम त्रुटि (धीमा CPU अनुमान)।',
        descEn: '8B vision-language model — lowest error rate on heavily overlapping/broken labels & tough scanned title blocks (slower CPU inference).',
        speedHi: '~18–25 सेकंड/क्रॉप',
        speedEn: '~18–25 s/crop',
        ram: '12–16 GB+ RAM'
      },
      'qwen25-3b': {
        badgeHi: '⚡ हल्का • सबसे तेज़',
        badgeEn: '⚡ Lightweight • Fastest',
        gainHi: '⚡ बेसलाइन मॉडल (OCRBench ~736–785) — सबसे तेज़ CPU गति व कम RAM/डिस्क वाले कंप्यूटरों के लिए',
        gainEn: '⚡ Baseline model (OCRBench ~736–785) — fastest CPU speed & smallest RAM/disk footprint',
        descHi: 'हल्का 3B मॉडल — साफ ड्राइंग्स और कम मेमोरी वाले पुराने सिस्टम पर तेज़ी से चलता है।',
        descEn: 'Compact 3B model — runs fastest on clean drawings and lower-memory PCs.',
        speedHi: '~7–8 सेकंड/क्रॉप',
        speedEn: '~7–8 s/crop',
        ram: '6–8 GB RAM'
      }
    };

    const fmtSize = (mb) => {
      const n = Number(mb) || 0;
      return n >= 1024 ? `${(n / 1024).toFixed(2)} GB` : `${n.toFixed(0)} MB`;
    };

    const titleText = isHi ? '🧠 Heavy Vision AI Pack प्रबंधन (Qwen3-VL / Qwen2.5-VL)' : '🧠 Heavy Vision AI Pack Manager (Qwen3-VL / Qwen2.5-VL)';
    const bodyEl = root.WL.UI.openModal(
      titleText,
      `<div class="upd-status-card">
        <div>
          <strong>${isHi ? 'स्थानीय Heavy Vision AI Pack की स्थिति जाँची जा रही है…' : 'Checking local Heavy Vision AI Pack status…'}</strong>
        </div>
        <div class="busy-spinner" style="width:22px;height:22px;border-width:2.5px"></div>
      </div>`,
      [{ label: closeLabel, cls: 'btn', onClick: root.WL.UI.closeModal }],
      { wide: true }
    );
    if (!bodyEl) return;

    const refresh = async () => {
      const modal = document.getElementById('wlModal');
      if (!modal || modal.classList.contains('hidden')) return;

      if (!isDesktop || !U4 || typeof U4.checkVisionPack !== 'function') {
        bodyEl.innerHTML = `
          <div class="callout warn">
            <strong>${isHi ? 'केवल WaterLite Desktop ऐप में उपलब्ध' : 'Available in WaterLite Desktop App Only'}</strong><br/>
            <span style="font-size:11px">${isHi
              ? 'वैकल्पिक Heavy Vision AI Pack (Qwen3-VL-4B / Qwen3-VL-8B / Qwen2.5-VL-3B + PP-OCRv4 Server) केवल Windows Desktop (.exe) संस्करण में स्थानीय रूप से चलता है।'
              : 'The optional Heavy Vision AI Pack (Qwen3-VL-4B / Qwen3-VL-8B / Qwen2.5-VL-3B + PP-OCRv4 Server) runs locally only inside the Windows Desktop (.exe) app.'}</span>
          </div>`;
        return;
      }

      const info = await U4.checkVisionPack();
      if (!modal || modal.classList.contains('hidden')) return;

      const isInst = Boolean(info && info.installed);
      const hasFiles = Boolean(info && (info.total_bytes > 0 || isInst));
      const usedMb = Number((info && info.total_mb) || 0).toFixed(1);
      const usedLabel = fmtSize(Number((info && info.total_mb) || 0));
      const activeLbl = (info && info.active_model_label)
        ? String(info.active_model_label).replace(/-Instruct$/i, '')
        : '—';
      const statusBadge = isInst
        ? `<span class="badge ok">✅ ${isHi ? `${esc(activeLbl)} सक्रिय (100% ऑफ़लाइन)` : `${esc(activeLbl)} Active (100% Offline)`}</span>`
        : hasFiles
          ? `<span class="badge warn">⚠️ ${isHi ? 'आंशिक फ़ाइलें (रिज़्यूम करें)' : 'Partial Files (Resume Download)'}</span>`
          : `<span class="badge info">📦 ${isHi ? 'इंस्टॉल नहीं (वैकल्पिक)' : 'Not Installed (Optional)'}</span>`;

      const rawModels = Array.isArray(info && info.models) && info.models.length
        ? info.models
        : [
            { id: 'qwen3-4b', label: 'Qwen3-VL-4B-Instruct', installed: false, active: false, model_mb: 3179, total_pack_mb: 3314, missing_mb: 3314 },
            { id: 'qwen3-8b', label: 'Qwen3-VL-8B-Instruct', installed: false, active: false, model_mb: 5512, total_pack_mb: 5647, missing_mb: 5647 },
            { id: 'qwen25-3b', label: 'Qwen2.5-VL-3B-Instruct', installed: false, active: false, model_mb: 2646, total_pack_mb: 2781, missing_mb: 2781 }
          ];

      const runtimeAlreadyPresent = Boolean(info && info.ocr_server_ready);
      const cardsHtml = rawModels.map((m) => {
        const meta = MODEL_META[m.id] || MODEL_META['qwen3-4b'];
        const isRec = m.id === 'qwen3-4b';
        const isComplete = Boolean(m.installed && Number(m.missing_mb || 0) <= 1);
        const isActive = Boolean(m.active && isComplete);
        const borderCol = isActive
          ? '#16a34a'
          : isRec
            ? '#7c3aed'
            : 'var(--border)';
        const bgCol = isActive
          ? 'rgba(22,163,74,0.08)'
          : isRec
            ? 'rgba(124,58,237,0.07)'
            : 'var(--surface-2)';
        const pillBg = isActive
          ? '#16a34a'
          : isRec
            ? '#7c3aed'
            : (m.id === 'qwen3-8b' ? '#d97706' : '#475569');
        const dlDelta = fmtSize(m.missing_mb || m.total_pack_mb);
        const deltaNote = (!isComplete && runtimeAlreadyPresent && Number(m.missing_mb || 0) < Number(m.total_pack_mb || 0) - 50)
          ? (isHi ? `केवल +${dlDelta} (PP-OCRv4 व llama.cpp पहले से मौजूद)` : `Only +${dlDelta} (PP-OCRv4 & llama.cpp reused)`)
          : (isHi ? `कुल डाउनलोड: ~${dlDelta} (SHA-256 सत्यापित)` : `Total download: ~${dlDelta} (SHA-256 verified)`);

        const actionBtns = isComplete
          ? `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
              ${isActive
                ? `<span class="badge ok" style="font-size:11px">✅ ${isHi ? 'सक्रिय मॉडल' : 'Active Model'}</span>`
                : `<button type="button" class="btn-primary vp-act-btn" data-vp-act="${esc(m.id)}" style="font-size:11.5px;padding:4px 10px">⚡ ${isHi ? 'इसे सक्रिय करें' : 'Set as Active'}</button>`}
              <button type="button" class="btn-tiny vp-del-btn" data-vp-del="${esc(m.id)}" data-vp-lbl="${esc(m.label)}" data-vp-sz="${esc(fmtSize(m.model_mb))}" style="color:#dc2626;border-color:#fca5a5;font-size:10.5px">🗑️ ${isHi ? `केवल यह मॉडल हटाएँ (${fmtSize(m.model_mb)})` : `Remove Model Only (${fmtSize(m.model_mb)})`}</button>
            </div>`
          : `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              <button type="button" class="${isRec ? 'btn-primary' : 'btn'} vp-dl-btn" data-vp-dl="${esc(m.id)}" data-vp-lbl="${esc(m.label)}" style="font-size:11.5px;padding:5px 11px;font-weight:700">
                ⬇️ ${isHi ? `${esc(m.label.replace(/-Instruct$/i, ''))} डाउनलोड व सक्रिय करें (${dlDelta})` : `Download & Activate ${esc(m.label.replace(/-Instruct$/i, ''))} (${dlDelta})`}
              </button>
              <span style="font-size:10.5px;color:var(--text-dim)">${deltaNote}</span>
            </div>`;

        return `
          <div style="padding:10px 12px;border-radius:8px;border:${isActive || isRec ? '1.5px' : '1px'} solid ${borderCol};background:${bgCol};margin-bottom:8px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
                <strong style="font-size:13px">${esc(m.label)}</strong>
                <span style="background:${pillBg};color:#fff;padding:1.5px 8px;border-radius:99px;font-size:10.5px;font-weight:700">${isHi ? meta.badgeHi : meta.badgeEn}</span>
              </div>
              <span style="font-size:11px;color:var(--text-dim)">⚡ ${isHi ? meta.speedHi : meta.speedEn} • 💾 ${meta.ram} • 📦 ${fmtSize(m.model_mb)}</span>
            </div>
            <div style="margin-top:5px;padding:5px 8px;border-radius:6px;background:rgba(124,58,237,0.1);font-size:11.5px;font-weight:600;color:var(--text)">
              ${isHi ? meta.gainHi : meta.gainEn}
            </div>
            <div style="font-size:11px;color:var(--text-dim);margin-top:4px;line-height:1.45">
              ${isHi ? meta.descHi : meta.descEn}
            </div>
            <div style="margin-top:8px">${actionBtns}</div>
          </div>`;
      }).join('');

      const dangerZoneHtml = hasFiles ? `
        <div style="margin-top:10px;padding:10px 12px;border-radius:8px;border:1.5px solid #dc2626;background:rgba(220,38,38,0.08)">
          <div style="font-weight:700;font-size:12px;color:#dc2626;margin-bottom:4px">
            ⚠️ ${isHi ? 'चेतावनी — पूरा Heavy Vision AI Pack स्थायी रूप से हटाना' : 'WARNING — Permanently Remove Entire Heavy Vision AI Pack'}
          </div>
          <div style="font-size:11px;line-height:1.48;color:var(--text)">
            ${isHi
              ? `इस विकल्प से आपके कंप्यूटर में सेव <b>${usedMb} MB (${usedLabel})</b> की सभी स्थानीय AI मॉडल फ़ाइलें (सभी Qwen-VL मॉडल, <code>PP-OCRv4 Server ONNX</code> व <code>llama.cpp</code>) <b>स्थायी रूप से मिट जाएँगी</b>।<br/>मूल WaterLite ऐप और बिल्ट-इन स्कैन ट्रेसर पहले की तरह 100% ऑफ़लाइन चलता रहेगा, लेकिन भविष्य में Vision AI उपयोग करने के लिए मॉडल फिर से इंटरनेट से डाउनलोड करना पड़ेगा।`
              : `This will <b>permanently delete ${usedMb} MB (${usedLabel})</b> of local AI files (all Qwen-VL models, <code>PP-OCRv4 Server ONNX</code> &amp; <code>llama.cpp</code>) from your computer.<br/>Core WaterLite and the built-in scan tracer will keep working 100% offline, but using Heavy Vision AI again will require re-downloading models over the internet.`}
          </div>
          <label style="display:flex;align-items:flex-start;gap:7px;margin-top:8px;font-size:11px;cursor:pointer;color:var(--text)">
            <input type="checkbox" id="vpModalDelConfirmChk" style="margin-top:2px" />
            <span>${isHi
              ? `मैं चेतावनी समझता/समझती हूँ कि ${usedLabel} स्थानीय Vision AI मॉडल फ़ाइलें स्थायी रूप से मिट जाएँगी।`
              : `I understand the warning that ${usedLabel} of local Vision AI model files will be permanently deleted.`}</span>
          </label>
          <div style="margin-top:8px;display:flex;justify-content:flex-end">
            <button type="button" id="vpModalRemoveBtn" class="btn" disabled style="background:#dc2626;border-color:#b91c1c;color:#fff;font-weight:700;opacity:0.5;cursor:not-allowed">
              🗑️ ${isHi ? `पूरा Vision AI Pack हटाएँ (${usedMb} MB)` : `Permanently Delete Entire Vision Pack (${usedMb} MB)`}
            </button>
          </div>
        </div>` : '';

      bodyEl.innerHTML = `
        <div class="upd-status-card" style="margin-bottom:9px">
          <div>
            <strong>${isHi ? 'वैकल्पिक स्थानीय Vision AI मॉडल चयन व स्थिति' : 'Optional Local Vision AI Model Selection & Status'}</strong>
            <div style="font-size:11px;color:var(--text-dim);margin-top:2px;word-break:break-all">${isHi ? 'फ़ोल्डर' : 'Folder'}: <code>${esc((info && info.dir) || '')}</code></div>
          </div>
          ${statusBadge}
        </div>
        <div class="upd-meta-grid" style="margin-bottom:10px">
          <div class="kpi"><div class="kpi-l">${isHi ? 'डिस्क उपयोग' : 'Disk Used'}</div><div class="kpi-v">${usedMb} MB</div></div>
          <div class="kpi"><div class="kpi-l">PP-OCRv4 Server</div><div class="kpi-v">${info && info.ocr_server_ready ? '✅ Ready' : '—'}</div></div>
          <div class="kpi"><div class="kpi-l">${isHi ? 'सक्रिय Vision AI' : 'Active Vision AI'}</div><div class="kpi-v" style="font-size:12.5px">${info && info.vlm_ready ? `✅ ${esc(activeLbl)}` : '—'}</div></div>
        </div>
        <div style="font-size:11.5px;margin-bottom:8px;color:var(--text-dim)">
          💡 ${isHi
            ? 'यह पैक 100% वैकल्पिक व ऑफ़लाइन है (ऐप अपडेट पर भी सुरक्षित रहता है)। नीचे अपने पीसी की RAM व शुद्धता आवश्यकता के अनुसार मॉडल चुनें — सभी फ़ाइलें <b>SHA-256 सत्यापित</b> हैं:'
            : '100% optional & offline (persists across app updates). Pick the best model for your PC RAM and accuracy needs — every download is <b>SHA-256 verified</b>:'}
        </div>
        <div id="vpModalProgWrap" class="hidden" style="margin-bottom:10px;padding:8px 10px;border-radius:7px;border:1px solid #8b5cf6;background:rgba(124,58,237,0.08)">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px">
            <span id="vpModalProgTxt">${isHi ? 'डाउनलोड शुरू हो रहा है…' : 'Starting download…'}</span>
            <button type="button" id="vpModalCancelBtn" class="btn-tiny" style="color:#dc2626;border-color:#fca5a5">${isHi ? 'रद्द करें' : 'Cancel'}</button>
          </div>
          <div style="height:7px;background:var(--border);border-radius:99px;overflow:hidden;margin-top:5px">
            <div id="vpModalBar" style="height:100%;width:2%;background:linear-gradient(90deg,#7c3aed,#2563eb);transition:width 0.2s"></div>
          </div>
        </div>
        <div id="vpModalCards">${cardsHtml}</div>
        ${dangerZoneHtml}
      `;

      const progWrap = bodyEl.querySelector('#vpModalProgWrap');
      const progTxt = bodyEl.querySelector('#vpModalProgTxt');
      const barEl = bodyEl.querySelector('#vpModalBar');
      const cancelBtn = bodyEl.querySelector('#vpModalCancelBtn');
      const setBusyButtons = (busy) => {
        bodyEl.querySelectorAll('.vp-dl-btn, .vp-act-btn, .vp-del-btn').forEach((b) => { b.disabled = busy; });
      };

      bodyEl.querySelectorAll('.vp-dl-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const mId = btn.getAttribute('data-vp-dl') || 'qwen3-4b';
          const mLbl = btn.getAttribute('data-vp-lbl') || mId;
          setBusyButtons(true);
          if (progWrap) progWrap.classList.remove('hidden');
          if (cancelBtn) cancelBtn.classList.remove('hidden');
          if (barEl) barEl.style.background = 'linear-gradient(90deg,#7c3aed,#2563eb)';
          if (progTxt) progTxt.textContent = isHi ? `⬇️ ${mLbl} डाउनलोड शुरू हो रहा है…` : `⬇️ Starting ${mLbl} download…`;
          const fmtMb = (b) => `${(Number(b || 0) / 1048576).toFixed(0)} MB`;
          const res = await U4.downloadVisionPack((p) => {
            if (barEl) barEl.style.width = `${Math.max(2, Math.min(100, Number(p.percent) || 0))}%`;
            if (progTxt) {
              const stLbl = p.stage === 'extracting'
                ? (isHi ? 'इंस्टॉल हो रहा है' : 'Extracting')
                : p.stage === 'skipped_existing'
                  ? (isHi ? 'पहले से मौजूद' : 'Verified')
                  : (isHi ? 'डाउनलोड' : 'Downloading');
              progTxt.textContent = `[${p.file_index}/${p.total_files}] ${stLbl}: ${p.file_name} • ${fmtMb(p.overall_downloaded)} / ${fmtMb(p.overall_total)} (${Number(p.percent || 0).toFixed(1)}%)`;
            }
          }, mId);
          if (res && res.ok && res.installed) {
            notifyChanged();
            root.WL.UI.toast(
              isHi ? `✅ ${mLbl} इंस्टॉल व सक्रिय हो गया — अब यह 100% ऑफ़लाइन चलेगा!` : `✅ ${mLbl} installed & activated — ready 100% offline!`,
              6000
            );
            refresh();
          } else {
            setBusyButtons(false);
            if (cancelBtn) cancelBtn.classList.add('hidden');
            if (barEl) barEl.style.background = '#dc2626';
            if (res && res.error) {
              if (progTxt) progTxt.textContent = `⚠️ ${res.error}`;
            } else {
              refresh();
            }
          }
        });
      });

      bodyEl.querySelectorAll('.vp-act-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const mId = btn.getAttribute('data-vp-act');
          if (!mId || typeof U4.setActiveVisionModel !== 'function') return;
          setBusyButtons(true);
          const res = await U4.setActiveVisionModel(mId);
          if (res && res.ok) {
            notifyChanged();
            root.WL.UI.toast(
              isHi ? `✅ सक्रिय Vision AI मॉडल बदला गया: ${res.active_model_label || mId}` : `✅ Active Vision AI model switched to: ${res.active_model_label || mId}`,
              4500
            );
          } else {
            root.WL.UI.toast((res && res.error) || (isHi ? 'मॉडल बदलने में त्रुटि' : 'Failed switching model'), 5000);
          }
          refresh();
        });
      });

      bodyEl.querySelectorAll('.vp-del-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const mId = btn.getAttribute('data-vp-del');
          const mLbl = btn.getAttribute('data-vp-lbl') || mId;
          const mSz = btn.getAttribute('data-vp-sz') || '';
          if (!mId || typeof U4.removeVisionModel !== 'function') return;
          const ok = confirm(isHi
            ? `क्या आप केवल ${mLbl} (${mSz}) की फ़ाइलें हटाना चाहते हैं?\n\nअन्य इंस्टॉल मॉडल, PP-OCRv4 और llama.cpp सुरक्षित रहेंगे।`
            : `Remove only ${mLbl} (${mSz}) model files?\n\nOther installed models, PP-OCRv4, and llama.cpp will stay intact.`);
          if (!ok) return;
          setBusyButtons(true);
          const res = await U4.removeVisionModel(mId);
          if (res && res.ok) {
            notifyChanged();
            root.WL.UI.toast(isHi ? `🗑️ ${mLbl} हटाया गया।` : `🗑️ Removed ${mLbl}.`, 4500);
          } else {
            root.WL.UI.toast((res && res.error) || (isHi ? 'मॉडल हटाने में त्रुटि' : 'Failed removing model'), 5000);
          }
          refresh();
        });
      });

      if (cancelBtn) {
        cancelBtn.addEventListener('click', () => {
          U4.cancelVisionPackDownload();
          if (progTxt) progTxt.textContent = isHi ? 'रद्द किया जा रहा है…' : 'Cancelling…';
        });
      }

      const delChk = bodyEl.querySelector('#vpModalDelConfirmChk');
      const remBtn = bodyEl.querySelector('#vpModalRemoveBtn');
      if (delChk && remBtn) {
        delChk.addEventListener('change', () => {
          const ok = Boolean(delChk.checked);
          remBtn.disabled = !ok;
          remBtn.style.opacity = ok ? '1' : '0.5';
          remBtn.style.cursor = ok ? 'pointer' : 'not-allowed';
        });
        remBtn.addEventListener('click', async () => {
          if (!delChk.checked) return;
          const finalOk = confirm(isHi
            ? `अंतिम पुष्टि: क्या आप वाकई ${usedMb} MB (${usedLabel}) की सभी Heavy Vision AI Pack फ़ाइलें स्थायी रूप से हटाना चाहते हैं?\n\nदोबारा उपयोग करने के लिए मॉडल फिर से डाउनलोड करना पड़ेगा।`
            : `Final Confirmation: Permanently delete all ${usedMb} MB (${usedLabel}) of Heavy Vision AI Pack files?\n\nYou will need to re-download models to use Vision AI again.`);
          if (!finalOk) return;
          remBtn.disabled = true;
          const res = await U4.removeVisionPack();
          if (res && res.ok) {
            notifyChanged();
            root.WL.UI.toast(isHi ? `🗑️ Heavy Vision AI Pack (${usedMb} MB) स्थायी रूप से हटाया गया।` : `🗑️ Heavy Vision AI Pack (${usedMb} MB) permanently removed.`, 5000);
            refresh();
          } else {
            remBtn.disabled = false;
            root.WL.UI.toast((res && res.error) || (isHi ? 'हटाने में त्रुटि हुई।' : 'Failed removing Vision AI Pack.'), 5000);
          }
        });
      }
    };

    refresh();
  }

  return {
    openDxfStudio,
    openGeorefModal,
    openOfflineMapModal,
    openLSectionModal,
    openHandSolutionModal,
    openKmlExportModal,
    placeWarning,
    downloadInp,
    downloadMapPdf,
    openHelpModal,
    openCpheeoModal,
    openAutoJoinConfirmModal,
    openTourModal,
    openMaterialLibraryModal,
    syncUpdateBadge,
    openVisionPackModal,
    openUpdateModal
  };
});
