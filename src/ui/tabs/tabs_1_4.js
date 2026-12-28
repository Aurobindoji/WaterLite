/**
 * WaterLite v3.0 — Left Workbench Sidebar Tabs 1 to 4
 * Tab 1: Project | Tab 2: Network & Repair | Tab 3: Population (6-Method + Wards + Chart) | Tab 4: Zoning (Water OZ/DMA & Sewer Multi-Option)
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Tabs14 = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const S = () => root.WL.State.store;
  const esc = (s) => root.WL.Spatial.escHtml(s);
  let qaCache = { netRef: null, version: -1, gapWarnM: -1, nLen: -1, lLen: -1, qa: null, totalKm: '0.00' };

  function getCachedNetworkQA(net, st) {
    const gapM = (st.waterCriteria && st.waterCriteria.gapWarnM) || 50;
    const ver = st.networkVersion || 0;
    const nLen = (net.nodes || []).length;
    const lLen = (net.links || []).length;
    if (
      qaCache.netRef === net &&
      qaCache.version === ver &&
      qaCache.gapWarnM === gapM &&
      qaCache.nLen === nLen &&
      qaCache.lLen === lLen &&
      qaCache.qa
    ) {
      return qaCache;
    }
    const qa = root.WL.Layout.inspectProblems(net, gapM);
    const totalKm = ((net.links || []).reduce((s, l) => s + root.WL.Spatial.num(l.length, 0), 0) / 1000).toFixed(2);
    qaCache = { netRef: net, version: ver, gapWarnM: gapM, nLen, lLen, qa, totalKm };
    return qaCache;
  }

  /** The saved projects, newest first, each with its date and what can be done with it. */
  async function fillSavedProjects(host, ctxApi) {
    const P = root.WL.Projects, isHi = S().lang === 'hi', box = host.querySelector('#t1SavedList'), foot = host.querySelector('#t1Folder');
    const say = (r, hi, en) => root.WL.UI.toast(r.ok ? (isHi ? hi : en) : (isHi ? `⚠ नहीं हुआ: ${r.error || ''}` : `⚠ Not done: ${r.error || ''}`), r.ok ? 4000 : 8000);
    const draw = (got) => {
      if (!box.isConnected) return;
      const open = S().projectKey;
      box.innerHTML = got.projects.map((p, i) => `
        <div style="display:flex;align-items:center;gap:5px;padding:5px 7px;border-bottom:1px solid var(--border)${p.name === open ? ';background:var(--accent-soft)' : ''}">
          <div style="flex:1;min-width:0"><div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(p.name)}">${p.module === 'sewer' ? '🚰' : p.module ? '💧' : '📄'} ${esc(p.name)}</div>
          <div style="font-size:10.5px;color:var(--text-muted)">${p.savedAt ? esc(new Date(p.savedAt).toLocaleString(isHi ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short' })) : ''}${p.name === open ? (isHi ? ' • खुला है' : ' • open') : ''}</div></div>
          <button class="btn-tiny" data-do="open" data-i="${i}" title="${isHi ? 'यह प्रोजेक्ट खोलें' : 'Open this project'}">${isHi ? 'खोलें' : 'Open'}</button>
          <button class="btn-tiny" data-do="rename" data-i="${i}" title="${isHi ? 'नाम बदलें' : 'Rename'}">✎</button>
          <button class="btn-tiny" data-do="remove" data-i="${i}" title="${isHi ? 'हटाएँ' : 'Remove'}">🗑</button>
        </div>`).join('') || `<div style="padding:8px;font-size:12px;color:var(--text-muted)">${got.error ? (isHi ? `⚠ फ़ोल्डर नहीं खुला (${esc(got.error)})। Drive लगी है या नहीं देखें, या नीचे से दूसरा फ़ोल्डर चुनें।` : `⚠ The folder cannot be read (${esc(got.error)}). See that its drive is connected, or choose another folder below.`) : (isHi ? 'अभी कोई प्रोजेक्ट सेव नहीं है' : 'No saved project yet')}</div>`;
      box.querySelectorAll('[data-do]').forEach((b) => b.addEventListener('click', () => act(b.getAttribute('data-do'), got.projects[Number(b.getAttribute('data-i'))].name)));
      foot.innerHTML = got.folder ? `📂 <span style="word-break:break-all">${esc(got.folder)}</span><div class="field-row" style="margin-top:4px">
        <button id="t1OpenFolder" class="btn-tiny" title="${isHi ? 'Windows में यह फ़ोल्डर खोलें' : 'Show this folder in Windows'}">${isHi ? 'फ़ोल्डर देखें' : 'Show folder'}</button>
        <button id="t1PickFolder" class="btn-tiny" title="${isHi ? 'प्रोजेक्ट किस फ़ोल्डर में रहें, यह चुनें' : 'Choose where projects are kept'}">${isHi ? 'फ़ोल्डर बदलें…' : 'Change folder…'}</button></div>`
        : (isHi ? 'Browser में प्रोजेक्ट app के अंदर रहते हैं; file के लिए "⬇ File में रखें" दबाएँ।' : 'In the browser projects stay inside the app; use "⬇ Save as file" for a file.');
      if (got.folder) {
        foot.querySelector('#t1OpenFolder').addEventListener('click', async () => { const r = await P.openFolder(); if (!r.ok) say(r); });
        foot.querySelector('#t1PickFolder').addEventListener('click', async () => {
          const r = await P.chooseFolder();
          if (!r.ok && !r.error) return; // closed without a choice
          if (r.ok) S().projectKey = null; // the open project is not in the new folder yet
          say(r, `अब प्रोजेक्ट यहाँ रहेंगे: ${r.name}। पुराने फ़ोल्डर की फ़ाइलें वहीं हैं।`, `Projects are now kept in ${r.name}. Files of the last folder stay there.`);
          draw(await P.list());
        });
      }
    };
    const act = async (what, name) => {
      if (what === 'open') { ctxApi.openSavedProject(name); return; }
      if (what === 'remove') {
        const go = await root.WL.UI.ask(isHi ? '🗑 प्रोजेक्ट हटाएँ?' : '🗑 Remove the project?',
          P.isDesktop() ? (isHi ? `<b>${esc(name)}</b> सूची से हटकर उसी फ़ोल्डर के "Deleted" में चला जाएगा, जहाँ से वापस लाया जा सकता है।` : `<b>${esc(name)}</b> leaves the list and goes to "Deleted" in the same folder, from where it can be fetched back.`)
            : (isHi ? `<b>${esc(name)}</b> हमेशा के लिए हट जाएगा।` : `<b>${esc(name)}</b> is removed for good.`),
          [{ label: isHi ? 'रुकें' : 'Cancel', value: false }, { label: isHi ? 'हटाएँ' : 'Remove', cls: 'btn-danger', value: true }]);
        if (!go) return;
        say(await P.remove(name), `"${name}" हटाया गया`, `"${name}" removed`);
      } else {
        const id = 't1NewName';
        let to = name;
        const asked = root.WL.UI.ask(isHi ? '✎ नाम बदलें' : '✎ Rename', `<input id="${id}" type="text" style="width:100%" value="${esc(name)}" />`,
          [{ label: isHi ? 'रुकें' : 'Cancel', value: false }, { label: isHi ? 'बदलें' : 'Rename', cls: 'btn-primary', value: true }]);
        const inp = document.getElementById(id);
        if (inp) { inp.focus(); inp.select(); inp.addEventListener('input', () => { to = inp.value; }); }
        if (!(await asked)) return;
        const r = await P.rename(name, to);
        if (r.same) return;
        if (r.exists) root.WL.UI.toast(isHi ? `⚠ "${r.name}" नाम का प्रोजेक्ट पहले से है` : `⚠ A project named "${r.name}" exists already`, 6000);
        else say(r, `नया नाम: "${r.name}"`, `Renamed to "${r.name}"`);
        ctxApi.updateHeader();
      }
      if (box.isConnected) ctxApi.renderActiveTab();
    };
    if (P.lastList().projects.length) draw(P.lastList());
    draw(await P.list());
  }

  // =========================================================================
  // TAB 1: PROJECT (Save/Open, Samples, DXF/INP/KML Import, Selective Map Export)
  // =========================================================================
  function renderTabProject(host, ctxApi) {
    const st = S();
    const isHi = st.lang === 'hi';

    host.innerHTML = `
      <div class="card">
        <div class="card-head"><span>📁 ${isHi ? 'प्रोजेक्ट प्रबंधन' : 'Project Management'}</span></div>
        <div class="field">
          <span>${isHi ? 'प्रोजेक्ट नाम' : 'Project Name'}</span>
          <input id="t1ProjName" type="text" value="${esc(st.projectName)}" />
        </div>
        <div class="field-row">
          <button id="t1SaveBtn" class="btn-primary">💾 ${isHi ? 'सेव करें' : 'Save'}</button>
          <button id="t1NewBtn" class="btn">📄 ${isHi ? 'नया खाली' : 'New Empty'}</button>
          <button id="t1ExportJsonBtn" class="btn-sm" title="${isHi ? 'पूरा प्रोजेक्ट एक फ़ाइल में: नेटवर्क, आबादी, सीमाएँ, ज़ोनिंग और डिज़ाइन' : 'The whole project in one file: network, population, limits, zoning and design'}">⬇ ${isHi ? 'File में रखें' : 'Save as file'}</button>
          <button id="t1ImportJsonBtn" class="btn-sm">⬆ ${isHi ? 'File से खोलें' : 'Open a file'}</button>
        </div>
        <div class="field">
          <span>${isHi ? 'सेव किए गए प्रोजेक्ट' : 'Saved Projects'}</span>
          <div id="t1SavedList" style="max-height:230px;overflow:auto;border:1px solid var(--border);border-radius:6px"></div>
          <div id="t1Folder" style="font-size:11px;color:var(--text-muted);margin-top:4px"></div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><span>⚡ ${isHi ? 'तैयार सैंपल लोड करें (1 क्लिक)' : 'Load Ready CPHEEO Samples'}</span></div>
        <div class="tool-grid">
          <button id="t1SampWater1" class="btn-sm">💧 ${isHi ? 'पेयजल ग्रैविटी टाउन' : 'Water Gravity Town'}</button>
          <button id="t1SampWater2" class="btn-sm">🏗️ ${isHi ? 'पम्प + OHT डबल ज़ोन' : 'Pumped CWR + OHT'}</button>
          <button id="t1SampSewer" class="btn-sm">🚰 ${isHi ? 'ग्रैविटी सीवर ट्रंक' : 'Gravity Sewer Trunk'}</button>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><span>📥 ${isHi ? 'CAD / GIS इम्पोर्ट व मैप एक्सपोर्ट' : 'CAD / GIS Import & Map Export'}</span></div>
        <button id="t1U4Btn" class="btn-primary" style="width:100%;margin-bottom:6px;font-weight:700">📐 ${isHi ? 'नक्शे से नेटवर्क निकालें (PDF / DXF)…' : 'Read the network from a drawing (PDF / DXF)…'}</button>
        <div id="t1U4Status" style="font-size:11px;padding:4px 8px;border-radius:5px;margin-bottom:8px;background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.35);color:var(--text-muted)">⚡ ${isHi ? 'नक्शा पढ़ने वाला हिस्सा जाँचा जा रहा है…' : 'Checking the drawing reader…'}</div>
        <div class="tool-grid">
          ${st.module === 'sewer' ? '' : `<button id="t1InpBtn" class="btn">💧 ${isHi ? 'EPANET file (.inp) खोलें…' : 'Open an EPANET file (.inp)…'}</button>`}
          <button id="t1KmlInBtn" class="btn">🌍 ${isHi ? 'KML / KMZ खोलें…' : 'Open KML / KMZ…'}</button>
          <button id="t1KmlOutBtn" class="btn">🗺️ ${isHi ? 'Google Earth file बनाएँ (KML / KMZ)…' : 'Make a Google Earth file (KML / KMZ)…'}</button>
        </div>
      </div>`;

    host.querySelector('#t1ProjName').addEventListener('input', (e) => { st.projectName = e.target.value; ctxApi.updateHeader(); });
    host.querySelector('#t1SaveBtn').addEventListener('click', () => { ctxApi.saveProjectWithToast(host.querySelector('#t1ProjName').value); });
    host.querySelector('#t1NewBtn').addEventListener('click', () => ctxApi.newEmptyProject());
    fillSavedProjects(host, ctxApi);
    host.querySelector('#t1ExportJsonBtn').addEventListener('click', () => {
      root.WL.UI.downloadText(JSON.stringify(root.WL.State.projectFile(), null, 2), `${root.WL.UI.safeSlug(st.projectName)}.json`, 'application/json');
    });
    host.querySelector('#t1ImportJsonBtn').addEventListener('click', () => document.getElementById('fileJsonOpen').click());
    host.querySelector('#t1SampWater1').addEventListener('click', () => ctxApi.loadSample('water_gravity', 'water'));
    host.querySelector('#t1SampWater2').addEventListener('click', () => ctxApi.loadSample('water_pumped', 'water'));
    host.querySelector('#t1SampSewer').addEventListener('click', () => ctxApi.loadSample('sewer_trunk', 'sewer'));
    host.querySelector('#t1U4Btn').addEventListener('click', () => root.WL.Modals.openDxfStudio(ctxApi));
    if (host.querySelector('#t1InpBtn')) host.querySelector('#t1InpBtn').addEventListener('click', () => document.getElementById('fileInpOpen').click());
    host.querySelector('#t1KmlInBtn').addEventListener('click', () => document.getElementById('fileKmlOpen').click());
    host.querySelector('#t1KmlOutBtn').addEventListener('click', () => root.WL.Modals.openKmlExportModal());

    // Live Universal v4 Engine status badge right on Tab 1 Project panel
    const u4StatEl = host.querySelector('#t1U4Status');
    if (u4StatEl && root.WL.Universal && typeof root.WL.Universal.checkAvailable === 'function') {
      root.WL.Universal.checkAvailable().then((uSt) => {
        if (!u4StatEl.isConnected) return;
        if (uSt && uSt.available) {
          const ocrTag = uSt.ocrAvailable ? ' + Offline OCR' : '';
          const vpTag = (uSt.visionPack && uSt.visionPack.installed) ? ' + 🧠 Vision AI' : '';
          const ownPy = uSt.mode === 'bundled-offline'
            ? (isHi ? 'बिल्ट-इन Python' : 'Built-In Python')
            : (isHi ? 'Python साइडकार' : 'Python Sidecar');
          u4StatEl.style.background = 'rgba(22,163,74,0.14)';
          u4StatEl.style.borderColor = '#16a34a';
          u4StatEl.style.color = '#16a34a';
          u4StatEl.innerHTML = isHi
            ? `✅ <b>नक्शा पढ़ने वाला हिस्सा तैयार है</b> (${ownPy}${ocrTag}${vpTag}) • CAD की PDF, DXF और स्कैन। पढ़ने के बाद "जाँच" की सूची ज़रूर देखें।`
            : `✅ <b>The drawing reader is ready</b> (${ownPy}${ocrTag}${vpTag}) • CAD PDFs, DXF and scans. Always look through its "to check" list afterwards.`;
        } else if (root.WL.Universal.isTauri()) {
          u4StatEl.style.background = 'rgba(217,119,6,0.14)';
          u4StatEl.style.borderColor = '#d97706';
          u4StatEl.style.color = '#d97706';
          u4StatEl.title = (uSt && uSt.error) || 'pip install pymupdf numpy scipy ezdxf Pillow';
          u4StatEl.innerHTML = isHi
            ? `⚠️ <b>नक्शा पढ़ने वाला हिस्सा तैयार नहीं:</b> <code>pip install pymupdf numpy scipy ezdxf Pillow</code>`
            : `⚠️ <b>The drawing reader needs setting up:</b> <code>pip install pymupdf numpy scipy ezdxf Pillow</code>`;
        } else {
          u4StatEl.innerHTML = isHi
            ? 'ℹ️ Browser में सादा reader चलता है; पूरा reader (स्कैन समेत) desktop app में है।'
            : 'ℹ️ The browser has a simple reader; the full one (scans too) is in the desktop app.';
        }
      });
    }
  }

  // =========================================================================
  // TAB 2: NETWORK (Draw, Roads->Layout, Auto-Join, Repair, Merge/Split/Lasso, Renumber)
  // =========================================================================
  function renderTabNetwork(host, ctxApi) {
    const st = S();
    const net = st.network || {};
    const isHi = st.lang === 'hi';
    const isSewer = st.module === 'sewer';
    const cached = getCachedNetworkQA(net, st);
    const qa = cached.qa;
    st.problems = qa.problems;
    const totalKm = cached.totalKm;

    const tBtn = (id, lbl) => `<button class="btn-tool${st.tool === id ? ' active' : ''}" data-settool="${id}">${lbl}</button>`;

    // Selected feature inspector
    let selHtml = `<div style="font-size:11px;color:var(--text-dim)">${isHi ? 'कैनवास पर किसी नोड, पाइप या स्पॉट GL पर क्लिक कर प्रॉपर्टी एडिट करें।' : 'Click any node, pipe, or Spot GL on canvas to edit properties.'}</div>`;
    if (st.selected) {
      if (st.selected.kind === 'node') {
        const nd = (net.nodes || []).find((n) => n.id === st.selected.id);
        if (nd) {
          if (!isSewer && (nd.type === 'tank' || nd.type === 'reservoir')) {
            const gGl = Number.isFinite(Number(nd.groundGl))
              ? Number(nd.groundGl)
              : (nd.type === 'tank' ? Number(((nd.elevation ?? 118) - (nd.stagingM ?? 18)).toFixed(2)) : Number(nd.elevation ?? 100));
            const stg = Number.isFinite(Number(nd.stagingM)) ? Number(nd.stagingM) : 18;
            const cap = Number.isFinite(Number(nd.ohtCapKl)) ? Number(nd.ohtCapKl) : 500;
            const exTw = Number.isFinite(Number(nd.existingTw)) ? Number(nd.existingTw) : 0;
            const isEx = root.WL.WaterDesign.isBuiltTank(nd), loose = root.WL.WaterZoning.looseTanks(net).includes(nd);
            selHtml = `${loose ? `<div class="callout warn" style="margin-bottom:6px">⚠ ${isHi ? 'यह टंकी किसी पाइप से जुड़ी नहीं है, इससे पानी नहीं जाएगा।' : 'No pipe joins this tank, so it gives no water.'} <button id="selOhtJoin" class="btn-tiny">🔗 ${isHi ? 'पास के जंक्शन से जोड़ें' : 'Join to the nearest junction'}</button></div>` : ''}<div class="grid-3">
              <label class="field"><span>${isHi ? 'नाम' : 'Label'}</span><input id="selNLabel" type="text" value="${esc(nd.label)}" /></label>
              <label class="field"><span>${isHi ? 'ज़मीन GL (m)' : 'Ground GL (m)'}</span><input id="selOhtGl" type="number" step="0.1" value="${gGl}" /></label>
              <label class="field"><span>${isHi ? 'स्थिति' : 'Status'}</span><select id="selOhtStatus"><option value="existing" ${isEx ? 'selected' : ''}>${isHi ? 'मौजूदा (Existing)' : 'Existing'}</option><option value="proposed" ${!isEx ? 'selected' : ''}>${isHi ? 'प्रस्तावित (Proposed)' : 'Proposed'}</option></select></label>
            </div>
            <div class="grid-3" style="margin-top:4px">
              <label class="field"><span>${isHi ? 'क्षमता (KL)' : 'Capacity (KL)'}</span><input id="selOhtCap" type="number" step="50" min="50" value="${cap}" /></label>
              <label class="field"><span>${isHi ? 'स्टेजिंग (m)' : 'Staging (m)'}</span><input id="selOhtStg" type="number" step="0.5" min="6" max="35" value="${stg}" /></label>
              <label class="field"><span>${isHi ? 'मौजूदा TW' : 'Existing TW'}</span><input id="selOhtExTw" type="number" step="1" min="0" value="${exTw}" /></label>
            </div>
            ${isEx ? '' : `<div style="font-size:11px;margin-top:3px">${nd.capAuto && nd.capSpare
              ? (isHi ? '⚠ यहाँ की ज़रूरत बाकी टंकियों से पूरी है, इसलिए सबसे छोटी क्षमता रखी गई है।' : '⚠ The other tanks already hold what is needed here, so the smallest size is set.')
              : nd.capAuto
              ? (isHi ? '✔ क्षमता मांग से निकली है, बाकी टंकियों की क्षमता घटाकर; मांग या ज़ोन बदलने पर खुद बदलेगी। अपनी संख्या भरेंगे तो वही रहेगी।' : '✔ The capacity follows from the demand, less what the other tanks hold, and changes with it. A figure you enter stays.')
              : `${isHi ? 'क्षमता आपकी भरी हुई है।' : 'The capacity is the one entered.'} <button id="selOhtAuto" class="btn-tiny">↻ ${isHi ? 'मांग से भरें' : 'From the demand'}</button>`}</div>`}
            <div style="font-size:10px;color:var(--text-dim);margin-top:3px">${isHi ? '💡 मौजूदा (Existing) चुनने पर ज़ोनिंग इस टंकी का कमांड एरिया इसकी क्षमता (≤ 3× KL) के अनुसार सीमित रखेगी और डिज़ाइन इसकी ऊँचाई नहीं बदलेगा।' : '💡 Marking as Existing caps its OZ command area to its capacity (≤ 3× KL) during Zoning, and Design keeps its height.'}</div>
            <div class="field-row" style="margin-top:4px">
              <button id="selElDel" class="btn-danger btn-tiny">🗑️ ${isHi ? 'टंकी हटाएँ (Del)' : 'Delete Tank (Del)'}</button>
            </div>`;
          } else {
            selHtml = `<div class="grid-3">
              <label class="field"><span>${isHi ? 'नाम' : 'Label'}</span><input id="selNLabel" type="text" value="${esc(nd.label)}" /></label>
              <label class="field"><span>GL (m)</span><input id="selNGl" type="number" step="0.1" value="${nd.elevation ?? 100}" /></label>
              <label class="field"><span>${isSewer ? 'IL (m)' : isHi ? 'मांग (L/s)' : 'Demand (L/s)'}</span><input id="selNVal" type="number" step="0.1" value="${isSewer ? (nd.il ?? (nd.elevation - 1)) : (nd.demand ?? 0)}" /></label>
            </div>
            <div class="field-row" style="margin-top:4px">
              <button id="selElDel" class="btn-danger btn-tiny">🗑️ ${isHi ? 'नोड हटाएँ (Del)' : 'Delete Node (Del)'}</button>
            </div>`;
          }
        }
      } else if (st.selected.kind === 'tubewell') {
        const tw = (net.tubewells || []).find((t) => t.id === st.selected.id);
        if (tw) {
          const rm = (net.risingMains || []).find((r) => r.twId === tw.id);
          selHtml = `<div class="grid-3">
            <label class="field"><span>${isHi ? 'ट्यूबवेल का नाम' : 'Tube well name'}</span><input id="selTwLabel" type="text" value="${esc(tw.label)}" /></label>
            <label class="field"><span>${isHi ? 'डिस्चार्ज (LPM)' : 'Discharge (LPM)'}</span><input id="selTwLpm" type="number" step="100" min="300" value="${tw.dischargeLpm ?? 1500}" /></label>
            <label class="field"><span>GL (m)</span><input id="selTwGl" type="number" step="0.1" value="${tw.gl ?? 100}" /></label>
          </div>
          ${rm ? `<div style="font-size:10.5px;color:var(--text-muted);margin-top:4px">⛽ <b>${tw.isCampusTw ? (isHi ? 'ESR कैंपस TW' : 'ESR Campus TW') : `${tw.distFromEsrM || rm.lengthM}m ${isHi ? 'दूर' : 'away'}`}</b> • RM: <b>Ø${rm.diameterMm}mm ${esc(rm.material)}</b> (${rm.lengthM}m) • TDH ${rm.tdhM}m • ${rm.pumpKw} kW • Surge ${rm.maxPressureHeadM}m</div>` : ''}
          <div style="font-size:10px;color:var(--text-dim);margin-top:2px">${isHi ? '💡 नक्शे पर TW आइकन को ड्रैग कर कहीं भी खिसकाएँ — राइज़िंग मेन अपने-आप अपडेट होगी।' : '💡 Drag the TW marker on map to relocate — Rising Main updates automatically.'}</div>
          <div class="field-row" style="margin-top:4px">
            <button id="selTwDel" class="btn-danger btn-tiny">🗑️ ${isHi ? 'Tubewell हटाएँ' : 'Delete Tubewell'}</button>
          </div>`;
        }
      } else if (st.selected.kind === 'link') {
        const lk = (net.links || []).find((l) => l.id === st.selected.id);
        if (lk) {
          selHtml = `<div class="grid-3">
            <label class="field"><span>${isHi ? 'नाम' : 'Label'}</span><input id="selLLabel" type="text" value="${esc(lk.label)}" /></label>
            <label class="field"><span>${isHi ? 'व्यास' : 'Dia'} (mm)${lk.type === 'pipe' && !isSewer && root.WaterLiteSolver.isHdpePipe(lk) ? ` • ${isHi ? 'अंदर' : 'inside'} ${root.WaterLiteSolver.effectivePipeInnerDiaMm(lk)}` : ''}</span><input id="selLDia" type="number" step="10" value="${lk.diameter ?? (lk.type === 'valve' ? 150 : 110)}" /></label>
            <label class="field"><span>${isHi ? 'लंबाई (m)' : 'Length (m)'}</span><input id="selLLen" type="number" step="1" value="${lk.length ?? 50}" /></label>
          </div>
          <div class="field-row" style="margin-top:4px">
            <button id="selElDel" class="btn-danger btn-tiny">🗑️ ${isHi ? 'पाइप हटाएँ (Del)' : 'Delete Pipe (Del)'}</button>
          </div>`;
        }
      } else if (st.selected.kind === 'spot') {
        const sp = (net.spots || []).find((s) => s.id === st.selected.id);
        if (sp) {
          selHtml = `<div class="grid-3">
            <label class="field"><span>Spot GL (m)</span><input id="selSpGl" type="number" step="0.05" value="${sp.gl ?? 100}" /></label>
            <label class="field"><span>X (m)</span><input id="selSpX" type="number" step="0.1" value="${sp.x ?? 0}" /></label>
            <label class="field"><span>Y (m)</span><input id="selSpY" type="number" step="0.1" value="${sp.y ?? 0}" /></label>
          </div>
          <div class="field-row" style="margin-top:4px">
            <button id="selSpDel" class="btn-danger btn-tiny">🗑️ ${isHi ? 'स्पॉट हटाएँ' : 'Delete Spot'}</button>
          </div>`;
        }
      } else if (st.selected.kind === 'barrier' || st.selected.kind === 'crossing') {
        const isBar = st.selected.kind === 'barrier';
        const arr = isBar ? (net.barriers || []) : (net.crossings || []);
        const obj = arr.find((x) => x.id === st.selected.id);
        if (obj) {
          selHtml = `<div class="grid-2">
            <label class="field"><span>${isBar ? '🚧 Barrier Name' : '🌉 Crossing Name'}</span><input id="selOvName" type="text" value="${esc(obj.name || obj.id)}" /></label>
            <div class="field" style="justify-content:flex-end"><button id="selOvDel" class="btn-danger btn-tiny">🗑️ ${isHi ? 'हटाएँ (Del)' : 'Delete (Del)'}</button></div>
          </div>`;
        }
      }
    }

    host.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-l">${isHi ? (isSewer ? 'मैनहोल' : 'बिंदु') : isSewer ? 'Manholes' : 'Nodes'}</div><div class="kpi-v">${(net.nodes || []).length}</div></div>
        <div class="kpi"><div class="kpi-l">${isHi ? 'पाइप' : isSewer ? 'Conduits' : 'Pipes'}</div><div class="kpi-v">${(net.links || []).length}</div></div>
        <div class="kpi hi"><div class="kpi-l">${isHi ? 'कुल लंबाई' : 'Length'}</div><div class="kpi-v">${totalKm} km</div></div>
        <div class="kpi ${qa.problems.length ? 'warn' : 'ok'}"><div class="kpi-l">${isHi ? 'समस्याएँ' : 'QA Issues'}</div><div class="kpi-v">${qa.problems.length}</div></div>
      </div>
      ${net.settings && net.settings.scaleUnknown ? `<div class="callout warn">
        📏 <b>${isHi ? 'इस नक्शे का स्केल पता नहीं है।' : 'The scale of this drawing is not known.'}</b> ${isHi
          ? 'लंबाई, दबाव और लागत अभी सही नहीं हैं। किसी एक पाइप की असली लंबाई लिखें; बाकी सारी लंबाइयाँ उसी से ठीक हो जाएँगी। लंबी पाइप चुनें।'
          : 'Lengths, pressures and costs are not true yet. Enter the real length of one pipe and all others follow. Choose a long one.'}
        <div class="field-row" style="margin-top:6px">
          <label class="field"><span>${isHi ? 'पाइप (नक्शे पर चुनें या नंबर लिखें)' : 'Pipe (pick it on the map or type its number)'}</span><input id="t2ScalePipe" type="text" value="${esc(((net.links || []).find((l) => st.selected && st.selected.kind === 'link' && l.id === st.selected.id) || {}).label || '')}" /></label>
          <label class="field"><span>${isHi ? 'असली लंबाई (m)' : 'Real length (m)'}</span><input id="t2ScaleLen" type="number" min="0" step="any" /></label>
          <button id="t2ScaleSet" class="btn-primary btn-tiny">${isHi ? 'स्केल लगाएँ' : 'Set the scale'}</button>
        </div></div>` : ''}

      <div class="card">
        <div class="card-head"><span>✏️ ${isHi ? 'नक्शे पर ड्रॉ करें (Draw Tools)' : 'Draw on Map'}</span></div>
        <div class="tool-grid">
          ${tBtn('select', isHi ? '🖱️ चुनें' : '🖱️ Select')}
          ${tBtn('road', isHi ? '🛣️ सड़क' : '🛣️ Road')}
          ${tBtn('junction', isSewer ? (isHi ? '⬤ मैनहोल' : '⬤ Manhole') : (isHi ? '⬤ जंक्शन' : '⬤ Junction'))}
          ${tBtn('pipe', isHi ? '╱ पाइप' : isSewer ? '╱ Conduit' : '╱ Pipe')}
          ${tBtn('source', isSewer ? (isHi ? '🏭 STP / निकास' : '🏭 STP/Outfall') : (isHi ? '🏗️ टंकी (OHT)' : '🏗️ OHT/Tank'))}
          ${tBtn('spot', isHi ? '📍 स्पॉट GL' : '📍 Spot GL')}
          ${tBtn('ward', isHi ? '🏘️ वार्ड' : '🏘️ Ward')}
          ${tBtn('boundary', isHi ? '⬜ सीमा' : '⬜ Boundary')}
          ${!isSewer ? tBtn('pump', isHi ? '⚙️ पंप' : '⚙️ Pump') + tBtn('valve', isHi ? '🔧 PRV' : '🔧 PRV') : ''}
        </div>
        ${st.tool === 'road' ? `<div class="field-row" style="margin-top:5px;align-items:flex-end">
          <label class="field" style="width:120px"><span>${isHi ? 'सड़क की चौड़ाई (m)' : 'Road width (m)'}</span><input id="t2RoadW" type="number" min="1" max="100" step="0.5" value="${Number(st.display.roadWidthM) > 0 ? Number(st.display.roadWidthM) : 6}" /></label>
          ${(net.roads || []).some((r) => !r.color) ? `<button id="t2RoadWAll" class="btn-tiny">${isHi ? 'खिंची सारी सड़कों पर लगाएँ' : 'Use for all drawn roads'}</button>` : ''}
        </div>` : ''}
        <div class="card-head" style="margin-top:4px"><span>🚧 ${isHi ? 'ज़ोनिंग व एडिट टूल्स' : 'Zoning & Repair Tools'}</span></div>
        <div class="tool-grid">
          ${tBtn('barrier', isHi ? '🚧 बैरियर' : '🚧 Barrier')}
          ${tBtn('crossing', isHi ? '🌉 क्रॉसिंग' : '🌉 Crossing')}
          ${tBtn('zonePoly', isHi ? '📐 ज़ोन घेरा' : '📐 Zone Loop')}
          ${tBtn('merge', isHi ? '🔗 बिंदु मिलाएँ' : '🔗 Merge nodes')}
          ${tBtn('split', isHi ? '✂️ पाइप बाँटें' : '✂️ Split Pipe')}
          ${tBtn('lasso', isHi ? '✨ लैसो सिलेक्ट' : '✨ Lasso Select')}
          ${tBtn('delete', isHi ? '🗑️ मिटाएँ' : '🗑️ Delete')}
        </div>
      </div>

      ${st.underlay ? `
      <div class="card">
        <div class="card-head"><span>🖼️ ${isHi ? 'मूल PDF/DXF Underlay (सत्यापन)' : 'Original PDF/DXF Underlay'}</span><span class="badge info">${esc(st.underlay.name || 'PDF/DXF')}</span></div>
        <div class="field-row" style="align-items:center;gap:5px;flex-wrap:wrap">
          <label style="font-size:11px;display:flex;align-items:center;gap:4px;flex:1;min-width:120px"><span>${isHi ? 'पारदर्शिता' : 'Opacity'}</span><input id="t2UlOp" type="range" min="10" max="100" value="${Math.round((st.underlay.opacity ?? 0.62) * 100)}" style="flex:1" /></label>
          <button id="t2UlVis" class="btn-tiny${st.underlay.visible !== false ? ' active' : ''}" title="${isHi ? 'मूल PDF/DXF फ़ाइल दिखाएँ / छिपाएँ' : 'Show / hide original PDF/DXF underlay'}">${st.underlay.visible !== false ? (isHi ? '🖼️ मूल फ़ाइल: ON' : '🖼️ Original: ON') : (isHi ? '🖼️ मूल फ़ाइल: OFF' : '🖼️ Original: OFF')}</button>
          <button id="t2NetVis" class="btn-tiny${st.display.showNetwork !== false ? ' active' : ''}" title="${isHi ? 'निकाले गए नेटवर्क (पाइप/जंक्शन) को दिखाएँ / छिपाएँ' : 'Show / hide extracted network (pipes & junctions)'}">${st.display.showNetwork !== false ? (isHi ? '🔌 नेटवर्क: ON' : '🔌 Network: ON') : (isHi ? '🔌 नेटवर्क: OFF' : '🔌 Network: OFF')}</button>
          <button id="t2UlPip" class="btn-tiny${st.underlay.pipVisible !== false ? ' active' : ''}" title="${isHi ? 'ऊपर-दाएँ लाइव रेफ़रेंस विंडो चालू / बंद करें' : 'Toggle top-right Live Reference Window'}">${st.underlay.pipVisible !== false ? (isHi ? '🔍 लाइव विंडो: ON' : '🔍 Live Window: ON') : (isHi ? '🔍 लाइव विंडो: OFF' : '🔍 Live Window: OFF')}</button>
          ${st.underlay.kind === 'vector' ? `<button id="t2UlTxt" class="btn-tiny${st.underlay.showTexts !== false ? ' active' : ''}" title="${isHi ? 'मूल PDF/DXF के GL व नाम टेक्स्ट दिखाएँ / छिपाएँ' : 'Show / hide original PDF/DXF text labels (GL, names)'}">${st.underlay.showTexts !== false ? (isHi ? '📝 मूल टेक्स्ट: ON' : '📝 Orig Text: ON') : (isHi ? '📝 मूल टेक्स्ट: OFF' : '📝 Orig Text: OFF')}</button>` : `<button id="t2UlScale" class="btn-tiny">📏 ${isHi ? 'चौड़ाई (m)' : 'Width (m)'}</button>`}
        </div>
      </div>` : ''}

      <div class="card">
        <div class="card-head">
          <span>🎨 ${isHi ? 'पाइप रंग व मोटाई (Pipe Color & Thickness)' : 'Pipe Color & Thickness'}</span>
          <span id="t2PipeThkVal" class="badge info">${Number(st.display.pipeWidthMult || 1).toFixed(2)}×</span>
        </div>
        <div class="field-row" style="align-items:center;gap:4px;flex-wrap:wrap">
          ${[
            { v: 'auto', hi: 'ऑटो', en: 'Auto', sw: 'linear-gradient(135deg,#22c55e,#38bdf8,#f59e0b)' },
            { v: '#000000', hi: 'काला', en: 'Black', sw: '#000000' },
            { v: '#ffffff', hi: 'सफ़ेद', en: 'White', sw: '#ffffff' },
            { v: '#ef4444', hi: 'लाल', en: 'Red', sw: '#ef4444' },
            { v: '#22c55e', hi: 'हरा', en: 'Green', sw: '#22c55e' },
            { v: '#facc15', hi: 'पीला', en: 'Yellow', sw: '#facc15' },
            { v: '#38bdf8', hi: 'नीला', en: 'Blue', sw: '#38bdf8' }
          ].map((c) => {
            const cur = st.display.customPipeColor || 'auto';
            const act = cur === c.v;
            return `<button type="button" class="btn-tiny${act ? ' active' : ''}" data-pipecol="${c.v}" style="display:inline-flex;align-items:center;gap:4px;padding:3px 6px"><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${c.sw};border:1px solid rgba(148,163,184,0.8)"></span>${isHi ? c.hi : c.en}</button>`;
          }).join('')}
        </div>
        <label style="font-size:11px;display:flex;align-items:center;gap:6px;margin-top:6px">
          <span>${isHi ? 'पाइप मोटाई' : 'Thickness'}</span>
          <input id="t2PipeThk" type="range" min="0.5" max="3.0" step="0.25" value="${Number(st.display.pipeWidthMult || 1)}" style="flex:1" />
        </label>
      </div>

      <div class="card">
        <div class="card-head"><span>🎯 ${isHi ? 'चुना गया तत्व (Inspector)' : 'Selected Element'}</span></div>
        ${selHtml}
      </div>

      ${((net.roads || []).length > 0 || (net.nodes || []).length === 0) ? `
      <div class="card">
        <div class="card-head"><span>🏗️ ${isHi ? 'सड़कों से लेआउट बनाएँ (Roads → Network)' : 'Build Layout from Roads'}</span><span class="badge info">${(net.roads || []).length} Roads • ${(net.spots || []).length} Spots</span></div>
        <div class="grid-3">
          <label class="field"><span>${isHi ? 'GL कहाँ से' : 'GL from'}</span>
            <select id="t2GlMode"><option value="tin">${isHi ? 'स्पॉट GL से' : 'From spot levels'}</option><option value="flat">${isHi ? 'सब 100 m' : 'All 100 m'}</option><option value="none">${isHi ? 'न निकालें' : 'Leave as is'}</option></select>
          </label>
          <label class="field"><span>${isHi ? 'अंतराल (m)' : 'Spacing (m)'}</span><input id="t2Spacing" type="number" min="0" value="${isSewer ? 30 : 0}" /></label>
          <label class="field"><span>${isHi ? 'सिरों को जोड़ें (m)' : 'Join Ends (m)'}</span><input id="t2JoinEnds" type="number" min="1" value="5" /></label>
        </div>
        <button id="t2BuildLayoutBtn" class="btn-primary">⚡ ${isHi ? 'लेआउट बनाएँ (Make Layout)' : 'Make Layout'}</button>
      </div>` : `
      <div class="card" style="padding:7px 10px">
        <details class="wl-details">
          <summary style="font-size:11.5px;font-weight:600">🏗️ ${isHi ? 'सड़कों से नया लेआउट बनाएँ (0 Roads)' : 'Build New Layout from Roads (0 Roads)'}</summary>
          <div style="margin-top:6px">
            <div class="grid-3">
              <label class="field"><span>${isHi ? 'GL कहाँ से' : 'GL from'}</span>
                <select id="t2GlMode"><option value="tin">${isHi ? 'स्पॉट GL से' : 'From spot levels'}</option><option value="flat">${isHi ? 'सब 100 m' : 'All 100 m'}</option><option value="none">${isHi ? 'न निकालें' : 'Leave as is'}</option></select>
              </label>
              <label class="field"><span>${isHi ? 'अंतराल (m)' : 'Spacing (m)'}</span><input id="t2Spacing" type="number" min="0" value="${isSewer ? 30 : 0}" /></label>
              <label class="field"><span>${isHi ? 'सिरों को जोड़ें (m)' : 'Join Ends (m)'}</span><input id="t2JoinEnds" type="number" min="1" value="5" /></label>
            </div>
            <button id="t2BuildLayoutBtn" class="btn-primary" style="margin-top:4px">⚡ ${isHi ? 'लेआउट बनाएँ (Make Layout)' : 'Make Layout'}</button>
          </div>
        </details>
      </div>`}

      <div class="card">
        <div class="card-head">
          <span>🔧 ${isHi ? 'नेटवर्क रिपेयर व ऑटो-जॉइन' : 'Network Repair & Auto-Join'}</span>
          <div class="field-row" style="gap:4px">
            <button id="t2UndoBtn" class="btn-tiny" ${!(st.history && st.history.length) ? 'disabled' : ''} title="${isHi ? 'पिछला Auto-Join / Auto-Repair / बदलाव वापस लें (Ctrl+Z)' : 'Undo last Auto-Join / Auto-Repair / edit (Ctrl+Z)'}">↩ Undo${st.history && st.history.length ? ` (${st.history.length})` : ''}</button>
            ${st.future && st.future.length ? `<button id="t2RedoBtn" class="btn-tiny" title="${isHi ? 'वापस लिया बदलाव फिर लागू करें (Ctrl+Y)' : 'Redo (Ctrl+Y)'}">↪ Redo</button>` : ''}
          </div>
        </div>
        <div class="field-row">
          <label style="font-size:11px">${isHi ? 'Auto-Join दूरी (m):' : 'Auto-Join (m):'}</label>
          <input id="t2AjDist" type="number" min="1" max="500" value="${Number(st.display.autoJoinDistM) || 10}" style="width:65px" />
          <button id="t2AjBtn" class="btn-sm" title="${isHi ? 'निर्धारित दूरी के भीतर खुले पाइप सिरों को 360° में सबसे नज़दीकी सिरे या पाइप (T-Snap) से जोड़ता है (चेतावनी पॉपअप सहित)' : 'Connects dead-end pipe tips within distance in 360° to nearest open end or T-snap (shows animated warning preview)'}">🔗 Auto-Join</button>
          <button id="t2RepairBtn" class="btn-sm" title="${isHi ? 'टूटे/सेल्फ़-लूप पाइप हटाता है, मिसिंग GL भरता है व 5m तक के छोटे गैप जोड़ता है' : 'Removes broken/self-loop pipes, interpolates missing GLs & heals small gaps ≤5m'}">🔧 Auto-Repair</button>
          <button id="t2SpotCsvBtn" class="btn-sm" title="${isHi ? 'X,Y,GL Spot-Level CSV इम्पोर्ट कर जंक्शनों का GL अपडेट करें' : 'Import X,Y,GL Spot-Level CSV to update node elevations'}">📍 GL CSV</button>
          <button id="t2RenumBtn" class="btn-sm" title="${isHi ? 'स्रोत (OHT/STP) से शुरू कर सभी जंक्शनों व पाइपों की क्रमवार री-नंबरिंग करें' : 'Renumber all junctions & pipes sequentially from sources (BFS)'}">🔢 Renumber</button>
          <button id="t2PruneMidBtn" class="btn-sm" title="${isHi ? 'पाइपों के बीच के अनावश्यक डिग्री-2 जंक्शन हटाकर पाइपों को एक साथ जोड़ता है (मोड़, लंबाई, व्यास बदलाव व मांग 100% सुरक्षित • Undo संभव)' : 'Removes pass-through degree-2 junctions in the middle of pipes while preserving bends, total length, diameter changes & demand (Undoable)'}">🧹 ${isHi ? 'बीच के नोड हटाएँ' : 'Clean Mid-Nodes'}</button>
        </div>
        ${st._lastRepairUndoNote && st.history && st.history.length ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:6px;padding:4px 8px;border-radius:6px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.32);font-size:11px"><span>⚡ ${esc(st._lastRepairUndoNote)}</span><button id="t2UndoLastRepairBtn" class="btn-tiny" style="white-space:nowrap">↩ ${isHi ? 'वापस लें (Undo)' : 'Undo'}</button></div>` : ''}
        ${qa.problems.length ? `<div class="tbl-wrap" style="max-height:135px"><table class="wl-tbl"><tbody>${qa.problems.slice(0, 30).map((p, idx) => `<tr class="clickable" data-pidx="${idx}" title="${isHi ? 'क्लिक करें: ज़ूम + एनिमेटेड पिनपॉइंट (होवर पर दिक्कत व उपाय)' : 'Click: Zoom + Animated Pinpoint (Hover for issue & fix)'}"><td><span class="badge ${p.severity === 'error' ? 'err' : 'warn'}">${p.kind}</span></td><td>📍 ${esc(p.msg)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="callout">${isHi ? '✅ नेटवर्क टोपोलॉजी स्वस्थ है — कोई गंभीर समस्या नहीं मिली।' : '✅ Network topology healthy — zero QA errors detected.'}</div>`}
      </div>`;

    host.querySelectorAll('[data-settool]').forEach((b) => {
      b.addEventListener('click', () => {
        if (root.WL.Canvas && root.WL.Canvas.commitActiveChain) root.WL.Canvas.commitActiveChain(true);
        st.tool = b.getAttribute('data-settool');
        st.pendingPts = [];
        st.pendingFrom = null;
        if (root.WL.Canvas) root.WL.Canvas.render();
        renderTabNetwork(host, ctxApi);
      });
    });

    const roadW = host.querySelector('#t2RoadW'), roadAll = host.querySelector('#t2RoadWAll');
    if (roadW) roadW.addEventListener('change', () => { const v = root.WL.UI.readNumber(roadW, Number(st.display.roadWidthM) || 6, { min: 1, max: 100 }); if (v !== null) { st.display.roadWidthM = v; root.WL.Canvas.render(); } });
    if (roadAll) roadAll.addEventListener('click', () => {
      root.WL.State.snapshotNetwork({ labelHi: 'सड़कों की चौड़ाई', labelEn: 'Width of roads' });
      net.roads.forEach((r) => { if (!r.color) r.widthM = Number(st.display.roadWidthM) || 6; });
      root.WL.State.bus.emit('network:changed', { reason: 'draw_overlay' });
      root.WL.Canvas.render();
    });
    const scaleBtn = host.querySelector('#t2ScaleSet');
    if (scaleBtn) scaleBtn.addEventListener('click', () => {
      const name = host.querySelector('#t2ScalePipe').value.trim(), real = Number(host.querySelector('#t2ScaleLen').value), pipes = (net.links || []).filter((l) => (!l.type || l.type === 'pipe') && l.length > 0);
      const picked = st.selected && st.selected.kind === 'link' ? pipes.find((l) => l.id === st.selected.id && l.label === name) : null, same = picked ? [picked] : pipes.filter((l) => String(l.label).toUpperCase() === name.toUpperCase());
      if (same.length !== 1) {
        root.WL.UI.toast(same.length
          ? (isHi ? `⚠ ${name} नाम की ${same.length} पाइप हैं। सही वाली को नक्शे पर चुनें।` : `⚠ ${same.length} pipes are called ${name}. Pick the right one on the map.`)
          : (isHi ? '⚠ यह पाइप नहीं मिली। नक्शे पर एक पाइप चुनें या उसका नंबर लिखें।' : '⚠ No such pipe. Pick one on the map or type its number.'), 5000);
        return;
      }
      if (!(real > 0)) { root.WL.UI.toast(isHi ? '⚠ असली लंबाई 0 से बड़ी संख्या में लिखें।' : '⚠ Enter a real length greater than 0.', 4000); return; }
      root.WL.State.snapshotNetwork({ labelHi: 'नक्शे का स्केल', labelEn: 'Scale of the drawing' });
      const f = real / same[0].length;
      root.WL.Geo.scaleNetwork(net, f);
      root.WL.State.bus.emit('network:changed', { reason: 'scale' });
      renderTabNetwork(host, ctxApi);
      const km = (pipes.reduce((s, l) => s + l.length, 0) / 1000).toFixed(2);
      root.WL.UI.toast(isHi ? `📏 स्केल लग गया। पाइप की कुल लंबाई अब ${km} km है। ज़ोनिंग और डिज़ाइन चलाएँ।` : `📏 Scale set. The pipes are ${km} km long now. Run zoning and design.`, 7000);
    });

    // Calibrated PDF Underlay controls (shown only when active)
    if (st.underlay) {
      const ulOp = host.querySelector('#t2UlOp');
      const ulVis = host.querySelector('#t2UlVis');
      const netVis = host.querySelector('#t2NetVis');
      const ulPip = host.querySelector('#t2UlPip');
      const ulTxt = host.querySelector('#t2UlTxt');
      const ulScale = host.querySelector('#t2UlScale');
      if (ulOp) ulOp.addEventListener('input', () => { st.underlay.opacity = Number(ulOp.value) / 100; if (root.WL.Canvas) root.WL.Canvas.render(); });
      if (ulVis) ulVis.addEventListener('click', () => { st.underlay.visible = st.underlay.visible === false; if (root.WL.Canvas) root.WL.Canvas.render(); renderTabNetwork(host, ctxApi); });
      if (netVis) netVis.addEventListener('click', () => { st.display.showNetwork = st.display.showNetwork === false; if (root.WL.Canvas) root.WL.Canvas.render(); renderTabNetwork(host, ctxApi); });
      if (ulPip) ulPip.addEventListener('click', () => { st.underlay.pipVisible = st.underlay.pipVisible === false; if (root.WL.Canvas) root.WL.Canvas.render(); renderTabNetwork(host, ctxApi); });
      if (ulTxt) ulTxt.addEventListener('click', () => { st.underlay.showTexts = st.underlay.showTexts === false; if (root.WL.Canvas) root.WL.Canvas.render(); renderTabNetwork(host, ctxApi); });
      if (ulScale) ulScale.addEventListener('click', () => {
        const curW = Math.round(st.underlay.maxX - st.underlay.minX);
        const inp = prompt(isHi ? 'अंडरले नक्शे की वास्तविक चौड़ाई (मीटर में) दर्ज करें:' : 'Enter true real-world width of underlay drawing (meters):', String(curW));
        const newW = parseFloat(inp);
        if (Number.isFinite(newW) && newW > 1) {
          const ratio = newW / Math.max(curW, 1e-3);
          const cx = (st.underlay.minX + st.underlay.maxX) * 0.5;
          const cy = (st.underlay.minY + st.underlay.maxY) * 0.5;
          const halfW = newW * 0.5;
          const halfH = ((st.underlay.maxY - st.underlay.minY) * ratio) * 0.5;
          st.underlay.minX = cx - halfW; st.underlay.maxX = cx + halfW;
          st.underlay.minY = cy - halfH; st.underlay.maxY = cy + halfH;
          if (root.WL.Canvas) { root.WL.Canvas.fitView(); root.WL.Canvas.render(); }
        }
      });
    }

    // Pipe color & thickness controls (always available in Tab 2)
    host.querySelectorAll('[data-pipecol]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.display.customPipeColor = btn.getAttribute('data-pipecol') || 'auto';
        if (root.WL.Canvas) root.WL.Canvas.render();
        renderTabNetwork(host, ctxApi);
      });
    });
    const thkEl = host.querySelector('#t2PipeThk');
    const thkValEl = host.querySelector('#t2PipeThkVal');
    if (thkEl) thkEl.addEventListener('input', () => {
      const v = Number(thkEl.value) || 1.0;
      st.display.pipeWidthMult = v;
      if (thkValEl) thkValEl.textContent = `${v.toFixed(2)}×`;
      if (root.WL.Canvas) root.WL.Canvas.render();
    });

    // Selected inspector live updates
    const wireSel = (id, fn) => { const el = host.querySelector(id); if (el) el.addEventListener('change', () => { fn(el.value); ctxApi.renderCanvasAndDrawer(); ctxApi.refreshResultState(); }); };
    const wireNum = (id, old, fn, lim) => { const el = host.querySelector(id); if (el) wireSel(id, () => { const v = root.WL.UI.readNumber(el, old(), lim); if (v !== null) fn(v); }); };
    if (st.selected && st.selected.kind === 'node') {
      const nd = (net.nodes || []).find((n) => n.id === st.selected.id);
      if (nd) {
        wireSel('#selNLabel', (v) => { nd.label = v; });
        wireNum('#selNGl', () => nd.elevation, (v) => { nd.elevation = v; });
        wireNum('#selNVal', () => (isSewer ? nd.il : nd.demand), (v) => { if (isSewer) nd.il = v; else { nd.demand = v; nd.demandOwn = true; } });
        const syncOhtElev = () => {
          const g = Number.isFinite(Number(nd.groundGl)) ? Number(nd.groundGl) : 100;
          const s = Number.isFinite(Number(nd.stagingM)) ? Number(nd.stagingM) : 18;
          if (nd.type === 'tank') nd.elevation = Number((g + s).toFixed(2));
          else if (nd.type === 'reservoir') { nd.elevation = g; nd.head = Number((g + s + 3.5).toFixed(2)); }
        };
        wireNum('#selOhtGl', () => nd.groundGl, (v) => { nd.groundGl = v; syncOhtElev(); });
        wireNum('#selOhtStg', () => nd.stagingM, (v) => { nd.stagingM = v; syncOhtElev(); }, { min: 6, max: 60 });
        wireNum('#selOhtCap', () => nd.ohtCapKl, (v) => { nd.capAuto = false; root.WL.WaterZoning.setTankCapacity(nd, v); renderTabNetwork(host, ctxApi); }, { min: 50, max: 20000 });
        wireSel('#selOhtExTw', (v) => { nd.existingTw = Math.max(0, Math.round(Number(v) || 0)); });
        const autoCap = () => {
          if (nd.capAuto && !ctxApi.sizeNewTanks()) root.WL.UI.toast(isHi ? '⚠ जंक्शनों पर अभी मांग नहीं है, इसलिए क्षमता नहीं निकल सकी। पहले आबादी tab से मांग बाँटें।' : '⚠ The junctions have no demand yet, so no capacity can be worked out. Give out the demand in the population tab first.', 6000);
          renderTabNetwork(host, ctxApi);
        };
        wireSel('#selOhtStatus', (v) => { root.WL.WaterZoning.setTankStatus(nd, v === 'existing'); autoCap(); });
        const autoBtn = host.querySelector('#selOhtAuto'), joinBtn = host.querySelector('#selOhtJoin');
        if (autoBtn) autoBtn.addEventListener('click', () => {
          root.WL.State.snapshotNetwork();
          nd.capAuto = true;
          autoCap();
          ctxApi.renderCanvasAndDrawer();
          ctxApi.refreshResultState();
        });
        if (joinBtn) joinBtn.addEventListener('click', () => {
          root.WL.State.snapshotNetwork();
          const made = root.WL.WaterZoning.joinTank(net, nd);
          if (!made) return;
          if (root.WL.Canvas && root.WL.Canvas.markSpatialDirty) root.WL.Canvas.markSpatialDirty();
          root.WL.State.bus.emit('network:changed', { reason: 'add_link' });
          root.WL.UI.toast(isHi ? `🔗 ${nd.label} को ${made.node.label} से जोड़ा (${made.link.length} m, Ø${made.link.diameter})` : `🔗 ${nd.label} joined to ${made.node.label} (${made.link.length} m, Ø${made.link.diameter})`);
        });
      }
    } else if (st.selected && st.selected.kind === 'tubewell') {
      const tw = (net.tubewells || []).find((t) => t.id === st.selected.id);
      if (tw) {
        const refreshTw = () => {
          if (root.WL.WaterZoning && root.WL.WaterZoning.updateTubewellRisingMain) {
            root.WL.WaterZoning.updateTubewellRisingMain(net, tw);
          }
          ctxApi.renderCanvasAndDrawer();
          renderTabNetwork(host, ctxApi);
        };
        const twLbl = host.querySelector('#selTwLabel');
        if (twLbl) twLbl.addEventListener('change', () => { tw.label = twLbl.value; refreshTw(); });
        const twLpm = host.querySelector('#selTwLpm');
        if (twLpm) twLpm.addEventListener('change', () => { tw.dischargeLpm = Math.max(300, Number(twLpm.value) || 1500); refreshTw(); });
        const twGl = host.querySelector('#selTwGl');
        if (twGl) twGl.addEventListener('change', () => { const v = root.WL.UI.readNumber(twGl, tw.gl); if (v !== null) { tw.gl = v; refreshTw(); } });
        const twDel = host.querySelector('#selTwDel');
        if (twDel) twDel.addEventListener('click', () => {
          root.WL.State.snapshotNetwork();
          net.tubewells = (net.tubewells || []).filter((x) => x.id !== tw.id);
          net.risingMains = (net.risingMains || []).filter((r) => r.twId !== tw.id);
          st.selected = null;
          root.WL.State.bus.emit('network:changed', { reason: 'delete' });
          root.WL.UI.toast(isHi ? `Tubewell ${tw.label} हटाया गया` : `Deleted Tubewell ${tw.label}`);
        });
      }
    } else if (st.selected && st.selected.kind === 'link') {
      const lk = (net.links || []).find((l) => l.id === st.selected.id);
      if (lk) {
        wireSel('#selLLabel', (v) => { lk.label = v; });
        wireNum('#selLDia', () => lk.diameter, (v) => { lk.diameter = v; }, { min: 10 });
        wireNum('#selLLen', () => lk.length, (v) => { lk.length = v; }, { min: 0.1 });
      }
    } else if (st.selected && st.selected.kind === 'spot') {
      const sp = (net.spots || []).find((s) => s.id === st.selected.id);
      if (sp) {
        const wireSpot = (id, fn) => {
          const el = host.querySelector(id);
          if (el) el.addEventListener('change', () => {
            fn(el.value);
            root.WL.State.bus.emit('network:changed', { reason: 'edit_spot' });
          });
        };
        wireSpot('#selSpGl', (v) => { sp.gl = Number(Number(v).toFixed(2)); });
        wireSpot('#selSpX', (v) => { sp.x = Number(Number(v).toFixed(1)); });
        wireSpot('#selSpY', (v) => { sp.y = Number(Number(v).toFixed(1)); });
        const delBtn = host.querySelector('#selSpDel');
        if (delBtn) delBtn.addEventListener('click', () => {
          root.WL.State.snapshotNetwork();
          net.spots = (net.spots || []).filter((s) => s.id !== sp.id);
          st.selected = null;
          root.WL.State.bus.emit('network:changed', { reason: 'edit_spot' });
          root.WL.UI.toast(isHi ? 'स्पॉट GL हटाया गया' : 'Spot GL deleted');
        });
      }
    } else if (st.selected && (st.selected.kind === 'barrier' || st.selected.kind === 'crossing')) {
      const isBar = st.selected.kind === 'barrier';
      const listKey = isBar ? 'barriers' : 'crossings';
      const obj = (net[listKey] || []).find((x) => x.id === st.selected.id);
      if (obj) {
        const nmEl = host.querySelector('#selOvName');
        if (nmEl) nmEl.addEventListener('change', () => {
          obj.name = nmEl.value;
          root.WL.State.bus.emit('network:changed', { reason: 'draw_overlay' });
        });
        const delBtn = host.querySelector('#selOvDel');
        if (delBtn) delBtn.addEventListener('click', () => {
          root.WL.State.snapshotNetwork();
          net[listKey] = (net[listKey] || []).filter((x) => x.id !== obj.id);
          st.selected = null;
          root.WL.State.bus.emit('network:changed', { reason: 'draw_overlay' });
          root.WL.UI.toast(isBar ? (isHi ? 'बैरियर लाइन हटाई गई' : 'Barrier deleted') : (isHi ? 'क्रॉसिंग गेट हटाया गया' : 'Crossing deleted'));
        });
      }
    }

    const selElDel = host.querySelector('#selElDel');
    if (selElDel) selElDel.addEventListener('click', () => {
      if (root.WL.Canvas && root.WL.Canvas.deleteSelectedElement) root.WL.Canvas.deleteSelectedElement();
    });

    const skipLayoutSolve = () => ({ skipSolve: st.viewMode === 'layout' || !st.results });

    const buildBtn = host.querySelector('#t2BuildLayoutBtn');
    if (buildBtn) buildBtn.addEventListener('click', () => {
      if ((net.nodes || []).length > 0 && (net.roads || []).length > 0) {
        const ok = window.confirm(isHi
          ? `चेतावनी: सड़कों से नया लेआउट बनाने पर मौजूदा ${(net.nodes || []).length} जंक्शन व ${(net.links || []).length} पाइप हटकर नया नेटवर्क बन जाएगा। क्या आप आगे बढ़ना चाहते हैं? (Ctrl+Z से Undo संभव)`
          : `Warning: Building layout from roads will replace the existing ${(net.nodes || []).length} nodes & ${(net.links || []).length} pipes. Continue? (Undoable via Ctrl+Z)`);
        if (!ok) return;
      }
      const res = root.WL.Layout.buildLayoutFromRoads(net, {
        isSewer,
        glMode: host.querySelector('#t2GlMode').value,
        spacingM: Number(host.querySelector('#t2Spacing').value),
        joinEndsM: Number(host.querySelector('#t2JoinEnds').value)
      });
      if (!res.ok) { root.WL.UI.toast(res.error); return; }
      root.WL.State.snapshotNetwork();
      net.nodes = res.nodes;
      net.links = res.links;
      st.stepDone.network = true;
      root.WL.UI.toast(`Layout built: ${res.nodeCount} nodes, ${res.linkCount} pipes (${res.totalKm} km)`);
      ctxApi.fullRefresh(true, skipLayoutSolve());
    });

    const ajDistEl = host.querySelector('#t2AjDist');
    if (ajDistEl) ajDistEl.addEventListener('change', () => {
      st.display.autoJoinDistM = Math.max(1, Number(ajDistEl.value) || 10);
    });

    const doUndo = () => {
      if (ctxApi && ctxApi.performUndo) {
        ctxApi.performUndo(skipLayoutSolve());
      } else if (root.WL.State.undo()) {
        st._lastRepairUndoNote = '';
        root.WL.UI.toast(isHi ? '↩ पिछला बदलाव वापस लिया गया (Undone)' : '↩ Last change undone');
        ctxApi.fullRefresh(false, skipLayoutSolve());
      }
    };
    const undoBtn = host.querySelector('#t2UndoBtn');
    if (undoBtn) undoBtn.addEventListener('click', doUndo);
    const undoLastBtn = host.querySelector('#t2UndoLastRepairBtn');
    if (undoLastBtn) undoLastBtn.addEventListener('click', doUndo);
    const redoBtn = host.querySelector('#t2RedoBtn');
    if (redoBtn) redoBtn.addEventListener('click', () => {
      if (ctxApi && ctxApi.performRedo) {
        ctxApi.performRedo(skipLayoutSolve());
      } else if (root.WL.State.redo()) {
        root.WL.UI.toast(isHi ? '↪ बदलाव पुनः लागू किया गया (Redone)' : '↪ Change redone');
        ctxApi.fullRefresh(false, skipLayoutSolve());
      }
    });

    host.querySelector('#t2AjBtn').addEventListener('click', () => {
      const d = Math.max(1, Number(host.querySelector('#t2AjDist').value) || 10);
      st.display.autoJoinDistM = d;
      const runJoin = (finalDist) => {
        st.display.autoJoinDistM = finalDist;
        const inp = host.querySelector('#t2AjDist');
        if (inp) inp.value = String(finalDist);
        root.WL.UI.withBusy(isHi ? `निकटतम ${finalDist}m पाइप जोड़े जा रहे हैं…` : `Auto-joining pipes within ${finalDist}m…`, () => {
          root.WL.State.snapshotNetwork();
          const r = root.WL.Layout.autoJoinPipes(net, { maxDistM: finalDist, respectBarriers: true, allowTSnap: true });
          if (r.joins.length > 0) {
            st._lastRepairUndoNote = isHi ? `Auto-Join (${finalDist}m): +${r.joins.length} पाइप जुड़े` : `Auto-Join (${finalDist}m): +${r.joins.length} pipes added`;
          } else if (st.history.length) {
            st.history.pop();
          }
          root.WL.UI.toast(`Auto-Join (${finalDist}m): +${r.joins.length} pipes (${r.skippedByBarrier} barrier-blocked)`);
          ctxApi.fullRefresh(false, skipLayoutSolve());
        });
      };
      if (root.WL.Modals && root.WL.Modals.openAutoJoinConfirmModal) {
        root.WL.Modals.openAutoJoinConfirmModal(d, runJoin);
      } else {
        runJoin(d);
      }
    });

    host.querySelector('#t2RepairBtn').addEventListener('click', () => {
      root.WL.UI.withBusy(isHi ? 'नेटवर्क ऑटो-रिपेयर चल रहा है…' : 'Running Auto-Repair…', () => {
        root.WL.State.snapshotNetwork();
        const r = root.WL.Layout.autoRepair(net, 5);
        if (r.fixed > 0) {
          st._lastRepairUndoNote = isHi ? `Auto-Repair: ${r.fixed} सुधार लागू` : `Auto-Repair: ${r.fixed} issues fixed`;
        } else if (st.history.length) {
          st.history.pop();
        }
        root.WL.UI.toast(`Auto-Repair fixed ${r.fixed} issues`);
        ctxApi.fullRefresh(false, skipLayoutSolve());
      });
    });

    const spotCsvBtn = host.querySelector('#t2SpotCsvBtn');
    if (spotCsvBtn) spotCsvBtn.addEventListener('click', () => {
      const inp = document.getElementById('fileSpotCsvOpen');
      if (inp) inp.click();
    });

    host.querySelector('#t2RenumBtn').addEventListener('click', () => {
      root.WL.State.snapshotNetwork();
      const r = root.WL.Layout.autoRenumberFromSources(net);
      root.WL.UI.toast(`Renumbered ${r.renumberedNodes} nodes & ${r.renumberedLinks} pipes from sources`);
      ctxApi.fullRefresh(false, skipLayoutSolve());
    });

    const pruneMidBtn = host.querySelector('#t2PruneMidBtn');
    if (pruneMidBtn) pruneMidBtn.addEventListener('click', () => {
      root.WL.UI.withBusy(isHi ? 'पाइपों के बीच के अनावश्यक नोड हटाए जा रहे हैं…' : 'Removing intermediate pass-through junctions…', () => {
        root.WL.State.snapshotNetwork();
        const r = root.WL.Layout.prunePassThroughJunctions(net, { sameDiaOnly: true });
        if (r && r.prunedNodes > 0) {
          st.selected = null;
          if (root.WL.Canvas && root.WL.Canvas.clearActivePin) root.WL.Canvas.clearActivePin();
          st._lastRepairUndoNote = isHi
            ? `बीच के नोड हटाए: ${r.prunedNodes} जंक्शन हटे, ${r.mergedLinks} पाइप जुड़े`
            : `Cleaned Mid-Nodes: ${r.prunedNodes} removed, ${r.mergedLinks} pipes merged`;
          root.WL.UI.toast(isHi
            ? `🧹 ${r.prunedNodes} बीच के जंक्शन हटाए गए (${r.mergedLinks} पाइप जुड़े • मोड़, लंबाई व मांग सुरक्षित)`
            : `🧹 Removed ${r.prunedNodes} mid-pipe junction(s) (${r.mergedLinks} pipes merged • bends & demand preserved)`);
          ctxApi.fullRefresh(false, skipLayoutSolve());
        } else {
          if (st.history.length) st.history.pop();
          root.WL.UI.toast(isHi
            ? 'कोई अनावश्यक बीच का (डिग्री-2) जंक्शन नहीं मिला'
            : 'No unnecessary intermediate (degree-2) junctions found');
        }
      });
    });

    host.querySelectorAll('[data-pidx]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const idx = Number(tr.getAttribute('data-pidx'));
        const prob = qa.problems[idx];
        if (!prob) return;
        if (root.WL.Canvas && root.WL.Canvas.focusProblem) {
          root.WL.Canvas.focusProblem(prob);
        } else if (Number.isFinite(Number(prob.x)) && Number.isFinite(Number(prob.y))) {
          root.WL.Canvas.zoomTo(Number(prob.x), Number(prob.y), 8.0);
        }
      });
    });
  }

  // =========================================================================
  // TAB 3: POPULATION (Ward Table Annex 2.7 + ULB Census + 6-Method Radio + SVG Chart + Load Alloc)
  // =========================================================================
  function renderTabPopulation(host, ctxApi) {
    const st = S();
    const P = root.WL.Population;
    const pop = st.population;
    const isHi = st.lang === 'hi';
    const isSewer = st.module === 'sewer';

    const pf = P.projectForecast(st), wm = pf.wards;
    const Town = root.WL.TownWards, byCharacter = pf.wardGrowth === 'character';

    const stageMld = pop.stageUse === 'base' ? pf.baseMld : pop.stageUse === 'inter' ? pf.interMld : pf.ultMld;
    const selMethodObj = pf.methods.find((m) => m.key === pf.selectedKey) || pf.methods[0];
    st.stepDone.population = !pf.noPopulationData;

    const say = (hi, en) => (isHi ? hi : en);
    const short = { core: 'Core', high: 'High', medium: 'Medium', low: 'Far-open' };
    const meaning = { core: say('Core: भरा हुआ पुराना इलाका', 'Core: saturated old town'), high: say('High: घना, विकसित', 'High: dense, developed'), medium: say('Medium: विकसित हो रहा', 'Medium: developing'), low: say('Far-open: बाहरी खुला इलाका', 'Far-open: open outskirts') };
    const inTown = (w) => (pop.town ? Town.find(pop.town, w) : null);
    const wardRows = pop.wards.map((w, idx) => {
      const c = wm.rows[idx] || {}, f = inTown(w);
      const mark = !pop.town ? '' : f && f.how !== 'no' ? `<span title="${esc(say('शहर की सूची में मिला', 'Found in the town list'))}">✔</span>`
        : f ? `<button class="btn-tiny" data-wfill="${idx}" title="${esc(say(`सिर्फ़ नंबर मिला: ${f.ward.name}। दबाने पर यही वार्ड भरेगा`, `Only the number matches: ${f.ward.name}. Press to take this ward`))}">⚠ ${esc(f.ward.name)}?</button>`
          : `<span title="${esc(say('शहर की सूची में नहीं मिला', 'Not in the town list'))}">✖</span>`;
      const opts = P.CHAR_KEYS.map((k) => `<option value="${k}" ${k === w.character ? 'selected' : ''}>${esc(short[k])}</option>`).join('');
      return `<tr data-wi="${idx}">
        <td><input data-wf="no" type="text" value="${esc(w.no)}" style="width:34px" title="${esc(say('वार्ड नंबर', 'Ward number'))}"/></td>
        <td colspan="3"><input data-wf="name" type="text" value="${esc(w.name)}" style="width:100%;min-width:90px" title="${esc(w.name)}"/></td>
        <td colspan="2"><select data-wf="character" style="width:100%" title="${esc(P.CHAR_KEYS.map((k) => meaning[k]).join('\n'))}">${opts}</select></td>
        <td>${mark}</td>
        <td><button class="btn-tiny" data-wdel="${idx}" title="${esc(say('यह वार्ड हटाएँ', 'Remove this ward'))}">×</button></td>
      </tr><tr data-wi="${idx}" style="border-bottom:2px solid var(--border)">
        <td></td>
        <td><input data-wf="pop" type="number" min="0" value="${w.pop || ''}" placeholder="0" style="width:62px"/></td>
        <td><input data-wf="pctCovered" type="number" min="0" max="100" value="${c.pctCovered}" style="width:50px"/></td>
        <td><input data-wf="areaHa" type="number" min="0" value="${w.areaHa || ''}" placeholder="?" style="width:48px"/></td>
        <td title="${esc(say('लोग प्रति हेक्टेयर', 'Persons per hectare'))}">${w.areaHa > 0 ? c.curDensity || 0 : '–'}</td>
        <td colspan="3"><b>${(c.ultPop || 0).toLocaleString()}</b></td>
      </tr>`;
    }).join('');

    // The characters: their factors, densities and the town's people the Far-open wards are balanced on
    const townSum = pop.town ? Town.peopleByCharacter(pop.town, pop.dens) : null, dens = P.densitiesOf(pop.dens);
    const people = townSum ? townSum.people : pf.ownPeople || { core: 0, high: 0, medium: 0, low: 0 }, balanced = byCharacter && pf.chosen.balance && !pf.chosen.balance.error;
    const growthRows = P.CHAR_KEYS.map((k) => {
      const used = byCharacter ? pf.chosen.factors[k] : pf.growth[k];
      return `<tr><td title="${esc(meaning[k])}">${esc(short[k])}</td><td>${k === 'low' ? say('बाकी', 'rest') : `<input data-dens="${k}" type="number" min="1" value="${dens[k]}" style="width:42px"/>`}</td>
        ${used.map((v, j) => `<td>${k === 'low' ? (byCharacter ? `<b>${v.toFixed(3)}</b>` : '–') : `<input data-grow="${k}" data-j="${j}" type="number" step="0.01" min="0.01" value="${pf.growth[k][j]}" style="width:44px"/>`}</td>`).join('')}
        <td>${people[k].toLocaleString()}</td></tr>`;
    }).join('');
    const kept = Town.towns();

    const cenRows = pop.census.map((c, idx) => `<tr data-ci="${idx}">
      <td><input data-cf="year" type="number" value="${c.year}" style="width:65px"/></td>
      <td><input data-cf="pop" type="number" value="${c.pop}" style="width:95px"/></td>
      <td><button class="btn-tiny" data-cdel="${idx}" ${pop.census.length <= 2 ? 'disabled' : ''}>×</button></td>
    </tr>`).join('');

    const methodRows = pf.methods.map((m) => {
      const sel = m.key === pf.selectedKey;
      return `<tr class="clickable${sel ? ' sel' : ''}" data-pm="${m.key}">
        <td><input type="radio" name="t3m" ${sel ? 'checked' : ''} style="width:auto;margin-right:4px"/><span style="display:inline-block;width:8px;height:8px;background:${m.color};margin-right:4px"></span>${esc(isHi ? m.hi : m.shortName)}${m.key === pf.recommendedKey ? ` <span class="badge ok">${say('सुझाव', 'Rec')}</span>` : ''}</td>
        <td>${m.projectBase.toLocaleString()}</td>
        <td>${m.projectInter.toLocaleString()}</td>
        <td><b>${m.projectUlt.toLocaleString()}</b></td>
        <td>${m.ratioToLast.toFixed(2)}×</td>
      </tr>`;
    }).join('');

    const farOpen = pf.warnings.find((w) => /^far_open/.test(w.code)), cityWarns = pf.warnings.filter((w) => ['city_unknown', 'big_city_lpcd', 'high_loss'].includes(w.code)),
      warns = [...pf.warnings.filter((w) => w !== farOpen && !cityWarns.includes(w)), ...wm.advisories];
    const fireShare = isSewer ? 0 : P.fireKld(pf.cityPop.ult) * pf.designPopUlt / Math.max(1, pf.cityPop.ult);

    const settled = pf.designPopUlt, floating = pf.floatingIn ? pf.enteredPop - settled : Math.round(settled * pf.floatingPct / 100), fmt = (v) => v.toLocaleString();
    const floatNote = pf.floatingIn
      ? say(`भरी आबादी ${fmt(pf.enteredPop)} में ${pf.floatingPct}% फ्लोटिंग शामिल: ${fmt(settled)} स्थायी + ${fmt(floating)} फ्लोटिंग`, `${fmt(pf.enteredPop)} entered, with ${pf.floatingPct}% floating in it: ${fmt(settled)} resident + ${fmt(floating)} floating`)
      : say(`${fmt(settled)} स्थायी + ${pf.floatingPct}% फ्लोटिंग ${fmt(floating)} = ${fmt(settled + floating)}`, `${fmt(settled)} resident + ${pf.floatingPct}% floating ${fmt(floating)} = ${fmt(settled + floating)}`);

    host.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi hi"><div class="kpi-l">${isHi ? `${pf.ultYear} की आबादी` : `Ult Pop (${pf.ultYear})`}</div><div class="kpi-v">${pf.designPopUlt.toLocaleString()}</div><div class="kpi-s">Base ${pf.designPopBase.toLocaleString()}</div></div>
        <div class="kpi"><div class="kpi-l">${isSewer ? 'Sewage MLD' : 'Gross MLD'}</div><div class="kpi-v">${stageMld.toFixed(2)} MLD</div><div class="kpi-s">${isSewer ? `+${pf.floatingPct}% Floating` : say(`${pf.lossPct}% रिसाव, ${pf.floatingPct}% floating व आग समेत`, `with ${pf.lossPct}% losses, ${pf.floatingPct}% floating, fire`)}</div></div>
        <div class="kpi ok"><div class="kpi-l">${isHi ? 'चयनित विधि' : 'Method'}</div><div class="kpi-v" style="font-size:13px">${pf.isDirectPop ? (isHi ? 'सीधा मान' : 'Direct Pop') : esc(isHi ? selMethodObj.hi : selMethodObj.shortName)}</div><div class="kpi-s">${pop.stageUse === 'base' ? 'Base' : pop.stageUse === 'inter' ? '+15 yr' : '+30 yr'}</div></div>
      </div>

      ${farOpen ? `<div class="callout warn">⚠ ${esc(isHi ? farOpen.hi : farOpen.en)}${farOpen.code === 'far_open_none' ? '' : `<br/><button data-fit class="btn-tiny">⇅ ${say('गुणक शहर से मिलाएँ', 'Fit factors')}</button>`}</div>` : ''}
      <div class="card">
        <div class="card-head">
          <span>🏙️ ${say('पूरे शहर की वार्ड सूची', "The town's ward list")}</span>
          <div class="field-row">
            <button id="t3TownImp" class="btn-tiny" title="${esc(say('पूरे शहर के वार्डों की Excel या CSV पढ़ें', 'Read the Excel or CSV of all wards of the town'))}">⬆ ${say('Excel भरें', 'Import Excel')}</button>
            <button id="t3TownExp" class="btn-tiny" title="${esc(say('सूची Excel में निकालें; सूची न हो तो भरने के लिए खाली Excel मिलेगी', 'Write the list to Excel; without a list, an Excel to fill in'))}">⬇ ${pop.town ? 'Excel' : say('खाली Excel', 'Blank Excel')}</button>
          </div>
        </div>
        ${kept.length || pop.town ? `<label class="field"><span>${say('शहर', 'Town')}</span><select id="t3Town"><option value="">${say('— कोई नहीं —', '— none —')}</option>${pop.town ? `<option value="*" selected>${esc(pop.town.name)} (${pop.town.rows.length}${pop.town.year ? `, ${pop.town.year}` : ''})</option>` : ''}${kept.filter((n) => !pop.town || n !== pop.town.name).map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('')}</select></label>` : ''}
        ${pop.town ? `<button id="t3Pick" class="btn btn-primary" style="width:100%">☑ ${say('सूची से प्रोजेक्ट के वार्ड चुनें', "Choose the project's wards from the list")}</button>
          ${townSum.unknown ? `<div class="callout warn">⚠ ${say(`${townSum.unknown} वार्डों का न चरित्र है न क्षेत्रफल, इसलिए वे मिलान में नहीं गिने गए।`, `${townSum.unknown} ward(s) have neither a character nor an area and are left out of the balance.`)}</div>` : ''}`
    : `<div style="font-size:11px;color:var(--text-muted)">${say('सूची एक बार भरें; वह इस शहर के हर प्रोजेक्ट में मिलेगी।', 'Import the list once; every project of this town can use it.')}</div>`}
      </div>

      <div class="card">
        <div class="card-head">
          <span>🏘️ ${say('प्रोजेक्ट के वार्ड', "The project's wards")} (${pop.wards.length})</span>
          <div class="field-row">
            <button id="t3AddWard" class="btn-tiny" title="${esc(say('खाली वार्ड जोड़ें', 'Add an empty ward'))}">+ ${say('वार्ड', 'Ward')}</button>
            <button id="t3AutoChar" class="btn-tiny" title="${esc(say('सबका चरित्र घनत्व (लोग प्रति हेक्टेयर) से तय करें', 'Set every character by density (persons per hectare)'))}">↻ ${say('घनत्व से', 'By density')}</button>
            <button id="t3ExpWard" class="btn-tiny" title="${esc(say('ये वार्ड CSV में निकालें', 'Write these wards to CSV'))}">⬇ CSV</button>
          </div>
        </div>
        <div class="tbl-wrap" style="max-height:230px"><table class="wl-tbl"><thead><tr><th>${say('नं.', 'No.')}</th><th>${say('आबादी', 'People')}</th><th title="${esc(say('प्रोजेक्ट में शामिल हिस्सा', 'Share inside the project'))}">%</th><th>ha</th><th>${say('घनत्व', '/ha')}</th><th colspan="3">${pf.ultYear}</th></tr></thead><tbody>${wardRows}</tbody></table></div>
        <div class="grid-2">
          <label class="field"><span>${say('वार्ड आबादी का वर्ष', 'Year of these people')}</span><input id="t3WardYr" type="number" value="${pop.wardYear || ''}" placeholder="${pf.series[pf.series.length - 1].year}"/></label>
          <label class="field"><span>${say('वार्ड कैसे बढ़ें', 'Wards grow')}</span><select id="t3Grow"><option value="character" ${pop.wardGrowth === 'character' ? 'selected' : ''}>${say('चरित्र के हिसाब से', 'by character')}</option><option value="town" ${pop.wardGrowth !== 'character' ? 'selected' : ''}>${say('सब एक दर से', 'all alike')}</option></select></label>
        </div>
        <details class="wl-details" ${st.uiGrowthOpen ? 'open' : ''} id="t3GrowthBox"><summary>${say('चरित्र के गुणक और मिलान', 'Factors of the characters and balance')}</summary>
          <div class="tbl-wrap" style="margin-top:5px"><table class="wl-tbl"><thead><tr><th>${say('चरित्र', 'Character')}</th><th title="${esc(say('इससे ज़्यादा लोग प्रति हेक्टेयर', 'Persons per hectare above'))}">&gt;/ha</th><th>${pf.baseYear}</th><th>${pf.interYear}</th><th>${pf.ultYear}</th><th>${pop.town ? say('शहर में', 'In town') : say('प्रोजेक्ट में', 'In project')}</th></tr></thead><tbody>${growthRows}</tbody></table></div>
          <div style="font-size:11px;color:var(--text-muted)">${!byCharacter ? say('अभी सब वार्ड शहर की एक ही दर से बढ़ रहे हैं; ये गुणक नहीं लगे।', "All wards grow at the town's one rate now; these factors are not used.")
    : !balanced ? '' : pop.town ? say(`Far-open का गुणक ${esc(pop.town.name)} के सभी वार्डों से निकला है, ताकि शहर का जोड़ चुनी विधि के बराबर रहे।`, `Far-open is balanced over all wards of ${esc(pop.town.name)}, so the town adds up to the chosen method.`)
      : say('शहर की सूची नहीं है, इसलिए Far-open का मिलान सिर्फ़ इन्हीं वार्डों से हुआ है। सूची भरने पर पूरे शहर से होगा।', 'Without a town list Far-open is balanced over these wards only; with one, over the whole town.')}</div>
          <div class="field-row"><button data-fit class="btn-tiny" ${byCharacter ? '' : 'disabled'} title="${esc(say('तीनों गुणक इस शहर की वृद्धि के अनुपात में बदलें', "Scale the three factors to this town's growth"))}">⇅ ${say('गुणक शहर से मिलाएँ', 'Fit factors')}</button>
          <button id="t3Std" class="btn-tiny" title="${esc(say('गुणक और घनत्व की मूल सीमाएँ वापस लाएँ', 'Bring back the standard factors and densities'))}">↺ ${say('मूल गुणक', 'Standard')}</button></div>
        </details>
      </div>

      <div class="card">
        <div class="card-head"><span>📊 ${isHi ? 'ULB जनगणना व पैरामीटर' : 'ULB Census & Parameters'}</span><button id="t3AddDec" class="btn-tiny" title="${esc(say('जनगणना की खाली पंक्ति जोड़ें', 'Add an empty census row'))}">+ ${say('दशक', 'Decade')}</button></div>
        <div class="grid-2">
          <label class="field">
            <span>🎯 ${say('सीधी अंतिम आबादी (खाली = प्रक्षेपण से)', 'Direct ultimate population (empty = forecast)')}</span>
            <input id="t3DirectPop" type="number" min="0" step="100" value="${Number(pop.directUltPop) > 0 ? Math.round(Number(pop.directUltPop)) : ''}" placeholder="${say('जैसे 479189', 'e.g. 479189')}"/>
          </label>
          <label class="chk-row" style="align-self:end;padding-bottom:7px" title="${esc(say('ऑन: भरी आबादी में फ्लोटिंग पहले से शामिल है। ऑफ: फ्लोटिंग अलग से जुड़ेगी। प्रक्षेपण से निकली आबादी में हमेशा अलग से जुड़ती है', 'On: the population entered already holds the floating people. Off: they are added to it. To a forecast population they are always added'))}"><input id="t3FloatIn" type="checkbox" ${pf.floatingIn ? 'checked' : ''} ${pf.isDirectPop ? '' : 'disabled'}/><span>Floating adjusted</span></label>
          ${pf.isDirectPop ? `<div id="t3FloatNote" style="grid-column:1 / -1;font-size:11px;color:var(--text-dim)">👥 ${floatNote}</div>` : ''}
          ${isSewer ? '' : `<label class="field" style="grid-column:1 / -1">
            <span>🏙️ ${say(`पूरे शहर की ${pf.ultYear} की आबादी (आग के पानी के लिए)`, `Population of the entire city in ${pf.ultYear} (for the fire demand)`)}</span>
            <input id="t3CityPop" type="number" min="0" step="1000" value="${Number(pop.cityUltPop) > 0 ? Math.round(Number(pop.cityUltPop)) : ''}" placeholder="${pf.cityKnown === 'census' ? say(`जनगणना से: ${pf.cityPop.ult.toLocaleString()}`, `from the census: ${pf.cityPop.ult.toLocaleString()}`) : say('उपलब्ध नहीं — भरें', 'not available — enter it')}"/>
          </label>
          ${pf.noPopulationData ? '' : `<div style="grid-column:1 / -1;font-size:11px;color:var(--text-dim)">🔥 ${say(`आग का पानी: शहर के ${pf.cityPop.ult.toLocaleString()} लोगों का ${Math.round(P.fireKld(pf.cityPop.ult)).toLocaleString()} KL/दिन; इस प्रोजेक्ट का हिस्सा ${Math.round(fireShare).toLocaleString()} KL/दिन`, `Fire demand: ${Math.round(P.fireKld(pf.cityPop.ult)).toLocaleString()} KLD for the city's ${pf.cityPop.ult.toLocaleString()} people; this project's share ${Math.round(fireShare).toLocaleString()} KLD`)}</div>`}
          ${cityWarns.length ? `<div id="t3CityWarn" class="callout warn" style="grid-column:1 / -1">${cityWarns.map((w) => `⚠ ${esc(isHi ? w.hi : w.en)}`).join('<br/>')}</div>` : ''}`}
          <label class="field"><span>${say('आधार वर्ष', 'Base year')}</span><input id="t3BaseYr" type="number" value="${pop.baseYear}"/></label>
          <label class="field"><span>${say('पानी, लीटर/व्यक्ति/दिन', 'LPCD')}</span><input id="t3Lpcd" type="number" value="${pop.lpcd}"/></label>
          <label class="field"><span>${say('बाहर से आने वाले %', 'Floating %')}</span><input id="t3Float" type="number" value="${pop.floatingPct}"/></label>
          ${isSewer ? '' : `<label class="field"><span>${say('वितरण की हानि %', 'Distribution losses %')}</span><input id="t3Loss" type="number" min="0" max="35" step="1" value="${pf.lossPct}"/></label>`}
          <label class="field"><span>${say('मांग किस चरण की', 'Stage')}</span><select id="t3Stage"><option value="ult" ${pop.stageUse === 'ult' ? 'selected' : ''}>+30 yr</option><option value="inter" ${pop.stageUse === 'inter' ? 'selected' : ''}>+15 yr</option><option value="base" ${pop.stageUse === 'base' ? 'selected' : ''}>Base</option></select></label>
          <label class="field adv-only"><span>${say('अधिकतम घनत्व /ha', 'Saturation /ha')}</span><input id="t3Sat" type="number" value="${pop.satDensity}"/></label>
        </div>
        <details class="wl-details"><summary>${isHi ? `पूरे शहर की जनगणना (${pop.census.length} दशक)` : `Whole City Census (${pop.census.length} Decades)`}</summary>
          <div class="tbl-wrap" style="max-height:125px;margin-top:5px"><table class="wl-tbl"><thead><tr><th>Year</th><th>ULB City Pop</th><th></th></tr></thead><tbody>${cenRows}</tbody></table></div>
        </details>
      </div>

      <div class="card">
        <div class="card-head">
          <span>📈 ${isHi ? '6 CPHEEO विधियों की तुलना व ग्राफ़' : '6 CPHEEO Methods & Projection Chart'}</span>
          <button id="t3EnlargeChart" class="btn-tiny" title="${isHi ? 'ग्राफ़ बड़ा करके देखें' : 'View enlarged chart'}">⤢ ${isHi ? 'बड़ा देखें' : 'Enlarge'}</button>
        </div>
        <div class="tbl-wrap"><table class="wl-tbl"><thead><tr><th>Method</th><th>${pf.baseYear}</th><th>${pf.interYear}</th><th>${pf.ultYear}</th><th>×</th></tr></thead><tbody>${methodRows}</tbody></table></div>
        <div style="font-size:10.5px;font-family:var(--mono);color:var(--text-muted)">X=${Math.round(pf.xBar).toLocaleString()}, Y=${Math.round(pf.yBar).toLocaleString()}, r=${pf.rGeomPct.toFixed(1)}%, S=${pf.sAvgChangePct >= 0 ? '+' : ''}${pf.sAvgChangePct}%</div>
        ${warns.length ? `<div class="callout warn">${warns.map((w) => `⚠ ${esc(isHi ? w.hi : w.en)}`).join('<br/>')}</div>` : ''}
        <div id="t3ChartBox" style="cursor:zoom-in" title="${isHi ? 'बड़ा देखने हेतु क्लिक करें' : 'Click to enlarge'}">${P.buildChartSVG(pf)}</div>
      </div>`;

    host.querySelectorAll('[data-wf]').forEach((el) => el.addEventListener('change', () => {
      const i = Number(el.closest('tr').getAttribute('data-wi')), f = el.getAttribute('data-wf');
      const v = (f === 'name' || f === 'character' || f === 'no') ? el.value.trim() : root.WL.UI.readNumber(el, pop.wards[i][f], { min: 0, max: f === 'pctCovered' ? 100 : undefined, empty: f === 'pctCovered' ? 100 : 0 });
      if (v === null) return;
      pop.wards[i][f] = v;
      if ((f === 'name' || f === 'no') && pop.town) { // an empty row takes its ward from the town's list
        const hit = Town.find(pop.town, f === 'no' ? { no: v, name: '' } : { no: '', name: v });
        if (hit && !(pop.wards[i].pop > 0)) Town.fill(pop.wards[i], hit.ward, pop.dens);
      }
      renderTabPopulation(host, ctxApi);
    }));
    host.querySelectorAll('[data-wdel]').forEach((b) => b.addEventListener('click', () => { pop.wards.splice(Number(b.getAttribute('data-wdel')), 1); renderTabPopulation(host, ctxApi); }));
    host.querySelector('#t3AddWard').addEventListener('click', () => { pop.wards.push({ no: pop.wards.length + 1, name: `Ward ${pop.wards.length + 1}`, character: 'medium', pop: 0, pctCovered: 100, households: 0, areaHa: 0 }); renderTabPopulation(host, ctxApi); });
    host.querySelector('#t3AutoChar').addEventListener('click', () => { pop.wards = pop.wards.map((w) => Object.assign({}, w, { character: P.characterOf(w.pop, w.areaHa, pop.dens) || w.character })); renderTabPopulation(host, ctxApi); });
    host.querySelector('#t3ExpWard').addEventListener('click', () => {
      const safeCsv = (v) => {
        let s = String(v == null ? '' : v);
        if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const csv = ['WardNo,Name,Character,Pop,AreaHa'].concat(pop.wards.map((w) => [w.no, w.name, w.character, w.pop, w.areaHa].map(safeCsv).join(','))).join('\n');
      root.WL.UI.downloadText(csv, `${root.WL.UI.safeSlug(st.projectName)}-wards.csv`, 'text/csv');
    });
    host.querySelectorAll('[data-cf]').forEach((el) => el.addEventListener('change', () => {
      const i = Number(el.closest('tr').getAttribute('data-ci')), f = el.getAttribute('data-cf');
      const v = root.WL.UI.readNumber(el, pop.census[i][f], f === 'year' ? { min: 1800, max: 2200 } : { min: 0 });
      if (v !== null) { pop.census[i][f] = v; renderTabPopulation(host, ctxApi); }
    }));
    host.querySelectorAll('[data-cdel]').forEach((b) => b.addEventListener('click', () => { if (pop.census.length > 2) { pop.census.splice(Number(b.getAttribute('data-cdel')), 1); renderTabPopulation(host, ctxApi); } }));
    host.querySelector('#t3AddDec').addEventListener('click', () => {
      const last = pop.census[pop.census.length - 1];
      pop.census.push({ year: last ? last.year + 10 : 2001, pop: 0 }); // 0 = not entered yet, never an invented figure
      renderTabPopulation(host, ctxApi);
    });
    const bindNum = (sel, key, lim) => { const el = host.querySelector(sel); if (el) el.addEventListener('change', () => { const v = root.WL.UI.readNumber(el, pop[key], lim); if (v !== null) { pop[key] = v; renderTabPopulation(host, ctxApi); } }); };
    bindNum('#t3DirectPop', 'directUltPop', { min: 0, empty: 0 }); // empty = forecast from the census
    if (!isSewer) bindNum('#t3CityPop', 'cityUltPop', { min: 0, empty: 0 }); // empty = from the census
    bindNum('#t3BaseYr', 'baseYear', { min: 1900, max: 2200 }); bindNum('#t3Lpcd', 'lpcd', { min: 40, max: 500 });
    const lossEl = host.querySelector('#t3Loss');
    if (lossEl) lossEl.addEventListener('change', () => { const v = root.WL.UI.readNumber(lossEl, st.waterCriteria.lossPct, { min: 0, max: 35 }); if (v !== null) { st.waterCriteria.lossPct = v; renderTabPopulation(host, ctxApi); } });
    bindNum('#t3Float', 'floatingPct', { min: 0, max: 30 }); bindNum('#t3Sat', 'satDensity', { min: 50 });
    bindNum('#t3WardYr', 'wardYear', { min: 1900, max: pf.baseYear, empty: 0 });
    const redraw = () => renderTabPopulation(host, ctxApi), on = (sel, ev, fn) => { const el = host.querySelector(sel); if (el) el.addEventListener(ev, fn); };
    on('#t3FloatIn', 'change', (e) => { pop.floatingIn = e.target.checked; redraw(); });
    on('#t3Grow', 'change', (e) => { pop.wardGrowth = e.target.value; redraw(); });
    on('#t3GrowthBox', 'toggle', (e) => { st.uiGrowthOpen = e.target.open; });
    on('#t3Std', 'click', () => { pop.growth = {}; pop.dens = pop.town ? Object.assign({}, pop.town.densities) : {}; redraw(); });
    host.querySelectorAll('[data-fit]').forEach((b) => b.addEventListener('click', () => {
      const g = P.fitGrowth(people, pf.chosen.townRatio);
      if (!g) { root.WL.UI.toast(say('⚠ गुणक नहीं निकल सके — जनगणना और वार्डों की आबादी जाँचें।', '⚠ The factors could not be fitted — check the census and the wards.')); return; }
      pop.growth = { core: g.core, high: g.high, medium: g.medium }; redraw();
    }));
    host.querySelectorAll('[data-grow]').forEach((el) => el.addEventListener('change', () => {
      const k = el.getAttribute('data-grow'), j = Number(el.getAttribute('data-j')), v = root.WL.UI.readNumber(el, pf.growth[k][j], { min: 0.01, max: 20 });
      if (v !== null) { const row = pf.growth[k].slice(); row[j] = v; pop.growth = Object.assign({}, pop.growth, { [k]: row }); redraw(); }
    }));
    host.querySelectorAll('[data-dens]').forEach((el) => el.addEventListener('change', () => {
      const k = el.getAttribute('data-dens'), v = root.WL.UI.readNumber(el, dens[k], { min: 1 });
      if (v !== null) { pop.dens = Object.assign({}, pop.dens, { [k]: v }); redraw(); }
    }));
    host.querySelectorAll('[data-wfill]').forEach((b) => b.addEventListener('click', () => { const w = pop.wards[Number(b.getAttribute('data-wfill'))], f = inTown(w); if (f) Town.fill(w, f.ward, pop.dens); redraw(); }));
    on('#t3TownExp', 'click', () => {
      const list = pop.town || { name: '', year: pop.wardYear || 0, rows: [], census: [], densities: pop.dens };
      root.WL.UI.downloadBytes(Town.buildXlsx(list), `${root.WL.UI.safeSlug(list.name || 'town')}-wards.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    });
    on('#t3Town', 'change', (e) => {
      if (e.target.value === '*') return;
      if (!e.target.value) { pop.town = null; redraw(); return; }
      const list = Town.load(e.target.value);
      if (list) takeTown(list, []); else redraw();
    });
    on('#t3TownImp', 'click', () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = '.xlsx,.xls,.csv,.txt';
      inp.addEventListener('change', async () => {
        const file = inp.files && inp.files[0];
        if (!file) return;
        const r = await Town.readFile(file.name, new Uint8Array(await file.arrayBuffer()));
        if (st.population !== pop) return;
        if (!r.ok) {
          root.WL.UI.toast(r.error === 'password' ? say('⚠ File पर password है, इसलिए नहीं पढ़ी जा सकी।', '⚠ The file has a password and cannot be read.')
            : r.error === 'xls' ? say('⚠ यह file खराब है या Excel की नहीं है।', '⚠ The file is damaged or no Excel file.')
              : say('⚠ वार्डों की तालिका नहीं मिली। "खाली Excel" निकालकर उसी में भरें।', '⚠ No table of wards found. Take the "Blank Excel" and fill that in.'));
          return;
        }
        if (!Town.keep(r.list)) r.list.notes.push({ hi: 'सूची दूसरे प्रोजेक्टों के लिए सहेजी नहीं जा सकी; इस प्रोजेक्ट में है', en: 'The list could not be kept for other projects; it is in this one' });
        takeTown(Town.clean(r.list), r.list.notes);
      });
      inp.click();
    });
    on('#t3Pick', 'click', pickWards);

    // The town's list into this project: its census, densities and year, and the wards already here
    async function takeTown(list, notes) {
      const told = notes.map((n) => esc(say(n.hi, n.en)));
      root.WL.State.dropSamplePopulation();
      const sameCensus = JSON.stringify(list.census) === JSON.stringify(P.parseCensus(pop.census));
      if (list.census.length >= 2 && !sameCensus) {
        const go = !P.parseCensus(pop.census).length || await root.WL.UI.ask(say('📊 सूची में शहर की जनगणना भी है', "📊 The list has the town's census too"),
          say(`प्रोजेक्ट में भरी जनगणना की जगह ${esc(list.name)} की सूची वाली (${list.census.length} वर्ष) लगाएँ?`, `Replace the census of this project by the one of ${esc(list.name)} (${list.census.length} years)?`),
          [{ label: say('मेरी रहने दें', 'Keep mine'), value: false }, { label: say('सूची वाली लगाएँ', 'Take the list’s'), value: true, cls: 'btn-primary' }]);
        if (st.population !== pop) return;
        if (go) pop.census = list.census.map((c) => Object.assign({}, c));
      }
      pop.town = list; pop.dens = Object.assign({}, list.densities);
      if (list.year) pop.wardYear = Math.min(list.year, pop.baseYear);
      const res = Town.fillAll(list, pop.wards, pop.dens), few = (a) => a.slice(0, 8).map(esc).join(', ') + (a.length > 8 ? ' …' : '');
      if (res.changed.length) told.push(say('आबादी सूची की ली गई: ', 'People taken from the list: ') + few(res.changed.map((c) => `${c.name} ${c.from.toLocaleString()} → ${c.to.toLocaleString()}`)));
      if (res.byNumber.length) told.push(say('सिर्फ़ नंबर मिला, नाम अलग (नहीं भरे): ', 'Only the number matches, not filled: ') + few(res.byNumber));
      if (res.missing.length) told.push(say('सूची में नहीं मिले: ', 'Not in the list: ') + few(res.missing));
      redraw();
      const head = say(`${esc(list.name)}: ${list.rows.length} वार्ड${list.year ? ` (${list.year})` : ''}। ${pop.wards.length ? `प्रोजेक्ट के ${res.filled} वार्ड इससे भरे।` : 'अब प्रोजेक्ट के वार्ड चुनें।'}`, `${esc(list.name)}: ${list.rows.length} wards${list.year ? ` (${list.year})` : ''}. ${pop.wards.length ? `${res.filled} of the project's wards filled from it.` : "Now choose the project's wards."}`);
      if (told.length) root.WL.UI.openModal(say('🏙️ वार्ड सूची', '🏙️ Ward list'), `<div style="font-size:13px;line-height:1.6">${head}<br/>⚠ ${told.slice(0, 12).join('<br/>⚠ ')}${told.length > 12 ? `<br/>… +${told.length - 12}` : ''}</div>`, [{ label: say('ठीक है', 'OK'), cls: 'btn-primary', onClick: root.WL.UI.closeModal }]);
      else root.WL.UI.toast(`✔ ${head.replace(/&amp;/g, '&')}`);
    }

    // Tick the wards of the project in the town's list
    function pickWards() {
      const list = pop.town, hit = pop.wards.map((w) => { const f = Town.find(list, w); return f && f.how !== 'no' ? list.rows.indexOf(f.ward) : -1; });
      const rows = list.rows.map((w, i) => { const c = Town.characterIn(w, pop.dens); return `<tr class="clickable" data-pick="${i}"><td><input type="checkbox" ${hit.includes(i) ? 'checked' : ''} style="width:auto"/></td><td>${esc(w.no)}</td><td>${esc(w.name)}</td><td>${c ? esc(short[c]) : '?'}</td><td>${w.pop === null ? '–' : w.pop.toLocaleString()}</td><td>${w.areaHa === null ? '–' : w.areaHa}</td></tr>`; }).join('');
      root.WL.UI.openModal(`☑ ${esc(list.name)}`,
        `<input id="t3PickFind" type="search" placeholder="${esc(say('नंबर या नाम से खोजें', 'Find by number or name'))}" style="width:100%;margin-bottom:6px"/>
         <div class="tbl-wrap" style="max-height:52vh"><table class="wl-tbl" style="width:100%"><thead><tr><th></th><th>${say('नं.', 'No.')}</th><th>${say('नाम', 'Name')}</th><th>${say('चरित्र', 'Character')}</th><th>${say('आबादी', 'People')} ${list.year || ''}</th><th>ha</th></tr></thead><tbody id="t3PickRows">${rows}</tbody></table></div><div id="t3PickSum" style="margin-top:6px;font-weight:600"></div>`,
        [{ label: say('रद्द करें', 'Cancel'), cls: 'btn', onClick: root.WL.UI.closeModal },
          { label: say('ये वार्ड लगाएँ', 'Use these wards'), cls: 'btn-primary', onClick: () => {
            const want = ticked();
            // Wards that are not in the list, or only by number, are the user's own and stay
            pop.wards = pop.wards.filter((w, i) => hit[i] < 0 || want.includes(hit[i]));
            want.filter((i) => !hit.includes(i)).forEach((i) => pop.wards.push(Town.fill({ no: '', name: '', character: 'medium', pop: 0, pctCovered: 100, households: 0, areaHa: 0 }, list.rows[i], pop.dens)));
            root.WL.UI.closeModal(); redraw();
          } }], { wide: true });
      const box = document.getElementById('t3PickRows'), sum = document.getElementById('t3PickSum');
      const ticked = () => Array.from(box.querySelectorAll('tr')).filter((tr) => tr.querySelector('input').checked).map((tr) => Number(tr.getAttribute('data-pick')));
      const count = () => { const t = ticked(); sum.textContent = say(`${t.length} वार्ड चुने, आबादी ${t.reduce((s, i) => s + (list.rows[i].pop || 0), 0).toLocaleString()}`, `${t.length} wards, ${t.reduce((s, i) => s + (list.rows[i].pop || 0), 0).toLocaleString()} people`); };
      box.addEventListener('click', (e) => { const tr = e.target.closest('tr'), c = tr && tr.querySelector('input'); if (c && e.target !== c) c.checked = !c.checked; count(); });
      document.getElementById('t3PickFind').addEventListener('input', (e) => { const q = e.target.value.trim().toLowerCase(); box.querySelectorAll('tr').forEach((tr) => { const w = list.rows[Number(tr.getAttribute('data-pick'))]; tr.style.display = !q || w.name.toLowerCase().includes(q) || String(w.no).toLowerCase() === q ? '' : 'none'; }); });
      count();
    }
    host.querySelector('#t3Stage').addEventListener('change', (e) => { pop.stageUse = e.target.value; renderTabPopulation(host, ctxApi); });
    host.querySelectorAll('[data-pm]').forEach((tr) => tr.addEventListener('click', () => { pop.selectedMethod = tr.getAttribute('data-pm'); renderTabPopulation(host, ctxApi); }));
    const openBigChart = () => {
      const mRows = pf.methods.map((m) => `<tr${m.key === pf.selectedKey ? ' style="font-weight:700"' : ''}>
        <td><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${m.color};margin-right:6px"></span>${esc(isHi ? m.hi : m.shortName)}${m.key === pf.recommendedKey ? ` <span class="badge ok">${say('सुझाव', 'Rec')}</span>` : ''}</td>
        <td>${m.projectBase.toLocaleString()}</td>
        <td>${m.projectInter.toLocaleString()}</td>
        <td><b>${m.projectUlt.toLocaleString()}</b></td>
        <td>${m.ratioToLast.toFixed(2)}×</td>
      </tr>`).join('');
      root.WL.UI.openModal(
        isHi ? '📈 जनसंख्या प्रक्षेपण ग्राफ़ (6 CPHEEO विधियाँ)' : '📈 Population Forecast Chart (6 CPHEEO Methods)',
        `<div style="margin-bottom:8px">${P.buildChartSVG(pf, { large: true })}</div>
         <div style="font-size:11.5px;font-family:var(--mono);color:var(--text-muted);margin-bottom:8px">X = ${Math.round(pf.xBar).toLocaleString()} • Y = ${Math.round(pf.yBar).toLocaleString()} • r = ${pf.rGeomPct.toFixed(1)}% • S = ${pf.sAvgChangePct >= 0 ? '+' : ''}${pf.sAvgChangePct}% • ${isHi ? 'डिज़ाइन मांग' : 'Design Demand'}: <b>${stageMld.toFixed(2)} MLD</b> (${pop.stageUse === 'base' ? pf.baseYear : pop.stageUse === 'inter' ? pf.interYear : pf.ultYear})</div>
         <div class="tbl-wrap" style="max-height:none;overflow:visible"><table class="wl-tbl" style="width:100%"><thead><tr><th>${isHi ? 'विधि (Method)' : 'Method'}</th><th>Base (${pf.baseYear})</th><th>+15 yr (${pf.interYear})</th><th>+30 yr (${pf.ultYear})</th><th>Ratio</th></tr></thead><tbody>${mRows}</tbody></table></div>`,
        [{ label: isHi ? 'बंद करें' : 'Close', cls: 'btn-primary', onClick: root.WL.UI.closeModal }],
        { wide: true }
      );
    };
    const bigBtn = host.querySelector('#t3EnlargeChart');
    const chartBox = host.querySelector('#t3ChartBox');
    if (bigBtn) bigBtn.addEventListener('click', openBigChart);
    if (chartBox) chartBox.addEventListener('click', openBigChart);
  }

  // =========================================================================
  // TAB 4: ZONING (Water OZ/DMA + Suggested OHTs + CWR | Sewer Multi-Option Comparator)
  // =========================================================================
  // The zoning's warnings, told in Hindi: [pattern, words with $1, $2 …]
  const ZONE_WARN_HI = [
    [/^Pop ([\d,]+) > ([\d,]+)/, 'आबादी $1, सीमा $2 से ज़्यादा'],
    [/^HSC ([\d,]+) > ([\d,]+)/, 'कनेक्शन $1, सीमा $2 से ज़्यादा'],
    [/^ΔGL ([\d.]+)m > ([\d.]+)m/, 'ज़मीन का उतार-चढ़ाव $1 m, सीमा $2 m से ज़्यादा'],
    [/^(\d+) junction\(s\) are joined to the rest of this zone only through another/, '$1 जंक्शन इस ज़ोन से सिर्फ़ दूसरे ज़ोन के रास्ते जुड़े हैं; सीमा के वाल्व बंद होने पर वहाँ पानी नहीं पहुँचेगा। उन्हें उस ज़ोन में डालें या अलग फ़ीडर दें'],
    [/^(\d+) junction\(s\) may get more than ([\d.]+) m/, '$1 जंक्शन पर दबाव $2 m से ज़्यादा हो सकता है; PRV देखें'],
    [/^(\d+) junction\(s\) get less than ([\d.]+) m from the existing tank/, '$1 जंक्शन को मौजूदा टंकी से $2 m से कम दबाव मिलेगा; बूस्टर या नई टंकी चाहिए'],
    [/^(\d+) junction\(s\) lie too high for the existing tank to give ([\d.]+) m/, '$1 जंक्शन इतने ऊँचे हैं कि मौजूदा टंकी $2 m दबाव नहीं दे सकती; पहले उनका GL जाँचें, फिर बूस्टर'],
    [/^(\d+) junction\(s\) lie outside the ([\d.]+) m/, '$1 जंक्शन की ज़मीन एक टंकी के बस ($2 m) से बाहर है; GL जाँचें, फिर PRV, बूस्टर या अलग ज़ोन'],
    [/^(\d+) junction\(s\) in (\d+) separate/, '$1 जंक्शन $2 अलग टुकड़ों में हैं, बाकी ज़ोन से कोई पाइप नहीं जुड़ा; नेटवर्क tab में Auto-Join चलाएँ या पाइप खींचें'],
    [/^Groundwater loss ([\d.]+)% > ([\d.]+)%/, 'पानी की हानि $1%, भूजल की सीमा $2% से ज़्यादा'],
    [/^Demand is ([\d.]+)% above three times the existing tank's ([\d.]+) KL/, 'मांग मौजूदा टंकी ($2 KL) के तीन गुने से $1% ज़्यादा है'],
    [/^Existing ESR ([\d.]+) KL < required ([\d.]+) KL/, 'मौजूदा टंकी $1 KL, ज़रूरत $2 KL; इलाका घटाएँ या नई टंकी जोड़ें'],
    [/^Existing ESR staging ([\d.]+)m < required ([\d.]+)m/, 'मौजूदा टंकी की ऊँचाई $1 m, ज़रूरत $2 m; बूस्टर या नीचा ज़ोन देखें']
  ];
  function zoneWarning(text, isHi) {
    if (!isHi) return text;
    const hit = ZONE_WARN_HI.find(([re]) => re.test(text));
    return hit ? hit[1].replace(/\$(\d)/g, (_, n) => hit[0].exec(text)[Number(n)]) : text;
  }

  function renderTabZoning(host, ctxApi) {
    const st = S();
    const isHi = st.lang === 'hi';

    if (st.module === 'sewer') {
      const cr = st.sewerCriteria;
      const cmp = st.zoning && st.zoning.options ? st.zoning : null;
      const optRows = cmp ? cmp.options.map((o) => {
        const sel = (st.sewerSelectedOpt || cmp.recommendedId) === o.id;
        return `<tr class="clickable${sel ? ' sel' : ''}" data-sopt="${esc(o.id)}">
          <td><b>${esc(o.id)}</b>${o.id === cmp.recommendedId && o.designed && !cmp.noneSound ? ` <span class="badge ok">${isHi ? 'सबसे सस्ता' : 'Best'}</span>` : ''}</td>
          <td>${o.zones}</td>
          <td>${o.psCount}</td>
          <td>${o.maxDepthM} m</td>
          <td>${!o.designed ? '–' : o.failLinks ? `<span class="badge err">${o.failLinks}</span>` : `<span class="badge ok">${isHi ? 'सब पास' : 'all pass'}</span>`}</td>
          <td><b>₹${(o.totalCostLakhs / 100).toFixed(2)} Cr</b></td>
        </tr>`;
      }).join('') : '';

      const oldPlan = cmp && !cmp.options.every((o) => o.designed), cutOff = cmp && cmp.options[0] ? Number(cmp.options[0].undrained) || 0 : 0;
      const cmpNotes = !cmp ? [] : [
        oldPlan ? (isHi ? 'यह तुलना पुराने version की है, जो गहराई और लागत का अंदाज़ा लगाता था। इसे दोबारा चलाएँ।' : 'This comparison is from an older version, which guessed depth and cost. Run it again.')
          : root.WL.State.zoningIsStale() ? (isHi ? 'तुलना के बाद मानक बदले हैं। इसे दोबारा चलाएँ।' : 'The settings were changed after this comparison. Run it again.') : '',
        cmp.noneSound ? (isHi ? 'किसी भी विकल्प में सभी सीवर पास नहीं हैं। सबसे कम फ़ेल वाला ऊपर है; अधिकतम गहराई, निकास की जगह या पाइप की लंबाई देखें।' : 'In no option do all sewers pass. The one with the fewest failures comes first; look at the depth limit, the outfall and the lengths.') : '',
        cutOff ? (isHi ? `${cutOff} मैनहोल से निकास तक रास्ता नहीं है; वे किसी विकल्प के डिज़ाइन में नहीं हैं।` : `${cutOff} manhole(s) have no way to the outfall; no option designs them.`) : ''
      ].filter(Boolean);
      host.innerHTML = `
        <div class="card">
          <div class="card-head"><span>🚰 ${isHi ? 'सीवर ज़ोनिंग पैरामीटर (CPHEEO 2013)' : 'Sewer Zoning Parameters (CPHEEO 2013)'}</span></div>
          <div class="grid-2">
            <label class="field"><span>Catalog</span><select id="t4SCat"><option value="UPJN_RCC_NP3_SRC" ${cr.catalog === 'UPJN_RCC_NP3_SRC' ? 'selected' : ''}>UPJN RCC NP3 SRC</option><option value="UPJN_DWC_SN8" ${cr.catalog === 'UPJN_DWC_SN8' ? 'selected' : ''}>UPJN HDPE DWC SN8</option></select></label>
            <label class="field"><span>Mode</span><select id="t4SMode"><option value="auto" ${cr.zoningMode === 'auto' ? 'selected' : ''}>Auto PS (Depth Trigger)</option><option value="fixed" ${cr.zoningMode === 'fixed' ? 'selected' : ''}>Fixed Outfalls Only</option></select></label>
            <label class="field"><span>Sewage LPCD</span><input id="t4SLpcd" type="number" value="${cr.sewageLpcd}"/></label>
            <label class="field"><span>Max Depth (m)</span><input id="t4SMaxD" type="number" step="0.5" value="${cr.maxDepthM}"/></label>
            <label class="field adv-only"><span>${isHi ? 'शुरू की गहराई (m)' : 'Start Depth (m)'}</span><input id="t4SStartD" type="number" min="1.2" step="0.1" value="${Math.max(1.2, Number(cr.startDepthM) || 0)}"/></label>
            <label class="field"><span>${isHi ? 'Flushing कितने दिन में' : 'Days between flushings'}</span><input id="t4SFlush" type="number" min="1" max="365" step="1" value="${cr.flushIntervalDays}"/></label>
            <label class="field adv-only"><span>Max Basins</span><input id="t4SMaxZ" type="number" min="1" max="8" value="${cr.maxTerrainZones}"/></label>
          </div>
          <div style="font-size:11px;color:var(--text-dim)">${isHi ? 'पाइप के ऊपर मिट्टी: शुरू के मैनहोल पर कम से कम 1.0 m, बाकी हर जगह 0.9 m।' : 'Earth over the pipe: at least 1.0 m at the manhole where a sewer starts, 0.9 m elsewhere.'}</div>
          <label class="field-row" style="font-size:11px"><input id="t4SDrop" type="checkbox" ${cr.bendDrop30mm ? 'checked' : ''} style="width:auto"/> 30mm bend drop (>10° deflection)</label>
          <div class="field-row">
            <button id="t4RunSewerZone" class="btn-primary">🗺️ ${isHi ? 'सीवर ज़ोनिंग विकल्प निकालें' : 'Compare Sewer Zoning Options'}</button>
            <button id="t4ExpSewerZoneDxf" class="btn-sm">⬇ ${isHi ? 'ज़ोन का नक्शा (DXF)' : 'Zoning DXF'}</button>
          </div>
        </div>
        ${cmp ? `<div class="card">
          <div class="card-head"><span>📊 ${isHi ? 'लागत व गहराई विकल्प तुलना (चुनने हेतु क्लिक करें)' : 'Zoning Cost & Depth Comparison (Click to Select)'}</span></div>
          ${cmpNotes.length ? `<div class="callout warn">${cmpNotes.map((n) => `⚠ ${esc(n)}`).join('<br/>')}</div>` : ''}
          <div class="tbl-wrap"><table class="wl-tbl"><thead><tr>${(isHi ? ['विकल्प', 'हिस्से', 'पंपिंग स्टेशन', 'गहराई', 'फ़ेल सीवर', 'कुल DPR'] : ['Option', 'Basins', 'Pumping st.', 'Depth', 'Failed sewers', 'Total DPR']).map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${optRows}</tbody></table></div>
          <div style="font-size:11px;color:var(--text-dim);margin-top:4px">${isHi ? 'हर विकल्प का पूरा डिज़ाइन और DPR (5 साल के O&M सहित) बनाकर तुलना हुई है। पंप की बिजली का खर्च इसमें नहीं है।' : 'Every option was designed and priced in full (with 5 years of O&M). Power for the pumps is not in it.'}</div>
        </div>` : ''}`;

      host.querySelector('#t4SCat').addEventListener('change', (e) => { cr.catalog = e.target.value; });
      host.querySelector('#t4SMode').addEventListener('change', (e) => { cr.zoningMode = e.target.value; });
      const bindCr = (sel, key, lim) => { const el = host.querySelector(sel); if (el) el.addEventListener('change', () => { const v = root.WL.UI.readNumber(el, cr[key], lim); if (v !== null) cr[key] = v; }); };
      bindCr('#t4SLpcd', 'sewageLpcd', { min: 20, max: 500 });
      bindCr('#t4SMaxD', 'maxDepthM', { min: 3.5, max: 30 });
      bindCr('#t4SStartD', 'startDepthM', { min: 1.2, max: 10 });
      bindCr('#t4SFlush', 'flushIntervalDays', { min: 1, max: 365 });
      bindCr('#t4SMaxZ', 'maxTerrainZones', { min: 1, max: 8 });
      host.querySelector('#t4SDrop').addEventListener('change', (e) => { cr.bendDrop30mm = e.target.checked; });
      host.querySelector('#t4RunSewerZone').addEventListener('click', async () => {
        // The options are designed with the flows the design will use: those of the population, or the user's own if they are to stay
        const P = root.WL.Population, pop = st.population, pf = P.forecastForState(st);
        const mld = pop.stageUse === 'base' ? pf.baseMld : pop.stageUse === 'inter' ? pf.interMld : pf.ultMld;
        if (pf.noPopulationData && !(st.network.nodes || []).some((n) => n.type === 'junction' && Number(n.demand) > 0)) {
          root.WL.UI.toast(isHi ? '⚠ आबादी दर्ज नहीं है, इसलिए सीवर में बहाव नहीं है। पहले Tab ③ में आबादी डालें।' : '⚠ No population entered, so the sewers carry no flow. Enter it in Tab ③ first.', 6000);
          return;
        }
        const whose = pf.noPopulationData ? 'keep' : await root.WL.UI.askLoads(isHi, mld);
        if (!whose) return;
        const compared = st.network;
        const res = await root.WL.UI.withBusy(isHi ? 'हर विकल्प का डिज़ाइन और लागत निकल रही है…' : 'Designing and pricing every option…', () => ctxApi.runEngine('zone_sewer', cr, st.sor, {
          popForecast: pf, loadStage: whose === 'apply' ? pop.stageUse : P.loadedStage(pop), loads: whose === 'apply' ? P.loadsFor(st.network, pop, pf, mld).make().demands : null
        }));
        if (!res || st.network !== compared) return; // stopped, or another project was opened meanwhile
        if (!res.ok) { root.WL.UI.toast(`⚠ ${(isHi && res.errorHi) || res.error}`, 8000); return; }
        root.WL.State.setZoning(res);
        st.sewerSelectedOpt = res.recommendedId;
        const selObj = res.options.find((o) => o.id === st.sewerSelectedOpt);
        if (selObj) root.WL.SewerZoning.applySewerZoneOption(st.network, selObj);
        st.stepDone.zoning = true;
        ctxApi.renderStepTabs(); // a design made for another option is out of date now
        ctxApi.setViewMode('zones');
        renderTabZoning(host, ctxApi);
        const best = res.options[0];
        root.WL.UI.toast(res.noneSound
          ? (isHi ? `⚠ ${res.options.length} विकल्प देखे; किसी में सभी सीवर पास नहीं हैं।` : `⚠ ${res.options.length} options compared; in none do all sewers pass.`)
          : (isHi ? `✔ ${res.options.length} विकल्प देखे। सबसे सस्ता: ${best.id}, ₹${(best.totalCostLakhs / 100).toFixed(2)} Cr` : `✔ ${res.options.length} options compared. Cheapest: ${best.id}, ₹${(best.totalCostLakhs / 100).toFixed(2)} Cr`), 6000);
      });
      host.querySelector('#t4ExpSewerZoneDxf').addEventListener('click', () => {
        const dxf = root.WL.DxfWriter.exportPlanDXF(st.network, st.results, { zoning: st.zoning, sewerSelectedOpt: st.sewerSelectedOpt });
        root.WL.UI.downloadText(dxf, `${root.WL.UI.safeSlug(st.projectName)}-sewer-zoning.dxf`, 'application/dxf');
        root.WL.State.registerOutput({ id: 'sewer_zoning_dxf', kind: 'DXF', title: 'Sewer Zoning DXF', detail: `${st.sewerSelectedOpt || 'Basins'}` });
      });
      host.querySelectorAll('[data-sopt]').forEach((tr) => tr.addEventListener('click', () => {
        st.sewerSelectedOpt = tr.getAttribute('data-sopt');
        const selObj = cmp.options.find((o) => o.id === st.sewerSelectedOpt);
        if (selObj) root.WL.SewerZoning.applySewerZoneOption(st.network, selObj);
        ctxApi.renderStepTabs();
        ctxApi.setViewMode('zones');
        renderTabZoning(host, ctxApi);
      }));
      return;
    }

    // Water Zoning (OZ / DMA / OHT / CWR / Suggested OHTs)
    const cr = st.waterCriteria;
    const P = root.WL.Population;
    const pop = st.population;
    // Always ensure a real CPHEEO population forecast exists (NEVER fall back to dummy DXF 0.25 L/s × 16k nodes!)
    const ensurePopForecast = () => {
      return P ? P.forecastForState(st) : null;
    };
    const pfActive = ensurePopForecast();
    const activePop = pfActive
      ? (pop.stageUse === 'base' ? pfActive.designPopBase : pop.stageUse === 'inter' ? pfActive.designPopInter : pfActive.designPopUlt)
      : 0;
    const activeMld = pfActive
      ? (pop.stageUse === 'base' ? pfActive.baseMld : pop.stageUse === 'inter' ? pfActive.interMld : pfActive.ultMld)
      : 0;
    const barCnt = (st.network && st.network.barriers && st.network.barriers.length) || 0;
    const crsCnt = (st.network && st.network.crossings && st.network.crossings.length) || 0;
    const zpCnt = (st.network && st.network.zonePolys && st.network.zonePolys.length) || 0;
    const elevInfo = root.WL.Contours ? root.WL.Contours.analyzeElevationBands(st.network, cr.maxElevSpreadM || 5) : { ok: false };
    const isElevMode = cr.zoningMode === 'elevation';
    const isTankMode = cr.zoningMode === 'tank';
    const grew = st.zoning && st.zoning.growWay;
    const growNote = grew !== 'together' && grew !== 'mixed' ? '' : ` <b>${isHi
      ? `${grew === 'mixed' ? 'इस नतीजे के कुछ हिस्से में' : 'इस नतीजे में'} नए ज़ोन एक साथ बढ़ाए गए, क्योंकि एक तरफ से चलने पर एक टंकी ज़्यादा लगती।`
      : `${grew === 'mixed' ? 'In part of this result' : 'In this result'} the new zones grew at the same time, because going from one side would need another tank.`}</b>`;
    const tankSpanM = Number(root.WL.WaterZoning.groundSpan(Number(cr.minPressureM) || 17, Number(cr.maxPressureM) || 28, Number(cr.maxElevSpreadM) || 5).toFixed(1));
    const bandPillsHtml = (elevInfo.ok && elevInfo.bands.length)
      ? elevInfo.bands.map((b) => `<span style="display:inline-flex;align-items:center;gap:3px;padding:1px 6px;border-radius:10px;font-size:10px;border:1px solid ${b.color};color:${b.color};background:rgba(15,23,42,0.06)">● ${esc(isHi ? b.nameHi : b.nameEn)} ${b.minGl}–${b.maxGl}m (${b.pct}%)</span>`).join(' ')
      : '';
    const plan = st.zoning && st.zoning.zones ? st.zoning : null;
    const zRows = plan ? plan.zones.map((z) => {
      const tip = z.why ? (isHi ? z.why.hi : z.why.en) : '';
      const zx = z.labelPt ? z.labelPt.x : '';
      const zy = z.labelPt ? z.labelPt.y : '';
      const safeZCol = /^#[0-9a-f]{3,8}$/i.test(String(z.color || '')) ? z.color : '#0284c7';
      return `<tr class="clickable" data-zmx="${zx}" data-zmy="${zy}" title="${esc(tip)}">
      <td><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${safeZCol};margin-right:4px"></span><b>${esc(z.zoneId)}</b></td>
      <td>${z.pop.toLocaleString()}</td>
      <td>${z.demandMld}</td>
      <td><b>${z.ohtKl} KL</b>${z.isExistingEsr ? ` <span class="badge ok">${isHi ? 'मौजूदा' : 'Ex'}</span>${z.requiredOhtKl > z.ohtKl ? `<br/><span class="badge warn">${isHi ? 'ज़रूरत' : 'needs'} ${z.requiredOhtKl} KL</span>${z.extraOhtKl ? ` <span class="badge">+ ${isHi ? 'नई' : 'new'} ${z.extraOhtKl} KL</span>` : ''}` : ''}` : ''} @${z.stagingM}m</td>
      <td>${z.cwrKl ? z.cwrKl + ' KL' : '—'}</td>
      <td>${z.workingTw}+${z.standbyTw}</td>
      <td>${z.dmas.length}</td>
    </tr>${(z.warnings || []).length || tip ? `<tr><td colspan="7" style="font-size:10.5px;padding-top:0;color:var(--text-dim)">${(z.warnings || []).map((w) => `<div style="color:var(--warn-txt,#b45309)">⚠ ${esc(zoneWarning(w, isHi))}</div>`).join('')}${tip ? `<details><summary>${isHi ? 'यह ज़ोन ऐसे क्यों बना' : 'Why this zone'}</summary>${esc(tip)}</details>` : ''}</td></tr>` : ''}`;
    }).join('') : '';

    const maxOzPopVal = Number.isFinite(Number(cr.maxOzPop)) && Number(cr.maxOzPop) > 0 ? Math.round(Number(cr.maxOzPop)) : 50000;
    const ozTolPctVal = Number.isFinite(Number(cr.ozPopTolPct)) ? Math.max(0, Math.min(50, Number(cr.ozPopTolPct))) : 0;
    const effOzCapVal = Math.round(maxOzPopVal * (1 + ozTolPctVal / 100));
    const pfZone = root.WL.Population.forecastForState(st);
    const popChangedWarn = Boolean(plan && activePop > 0 && Math.abs((plan.totalPop || 0) - activePop) > Math.max(100, activePop * 0.01));
    const mergeModeOn = st.tool === 'mergeZone' || Boolean(st.zoneMergeFrom);

    host.innerHTML = `
      ${elevInfo.ok ? `<div class="card">
        <div class="card-head">
          <span>⛰️ ${isHi ? 'ज़मीन की ऊँचाई (GL) व कंटूर विश्लेषण' : 'Terrain GL & Contour Analysis'}</span>
          <span class="badge ${elevInfo.undulating ? 'warn' : 'ok'}">ΔGL ${elevInfo.spreadM}m (${elevInfo.minGl}–${elevInfo.maxGl}m)</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px">${bandPillsHtml}</div>
        <div class="field-row" style="flex-wrap:wrap">
          <button id="t4ToggleContours" class="btn-sm${st.display.showContours ? ' active' : ''}">⛰️ ${st.display.showContours ? (isHi ? 'कंटूर छिपाएँ' : 'Hide Contours') : (isHi ? 'नक्शे पर कंटूर दिखाएँ' : 'Show Contours on Map')}</button>
          ${elevInfo.undulating ? `<span style="font-size:10.5px;color:var(--warn-txt,#f59e0b)">⚠ ${isHi ? `ΔGL > ${cr.maxElevSpreadM}m — कंटूर ज़ोनिंग अनुशंसित` : `ΔGL > ${cr.maxElevSpreadM}m — Contour Zoning recommended`}</span>` : ''}
        </div>
      </div>` : ''}
      <div class="card">
        <div class="card-head">
          <span>🗺️ ${isHi ? 'पेयजल ज़ोनिंग (OZ / DMA — CPHEEO Table 2.7)' : 'Water Zoning (OZ / DMA — CPHEEO Table 2.7)'}</span>
          ${activePop ? `<span class="badge info">${isHi ? 'आबादी' : 'Pop'}: ${activePop.toLocaleString()}</span>` : ''}
        </div>
        <div class="field" style="margin-bottom:5px">
          <span>${isHi ? 'ज़ोनिंग विधि (Zoning Strategy)' : 'Zoning Strategy'}</span>
          <div class="seg-pill" style="width:100%">
            <button type="button" id="t4ModeStd" class="${!isElevMode && !isTankMode ? 'active' : ''}" style="flex:1">${isHi ? `मानक (≤${effOzCapVal.toLocaleString()} + OHT)` : `Standard (≤${effOzCapVal.toLocaleString()} + OHT)`}</button>
            <button type="button" id="t4ModeTank" class="${isTankMode ? 'active' : ''}" style="flex:1" title="${isHi ? 'हर टंकी अपना ज़ोन पाइप के साथ बढ़ाती है: बैरियर के अंदर, आबादी सीमा तक, ΔGL लक्ष्य के आसपास' : 'Each tank grows its own zone along the pipes: inside barriers, up to the people limit, near the ΔGL target'}">${isHi ? 'तय टंकी + ΔGL' : 'Fixed Tank + ΔGL'}</button>
            <button type="button" id="t4ModeElev" class="${isElevMode ? 'active' : ''}" style="flex:1">⛰️ ${isHi ? 'कंटूर / GL बैंड' : 'Contour / GL Bands'}</button>
          </div>
          ${isTankMode ? `<div id="t4TankInfo" style="font-size:10.5px;color:var(--text-dim);margin-top:3px">${isHi
            ? `मौजूदा टंकी का ज़ोन पहले बनता है: जहाँ तक वह ${esc(cr.minPressureM)} m दबाव और अपनी क्षमता दे सके; बाकी इलाका नई टंकी का (CPHEEO 2024 Sec. 12.11)। बचे इलाके में नए ज़ोन एक किनारे से शुरू होकर आगे बढ़ते हैं और बैरियर पार नहीं करते; आख़िरी दो ज़ोन आबादी बराबर बाँटते हैं। आबादी सीमा पक्की है। ΔGL ${esc(cr.maxElevSpreadM)} m लक्ष्य है; ${esc(cr.minPressureM)}–${esc(cr.maxPressureM)} m दबाव के लिए ${tankSpanM} m तक जा सकता है। छोटे टुकड़े पड़ोसी ज़ोन में मिलते हैं।${growNote}`
            : `An existing tank's zone comes first: as far as it gives ${esc(cr.minPressureM)} m and its capacity lasts; new tanks take the rest (CPHEEO 2024 Sec. 12.11). There, new zones start at one edge, go on from zone to zone and never cross a barrier; the last two share their people evenly. The people limit is firm. ΔGL ${esc(cr.maxElevSpreadM)} m is a target and may reach ${tankSpanM} m to fit ${esc(cr.minPressureM)}–${esc(cr.maxPressureM)} m pressure. Small pockets join a neighbouring zone.${growNote}`}</div>` : ''}
        </div>
        <div class="grid-3">
          <label class="field"><span>${isHi ? 'ज़ोन आबादी सीमा' : 'Max Pop / OZ'}</span><input id="t4MaxOzPop" type="number" min="1000" max="500000" step="1000" value="${maxOzPopVal}" title="${isHi ? 'प्रति ज़ोन अधिकतम आबादी सीमा (डिफ़ॉल्ट 50,000)' : 'Maximum population limit per OZ (default 50,000)'}"/></label>
          <label class="field"><span>${isHi ? 'टॉलरेंस (%)' : 'Tolerance (%)'}</span><input id="t4OzTolPct" type="number" min="0" max="50" step="1" value="${ozTolPctVal}" title="${isHi ? 'ज़ोन आबादी सीमा में व्यावहारिक छूट प्रतिशत (डिफ़ॉल्ट 0%; जैसे 5% पर 52,500)' : 'Allowed population tolerance % above Max Pop/OZ (default 0%; e.g. 5% -> 52,500)'}"/></label>
          <label class="field"><span>${isHi ? 'ज़ोन की संख्या (0 = app तय करे)' : 'Number of zones (0 = auto)'}</span><input id="t4Targ" type="number" min="0" max="80" value="${cr.targetZones}"/></label>
          <label class="field"><span>${isHi ? 'लोग प्रति कनेक्शन' : 'Persons per connection'}</span><input id="t4Pph" type="number" value="${cr.personsPerConn}"/></label>
          <label class="field"><span>${isHi ? 'टंकी भरने के घंटे' : 'Tank filling hours'}</span><input id="t4Fill" type="text" value="${esc(cr.ohtFillHours)}"/></label>
          <label class="field"><span>${isHi ? 'TW दूरी (m)' : 'TW Dist (m)'}</span><input id="t4TwDist" type="number" min="30" max="1500" step="10" value="${cr.twSpacingM ?? 200}" title="${isHi ? '1 TW सदैव ESR कैंपस में रहेगा; बाकी नए TW इस दूरी (डिफ़ॉल्ट 200m) पर लगेंगे' : 'TW #1 stays in ESR campus; remaining new TWs placed at this spacing (default 200m)'}"/></label>
          <label class="field${isElevMode || isTankMode ? '' : ' adv-only'}"><span>${isElevMode ? (isHi ? 'GL बैंड (m)' : 'GL Band (m)') : isTankMode ? (isHi ? 'ΔGL लक्ष्य (m)' : 'ΔGL Target (m)') : (isHi ? 'ΔGL चेतावनी (m)' : 'ΔGL Warn (m)')}</span><input id="t4MaxGl" type="number" min="1" value="${cr.maxElevSpreadM}"/></label>
          <label class="field adv-only"><span>${isHi ? 'गैप चेतावनी (m)' : 'Gap Warn (m)'}</span><input id="t4GapM" type="number" value="${cr.gapWarnM}"/></label>
        </div>
        <div id="t4EffCapInfo" style="font-size:10.5px;color:var(--text-dim);margin-top:3px">🎯 ${isHi ? `प्रभावी ज़ोन सीमा: <b>${maxOzPopVal.toLocaleString()}</b> + <b>${ozTolPctVal}%</b> = <b>${effOzCapVal.toLocaleString()}</b> प्रति OZ` : `Effective OZ Cap: <b>${maxOzPopVal.toLocaleString()}</b> + <b>${ozTolPctVal}%</b> = <b>${effOzCapVal.toLocaleString()}</b> / OZ`}</div>
        <div class="field-row" style="margin-top:4px;flex-wrap:wrap">
          <button id="t4DrawBarrier" class="btn-sm${st.tool === 'barrier' ? ' active' : ''}">🚧 ${isHi ? 'बैरियर खींचें' : 'Draw Barrier'}${barCnt ? ` (${barCnt})` : ''}</button>
          <button id="t4DrawCrossing" class="btn-sm${st.tool === 'crossing' ? ' active' : ''}">🌉 ${isHi ? 'क्रॉसिंग' : 'Crossing'}${crsCnt ? ` (${crsCnt})` : ''}</button>
          <button id="t4DrawZoneLoop" class="btn-sm${st.tool === 'zonePoly' ? ' active' : ''}">📐 ${isHi ? 'ज़ोन लूप' : 'Zone Loop'}${zpCnt ? ` (${zpCnt})` : ''}</button>
          ${barCnt ? `<button id="t4ClearBarriers" class="btn-tiny btn-danger">× ${isHi ? 'सारे बैरियर हटाएँ' : 'Remove all barriers'}</button>` : ''}
          ${crsCnt ? `<button id="t4ClearCrossings" class="btn-tiny btn-danger">× ${isHi ? 'सारी क्रॉसिंग हटाएँ' : 'Remove all crossings'}</button>` : ''}
          ${zpCnt ? `<button id="t4ClearZoneLoops" class="btn-tiny btn-danger">× ${isHi ? 'सारे घेरे हटाएँ' : 'Remove all loops'}</button>` : ''}
        </div>
        ${pfZone && pfZone.warnings.some((w) => w.code === 'city_unknown') ? `<div id="t4CityWarn" class="callout warn">⚠ ${esc(pfZone.warnings.find((w) => w.code === 'city_unknown')[isHi ? 'hi' : 'en'])}</div>` : ''}
        <div class="field-row" style="margin-top:4px">
          <button id="t4RunWaterZone" class="btn-primary">🗺️ ${isElevMode ? (isHi ? 'कंटूर / GL ज़ोनिंग चलाएँ' : 'Run Contour / GL Zoning') : isTankMode ? (isHi ? 'तय टंकी से ज़ोनिंग चलाएँ' : 'Run Fixed-Tank Zoning') : (isHi ? 'ज़ोनिंग चलाएँ (OZ / DMA)' : 'Run Zoning (OZ / DMA)')}</button>
          <button id="t4ExpZoneDxf" class="btn-sm">⬇ ${isHi ? 'ज़ोन का नक्शा (DXF)' : 'Zoning DXF'}</button>
        </div>
      </div>
      ${plan ? `<div class="card">
        <div id="t4Stale" class="callout warn" style="margin-bottom:6px;font-size:11px${root.WL.State.zoningIsStale() ? '' : ';display:none'}">⚠ ${isHi
          ? 'आबादी, पानी निकलने का 24 घंटे का पैटर्न या ऊपर की सेटिंग बदली है; नीचे के ज़ोन पहले वाले मान से बने हैं। "ज़ोनिंग चलाएँ" दोबारा दबाएँ।'
          : 'The population, the 24-hour draw-off pattern or a setting above has changed; the zones below were made with the earlier one. Run zoning again.'}</div>
        ${popChangedWarn ? `<div class="callout warn" style="margin-bottom:6px;font-size:11px">⚠ ${isHi
          ? `टैब ③ की आबादी बदल गई है (${(plan.totalPop || 0).toLocaleString()} → ${activePop.toLocaleString()}) — अपडेट हेतु "ज़ोनिंग चलाएँ" दबाएँ।`
          : `Population in Tab ③ changed (${(plan.totalPop || 0).toLocaleString()} → ${activePop.toLocaleString()}) — click "Run Zoning" to refresh.`}</div>` : ''}
        <div class="kpi-grid">
          <div class="kpi hi"><div class="kpi-l">${isHi ? 'ज़ोन / DMA' : 'Zones / DMAs'}</div><div class="kpi-v">${plan.zones.length} OZ / ${plan.dmaCount} DMA</div></div>
          <div class="kpi"><div class="kpi-l">${isHi ? 'कुल आबादी' : 'Total Pop'}</div><div class="kpi-v">${(plan.totalPop || 0).toLocaleString()}</div><div class="kpi-s">${plan.totalDemandMld || activeMld.toFixed(1)} MLD</div></div>
          <div class="kpi ${plan.barrierBlocked && plan.barrierBlocked.length ? 'warn' : 'ok'}"><div class="kpi-l">${isHi ? 'बैरियर / गैप' : 'Barrier / Gaps'}</div><div class="kpi-v">${(plan.barrierBlocked || []).length} / ${plan.nearGaps.length}</div></div>
        </div>
        <div class="tbl-wrap"><table class="wl-tbl"><thead><tr><th>${isHi ? 'ज़ोन' : 'OZ'}</th><th>${isHi ? 'आबादी' : 'Pop'}</th><th>MLD</th><th>${isHi ? 'टंकी' : 'OHT'}</th><th>CWR</th><th>${isHi ? 'ट्यूबवेल' : 'TW'}</th><th>DMA</th></tr></thead><tbody>${zRows}</tbody></table></div>
        ${plan.zones.length >= 2 ? `<div class="field-row" style="margin-top:6px;flex-wrap:wrap;gap:5px;align-items:center">
          <button id="t4MergeClickMode" class="${mergeModeOn ? 'btn-primary active' : 'btn-sm'}" style="width:100%" title="${isHi ? 'नक्शे पर किसी ज़ोन पर क्लिक करें (एनिमेटेड लाइन दिखेगी), फिर दूसरे ज़ोन पर क्लिक कर दोनों को मर्ज करें' : 'Click any zone on map to show an animated thread, then click a second zone to merge them'}">🔗 ${st.zoneMergeFrom
            ? (isHi ? `${esc(st.zoneMergeFrom)} चुना — दूसरे ज़ोन पर क्लिक करें (रद्द ✕)` : `${esc(st.zoneMergeFrom)} picked — click target zone (Cancel ✕)`)
            : mergeModeOn
              ? (isHi ? 'ज़ोन मर्ज चालू — नक्शे पर 1st ज़ोन क्लिक करें (बंद ✕)' : 'Zone Merge ON — click 1st zone on map (Stop ✕)')
              : (isHi ? 'नक्शे पर क्लिक कर 2 ज़ोन मर्ज करें' : 'Click 2 Zones on Map to Merge')}</button>
        </div>
        <details class="wl-details" style="margin-top:5px"><summary style="font-size:11px">${isHi ? 'या सूची से दो ज़ोन मिलाएँ' : 'Or merge two zones from a list'}</summary>
        <div class="field-row" style="margin-top:5px;flex-wrap:wrap;gap:5px;align-items:center">
          <span style="font-size:11px;color:var(--text-dim)">🔗 ${isHi ? 'ज़ोन मर्ज:' : 'Merge:'}</span>
          <select id="t4MergeFrom" class="btn-tiny" style="padding:3px 6px">${plan.zones.map((z, i) => `<option value="${esc(z.zoneId)}"${i === 1 ? ' selected' : ''}>${esc(z.zoneId)}</option>`).join('')}</select>
          <span style="font-size:11px">→</span>
          <select id="t4MergeTo" class="btn-tiny" style="padding:3px 6px">${plan.zones.map((z, i) => `<option value="${esc(z.zoneId)}"${i === 0 ? ' selected' : ''}>${esc(z.zoneId)}</option>`).join('')}</select>
          <button id="t4MergeBtn" class="btn-tiny">🔗 ${isHi ? 'मर्ज करें' : 'Merge'}</button>
        </div></details>` : ''}
        <div style="font-size:10.5px;color:var(--text-dim);margin-top:4px">🔗 ${isHi ? 'टिप: ज़ोन व्यू में किसी ज़ोन पर क्लिक करने पर एनिमेटेड लाइन दिखेगी → दूसरे ज़ोन पर क्लिक करते ही दोनों मर्ज हो जाएँगे (Undo: Ctrl+Z) • लैसो से गली भी शिफ्ट करें।' : 'Tip: Click any zone in Zones view to pull an animated merge thread → click a 2nd zone to merge (Undo: Ctrl+Z) • Lasso any street to reassign.'}</div>
        <div class="field-row" style="margin-top:6px;flex-wrap:wrap">
          ${plan.suggestedOhts.length ? `<button id="t4PlaceOhts" class="btn-primary">🏗️ ${isHi ? `${plan.suggestedOhts.length} प्रस्तावित OHT लगाएँ` : `Place ${plan.suggestedOhts.length} Proposed OHTs`}</button>` : ''}
          <button id="t4PlaceTws" class="btn-sm" title="${isHi ? 'हर ज़ोन में 1 TW ESR कैंपस के अंदर व बाकी नए TW निर्धारित दूरी (डिफ़ॉल्ट 200m) पर राइज़िंग मेन सहित लगाएँ' : 'Place TW #1 inside each ESR campus & remaining new TWs at configured spacing (default 200m) with road-routed Rising Mains'}">⛽ ${isHi ? `नए TW व राइज़िंग मेन लगाएँ (1 कैंपस + ${cr.twSpacingM ?? 200}m)` : `Place New TWs & Rising Mains (1 Campus + ${cr.twSpacingM ?? 200}m)`}</button>
        </div>
        ${(st.network.tubewells && st.network.tubewells.length) ? `<div style="font-size:10.5px;color:var(--accent-hi,var(--accent));margin-top:4px">⛽ ${st.network.tubewells.length} Tubewells • ${(st.network.risingMains || []).length} Rising Mains (${Math.round((st.network.risingMains || []).reduce((a, r) => a + (Number(r.lengthM) || 0), 0))} m) — ${isHi ? 'नक्शे पर ड्रैग कर लोकेशन बदलें' : 'drag on map to relocate'}</div>` : ''}
      </div>` : ''}`;

    const togCnt = host.querySelector('#t4ToggleContours');
    if (togCnt) togCnt.addEventListener('click', () => {
      st.display.showContours = !st.display.showContours;
      const chk = document.getElementById('chkContours');
      if (chk) chk.checked = st.display.showContours;
      if (root.WL.Canvas) root.WL.Canvas.render();
      renderTabZoning(host, ctxApi);
    });
    const pickMode = (mode) => {
      cr.zoningMode = mode;
      if (st.display.showContours) {
        st.display.showContours = false;
        const chk = document.getElementById('chkContours');
        if (chk) chk.checked = false;
        if (root.WL.Canvas) root.WL.Canvas.render();
      }
      renderTabZoning(host, ctxApi);
    };
    host.querySelector('#t4ModeStd').addEventListener('click', () => pickMode('standard'));
    host.querySelector('#t4ModeTank').addEventListener('click', () => pickMode('tank'));
    host.querySelector('#t4ModeElev').addEventListener('click', () => {
      cr.zoningMode = 'elevation';
      if (!st.display.showContours) {
        st.display.showContours = true;
        const chk = document.getElementById('chkContours');
        if (chk) chk.checked = true;
        if (root.WL.Canvas) root.WL.Canvas.render();
      }
      renderTabZoning(host, ctxApi);
    });
    const syncOzCapUi = () => {
      const mVal = Math.max(1000, Math.round(Number(cr.maxOzPop) || 50000));
      const tVal = Math.max(0, Math.min(50, Number(cr.ozPopTolPct) || 0));
      const eff = Math.round(mVal * (1 + tVal / 100));
      const info = host.querySelector('#t4EffCapInfo');
      if (info) info.innerHTML = `🎯 ${isHi ? `प्रभावी ज़ोन सीमा: <b>${mVal.toLocaleString()}</b> + <b>${tVal}%</b> = <b>${eff.toLocaleString()}</b> प्रति OZ` : `Effective OZ Cap: <b>${mVal.toLocaleString()}</b> + <b>${tVal}%</b> = <b>${eff.toLocaleString()}</b> / OZ`}`;
      const stdBtn = host.querySelector('#t4ModeStd');
      if (stdBtn) stdBtn.textContent = isHi ? `मानक (≤${eff.toLocaleString()} + OHT)` : `Standard (≤${eff.toLocaleString()} + OHT)`;
    };
    const mPopEl = host.querySelector('#t4MaxOzPop');
    if (mPopEl) mPopEl.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      if (Number.isFinite(v) && v >= 1000) { cr.maxOzPop = Math.round(v); syncOzCapUi(); }
    });
    const tolEl = host.querySelector('#t4OzTolPct');
    if (tolEl) tolEl.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      cr.ozPopTolPct = Number.isFinite(v) ? Math.max(0, Math.min(50, v)) : 0;
      syncOzCapUi();
    });
    const bindCr = (sel, key, lim, after) => { const el = host.querySelector(sel); if (el) el.addEventListener('change', () => { const v = root.WL.UI.readNumber(el, cr[key], lim); if (v !== null) { cr[key] = v; if (after) after(); } }); };
    bindCr('#t4Pph', 'personsPerConn', { min: 1, max: 50 });
    host.querySelector('#t4Fill').addEventListener('change', (e) => {
      if (root.WL.WaterZoning.fillingWindowsOk(e.target.value)) { cr.ohtFillHours = e.target.value; return; }
      e.target.value = cr.ohtFillHours;
      root.WL.UI.toast(isHi ? '⚠ घंटे ऐसे लिखें: 5-12, 13-22 या रात के लिए 22-5। पुराना मान रखा गया है।' : '⚠ Write the hours as 5-12, 13-22, or 22-5 for the night. The earlier value is kept.', 6000);
    });
    bindCr('#t4Targ', 'targetZones', { min: 0, max: 80, empty: 0 }); // 0 = automatic
    bindCr('#t4MaxGl', 'maxElevSpreadM', { min: 1, max: 500 }, () => renderTabZoning(host, ctxApi));
    bindCr('#t4GapM', 'gapWarnM', { min: 0 });
    const twd = host.querySelector('#t4TwDist'); if (twd) twd.addEventListener('change', (e) => { cr.twSpacingM = Math.max(30, Number(e.target.value) || 200); renderTabZoning(host, ctxApi); });
    host.querySelector('#t4DrawBarrier').addEventListener('click', () => {
      if (root.WL.Canvas && root.WL.Canvas.commitActiveChain) root.WL.Canvas.commitActiveChain(true);
      st.tool = st.tool === 'barrier' ? 'select' : 'barrier';
      st.pendingPts = []; st.pendingFrom = null; st.zoneMergeFrom = null;
      if (root.WL.Canvas) root.WL.Canvas.render();
      renderTabZoning(host, ctxApi);
      if (st.tool === 'barrier') root.WL.UI.toast(isHi ? '🚧 नक्शे पर क्लिक कर बैरियर लाइन खींचें (पिछला बिंदु: Ctrl+Z • समाप्त: Right-click / Double-click)' : '🚧 Click points on map to draw Barrier Line (Undo point: Ctrl+Z • Right-click / Double-click to finish)');
    });
    host.querySelector('#t4DrawCrossing').addEventListener('click', () => {
      if (root.WL.Canvas && root.WL.Canvas.commitActiveChain) root.WL.Canvas.commitActiveChain(true);
      st.tool = st.tool === 'crossing' ? 'select' : 'crossing';
      st.pendingPts = []; st.pendingFrom = null; st.zoneMergeFrom = null;
      if (root.WL.Canvas) root.WL.Canvas.render();
      renderTabZoning(host, ctxApi);
      if (st.tool === 'crossing') root.WL.UI.toast(isHi ? '🌉 बैरियर के आर-पार 2 बिंदुओं पर क्रॉसिंग गेट खींचें (पिछला बिंदु: Ctrl+Z)' : '🌉 Click 2 points across a barrier to add a Crossing Gate (Undo point: Ctrl+Z)');
    });
    host.querySelector('#t4DrawZoneLoop').addEventListener('click', () => {
      if (root.WL.Canvas && root.WL.Canvas.commitActiveChain) root.WL.Canvas.commitActiveChain(true);
      st.tool = st.tool === 'zonePoly' ? 'select' : 'zonePoly';
      st.pendingPts = []; st.pendingFrom = null; st.zoneMergeFrom = null;
      if (root.WL.Canvas) root.WL.Canvas.render();
      renderTabZoning(host, ctxApi);
      if (st.tool === 'zonePoly') root.WL.UI.toast(isHi ? '📐 नक्शे पर क्लिक कर मैनुअल ज़ोन लूप खींचें (पिछला बिंदु: Ctrl+Z • समाप्त: Double-click)' : '📐 Click points on map to draw manual Zone Loop (Undo point: Ctrl+Z • Double-click to finish)');
    });
    const clrBar = host.querySelector('#t4ClearBarriers');
    if (clrBar) clrBar.addEventListener('click', () => {
      root.WL.State.snapshotNetwork();
      st.network.barriers = [];
      root.WL.State.bus.emit('network:changed', { reason: 'draw_overlay' });
      root.WL.UI.toast(isHi ? 'सभी बैरियर हटाए गए' : 'All barriers cleared');
    });
    const clrCr = host.querySelector('#t4ClearCrossings');
    if (clrCr) clrCr.addEventListener('click', () => {
      root.WL.State.snapshotNetwork();
      st.network.crossings = [];
      root.WL.State.bus.emit('network:changed', { reason: 'draw_overlay' });
      root.WL.UI.toast(isHi ? 'सारी क्रॉसिंग हटाई गईं' : 'All crossings cleared');
    });
    const clrZp = host.querySelector('#t4ClearZoneLoops');
    if (clrZp) clrZp.addEventListener('click', () => {
      root.WL.State.snapshotNetwork();
      st.network.zonePolys = [];
      root.WL.State.bus.emit('network:changed', { reason: 'draw_overlay' });
      root.WL.UI.toast(isHi ? 'सभी मैनुअल ज़ोन लूप हटाए गए' : 'All manual Zone Loops cleared');
    });

    // A changed setting shows at once that the zones below were made with the earlier one
    host.querySelectorAll('input, select').forEach((el) => el.addEventListener('change', () => {
      const note = host.querySelector('#t4Stale');
      if (note) note.style.display = root.WL.State.zoningIsStale() ? '' : 'none';
    }));

    host.querySelector('#t4RunWaterZone').addEventListener('click', async () => {
      const pf0 = ensurePopForecast();
      if (pf0 && !pf0.noPopulationData) {
        // A tank with a capacity but not said to be standing or planned: its capacity counts only when it stands
        for (const t of (st.network.nodes || []).filter((n) => (n.type === 'tank' || n.type === 'reservoir') && Number(n.ohtCapKl) > 0 && n.isExisting === undefined && !n.isSuggested)) {
          const built = await root.WL.UI.ask(isHi ? '🏗️ यह टंकी मौजूदा है?' : '🏗️ Is this tank standing?',
            isHi ? `<b>${esc(t.label)}</b> की क्षमता ${esc(t.ohtCapKl)} KL भरी है। मौजूदा हो तो ज़ोन इसी क्षमता से बनेगा और यह लागत में नई टंकी नहीं गिनी जाएगी।`
              : `<b>${esc(t.label)}</b> has ${esc(t.ohtCapKl)} KL entered. If it stands, its zone is made for that capacity and it is not costed as a new tank.`,
            [{ label: isHi ? 'हाँ, मौजूदा है' : 'Yes, it stands', value: 'yes', cls: 'btn-primary' }, { label: isHi ? 'नहीं, प्रस्तावित है' : 'No, planned', value: 'no' }, { label: isHi ? 'रुकें' : 'Cancel', value: null }]);
          if (!built) return;
          t.isExisting = built === 'yes';
        }
      }
      root.WL.UI.withBusy(isHi ? 'OZ / DMA ज़ोनिंग गणना चल रही है…' : 'Running OZ / DMA Zoning…', async () => {
        const pf = ensurePopForecast();
        if (pf && pf.noPopulationData) {
          root.WL.UI.toast(isHi ? '⚠ आबादी दर्ज नहीं है — पहले Tab ③ (आबादी) में वार्ड, जनगणना या सीधी अंतिम आबादी डालें।' : '⚠ No population entered — add wards, census or a Direct Ultimate Pop in Tab ③ first.', 5000);
          return;
        }
        const totalPop = pf
          ? (pop.stageUse === 'base' ? pf.designPopBase : pop.stageUse === 'inter' ? pf.designPopInter : pf.designPopUlt)
          : undefined;
        const totalDemandMld = pf
          ? (pop.stageUse === 'base' ? pf.baseMld : pop.stageUse === 'inter' ? pf.interMld : pf.ultMld)
          : undefined;
        root.WL.State.snapshotNetwork({ kind: 'zoning', labelHi: 'ज़ोनिंग', labelEn: 'Zoning' });
        // The zones share out the people of Tab 3 by themselves. The demands on the junctions are the design's business and stay as they are.
        const given = P && pf && totalDemandMld > 0 ? P.loadsFor(st.network, pop, pf, totalDemandMld).make() : null;
        const zoned = st.network;
        const res = await ctxApi.runEngine('zone_water', Object.assign({}, cr, {
          totalPop,
          cityPop: pf ? pf.cityPop[pop.stageUse === 'base' || pop.stageUse === 'inter' ? pop.stageUse : 'ult'] : undefined,
          totalDemandMld,
          loads: given ? given.demands : undefined,
          basis: pf ? { lpcd: pf.lpcd, floatingPct: pf.floatingPct, floatingIn: pf.floatingIn, lossPct: pf.lossPct, mld: pop.stageUse === 'base' ? pf.baseMld : pop.stageUse === 'inter' ? pf.interMld : pf.ultMld, year: pop.stageUse === 'base' ? pf.baseYear : pop.stageUse === 'inter' ? pf.interYear : pf.ultYear } : null,
          lpcd: pop.lpcd || cr.lpcd,
          pattern24: st.sim.pattern,
          sor: st.sor
        }));
        if (st.network !== zoned) return; // another project was opened meanwhile
        if (!res.ok) { root.WL.UI.toast(res.error); return; }
        const hadSuggested = (st.network.nodes || []).some((n) => n.isSuggested);
        const hadAutoValves = (st.network.links || []).some((l) => l._autoOzValve);
        st.zoneMergeFrom = null;
        if (st.tool === 'mergeZone') st.tool = 'select';
        root.WL.State.setZoning(res);
        root.WL.WaterZoning.applyZoningToNetwork(st.network, res, false);
        ctxApi.sizeNewTanks();
        if (hadSuggested || hadAutoValves) {
          st.design = null;
          st.stepDone.design = false;
          st.stepDone.simulation = false;
          if (st.sim) st.sim.lastRun = null;
          const liveIds = new Set((st.network.nodes || []).map((n) => n.id));
          if (st.intze && st.intze.designedTanks) {
            Object.keys(st.intze.designedTanks).forEach((k) => { if (!liveIds.has(k)) delete st.intze.designedTanks[k]; });
          }
          root.WL.State.bumpNetworkVersion();
          if (root.WL.Canvas && root.WL.Canvas.markSpatialDirty) root.WL.Canvas.markSpatialDirty();
          ctxApi.quickSolve();
        }
        st.stepDone.zoning = true;
        ctxApi.renderStepTabs();
        ctxApi.setViewMode('zones');
        renderTabZoning(host, ctxApi);
        root.WL.UI.toast(isHi
          ? `ज़ोनिंग पूर्ण: ${res.zoneCount} OZ, ${res.dmaCount} DMA${res.barrierBlocked && res.barrierBlocked.length ? ` (${res.barrierBlocked.length} बैरियर-कटे पाइप)` : ''}${res.suggestedOhts && res.suggestedOhts.length ? ` — अब "${res.suggestedOhts.length} प्रस्तावित OHT लगाएँ" दबाएँ` : ''}`
          : `Zoning complete: ${res.zoneCount} OZ, ${res.dmaCount} DMAs${res.barrierBlocked && res.barrierBlocked.length ? ` (${res.barrierBlocked.length} barrier-split pipes)` : ''}${res.suggestedOhts && res.suggestedOhts.length ? ` — click "Place ${res.suggestedOhts.length} Proposed OHTs"` : ''}`);
      });
    });
    host.querySelector('#t4ExpZoneDxf').addEventListener('click', () => {
      const dxf = root.WL.DxfWriter.exportPlanDXF(st.network, st.results, { isSewer: false, zoning: st.zoning });
      root.WL.UI.downloadText(dxf, `${root.WL.UI.safeSlug(st.projectName)}-zoning.dxf`, 'application/dxf');
      root.WL.State.registerOutput({ id: 'zoning_dxf', kind: 'DXF', title: 'Zoning Drawing (DXF)', detail: `${st.zoning ? st.zoning.zoneCount : 1} OZ` });
    });
    const mrgClickBtn = host.querySelector('#t4MergeClickMode');
    if (mrgClickBtn && plan) {
      mrgClickBtn.addEventListener('click', () => {
        if (st.tool === 'mergeZone' || st.zoneMergeFrom) {
          st.zoneMergeFrom = null;
          st.tool = 'select';
          if (root.WL.Canvas && root.WL.Canvas.cancelZoneMerge) root.WL.Canvas.cancelZoneMerge({ exitTool: true, refreshTab: false });
          else if (root.WL.Canvas) root.WL.Canvas.render();
          renderTabZoning(host, ctxApi);
          root.WL.UI.toast(isHi ? 'ज़ोन मर्ज मोड बंद किया गया' : 'Zone merge mode turned off');
        } else {
          if (root.WL.Canvas && root.WL.Canvas.commitActiveChain) root.WL.Canvas.commitActiveChain(true);
          st.zoneMergeFrom = null;
          st.pendingPts = []; st.pendingFrom = null;
          st.tool = 'mergeZone';
          ctxApi.setViewMode('zones');
          renderTabZoning(host, ctxApi);
          root.WL.UI.toast(isHi
            ? '🔗 ज़ोन मर्ज मोड चालू: पहले ज़ोन पर क्लिक करें → एनिमेटेड लाइन दिखेगी → दूसरे ज़ोन पर क्लिक कर मर्ज करें!'
            : '🔗 Zone Merge ON: click 1st zone → pull animated thread → click 2nd zone to merge!');
        }
      });
    }
    const mrgBtn = host.querySelector('#t4MergeBtn');
    if (mrgBtn && plan) {
      mrgBtn.addEventListener('click', () => {
        const fromZ = host.querySelector('#t4MergeFrom').value;
        const toZ = host.querySelector('#t4MergeTo').value;
        if (!fromZ || !toZ || fromZ === toZ) {
          root.WL.UI.toast(isHi ? 'कृपया दो अलग-अलग ज़ोन चुनें' : 'Please select two different zones');
          return;
        }
        if (root.WL.Canvas && root.WL.Canvas.executeZoneMerge) {
          root.WL.Canvas.executeZoneMerge(fromZ, toZ);
          return;
        }
        root.WL.UI.withBusy(isHi ? `${fromZ} को ${toZ} में मर्ज किया जा रहा है…` : `Merging ${fromZ} into ${toZ}…`, () => {
          root.WL.State.snapshotNetwork({
            isMultiClick: true, kind: 'zone_merge',
            labelHi: `ज़ोन मर्ज (${fromZ} → ${toZ})`,
            labelEn: `Zone Merge (${fromZ} → ${toZ})`
          });
          const res = root.WL.WaterZoning.mergeZones(st.network, plan, fromZ, toZ, Object.assign({}, cr, {
            lpcd: pop.lpcd || cr.lpcd,
            pattern24: st.sim.pattern
          }));
          if (!res.ok) { root.WL.UI.toast(res.error); return; }
          st.zoning = res;
          root.WL.WaterZoning.applyZoningToNetwork(st.network, res, false);
          ctxApi.sizeNewTanks();
          ctxApi.setViewMode('zones');
          renderTabZoning(host, ctxApi);
          root.WL.UI.toast(isHi ? `🔗 ${fromZ} को ${toZ} में मर्ज किया गया (${res.zoneCount} OZ शेष)` : `🔗 Merged ${fromZ} into ${toZ} (${res.zoneCount} OZs)`);
        });
      });
    }
    const po = host.querySelector('#t4PlaceOhts');
    if (po) po.addEventListener('click', () => {
      root.WL.State.snapshotNetwork();
      root.WL.WaterZoning.applyZoningToNetwork(st.network, plan, true);
      const isoCnt = (st.network.links || []).filter((l) => l._autoOzValve && l.status === 'closed').length;
      ctxApi.fullRefresh(false);
      root.WL.UI.toast(isHi
        ? `${plan.suggestedOhts.length} प्रस्तावित OHT लगाए गए${isoCnt ? ` व ${isoCnt} ज़ोन-सीमा वॉल्व बंद कर प्रेशर ज़ोन पृथक किए गए!` : '!'}`
        : `Placed ${plan.suggestedOhts.length} suggested OHTs${isoCnt ? ` & isolated zones (${isoCnt} OZ boundary valves closed)` : ''}!`);
    });
    const pt = host.querySelector('#t4PlaceTws');
    if (pt) pt.addEventListener('click', () => {
      root.WL.State.snapshotNetwork();
      if (plan.suggestedOhts && plan.suggestedOhts.length && !(st.network.nodes || []).some((n) => n.isSuggested)) {
        root.WL.WaterZoning.applyZoningToNetwork(st.network, plan, true);
      }
      const r = root.WL.WaterZoning.placeTubewellsAndRisingMains(st.network, plan, { twSpacingM: cr.twSpacingM ?? 200 });
      if (!r || !r.ok) { root.WL.UI.toast((r && r.error) || 'Failed to place tubewells'); return; }
      ctxApi.fullRefresh(false);
      root.WL.UI.toast(isHi
        ? `⛽ ${r.placedTw} नए Tubewell लगे (${r.campusTw} ESR कैंपस + ${r.remoteTw} दूरस्थ) • कुल राइज़िंग मेन: ${r.totalRmLengthM} m`
        : `⛽ Placed ${r.placedTw} new Tubewells (${r.campusTw} in ESR campus + ${r.remoteTw} remote) • Total Rising Main: ${r.totalRmLengthM} m`);
    });
    host.querySelectorAll('[data-zmx]').forEach((tr) => tr.addEventListener('click', () => {
      const zx = Number(tr.getAttribute('data-zmx')), zy = Number(tr.getAttribute('data-zmy'));
      if (Number.isFinite(zx) && Number.isFinite(zy)) root.WL.Canvas.zoomTo(zx, zy, 0.8);
    }));
  }

  return { renderTabProject, renderTabNetwork, renderTabPopulation, renderTabZoning };
});
