/**
 * WaterLite v3.0 — Authentic UPJN / AMRUT 2.0 Gravity Sewer Live-Formula DPR Generator (7 Linked Sheets)
 * Sheets (100% Live Excel Formulas — Zero Hardcoded Totals):
 *   1. Form_J_Sewer     — Official UPJN Comprehensive Form-J (Civil + SPS E&M, 4-Slab Centage, 5-Yr O&M, 25/67/8% Split)
 *   2. Abstract_Summary — Combined Sewerage Abstract linked live to Conduit_BOQ, Earthwork_MH & Form_J_Sewer
 *   3. Conduit_BOQ      — Gravity Sewer Conduits (Supply + Laying/Testing, linked live to R_SOR_Rates)
 *   4. Earthwork_MH     — Excavation by 1.5 m slices, timbering, bedding, manholes by depth, house connections, roads & SPS
 *   5. Stage_Check      — Base/+15/+30 yr Hydraulic Verification + CPHEEO Table 3.16 Flushing Tanker & Compliance Checks
 *   6. OM_5yr           — Repairs, flushing tankers and power of the pumps, year by year
 *   7. R_SOR_Rates      — Master Editable UPJN Sewerage SOR Sheet (Yellow-Highlighted Used Items, Referenced Live)
 */
(function (root, factory) {
  const Xlsx = (root.WL && root.WL.Xlsx) || (typeof require === 'function' ? require('../../io/xlsx_builder.js') : null);
  const Design = (root.WL && root.WL.SewerDesign) || (typeof require === 'function' ? require('./design.js') : null);
  const Rates = (root.WL && root.WL.SewerRates) || (typeof require === 'function' ? require('./rates.js') : null);
  const api = factory(Xlsx, Design, Rates);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.SewerDpr = api;
})(typeof self !== 'undefined' ? self : this, function (Xlsx, Design, Rates) {
  'use strict';

  const num = (v, f = 0) => (Number.isFinite(Number(v)) ? Number(v) : f);
  const r2 = (v) => { const x = Number(v || 0); return Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-7) / 100; }; // halves upwards, as Excel rounds
  const r1 = (v) => Number(Number(v || 0).toFixed(1));
  // As ROUND of Excel: halves away from zero, by the 15 digits it works with
  const roundX = (v, d = 0) => { const x = Number(v) || 0, by = 10 ** d; return Math.sign(x) * Math.round(Number((Math.abs(x) * by).toPrecision(15))) / by; };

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

  const inr = (x) => Math.sign(x) * Math.round(Math.abs(x) + 1e-6); // whole rupees, halves upwards
  const TANKER_TRIP = 1200, REPAIR_CIVIL_PCT = 0.5, REPAIR_EM_PCT = 2.5, OM_RISE_PCT = 5;
  const BED_NAME = {
    B: 'Granular bedding (Class B)', Ab: 'Plain concrete cradle 4:2:1 (Class Ab)', Ac: 'Reinforced concrete cradle, 0.4% steel (Class Ac)'
  };
  // Head of a station above the depth of its sewer: drop at the inlet, water in the wet well, delivery and friction (m); wire to water
  const PUMP_EXTRA_HEAD_M = 0.3 + 2.5 + 5.0, PUMP_EFFICIENCY = 0.65;

  // Failed checks of a sewer in words: English, Hindi
  const FAULTS = {
    max_depth_project: ['deeper than the limit', 'सीमा से गहरे'], max_fill: ['too full', 'पानी ज़्यादा भरता है'], max_vel: ['too fast', 'वेग ज़्यादा'],
    min_cover: ['too little cover', 'ऊपर मिट्टी कम'], min_slope: ['too flat', 'ढलान कम'], min_dia: ['too small', 'व्यास कम']
  };

  function calcUpjnCentageLakhs(netLakhs) {
    const s1 = r2(Math.min(netLakhs, 2500) * 0.10);
    const s2 = r2(Math.max(0, Math.min(netLakhs - 2500, 2500)) * 0.08);
    const s3 = r2(Math.max(0, Math.min(netLakhs - 5000, 5000)) * 0.07);
    const s4 = r2(Math.max(0, netLakhs - 10000) * 0.05);
    return { s1, s2, s3, s4, total: r2(s1 + s2 + s3 + s4) };
  }

  function computeSewerDpr(network, sewerDesign, sewerOpt, sorInput, projName) {
    const sor = sorInput || {}, rate = (key) => num(sor[key], Rates.DEFAULTS[key]), own = sor.sewerRates || {};
    const estimatedDias = new Set(), nextSizeUsed = new Map(); // `RCC Ø750` -> 800: the size whose rate stands for it
    // The size itself, else the next larger one; above the schedule the trend of its two largest sizes is extended
    const fromTable = (table, d, pick, what) => {
      const ks = Object.keys(table).map(Number).sort((a, b) => a - b), k = ks.find((x) => d <= x);
      if (k) {
        if (k !== d) nextSizeUsed.set(`${what} Ø${d}`, k);
        return pick(table[k]);
      }
      const d2 = ks[ks.length - 1], d1 = ks[ks.length - 2], v2 = pick(table[d2]), v1 = pick(table[d1]);
      estimatedDias.add(d);
      return r2(v2 * Math.pow(d / d2, Math.log(v2 / v1) / Math.log(d2 / d1)));
    };

    const design = sewerDesign || {}, bedding = design.bedding || 'manual';
    const works = Design.sewerWorks(network, bedding, num(design.limits && design.limits.maxMhSpacingM, 30));
    const groups = new Map(), usedDias = new Set();
    let totalLenM = 0;
    works.sewers.forEach((w) => {
      totalLenM += w.len;
      usedDias.add(w.dia);
      const mine = num(own[w.dia], 0) > 0, slice = mine ? -1 : w.slice, key = [w.dia, w.material, slice].join('|');
      if (!groups.has(key)) {
        const supply = mine ? num(own[w.dia]) : fromTable(w.dwc ? Rates.SUPPLY.DWC : Rates.SUPPLY.RCC, w.dia, (v) => v, w.dwc ? 'DWC' : 'RCC'), laying = mine ? 0 : fromTable(Rates.LAYING, w.dia, (v) => v[slice], 'Laying');
        groups.set(key, { dia: w.dia, mat: w.material, dwc: w.dwc, slice, band: mine ? 'all depths' : Rates.SLICES[slice], count: 0, lengthM: 0, supply, laying, rate: r2(supply + laying) });
      }
      const g = groups.get(key);
      g.count++;
      g.lengthM += w.len;
    });
    const pipeRows = Array.from(groups.values()).sort((a, b) => a.dia - b.dia || a.slice - b.slice).map((g) => ({
      ...g, lengthM: r1(g.lengthM), amount: inr(r1(g.lengthM) * g.rate)
    }));

    // Manholes of the network, and those needed along sewers longer than the greatest spacing (30 m, CPHEEO Table 3.31)
    const drawnMh = ((network && network.nodes) || []).filter((n) => n.type === 'junction').length;
    const mhCount = works.manholes.length, betweenMh = mhCount - drawnMh;
    const dropMhCount = (design.dropManholes || []).length, flushMhCount = (design.flushingDetails || []).length;
    const pipeCost = pipeRows.reduce((s, r) => s + r.amount, 0);

    // Every manhole in the class of its own depth
    const mhRows = Rates.MANHOLES.map((m, i) => {
      const depths = works.manholes.filter((d) => d <= m.uptoM && (!i || d > Rates.MANHOLES[i - 1].uptoM));
      const extraM = r2(depths.reduce((s, d) => s + d - m.unitDepthM, 0)), unit = rate(m.key);
      return { ...m, count: depths.length, rate: unit, extraM, amount: inr(depths.length * unit), extraAmount: inr(extraM * m.extraPerM) };
    });
    const dropMhExtraRate = 18500;
    const flushValveRate = 14500;
    const mhCost = mhRows.reduce((s, m) => s + m.amount + m.extraAmount, 0) + dropMhCount * dropMhExtraRate + flushMhCount * flushValveRate;

    // Each slice of 1.5 m of the trench at the rate of its own depth
    const excavRows = Rates.SLICES.map((band, i) => {
      const vol = r1(works.sewers.reduce((s, w) => s + w.volumes[i], 0)), unit = rate(`swEx${i + 1}`);
      return { band, vol, rate: unit, amount: inr(vol * unit) };
    });
    const totalExcavM3 = Math.round(excavRows.reduce((s, r) => s + r.vol, 0));
    const timberM2 = r1(works.sewers.reduce((s, w) => s + w.timberM2, 0)), timberRate = rate('swTimber'), timberCost = inr(timberM2 * timberRate);
    const excavCost = excavRows.reduce((s, r) => s + r.amount, 0) + timberCost;

    const bedRows = [];
    Object.keys(BED_NAME).forEach((cls) => Rates.SLICES.forEach((band, i) => {
      const vol = r1(works.sewers.reduce((s, w) => s + (w.bed === cls && w.slice === i ? w.bedM3 : 0), 0)), unit = Rates.BEDDING[cls][i];
      if (vol > 0) bedRows.push({ cls, slice: i, band, vol, rate: unit, amount: inr(vol * unit) });
    }));
    const bedCost = bedRows.reduce((s, r) => s + r.amount, 0);

    // Pumping stations as designed; without a design for this option, as the zoning option estimates them
    const designedOption = Boolean(sewerDesign && sewerDesign.zoneOptionId && (!sewerOpt || sewerOpt.id === sewerDesign.zoneOptionId));
    const psCount = designedOption ? sewerDesign.pumpingStations.length : (sewerOpt ? num(sewerOpt.psCount, 0) : 0);
    const spsUnitRate = num(sor.spsUnitRate, 4200000);
    const spsCivilCost = Math.round(psCount * spsUnitRate * 0.60);
    const spsEmCost = Math.round(psCount * spsUnitRate * 0.40);
    const spsCost = spsCivilCost + spsEmCost;

    // One connection for a household of the design population; without a population, one per 12 m of street
    const people = num(sewerDesign && sewerDesign.population, 0), personsPerConn = Math.max(1, num(sor.personsPerConn, 6));
    const houseConnQty = people > 0 ? Math.ceil(people / personsPerConn) : Math.max(10, Math.round(totalLenM / 12));
    const houseConnBasis = people > 0 ? `${people} people / ${personsPerConn}` : '1 per 12 m of sewer';
    const houseConnRate = rate('swHsc');
    const houseConnCost = houseConnQty * houseConnRate;

    // Road over the trench: by its width at the top, or by a rate per metre of the user's own
    const roadPct = Math.min(100, rate('swRoadPct')), roadByLength = rate('swRoadM') > 0;
    const roadLenM = r1(totalLenM * roadPct / 100), roadQty = roadByLength ? roadLenM : r1(works.sewers.reduce((s, w) => s + w.topW * w.len, 0) * roadPct / 100);
    const roadRate = roadByLength ? rate('swRoadM') : rate('swRoadM2');
    const roadCost = inr(roadQty * roadRate);

    const civilWorksInr = pipeCost + excavCost + bedCost + mhCost + spsCivilCost + houseConnCost + roadCost;
    const emWorksInr = spsEmCost;
    const subTotal = civilWorksInr + emWorksInr;

    // Official UPJN Form-J Comprehensive Financial Summary (₹ Lakhs)
    // As the abstract adds it: the heads rounded one by one
    const civilLakhs = r2([pipeCost, excavCost, bedCost, mhCost, houseConnCost, roadCost, spsCivilCost].reduce((t, x) => t + r2(x / 1e5), 0));
    const emLakhs = r2(emWorksInr / 1e5);
    const subTotalWorkLakhs = r2(civilLakhs + emLakhs);
    const contingencyPct = num(sor.contingencyPct, 2);
    const labourCessPct = num(sor.labourCessPct, 1);
    const gstPct = num(sor.gstPct, 18);

    const contLakhs = r2(subTotalWorkLakhs * (contingencyPct / 100));
    const netWorkLakhs = r2(subTotalWorkLakhs + contLakhs);
    const labourCessLakhs = r2(netWorkLakhs * (labourCessPct / 100));
    const gstLakhs = r2(netWorkLakhs * (gstPct / 100));
    const centage = calcUpjnCentageLakhs(netWorkLakhs);
    const capitalLakhs = r2(netWorkLakhs + labourCessLakhs + gstLakhs + centage.total);

    // 5-Year Sewerage O&M (0.5% Civil + 2.5% E&M + flushing tankers + power of the pumps, 5%/yr escalation + 1% Cess + 18% GST)
    // Tankers: every flushing manhole once in so many days
    const flushLitres = ((sewerDesign && sewerDesign.flushingDetails) || []).reduce((t, f) => t + num(f.waterLitres, 0), 0);
    const flushIntervalDays = Design.flushDays(sewerDesign && sewerDesign.flushIntervalDays);
    const tankerTripsPerRound = Design.tankerTrips(flushLitres), tankerTripsPerYear = Math.ceil(tankerTripsPerRound * 365 / flushIntervalDays);
    // Power for the flow of the first year: what arrives at each station, lifted by the depth of its sewer and the heads above
    const baseStage = (design.stages || []).find((s) => s.key === 'base'), firstYear = baseStage ? num(baseStage.ratio, 1) : 1;
    const pumpKwh = Math.round((designedOption ? design.pumpingStations : []).reduce((s, x) =>
      s + 9.81 * num(x.avgLps, 0) * firstYear / 1000 * (num(x.depthM, 0) + PUMP_EXTRA_HEAD_M) / PUMP_EFFICIENCY * 8760, 0));
    const powerRate = rate('swPower');
    const yr1OmBaseL = r2(civilLakhs * REPAIR_CIVIL_PCT / 100 + emLakhs * REPAIR_EM_PCT / 100 + (tankerTripsPerYear * TANKER_TRIP + pumpKwh * powerRate) / 1e5);
    const omYears = [yr1OmBaseL];
    while (omYears.length < 5) omYears.push(r2(omYears[omYears.length - 1] * (1 + OM_RISE_PCT / 100)));
    const omSubL = r2(omYears.reduce((s, x) => s + x, 0));
    const om5YrTotalLakhs = r2(omSubL * (1 + (labourCessPct + gstPct) / 100));

    const grandTotalLakhs = r2(capitalLakhs + om5YrTotalLakhs);
    const grandTotalInr = Math.round(grandTotalLakhs * 1e5);
    const gstInr = Math.round(gstLakhs * 1e5);

    const estList = Array.from(estimatedDias).sort((a, b) => a - b).join(', ');
    const notes = estList ? [{
      en: `Rate for Ø${estList} mm is an ESTIMATE extended from the schedule's trend — replace it with the sanctioned SOR rate.`,
      hi: `Ø${estList} mm की दर अनुमानित है (दर-सूची के रुझान से) — इसकी जगह स्वीकृत SOR दर डालें।`
    }] : [];

    if (nextSizeUsed.size) {
      const list = Array.from(nextSizeUsed).map(([size, k]) => ({ size, k })), say = (at) => list.map(({ size, k }) => `${size} mm ${at(k)}`).join(', ');
      notes.push({
        en: `Sizes that the schedule does not have take the rate of the next larger one: ${say((k) => `(rate of Ø${k})`)}. Enter your own rate where you have one.`,
        hi: `जो व्यास दर-सूची में नहीं हैं, उन पर अगले बड़े व्यास की दर लगी है: ${say((k) => `(Ø${k} की दर)`)}। अपनी दर हो तो भरें।`.replace(/Laying/g, 'बिछाई')
      });
    }

    // Depths, drop and flushing manholes and connections come from the design: say so when it is missing or out of date
    const designState = !(sewerDesign && sewerDesign.earthworkBands) ? 'missing' : sewerDesign.outdated ? 'outdated' : 'current';
    if (designState === 'missing') {
      notes.unshift({
        en: 'NOT A FINAL COST: the sewer design has not been run, so excavation, manholes and house connections are rough guesses. Run the design first.',
        hi: 'यह अंतिम लागत नहीं है: सीवर का डिज़ाइन नहीं चला है, इसलिए खुदाई, मैनहोल और घर कनेक्शन मोटा अंदाज़ा हैं। पहले डिज़ाइन चलाएँ।'
      });
    } else if (designState === 'outdated') {
      notes.unshift({
        en: 'NOT A FINAL COST: the network or the zoning option was changed after the design. Run the sewer design again.',
        hi: 'यह अंतिम लागत नहीं है: डिज़ाइन के बाद नेटवर्क या ज़ोनिंग का विकल्प बदला है। सीवर का डिज़ाइन दोबारा चलाएँ।'
      });
    }

    // What the design could not do right is told with the cost, in the order of its weight
    const faults = [], some = (list) => `${list.slice(0, 6).join(', ')}${list.length > 6 ? ' …' : ''}`;
    if (designState !== 'missing') {
      const over = sewerDesign.undersizedLinks || [], cutOff = sewerDesign.undrained || [], sum = sewerDesign.checkSummary || {}, guessed = num(sewerDesign.assumedGl, 0);
      const hard = (sewerDesign.issueSummary || []).filter((x) => x.hard);
      if (cutOff.length) faults.push({
        en: `NOT A FINAL COST: ${cutOff.length} manhole(s) have no way to the outfall and were not designed: ${some(cutOff)}.`,
        hi: `यह अंतिम लागत नहीं है: ${cutOff.length} मैनहोल से निकास तक रास्ता नहीं है, उनका डिज़ाइन नहीं हुआ: ${some(cutOff)}।`
      });
      if (over.length) faults.push({
        en: `NOT A FINAL COST: the flow in ${over.length} sewer(s) is more than the largest size (Ø${over[0].diaMm} mm) carries: ${some(over.map((x) => x.label || x.linkId))}.`,
        hi: `यह अंतिम लागत नहीं है: ${over.length} सीवर में बहाव सबसे बड़े पाइप (Ø${over[0].diaMm} mm) की क्षमता से ज़्यादा है: ${some(over.map((x) => x.label || x.linkId))}।`
      });
      if (sum.failLinks > 0) faults.push({
        en: `NOT A FINAL COST: ${sum.failLinks} of ${sum.totalLinks} sewers fail the design checks: ${hard.map((x) => `${(FAULTS[x.code] || [x.code])[0]} ${x.count} (${some(x.labels)})`).join('; ')}.`,
        hi: `यह अंतिम लागत नहीं है: ${sum.totalLinks} में से ${sum.failLinks} सीवर डिज़ाइन की जाँच में फ़ेल हैं: ${hard.map((x) => `${(FAULTS[x.code] || [x.code, x.code])[1]} ${x.count} (${some(x.labels)})`).join('; ')}।`
      });
      if (guessed > 0) faults.push({
        en: `NOT A FINAL COST: ${guessed} manhole(s) carry one assumed ground level, since the drawing gave none. Enter the surveyed levels.`,
        hi: `यह अंतिम लागत नहीं है: ${guessed} मैनहोल पर एक ही माना हुआ GL लगा है, क्योंकि नक्शे में GL नहीं मिला। सर्वे के GL भरें।`
      });
      notes.splice(designState === 'outdated' ? 1 : 0, 0, ...faults);
    }

    // What the estimate takes for granted and what it leaves out
    const scope = [{
      en: 'NOT INCLUDED: sewage treatment plant, pumping out of ground water, barricading, shifting of poles and cables.',
      hi: 'शामिल नहीं: सीवेज ट्रीटमेंट प्लांट (STP), भूजल निकालना, बैरिकेडिंग, खंभे और केबल हटाना।'
    }];
    if (psCount) scope.push({
      en: `Each pumping station is a lump sum of Rs ${Math.round(spsUnitRate)}, whatever its flow and depth; its rising main is NOT INCLUDED. Replace it by a real estimate before the DPR is final.`,
      hi: `हर पंपिंग स्टेशन की ₹${(spsUnitRate / 1e5).toFixed(1)} लाख एकमुश्त रकम मानी है, बहाव और गहराई चाहे जितनी हो; उसकी rising main शामिल नहीं है। अंतिम DPR से पहले असली अनुमान डालें।`
    });
    if (bedding === 'none') scope.push({ en: 'Pipe bedding is NOT INCLUDED (project setting).', hi: 'पाइप की bedding शामिल नहीं है (प्रोजेक्ट की setting)।' });
    if (bedding === 'granular' && works.sewers.some((w) => Design.beddingClass('manual', w.dia, w.depth - w.dia / 1000, w.material) !== 'B')) scope.push({
      en: 'Granular bedding was chosen for all sewers; CPHEEO Table 3.23 asks for a concrete cradle under some of these.',
      hi: 'सभी सीवर पर granular bedding चुनी है, जबकि CPHEEO Table 3.23 इनमें से कुछ पर कंक्रीट की bedding माँगती है।'
    });
    if (works.sewers.some((w) => w.dwc)) scope.push({ en: 'Corrugated pipes are laid at the rate for concrete pipes.', hi: 'DWC पाइप बिछाने की दर RCC पाइप वाली ही मानी है।' });

    const scaleUnknown = Boolean(network && network.settings && network.settings.scaleUnknown);
    if (scaleUnknown) notes.unshift({
      en: 'NOT A FINAL COST: the drawing had no scale and none was given, so sewer lengths, slopes and costs are not true. Set the scale in Tab 2 first.',
      hi: 'यह अंतिम लागत नहीं है: नक्शे में स्केल नहीं था और दिया भी नहीं गया, इसलिए सीवर की लंबाई, ढलान और लागत सही नहीं हैं। पहले Tab ② में स्केल दें।'
    });

    return {
      notes, scope, designState, scaleUnknown, notFinal: designState !== 'current' || scaleUnknown || faults.length > 0,
      projectName: projName || (network && network.name) || 'Municipal Sewerage Scheme DPR',
      mhCount, drawnMh, betweenMh, dropMhCount, flushMhCount, houseConnQty, houseConnBasis, roadLenM, roadQty, roadByLength, roadPct,
      totalLenM: Math.round(totalLenM), totalLenKm: r2(totalLenM / 1000),
      psCount, pipeRows, excavRows, timberM2, bedding, bedRows, mhRows, totalExcavM3, pumpKwh,
      usedDias: Array.from(usedDias),
      stages: (sewerDesign && sewerDesign.stages) || [],
      flushingRoundLitres: flushLitres, flushIntervalDays, tankerTripsPerRound, tankerTripsPerYear,
      checkSummary: (sewerDesign && sewerDesign.checkSummary) || null,
      sor: {
        dropMhExtraRate, flushValveRate, timberRate, powerRate,
        spsUnitRate, houseConnRate, roadRate, gstPct, contingencyPct, labourCessPct
      },
      formJ: {
        civilLakhs, emLakhs, subTotalWorkLakhs, contingencyPct, contLakhs,
        netWorkLakhs, labourCessPct, labourCessLakhs, gstPct, gstLakhs,
        centage, capitalLakhs, yr1OmBaseL, omYears, omSubL, om5YrTotalLakhs, grandTotalLakhs
      },
      costs: {
        pipeCost, mhCost, excavCost, timberCost, bedCost, spsCivilCost, spsEmCost, spsCost,
        houseConnCost, roadCost, civilWorksInr, emWorksInr, subTotal,
        gstPct, gstInr,
        capitalCrores: r2(capitalLakhs / 100),
        om5YrCrores: r2(om5YrTotalLakhs / 100),
        grandTotalInr,
        grandTotalLakhs,
        grandTotalCrores: r2(grandTotalLakhs / 100)
      }
    };
  }

  function buildSewerDprXlsx(dpr) {
    if (!dpr || !Xlsx) return new Uint8Array();
    const c = dpr.costs, s = dpr.sor, fj = dpr.formJ;

    // Sheet 6: R_SOR_Rates (Editable Master UPJN Sewerage SOR — Referenced Live!)
    const sorRows = [
      { style: 1, cells: ['UPJN SEWERAGE MASTER SCHEDULE OF RATES (Editable — Yellow = Used in Project)'] },
      { style: 2, cells: ['SOR Code', 'Item Description', 'Unit', 'Rate (INR)', 'Used?'] }
    ];
    const sorRowOf = {};
    const addSor = (code, desc, unit, rate, used = true) => {
      sorRows.push({ style: used ? 4 : 0, cells: [code, desc, unit, rate, used ? 'YES' : 'NO'] });
      sorRowOf[code] = sorRows.length;
    };
    dpr.mhRows.forEach((m, i) => {
      addSor(`SW-MH${i + 1}`, `Circular Brick Manhole ${m.diaMm} mm dia, ${m.unitDepthM} m deep`, 'No.', m.rate, m.count > 0);
      addSor(`SW-MX${i + 1}`, 'Extra for every 1 m deeper (less when shallower)', 'm', m.extraPerM, m.count > 0);
    });
    addSor('SW-DRP',   'Vertical Drop Manhole Arrangement (>0.60m, CPHEEO Sec. 3.25)', 'No.', s.dropMhExtraRate, dpr.dropMhCount > 0);
    addSor('SW-FLS',   'Flushing Manhole Valve Arrangement (CPHEEO Sec. 3.29)',        'No.', s.flushValveRate, dpr.flushMhCount > 0);
    addSor('SW-HSC',   'House Sewer Connection with Inspection Chamber',              'No.', s.houseConnRate, true);
    addSor('SW-RD',    'Road Dismantling & Reinstatement (Sewer Trench)',             dpr.roadByLength ? 'Rmt' : 'Sqm', s.roadRate, true);
    addSor('SW-SPSC',  'Sewage Pumping Station — Civil Sump & Pump House (60%)',      'No.', Math.round(s.spsUnitRate * 0.60), dpr.psCount > 0);
    addSor('SW-SPSE',  'Sewage Pumping Station — E&M Pumps & Panels (40%), rising main not included', 'No.', Math.round(s.spsUnitRate * 0.40), dpr.psCount > 0);
    addSor('SW-GST',   'GST (%)', '%', s.gstPct, true);
    addSor('SW-CONT',  'Contingency (%) — UPJN Form-J', '%', s.contingencyPct, true);
    addSor('SW-CESS',  'Labour Welfare Cess (%)', '%', s.labourCessPct, true);
    dpr.excavRows.forEach((er, i) => {
      addSor(`SW-EX${i + 1}`, `Trench Excavation & Refilling, ${er.band} below ground`, 'Cum', er.rate, er.vol > 0);
    });
    addSor('SW-TIM', 'Open Timbering of Trenches deeper than 1.5 m', 'Sqm', s.timberRate, dpr.timberM2 > 0);
    dpr.bedRows.forEach((b) => addSor(`SW-B${b.cls}${b.slice + 1}`, `${BED_NAME[b.cls]}, ${b.band}`, 'Cum', b.rate));
    // Supply once for a size, laying by depth; or the user's own rate for both
    dpr.pipeRows.forEach((p) => {
      const kind = p.dwc ? 'DWC' : 'RCC', supply = p.slice < 0 ? `SW-P${p.dia}` : `SW-S${p.dia}-${kind}`, lay = `SW-L${p.dia}-${p.slice + 1}`;
      if (!sorRowOf[supply]) addSor(supply, p.slice < 0 ? `Supply, Laying, Jointing & Testing Ø${p.dia} mm Gravity Sewer (own rate)` : `Supply of Ø${p.dia} mm ${p.mat} Pipe`, 'Rmt', p.supply);
      if (p.slice >= 0 && !sorRowOf[lay]) addSor(lay, `Laying, Jointing & Testing Ø${p.dia} mm, ${p.band} deep`, 'Rmt', p.laying);
    });
    addSor('SW-TRIP', 'Sewer Tanker, one trip of 6,000 L', 'Trip', TANKER_TRIP, dpr.tankerTripsPerYear > 0);
    addSor('SW-KWH',  'Electricity for the pumps', 'kWh', s.powerRate, dpr.pumpKwh > 0);
    const sorRef = (code) => `'R_SOR_Rates'!$D$${sorRowOf[code]}`;

    // Sheet 3: Conduit_BOQ (100% live links to R_SOR_Rates)
    const pipeUse = dpr.pipeRows;
    const pipeSheet = [
      { style: 1, cells: ['GRAVITY SEWER CONDUIT BOQ (CPHEEO 2013 / UPJN)'] },
      { style: 2, cells: ['Dia (mm)', 'Material', 'Depth', 'Conduits', 'Length (Rmt)', 'Supply (INR/m)', 'Laying (INR/m)', 'Amount (INR)'] }
    ];
    pipeUse.forEach((r) => {
      const rn = pipeSheet.length + 1, kind = r.dwc ? 'DWC' : 'RCC';
      pipeSheet.push([r.dia, r.mat, r.band, r.count, r.lengthM, { f: sorRef(r.slice < 0 ? `SW-P${r.dia}` : `SW-S${r.dia}-${kind}`), v: r.supply },
        r.slice < 0 ? 0 : { f: sorRef(`SW-L${r.dia}-${r.slice + 1}`), v: r.laying }, { f: `ROUND(E${rn}*(F${rn}+G${rn}),0)`, v: r.amount }]);
    });
    if (!pipeUse.length) pipeSheet.push(['', 'No sewers', '', 0, 0, 0, 0, 0]);
    const pLast = pipeSheet.length;
    const pTotRow = pLast + 1;
    pipeSheet.push({ style: 6, cells: ['TOTAL', '', '', '', { f: `SUM(E3:E${pLast})`, v: r1(pipeUse.reduce((t, x) => t + x.lengthM, 0)) }, '', '', { f: `SUM(H3:H${pLast})`, v: c.pipeCost }] });

    (dpr.notes || []).forEach((n) => pipeSheet.push(['NOTE', n.en]));

    // Sheet 4: Earthwork_MH (trench, bedding, manholes, connections, roads, stations)
    const ewSheet = [
      { style: 1, cells: ['TRENCH EARTHWORK, BEDDING, MANHOLES, HOUSE CONNECTIONS, ROADS & SPS'] },
      { style: 2, cells: ['Sl.', 'Item Description', 'Qty', 'Unit', 'SOR Rate (INR)', 'Amount (INR)'] }
    ];
    const item = (sl, text, qty, unit, code, rate, amount) => {
      const rn = ewSheet.length + 1;
      ewSheet.push([sl, text, qty, unit, { f: sorRef(code), v: rate }, { f: `ROUND(C${rn}*E${rn},0)`, v: amount }]);
    };
    // Adds up the rows from `from` on; returns the row of the total
    const subTotal = (text, from, amount) => {
      const last = ewSheet.length;
      ewSheet.push({ style: 6, cells: ['', text, '', '', '', last >= from ? { f: `SUM(F${from}:F${last})`, v: amount } : 0] });
      return ewSheet.length;
    };
    let from = ewSheet.length + 1;
    dpr.excavRows.forEach((er, i) => item(`1.${i + 1}`, `Trench Excavation & Refilling, ${er.band} below ground`, er.vol, 'Cum', `SW-EX${i + 1}`, er.rate, er.amount));
    item(`1.${dpr.excavRows.length + 1}`, 'Open Timbering, trenches deeper than 1.5 m (upper 3 m)', dpr.timberM2, 'Sqm', 'SW-TIM', s.timberRate, c.timberCost);
    const exTotRow = subTotal('Sub-Total Trench Excavation & Timbering', from, c.excavCost);

    from = ewSheet.length + 1;
    dpr.bedRows.forEach((b, i) => item(`2.${i + 1}`, `${BED_NAME[b.cls]}, ${b.band}`, b.vol, 'Cum', `SW-B${b.cls}${b.slice + 1}`, b.rate, b.amount));
    const bedTotRow = subTotal(dpr.bedRows.length ? 'Sub-Total Pipe Bedding' : 'Pipe Bedding: not included', from, c.bedCost);

    from = ewSheet.length + 1;
    dpr.mhRows.forEach((m, i) => {
      if (!m.count) return;
      item(`3.${i + 1}`, `Circular Brick Manholes ${m.diaMm} mm dia, class of ${m.unitDepthM} m depth`, m.count, 'No.', `SW-MH${i + 1}`, m.rate, m.amount);
      item('', 'Extra depth of these over the class (less when negative)', m.extraM, 'm', `SW-MX${i + 1}`, m.extraPerM, m.extraAmount);
    });
    item('3.6', 'Vertical Drop Manhole Arrangements (>0.60m)', dpr.dropMhCount, 'No.', 'SW-DRP', s.dropMhExtraRate, dpr.dropMhCount * s.dropMhExtraRate);
    item('3.7', 'Flushing Manhole Valves (CPHEEO Table 3.16)', dpr.flushMhCount, 'No.', 'SW-FLS', s.flushValveRate, dpr.flushMhCount * s.flushValveRate);
    const mhTotRow = subTotal(`Sub-Total Manholes & Appurtenances${dpr.betweenMh ? ` (${dpr.drawnMh} on the plan + ${dpr.betweenMh} along long sewers)` : ''}`, from, c.mhCost);

    const hscRow = ewSheet.length + 1;
    ewSheet.push(['4.1', `House Sewer Connections with Inspection Chambers (${dpr.houseConnBasis})`, dpr.houseConnQty, 'No.', { f: sorRef('SW-HSC'), v: s.houseConnRate }, { f: `ROUND(C${hscRow}*E${hscRow},0)`, v: c.houseConnCost }]);
    const rdRow = ewSheet.length + 1;
    ewSheet.push(['5.1', `Road Dismantling & Reinstatement (${dpr.roadPct}% paved${dpr.roadByLength ? '' : ', width of the trench at the top'})`, dpr.roadQty, dpr.roadByLength ? 'Rmt' : 'Sqm', { f: sorRef('SW-RD'), v: s.roadRate }, { f: `ROUND(C${rdRow}*E${rdRow},0)`, v: c.roadCost }]);
    const spsCivRow = ewSheet.length + 1;
    ewSheet.push(['6.1', 'Sewage Pumping Stations (SPS) — Civil Works', dpr.psCount, 'No.', { f: sorRef('SW-SPSC'), v: Math.round(s.spsUnitRate * 0.60) }, { f: `ROUND(C${spsCivRow}*E${spsCivRow},0)`, v: c.spsCivilCost }]);
    const spsEmRow = ewSheet.length + 1;
    ewSheet.push(['6.2', 'Sewage Pumping Stations (SPS) — E&M Works', dpr.psCount, 'No.', { f: sorRef('SW-SPSE'), v: Math.round(s.spsUnitRate * 0.40) }, { f: `ROUND(C${spsEmRow}*E${spsEmRow},0)`, v: c.spsEmCost }]);

    // Sheet 2: Abstract_Summary (Combined Sewerage Abstract — 100% live cross-sheet links)
    const absSheet = [
      { style: 1, cells: [`SEWERAGE GENERAL ABSTRACT OF COST (UPJN / AMRUT 2.0) — ${dpr.projectName}`] },
      { style: 2, cells: ['Sl.', 'Component Head', 'Ref. Sheet', 'Amount (INR)', 'Amount (₹ Lakhs)'] },
      { style: 3, cells: ['A', 'CIVIL WORKS', '', '', ''] }
    ];
    const head = (no, text, sheet, cell, amount) => {
      const rn = absSheet.length + 1;
      absSheet.push([no, text, sheet, { f: `'${sheet}'!${cell}`, v: amount }, { f: `ROUND(D${rn}/100000,2)`, v: r2(amount / 1e5) }]);
      return rn;
    };
    head(1, 'Gravity Sewer Conduits (Supply, Laying & Testing)', 'Conduit_BOQ', `H${pTotRow}`, c.pipeCost);
    head(2, `Trench Excavation & Timbering (${dpr.totalExcavM3} Cum)`, 'Earthwork_MH', `F${exTotRow}`, c.excavCost);
    head(3, 'Pipe Bedding', 'Earthwork_MH', `F${bedTotRow}`, c.bedCost);
    head(4, `Manholes (${dpr.mhCount} Nos, ${dpr.dropMhCount} Drop, ${dpr.flushMhCount} Flush)`, 'Earthwork_MH', `F${mhTotRow}`, c.mhCost);
    head(5, `House Sewer Connections (${dpr.houseConnQty} Nos)`, 'Earthwork_MH', `F${hscRow}`, c.houseConnCost);
    head(6, 'Road Dismantling & Reinstatement', 'Earthwork_MH', `F${rdRow}`, c.roadCost);
    const civLast = head(7, `Sewage Pumping Stations — Civil (${dpr.psCount} Nos)`, 'Earthwork_MH', `F${spsCivRow}`, c.spsCivilCost);
    const civRow = civLast + 1;
    absSheet.push({ style: 6, cells: ['', 'TOTAL PART A — CIVIL WORKS', '', { f: `SUM(D4:D${civLast})`, v: c.civilWorksInr }, { f: `ROUND(SUM(E4:E${civLast}),2)`, v: fj.civilLakhs }] });
    absSheet.push({ style: 3, cells: ['B', 'ELECTRO-MECHANICAL (E&M) WORKS', '', '', ''] });
    const emRow = head(1, `Sewage Pumping Stations — E&M (${dpr.psCount} Nos)`, 'Earthwork_MH', `F${spsEmRow}`, c.spsEmCost);
    absSheet.push({ style: 6, cells: ['', 'TOTAL WORKS (PART A + PART B)', '', { f: `D${civRow}+D${emRow}`, v: c.subTotal }, { f: `ROUND(E${civRow}+E${emRow},2)`, v: fj.subTotalWorkLakhs }] });
    absSheet.push({ style: 6, cells: ['', 'GRAND TOTAL SEWER DPR (WITH CENTAGE, GST & 5-YR O&M)', 'Form_J_Sewer', { f: `ROUND('Form_J_Sewer'!E17*100000,0)`, v: c.grandTotalInr }, { f: `'Form_J_Sewer'!E17`, v: fj.grandTotalLakhs }] });

    // Sheet 6: O&M of five years
    const omSheet = [
      { style: 1, cells: ['OPERATION & MAINTENANCE, 5 YEARS (₹ Lakhs)'] },
      { style: 2, cells: ['Sl.', 'Item', 'Qty / Base', 'Rate', 'Unit'] },
      [1, 'Repairs of civil works', { f: `'Abstract_Summary'!E${civRow}`, v: fj.civilLakhs }, REPAIR_CIVIL_PCT, '% of ₹ Lakhs a year'],
      [2, 'Repairs of E&M works', { f: `'Abstract_Summary'!E${emRow}`, v: fj.emLakhs }, REPAIR_EM_PCT, '% of ₹ Lakhs a year'],
      [3, `Flushing tankers, every manhole once in ${dpr.flushIntervalDays} days`, dpr.tankerTripsPerYear, { f: sorRef('SW-TRIP'), v: TANKER_TRIP }, 'INR a trip, trips a year'],
      [4, 'Power of the pumps at the flow of the first year', dpr.pumpKwh, { f: sorRef('SW-KWH'), v: s.powerRate }, 'INR a kWh, kWh a year'],
      [5, 'Rise every year', '', OM_RISE_PCT, '%'],
      { style: 3, cells: ['', 'Year', 'Amount (₹ Lakhs)', '', ''] }
    ];
    fj.omYears.forEach((v, i) => omSheet.push(['', `Year ${i + 1}`, { f: i ? `ROUND(C${omSheet.length}*(1+D7/100),2)` : 'ROUND(C3*D3/100+C4*D4/100+(C5*D5+C6*D6)/100000,2)', v }, '', '']));
    omSheet.push({ style: 6, cells: ['', 'TOTAL OF 5 YEARS (before cess and GST)', { f: 'ROUND(SUM(C9:C13),2)', v: fj.omSubL }, '', ''] });

    (dpr.notes || []).concat(dpr.scope || []).forEach((n) => absSheet.push(['', `NOTE: ${n.en}`]));

    // Sheet 1: Form_J_Sewer (Official UPJN Sewerage Form-J Comprehensive in ₹ Lakhs)
    const formJSheet = [
      { style: 1, cells: [`FORM-"J" (SEWERAGE COMPREHENSIVE) — ${dpr.projectName} (₹ Lakhs)`] },
      { style: 3, cells: ['', 'AMRUT 2.0 Funding Share Ratios ->', '', '', 'Total (₹L)', 0.25, 0.67, 0.08] },
      { style: 2, cells: ['Sl.', 'Description', 'Base (₹ Lakhs)', 'Rate %', 'Total (₹ Lakhs)', 'Central (25%)', 'State (67%)', 'ULB (8%)'] },
      [1, 'Total Cost of Civil Works', { f: `'Abstract_Summary'!E${civRow}`, v: fj.civilLakhs }, '100%', { f: 'ROUND(C4,2)', v: fj.civilLakhs }, { f: 'ROUND(E4*$F$2,2)', v: r2(fj.civilLakhs * 0.25) }, { f: 'ROUND(E4*$G$2,2)', v: r2(fj.civilLakhs * 0.67) }, { f: 'ROUND(E4*$H$2,2)', v: r2(fj.civilLakhs * 0.08) }],
      [2, 'Total Cost of E&M Works (SPS)', { f: `'Abstract_Summary'!E${emRow}`, v: fj.emLakhs }, '100%', { f: 'ROUND(C5,2)', v: fj.emLakhs }, { f: 'ROUND(E5*$F$2,2)', v: r2(fj.emLakhs * 0.25) }, { f: 'ROUND(E5*$G$2,2)', v: r2(fj.emLakhs * 0.67) }, { f: 'ROUND(E5*$H$2,2)', v: r2(fj.emLakhs * 0.08) }],
      { style: 6, cells: [3, 'Sub-Total Works (1 + 2)', '', '', { f: 'ROUND(E4+E5,2)', v: fj.subTotalWorkLakhs }, { f: 'ROUND(F4+F5,2)', v: r2(fj.subTotalWorkLakhs * 0.25) }, { f: 'ROUND(G4+G5,2)', v: r2(fj.subTotalWorkLakhs * 0.67) }, { f: 'ROUND(H4+H5,2)', v: r2(fj.subTotalWorkLakhs * 0.08) }] },
      [4, 'Add Contingency (UPJN Form-J)', { f: 'E6', v: fj.subTotalWorkLakhs }, { f: sorRef('SW-CONT'), v: fj.contingencyPct }, { f: 'ROUND(C7*D7/100,2)', v: fj.contLakhs }, { f: 'ROUND(E7*$F$2,2)', v: r2(fj.contLakhs * 0.25) }, { f: 'ROUND(E7*$G$2,2)', v: r2(fj.contLakhs * 0.67) }, { f: 'ROUND(E7*$H$2,2)', v: r2(fj.contLakhs * 0.08) }],
      { style: 6, cells: [5, 'Net Works Cost (3 + 4)', '', '', { f: 'ROUND(E6+E7,2)', v: fj.netWorkLakhs }, { f: 'ROUND(F6+F7,2)', v: r2(fj.netWorkLakhs * 0.25) }, { f: 'ROUND(G6+G7,2)', v: r2(fj.netWorkLakhs * 0.67) }, { f: 'ROUND(H6+H7,2)', v: r2(fj.netWorkLakhs * 0.08) }] },
      [6, 'Labour Welfare Cess @ 1%', { f: 'E8', v: fj.netWorkLakhs }, { f: sorRef('SW-CESS'), v: fj.labourCessPct }, { f: 'ROUND(C9*D9/100,2)', v: fj.labourCessLakhs }, { f: 'ROUND(E9*$F$2,2)', v: r2(fj.labourCessLakhs * 0.25) }, { f: 'ROUND(E9*$G$2,2)', v: r2(fj.labourCessLakhs * 0.67) }, { f: 'ROUND(E9*$H$2,2)', v: r2(fj.labourCessLakhs * 0.08) }],
      [7, 'Goods & Services Tax (GST)', { f: 'E8', v: fj.netWorkLakhs }, { f: sorRef('SW-GST'), v: fj.gstPct }, { f: 'ROUND(C10*D10/100,2)', v: fj.gstLakhs }, { f: 'ROUND(E10*$F$2,2)', v: r2(fj.gstLakhs * 0.25) }, { f: 'ROUND(E10*$G$2,2)', v: r2(fj.gstLakhs * 0.67) }, { f: 'ROUND(E10*$H$2,2)', v: r2(fj.gstLakhs * 0.08) }],
      ['8a', 'UPJN Centage Slab-1 (<= ₹25 Cr @ 10%)', { f: 'MIN(E8,2500)', v: r2(Math.min(fj.netWorkLakhs, 2500)) }, 10, { f: 'ROUND(C11*D11/100,2)', v: fj.centage.s1 }, 0, { f: 'E11', v: fj.centage.s1 }, 0],
      ['8b', 'UPJN Centage Slab-2 (₹25–50 Cr @ 8%)', { f: 'MAX(0,MIN(E8-2500,2500))', v: r2(Math.max(0, Math.min(fj.netWorkLakhs - 2500, 2500))) }, 8, { f: 'ROUND(C12*D12/100,2)', v: fj.centage.s2 }, 0, { f: 'E12', v: fj.centage.s2 }, 0],
      ['8c', 'UPJN Centage Slab-3 (₹50–100 Cr @ 7%)', { f: 'MAX(0,MIN(E8-5000,5000))', v: r2(Math.max(0, Math.min(fj.netWorkLakhs - 5000, 5000))) }, 7, { f: 'ROUND(C13*D13/100,2)', v: fj.centage.s3 }, 0, { f: 'E13', v: fj.centage.s3 }, 0],
      ['8d', 'UPJN Centage Slab-4 (> ₹100 Cr @ 5%)', { f: 'MAX(0,E8-10000)', v: r2(Math.max(0, fj.netWorkLakhs - 10000)) }, 5, { f: 'ROUND(C14*D14/100,2)', v: fj.centage.s4 }, 0, { f: 'E14', v: fj.centage.s4 }, 0],
      { style: 6, cells: [9, 'TOTAL CAPITAL COST (Incl. Cess, GST & Centage)', '', '', { f: 'ROUND(E8+E9+E10+SUM(E11:E14),2)', v: fj.capitalLakhs }, { f: 'ROUND(F8+F9+F10,2)', v: r2((fj.netWorkLakhs + fj.labourCessLakhs + fj.gstLakhs) * 0.25) }, { f: 'ROUND(G8+G9+G10+SUM(G11:G14),2)', v: r2((fj.netWorkLakhs + fj.labourCessLakhs + fj.gstLakhs) * 0.67 + fj.centage.total) }, { f: 'ROUND(H8+H9+H10,2)', v: r2((fj.netWorkLakhs + fj.labourCessLakhs + fj.gstLakhs) * 0.08) }] },
      [10, '5-Year Comprehensive Sewerage O&M (5%/yr + Cess + GST)', { f: `'OM_5yr'!C14`, v: fj.omSubL }, `${fj.gstPct + fj.labourCessPct}%`, { f: `ROUND(C16*(1+(${sorRef('SW-CESS')}+${sorRef('SW-GST')})/100),2)`, v: fj.om5YrTotalLakhs }, 0, { f: 'E16', v: fj.om5YrTotalLakhs }, 0],
      { style: 6, cells: ['', 'GRAND TOTAL SEWERAGE DPR COST (₹ Lakhs)', '', '', { f: 'ROUND(E15+E16,2)', v: fj.grandTotalLakhs }, { f: 'ROUND(F15+F16,2)', v: r2((fj.netWorkLakhs + fj.labourCessLakhs + fj.gstLakhs) * 0.25) }, { f: 'ROUND(G15+G16,2)', v: r2((fj.netWorkLakhs + fj.labourCessLakhs + fj.gstLakhs) * 0.67 + fj.centage.total + fj.om5YrTotalLakhs) }, { f: 'ROUND(H15+H16,2)', v: r2((fj.netWorkLakhs + fj.labourCessLakhs + fj.gstLakhs) * 0.08) }] }
    ];

    // Sheet 5: Stage_Check (Base / +15 / +30 yr + CPHEEO Table 3.16 Flushing & Compliance Tally)
    const cs = dpr.checkSummary || { totalLinks: 0, passLinks: 0, failLinks: 0, flushingCount: dpr.flushMhCount, dropManholeCount: dpr.dropMhCount, deepOver6mCount: 0, overProjectDepthCount: 0 };
    const stageSheet = [
      { style: 1, cells: ['CPHEEO 2013 STAGE-WISE HYDRAULIC VERIFICATION & COMPLIANCE SUMMARY'] },
      { style: 2, cells: ['Stage', 'Year', 'Peak Q (L/s)', 'Avg MLD', 'Min Vel of sewers not flushed (m/s)', 'Max d/D', 'Status'] },
      ...dpr.stages.map((st) => [st.label, st.year, st.peakLps, st.avgMld, st.minVelMs, st.maxFillRatio, st.pass ? 'PASS' : st.fillOk ? `FLUSH ${st.slowCount} MORE` : 'CHECK']),
      { style: 3, cells: ['CPHEEO 2013 COMPLIANCE & FLUSHING SUMMARY', 'Value', 'Reference', '', '', '', ''] },
      ['Total Conduits Checked / Passed / Failed', `${cs.totalLinks} / ${cs.passLinks} / ${cs.failLinks}`, 'CPHEEO Sec. 3.15–3.71'],
      ['Drop Manholes (> 0.60 m invert drop)', cs.dropManholeCount, 'CPHEEO Sec. 3.25'],
      ['Flushing Manholes (head of each slow run)', cs.flushingCount, 'CPHEEO Sec. 3.29, Table 3.16'],
      ['Flushing Water for One Round (L)', dpr.flushingRoundLitres, 'CPHEEO Table 3.16'],
      ['Days Between Two Rounds (project setting)', dpr.flushIntervalDays, 'Set by the user'],
      ['6,000 L Sewer Tanker Trips / Year', dpr.tankerTripsPerYear, 'CPHEEO Sec. 3.29'],
      ['Conduits Deeper than 6.0 m (Justify in DPR)', cs.deepOver6mCount, 'CPHEEO Table 3.15'],
      ['Conduits Deeper than Project Limit (SPS Req.)', cs.overProjectDepthCount, 'No Lift Stations Rule']
    ];

    return Xlsx.buildWorkbook(settleFormulas([
      { name: 'Form_J_Sewer',     colWidths: [7, 46, 15, 10, 15, 14, 14, 12], rows: formJSheet },
      { name: 'Abstract_Summary', colWidths: [6, 48, 16, 16, 16], rows: absSheet },
      { name: 'Conduit_BOQ',      colWidths: [10, 16, 12, 10, 14, 14, 14, 16], rows: pipeSheet },
      { name: 'Earthwork_MH',     colWidths: [7, 48, 12, 8, 14, 16], rows: ewSheet },
      { name: 'Stage_Check',      colWidths: [38, 14, 24, 12, 14, 10, 10], rows: stageSheet },
      { name: 'OM_5yr',           colWidths: [6, 52, 16, 12, 26], rows: omSheet },
      { name: 'R_SOR_Rates',      colWidths: [12, 54, 8, 14, 9], rows: sorRows }
    ]));
  }

  return { computeSewerDpr, buildSewerDprXlsx };
});
