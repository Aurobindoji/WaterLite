/**
 * WaterLite — the dialogs of the old network: which file, where it lies, and how its pipes stand against the design.
 */
(function (root) {
  'use strict';

  const S = () => root.WL.State.store, Old = () => root.WL.OldNetwork;
  const say = (hi, en) => (S().lang !== 'en' ? hi : en);
  const esc = (v) => root.WL.Spatial.escHtml(String(v == null ? '' : v));
  const r1 = (v) => Number(Number(v).toFixed(1)), km = (m) => (m / 1000).toFixed(2);
  const SHOWN = 200; // rows of one list on the screen; the Excel file has them all
  const COLOUR = { keep: '#16a34a', small: '#dc2626', part: '#f59e0b', unknown: '#64748b', new: '#2563eb' };
  const word = (v) => ({ keep: say('पुराना पाइप काफ़ी है', 'Old pipe is enough'), small: say('पुराना पाइप छोटा है', 'Old pipe is too small'), part: say('काफ़ी है, पर पूरी लंबाई में नहीं', 'Enough, but not all along'),
    unknown: say('पुराने का व्यास नहीं पता', 'Old size not given'), new: say('यहाँ पुराना पाइप नहीं', 'No old pipe here') }[v]);

  let waiting = false; // the next drawing read in the studio is the old network
  const expectsDrawing = () => waiting;
  const forget = () => { waiting = false; };

  const ready = () => {
    const net = S().network;
    if (net && (net.links || []).some((l) => !l.type || l.type === 'pipe')) return true;
    root.WL.UI.toast(say('पहले नया नेटवर्क खोलें या बनाएँ; पुराना उसी से मिलाया जाएगा।', 'Open or draw the new network first; the old one is compared with it.'), 6000);
    return false;
  };

  /** From the menu: the report when an old network is there, else the choice of a file. */
  function open() {
    if (!ready()) return;
    if ((S().network.oldPipes || []).length) report(); else choose();
  }

  function choose() {
    root.WL.UI.openModal(say('📜 पुराने नेटवर्क से तुलना', '📜 Compare with an old network'),
      `<p style="margin:0 0 8px;line-height:1.55">${say('पुराने नेटवर्क का नक्शा या फ़ाइल चुनें। खुला हुआ प्रोजेक्ट नहीं बदलेगा; पुराने पाइप केवल तुलना के लिए साथ रखे जाएँगे।', 'Choose the map or file of the old network. The open project is not changed; the old pipes are only kept beside it for the comparison.')}</p>
       <ul style="margin:0;padding-left:18px;line-height:1.6"><li>${say('ऐप बताएगा कि कहाँ कौन-सा पाइप था और नए डिज़ाइन में वहाँ कितना व्यास चाहिए।', 'You see which pipe lay where, and which diameter the new design needs there.')}</li>
       <li>${say('दोनों नक्शे एक ही निर्देशांक (UTM) में हों तो पुराना अपने-आप सही जगह बैठता है। नहीं तो दोनों में मौजूद दो-तीन जंक्शन बताने होंगे।', 'With the same coordinates (UTM) in both, the old one falls into place by itself. Otherwise you name two or three junctions that both have.')}</li></ul>`,
      [{ label: say('रद्द करें', 'Cancel'), cls: 'btn', onClick: root.WL.UI.closeModal },
        { label: say('EPANET .INP या WaterLite .JSON', 'EPANET .INP or WaterLite .JSON'), cls: 'btn', onClick: () => { root.WL.UI.closeModal(); document.getElementById('fileOldOpen').click(); } },
        { label: say('DXF / PDF नक्शा', 'DXF / PDF drawing'), cls: 'btn-primary', onClick: () => {
          root.WL.UI.closeModal();
          root.WL.Modals.openDxfStudio();
          waiting = true;
          root.WL.UI.toast(say('पुराना नक्शा चुनें और पढ़ने के बाद "लोड" दबाएँ। वह खुले प्रोजेक्ट की जगह नहीं लेगा।', 'Choose the old drawing and press "Load" when it is read. It does not replace the open project.'), 8000);
        } }], {});
  }

  /** A file chosen as the old network. */
  async function openFile(file) {
    if (!ready()) return;
    const project = S().network;
    let old = null;
    try {
      const text = await file.text();
      if (/\.json$/i.test(file.name)) {
        const net = JSON.parse(text);
        if (root.WL.Projects.isNetwork(net)) {
          const designed = Boolean(net.waterliteProject && net.waterliteProject.design); // its sizes and materials are those of its design
          (net.links || []).forEach((l) => { if (!l) return; if (designed) { delete l.diaSource; delete l.materialGuessed; } if (!(Number(l.diameter) > 0)) l.diaSource = 'default'; });
          root.WL.State.ensureNetworkArrays(net);
          root.WL.ImportCheck.network(net, {});
          old = net;
        }
      } else {
        const res = root.WaterLiteEpanet.parseEPANET(text, file.name);
        if (res.ok) old = res.network;
      }
    } catch (e) { old = null; }
    if (S().network !== project) return;
    if (!old) { root.WL.UI.toast(say(`⚠ ${file.name} से नेटवर्क नहीं पढ़ा जा सका।`, `⚠ No network could be read from ${file.name}.`), 7000); return; }
    receive(old, file.name);
  }

  /** The old network is read: lay it on the open one, or ask for the junctions both have. */
  function receive(old, name) {
    waiting = false;
    const p = Old().place(S().network, old);
    if (p.ok) { store(p, name); return; }
    if (p.reason === 'size') { root.WL.UI.toast(say('⚠ पुराने नेटवर्क में कोई पाइप नहीं मिला।', '⚠ No pipes were found in the old network.'), 7000); return; }
    if (p.reason === 'scale') { root.WL.UI.toast(say('⚠ खुले नेटवर्क का स्केल पता नहीं है। पहले Tab ② में स्केल दें।', '⚠ The scale of the open network is not known. Give it first in tab ②.'), 7000); return; }
    askPairs(p.pipes, name, say('दोनों नक्शों के निर्देशांक मेल नहीं खाते, इसलिए पुराना नेटवर्क अपने-आप सही जगह नहीं बैठा।', 'The coordinates of the two do not agree, so the old network did not fall into place by itself.'));
  }

  function store(placed, name) {
    root.WL.State.snapshotNetwork({ labelHi: 'पुराना नेटवर्क', labelEn: 'Old network' });
    Old().keep(S().network, placed, name);
    changed();
    report();
  }
  function changed() {
    S().display.showOldNetwork = true;
    root.WL.State.bumpNetworkVersion();
    root.WL.State.bus.emit('network:changed', { reason: 'old-network' });
  }

  function askPairs(pipes, name, why) {
    const row = (i) => `<div class="grid-2" style="margin-top:4px"><label class="field"><span>${say('पुराने में', 'In the old one')} ${i}${i > 2 ? say(' (चाहें तो)', ' (optional)') : ''}</span><input type="text" data-old="${i}" /></label>
      <label class="field"><span>${say('प्रोजेक्ट में', 'In the project')} ${i}</span><input type="text" data-new="${i}" /></label></div>`;
    root.WL.UI.openModal(say('📍 पुराना नेटवर्क कहाँ बैठता है?', '📍 Where does the old network lie?'),
      `<p style="margin:0 0 6px;line-height:1.55">${esc(why || '')} ${say('ऐसे दो या तीन जंक्शन लिखें जो दोनों में एक ही जगह पर हैं, जैसे कोई चौराहा। वे एक-दूसरे से जितनी दूर हों उतना अच्छा।', 'Name two or three junctions that stand at the same place in both, such as a crossing. The further apart, the better.')}</p>
       ${[1, 2, 3].map(row).join('')}<div id="oldPairErr" class="callout warn" style="display:none;margin-top:8px"></div>`,
      [{ label: say('रद्द करें', 'Cancel'), cls: 'btn', onClick: root.WL.UI.closeModal },
        { label: say('जगह पर बैठाएँ', 'Lay it there'), cls: 'btn-primary', onClick: (body) => {
          const v = (k, i) => body.querySelector(`[data-${k}="${i}"]`).value.trim(), err = body.querySelector('#oldPairErr');
          const p = Old().placeByPairs(S().network, pipes, [1, 2, 3].map((i) => [v('old', i), v('new', i)]));
          if (p.ok) { store(p, name); if (p.offM > Old().DEFAULT_TOL_M) root.WL.UI.toast(say(`⚠ बताए गए जंक्शन आपस में ${p.offM} m तक नहीं मिलते। नाम जाँच लें।`, `⚠ The junctions you named miss each other by up to ${p.offM} m. Check the names.`), 9000); return; }
          err.style.display = '';
          err.textContent = p.reason === 'name'
            ? (p.side === 'old' ? say(`पुराने नेटवर्क में "${p.name}" नाम का जंक्शन नहीं मिला, या एक से ज़्यादा हैं।`, `The old network has no junction "${p.name}", or more than one.`)
              : say(`प्रोजेक्ट में "${p.name}" नाम का जंक्शन नहीं मिला, या एक से ज़्यादा हैं।`, `The project has no junction "${p.name}", or more than one.`))
            : p.reason === 'few' ? say('कम से कम दो जंक्शन लिखें।', 'Name at least two junctions.') : say('दो अलग-अलग जगहों के जंक्शन लिखें।', 'Name junctions at two different places.');
        } }], {});
  }

  function list(title, colour, heads, rows) {
    if (!rows.length) return '';
    const more = rows.length - SHOWN;
    return `<details class="cmp-list"><summary><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${colour}"></span> ${esc(title)} <b>${rows.length.toLocaleString()}</b></summary>
      <div class="cmp-scroll"><table class="wl-tbl"><thead><tr>${heads.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.slice(0, SHOWN).map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      ${more > 0 ? `<div class="muted">+ ${more.toLocaleString()} ${say('और (Excel में सारे हैं)', 'more (all are in the Excel file)')}</div>` : ''}</div></details>`;
  }

  function reportHtml(net, res) {
    const s = res.sum, pct = (m) => (s.total ? Math.round(100 * m / s.total) : 0), size = (r) => `${r.diameter} ${r.material}`;
    const P = say('पाइप', 'Pipe'), E = say('सिरे', 'Ends'), L = say('लंबाई (m)', 'Length (m)'), O = say('पुराना (mm)', 'Old (mm)'), N = say('अब चाहिए (mm)', 'Needed now (mm)');
    const rows = (v, more) => res.rows.filter((r) => r.verdict === v).map((r) => [r.label, `${r.from} – ${r.to}`, r1(r.lengthM), Old().oldText(r), size(r)].concat(more ? more(r) : []));
    const line = (v, m) => `<tr><td><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${COLOUR[v]}"></span> ${v === 'new' ? say('पुराना पाइप नहीं', 'No old pipe') : word(v)}</td><td style="text-align:right">${km(m)}</td><td style="text-align:right">${pct(m)}%</td></tr>`;
    const C = say('पुराना कितना ले जाएगा (%)', 'Old one carries (%)'), share = (r) => (r.carries === null ? '–' : r1(100 * r.carries));
    const beside = (r) => (r.parallel ? `${r.parallel.diameter} ${r.parallel.material}` : '–');
    return `<p style="margin:0 0 8px;line-height:1.55">${say(`पुराना नेटवर्क: <b>${esc(net.oldNetwork.name)}</b>, ${km(s.old)} km। नए डिज़ाइन के <b>${Math.round(res.covered * 100)}%</b> हिस्से के पास पुराना पाइप मिला।`,
      `Old network: <b>${esc(net.oldNetwork.name)}</b>, ${km(s.old)} km. An old pipe was found beside <b>${Math.round(res.covered * 100)}%</b> of the new design.`)}</p>
      ${S().stepDone.design && !root.WL.State.staleResults().design ? '' : `<div class="callout warn" style="margin-bottom:6px">⚠ ${say('नेटवर्क का डिज़ाइन अभी नहीं चला है या पुराना हो चुका है। तुलना पाइपों के अभी के व्यास से है; पहले डिज़ाइन चला लें।', 'The design has not been run, or is out of date. The comparison uses the present sizes of the pipes; run the design first.')}</div>`}
      <table class="wl-tbl"><thead><tr><th>${say('नए डिज़ाइन के पाइप', 'Pipes of the new design')}</th><th>km</th><th>%</th></tr></thead><tbody>${line('keep', s.keep)}${line('small', s.small)}${s.unknown > 0.5 ? line('unknown', s.unknown) : ''}${line('new', s.new)}</tbody></table>
      <div class="grid-2" style="margin:8px 0"><label class="field"><span>${say('पुराने CI / GI / AC पाइप का C', 'C of the old CI / GI / AC pipes')}</span><input id="oldC" type="number" min="40" max="150" step="5" value="${res.c}" /></label>
      <label class="field"><span>${say('कितनी दूर तक पुराना पाइप मानें (m)', 'Look for an old pipe within (m)')}</span><input id="oldTol" type="number" min="1" max="50" step="1" value="${res.tolM}" /></label></div>
      ${list(word('small'), COLOUR.small, [P, E, L, O, N, C, say('या साथ में (mm)', 'Or beside it (mm)')], rows('small', (r) => [share(r), beside(r)]))}
      ${list(word('part'), COLOUR.part, [P, E, L, O, N, C, say('बिना पुराने पाइप के (m)', 'Without an old pipe (m)')], rows('part', (r) => [share(r), r1(r.newM)]))}
      ${list(word('unknown'), COLOUR.unknown, [P, E, L, O, N], rows('unknown'))}
      ${list(word('keep'), COLOUR.keep, [P, E, L, O, N, C], rows('keep', (r) => [share(r)]))}
      ${list(word('new'), COLOUR.new, [P, E, L, O, N], rows('new'))}
      ${list(say('पुराने पाइप जिनके पास नए डिज़ाइन में पाइप नहीं है', 'Old pipes without a pipe of the design beside them'), '#7c3aed', [P, E, say('व्यास (mm)', 'Size (mm)'), L], res.unused.map((u) => [u.pipe.label, `${u.pipe.from} – ${u.pipe.to}`, Old().sizeName(u.pipe), r1(u.m)]))}
      <label class="field-row" style="margin-top:8px"><input type="checkbox" id="oldShow" style="width:auto" ${S().display.showOldNetwork !== false ? 'checked' : ''}/> ${say('नक्शे पर दिखाएँ', 'Show on the map')}</label>
      <div class="callout" style="margin-top:6px">${say(`"काफ़ी" का मतलब: नए डिज़ाइन का पाइप जितना पानी ले जाता है, पुराना पाइप उतने ही हेड-लॉस में उसका कम से कम ${Old().ENOUGH * 100}% ले जा सकता है। हर पाइप का % सूची में है। "साथ में" वाला पाइप पुराने के साथ मिलकर पूरा 100% देता है। पाइप की हालत, रिसाव और दाब-क्षमता ऐप को नहीं पता; रखने से पहले साइट पर जाँचें।`,
        `"Enough" means: at the same loss of head the old pipe carries at least ${Old().ENOUGH * 100}% of the water that the pipe of the design does. The lists give the % of each. A pipe laid "beside it" makes up the full 100% together with the old one. The app does not know the condition, leaks or pressure class of the pipes; examine them on site before they are kept.`)}</div>`;
  }

  function report() {
    const net = S().network, res = Old().compare(net, S().waterCriteria), UI = root.WL.UI;
    if (!res) { choose(); return; }
    UI.openModal(say('📜 पुराने नेटवर्क से तुलना', '📜 Compare with an old network'), reportHtml(net, res), [
      { label: '⬇ Excel', cls: 'btn-primary', onClick: () => { const now = Old().compare(net, S().waterCriteria); if (now) UI.downloadBytes(Old().buildXlsx(net, now, S().projectName), `${UI.safeSlug(S().projectName)}-old-network.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); } },
      { label: say('जगह बदलें', 'Place again'), cls: 'btn', onClick: () => askPairs(net.oldPipes, net.oldNetwork.name, '') },
      { label: say('दूसरी फ़ाइल', 'Another file'), cls: 'btn', onClick: choose },
      { label: say('हटाएँ', 'Remove'), cls: 'btn', onClick: () => { root.WL.State.snapshotNetwork({ labelHi: 'पुराना नेटवर्क हटाना', labelEn: 'Old network removed' }); Old().remove(net); changed(); UI.closeModal(); } },
      { label: say('बंद करें', 'Close'), cls: 'btn', onClick: UI.closeModal }
    ], { wide: true });
    const el = (id) => document.getElementById(id);
    if (!el('oldC')) return;
    const set = (key, input, lo, hi) => input.addEventListener('change', () => {
      const v = Number(input.value);
      if (!(v >= lo && v <= hi)) { input.value = key === 'c' ? res.c : res.tolM; UI.toast(say(`${lo} से ${hi} के बीच का मान लिखें।`, `Enter a value from ${lo} to ${hi}.`)); return; }
      net.oldNetwork[key] = v;
      root.WL.State.bumpNetworkVersion();
      root.WL.Canvas.render();
      report();
    });
    set('c', el('oldC'), 40, 150);
    set('tolM', el('oldTol'), 1, 50);
    el('oldShow').addEventListener('change', (e) => { S().display.showOldNetwork = e.target.checked; root.WL.Canvas.render(); });
  }

  /** One line for the panel of a chosen pipe. */
  function pipeLine(l) {
    const res = Old().forMap(S()), r = res && res.byId.get(l.id);
    if (!r) return '';
    const old = r.old.length ? `${say('पुराना (mm)', 'Old (mm)')}: ${esc(Old().oldText(r))} • ` : '';
    return `<div class="muted" style="margin-top:4px"><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${COLOUR[r.verdict]}"></span> ${old}${word(r.verdict)}${r.parallel ? ` • ${say('या साथ में', 'or beside it')} ${r.parallel.diameter} ${esc(r.parallel.material)}` : ''}</div>`;
  }
  /** The lines of the map's legend, while the old network is shown. */
  function legendHtml() {
    if (S().display.showOldNetwork === false || !Old().forMap(S())) return '';
    const bar = (c) => `<span style="display:inline-block;width:14px;height:6px;border-radius:2px;background:${c};opacity:.55;vertical-align:middle;margin:0 2px"></span>`;
    return `<div><b>${say('पुराना नेटवर्क:', 'Old network:')}</b> ${bar(COLOUR.keep)}${say('काफ़ी', 'enough')} • ${bar(COLOUR.small)}${say('छोटा', 'too small')} • ${bar(COLOUR.part)}${say('कुछ हिस्से में', 'part of it')} • ${bar(COLOUR.new)}${say('पुराना नहीं', 'none')} • ${bar(COLOUR.unknown)}${say('व्यास नहीं पता', 'size not given')} • <span style="color:#7c3aed">┅</span> ${say('पुराना पाइप', 'old pipe')}</div>`;
  }

  root.WL = root.WL || {};
  root.WL.OldNetworkUI = { open, openFile, receive, expectsDrawing, forget, report, pipeLine, legendHtml, COLOUR };
})(typeof self !== 'undefined' ? self : this);
