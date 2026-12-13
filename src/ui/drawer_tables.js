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
        ? `<table class="wl-tbl"><thead><tr><th>Severity</th><th>Kind</th><th>Details</th></tr></thead><tbody>${probs.map((p, idx) => `<tr class="clickable" data-pidx="${idx}"><td><span class="badge ${p.severity === 'error' ? 'err' : 'warn'}">${p.severity}</span></td><td>${esc(p.kind)}</td><td>📍 ${esc(p.msg)}</td></tr>`).join('')}</tbody></table>`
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
          const minP = Number(st.waterCriteria && st.waterCriteria.minPressureM) || 19;
          const maxP = Number(st.waterCriteria && st.waterCriteria.maxPressureM) || 28;
          if (!isSewer && p != null && p >= minP && p <= maxP) return false;
        }
        return true;
      }).slice(0, 300);

      const minPThr = Number(st.waterCriteria && st.waterCriteria.minPressureM) || 19;
      const maxPThr = Number(st.waterCriteria && st.waterCriteria.maxPressureM) || 28;
      body.innerHTML = `<table class="wl-tbl"><thead><tr><th>Label</th><th>Type</th><th>Zone</th><th>GL (m)</th><th>${isSewer ? 'IL (m)' : 'Demand (L/s)'}</th><th>${isSewer ? 'Depth (m)' : 'Pressure (m)'}</th></tr></thead><tbody>${list.map((n) => {
        const nr = res && res.nodeResults ? res.nodeResults[n.id] : null;
        const pVal = !isSewer && nr && nr.pressure != null ? nr.pressure.toFixed(2) : (isSewer && n.il != null ? (n.elevation - n.il).toFixed(2) : '—');
        const bad = !isSewer && nr && nr.pressure != null && (nr.pressure < minPThr || nr.pressure > maxPThr);
        return `<tr class="clickable" data-nid="${n.id}">
          <td><b>${esc(n.label)}</b></td><td>${n.type}</td><td>${esc(n.zone || '—')}</td>
          <td><input data-nf="elevation" type="number" step="0.1" value="${n.elevation ?? 100}" style="width:68px"/></td>
          <td><input data-nf="${isSewer ? 'il' : 'demand'}" type="number" step="0.1" value="${isSewer ? (n.il ?? (n.elevation - 1)) : (n.demand ?? 0)}" style="width:68px"/></td>
          <td${bad ? ' style="color:var(--err);font-weight:700"' : ''}>${pVal}</td>
        </tr>`;
      }).join('')}</tbody></table>`;

      body.querySelectorAll('input[data-nf]').forEach((inp) => inp.addEventListener('change', (e) => {
        e.stopPropagation();
        const id = inp.closest('tr').getAttribute('data-nid');
        const f = inp.getAttribute('data-nf');
        const nd = net.nodes.find((x) => x.id === id);
        if (nd) { nd[f] = Number(inp.value); root.WL.Canvas.render(); }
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
        if (!isSewer && lr.velocity <= 3.0 && lr.velocity >= 0.3) return false;
        if (isSewer && (lr.depthRatio || 0) <= 0.8 && (lr.velocity || 0) >= 0.6) return false;
      }
      return true;
    }).slice(0, 300);

    body.innerHTML = `<table class="wl-tbl"><thead><tr><th>Label</th><th>Dia (mm)</th><th>Length (m)</th><th>Material</th><th>Flow (L/s)</th><th>Vel (m/s)</th><th>${isSewer ? 'd/D' : 'Headloss (m)'}</th></tr></thead><tbody>${list.map((l) => {
      const lr = res && res.linkResults ? res.linkResults[l.id] : null;
      const fail = lr && (!isSewer ? (lr.velocity > 3.0) : ((lr.depthRatio || 0) > 0.8));
      return `<tr class="clickable" data-lid="${l.id}">
        <td><b>${esc(l.label)}</b></td>
        <td><input data-lf="diameter" type="number" step="10" value="${l.diameter ?? 150}" style="width:62px"/></td>
        <td><input data-lf="length" type="number" step="1" value="${l.length ?? 50}" style="width:62px"/></td>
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
      if (lk) { lk[f] = Number(inp.value); lk.fixed = true; root.WL.Canvas.render(); }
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

  function exportCsv() {
    const net = S().network || { nodes: [], links: [] };
    const rows = activeTab === 'nodes'
      ? [['Label', 'Type', 'GL', 'Demand', 'IL', 'Zone']].concat(net.nodes.map((n) => [n.label, n.type, n.elevation, n.demand || 0, n.il || '', n.zone || '']))
      : [['Label', 'From', 'To', 'Dia_mm', 'Length_m', 'Material']].concat(net.links.map((l) => [l.label, l.from, l.to, l.diameter, l.length, l.material || '']));
    const csv = rows.map((r) => r.join(',')).join('\n');
    root.WL.UI.downloadText(csv, `${root.WL.UI.safeSlug(S().projectName)}-${activeTab}.csv`, 'text/csv');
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

  return { init, render, open, toggle };
});
