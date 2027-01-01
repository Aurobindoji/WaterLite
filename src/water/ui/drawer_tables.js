/**
 * WaterLite v3.0 — Collapsible Bottom Editable FlexTable Drawer
 * Supports inline editing (Dia, GL, Demand, IL), Only-Failing filter, Search,
 * "Re-run Design with Edits", CSV Export & Click-Row-to-Zoom!
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Drawer = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const S = () => root.WL.State.store;
  const esc = (s) => root.WL.Spatial.escHtml(s);
  let activeTab = 'nodes';
  let ctxApiRef = null;

  // A long table starts with its first rows; the rest come with a button, and all of them are in the CSV
  const FIRST_ROWS = 300;
  let allRows = '', rowsOf = '';
  const partOf = (list) => (allRows === rowsOf ? list : list.slice(0, FIRST_ROWS));
  function moreRows(list) {
    if (list.length <= FIRST_ROWS || allRows === rowsOf) return '';
    const hi = S().lang === 'hi', n = list.length.toLocaleString();
    return `<div style="padding:6px 8px">${hi ? `${n} में से पहली ${FIRST_ROWS} पंक्तियाँ` : `First ${FIRST_ROWS} of ${n} rows`} <button id="drAllRows" class="btn-tiny" title="${hi ? 'बाकी पंक्तियाँ भी दिखाएँ' : 'Show the other rows too'}">${hi ? 'सभी दिखाएँ' : 'Show all'}</button></div>`;
  }
  function bindMore(body) {
    const b = body.querySelectorAll('#drAllRows')[0];
    if (b) b.addEventListener('click', () => { allRows = rowsOf; render(); });
  }

  function render() {
    const body = document.getElementById('drawerBody');
    const cntEl = document.getElementById('drAlertCnt');
    if (!body) return;
    const st = S();
    const net = st.network || { nodes: [], links: [] };
    const res = st.results;
    const onlyFail = Boolean(document.getElementById('drOnlyFail') && document.getElementById('drOnlyFail').checked);
    const q = (document.getElementById('drSearch') ? document.getElementById('drSearch').value : '').trim().toLowerCase();

    rowsOf = `${activeTab}|${onlyFail}|${q}`;
    // Looked for afresh at every change, so that the number is right on every tab
    const probs = st.problems = root.WL.Layout.inspectProblems(net, (st.waterCriteria && st.waterCriteria.gapWarnM) || 50).problems;
    if (cntEl) cntEl.textContent = String(probs.length);
    const dr = document.getElementById('flexDrawer');
    if (dr && dr.classList.contains('collapsed')) return;

    if (activeTab === 'alerts') {
      body.innerHTML = probs.length
        ? `<table class="wl-tbl"><thead><tr><th>Severity</th><th>Kind</th><th>Details</th></tr></thead><tbody>${probs.map((p, idx) => `<tr class="clickable" data-pidx="${idx}"><td><span class="badge ${p.severity === 'error' ? 'err' : 'warn'}">${esc(p.severity)}</span></td><td>${esc(p.kind)}</td><td>📍 ${esc(p.msg)}</td></tr>`).join('')}</tbody></table>`
        : `<div style="padding:12px;color:var(--text-dim)">No QA problems detected.</div>`;
      body.querySelectorAll('[data-pidx]').forEach((tr) => tr.addEventListener('click', () => {
        const prob = probs[Number(tr.getAttribute('data-pidx'))];
        if (!prob) return;
        if (root.WL.Canvas && root.WL.Canvas.focusProblem) root.WL.Canvas.focusProblem(prob);
        else if (Number.isFinite(Number(prob.x)) && Number.isFinite(Number(prob.y))) root.WL.Canvas.zoomTo(Number(prob.x), Number(prob.y), 8.0);
      }));
      return;
    }

    if (activeTab === 'nodes') {
      const list = (net.nodes || []).filter((n) => {
        if (q && !String(n.label).toLowerCase().includes(q) && !String(n.zone || '').toLowerCase().includes(q)) return false;
        return !(onlyFail && res && res.nodeResults && res.nodeResults[n.id]) || Boolean(nodeFault(st, n, res.nodeResults[n.id]));
      });
      const shown = partOf(list);
      body.innerHTML = `<table class="wl-tbl"><thead><tr><th>Label</th><th>Type</th><th>Zone</th><th>GL (m)</th><th>Demand (L/s)</th><th>Pressure (m)</th></tr></thead><tbody>${shown.map((n) => {
        const nr = res && res.nodeResults ? res.nodeResults[n.id] : null;
        const pVal = nr && nr.pressure != null ? nr.pressure.toFixed(2) : ('—');
        const bad = ['low', 'high'].includes(nodeFault(st, n, nr));
        const elvNum = Number.isFinite(Number(n.elevation)) ? Number(n.elevation) : 100;
        const secNum = Number.isFinite(Number(n.demand)) ? Number(n.demand) : 0;
        return `<tr class="clickable" data-nid="${esc(n.id)}">
          <td><b>${esc(n.label)}</b></td><td>${esc(n.type)}</td><td>${esc(n.zone || '—')}</td>
          <td><input data-nf="elevation" type="number" step="0.1" value="${elvNum}" style="width:68px"/></td>
          <td><input data-nf="demand" type="number" step="0.1" value="${secNum}" style="width:68px"/></td>
          <td${bad ? ' style="color:var(--err);font-weight:700"' : ''}>${pVal}</td>
        </tr>`;
      }).join('')}</tbody></table>${moreRows(list)}`;
      bindMore(body);

      body.querySelectorAll('input[data-nf]').forEach((inp) => inp.addEventListener('change', (e) => {
        e.stopPropagation();
        const id = inp.closest('tr').getAttribute('data-nid');
        const f = inp.getAttribute('data-nf');
        const nd = net.nodes.find((x) => x.id === id);
        const v = nd ? root.WL.UI.readNumber(inp, nd[f], root.WL.UI.RANGE[f]) : null;
        if (v !== null) { nd[f] = v; if (f === 'demand') nd.demandOwn = true; root.WL.Canvas.render(); if (ctxApiRef) ctxApiRef.refreshResultState(); }
      }));
      body.querySelectorAll('tr[data-nid]').forEach((tr) => tr.addEventListener('click', (e) => {
        if (e.target.tagName === 'INPUT') return;
        const nid = tr.getAttribute('data-nid');
        if (root.WL.Canvas && root.WL.Canvas.focusFeature) {
          root.WL.Canvas.focusFeature('node', nid);
        } else {
          const nd = net.nodes.find((x) => x.id === nid);
          if (nd) { st.selected = { kind: 'node', id: nd.id }; root.WL.Canvas.zoomTo(nd.x, nd.y, 8.0); }
        }
      }));
      return;
    }

    // Links / Pipes / Conduits
    const list = (net.links || []).filter((l) => {
      if (q && !String(l.label).toLowerCase().includes(q) && !String(l.material || '').toLowerCase().includes(q)) return false;
      if (onlyFail && res && res.linkResults && res.linkResults[l.id]) {
        const lr = res.linkResults[l.id];
        if (l.type === 'pump') return lr.active === false;
        if (!pipeFault(st, l, lr)) return false;
      }
      return true;
    });

    body.innerHTML = `<table class="wl-tbl"><thead><tr><th>Label</th><th>Dia (mm)</th><th>Length (m)</th><th>Material</th><th>Flow (L/s)</th><th>Vel (m/s)</th><th>Headloss (m)</th></tr></thead><tbody>${partOf(list).map((l) => {
      const lr = res && res.linkResults ? res.linkResults[l.id] : null;
      const fault = pipeFault(st, l, lr);
      const diaNum = Number.isFinite(Number(l.diameter)) ? Number(l.diameter) : 110;
      const lenNum = Number.isFinite(Number(l.length)) ? Number(l.length) : 50;
      return `<tr class="clickable" data-lid="${esc(l.id)}">
        <td><b>${esc(l.label)}</b></td>
        <td>${l.type === 'pump' ? '—' : `<input data-lf="diameter" type="number" step="10" value="${diaNum}" style="width:62px"/>`}</td>
        <td>${l.type === 'pump' || l.type === 'valve' ? '—' : `<input data-lf="length" type="number" step="1" value="${lenNum}" style="width:62px"/>`}</td>
        <td>${l.type === 'pump' ? (l.vfd === true ? 'VFD' : 'PUMP') : esc(l.material || '—')}</td>
        <td>${lr && lr.flowLps != null ? Math.abs(lr.flowLps).toFixed(2) : '—'}</td>
        <td${fault ? ` style="color:var(${fault === 'low' ? '--warn-txt,#b45309' : '--err'});font-weight:700"` : ''}>${lr && lr.velocity != null && l.type !== 'pump' ? lr.velocity.toFixed(2) : '—'}</td>
        <td>${lr ? (lr.headloss != null ? Math.abs(lr.headloss).toFixed(2) : '—') : '—'}</td>
      </tr>`;
    }).join('')}</tbody></table>${moreRows(list)}`;
    bindMore(body);

    body.querySelectorAll('input[data-lf]').forEach((inp) => inp.addEventListener('change', (e) => {
      e.stopPropagation();
      const id = inp.closest('tr').getAttribute('data-lid');
      const f = inp.getAttribute('data-lf');
      const lk = net.links.find((x) => x.id === id);
      const v = lk ? root.WL.UI.readNumber(inp, lk[f], root.WL.UI.RANGE[f]) : null;
      if (v !== null) { lk[f] = v; lk.fixed = true; root.WL.Canvas.render(); if (ctxApiRef) ctxApiRef.refreshResultState(); }
    }));
    body.querySelectorAll('tr[data-lid]').forEach((tr) => tr.addEventListener('click', (e) => {
      if (e.target.tagName === 'INPUT') return;
      const lid = tr.getAttribute('data-lid');
      if (root.WL.Canvas && root.WL.Canvas.focusFeature) root.WL.Canvas.focusFeature('link', lid);
    }));
  }

  function syncToggleBtn() {
    const dr = document.getElementById('flexDrawer');
    const btn = document.getElementById('drawerToggleBtn');
    if (!dr || !btn) return;
    btn.textContent = dr.classList.contains('collapsed') ? '▲ FlexTables' : '▼ FlexTables';
  }

  function open(tab) {
    if (tab) activeTab = tab;
    const dr = document.getElementById('flexDrawer');
    if (dr) dr.classList.remove('collapsed');
    syncToggleBtn();
    updateTabPills();
    render();
    root.WL.Canvas.resize();
  }

  function toggle() {
    const dr = document.getElementById('flexDrawer');
    if (!dr) return;
    dr.classList.toggle('collapsed');
    syncToggleBtn();
    if (!dr.classList.contains('collapsed')) render();
    root.WL.Canvas.resize();
  }

  function updateTabPills() {
    ['Nodes', 'Links', 'Alerts'].forEach((nm) => {
      const el = document.getElementById(`drTab${nm}`);
      if (el) el.classList.toggle('active', activeTab === nm.toLowerCase());
    });
  }

  function csvCell(v) {
    if (v == null) return '';
    let s = String(v);
    // Text that a spreadsheet would run as a formula is made plain text; a negative number stays a number
    if (/^[=+\-@\t\r]/.test(s) && !/^-\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  /** 'low', 'high' (pressure, by the limits of the project, as on the map), 'cut' (a junction without water) or ''; a tank has a water level, no pressure to judge. */
  function nodeFault(st, n, nr) {
    if (!nr || n.type !== 'junction') return '';
    const V = root.WaterLiteSolver || require('../engine/water/hydraulics.js');
    return nr.connected === false ? 'cut' : nr.pressure == null ? '' : V.pressureSide(nr.pressure, V.pressureLimits(st && st.waterCriteria), false);
  }

  /** 'high', 'low' (velocity, by the limits of the project, as on the map), 'dry' (an open pipe without water) or ''. */
  function pipeFault(st, l, lr) {
    if (!lr || (l.type && l.type !== 'pipe') || l.status === 'closed') return '';
    const V = root.WaterLiteSolver || require('../engine/water/hydraulics.js');
    return lr.active === false ? 'dry' : V.velocitySide(l, lr.velocity, true, V.velocityLimits(st && st.waterCriteria));
  }

  function buildCsvRows(st, tab, opts) {
    const net = (st && st.network) || { nodes: [], links: [] };
    const res = st && st.results;
    const onlyFail = Boolean(opts && opts.onlyFail);
    const q = String((opts && opts.search) || '').trim().toLowerCase();
    const nodeMap = new Map((net.nodes || []).map((n) => [n.id, n]));
    // at: what the figures of the table belong to; range: the least and the greatest of the whole simulation
    const at = (opts && opts.at) || '', range = Boolean(opts && opts.range);
    const extraHeads = (what) => (at ? ['Values_At'] : []).concat(range ? [`Min_${what}`, 'Min_At', `Max_${what}`, 'Max_At'] : []);
    const extra = (x, places) => (at ? [res ? at : ''] : []).concat(range ? (x ? [x.min.toFixed(places), x.minAt, x.max.toFixed(places), x.maxAt] : ['', '', '', '']) : []);

    if (tab === 'alerts') {
      const probs = (st && st.problems) || [];
      const header = ['Severity', 'Kind', 'Element', 'Message', 'Suggestion'];
      const rows = probs.filter((p) => {
        if (!q) return true;
        return String(p.kind || '').toLowerCase().includes(q) || String(p.msg || '').toLowerCase().includes(q);
      }).map((p) => {
        const adv = (root.WL && root.WL.Layout && root.WL.Layout.describeProblemAdvice)
          ? root.WL.Layout.describeProblemAdvice(p, (st && st.lang) || 'en')
          : null;
        const elem = p.label || p.nodeId || p.linkId || p.id || '';
        return [p.severity || 'warn', p.kind || '', elem, p.msg || '', adv ? adv.fixText : ''];
      });
      return [header].concat(rows);
    }

    if (tab === 'nodes') {
      const filtered = (net.nodes || []).filter((n) => {
        if (q && !String(n.label).toLowerCase().includes(q) && !String(n.zone || '').toLowerCase().includes(q) && !String(n.dma || '').toLowerCase().includes(q)) return false;
        return !(onlyFail && res && res.nodeResults && res.nodeResults[n.id]) || Boolean(nodeFault(st, n, res.nodeResults[n.id]));
      });
      const header = ['Label', 'Type', 'Zone', 'DMA', 'X', 'Y', 'GL_m', 'Demand_Lps', 'Head_m', 'Pressure_m', 'Status'].concat(extraHeads('Pressure_m'));
      return [header].concat(filtered.map((n) => {
        const nr = res && res.nodeResults ? res.nodeResults[n.id] : null;
        const head = nr && nr.head != null ? Number(nr.head).toFixed(2) : '';
        const pres = nr && nr.pressure != null ? Number(nr.pressure).toFixed(2) : '';
        let status = '';
        if (nr) {
          if (nr.connected === false) status = 'Disconnected';
          else status = { low: 'Low Pressure', high: 'High Pressure' }[nodeFault(st, n, nr)] || 'OK';
        }
        return [
          n.label || n.id, n.type, n.zone || '', n.dma || '',
          n.x != null ? Number(n.x).toFixed(2) : '',
          n.y != null ? Number(n.y).toFixed(2) : '',
          n.elevation != null ? Number(n.elevation).toFixed(2) : '',
          Number(n.demand || 0).toFixed(4),
          head, pres, status
        ].concat(extra(opts && opts.range && opts.range.nodes.get(n.id), 2));
      }));
    }

    // Links / Pipes / Conduits
    const filtered = (net.links || []).filter((l) => {
      if (q && !String(l.label).toLowerCase().includes(q) && !String(l.material || '').toLowerCase().includes(q) && !String(l.zone || '').toLowerCase().includes(q)) return false;
      if (onlyFail && res && res.linkResults && res.linkResults[l.id]) {
        const lr = res.linkResults[l.id];
        if (l.type === 'pump') return lr.active === false;
        if (!pipeFault(st, l, lr)) return false;
      }
      return true;
    });


    const header = ['Label', 'From', 'To', 'Zone', 'DMA', 'Dia_mm', 'Length_m', 'Material', 'Roughness_C', 'Flow_Lps', 'Vel_ms', 'Headloss_m', 'HL_per_km', 'Status'].concat(extraHeads('Vel_ms'));
    return [header].concat(filtered.map((l) => {
      const fn = nodeMap.get(l.from), tn = nodeMap.get(l.to);
      const lr = res && res.linkResults ? res.linkResults[l.id] : null;
      const len = Number(l.length || 0);
      const flow = lr && lr.flowLps != null ? Math.abs(Number(lr.flowLps)).toFixed(3) : '';
      const vel = lr && lr.velocity != null ? Number(lr.velocity).toFixed(3) : '';
      const hl = lr && lr.headloss != null ? Math.abs(Number(lr.headloss)).toFixed(3) : '';
      const hlKm = (lr && lr.headloss != null && len > 0) ? ((Math.abs(Number(lr.headloss)) * 1000) / len).toFixed(2) : '';
      let status = '';
      if (l.status === 'closed') status = 'Closed';
      else if (lr) {
        status = { high: 'High Velocity', low: 'Low Velocity', dry: 'No Water' }[pipeFault(st, l, lr)] || 'OK';
      }
      return [
        l.label || l.id, (fn && fn.label) || l.from, (tn && tn.label) || l.to,
        l.zone || (fn && fn.zone) || (tn && tn.zone) || '',
        l.dma || (fn && fn.dma) || (tn && tn.dma) || '',
        l.diameter ?? '', len ? len.toFixed(1) : '',
        l.material || '', l.roughness ?? '',
        flow, vel, hl, hlKm, status
      ].concat(extra(opts && opts.range && opts.range.links.get(l.id), 3));
    }));
  }

  /** What the results on the map belong to, in the words of the CSV. */
  function shownAt(st) {
    const res = st.results, run = st.sim && st.sim.lastRun, step = run && (run.steps || []).find((s) => s.res === res);
    if (!res) return '';
    if (step) return run.mode === 'ssa' ? `simulation, demand x${Number(Number(run.mult).toFixed(2))}` : root.WL.WaterSim.timeOf(run, step);
    return st.design && st.design.results === res ? `design peak x${st.design.peakFactor}` : 'demand as written on the junctions';
  }

  function exportCsv() {
    const st = S();
    const onlyFail = Boolean(document.getElementById('drOnlyFail') && document.getElementById('drOnlyFail').checked);
    const search = (document.getElementById('drSearch') ? document.getElementById('drSearch').value : '').trim();
    const run = st.sim && st.sim.lastRun, day = run && run.mode === 'eps' && !root.WL.State.simulationIsStale(); // the range of a run that no longer belongs to the network is left out
    const rows = buildCsvRows(st, activeTab, { onlyFail, search, at: shownAt(st), range: day ? root.WL.WaterSim.dayRange(run) : null });
    const csv = '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
    const fname = `${root.WL.UI.safeSlug(st.projectName)}-${activeTab}.csv`;
    root.WL.UI.downloadText(csv, fname, 'text/csv;charset=utf-8');
    const count = Math.max(0, rows.length - 1);
    const isHi = st.lang === 'hi';
    root.WL.UI.toast(isHi
      ? `📥 ${fname} डाउनलोड (${count.toLocaleString()} पंक्तियाँ${activeTab === 'alerts' ? '' : day ? ', पूरे सिमुलेशन के न्यूनतम/अधिकतम मान सहित' : '; दिन के न्यूनतम/अधिकतम मान के लिए पहले घंटे-दर-घंटे सिमुलेशन चलाएँ'})`
      : `📥 Exported ${fname} (${count.toLocaleString()} rows${activeTab === 'alerts' ? '' : day ? ', with the least and greatest values of the simulation' : '; run the hour-by-hour simulation first to have the least and greatest values of the day'})`, 5000);
  }

  function init(ctxApi) {
    ctxApiRef = ctxApi;
    syncToggleBtn();
    document.getElementById('drawerToggleBtn').addEventListener('click', toggle);
    document.getElementById('drTabNodes').addEventListener('click', () => open('nodes'));
    document.getElementById('drTabLinks').addEventListener('click', () => open('links'));
    document.getElementById('drTabAlerts').addEventListener('click', () => open('alerts'));
    document.getElementById('drOnlyFail').addEventListener('change', render);
    document.getElementById('drSearch').addEventListener('input', render);
    document.getElementById('drCsvBtn').addEventListener('click', exportCsv);
    document.getElementById('drRerunBtn').addEventListener('click', () => {
      if (ctxApiRef) ctxApiRef.rerunDesignFromEdits();
    });
  }

  return { init, render, open, toggle, buildCsvRows, csvCell };
});
