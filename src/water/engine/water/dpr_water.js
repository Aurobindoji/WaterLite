/**
 * WaterLite v3.0 — Authentic UPJN / AMRUT 2.0 Live-Formula Water DPR Excel Generator (9 Linked Sheets)
 * Matches Official UPJN DPR Structure with 100% Live Excel Formulas (Zero Hardcoded Totals):
 *   1. Form_J_Salient      — Official UPJN Form-"J" (Comprehensive) with 4-Slab Centage, Funding Split (25/67/8%) & 5-Yr O&M
 *   2. Abstract_Summary    — Combined General Abstract of Cost (Part A Civil + Part B E&M + Part C Power Line)
 *   3. T1_Pop_Demand       — CPHEEO 6-Method Population Forecast & 3-Stage Water Demand (135 LPCD + 15% UFW)
 *   4. T2_Zones_OHT_CWR    — Zone-wise Operational Matrix (OZ/DMA, Pipe Length, OHT, CWR, Tubewells & Valves)
 *   5. D1_Pipe_BOQ         — Pipe Supply (HDPE PN-6 / DI K-7), Pipe Specials (5% HDPE / 10% DI) & Laying/Jointing/Testing
 *   6. D2_Valves_Road_FHTC — Trench Excavation, 5-Type Road Dismantling/Reinstatement, Valves/Chambers, Thrust Blocks & FHTC
 *   7. S1_Structures_EM    — OHTs (Per-Zone), CWRs, Tubewells, Site Development, E&M Works & Power Transmission Line
 *   8. OM_5Yr_Economics    — 5-Year Escalated O&M Schedule (5%/yr + 1% Cess + 18% GST) & Financial Viability Economics
 *   9. R_SOR_Rates         — Master Editable UPJN 2025-26 SOR Rate Sheet (Yellow-Highlighted Used Items, Referenced Live)
 */
