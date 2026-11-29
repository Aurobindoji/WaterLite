/**
 * WaterLite v3.0 — UPJN Gravity Sewer PFR & DPR Live-Formula Excel Generator (.xlsx)
 */
(function (root, factory) {
  const Xlsx = (root.WL && root.WL.Xlsx) || (typeof require === 'function' ? require('../../io/xlsx_builder.js') : null);
  const api = factory(Xlsx);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.SewerDpr = api;
})(typeof self !== 'undefined' ? self : this, function (Xlsx) {
  'use strict';

  const num = (v, f = 0) => (Number.isFinite(Number(v)) ? Number(v) : f);

  function computeSewerDpr(network, sewerDesign, sewerOpt, sorInput, projName) {
    const sor = sorInput || {};
    const rates = sor.sewerRates || { 150: 1150, 200: 1480, 250: 1950, 300: 2550, 350: 3150, 400: 3900, 450: 4650, 500: 5500, 600: 7100, 750: 9800, 900: 12900 };
    const rateFor = (d) => {
      const ks = Object.keys(rates).map(Number).sort((a, b) => a - b);
      for (let i = 0; i < ks.length; i++) if (d <= ks[i]) return num(rates[ks[i]], 2500);
      return 12900;
    };

    const byDia = new Map();
    let totalLenM = 0;
    ((network && network.links) || []).forEach((l) => {
      const d = Math.round(num(l.diameter, 200));
      const len = Math.max(1, num(l.length, 30));
      totalLenM += len;
      if (!byDia.has(d)) byDia.set(d, { dia: d, mat: l.material || 'RCC NP3', count: 0, lengthM: 0, rate: rateFor(d) });
      const r = byDia.get(d);
      r.count++;
      r.lengthM += len;
    });
    const pipeRows = Array.from(byDia.values()).sort((a, b) => a.dia - b.dia).map((r) => ({
      ...r, lengthM: Number(r.lengthM.toFixed(1)), amount: Math.round(r.lengthM * r.rate)
    }));

    const mhCount = ((network && network.nodes) || []).filter((n) => n.type === 'junction').length;
    const pipeCost = pipeRows.reduce((s, r) => s + r.amount, 0);
    const mhCost = mhCount * 42000;
    const bands = (sewerDesign && sewerDesign.earthworkBands) || { '0-1.5m': totalLenM * 1.1, '1.5-3.0m': totalLenM * 0.9, '3.0-4.5m': 0, '4.5-6.0m': 0, '>6.0m': 0 };
    const totalExcavM3 = Object.values(bands).reduce((s, v) => s + num(v, 0), 0);
    const excavCost = Math.round(totalExcavM3 * num(sor.excavRateM3, 285) * 1.35);
    const psCount = sewerOpt ? num(sewerOpt.psCount, 0) : 0;
    const spsCost = psCount * num(sor.spsUnitRate, 4200000);
    const roadCost = Math.round(totalLenM * 0.7 * num(sor.roadRestorePerM, 640));
    const subTotal = pipeCost + mhCost + excavCost + spsCost + roadCost;
    const gstPct = num(sor.gstPct, 18);
    const gstInr = Math.round(subTotal * gstPct / 100);
    const grandTotalInr = subTotal + gstInr;

    return {
      projectName: projName || (network && network.name) || 'Municipal Sewerage Scheme DPR',
      mhCount, totalLenM: Math.round(totalLenM), totalLenKm: Number((totalLenM / 1000).toFixed(2)),
      psCount, pipeRows, earthworkBands: bands, totalExcavM3: Math.round(totalExcavM3),
      stages: (sewerDesign && sewerDesign.stages) || [],
      costs: {
        pipeCost, mhCost, excavCost, spsCost, roadCost, subTotal, gstPct, gstInr, grandTotalInr,
        grandTotalLakhs: Number((grandTotalInr / 1e5).toFixed(2)),
        grandTotalCrores: Number((grandTotalInr / 1e7).toFixed(2))
      }
    };
  }

  function buildSewerDprXlsx(dpr) {
    if (!dpr || !Xlsx) return new Uint8Array();
    const c = dpr.costs;

    const pipeSheet = [
      { style: 1, cells: ['Sewer Conduit BOQ (CPHEEO 2013 / UPJN)'] },
      { style: 2, cells: ['Dia (mm)', 'Material', 'Conduits', 'Length (m)', 'Rate (₹/m)', 'Amount (₹)'] }
    ];
    dpr.pipeRows.forEach((r, i) => {
      const rn = 3 + i;
      pipeSheet.push([r.dia, r.mat, r.count, r.lengthM, r.rate, { f: `D${rn}*E${rn}`, v: r.amount }]);
    });
    const pLast = 2 + Math.max(1, dpr.pipeRows.length);
    if (!dpr.pipeRows.length) pipeSheet.push([200, 'RCC NP3', 0, 0, 1480, 0]);
    pipeSheet.push({ style: 6, cells: ['TOTAL', '', '', { f: `SUM(D3:D${pLast})`, v: dpr.totalLenM }, '', { f: `SUM(F3:F${pLast})`, v: c.pipeCost }] });

    const ewSheet = [
      { style: 1, cells: ['Trench Earthwork by Depth Band & Manholes'] },
      { style: 2, cells: ['Depth Band / Item', 'Quantity', 'Unit'] },
      ...Object.entries(dpr.earthworkBands).map(([k, v]) => [`Trench Depth ${k}`, v, 'm³']),
      ['Brick / RCC Manholes', dpr.mhCount, 'Nos'],
      ['Intermediate Pumping Stations (SPS)', dpr.psCount, 'Nos']
    ];

    const absSheet = [
      { style: 1, cells: [`SEWERAGE DPR ABSTRACT — ${dpr.projectName}`] },
      { style: 2, cells: ['Sl.', 'Component Head', 'Amount (INR)', 'Amount (₹ Lakhs)'] },
      [1, 'Gravity Sewer Conduits (Supply & Laying)', { f: `'Conduit_BOQ'!F${pLast + 1}`, v: c.pipeCost }, { f: 'C3/100000', v: Number((c.pipeCost / 1e5).toFixed(2)) }],
      [2, `Manholes (${dpr.mhCount} Nos)`, c.mhCost, { f: 'C4/100000', v: Number((c.mhCost / 1e5).toFixed(2)) }],
      [3, `Trench Excavation & Shoring (${dpr.totalExcavM3} m³)`, c.excavCost, { f: 'C5/100000', v: Number((c.excavCost / 1e5).toFixed(2)) }],
      [4, `Sewage Pumping Stations (${dpr.psCount} SPS)`, c.spsCost, { f: 'C6/100000', v: Number((c.spsCost / 1e5).toFixed(2)) }],
      [5, 'Road Dismantling & Restoration', c.roadCost, { f: 'C7/100000', v: Number((c.roadCost / 1e5).toFixed(2)) }],
      { style: 6, cells: ['', 'SUB-TOTAL', { f: 'SUM(C3:C7)', v: c.subTotal }, { f: 'C8/100000', v: Number((c.subTotal / 1e5).toFixed(2)) }] },
      [6, `GST (${c.gstPct}%)`, { f: `ROUND(C8*${c.gstPct}/100,0)`, v: c.gstInr }, { f: 'C9/100000', v: Number((c.gstInr / 1e5).toFixed(2)) }],
      { style: 6, cells: ['', 'GRAND TOTAL SEWER DPR', { f: 'C8+C9', v: c.grandTotalInr }, { f: 'C10/100000', v: c.grandTotalLakhs }] }
    ];

    const stageSheet = [
      { style: 1, cells: ['Stage-Wise Hydraulic Verification (Base / +15 / +30 yr)'] },
      { style: 2, cells: ['Stage', 'Year', 'Peak Q (L/s)', 'Avg MLD', 'Min Vel (m/s)', 'Max d/D', 'Status'] },
      ...dpr.stages.map((s) => [s.label, s.year, s.peakLps, s.avgMld, s.minVelMs, s.maxFillRatio, s.pass ? 'PASS' : 'CHECK'])
    ];

    return Xlsx.buildWorkbook([
      { name: 'Abstract_Summary', colWidths: [6, 38, 16, 16], rows: absSheet },
      { name: 'Conduit_BOQ', colWidths: [12, 16, 10, 14, 14, 16], rows: pipeSheet },
      { name: 'Earthwork_MH', colWidths: [34, 14, 10], rows: ewSheet },
      { name: 'Stage_Check', colWidths: [24, 10, 12, 12, 14, 10, 10], rows: stageSheet }
    ]);
  }

  return { computeSewerDpr, buildSewerDprXlsx };
});
