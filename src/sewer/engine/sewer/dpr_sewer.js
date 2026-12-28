/**
 * WaterLite v3.0 — Authentic UPJN / AMRUT 2.0 Gravity Sewer Live-Formula DPR Generator (6 Linked Sheets)
 * Sheets (100% Live Excel Formulas — Zero Hardcoded Totals):
 *   1. Form_J_Sewer     — Official UPJN Comprehensive Form-J (Civil + SPS E&M, 4-Slab Centage, 5-Yr O&M, 25/67/8% Split)
 *   2. Abstract_Summary — Combined Sewerage Abstract linked live to Conduit_BOQ, Earthwork_MH & Form_J_Sewer
 *   3. Conduit_BOQ      — Gravity Sewer Conduits (Supply + Laying/Testing, linked live to R_SOR_Rates)
 *   4. Earthwork_MH     — 5 Depth-Band Excavation & Shoring, Manholes, Drop/Flushing MHs, House Conn., Roads & SPS
 *   5. Stage_Check      — Base/+15/+30 yr Hydraulic Verification + CPHEEO Table 3.16 Flushing Tanker & Compliance Checks
 *   6. R_SOR_Rates      — Master Editable UPJN Sewerage SOR Sheet (Yellow-Highlighted Used Items, Referenced Live)
 */
