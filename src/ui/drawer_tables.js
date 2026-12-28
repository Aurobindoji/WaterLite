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

  function render() {
    const body = document.getElementById('drawerBody');
    const cntEl = document.getElementById('drAlertCnt');
    if (!body) return;
    const st = S();
    const net = st.network || { nodes: [], links: [] };
    const res = st.results;
    const isSewer = st.module === 'sewer';
    const onlyFail = Boolean(document.getElementById('drOnlyFail') && document.getElementById('drOnlyFail').checked);
    const q = (document.getElementById('drSearch') ? document.getElementById('drSearch').value : '').trim().toLowerCase();

    const probs = st.problems || [];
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
        if (onlyFail && res && res.nodeResults && res.nodeResults[n.id]) {
          const p = res.nodeResults[n.id].pressure;
          const minP = Number(st.waterCriteria && st.waterCriteria.minPressureM) || 17;
          const maxP = Number(st.waterCriteria && st.waterCriteria.maxPressureM) || 28;
          if (!isSewer && p != null && p >= minP && p <= maxP) return false;
        }
        return true;
      }).slice(0, 300);

      const minPThr = Number(st.waterCriteria && st.waterCriteria.minPressureM) || 17;
      const maxPThr = Number(st.waterCriteria && st.waterCriteria.maxPressureM) || 28;
      body.innerHTML = `<table class="wl-tbl"><thead><tr><th>Label</th><th>Type</th><th>Zone</th><th>GL (m)</th><th>${isSewer ? 'IL (m)' : 'Demand (L/s)'}</th><th>${isSewer ? 'Depth (m)' : 'Pressure (m)'}</th></tr></thead><tbody>${list.map((n) => {
        const nr = res && res.nodeResults ? res.nodeResults[n.id] : null;
        const pVal = !isSewer && nr && nr.pressure != null ? nr.pressure.toFixed(2) : (isSewer && n.il != null ? (n.elevation - n.il).toFixed(2) : '—');
        const bad = !isSewer && nr && nr.pressure != null && (nr.pressure < minPThr || nr.pressure > maxPThr);
        const elvNum = Number.isFinite(Number(n.elevation)) ? Number(n.elevation) : 100;
        const secNum = isSewer
          ? (Number.isFinite(Number(n.il)) ? Number(n.il) : (elvNum - 1))
          : (Number.isFinite(Number(n.demand)) ? Number(n.demand) : 0);
        return `<tr class="clickable" data-nid="${esc(n.id)}">
          <td><b>${esc(n.label)}</b></td><td>${esc(n.type)}</td><td>${esc(n.zone || '—')}</td>
          <td><input data-nf="elevation" type="number" step="0.1" value="${elvNum}" style="width:68px"/></td>
          <td><input data-nf="${isSewer ? 'il' : 'demand'}" type="number" step="0.1" value="${secNum}" style="width:68px"/></td>
          <td${bad ? ' style="color:var(--err);font-weight:700"' : ''}>${pVal}</td>
        </tr>`;
      }).join('')}</tbody></table>`;

      body.querySelectorAll('input[data-nf]').forEach((inp) => inp.addEventListener('change', (e) => {
        e.stopPropagation();
        const id = inp.closest('tr').getAttribute('data-nid');
        const f = inp.getAttribute('data-nf');
        const nd = net.nodes.find((x) => x.id === id);
        const v = nd ? root.WL.UI.readNumber(inp, nd[f]) : null;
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
        if (!isSewer && lr.velocity <= 3.0 && (lr.velocity >= 0.3 || Number(l.diameter || 0) <= 110)) return false;
        if (isSewer && (lr.depthRatio || 0) <= 0.8 && (lr.velocity || 0) >= 0.6) return false;
      }
      return true;
    }).slice(0, 300);

    body.innerHTML = `<table class="wl-tbl"><thead><tr><th>Label</th><th>Dia (mm)</th><th>Length (m)</th><th>Material</th><th>Flow (L/s)</th><th>Vel (m/s)</th><th>${isSewer ? 'd/D' : 'Headloss (m)'}</th></tr></thead><tbody>${list.map((l) => {
      const lr = res && res.linkResults ? res.linkResults[l.id] : null;
      const fail = lr && (!isSewer ? (lr.velocity > 3.0) : ((lr.depthRatio || 0) > 0.8));
      const diaNum = Number.isFinite(Number(l.diameter)) ? Number(l.diameter) : 110;
      const lenNum = Number.isFinite(Number(l.length)) ? Number(l.length) : 50;
      return `<tr class="clickable" data-lid="${esc(l.id)}">
        <td><b>${esc(l.label)}</b></td>
        <td><input data-lf="diameter" type="number" step="10" value="${diaNum}" style="width:62px"/></td>
        <td><input data-lf="length" type="number" step="1" value="${lenNum}" style="width:62px"/></td>
        <td>${esc(l.material || '—')}</td>
        <td>${lr && lr.flowLps != null ? Math.abs(lr.flowLps).toFixed(2) : '—'}</td>
        <td${fail ? ' style="color:var(--err);font-weight:700"' : ''}>${lr && lr.velocity != null ? lr.velocity.toFixed(2) : '—'}</td>
        <td>${lr ? (isSewer ? (lr.depthRatio != null ? lr.depthRatio.toFixed(2) : '—') : (lr.headloss != null ? Math.abs(lr.headloss).toFixed(2) : '—')) : '—'}</td>
      </tr>`;
    }).join('')}</tbody></table>`;

    body.querySelectorAll('input[data-lf]').forEach((inp) => inp.addEventListener('change', (e) => {
      e.stopPropagation();
      const id = inp.closest('tr').getAttribute('data-lid');
      const f = inp.getAttribute('data-lf');
      const lk = net.links.find((x) => x.id === id);
      const v = lk ? root.WL.UI.readNumber(inp, lk[f], { min: f === 'diameter' ? 10 : 0.1 }) : null;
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
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function buildCsvRows(st, tab, opts) {
    const net = (st && st.network) || { nodes: [], links: [] };
    const res = st && st.results;
    const isSewer = st && st.module === 'sewer';
    const onlyFail = Boolean(opts && opts.onlyFail);
    const q = String((opts && opts.search) || '').trim().toLowerCase();
    const minPThr = Number(st && st.waterCriteria && st.waterCriteria.minPressureM) || 17;
    const maxPThr = Number(st && st.waterCriteria && st.waterCriteria.maxPressureM) || 28;
    const nodeMap = new Map((net.nodes || []).map((n) => [n.id, n]));

    if (tab === 'alerts') {
      const probs = (st && st.problems) || [];
      const header = ['Severity', 'Kind', 'Element', 'Message', 'Suggestion'];
      const rows = probs.filter((p) => {
        if (!q) return true;
        return String(p.kind || '').toLowerCase().includes(q) || String(p.msg || '').toLowerCase().includes(q);
      }).map((p) => {
        const adv = (root.WL && root.WL.Layout && root.WL.Layout.getProblemAdvice)
          ? root.WL.Layout.getProblemAdvice(p, (st && st.lang) || 'en')
          : null;
        const elem = p.label || p.nodeId || p.linkId || p.id || '';
        return [p.severity || 'warn', p.kind || '', elem, p.msg || '', adv ? adv.fix : ''];
      });
      return [header].concat(rows);
    }

    if (tab === 'nodes') {
      const filtered = (net.nodes || []).filter((n) => {
        if (q && !String(n.label).toLowerCase().includes(q) && !String(n.zone || '').toLowerCase().includes(q) && !String(n.dma || '').toLowerCase().includes(q)) return false;
        if (onlyFail && !isSewer && res && res.nodeResults && res.nodeResults[n.id]) {
          const nr = res.nodeResults[n.id];
          if (nr.connected !== false && nr.pressure != null && nr.pressure >= minPThr && nr.pressure <= maxPThr) return false;
        }
        return true;
      });
      if (isSewer) {
        const header = ['Label', 'Type', 'Zone', 'X', 'Y', 'GL_m', 'IL_m', 'Depth_m', 'Flow_Lps'];
        return [header].concat(filtered.map((n) => {
          const gl = n.elevation != null ? Number(n.elevation) : '';
          const il = n.il != null ? Number(n.il) : '';
          const dep = (gl !== '' && il !== '') ? (gl - il).toFixed(2) : '';
          const nr = res && res.nodeResults ? res.nodeResults[n.id] : null;
          return [n.label || n.id, n.type, n.zone || '', n.x != null ? Number(n.x).toFixed(2) : '', n.y != null ? Number(n.y).toFixed(2) : '', gl !== '' ? gl.toFixed(2) : '', il !== '' ? il.toFixed(2) : '', dep, nr && nr.flowLps != null ? Number(nr.flowLps).toFixed(3) : ''];
        }));
      }
      const header = ['Label', 'Type', 'Zone', 'DMA', 'X', 'Y', 'GL_m', 'Demand_Lps', 'Head_m', 'Pressure_m', 'Status'];
      return [header].concat(filtered.map((n) => {
        const nr = res && res.nodeResults ? res.nodeResults[n.id] : null;
        const head = nr && nr.head != null ? Number(nr.head).toFixed(2) : '';
        const pres = nr && nr.pressure != null ? Number(nr.pressure).toFixed(2) : '';
        let status = '';
        if (nr) {
          if (nr.connected === false) status = 'Disconnected';
          else if (n.type === 'junction' && nr.pressure != null && nr.pressure < minPThr) status = 'Low Pressure';
          else if (n.type === 'junction' && nr.pressure != null && nr.pressure > maxPThr) status = 'High Pressure';
          else status = 'OK';
        }
        return [
          n.label || n.id, n.type, n.zone || '', n.dma || '',
          n.x != null ? Number(n.x).toFixed(2) : '',
          n.y != null ? Number(n.y).toFixed(2) : '',
          n.elevation != null ? Number(n.elevation).toFixed(2) : '',
          Number(n.demand || 0).toFixed(4),
          head, pres, status
        ];
      }));
    }

    // Links / Pipes / Conduits
    const filtered = (net.links || []).filter((l) => {
      if (q && !String(l.label).toLowerCase().includes(q) && !String(l.material || '').toLowerCase().includes(q) && !String(l.zone || '').toLowerCase().includes(q)) return false;
      if (onlyFail && res && res.linkResults && res.linkResults[l.id]) {
        const lr = res.linkResults[l.id];
        if (!isSewer && lr.velocity <= 3.0 && (lr.velocity >= 0.3 || Number(l.diameter || 0) <= 110)) return false;
        if (isSewer && (lr.depthRatio || 0) <= 0.8 && (lr.velocity || 0) >= 0.6) return false;
      }
      return true;
    });

    if (isSewer) {
      const header = ['Label', 'From', 'To', 'Zone', 'Dia_mm', 'Length_m', 'Material', 'Slope_1in', 'Flow_Lps', 'Vel_ms', 'd_by_D', 'Status'];
      return [header].concat(filtered.map((l) => {
        const fn = nodeMap.get(l.from), tn = nodeMap.get(l.to);
        const lr = res && res.linkResults ? res.linkResults[l.id] : null;
        const slope = lr && lr.slope > 0 ? Math.round(1 / lr.slope) : '';
        const dd = lr && lr.depthRatio != null ? Number(lr.depthRatio).toFixed(2) : '';
        const vel = lr && lr.velocity != null ? Number(lr.velocity).toFixed(2) : '';
        let status = '';
        if (lr) {
          if ((lr.depthRatio || 0) > 0.8) status = 'Surcharged (d/D>0.8)';
          else if ((lr.velocity || 0) < 0.6) status = 'Low Velocity';
          else status = 'OK';
        }
        return [
          l.label || l.id, (fn && fn.label) || l.from, (tn && tn.label) || l.to,
          l.zone || (fn && fn.zone) || (tn && tn.zone) || '',
          l.diameter ?? '', l.length != null ? Number(l.length).toFixed(1) : '',
          l.material || '', slope,
          lr && lr.flowLps != null ? Math.abs(Number(lr.flowLps)).toFixed(2) : '',
          vel, dd, status
        ];
      }));
    }

    const header = ['Label', 'From', 'To', 'Zone', 'DMA', 'Dia_mm', 'Length_m', 'Material', 'Roughness_C', 'Flow_Lps', 'Vel_ms', 'Headloss_m', 'HL_per_km', 'Status'];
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
        if (lr.velocity > 3.0) status = 'High Velocity';
        else if (lr.velocity < 0.3 && Number(l.diameter || 0) > 110) status = 'Low Velocity';
        else status = 'OK';
      }
      return [
        l.label || l.id, (fn && fn.label) || l.from, (tn && tn.label) || l.to,
        l.zone || (fn && fn.zone) || (tn && tn.zone) || '',
        l.dma || (fn && fn.dma) || (tn && tn.dma) || '',
        l.diameter ?? '', len ? len.toFixed(1) : '',
        l.material || '', l.roughness ?? '',
        flow, vel, hl, hlKm, status
      ];
    }));
  }

  function exportCsv() {
    const st = S();
    const onlyFail = Boolean(document.getElementById('drOnlyFail') && document.getElementById('drOnlyFail').checked);
    const search = (document.getElementById('drSearch') ? document.getElementById('drSearch').value : '').trim();
    const rows = buildCsvRows(st, activeTab, { onlyFail, search });
    const csv = '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
    const fname = `${root.WL.UI.safeSlug(st.projectName)}-${activeTab}.csv`;
    root.WL.UI.downloadText(csv, fname, 'text/csv;charset=utf-8');
    const count = Math.max(0, rows.length - 1);
    const isHi = st.lang === 'hi';
    root.WL.UI.toast(isHi
      ? `📥 ${fname} डाउनलोड (${count.toLocaleString()} पंक्तियाँ — पूर्ण हाइड्रॉलिक विवरण सहित)`
      : `📥 Exported ${fname} (${count.toLocaleString()} rows with full hydraulic results)`, 3200);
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

  return { init, render, open, toggle, buildCsvRows };
});
