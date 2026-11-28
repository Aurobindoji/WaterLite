/**
 * WaterLite v2 Virtual-Scroll Interactive FlexTables
 * Renders 50,000+ Junction & Pipe rows smoothly at 60 FPS using virtual windowing (~40 DOM rows max),
 * strict XSS HTML escaping, inline Excel-style cell editing, search, sort, zoom-to-element, and CSV export.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../core/core.js'));
  } else {
    root.WaterLiteTables = factory(root.WaterLiteCore);
  }
})(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';

  const ROW_H = 27;
  const OVERSCAN = 12;

  function esc(v) { return Core ? Core.escHtml(v) : String(v ?? ''); }
  function fmt(v, d = 2) { return Core ? Core.fmt(v, d) : Number(v).toFixed(d); }

  function createVirtualFlexTableController(deps) {
    const {
      drawerBody,
      state,
      t,
      getNode,
      getLink,
      pushHistory,
      runSimulation,
      renderAll,
      zoomToElement,
      exportFullCsv
    } = deps;

    let activeModel = null; // { kind, items, renderRow, colSpan, totalsHtml, headerHtml }
    let scrollBound = false;
    let lastRangeKey = '';

    function sortItems(items, getter) {
      if (!state.tableSort.col) return items;
      const dir = state.tableSort.dir;
      return items.slice().sort((a, b) => {
        const va = getter(a, state.tableSort.col);
        const vb = getter(b, state.tableSort.col);
        if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
        return String(va ?? '').localeCompare(String(vb ?? ''), undefined, { numeric: true }) * dir;
      });
    }

    function sortArrow(col) {
      if (state.tableSort.col !== col) return '';
      return state.tableSort.dir > 0 ? ' ▲' : ' ▼';
    }

    function bindDelegatedEvents() {
      if (scrollBound) return;
      scrollBound = true;

      drawerBody.addEventListener('scroll', () => {
        if (activeModel) renderVirtualWindow(false);
      });

      drawerBody.addEventListener('click', (e) => {
        const target = e.target;
        if (!target) return;
        const th = target.closest && target.closest('th.sortable');
        if (th) {
          const col = th.dataset.sort;
          if (state.tableSort.col === col) state.tableSort.dir *= -1;
          else state.tableSort = { col, dir: 1 };
          render();
          return;
        }
        if (target.tagName === 'INPUT' || target.tagName === 'SELECT') return;
        const row = target.closest && target.closest('tr[data-id]');
        if (row) {
          const kind = row.dataset.kind;
          const id = row.dataset.id;
          state.selected = { kind, id };
          zoomToElement(kind, id);
          renderAll();
        }
      });

      drawerBody.addEventListener('change', (e) => {
        const inp = e.target;
        if (!inp || !inp.dataset || !inp.dataset.edit) return;
        const row = inp.closest && inp.closest('tr[data-id]');
        if (!row) return;
        const kind = row.dataset.kind;
        const id = row.dataset.id;
        const item = kind === 'node' ? getNode(id) : getLink(id);
        if (!item) return;
        pushHistory();
        const prop = inp.dataset.edit;
        if (inp.type === 'number') {
          const v = parseFloat(inp.value);
          if (!Number.isNaN(v)) item[prop] = v;
        } else {
          item[prop] = inp.value;
        }
        if (state.results) runSimulation();
        else renderAll();
      });
    }

    function renderVirtualWindow(force = false) {
      if (!activeModel) return;
      const tbody = drawerBody.querySelector('tbody');
      if (!tbody) return;

      const total = activeModel.items.length;
      if (total === 0) {
        tbody.innerHTML = `<tr><td colspan="${activeModel.colSpan}" class="text-col">${esc(activeModel.emptyMsg)}</td></tr>`;
        return;
      }

      const viewH = drawerBody.clientHeight || 220;
      const scrollTop = drawerBody.scrollTop || 0;
      const start = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
      const visCount = Math.ceil(viewH / ROW_H) + OVERSCAN * 2;
      const end = Math.min(total, start + Math.max(visCount, 30));

      const rangeKey = `${start}:${end}:${total}:${state.selected ? state.selected.id : ''}`;
      if (!force && rangeKey === lastRangeKey) return;
      lastRangeKey = rangeKey;

      const topH = start * ROW_H;
      const botH = Math.max(0, (total - end) * ROW_H);
      const html = [];
      if (topH > 0) html.push(`<tr class="virt-spacer"><td colspan="${activeModel.colSpan}" style="height:${topH}px;padding:0;border:none"></td></tr>`);
      for (let i = start; i < end; i++) {
        html.push(activeModel.renderRow(activeModel.items[i]));
      }
      if (botH > 0) html.push(`<tr class="virt-spacer"><td colspan="${activeModel.colSpan}" style="height:${botH}px;padding:0;border:none"></td></tr>`);
      tbody.innerHTML = html.join('');
    }

    function mountVirtualTable(model) {
      activeModel = model;
      lastRangeKey = '';
      drawerBody.innerHTML = `
        <table class="flex-table">
          <thead>${model.headerHtml}</thead>
          <tbody></tbody>
        </table>
        <div class="table-totals-bar">${model.totalsHtml}</div>
      `;
      renderVirtualWindow(true);
    }

    function render() {
      bindDelegatedEvents();
      if (!state.network) return;
      const q = (state.tableSearch || '').trim().toLowerCase();
      const hasGeo = state.network.geo && state.network.geo.enabled && window.WaterLiteGeo;

      if (state.drawerTab === 'nodes') {
        const isSewer = state.simMode === 'sewer' || Boolean(state.results && state.results.isSewer);
        const junctions = state.network.nodes.filter((n) => n.type === 'junction');
        const hasGlSrc = junctions.some((n) => n.glSource);
        const hasIl = isSewer || junctions.some((n) => n.il !== null && n.il !== undefined);

        let filtered = junctions.filter((n) => {
          if (!q) return true;
          const r = state.results && state.results.ok ? state.results.nodeResults[n.id] : null;
          return (n.label || '').toLowerCase().includes(q)
            || (n.glSource || '').toLowerCase().includes(q)
            || (r && r.status && r.status.toLowerCase().includes(q));
        });

        filtered = sortItems(filtered, (n, col) => {
          const r = state.results && state.results.ok ? state.results.nodeResults[n.id] : null;
          if (col === 'label') return n.label;
          if (col === 'elev') return Number(n.elevation || 0);
          if (col === 'il') return n.il !== null && n.il !== undefined ? Number(n.il) : (r && r.il !== undefined ? r.il : -1e9);
          if (col === 'demand') return Number(n.demand || 0);
          if (col === 'hgl') return r && r.connected ? r.head : -1e9;
          if (col === 'press') return r && r.connected ? (isSewer ? (r.cover ?? -1e9) : r.pressure) : -1e9;
          if (col === 'glSrc') return n.glSource || '';
          return n.label;
        });

        let totDemand = 0, minP = Infinity, maxP = -Infinity;
        for (let i = 0; i < filtered.length; i++) {
          const n = filtered[i];
          totDemand += Number(n.demand || 0);
          const r = state.results && state.results.ok ? state.results.nodeResults[n.id] : null;
          if (r && r.connected) {
            const metric = isSewer ? r.cover : r.pressure;
            if (metric !== null && metric !== undefined) {
              if (metric < minP) minP = metric;
              if (metric > maxP) maxP = metric;
            }
          }
        }

        const colSpan = (isSewer ? 7 : 6) + (hasGlSrc ? 1 : 0) + (!isSewer && hasIl ? 1 : 0) + (hasGeo ? 1 : 0);
        const headerHtml = isSewer ? `
          <tr>
            <th class="sortable" data-sort="label">${esc(t('colLabel'))}${sortArrow('label')}</th>
            <th class="sortable" data-sort="elev">GL (m)${sortArrow('elev')}</th>
            ${hasGlSrc ? `<th class="sortable" data-sort="glSrc">${esc(t('dxfGlSource'))}${sortArrow('glSrc')}</th>` : ''}
            <th class="sortable" data-sort="il">IL (m)${sortArrow('il')}</th>
            <th class="sortable" data-sort="press">Cover (m)${sortArrow('press')}</th>
            <th class="sortable" data-sort="demand">Local Q (L/s)${sortArrow('demand')}</th>
            <th>Cum Q (L/s)</th>
            ${hasGeo ? `<th>Lat, Lng</th>` : ''}
            <th>${esc(t('colStatus'))}</th>
          </tr>
        ` : `
          <tr>
            <th class="sortable" data-sort="label">${esc(t('colLabel'))}${sortArrow('label')}</th>
            <th class="sortable" data-sort="elev">${esc(t('colElev'))}${sortArrow('elev')}</th>
            ${hasGlSrc ? `<th class="sortable" data-sort="glSrc">${esc(t('dxfGlSource'))}${sortArrow('glSrc')}</th>` : ''}
            ${hasIl ? `<th>IL (m)</th>` : ''}
            <th class="sortable" data-sort="demand">${esc(t('colDemand'))}${sortArrow('demand')}</th>
            <th class="sortable" data-sort="hgl">${esc(t('colHgl'))}${sortArrow('hgl')}</th>
            <th class="sortable" data-sort="press">${esc(t('colPress'))}${sortArrow('press')}</th>
            ${hasGeo ? `<th>Lat, Lng</th>` : ''}
            <th>${esc(t('colStatus'))}</th>
          </tr>
        `;
        const totalsHtml = isSewer ? `
          <span>Manholes: <b>${filtered.length.toLocaleString()}</b></span>
          <span>Total Local Inflow: <b>${fmt(totDemand, 2)} L/s</b></span>
          ${minP !== Infinity ? `<span>Cover Range: <b>${fmt(minP, 2)} – ${fmt(maxP, 2)} m</b></span>` : ''}
        ` : `
          <span>Junctions: <b>${filtered.length.toLocaleString()}</b></span>
          <span>Total Base Demand: <b>${fmt(totDemand, 2)} L/s</b></span>
          ${minP !== Infinity ? `<span>Pressure Range: <b>${fmt(minP, 2)} – ${fmt(maxP, 2)} m</b></span>` : ''}
        `;

        mountVirtualTable({
          kind: 'node',
          items: filtered,
          colSpan,
          emptyMsg: t('noNodes'),
          headerHtml,
          totalsHtml,
          renderRow: (n) => {
            const r = state.results && state.results.ok ? state.results.nodeResults[n.id] : null;
            const sel = state.selected && state.selected.kind === 'node' && state.selected.id === n.id;
            const glTagCls = (n.glSource === 'default' || n.glSource === 'missing') ? 'negative'
              : (n.glSource === 'pipe-interp' || n.glSource === 'idw') ? 'active' : 'ok';
            const ll = hasGeo ? window.WaterLiteGeo.canvasToGeo(n.x, n.y, state.network.geo) : null;
            if (isSewer) {
              const effIl = n.il !== null && n.il !== undefined ? n.il : (r && r.il !== undefined ? r.il : Number(n.elevation || 0) - 1.5);
              return `
                <tr data-kind="node" data-id="${esc(n.id)}" class="${sel ? 'selected-row' : ''}">
                  <td><input class="cell-edit wide" data-edit="label" value="${esc(n.label)}" /></td>
                  <td><input class="cell-edit" type="number" step="0.1" data-edit="elevation" value="${fmt(n.elevation, 2)}" /></td>
                  ${hasGlSrc ? `<td>${n.glSource ? `<span class="tag ${glTagCls}">${esc(n.glSource)}</span>` : '—'}</td>` : ''}
                  <td><input class="cell-edit" type="number" step="0.05" data-edit="il" value="${fmt(effIl, 2)}" /></td>
                  <td>${r && r.cover !== undefined ? fmt(r.cover, 2) : '—'}</td>
                  <td><input class="cell-edit" type="number" step="0.1" data-edit="demand" value="${fmt(n.demand, 2)}" /></td>
                  <td>${r && r.demand !== undefined ? fmt(r.demand, 2) : '—'}</td>
                  ${hasGeo ? `<td>${ll ? `${ll.lat.toFixed(5)}, ${ll.lng.toFixed(5)}` : '—'}</td>` : ''}
                  <td>${r ? `<span class="tag ${esc(r.status)}">${esc(r.status)}</span>` : '—'}</td>
                </tr>
              `;
            }
            return `
              <tr data-kind="node" data-id="${esc(n.id)}" class="${sel ? 'selected-row' : ''}">
                <td><input class="cell-edit wide" data-edit="label" value="${esc(n.label)}" /></td>
                <td><input class="cell-edit" type="number" step="0.1" data-edit="elevation" value="${fmt(n.elevation, 2)}" /></td>
                ${hasGlSrc ? `<td>${n.glSource ? `<span class="tag ${glTagCls}">${esc(n.glSource)}</span>` : '—'}</td>` : ''}
                ${hasIl ? `<td>${n.il !== null && n.il !== undefined ? fmt(n.il, 2) : '—'}</td>` : ''}
                <td><input class="cell-edit" type="number" step="0.1" data-edit="demand" value="${fmt(n.demand, 2)}" /></td>
                <td>${r && r.connected ? fmt(r.head, 2) : '—'}</td>
                <td>${r && r.connected ? fmt(r.pressure, 2) : '—'}</td>
                ${hasGeo ? `<td>${ll ? `${ll.lat.toFixed(5)}, ${ll.lng.toFixed(5)}` : '—'}</td>` : ''}
                <td>${r ? `<span class="tag ${esc(r.status)}">${esc(r.status)}</span>` : '—'}</td>
              </tr>
            `;
          }
        });
      } else if (state.drawerTab === 'links') {
        const isSewer = state.simMode === 'sewer' || Boolean(state.results && state.results.isSewer);
        const pipes = state.network.links.filter((l) => l.type === 'pipe');
        let filtered = pipes.filter((l) => {
          if (!q) return true;
          const n1 = getNode(l.from), n2 = getNode(l.to);
          const r = state.results && state.results.ok ? state.results.linkResults[l.id] : null;
          return (l.label || '').toLowerCase().includes(q)
            || (l.material || '').toLowerCase().includes(q)
            || (n1 && n1.label.toLowerCase().includes(q))
            || (n2 && n2.label.toLowerCase().includes(q))
            || (r && r.status && r.status.toLowerCase().includes(q));
        });

        filtered = sortItems(filtered, (l, col) => {
          const r = state.results && state.results.ok ? state.results.linkResults[l.id] : null;
          if (col === 'label') return l.label;
          if (col === 'len') return Number(l.length || 0);
          if (col === 'dia') return Number(l.diameter || 0);
          if (col === 'mat') return l.material || '';
          if (col === 'c') return isSewer ? Number(l.manningN || 0.013) : Number(l.roughness || 130);
          if (col === 'flow') return r && r.active ? Math.abs(r.flowLps) : -1;
          if (col === 'vel') return r && r.active ? r.velocity : -1;
          if (col === 'hl') return r && r.active ? (isSewer ? (r.depthRatio ?? -1) : r.headloss) : -1;
          return l.label;
        });

        let totLen = 0, maxV = 0, maxFill = 0;
        for (let i = 0; i < filtered.length; i++) {
          const l = filtered[i];
          totLen += Number(l.length || 0);
          const r = state.results && state.results.ok ? state.results.linkResults[l.id] : null;
          if (r && r.active) {
            if (r.velocity > maxV) maxV = r.velocity;
            if (r.depthRatio > maxFill) maxFill = r.depthRatio;
          }
        }

        const headerHtml = isSewer ? `
          <tr>
            <th class="sortable" data-sort="label">${esc(t('colLabel'))}${sortArrow('label')}</th>
            <th>${esc(t('colNodes'))}</th>
            <th class="sortable" data-sort="len">Len (m)${sortArrow('len')}</th>
            <th class="sortable" data-sort="dia">Dia (mm)${sortArrow('dia')}</th>
            <th class="sortable" data-sort="mat">${esc(t('dxfMaterial'))}${sortArrow('mat')}</th>
            <th class="sortable" data-sort="c">n${sortArrow('c')}</th>
            <th>Slope</th>
            <th class="sortable" data-sort="flow">Q (L/s)${sortArrow('flow')}</th>
            <th>Q_full</th>
            <th class="sortable" data-sort="hl">d/D${sortArrow('hl')}</th>
            <th class="sortable" data-sort="vel">${esc(t('colVel'))}${sortArrow('vel')}</th>
            <th>${esc(t('colStatus'))}</th>
          </tr>
        ` : `
          <tr>
            <th class="sortable" data-sort="label">${esc(t('colLabel'))}${sortArrow('label')}</th>
            <th>${esc(t('colNodes'))}</th>
            <th class="sortable" data-sort="len">Len (m)${sortArrow('len')}</th>
            <th class="sortable" data-sort="dia">Dia (mm)${sortArrow('dia')}</th>
            <th class="sortable" data-sort="mat">${esc(t('dxfMaterial'))}${sortArrow('mat')}</th>
            <th class="sortable" data-sort="c">C${sortArrow('c')}</th>
            <th class="sortable" data-sort="flow">${esc(t('colFlow'))}${sortArrow('flow')}</th>
            <th class="sortable" data-sort="vel">${esc(t('colVel'))}${sortArrow('vel')}</th>
            <th class="sortable" data-sort="hl">Loss (m)${sortArrow('hl')}</th>
            <th>m/km</th>
            <th>${esc(t('colStatus'))}</th>
          </tr>
        `;
        const totalsHtml = isSewer ? `
          <span>Sewers: <b>${filtered.length.toLocaleString()}</b></span>
          <span>Total Length: <b>${(totLen / 1000).toFixed(3)} km</b> (${fmt(totLen, 1)} m)</span>
          <span>Max d/D: <b>${fmt(maxFill, 2)}</b></span>
          <span>Max Velocity: <b>${fmt(maxV, 2)} m/s</b></span>
        ` : `
          <span>Pipes: <b>${filtered.length.toLocaleString()}</b></span>
          <span>Total Length: <b>${(totLen / 1000).toFixed(3)} km</b> (${fmt(totLen, 1)} m)</span>
          <span>Max Velocity: <b>${fmt(maxV, 2)} m/s</b></span>
        `;

        mountVirtualTable({
          kind: 'link',
          items: filtered,
          colSpan: isSewer ? 12 : 11,
          emptyMsg: t('noLinks'),
          headerHtml,
          totalsHtml,
          renderRow: (l) => {
            const r = state.results && state.results.ok ? state.results.linkResults[l.id] : null;
            const n1 = getNode(l.from), n2 = getNode(l.to);
            const sel = state.selected && state.selected.kind === 'link' && state.selected.id === l.id;
            if (isSewer) {
              const effN = l.manningN ?? (r && r.manningN ? r.manningN : 0.013);
              return `
                <tr data-kind="link" data-id="${esc(l.id)}" class="${sel ? 'selected-row' : ''}">
                  <td><input class="cell-edit wide" data-edit="label" value="${esc(l.label)}" /></td>
                  <td class="text-col">${esc(n1 ? n1.label : '?')} → ${esc(n2 ? n2.label : '?')}</td>
                  <td><input class="cell-edit" type="number" step="1" min="0.5" data-edit="length" value="${fmt(l.length, 1)}" /></td>
                  <td><input class="cell-edit" type="number" step="10" min="50" data-edit="diameter" value="${esc(l.diameter)}" /></td>
                  <td><input class="cell-edit" list="pipeMaterialList" data-edit="material" value="${esc(l.material || '')}" placeholder="RCC" /></td>
                  <td><input class="cell-edit" type="number" step="0.001" min="0.008" max="0.030" data-edit="manningN" value="${fmt(effN, 3)}" /></td>
                  <td>${r && r.slopeRatio ? esc(r.slopeRatio) : (l.slope ? esc(l.slope) : '—')}</td>
                  <td>${r && r.active ? fmt(Math.abs(r.flowLps), 2) : '0.00'}</td>
                  <td>${r && r.active ? fmt(r.qFullLps, 1) : '—'}</td>
                  <td>${r && r.active ? fmt(r.depthRatio, 2) : '—'}</td>
                  <td>${r && r.active ? fmt(r.velocity, 2) : '—'}</td>
                  <td>${r ? `<span class="tag ${esc(r.status)}">${esc(r.status)}</span>` : '—'}</td>
                </tr>
              `;
            }
            return `
              <tr data-kind="link" data-id="${esc(l.id)}" class="${sel ? 'selected-row' : ''}">
                <td><input class="cell-edit wide" data-edit="label" value="${esc(l.label)}" /></td>
                <td class="text-col">${esc(n1 ? n1.label : '?')} → ${esc(n2 ? n2.label : '?')}</td>
                <td><input class="cell-edit" type="number" step="1" min="0.5" data-edit="length" value="${fmt(l.length, 1)}" /></td>
                <td><input class="cell-edit" type="number" step="10" min="10" data-edit="diameter" value="${esc(l.diameter)}" /></td>
                <td><input class="cell-edit" list="pipeMaterialList" data-edit="material" value="${esc(l.material || '')}" placeholder="DI" /></td>
                <td><input class="cell-edit" type="number" step="5" min="20" max="160" data-edit="roughness" value="${esc(l.roughness ?? 130)}" /></td>
                <td>${r && r.active ? fmt(Math.abs(r.flowLps), 2) : '0.00'}</td>
                <td>${r && r.active ? fmt(r.velocity, 2) : '—'}</td>
                <td>${r && r.active ? fmt(r.headloss, 2) : '—'}</td>
                <td>${r && r.active ? fmt(r.unitHeadloss, 2) : '—'}</td>
                <td>
                  <select class="cell-edit" data-edit="status">
                    <option value="open" ${l.status !== 'closed' ? 'selected' : ''}>Open</option>
                    <option value="closed" ${l.status === 'closed' ? 'selected' : ''}>Closed</option>
                  </select>
                </td>
              </tr>
            `;
          }
        });
      } else if (state.drawerTab === 'assets') {
        activeModel = null;
        const sources = state.network.nodes.filter((n) => n.type !== 'junction');
        const eqLinks = state.network.links.filter((l) => l.type !== 'pipe');
        const rows = [];
        sources.forEach((n) => {
          if (q && !(n.label || '').toLowerCase().includes(q) && !n.type.includes(q)) return;
          const r = state.results && state.results.ok ? state.results.nodeResults[n.id] : null;
          const sel = state.selected && state.selected.kind === 'node' && state.selected.id === n.id;
          rows.push(`
            <tr data-kind="node" data-id="${esc(n.id)}" class="${sel ? 'selected-row' : ''}">
              <td class="text-col">${esc(n.label)}</td>
              <td class="text-col">${esc(n.type)}</td>
              <td>${n.type === 'reservoir' ? `H=${fmt(n.head, 1)}m` : `Elev=${fmt(n.elevation, 1)}m, L=${fmt(n.initialLevel, 1)}m`}</td>
              <td>${r && r.connected ? fmt(-r.demand, 2) + ' L/s' : '—'}</td>
              <td>${r && r.connected ? fmt(r.head, 2) + ' m' : '—'}</td>
              <td>${r ? `<span class="tag ${esc(r.status)}">${esc(r.status)}</span>` : '—'}</td>
            </tr>
          `);
        });
        eqLinks.forEach((l) => {
          if (q && !(l.label || '').toLowerCase().includes(q) && !l.type.includes(q)) return;
          const r = state.results && state.results.ok ? state.results.linkResults[l.id] : null;
          const n1 = getNode(l.from), n2 = getNode(l.to);
          const sel = state.selected && state.selected.kind === 'link' && state.selected.id === l.id;
          const spec = l.type === 'valve'
            ? `${esc(l.valveType)} = ${esc(l.setting)}${l.valveType === 'PRV' ? 'm' : 'L/s'}`
            : `Hd=${esc(l.designHead)}m, Qd=${esc(l.designFlow)}L/s`;
          rows.push(`
            <tr data-kind="link" data-id="${esc(l.id)}" class="${sel ? 'selected-row' : ''}">
              <td class="text-col">${esc(l.label)} (${esc(n1 ? n1.label : '?')}→${esc(n2 ? n2.label : '?')})</td>
              <td class="text-col">${esc(l.type === 'valve' ? l.valveType : l.type)}</td>
              <td>${spec}</td>
              <td>${r && r.active ? fmt(Math.abs(r.flowLps), 2) + ' L/s' : '0.00 L/s'}</td>
              <td>${r && r.active ? (l.type === 'pump' ? `+${fmt(r.pumpHead, 2)} m (${fmt(r.powerKw, 1)} kW)` : `-${fmt(r.headloss, 2)} m`) : '—'}</td>
              <td>${r ? `<span class="tag ${esc(r.status)}">${esc(r.valveState || r.status)}</span>` : esc(l.status)}</td>
            </tr>
          `);
        });
        drawerBody.innerHTML = `
          <table class="flex-table">
            <thead>
              <tr><th>${esc(t('colLabel'))}</th><th>${esc(t('colType'))}</th><th>${esc(t('colSpecs'))}</th><th>${esc(t('colFlow'))}</th><th>Head / Power</th><th>${esc(t('colStatus'))}</th></tr>
            </thead>
            <tbody>${rows.join('') || `<tr><td colspan="6" class="text-col">—</td></tr>`}</tbody>
          </table>
        `;
      } else {
        activeModel = null;
        const items = [];
        if (!state.results) {
          items.push(`<div class="alert-item ok">${t('clickComputeMsg')}</div>`);
        } else {
          (state.results.errors || []).forEach((err) => items.push(`<div class="alert-item error">✖ ${esc(err)}</div>`));
          (state.results.warnings || []).forEach((w) => items.push(`<div class="alert-item warn">⚠ ${esc(w)}</div>`));
          if (state.simMode === 'eps' && state.epsData && state.epsData.globalWarnings) {
            state.epsData.globalWarnings.forEach((w) => items.push(`<div class="alert-item warn">⏱ ${esc(w)}</div>`));
          }
          if (items.length === 0) {
            items.push(`<div class="alert-item ok">✓ ${esc(t('allGoodMsg'))} (${esc(state.results.iterations)} ${esc(t('iters'))})</div>`);
          }
        }
        drawerBody.innerHTML = `<div class="alerts-list">${items.join('')}</div>`;
      }
    }

    function exportActiveTableCsv() {
      if (!state.network) return;
      const geo = state.network.geo && state.network.geo.enabled ? state.network.geo : null;
      const isSewer = state.simMode === 'sewer' || Boolean(state.results && state.results.isSewer);
      const lines = [];
      let fname = 'waterlite-table.csv';
      if (state.drawerTab === 'nodes') {
        fname = isSewer ? 'waterlite-manhole-table.csv' : 'waterlite-junction-table.csv';
        if (isSewer) {
          lines.push('Label,GL_m,IL_m,Depth_m,Cover_m,LocalInflow_Lps,CumFlow_Lps,Status');
          state.network.nodes.filter((n) => n.type === 'junction').forEach((n) => {
            const r = state.results && state.results.ok ? state.results.nodeResults[n.id] : null;
            lines.push([
              `"${String(n.label || '').replace(/"/g, '""')}"`, fmt(n.elevation, 2),
              r && r.il !== undefined ? fmt(r.il, 2) : (n.il ?? ''),
              r && r.depth !== undefined ? fmt(r.depth, 2) : (n.depth ?? ''),
              r && r.cover !== undefined ? fmt(r.cover, 2) : '',
              fmt(n.demand, 2), r && r.demand !== undefined ? fmt(r.demand, 2) : '', r ? r.status : ''
            ].join(','));
          });
        } else {
          lines.push('Label,Elevation_m,GL_Source,IL_m,Demand_Lps,HGL_m,Pressure_m,Lat,Lng,Status');
          state.network.nodes.filter((n) => n.type === 'junction').forEach((n) => {
            const r = state.results && state.results.ok ? state.results.nodeResults[n.id] : null;
            const ll = geo && window.WaterLiteGeo ? window.WaterLiteGeo.canvasToGeo(n.x, n.y, geo) : null;
            lines.push([
              `"${String(n.label || '').replace(/"/g, '""')}"`, fmt(n.elevation, 2), n.glSource || '', n.il ?? '',
              fmt(n.demand, 2), r && r.connected ? fmt(r.head, 2) : '', r && r.connected ? fmt(r.pressure, 2) : '',
              ll ? ll.lat.toFixed(6) : '', ll ? ll.lng.toFixed(6) : '', r ? r.status : ''
            ].join(','));
          });
        }
      } else if (state.drawerTab === 'links') {
        fname = isSewer ? 'waterlite-sewer-table.csv' : 'waterlite-pipe-table.csv';
        if (isSewer) {
          lines.push('Label,From,To,Length_m,Dia_mm,Material,Manning_n,Slope,Flow_Lps,Q_full_Lps,d_over_D,Velocity_ms,Shear_Pa,Status');
          state.network.links.filter((l) => l.type === 'pipe').forEach((l) => {
            const r = state.results && state.results.ok ? state.results.linkResults[l.id] : null;
            const n1 = getNode(l.from), n2 = getNode(l.to);
            lines.push([
              `"${String(l.label || '').replace(/"/g, '""')}"`,
              `"${String(n1 ? n1.label : '').replace(/"/g, '""')}"`,
              `"${String(n2 ? n2.label : '').replace(/"/g, '""')}"`,
              fmt(l.length, 2), l.diameter, `"${String(l.material || '').replace(/"/g, '""')}"`,
              r && r.manningN ? fmt(r.manningN, 3) : (l.manningN ?? 0.013),
              r && r.slopeRatio ? r.slopeRatio : (l.slope || ''),
              r && r.active ? fmt(Math.abs(r.flowLps), 2) : '0',
              r && r.active ? fmt(r.qFullLps, 2) : '',
              r && r.active ? fmt(r.depthRatio, 3) : '',
              r && r.active ? fmt(r.velocity, 2) : '',
              r && r.active ? fmt(r.shearPa, 2) : '',
              r ? r.status : l.status
            ].join(','));
          });
        } else {
          lines.push('Label,From,To,Length_m,Dia_mm,Material,Roughness_C,Flow_Lps,Velocity_ms,Headloss_m,Gradient_m_km,Status');
          state.network.links.filter((l) => l.type === 'pipe').forEach((l) => {
            const r = state.results && state.results.ok ? state.results.linkResults[l.id] : null;
            const n1 = getNode(l.from), n2 = getNode(l.to);
            lines.push([
              `"${String(l.label || '').replace(/"/g, '""')}"`,
              `"${String(n1 ? n1.label : '').replace(/"/g, '""')}"`,
              `"${String(n2 ? n2.label : '').replace(/"/g, '""')}"`,
              fmt(l.length, 2), l.diameter, `"${String(l.material || '').replace(/"/g, '""')}"`, l.roughness ?? 130,
              r && r.active ? fmt(Math.abs(r.flowLps), 2) : '0', r && r.active ? fmt(r.velocity, 2) : '',
              r && r.active ? fmt(r.headloss, 2) : '', r && r.active ? fmt(r.unitHeadloss, 2) : '', l.status
            ].join(','));
          });
        }
      } else {
        exportFullCsv();
        return;
      }
      const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = fname; a.click();
      URL.revokeObjectURL(url);
    }

    return { render, exportActiveTableCsv };
  }

  return { createVirtualFlexTableController };
});