(function (root, factory) {
  const Xlsx = (root.WL && root.WL.Xlsx) || (typeof require === 'function' ? require('../../io/xlsx_builder.js') : null);
  const Design = (root.WL && root.WL.SewerDesign) || (typeof require === 'function' ? require('./design.js') : null);
  const api = factory(Xlsx, Design);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.SewerDpr = api;
})(typeof self !== 'undefined' ? self : this, function (Xlsx, Design) {
  'use strict';

  const num = (v, f = 0) => (Number.isFinite(Number(v)) ? Number(v) : f);
  const r2 = (v) => { const x = Number(v || 0); return Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-7) / 100; }; // halves upwards, as Excel rounds
  const r1 = (v) => Number(Number(v || 0).toFixed(1));

  // Depth-band excavation + shoring/dewatering multipliers (UPJN Sewerage SOR)
  const EXCAV_BAND_MULT = {
    '0-1.5m': 1.00,
    '1.5-3.0m': 1.35,
    '3.0-4.5m': 1.85,
    '4.5-6.0m': 2.45,
    '>6.0m': 3.20
  };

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
    const sor = sorInput || {};
    const rates = sor.sewerRates || {
      150: 1150, 200: 1480, 250: 1950, 300: 2550, 350: 3150,
      400: 3900, 450: 4650, 500: 5500, 600: 7100, 750: 9800, 900: 12900
    };
    const estimatedDias = new Set();
    const rateFor = (d) => {
      const ks = Object.keys(rates).map(Number).sort((a, b) => a - b);
      for (let i = 0; i < ks.length; i++) if (d <= ks[i]) return num(rates[ks[i]], 2500);
      // Larger than the schedule: extend the trend of its two largest sizes instead of charging the largest rate
      const d2 = ks[ks.length - 1], d1 = ks[ks.length - 2];
      const v2 = num(rates[d2], 12900), v1 = num(rates[d1], v2);
      estimatedDias.add(d);
      return Math.round(v2 * Math.pow(d / d2, v1 > 0 && v2 > v1 ? Math.log(v2 / v1) / Math.log(d2 / d1) : 1.5));
    };

    const byDia = new Map();
    const usedDias = new Set();
    let totalLenM = 0;
    ((network && network.links) || []).forEach((l) => {
      if (l.status === 'closed') return; // not laid
      const d = Math.round(num(l.diameter, 200));
      const len = Math.max(1, num(l.length, 30));
      totalLenM += len;
      usedDias.add(d);
      if (!byDia.has(d)) byDia.set(d, { dia: d, mat: l.material || 'RCC NP3', count: 0, lengthM: 0, rate: rateFor(d) });
      const r = byDia.get(d);
      r.count++;
      r.lengthM += len;
    });
    const pipeRows = Array.from(byDia.values()).sort((a, b) => a.dia - b.dia).map((r) => ({
      ...r, lengthM: r1(r.lengthM), amount: Math.round(r1(r.lengthM) * r.rate)
    }));

    // Manholes of the network, and those needed along sewers longer than the greatest spacing (30 m, CPHEEO Table 3.31)
    const drawnMh = ((network && network.nodes) || []).filter((n) => n.type === 'junction').length;
    const betweenMh = sewerDesign && Number.isFinite(sewerDesign.betweenManholes)
      ? sewerDesign.betweenManholes
      : ((network && network.links) || []).reduce((s, l) => s + (l.isTrunk || l.status === 'closed' ? 0 : Math.max(0, Math.ceil((num(l.length, 30) - 0.5) / 30) - 1)), 0);
    const mhCount = drawnMh + betweenMh;
    const dropMhCount = (sewerDesign && sewerDesign.dropManholes) ? sewerDesign.dropManholes.length : 0;
    const flushMhCount = (sewerDesign && sewerDesign.flushingDetails) ? sewerDesign.flushingDetails.length : 0;
    const pipeCost = pipeRows.reduce((s, r) => s + r.amount, 0);

    const mhUnitRate = num(sor.mhUnitRate, 42000);
    const dropMhExtraRate = 18500;
    const flushValveRate = 14500;
    const mhCost = mhCount * mhUnitRate + dropMhCount * dropMhExtraRate + flushMhCount * flushValveRate;

    const baseExcavRate = num(sor.excavRateM3, 285);
    const bands = (sewerDesign && sewerDesign.earthworkBands) || {
      '0-1.5m': r1(totalLenM * 1.1), '1.5-3.0m': r1(totalLenM * 0.9), '3.0-4.5m': 0, '4.5-6.0m': 0, '>6.0m': 0
    };
    const excavRows = Object.entries(EXCAV_BAND_MULT).map(([band, mult]) => {
      const vol = r1(num(bands[band], 0));
      const rate = Math.round(baseExcavRate * mult);
      return { band, vol, rate, amount: Math.round(vol * rate) };
    });
    const totalExcavM3 = Math.round(excavRows.reduce((s, r) => s + r.vol, 0));
    const excavCost = excavRows.reduce((s, r) => s + r.amount, 0);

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
    const houseConnRate = num(sor.sewerHscRate, 5500);
    const houseConnCost = houseConnQty * houseConnRate;

    const roadLenM = Math.round(totalLenM * 0.70);
    const roadRate = num(sor.roadRestorePerM, 640);
    const roadCost = Math.round(roadLenM * roadRate);

    const civilWorksInr = pipeCost + mhCost + excavCost + spsCivilCost + houseConnCost + roadCost;
    const emWorksInr = spsEmCost;
    const subTotal = civilWorksInr + emWorksInr;

    // Official UPJN Form-J Comprehensive Financial Summary (₹ Lakhs)
    // As the abstract adds it: the heads rounded one by one
    const civilLakhs = r2([pipeCost, excavCost, mhCost, houseConnCost, roadCost, spsCivilCost].reduce((t, x) => t + r2(x / 1e5), 0));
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

    // 5-Year Sewerage O&M (0.5% Civil + 2.5% E&M + Flushing Tanker O&M, 5%/yr escalation + 1% Cess + 18% GST)
    // Tankers: every flushing manhole once in so many days
    const flushLitres = ((sewerDesign && sewerDesign.flushingDetails) || []).reduce((t, f) => t + num(f.waterLitres, 0), 0);
    const flushIntervalDays = Design.flushDays(sewerDesign && sewerDesign.flushIntervalDays);
    const tankerTripsPerRound = Design.tankerTrips(flushLitres), tankerTripsPerYear = Math.ceil(tankerTripsPerRound * 365 / flushIntervalDays);
    const yr1OmBaseL = r2(civilLakhs * 0.005 + emLakhs * 0.025 + (tankerTripsPerYear * 1200) / 1e5);
    let omSubL = 0, cur = yr1OmBaseL;
    for (let y = 0; y < 5; y++) { omSubL = r2(omSubL + cur); cur = r2(cur * 1.05); }
    const om5YrTotalLakhs = r2(omSubL * (1 + (labourCessPct + gstPct) / 100));

    const grandTotalLakhs = r2(capitalLakhs + om5YrTotalLakhs);
    const grandTotalInr = Math.round(grandTotalLakhs * 1e5);
    const gstInr = Math.round(gstLakhs * 1e5);

    const estList = Array.from(estimatedDias).sort((a, b) => a - b).join(', ');
    const notes = estList ? [{
      en: `Rate for Ø${estList} mm is an ESTIMATE extended from the schedule's trend — replace it with the sanctioned SOR rate.`,
      hi: `Ø${estList} mm की दर अनुमानित है (दर-सूची के रुझान से) — इसकी जगह स्वीकृत SOR दर डालें।`
    }] : [];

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

    const scaleUnknown = Boolean(network && network.settings && network.settings.scaleUnknown);
    if (scaleUnknown) notes.unshift({
      en: 'NOT A FINAL COST: the drawing had no scale and none was given, so sewer lengths, slopes and costs are not true. Set the scale in Tab 2 first.',
      hi: 'यह अंतिम लागत नहीं है: नक्शे में स्केल नहीं था और दिया भी नहीं गया, इसलिए सीवर की लंबाई, ढलान और लागत सही नहीं हैं। पहले Tab ② में स्केल दें।'
    });

    return {
      notes, designState, scaleUnknown, notFinal: designState !== 'current' || scaleUnknown || faults.length > 0,
      projectName: projName || (network && network.name) || 'Municipal Sewerage Scheme DPR',
      mhCount, drawnMh, betweenMh, dropMhCount, flushMhCount, houseConnQty, houseConnBasis, roadLenM,
      totalLenM: Math.round(totalLenM), totalLenKm: r2(totalLenM / 1000),
      psCount, pipeRows, excavRows, earthworkBands: bands, totalExcavM3,
      usedDias: Array.from(usedDias),
      stages: (sewerDesign && sewerDesign.stages) || [],
      flushingRoundLitres: flushLitres, flushIntervalDays, tankerTripsPerRound, tankerTripsPerYear,
      checkSummary: (sewerDesign && sewerDesign.checkSummary) || null,
      sor: {
        mhUnitRate, dropMhExtraRate, flushValveRate, baseExcavRate,
        spsUnitRate, houseConnRate, roadRate, gstPct, contingencyPct, labourCessPct, rates
      },
      formJ: {
        civilLakhs, emLakhs, subTotalWorkLakhs, contingencyPct, contLakhs,
        netWorkLakhs, labourCessPct, labourCessLakhs, gstPct, gstLakhs,
        centage, capitalLakhs, yr1OmBaseL, omSubL, om5YrTotalLakhs, grandTotalLakhs
      },
      costs: {
        pipeCost, mhCost, excavCost, spsCivilCost, spsEmCost, spsCost,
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
    addSor('SW-MH',    'Brick / RCC Circular Manhole (Complete with Frame & Cover)', 'No.', s.mhUnitRate, true);
    addSor('SW-DRP',   'Vertical Drop Manhole Arrangement (>0.60m, CPHEEO Sec. 3.25)', 'No.', s.dropMhExtraRate, dpr.dropMhCount > 0);
    addSor('SW-FLS',   'Flushing Manhole Valve Arrangement (CPHEEO Sec. 3.29)',        'No.', s.flushValveRate, dpr.flushMhCount > 0);
    addSor('SW-HSC',   'House Sewer Connection with Inspection Chamber',              'No.', s.houseConnRate, true);
    addSor('SW-RD',    'Road Dismantling & Reinstatement (Sewer Trench)',             'Rmt', s.roadRate, true);
    addSor('SW-SPSC',  'Sewage Pumping Station — Civil Sump & Pump House (60%)',      'No.', Math.round(s.spsUnitRate * 0.60), dpr.psCount > 0);
    addSor('SW-SPSE',  'Sewage Pumping Station — E&M Pumps, Panels & Rising Main (40%)', 'No.', Math.round(s.spsUnitRate * 0.40), dpr.psCount > 0);
    addSor('SW-GST',   'GST (%)', '%', s.gstPct, true);
    addSor('SW-CONT',  'Contingency (%) — UPJN Form-J', '%', s.contingencyPct, true);
    addSor('SW-CESS',  'Labour Welfare Cess (%)', '%', s.labourCessPct, true);
    dpr.excavRows.forEach((er, i) => {
      addSor(`SW-EX${i + 1}`, `Trench Excavation, Shoring & Dewatering (${er.band})`, 'Cum', er.rate, er.vol > 0);
    });
    const rowRate = new Map(dpr.pipeRows.map((r) => [r.dia, r.rate]));
    const allDias = Array.from(new Set([150, 200, 250, 300, 350, 400, 450, 500, 600, 750, 900, ...rowRate.keys()])).sort((a, b) => a - b);
    allDias.forEach((d) => {
      const used = dpr.usedDias.includes(d);
      addSor(`SW-P${d}`, `Supply, Laying, Jointing & Testing Ø${d} mm Gravity Sewer`, 'Rmt', rowRate.get(d) || s.rates[d] || 2500, used);
    });
    const sorRef = (code) => `'R_SOR_Rates'!$D$${sorRowOf[code]}`;

    // Sheet 3: Conduit_BOQ (100% live links to R_SOR_Rates)
    const pipeUse = dpr.pipeRows.length ? dpr.pipeRows : [{ dia: 200, mat: 'RCC NP3', count: 0, lengthM: 0, rate: s.rates[200] || 1480, amount: 0 }];
    const pipeSheet = [
      { style: 1, cells: ['GRAVITY SEWER CONDUIT BOQ (CPHEEO 2013 / UPJN)'] },
      { style: 2, cells: ['Dia (mm)', 'Material', 'Conduits', 'Length (Rmt)', 'SOR Rate (INR)', 'Amount (INR)'] }
    ];
    pipeUse.forEach((r, i) => {
      const rn = 3 + i;
      const code = sorRowOf[`SW-P${r.dia}`] ? `SW-P${r.dia}` : 'SW-P200';
      pipeSheet.push([r.dia, r.mat, r.count, r.lengthM, { f: sorRef(code), v: r.rate }, { f: `ROUND(D${rn}*E${rn},0)`, v: r.amount }]);
    });
    const pLast = 2 + pipeUse.length;
    const pTotRow = pLast + 1;
    pipeSheet.push({ style: 6, cells: ['TOTAL', '', '', { f: `SUM(D3:D${pLast})`, v: dpr.totalLenM }, '', { f: `SUM(F3:F${pLast})`, v: c.pipeCost }] });

    (dpr.notes || []).forEach((n) => pipeSheet.push(['NOTE', n.en]));

    // Sheet 4: Earthwork_MH (5-Band Excavation, Manholes, Drop/Flush, HSC, Roads, SPS Civil & E&M)
    const ewSheet = [
      { style: 1, cells: ['TRENCH EARTHWORK (5 DEPTH BANDS), MANHOLES, HOUSE CONNECTIONS, ROADS & SPS'] },
      { style: 2, cells: ['Sl.', 'Item Description', 'Qty', 'Unit', 'SOR Rate (INR)', 'Amount (INR)'] }
    ];
    const exStart = 3;
    dpr.excavRows.forEach((er, i) => {
      const rn = ewSheet.length + 1;
      ewSheet.push([`1.${i + 1}`, `Trench Excavation, Shoring & Backfilling (${er.band})`, er.vol, 'Cum', { f: sorRef(`SW-EX${i + 1}`), v: er.rate }, { f: `ROUND(C${rn}*E${rn},0)`, v: er.amount }]);
    });
    const exEnd = ewSheet.length;
    const exTotRow = ewSheet.length + 1;
    ewSheet.push({ style: 6, cells: ['', 'Sub-Total Trench Excavation & Shoring', { f: `SUM(C${exStart}:C${exEnd})`, v: dpr.totalExcavM3 }, 'Cum', '', { f: `SUM(F${exStart}:F${exEnd})`, v: c.excavCost }] });

    const mhStart = ewSheet.length + 1;
    ewSheet.push(['2.1', `Brick / RCC Circular Manholes${dpr.betweenMh ? ` (${dpr.drawnMh} on the plan + ${dpr.betweenMh} along long sewers)` : ''}`, dpr.mhCount, 'No.', { f: sorRef('SW-MH'), v: s.mhUnitRate }, { f: `ROUND(C${mhStart}*E${mhStart},0)`, v: dpr.mhCount * s.mhUnitRate }]);
    ewSheet.push(['2.2', 'Vertical Drop Manhole Arrangements (>0.60m)', dpr.dropMhCount, 'No.', { f: sorRef('SW-DRP'), v: s.dropMhExtraRate }, { f: `ROUND(C${mhStart + 1}*E${mhStart + 1},0)`, v: dpr.dropMhCount * s.dropMhExtraRate }]);
    ewSheet.push(['2.3', 'Flushing Manhole Valves (CPHEEO Table 3.16)', dpr.flushMhCount, 'No.', { f: sorRef('SW-FLS'), v: s.flushValveRate }, { f: `ROUND(C${mhStart + 2}*E${mhStart + 2},0)`, v: dpr.flushMhCount * s.flushValveRate }]);
    const mhTotRow = ewSheet.length + 1;
    ewSheet.push({ style: 6, cells: ['', 'Sub-Total Manholes & Appurtenances', '', '', '', { f: `SUM(F${mhStart}:F${mhStart + 2})`, v: c.mhCost }] });

    const hscRow = ewSheet.length + 1;
    ewSheet.push(['3.1', `House Sewer Connections with Inspection Chambers (${dpr.houseConnBasis})`, dpr.houseConnQty, 'No.', { f: sorRef('SW-HSC'), v: s.houseConnRate }, { f: `ROUND(C${hscRow}*E${hscRow},0)`, v: c.houseConnCost }]);
    const rdRow = ewSheet.length + 1;
    ewSheet.push(['4.1', 'Road Dismantling & Reinstatement (70% Paved)', dpr.roadLenM, 'Rmt', { f: sorRef('SW-RD'), v: s.roadRate }, { f: `ROUND(C${rdRow}*E${rdRow},0)`, v: c.roadCost }]);
    const spsCivRow = ewSheet.length + 1;
    ewSheet.push(['5.1', 'Sewage Pumping Stations (SPS) — Civil Works', dpr.psCount, 'No.', { f: sorRef('SW-SPSC'), v: Math.round(s.spsUnitRate * 0.60) }, { f: `ROUND(C${spsCivRow}*E${spsCivRow},0)`, v: c.spsCivilCost }]);
    const spsEmRow = ewSheet.length + 1;
    ewSheet.push(['5.2', 'Sewage Pumping Stations (SPS) — E&M Works', dpr.psCount, 'No.', { f: sorRef('SW-SPSE'), v: Math.round(s.spsUnitRate * 0.40) }, { f: `ROUND(C${spsEmRow}*E${spsEmRow},0)`, v: c.spsEmCost }]);

    // Sheet 2: Abstract_Summary (Combined Sewerage Abstract — 100% live cross-sheet links)
    const absSheet = [
      { style: 1, cells: [`SEWERAGE GENERAL ABSTRACT OF COST (UPJN / AMRUT 2.0) — ${dpr.projectName}`] },
      { style: 2, cells: ['Sl.', 'Component Head', 'Ref. Sheet', 'Amount (INR)', 'Amount (₹ Lakhs)'] },
      { style: 3, cells: ['A', 'CIVIL WORKS', '', '', ''] },
      [1, 'Gravity Sewer Conduits (Supply, Laying & Testing)', 'Conduit_BOQ', { f: `'Conduit_BOQ'!F${pTotRow}`, v: c.pipeCost }, { f: 'ROUND(D4/100000,2)', v: r2(c.pipeCost / 1e5) }],
      [2, `Trench Excavation & Shoring (${dpr.totalExcavM3} Cum, 5 Depth Bands)`, 'Earthwork_MH', { f: `'Earthwork_MH'!F${exTotRow}`, v: c.excavCost }, { f: 'ROUND(D5/100000,2)', v: r2(c.excavCost / 1e5) }],
      [3, `Manholes (${dpr.mhCount} Nos, ${dpr.dropMhCount} Drop, ${dpr.flushMhCount} Flush)`, 'Earthwork_MH', { f: `'Earthwork_MH'!F${mhTotRow}`, v: c.mhCost }, { f: 'ROUND(D6/100000,2)', v: r2(c.mhCost / 1e5) }],
      [4, `House Sewer Connections (${dpr.houseConnQty} Nos)`, 'Earthwork_MH', { f: `'Earthwork_MH'!F${hscRow}`, v: c.houseConnCost }, { f: 'ROUND(D7/100000,2)', v: r2(c.houseConnCost / 1e5) }],
      [5, 'Road Dismantling & Reinstatement', 'Earthwork_MH', { f: `'Earthwork_MH'!F${rdRow}`, v: c.roadCost }, { f: 'ROUND(D8/100000,2)', v: r2(c.roadCost / 1e5) }],
      [6, `Sewage Pumping Stations — Civil (${dpr.psCount} Nos)`, 'Earthwork_MH', { f: `'Earthwork_MH'!F${spsCivRow}`, v: c.spsCivilCost }, { f: 'ROUND(D9/100000,2)', v: r2(c.spsCivilCost / 1e5) }],
      { style: 6, cells: ['', 'TOTAL PART A — CIVIL WORKS', '', { f: 'SUM(D4:D9)', v: c.civilWorksInr }, { f: 'ROUND(SUM(E4:E9),2)', v: fj.civilLakhs }] },
      { style: 3, cells: ['B', 'ELECTRO-MECHANICAL (E&M) WORKS', '', '', ''] },
      [1, `Sewage Pumping Stations — E&M (${dpr.psCount} Nos)`, 'Earthwork_MH', { f: `'Earthwork_MH'!F${spsEmRow}`, v: c.spsEmCost }, { f: 'ROUND(D12/100000,2)', v: fj.emLakhs }],
      { style: 6, cells: ['', 'TOTAL WORKS (PART A + PART B)', '', { f: 'D10+D12', v: c.subTotal }, { f: 'ROUND(E10+E12,2)', v: fj.subTotalWorkLakhs }] },
      { style: 6, cells: ['', 'GRAND TOTAL SEWER DPR (WITH CENTAGE, GST & 5-YR O&M)', 'Form_J_Sewer', { f: `'Form_J_Sewer'!E17*100000`, v: c.grandTotalInr }, { f: `'Form_J_Sewer'!E17`, v: fj.grandTotalLakhs }] }
    ];

    (dpr.notes || []).forEach((n) => absSheet.push(['', `NOTE: ${n.en}`]));

    // Sheet 1: Form_J_Sewer (Official UPJN Sewerage Form-J Comprehensive in ₹ Lakhs)
    const formJSheet = [
      { style: 1, cells: [`FORM-"J" (SEWERAGE COMPREHENSIVE) — ${dpr.projectName} (₹ Lakhs)`] },
      { style: 3, cells: ['', 'AMRUT 2.0 Funding Share Ratios ->', '', '', 'Total (₹L)', 0.25, 0.67, 0.08] },
      { style: 2, cells: ['Sl.', 'Description', 'Base (₹ Lakhs)', 'Rate %', 'Total (₹ Lakhs)', 'Central (25%)', 'State (67%)', 'ULB (8%)'] },
      [1, 'Total Cost of Civil Works', { f: `'Abstract_Summary'!E10`, v: fj.civilLakhs }, '100%', { f: 'ROUND(C4,2)', v: fj.civilLakhs }, { f: 'ROUND(E4*$F$2,2)', v: r2(fj.civilLakhs * 0.25) }, { f: 'ROUND(E4*$G$2,2)', v: r2(fj.civilLakhs * 0.67) }, { f: 'ROUND(E4*$H$2,2)', v: r2(fj.civilLakhs * 0.08) }],
      [2, 'Total Cost of E&M Works (SPS)', { f: `'Abstract_Summary'!E12`, v: fj.emLakhs }, '100%', { f: 'ROUND(C5,2)', v: fj.emLakhs }, { f: 'ROUND(E5*$F$2,2)', v: r2(fj.emLakhs * 0.25) }, { f: 'ROUND(E5*$G$2,2)', v: r2(fj.emLakhs * 0.67) }, { f: 'ROUND(E5*$H$2,2)', v: r2(fj.emLakhs * 0.08) }],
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
      [10, '5-Year Comprehensive Sewerage O&M (5%/yr + Cess + GST)', fj.omSubL, `${fj.gstPct + fj.labourCessPct}%`, { f: `ROUND(C16*(1+(${sorRef('SW-CESS')}+${sorRef('SW-GST')})/100),2)`, v: fj.om5YrTotalLakhs }, 0, { f: 'E16', v: fj.om5YrTotalLakhs }, 0],
      { style: 6, cells: ['', 'GRAND TOTAL SEWERAGE DPR COST (₹ Lakhs)', '', '', { f: 'ROUND(E15+E16,2)', v: fj.grandTotalLakhs }, { f: 'ROUND(F15+F16,2)', v: r2((fj.netWorkLakhs + fj.labourCessLakhs + fj.gstLakhs) * 0.25) }, { f: 'ROUND(G15+G16,2)', v: r2((fj.netWorkLakhs + fj.labourCessLakhs + fj.gstLakhs) * 0.67 + fj.centage.total + fj.om5YrTotalLakhs) }, { f: 'ROUND(H15+H16,2)', v: r2((fj.netWorkLakhs + fj.labourCessLakhs + fj.gstLakhs) * 0.08) }] }
    ];

    // Sheet 5: Stage_Check (Base / +15 / +30 yr + CPHEEO Table 3.16 Flushing & Compliance Tally)
    const cs = dpr.checkSummary || { totalLinks: 0, passLinks: 0, failLinks: 0, flushingCount: dpr.flushMhCount, dropManholeCount: dpr.dropMhCount, deepOver6mCount: 0, overProjectDepthCount: 0 };
    const stageSheet = [
      { style: 1, cells: ['CPHEEO 2013 STAGE-WISE HYDRAULIC VERIFICATION & COMPLIANCE SUMMARY'] },
      { style: 2, cells: ['Stage', 'Year', 'Peak Q (L/s)', 'Avg MLD', 'Min Vel (m/s)', 'Max d/D', 'Status'] },
      ...dpr.stages.map((st) => [st.label, st.year, st.peakLps, st.avgMld, st.minVelMs, st.maxFillRatio, st.pass ? 'PASS' : 'CHECK']),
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

    return Xlsx.buildWorkbook([
      { name: 'Form_J_Sewer',     colWidths: [7, 46, 15, 10, 15, 14, 14, 12], rows: formJSheet },
      { name: 'Abstract_Summary', colWidths: [6, 48, 16, 16, 16], rows: absSheet },
      { name: 'Conduit_BOQ',      colWidths: [10, 16, 10, 14, 14, 16], rows: pipeSheet },
      { name: 'Earthwork_MH',     colWidths: [7, 48, 12, 8, 14, 16], rows: ewSheet },
      { name: 'Stage_Check',      colWidths: [38, 14, 24, 12, 14, 10, 10], rows: stageSheet },
      { name: 'R_SOR_Rates',      colWidths: [12, 54, 8, 14, 9], rows: sorRows }
    ]);
  }

  return { computeSewerDpr, buildSewerDprXlsx };
});
