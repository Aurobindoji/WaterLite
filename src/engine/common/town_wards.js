/**
 * WaterLite — The ward list of a whole town: read from Excel (or CSV), kept by town for every project there, written out again,
 * and used to fill the wards of a project and to balance Far-open over the town.
 * A list: { name, year, rows: [{ no, name, pop, households, areaHa, census, character }], densities, census: [{ year, pop }] }
 */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(root, node ? require : null);
  if (node) module.exports = api;
  root.WL = root.WL || {};
  root.WL.TownWards = api;
})(typeof self !== 'undefined' ? self : globalThis, function (root, req) {
  'use strict';

  const need = (name, path) => (root.WL && root.WL[name]) || req(path);
  const Pop = () => need('Population', './population.js');
  const KEYS = ['core', 'high', 'medium', 'low'];
  const LABEL = { core: 'Saturated (Core)', high: 'High (Proximal Developed)', medium: 'Medium (Proximal Developing)', low: 'Low (Far-open)' };
  const CRITERIA = 'CRITERIA OF CHARACTER OF WARD', CENSUS = 'CENSUS POPULATION OF THE WHOLE TOWN';
  const letters = (v) => String(v == null ? '' : v).toLowerCase().replace(/[^a-z]/g, '');
  // Names of the tables in use, oldest too
  const NAMES = { proximaldeveloped: 'core', core: 'high', proximaldeveloping: 'medium', faropen: 'low' };
  KEYS.forEach((k) => { NAMES[letters(LABEL[k])] = k; });
  Object.assign(NAMES, { saturated: 'core', high: 'high', medium: 'medium', low: 'low' });

  /** 'core' | 'high' | 'medium' | 'low', '' for an empty cell, null for a word that is none of them. */
  const characterNamed = (v) => { const k = letters(v); return k ? NAMES[k] || null : ''; };
  const numberIn = (v) => { const s = String(v == null ? '' : v).replace(/,/g, '').trim(); return s === '' || s === '-' ? null : Number(s); };
  const text = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  const wardNo = (v) => { const s = text(v); return /^\d+(\.0+)?$/.test(s) ? String(Math.trunc(Number(s))) : s; };

  /** What a column holds, by its heading and the one below it. */
  function role(top, sub) {
    const t = text(top).toLowerCase(), s = text(sub).toLowerCase(), b = `${t} ${s}`;
    if (t === CRITERIA.toLowerCase() || t === CENSUS.toLowerCase()) return null;
    if (/census/.test(b)) return 'census';
    if (/density/.test(b)) return 'density';
    if (/character/.test(b)) return 'character';
    if (/house|\bhh\b/.test(b)) return 'households';
    if (/ulb|city|town/.test(b)) return 'town';
    if (/\bsl\b|s\.\s*no|serial/.test(b)) return 'sl';
    if (/area/.test(b)) return 'areaHa';
    if (/ward/.test(b) && /name/.test(b)) return 'name';
    if (/ward/.test(b) && /\bno\b|number|num/.test(b)) return 'no';
    if (/population|\bpop\b/.test(b) || /total/.test(s)) return 'pop';
    return null;
  }

  function headerOf(rows) {
    for (let r = 0; r < Math.min(rows.length, 20); r++) {
      const cells = rows[r] || [], below = rows[r + 1] || [], own = new Set(cells.map((c) => role(c)).filter(Boolean));
      if (!(own.has('name') && own.has('pop') && own.size >= 4)) continue;
      // "Population in Year 2025" stands over two columns: "Total" and "House hold"
      const second = !text(below[cells.findIndex((c) => role(c) === 'name')]) && below.some((c) => /total|house/i.test(text(c)));
      const at = {};
      for (let c = 0, over = ''; c < Math.max(cells.length, second ? below.length : 0); c++) {
        const sub = second ? below[c] : '';
        if (text(cells[c])) over = cells[c];
        const k = role(text(cells[c]) || (text(sub) ? over : ''), sub);
        if (k && at[k] === undefined) at[k] = c;
      }
      return { at, first: r + (second ? 2 : 1), year: (/\b(19|20)\d\d\b/.exec(`${text(cells[at.pop])} ${second ? text(below[at.pop]) : ''}`) || [])[0] };
    }
    return null;
  }

  /** The tables beside the wards: densities of the characters and the town's census. */
  function sideTables(rows) {
    const densities = {}, census = [];
    rows.forEach((row, r) => (row || []).forEach((cell, c) => {
      const t = text(cell).toUpperCase();
      if (t === CRITERIA) {
        for (let k = 1; k < 12; k++) {
          const ch = characterNamed((rows[r + k] || [])[c]), v = numberIn((rows[r + k] || [])[c + 1]);
          if (ch && ch !== 'low' && v > 0 && !(ch in densities)) densities[ch] = v;
        }
      } else if (t === CENSUS && !census.length) {
        for (let k = 2; k < 40; k++) {
          const y = numberIn((rows[r + k] || [])[c]), p = numberIn((rows[r + k] || [])[c + 1]);
          if (y > 1800 && y < 2200 && p > 0 && !census.some((x) => x.year === y)) census.push({ year: Math.round(y), pop: Math.round(p) });
        }
      }
    }));
    return { densities, census: census.sort((a, b) => a.year - b.year) };
  }

  /** The list in the rows of a sheet; null when there is none. notes: [{ hi, en }] */
  function parseRows(rows, fileName) {
    const head = headerOf(rows);
    if (!head) return null;
    const out = [], notes = [], towns = new Map(), seen = new Set();
    let town = '';
    const note = (hi, en) => notes.push({ hi, en });
    for (let r = head.first; r < rows.length; r++) {
      const cell = (k) => (head.at[k] === undefined ? '' : (rows[r] || [])[head.at[k]]);
      if (text(cell('town'))) town = text(cell('town'));
      let name = text(cell('name'));
      const no = wardNo(cell('no'));
      if ((!name && !no) || /^(grand )?total$/i.test(name) || /^total$/i.test(no)) continue;
      name = name || `Ward ${no}`;
      const w = { no, name }, bad = [];
      ['pop', 'households', 'areaHa', 'census'].forEach((k) => {
        const v = numberIn(cell(k));
        if (v !== null && !(v >= 0)) bad.push(k);
        w[k] = v === null || !(v >= 0) ? null : k === 'areaHa' ? Number(v.toFixed(2)) : Math.round(v);
      });
      const ch = characterNamed(cell('character'));
      if (ch === null) note(`पंक्ति ${r + 1} (${name}): चरित्र "${text(cell('character'))}" पहचाना नहीं, घनत्व से माना`, `Row ${r + 1} (${name}): character "${text(cell('character'))}" not known, taken by density`);
      w.character = ch || '';
      if (bad.length) note(`पंक्ति ${r + 1} (${name}): ${bad.length} खाने में संख्या नहीं, खाली माना`, `Row ${r + 1} (${name}): ${bad.length} cell(s) not a number, taken as empty`);
      const key = `${no}|${keyOf(name)}`;
      if (seen.has(key)) { note(`वार्ड ${no} ${name} दो बार है, दूसरी पंक्ति ${r + 1} छोड़ी`, `Ward ${no} ${name} stands twice, row ${r + 1} left out`); continue; }
      seen.add(key);
      if (town) towns.set(town, (towns.get(town) || 0) + 1);
      out.push(w);
    }
    if (!out.length) return null;
    const without = out.filter((w) => w.pop === null).length;
    if (without) note(`${without} वार्डों की आबादी खाली है`, `${without} ward(s) without population`);
    if (!head.year) note('शीर्षक में आबादी का वर्ष नहीं मिला (जैसे "population in Year 2025")', 'No year in the heading of the population (as "population in Year 2025")');
    const named = Array.from(towns).sort((a, b) => b[1] - a[1])[0];
    return Object.assign({ name: named ? named[0] : text(fileName).replace(/^.*[\\/]/, '').replace(/\.\w+$/, '').replace(/[_ -]*wards?$/i, '') || 'Town', year: Number(head.year) || 0, rows: out, notes }, sideTables(rows));
  }

  /** Read a file. { ok, list } or { ok: false, error: 'xls' | 'password' | 'header' } */
  async function readFile(name, bytes) {
    let sheets;
    try { sheets = await need('Compare', '../../io/compare.js').readSheets(bytes); } catch (e) { return { ok: false, error: e.message === 'password' ? 'password' : 'xls' }; }
    for (const rows of sheets) { const list = parseRows(rows, name); if (list) return { ok: true, list }; }
    return { ok: false, error: 'header' };
  }

  /** The Excel to fill in: the town's list, or `wards` of the project to begin with. */
  function buildXlsx(list) {
    const d = Pop().densitiesOf(list.densities), census = (list.census || []).length ? list.census : [1961, 1971, 1981, 1991, 2001, 2011].map((year) => ({ year, pop: '' }));
    const y = (v) => ({ v: v === null || v === undefined ? '' : v, s: 4 }), h = (v) => ({ v, s: 2 });
    const side = [[h(CRITERIA), h('')], [h('Character of Ward'), h('Population density above (persons / ha)')]]
      .concat(KEYS.map((k) => [LABEL[k], k === 'low' ? 'the rest' : y(d[k])]), [[], [h(CENSUS), h('')], [h('Year'), h('Population')]], census.concat(['', '', '', '']).map((c) => [y(c.year), y(c.pop)]));
    const FIRST = 4, wards = list.rows || [], n = Math.max(wards.length ? wards.length + 100 : 150, side.length);
    const rows = [
      { style: 1, cells: ['WARDWISE POPULATION AND AREA'] },
      ['One row for each ward of the whole town: fill in the yellow cells. Character: leave the formula (by density), or type Core / High / Medium / Low.'],
      ['Sl. No', 'Name of ULB', 'No of ward', 'Name of ward', `Population in Year ${list.year || ''}`.trim(), 'Households', 'Eq. area (hectare)', 'Census Population 2011', 'Density (persons / ha)', 'Character of ward'].map(h).concat([''], side[0])
    ];
    for (let i = 0; i < n; i++) {
      const w = wards[i] || {}, x = FIRST + i;
      const by = { f: `IF(I${x}="","",IF(I${x}>$M$5,"${LABEL.core}",IF(I${x}>$M$6,"${LABEL.high}",IF(I${x}>$M$7,"${LABEL.medium}","${LABEL.low}"))))`, s: 4 };
      rows.push([i + 1, y(wards.length || i ? (w.name ? list.name : '') : list.name), y(/^\d+$/.test(w.no) ? Number(w.no) : w.no), y(w.name), y(w.pop), y(w.households), y(w.areaHa), y(w.census),
        { f: `IFERROR(ROUND(E${x}/G${x},2),"")`, v: w.pop > 0 && w.areaHa > 0 ? Number((w.pop / w.areaHa).toFixed(2)) : undefined }, w.character ? y(LABEL[w.character]) : by, ''].concat(side[i + 1] || []));
    }
    return need('Xlsx', '../../io/xlsx_builder.js').buildWorkbook([{ name: 'Wards', colWidths: [6, 18, 10, 26, 14, 12, 12, 14, 12, 28, 3, 40, 24], rows }]);
  }

  // --- A list inside a project or the app's storage; anything may stand in a file from outside ---
  function clean(t) {
    if (!t || typeof t !== 'object' || !Array.isArray(t.rows)) return null;
    const n = (v) => (v !== null && v !== '' && typeof v !== 'object' && Number(v) >= 0 ? Number(v) : null);
    const rows = t.rows.filter((w) => w && typeof w === 'object').map((w) => ({
      no: text(w.no), name: text(w.name), pop: n(w.pop), households: n(w.households), areaHa: n(w.areaHa), census: n(w.census), character: KEYS.includes(w.character) ? w.character : ''
    }));
    return rows.length ? { name: text(t.name) || 'Town', year: n(t.year) || 0, rows, densities: Pop().densitiesOf(t.densities), census: Array.isArray(t.census) ? t.census.filter((c) => c && n(c.year) && n(c.pop)).map((c) => ({ year: n(c.year), pop: n(c.pop) })) : [] } : null;
  }

  // --- Kept by town, for every project there ---
  const KEY = 'wl3_city_wards_v1';
  const stored = () => { try { const v = JSON.parse(root.localStorage.getItem(KEY)); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch (_) { return {}; } };
  function keep(list) {
    const all = stored(), was = Object.keys(all).find((k) => k.toLowerCase() === list.name.toLowerCase());
    if (was) delete all[was];
    all[list.name] = { name: list.name, year: list.year, rows: list.rows, densities: list.densities, census: list.census };
    try { root.localStorage.setItem(KEY, JSON.stringify(all)); return true; } catch (_) { return false; }
  }
  const towns = () => Object.keys(stored()).sort((a, b) => a.localeCompare(b));
  const load = (name) => clean(stored()[name]);

  // --- The list and the wards of a project ---
  const keyOf = (s) => text(s).toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/g, '');
  const characterIn = (w, densities) => w.character || Pop().characterOf(w.pop, w.areaHa, densities);

  /** The whole town's people by character; unknown: wards with neither a character nor an area. */
  function peopleByCharacter(town, densities) {
    const people = { core: 0, high: 0, medium: 0, low: 0 }; let unknown = 0;
    ((town && town.rows) || []).forEach((w) => { const c = characterIn(w, densities); if (c) people[c] += w.pop || 0; else unknown++; });
    return { people, unknown };
  }

  /** The town's ward of a row: number and name, else a name standing once, else a number standing once. { ward, how } or null */
  function find(town, row) {
    const no = wardNo(row.no).toLowerCase(), name = keyOf(row.name), all = (town && town.rows) || [];
    const byNo = no ? all.filter((w) => wardNo(w.no).toLowerCase() === no) : [], byName = name ? all.filter((w) => keyOf(w.name) === name) : [];
    const both = byNo.find((w) => keyOf(w.name) === name);
    if (both) return { ward: both, how: 'both' };
    if (byName.length === 1) return { ward: byName[0], how: 'name' };
    return byNo.length === 1 ? { ward: byNo[0], how: 'no' } : null;
  }

  function fill(row, ward, densities) {
    row.no = ward.no || row.no; row.name = ward.name;
    ['pop', 'households', 'areaHa'].forEach((k) => { if (ward[k] !== null && ward[k] !== undefined) row[k] = ward[k]; });
    row.character = characterIn(ward, densities) || row.character || 'medium';
    if (!(row.pctCovered >= 0)) row.pctCovered = 100;
    return row;
  }

  /** Fill the project's wards from the list. Only number and name together, or the name, are sure; a number alone is told, not filled. */
  function fillAll(town, wards, densities) {
    const res = { filled: 0, changed: [], byNumber: [], missing: [] };
    wards.forEach((r) => {
      const f = find(town, r);
      if (!f) { res.missing.push(r.name); return; }
      if (f.how === 'no') { res.byNumber.push(`${r.name} → ${f.ward.name}`); return; }
      if (r.pop > 0 && f.ward.pop !== null && Math.abs(r.pop - f.ward.pop) > 0.01 * f.ward.pop) res.changed.push({ name: f.ward.name, from: r.pop, to: f.ward.pop });
      fill(r, f.ward, densities); res.filled++;
    });
    return res;
  }

  return { KEYS, LABEL, characterNamed, parseRows, readFile, buildXlsx, clean, keep, towns, load, characterIn, peopleByCharacter, find, fill, fillAll };
});
