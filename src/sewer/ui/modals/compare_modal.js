/**
 * WaterLite — dialogs for comparing the open network with a revised drawing or with a pipe table.
 */
(function (root) {
  'use strict';

  const S = () => root.WL.State.store;
  const isHi = () => S().lang !== 'en';
  const esc = (v) => root.WL.Spatial.escHtml(String(v == null ? '' : v));
  const say = (hi, en) => (isHi() ? hi : en);
  const english = (hi, en) => en; // what is saved as a file is in English
  const SHOWN = 300; // rows of one list on the screen; the CSV has them all

  /** One list that opens on a click: a title with its count, and a table. */
  function list(title, heads, rows) {
    if (!rows.length) return '';
    const more = rows.length - SHOWN;
    return `<details class="cmp-list"><summary>${esc(title)} <b>${rows.length.toLocaleString()}</b></summary>
      <div class="cmp-scroll"><table class="wl-tbl"><thead><tr>${heads.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.slice(0, SHOWN).map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      ${more > 0 ? `<div class="muted">+ ${more.toLocaleString()} ${say('और (CSV में सारे हैं)', 'more (all are in the CSV)')}</div>` : ''}</div></details>`;
  }

  /** The lists as one CSV file. A text that a spreadsheet would take for a formula is written as text. */
  function saveCsv(name, groups) {
    const cell = (v) => { const t = String(v == null ? '' : v); return `"${(/^[=+\-@\t\r]/.test(t) && Number.isNaN(Number(t)) ? `'${t}` : t).replace(/"/g, '""')}"`; };
    const lines = groups.filter((g) => g[2].length).flatMap(([title, heads, rows]) => [[title], heads].concat(rows, [[]]).map((r) => r.map(cell).join(',')));
    root.WL.UI.downloadText(`\ufeff${lines.join('\r\n')}`, name, 'text/csv');
  }

  const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(Number(v).toFixed(d === undefined ? 1 : d)) : '');

  function revisionGroups(m, neu, say) {
    const name = new Map(neu.nodes.map((n) => [n.id, n.label || n.id])), oldName = new Map(S().network.nodes.map((n) => [n.id, n.label || n.id]));
    const ends = (l, names) => `${names.get(l.from) || '?'} – ${names.get(l.to) || '?'}`, r = m.report;
    const J = say('जंक्शन', 'Junction'), P = say('पाइप', 'Pipe'), E = say('सिरे', 'Ends'), was = say('पहले', 'Before'), now = say('नए नक्शे में', 'New drawing');
    return [
      [say('नए जंक्शन', 'New junctions'), [J, 'GL (m)'], r.nodesAdded.map((n) => [n.label || n.id, num(n.groundGl ?? n.elevation, 2)])],
      [say('हटे हुए जंक्शन', 'Junctions gone'), [J], r.nodesGone.map((n) => [n.label || n.id])],
      [say('खिसके हुए जंक्शन', 'Junctions moved'), [J, say('कितना (m)', 'By (m)')], r.moved.map((x) => [x.node.label, num(x.distM)])],
      [say('बदले हुए नंबर', 'Junctions renamed'), [was, now], r.renamed.map((x) => [x.was.label, x.node.label])],
      [say('बदला हुआ GL', 'Ground level changed'), [J, was, now], r.glChanged.map((x) => [x.node.label, num(x.was, 2), num(x.now, 2)])],
      [say('नए पाइप', 'New pipes'), [P, E, say('लंबाई (m)', 'Length (m)')], r.linksAdded.map((l) => [l.label || l.id, ends(l, name), num(l.length)])],
      [say('हटे हुए पाइप', 'Pipes gone'), [P, E, say('लंबाई (m)', 'Length (m)')], r.linksGone.map((l) => [l.label || l.id, ends(l, oldName), num(l.length)])],
      [say('बदली हुई लंबाई', 'Length changed'), [P, was, now], r.lengthChanged.map((x) => [x.link.label, num(x.was), num(x.now)])],
      [say('अलग व्यास (mm)', 'Diameter differs (mm)'), [P, say('प्रोजेक्ट में', 'In the project'), now], r.sizeChanged.map((x) => [x.link.label, num(x.was, 0), num(x.now, 0)])]
    ];
  }

  /** The drawing is the next sheet of the open network: ask whether to put the two together. */
  function offerSheet(net, neu, how) {
    const m = root.WL.Compare.matchSheet(net, neu);
    if (!m.ok) return false;
    const names = m.joints.map((j) => [j.was.label || j.was.id, num(j.was.groundGl ?? j.was.elevation, 2), j.node.label || j.node.id]);
    root.WL.UI.openModal(
      say('🧩 इसी नेटवर्क की अगली शीट?', '🧩 The next sheet of this network?'),
      `<p style="margin:0 0 8px;line-height:1.55">${m.surveyed
        ? say(`यह नक्शा खुले हुए प्रोजेक्ट <b>${esc(S().projectName)}</b> के ही सर्वे निर्देशांक (UTM) में है और उसके बगल में पड़ता है।`, `This drawing has the survey coordinates (UTM) of the open project <b>${esc(S().projectName)}</b> and lies beside it.`)
        : say(`इस शीट के <b>${m.joints.length}</b> जंक्शन खुले हुए प्रोजेक्ट <b>${esc(S().projectName)}</b> में भी हैं और आपस में सही बैठते हैं।`, `<b>${m.joints.length}</b> junctions of this sheet stand in the open project <b>${esc(S().projectName)}</b> too, and fit together.`)}
        ${say(`जोड़ने पर <b>${(neu.nodes.length - m.joints.length).toLocaleString()}</b> नए जंक्शन आएँगे।`, `Joining adds <b>${(neu.nodes.length - m.joints.length).toLocaleString()}</b> junctions.`)}</p>
       ${list(say('दोनों शीट में एक ही जंक्शन', 'Junctions on both sheets'), [say('प्रोजेक्ट में', 'In the project'), 'GL (m)', say('इस शीट में', 'On this sheet')], names)}
       ${m.joints.length ? '' : `<p>${say('⚠ दोनों में कोई साझा जंक्शन नहीं मिला। जोड़ने के बाद बीच की पाइप हाथ से या Auto-Join (Tab 2) से जोड़ें।', '⚠ The two share no junction. Draw the pipe between them afterwards, or use Auto-Join (Tab 2).')}</p>`}
       <div class="callout">${say('ऊपर के जंक्शन एक बार मिला लें। जोड़ने के बाद आबादी, ज़ोनिंग और डिज़ाइन पूरे नेटवर्क के लिए दोबारा चलाएँ। Undo से वापस जा सकते हैं।', 'Check the junctions above. Afterwards run population, zoning and design again for the whole network. Undo brings the old state back.')}</div>`,
      [
        { label: say('नए प्रोजेक्ट की तरह खोलें', 'Open as a new project'), cls: 'btn', onClick: () => { root.WL.UI.closeModal(); how.asNew(); } },
        { label: say('इसी नेटवर्क में जोड़ें', 'Join to this network'), cls: 'btn-primary', onClick: () => { root.WL.UI.closeModal(); how.join(m); } }
      ],
      { wide: true }
    );
    return true;
  }

  /**
   * A drawing was read while a project is open. When it is the same town, ask whether it is a revision.
   * how: { asNew(), revise(match, opts), join(match) }. Returns false, without asking, when it is another place.
   */
  function offerRevision(neu, how) {
    const net = S().network;
    if (!net || (net.nodes || []).length < 10 || (net.links || []).length < 5) return false;
    const m = root.WL.Compare.matchNetworks(net, neu);
    if (!m.ok || m.share < 0.5) return offerSheet(net, neu, how);
    const groups = revisionGroups(m, neu, say), changed = groups.some((g) => g[2].length);
    const byHand = m.report.nodesByHand.length;
    root.WL.UI.openModal(
      say('🔁 इसी प्रोजेक्ट का सुधरा हुआ नक्शा?', '🔁 A revised drawing of this project?'),
      `<p style="margin:0 0 8px;line-height:1.55">${say(
        `नए नक्शे के <b>${m.nodes.size.toLocaleString()}</b> जंक्शन खुले हुए प्रोजेक्ट <b>${esc(S().projectName)}</b> से मिलते हैं (${Math.round(m.share * 100)}%)।`,
        `<b>${m.nodes.size.toLocaleString()}</b> junctions of the new drawing are those of the open project <b>${esc(S().projectName)}</b> (${Math.round(m.share * 100)}%).`)}${Math.abs(m.turn) > 0.5 ? say(` नक्शा <b>${Math.round(Math.abs(m.turn))}°</b> घुमा हुआ है; प्रोजेक्ट की दिशा में सीधा कर दिया जाएगा।`, ` The drawing is turned by <b>${Math.round(Math.abs(m.turn))}°</b>; it is brought into the direction of the project.`) : ''}</p>
       ${changed ? groups.map((g) => list(...g)).join('') : `<p>${say('दोनों में कोई फ़र्क नहीं मिला।', 'No difference between the two was found.')}</p>`}
       <label class="field-row" style="margin-top:8px"><input type="checkbox" id="cmpKeepDia" checked style="width:auto"/> ${say('पाइप का व्यास और सामग्री प्रोजेक्ट वाली रखें (अपना डिज़ाइन)', 'Keep the pipe sizes and materials of the project (your design)')}</label>
       <div class="callout">${say(
         `बदलाव लाने पर टंकियाँ, आबादी, सीमाएँ, बंद वाल्व और दरें बनी रहती हैं; जगह, नंबर, लिखा हुआ GL और लंबाई नए नक्शे से आते हैं।${byHand ? ` हाथ से बनाए ${byHand} नोड भी रहेंगे।` : ''} इसके बाद ज़ोनिंग और डिज़ाइन दोबारा चलाएँ। Undo से वापस जा सकते हैं।`,
         `Tanks, population, limits, closed valves and rates stay; places, numbers, printed levels and lengths come from the new drawing.${byHand ? ` The ${byHand} node(s) drawn by hand stay too.` : ''} Run zoning and design again afterwards. Undo brings the old state back.`)}</div>`,
      [
        { label: '⬇ CSV', cls: 'btn', onClick: () => saveCsv(`${root.WL.UI.safeSlug(S().projectName)}-changes.csv`, revisionGroups(m, neu, english)) },
        { label: say('नए प्रोजेक्ट की तरह खोलें', 'Open as a new project'), cls: 'btn', onClick: () => { root.WL.UI.closeModal(); how.asNew(); } },
        {
          label: say('इसी प्रोजेक्ट में बदलाव लाएँ', 'Bring the changes into this project'), cls: 'btn-primary',
          onClick: (body) => { const keep = body.querySelector('#cmpKeepDia').checked; root.WL.UI.closeModal(); how.revise(m, { keepDiameters: keep }); }
        }
      ],
      { wide: true }
    );
    return true;
  }

  function tableGroups(res, say) {
    const names = new Map(S().network.nodes.map((n) => [n.id, n.label || n.id])), P = say('पाइप', 'Pipe'), E = say('सिरे', 'Ends');
    const net = say('नेटवर्क में', 'In the network'), tab = say('सारणी में', 'In the table'), ends = (l) => `${names.get(l.from) || '?'} – ${names.get(l.to) || '?'}`;
    const by = (k, d) => res.pairs.filter((p) => p.diff[k]).map((p) => [p.link.label || p.link.id, ends(p.link), d === undefined ? p.link[k] : num(p.link[k], d), d === undefined ? p.row[k] : num(p.row[k], d)]);
    return [
      [say('मान जो ठीक नहीं हो सकते (नहीं लिए जाएँगे)', 'Values that cannot be right (not taken)'), [say('पंक्ति', 'Row'), P, say('क्या', 'What'), tab], (res.bad || []).map((b) => [b.line, b.label, b.what === 'length' ? say('लंबाई', 'Length') : say('व्यास', 'Diameter'), b.given])],
      [say('अलग लंबाई (m)', 'Length differs (m)'), [P, E, net, tab], by('length', 1)],
      [say('अलग व्यास (mm)', 'Diameter differs (mm)'), [P, E, net, tab], by('diameter', 1)],
      [say('अलग सामग्री', 'Material differs'), [P, E, net, tab], by('material')],
      [say('अलग सिरे', 'Ends differ'), [P, net, tab], res.pairs.filter((p) => p.diff.ends).map((p) => [p.link.label || p.link.id, ends(p.link), `${p.row.from} – ${p.row.to}`])],
      [say('सिर्फ़ सारणी में', 'Only in the table'), [say('पंक्ति', 'Row'), P, E, say('लंबाई (m)', 'Length (m)'), say('व्यास (mm)', 'Diameter (mm)')], res.onlyInTable.map((r) => [r.line, r.label, r.from ? `${r.from} – ${r.to}` : '', num(r.length), num(r.diameter, 0)])],
      [say('सिर्फ़ नेटवर्क में', 'Only in the network'), [P, E, say('लंबाई (m)', 'Length (m)'), say('व्यास (mm)', 'Diameter (mm)')], res.onlyInNetwork.map((l) => [l.label || l.id, ends(l), num(l.length), num(l.diameter, 0)])]
    ];
  }

  /** Compare the pipes of the open network with a table from a file, and take over what the user chooses. */
  async function openTable(file) {
    const net = S().network, toast = root.WL.UI.toast;
    if (!net || !(net.links || []).length) { toast(say('पहले नेटवर्क खोलें या बनाएँ।', 'Open or draw a network first.')); return; }
    let table = null;
    try { table = await root.WL.Compare.readPipeTable(file.name, new Uint8Array(await file.arrayBuffer())); } catch (e) { table = { ok: false, error: String((e && e.message) || e) }; }
    if (!table.ok) {
      toast(table.error === 'xls'
        ? say('⚠ यह .xls फ़ाइल नहीं पढ़ी जा सकी। Excel में .xlsx या CSV में सहेजकर दोबारा चुनें।', '⚠ This .xls file could not be read. Save it as .xlsx or CSV in Excel and choose it again.')
        : table.error === 'password'
          ? say('⚠ फ़ाइल पर पासवर्ड है। Excel में पासवर्ड हटाकर दोबारा चुनें।', '⚠ The file has a password. Remove it in Excel and choose the file again.')
        : table.error === 'header'
          ? say('⚠ पाइप की सारणी नहीं मिली। शीर्षक में पाइप नंबर (या From और To) के साथ लंबाई या व्यास होना चाहिए।', '⚠ No pipe table found. The headings must have a pipe number (or From and To) and a length or diameter.')
          : say(`⚠ फ़ाइल नहीं पढ़ी जा सकी: ${table.error}`, `⚠ The file could not be read: ${table.error}`), 8000);
      return;
    }
    if (S().network !== net) return;
    const res = Object.assign(root.WL.Compare.compareTable(net, table.rows), { bad: table.bad || [] }), groups = tableGroups(res, say), n = (k) => res.pairs.filter((p) => p.diff[k]).length;
    const pick = (k, hi, en) => (n(k) ? `<label class="field-row"><input type="checkbox" data-take="${k}" style="width:auto"/> ${say(hi, en)} (${n(k)})</label>` : '');
    const spoilt = new Set(res.bad.map((b) => b.line)), same = res.pairs.filter((p) => !Object.keys(p.diff).length && !spoilt.has(p.row.line)).length; // a value that cannot be agrees with nothing
    const buttons = [{ label: '⬇ CSV', cls: 'btn', onClick: () => saveCsv(`${root.WL.UI.safeSlug(S().projectName)}-table-check.csv`, tableGroups(res, english)) }, { label: say('बंद करें', 'Close'), cls: 'btn', onClick: root.WL.UI.closeModal }];
    if (n('length') + n('diameter') + n('material')) {
      buttons.push({
        label: say('चुने हुए मान नेटवर्क में लगाएँ', 'Put the chosen values into the network'), cls: 'btn-primary',
        onClick: (body) => {
          const what = {};
          body.querySelectorAll('[data-take]').forEach((el) => { what[el.dataset.take] = el.checked; });
          if (!Object.values(what).some(Boolean)) { toast(say('पहले चुनें कि सारणी से क्या लेना है।', 'Choose first what to take from the table.')); return; }
          if (S().network !== net) { root.WL.UI.closeModal(); return; }
          root.WL.State.snapshotNetwork({ labelHi: 'पाइप-सारणी से मान', labelEn: 'Values from the pipe table' });
          const changed = root.WL.Compare.applyTable(res, what);
          root.WL.UI.closeModal();
          root.WL.State.bus.emit('network:changed', { reason: 'pipe-table' });
          toast(say(`✅ ${changed} पाइप के मान सारणी से लिए गए। डिज़ाइन दोबारा चलाएँ।`, `✅ ${changed} pipe(s) took their values from the table. Run the design again.`), 6000);
        }
      });
    }
    root.WL.UI.openModal(
      say('📋 पाइप-सारणी से मिलान', '📋 Compare with a pipe table'),
      `<p style="margin:0 0 8px;line-height:1.55">${say(
        `<b>${esc(file.name)}</b> के ${table.rows.length.toLocaleString()} पाइप में से <b>${res.pairs.length.toLocaleString()}</b> नेटवर्क में मिले, जिनमें ${same.toLocaleString()} पूरे मेल खाते हैं।`,
        `<b>${res.pairs.length.toLocaleString()}</b> of the ${table.rows.length.toLocaleString()} pipes in <b>${esc(file.name)}</b> were found in the network; ${same.toLocaleString()} agree fully.`)}</p>
       ${res.bad.length ? `<p style="margin:0 0 8px">⚠ ${say(`सारणी के <b>${res.bad.length.toLocaleString()}</b> मान ठीक नहीं हो सकते। वे नेटवर्क में नहीं लगेंगे।`, `<b>${res.bad.length.toLocaleString()}</b> values of the table cannot be right. They are not put into the network.`)}</p>` : ''}
       ${groups.map((g) => list(...g)).join('')}
       ${buttons.length > 2 ? `<div style="margin-top:8px"><b>${say('सारणी से लें:', 'Take from the table:')}</b>${pick('length', 'लंबाई', 'Lengths')}${pick('diameter', 'व्यास', 'Diameters')}${pick('material', 'सामग्री', 'Materials')}</div>` : ''}
       <div class="muted" style="margin-top:6px">${say('लंबाई में 5% (कम से कम 1 m) तक का फ़र्क नहीं गिना जाता।', 'Lengths within 5% (at least 1 m) count as equal.')}</div>`,
      buttons, { wide: true }
    );
  }

  root.WL = root.WL || {};
  root.WL.CompareUI = { offerRevision, openTable };
})(typeof self !== 'undefined' ? self : this);
