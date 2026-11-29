/**
 * WaterLite v3.0 — UPJN / AMRUT 2.0 Live-Formula Water DPR Excel Generator (8 Linked Sheets)
 * + Editable SOR Rate Manager (Export Rate XLSX with Yellow-Highlighted Used Items, Import & Reset)
 */
(function (root, factory) {
  const Xlsx = (root.WL && root.WL.Xlsx) || (typeof require === 'function' ? require('../../io/xlsx_builder.js') : null);
  const api = factory(Xlsx);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.WaterDpr = api;
})(typeof self !== 'undefined' ? self : this, function (Xlsx) {
  'use strict';

  const num = (v, f = 0) => (Number.isFinite(Number(v)) ? Number(v) : f);

  function computeWaterDpr(network, popForecast, zoning, sorInput, projName) {
    const sor = sorInput || {};
    const pipeRates = sor.pipeRates || { 110: 780, 140: 1080, 160: 1320, 200: 2450, 250: 3250, 300: 4100, 350: 5150, 400: 6300, 500: 9100, 600: 11800 };
    const rateFor = (d) => {
      const keys = Object.keys(pipeRates).map(Number).sort((a, b) => a - b);
      for (let i = 0; i < keys.length; i++) if (d <= keys[i]) return num(pipeRates[keys[i]], 1500);
      return num(pipeRates[keys[keys.length - 1]], 11800);
    };

    // Group pipes by dia + material
    const pipeMap = new Map();
    let totalPipeM = 0;
    const usedDias = new Set();
    ((network && network.links) || []).filter((l) => l.type === 'pipe').forEach((l) => {
      const d = Math.round(num(l.diameter, 110));
      const mat = l.material || (d <= 160 ? 'HDPE' : 'DI');
      const k = `${d}|${mat}`;
      const len = Math.max(1, num(l.length, 50));
      totalPipeM += len;
      usedDias.add(d);
      if (!pipeMap.has(k)) pipeMap.set(k, { dia: d, mat, count: 0, lengthM: 0, rate: rateFor(d) });
      const rec = pipeMap.get(k);
      rec.count++;
      rec.lengthM += len;
    });

    const pipeRows = Array.from(pipeMap.values()).sort((a, b) => a.dia - b.dia).map((r) => ({
      ...r,
      lengthM: Number(r.lengthM.toFixed(1)),
      amount: Math.round(r.lengthM * r.rate)
    }));

    const designPop = popForecast ? popForecast.designPopUlt : 75000;
    const designMld = popForecast ? popForecast.ultMld : 12.5;
    const hscCount = Math.max(50, Math.round(designPop / 6));
    const totalOhtKl = zoning && zoning.zones ? zoning.zones.reduce((s, z) => s + z.ohtKl, 0) : Math.ceil(designMld * 330 / 25) * 25;
    const totalCwrKl = zoning && zoning.zones ? zoning.zones.reduce((s, z) => s + z.cwrKl, 0) : 0;
    const totalTw = zoning && zoning.zones ? zoning.zones.reduce((s, z) => s + z.totalTw, 0) : Math.max(2, Math.ceil(designMld / 1.44) + 1);

    const pipeCost = pipeRows.reduce((s, r) => s + r.amount, 0);
    const excavM3 = Math.round(totalPipeM * 0.75 * 1.15);
    const excavCost = Math.round(excavM3 * num(sor.excavRateM3, 285));
    const roadCost = Math.round(totalPipeM * 0.65 * num(sor.roadRestorePerM, 640));
    const hscCost = Math.round(hscCount * num(sor.hscUnitRate, 4800));
    const ohtCost = Math.round(totalOhtKl * num(sor.ohtRatePerKl, 24500));
    const cwrCost = Math.round(totalCwrKl * num(sor.cwrRatePerKl, 16800));
    const twCost = Math.round(totalTw * num(sor.twUnitRate, 2850000));
    const emCost = Math.round((ohtCost + cwrCost + twCost) * 0.14);

    const subTotal = pipeCost + excavCost + roadCost + hscCost + ohtCost + cwrCost + twCost + emCost;
    const gstPct = num(sor.gstPct, 18);
    const contPct = num(sor.contingencyPct, 3);
    const gstInr = Math.round(subTotal * (gstPct / 100));
    const contInr = Math.round(subTotal * (contPct / 100));
    const grandTotalInr = subTotal + gstInr + contInr;

    return {
      projectName: projName || (network && network.name) || 'Municipal Water Supply DPR',
      designPop, designMld: Number(designMld.toFixed(2)), hscCount,
      totalPipeKm: Number((totalPipeM / 1000).toFixed(2)), totalPipeM: Math.round(totalPipeM),
      totalOhtKl, totalCwrKl, totalTw, excavM3, usedDias: Array.from(usedDias),
      pipeRows,
      zones: (zoning && zoning.zones) || [],
      popForecast,
      sor: {
        ohtRatePerKl: num(sor.ohtRatePerKl, 24500),
        cwrRatePerKl: num(sor.cwrRatePerKl, 16800),
        twUnitRate: num(sor.twUnitRate, 2850000),
        excavRateM3: num(sor.excavRateM3, 285),
        roadRestorePerM: num(sor.roadRestorePerM, 640),
        hscUnitRate: num(sor.hscUnitRate, 4800),
        gstPct, contingencyPct: contPct, pipeRates
      },
      costs: {
        pipeCost, excavCost, roadCost, hscCost, ohtCost, cwrCost, twCost, emCost,
        subTotal, gstInr, contInr, grandTotalInr,
        grandTotalLakhs: Number((grandTotalInr / 1e5).toFixed(2)),
        grandTotalCrores: Number((grandTotalInr / 1e7).toFixed(2)),
        perCapitaInr: Math.round(grandTotalInr / Math.max(1, designPop))
      }
    };
  }

  function buildWaterDprXlsx(dpr) {
    if (!dpr || !Xlsx) return new Uint8Array();
    const s = dpr.sor, c = dpr.costs;

    // Sheet 8: R_SOR_Rates (Referenced live by other sheets!)
    const sorRows = [
      { style: 1, cells: ['UPJN / CPHEEO Schedule of Rates (Editable — Yellow = Used in Project)'] },
      { style: 2, cells: ['Code', 'Item Description', 'Unit', 'Rate (INR)', 'Used?'] },
      { style: 4, cells: ['SOR-OHT', 'RCC Intze OHT Construction', 'KL', s.ohtRatePerKl, 'YES'] },
      { style: dpr.totalCwrKl > 0 ? 4 : 0, cells: ['SOR-CWR', 'RCC CWR / Underground Sump', 'KL', s.cwrRatePerKl, dpr.totalCwrKl > 0 ? 'YES' : 'NO'] },
      { style: 4, cells: ['SOR-TW', 'Tubewell Boring + Pump + Chamber', 'No.', s.twUnitRate, 'YES'] },
      { style: 4, cells: ['SOR-EXC', 'Trench Excavation & Backfilling', 'm³', s.excavRateM3, 'YES'] },
      { style: 4, cells: ['SOR-RD', 'Road Dismantling & Reinstatement', 'm', s.roadRestorePerM, 'YES'] },
      { style: 4, cells: ['SOR-HSC', 'FHTC Functional Household Tap Connection', 'No.', s.hscUnitRate, 'YES'] },
      { style: 4, cells: ['SOR-GST', 'GST Percentage (%)', '%', s.gstPct, 'YES'] },
      { style: 4, cells: ['SOR-CONT', 'Contingency / Supervision (%)', '%', s.contingencyPct, 'YES'] }
    ];
    Object.keys(s.pipeRates).map(Number).sort((a, b) => a - b).forEach((d) => {
      const used = dpr.usedDias.includes(d);
      sorRows.push({ style: used ? 4 : 0, cells: [`PIPE-${d}`, `Supply, Laying & Jointing Ø${d} mm Pipe`, 'm', s.pipeRates[d], used ? 'YES' : 'NO'] });
    });

    // Sheet 5: D1_Pipe_BOQ
    const pipeSheetRows = [
      { style: 1, cells: ['D1 — Distribution Pipe Network BOQ'] },
      { style: 2, cells: ['Diameter (mm)', 'Material', 'Links', 'Length (m)', 'SOR Rate (₹/m)', 'Amount (₹)'] }
    ];
    dpr.pipeRows.forEach((r, idx) => {
      const rNum = 3 + idx;
      pipeSheetRows.push([r.dia, r.mat, r.count, r.lengthM, r.rate, { f: `D${rNum}*E${rNum}`, v: r.amount }]);
    });
    const pLast = 2 + Math.max(1, dpr.pipeRows.length);
    if (!dpr.pipeRows.length) pipeSheetRows.push([110, 'HDPE', 0, 0, 780, 0]);
    pipeSheetRows.push({ style: 6, cells: ['TOTAL', '', '', { f: `SUM(D3:D${pLast})`, v: dpr.totalPipeM }, '', { f: `SUM(F3:F${pLast})`, v: c.pipeCost }] });

    // Sheet 6: D2_Road_HouseConn
    const d2Rows = [
      { style: 1, cells: ['D2 — Trench Earthwork, Road Reinstatement & House Connections (FHTC)'] },
      { style: 2, cells: ['Item', 'Quantity', 'Unit', 'Rate (₹)', 'Amount (₹)'] },
      ['Trench Excavation & Backfilling', dpr.excavM3, 'm³', { f: `'R_SOR_Rates'!D6`, v: s.excavRateM3 }, { f: 'B3*D3', v: c.excavCost }],
      ['Road Dismantling & Reinstatement (65%)', Math.round(dpr.totalPipeM * 0.65), 'm', { f: `'R_SOR_Rates'!D7`, v: s.roadRestorePerM }, { f: 'B4*D4', v: c.roadCost }],
      ['Household Tap Connections (FHTC)', dpr.hscCount, 'Nos', { f: `'R_SOR_Rates'!D8`, v: s.hscUnitRate }, { f: 'B5*D5', v: c.hscCost }],
      { style: 6, cells: ['TOTAL D2', '', '', '', { f: 'SUM(E3:E5)', v: c.excavCost + c.roadCost + c.hscCost }] }
    ];

    // Sheet 7: S1_Structures_EM
    const s1Rows = [
      { style: 1, cells: ['S1 & E1 — Storage Structures (OHT/CWR), Tubewells & E&M Works'] },
      { style: 2, cells: ['Component', 'Qty', 'Unit', 'Rate (₹)', 'Amount (₹)'] },
      ['RCC Intze OHTs (All Zones)', dpr.totalOhtKl, 'KL', { f: `'R_SOR_Rates'!D3`, v: s.ohtRatePerKl }, { f: 'B3*D3', v: c.ohtCost }],
      ['RCC CWR / Sump (UPJN >3 TW Rule)', dpr.totalCwrKl, 'KL', { f: `'R_SOR_Rates'!D4`, v: s.cwrRatePerKl }, { f: 'B4*D4', v: c.cwrCost }],
      ['Tubewells (Working + Standby)', dpr.totalTw, 'Nos', { f: `'R_SOR_Rates'!D5`, v: s.twUnitRate }, { f: 'B5*D5', v: c.twCost }],
      ['E&M, Transformers, SCADA & Power Conn (14%)', 1, 'LS', c.emCost, { f: 'ROUND(SUM(E3:E5)*0.14,0)', v: c.emCost }],
      { style: 6, cells: ['TOTAL S1 & E1', '', '', '', { f: 'SUM(E3:E6)', v: c.ohtCost + c.cwrCost + c.twCost + c.emCost }] }
    ];

    // Sheet 1: Abstract_Summary (100% live cross-sheet formulas!)
    const absRows = [
      { style: 1, cells: [`ABSTRACT OF COST (AMRUT 2.0 / UPJN) — ${dpr.projectName}`] },
      { style: 2, cells: ['Sl.', 'Major Head / Component', 'Ref Sheet', 'Amount (INR)', 'Amount (₹ Lakhs)'] },
      [1, 'Distribution Pipe Network (Supply & Laying)', 'D1_Pipe_BOQ', { f: `'D1_Pipe_BOQ'!F${pLast + 1}`, v: c.pipeCost }, { f: 'D3/100000', v: Number((c.pipeCost / 1e5).toFixed(2)) }],
      [2, 'Earthwork, Road Reinstatement & FHTC', 'D2_Road_HouseConn', { f: `'D2_Road_HouseConn'!E6`, v: c.excavCost + c.roadCost + c.hscCost }, { f: 'D4/100000', v: Number(((c.excavCost + c.roadCost + c.hscCost) / 1e5).toFixed(2)) }],
      [3, 'OHTs, CWRs, Tubewells & E&M Works', 'S1_Structures_EM', { f: `'S1_Structures_EM'!E7`, v: c.ohtCost + c.cwrCost + c.twCost + c.emCost }, { f: 'D5/100000', v: Number(((c.ohtCost + c.cwrCost + c.twCost + c.emCost) / 1e5).toFixed(2)) }],
      { style: 6, cells: ['', 'SUB-TOTAL CIVIL & E&M WORKS', '', { f: 'SUM(D3:D5)', v: c.subTotal }, { f: 'D6/100000', v: Number((c.subTotal / 1e5).toFixed(2)) }] },
      [4, `Add GST (${s.gstPct}%)`, 'R_SOR_Rates', { f: `ROUND(D6*'R_SOR_Rates'!D9/100,0)`, v: c.gstInr }, { f: 'D7/100000', v: Number((c.gstInr / 1e5).toFixed(2)) }],
      [5, `Add Contingencies & Supervision (${s.contingencyPct}%)`, 'R_SOR_Rates', { f: `ROUND(D6*'R_SOR_Rates'!D10/100,0)`, v: c.contInr }, { f: 'D8/100000', v: Number((c.contInr / 1e5).toFixed(2)) }],
      { style: 6, cells: ['', 'GRAND TOTAL PROJECT COST', '', { f: 'D6+D7+D8', v: c.grandTotalInr }, { f: 'D9/100000', v: c.grandTotalLakhs }] },
      ['', 'Project Cost in Crores (₹ Cr)', '', { f: 'D9/10000000', v: c.grandTotalCrores }, `Per Capita: ₹${c.perCapitaInr}`]
    ];

    // Sheet 2: Form_J_Salient
    const formJ = [
      { style: 1, cells: ['FORM-J: SALIENT FEATURES OF WATER SUPPLY SCHEME'] },
      { style: 2, cells: ['Parameter', 'Value'] },
      ['Scheme Name', dpr.projectName],
      ['Design Ultimate Population (+30 yr)', dpr.designPop],
      ['Gross Ultimate Demand (MLD)', dpr.designMld],
      ['House Connections (FHTC)', dpr.hscCount],
      ['Total Distribution Network Length (km)', dpr.totalPipeKm],
      ['Total OHT Capacity (KL)', dpr.totalOhtKl],
      ['Total CWR Capacity (KL)', dpr.totalCwrKl],
      ['Total Tubewells (W+S)', dpr.totalTw],
      ['Grand Total Cost (₹ Crores)', { f: `'Abstract_Summary'!D10`, v: c.grandTotalCrores }]
    ];

    // Sheet 3: T1_Pop_Demand
    const t1Rows = [
      { style: 1, cells: ['T1 — CPHEEO 6-Method Population Projection Statement'] },
      { style: 2, cells: ['Method', 'Base Yr', '+15 Yr', '+30 Yr', 'Ratio ×', 'CAGR %'] }
    ];
    ((dpr.popForecast && dpr.popForecast.methods) || []).forEach((m) => {
      t1Rows.push([m.name, m.projectBase, m.projectInter, m.projectUlt, m.ratioToLast, m.cagrPct]);
    });

    // Sheet 4: T2_Zones_OHT_CWR
    const t2Rows = [
      { style: 1, cells: ['T2 — Operational Zone (OZ), DMA, OHT & CWR Summary'] },
      { style: 2, cells: ['Zone', 'Junctions', 'Population', 'HSC', 'Demand MLD', 'OHT (KL)', 'Staging (m)', 'CWR (KL)', 'TW (W+S)'] }
    ];
    dpr.zones.forEach((z) => t2Rows.push([z.zoneId, z.junctions, z.pop, z.hsc, z.demandMld, z.ohtKl, z.stagingM, z.cwrKl, `${z.workingTw}+${z.standbyTw}`]));

    return Xlsx.buildWorkbook([
      { name: 'Abstract_Summary', colWidths: [6, 38, 18, 16, 16], rows: absRows },
      { name: 'Form_J_Salient', colWidths: [36, 26], rows: formJ },
      { name: 'T1_Pop_Demand', colWidths: [28, 14, 14, 14, 10, 10], rows: t1Rows },
      { name: 'T2_Zones_OHT_CWR', colWidths: [10, 10, 14, 10, 12, 12, 12, 12, 10], rows: t2Rows },
      { name: 'D1_Pipe_BOQ', colWidths: [14, 14, 10, 14, 14, 16], rows: pipeSheetRows },
      { name: 'D2_Road_HouseConn', colWidths: [38, 14, 10, 14, 16], rows: d2Rows },
      { name: 'S1_Structures_EM', colWidths: [38, 12, 10, 14, 16], rows: s1Rows },
      { name: 'R_SOR_Rates', colWidths: [12, 40, 10, 14, 10], rows: sorRows }
    ]);
  }

  function exportSorRatesXlsx(sor, usedDias = []) {
    const dpr = { sor, usedDias, totalCwrKl: 1 };
    const s = sor || {};
    const rows = [
      { style: 1, cells: ['WaterLite v3.0 — Editable UPJN SOR Rates (Edit Rate column & re-import)'] },
      { style: 2, cells: ['Code', 'Description', 'Unit', 'Rate'] },
      { style: 4, cells: ['ohtRatePerKl', 'RCC Intze OHT Rate', 'KL', num(s.ohtRatePerKl, 24500)] },
      { style: 4, cells: ['cwrRatePerKl', 'RCC CWR / Sump Rate', 'KL', num(s.cwrRatePerKl, 16800)] },
      { style: 4, cells: ['twUnitRate', 'Tubewell Unit Rate', 'No.', num(s.twUnitRate, 2850000)] },
      { style: 4, cells: ['excavRateM3', 'Trench Excavation Rate', 'm³', num(s.excavRateM3, 285)] },
      { style: 4, cells: ['roadRestorePerM', 'Road Reinstatement Rate', 'm', num(s.roadRestorePerM, 640)] },
      { style: 4, cells: ['hscUnitRate', 'Household Tap Connection (FHTC)', 'No.', num(s.hscUnitRate, 4800)] },
      { style: 4, cells: ['gstPct', 'GST (%)', '%', num(s.gstPct, 18)] },
      { style: 4, cells: ['contingencyPct', 'Contingency (%)', '%', num(s.contingencyPct, 3)] }
    ];
    const pr = s.pipeRates || {};
    Object.keys(pr).map(Number).sort((a, b) => a - b).forEach((d) => {
      rows.push({ style: usedDias.includes(d) ? 4 : 0, cells: [`pipe_${d}`, `Pipe Ø${d} mm`, 'm', pr[d]] });
    });
    return Xlsx.buildWorkbook([{ name: 'SOR_Rates', colWidths: [18, 34, 10, 14], rows }]);
  }

  return {
    computeWaterDpr,
    buildWaterDprXlsx,
    exportSorRatesXlsx
  };
});
