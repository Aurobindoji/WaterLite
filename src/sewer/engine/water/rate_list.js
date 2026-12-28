/**
 * WaterLite — The rate list as Excel: what goes into it, and reading a changed one back.
 * Three sheets: the short list (this file), the whole schedule and the rates by size (written by water_dpr/rate_list.py in the desktop app).
 */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(root, node ? require : null);
  if (node) module.exports = api;
  root.WL = root.WL || {};
  root.WL.RateList = api;
})(typeof self !== 'undefined' ? self : globalThis, function (root, req) {
  'use strict';

  const need = (name, path) => (root.WL && root.WL[name]) || req(path);
  const QUICK = 'Quick DPR (9 sheets)', BOTH = 'Quick DPR and full DPR';
  const ITEMS = [
    ['ohtRatePerKl', 'RCC Intze OHT', 'KL', QUICK], ['cwrRatePerKl', 'RCC CWR / sump', 'KL', QUICK], ['twUnitRate', 'Tube well', 'No.', QUICK],
    ['excavRateM3', 'Trench excavation', 'Cum', QUICK], ['roadRestorePerM', 'Road reinstatement', 'm', QUICK],
    ['hscUnitRate', 'House connection (FHTC)', 'No.', QUICK], ['gstPct', 'GST', '%', BOTH], ['contingencyPct', 'Contingency', '%', QUICK]
  ];
  const TABLES = ['pipe_supply', 'pipe_supply_k9', 'hdpe_carting', 'nrv_rate', 'prv_rate'];
  const appPipes = () => need('WaterDpr', './dpr_water.js').computeWaterDpr(null, null, null, {}, '').sor.pipeRates;
  const appRates = () => need('State', '../../core/state.js').defaultSor();

  /** The short list: [code, text, unit, rate, the app's rate, in use, where it is used] */
  function rows(sor, usedDias) {
    const s = sor || {}, base = appRates(), pipes = appPipes(), own = s.pipeRates || {}, used = (usedDias || []).map(Number);
    return ITEMS.map(([k, text, unit, where]) => [k, text, unit, Number(s[k] === undefined ? base[k] : s[k]), base[k], true, where])
      .concat([...new Set(Object.keys(pipes).concat(Object.keys(own)).map(Number))].sort((a, b) => a - b).map((d) => {
        const app = pipes[d] === undefined ? null : pipes[d];
        return [`pipe_${d}`, `Pipe dia ${d} mm (supply + laying)`, 'Rmt', Number(own[d] || app), app, used.includes(d), BOTH];
      }));
  }

  /** The short list alone, for the browser. */
  function buildShort(sor, usedDias) {
    const cells = rows(sor, usedDias).map((r) => ({ style: r[5] ? 4 : 0, cells: [r[0], r[1], r[2], r[3], r[4], r[6]] }));
    return need('Xlsx', '../../io/xlsx_builder.js').buildWorkbook([{
      name: 'SOR_Rates', colWidths: [18, 40, 10, 14, 14, 28],
      rows: [{ style: 1, cells: ['WaterLite: short rate list'] }, { cells: ["Yellow = used in this project. Change only the 'Rate' column, then import the file in the app."] }, { cells: [''] },
        { style: 2, cells: ['Code', 'Description', 'Unit', 'Rate', 'App rate', 'Used in'] }].concat(cells)
    }]);
  }

  const low = (v) => String(v == null ? '' : v).trim().toLowerCase();
  /** A rate: a number, null for an empty cell, NaN for anything that is no rate. */
  function rateOf(v) {
    const s = String(v == null ? '' : v).replace(/[,\s₹]/g, '');
    if (!s) return null;
    const n = /^\d*\.?\d+(e[+-]?\d+)?$/i.test(s) ? Number(s) : NaN;
    return n >= 0 ? n : NaN;
  }

  function table(sheet, first, wants) {
    for (let i = 0; i < Math.min(15, sheet.length); i++) {
      const head = (sheet[i] || []).map(low);
      if (!head.includes(first)) continue;
      const col = {};
      for (const w of wants) { col[w] = head.indexOf(w); if (col[w] < 0) return null; }
      return { col, rows: sheet.slice(i + 1).map((r, k) => ({ at: i + k + 2, get: (w) => String((r || [])[col[w]] || '').trim() })) };
    }
    return null;
  }

  /**
   * The rates of a changed list over those of the project: { ok, sor, changed, unknown: [codes], sheets } or { ok: false, error, at }.
   * An empty rate takes the app's own; a sheet that is not in the file leaves its rates as they are.
   */
  async function read(bytes, sor) {
    let sheets;
    try { sheets = await need('Compare', '../../io/compare.js').readSheets(bytes); } catch (e) { return { ok: false, error: String(e && e.message) === 'password' ? 'password' : 'file' }; }
    const base = appRates(), pipes = appPipes(), next = JSON.parse(JSON.stringify(sor || base)), unknown = [], found = [];
    const keep = (next.schedule && typeof next.schedule === 'object') ? next.schedule : {};
    let bad = null;
    const rate = (r, name) => { const v = rateOf(r.get('rate')); if (Number.isNaN(v) && !bad) bad = `${name}, row ${r.at}: ${r.get('rate')}`; return v; };
    for (const sheet of sheets) {
      const short = table(sheet, 'code', ['code', 'rate']), whole = table(sheet, 'item no.', ['item no.', 'rate', 'app rate']), size = table(sheet, 'key', ['key', 'size', 'rate', 'app rate']);
      if (short) {
        found.push('short');
        const own = Object.assign({}, next.pipeRates);
        short.rows.forEach((r) => {
          const k = r.get('code'), v = k ? rate(r, 'SOR_Rates') : null, d = (/^pipe_(\d+)$/.exec(k) || [])[1];
          if (!k) return;
          if (d) {
            if (pipes[d] === undefined && own[d] === undefined) unknown.push(k);
            else if (v === null || v === pipes[d]) delete own[d];
            else if (v > 0) own[d] = v; else if (!bad) bad = `SOR_Rates, row ${r.at}: ${r.get('rate')}`;
          } else if (ITEMS.some((x) => x[0] === k)) next[k] = v === null ? base[k] : v;
          else unknown.push(k);
        });
        if (Object.keys(own).length) next.pipeRates = own; else delete next.pipeRates;
      } else if (size) {
        found.push('size');
        const upjn = {};
        size.rows.forEach((r) => {
          const k = r.get('key'), s = r.get('size'), v = k ? rate(r, 'Rates by size') : null;
          if (!k) return;
          if (!TABLES.includes(k) || !r.get('app rate')) unknown.push(`${k} ${s}`);
          else if (v !== null && v !== rateOf(r.get('app rate'))) (upjn[k] = upjn[k] || {})[s] = v;
        });
        keep.upjn = upjn;
      } else if (whole) {
        found.push('schedule');
        const count = {}, items = {};
        whole.rows.forEach((r) => {
          const c = r.get('item no.');
          if (!c) return;
          count[c] = (count[c] || 0) + 1;
          const k = count[c] === 1 ? c : `${c}#${count[c]}`, app = r.get('app rate');
          if (!app) { if (r.get('rate')) unknown.push(c); return; } // a heading, or an item the app does not have
          const v = rate(r, 'SOR');
          if (v !== null && v !== rateOf(app)) items[k] = v;
        });
        keep.sor = items;
      }
    }
    if (!found.length) return { ok: false, error: 'header' };
    if (bad) return { ok: false, error: 'number', at: bad };
    const has = (o) => o && Object.keys(o).length;
    next.schedule = { sor: keep.sor || {}, upjn: keep.upjn || {} };
    if (!has(next.schedule.sor) && !has(next.schedule.upjn)) delete next.schedule;
    return { ok: true, sor: next, changed: ownCount(next), unknown, sheets: found };
  }

  /** How many rates differ from the app's own. */
  function ownCount(sor) {
    const base = appRates(), s = sor || {}, pipes = appPipes(), sch = s.schedule || {};
    return ITEMS.filter(([k]) => s[k] !== undefined && s[k] !== base[k]).length
      + Object.entries(s.pipeRates || {}).filter(([d, v]) => v !== pipes[d]).length
      + Object.keys(sch.sor || {}).length + Object.values(sch.upjn || {}).reduce((n, t) => n + Object.keys(t).length, 0);
  }

  /** A project file's schedule rates: only item -> number is taken. */
  function cleanSchedule(x) {
    const nums = (o) => Object.fromEntries(Object.entries(o && typeof o === 'object' && !Array.isArray(o) ? o : {}).slice(0, 3000)
      .filter(([k, v]) => k.length < 40 && k !== '__proto__' && typeof v === 'number' && Number.isFinite(v) && v >= 0));
    if (!x || typeof x !== 'object') return null;
    const out = { sor: nums(x.sor), upjn: {} };
    TABLES.forEach((t) => { const n = nums(x.upjn && x.upjn[t]); if (Object.keys(n).length) out.upjn[t] = n; });
    return Object.keys(out.sor).length || Object.keys(out.upjn).length ? out : null;
  }

  return { rows, buildShort, read, ownCount, cleanSchedule };
});