(function (root, factory) {
  const Xlsx = (root.WL && root.WL.Xlsx) || (typeof require === 'function' ? require('../../io/xlsx_builder.js') : null);
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../../core/spatial.js') : null);
  const api = factory(Xlsx, Spatial);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.WaterDpr = api;
})(typeof self !== 'undefined' ? self : this, function (Xlsx, Spatial) {
  'use strict';

  const num = (v, f = 0) => (Number.isFinite(Number(v)) ? Number(v) : f);
  // As ROUND of Excel: halves away from zero, by the 15 digits it works with
  const roundX = (v, d = 0) => { const x = Number(v) || 0, by = 10 ** d; return Math.sign(x) * Math.round(Number((Math.abs(x) * by).toPrecision(15))) / by; };
  const r2 = (v) => roundX(v, 2);

  /**
   * The value written beside every formula of the sheets is the one Excel gets when it works the book out again.
   * Formulas: + - * /, SUM, ROUND, MIN, MAX, cells and ranges, also of other sheets.
   */
  function settleFormulas(sheets) {
    const cellsOf = (row) => (Array.isArray(row) ? row : (row && row.cells) || []), byName = new Map(sheets.map((s) => [s.name, s.rows])), busy = new Set(), done = new Set();
    const colOf = (letters) => letters.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    const valueAt = (sheet, col, row) => {
      const rows = byName.get(sheet); if (!rows) throw new Error(`no sheet ${sheet}`);
      const cell = cellsOf(rows[row - 1])[col];
      if (!cell || typeof cell !== 'object') return cell;
      const key = `${sheet}!${col}!${row}`;
      if (cell.f && !done.has(key)) {
        if (busy.has(key)) throw new Error(`${key} goes round in a circle`);
        busy.add(key); cell.v = work(cell.f, sheet); busy.delete(key); done.add(key);
      }
      return cell.v;
    };
    const work = (formula, sheet) => {
      const parts = formula.match(/'[^']+'!|\$?[A-Z]{1,2}\$?\d+|[A-Z]+(?=\()|\d+(?:\.\d+)?|[-+*/(),:]/g) || []; let i = 0;
      if (parts.join('').replace(/\s+/g, '') !== formula.replace(/\s+/g, '')) throw new Error(`cannot work out ${formula}`);
      const flat = (list) => list.flat().filter((v) => typeof v === 'number');
      const call = { SUM: (a) => flat(a).reduce((s, v) => s + v, 0), ROUND: ([v, d]) => roundX(v, d), MIN: (a) => Math.min(...flat(a)), MAX: (a) => Math.max(...flat(a)) };
      const ref = (t) => { const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(t); return [colOf(m[1]), Number(m[2])]; };
      const single = () => {
        const t = parts[i++];
        if (t === '-') return -single();
        if (t === '(') { const v = sum(); i++; return v; }
        if (call[t]) { const a = []; i++; while (parts[i - 1] !== ')') { a.push(sum()); i++; } return call[t](a); }
        if (/^\d/.test(t)) return Number(t);
        const of = t[0] === "'" ? t.slice(1, -2) : sheet, [c, r] = ref(t[0] === "'" ? parts[i++] : t);
        if (parts[i] !== ':') { const v = valueAt(of, c, r); return v === '' || v == null ? 0 : v; }
        const [c2, r2_] = ref(parts[i + 1]), out = []; i += 2;
        for (let y = r; y <= r2_; y++) for (let x = c; x <= c2; x++) out.push(valueAt(of, x, y));
        return out;
      };
      const product = () => { let v = single(); while (parts[i] === '*' || parts[i] === '/') v = parts[i++] === '*' ? v * single() : v / single(); return v; };
      const sum = () => { let v = product(); while (parts[i] === '+' || parts[i] === '-') v = parts[i++] === '+' ? v + product() : v - product(); return v; };
      return sum();
    };
    sheets.forEach((s) => s.rows.forEach((row, y) => cellsOf(row).forEach((c, x) => { if (c && c.f) valueAt(s.name, x, y + 1); })));
    return sheets;
  }
  const r1 = (v) => Number(Number(v || 0).toFixed(1));

  // The app's only list of water pipe rates (INR per metre): HDPE up to 160 mm, DI above. Supply + laying of 110 mm = 375,
  // confirmed by the user against the sanctioned rate (December 2026).
  const DEFAULT_SUPPLY_RATES = {
    90: 195, 110: 282, 140: 451, 160: 587,
    200: 2127, 250: 2795, 300: 3589, 350: 4417, 400: 5372, 450: 6337, 500: 7557, 600: 9891
  };
  const DEFAULT_LAYING_RATES = {
    90: 80, 110: 93, 140: 133, 160: 171,
    200: 290, 250: 365, 300: 455, 350: 560, 400: 685, 450: 820, 500: 980, 600: 1290
  };
  const DEFAULT_SV_RATES = {
    100: 26500, 150: 40200, 200: 68500, 250: 96500, 300: 127000,
    350: 345000, 400: 440000, 450: 550000, 500: 630000, 600: 895000
  };
  const ROAD_SPLITS = [
    { code: 'BOE', label: 'B.O.E. Surface (Brick-on-Edge)', share: 0.15, dismRate: 95,  reinsRate: 420 },
    { code: 'BT',  label: 'Bituminous / WBM Road',          share: 0.25, dismRate: 145, reinsRate: 980 },
    { code: 'CC',  label: 'Cement Concrete (C.C.) Road',    share: 0.30, dismRate: 210, reinsRate: 1350 },
    { code: 'IL',  label: 'Interlocking Paver Road',        share: 0.20, dismRate: 85,  reinsRate: 540 },
    { code: 'KCH', label: 'Kaccha / Earthen Berm (No Reins.)', share: 0.10, dismRate: 0, reinsRate: 0 }
  ];

  const BASE_DIAS = [90, 110, 140, 160, 200, 250, 300, 350, 400, 450, 500, 600];
  const BIG_DIAS = [700, 750, 800, 900, 1000, 1100, 1200];
  function snapDia(d) {
    const hit = BASE_DIAS.concat(BIG_DIAS).find((x) => d <= x);
    return hit || Math.ceil(d / 100) * 100;
  }
  // Sizes above the 600 mm schedule: extend the 500 -> 600 mm trend (always flagged as an estimate)
  function extendRate(d, r500, r600) {
    const k = r500 > 0 && r600 > r500 ? Math.log(r600 / r500) / Math.log(600 / 500) : 1.5;
    return Math.round(r600 * Math.pow(d / 600, k));
  }

  // UPJN 4-Slab Centage calculation (input & output in ₹ Lakhs)
  function calcUpjnCentageLakhs(netLakhs) {
    const s1 = r2(Math.min(netLakhs, 2500) * 0.10);
    const s2 = r2(Math.max(0, Math.min(netLakhs - 2500, 2500)) * 0.08);
    const s3 = r2(Math.max(0, Math.min(netLakhs - 5000, 5000)) * 0.07);
    const s4 = r2(Math.max(0, netLakhs - 10000) * 0.05);
    return { s1, s2, s3, s4, total: r2(s1 + s2 + s3 + s4) };
  }

  // Electricity of the new tube wells and CWR pumps, counted as in the full DPR (rules/dpr_water.json, em.om): motors of the next
  // 5 HP above the power with the margin of the manual, 16 hours a day for the wells that the water of 15 years needs, fixed
  // charges for the whole connected load.
  const POWER = { perKwh: 8.6, perKvaMonth: 375, dutyPct: 7.5, powerFactor: 0.8, hours: 16, wellAuxKw: 2, cwrAuxKw: 5 };
  const motorKw = (kw) => Math.ceil((kw * (1 + (kw <= 1.5 ? 0.5 : kw <= 3.7 ? 0.4 : kw <= 7.5 ? 0.3 : kw <= 15 ? 0.2 : kw <= 75 ? 0.15 : 0.1))) / 0.746 / 5 - 1e-9) * 5 * 0.746;
  function pumpPower(network, zones, townMld, totalTw, lossPct) {
    const Z = (typeof self !== 'undefined' && self.WL && self.WL.WaterZoning) || (typeof require === 'function' ? require('./zoning.js') : null);
    const mains = Z.currentRisingMains(network), all = zones.reduce((s, z) => s + num(z.demandMld), 0);
    let kwh = 0, kw = 0;
    (all > 0 ? zones : [{ demandMld: 1, totalTw }]).forEach((z) => {
      const own = mains.filter((m) => !z.zoneId || m.zoneId === z.zoneId), mean = (k) => own.reduce((s, m) => s + num(m[k]), 0) / own.length;
      const tank = { groundGl: 0, stagingM: num(z.stagingM, 18), ohtCapKl: num(z.ohtKl), cwrKl: num(z.cwrKl) };
      const lps = own.length ? mean('qLps') : 25; // 1500 LPM
      const well = motorKw(own.length ? mean('pumpKw') : 9.81 * lps * (Z.wellStaticHead({}, tank) + 2) / 720) + POWER.wellAuxKw; // with 2 m of friction
      const kld = num(z.pumpMld15, townMld * num(z.demandMld) / (all || 1) * (101 + lossPct) / (100 + lossPct)) * 1000; // with the losses
      kwh += num(z.wells15, Math.max(0, Math.ceil((kld - num(z.existingTw) * 1152) / (lps * 3.6 * POWER.hours) - 1e-9))) * well * POWER.hours * 365;
      kw += num(z.totalTw) * well;
      if (tank.cwrKl > 0) { // two pumps lift the water of the CWR, 7 m deep, to the tank; 1 m at the outlet, 0.5 m of friction
        const head = tank.stagingM + Z.tankLevels(tank.ohtCapKl).full + 8.5;
        const lift = 2 * motorKw(9.81 * kld / (POWER.hours * 3.6) / 2 * head / 720) + POWER.cwrAuxKw;
        kwh += lift * POWER.hours * 365;
        kw += lift;
      }
    });
    const energyL = r2(Math.round(kwh) * POWER.perKwh / 1e5), fixedL = r2(Math.round(kw / POWER.powerFactor) * POWER.perKvaMonth * 12 / 1e5);
    const dutyL = r2((energyL + fixedL) * POWER.dutyPct / 100);
    return { kwh: Math.round(kwh), kva: Math.round(kw / POWER.powerFactor), energyL, fixedL, dutyL, yearL: r2(energyL + fixedL + dutyL) };
  }

  function computeWaterDpr(network, popForecast, zoning, sorInput, projName, designState = 'current') {
    const sor = sorInput || {};
    const customCombined = sor.pipeRates || null;
    const bigUsed = new Set();
    ((network && network.links) || []).forEach((l) => {
      if (l.type === 'pipe') { const d = snapDia(Math.round(num(l.diameter, 110))); if (d > 600) bigUsed.add(d); }
    });
    ((network && network.risingMains) || []).forEach((rm) => { const d = snapDia(Math.round(num(rm.diameterMm, 200))); if (d > 600) bigUsed.add(d); });
    const allDias = BASE_DIAS.concat(Array.from(bigUsed).sort((a, b) => a - b));
    const estimatedDias = [];

    // Supply and laying from the schedule; a combined rate of the user's own (sor.pipeRates) is split in the same proportion
    const supplyRates = {};
    const layingRates = {};
    allDias.forEach((d) => {
      const defSup = d > 600 ? extendRate(d, supplyRates[500], supplyRates[600]) : (DEFAULT_SUPPLY_RATES[d] || 587);
      const defLay = d > 600 ? extendRate(d, layingRates[500], layingRates[600]) : (DEFAULT_LAYING_RATES[d] || 171);
      if (sor.pipeSupplyRates && sor.pipeSupplyRates[d] != null) {
        supplyRates[d] = num(sor.pipeSupplyRates[d], defSup);
        layingRates[d] = num((sor.pipeLayingRates && sor.pipeLayingRates[d]) || defLay, defLay);
      } else if (customCombined && customCombined[d] != null) {
        const comb = num(customCombined[d], defSup + defLay);
        const layShare = defLay / (defSup + defLay);
        layingRates[d] = Math.round(comb * layShare);
        supplyRates[d] = Math.max(1, Math.round(comb - layingRates[d]));
      } else {
        supplyRates[d] = defSup;
        layingRates[d] = defLay;
        if (d > 600) estimatedDias.push(d);
      }
    });

    // Group pipes by standard UPJN dia + material + zone
    const pipeMap = new Map();
    const zonePipeLen = new Map();
    let totalPipeM = 0;
    let excavM3Exact = 0;
    let roadAreaTotalSqm = 0;
    let diPipeLenM = 0;
    const usedDias = new Set();
    const otherMaterials = new Map(); // material -> pipe count priced at the HDPE / DI rate of its size

    // The zone of a pipe: the plan knows best; else what zoning wrote on the network
    const planZone = (zoning && zoning.nodeZone) || {};
    const nodeZoneMap = new Map();
    ((network && network.nodes) || []).forEach((n) => {
      const z = planZone[n.id] || n.zone || n.zoneId;
      if (z) nodeZoneMap.set(n.id, z);
    });
    const addToZone = (zId, len) => zonePipeLen.set(zId, (zonePipeLen.get(zId) || 0) + len);

    ((network && network.links) || []).filter((l) => l.type === 'pipe').forEach((l) => {
      const d = snapDia(Math.round(num(l.diameter, 110)));
      const isHdpe = d <= 160;
      const mat = isHdpe ? 'HDPE PN-6 PE-100' : (/K-?\s*9/i.test(String(l.material || '')) ? 'DI K-9' : 'DI K-7');
      const k = `${d}|${mat}`;
      const given = String(l.material || '').trim();
      if (given && !(isHdpe ? /HDPE|MDPE|\bPE\b/i : /\bDI\b|DUCTILE/i).test(given)) otherMaterials.set(given, (otherMaterials.get(given) || 0) + 1);
      const len = Math.max(1, num(l.length, 50));
      totalPipeM += len;
      if (!isHdpe) diPipeLenM += len;
      usedDias.add(d);

      // UPJN standard trench geometry: Width = OD + 0.40 m (min 0.60 m), Depth = 1.00 m cover + OD
      const odM = d / 1000;
      const trW = Math.max(0.60, odM + 0.40);
      const trD = 1.00 + odM;
      excavM3Exact += len * trW * trD;
      roadAreaTotalSqm += len * trW;

      addToZone(nodeZoneMap.get(l.from) || nodeZoneMap.get(l.to) || l.zone || l.zoneId || '', len);

      if (!pipeMap.has(k)) {
        pipeMap.set(k, {
          dia: d,
          mat,
          shortMat: isHdpe ? 'HDPE' : 'DI',
          isHdpe,
          count: 0,
          lengthM: 0,
          supplyRate: supplyRates[d],
          layingRate: layingRates[d],
          rate: supplyRates[d] + layingRates[d]
        });
      }
      const rec = pipeMap.get(k);
      rec.count++;
      rec.lengthM += len;
    });

    // Include actual placed Tubewell Rising Mains (DI) in Pipe BOQ when present on map!
    ((network && network.risingMains) || []).forEach((rm) => {
      const d = snapDia(Math.max(150, Math.round(num(rm.diameterMm, 200))));
      const len = Math.max(1, num(rm.lengthM, 0));
      if (len <= 0) return;
      const mat = rm.material && /K-?9/i.test(rm.material) ? 'DI K-9' : 'DI K-7';
      const k = `${d}|${mat}`;
      totalPipeM += len;
      diPipeLenM += len;
      addToZone(rm.zoneId || '', len);
      usedDias.add(d);
      const odM = d / 1000;
      const trW = Math.max(0.60, odM + 0.40);
      const trD = 1.00 + odM;
      excavM3Exact += len * trW * trD;
      roadAreaTotalSqm += len * trW;
      if (!pipeMap.has(k)) {
        pipeMap.set(k, {
          dia: d, mat, shortMat: 'DI', isHdpe: false, count: 0, lengthM: 0,
          supplyRate: supplyRates[d], layingRate: layingRates[d], rate: supplyRates[d] + layingRates[d]
        });
      }
      const rec = pipeMap.get(k);
      rec.count++;
      rec.lengthM += len;
    });

    const pipeRows = Array.from(pipeMap.values()).sort((a, b) => a.dia - b.dia || a.mat.localeCompare(b.mat)).map((r) => {
      const len = r1(r.lengthM);
      const supplyAmt = Math.round(len * r.supplyRate);
      const layingAmt = Math.round(len * r.layingRate);
      return { ...r, lengthM: len, supplyAmt, layingAmt, amount: supplyAmt + layingAmt };
    });

    const hdpeSupplyCost = pipeRows.filter((r) => r.isHdpe).reduce((s, r) => s + r.supplyAmt, 0);
    const diSupplyCost = pipeRows.filter((r) => !r.isHdpe).reduce((s, r) => s + r.supplyAmt, 0);
    const hdpeSpecialsCost = Math.round(hdpeSupplyCost * 0.05); // UPJN 5% HDPE Specials
    const diSpecialsCost = Math.round(diSupplyCost * 0.10);     // UPJN 10% DI Specials
    const pipeSupplyTotal = hdpeSupplyCost + diSupplyCost;
    const pipeSpecialsTotal = hdpeSpecialsCost + diSpecialsCost;
    const pipeLayingTotal = pipeRows.reduce((s, r) => s + r.layingAmt, 0);
    const pipeCost = pipeSupplyTotal + pipeSpecialsTotal + pipeLayingTotal;

    const designPop = popForecast ? popForecast.designPopUlt : 75000;
    const designPopBase = popForecast ? (popForecast.designPopBase || Math.round(designPop * 0.62)) : Math.round(designPop * 0.62);
    const designPopInter = popForecast ? (popForecast.designPopInter || Math.round(designPop * 0.80)) : Math.round(designPop * 0.80);
    const designMld = popForecast ? popForecast.ultMld : r2((designPop * 135 * 1.1) / 1e6);
    // Same demand basis as the ultimate stage: take every stage from the forecast when there is one
    const stageMld = (key, pop) => r2(popForecast && Number.isFinite(popForecast[key]) ? popForecast[key] : (pop * 135 * 1.1) / 1e6);
    const baseMld = stageMld('baseMld', designPopBase);
    const interMld = stageMld('interMld', designPopInter);
    const carried = (popForecast && popForecast.networkMld) || { inter: interMld, ult: designMld }; // what the wells give: without the fire water
    const demandBasis = {
      lpcd: num(popForecast && popForecast.lpcd, 135),
      lossPct: num(popForecast && popForecast.lossPct, 10),
      floatingPct: num(popForecast && popForecast.floatingPct, 0)
    };
    const hscCount = Math.max(50, Math.round(designPop / 6));

    const planZones = (zoning && zoning.zones) || [];
    // No pipe knows its zone (a plan without its junctions): only then is the length shared out equally
    const zonesKnown = planZones.some((z) => zonePipeLen.has(z.zoneId));
    const zones = planZones.map((z) => ({
      ...z,
      stagingM: Spatial.zoneStaging(network, z),
      pipeLenM: Math.round(zonesKnown ? (zonePipeLen.get(z.zoneId) || 0) : totalPipeM / planZones.length)
    }));
    const unzonedPipeM = zonesKnown ? Math.max(0, Math.round(totalPipeM - zones.reduce((s, z) => s + (zonePipeLen.get(z.zoneId) || 0), 0))) : 0;
    const nZones = Math.max(1, zones.length);
    // Tanks that already stand are used, not built again: they count in the capacity, never in the cost
    const builtKl = ((network && network.nodes) || []).reduce((s, n) => s + (n.isExisting === true && n.type !== 'junction' ? Math.max(0, num(n.ohtCapKl)) : 0), 0);
    const neededKl = Math.ceil((designMld * 330) / 25) * 25;
    const existingOhtKl = zones.length ? zones.reduce((s, z) => s + (z.isExistingEsr ? num(z.ohtKl) : 0), 0) : builtKl;
    const placedKl = ((network && network.nodes) || []).reduce((s, n) => s + (n.isExisting === false && n.type !== 'junction' ? Math.max(0, num(n.ohtCapKl)) : 0), 0);
    // A new tank entered larger than its zone asks for is paid for as entered; one with a locked capacity always is, also a smaller one
    const all = (network && network.nodes) || [], anyLocked = Spatial.lockedKlOf(all) !== null;
    const placedIn = (z) => all.reduce((s, n) => s + (n.isExisting === false && n.type !== 'junction' && (n.zone === z.zoneId || zones.length === 1) ? Math.max(0, num(n.ohtCapKl)) : 0), 0);
    zones.forEach((z) => { z.newKl = Spatial.lockedZoneKl(network, z) ?? Math.max(placedIn(z), z.isExistingEsr ? num(z.extraOhtKl) : num(z.ohtKl)); });
    const newOhtKl = zones.length
      ? Math.max(anyLocked ? 0 : placedKl, zones.reduce((s, z) => s + z.newKl, 0))
      : Spatial.lockedKlOf(all) ?? Math.max(placedKl, neededKl - builtKl, 0);
    const totalOhtKl = existingOhtKl + newOhtKl;
    const totalCwrKl = zones.length ? zones.reduce((s, z) => s + z.cwrKl, 0) : 0;
    const totalTw = zones.length ? zones.reduce((s, z) => s + z.totalTw, 0) : Math.max(2, Math.ceil(carried.ult / 1.44) + 1);

    // 5-Type Road Dismantling & Reinstatement (scaled if user overrides roadRestorePerM in Tab 8)
    const roadScale = num(sor.roadRestorePerM, 640) / 640;
    const roadRows = ROAD_SPLITS.map((rd) => {
      const areaSqm = Math.round(roadAreaTotalSqm * rd.share);
      const dismRate = Math.round(rd.dismRate * roadScale);
      const reinsRate = Math.round(rd.reinsRate * roadScale);
      const dismAmt = Math.round(areaSqm * dismRate);
      const reinsAmt = Math.round(areaSqm * reinsRate);
      return { ...rd, areaSqm, dismRate, reinsRate, dismAmt, reinsAmt };
    });
    const roadDismCost = roadRows.reduce((s, r) => s + r.dismAmt, 0);
    const roadReinsCost = roadRows.reduce((s, r) => s + r.reinsAmt, 0);
    const roadCost = roadDismCost + roadReinsCost;

    // Excavation
    const excavM3 = Math.round(excavM3Exact || (totalPipeM * 0.75 * 1.15));
    const excavRateM3 = num(sor.excavRateM3, 285);
    const excavCost = Math.round(excavM3 * excavRateM3);

    // Sluice Valves (dia-wise per UPJN standard density: ~1 SV per 350m HDPE / 400m DI, min 1 per used dia) + Scour, Air, Fire Hydrants
    const svRows = [];
    const svMap = new Map();
    const lenByDia = new Map(); // K-7 and K-9 of one diameter share their valves
    pipeRows.forEach((r) => lenByDia.set(r.dia, (lenByDia.get(r.dia) || 0) + r.lengthM));
    lenByDia.forEach((len, dia) => {
      const svDia = dia <= 110 ? 100 : dia <= 160 ? 150 : dia;
      const qty = Math.max(1, Math.round(len / (dia <= 160 ? 450 : 350)));
      svMap.set(svDia, (svMap.get(svDia) || 0) + qty);
    });
    if (!svMap.size) svMap.set(100, 2);
    let svSmallCount = 0, svLargeCount = 0;
    Array.from(svMap.entries()).sort((a, b) => a[0] - b[0]).forEach(([dia, qty]) => {
      const rate = DEFAULT_SV_RATES[dia] || (dia > 600 ? extendRate(dia, DEFAULT_SV_RATES[500], DEFAULT_SV_RATES[600]) : 40200);
      if (dia <= 150) svSmallCount += qty; else svLargeCount += qty;
      svRows.push({ dia, qty, rate, amount: Math.round(qty * rate) });
    });
    const fhQty = Math.max(nZones, Math.round(totalPipeM / 2000));
    const scourQty = Math.max(nZones, Math.round(totalPipeM / 1800));
    const airQty = Math.max(nZones * 2, Math.round(totalPipeM / 1000));
    const fhRate = 35000, scourRate = 21500, airRate = 14800;
    const svMasonryChRate = 38500, svSurfaceBoxRate = 11500, fhChRate = 18500, avChRate = 12800;

    const valveSupplyCost = svRows.reduce((s, r) => s + r.amount, 0) + fhQty * fhRate + scourQty * scourRate + airQty * airRate;
    const chamberCost = svLargeCount * svMasonryChRate + svSmallCount * svSurfaceBoxRate + fhQty * fhChRate + airQty * avChRate + scourQty * svSurfaceBoxRate;

    // RCC Thrust Blocks for DI pipes (>= 200mm): 1 block per 200 m (avg 0.45 m³ M25 + 42 kg Fe500D steel)
    const tbCount = diPipeLenM > 0 ? Math.max(1, Math.ceil(diPipeLenM / 200)) : 0;
    const tbConcM3 = r1(tbCount * 0.45);
    const tbSteelKg = Math.round(tbCount * 42);
    const tbConcRate = 7850, tbSteelRate = 78;
    const thrustBlockCost = Math.round(tbConcM3 * tbConcRate) + Math.round(tbSteelKg * tbSteelRate);

    const valvesAndAppurtCost = valveSupplyCost + chamberCost + thrustBlockCost;

    // House Service Connections (FHTC)
    const hscUnitRate = num(sor.hscUnitRate, 4800);
    const hscCost = Math.round(hscCount * hscUnitRate);

    // Structures & Site Development (Civil)
    const ohtRatePerKl = num(sor.ohtRatePerKl, 24500);
    const cwrRatePerKl = num(sor.cwrRatePerKl, 16800);
    const twUnitRate = num(sor.twUnitRate, 2850000);
    const ohtCost = Math.round(newOhtKl * ohtRatePerKl);
    const cwrCost = Math.round(totalCwrKl * cwrRatePerKl);
    const twCost = Math.round(totalTw * twUnitRate);
    const siteDevCost = Math.round((ohtCost + cwrCost) * 0.05); // Boundary wall, gate, internal road, campus recharge

    const civilWorksInr = pipeCost + excavCost + roadCost + valvesAndAppurtCost + hscCost + ohtCost + cwrCost + twCost + siteDevCost;

    // E&M Works (UPJN Part B: Pumping Plant, Substation/Automation/SCADA, 3-Month Trial Run)
    const emPumpCost = Math.round((ohtCost + cwrCost + twCost) * 0.08);
    const emSubstationScadaCost = Math.round((ohtCost + cwrCost + twCost) * 0.05);
    const emTrialRunCost = Math.round((ohtCost + cwrCost + twCost) * 0.015);
    const emCost = emPumpCost + emSubstationScadaCost + emTrialRunCost;

    // Dedicated Power Transmission Line (UPJN Form-J Row 13 — outside Centage)
    const powerLineCost = Math.round(totalTw * 350000);

    // Form-J Comprehensive Financial Computation (in ₹ Lakhs, matching official UPJN Form-J!)
    // The sum of its five parts, each rounded, as the abstract adds them
    const civilLakhs = r2([pipeCost, excavCost + roadCost, valvesAndAppurtCost, hscCost, ohtCost + cwrCost + twCost + siteDevCost].reduce((s, v) => s + r2(v / 1e5), 0));
    const emLakhs = r2(emCost / 1e5);
    const subTotalWorkLakhs = r2(civilLakhs + emLakhs);
    const contingencyPct = num(sor.contingencyPct, 2); // UPJN Form-J standard 2%
    const efficiencyPct = num(sor.efficiencyPct, 5);   // AMRUT 2.0 Form-J 5% efficiency deduction
    const labourCessPct = num(sor.labourCessPct, 1);   // 1% Building & Construction Labour Cess
    const gstPct = num(sor.gstPct, 18);                // 18% GST

    const contLakhs = r2(subTotalWorkLakhs * (contingencyPct / 100));
    const afterContLakhs = r2(subTotalWorkLakhs + contLakhs);
    const effDeductLakhs = r2(afterContLakhs * (efficiencyPct / 100));
    const netWorkLakhs = r2(afterContLakhs - effDeductLakhs);
    const labourCessLakhs = r2(netWorkLakhs * (labourCessPct / 100));
    const gstLakhs = r2(netWorkLakhs * (gstPct / 100));
    const centage = calcUpjnCentageLakhs(netWorkLakhs);
    const statutoryTotalLakhs = r2(labourCessLakhs + gstLakhs + centage.total);
    const projectCapExclPowerLakhs = r2(netWorkLakhs + statutoryTotalLakhs);
    const powerLineLakhs = r2(powerLineCost / 1e5);
    const totalCapitalLakhs = r2(projectCapExclPowerLakhs + powerLineLakhs);

    // 5-Year Comprehensive O&M Cost (Civil Repair 0.5% + E&M Repair 2% + Staff + Chlorination, 5%/yr escalation + 1% Cess + 18% GST)
    const yr1CivilRepL = r2(civilLakhs * 0.005);
    const yr1EmRepL = r2(emLakhs * 0.02);
    const yr1StaffL = r2((nZones * 2 * 16500 * 12) / 1e5);
    const yr1ChemL = r2((baseMld * 365.25 * 0.5 * 55) / (0.12 * 1e5)); // 0.5 mg/L chlorine @ 12% hypo
    const yr1BaseOmL = r2(yr1CivilRepL + yr1EmRepL + yr1StaffL + yr1ChemL);
    const omYears = [];
    let cur = yr1BaseOmL;
    for (let y = 1; y <= 5; y++) {
      omYears.push({ year: y, amountLakhs: cur });
      cur = r2(cur * 1.05);
    }
    const om5YrSubLakhs = r2(omYears.reduce((s, y) => s + y.amountLakhs, 0));
    const om5YrCessLakhs = r2(om5YrSubLakhs * 0.01);
    const om5YrGstLakhs = r2(om5YrSubLakhs * (gstPct / 100));
    const power = pumpPower(network, zones, carried.inter, totalTw, demandBasis.lossPct);
    const om5YrPowerLakhs = r2(power.yearL * 5); // one tariff through the five years; no GST on electricity
    const om5YrTotalLakhs = r2(om5YrSubLakhs + om5YrCessLakhs + om5YrGstLakhs + om5YrPowerLakhs);

    const grandTotalLakhs = r2(totalCapitalLakhs + om5YrTotalLakhs);
    const grandTotalInr = Math.round(grandTotalLakhs * 1e5);

    const subTotal = civilWorksInr + emCost;

    const notes = [], scaleUnknown = Boolean(network && network.settings && network.settings.scaleUnknown);
    if (scaleUnknown) notes.push({
      en: 'NOT A FINAL COST: the drawing had no scale and none was given, so pipe lengths, pressures and costs are not true. Set the scale in Tab 2 first.',
      hi: 'यह अंतिम लागत नहीं है: नक्शे में स्केल नहीं था और दिया भी नहीं गया, इसलिए पाइप की लंबाई, दबाव और लागत सही नहीं हैं। पहले Tab ② में स्केल दें।'
    });
    if (designState === 'missing') notes.push({
      en: 'NOT A FINAL COST: the water design has not been run, so pipe sizes and pressures are not checked. Run the design first.',
      hi: 'यह अंतिम लागत नहीं है: पानी का डिज़ाइन नहीं चला है, इसलिए पाइप के व्यास और दबाव जाँचे हुए नहीं हैं। पहले Tab ⑤ में डिज़ाइन चलाएँ।'
    });
    else if (designState === 'outdated') notes.push({
      en: 'NOT A FINAL COST: the network or a limit was changed after the design. Run the water design again.',
      hi: 'यह अंतिम लागत नहीं है: डिज़ाइन के बाद नेटवर्क या कोई सीमा बदली है। डिज़ाइन दोबारा चलाएँ।'
    });
    const notFinal = notes.length;
    const estimateNote = (en, hi, ds) => {
      if (ds.length) notes.push({
        en: `${en} rate for Ø${ds.join(', ')} mm is an ESTIMATE extended from the 500-600 mm trend — replace it with the sanctioned SOR rate.`,
        hi: `Ø${ds.join(', ')} mm ${hi} की दर अनुमानित है (500–600 mm के रुझान से) — इसकी जगह स्वीकृत SOR दर डालें।`
      });
    };
    if (existingOhtKl > 0) {
      notes.push({
        en: `Existing tanks (${existingOhtKl} KL) are kept in use and are not in the cost; only ${newOhtKl} KL of new tanks is priced.`,
        hi: `मौजूदा टंकियाँ (${existingOhtKl} KL) काम में ली गई हैं, उनकी लागत नहीं जोड़ी गई; दर सिर्फ़ ${newOhtKl} KL नई टंकी पर लगी है।`
      });
    }
    const pumpsIn = ((network && network.links) || []).filter((l) => l.type === 'pump' && l.status !== 'closed');
    if (pumpsIn.length) notes.push({
      en: `${pumpsIn.length} pump(s) in the network (${pumpsIn.slice(0, 5).map((l) => l.label || l.id).join(', ')}) are NOT in this cost: add the pump sets with a standby, panel, drive and room at the sanctioned rates.`,
      hi: `नेटवर्क के ${pumpsIn.length} पंप (${pumpsIn.slice(0, 5).map((l) => l.label || l.id).join(', ')}) इस लागत में नहीं हैं: स्टैंडबाय समेत पंप सेट, पैनल, ड्राइव और कमरा स्वीकृत दरों पर जोड़ें।`
    });
    if (unzonedPipeM > 0) {
      notes.push({
        en: `${unzonedPipeM} m of pipe lies in no zone: it is in the cost, but not in the zone table (sheet T2).`,
        hi: `${unzonedPipeM} m पाइप किसी ज़ोन में नहीं है: लागत में जुड़ी है, पर ज़ोन की तालिका (शीट T2) में नहीं।`
      });
    }
    estimateNote('Pipe', 'पाइप', estimatedDias);
    estimateNote('Sluice valve', 'स्लूस वाल्व', svRows.map((r) => r.dia).filter((d) => d > 600));
    if (pipeRows.some((r) => r.mat === 'DI K-9')) {
      notes.push({
        en: 'DI K-9 is priced at the per-diameter DI rate (the schedule has no separate K-9 rate) — K-9 costs more; enter its SOR rate.',
        hi: 'DI K-9 पर भी उसी व्यास की DI दर लगी है (दर-सूची में K-9 की अलग दर नहीं है) — K-9 महँगा होता है, इसकी SOR दर डालें।'
      });
    }
    if (otherMaterials.size) {
      const ms = Array.from(otherMaterials, ([m, c]) => `${m} × ${c}`).join(', ');
      notes.push({
        en: `Priced at the HDPE (up to 160 mm) / DI (above) rate of their size: ${ms} pipe(s).`,
        hi: `इन पाइपों पर उनके व्यास की HDPE (160 mm तक) / DI (उससे बड़े) दर लगी है: ${ms}।`
      });
    }
    const gstInr = Math.round(gstLakhs * 1e5);
    const contInr = Math.round(contLakhs * 1e5);

    return {
      notes, notFinal, designState, scaleUnknown, demandBasis,
      projectName: projName || (network && network.name) || 'Municipal Water Supply DPR',
      designPop, designPopBase, designPopInter,
      designMld: r2(designMld), baseMld, interMld,
      hscCount,
      totalPipeKm: r2(totalPipeM / 1000),
      totalPipeM: Math.round(totalPipeM),
      diPipeLenM: Math.round(diPipeLenM),
      totalOhtKl, existingOhtKl, newOhtKl, unzonedPipeM, totalCwrKl, totalTw, excavM3,
      usedDias: Array.from(usedDias),
      pipeRows,
      roadRows,
      svRows,
      appurtenances: {
        svSmallCount, svLargeCount, fhQty, scourQty, airQty,
        fhRate, scourRate, airRate,
        svMasonryChRate, svSurfaceBoxRate, fhChRate, avChRate,
        tbCount, tbConcM3, tbSteelKg, tbConcRate, tbSteelRate
      },
      zones,
      popForecast,
      om: {
        yr1CivilRepL, yr1EmRepL, yr1StaffL, yr1ChemL, yr1BaseOmL,
        omYears, om5YrSubLakhs, om5YrCessLakhs, om5YrGstLakhs, power, om5YrPowerLakhs, om5YrTotalLakhs
      },
      formJ: {
        civilLakhs, emLakhs, subTotalWorkLakhs,
        contingencyPct, contLakhs, afterContLakhs,
        efficiencyPct, effDeductLakhs, netWorkLakhs,
        labourCessPct, labourCessLakhs, gstPct, gstLakhs,
        centage, statutoryTotalLakhs, projectCapExclPowerLakhs,
        powerLineLakhs, totalCapitalLakhs, om5YrTotalLakhs, grandTotalLakhs,
        fundingSplit: { centralPct: 25, statePct: 67, ulbPct: 8 }
      },
      sor: {
        ohtRatePerKl, cwrRatePerKl, twUnitRate, excavRateM3,
        roadRestorePerM: num(sor.roadRestorePerM, 640),
        hscUnitRate, gstPct, contingencyPct, efficiencyPct, labourCessPct,
        pipeRates: allDias.reduce((acc, d) => { acc[d] = supplyRates[d] + layingRates[d]; return acc; }, {}),
        supplyRates, layingRates
      },
      costs: {
        pipeSupplyTotal, pipeSpecialsTotal, pipeLayingTotal, pipeCost,
        hdpeSupplyCost, diSupplyCost, hdpeSpecialsCost, diSpecialsCost,
        excavCost, roadDismCost, roadReinsCost, roadCost,
        valveSupplyCost, chamberCost, thrustBlockCost, valvesAndAppurtCost,
        hscCost, ohtCost, cwrCost, twCost, siteDevCost,
        civilWorksInr, emPumpCost, emSubstationScadaCost, emTrialRunCost, emCost,
        powerLineCost, subTotal, gstInr, contInr,
        capitalCrores: r2(totalCapitalLakhs / 100),
        om5YrCrores: r2(om5YrTotalLakhs / 100),
        grandTotalInr,
        grandTotalLakhs,
        grandTotalCrores: r2(grandTotalLakhs / 100),
        perCapitaInr: Math.round((totalCapitalLakhs * 1e5) / Math.max(1, designPop))
      }
    };
  }

  function buildWaterDprXlsx(dpr) {
    if (!dpr || !Xlsx) return new Uint8Array();
    const s = dpr.sor, c = dpr.costs, fj = dpr.formJ, ap = dpr.appurtenances, om = dpr.om;

    // =========================================================================
    // SHEET 9: R_SOR_Rates (Master Editable UPJN 2025-26 SOR — Referenced Live!)
    // =========================================================================
    const sorRows = [
      { style: 1, cells: ['UPJN / AMRUT 2.0 MASTER SCHEDULE OF RATES (Editable — Yellow = Used in Project)'] },
      { style: 2, cells: ['SOR Code', 'Item Description', 'Unit', 'Rate (INR)', 'Used?'] }
    ];
    const sorRowOf = {};
    const addSor = (code, desc, unit, rate, used = true) => {
      sorRows.push({ style: used ? 4 : 0, cells: [code, desc, unit, rate, used ? 'YES' : 'NO'] });
      sorRowOf[code] = sorRows.length; // 1-based Excel row!
    };

    // Core Works & Statutory %
    addSor('SOR-OHT',  'RCC Intze Overhead Tank (OHT) Construction',         'KL',  s.ohtRatePerKl, true);
    addSor('SOR-CWR',  'RCC Clear Water Reservoir (CWR / Sump)',             'KL',  s.cwrRatePerKl, dpr.totalCwrKl > 0);
    addSor('SOR-TW',   'Tubewell Boring, Development & Pump House',          'No.', s.twUnitRate,   true);
    addSor('SOR-EXC',  'Trench Excavation & Backfilling (Ordinary Soil)',    'Cum', s.excavRateM3,  true);
    addSor('SOR-HSC',  'Functional Household Tap Connection (FHTC)',         'No.', s.hscUnitRate,  true);
    addSor('SOR-GST',  'GST Rate (%)',                                       '%',   s.gstPct,       true);
    addSor('SOR-CONT', 'Contingency (%) — UPJN Form-J',                      '%',   s.contingencyPct, true);
    addSor('SOR-EFF',  'Less Efficiency Deduction (%) — AMRUT 2.0',          '%',   s.efficiencyPct, true);
    addSor('SOR-CESS', 'Labour Welfare Cess (%)',                            '%',   s.labourCessPct, true);
    addSor('SOR-KWH',  'Electricity: Energy Charge',                         'kWh', POWER.perKwh, true);
    addSor('SOR-KVA',  'Electricity: Fixed Charge per Month',                'kVA', POWER.perKvaMonth, true);
    addSor('SOR-DUTY', 'Electricity Duty (%)',                               '%',   POWER.dutyPct, true);
    addSor('SOR-PWR',  'Dedicated HT/LT Power Transmission Line per Source', 'No.', 350000,         true);

    // Pipe Supply Rates (HDPE PN-6 PE-100 & DI K-7)
    const allDias = Object.keys(s.supplyRates).map(Number).sort((a, b) => a - b);
    allDias.forEach((d) => {
      const used = dpr.usedDias.includes(d);
      const spec = d <= 160 ? `HDPE PN-6 PE-100 Ø${d} mm` : `DI K-7 / K-9 Ø${d} mm`;
      addSor(`SUP-${d}`, `Supply of ${spec} Pipe`, 'Rmt', s.supplyRates[d], used);
    });
    // Pipe Laying, Jointing & Testing Rates
    allDias.forEach((d) => {
      const used = dpr.usedDias.includes(d);
      const spec = d <= 160 ? `HDPE Ø${d} mm` : `DI K-7 / K-9 Ø${d} mm`;
      addSor(`LAY-${d}`, `Carting, Laying, Jointing & Testing ${spec}`, 'Rmt', s.layingRates[d], used);
    });
    // 5-Type Road Dismantling & Reinstatement
    dpr.roadRows.forEach((rd) => {
      if (rd.dismRate > 0) addSor(`RD-D-${rd.code}`, `Road Dismantling — ${rd.label}`, 'Sqm', rd.dismRate, rd.areaSqm > 0);
      if (rd.reinsRate > 0) addSor(`RD-R-${rd.code}`, `Road Reinstatement — ${rd.label}`, 'Sqm', rd.reinsRate, rd.areaSqm > 0);
    });
    // Valves, Hydrants, Chambers & Thrust Blocks
    const svUsed = new Map(dpr.svRows.map((r) => [r.dia, r.rate]));
    Array.from(new Set([...Object.keys(DEFAULT_SV_RATES).map(Number), ...svUsed.keys()])).sort((a, b) => a - b).forEach((d) => {
      const used = svUsed.has(d);
      addSor(`SV-${d}`, `Supply & Fixing IS:14846 D/F Sluice Valve Ø${d} mm (PN-1.0)`, 'No.', svUsed.get(d) || DEFAULT_SV_RATES[d], used);
    });
    addSor('VLV-FH',  'Supply & Fixing 80 mm Underground Fire Hydrant',             'No.', ap.fhRate, true);
    addSor('VLV-SCR', 'Supply & Fixing 80 mm Scour Valve',                          'No.', ap.scourRate, true);
    addSor('VLV-AIR', 'Supply & Fixing 50 mm Double-Orifice Air Valve',             'No.', ap.airRate, true);
    addSor('CH-SVM',  'Masonry Sluice Valve Chamber (>150 mm, 1.0x1.2x1.3m)',       'No.', ap.svMasonryChRate, ap.svLargeCount > 0);
    addSor('CH-SVS',  'Surface Box Sluice / Scour Valve Chamber (<=150 mm)',        'No.', ap.svSurfaceBoxRate, true);
    addSor('CH-FH',   'Fire Hydrant Masonry Chamber (750x450x1000 mm)',             'No.', ap.fhChRate, true);
    addSor('CH-AV',   'Air Valve Chamber (350x350x500 mm)',                         'No.', ap.avChRate, true);
    addSor('TB-CONC', 'RCC M25 Thrust Block Concrete (with Formwork)',              'Cum', ap.tbConcRate, ap.tbCount > 0);
    addSor('TB-STL',  'Fe500D Reinforcement Steel for Thrust Blocks',               'Kg',  ap.tbSteelRate, ap.tbCount > 0);

    const sorRef = (code) => `'R_SOR_Rates'!$D$${sorRowOf[code]}`;

    // =========================================================================
    // SHEET 5: D1_Pipe_BOQ (Supply + 5%/10% Specials + Laying & Testing)
    // =========================================================================
    const pipeRowsUse = dpr.pipeRows.length
      ? dpr.pipeRows
      : [{ dia: 110, mat: 'HDPE PN-6 PE-100', isHdpe: true, count: 0, lengthM: 0, supplyRate: s.supplyRates[110], layingRate: s.layingRates[110], supplyAmt: 0, layingAmt: 0 }];

    const d1Rows = [
      { style: 1, cells: ['D1 — DISTRIBUTION PIPE NETWORK BOQ (UPJN SUPPLY, SPECIALS & LAYING)'] },
      { style: 2, cells: ['Sl.', 'Pipe Specification', 'Links', 'Length (Rmt)', 'Unit', 'SOR Rate (INR)', 'Amount (INR)'] },
      { style: 3, cells: ['1.0', 'PART 1: SUPPLY OF ISI MARKED PIPES (HDPE PN-6 PE-100 & DI K-7 / K-9)', '', '', '', '', ''] }
    ];
    const supStartRow = d1Rows.length + 1;
    const hdpeRowNums = [];
    const diRowNums = [];
    pipeRowsUse.forEach((r, idx) => {
      const rn = d1Rows.length + 1;
      if (r.isHdpe) hdpeRowNums.push(rn); else diRowNums.push(rn);
      d1Rows.push([
        `1.${idx + 1}`,
        `Supply of Ø${r.dia} mm ${r.mat} Pipe`,
        r.count,
        r.lengthM,
        'Rmt',
        { f: sorRef(`SUP-${r.dia}`), v: r.supplyRate },
        { f: `ROUND(D${rn}*F${rn},0)`, v: r.supplyAmt }
      ]);
    });
    const supEndRow = d1Rows.length;
    const supTotalRow = d1Rows.length + 1;
    d1Rows.push({
      style: 6,
      cells: ['', 'Sub-Total Part 1 (Pipe Supply)', '', { f: `SUM(D${supStartRow}:D${supEndRow})`, v: dpr.totalPipeM }, 'Rmt', '', { f: `SUM(G${supStartRow}:G${supEndRow})`, v: c.pipeSupplyTotal }]
    });

    // Part 2: Pipe Specials (5% HDPE + 10% DI — exact UPJN rule!)
    d1Rows.push({ style: 3, cells: ['2.0', 'PART 2: SUPPLY OF PIPE SPECIALS (IS-SPECIFICATION)', '', '', '', '', ''] });
    const hdpeSumExpr = hdpeRowNums.length ? hdpeRowNums.map((n) => `G${n}`).join('+') : '0';
    const diSumExpr = diRowNums.length ? diRowNums.map((n) => `G${n}`).join('+') : '0';
    const spHdpeRow = d1Rows.length + 1;
    d1Rows.push(['2.1', 'Supply of HDPE Specials @ 5% of Total HDPE Pipe Supply Cost', '', '', 'LS', '5%', { f: `ROUND((${hdpeSumExpr})*0.05,0)`, v: c.hdpeSpecialsCost }]);
    const spDiRow = d1Rows.length + 1;
    d1Rows.push(['2.2', 'Supply of DI Specials @ 10% of Total DI Pipe Supply Cost', '', '', 'LS', '10%', { f: `ROUND((${diSumExpr})*0.10,0)`, v: c.diSpecialsCost }]);
    const spTotalRow = d1Rows.length + 1;
    d1Rows.push({ style: 6, cells: ['', 'Sub-Total Part 2 (Pipe Specials)', '', '', '', '', { f: `SUM(G${spHdpeRow}:G${spDiRow})`, v: c.pipeSpecialsTotal }] });

    // Part 3: Laying, Jointing & Hydro-Testing
    d1Rows.push({ style: 3, cells: ['3.0', 'PART 3: CARTING, LAYING, JOINTING & HYDRO-TESTING OF PIPES', '', '', '', '', ''] });
    const layStartRow = d1Rows.length + 1;
    pipeRowsUse.forEach((r, idx) => {
      const rn = d1Rows.length + 1;
      const supRn = supStartRow + idx;
      d1Rows.push([
        `3.${idx + 1}`,
        `Laying, Jointing & Testing Ø${r.dia} mm ${r.mat}`,
        r.count,
        { f: `D${supRn}`, v: r.lengthM },
        'Rmt',
        { f: sorRef(`LAY-${r.dia}`), v: r.layingRate },
        { f: `ROUND(D${rn}*F${rn},0)`, v: r.layingAmt }
      ]);
    });
    const layEndRow = d1Rows.length;
    const layTotalRow = d1Rows.length + 1;
    d1Rows.push({
      style: 6,
      cells: ['', 'Sub-Total Part 3 (Laying, Jointing & Testing)', '', { f: `SUM(D${layStartRow}:D${layEndRow})`, v: dpr.totalPipeM }, 'Rmt', '', { f: `SUM(G${layStartRow}:G${layEndRow})`, v: c.pipeLayingTotal }]
    });
    const d1GrandRow = d1Rows.length + 1;
    d1Rows.push({
      style: 6,
      cells: ['', 'TOTAL D1 — PIPE SUPPLY, SPECIALS & LAYING (INR)', '', { f: `D${supTotalRow}`, v: dpr.totalPipeM }, 'Rmt', '', { f: `G${supTotalRow}+G${spTotalRow}+G${layTotalRow}`, v: c.pipeCost }]
    });

    (dpr.notes || []).forEach((n) => d1Rows.push(['', `NOTE: ${n.en}`]));

    // =========================================================================
    // SHEET 6: D2_Valves_Road_FHTC (Earthwork, 5-Type Roads, Valves/Chambers, Thrust Blocks & FHTC)
    // =========================================================================
    const d2Rows = [
      { style: 1, cells: ['D2 — EARTHWORK, 5-TYPE ROAD REINSTATEMENT, VALVES, CHAMBERS, THRUST BLOCKS & FHTC'] },
      { style: 2, cells: ['Sl.', 'Item Description', 'Qty', 'Unit', 'SOR Rate (INR)', 'Amount (INR)'] },
      { style: 3, cells: ['A', 'TRENCH EXCAVATION & 5-TYPE ROAD DISMANTLING / REINSTATEMENT', '', '', '', ''] }
    ];
    const d2ExcRow = d2Rows.length + 1;
    d2Rows.push(['1.0', 'Trench Excavation & Backfilling in Ordinary Soil (Dia-based Trench)', dpr.excavM3, 'Cum', { f: sorRef('SOR-EXC'), v: s.excavRateM3 }, { f: `ROUND(C${d2ExcRow}*E${d2ExcRow},0)`, v: c.excavCost }]);
    const d2RoadStart = d2Rows.length + 1;
    dpr.roadRows.forEach((rd, idx) => {
      if (rd.dismRate > 0) {
        const rn = d2Rows.length + 1;
        d2Rows.push([`2.${idx + 1}a`, `Road Dismantling — ${rd.label} (${Math.round(rd.share * 100)}%)`, rd.areaSqm, 'Sqm', { f: sorRef(`RD-D-${rd.code}`), v: rd.dismRate }, { f: `ROUND(C${rn}*E${rn},0)`, v: rd.dismAmt }]);
      }
      if (rd.reinsRate > 0) {
        const rn = d2Rows.length + 1;
        d2Rows.push([`2.${idx + 1}b`, `Road Reinstatement — ${rd.label} (${Math.round(rd.share * 100)}%)`, rd.areaSqm, 'Sqm', { f: sorRef(`RD-R-${rd.code}`), v: rd.reinsRate }, { f: `ROUND(C${rn}*E${rn},0)`, v: rd.reinsAmt }]);
      }
    });
    const d2RoadEnd = d2Rows.length;
    const d2EarthRoadTotalRow = d2Rows.length + 1;
    d2Rows.push({ style: 6, cells: ['', 'Sub-Total Section A (Excavation + Road Dismantling & Reinstatement)', '', '', '', { f: `SUM(F${d2ExcRow}:F${d2RoadEnd})`, v: c.excavCost + c.roadCost }] });

    // Section B: Valves, Hydrants, Chambers & Thrust Blocks
    d2Rows.push({ style: 3, cells: ['B', 'SLUICE VALVES, HYDRANTS, AIR/SCOUR VALVES, CHAMBERS & RCC THRUST BLOCKS', '', '', '', ''] });
    const d2VlvStart = d2Rows.length + 1;
    dpr.svRows.forEach((sv, idx) => {
      const rn = d2Rows.length + 1;
      d2Rows.push([`3.${idx + 1}`, `Supply & Fixing IS:14846 D/F Sluice Valve Ø${sv.dia} mm`, sv.qty, 'No.', { f: sorRef(`SV-${sv.dia}`), v: sv.rate }, { f: `ROUND(C${rn}*E${rn},0)`, v: sv.amount }]);
    });
    const addD2Item = (sl, desc, qty, unit, code, rate) => {
      const rn = d2Rows.length + 1;
      d2Rows.push([sl, desc, qty, unit, { f: sorRef(code), v: rate }, { f: `ROUND(C${rn}*E${rn},0)`, v: Math.round(qty * rate) }]);
      return rn;
    };
    addD2Item('4.1', 'Supply & Fixing 80 mm Underground Fire Hydrant', ap.fhQty, 'No.', 'VLV-FH', ap.fhRate);
    addD2Item('4.2', 'Supply & Fixing 80 mm Scour Valve', ap.scourQty, 'No.', 'VLV-SCR', ap.scourRate);
    addD2Item('4.3', 'Supply & Fixing 50 mm Double-Orifice Air Valve', ap.airQty, 'No.', 'VLV-AIR', ap.airRate);
    if (ap.svLargeCount > 0) addD2Item('5.1', 'Masonry Sluice Valve Chamber (>150 mm)', ap.svLargeCount, 'No.', 'CH-SVM', ap.svMasonryChRate);
    addD2Item('5.2', 'Surface Box Sluice / Scour Valve Chamber (<=150 mm)', ap.svSmallCount + ap.scourQty, 'No.', 'CH-SVS', ap.svSurfaceBoxRate);
    addD2Item('5.3', 'Fire Hydrant Chamber (750x450x1000 mm)', ap.fhQty, 'No.', 'CH-FH', ap.fhChRate);
    addD2Item('5.4', 'Air Valve Chamber (350x350x500 mm)', ap.airQty, 'No.', 'CH-AV', ap.avChRate);
    if (ap.tbCount > 0) {
      addD2Item('6.1', `RCC M25 Thrust Blocks for DI Pipes (${ap.tbCount} Nos @ 0.45 m³)`, ap.tbConcM3, 'Cum', 'TB-CONC', ap.tbConcRate);
      addD2Item('6.2', `Fe500D Steel Reinforcement for Thrust Blocks (${ap.tbCount} Nos)`, ap.tbSteelKg, 'Kg', 'TB-STL', ap.tbSteelRate);
    }
    const d2VlvEnd = d2Rows.length;
    const d2VlvTotalRow = d2Rows.length + 1;
    d2Rows.push({ style: 6, cells: ['', 'Sub-Total Section B (Valves, Hydrants, Chambers & Thrust Blocks)', '', '', '', { f: `SUM(F${d2VlvStart}:F${d2VlvEnd})`, v: c.valvesAndAppurtCost }] });

    // Section C: FHTC
    d2Rows.push({ style: 3, cells: ['C', 'FUNCTIONAL HOUSEHOLD TAP CONNECTIONS (FHTC)', '', '', '', ''] });
    const d2HscRow = addD2Item('7.1', 'Household Water Tap Connection (MDPE Service Pipe, Ferrule, Saddle, Tap)', dpr.hscCount, 'No.', 'SOR-HSC', s.hscUnitRate);
    const d2GrandRow = d2Rows.length + 1;
    d2Rows.push({ style: 6, cells: ['', 'TOTAL D2 — EARTHWORK, ROADS, VALVES & FHTC (INR)', '', '', '', { f: `F${d2EarthRoadTotalRow}+F${d2VlvTotalRow}+F${d2HscRow}`, v: c.excavCost + c.roadCost + c.valvesAndAppurtCost + c.hscCost }] });

    // =========================================================================
    // SHEET 7: S1_Structures_EM (OHTs, CWRs, Tubewells, Site Dev, E&M & Power Line)
    // =========================================================================
    const s1Rows = [
      { style: 1, cells: ['S1 & E1 — STORAGE STRUCTURES (OHT/CWR), TUBEWELLS, SITE DEV, E&M & POWER LINE'] },
      { style: 2, cells: ['Sl.', 'Component Description', 'Qty', 'Unit', 'Rate (INR)', 'Amount (INR)'] },
      { style: 3, cells: ['A', 'CIVIL HEADWORKS & STORAGE STRUCTURES', '', '', '', ''] }
    ];
    const s1OhtRow = s1Rows.length + 1;
    s1Rows.push(['1.1', `New RCC Intze Overhead Tanks (${dpr.zones.length ? dpr.zones.filter((z) => !z.isExistingEsr || z.extraOhtKl).length : 1} Zone(s))${dpr.existingOhtKl ? `; existing ${dpr.existingOhtKl} KL not priced` : ''}`, dpr.newOhtKl, 'KL', { f: sorRef('SOR-OHT'), v: s.ohtRatePerKl }, { f: `ROUND(C${s1OhtRow}*E${s1OhtRow},0)`, v: c.ohtCost }]);
    const s1CwrRow = s1Rows.length + 1;
    s1Rows.push(['1.2', 'RCC Clear Water Reservoir (CWR / Sump)', dpr.totalCwrKl, 'KL', { f: sorRef('SOR-CWR'), v: s.cwrRatePerKl }, { f: `ROUND(C${s1CwrRow}*E${s1CwrRow},0)`, v: c.cwrCost }]);
    const s1TwRow = s1Rows.length + 1;
    s1Rows.push(['1.3', 'Tubewells (Working + Standby, Boring, Development & Pump House)', dpr.totalTw, 'No.', { f: sorRef('SOR-TW'), v: s.twUnitRate }, { f: `ROUND(C${s1TwRow}*E${s1TwRow},0)`, v: c.twCost }]);
    const s1SiteRow = s1Rows.length + 1;
    s1Rows.push(['1.4', 'Site Development (Boundary Wall, Gate, Approach Road & Recharge @ 5%)', 1, 'LS', '5%', { f: `ROUND((F${s1OhtRow}+F${s1CwrRow})*0.05,0)`, v: c.siteDevCost }]);
    const s1CivilTotalRow = s1Rows.length + 1;
    s1Rows.push({ style: 6, cells: ['', 'Sub-Total Headworks & Structures (Civil)', '', '', '', { f: `SUM(F${s1OhtRow}:F${s1SiteRow})`, v: c.ohtCost + c.cwrCost + c.twCost + c.siteDevCost }] });

    s1Rows.push({ style: 3, cells: ['B', 'ELECTRO-MECHANICAL (E&M) & AUTOMATION WORKS', '', '', '', ''] });
    const s1EmStart = s1Rows.length + 1;
    s1Rows.push(['2.1', 'Pumping Plant, Rising Headers & Mechanical Appurtenances (8%)', 1, 'LS', '8%', { f: `ROUND(SUM(F${s1OhtRow}:F${s1TwRow})*0.08,0)`, v: c.emPumpCost }]);
    s1Rows.push(['2.2', 'Substation, HT/LT Switchgear, OHT Automation & SCADA (5%)', 1, 'LS', '5%', { f: `ROUND(SUM(F${s1OhtRow}:F${s1TwRow})*0.05,0)`, v: c.emSubstationScadaCost }]);
    s1Rows.push(['2.3', 'Three-Month Trial Run & Commissioning with Power (1.5%)', 1, 'LS', '1.5%', { f: `ROUND(SUM(F${s1OhtRow}:F${s1TwRow})*0.015,0)`, v: c.emTrialRunCost }]);
    const s1EmEnd = s1Rows.length;
    const s1EmTotalRow = s1Rows.length + 1;
    s1Rows.push({ style: 6, cells: ['', 'Sub-Total E&M Works', '', '', '', { f: `SUM(F${s1EmStart}:F${s1EmEnd})`, v: c.emCost }] });

    s1Rows.push({ style: 3, cells: ['C', 'DEDICATED POWER TRANSMISSION LINE (NON-CENTAGE)', '', '', '', ''] });
    const s1PwrRow = s1Rows.length + 1;
    s1Rows.push(['3.1', 'HT/LT Power Transmission Feeder & Transformer Connection', dpr.totalTw, 'No.', { f: sorRef('SOR-PWR'), v: 350000 }, { f: `ROUND(C${s1PwrRow}*E${s1PwrRow},0)`, v: c.powerLineCost }]);

    // =========================================================================
    // SHEET 2: Abstract_Summary (Combined General Abstract — Part A Civil + Part B E&M + Part C Power)
    // =========================================================================
    const absRows = [
      { style: 1, cells: [`COMBINED GENERAL ABSTRACT OF COST (UPJN / AMRUT 2.0) — ${dpr.projectName}`] },
      { style: 2, cells: ['Sl.', 'Description of Work', 'Ref. Sheet', 'Amount (INR)', 'Amount (₹ Lakhs)'] },
      { style: 3, cells: ['A', 'CIVIL WORKS', '', '', ''] },
      [1, 'Distribution Pipe Network (Supply, 5%/10% Specials & Laying)', 'D1_Pipe_BOQ', { f: `'D1_Pipe_BOQ'!G${d1GrandRow}`, v: c.pipeCost }, { f: 'ROUND(D4/100000,2)', v: r2(c.pipeCost / 1e5) }],
      [2, 'Trench Excavation & 5-Type Road Dismantling / Reinstatement', 'D2_Valves_Road_FHTC', { f: `'D2_Valves_Road_FHTC'!F${d2EarthRoadTotalRow}`, v: c.excavCost + c.roadCost }, { f: 'ROUND(D5/100000,2)', v: r2((c.excavCost + c.roadCost) / 1e5) }],
      [3, 'Valves, Fire Hydrants, Chambers & RCC Thrust Blocks', 'D2_Valves_Road_FHTC', { f: `'D2_Valves_Road_FHTC'!F${d2VlvTotalRow}`, v: c.valvesAndAppurtCost }, { f: 'ROUND(D6/100000,2)', v: r2(c.valvesAndAppurtCost / 1e5) }],
      [4, 'Functional Household Tap Connections (FHTC)', 'D2_Valves_Road_FHTC', { f: `'D2_Valves_Road_FHTC'!F${d2HscRow}`, v: c.hscCost }, { f: 'ROUND(D7/100000,2)', v: r2(c.hscCost / 1e5) }],
      [5, 'RCC OHTs, CWRs, Tubewells & Site Development Works', 'S1_Structures_EM', { f: `'S1_Structures_EM'!F${s1CivilTotalRow}`, v: c.ohtCost + c.cwrCost + c.twCost + c.siteDevCost }, { f: 'ROUND(D8/100000,2)', v: r2((c.ohtCost + c.cwrCost + c.twCost + c.siteDevCost) / 1e5) }],
      { style: 6, cells: ['', 'TOTAL PART A — CIVIL WORKS', '', { f: 'SUM(D4:D8)', v: c.civilWorksInr }, { f: 'ROUND(SUM(E4:E8),2)', v: fj.civilLakhs }] },
      { style: 3, cells: ['B', 'ELECTRO-MECHANICAL (E&M) WORKS', '', '', ''] },
      [1, 'Pumping Plant, Substation, SCADA & 3-Month Trial Run', 'S1_Structures_EM', { f: `'S1_Structures_EM'!F${s1EmTotalRow}`, v: c.emCost }, { f: 'ROUND(D11/100000,2)', v: fj.emLakhs }],
      { style: 6, cells: ['', 'TOTAL PART B — E&M WORKS', '', { f: 'D11', v: c.emCost }, { f: 'E11', v: fj.emLakhs }] },
      { style: 6, cells: ['', 'TOTAL WORKS COST (PART A + PART B)', '', { f: 'D9+D12', v: c.subTotal }, { f: 'ROUND(E9+E12,2)', v: fj.subTotalWorkLakhs }] },
      { style: 3, cells: ['C', 'DEDICATED POWER TRANSMISSION LINE', '', '', ''] },
      [1, 'HT/LT Power Transmission Line & Connection (Non-Centage)', 'S1_Structures_EM', { f: `'S1_Structures_EM'!F${s1PwrRow}`, v: c.powerLineCost }, { f: 'ROUND(D15/100000,2)', v: fj.powerLineLakhs }],
      { style: 6, cells: ['', 'GRAND TOTAL PROJECT COST (WITH CENTAGE, GST & 5-YR O&M)', 'Form_J_Salient', { f: `ROUND('Form_J_Salient'!E23*100000,0)`, v: c.grandTotalInr }, { f: `'Form_J_Salient'!E23`, v: fj.grandTotalLakhs }] },
      ['', 'Grand Total Project Cost (₹ Crores)', '', { f: 'ROUND(E16/100,2)', v: c.grandTotalCrores }, `Per Capita Capital: ₹${c.perCapitaInr}`]
    ];

    // =========================================================================
    // SHEET 8: OM_5Yr_Economics (Authentic UPJN 5-Year O&M + 3-Stage Financial Viability)
    // =========================================================================
    // The electricity is that of 15 years on: dear for the first years, more by the demand for the last
    const ultPower = dpr.interMld > 0 ? r2(Math.max(1, dpr.designMld / dpr.interMld)) : 1, stageOm = (k, p) => r2(om.yr1BaseOmL * k + om.power.yearL * p + 1e-9);
    const omRows = [
      { style: 1, cells: ['5-YEAR COMPREHENSIVE O&M SCHEDULE (5% ESCALATION) & SCHEME ECONOMICS'] },
      { style: 2, cells: ['Sl.', 'Annual O&M Head (Year-1 Base)', 'Basis', 'Amount (₹ Lakhs)'] },
      [1, 'Annual Repair & Maintenance — Civil Works', '0.5% of Civil Works', { f: `ROUND('Abstract_Summary'!E9*0.005,2)`, v: om.yr1CivilRepL }],
      [2, 'Annual Repair & Maintenance — E&M Works', '2.0% of E&M Works', { f: `ROUND('Abstract_Summary'!E12*0.02,2)`, v: om.yr1EmRepL }],
      [3, 'O&M Operational Staff (Operators & Linemen)', `${Math.max(1, dpr.zones.length) * 2} Staff`, om.yr1StaffL],
      [4, 'Chlorination & Disinfection Chemicals (0.5 mg/L)', `${dpr.baseMld} MLD Base`, om.yr1ChemL],
      { style: 6, cells: ['', 'Total Year-1 Base O&M Cost (₹ Lakhs)', '', { f: 'ROUND(SUM(D3:D6),2)', v: om.yr1BaseOmL }] },
      { style: 3, cells: ['', '5-YEAR ESCALATED O&M SCHEDULE (@ 5% COMPOUND ESCALATION/YR)', '', ''] },
      ['Yr-1', '1st Year Comprehensive O&M', 'Base', { f: 'D7', v: om.omYears[0].amountLakhs }],
      ['Yr-2', '2nd Year Comprehensive O&M', '+5%', { f: 'ROUND(D9*1.05,2)', v: om.omYears[1].amountLakhs }],
      ['Yr-3', '3rd Year Comprehensive O&M', '+5%', { f: 'ROUND(D10*1.05,2)', v: om.omYears[2].amountLakhs }],
      ['Yr-4', '4th Year Comprehensive O&M', '+5%', { f: 'ROUND(D11*1.05,2)', v: om.omYears[3].amountLakhs }],
      ['Yr-5', '5th Year Comprehensive O&M', '+5%', { f: 'ROUND(D12*1.05,2)', v: om.omYears[4].amountLakhs }],
      { style: 6, cells: ['', 'Sub-Total 5-Year O&M (Excl. Tax)', '', { f: 'ROUND(SUM(D9:D13),2)', v: om.om5YrSubLakhs }] },
      ['', 'Add Labour Welfare Cess @ 1%', '1%', { f: `ROUND(D14*${sorRef('SOR-CESS')}/100,2)`, v: om.om5YrCessLakhs }],
      ['', `Add GST @ ${s.gstPct}%`, `${s.gstPct}%`, { f: `ROUND(D14*${sorRef('SOR-GST')}/100,2)`, v: om.om5YrGstLakhs }],
      ['', 'Electricity of the Pumps: Energy, kWh a Year', om.power.kwh, { f: `ROUND(C17*${sorRef('SOR-KWH')}/100000,2)`, v: om.power.energyL }],
      ['', 'Electricity of the Pumps: Fixed Charge, kVA Connected', om.power.kva, { f: `ROUND(C18*${sorRef('SOR-KVA')}*12/100000,2)`, v: om.power.fixedL }],
      ['', 'Electricity Duty, a Year', `${POWER.dutyPct}%`, { f: `ROUND((D17+D18)*${sorRef('SOR-DUTY')}/100,2)`, v: om.power.dutyL }],
      { style: 6, cells: ['', 'Electricity for 5 Years (One Tariff, No GST)', '', { f: 'ROUND((D17+D18+D19)*5,2)', v: om.om5YrPowerLakhs }] },
      { style: 6, cells: ['', 'TOTAL 5-YEAR COMPREHENSIVE O&M COST (₹ Lakhs)', '', { f: 'ROUND(D14+D15+D16+D20,2)', v: om.om5YrTotalLakhs }] },
      { style: 3, cells: ['', 'SCHEME ECONOMICS & TARIFF VIABILITY (INITIAL / MID / ULTIMATE)', 'Annual O&M (₹L)', 'Monthly Tariff (₹/HH)'] },
      ['Init', `Initial Stage (${dpr.designPopBase.toLocaleString()} pop / ${dpr.baseMld} MLD)`, { f: 'D7+D17+D18+D19', v: stageOm(1, 1) }, { f: `ROUND((C23*100000)/(MAX(1,${Math.round(dpr.designPopBase / 6)})*12),0)`, v: Math.round((stageOm(1, 1) * 1e5) / (Math.max(1, Math.round(dpr.designPopBase / 6)) * 12)) }],
      ['Mid',  `Intermediate Stage (+15 Yr: ${dpr.designPopInter.toLocaleString()} pop / ${dpr.interMld} MLD)`, { f: 'ROUND(D7*1.25+D17+D18+D19,2)', v: stageOm(1.25, 1) }, { f: `ROUND((C24*100000)/(MAX(1,${Math.round(dpr.designPopInter / 6)})*12),0)`, v: Math.round((stageOm(1.25, 1) * 1e5) / (Math.max(1, Math.round(dpr.designPopInter / 6)) * 12)) }],
      ['Ult',  `Ultimate Stage (+30 Yr: ${dpr.designPop.toLocaleString()} pop / ${dpr.designMld} MLD)`, { f: `ROUND(D7*1.55+(D17+D18+D19)*${ultPower},2)`, v: stageOm(1.55, ultPower) }, { f: `ROUND((C25*100000)/(MAX(1,${dpr.hscCount})*12),0)`, v: Math.round((stageOm(1.55, ultPower) * 1e5) / (Math.max(1, dpr.hscCount) * 12)) }]
    ];

    // =========================================================================
    // SHEET 1: Form_J_Salient (Official UPJN Form-"J" Comprehensive + Funding Split + Salient Features)
    // =========================================================================
    // Exact row numbers on Form_J_Salient:
    // R1 Title, R2 Funding Share Row, R3 Column Header
    // R4: 1. Civil Works, R5: 2. E&M Works, R6: 3. Sub-Total(1+2)
    // R7: 4. Contingency, R8: 5. Sub-Total(3+4), R9: 6. Less Efficiency, R10: 7. Net Works Cost
    // R11: 8. Labour Cess, R12: 9. GST
    // R13..R16: 10a..10d UPJN 4-Slab Centage, R17: Total Centage
    // R18: 11. Sub-Total(8+9+10), R19: 12. Project Cost(7+11)
    // R20: 13. Power Transmission Line, R21: 14. Total Capital Cost(12+13)
    // R22: 15. 5-Year Comprehensive O&M, R23: GRAND TOTAL(14+15)
    const splitCells = (rowNum, valLakhs = 0) => [
      { f: `ROUND(E${rowNum}*$F$2,2)`, v: r2(valLakhs * 0.25) },
      { f: `ROUND(E${rowNum}*$G$2,2)`, v: r2(valLakhs * 0.67) },
      { f: `ROUND(E${rowNum}*$H$2,2)`, v: r2(valLakhs * 0.08) }
    ];
    const capCentralL = r2((fj.netWorkLakhs + fj.labourCessLakhs + fj.gstLakhs + fj.powerLineLakhs) * 0.25);
    const capStateL = r2((fj.netWorkLakhs + fj.labourCessLakhs + fj.gstLakhs + fj.powerLineLakhs) * 0.67 + fj.centage.total);
    const capUlbL = r2((fj.netWorkLakhs + fj.labourCessLakhs + fj.gstLakhs + fj.powerLineLakhs) * 0.08);
    const projCentralL = r2((fj.netWorkLakhs + fj.labourCessLakhs + fj.gstLakhs) * 0.25);
    const projStateL = r2((fj.netWorkLakhs + fj.labourCessLakhs + fj.gstLakhs) * 0.67 + fj.centage.total);
    const projUlbL = r2((fj.netWorkLakhs + fj.labourCessLakhs + fj.gstLakhs) * 0.08);

    const formJ = [
      { style: 1, cells: [`FORM-"J" (COMPREHENSIVE) — ${dpr.projectName} (All Costs in ₹ Lakhs)`] },
      { style: 3, cells: ['', 'AMRUT 2.0 / UPJN Funding Share Ratios ->', '', '', 'Total (₹L)', 0.25, 0.67, 0.08] },
      { style: 2, cells: ['Sl.', 'Description', 'Base (₹ Lakhs)', 'Rate %', 'Total (₹ Lakhs)', 'Central (25%)', 'State (67%)', 'ULB (8%)'] },
      [1, 'Total Cost of Civil Works', { f: `'Abstract_Summary'!E9`, v: fj.civilLakhs }, '100%', { f: 'ROUND(C4,2)', v: fj.civilLakhs }, ...splitCells(4, fj.civilLakhs)],
      [2, 'Total Cost of E&M Works', { f: `'Abstract_Summary'!E12`, v: fj.emLakhs }, '100%', { f: 'ROUND(C5,2)', v: fj.emLakhs }, ...splitCells(5, fj.emLakhs)],
      { style: 6, cells: [3, 'Sub-Total Works Cost (1 + 2)', '', '', { f: 'ROUND(E4+E5,2)', v: fj.subTotalWorkLakhs }, { f: 'ROUND(F4+F5,2)', v: r2(fj.subTotalWorkLakhs * 0.25) }, { f: 'ROUND(G4+G5,2)', v: r2(fj.subTotalWorkLakhs * 0.67) }, { f: 'ROUND(H4+H5,2)', v: r2(fj.subTotalWorkLakhs * 0.08) }] },
      [4, 'Add Contingency (UPJN Form-J)', { f: 'E6', v: fj.subTotalWorkLakhs }, { f: sorRef('SOR-CONT'), v: fj.contingencyPct }, { f: 'ROUND(C7*D7/100,2)', v: fj.contLakhs }, ...splitCells(7, fj.contLakhs)],
      { style: 6, cells: [5, 'Sub-Total (3 + 4)', '', '', { f: 'ROUND(E6+E7,2)', v: fj.afterContLakhs }, { f: 'ROUND(F6+F7,2)', v: r2(fj.afterContLakhs * 0.25) }, { f: 'ROUND(G6+G7,2)', v: r2(fj.afterContLakhs * 0.67) }, { f: 'ROUND(H6+H7,2)', v: r2(fj.afterContLakhs * 0.08) }] },
      [6, 'Less Efficiency Deduction (AMRUT 2.0)', { f: 'E8', v: fj.afterContLakhs }, { f: sorRef('SOR-EFF'), v: fj.efficiencyPct }, { f: 'ROUND(C9*D9/100,2)', v: fj.effDeductLakhs }, ...splitCells(9, fj.effDeductLakhs)],
      { style: 6, cells: [7, 'Net Cost of Works (5 - 6)', '', '', { f: 'ROUND(E8-E9,2)', v: fj.netWorkLakhs }, { f: 'ROUND(F8-F9,2)', v: r2(fj.netWorkLakhs * 0.25) }, { f: 'ROUND(G8-G9,2)', v: r2(fj.netWorkLakhs * 0.67) }, { f: 'ROUND(H8-H9,2)', v: r2(fj.netWorkLakhs * 0.08) }] },
      [8, 'Labour Welfare Cess @ 1%', { f: 'E10', v: fj.netWorkLakhs }, { f: sorRef('SOR-CESS'), v: fj.labourCessPct }, { f: 'ROUND(C11*D11/100,2)', v: fj.labourCessLakhs }, ...splitCells(11, fj.labourCessLakhs)],
      [9, 'Goods & Services Tax (GST)', { f: 'E10', v: fj.netWorkLakhs }, { f: sorRef('SOR-GST'), v: fj.gstPct }, { f: 'ROUND(C12*D12/100,2)', v: fj.gstLakhs }, ...splitCells(12, fj.gstLakhs)],
      ['10a', 'UPJN Centage Slab-1: Up to ₹25 Cr (@ 10%)', { f: 'MIN(E10,2500)', v: r2(Math.min(fj.netWorkLakhs, 2500)) }, 10, { f: 'ROUND(C13*D13/100,2)', v: fj.centage.s1 }, 0, { f: 'E13', v: fj.centage.s1 }, 0],
      ['10b', 'UPJN Centage Slab-2: ₹25 Cr to ₹50 Cr (@ 8%)', { f: 'MAX(0,MIN(E10-2500,2500))', v: r2(Math.max(0, Math.min(fj.netWorkLakhs - 2500, 2500))) }, 8, { f: 'ROUND(C14*D14/100,2)', v: fj.centage.s2 }, 0, { f: 'E14', v: fj.centage.s2 }, 0],
      ['10c', 'UPJN Centage Slab-3: ₹50 Cr to ₹100 Cr (@ 7%)', { f: 'MAX(0,MIN(E10-5000,5000))', v: r2(Math.max(0, Math.min(fj.netWorkLakhs - 5000, 5000))) }, 7, { f: 'ROUND(C15*D15/100,2)', v: fj.centage.s3 }, 0, { f: 'E15', v: fj.centage.s3 }, 0],
      ['10d', 'UPJN Centage Slab-4: Above ₹100 Cr (@ 5%)', { f: 'MAX(0,E10-10000)', v: r2(Math.max(0, fj.netWorkLakhs - 10000)) }, 5, { f: 'ROUND(C16*D16/100,2)', v: fj.centage.s4 }, 0, { f: 'E16', v: fj.centage.s4 }, 0],
      { style: 3, cells: [10, 'Total UPJN Centage (State Share)', '', '', { f: 'ROUND(SUM(E13:E16),2)', v: fj.centage.total }, 0, { f: 'E17', v: fj.centage.total }, 0] },
      { style: 6, cells: [11, 'Sub-Total Statutory & Centage (8 + 9 + 10)', '', '', { f: 'ROUND(E11+E12+E17,2)', v: fj.statutoryTotalLakhs }, { f: 'ROUND(F11+F12+F17,2)', v: r2((fj.labourCessLakhs + fj.gstLakhs) * 0.25) }, { f: 'ROUND(G11+G12+G17,2)', v: r2((fj.labourCessLakhs + fj.gstLakhs) * 0.67 + fj.centage.total) }, { f: 'ROUND(H11+H12+H17,2)', v: r2((fj.labourCessLakhs + fj.gstLakhs) * 0.08) }] },
      { style: 6, cells: [12, 'Sub-Total Project Cost (7 + 11)', '', '', { f: 'ROUND(E10+E18,2)', v: fj.projectCapExclPowerLakhs }, { f: 'ROUND(F10+F18,2)', v: projCentralL }, { f: 'ROUND(G10+G18,2)', v: projStateL }, { f: 'ROUND(H10+H18,2)', v: projUlbL }] },
      [13, 'Dedicated Power Transmission Line', { f: `'Abstract_Summary'!E15`, v: fj.powerLineLakhs }, '100%', { f: 'ROUND(C20,2)', v: fj.powerLineLakhs }, ...splitCells(20, fj.powerLineLakhs)],
      { style: 6, cells: [14, 'TOTAL CAPITAL COST (12 + 13)', '', '', { f: 'ROUND(E19+E20,2)', v: fj.totalCapitalLakhs }, { f: 'ROUND(F19+F20,2)', v: capCentralL }, { f: 'ROUND(G19+G20,2)', v: capStateL }, { f: 'ROUND(H19+H20,2)', v: capUlbL }] },
      [15, '5-Year Comprehensive O&M Cost (Incl. Electricity, 18% GST & 1% Cess)', { f: `'OM_5Yr_Economics'!D21`, v: fj.om5YrTotalLakhs }, '100%', { f: 'ROUND(C22,2)', v: fj.om5YrTotalLakhs }, 0, { f: 'E22', v: fj.om5YrTotalLakhs }, 0],
      { style: 6, cells: ['', 'GRAND TOTAL DPR COST (14 + 15) — ₹ Lakhs', '', '', { f: 'ROUND(E21+E22,2)', v: fj.grandTotalLakhs }, { f: 'ROUND(F21+F22,2)', v: capCentralL }, { f: 'ROUND(G21+G22,2)', v: r2(capStateL + fj.om5YrTotalLakhs) }, { f: 'ROUND(H21+H22,2)', v: capUlbL }] },
      { style: 3, cells: ['', 'SALIENT FEATURES OF WATER SUPPLY SCHEME', 'Value', 'Unit', '', '', '', ''] },
      ['', 'Design Ultimate Population (+30 Yr)', dpr.designPop, 'Souls'],
      ['', `Gross Ultimate Water Demand (${dpr.demandBasis.lpcd} LPCD, ${dpr.demandBasis.lossPct}% losses, floating + fire)`, dpr.designMld, 'MLD'],
      ['', 'Functional Household Tap Connections (FHTC)', dpr.hscCount, 'Nos'],
      ['', 'Total Distribution Network Length', dpr.totalPipeKm, 'km'],
      ['', dpr.existingOhtKl ? `Total RCC OHT Capacity (new ${dpr.newOhtKl} KL + existing ${dpr.existingOhtKl} KL)` : 'Total RCC Intze OHT Capacity', dpr.totalOhtKl, 'KL'],
      ['', 'Total RCC CWR / Sump Capacity', dpr.totalCwrKl, 'KL'],
      ['', 'Total Tubewells (Working + Standby)', dpr.totalTw, 'Nos'],
      ['', 'Total Capital Cost (₹ Crores)', { f: 'ROUND(E21/100,2)', v: c.capitalCrores }, '₹ Cr'],
      ['', 'Grand Total DPR Cost Incl. 5-Yr O&M (₹ Crores)', { f: 'ROUND(E23/100,2)', v: c.grandTotalCrores }, '₹ Cr'],
      ['', 'Per-Capita Capital Cost', { f: 'ROUND((E21*100000)/MAX(1,C25),0)', v: c.perCapitaInr }, '₹ / Capita']
    ];

    // =========================================================================
    // SHEET 3: T1_Pop_Demand (CPHEEO 6-Method Pop Forecast & 3-Stage Water Demand)
    // =========================================================================
    const t1Rows = [
      { style: 1, cells: ['T1 — CPHEEO 6-METHOD POPULATION PROJECTION & 3-STAGE WATER DEMAND'] },
      { style: 2, cells: ['Forecasting Method', 'Base Yr', 'Intermediate (+15 Yr)', 'Ultimate (+30 Yr)', 'Ratio ×', 'CAGR %'] }
    ];
    ((dpr.popForecast && dpr.popForecast.methods) || []).forEach((m) => {
      t1Rows.push([m.name, m.projectBase, m.projectInter, m.projectUlt, m.ratioToLast, m.cagrPct]);
    });
    if (t1Rows.length === 2) {
      t1Rows.push(['Adopted Design Forecast', dpr.designPopBase, dpr.designPopInter, dpr.designPop, 1.61, 1.6]);
    }
    const db = dpr.demandBasis;
    const netLpcd = r2(db.lpcd + 45 * db.floatingPct / 100); // resident + floating population
    t1Rows.push({ style: 3, cells: [`STAGE-WISE WATER DEMAND (${db.lpcd} LPCD + ${db.floatingPct}% floating, ${db.lossPct}% distribution losses)`, 'Population', 'Net Demand (MLD)', 'Losses + Fire (MLD)', 'Gross Demand (MLD)', 'FHTC (Pop/6)'] });
    const stageRow = (label, rn, pop, gross, fhtc) => {
      const net = r2(pop * netLpcd / 1e6);
      return [label, pop, { f: `ROUND(B${rn}*${netLpcd}/1000000,2)`, v: net }, { f: `ROUND(E${rn}-C${rn},2)`, v: r2(gross - net) }, gross, { f: `ROUND(B${rn}/6,0)`, v: fhtc }];
    };
    const stBaseR = t1Rows.length + 1;
    t1Rows.push(stageRow('Initial Stage (Base Yr)', stBaseR, dpr.designPopBase, dpr.baseMld, Math.round(dpr.designPopBase / 6)));
    const stMidR = t1Rows.length + 1;
    t1Rows.push(stageRow('Intermediate Stage (+15 Yr)', stMidR, dpr.designPopInter, dpr.interMld, Math.round(dpr.designPopInter / 6)));
    const stUltR = t1Rows.length + 1;
    t1Rows.push(stageRow('Ultimate Stage (+30 Yr)', stUltR, dpr.designPop, dpr.designMld, dpr.hscCount));

    // =========================================================================
    // SHEET 4: T2_Zones_OHT_CWR (Operational Zone Matrix)
    // =========================================================================
    const t2Rows = [
      { style: 1, cells: ['T2 — OPERATIONAL ZONE (OZ), DISTRIBUTION LENGTH, OHT, CWR & SOURCE SUMMARY'] },
      { style: 2, cells: ['Zone', 'Junctions', 'Population', 'FHTC', 'Demand (MLD)', 'Pipe Len (m)', 'OHT (KL)', 'Staging (m)', 'CWR (KL)', 'TW (W+S)', 'OHT Status'] }
    ];
    dpr.zones.forEach((z) => {
      t2Rows.push([z.zoneId, z.junctions, z.pop, z.hsc, z.demandMld, z.pipeLenM, (z.isExistingEsr ? num(z.ohtKl) : 0) + z.newKl, z.stagingM, z.cwrKl, `${z.workingTw}+${z.standbyTw}`, z.isExistingEsr ? (z.newKl ? `Existing ${z.ohtKl} + new ${z.newKl} KL` : 'Existing') : 'New']);
    });
    if (dpr.zones.length) {
      const beyond = dpr.newOhtKl - dpr.zones.reduce((s, z) => s + z.newKl, 0);
      if (beyond > 0) t2Rows.push(['Tanks as entered, beyond the zones', '', '', '', '', '', beyond, '', '', '', 'New']);
      const zEnd = t2Rows.length;
      t2Rows.push({
        style: 6,
        cells: [
          'TOTAL',
          { f: `SUM(B3:B${zEnd})`, v: dpr.zones.reduce((a, z) => a + num(z.junctions), 0) },
          { f: `SUM(C3:C${zEnd})`, v: dpr.zones.reduce((a, z) => a + num(z.pop), 0) },
          { f: `SUM(D3:D${zEnd})`, v: dpr.zones.reduce((a, z) => a + num(z.hsc), 0) },
          { f: `ROUND(SUM(E3:E${zEnd}),2)`, v: r2(dpr.zones.reduce((a, z) => a + num(z.demandMld), 0)) },
          { f: `SUM(F3:F${zEnd})`, v: dpr.zones.reduce((a, z) => a + num(z.pipeLenM), 0) },
          { f: `SUM(G3:G${zEnd})`, v: dpr.totalOhtKl },
          '',
          { f: `SUM(I3:I${zEnd})`, v: dpr.totalCwrKl },
          `${dpr.totalTw} Nos`,
          ''
        ]
      });
    }

    return Xlsx.buildWorkbook(settleFormulas([
      { name: 'Form_J_Salient',      colWidths: [7, 44, 15, 10, 15, 14, 14, 12], rows: formJ },
      { name: 'Abstract_Summary',    colWidths: [6, 48, 20, 16, 16], rows: absRows.concat(dpr.notes.slice(0, dpr.notFinal).map((n) => ['', `NOTE: ${n.en}`])) },
      { name: 'T1_Pop_Demand',       colWidths: [34, 14, 18, 16, 14, 12], rows: t1Rows },
      { name: 'T2_Zones_OHT_CWR',    colWidths: [10, 10, 14, 10, 13, 13, 12, 12, 12, 10, 11], rows: t2Rows },
      { name: 'D1_Pipe_BOQ',         colWidths: [7, 46, 8, 14, 8, 14, 16], rows: d1Rows },
      { name: 'D2_Valves_Road_FHTC', colWidths: [8, 52, 13, 8, 14, 16], rows: d2Rows },
      { name: 'S1_Structures_EM',    colWidths: [8, 52, 12, 8, 14, 16], rows: s1Rows },
      { name: 'OM_5Yr_Economics',    colWidths: [9, 46, 20, 18], rows: omRows },
      { name: 'R_SOR_Rates',         colWidths: [13, 52, 8, 14, 9], rows: sorRows }
    ]));
  }

  return {
    computeWaterDpr,
    buildWaterDprXlsx,
    settleFormulas
  };
});
