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
  let simPlayTimer = null;
  let activeIntzeTankId = null;
  let activeIntzeSheet = 'ga';
  function stopSimPlayback() {
    if (simPlayTimer) { clearInterval(simPlayTimer); simPlayTimer = null; }
    const st = S();
    if (st && st.sim) st.sim.playing = false;
  }
  if (root.WL && root.WL.State && root.WL.State.bus) {
    root.WL.State.bus.on('analysis:reset', stopSimPlayback);
    root.WL.State.bus.on('project:loaded', stopSimPlayback);
  }

  /** A line of the design checklist in the user's words, and what to do when it fails. */
  function checkText(c, isHi) {
    const n = (String(c.label).match(/[≥≤]\s*([\d.]+)/) || [])[1] || '';
    const T = {
      connected: [`सारे जंक्शन किसी टंकी से जुड़े हैं`, 'जो जंक्शन कटे हैं, उन्हें नेटवर्क tab में पाइप से जोड़ें।', 'Join the junctions that are cut off with a pipe (Network tab).'],
      minP: [`सबसे कम दबाव ≥ ${n} m (पीक पर, टंकी में पानी सबसे नीचे)`, 'टंकी की ऊँचाई या सबसे बड़े व्यास की सीमा बढ़ाएँ, या उस इलाके को अलग ज़ोन दें।', 'Raise the tank or the largest size allowed, or give that area a zone of its own.'],
      maxP: [`सबसे ज़्यादा दबाव ≤ ${n} m (रात में)`, 'नीचे दिए PRV सुझाव लगाएँ, या नीची ज़मीन को अलग ज़ोन दें।', 'Place the PRVs suggested below, or give the low ground a zone of its own.'],
      maxV: [`सबसे तेज़ बहाव ≤ ${n} m/s (पीक पर)`, 'सबसे बड़े व्यास की सीमा बढ़ाएँ।', 'Raise the largest pipe size allowed.'],
      surge: ['राइज़िंग मेन पर पंप रुकने का झटका सहने लायक', 'नीचे लिखे सुरक्षा उपकरण लगाएँ या मोटी मेन लें।', 'Fit the protection listed below or take a larger main.'],
      headloss: [`हर पाइप में घर्षण हानि ≤ ${n} m/km (पीक पर)`, 'सबसे बड़े व्यास की सीमा बढ़ाएँ, या "फिक्स" पाइप को खोलें।', 'Raise the largest pipe size allowed, or release the pipe if its size is fixed.'],
      solved: ['गणना पूरी हुई', 'नेटवर्क में बहुत छोटे या उलझे लूप देखें; नतीजे पर अभी भरोसा न करें।', 'Look for odd loops in the network; do not rely on the result yet.'],
      mainOut: [`एक मेन बंद होने पर भी दबाव ≥ ${n} m`, 'लूप की मेन मोटी करें।', 'Enlarge the mains of the loop.']
    }[c.key];
    const more = root.WaterLiteSolver.OVER_LIMIT_OK_M;
    const note = c.warn ? (isHi ? `${c.high ? `${c.high} जंक्शन सीमा से ऊपर। ` : ''}सीमा से ${more} m ऊपर तक यह सिर्फ़ चेतावनी है, फ़ेल नहीं। चाहें तो नीचे दिए PRV सुझाव देखें।`
      : `${c.high ? `${c.high} junction(s) above the limit. ` : ''}Up to ${more} m above it this is a warning, not a failure. See the PRVs suggested below if you want it lower.`) : '';
    return { label: isHi && T ? T[0] : c.label, todo: T ? T[isHi ? 1 : 2] : '', note };
  }

  // =========================================================================
  // TAB 5: NETWORK DESIGN (Water Multi-Constraint Optimizer | Sewer Auto-Designer)
  // =========================================================================
  /** The forecast and the demands that the population asks for on the junctions now. */
  function getForecastAndAlloc() {
    const st = S(), pop = st.population, P = root.WL.Population;
    if (!P || !pop) return { pf: null, stageMld: 0, alloc: null, loadKey: '' };
    const pf = P.forecastForState(st);
    const stageMld = P.stageNetworkMld(pop, pf);
    // No population entered: keep the demands already in the network (e.g. from an EPANET file) instead of zeroing them
    const loads = P.loadsFor(st.network, pop, pf), alloc = pf.noPopulationData ? null : loads.make(), loadKey = loads.key;
    return { pf, stageMld, alloc, loadKey };
  }

  /**
   * Tanks the zoning proposed but that are not on the map: without them the tanks that are there feed everyone.
   * 'place' or 'no' as the user chooses, null to stop; 'no' without a question where nothing is missing or no tank stands at all.
   */
  async function askMissingTanks(isHi, st) {
    const nodes = (st.network && st.network.nodes) || [], proposed = root.WL.WaterZoning.unplacedTanks(st.network, st.zoning);
    if (!proposed.length || !nodes.some((n) => n.type === 'tank' || n.type === 'reservoir') || nodes.some((n) => n.isSuggested)) return 'no';
    return root.WL.UI.ask(isHi ? '🏗️ प्रस्तावित टंकियाँ लगी नहीं हैं' : '🏗️ The proposed tanks are not placed',
      isHi ? `ज़ोनिंग ने <b>${proposed.length}</b> नई टंकियाँ सुझाई हैं, पर वे नक्शे पर नहीं हैं। ऐसे चलाने पर पूरा पानी सिर्फ़ मौजूद टंकियों से जाएगा।`
        : `The zoning proposes <b>${proposed.length}</b> new tank(s) that are not on the map. Run like this, all the water comes from the tanks that are.`,
      [{ label: isHi ? 'टंकियाँ लगाकर चलाएँ' : 'Place them and run', value: 'place', cls: 'btn-primary' }, { label: isHi ? 'बिना लगाए चलाएँ' : 'Run without them', value: 'no' }, { label: isHi ? 'रुकें' : 'Cancel', value: null }]);
  }

  /** The boosters proposed for a design that stands; worked out once for each. */
  const boosterMemo = new WeakMap();
  function boostersOf(st, wd) {
    if (!wd || !wd.ok || root.WL.State.waterDesignState() !== 'current' || !(wd.builtTankLimits || []).some((t) => t.low)) return [];
    if (!boosterMemo.has(wd)) boosterMemo.set(wd, root.WL.Booster.suggest(st.network, Object.assign({}, st.waterCriteria, { peakFactor: wd.peakFactor })));
    return boosterMemo.get(wd);
  }

  function boosterHtml(st, wd, isHi) {
    const tr = (hi, en) => (isHi ? hi : en), f = (v) => Number(v).toFixed(1);
    const wrong = ((st.network && st.network.links) || []).filter((l) => l.type === 'pump' && l.vfd === true).map((l) => ({ l, tanks: root.WL.Booster.wrongTanks(st.network, l) })).filter((x) => !x.tanks || x.tanks.length);
    return boostersOf(st, wd).map((s, i) => {
      const t = st.network.nodes.find((n) => n.id === s.tankId), fresh = !root.WL.WaterDesign.isBuiltTank(t), lim = (wd.builtTankLimits || []).find((x) => x.id === s.tankId);
      if (s.why) return `<div class="callout warn">⚙️ <b>${esc(s.tank)}</b>: ${s.why === 'shared' ? tr('इन पाइपों में दूसरी टंकी या स्रोत का पानी भी आता है, इसलिए एक बूस्टर दाब नहीं रख सकता। पहले ज़ोन अलग करें।', 'Another tank or source feeds the same pipes, so one booster cannot hold the pressure. Separate the zones first.')
        : tr('यहाँ VFD बूस्टर लगा है, फिर भी दाब कम है: उसका हेड या रखने का दाब बढ़ाएँ।', 'A VFD booster stands here and the pressure is still short: raise its head or the pressure it holds.')}</div>`;
      const first = fresh ? `<br/>🔓 ${tr(`यह टंकी नई है, स्टेजिंग ${t.stagingM} m पर लॉक है। अगर यह भूल से है तो लॉक हटाना बेहतर है${lim && lim.needM ? ` (${lim.needM} m चाहिए)` : ''}; बूस्टर पर रोज़ बिजली लगेगी।`, `This tank is new and its staging is locked at ${t.stagingM} m. If that is a mistake, unlock it${lim && lim.needM ? ` (${lim.needM} m is needed)` : ''}: a booster takes power every day.`)}` : '';
      const a = s.after, left = !a.ok ? '' : tr(` लगाने के बाद पीक पर सबसे कम दाब ${f(a.least)} m, रात में सबसे ज़्यादा ${f(a.most)} m।`, ` With it: least pressure at the peak ${f(a.least)} m, most at night ${f(a.most)} m.`) + (a.low ? tr(` ⚠ ${a.low} जंक्शन फिर भी कम रहेंगे।`, ` ⚠ ${a.low} junction(s) stay short.`) : '') + (a.high ? tr(` ⚠ ${a.high} जंक्शन सीमा से ऊपर जाएँगे: PRV देखें।`, ` ⚠ ${a.high} junction(s) go above the limit: consider a PRV.`) : '');
      return `<div class="callout">⚙️ ${tr('सुझाव', 'Proposal')}: <b>${esc(s.tank)}</b> ${s.place === 'outlet' ? tr('के निकास पर VFD बूस्टर', ': a VFD booster at the outlet') : tr(`की शाखा ${esc(s.pipe)} पर VFD बूस्टर`, `: a VFD booster on the branch ${esc(s.pipe)}`)}${isHi ? '।' : '.'} ${s.low}/${s.of} ${tr('जंक्शन', 'junctions')} &lt; ${s.minP} m.
        <br/><b>${s.flowLps} L/s × ${s.headM} m, ${s.kw} kW</b> ${tr(`(1 चालू + 1 स्टैंडबाय); सबसे कम दाब वाले जंक्शन पर ${s.target} m रखेगा।`, `(1 duty + 1 standby); holds ${s.target} m at the lowest junction.`)}${left}${first}
        <div class="field-row" style="margin-top:4px"><button class="btn-sm" data-addvfd="${i}">⚙️ ${tr('VFD बूस्टर लगाएँ', 'Put in the VFD booster')}</button></div>
        <div style="font-size:10.5px;color:var(--text-dim)">${tr('साथ में चाहिए: बाईपास और NRV, टंकी का पानी कम होने पर पंप बंद, सबसे कम दाब पर सेंसर, और सर्ज की जाँच।', 'Needed with it: a bypass with NRV, a stop when the tank runs low, a sensor at the lowest pressure, and a surge check.')}</div></div>`;
    }).join('') + wrong.map(({ l, tanks }) => `<div class="callout warn">⚠ <b>${esc(l.label)}</b>: ${tanks ? tr(`VFD केवल मौजूदा टंकी, या लॉक स्टेजिंग वाली नई टंकी के लिए है; ${esc(tanks.map((t) => t.label).join(', '))} नई है, उसकी ऊँचाई बढ़ाएँ।`, `a VFD is for an existing tank or a new one of locked staging; ${esc(tanks.map((t) => t.label).join(', '))} is new: raise it instead.`) : tr('इस VFD पंप तक किसी टंकी का पानी नहीं आता।', 'no tank feeds this VFD pump.')}</div>`).join('');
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
    const stageLabel = (g) => `${esc(stageHi(g.label).replace(' (Design)', ''))}${g.designed ? ` <span class="badge info" title="${isHi ? 'डिज़ाइन इसी चरण के लोड पर हुआ है' : 'The design was made for the loads of this stage'}">${isHi ? 'डिज़ाइन' : 'design'}</span>` : ''}`;

    const noDemandAtAll = (cur) => Boolean(cur.pf && cur.pf.noPopulationData) &&
      !((st.network && st.network.nodes) || []).some((n) => n.type === 'junction' && Number(n.demand) > 0);
    const toastNoPop = () => root.WL.UI.toast(isHi ? '⚠ आबादी दर्ज नहीं है — पहले Tab ③ (आबादी) में वार्ड, जनगणना या सीधी अंतिम आबादी डालें।' : '⚠ No population entered — add wards, census or a Direct Ultimate Pop in Tab ③ first.', 5000);

    const loadInfo = getForecastAndAlloc();
    const stageDemandLabel = pop.stageUse === 'base'
      ? ('Base Demand')
      : pop.stageUse === 'inter'
        ? ('Intermediate Demand')
        : ('Ultimate Demand');
    const jCount = loadInfo.alloc ? loadInfo.alloc.junctionCount : 0;
    const loadAllocHtml = `
      <div class="card">
        <div class="card-head">
          <span>📍 ${isHi ? 'नोडल लोड वितरण (Nodal Load Allocation)' : 'Nodal Load Allocation'}</span>
        </div>
        <div style="font-size:11.5px;font-weight:600;color:var(--accent-hi,var(--accent));background:rgba(56,189,248,0.10);border:1px solid rgba(56,189,248,0.24);border-radius:6px;padding:4px 8px;margin-bottom:6px">
          ${loadInfo.stageMld.toFixed(2)} MLD ${stageDemandLabel} (${isHi ? 'आग के पानी के बिना' : 'without fire water'}) • ${jCount.toLocaleString()} Junctions${loadInfo.alloc && loadInfo.alloc.usedWardPolygons ? ' • Ward' : ''}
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
        pop._lastAppliedKey = cur.loadKey;
        pop.loadStage = pop.stageUse;
        root.WL.State.markLoads();
        ctxApi.sizeNewTanks();
        st.stepDone.population = true;
        ctxApi.renderCanvasAndDrawer();
        ctxApi.renderStepTabs();
        renderTabDesign(host, ctxApi);
        root.WL.UI.toast(isHi ? `${cnt.toLocaleString()} जंक्शनों पर ${cur.stageMld.toFixed(2)} MLD लोड लागू हुआ (${pop.allocMethod})!` : `Applied ${cur.stageMld.toFixed(2)} MLD across ${cnt.toLocaleString()} junctions (${pop.allocMethod})!`);
      });
    };

    // Water Design Tab
    const cr = st.waterCriteria;
    const wd = st.design && st.design.checks ? st.design : null;
    const chkHtml = wd ? wd.checks.map((c) => { const x = checkText(c, isHi); return `<tr${stale || (c.pass && !c.warn) ? '' : ` style="background:${c.pass ? 'var(--warn-soft)' : 'rgba(239,68,68,0.10)'}"`}><td>${c.notJudged ? '–' : c.warn ? verdict(false, '', isHi ? '⚠ चेतावनी' : '⚠ WARNING', 'warn') : verdict(c.pass, isHi ? '✔ पास' : '✔ PASS', isHi ? '✖ फ़ेल' : '✖ FAIL', 'err')}</td><td style="white-space:normal">${esc(x.label)}${c.notJudged ? `<div style="font-size:10.5px;color:var(--text-muted)">${isHi ? 'नक्शे पर राइज़िंग मेन नहीं है, इसलिए जाँचा नहीं गया' : 'No rising main on the map, so not checked'}</div>` : ''}${stale || !(c.pass ? x.note : x.todo) ? '' : `<div style="font-size:10.5px;color:var(--text-muted)">👉 ${esc(c.pass ? x.note : x.todo)}</div>`}</td><td><b>${esc(c.val)}</b></td></tr>`; }).join('') : '';
    const short = Boolean(wd && wd.shortfallReasons && wd.shortfallReasons.length);
    const head = (v) => (Number.isFinite(v) ? v.toFixed(1) : '—'); // a design saved by an older version may lack one
    const stgHtml = wd ? wd.stages.map((g) => `<tr><td>${stageLabel(g)}</td><td>${g.year}</td><td>${g.totalMld}</td><td style="white-space:nowrap">${head(g.minPressureM)}–${head(g.maxPressureM)}</td><td>${g.maxVelocityMs}</td><td>${g.pass && g.high ? verdict(false, '', '⚠ OK', 'warn') : verdict(g.pass, 'OK', isHi ? 'फ़ेल' : 'FAIL', 'err')}</td></tr>`).join('') : '';
    const prvHtml = wd && wd.prvSuggestions.length ? wd.prvSuggestions.map((p, i) => `<tr><td>${esc(p.linkLabel)}</td><td>${p.maxBeforeM}m → <b>${p.recommendedSettingM}m</b></td><td>${p.overPressureNodes} J</td><td><button class="btn-tiny" data-addprv="${i}">+ PRV</button></td></tr>`).join('') : '';
    const sr = wd && wd.surgeReport ? wd.surgeReport : null;
    const surgeCritRows = sr && sr.criticalMains && sr.criticalMains.length
      ? sr.criticalMains.slice(0, 6).map((cp, idx) => `<tr class="clickable" data-surgeidx="${idx}" title="${isHi ? 'क्लिक करें: राइज़िंग/पंपिंग मेन पर ज़ूम व सर्ज विवरण' : 'Click: Zoom to Rising/Pumped Main + Surge details'}"><td>📍 <b>${esc(cp.label)}</b></td><td>${esc(cp.pipeClass)}</td><td>${cp.lengthM}m</td><td>+${cp.surgeHeadM}m</td><td><b>${cp.maxTotalHeadM}m</b>/${cp.allowableMopM}</td><td><span class="badge ${cp.overMop ? 'err' : 'ok'}">${cp.overMop ? 'MOP!' : 'OK'}</span></td></tr>`).join('')
      : '';
    const surgeDevHtml = sr && sr.devices && sr.devices.length
      ? `<div class="callout warn" style="margin-top:5px"><b>🛡️ ${isHi ? 'राइज़िंग / पंपिंग मेन सर्ज सुरक्षा:' : 'Rising / Pumped Main Surge Protection:'}</b><ul style="margin:3px 0 0 15px;padding:0">${sr.devices.map((d) => `<li>${esc(isHi ? d.hi : d.en)}</li>`).join('')}</ul></div>`
      : '';

    const speedStd = root.WaterLiteSolver.velocityLimits(null);
    host.innerHTML = `
      ${loadAllocHtml}
      <div class="card">
        <div class="card-head"><span>⚙️ ${isHi ? 'पेयजल नेटवर्क डिज़ाइन (CPHEEO Optimizer)' : 'Water Network Design (CPHEEO Optimizer)'}</span></div>
        <div class="grid-3">
          <label class="field"><span>${isHi ? 'पीक फ़ैक्टर' : 'Peak Factor'}</span><input id="t5Pf" type="number" step="0.1" value="${cr.peakFactor}"/></label>
          <label class="field"><span title="${isHi ? 'टंकी में पानी सबसे नीचे (LSL) होने पर' : 'With the tank at its lowest supply level (LSL)'}">${isHi ? 'न्यूनतम दाब, LSL पर (m)' : 'Min Head at LSL (m)'}</span><input id="t5MinP" type="number" step="0.5" min="5" max="60" value="${cr.minPressureM}"/></label>
          <label class="field"><span title="${isHi ? `इससे ${root.WaterLiteSolver.OVER_LIMIT_OK_M} m ऊपर तक चेतावनी, उससे ज़्यादा पर फ़ेल` : `Up to ${root.WaterLiteSolver.OVER_LIMIT_OK_M} m above this is a warning, more fails`}">${isHi ? 'अधिकतम दाब (m)' : 'Max Head (m)'}</span><input id="t5MaxP" type="number" step="0.5" min="15" max="100" value="${cr.maxPressureM}"/></label>
        </div>
        <div class="grid-2" style="margin-top:6px">
          <label class="field"><span title="${isHi ? `Ø${root.WaterLiteSolver.SMALL_PIPE_MM} से बड़े पाइप इससे धीमे हों तो चेतावनी; व्यास इससे नहीं बदलता। खाली छोड़ें तो ${speedStd.min} माना जाएगा` : `Pipes above Ø${root.WaterLiteSolver.SMALL_PIPE_MM} slower than this get a warning; no size changes by it. Left empty: ${speedStd.min}`}">${isHi ? 'न्यूनतम वेग (m/s)' : 'Min Velocity (m/s)'}</span><input id="t5MinV" type="number" step="0.1" min="0.05" max="10" placeholder="${speedStd.min} (${isHi ? 'डिफ़ॉल्ट' : 'default'})" value="${cr.minVelocityMs || ''}"/></label>
          <label class="field"><span title="${isHi ? `डिज़ाइन पाइप इतने मोटे चुनता है कि पीक पर बहाव इससे तेज़ न हो। खाली छोड़ें तो ${speedStd.max} माना जाएगा` : `The design takes pipes large enough to stay within this at peak. Left empty: ${speedStd.max}`}">${isHi ? 'अधिकतम वेग (m/s)' : 'Max Velocity (m/s)'}</span><input id="t5MaxV" type="number" step="0.1" min="0.05" max="10" placeholder="${speedStd.max} (${isHi ? 'डिफ़ॉल्ट' : 'default'})" value="${cr.maxVelocityMs || ''}"/></label>
        </div>
        <label class="field" style="margin-top:6px"><span>${isHi ? 'पाइप साइज़ लाइब्रेरी' : 'Pipe size library'}</span>
          <select id="t5PipeLib">
            <option value="india" ${cr.pipeLibrary !== 'global' ? 'selected' : ''}>${isHi ? 'सिर्फ़ India (IS 4984 HDPE, IS 8329 DI)' : 'India only (IS 4984 HDPE, IS 8329 DI)'}</option>
            <option value="global" ${cr.pipeLibrary === 'global' ? 'selected' : ''}>${isHi ? 'Global (ISO 4427 HDPE, ISO 2531 DI)' : 'Global (ISO 4427 HDPE, ISO 2531 DI)'}</option>
          </select></label>
        <div style="font-size:10.5px;color:var(--text-muted);margin:3px 0 4px">Ø ${root.WL.WaterDesign.pipeCatalog(cr).join(', ')} mm${cr.pipeLibrary === 'global' ? (isHi ? ' • जिस साइज़ की दर SOR में नहीं है, उसकी लागत अगले बड़े साइज़ की दर से लगती है' : ' • Sizes with no SOR rate are costed at the next larger size') : ''}</div>
        <label class="field-row" style="font-size:11px"><input id="t5PrvChk" type="checkbox" ${cr.enablePrvSuggest ? 'checked' : ''} style="width:auto"/> ${isHi ? `PRV ऑटो-सुझाव (>${cr.maxPressureM}m अधिक दाब पर)` : `Auto-suggest Bridge PRVs (>${cr.maxPressureM}m head)`}</label>
        <details class="wl-details adv-only">
          <summary>${isHi ? 'अन्य डिज़ाइन सीमाएँ (Design Constraints)' : 'More Design Constraints (Advanced)'}</summary>
          <div class="grid-3" style="margin-top:6px">
            <label class="field"><span>${isHi ? 'सबसे छोटा Ø (mm)' : 'Min Ø (mm)'}</span><input id="t5MinD" type="number" value="${cr.minPipeMm}"/></label>
            <label class="field"><span>${isHi ? 'सबसे बड़ा Ø (mm)' : 'Max Ø (mm)'}</span><input id="t5MaxD" type="number" value="${cr.maxPipeMm}"/></label>
            <label class="field"><span>${isHi ? 'HDPE कहाँ तक (mm)' : 'Max HDPE (mm)'}</span><input id="t5Hdpe" type="number" value="${cr.maxHdpeMm}"/></label>
          </div>
          <div class="grid-3" style="margin-top:6px">
            <label class="field"><span title="${isHi ? 'मोड़, टी और वॉल्व का घाटा, पाइप के घर्षण का % (CPHEEO 2024 Sec. 6.6, p. 292: 10%)। अगले डिज़ाइन से लागू।' : 'Losses at bends, tees and valves, % of the pipe friction (CPHEEO 2024 Sec. 6.6, p. 292: 10%). Used from the next design run.'}">${isHi ? 'मोड़/वॉल्व घाटा (%)' : 'Minor Losses (%)'}</span><input id="t5Minor" type="number" min="0" max="50" step="1" value="${cr.minorLossPct}"/></label>
            <label class="field"><span>${isHi ? 'घर्षण हानि सीमा (m/km)' : 'Max Headloss/km'}</span><input id="t5HlKm" type="number" value="${cr.maxHeadlossPerKm}"/></label>
            <label class="field"><span>${isHi ? 'टंकी की अधिकतम ऊँचाई (m)' : 'Max Staging (m)'}</span><input id="t5Stag" type="number" value="${cr.maxStagingM}"/></label>
          </div>
        </details>
        <div class="field-row">
          <button id="t5RunWaterDes" class="btn-primary">▶ ${isHi ? 'CPHEEO डिज़ाइन चलाएँ' : 'Run CPHEEO Design'}</button>
          <button id="t5OpenFlex" class="btn-sm">☷ ${isHi ? 'पाइप/जंक्शन तालिका' : 'Pipe/Junction Tables'}</button>
          <button id="t5HandBtn" class="btn-sm">🧮 ${isHi ? 'हाथ से हल (Hardy Cross)' : 'Solved by hand (Hardy Cross)'}</button>
        </div>
      </div>
      ${wd ? `
        ${scaleHtml}${staleHtml}
        <div class="kpi-grid">
          <div class="kpi ${wd.allPass && !stale ? 'ok' : 'warn'}"><div class="kpi-l">${isHi ? 'नतीजा' : 'Status'}</div><div class="kpi-v">${stale ? (isHi ? 'पुराना' : 'OUT OF DATE') : wd.allPass ? (wd.checks.some((c) => c.warn) ? (isHi ? 'पास, चेतावनी' : 'PASS, WARNING') : isHi ? 'सब पास' : 'ALL PASS') : (isHi ? 'फ़ेल' : 'CHECK')}</div><div class="kpi-s">${STAGE_NAME[wd.loadStage] || ''}</div></div>
          <div class="kpi"><div class="kpi-l">${isHi ? 'मोटे किए पाइप' : 'Upsized'}</div><div class="kpi-v">+${wd.upsized}</div></div>
          <div class="kpi"><div class="kpi-l">${isHi ? 'पतले किए पाइप' : 'Economised'}</div><div class="kpi-v">-${wd.downsized}</div></div>
        </div>
        <div class="card">
          <div class="card-head"><span>✅ ${isHi ? 'डिज़ाइन जाँच सूची व राइज़िंग मेन सर्ज' : 'Design Checklist & Rising Main Surge'}</span></div>
          <div class="tbl-wrap"><table class="wl-tbl"><tbody>${chkHtml}</tbody></table></div>
          ${((wd.results && wd.results.valvesShort) || []).map((v) => `<div class="callout warn">⚠ ${esc(root.WaterLiteSolver.tightValveText(v, isHi))}</div>`).join('')}
          ${(wd.stagingChanges || []).map((t) => `<div class="callout">🏛️ ${isHi
            ? `<b>${esc(t.label)}</b> की स्टेजिंग ${t.from} से <b>${t.to} m</b> की गई${short ? ', फिर भी कुछ जंक्शनों पर पीक के समय दबाव कम है।' : ': इतने में हर जंक्शन पर पीक के समय कम से कम दबाव मिल जाता है।'}`
            : `Staging of <b>${esc(t.label)}</b> set from ${t.from} to <b>${t.to} m</b>${short ? ', but some junctions still have too little pressure at the peak.' : ': the least that gives every junction its pressure at the peak.'}`}</div>`).join('')}
          ${(wd.stagingChanges || []).length ? `<div style="font-size:10.5px;color:var(--text-dim)">${isHi ? '🔒 ऊँचाई अपनी रखनी हो तो नेटवर्क tab में टंकी चुनकर "स्टेजिंग लॉक" करें।' : '🔒 To keep a height of your own, choose the tank in the Network tab and tick "Lock staging".'}</div>` : ''}
          ${wd.fullTank && wd.fullTank.high ? `<div class="callout">ℹ️ ${isHi
            ? `टंकी पूरी भरी हो, तो रात में दबाव ${wd.fullTank.maxPressureM} m तक जाता है (${wd.fullTank.high} जंक्शन ${cr.maxPressureM} m से ऊपर)। यह सूचना है, फ़ेल नहीं।`
            : `With the tank full, the pressure at night goes up to ${wd.fullTank.maxPressureM} m (${wd.fullTank.high} junction(s) above ${cr.maxPressureM} m). For information, not a failure.`}</div>` : ''}
          ${(wd.builtTankLimits || []).map((t) => t.locked ? `<div class="callout warn">🔒 ${isHi
            ? `<b>${esc(t.label)}</b> की ऊँचाई ${t.stagingM} m पर लॉक थी, इसलिए डिज़ाइन ने इसे नहीं बदला।${t.low ? ` ${t.low} जंक्शन पर दबाव ${cr.minPressureM} m से कम है${t.needM ? `; इन्हीं पाइपों पर ${t.needM} m ऊँचाई चाहिए` : ''}।` : ''}${t.high ? ` ${t.high} जंक्शन पर ${cr.maxPressureM} m से ज़्यादा है: ऊँचाई घटाएँ या PRV देखें।` : ''}`
            : `<b>${esc(t.label)}</b> was locked at ${t.stagingM} m, so the design left it there.${t.low ? ` ${t.low} junction(s) are below ${cr.minPressureM} m${t.needM ? `; through these pipes the height would have to be ${t.needM} m` : ''}.` : ''}${t.high ? ` ${t.high} junction(s) are above ${cr.maxPressureM} m: lower the tank or consider a PRV.` : ''}`}</div>` : `<div class="callout warn">🏛️ ${isHi
            ? `मौजूदा टंकी <b>${esc(t.label)}</b> की ऊँचाई ${t.stagingM} m ही रखी गई है।${t.low ? ` ${t.low} जंक्शन पर दबाव ${cr.minPressureM} m से कम है: booster या नई टंकी देखें।` : ''}${t.high ? ` ${t.high} जंक्शन पर ${cr.maxPressureM} m से ज़्यादा है: PRV देखें।` : ''}`
            : `Existing tank <b>${esc(t.label)}</b> keeps its height of ${t.stagingM} m.${t.low ? ` ${t.low} junction(s) are below ${cr.minPressureM} m: consider a booster or a new tank.` : ''}${t.high ? ` ${t.high} junction(s) are above ${cr.maxPressureM} m: consider a PRV.` : ''}`}</div>`).join('')}
          ${boosterHtml(st, wd, isHi)}
          <div class="callout">${isHi ? 'राइज़िंग मेन (30 साल में सबसे सस्ती)' : 'Rising Main (30-yr Eco)'}${wd.risingMain.assumed ? (isHi ? ', 650 m मानकर अनुमान' : ', estimate for an assumed 650 m') : ''}: <b>Ø${wd.risingMain.diameterMm}mm ${wd.risingMain.recommendedClass}</b> • V=${wd.risingMain.velocityMs} m/s • ${isHi ? 'पंप अचानक रुकने पर झटका' : 'surge when the pump trips'} +${wd.risingMain.surgeHeadM} m, ${isHi ? 'कुल' : 'in all'} ${wd.risingMain.maxPressureHeadM} m <span title="${isHi ? 'दबाव की लहर की चाल, और वाल्व इससे धीरे बंद करने का समय' : 'Speed of the pressure wave, and the time a valve should take longer than to close'}">(a ${wd.risingMain.waveSpeedMs} m/s, Tc ${wd.risingMain.critTimeS ?? '—'} s)</span>${wd.risingMain.protectionDevice ? `<br/>🛡️ ${esc(wd.risingMain.protectionDevice)}` : ''}${wd.risingMain.outOfRange ? `<br/>⚠ ${isHi ? 'यह प्रवाह एक राइज़िंग मेन के लिए बहुत ज़्यादा है (गति 2 m/s से ऊपर) — समानांतर मेन लगाएँ।' : 'Flow is too large for one rising main (velocity above 2 m/s) — use parallel mains.'}` : ''}</div>
        </div>
        ${sr && sr.evaluatedMains > 0 ? `<div class="card">
          <div class="card-head">
            <span>🌊 ${isHi ? 'राइज़िंग / पंपिंग मेन सर्ज व वाटर हैमर' : 'Rising / Pumped Main Surge & Water Hammer'}</span>
            <span class="badge ${sr.overMopCount === 0 ? 'ok' : 'err'}">${sr.overMopCount === 0 ? `${sr.evaluatedMains} MAINS OK` : `${sr.overMopCount} MOP!`}</span>
          </div>
          <div style="font-size:11px;display:flex;flex-wrap:wrap;gap:8px;color:var(--text-muted)">
            <span>${isHi ? 'सबसे बड़ा झटका' : 'Max ΔH'}: <b>+${sr.maxHammerHeadM} m</b></span>
            <span>${isHi ? 'झटके समेत दबाव' : 'Peak H'}: <b>${sr.maxTotalHeadM} m</b></span>
            <span>${isHi ? 'सबसे कम दबाव' : 'Min Downsurge'}: <b>${sr.minTransientHeadM != null ? sr.minTransientHeadM + ' m' : '—'}</b></span>
            ${sr.classUpgradedCount ? `<span>Class ↑: <b>${sr.classUpgradedCount}</b></span>` : ''}
            ${sr.upsizedForSurge ? `<span>Dia ↑: <b>${sr.upsizedForSurge}</b></span>` : ''}
          </div>
          ${surgeCritRows ? `<div class="tbl-wrap" style="max-height:130px"><table class="wl-tbl"><thead><tr><th>${isHi ? 'मेन' : 'Main'}</th><th>${isHi ? 'श्रेणी' : 'Class'}</th><th>${isHi ? 'लंबाई' : 'L'}</th><th>${isHi ? 'झटका' : '+ΔH'}</th><th>${isHi ? 'दबाव / सीमा' : 'Peak/MOP'}</th><th></th></tr></thead><tbody>${surgeCritRows}</tbody></table></div>` : ''}
          ${surgeDevHtml}
        </div>` : ''}
        <div class="card">
          <div class="card-head"><span>📊 ${isHi ? 'चरण-वार जाँच (Base / +15 / +30)' : 'Stage-Wise Hydraulic Check'}</span></div>
          <div class="tbl-wrap"><table class="wl-tbl"><thead><tr><th>${isHi ? 'चरण' : 'Stage'}</th><th>${isHi ? 'वर्ष' : 'Yr'}</th><th>MLD</th><th title="${isHi ? 'पीक पर न्यूनतम से रात में अधिकतम तक' : 'From the least at the peak to the greatest at night'}">${isHi ? 'दबाव (m)' : 'Pressure (m)'}</th><th>${isHi ? 'वेग (m/s)' : 'V (m/s)'}</th><th></th></tr></thead><tbody>${stgHtml}</tbody></table></div>
        </div>
        ${prvHtml ? `<div class="card"><div class="card-head"><span>🔧 ${isHi ? 'PRV सुझाव (अधिक दाब कम करें)' : 'PRV Bridge Suggestions'}</span></div><div class="tbl-wrap"><table class="wl-tbl"><thead><tr><th>${isHi ? 'पाइप' : 'Pipe'}</th><th>${isHi ? 'दबाव: पहले → PRV पर' : 'Setting'}</th><th>${isHi ? 'जंक्शन' : 'Nodes'}</th><th></th></tr></thead><tbody>${prvHtml}</tbody></table></div></div>` : ''}` : ''}`;

    const bind = (id, key, refresh, lim) => {
      const el = host.querySelector(id);
      if (el) el.addEventListener('change', () => {
        const old = lim.empty === 0 ? cr[key] || null : cr[key], v = root.WL.UI.readNumber(el, old, lim);
        if (v === null) return;
        const inForce = (k, x) => x || ({ minVelocityMs: speedStd.min, maxVelocityMs: speedStd.max })[k] || x; // an empty velocity is the app's own
        // The least must not go above the greatest: the design would leave both limits aside without a word
        const pair = [['minPressureM', 'maxPressureM', 'm'], ['minPipeMm', 'maxPipeMm', 'mm'], ['minVelocityMs', 'maxVelocityMs', 'm/s']].find((p) => p.includes(key)), low = pair && pair[0] === key;
        if (pair && (low ? inForce(key, v) > inForce(pair[1], cr[pair[1]]) : inForce(key, v) < inForce(pair[0], cr[pair[0]]))) {
          const other = `${inForce(pair[low ? 1 : 0], cr[pair[low ? 1 : 0]])} ${pair[2]}`;
          el.value = String(old ?? '');
          root.WL.UI.toast(isHi ? `⚠ यह मान ${low ? `सबसे ज़्यादा वाले मान (${other}) से ऊपर` : `सबसे कम वाले मान (${other}) से नीचे`} है — पुराना मान रखा गया है। पहले दूसरा मान बदलें।` : `⚠ This is ${low ? `above the greatest value (${other})` : `below the least value (${other})`} — the old value was kept. Change the other one first.`, 6000);
          return;
        }
        cr[key] = v;
        if (refresh) {
          ctxApi.renderCanvasAndDrawer();
          renderTabDesign(host, ctxApi);
        }
      });
    };
    bind('#t5Pf', 'peakFactor', false, { min: 1, max: 10 });
    bind('#t5MinP', 'minPressureM', true, { min: 1, max: 100 });
    bind('#t5MaxP', 'maxPressureM', true, { min: 5, max: 200 });
    bind('#t5MinV', 'minVelocityMs', true, { min: 0.05, max: 10, empty: 0 }); bind('#t5MaxV', 'maxVelocityMs', true, { min: 0.05, max: 10, empty: 0 });
    host.querySelector('#t5PipeLib').addEventListener('change', (e) => { cr.pipeLibrary = e.target.value; renderTabDesign(host, ctxApi); });
    bind('#t5MinD', 'minPipeMm', true, { min: 20, max: 3000 }); bind('#t5MaxD', 'maxPipeMm', true, { min: 20, max: 3000 });
    bind('#t5Hdpe', 'maxHdpeMm', true, { min: 0, max: 3000 }); bind('#t5HlKm', 'maxHeadlossPerKm', false, { min: 0.1, max: 100 });
    bind('#t5Minor', 'minorLossPct', false, { min: 0, max: 50 }); bind('#t5Stag', 'maxStagingM', false, { min: 12, max: 60 });
    host.querySelector('#t5PrvChk').addEventListener('change', (e) => { cr.enablePrvSuggest = e.target.checked; });

    wireLoadAlloc();
    host.querySelector('#t5RunWaterDes').addEventListener('click', async () => {
      const cur0 = getForecastAndAlloc();
      const loads = cur0.alloc ? await root.WL.UI.askLoads(isHi, cur0.stageMld) : 'keep';
      if (!loads) return;
      const joined = await root.WL.UI.askLooseTanks(isHi, st.network);
      if (!joined) return;
      const place = await askMissingTanks(isHi, st);
      if (!place) return;
      const placeTanks = place === 'place';
      root.WL.UI.withBusy(isHi ? 'CPHEEO पेयजल नेटवर्क डिज़ाइन व ऑप्टिमाइज़ेशन चल रहा है…' : 'Running CPHEEO Multi-Constraint Water Design…', async () => {
        root.WL.State.snapshotNetwork();
        let autoPlacedOhts = 0;
        const hasSrcBeforeDes = (st.network && st.network.nodes || []).some((n) => n.type === 'tank' || n.type === 'reservoir');
        if (!hasSrcBeforeDes || placeTanks) {
          if (st.zoning && Array.isArray(st.zoning.suggestedOhts) && st.zoning.suggestedOhts.length && root.WL.WaterZoning) {
            root.WL.WaterZoning.applyZoningToNetwork(st.network, st.zoning, true);
            autoPlacedOhts = st.zoning.suggestedOhts.length;
            root.WL.State.bumpNetworkVersion();
            if (root.WL.Canvas && root.WL.Canvas.markSpatialDirty) root.WL.Canvas.markSpatialDirty();
          } else {
            root.WL.UI.toast(isHi
              ? '⚠ नेटवर्क में कोई OHT/स्रोत नहीं है — पहले Tab ④ में ज़ोनिंग चलाकर "प्रस्तावित OHT लगाएँ" (या Tab ② में स्रोत जोड़ें)।'
              : '⚠ No OHT/Source in network — run Tab ④ Zoning & click "Place Proposed OHTs" (or add a source in Tab ②).', 4500);
            return;
          }
        }
        const cur = getForecastAndAlloc();
        const pf = cur.pf;
        if (noDemandAtAll(cur)) { toastNoPop(); return; }
        let autoLoaded = false;
        if (loads === 'apply' && cur.alloc && pop._lastAppliedKey !== cur.loadKey && st.network && (st.network.nodes || []).length > 0) {
          P.applyNodalDemands(st.network, cur.alloc);
          pop._lastAppliedKey = cur.loadKey;
          pop.loadStage = pop.stageUse;
          root.WL.State.markLoads();
          st.stepDone.population = true;
          autoLoaded = true;
        }
        ctxApi.sizeNewTanks();
        const res = await ctxApi.runEngine('design_water', cr, pf, { loadStage: P.loadedStage(pop) });
        if (!res.ok) { root.WL.UI.toast(res.error || (res.errors && res.errors[0]) || 'Design failed'); return; }
        root.WL.State.setDesign(res);
        st.stepDone.design = true;
        if (ctxApi.applySolveResult) ctxApi.applySolveResult(res.results, st, res);
        else { st.results = res.results; ctxApi.renderCanvasAndDrawer(); }
        ctxApi.setViewMode('design');
        ctxApi.renderStepTabs();
        renderTabDesign(host, ctxApi);
        root.WL.UI.toast(isHi
          ? `डिज़ाइन पूरा (पीक ×${res.peakFactor}): ${res.upsized} पाइप मोटे, ${res.downsized} पतले किए${res.stagingAdjusted ? '; टंकी की ऊँचाई भी बदली' : ''}${autoPlacedOhts ? `; ${autoPlacedOhts} टंकियाँ लगाईं` : ''}${autoLoaded ? '; मांग आबादी से बँटी' : ''}`
          : `Design (${res.peakFactor}× Peak): +${res.upsized} upsized, -${res.downsized} economised` +
          (autoPlacedOhts ? ` • 🏗️ ${autoPlacedOhts} OHT auto-placed` : '') +
          (res.stagingAdjusted ? `, OHT staging adjusted` : '') +
          (autoLoaded ? ' • Pop loads auto-applied' : '')
        );
      });
    });
    host.querySelector('#t5OpenFlex').addEventListener('click', () => ctxApi.openDrawer('links'));
    host.querySelector('#t5HandBtn').addEventListener('click', () => root.WL.Modals.openHandSolutionModal());

    host.querySelectorAll('[data-surgeidx]').forEach((tr) => tr.addEventListener('click', () => {
      const cp = sr && sr.criticalMains && sr.criticalMains[Number(tr.getAttribute('data-surgeidx'))];
      if (!cp || !root.WL.Canvas || !root.WL.Canvas.focusProblem) return;
      let px = null, py = null;
      if (cp.kind === 'rising_main') {
        const rmObj = (st.network.risingMains || []).find((r) => r.id === cp.id);
        const pts = rmObj && rmObj.points;
        if (pts && pts.length) {
          const mid = pts[Math.floor(pts.length / 2)];
          px = mid.x; py = mid.y;
        }
      }
      root.WL.Canvas.focusProblem({
        kind: cp.vacuumRisk ? 'vacuum_risk' : 'high_surge',
        severity: cp.overMop ? 'error' : 'warn',
        id: cp.id,
        linkId: cp.linkId || null,
        x: px, y: py,
        label: cp.label,
        pipeClass: cp.pipeClass,
        surgeHeadM: cp.surgeHeadM,
        maxTotalHeadM: cp.maxTotalHeadM,
        minTransientHeadM: cp.minTransientHeadM,
        allowableMopM: cp.allowableMopM,
        overMop: cp.overMop
      });
    }));

    host.querySelectorAll('[data-addvfd]').forEach((btn) => btn.addEventListener('click', () => {
      const s = boostersOf(st, wd)[Number(btn.getAttribute('data-addvfd'))];
      if (!s) return;
      root.WL.State.snapshotNetwork({ labelHi: 'VFD बूस्टर', labelEn: 'VFD booster' });
      const pump = root.WL.Booster.place(st.network, s);
      if (!pump) return;
      root.WL.State.bumpNetworkVersion();
      if (root.WL.Canvas && root.WL.Canvas.markSpatialDirty) root.WL.Canvas.markSpatialDirty();
      root.WL.State.bus.emit('network:changed', { reason: 'add_link' });
      root.WL.UI.toast(isHi ? `${pump.label} लगा (${s.flowLps} L/s, ${s.headM} m)। अब डिज़ाइन दोबारा चलाएँ।` : `${pump.label} put in (${s.flowLps} L/s, ${s.headM} m). Run the design again now.`, 7000);
      ctxApi.quickSolve();
      ctxApi.refreshResultState();
    }));

    host.querySelectorAll('[data-addprv]').forEach((btn) => btn.addEventListener('click', () => {
      const sug = wd.prvSuggestions[Number(btn.getAttribute('data-addprv'))];
      if (!sug) return;
      const lk = st.network.links.find((l) => l.id === sug.linkId);
      if (lk) {
        root.WL.State.snapshotNetwork();
        const no = st.network.links.filter((l) => l.type === 'valve').length + 1;
        root.WL.Layout.insertInPipe(st.network, lk.id, { id: `V_${Date.now()}`, type: 'valve', label: `PRV-${no}`, valveType: 'PRV', setting: sug.recommendedSettingM, diameter: lk.diameter }, sug.downId);
        st.networkVersion = (st.networkVersion || 0) + 1;
        root.WL.State.bus.emit('network:changed', { reason: 'add_link' });
        root.WL.UI.toast(isHi ? `${lk.label} में PRV-${no} लगा (${sug.recommendedSettingM} m)। पाइप की लंबाई वही रही।` : `PRV-${no} put into ${lk.label} (${sug.recommendedSettingM} m); the pipe keeps its length.`, 6000);
        ctxApi.quickSolve();
        ctxApi.refreshResultState();
      }
    }));
  }

  // =========================================================================
  // TAB 6: SIMULATION (SSA & 24/48/72h EPS, 24h Draw-off Pattern, Extra Loads, Fire, Playback)
  // =========================================================================
  /** The VFD pumps hour by hour: speed, flow, head and power, and the energy of a day. */
  function vfdTable(last, network, isHi) {
    if (!last || last.mode !== 'eps') return '';
    const tr = (hi, en) => (isHi ? hi : en);
    return (network.links || []).filter((l) => l.type === 'pump' && l.vfd === true).map((l) => {
      const hours = last.steps.map((s) => (s.res && s.res.ok && s.res.linkResults[l.id]) || null);
      if (!hours.some((r) => r && r.speed !== undefined)) return '';
      const kwh = hours.reduce((q, r) => q + (r ? Number(r.powerKw) || 0 : 0), 0) / (last.steps.length / 24), state = { holds: tr('दाब रखा', 'holds'), full: tr('पूरी गति', 'full speed'), bypass: tr('बंद, बाईपास से', 'off, by the bypass') };
      const rows = hours.map((r, h) => `<tr><td>${String(h).padStart(2, '0')}:00</td>${r && r.speed !== undefined ? `<td>${r.vfd === 'bypass' ? '—' : `${(r.speed * 100).toFixed(0)}%`}</td><td>${r.flowLps.toFixed(1)}</td><td>${r.vfd === 'bypass' ? '0.0' : r.pumpHead.toFixed(1)}</td><td>${r.powerKw.toFixed(2)}</td><td>${r.least === null ? '—' : r.least.toFixed(1)}</td><td>${state[r.vfd]}</td>` : `<td colspan="6">${tr('पानी नहीं', 'no water')}</td>`}</tr>`).join('');
      return `<details class="card wl-details"><summary>⚙️ <b>${esc(l.label)}</b> (VFD): ${tr('हर घंटे की गति', 'speed in each hour')} • <b>${kwh.toFixed(1)} ${tr('यूनिट (kWh)', 'kWh')}</b>/${tr('दिन', 'day')}</summary>
        <div class="tbl-wrap"><table class="wl-tbl"><thead><tr><th>${tr('घंटा', 'Hour')}</th><th>${tr('गति', 'Speed')}</th><th>L/s</th><th>${tr('हेड m', 'Head m')}</th><th>kW</th><th>${tr('सबसे कम दाब m', 'Least m')}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
    }).join('');
  }

  function renderTabSimulation(host, ctxApi) {
    const st = S();
    const sim = st.sim;
    const isHi = st.lang === 'hi';
    const last = sim.lastRun;
    const speedLimits = root.WaterLiteSolver.velocityLimits(st.waterCriteria);
    const limitsNow = () => ({ minP: st.waterCriteria.minPressureM, maxP: st.waterCriteria.maxPressureM, maxV: speedLimits.max }), pressureLimits = limitsNow();
    const judge = (run) => root.WL.WaterSim.verdict(run, limitsNow());
    const judged = last ? judge(last) : null;
    const sumPat = sim.pattern.reduce((a, b) => a + b, 0);

    const patInputs = sim.pattern.map((v, i) => `<label style="font-size:9.5px;display:flex;flex-direction:column">${String(i).padStart(2, '0')}h<input data-pat="${i}" type="number" step="0.05" value="${v}" style="padding:2px;font-size:10px"/></label>`).join('');
    const lcRows = last ? last.loadCases.map((c) => `<tr><td>${esc(isHi ? root.WL.WaterSim.caseHi(c.name) : c.name)}</td><td>${c.totalLps} L/s</td><td>${c.minP}m</td><td>${c.maxP}m</td><td>${c.maxV}m/s${!/fire/i.test(c.name) && c.maxV > pressureLimits.maxV ? ' ⚠' : ''}</td></tr>`).join('') : '';
    // Drawings often call every tank "T-1": the zone tells them apart, and a click shows the tank on the map
    const nodeOf = new Map(((st.network && st.network.nodes) || []).map((n) => [n.id, n]));
    const zoneOfTank = (id) => { const n = nodeOf.get(id); return n && (n.zone || n.zoneId) ? String(n.zone || n.zoneId) : ''; };
    const tankName = (t) => `${t.label}${zoneOfTank(t.id) ? ` (${zoneOfTank(t.id)})` : ''}`;
    const tankRows = last && last.tankSummary.length ? last.tankSummary.map((t, i) => `<tr class="clickable" data-simtank="${i}"><td>📍 <b>${esc(tankName(t))}</b></td><td>${t.minObs.toFixed(1)}–${t.maxObs.toFixed(1)}m</td><td>${t.shortageHrs ? `<span class="badge err">${t.shortageHrs}h</span>` : '0h'}</td><td>${t.overflowHrs}h</td></tr>`).join('') : '';
    // Tanks that run empty: what they can give against what their people take in a day
    const shortTanks = last && last.mode === 'eps' ? last.tankSummary.filter((t) => t.shortageHrs > 0).sort((a, b) => b.shortageHrs - a.shortageHrs) : [];
    const runsOut = (t) => { const s = root.WL.WaterSim.shortOfWater([t], isHi, false); return s && `, ${esc(s)}`; };
    const shortHtml = shortTanks.slice(0, 5).map((t) => {
      const kl = (v) => (v < 10 ? Number(v.toFixed(1)) : Math.round(v)).toLocaleString(), holds = kl((t.maxLvl - t.minLvl) * t.areaM2), daily = kl(t.dailyOutM3);
      return isHi
        ? `<b>${esc(tankName(t))}</b>: ${t.shortageHrs} ${t.shortageHrs > 1 ? 'घंटों' : 'घंटे'} में पानी कम${runsOut(t)} • टंकी में काम का पानी ${holds} KL${t.dailyOutM3 > 0 ? `, उसके इलाके की दिन की माँग ${daily} KL` : ''}`
        : `<b>${esc(tankName(t))}</b>: short of water in ${t.shortageHrs} h${runsOut(t)} • holds ${holds} KL of usable water${t.dailyOutM3 > 0 ? `, its area takes ${daily} KL a day` : ''}`;
    }).join('<br/>') + (shortTanks.length > 5 ? '<br/>…' : '');
    // Each row stands at its own hour: a click takes the map and the tables to that hour. The first five are shown, the rest with a button
    const atText = (w) => { if (w.hour24 === null) return ''; const two = (h) => `${String(h % 24).padStart(2, '0')}:00`, day = Math.floor(w.step / 24) + 1; return `${day > 1 ? `${isHi ? 'दिन' : 'day'} ${day}, ` : ''}${two(w.hour24)}${w.within ? `-${two(w.hour24 + 1)}` : ''}`; };
    const stepText = (h) => atText({ hour24: h % 24, step: h }), FIRST_SPOTS = 5;
    const spotCard = (title, key, list, cells, note) => (!list.length ? '' : `<div class="card"><div class="card-head"><span>${title}</span></div>${note ? `<div style="font-size:11px;color:var(--text-dim);margin-bottom:4px">${note}</div>` : ''}<div class="tbl-wrap" style="max-height:320px;overflow:auto"><table class="wl-tbl"><tbody>${
      list.map((w, i) => `<tr class="clickable${i >= FIRST_SPOTS ? ' hidden' : ''}" data-spot="${key}" data-i="${i}"><td>📍 ${esc(w.label)}</td>${cells(w)}<td>${atText(w)}</td></tr>`).join('')}</tbody></table></div>${
      list.length > FIRST_SPOTS ? `<button class="btn-tiny" data-allspots="${key}" style="margin-top:5px" title="${isHi ? 'इस सूची की सभी पंक्तियाँ दिखाएँ' : 'Show every row of this list'}">${isHi ? `सभी ${list.length} दिखाएँ` : `Show all ${list.length}`}</button>` : ''}</div>`);
    const badge = (kind, hi, en) => ` <span class="badge ${kind}">${isHi ? hi : en}</span>`;
    // "Weak" only for junctions that are really below the least pressure allowed (0 with fire water running)
    const lowSpots = last ? root.WL.WaterSim.lowPressureSpots(last, pressureLimits) : { below: [], lowest: [] }, isWeak = lowSpots.below.length > 0;
    const onlyFire = isWeak ? lowSpots.below.every((w) => w.fire) : Boolean(last && last.mode === 'ssa' && last.steps[0].fire), leastP = onlyFire ? 0 : pressureLimits.minP;
    const weakTitle = isWeak ? (isHi ? `🔍 ${leastP} m से कम दबाव: ${lowSpots.below.length} जंक्शन (click पर नक्शे में)` : `🔍 Weak Spots (Below ${leastP} m): ${lowSpots.below.length} junction(s) (Click to Zoom)`)
      : (isHi ? `🔍 सबसे कम दबाव वाले जंक्शन: सब ठीक, कोई ${leastP} m से कम नहीं (click पर नक्शे में)` : `🔍 Lowest Pressures: OK, none below ${leastP} m (Click to Zoom)`);
    const weakSpots = isWeak ? lowSpots.below : lowSpots.lowest;
    const weakCells = (w) => `<td><b>${w.pressure.toFixed(2)} m</b>${isWeak ? badge('err', 'कम', 'low') : ''}${w.fire ? ' 🔥' : ''}</td><td>GL ${esc((nodeOf.get(w.id) || {}).elevation ?? '—')}m</td>`;
    const fastFlow = Boolean(judged) && judged.warnings.some((w) => w.velocity), highHead = Boolean(judged) && judged.warnings.some((w) => !w.velocity);
    const overWhat = fastFlow && highHead ? { hi: 'दबाव और बहाव', en: 'pressure and velocity' } : fastFlow ? { hi: 'बहाव', en: 'velocity' } : { hi: 'दबाव', en: 'pressure' };
    const pipeSpots = last ? root.WL.WaterSim.velocitySpots(last, speedLimits) : { high: [], low: [] };
    const pipeCard = (side) => {
      const list = pipeSpots[side], high = side === 'high', lim = high ? speedLimits.max : speedLimits.min, mm = root.WaterLiteSolver.SMALL_PIPE_MM;
      if (!list.length) return '';
      const title = high ? (isHi ? `${lim} m/s से तेज़ बहाव: ${list.length} पाइप (click पर नक्शे में)` : `Faster than ${lim} m/s: ${list.length} pipe(s) (Click to Zoom)`)
        : (isHi ? `${last.mode === 'ssa' ? 'इस स्थिति में' : 'सबसे तेज़ घंटे में भी'} ${lim} m/s से धीमे: Ø${mm} से बड़े ${list.length} पाइप (click पर नक्शे में)` : `Slower than ${lim} m/s ${last.mode === 'ssa' ? 'in this load' : 'even at their fastest'}: ${list.length} pipe(s) above Ø${mm} (Click to Zoom)`);
      const note = high ? '' : isHi ? `सिर्फ़ रात जैसे शांत घंटे में धीमा होना दोष नहीं गिना जाता। Ø${mm} तक के पाइप को छूट है, क्योंकि उससे छोटा पाइप नहीं बिछता।`
        : `Slow flow in a quiet hour alone is not counted. Pipes up to Ø${mm} are exempt, as no smaller size is laid.`;
      return spotCard(`⚠ ${title}`, `pipe-${side}`, list, (w) => `<td>Ø${esc(w.dia)}</td><td><b>${w.velocity.toFixed(2)} m/s</b></td>`, note);
    };
    const overSpots = last ? root.WL.WaterSim.overPressureSpots(last, pressureLimits) : [];
    const overTitle = isHi ? `⚠ ${esc(pressureLimits.maxP)} m से ज़्यादा दबाव: ${overSpots.length} जंक्शन (click पर नक्शे में)` : `⚠ Above ${esc(pressureLimits.maxP)} m: ${overSpots.length} junction(s) (Click to Zoom)`;
    const overCells = (w) => `<td><b>${w.pressure.toFixed(2)} m</b>${badge(root.WaterLiteSolver.overLimit(w.pressure, pressureLimits.maxP) === 'fail' ? 'err' : 'warn', 'ज़्यादा', 'high')}</td>`;

    // Extra and fire demands: each with its own figure, changed or removed here
    const junctionIds = new Set((st.network.nodes || []).filter((n) => n.type === 'junction').map((n) => n.id));
    const lostMark = (x) => (junctionIds.has(x.nodeId) ? '' : ` <span class="badge err" data-loadlost>${isHi ? 'जंक्शन नहीं है' : 'no junction'}</span>`);
    const loadRow = (kind, icon) => (x, i) => `<tr><td>${icon} <b>${esc(x.label || x.nodeId)}</b>${lostMark(x)}</td><td><input data-load="${kind}" data-i="${i}" type="number" min="0.1" max="500" step="0.5" value="${Number(x.lps)}" style="width:70px"/> L/s</td><td><button class="btn-tiny" data-loaddel="${kind}" data-i="${i}">✕</button></td></tr>`;
    const loadRows = sim.extraLoads.map(loadRow('extraLoads', '+')).concat(sim.fireNodes.map(loadRow('fireNodes', '🔥'))).join('');

    const clockOf = (h) => `${String(h).padStart(2, '0')}:00`, peakText = () => { const at = clockOf(root.WL.WaterSim.peakHour(sim.pattern)); return isHi ? `सबसे ज़्यादा मांग वाला घंटा (${at})` : `When most water is drawn (${at})`; };

    host.innerHTML = `
      <div class="card">
        <div class="card-head"><span>⏱️ ${isHi ? 'पानी का चलना देखें (सिमुलेशन)' : 'Hydraulic Simulation'}</span></div>
        <div class="grid-3">
          <label class="field"><span>${isHi ? 'क्या जाँचें' : 'Mode'}</span><select id="t6Mode"><option value="eps" ${sim.mode === 'eps' ? 'selected' : ''}>${isHi ? 'घंटे-दर-घंटे (EPS)' : 'Hour by hour (EPS)'}</option><option value="ssa" ${sim.mode === 'ssa' ? 'selected' : ''}>${isHi ? 'एक क्षण (SSA)' : 'One moment (SSA)'}</option></select></label>
          <label class="field"><span>${isHi ? 'वर्ष' : 'Stage'}</span><select id="t6Stage"><option value="ult" ${sim.stage === 'ult' ? 'selected' : ''}>${isHi ? '+30 साल' : '+30 yr'}</option><option value="inter" ${sim.stage === 'inter' ? 'selected' : ''}>${isHi ? '+15 साल' : '+15 yr'}</option><option value="base" ${sim.stage === 'base' ? 'selected' : ''}>${isHi ? 'आज' : 'Base'}</option></select></label>
          ${sim.mode === 'eps'
            ? `<label class="field"><span>${isHi ? 'कितने घंटे' : 'Duration'}</span><select id="t6Hrs"><option value="24" ${sim.epsHours === 24 ? 'selected' : ''}>24 ${isHi ? 'घंटे' : 'hours'}</option><option value="48" ${sim.epsHours === 48 ? 'selected' : ''}>48 ${isHi ? 'घंटे' : 'hours'}</option><option value="72" ${sim.epsHours === 72 ? 'selected' : ''}>72 ${isHi ? 'घंटे' : 'hours'}</option></select></label>`
            : `<label class="field"><span>${isHi ? 'मांग' : 'Load'}</span><select id="t6SsaLoad"><option value="peak" ${sim.ssaLoad === 'peak' ? 'selected' : ''}>${isHi ? 'पीक' : 'Peak'}</option><option value="avg" ${sim.ssaLoad === 'avg' ? 'selected' : ''}>${isHi ? 'औसत (×1)' : 'Average (×1)'}</option><option value="night" ${sim.ssaLoad === 'night' ? 'selected' : ''}>${isHi ? 'रात' : 'Night'}</option><option value="custom" ${sim.ssaLoad === 'custom' ? 'selected' : ''}>Custom ×${sim.ssaFactor}</option></select></label>`}
        </div>
        <details class="wl-details adv-only">
          <summary>${isHi ? '24 घंटे में मांग का उतार-चढ़ाव (जोड़ = ' : '24h Draw-off Pattern (Sum = '}${sumPat.toFixed(2)} ${Math.abs(sumPat - 24) < 0.2 ? '✔' : '⚠'})</summary>
          <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:3px;margin-top:6px">${patInputs}</div>
          <button id="t6ResetPat" class="btn-tiny" style="margin-top:5px">↻ ${isHi ? 'CPHEEO डिफ़ॉल्ट' : 'CPHEEO default'}</button>
          <button id="t6OpenPat" class="btn-tiny" style="margin-top:5px">🕐 ${isHi ? 'तालिका खोलें' : 'Open table'}</button>
        </details>
        <div class="field-row">
          <button id="t6PickExtra" class="btn-sm">+ ${isHi ? 'अतिरिक्त मांग' : 'Extra Load'} (${sim.extraLoads.length})</button>
          <button id="t6PickFire" class="btn-sm">🔥 ${isHi ? 'आग का पानी' : 'Fire'} (${sim.fireNodes.length})</button>
          ${(sim.extraLoads.length || sim.fireNodes.length) ? `<button id="t6ClearLoads" class="btn-tiny">${isHi ? 'सब हटाएँ' : 'Clear all'}</button>` : ''}
        </div>
        ${loadRows ? `<div class="tbl-wrap"><table class="wl-tbl"><tbody>${loadRows}</tbody></table></div>` : ''}
        ${sim.fireNodes.length && sim.mode === 'eps' ? `<label class="field"><span>🔥 ${isHi ? 'आग का पानी किस घंटे में' : 'Hour of the fire water'}</span><select id="t6FireHour"><option value="">${peakText()}</option>${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${sim.fireHour === h ? 'selected' : ''}>${clockOf(h)}</option>`).join('')}</select></label>` : ''}
        <button id="t6RunSim" class="btn-primary">▶ ${isHi ? 'सिमुलेशन चलाएँ' : 'Run Simulation'}</button>
      </div>
      ${last && !root.WL.State.simulationIsStale() ? `<div id="t6Verdict" class="callout ${!judged.pass ? 'err' : judged.warnings.length ? 'warn' : 'ok'}"><b>${!judged.pass ? (isHi ? '✖ फ़ेल' : '✖ Fails') : judged.warnings.length
        ? (isHi ? `✔ पास, चेतावनी के साथ: कम से कम दबाव और टंकियाँ ठीक हैं, पर कहीं ${overWhat.hi} सीमा से ऊपर है।` : `✔ Passes with a warning: the least pressure and the tanks are right, but some ${overWhat.en} is above the limit.`)
        : (isHi ? '✔ पास — दबाव और टंकियाँ सीमा में हैं।' : '✔ Passes: pressures and tanks are within the limits.')}</b>${judged.reasons.map((r) => `<br/>• ${esc(isHi ? r.hi : r.en)}`).join('')}${judged.warnings.map((r) => `<br/>⚠ ${esc(isHi ? r.hi : r.en)}`).join('')}</div>` : ''}
      ${last ? `
        <div id="t6Stale" class="callout warn hidden">⚠ ${isHi
          ? 'यह नतीजा पुराना है: सिमुलेशन के बाद नेटवर्क या ऊपर की सेटिंग बदली है। नीचे के अंक बदलाव से पहले के हैं; सिमुलेशन दोबारा चलाएँ।'
          : 'These results are out of date: the network or the settings above were changed after the run. The figures below are from before the change; run the simulation again.'}</div>
        ${last.mode === 'eps' ? `<div class="card">
          <div class="field-row">
            <button id="t6PlayBtn" class="btn-sm">${sim.playing ? (isHi ? '⏸ रोकें' : '⏸ Pause') : (isHi ? '▶ चलाएँ' : '▶ Play')}</button>
            <input id="t6Slider" type="range" min="0" max="${last.steps.length - 1}" value="${sim.currentHour}" style="flex:1"/>
            <span id="t6HrLbl" class="badge info">${stepText(sim.currentHour)}</span>
          </div>
          <div id="t6Dry" class="callout warn hidden"></div>
          ${root.WL.WaterSim.buildSimChartSVG(last, st.waterCriteria.minPressureM)}
          ${shortHtml ? `<div class="callout warn">🚱 ${isHi ? 'खाली होने वाली टंकियाँ: क्षमता जाँचें/बढ़ाएँ, या भरने के घंटे बढ़ाएँ।' : 'Tanks that run empty: check or raise their capacity, or fill them for longer.'}<br/>${shortHtml}</div>` : ''}
          ${tankRows ? `<div class="tbl-wrap"><table class="wl-tbl"><thead><tr><th>${isHi ? 'टंकी' : 'OHT'}</th><th>${isHi ? 'जलस्तर' : 'Level Range'}</th><th>${isHi ? 'पानी कम' : 'Short'}</th><th>${isHi ? 'भरकर बही' : 'Overflow'}</th></tr></thead><tbody>${tankRows}</tbody></table></div>` : ''}
        </div>` : ''}
        ${vfdTable(last, st.network, isHi)}
        <div class="card">
          <div class="card-head"><span>📋 ${isHi ? 'औसत, पीक और रात की जाँच' : 'Design Load Cases'}</span></div>
          <div class="tbl-wrap"><table class="wl-tbl"><thead><tr><th>${isHi ? 'स्थिति' : 'Case'}</th><th>${isHi ? 'बहाव' : 'Flow'}</th><th>${isHi ? 'न्यूनतम दबाव' : 'Min P'}</th><th>${isHi ? 'अधिकतम दबाव' : 'Max P'}</th><th>${isHi ? 'अधिकतम वेग' : 'Max V'}</th></tr></thead><tbody>${lcRows}</tbody></table></div>
        </div>
        ${spotCard(weakTitle, 'weak', weakSpots, weakCells)}
        ${spotCard(overTitle, 'over', overSpots, overCells)}
        ${pipeCard('high')}${pipeCard('low')}` : ''}`;

    // Hours of an old run belong to another network: they are not to be painted on this one. Without drawing the tab again,
    // so that typing the 24 hours of the pattern goes on undisturbed.
    const syncStale = () => {
      if (!last) return;
      const stale = root.WL.State.simulationIsStale(), play = host.querySelector('#t6PlayBtn');
      host.querySelector('#t6Stale').classList.toggle('hidden', !stale);
      const vd = host.querySelector('#t6Verdict'); if (vd) vd.classList.toggle('hidden', stale);
      [play, host.querySelector('#t6Slider')].forEach((el) => { if (el) el.disabled = stale; });
      if (stale && sim.playing) { stopSimPlayback(); if (play) play.textContent = isHi ? '▶ चलाएँ' : '▶ Play'; }
      ctxApi.renderStepTabs();
    };
    syncStale();

    host.querySelector('#t6Mode').addEventListener('change', (e) => { sim.mode = e.target.value; renderTabSimulation(host, ctxApi); });
    host.querySelector('#t6Stage').addEventListener('change', (e) => { sim.stage = e.target.value; syncStale(); });
    const hrs = host.querySelector('#t6Hrs'); if (hrs) hrs.addEventListener('change', (e) => { sim.epsHours = Number(e.target.value); syncStale(); });
    const sl = host.querySelector('#t6SsaLoad'); if (sl) sl.addEventListener('change', (e) => { sim.ssaLoad = e.target.value; syncStale(); });
    host.querySelectorAll('[data-pat]').forEach((el) => el.addEventListener('change', () => {
      const h = Number(el.getAttribute('data-pat')), v = root.WL.UI.readNumber(el, sim.pattern[h], { min: 0, max: 24 });
      if (v !== null) { sim.pattern[h] = v; const auto = host.querySelector('#t6FireHour option'); if (auto) auto.textContent = peakText(); syncStale(); }
    }));
    const fh = host.querySelector('#t6FireHour'); if (fh) fh.addEventListener('change', () => { sim.fireHour = fh.value === '' ? null : Number(fh.value); syncStale(); });
    const op = host.querySelector('#t6OpenPat'); if (op) op.addEventListener('click', () => root.WL.PatternUI.open());
    const rp = host.querySelector('#t6ResetPat'); if (rp) rp.addEventListener('click', () => { sim.pattern = root.WL.State.defaultDrawOffPattern(); renderTabSimulation(host, ctxApi); });
    host.querySelector('#t6PickExtra').addEventListener('click', () => { st.tool = 'pickExtraLoad'; root.WL.UI.toast(isHi ? 'नक्शे पर वह जंक्शन चुनें जहाँ अतिरिक्त मांग है' : 'Click the junction on the map that has the extra demand'); });
    host.querySelector('#t6PickFire').addEventListener('click', () => { st.tool = 'pickFireNode'; root.WL.UI.toast(isHi ? 'नक्शे पर वह जंक्शन चुनें जहाँ आग बुझाने का पानी चाहिए' : 'Click the junction on the map where fire water is taken'); });
    host.querySelectorAll('[data-load]').forEach((el) => el.addEventListener('change', () => {
      const x = sim[el.getAttribute('data-load')][Number(el.getAttribute('data-i'))], v = root.WL.UI.readNumber(el, x.lps, { min: 0.1, max: 500 });
      if (v !== null) { x.lps = v; syncStale(); }
    }));
    host.querySelectorAll('[data-loaddel]').forEach((b) => b.addEventListener('click', () => { sim[b.getAttribute('data-loaddel')].splice(Number(b.getAttribute('data-i')), 1); renderTabSimulation(host, ctxApi); }));
    const cl = host.querySelector('#t6ClearLoads'); if (cl) cl.addEventListener('click', () => { sim.extraLoads = []; sim.fireNodes = []; sim.fireHour = null; renderTabSimulation(host, ctxApi); });

    host.querySelector('#t6RunSim').addEventListener('click', async () => {
      stopSimPlayback();
      if (Math.abs(sim.pattern.reduce((a, b) => a + b, 0) - 24) >= 0.2) {
        const sum = sim.pattern.reduce((a, b) => a + b, 0);
        const got = await root.WL.UI.ask(isHi ? '⏱️ 24 घंटे के पैटर्न का जोड़ 24 नहीं है' : '⏱️ The 24-hour pattern does not add up to 24',
          isHi ? `जोड़ <b>${sum.toFixed(2)}</b> है, इसलिए दिन की मांग असल की <b>${(sum / 24).toFixed(2)} गुना</b> हो जाएगी।` : `It adds up to <b>${sum.toFixed(2)}</b>, which makes the day's demand <b>${(sum / 24).toFixed(2)} times</b> the real one.`,
          [{ label: isHi ? 'जोड़ 24 करके चलाएँ' : 'Scale to 24 and run', value: 'fix', cls: 'btn-primary' }, { label: isHi ? 'ऐसे ही चलाएँ' : 'Run as it is', value: 'run' }, { label: isHi ? 'रुकें' : 'Cancel', value: null }]);
        if (!got) return;
        if (got === 'fix' && sum > 0) sim.pattern = sim.pattern.map((v) => Number((v * 24 / sum).toFixed(3)));
      }
      const joined = await root.WL.UI.askLooseTanks(isHi, st.network);
      if (!joined) return;
      if (joined === 'join') {
        root.WL.State.bumpNetworkVersion();
        if (root.WL.Canvas && root.WL.Canvas.markSpatialDirty) root.WL.Canvas.markSpatialDirty();
      }
      const due = getForecastAndAlloc(), dueLps = due.alloc ? due.stageMld / 0.0864 : 0, nowLps = (st.network.nodes || []).reduce((q, n) => q + (n.type === 'junction' ? Number(n.demand) || 0 : 0), 0);
      if (dueLps > 0 && !root.WL.State.ownLoads() && Math.abs(nowLps - dueLps) > 0.02 * dueLps) {
        root.WL.UI.toast(isHi ? `⚠ जंक्शनों पर ${nowLps.toFixed(1)} L/s मांग लगी है, आबादी से ${dueLps.toFixed(1)} L/s निकलती है। डिज़ाइन tab में "लोड लागू करें" दबाएँ या डिज़ाइन चलाएँ।` : `⚠ The junctions carry ${nowLps.toFixed(1)} L/s, the population asks for ${dueLps.toFixed(1)} L/s. Press "Apply Loads" in the Design tab or run the design.`, 9000);
      }
      const place = await askMissingTanks(isHi, st);
      if (!place) return;
      // An overhead tank entered as a reservoir would give water without end: its level is worked out only as a tank
      const endless = sim.mode === 'eps' ? (st.network.nodes || []).filter((n) => n.type === 'reservoir' && Number(n.ohtCapKl) > 0 && !n.endless) : [];
      if (endless.length) {
        const names = endless.slice(0, 5).map((n) => `${esc(n.label)} (${esc(n.ohtCapKl)} KL)`).join(', ');
        const got = await root.WL.UI.ask(isHi ? '🚱 इन टंकियों में पानी कभी ख़त्म नहीं होगा' : '🚱 These tanks would never run empty',
          isHi ? `<b>${names}</b> "reservoir" के रूप में दर्ज है, इसलिए इसका जलस्तर नहीं निकलेगा। टंकी मानें तो इसकी क्षमता से हर घंटे का जलस्तर निकलेगा; पानी का दबाव स्तर वही रहेगा।`
            : `<b>${names}</b> is entered as a reservoir, so no water level is worked out. As a tank its level follows from its capacity, hour by hour; the head stays the same.`,
          [{ label: isHi ? 'टंकी मानकर चलाएँ' : 'Run as a tank', value: 'tank', cls: 'btn-primary' }, { label: isHi ? 'लगातार स्रोत ही है' : 'It is an endless source', value: 'source' }, { label: isHi ? 'रुकें' : 'Cancel', value: null }]);
        if (!got) return;
        root.WL.State.snapshotNetwork();
        endless.forEach((n) => {
          if (got === 'source') { n.endless = true; return; }
          const head = Number(n.head ?? n.elevation ?? 0);
          Object.assign(n, { type: 'tank', groundGl: n.groundGl ?? n.elevation });
          root.WL.WaterZoning.setTankCapacity(n, Number(n.ohtCapKl));
          n.elevation = Number((head - n.initialLevel).toFixed(2)); // the same head as before
        });
        root.WL.State.bumpNetworkVersion();
        if (root.WL.Canvas && root.WL.Canvas.markSpatialDirty) root.WL.Canvas.markSpatialDirty();
      }
      root.WL.UI.withBusy(isHi ? 'हाइड्रॉलिक सिमुलेशन (SSA / EPS) चल रहा है…' : 'Running Hydraulic Simulation (SSA / EPS)…', async () => {
        let autoPlacedOhts = 0;
        const hasSrcBeforeSim = (st.network && st.network.nodes || []).some((n) => n.type === 'tank' || n.type === 'reservoir');
        if (!hasSrcBeforeSim || place === 'place') {
          if (st.zoning && Array.isArray(st.zoning.suggestedOhts) && st.zoning.suggestedOhts.length && root.WL.WaterZoning) {
            root.WL.State.snapshotNetwork();
            root.WL.WaterZoning.applyZoningToNetwork(st.network, st.zoning, true);
            autoPlacedOhts = st.zoning.suggestedOhts.length;
            root.WL.State.bumpNetworkVersion();
            if (root.WL.Canvas && root.WL.Canvas.markSpatialDirty) root.WL.Canvas.markSpatialDirty();
          } else {
            root.WL.UI.toast(isHi
              ? '⚠ नेटवर्क में कोई OHT / स्रोत नहीं है — पहले Tab ④ (ज़ोनिंग) में "प्रस्तावित OHT लगाएँ" या Tab ② में स्रोत जोड़ें।'
              : '⚠ No OHT / Source in network — place Proposed OHTs in Tab ④ (Zoning) or add a source in Tab ② first.', 4500);
            return;
          }
        }
        const lf = st.population.lastForecast;
        // The loads on the junctions may already be those of the base or the +15 year stage
        const scale = root.WL.Population.stageRatios(lf, root.WL.Population.loadedStage(st.population), { base: 0.65, inter: 0.82 })[sim.stage] || 1.0;
        const res = await ctxApi.runEngine('simulate_water', {
          mode: sim.mode, stageScale: scale, peakFactor: st.waterCriteria.peakFactor, ssaLoad: sim.ssaLoad, ssaFactor: sim.ssaFactor,
          epsHours: sim.epsHours, criteria: st.waterCriteria, pattern: sim.pattern, fillHours: st.waterCriteria.ohtFillHours,
          extraLoads: sim.extraLoads, fireNodes: sim.fireNodes, fireStartHour: sim.fireHour
        });
        if (!res.ok) {
          root.WL.UI.toast(`⚠ ${isHi ? 'सिमुलेशन नहीं चला' : 'Simulation did not run'}: ${res.error || ''}`, 7000);
          return;
        }
        root.WL.State.setSimulation(res);
        sim.currentHour = 0;
        st.results = res.steps[0].res;
        st.stepDone.simulation = true;
        ctxApi.setViewMode('design');
        ctxApi.renderCanvasAndDrawer();
        renderTabSimulation(host, ctxApi);
        const v = judge(res), chip = document.getElementById('hudStatusPill');
        if (chip) { chip.className = `badge ${!v.pass ? 'err' : v.warnings.length ? 'warn' : 'ok'}`; chip.title = v.pass && v.warnings.length ? (isHi ? v.warnings[0].hi : v.warnings[0].en) : ''; chip.textContent = v.pass ? (v.warnings.length ? (v.warnings.every((w) => w.velocity) ? (isHi ? 'सिमुलेशन पास • ⚠ बहाव तेज़' : 'Simulation passes • ⚠ high velocity') : isHi ? 'सिमुलेशन पास • ⚠ दबाव ज़्यादा' : 'Simulation passes • ⚠ high pressure') : isHi ? 'सिमुलेशन पास' : 'Simulation passes') : (isHi ? 'सिमुलेशन फ़ेल' : 'Simulation fails'); }
        root.WL.UI.toast((v.pass ? (isHi ? '✔ सिमुलेशन पास' : '✔ Simulation passes') + (v.warnings.length ? ` • ⚠ ${isHi ? v.warnings[0].hi : v.warnings[0].en}` : '') : (isHi ? `✖ सिमुलेशन फ़ेल: ${v.reasons[0].hi}` : `✖ Simulation fails: ${v.reasons[0].en}`)) + (autoPlacedOhts ? ` • 🏗️ ${autoPlacedOhts} OHT auto-placed` : '')
          + (res.fireHour != null ? (isHi ? ` • 🔥 अग्नि माँग ${res.fireHour}:00 बजे${sim.fireHour === null ? ' (पीक)' : ''}` : ` • 🔥 fire at ${res.fireHour}:00${sim.fireHour === null ? ' (peak)' : ''}`) : '')
          + (res.dryHours ? (isHi ? ' • ⚠ टंकी में पानी कम पड़े, तो उस पूरे घंटे की आपूर्ति बंद मानी गई है' : ' • ⚠ supply is cut for the whole hour in which a tank is short of water') : '')
          + (res.failedHours ? (isHi ? ` • ⚠ ${res.failedHours} घंटों की गणना नहीं हो सकी` : ` • ⚠ ${res.failedHours} hour(s) could not be solved`) : ''), !v.pass || v.warnings.length ? 8000 : 3200);
      });
    });

    // The hour on the map: which tanks are empty in it and how many junctions get no water
    const showDry = (h) => {
      const el = host.querySelector('#t6Dry'), step = last && last.steps[h];
      if (!el || !step) return;
      const dry = step.tanks.filter((t) => t.dry), res = step.res;
      const cut = res.ok ? Object.keys(res.nodeResults).filter((id) => res.nodeResults[id].connected === false && (nodeOf.get(id) || {}).type === 'junction').length : 0;
      el.classList.toggle('hidden', !dry.length);
      const names = dry.slice(0, 4).map((t) => esc(tankName(t))).join(', ') + (dry.length > 4 ? ' …' : ''), at = `${String(h).padStart(2, '0')}:00`;
      el.innerHTML = isHi
        ? `🚱 ${at} पर खाली: <b>${names}</b>। ${cut.toLocaleString()} जंक्शन तक पानी नहीं पहुँचता (नक्शे पर स्लेटी, टूटी रेखा)।`
        : `🚱 Empty at ${at}: <b>${names}</b>. No water at ${cut.toLocaleString()} junction(s) (grey, broken lines on the map).`;
    };
    host.querySelectorAll('[data-simtank]').forEach((tr) => tr.addEventListener('click', () => {
      const t = last.tankSummary[Number(tr.getAttribute('data-simtank'))], nd = t && nodeOf.get(t.id);
      if (nd && root.WL.Canvas && root.WL.Canvas.focusFeature) root.WL.Canvas.focusFeature('node', nd.id);
    }));

    const slider = host.querySelector('#t6Slider');
    let goToHour = null; // to the hour of a row of the lists below
    if (slider && last) {
      showDry(sim.currentHour);
      const setHr = (h) => {
        showDry(h);
        sim.currentHour = h;
        st.results = last.steps[h].res;
        const lbl = host.querySelector('#t6HrLbl');
        if (lbl) lbl.textContent = stepText(h);
        // A mark that was put for another hour does not belong to this one
        const mark = st.activePin && st.activePin.rawProblem;
        if (mark && Number.isFinite(mark.simStep) && mark.simStep !== h && root.WL.Canvas.clearActivePin) root.WL.Canvas.clearActivePin();
        ctxApi.renderCanvasAndDrawer();
      };
      goToHour = (h) => { if (sim.playing) host.querySelector('#t6PlayBtn').click(); slider.value = h; setHr(h); };
      slider.addEventListener('input', (e) => setHr(Number(e.target.value)));
      host.querySelector('#t6PlayBtn').addEventListener('click', () => {
        sim.playing = !sim.playing;
        if (simPlayTimer) { clearInterval(simPlayTimer); simPlayTimer = null; }
        if (sim.playing) {
          simPlayTimer = setInterval(() => {
            const curSt = S();
            if (!curSt || !curSt.sim || !curSt.sim.playing || curSt.sim.lastRun !== last || curSt.activeTab !== 'simulation' || !slider.isConnected) {
              stopSimPlayback();
              return;
            }
            const nxt = (sim.currentHour + 1) % last.steps.length;
            slider.value = nxt;
            setHr(nxt);
          }, 420);
        }
        host.querySelector('#t6PlayBtn').textContent = sim.playing ? (isHi ? '⏸ रोकें' : '⏸ Pause') : (isHi ? '▶ चलाएँ' : '▶ Play');
      });
    }

    // A warning only for a pressure outside the limits; one within them is just shown on the map
    const showPressure = (w) => {
      const nd = w && (st.network.nodes || []).find((n) => n.id === w.id), map = root.WL.Canvas;
      if (!nd || !map) return;
      const side = root.WL.WaterSim.pressureSide(w.pressure, pressureLimits, w.fire);
      if (!side) { map.focusFeature('node', nd.id); return; }
      map.focusProblem({
        kind: side === 'low' ? 'low_pressure' : 'high_pressure',
        severity: side === 'low' || root.WaterLiteSolver.overLimit(w.pressure, pressureLimits.maxP) === 'fail' ? 'error' : 'warn',
        id: nd.id, nodeId: nd.id, label: nd.label || w.label, x: nd.x, y: nd.y,
        pressure: w.pressure, gl: nd.elevation, at: atText(w), simStep: w.step,
        minPressureM: w.fire ? 0 : pressureLimits.minP, maxPressureM: pressureLimits.maxP
      });
    };
    const showPipe = (w, side) => {
      if (!w || !root.WL.Canvas || !(st.network.links || []).some((l) => l.id === w.id)) return;
      root.WL.Canvas.focusProblem({ kind: `${side}_velocity`, severity: 'warn', id: w.id, linkId: w.id, label: w.label, velocity: w.velocity, at: atText(w), simStep: w.step, limitMs: side === 'high' ? speedLimits.max : speedLimits.min });
    };
    const spotLists = { weak: [weakSpots, showPressure], over: [overSpots, showPressure], 'pipe-high': [pipeSpots.high, (w) => showPipe(w, 'high')], 'pipe-low': [pipeSpots.low, (w) => showPipe(w, 'low')] };
    host.querySelectorAll('[data-spot]').forEach((tr) => tr.addEventListener('click', () => {
      const [list, show] = spotLists[tr.getAttribute('data-spot')], w = list[Number(tr.getAttribute('data-i'))];
      if (!w) return;
      if (goToHour) goToHour(w.step);
      show(w);
    }));
    host.querySelectorAll('[data-allspots]').forEach((b) => b.addEventListener('click', () => {
      host.querySelectorAll(`[data-spot="${b.getAttribute('data-allspots')}"]`).forEach((tr) => tr.classList.remove('hidden'));
      b.remove();
    }));
  }

  // =========================================================================
  // TAB 7: INTZE TANK STRUCTURAL DESIGN (IS 3370 / IS 1893 / UPJN) + 4 LIVE SHEETS
  // =========================================================================
  /** The steps by which a proposed tank got its capacity, in a window; the same can be kept as a file. */
  function showCapacity(tk, isHi) {
    const st = S(), UI = root.WL.UI, tr = (hi, en) => (isHi ? hi : en), r = root.WL.WaterZoning.capacityStatement(st.network, st.zoning, tk);
    const title = `🧮 ${tk.label}: ${tr('क्षमता का हिसाब', 'capacity worked out')}`;
    if (r.missing) {
      UI.openModal(title, `<div class="callout warn">⚠ ${r.missing === 'zone' ? tr('यह टंकी किसी ज़ोन में नहीं है। इसे पाइप से जोड़ें और ज़ोनिंग चलाएँ।', 'This tank lies in no zone. Join it by a pipe and run the zoning.')
        : tr('क्षमता ज़ोन की मांग से निकलती है। पहले ज़ोनिंग tab में ज़ोनिंग चलाएँ।', 'The capacity follows from the demand of the zone. Run the zoning first.')}</div>`, [{ label: tr('बंद करें', 'Close'), cls: 'btn', onClick: UI.closeModal }]);
      return;
    }
    if (root.WL.Population) root.WL.Population.projectForecast(st);
    UI.openModal(title, capacityHtml(r, isHi), [
      { label: tr('💾 सहेजें', '💾 Save'), cls: 'btn-primary', onClick: () => UI.downloadText(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(tk.label)}</title><style>body{font-family:Arial,sans-serif;margin:24px;max-width:820px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #888;padding:6px 8px;text-align:left}.callout{margin-top:12px}</style></head><body><h2>${esc(tk.label)}: Capacity worked out</h2><p>${esc(st.projectName || '')}</p>${capacityHtml(r, false)}</body></html>`, `${UI.safeSlug(`${st.projectName}-${tk.label}`)}-capacity.html`, 'text/html') },
      { label: tr('बंद करें', 'Close'), cls: 'btn', onClick: UI.closeModal }
    ]);
  }

  /** The table of the steps: on the screen in the language of the app, in the saved file in English. */
  function capacityHtml(r, isHi) {
    const tr = (hi, en) => (isHi ? hi : en), num = (v) => (Math.round(v * 10) / 10).toLocaleString('en-IN', { maximumFractionDigits: Math.abs(v) < 100 ? 1 : 0 });
    const unit = (u) => (u === 'KL/d' ? tr('KL/दिन', 'KL/day') : u);
    const rows = r.steps.map((s) => `<tr${s.sum ? ' style="font-weight:700"' : ''}><td>${esc(isHi ? s.hi : s.en)}</td><td>${esc(s.calc)}</td><td style="text-align:right;white-space:nowrap">${num(s.value)} ${unit(s.unit)}</td></tr>`).join('');
    const verdict = r.entered
      ? r.short > 0 ? tr(`⚠ आपकी भरी क्षमता ${num(r.given)} KL है, ज़रूरत ${num(r.due)} KL से ${num(r.short)} KL (${num(100 * r.short / r.due)}%) कम।`, `⚠ The capacity you entered is ${num(r.given)} KL, ${num(r.short)} KL (${num(100 * r.short / r.due)}%) less than the ${num(r.due)} KL needed.`)
        : tr(`✔ आपकी भरी क्षमता ${num(r.given)} KL है, जो काफ़ी है।`, `✔ The capacity you entered is ${num(r.given)} KL, which is enough.`)
      : tr(`इस टंकी की क्षमता: ${num(r.given)} KL`, `Capacity of this tank: ${num(r.given)} KL`);
    const why = r.balancePct > 33
      ? tr(`संतुलन के लिए ${num(r.sharePct)}%: भरने के घंटों और दिन भर के उतार-चढ़ाव से इतना ही निकलता है, जो कम से कम रखे जाने वाले 33% से ज़्यादा है।`, `${num(r.sharePct)}% for balancing: that is what the filling hours and the draw-off of the day ask for, more than the least of 33%.`)
      : tr(`संतुलन के लिए 33%: भरने के घंटों और दिन भर के उतार-चढ़ाव से ${num(r.balancePct)}% निकलता है, पर कम से कम 33% रखा जाता है।`, `33% for balancing: the filling hours and the draw-off of the day ask for ${num(r.balancePct)}%, but 33% is the least.`);
    const old = r.outdated || root.WL.State.zoningIsStale() ? `<div class="callout warn" style="margin-bottom:6px">⚠ ${tr('ज़ोनिंग के बाद आबादी, LPCD, हानि या कोई सेटिंग बदली है। नीचे का हिसाब पुराने मान का है; ज़ोनिंग दोबारा चलाएँ।', 'The population, LPCD, losses or a setting was changed after the zoning. The working below is of the earlier values: run the zoning again.')}</div>` : '';
    const byOldRule = !old && r.oldRule ? `<div class="callout warn" style="margin-bottom:6px">⚠ ${tr('यह क्षमता पुराने संस्करण के हिसाब से है, जिसमें आग का पानी संतुलन में भी गिना जाता था, इसलिए ज़रूरत से ज़्यादा है। ज़ोनिंग दोबारा चलाएँ।', 'This capacity is by the rule of an older version, which counted the fire water in the balancing storage as well, so it is more than needed. Run the zoning again.')}</div>` : '';
    const table = `<table class="wl-tbl" style="width:100%"><thead><tr><th>${tr('कदम', 'Step')}</th><th>${tr('हिसाब', 'Working')}</th><th style="text-align:right">${tr('मान', 'Value')}</th></tr></thead><tbody>${rows}</tbody></table>`;
    return `${old}${byOldRule}<div style="font-size:12px;margin-bottom:6px">${tr('ज़ोन', 'Zone')}: <b>${esc(r.zone)}</b></div>${table}<div class="callout ${r.entered && r.short > 0 ? 'warn' : ''}" style="margin-top:8px"><b>${verdict}</b><br/>${why}</div>`;
  }

  function renderTabTank(host, ctxApi) {
    const st = S();
    const iz = st.intze;
    const isHi = st.lang === 'hi';
    if (!Array.isArray(iz.customTanks)) iz.customTanks = [];

    // Gather ALL unique sources/OHTs (Existing + Proposed + Custom Standalone)
    const tankList = [];
    const placedSourceZones = new Set();
    const zoneById = new Map(((st.zoning && st.zoning.zones) || []).map((z) => [z.zoneId, z]));
    const netNodes = (st.network && st.network.nodes) || [];
    netNodes.forEach((n) => {
      if (n.type !== 'tank' && n.type !== 'reservoir') return;
      if (n.zone) placedSourceZones.add(n.zone);
      const zMatch = n.zone ? zoneById.get(n.zone) : null;
      const isProposed = Boolean(n.isSuggested || n.isExisting === false || (n.isExisting !== true && /^prop/i.test(n.label || '')));
      const cleanLbl = String(n.label || n.id).replace(/^Proposed\s+/i, '').replace(/^Prop-/i, '');
      const capKl = n.ohtCapKl || (zMatch ? zMatch.ohtKl : 500);
      const stagingM = n.stagingM || (zMatch ? zMatch.stagingM : 16), locked = (what) => !root.WL.WaterDesign.isBuiltTank(n) && root.WL.WaterZoning.isTankLocked(n, what);
      tankList.push({
        id: n.id,
        label: isProposed ? `Proposed ${cleanLbl}` : cleanLbl,
        kind: isProposed ? 'Proposed' : 'Existing',
        zone: n.zone || '',
        capKl,
        stagingM,
        capLocked: locked('capacity'),
        stgLocked: locked('staging')
      });
    });
    if (st.zoning && Array.isArray(st.zoning.zones)) {
      st.zoning.zones.forEach((z) => {
        if (z.hasExistingSrc || placedSourceZones.has(z.zoneId)) return;
        const already = tankList.some((t) => t.zone === z.zoneId || t.label.includes(z.zoneId));
        if (!already) {
          tankList.push({
            id: `OHT_${z.zoneId}`,
            label: `Proposed OHT (${z.zoneId})`,
            kind: 'Proposed',
            zone: z.zoneId,
            capKl: z.ohtKl,
            stagingM: z.stagingM
          });
        }
      });
    }
    iz.customTanks.forEach((ct) => tankList.push(ct));
    if (!tankList.length) tankList.push({ id: 'OHT_1', label: 'Proposed OHT-1', kind: 'Proposed', zone: 'OZ-1', capKl: 500, stagingM: 16 });
    tankList.sort((a, b) => String(a.zone || 'ZZ').localeCompare(String(b.zone || 'ZZ'), undefined, { numeric: true }));
    if (!activeIntzeTankId || !tankList.some((t) => t.id === activeIntzeTankId)) activeIntzeTankId = tankList[0].id;

    const exCnt = tankList.filter((t) => t.kind === 'Existing').length;
    const prCnt = tankList.length - exCnt;
    const sbcMap = root.WL.Intze.parseSbcOverrides(iz.tankSbcOverrides);
    const activeDes = iz.designedTanks[activeIntzeTankId];
    // Pipes for what flows in the network, where that is known and asks for other sizes than the capacity. While there is no
    // up-to-date design (also after a project is opened again) a tank keeps the sizes it was drawn with
    const lr = st.design && st.design.results && !root.WL.State.designIsStale() ? st.design.results.linkResults : null;
    const flows = lr ? root.WL.WaterZoning.tankFlows(st.network, lr) : null;
    const pipesOf = (tk) => {
      const des = iz.designedTanks[tk.id];
      if (!flows) return des && des.madeFrom ? JSON.parse(des.madeFrom).pipes : undefined;
      const sizes = (f) => { const p = root.WL.Intze.sizeTankPipes(tk.capKl, f); return { inletMm: p.inletMm, outletMm: p.outletMm, overflowMm: p.overflowMm, scourMm: p.scourMm }; };
      const own = sizes(flows.get(tk.id)), plain = sizes(null);
      return Object.keys(own).some((k) => own[k] !== plain[k]) ? own : undefined;
    };
    // The inputs a tank is designed with; kept in the design, so a later change shows it is out of date
    const designInputs = (tk) => ({
      tankName: tk.label, capacityKl: tk.capKl, stagingM: tk.stagingM,
      seismicZone: iz.seismicZone, sbcKpa: sbcMap[tk.label.toLowerCase()] || iz.sbcKpa, soilType: iz.soilType,
      windSpeedMs: iz.windSpeedMs, foundingDepthM: iz.foundingDepthM,
      freeboardM: iz.freeboardM || 0.30, enforceCpheeoSwd: true,
      autoRaiseFreeboard: iz.autoRaiseFreeboard !== false,
      tankGrade: iz.tankGrade, foundGrade: iz.foundGrade || 'M25', steelGrade: iz.steelGrade || 'Fe500D', pipes: pipesOf(tk)
    });
    const tankState = (tk) => {
      const des = tk && iz.designedTanks[tk.id];
      if (!des) return 'pending';
      if (des.madeFrom !== JSON.stringify(designInputs(tk))) return 'old';
      return root.WL.Intze.failedChecks(des).length ? 'fail' : 'ok';
    };
    const STATE_BADGE = {
      pending: `<span class="badge">${isHi ? 'बाकी' : 'Pending'}</span>`,
      old: `<span class="badge warn">${isHi ? '↻ दोबारा चलाएँ' : '↻ Run again'}</span>`,
      fail: `<span class="badge err">${isHi ? '✖ फ़ेल' : '✖ Fails'}</span>`,
      ok: `<span class="badge ok">${isHi ? '✔ पास' : '✔ Passes'}</span>`
    };
    const activeState = tankState(tankList.find((t) => t.id === activeIntzeTankId));
    const toDesign = tankList.filter((t) => t.kind !== 'Existing' && ['pending', 'old'].includes(tankState(t)));

    const tankRows = tankList.map((tk) => {
      const kindBadge = tk.kind === 'Existing'
        ? '<span class="badge ok">Existing</span>'
        : tk.kind === 'Custom'
          ? '<span class="badge info">Custom</span>'
          : '<span class="badge warn">Proposed</span>';
      return `<tr class="${tk.id === activeIntzeTankId ? 'sel' : ''}">
        <td><b>${esc(tk.label)}</b><br/>${kindBadge}${tk.zone ? ` <span class="badge info">${esc(tk.zone)}</span>` : ''}</td>
        <td>${esc(tk.capKl)} KL${tk.capLocked ? ` <span title="${isHi ? 'क्षमता लॉक है (नेटवर्क tab)' : 'The capacity is locked (Network tab)'}">🔒</span>` : ''}<br/>${esc(tk.stagingM)} m${tk.stgLocked ? ` <span title="${isHi ? 'स्टेजिंग लॉक है (नेटवर्क tab)' : 'The staging is locked (Network tab)'}">🔒</span>` : ''}</td>
        <td>${STATE_BADGE[tankState(tk)]}<br/><button class="btn-primary" style="padding:2px 7px;font-size:10.5px;margin-top:3px" data-designtk="${esc(tk.id)}">${isHi ? 'डिज़ाइन' : 'Design'}</button>${tk.kind === 'Proposed' ? ` <button class="btn-tiny" style="margin-top:3px" data-captk="${esc(tk.id)}">🧮 ${isHi ? 'हिसाब' : 'Working'}</button>` : ''}</td>
      </tr>`;
    }).join('');

    // Every check with its value, limit and clause; those that fail come first
    const chkRow = (x) => `<tr${x.pass ? '' : ' style="background:rgba(239,68,68,0.12)"'}><td style="white-space:normal">${x.pass ? '✔' : '✖'} ${esc(isHi ? x.hi : x.en)}<div style="font-size:10px;color:#64748b">${esc(x.clause)}</div></td><td>${esc(root.WL.Intze.checkText(x))}</td></tr>`;
    const chkTable = (rows) => `<div class="tbl-wrap" style="max-height:420px"><table class="wl-tbl" style="white-space:normal"><thead><tr><th>${isHi ? 'जाँच और नियम (clause)' : 'Check and clause'}</th><th>${isHi ? 'मान और सीमा' : 'Value and limit'}</th></tr></thead><tbody>${rows.map(chkRow).join('')}</tbody></table></div>`;
    const chkAll = (activeDes && activeDes.checkRows) || [], chkBad = chkAll.filter((x) => !x.pass);

    host.innerHTML = `
      <div class="card" style="border-left:3.5px solid #d97706">
        <div class="card-head">
          <span>🏗️ ${isHi ? 'टैंक का स्वतंत्र डिज़ाइन (Standalone OHT)' : 'Standalone Tank Design (Direct Capacity & Staging)'}</span>
          <span class="badge ok">IS 3370 / 1893</span>
        </div>
        <div class="grid-3">
          <label class="field"><span>${isHi ? 'टैंक नाम' : 'Tank Name'}</span><input id="t7CustName" type="text" value="${esc(iz.standaloneName || 'OHT-1')}" placeholder="e.g. Zone-15"/></label>
          <label class="field"><span>${isHi ? 'क्षमता (KL)' : 'Capacity (KL)'}</span><input id="t7CustCap" type="number" min="50" step="50" value="${iz.standaloneCapKl || 500}"/></label>
          <label class="field"><span>${isHi ? 'स्टेजिंग (m)' : 'Staging (m)'}</span><input id="t7CustStag" type="number" min="8" max="32" step="1" value="${iz.standaloneStagingM || 16}"/></label>
        </div>
        <div class="grid-3" style="margin-top:4px">
          <label class="field"><span>${isHi ? 'भूकंप ज़ोन' : 'Seismic'}</span><select id="t7Seis">${['II', 'III', 'IV', 'V'].map((z) => `<option ${iz.seismicZone === z ? 'selected' : ''}>${z}</option>`).join('')}</select></label>
          <label class="field"><span>${isHi ? 'मिट्टी की क्षमता SBC (kN/m²)' : 'SBC (kN/m²)'}</span><input id="t7Sbc" type="number" value="${iz.sbcKpa}"/></label>
          <label class="field"><span>${isHi ? 'मिट्टी का प्रकार' : 'Soil Type'}</span><select id="t7Soil">${['I', 'II', 'III'].map((z) => `<option ${iz.soilType === z ? 'selected' : ''}>${z}</option>`).join('')}</select></label>
          <label class="field adv-only"><span>${isHi ? 'हवा Vb (m/s)' : 'Wind Vb (m/s)'}</span><input id="t7Wind" type="number" value="${iz.windSpeedMs}"/></label>
          <label class="field adv-only"><span>${isHi ? 'नींव की गहराई (m)' : 'Found. (m)'}</span><input id="t7Found" type="number" step="0.1" value="${iz.foundingDepthM}"/></label>
          <label class="field adv-only"><span>${isHi ? 'ऊपर खाली जगह (m)' : 'Freeboard (m)'}</span><input id="t7Fb" type="number" step="0.05" min="0.20" value="${iz.freeboardM || 0.30}"/></label>
          <label class="field adv-only"><span>${isHi ? 'टंकी का कंक्रीट' : 'Tank Grade'}</span><select id="t7Grade">${['M30', 'M35', 'M40'].map((z) => `<option ${iz.tankGrade === z ? 'selected' : ''}>${z}</option>`).join('')}</select></label>
          <label class="field adv-only"><span>${isHi ? 'नींव का कंक्रीट' : 'Found. Grade'}</span><select id="t7FGrade">${['M25', 'M30'].map((z) => `<option ${(iz.foundGrade || 'M25') === z ? 'selected' : ''}>${z}</option>`).join('')}</select></label>
          <label class="field adv-only"><span>${isHi ? 'सरिया' : 'Steel'}</span><select id="t7Steel">${['Fe500D', 'Fe550D', 'Fe500'].map((z) => `<option ${(iz.steelGrade || 'Fe500D') === z ? 'selected' : ''}>${z}</option>`).join('')}</select></label>
        </div>
        <label class="chk-row" style="margin-top:6px"><input id="t7AutoFb" type="checkbox" ${iz.autoRaiseFreeboard !== false ? 'checked' : ''}/><span>${isHi ? 'स्लॉशिंग वेव (d_max) के अनुसार Freeboard ऑटो-बढ़ाएँ (5 cm स्टेप — IS 1893 Pt 2)' : 'Auto-raise Freeboard to Sloshing Wave d_max (5 cm steps — IS 1893 Pt 2)'}</span></label>
        <button id="t7AddCust" class="btn-primary" style="width:100%;margin-top:6px;padding:7px 10px;font-size:12px">🏗️ ${isHi ? 'टैंक डिज़ाइन करें व 4-शीट A1 ड्रॉइंग बनाएँ' : 'Design Standalone Tank & Generate 4-Sheet A1 Drawings'}</button>
      </div>
      <div class="card">
        <div class="card-head">
          <span>📋 ${isHi ? 'प्रोजेक्ट / डिज़ाइन किए गए OHT' : 'Project / Designed OHTs'}</span>
          <span class="badge info">${tankList.length} OHT (${exCnt} Ex • ${prCnt} New)</span>
        </div>
        <label class="field adv-only" style="margin-bottom:4px"><span>${isHi ? 'किसी टंकी का अलग SBC (जैसे Zone-15=80)' : 'Per-Tank SBC Overrides (e.g. Zone-15=80)'}</span><input id="t7SbcOv" type="text" value="${esc(iz.tankSbcOverrides)}"/></label>
        <div class="tbl-wrap"><table class="wl-tbl"><thead><tr><th>${isHi ? 'टंकी' : 'OHT'}</th><th>${isHi ? 'क्षमता / ऊँचाई' : 'Capacity / staging'}</th><th>${isHi ? 'स्थिति' : 'Status'}</th></tr></thead><tbody>${tankRows}</tbody></table></div>
        ${toDesign.length > 1 ? `<button id="t7All" class="btn" style="width:100%;margin-top:6px">🏗️ ${isHi ? `बाकी ${toDesign.length} टंकियाँ एक साथ डिज़ाइन करें` : `Design the ${toDesign.length} tanks left`}</button>` : ''}
      </div>
      ${activeDes ? `
        ${activeState === 'fail' ? `<div class="callout err"><b>✖ ${isHi ? 'यह टंकी जाँच में फ़ेल है — इससे निर्माण न करें।' : 'This tank fails its checks: do not build from it.'}</b> ${isHi ? 'कारण नीचे हैं। क्षमता घटाएँ, एक की जगह दो टंकियाँ लें, या ऊपर के मान बदलकर दोबारा चलाएँ।' : 'The reasons are below. Take a smaller capacity, two tanks instead of one, or change the values above and run again.'}</div>` : ''}
        ${activeState === 'old' ? `<div class="callout warn">↻ ${isHi ? 'ऊपर के मान बदल चुके हैं; नीचे का डिज़ाइन पुराने मानों का है। "डिज़ाइन" दोबारा दबाएँ।' : 'The values above have changed; the design below is for the earlier ones. Press Design again.'}</div>` : ''}
        <div class="kpi-grid">
          <div class="kpi hi"><div class="kpi-l">${isHi ? 'टंकी' : 'Container'}</div><div class="kpi-v">Ø${activeDes.geometry.D} m</div><div class="kpi-s">SWD ${activeDes.geometry.swd}m • ${activeDes.geometry.actualCapKl} KL</div></div>
          <div class="kpi"><div class="kpi-l">${isHi ? 'कुल कंक्रीट' : 'Total RCC'}</div><div class="kpi-v">${activeDes.totals.totalConcM3} m³</div><div class="kpi-s">${activeDes.geometry.nCols}×Ø${activeDes.geometry.colDiaMm} • PCC ${activeDes.totals.concPcc || 0}</div></div>
          <div class="kpi ok"><div class="kpi-l">${isHi ? 'कुल सरिया' : 'Total Steel'}</div><div class="kpi-v">${activeDes.totals.totalSteelMT} MT</div><div class="kpi-s">${activeDes.totals.steelRatioKgPerM3 || 120} kg/m³ • ${activeDes.bbs.length} Marks</div></div>
        </div>
        <div class="card" style="padding:7px 9px">
          <div style="font-size:10.5px;font-weight:700;margin-bottom:4px;color:#0369a1">🛡️ ${isHi ? 'IS कोड सत्यापन (IS 3370 / 1893 Pt 2 / 875 / 13920)' : 'IS Code Safety Verification'}</div>
          <div style="font-size:11.5px;margin-bottom:4px"><span class="badge ${chkBad.length ? 'warn' : 'ok'}">${chkBad.length ? `✖ ${isHi ? `${chkAll.length} में से ${chkBad.length} फ़ेल` : `${chkBad.length} of ${chkAll.length} fail`}` : `✔ ${isHi ? `सभी ${chkAll.length} पास` : `all ${chkAll.length} pass`}`}</span></div>
          ${chkBad.length ? chkTable(chkBad) : ''}
          <details id="t7Checks"${chkBad.length ? '' : ' open'}><summary style="cursor:pointer;font-size:11px;margin:4px 0">${isHi ? 'हर जाँच: मान, सीमा और नियम' : 'Every check: value, limit and clause'}</summary>${chkTable(chkAll)}</details>
          <div style="font-size:10px;color:#475569;margin-top:4px">
            <b>Governing:</b> Shear ${activeDes.loads.governingShearKn} kN (${activeDes.loads.governingShearCase || 'Seismic/Wind'}) •
            Pipes: In Ø${(activeDes.pipes && activeDes.pipes.inletMm) || 200} / Out Ø${(activeDes.pipes && activeDes.pipes.outletMm) || 250} / OF Ø${(activeDes.pipes && activeDes.pipes.overflowMm) || 250} / SC Ø${(activeDes.pipes && activeDes.pipes.scourMm) || 150} mm
            <span class="t7-pipe-basis">(${activeDes.pipes && activeDes.pipes.byFlow ? (isHi ? 'नेटवर्क के असली बहाव से' : 'from the flows of the network') : (isHi ? 'टंकी की क्षमता से' : 'from the capacity of the tank')})</span>
          </div>
        </div>
        ${activeDes.warnings.length ? `<div class="callout warn">${activeDes.warnings.map((w) => `⚠ ${esc(isHi ? w.hi : w.en)}`).join('<br/>')}</div>` : ''}
        <div class="card">
          <div class="card-head">
            <span>📐 ${isHi ? '4-शीट कंस्ट्रक्शन ड्रॉइंग (DRG-01 से 04)' : '4-Sheet Construction Drawings (DRG-01 to 04)'}</span>
            <button id="t7ZoomSheet" class="btn-tiny">🔍 ${isHi ? 'बड़ा देखें' : 'Full-Screen'}</button>
          </div>
          <div class="seg-pill">
            <button class="${activeIntzeSheet === 'ga' ? 'active' : ''}" data-ish="ga">1. ${isHi ? 'पूरी टंकी व नींव' : 'GA &amp; Raft'}</button>
            <button class="${activeIntzeSheet === 'container' ? 'active' : ''}" data-ish="container">2. ${isHi ? 'टंकी' : 'Tank'}</button>
            <button class="${activeIntzeSheet === 'stair' ? 'active' : ''}" data-ish="stair">3. ${isHi ? 'सीढ़ी' : 'Staircase'}</button>
            <button class="${activeIntzeSheet === 'bbs' ? 'active' : ''}" data-ish="bbs">4. ${isHi ? 'सरिया सूची' : 'BBS'}</button>
          </div>
          <div id="t7SvgPreview" style="cursor:zoom-in;margin-top:5px">${root.WL.Intze.buildSheetSVG(activeDes, activeIntzeSheet)}</div>
          <div class="tool-grid" style="margin-top:6px">
            <button id="t7DlDxf" class="btn-primary">⬇ ${isHi ? '4 sheets का नक्शा (DXF)' : '4-sheet drawing (DXF)'}</button>
            <button id="t7DlBbs" class="btn">📊 ${isHi ? 'सरिया सूची (Excel)' : 'Bar bending schedule (Excel)'}</button>
            <button id="t7DlCalc" class="btn">📄 ${isHi ? 'गणना की रिपोर्ट' : 'Calculation report'}</button>
          </div>
        </div>` : ''}`;

    host.querySelector('#t7Seis').addEventListener('change', (e) => { iz.seismicZone = e.target.value; });
    const bindIz = (sel, key, lim) => { const el = host.querySelector(sel); if (el) el.addEventListener('change', () => { const v = root.WL.UI.readNumber(el, iz[key], lim); if (v !== null) iz[key] = v; }); };
    bindIz('#t7Sbc', 'sbcKpa', { min: 20, max: 2000 });
    host.querySelector('#t7Soil').addEventListener('change', (e) => { iz.soilType = e.target.value; });
    bindIz('#t7Wind', 'windSpeedMs', { min: 10, max: 100 });
    bindIz('#t7Found', 'foundingDepthM', { min: 0.5, max: 20 });
    bindIz('#t7Fb', 'freeboardM', { min: 0.2, max: 3 });
    const afb = host.querySelector('#t7AutoFb'); if (afb) afb.addEventListener('change', (e) => { iz.autoRaiseFreeboard = Boolean(e.target.checked); });
    const gr = host.querySelector('#t7Grade'); if (gr) gr.addEventListener('change', (e) => { iz.tankGrade = e.target.value; });
    const fgr = host.querySelector('#t7FGrade'); if (fgr) fgr.addEventListener('change', (e) => { iz.foundGrade = e.target.value; });
    const stl = host.querySelector('#t7Steel'); if (stl) stl.addEventListener('change', (e) => { iz.steelGrade = e.target.value; });
    const ov = host.querySelector('#t7SbcOv'); if (ov) ov.addEventListener('change', (e) => { iz.tankSbcOverrides = e.target.value; });

    const runDesignForTank = (tk) => {
      activeIntzeTankId = tk.id;
      let des;
      try { des = root.WL.Intze.designIntzeTank(designInputs(tk)); } catch (err) {
        delete iz.designedTanks[tk.id];
        renderTabTank(host, ctxApi);
        root.WL.UI.toast(`⚠ ${tk.label}: ${err.message}`, 9000);
        return false;
      }
      des.madeFrom = JSON.stringify(designInputs(tk));
      iz.designedTanks[tk.id] = des;
      st.stepDone.tank = true;
      root.WL.State.registerOutput({ id: `intze_${tk.id}`, kind: 'INTZE', title: `Intze ${tk.label} (${tk.capKl} KL)`, detail: `${des.totals.totalConcM3}m³ RCC • ${des.totals.totalSteelMT} MT` });
      renderTabTank(host, ctxApi);
      ctxApi.renderStepTabs();
      const failed = root.WL.Intze.failedChecks(des).length;
      if (failed) root.WL.UI.toast(isHi ? `✖ ${tk.label}: ${failed} जाँच में फ़ेल — कारण नीचे देखें` : `✖ ${tk.label}: fails ${failed} check(s), see below`, 8000);
      else root.WL.UI.toast(isHi ? `✔ ${tk.label}: सारी जाँचें पास` : `✔ ${tk.label}: all checks pass`);
      return !failed;
    };
    const allBtn = host.querySelector('#t7All');
    if (allBtn) allBtn.addEventListener('click', () => {
      const bad = toDesign.filter((tk) => !runDesignForTank(tk)).map((tk) => tk.label);
      root.WL.UI.toast(bad.length
        ? (isHi ? `${toDesign.length} में से ${bad.length} टंकियाँ फ़ेल: ${bad.join(', ')}` : `${bad.length} of ${toDesign.length} tanks fail: ${bad.join(', ')}`)
        : (isHi ? `${toDesign.length} टंकियाँ डिज़ाइन हुईं, सब पास` : `${toDesign.length} tanks designed, all pass`), 8000);
    });
    // Values of the tank design: a change shows at once which designs are out of date
    host.querySelectorAll('#t7Seis,#t7Sbc,#t7Soil,#t7Wind,#t7Found,#t7Fb,#t7Grade,#t7FGrade,#t7Steel,#t7AutoFb,#t7SbcOv').forEach((el) =>
      el.addEventListener('change', () => { if (Object.keys(iz.designedTanks).length) renderTabTank(host, ctxApi); }));

    const addCustBtn = host.querySelector('#t7AddCust');
    if (addCustBtn) {
      addCustBtn.addEventListener('click', () => {
        const nm = (host.querySelector('#t7CustName').value || '').trim() || `OHT-${iz.customTanks.length + 1}`;
        const cap = root.WL.UI.readNumber(host.querySelector('#t7CustCap'), iz.standaloneCapKl || 500, { min: 50 });
        const stg = root.WL.UI.readNumber(host.querySelector('#t7CustStag'), iz.standaloneStagingM || 16, { min: root.WL.Intze.STAGING_RANGE_M[0], max: root.WL.Intze.STAGING_RANGE_M[1] });
        if (cap === null || stg === null) return;
        iz.standaloneName = nm;
        iz.standaloneCapKl = cap;
        iz.standaloneStagingM = stg;
        let tk = iz.customTanks.find((x) => x.label.toLowerCase() === nm.toLowerCase());
        if (tk) {
          tk.capKl = cap;
          tk.stagingM = stg;
        } else {
          tk = { id: `CUST_${Date.now()}`, label: nm, kind: 'Custom', zone: 'STANDALONE', capKl: cap, stagingM: stg };
          iz.customTanks.push(tk);
        }
        runDesignForTank(tk);
      });
    }

    host.querySelectorAll('[data-captk]').forEach((btn) => btn.addEventListener('click', () => {
      const tk = tankList.find((t) => t.id === btn.getAttribute('data-captk'));
      if (tk) showCapacity(tk, isHi);
    }));
    host.querySelectorAll('[data-designtk]').forEach((btn) => btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-designtk');
      const tk = tankList.find((x) => x.id === id);
      if (tk) runDesignForTank(tk);
    }));

    host.querySelectorAll('[data-ish]').forEach((b) => b.addEventListener('click', () => {
      activeIntzeSheet = b.getAttribute('data-ish');
      renderTabTank(host, ctxApi);
    }));

    if (activeDes) {
      // A failed or out-of-date design is given out only knowingly, and its file says so
      const mark = activeState === 'fail' ? '-FAILED-CHECKS' : activeState === 'old' ? '-OUT-OF-DATE' : '';
      const guarded = (give) => () => {
        if (!mark) { give(); return; }
        root.WL.UI.openModal(isHi ? '⚠️ यह डिज़ाइन इस्तेमाल लायक नहीं है' : '⚠️ This design is not fit for use',
          `<div style="font-size:13px;line-height:1.55">${activeState === 'fail'
            ? (isHi ? 'टंकी जाँच में फ़ेल है। File के नाम में FAILED-CHECKS लिखा जाएगा।' : 'The tank fails its checks. The file name will say FAILED-CHECKS.')
            : (isHi ? 'मान बदलने के बाद डिज़ाइन दोबारा नहीं चला। File के नाम में OUT-OF-DATE लिखा जाएगा।' : 'The values changed after this design. The file name will say OUT-OF-DATE.')}</div>`,
          [{ label: isHi ? 'रुकें' : 'Cancel', cls: 'btn-primary', onClick: root.WL.UI.closeModal },
            { label: isHi ? 'फिर भी निकालें' : 'Give it anyway', cls: 'btn-danger', onClick: () => { root.WL.UI.closeModal(); give(); } }], { warnGlow: true });
      };
      const doDlDxf = guarded(() => {
        try {
          const dxf = root.WL.Intze.exportIntze4SheetDXF(activeDes);
          if (!dxf) { root.WL.UI.toast('⚠ DXF तैयार नहीं हो सका।'); return; }
          root.WL.UI.downloadText(dxf, `${root.WL.UI.safeSlug(activeDes.tankName)}${mark}-4sheet.dxf`, 'application/dxf');
        } catch (err) { root.WL.UI.toast(`⚠ DXF त्रुटि: ${err.message}`); }
      });
      const doDlBbs = guarded(() => {
        try {
          const bytes = root.WL.Intze.buildIntzeBbsXlsx(activeDes);
          if (!bytes || !bytes.length) { root.WL.UI.toast('⚠ BBS Excel तैयार नहीं हो सका।'); return; }
          root.WL.UI.downloadBytes(bytes, `${root.WL.UI.safeSlug(activeDes.tankName)}${mark}-bbs.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        } catch (err) { root.WL.UI.toast(`⚠ Excel त्रुटि: ${err.message}`); }
      });
      const doDlCalc = guarded(() => {
        try {
          const html = root.WL.Intze.buildCalcReportHtml(activeDes);
          if (!html) { root.WL.UI.toast('⚠ Calc Report तैयार नहीं हो सका।'); return; }
          root.WL.UI.downloadText(html, `${root.WL.UI.safeSlug(activeDes.tankName)}${mark}-calc-report.html`, 'text/html;charset=utf-8');
        } catch (err) { root.WL.UI.toast(`⚠ Report त्रुटि: ${err.message}`); }
      });

      const openFullSheet = () => {
        let zoomPct = 120;
        let curSheet = activeIntzeSheet;
        const renderModal = () => {
          const bodyHtml = `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;flex-wrap:wrap">
              <div class="seg-pill" id="izModTabs">
                <button class="${curSheet === 'ga' ? 'active' : ''}" data-msh="ga">1. DRG-01 Foundation &amp; GA</button>
                <button class="${curSheet === 'container' ? 'active' : ''}" data-msh="container">2. DRG-02 Tank Container</button>
                <button class="${curSheet === 'stair' ? 'active' : ''}" data-msh="stair">3. DRG-03 Staircase</button>
                <button class="${curSheet === 'bbs' ? 'active' : ''}" data-msh="bbs">4. DRG-04 BBS &amp; BOQ</button>
              </div>
              <div class="field-row" style="gap:4px">
                <button type="button" id="izZOut" class="btn-tiny">−</button>
                <span id="izZLbl" class="badge info">${zoomPct}%</span>
                <button type="button" id="izZIn" class="btn-tiny">+</button>
                <button type="button" id="izZFit" class="btn-tiny">100%</button>
                <button type="button" id="izZ200" class="btn-tiny">200%</button>
                <button type="button" id="izZ300" class="btn-tiny">300%</button>
              </div>
            </div>
            <div id="izModScroll" style="overflow:auto;height:72vh;border:1px solid #cbd5e1;border-radius:8px;background:#f1f5f9;padding:8px;cursor:grab">
              <div id="izModInner" style="width:${zoomPct}%;min-width:${Math.round(10.5 * zoomPct)}px;transition:width 0.1s ease">${root.WL.Intze.buildSheetSVG(activeDes, curSheet)}</div>
            </div>`;
          let dragCleanup = null;
          const modalBody = root.WL.UI.openModal(
            `📐 ${activeDes.tankName} (${activeDes.inputs.capKl} KL @ ${activeDes.geometry.stagingM}m) — Construction Drawings`,
            bodyHtml,
            [
              { label: 'Close', cls: 'btn', onClick: root.WL.UI.closeModal },
              { label: '⬇ 4-Sheet DXF', cls: 'btn-primary', onClick: doDlDxf },
              { label: '📊 BBS Excel (.xlsx)', cls: 'btn', onClick: doDlBbs },
              { label: '📄 Calc Report (HTML/PDF)', cls: 'btn', onClick: doDlCalc }
            ],
            { wide: true, onClose: () => { if (dragCleanup) { dragCleanup(); dragCleanup = null; } } }
          );
          if (!modalBody) return;
          modalBody.querySelectorAll('[data-msh]').forEach((b) => b.addEventListener('click', () => {
            curSheet = b.getAttribute('data-msh');
            activeIntzeSheet = curSheet;
            renderModal();
          }));
          const scrollBox = modalBody.querySelector('#izModScroll');
          const inner = modalBody.querySelector('#izModInner');
          const lbl = modalBody.querySelector('#izZLbl');
          const applyZ = (z) => {
            zoomPct = Math.max(80, Math.min(400, Math.round(z)));
            if (inner) {
              inner.style.width = `${zoomPct}%`;
              inner.style.minWidth = `${Math.round(10.5 * zoomPct)}px`;
            }
            if (lbl) lbl.textContent = `${zoomPct}%`;
          };
          modalBody.querySelector('#izZIn').addEventListener('click', () => applyZ(zoomPct + 35));
          modalBody.querySelector('#izZOut').addEventListener('click', () => applyZ(zoomPct - 35));
          modalBody.querySelector('#izZFit').addEventListener('click', () => applyZ(100));
          modalBody.querySelector('#izZ200').addEventListener('click', () => applyZ(200));
          modalBody.querySelector('#izZ300').addEventListener('click', () => applyZ(300));
          if (scrollBox) {
            scrollBox.addEventListener('wheel', (ev) => {
              if (ev.ctrlKey || ev.shiftKey) {
                ev.preventDefault();
                applyZ(zoomPct + (ev.deltaY < 0 ? 25 : -25));
              }
            }, { passive: false });
            let drag = null;
            const onMove = (ev) => {
              if (!drag) return;
              scrollBox.scrollLeft = drag.sl - (ev.clientX - drag.x);
              scrollBox.scrollTop = drag.st - (ev.clientY - drag.y);
            };
            const onUp = () => {
              if (drag) { drag = null; scrollBox.style.cursor = 'grab'; }
            };
            scrollBox.addEventListener('mousedown', (ev) => {
              drag = { x: ev.clientX, y: ev.clientY, sl: scrollBox.scrollLeft, st: scrollBox.scrollTop };
              scrollBox.style.cursor = 'grabbing';
            });
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
            dragCleanup = () => {
              window.removeEventListener('mousemove', onMove);
              window.removeEventListener('mouseup', onUp);
            };
          }
        };
        renderModal();
      };
      host.querySelector('#t7ZoomSheet').addEventListener('click', openFullSheet);
      host.querySelector('#t7SvgPreview').addEventListener('click', openFullSheet);
      host.querySelector('#t7DlDxf').addEventListener('click', doDlDxf);
      host.querySelector('#t7DlBbs').addEventListener('click', doDlBbs);
      host.querySelector('#t7DlCalc').addEventListener('click', doDlCalc);
    }
  }

  // =========================================================================
  // TAB 8: UNIFIED OUTPUTS HUB & EDITABLE UPJN SOR RATE MANAGER
  // =========================================================================
  function renderTabOutputs(host, ctxApi) {
    const st = S();
    const isHi = st.lang === 'hi';
    const sor = st.sor;

    const previewDpr = root.WL.WaterDpr.computeWaterDpr(st.network, root.WL.Population.forecastForState(st), st.zoning, sor, st.projectName, root.WL.State.waterDesignState());

    const tr = (hi, en) => (isHi ? hi : en), desktop = Boolean(root.WL.Universal && root.WL.Universal.isTauri());
    const RL = root.WL.RateList, ownRates_ = RL.ownCount(sor);
    const lakh = (inr) => `₹${(Number(inr || 0) / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 1 })}`;
    const c = previewDpr.costs, parts = [
      [tr('पाइप, जोड़ और बिछाई', 'Pipes, specials and laying'), c.pipeCost], [tr('खुदाई', 'Excavation'), c.excavCost], [tr('सड़क तोड़ना और मरम्मत', 'Road cutting and repair'), c.roadCost],
      [tr('वाल्व और चैंबर', 'Valves and chambers'), c.valvesAndAppurtCost], [tr('घरेलू कनेक्शन', 'House connections'), c.hscCost], [tr('ऊँची टंकियाँ (OHT)', 'Overhead tanks (OHT)'), c.ohtCost],
      [tr('भूमिगत जलाशय (CWR)', 'Ground reservoirs (CWR)'), c.cwrCost], [tr('ट्यूबवेल', 'Tube wells'), c.twCost], [tr('परिसर विकास', 'Site development'), c.siteDevCost],
      [tr('पंप, बिजली और SCADA', 'Pumps, power and SCADA'), c.emCost + c.powerLineCost],
      [tr('GST, आकस्मिकता, सेंटेज आदि', 'GST, contingency, centage etc.'), c.capitalCrores * 1e7 - c.subTotal - c.powerLineCost],
      [tr('5 साल का रखरखाव', '5 years of upkeep (O&M)'), c.om5YrCrores * 1e7 - previewDpr.om.om5YrPowerLakhs * 1e5],
      [tr('5 साल की पंपों की बिजली', '5 years of electricity for the pumps'), previewDpr.om.om5YrPowerLakhs * 1e5]
    ];
    // A tank that is no longer designed has no drawing to list
    const tanks = new Set(Object.keys((st.intze && st.intze.designedTanks) || {}).map((id) => `intze_${id}`));
    const made = st.outputsLog.filter((o) => o.kind !== 'INTZE' || tanks.has(o.id));

    // Rate of every pipe size, those of this project first
    const used = previewDpr.usedDias || [], ownRates = sor.pipeRates || {};
    const pipeRateRows = Object.entries(previewDpr.sor.pipeRates).map(([d, rate]) => ({ d: Number(d), rate }))
      .sort((a, b) => used.includes(b.d) - used.includes(a.d) || a.d - b.d)
      .map(({ d, rate }) => `<tr><td>${d <= 160 ? 'HDPE' : 'DI'} Ø${d} mm</td><td><input data-prate="${d}" type="number" min="1" value="${Number(rate)}" style="width:88px"/></td><td>${used.includes(d) ? `<span class="badge ok">${isHi ? 'इस प्रोजेक्ट में' : 'in this project'}</span>` : ''}${Number(ownRates[d]) > 0 ? ` <span class="badge warn">${isHi ? 'आपकी दर' : 'your rate'}</span>` : ''}</td></tr>`).join('');

    host.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi hi"><div class="kpi-l">${!desktop ? tr('कुल DPR लागत (Form-J)', 'Total DPR Cost (Form-J)') : tr('मोटी लागत (संक्षिप्त DPR)', 'Rough cost (quick DPR)')}</div><div class="kpi-v">₹${previewDpr.costs.grandTotalCrores} Cr</div><div class="kpi-s">${previewDpr.costs.capitalCrores != null ? `Cap ₹${previewDpr.costs.capitalCrores} + O&amp;M ₹${previewDpr.costs.om5YrCrores} Cr` : `₹${previewDpr.costs.grandTotalLakhs} Lakhs`}</div></div>
        <div class="kpi"><div class="kpi-l">${isHi ? 'नेटवर्क लंबाई' : 'Network'}</div><div class="kpi-v">${previewDpr.totalPipeKm || previewDpr.totalLenKm} km</div></div>
      </div>

      ${(previewDpr.notes || []).length ? `<div class="callout warn">${previewDpr.notes.map((n) => `⚠ ${esc(isHi ? n.hi : n.en)}`).join('<br/>')}</div>` : ''}

      <div class="card">
        <div class="card-head"><span>📦 ${isHi ? 'सभी DPR, CAD व GIS आउटपुट (1 क्लिक)' : 'Unified Outputs Hub (1-Click Export)'}</span></div>
        <div class="tool-grid">
          ${desktop ? `<button id="t8FullDpr" class="btn-primary">📑 ${tr('पूरी DPR (Excel, सारी sheets)', 'Full DPR (Excel, every sheet)')}</button>` : ''}
          <button id="t8DprXlsx" class="${desktop ? 'btn' : 'btn-primary'}">📑 ${tr('संक्षिप्त DPR (Excel, 9 sheets)', 'Quick DPR (Excel, 9 sheets)')}</button>
          <button id="t8PlanDxf" class="btn">📐 ${tr('नक्शा (DXF)', 'Design plan (DXF)')}</button>
          <button id="t8GeoPdfBtn" class="btn">🗺️ ${tr('नक्शा (PDF)', 'Design plan (PDF)')}</button>
          <button id="t8LsecBtn" class="btn">📈 ${tr('L-Section देखें / DXF', 'L-Section: view / DXF')}</button>
          <button id="t8HandBtn" class="btn">🧮 ${tr('नेटवर्क का हाथ से हल', 'Network solved by hand')}</button>
          <button id="t8KmlBtn" class="btn">🌍 ${tr('Google Earth (KML / KMZ)…', 'Google Earth (KML / KMZ)…')}</button>
          ${`<button id="t8InpBtn" class="btn">💧 ${tr('EPANET file (.inp)', 'EPANET file (.inp)')}</button>`}
        </div>
        ${`<div style="font-size:11px;color:var(--text-dim);margin-top:6px">${desktop
          ? tr('ऊपर की लागत संक्षिप्त DPR की है। पूरी DPR हर काम का अलग estimate बनाती है, इसलिए उसकी रकम अलग आएगी।', 'The cost above is of the quick DPR. The full DPR estimates every work apart, so its total differs.')
          : tr('सारी sheets वाली पूरी DPR desktop app में बनती है।', 'The full DPR with every sheet is made in the desktop app.')}</div>`}
      </div>

      ${parts.length ? `<div class="card"><div class="card-head"><span>🧮 ${tr('लागत किस काम की कितनी (₹ लाख)', 'What the cost is made of (Rs lakh)')}</span></div>
        <div class="tbl-wrap"><table class="wl-tbl"><tbody>${parts.map(([n, v]) => `<tr><td>${n}</td><td style="text-align:right">${lakh(v)}</td><td style="text-align:right;color:var(--text-dim)">${c.grandTotalInr > 0 ? (100 * v / (c.grandTotalCrores * 1e7)).toFixed(1) : '0.0'}%</td></tr>`).join('')}
        <tr><td><b>${tr('कुल', 'Total')}</b></td><td style="text-align:right"><b>${lakh(c.grandTotalCrores * 1e7)}</b></td><td></td></tr></tbody></table></div></div>` : ''}

      <div class="card">
        <div class="card-head">
          <span>💰 ${tr('इस प्रोजेक्ट की दरें', 'Rates of this project')}</span>
          <span class="badge ${st.customSorLoaded ? 'warn' : 'ok'}">${ownRates_ ? tr(`${ownRates_} दरें बदली हुई`, `${ownRates_} rates changed`) : 'UPJN 2025-26'}</span>
        </div>
        <div class="grid-3">
          ${`<label class="field"><span>${tr('ऊँची टंकी ₹/KL', 'OHT ₹/KL')}</span><input id="sOht" type="number" value="${sor.ohtRatePerKl}"/></label>
          <label class="field"><span>${tr('भूमिगत जलाशय ₹/KL', 'CWR ₹/KL')}</span><input id="sCwr" type="number" value="${sor.cwrRatePerKl}"/></label>`}
          <label class="field"><span>${tr('खुदाई ₹/m³', 'Excavation ₹/m³')}</span><input id="sExc" type="number" value="${sor.excavRateM3}"/></label>
          <label class="field"><span>${tr('घरेलू कनेक्शन ₹/नग', 'House connection ₹/No')}</span><input id="sHsc" type="number" value="${sor.hscUnitRate}"/></label>
          <label class="field"><span>GST %</span><input id="sGst" type="number" value="${sor.gstPct}"/></label>
          <label class="field"><span>${tr('सड़क मरम्मत ₹/m', 'Road repair ₹/m')}</span><input id="sRd" type="number" value="${sor.roadRestorePerM}"/></label>
          ${`<label class="field"><span>${tr('ट्यूबवेल ₹/नग', 'Tube well ₹/No')}</span><input id="sTw" type="number" value="${sor.twUnitRate}"/></label>
          <label class="field"><span>${tr('आकस्मिकता %', 'Contingency %')}</span><input id="sCont" type="number" value="${sor.contingencyPct}"/></label>`}
        </div>
        ${pipeRateRows ? `<div style="font-weight:600;font-size:12px;margin:8px 0 4px">${isHi ? 'पाइप की दर: पाइप + बिछाई, ₹ प्रति मीटर' : 'Pipe rate: supply + laying, ₹ per metre'}</div>
        <div class="tbl-wrap" style="max-height:220px;margin-bottom:8px"><table class="wl-tbl"><tbody>${pipeRateRows}</tbody></table></div>` : ''}
        <div class="field-row">
          ${`<button id="t8ExpSor" class="btn-sm">⬇ ${tr('दर-सूची निकालें (Excel)', 'Export rate list (Excel)')}</button>
          <button id="t8ImpSor" class="btn-sm">⬆ ${tr('दर-सूची भरें (Excel)', 'Import rate list (Excel)')}</button>`}
          <button id="t8ResetSor" class="btn-sm">↻ ${tr('मूल दरें', 'Default rates')}</button>
        </div>
        ${!desktop ? '' : `<div style="font-size:11px;color:var(--text-dim);margin-top:6px">${tr('पूरी DPR में पाइप, GST और निकाली गई Excel की SOR दरें लगती हैं; टंकी, ट्यूबवेल, सड़क और कनेक्शन का वहाँ अपना estimate है और आकस्मिकता ₹50 लाख एकमुश्त है (Excel में बदलें)।', 'The full DPR uses the pipe rates, GST and the schedule rates of the exported Excel; tanks, tube wells, roads and connections have their own estimates there, and contingency is Rs 50 lakh lump sum (change it in Excel).')}</div>`}
      </div>

      ${made.length ? `<div class="card"><div class="card-head"><span>🗂️ ${tr('इस बार बनी files', 'Files made in this session')} (${made.length})</span></div><div class="tbl-wrap"><table class="wl-tbl"><tbody>${made.map((o) => `<tr><td><span class="badge info">${esc(o.kind)}</span></td><td>${esc(o.title)}${(o.notes || []).map((n) => `<div style="font-size:11px;color:var(--warn,#b45309)">⚠ ${esc(isHi ? n.hi : n.en)}</div>`).join('')}</td><td style="color:var(--text-dim);word-break:break-all">${esc(o.detail || o.timestamp)}</td><td>${o.path ? `<button class="btn-tiny" data-open="${esc(o.path)}">${tr('खोलें', 'Open')}</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>` : ''}`;

    const full = host.querySelector('#t8FullDpr');
    if (full) full.addEventListener('click', () => ctxApi.downloadFullDpr());
    host.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', async () => {
      const r = await root.WL.Universal.openWritten(b.getAttribute('data-open'));
      if (!r.ok) root.WL.UI.toast(tr('⚠ File नहीं खुली; वह हटाई या कहीं और रखी गई होगी।', '⚠ The file did not open; it may have been moved or deleted.'), 6000);
    }));
    host.querySelector('#t8DprXlsx').addEventListener('click', () => ctxApi.downloadDpr());
    host.querySelector('#t8PlanDxf').addEventListener('click', () => {
      root.WL.UI.downloadText(root.WL.DxfWriter.exportPlanDXF(st.network, st.results, { zoning: st.zoning }), `${root.WL.UI.safeSlug(st.projectName)}-design.dxf`, 'application/dxf');
      root.WL.State.registerOutput({ id: 'design_dxf', kind: 'DXF', title: 'Network Design DXF', detail: `${(st.network.links || []).length} links` });
      renderTabOutputs(host, ctxApi);
    });
    host.querySelector('#t8GeoPdfBtn').addEventListener('click', () => {
      root.WL.Modals.downloadMapPdf();
      renderTabOutputs(host, ctxApi);
    });
    host.querySelector('#t8LsecBtn').addEventListener('click', () => root.WL.Modals.openLSectionModal());
    host.querySelector('#t8HandBtn').addEventListener('click', () => root.WL.Modals.openHandSolutionModal(() => renderTabOutputs(host, ctxApi)));
    host.querySelector('#t8KmlBtn').addEventListener('click', () => root.WL.Modals.openKmlExportModal());
    const inp = host.querySelector('#t8InpBtn');
    if (inp) inp.addEventListener('click', () => {
      root.WL.Modals.downloadInp();
      root.WL.State.registerOutput({ id: 'epanet_inp', kind: 'INP', title: 'EPANET 2.2 Network (.inp)', detail: `${(st.network.nodes || []).length} nodes` });
      renderTabOutputs(host, ctxApi);
    });

    const bindSor = (id, key) => {
      const el = host.querySelector(id);
      if (el) el.addEventListener('change', () => {
        const v = root.WL.UI.readNumber(el, sor[key], { min: 0 });
        if (v === null) return;
        sor[key] = v;
        root.WL.State.saveCustomSor(sor);
        renderTabOutputs(host, ctxApi);
      });
    };
    bindSor('#sOht', 'ohtRatePerKl'); bindSor('#sCwr', 'cwrRatePerKl'); bindSor('#sExc', 'excavRateM3');
    bindSor('#sHsc', 'hscUnitRate'); bindSor('#sGst', 'gstPct'); bindSor('#sRd', 'roadRestorePerM'); bindSor('#sTw', 'twUnitRate'); bindSor('#sCont', 'contingencyPct');
    host.querySelectorAll('[data-prate]').forEach((el) => el.addEventListener('change', () => {
      const d = el.getAttribute('data-prate'), v = root.WL.UI.readNumber(el, previewDpr.sor.pipeRates[d], { min: 1 });
      if (v === null) return;
      sor.pipeRates = Object.assign({}, sor.pipeRates, { [d]: v });
      root.WL.State.saveCustomSor(sor);
      renderTabOutputs(host, ctxApi);
    }));

    const exp = host.querySelector('#t8ExpSor'), imp = host.querySelector('#t8ImpSor');
    if (exp) exp.addEventListener('click', async () => {
      const file = `${root.WL.UI.safeSlug(st.projectName)}-rates.xlsx`;
      if (desktop) {
        const Full = root.WL.DprFull, ready = !Full.missing(st) && !root.WL.Population.forecastForState(st).noPopulationData;
        const job = { rows: RL.rows(sor, previewDpr.usedDias), own: { schedule: sor.schedule || null }, project: ready ? Full.build(st, root.WL.State.waterDesignState()) : null };
        const r = await root.WL.UI.withBusy(tr('दर-सूची बन रही है…', 'Writing the rate list…'), () => root.WL.Universal.writeWorkbook(job, file, { rates: true }));
        if (r.ok) {
          root.WL.State.registerOutput({ id: 'rates', kind: 'XLSX', title: tr('दर-सूची', 'Rate list'), detail: r.path, path: r.path });
          renderTabOutputs(host, ctxApi);
          root.WL.UI.toast(`✔ ${tr('दर-सूची बनी; पीली पंक्तियाँ इस प्रोजेक्ट में लगी दरें हैं', 'Rate list written; yellow rows are the rates this project uses')}`, 6000);
        } else root.WL.UI.toast(`⚠ ${tr('दर-सूची नहीं बनी', 'The rate list was not written')}: ${r.error}`, 8000);
        return;
      }
      root.WL.UI.downloadBytes(RL.buildShort(sor, previewDpr.usedDias || []), file, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    });
    if (imp) imp.addEventListener('click', () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = '.xlsx';
      inp.addEventListener('change', async () => {
        const file = inp.files && inp.files[0];
        if (!file) return;
        const r = await RL.read(new Uint8Array(await file.arrayBuffer()), sor);
        if (st.sor !== sor) return; // another project was opened meanwhile
        if (!r.ok) {
          root.WL.UI.toast(r.error === 'number' ? tr(`⚠ यह दर संख्या नहीं है, इसलिए कुछ नहीं बदला — ${r.at}`, `⚠ This rate is no number, so nothing was changed — ${r.at}`)
            : r.error === 'header' ? tr('⚠ इसमें दर-सूची नहीं मिली। "दर-सूची निकालें" वाली file चुनें।', '⚠ No rate list in it. Choose a file made with "Export rate list".')
              : tr('⚠ File नहीं पढ़ी जा सकी।', '⚠ The file could not be read.'), 8000);
          return;
        }
        root.WL.State.saveCustomSor(r.sor, true);
        renderTabOutputs(host, ctxApi);
        const left = r.unknown.length ? tr(` ${r.unknown.length} item app में नहीं हैं, छोड़े गए: ${r.unknown.slice(0, 5).join(', ')}`, ` ${r.unknown.length} items are not in the app and were left out: ${r.unknown.slice(0, 5).join(', ')}`) : '';
        root.WL.UI.toast(`✔ ${tr(`दर-सूची भरी गई: ${r.changed} दरें app की मूल दरों से अलग हैं।`, `Rate list imported: ${r.changed} rates differ from the app's own.`)}${left}`, 8000);
      });
      inp.click();
    });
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

  return { renderTabDesign, renderTabSimulation, renderTabTank, renderTabOutputs, capacityHtml };
});
