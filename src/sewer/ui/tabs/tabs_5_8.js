/**
 * WaterLite v3.0 — Left Workbench Sidebar Tabs 5 to 8
 * Tab 5: Design (Water & Sewer) | Tab 6: Simulation (SSA/24-72h EPS) | Tab 7: Intze Tank (4 Live Sheets) | Tab 8: Outputs & SOR Manager
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Tabs58 = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const S = () => root.WL.State.store;
  const esc = (s) => root.WL.Spatial.escHtml(s);
  if (root.WL && root.WL.State && root.WL.State.bus) {
  }

  // =========================================================================
  // TAB 5: NETWORK DESIGN (Water Multi-Constraint Optimizer | Sewer Auto-Designer)
  // =========================================================================
  /** The forecast and the demands that the population asks for on the junctions now. */
  function getForecastAndAlloc() {
    const st = S(), pop = st.population, P = root.WL.Population;
    if (!P || !pop) return { pf: null, stageMld: 0, alloc: null, loadKey: '' };
    const pf = P.forecastForState(st);
    const stageMld = pop.stageUse === 'base' ? pf.baseMld : pop.stageUse === 'inter' ? pf.interMld : pf.ultMld;
    // No population entered: keep the demands already in the network (e.g. from an EPANET file) instead of zeroing them
    const loads = P.loadsFor(st.network, pop, pf, stageMld), alloc = pf.noPopulationData ? null : loads.make(), loadKey = loads.key;
    return { pf, stageMld, alloc, loadKey };
  }

  function renderTabDesign(host, ctxApi) {
    const st = S();
    const isHi = st.lang === 'hi';
    const P = root.WL.Population;
    const pop = st.population;

    // A design made before the last change of the network is still shown, but never as passed
    const stale = root.WL.State.designIsStale();
    const verdict = (pass, yes, no, noCls) => (stale ? '<span class="badge">?</span>' : `<span class="badge ${pass ? 'ok' : noCls}">${pass ? yes : no}</span>`);
    const staleHtml = stale ? `<div id="t5Stale" class="callout warn">⚠ ${isHi
      ? 'यह नतीजा पुराना है: डिज़ाइन के बाद नेटवर्क या ऊपर की सीमा बदली है। नीचे के अंक बदलाव से पहले के हैं; डिज़ाइन दोबारा चलाएँ।'
      : 'These results are out of date: the network or a limit was changed after the design. The figures below are from before the change; run the design again.'}</div>` : '';
    const scaleHtml = st.network && st.network.settings && st.network.settings.scaleUnknown ? `<div class="callout warn">📏 ${isHi
      ? 'इस नक्शे का स्केल पता नहीं है, इसलिए लंबाई, दबाव और व्यास सही नहीं हैं। पहले Tab ② में स्केल दें, फिर डिज़ाइन चलाएँ।'
      : 'The scale of this drawing is not known, so lengths, pressures and sizes are not true. Set the scale in Tab ② first, then run the design.'}</div>` : '';
    const STAGE_NAME = { base: isHi ? 'आधार वर्ष' : 'Base year', inter: isHi ? '+15 साल' : '+15 yr', ult: isHi ? '+30 साल' : '+30 yr' };
    const stageHi = (t) => (isHi ? String(t).replace(/^Base Year.*/i, STAGE_NAME.base).replace(/^\+(\d+) Years.*/i, '+$1 साल') : t);
    const stageLabel = (g) => `${esc(stageHi(g.label))}${g.designed ? ` <span class="badge info" title="${isHi ? 'डिज़ाइन इसी चरण के लोड पर हुआ है' : 'The design was made for the loads of this stage'}">${isHi ? 'डिज़ाइन' : 'design'}</span>` : ''}`;

    const noDemandAtAll = (cur) => Boolean(cur.pf && cur.pf.noPopulationData) &&
      !((st.network && st.network.nodes) || []).some((n) => n.type === 'junction' && Number(n.demand) > 0);
    const toastNoPop = () => root.WL.UI.toast(isHi ? '⚠ आबादी दर्ज नहीं है — पहले Tab ③ (आबादी) में वार्ड, जनगणना या सीधी अंतिम आबादी डालें।' : '⚠ No population entered — add wards, census or a Direct Ultimate Pop in Tab ③ first.', 5000);

    const loadInfo = getForecastAndAlloc();
    const stageDemandLabel = pop.stageUse === 'base'
      ? ('Base Sewage')
      : pop.stageUse === 'inter'
        ? ('Intermediate Sewage')
        : ('Ultimate Sewage');
    const jCount = loadInfo.alloc ? loadInfo.alloc.junctionCount : 0;
    const loadAllocHtml = `
      <div class="card">
        <div class="card-head">
          <span>📍 ${isHi ? 'नोडल लोड वितरण (Nodal Load Allocation)' : 'Nodal Load Allocation'}</span>
        </div>
        <div style="font-size:11.5px;font-weight:600;color:var(--accent-hi,var(--accent));background:rgba(56,189,248,0.10);border:1px solid rgba(56,189,248,0.24);border-radius:6px;padding:4px 8px;margin-bottom:6px">
          ${loadInfo.stageMld.toFixed(2)} MLD ${stageDemandLabel} • ${jCount.toLocaleString()} Junctions${loadInfo.alloc && loadInfo.alloc.usedWardPolygons ? ' • Ward' : ''}
        </div>
        <div class="field-row" style="align-items:flex-end;gap:6px">
          <label class="field" style="flex:1;margin:0">
            <span>${isHi ? 'मांग किस हिसाब से बँटे' : 'Load Allocation'}</span>
            <select id="t5Alloc">
              <option value="pipeLength" ${pop.allocMethod === 'pipeLength' ? 'selected' : ''}>${isHi ? 'पाइप की लंबाई' : 'Pipe length'}</option>
              <option value="thiessen" ${pop.allocMethod === 'thiessen' ? 'selected' : ''}>${isHi ? 'आसपास का क्षेत्र (Thiessen)' : 'Thiessen area'}</option>
              <option value="equal" ${pop.allocMethod === 'equal' ? 'selected' : ''}>${isHi ? 'सब पर बराबर' : 'Equal'}</option>
            </select>
          </label>
          <label class="field" style="width:92px;margin:0">
            <span>${isHi ? 'वर्ष' : 'Stage'}</span>
            <select id="t5Stage">
              <option value="ult" ${pop.stageUse === 'ult' ? 'selected' : ''}>${isHi ? '+30 साल' : '+30 yr'}</option>
              <option value="inter" ${pop.stageUse === 'inter' ? 'selected' : ''}>${isHi ? '+15 साल' : '+15 yr'}</option>
              <option value="base" ${pop.stageUse === 'base' ? 'selected' : ''}>${isHi ? 'आज' : 'Base'}</option>
            </select>
          </label>
        </div>
        <button id="t5ApplyBtn" class="btn-sm" style="width:100%;margin-top:6px;font-weight:600">✓ ${isHi ? 'लोड लागू करें' : 'Apply Loads'}</button>
      </div>`;

    const wireLoadAlloc = () => {
      const aEl = host.querySelector('#t5Alloc');
      if (aEl) aEl.addEventListener('change', (e) => { pop.allocMethod = e.target.value; pop._lastAppliedKey = ''; renderTabDesign(host, ctxApi); });
      const sEl = host.querySelector('#t5Stage');
      if (sEl) sEl.addEventListener('change', (e) => { pop.stageUse = e.target.value; pop._lastAppliedKey = ''; renderTabDesign(host, ctxApi); });
      const applyBtn = host.querySelector('#t5ApplyBtn');
      if (applyBtn) applyBtn.addEventListener('click', () => {
        const cur = getForecastAndAlloc();
        if (cur.pf && cur.pf.noPopulationData) { toastNoPop(); return; }
        root.WL.State.snapshotNetwork();
        const cnt = cur.alloc ? P.applyNodalDemands(st.network, cur.alloc) : 0;
        st.network.settings = Object.assign(st.network.settings || {}, { sewerPeak: root.WL.SewerSolver.sewerPeakBasis(st.sewerCriteria, cur.pf) });
        pop._lastAppliedKey = cur.loadKey;
        pop.loadStage = pop.stageUse;
        root.WL.State.markLoads();
        st.stepDone.population = true;
        ctxApi.renderCanvasAndDrawer();
        ctxApi.renderStepTabs();
        renderTabDesign(host, ctxApi);
        root.WL.UI.toast(isHi ? `${cnt.toLocaleString()} जंक्शनों पर ${cur.stageMld.toFixed(2)} MLD लोड लागू हुआ (${pop.allocMethod})!` : `Applied ${cur.stageMld.toFixed(2)} MLD across ${cnt.toLocaleString()} junctions (${pop.allocMethod})!`);
      });
    };

    const sd = st.design && st.design.earthworkBands ? st.design : null;
    const zoneOption = root.WL.SewerZoning.selectedOption(st.zoning, st.sewerSelectedOpt);
    const optId = zoneOption ? zoneOption.id : 'CURRENT';
    // Slow sewers outside the flushed runs are no fault of the design: they need flushing while the flow is that small
    const stageVerdict = (g) => (stale || g.pass || g.fillOk === undefined || !g.fillOk ? verdict(g.pass, isHi ? 'पास' : 'PASS', isHi ? 'देखें' : 'CHECK', 'warn')
      : `<span class="badge info">${isHi ? `${g.slowCount} और सीवर flush करें` : `flush ${g.slowCount} more`}</span>`);
    const stageRows = sd ? sd.stages.map((g) => `<tr><td>${stageLabel(g)}</td><td>${g.year}</td><td>${g.peakLps} L/s</td><td>${g.minVelMs} m/s</td><td>${g.maxFillRatio}</td><td>${stageVerdict(g)}</td></tr>`).join('') : '';
    const ends = sd ? (sd.outfalls || []).filter((o) => o.avgLps > 0).map((o) => ({ ...o, kind: isHi ? 'निकास' : 'Outfall' }))
      .concat((sd.pumpingStations || []).map((o) => ({ ...o, kind: isHi ? 'पंपिंग स्टेशन' : 'Pumping station' }))) : [];
    // What the checks of every sewer found, in words
    const lim = (sd && sd.limits) || {};
    const ISSUE = {
      max_depth_project: [`${lim.maxDepthM} m की तय सीमा से गहरे: पंपिंग स्टेशन वाला ज़ोनिंग विकल्प चुनें`, `deeper than the limit of ${lim.maxDepthM} m: choose a zoning option with a pumping station`],
      max_fill: ['पाइप में पानी 0.8 से ज़्यादा भरता है', 'filled more than 0.8 of the pipe'], max_vel: ['वेग सीमा से ज़्यादा', 'too fast'], min_cover: ['ऊपर मिट्टी कम', 'too little cover'],
      min_slope: ['ढलान न्यूनतम से कम', 'flatter than the least slope'], min_dia: ['व्यास न्यूनतम से कम', 'smaller than the least size'], deep_over_6m: ['6 m से गहरे: DPR में कारण लिखें', 'deeper than 6 m: give the reason in the DPR'],
      mh_spacing: [`${lim.maxMhSpacingM} m से लंबे: बीच में ${sd ? sd.betweenManholes : 0} मैनहोल और चाहिए (DPR में जुड़े हैं)`, `longer than ${lim.maxMhSpacingM} m: ${sd ? sd.betweenManholes : 0} more manholes between (counted in the DPR)`],
      flushing_needed: ['अंतिम वर्ष में भी धीमे: flushing चाहिए', 'slow even in the final year: flushing needed'], init_vel_low: ['शुरू के वर्षों में धीमे', 'slow in the first years']
    };
    const issueRows = ((sd && sd.issueSummary) || []).map((x) => `<tr><td><span class="badge ${x.hard ? 'err' : 'warn'}">${x.count}</span></td><td>${esc((ISSUE[x.code] || [x.code, x.code])[isHi ? 0 : 1])}</td><td style="color:var(--text-dim)">${esc(x.labels.join(', '))}${x.count > x.labels.length ? ' …' : ''}</td></tr>`).join('');
    const endRows = ends.map((o) => `<tr><td>${o.kind}${o.zoneId ? ` (${esc(o.zoneId)})` : ''}</td><td><b>${esc(o.label)}</b></td><td>${o.peakLps} L/s</td><td>${o.depthM} m</td></tr>`).join('');
    const ewRows = sd ? Object.entries(sd.earthworkBands).filter(([, v]) => v > 0).map(([k, v]) => `<tr><td>${k}</td><td><b>${v} m³</b></td></tr>`).join('') : '';

    host.innerHTML = `
      ${loadAllocHtml}
      <div class="card">
        <div class="card-head"><span>⚙️ ${isHi ? 'ग्रैविटी सीवर ऑटो-डिज़ाइन (CPHEEO 2013)' : 'Gravity Sewer Auto-Design (CPHEEO 2013)'}</span><span class="badge info">${esc(optId)}</span></div>
        <div class="field-row">
          <button id="t5RunSewerDes" class="btn-primary">▶ ${isHi ? `डिज़ाइन चलाएँ (${esc(optId)})` : `Design: ${esc(optId)}`}</button>
          <button id="t5OpenFlex" class="btn-sm">☷ ${isHi ? 'मैनहोल/पाइप तालिका' : 'Conduit/MH Tables'}</button>
        </div>
        <div class="tool-grid">
          <button id="t5SwPlanDxf" class="btn-sm">⬇ Plan DXF</button>
          <button id="t5SwLsec" class="btn-sm">📈 L-Section DXF</button>
          <button id="t5SwDpr" class="btn-sm">📑 Sewer DPR (.xlsx)</button>
        </div>
      </div>
      ${sd ? `
        ${scaleHtml}${staleHtml}
        <div class="kpi-grid">
          <div class="kpi hi"><div class="kpi-l">Outfall</div><div class="kpi-v">${esc(sd.outfallLabel)}</div></div>
          <div class="kpi ${sd.maxDepthM > 6 ? 'warn' : 'ok'}"><div class="kpi-l">Max Depth</div><div class="kpi-v">${sd.maxDepthM} m</div></div>
          <div class="kpi"><div class="kpi-l">Flushing MHs</div><div class="kpi-v">${sd.flushingDetails.length}</div></div>
        </div>
        <div class="callout">${isHi
          ? `पीक प्रवाह = औसत × peak factor, हर सीवर की अपनी आबादी से (CPHEEO Table 3.2: 3.0 / 2.5 / 2.25 / 2.0); निकास पर ×${sd.peakFactorTable32}।`
          : `Peak flow = average × peak factor from the people each sewer collects (CPHEEO Table 3.2: 3.0 / 2.5 / 2.25 / 2.0); ×${sd.peakFactorTable32} at the outfall.`}${sd.loopCuts.length ? `<br/>✂ ${isHi
          ? `${sd.loopCuts.length} loop काटे गए; वहाँ नया शीर्ष मैनहोल बना: ${esc(sd.loopCuts.slice(0, 6).map((c) => c.headLabel).join(', '))}${sd.loopCuts.length > 6 ? ' …' : ''}`
          : `${sd.loopCuts.length} loop(s) cut, each at a new head manhole: ${esc(sd.loopCuts.slice(0, 6).map((c) => c.headLabel).join(', '))}${sd.loopCuts.length > 6 ? ' …' : ''}`}` : ''}</div>
        ${sd.assumedGl ? `<div class="callout warn">⚠ ${isHi
          ? `${sd.assumedGl} मैनहोल पर एक ही माना हुआ GL लगा है, क्योंकि नक्शे में GL नहीं मिला। गहराई और खुदाई तब तक पक्की नहीं, जब तक सर्वे के GL न भरें।`
          : `${sd.assumedGl} manhole(s) carry one assumed ground level, since the drawing gave none. Depths and excavation are not final until the surveyed levels are entered.`}</div>` : ''}
        ${(sd.undersizedLinks || []).length ? `<div class="callout warn">⚠ ${isHi
          ? `${sd.undersizedLinks.length} सीवर में बहाव सबसे बड़े पाइप (Ø${sd.undersizedLinks[0].diaMm} mm) की क्षमता से ज़्यादा है: ${esc(sd.undersizedLinks.slice(0, 8).map((x) => x.label).join(', '))}${sd.undersizedLinks.length > 8 ? ' …' : ''}`
          : `The flow in ${sd.undersizedLinks.length} sewer(s) is more than the largest size (Ø${sd.undersizedLinks[0].diaMm} mm) carries: ${esc(sd.undersizedLinks.slice(0, 8).map((x) => x.label).join(', '))}${sd.undersizedLinks.length > 8 ? ' …' : ''}`}</div>` : ''}
        ${sd.undrained.length ? `<div class="callout warn">⚠ ${isHi
          ? `${sd.undrained.length} मैनहोल से निकास तक कोई रास्ता नहीं, इसलिए उनका डिज़ाइन नहीं हुआ: ${esc(sd.undrained.slice(0, 8).join(', '))}${sd.undrained.length > 8 ? ' …' : ''}`
          : `${sd.undrained.length} manhole(s) have no way to the outfall and were not designed: ${esc(sd.undrained.slice(0, 8).join(', '))}${sd.undrained.length > 8 ? ' …' : ''}`}</div>` : ''}
        ${issueRows ? `<div class="card">
          <div class="card-head"><span>🔎 ${isHi ? 'सीवर जिन पर ध्यान देना है' : 'Sewers That Need Attention'}</span><span class="badge ${sd.checkSummary.failLinks ? 'err' : 'ok'}">${sd.checkSummary.failLinks ? (isHi ? `${sd.checkSummary.failLinks} फ़ेल` : `${sd.checkSummary.failLinks} fail`) : (isHi ? 'कोई फ़ेल नहीं' : 'none fails')}</span></div>
          <div class="tbl-wrap" style="max-height:190px"><table class="wl-tbl"><tbody>${issueRows}</tbody></table></div>
        </div>` : ''}
        ${ends.length > 1 ? `<div class="card">
          <div class="card-head"><span>🚰 ${isHi ? 'सीवेज कहाँ पहुँचता है' : 'Where the Sewage Arrives'}</span></div>
          <div class="tbl-wrap"><table class="wl-tbl"><thead><tr><th></th><th></th><th>Peak Q</th><th>Depth</th></tr></thead><tbody>${endRows}</tbody></table></div>
          ${(sd.pumpingStations || []).length ? `<div style="font-size:10.5px;color:var(--text-dim);margin-top:3px">${isHi
            ? 'माना है कि पंपिंग स्टेशन की rising main सीधे मुख्य निकास तक जाती है; उसका प्रवाह दूसरे सीवर में नहीं जोड़ा गया।'
            : 'Each rising main is taken to go straight to the main outfall; its flow is not added to other sewers.'}</div>` : ''}
        </div>` : ''}
        <div class="card">
          <div class="card-head"><span>📊 ${isHi ? 'चरण-वार हाइड्रॉलिक जाँच (Base / +15 / +30)' : 'Stage-Wise Verification (Base / +15 / +30)'}</span></div>
          <div class="tbl-wrap"><table class="wl-tbl"><thead><tr>${(isHi ? ['चरण', 'वर्ष', 'पीक बहाव', 'कम से कम वेग*', 'भराव d/D', 'जाँच'] : ['Stage', 'Year', 'Peak flow', 'Least velocity*', 'Max d/D', 'Check']).map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${stageRows}</tbody></table></div>
          <div style="font-size:11px;color:var(--text-dim);margin-top:4px">${isHi ? '* उन सीवरों का, जिनकी flushing डिज़ाइन में नहीं है। धीमे सीवर flushing मैनहोल से साफ़ होते हैं।' : '* Of the sewers the design does not flush. Slow sewers are cleaned from the flushing manholes.'}</div>
        </div>
        <div class="card">
          <div class="card-head"><span>⛏️ ${isHi ? 'गहराई अनुसार खुदाई मात्रा (Trench Earthwork)' : 'Trench Earthwork by Depth Band'}</span></div>
          <div class="tbl-wrap"><table class="wl-tbl"><thead><tr>${isHi ? '<th>ज़मीन से नीचे</th><th>मात्रा</th>' : '<th>Below ground</th><th>Volume</th>'}</tr></thead><tbody>${ewRows}</tbody></table></div>
        </div>` : ''}`;

    wireLoadAlloc();
    host.querySelector('#t5RunSewerDes').addEventListener('click', async () => {
      const cur0 = getForecastAndAlloc();
      const loads = cur0.alloc ? await root.WL.UI.askLoads(isHi, cur0.stageMld) : 'keep';
      if (!loads) return;
      root.WL.UI.withBusy(isHi ? 'ग्रैविटी सीवर ऑटो-डिज़ाइन चल रहा है…' : 'Running Gravity Sewer Auto-Design…', async () => {
        const cur = getForecastAndAlloc();
        if (noDemandAtAll(cur)) { toastNoPop(); return; }
        root.WL.State.snapshotNetwork();
        if (loads === 'apply' && cur.alloc && pop._lastAppliedKey !== cur.loadKey) {
          P.applyNodalDemands(st.network, cur.alloc);
          pop._lastAppliedKey = cur.loadKey;
          pop.loadStage = pop.stageUse;
          root.WL.State.markLoads();
          st.stepDone.population = true;
        }
        const res = await ctxApi.runEngine('design_sewer', st.sewerCriteria, cur.pf || st.population.lastForecast, { zoneOption, loadStage: P.loadedStage(pop) });
        if (!res.ok) { root.WL.UI.toast((isHi && res.errorHi) || res.error || 'Sewer design failed', 8000); return; }
        root.WL.State.setDesign(res);
        st.results = res.results;
        root.WL.State.bumpNetworkVersion(); // the design may have cut loops at new manholes
        if (root.WL.Canvas && root.WL.Canvas.markSpatialDirty) root.WL.Canvas.markSpatialDirty();
        st.stepDone.design = true;
        ctxApi.setViewMode('design');
        ctxApi.renderCanvasAndDrawer();
        ctxApi.renderStepTabs();
        renderTabDesign(host, ctxApi);
        const over = res.undersizedLinks || [];
        if (over.length) {
          root.WL.UI.toast(isHi
            ? `⚠ ${over.length} सीवर में प्रवाह सबसे बड़े पाइप (Ø${over[0].diaMm} mm) की क्षमता से ज़्यादा है: ${over.slice(0, 5).map((x) => x.label).join(', ')}`
            : `⚠ Flow exceeds the largest sewer (Ø${over[0].diaMm} mm) in ${over.length} conduit(s): ${over.slice(0, 5).map((x) => x.label).join(', ')}`, 7000);
        } else if (res.checkSummary.failLinks) {
          root.WL.UI.toast(isHi
            ? `⚠ ${res.checkSummary.failLinks} सीवर जाँच में फ़ेल हैं (सबसे ज़्यादा गहराई ${res.maxDepthM} m) — नीचे "सीवर जिन पर ध्यान देना है" देखें।`
            : `⚠ ${res.checkSummary.failLinks} sewer(s) fail the checks (greatest depth ${res.maxDepthM} m) — see "Sewers That Need Attention" below.`, 7000);
        } else root.WL.UI.toast(`Sewer Design OK: Max Depth ${res.maxDepthM}m`);
      });
    });
    host.querySelector('#t5OpenFlex').addEventListener('click', () => ctxApi.openDrawer('links'));
    host.querySelector('#t5SwPlanDxf').addEventListener('click', () => {
      root.WL.UI.downloadText(root.WL.DxfWriter.exportPlanDXF(st.network, st.results, { zoning: st.zoning, sewerSelectedOpt: st.sewerSelectedOpt }), `${root.WL.UI.safeSlug(st.projectName)}-sewer-plan.dxf`, 'application/dxf');
    });
    host.querySelector('#t5SwLsec').addEventListener('click', () => root.WL.Modals.openLSectionModal());
    host.querySelector('#t5SwDpr').addEventListener('click', () => ctxApi.downloadDpr());
    return;
  }

  // =========================================================================
  // TAB 8: UNIFIED OUTPUTS HUB & EDITABLE UPJN SOR RATE MANAGER
  // =========================================================================
  function renderTabOutputs(host, ctxApi) {
    const st = S();
    const isHi = st.lang === 'hi';
    const sor = st.sor;

    const previewDpr = ctxApi.sewerCost(st);

    const tr = (hi, en) => (isHi ? hi : en), desktop = Boolean(root.WL.Universal && root.WL.Universal.isTauri());
    const made = st.outputsLog;
    const Rates = root.WL.SewerRates, dwc = st.sewerCriteria.catalog === 'UPJN_DWC_SN8', supply = dwc ? Rates.SUPPLY.DWC : Rates.SUPPLY.RCC;
    const field = (key, label, max) => `<label class="field"><span>${label}</span><input data-rate="${key}" type="number" min="0" ${max ? `max="${max}"` : ''} step="any" value="${Number(sor[key])}"/></label>`;
    const dias = Array.from(new Set([150, 200, 250, 300, 350, 400, 450, 500, 600, 700, 750, 800, 900, 1000, 1200].concat(previewDpr.usedDias, Object.keys(sor.sewerRates).map(Number)))).sort((a, b) => a - b);
    const listed = (table, d) => { const k = Object.keys(table).map(Number).sort((a, b) => a - b).find((x) => x >= d); return k ? table[k] : null; };
    const pipeRateRows = dias.map((d) => {
      const s = listed(supply, d), l = listed(Rates.LAYING, d);
      return `<tr><td>${previewDpr.usedDias.includes(d) ? `<b>${d}</b>` : d}</td><td>${s && l ? `${Math.round(s + l[0])} – ${Math.round(s + l[l.length - 1])}` : tr('अनुमानित', 'estimated')}</td><td><input data-pipe-rate="${d}" type="number" min="0" step="any" style="width:90px" value="${sor.sewerRates[d] || ''}"/></td></tr>`;
    }).join('');
    const openRates = Array.from(host.querySelectorAll('details[data-rates][open]')).map((x) => x.dataset.rates);

    host.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi hi"><div class="kpi-l">${tr('कुल DPR लागत (Form-J)', 'Total DPR Cost (Form-J)')}</div><div class="kpi-v">₹${previewDpr.costs.grandTotalCrores} Cr</div><div class="kpi-s">${`₹${previewDpr.costs.grandTotalLakhs} Lakhs`}</div></div>
        <div class="kpi"><div class="kpi-l">${isHi ? 'नेटवर्क लंबाई' : 'Network'}</div><div class="kpi-v">${previewDpr.totalPipeKm || previewDpr.totalLenKm} km</div></div>
      </div>

      ${(previewDpr.notes || []).length ? `<div class="callout warn">${previewDpr.notes.map((n) => `⚠ ${esc(isHi ? n.hi : n.en)}`).join('<br/>')}</div>` : ''}
      ${(previewDpr.scope || []).length ? `<div class="callout">${previewDpr.scope.map((n) => `ℹ ${esc(isHi ? n.hi : n.en)}`).join('<br/>')}</div>` : ''}

      <div class="card">
        <div class="card-head"><span>📦 ${isHi ? 'सभी DPR, CAD व GIS आउटपुट (1 क्लिक)' : 'Unified Outputs Hub (1-Click Export)'}</span></div>
        <div class="tool-grid">
          
          <button id="t8DprXlsx" class="btn-primary">📑 ${tr('सीवर DPR (Excel)', 'Sewer DPR (Excel)')}</button>
          <button id="t8PlanDxf" class="btn">📐 ${tr('नक्शा (DXF)', 'Design plan (DXF)')}</button>
          <button id="t8GeoPdfBtn" class="btn">🗺️ ${tr('नक्शा (PDF)', 'Design plan (PDF)')}</button>
          <button id="t8LsecBtn" class="btn">📈 ${tr('L-Section देखें / DXF', 'L-Section: view / DXF')}</button>
          <button id="t8KmlBtn" class="btn">🌍 ${tr('Google Earth (KML / KMZ)…', 'Google Earth (KML / KMZ)…')}</button>
          
        </div>
        
      </div>

      <div class="card">
        <div class="card-head">
          <span>💰 ${tr('इस प्रोजेक्ट की दरें', 'Rates of this project')}</span>
          <span class="badge ${st.customSorLoaded ? 'warn' : 'ok'}">${st.customSorLoaded ? tr('बदली हुई', 'Changed') : 'UPJN 2025-26'}</span>
        </div>
        <div class="grid-3">
          
          ${field('spsUnitRate', tr('पंपिंग स्टेशन ₹/नग', 'Pumping station ₹/No'))}
          ${field('swHsc', tr('घरेलू कनेक्शन ₹/नग', 'House connection ₹/No'))}
          ${field('swTimber', tr('टिम्बरिंग ₹/m²', 'Timbering ₹/m²'))}
          ${field('swRoadM2', tr('सड़क काटना व बनाना ₹/m²', 'Road cut and repair ₹/m²'))}
          ${field('swRoadPct', tr('सड़क के नीचे सीवर %', 'Sewers under a road %'), 100)}
          ${field('swRoadM', tr('या सड़क ₹/m (0 = चौड़ाई से)', 'or road ₹/m (0 = by width)'))}
          ${field('swPower', tr('बिजली ₹/यूनिट', 'Power ₹/kWh'))}
          ${field('contingencyPct', tr('आकस्मिक खर्च %', 'Contingency %'), 100)}
          ${field('gstPct', 'GST %', 100)}
          
        </div>
        <div class="field-row">
          
          <button id="t8ResetSor" class="btn-sm">↻ ${tr('मूल दरें', 'Default rates')}</button>
        </div>
        <details class="wl-details" data-rates="pipe"><summary>${tr('पाइप की दरें', 'Pipe rates')}</summary>
          <div style="font-size:11px;color:var(--text-dim);margin:4px 0">${tr('सूची की दर = पाइप + बिछाना, गहराई के हिसाब से। अपनी दर भरें तो वह हर गहराई पर लगेगी; खाली या 0 = सूची की दर।', 'Schedule = supply + laying, by depth. Your own rate holds at every depth; empty or 0 = the schedule.')}</div>
          <div class="tbl-wrap"><table class="wl-tbl"><thead><tr><th>Ø mm</th><th>${tr('सूची ₹/m', 'Schedule ₹/m')}</th><th>${tr('अपनी दर ₹/m', 'Own rate ₹/m')}</th></tr></thead><tbody>${pipeRateRows}</tbody></table></div>
        </details>
        <details class="wl-details" data-rates="dig"><summary>${tr('खुदाई की दरें (हर 1.5 m की अलग)', 'Excavation rates (each 1.5 m on its own)')}</summary>
          <div class="grid-3">${Rates.SLICES.map((s, i) => field(`swEx${i + 1}`, `${s} ₹/m³`)).join('')}</div>
        </details>
        <details class="wl-details" data-rates="mh"><summary>${tr('मैनहोल की दरें (गहराई से)', 'Manhole rates (by depth)')}</summary>
          <div class="grid-3">${Rates.MANHOLES.map((m) => field(m.key, `Ø${m.diaMm}, ${m.unitDepthM} m ₹/${tr('नग', 'No')}`)).join('')}</div>
        </details>
        
      </div>

      ${made.length ? `<div class="card"><div class="card-head"><span>🗂️ ${tr('इस बार बनी files', 'Files made in this session')} (${made.length})</span></div><div class="tbl-wrap"><table class="wl-tbl"><tbody>${made.map((o) => `<tr><td><span class="badge info">${esc(o.kind)}</span></td><td>${esc(o.title)}${(o.notes || []).map((n) => `<div style="font-size:11px;color:var(--warn,#b45309)">⚠ ${esc(isHi ? n.hi : n.en)}</div>`).join('')}</td><td style="color:var(--text-dim);word-break:break-all">${esc(o.detail || o.timestamp)}</td><td>${o.path ? `<button class="btn-tiny" data-open="${esc(o.path)}">${tr('खोलें', 'Open')}</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>` : ''}`;

    host.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', async () => {
      const r = await root.WL.Universal.openWritten(b.getAttribute('data-open'));
      if (!r.ok) root.WL.UI.toast(tr('⚠ File नहीं खुली; वह हटाई या कहीं और रखी गई होगी।', '⚠ The file did not open; it may have been moved or deleted.'), 6000);
    }));
    host.querySelector('#t8DprXlsx').addEventListener('click', () => ctxApi.downloadDpr());
    host.querySelector('#t8PlanDxf').addEventListener('click', () => {
      root.WL.UI.downloadText(root.WL.DxfWriter.exportPlanDXF(st.network, st.results, { zoning: st.zoning, sewerSelectedOpt: st.sewerSelectedOpt }), `${root.WL.UI.safeSlug(st.projectName)}-design.dxf`, 'application/dxf');
      root.WL.State.registerOutput({ id: 'design_dxf', kind: 'DXF', title: 'Network Design DXF', detail: `${(st.network.links || []).length} links` });
      renderTabOutputs(host, ctxApi);
    });
    host.querySelector('#t8GeoPdfBtn').addEventListener('click', () => {
      const bytes = root.WL.PdfWriter.exportGeoPDF(st.network, st.results, { title: st.projectName, zoning: st.zoning, sewerSelectedOpt: st.sewerSelectedOpt });
      root.WL.UI.downloadBytes(bytes, `${root.WL.UI.safeSlug(st.projectName)}-georef.pdf`, 'application/pdf');
      root.WL.State.registerOutput({ id: 'georef_pdf', kind: 'GeoPDF', title: 'Georeferenced Vector GeoPDF', detail: `${(st.network.links || []).length} links` });
      renderTabOutputs(host, ctxApi);
    });
    host.querySelector('#t8LsecBtn').addEventListener('click', () => root.WL.Modals.openLSectionModal());
    host.querySelector('#t8KmlBtn').addEventListener('click', () => root.WL.Modals.openKmlExportModal());

    host.querySelectorAll('details[data-rates]').forEach((x) => { x.open = openRates.includes(x.dataset.rates); });
    const keepRates = () => { root.WL.State.saveCustomSor(sor); renderTabOutputs(host, ctxApi); };
    host.querySelectorAll('[data-rate]').forEach((el) => el.addEventListener('change', () => {
      const key = el.dataset.rate, v = root.WL.UI.readNumber(el, sor[key], el.max ? { min: 0, max: Number(el.max) } : { min: 0 });
      if (v === null) return;
      sor[key] = v;
      keepRates();
    }));
    host.querySelectorAll('[data-pipe-rate]').forEach((el) => el.addEventListener('change', () => {
      const d = el.dataset.pipeRate, v = el.value.trim() === '' ? 0 : root.WL.UI.readNumber(el, sor.sewerRates[d] || 0, { min: 0 });
      if (v === null) return;
      sor.sewerRates = Object.assign({}, sor.sewerRates);
      if (v > 0) sor.sewerRates[d] = v; else delete sor.sewerRates[d];
      keepRates();
    }));

    host.querySelector('#t8ResetSor').addEventListener('click', async () => {
      const go = await root.WL.UI.ask(isHi ? '⚠️ मूल दरें वापस लाएँ?' : '⚠️ Restore the default rates?',
        isHi ? 'इस प्रोजेक्ट में और आगे के नए प्रोजेक्टों के लिए बदली हुई सारी दरें हट जाएँगी। पहले से सेव किए बाकी प्रोजेक्ट अपनी दरों पर रहेंगे।' : 'All rates you changed go, in this project and for new ones. The other saved projects keep their own rates.',
        [{ label: isHi ? 'रुकें' : 'Cancel', value: false }, { label: isHi ? 'मूल दरें लाएँ' : 'Restore', cls: 'btn-danger', value: true }]);
      if (!go) return;
      root.WL.State.resetSorDefaults();
      renderTabOutputs(host, ctxApi);
      root.WL.UI.toast(tr('मूल दरें वापस आ गईं', 'The default rates are back'));
    });
  }

  return { renderTabDesign, renderTabOutputs };
});
