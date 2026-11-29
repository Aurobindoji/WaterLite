/**
 * WaterLite DPR & Advanced Engineering Suite (dpr_suite.js)
 * 100% Offline, Zero-Dependency UMD Module (Tauri v2 + Browser + Node.js)
 *
 * Brings PravaahForge's 3 flagship DPR capabilities into WaterLite's 3 MB ultra-fast engine:
 *   1. CPHEEO 6-Method Population Forecasting + Saturation Check + 3-Method Nodal Load Allocation
 *      (Pipe-Length Weighted, Thiessen/Voronoi Area Weighted, Equal — Barrier-Aware)
 *   2. AutoCAD Longitudinal Section (L-Section) DXF Generator + Live SVG Profile Preview
 *      (Works for BOTH Gravity Sewer Manning GL/IL/Depth/Slope AND Water Trunk/Rising Main HGL!)
 *   3. Live-Formula Microsoft Excel (.xlsx) DPR Cost Estimate with Editable CPHEEO/UPJN SOR Rates
 *      (Pure JS OOXML ZIP Builder — 5 Linked Sheets, Real =SUM / =Qty*Rate / Cross-Sheet Formulas)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root.WaterLiteCpheeo || require('./cpheeo_tools.js'));
  } else {
    root.WaterLiteDprSuite = factory(root.WaterLiteCpheeo);
  }
})(typeof self !== 'undefined' ? self : this, function (Cpheeo) {
  'use strict';

  const MLD_TO_LPS = 1000 / 86.4;

  function num(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function escXml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // =========================================================================
  // 1. CPHEEO 6-METHOD POPULATION FORECASTING (Manual Ch. 2, Sec 2.2.7)
  // =========================================================================
  function parseCensusSeries(input) {
    if (Array.isArray(input)) {
      return input
        .map((r) => ({ year: Math.round(num(r.year, NaN)), pop: Math.round(num(r.pop, NaN)) }))
        .filter((r) => Number.isFinite(r.year) && Number.isFinite(r.pop) && r.pop > 0)
        .sort((a, b) => a.year - b.year);
    }
    const text = String(input || '').trim();
    const pairs = [];
    const tokens = text.split(/[\n,;]+/);
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i].trim();
      if (!tok) continue;
      const m = tok.match(/(\d{4})\s*[:=\-\s]\s*([\d.]+)/);
      if (m) {
        const y = parseInt(m[1], 10);
        const p = Math.round(parseFloat(m[2]));
        if (y >= 1900 && y <= 2100 && p > 0) pairs.push({ year: y, pop: p });
      }
    }
    // Deduplicate by year & sort ascending
    const byYr = new Map();
    pairs.forEach((p) => byYr.set(p.year, p.pop));
    return Array.from(byYr.entries())
      .map(([year, pop]) => ({ year, pop }))
      .sort((a, b) => a.year - b.year);
  }

  function computePopulationForecast(params) {
    const p = params || {};
    let series = parseCensusSeries(p.censusSeries || p.censusText);
    if (series.length < 2) {
      series = [
        { year: 1981, pop: 28000 },
        { year: 1991, pop: 36500 },
        { year: 2001, pop: 47200 },
        { year: 2011, pop: 60500 },
        { year: 2021, pop: 76000 }
      ];
    }

    const last = series[series.length - 1];
    const baseYear = Math.max(last.year, Math.round(num(p.baseYear, Math.max(2026, last.year + 5))));
    const interYear = baseYear + 15;
    const ultYear = baseYear + 30;
    const areaHa = Math.max(1, num(p.areaHa, 450));
    const maxDensityPpha = Math.max(10, num(p.maxDensityPpha, 350));
    const saturationPop = Math.round(areaHa * maxDensityPpha);
    const lpcd = Math.max(40, num(p.lpcd, 135));
    const lossPct = Math.max(0, Math.min(35, num(p.lossPct, 15)));
    const peakFactor = Math.max(1.0, num(p.peakFactor, 2.5));

    // Decade-normalized increments & growth rates
    const dxList = [];
    const rList = [];
    for (let i = 1; i < series.length; i++) {
      const dec = Math.max(0.1, (series[i].year - series[i - 1].year) / 10);
      const incPerDec = (series[i].pop - series[i - 1].pop) / dec;
      dxList.push(incPerDec);
      const ratio = series[i].pop / Math.max(1, series[i - 1].pop);
      const rDec = Math.pow(Math.max(ratio, 0.2), 1 / dec) - 1;
      rList.push(rDec);
    }

    const xBar = dxList.reduce((s, v) => s + v, 0) / dxList.length;
    const dyList = [];
    for (let i = 1; i < dxList.length; i++) dyList.push(dxList[i] - dxList[i - 1]);
    const yBar = dyList.length > 0 ? dyList.reduce((s, v) => s + v, 0) / dyList.length : 0;

    // CPHEEO Geometric Mean decade rate
    const geomProd = rList.reduce((prod, r) => prod * (1 + r), 1);
    const rGeom = Math.pow(Math.max(geomProd, 1e-6), 1 / rList.length) - 1;

    // Decreasing rate of growth: average decade decline D
    const drDrops = [];
    for (let i = 1; i < rList.length; i++) drDrops.push(rList[i - 1] - rList[i]);
    const avgDrop = drDrops.length > 0 ? Math.max(0, drDrops.reduce((s, v) => s + v, 0) / drDrops.length) : 0.015;
    const lastRate = rList[rList.length - 1];

    // Linear OLS (Simple Graphical) & Exponential OLS (Semi-Logarithmic)
    const nPts = series.length;
    const t0 = series[0].year;
    let sumT = 0, sumP = 0, sumTT = 0, sumTP = 0, sumLnP = 0, sumTLnP = 0;
    for (let i = 0; i < nPts; i++) {
      const t = (series[i].year - t0) / 10;
      const pop = series[i].pop;
      const lnP = Math.log(Math.max(1, pop));
      sumT += t;
      sumP += pop;
      sumTT += t * t;
      sumTP += t * pop;
      sumLnP += lnP;
      sumTLnP += t * lnP;
    }
    const denom = Math.max(1e-9, nPts * sumTT - sumT * sumT);
    const linSlope = (nPts * sumTP - sumT * sumP) / denom;
    const linIntercept = (sumP - linSlope * sumT) / nPts;
    const logSlope = (nPts * sumTLnP - sumT * sumLnP) / denom;
    const logIntercept = (sumLnP - logSlope * sumT) / nPts;

    const projectAt = (targetYr, key) => {
      const nDec = Math.max(0, (targetYr - last.year) / 10);
      if (key === 'arithmetical') {
        return Math.max(last.pop, Math.round(last.pop + nDec * xBar));
      }
      if (key === 'geometrical') {
        return Math.max(last.pop, Math.round(last.pop * Math.pow(1 + rGeom, nDec)));
      }
      if (key === 'incremental') {
        return Math.max(last.pop, Math.round(last.pop + nDec * xBar + ((nDec * (nDec + 1)) / 2) * yBar));
      }
      if (key === 'decreasing') {
        let curP = last.pop;
        const fullDecs = Math.floor(nDec);
        const rem = nDec - fullDecs;
        for (let k = 1; k <= fullDecs; k++) {
          const rk = Math.max(0.02, lastRate - k * avgDrop);
          curP *= (1 + rk);
        }
        if (rem > 1e-6) {
          const rk = Math.max(0.02, lastRate - (fullDecs + 1) * avgDrop);
          curP *= Math.pow(1 + rk, rem);
        }
        return Math.max(last.pop, Math.round(curP));
      }
      if (key === 'graphical') {
        const t = (targetYr - t0) / 10;
        return Math.max(last.pop, Math.round(linIntercept + linSlope * t));
      }
      // semilog
      const t = (targetYr - t0) / 10;
      return Math.max(last.pop, Math.round(Math.exp(logIntercept + logSlope * t)));
    };

    const defs = [
      { key: 'arithmetical', shortName: 'Arith.', color: '#3b82f6', name: 'Arithmetical Increase', hi: 'अंकगणितीय वृद्धि (समान वृद्धि)' },
      { key: 'incremental', shortName: 'Incr.', color: '#f97316', name: 'Incremental Increase', hi: 'वृद्धिशील वृद्धि (बढ़ती वृद्धि)' },
      { key: 'geometrical', shortName: 'Geom.', color: '#10b981', name: 'Geometrical Increase', hi: 'ज्यामितीय वृद्धि (समान दर)' },
      { key: 'decreasing', shortName: 'Decr.', color: '#a855f7', name: 'Decreasing Rate of Growth', hi: 'घटती वृद्धि दर (Decreasing)' },
      { key: 'graphical', shortName: 'Graph', color: '#eab308', name: 'Simple Graphical (Linear OLS)', hi: 'सरल ग्राफ़ीय (सीधी रेखा)' },
      { key: 'semilog', shortName: 'Semi-log', color: '#ec4899', name: 'Semi-Logarithmic (Exp. OLS)', hi: 'सेमी-लॉग (Semi-log graph)' }
    ];

    const floatingPct = Math.max(0, Math.min(30, num(p.floatingPct, 5)));
    const projSeedPop = num(p.projectCurrentPop, 0);
    const yearsToUlt = Math.max(1, ultYear - last.year);

    // CPHEEO Annexure 2.8: average decade change in growth rate S = mean(r_i - r_{i-1})
    const sChanges = [];
    for (let i = 1; i < rList.length; i++) sChanges.push(rList[i] - rList[i - 1]);
    const sAvgChangePct = sChanges.length > 0
      ? (sChanges.reduce((a, b) => a + b, 0) / sChanges.length) * 100
      : 0;

    const methods = defs.map((d) => {
      const base = projectAt(baseYear, d.key);
      const intermediate = projectAt(interYear, d.key);
      const ultimate = projectAt(ultYear, d.key);
      const ratioToLast = ultimate / Math.max(1, last.pop);
      const cagrPct = (Math.pow(Math.max(ratioToLast, 1e-6), 1 / yearsToUlt) - 1) * 100;
      const projRatioB = base / Math.max(1, last.pop);
      const projRatioI = intermediate / Math.max(1, last.pop);
      const projRatioU = ratioToLast;
      const projectBase = projSeedPop > 0 ? Math.round(projSeedPop * projRatioB) : base;
      const projectInter = projSeedPop > 0 ? Math.round(projSeedPop * projRatioI) : intermediate;
      const projectUlt = projSeedPop > 0 ? Math.round(projSeedPop * projRatioU) : ultimate;
      const exceedsSaturation = projectUlt > saturationPop;
      return {
        key: d.key,
        shortName: d.shortName,
        color: d.color,
        name: d.name,
        hi: d.hi,
        base,
        intermediate,
        ultimate,
        projectBase,
        projectInter,
        projectUlt,
        ratioToLast: Number(ratioToLast.toFixed(3)),
        cagrPct: Number(cagrPct.toFixed(2)),
        designUltimate: Math.min(projectUlt, saturationPop),
        exceedsSaturation
      };
    });

    // CPHEEO Annexure 2.8 Diagnostic Warnings
    const warnings = [];
    if (sAvgChangePct > 0.05) {
      warnings.push({
        code: 'decr_not_declining',
        en: `Decadal growth rate is NOT declining (avg change S = +${sAvgChangePct.toFixed(2)}%/decade) — CPHEEO Annexure 2.8: Decreasing Rate method is only for cities with falling growth rate.`,
        hi: `दशक-वार वृद्धि दर घट नहीं रही (औसत बदलाव S = +${sAvgChangePct.toFixed(2)}% प्रति दशक) — CPHEEO Annexure 2.8: घटती दर विधि केवल घटती वृद्धि वाले शहरों के लिए है।`
      });
    }
    const ults = methods.map((m) => m.ultimate);
    const minUlt = Math.min(...ults), maxUlt = Math.max(...ults);
    if (minUlt > 0 && maxUlt / minUlt > 1.75) {
      warnings.push({
        code: 'wide_spread',
        en: `Large spread across methods at +30 yr (${(minUlt / last.pop).toFixed(2)}× to ${(maxUlt / last.pop).toFixed(2)}×) — verify selected method carefully.`,
        hi: `विधियों में बड़ा अंतर (+30 वर्ष पर ${(minUlt / last.pop).toFixed(2)}× से ${(maxUlt / last.pop).toFixed(2)}×) — अपनाई विधि सोचकर चुनें।`
      });
    }

    // CPHEEO selection heuristic
    let recommendedKey = 'incremental';
    if (drDrops.length > 0 && avgDrop > 0.025 && lastRate < rList[0]) {
      recommendedKey = 'decreasing';
    } else if ((projSeedPop || last.pop) / areaHa > maxDensityPpha * 0.72) {
      recommendedKey = 'arithmetical';
    } else if (yBar < -0.15 * Math.abs(xBar)) {
      recommendedKey = 'arithmetical';
    }

    const selectedKey = (p.selectedMethod && methods.some((m) => m.key === p.selectedMethod))
      ? p.selectedMethod
      : recommendedKey;
    const chosen = methods.find((m) => m.key === selectedKey) || methods[1];
    const capAtSaturation = p.capAtSaturation !== false;
    const designPopUlt = capAtSaturation ? chosen.designUltimate : chosen.projectUlt;
    const designPopInter = capAtSaturation ? Math.min(chosen.projectInter, saturationPop) : chosen.projectInter;
    const designPopBase = capAtSaturation ? Math.min(chosen.projectBase, saturationPop) : chosen.projectBase;

    const toMld = (pop) => {
      const floatPop = pop * (floatingPct / 100);
      const netMld = (pop * lpcd + floatPop * 45) / 1e6;
      const fireMld = pop >= 50000 ? (100 * Math.sqrt(pop / 1000)) / 1000 : (pop >= 20000 ? (50 * Math.sqrt(pop / 1000)) / 1000 : 0);
      return netMld / Math.max(0.5, 1 - lossPct / 100) + fireMld;
    };

    const baseMld = toMld(designPopBase);
    const interMld = toMld(designPopInter);
    const ultMld = toMld(designPopUlt);
    const ultAvgLps = ultMld * MLD_TO_LPS;
    const ultPeakLps = ultAvgLps * peakFactor;

    return {
      series,
      baseYear,
      interYear,
      ultYear,
      areaHa,
      maxDensityPpha,
      saturationPop,
      lpcd,
      lossPct,
      peakFactor,
      floatingPct,
      xBar,
      yBar,
      rGeomPct: rGeom * 100,
      sAvgChangePct: Number(sAvgChangePct.toFixed(2)),
      warnings,
      recommendedKey,
      selectedKey,
      chosen,
      methods,
      designPopBase,
      designPopInter,
      designPopUlt,
      baseMld,
      interMld,
      ultMld,
      ultAvgLps,
      ultPeakLps,
      saturationTriggered: chosen.projectUlt > saturationPop
    };
  }

  // CPHEEO Annexure 2.7 Ward-Wise Character Multipliers & Auto-Classification
  const WARD_CHARACTERS = {
    core:   { key: 'core',   label: 'Saturated (Core)',           hi: 'Saturated (Core)',          minDensity: 585, mBase: 1.01, mInter: 1.10, mUlt: 1.20 },
    high:   { key: 'high',   label: 'High (Proximal Developed)',  hi: 'High (विकसित निकटवर्ती)',     minDensity: 310, mBase: 1.02, mInter: 1.20, mUlt: 1.40 },
    medium: { key: 'medium', label: 'Medium (Proximal Developing)', hi: 'Medium (विकासशील)',         minDensity: 170, mBase: 1.03, mInter: 1.32, mUlt: 1.70 },
    low:    { key: 'low',    label: 'Low (Far-open)',             hi: 'Low (बाहरी खुला क्षेत्र)',      minDensity: 0,   mBase: 1.05, mInter: 1.46, mUlt: 2.05 }
  };

  function autoClassifyWardsByDensity(wards) {
    if (!Array.isArray(wards)) return [];
    return wards.map((w) => {
      const area = Math.max(0.1, num(w.areaHa, 50));
      const dens = num(w.pop, 0) / area;
      let ch = 'low';
      if (dens > WARD_CHARACTERS.core.minDensity) ch = 'core';
      else if (dens > WARD_CHARACTERS.high.minDensity) ch = 'high';
      else if (dens > WARD_CHARACTERS.medium.minDensity) ch = 'medium';
      return Object.assign({}, w, { character: ch });
    });
  }

  function computeWardPopulationModel(wards, forecast, opts) {
    const list = Array.isArray(wards) ? wards : [];
    const o = opts || {};
    const satDensity = Math.max(50, num(o.saturationDensity, 1880));
    const charMults = Object.assign({}, WARD_CHARACTERS, o.charMults || {});

    let totalCurPop = 0, totalAreaHa = 0, totalBase = 0, totalInter = 0, totalUlt = 0;
    const satWarnings = [];

    const rows = list.map((w, idx) => {
      const pop = Math.max(0, Math.round(num(w.pop, 0)));
      const pct = Math.max(0, Math.min(100, num(w.pctCovered, 100)));
      const covPop = Math.round(pop * (pct / 100));
      const areaHa = Math.max(0.5, num(w.areaHa, 50));
      const hh = Math.max(0, Math.round(num(w.households, Math.round(pop / 5))));
      const chKey = charMults[w.character] ? w.character : 'medium';
      const cm = charMults[chKey];
      const baseP = Math.round(covPop * cm.mBase);
      const interP = Math.round(covPop * cm.mInter);
      const ultP = Math.round(covPop * cm.mUlt);
      const curDensity = pop / areaHa;
      const ultDensity = ultP / areaHa;
      const satFlag = ultDensity > satDensity;
      if (satFlag) satWarnings.push(`${w.name || 'Ward ' + (idx + 1)} (${Math.round(ultDensity)}/ha > ${satDensity}/ha)`);

      totalCurPop += covPop;
      totalAreaHa += areaHa;
      totalBase += baseP;
      totalInter += interP;
      totalUlt += ultP;

      return {
        no: w.no || (idx + 1),
        name: w.name || `Ward ${idx + 1}`,
        character: chKey,
        pop,
        pctCovered: pct,
        covPop,
        households: hh,
        areaHa,
        curDensity: Math.round(curDensity),
        ultDensity: Math.round(ultDensity),
        basePop: baseP,
        interPop: interP,
        ultPop: ultP,
        exceedsSaturation: satFlag
      };
    });

    const advisories = [];
    if (charMults.core.mUlt > 1.15) {
      advisories.push({
        en: `Saturated (Core) +30yr multiplier (${charMults.core.mUlt}×) > 1.10 — CPHEEO Annexure 2.7 p.974 advises keeping core multiplier near 1.0–1.1 unless FSI increases.`,
        hi: `Saturated (Core) का +30 गुणक (${charMults.core.mUlt}×) 1.1 से ऊपर है — CPHEEO Annexure 2.7 p.974 के अनुसार कोर का गुणक 1.0–1.1 के पास रखें।`
      });
    }
    if (satWarnings.length > 0) {
      advisories.push({
        en: `Saturation density exceeded in: ${satWarnings.join(', ')}`,
        hi: `सैचुरेशन घनत्व सीमा पार: ${satWarnings.join(', ')}`
      });
    }

    return {
      rows,
      wardCount: rows.length,
      totalCurPop,
      totalAreaHa: Number(totalAreaHa.toFixed(1)),
      totalBase,
      totalInter,
      totalUlt,
      effectiveUltRatio: totalCurPop > 0 ? Number((totalUlt / totalCurPop).toFixed(4)) : 1,
      advisories
    };
  }

  function buildPopulationChartSVG(pf) {
    if (!pf || !Array.isArray(pf.series) || pf.series.length < 2) return '';
    const W = 470, H = 200;
    const padL = 50, padR = 96, padT = 16, padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const minYr = pf.series[0].year;
    const maxYr = pf.ultYear;
    const spanYr = Math.max(1, maxYr - minYr);

    const allVals = pf.series.map((s) => s.pop);
    pf.methods.forEach((m) => allVals.push(m.base, m.intermediate, m.ultimate));
    const maxVal = Math.max(...allVals, 1000) * 1.08;

    const sx = (yr) => padL + ((yr - minYr) / spanYr) * plotW;
    const sy = (val) => padT + plotH - (val / maxVal) * plotH;
    const fmtPop = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}k` : String(v));

    // Y gridlines
    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const v = maxVal * f;
      const y = sy(v).toFixed(1);
      return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#e2e8f0" stroke-width="0.9"/><text x="${padL - 5}" y="${Number(y) + 3}" text-anchor="end" font-size="9" fill="#64748b">${fmtPop(v)}</text>`;
    }).join('');

    // Historical census dashed path + dots
    const histPts = pf.series.map((s) => `${sx(s.year).toFixed(1)},${sy(s.pop).toFixed(1)}`).join(' ');
    const histDots = pf.series.map((s) => `<circle cx="${sx(s.year).toFixed(1)}" cy="${sy(s.pop).toFixed(1)}" r="2.8" fill="#475569" stroke="#ffffff" stroke-width="1"/>`).join('');

    const lastPt = pf.series[pf.series.length - 1];
    // Sort endpoints for clean non-overlapping right labels
    const labelMeta = pf.methods.map((m) => ({
      m,
      rawY: sy(m.ultimate)
    })).sort((a, b) => a.rawY - b.rawY);
    for (let i = 1; i < labelMeta.length; i++) {
      if (labelMeta[i].rawY - labelMeta[i - 1].rawY < 13) {
        labelMeta[i].rawY = labelMeta[i - 1].rawY + 13;
      }
    }
    const labelYMap = new Map(labelMeta.map((x) => [x.m.key, Math.min(padT + plotH, x.rawY)]));

    const curves = pf.methods.map((m) => {
      const isSel = m.key === pf.selectedKey;
      const pts = [
        `${sx(lastPt.year).toFixed(1)},${sy(lastPt.pop).toFixed(1)}`,
        `${sx(pf.baseYear).toFixed(1)},${sy(m.base).toFixed(1)}`,
        `${sx(pf.interYear).toFixed(1)},${sy(m.intermediate).toFixed(1)}`,
        `${sx(pf.ultYear).toFixed(1)},${sy(m.ultimate).toFixed(1)}`
      ].join(' ');
      const endX = sx(pf.ultYear);
      const endY = sy(m.ultimate);
      const lblY = labelYMap.get(m.key) ?? endY;
      return `
        <polyline points="${pts}" fill="none" stroke="${m.color}" stroke-width="${isSel ? 2.6 : 1.5}" opacity="${isSel ? 1 : 0.82}"/>
        <circle cx="${endX.toFixed(1)}" cy="${endY.toFixed(1)}" r="${isSel ? 3.5 : 2.3}" fill="${m.color}"/>
        <text x="${(endX + 6).toFixed(1)}" y="${(lblY + 3).toFixed(1)}" font-size="${isSel ? '9.5' : '8.8'}" font-weight="${isSel ? '700' : '500'}" fill="${m.color}">${m.shortName} ${fmtPop(m.ultimate)}</text>
      `;
    }).join('');

    return `
      <svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" style="background:#ffffff;border:1px solid #cbd5e1;border-radius:7px">
        ${yTicks}
        <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="#334155" stroke-width="1"/>
        <polyline points="${histPts}" fill="none" stroke="#64748b" stroke-width="1.8" stroke-dasharray="4,3"/>
        ${histDots}
        ${curves}
        <text x="${sx(minYr).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="9" fill="#475569">${minYr}</text>
        <text x="${sx(pf.baseYear).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="9" font-weight="600" fill="#0369a1">${pf.baseYear}</text>
        <text x="${sx(pf.ultYear).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="9" font-weight="700" fill="#0f172a">${pf.ultYear}</text>
      </svg>`;
  }

  // =========================================================================
  // 2. SMART NODAL LOAD ALLOCATION (PIPE-LENGTH / THIESSEN VORONOI / EQUAL)
  // =========================================================================
  function allocateNodalDemands(network, opts) {
    const o = opts || {};
    const method = (o.method === 'thiessen' || o.method === 'equal') ? o.method : 'pipeLength';
    const totalDemandLps = Math.max(0, num(o.totalDemandLps, num(o.totalDemandMld, 0) * MLD_TO_LPS));
    const connectedOnly = Boolean(o.connectedOnly);
    const results = o.results || null;

    const allNodes = (network && Array.isArray(network.nodes)) ? network.nodes : [];
    const links = (network && Array.isArray(network.links)) ? network.links : [];

    let junctions = allNodes.filter((n) => n.type === 'junction');
    if (connectedOnly && results && results.ok && results.nodeResults) {
      const conn = junctions.filter((n) => results.nodeResults[n.id] && results.nodeResults[n.id].connected);
      if (conn.length > 0) junctions = conn;
    }

    const allocations = new Map();
    if (junctions.length === 0 || totalDemandLps <= 0) {
      return {
        method,
        totalDemandLps,
        junctionCount: junctions.length,
        minDemandLps: 0,
        maxDemandLps: 0,
        avgDemandLps: 0,
        allocations
      };
    }

    const weights = new Map();
    junctions.forEach((n) => weights.set(n.id, 0));

    if (method === 'equal') {
      junctions.forEach((n) => weights.set(n.id, 1));
    } else if (method === 'pipeLength') {
      for (let i = 0; i < links.length; i++) {
        const l = links[i];
        if (l.type !== 'pipe' || l.status === 'closed' || l.barrierBlocked) continue;
        const len = Math.max(1, num(l.length, 50));
        if (weights.has(l.from)) weights.set(l.from, weights.get(l.from) + len * 0.5);
        if (weights.has(l.to)) weights.set(l.to, weights.get(l.to) + len * 0.5);
      }
      // Ensure isolated junctions receive a small floor weight only if no pipes exist
      let sumW = 0;
      weights.forEach((w) => { sumW += w; });
      if (sumW <= 1e-9) junctions.forEach((n) => weights.set(n.id, 1));
    } else if (method === 'thiessen') {
      // Fast Spatial-Grid Voronoi Area Estimation (O(N), handles 16k+ nodes cleanly!)
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < junctions.length; i++) {
        const n = junctions[i];
        if (n.x < minX) minX = n.x;
        if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.y > maxY) maxY = n.y;
      }
      const spanX = Math.max(1, maxX - minX);
      const spanY = Math.max(1, maxY - minY);
      const padX = spanX * 0.05;
      const padY = spanY * 0.05;
      minX -= padX; maxX += padX; minY -= padY; maxY += padY;
      const wSpan = maxX - minX;
      const hSpan = maxY - minY;

      // Grid resolution bounded to max 72x72 (~5,184 sample cells) with hash bucket lookup
      const gridN = Math.min(72, Math.max(24, Math.round(Math.sqrt(junctions.length) * 3.5)));
      const cellW = wSpan / gridN;
      const cellH = hSpan / gridN;

      // Build coarse hash grid of junctions for O(1) nearest search
      const bN = Math.max(4, Math.min(48, Math.round(Math.sqrt(junctions.length))));
      const bw = wSpan / bN;
      const bh = hSpan / bN;
      const buckets = Array.from({ length: bN * bN }, () => []);
      for (let i = 0; i < junctions.length; i++) {
        const n = junctions[i];
        const bx = Math.max(0, Math.min(bN - 1, Math.floor((n.x - minX) / bw)));
        const by = Math.max(0, Math.min(bN - 1, Math.floor((n.y - minY) / bh)));
        buckets[by * bN + bx].push(n);
      }

      for (let gx = 0; gx < gridN; gx++) {
        const sx = minX + (gx + 0.5) * cellW;
        const bx0 = Math.max(0, Math.min(bN - 1, Math.floor((sx - minX) / bw)));
        for (let gy = 0; gy < gridN; gy++) {
          const sy = minY + (gy + 0.5) * cellH;
          const by0 = Math.max(0, Math.min(bN - 1, Math.floor((sy - minY) / bh)));

          let bestId = null;
          let bestD2 = Infinity;
          for (let rad = 0; rad <= Math.min(6, bN); rad++) {
            const xLo = Math.max(0, bx0 - rad), xHi = Math.min(bN - 1, bx0 + rad);
            const yLo = Math.max(0, by0 - rad), yHi = Math.min(bN - 1, by0 + rad);
            for (let bx = xLo; bx <= xHi; bx++) {
              for (let by = yLo; by <= yHi; by++) {
                if (rad > 0 && bx > xLo && bx < xHi && by > yLo && by < yHi) continue;
                const list = buckets[by * bN + bx];
                for (let k = 0; k < list.length; k++) {
                  const nd = list[k];
                  const d2 = (nd.x - sx) * (nd.x - sx) + (nd.y - sy) * (nd.y - sy);
                  if (d2 < bestD2) { bestD2 = d2; bestId = nd.id; }
                }
              }
            }
            if (bestId !== null && rad >= 1) break;
          }
          if (bestId !== null) weights.set(bestId, (weights.get(bestId) || 0) + 1);
        }
      }

      // Ensure every junction gets at least 0.25 cell weight so dense junctions are never zeroed out
      junctions.forEach((n) => {
        if ((weights.get(n.id) || 0) < 0.25) weights.set(n.id, 0.25);
      });
    }

    let totalW = 0;
    weights.forEach((w) => { totalW += w; });
    if (totalW <= 1e-9) totalW = 1;

    let minD = Infinity, maxD = -Infinity;
    weights.forEach((w, id) => {
      const q = Number(((w / totalW) * totalDemandLps).toFixed(5));
      allocations.set(id, q);
      if (q < minD) minD = q;
      if (q > maxD) maxD = q;
    });

    return {
      method,
      totalDemandLps,
      junctionCount: junctions.length,
      minDemandLps: Number.isFinite(minD) ? minD : 0,
      maxDemandLps: Number.isFinite(maxD) ? maxD : 0,
      avgDemandLps: totalDemandLps / junctions.length,
      allocations
    };
  }

  function applyNodalDemands(network, alloc) {
    if (!network || !alloc || !(alloc.allocations instanceof Map)) return 0;
    let updated = 0;
    for (let i = 0; i < network.nodes.length; i++) {
      const n = network.nodes[i];
      if (n.type !== 'junction') continue;
      if (alloc.allocations.has(n.id)) {
        n.demand = alloc.allocations.get(n.id);
        updated++;
      }
    }
    return updated;
  }

  // =========================================================================
  // 3. LONGITUDINAL SECTION (L-SECTION) — SEWER & WATER TRUNK + AUTOCAD DXF
  // =========================================================================
  function extractTrunkProfile(network, results, opts) {
    const o = opts || {};
    const nodes = (network && Array.isArray(network.nodes)) ? network.nodes : [];
    const links = (network && Array.isArray(network.links)) ? network.links : [];
    const isSewer = Boolean(o.isSewer || (results && results.isSewer));
    const defaultCoverM = Math.max(0.5, num(o.defaultCoverM, isSewer ? 1.5 : 1.2));

    if (nodes.length < 2 || links.length === 0) {
      return { ok: false, error: 'Need at least 2 connected nodes to generate L-Section.', stations: [], segments: [] };
    }

    const nodeById = new Map();
    const adj = new Map();
    for (let i = 0; i < nodes.length; i++) {
      nodeById.set(nodes[i].id, nodes[i]);
      adj.set(nodes[i].id, []);
    }
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      if (l.status === 'closed' || l.barrierBlocked) continue;
      if (!adj.has(l.from) || !adj.has(l.to)) continue;
      const len = Math.max(1, num(l.length, 50));
      adj.get(l.from).push({ to: l.to, link: l, len });
      adj.get(l.to).push({ to: l.from, link: l, len });
    }

    const dijkstraFrom = (startId) => {
      const dist = new Map();
      const prev = new Map();
      const visited = new Set();
      dist.set(startId, 0);
      // Simple binary-heap-free priority queue (fast for <5k trunk; capped safely)
      const pq = [{ id: startId, d: 0 }];
      while (pq.length > 0) {
        let bestI = 0;
        for (let i = 1; i < pq.length; i++) if (pq[i].d < pq[bestI].d) bestI = i;
        const cur = pq.splice(bestI, 1)[0];
        if (visited.has(cur.id)) continue;
        visited.add(cur.id);
        const nbrs = adj.get(cur.id) || [];
        for (let k = 0; k < nbrs.length; k++) {
          const e = nbrs[k];
          const nd = cur.d + e.len;
          if (!dist.has(e.to) || nd < dist.get(e.to)) {
            dist.set(e.to, nd);
            prev.set(e.to, { from: cur.id, link: e.link, len: e.len });
            pq.push({ id: e.to, d: nd });
          }
        }
      }
      return { dist, prev };
    };

    let startId = o.startNodeId && nodeById.has(o.startNodeId) ? o.startNodeId : null;
    let endId = o.endNodeId && nodeById.has(o.endNodeId) ? o.endNodeId : null;

    if (!startId) {
      // Auto-select start: Reservoir/Tank in Water mode, or highest GL junction in Sewer mode
      const sources = nodes.filter((n) => (n.type === 'reservoir' || n.type === 'tank') && (adj.get(n.id) || []).length > 0);
      if (!isSewer && sources.length > 0) {
        startId = sources[0].id;
      } else {
        let best = null;
        for (let i = 0; i < nodes.length; i++) {
          if ((adj.get(nodes[i].id) || []).length === 0) continue;
          if (!best || num(nodes[i].elevation, 0) > num(best.elevation, 0)) best = nodes[i];
        }
        startId = best ? best.id : nodes[0].id;
      }
    }

    const dj = dijkstraFrom(startId);
    if (!endId || !dj.dist.has(endId) || endId === startId) {
      // Pick farthest reachable node along pipe network
      let farId = null, farDist = -1;
      dj.dist.forEach((d, nid) => {
        if (nid !== startId && d > farDist) { farDist = d; farId = nid; }
      });
      endId = farId;
    }

    if (!endId || !dj.prev.has(endId)) {
      return { ok: false, error: 'Selected Start and End nodes are not connected by open pipes.', stations: [], segments: [] };
    }

    // Reconstruct path
    const pathNodes = [];
    const pathLinks = [];
    let cur = endId;
    while (cur && cur !== startId) {
      const step = dj.prev.get(cur);
      if (!step) break;
      pathNodes.push(cur);
      pathLinks.push(step.link);
      cur = step.from;
    }
    pathNodes.push(startId);
    pathNodes.reverse();
    pathLinks.reverse();

    const stations = [];
    const segments = [];
    let ch = 0;

    for (let i = 0; i < pathNodes.length; i++) {
      const nd = nodeById.get(pathNodes[i]);
      const nr = (results && results.ok && results.nodeResults) ? results.nodeResults[nd.id] : null;
      const gl = num(nd.elevation, 100);
      const il = (nr && Number.isFinite(nr.il))
        ? nr.il
        : (nd.il !== null && nd.il !== undefined && Number.isFinite(Number(nd.il)))
        ? Number(nd.il)
        : Number((gl - defaultCoverM).toFixed(2));
      const depth = Math.max(0.1, gl - il);
      const hgl = (nr && nr.connected && Number.isFinite(nr.head)) ? nr.head : null;
      const pressure = (nr && nr.connected && Number.isFinite(nr.pressure)) ? nr.pressure : null;

      stations.push({
        index: i,
        nodeId: nd.id,
        label: nd.label || nd.id,
        type: nd.type,
        chainage: Number(ch.toFixed(1)),
        gl: Number(gl.toFixed(2)),
        il: Number(il.toFixed(2)),
        depth: Number(depth.toFixed(2)),
        hgl: hgl !== null ? Number(hgl.toFixed(2)) : null,
        pressure: pressure !== null ? Number(pressure.toFixed(2)) : null
      });

      if (i < pathLinks.length) {
        const l = pathLinks[i];
        const lr = (results && results.ok && results.linkResults) ? results.linkResults[l.id] : null;
        const lenM = Math.max(1, num(l.length, 50));
        const nextNd = nodeById.get(pathNodes[i + 1]);
        const nextNr = (results && results.ok && results.nodeResults) ? results.nodeResults[nextNd.id] : null;
        const nextGl = num(nextNd.elevation, 100);
        const nextIl = (nextNr && Number.isFinite(nextNr.il))
          ? nextNr.il
          : (nextNd.il !== null && nextNd.il !== undefined && Number.isFinite(Number(nextNd.il)))
          ? Number(nextNd.il)
          : Number((nextGl - defaultCoverM).toFixed(2));
        const dIl = il - nextIl;
        const slope = dIl / lenM;
        const slopeRatio = Math.abs(slope) > 1e-5
          ? `${slope > 0 ? '' : '-'}1:${Math.round(1 / Math.abs(slope))}`
          : 'FLAT';
        const diaMm = num(l.diameter, 150);
        const mat = (l.material && String(l.material).trim()) || (isSewer ? 'RCC' : (diaMm <= 200 ? 'HDPE' : 'DI'));

        segments.push({
          linkId: l.id,
          label: l.label || l.id,
          fromCh: Number(ch.toFixed(1)),
          toCh: Number((ch + lenM).toFixed(1)),
          length: lenM,
          diameter: diaMm,
          material: mat,
          slope,
          slopeRatio,
          velocity: lr && lr.active ? Number(Math.abs(lr.velocity || 0).toFixed(2)) : null,
          flowLps: lr && lr.active ? Number(Math.abs(lr.flowLps || 0).toFixed(2)) : null,
          depthRatio: lr && lr.active && Number.isFinite(lr.depthRatio) ? Number(lr.depthRatio.toFixed(2)) : null
        });
        ch += lenM;
      }
    }

    const allElevs = [];
    stations.forEach((s) => {
      allElevs.push(s.gl, s.il);
      if (!isSewer && s.hgl !== null) allElevs.push(s.hgl);
    });
    const minElev = Math.min(...allElevs);
    const maxElev = Math.max(...allElevs);
    const datum = Math.floor(minElev / 2) * 2 - 2;
    const maxDepth = Math.max(...stations.map((s) => s.depth));

    return {
      ok: true,
      isSewer,
      title: `${isSewer ? 'SEWER' : 'WATER TRUNK'} L-SECTION: ${stations[0].label} -> ${stations[stations.length - 1].label}`,
      totalLengthM: Number(ch.toFixed(1)),
      stationCount: stations.length,
      datum,
      minElev,
      maxElev,
      maxDepth,
      vExag: Math.max(1, num(o.vExag, 10)),
      stations,
      segments
    };
  }

  function buildLSectionSVG(profile) {
    if (!profile || !profile.ok || profile.stations.length < 2) {
      return '<div style="padding:14px;color:#64748b;font-size:12px">No connected trunk path available for L-Section.</div>';
    }
    const W = 720, H = 250;
    const padL = 52, padR = 24, padT = 22, padB = 42;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const maxCh = Math.max(1, profile.totalLengthM);
    const minY = profile.datum;
    const maxY = Math.max(minY + 4, profile.maxElev + 2);
    const spanY = maxY - minY;

    const sx = (ch) => padL + (ch / maxCh) * plotW;
    const sy = (el) => padT + plotH - ((el - minY) / spanY) * plotH;

    const glPts = profile.stations.map((s) => `${sx(s.chainage).toFixed(1)},${sy(s.gl).toFixed(1)}`).join(' ');
    const ilPts = profile.stations.map((s) => `${sx(s.chainage).toFixed(1)},${sy(s.il).toFixed(1)}`).join(' ');
    const hglSt = profile.stations.filter((s) => s.hgl !== null);
    const hglPts = (!profile.isSewer && hglSt.length >= 2)
      ? hglSt.map((s) => `${sx(s.chainage).toFixed(1)},${sy(s.hgl).toFixed(1)}`).join(' ')
      : '';

    const shafts = profile.stations.map((s, idx) => {
      const x = sx(s.chainage).toFixed(1);
      const y1 = sy(s.gl).toFixed(1);
      const y2 = sy(s.il).toFixed(1);
      const showLbl = profile.stations.length <= 14 || idx === 0 || idx === profile.stations.length - 1 || idx % Math.ceil(profile.stations.length / 10) === 0;
      return `
        <line x1="${x}" y1="${y1}" x2="${x}" y2="${padT + plotH}" stroke="#cbd5e1" stroke-dasharray="2,2" stroke-width="0.9"/>
        <line x1="${x}" y1="${y1}" x2="${x}" y2="${y2}" stroke="#1e293b" stroke-width="2"/>
        <circle cx="${x}" cy="${y2}" r="2.6" fill="#0284c7"/>
        ${showLbl ? `<text x="${x}" y="${padT + plotH + 14}" text-anchor="middle" font-size="9" fill="#334155">${escXml(s.label)}</text><text x="${x}" y="${padT + plotH + 26}" text-anchor="middle" font-size="8.5" fill="#64748b">${Math.round(s.chainage)}m</text>` : ''}
      `;
    }).join('');

    const yTicks = [];
    for (let k = 0; k <= 4; k++) {
      const v = minY + (spanY * k) / 4;
      const y = sy(v).toFixed(1);
      yTicks.push(`<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#e2e8f0" stroke-width="0.8"/><text x="${padL - 6}" y="${Number(y) + 3}" text-anchor="end" font-size="9" fill="#64748b">${v.toFixed(1)}</text>`);
    }

    return `
      <svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" style="background:#ffffff;border:1px solid #cbd5e1;border-radius:7px">
        ${yTicks.join('')}
        ${shafts}
        <polyline points="${glPts}" fill="none" stroke="#16a34a" stroke-width="2.2"/>
        <polyline points="${ilPts}" fill="none" stroke="#0284c7" stroke-width="2.4"/>
        ${hglPts ? `<polyline points="${hglPts}" fill="none" stroke="#d97706" stroke-width="1.8" stroke-dasharray="5,3"/>` : ''}
        <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="#334155" stroke-width="1.2"/>
        <text x="${padL}" y="13" font-size="10" font-weight="700" fill="#0f172a">Datum: ${profile.datum.toFixed(1)} m  |  L = ${profile.totalLengthM} m  |  Max Depth = ${profile.maxDepth.toFixed(2)} m</text>
        <g transform="translate(${W - 210}, 5)">
          <line x1="0" y1="6" x2="14" y2="6" stroke="#16a34a" stroke-width="2.2"/><text x="18" y="9" font-size="9" fill="#166534">GL</text>
          <line x1="44" y1="6" x2="58" y2="6" stroke="#0284c7" stroke-width="2.4"/><text x="62" y="9" font-size="9" fill="#0369a1">Invert/Pipe</text>
          ${hglPts ? '<line x1="126" y1="6" x2="140" y2="6" stroke="#d97706" stroke-width="1.8" stroke-dasharray="4,2"/><text x="144" y="9" font-size="9" fill="#b45309">HGL</text>' : ''}
        </g>
      </svg>`;
  }

  function exportLSectionDXF(profile) {
    if (!profile || !profile.ok || profile.stations.length < 2) return '';
    const vExag = profile.vExag || 10;
    const datum = profile.datum;
    const totalL = Math.max(10, profile.totalLengthM);
    const leftMargin = Math.max(45, totalL * 0.12);
    const rowH = Math.max(8, (profile.maxElev - datum) * vExag * 0.14);
    const txtH = Math.max(1.8, Math.min(rowH * 0.34, totalL * 0.012));

    const out = [];
    const add = (...vals) => { for (let i = 0; i < vals.length; i++) out.push(String(vals[i])); };
    const line = (layer, col, x1, y1, x2, y2) => {
      add(0, 'LINE', 8, layer, 62, col, 10, x1.toFixed(3), 20, y1.toFixed(3), 30, '0.0', 11, x2.toFixed(3), 21, y2.toFixed(3), 31, '0.0');
    };
    const text = (layer, col, x, y, h, str, rot = 0) => {
      add(0, 'TEXT', 8, layer, 62, col, 10, x.toFixed(3), 20, y.toFixed(3), 30, '0.0', 40, h.toFixed(3), 50, rot.toFixed(1), 1, String(str));
    };

    // Minimal clean AutoCAD R12 (AC1009) DXF header + layers + entities
    add(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 0, 'ENDSEC');
    add(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, 5);
    const layers = [
      ['LSEC_GL', 3],
      ['LSEC_PIPE', 5],
      ['LSEC_HGL', 2],
      ['LSEC_GRID', 8],
      ['LSEC_TEXT', 7]
    ];
    layers.forEach(([nm, col]) => add(0, 'LAYER', 2, nm, 70, 0, 62, col, 6, 'CONTINUOUS'));
    add(0, 'ENDTAB', 0, 'ENDSEC');
    add(0, 'SECTION', 2, 'ENTITIES');

    const yProf = (el) => (el - datum) * vExag;
    const xPos = (ch) => leftMargin + ch;

    // Title Banner above profile
    const topY = yProf(profile.maxElev) + rowH * 1.4;
    text('LSEC_TEXT', 7, 0, topY, txtH * 1.45, `${profile.title}  |  DATUM: ${datum.toFixed(2)}m  |  V-EXAG: ${vExag}x`);

    // 7-Row Indian PHE / Jal Nigam Datum Table below Y = 0
    const rowLabels = [
      'NODE / MANHOLE',
      'CHAINAGE (m)',
      'GROUND LEVEL GL (m)',
      'INVERT LEVEL IL (m)',
      'DEPTH OF CUTTING (m)',
      'PIPE DIA / MATERIAL',
      profile.isSewer ? 'SLOPE / d/D RATIO' : 'HGL (m) / PRESS (m)'
    ];
    const tableBotY = -rowLabels.length * rowH;

    // Horizontal datum & table lines
    for (let r = 0; r <= rowLabels.length; r++) {
      const y = -r * rowH;
      line('LSEC_GRID', r === 0 ? 7 : 8, 0, y, xPos(totalL), y);
      if (r < rowLabels.length) {
        text('LSEC_TEXT', 7, 2.5, y - rowH * 0.65, txtH * 0.92, rowLabels[r]);
      }
    }
    line('LSEC_GRID', 7, 0, 0, 0, tableBotY);
    line('LSEC_GRID', 7, leftMargin, 0, leftMargin, tableBotY);
    line('LSEC_GRID', 7, xPos(totalL), 0, xPos(totalL), tableBotY);

    // Draw Stations (Vertical shafts, station gridlines & datum text)
    for (let i = 0; i < profile.stations.length; i++) {
      const s = profile.stations[i];
      const x = xPos(s.chainage);
      const yGl = yProf(s.gl);
      const yIl = yProf(s.il);

      line('LSEC_GRID', 8, x, tableBotY, x, yGl);
      line('LSEC_PIPE', 5, x, yIl, x, yGl); // Manhole / Node shaft

      const tx = x + txtH * 0.35;
      text('LSEC_TEXT', 7, tx, -0.85 * rowH, txtH * 0.88, s.label, 90);
      text('LSEC_TEXT', 7, tx, -1.85 * rowH, txtH * 0.85, s.chainage.toFixed(1), 90);
      text('LSEC_TEXT', 3, tx, -2.85 * rowH, txtH * 0.85, s.gl.toFixed(2), 90);
      text('LSEC_TEXT', 5, tx, -3.85 * rowH, txtH * 0.85, s.il.toFixed(2), 90);
      text('LSEC_TEXT', 1, tx, -4.85 * rowH, txtH * 0.85, s.depth.toFixed(2), 90);

      if (!profile.isSewer && s.hgl !== null) {
        text('LSEC_TEXT', 2, tx, -6.85 * rowH, txtH * 0.8, `${s.hgl.toFixed(1)}/${s.pressure !== null ? s.pressure.toFixed(1) : '-'}`, 90);
      }

      if (i > 0) {
        const prev = profile.stations[i - 1];
        const seg = profile.segments[i - 1];
        const px = xPos(prev.chainage);
        const diaM = (seg ? seg.diameter : 150) / 1000;

        // Ground Level Line
        line('LSEC_GL', 3, px, yProf(prev.gl), x, yGl);
        // Pipe Invert & Crown Lines
        line('LSEC_PIPE', 5, px, yProf(prev.il), x, yIl);
        line('LSEC_PIPE', 4, px, yProf(prev.il + diaM), x, yProf(s.il + diaM));
        // Water HGL Line (when solved)
        if (!profile.isSewer && prev.hgl !== null && s.hgl !== null) {
          line('LSEC_HGL', 2, px, yProf(prev.hgl), x, yProf(s.hgl));
        }

        // Segment mid labels (Pipe Dia/Material & Slope)
        if (seg) {
          const midX = (px + x) / 2 - txtH * 2.5;
          text('LSEC_TEXT', 5, midX, -5.65 * rowH, txtH * 0.82, `D${seg.diameter} ${seg.material}`);
          if (profile.isSewer) {
            const slopeInfo = seg.depthRatio !== null ? `${seg.slopeRatio} (${seg.depthRatio})` : seg.slopeRatio;
            text('LSEC_TEXT', 2, midX, -6.65 * rowH, txtH * 0.8, slopeInfo);
          }
        }
      }
    }

    add(0, 'ENDSEC', 0, 'EOF');
    return out.join('\n') + '\n';
  }

  // =========================================================================
  // 4. CPHEEO / UPJN LIVE-FORMULA DPR COST ESTIMATE & PURE-JS XLSX BUILDER
  // =========================================================================
  const DEFAULT_SOR = {
    pipeRates: {
      80: 420, 90: 480, 100: 560, 110: 640, 125: 760, 140: 890, 150: 1180,
      160: 1260, 180: 1450, 200: 1850, 250: 2550, 300: 3420, 350: 4450,
      400: 5650, 450: 6900, 500: 8400, 600: 11200, 700: 14800, 800: 18900, 1000: 26500
    },
    excavationRateM3: 285,
    beddingRateM3: 1350,
    roadRestorationM: 680,
    ohtRatePerKl: 24500,
    cwrRatePerKl: 16800,
    tubewellUnitRate: 2850000,
    valveUnitRate: 28500,
    dmaInletUnitRate: 245000,
    hscUnitRate: 4800,
    contingencyPct: 3.0,
    centagePct: 5.0,
    gstPct: 18.0
  };

  function lookupPipeRate(diaMm, customRates) {
    const table = (customRates && customRates.pipeRates) || DEFAULT_SOR.pipeRates;
    const keys = Object.keys(table).map(Number).sort((a, b) => a - b);
    const d = Math.max(50, num(diaMm, 150));
    for (let i = 0; i < keys.length; i++) {
      if (d <= keys[i]) return table[keys[i]];
    }
    return Math.round((d / 1000) * 26500);
  }

  function computeDprEstimate(network, results, opts) {
    const o = opts || {};
    const sor = Object.assign({}, DEFAULT_SOR, o.sor || {});
    const projectName = (o.projectName || (network && network.name) || 'WaterLite Municipal Water Supply DPR').trim();
    const isSewer = Boolean(o.isSewer || (results && results.isSewer));
    const popForecast = o.popForecast || computePopulationForecast(o.popParams || {});
    const zoningPlan = Cpheeo ? Cpheeo.computeZoningPlan(o.zoningParams || {}, network, results) : { zones: [] };
    const dmaPlan = Cpheeo ? Cpheeo.computeDmaPlan(o.dmaParams || {}, network, results) : { dmas: [], totalHsc: 0 };

    const links = (network && Array.isArray(network.links)) ? network.links : [];
    const nodes = (network && Array.isArray(network.nodes)) ? network.nodes : [];

    // Aggregate pipes by (diameter, material)
    const pipeGroups = new Map();
    let totalPipeLenM = 0;
    let totalExcavM3 = 0;
    let totalBeddingM3 = 0;

    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      if (l.type !== 'pipe') continue;
      const dia = Math.round(num(l.diameter, 150));
      const mat = (l.material && String(l.material).trim()) || (isSewer ? 'RCC NP3' : (dia <= 200 ? 'HDPE PE-100' : 'DI K-7'));
      const len = Math.max(0, num(l.length, 0));
      const key = `${dia}|${mat}`;
      if (!pipeGroups.has(key)) {
        pipeGroups.set(key, {
          diameter: dia,
          material: mat,
          lengthM: 0,
          count: 0,
          ratePerM: lookupPipeRate(dia, sor)
        });
      }
      const g = pipeGroups.get(key);
      g.lengthM += len;
      g.count++;
      totalPipeLenM += len;

      // Standard CPHEEO trench width = OD + 0.6 m, avg depth = 1.2m (water) or 2.0m (sewer)
      const trenchW = Math.max(0.65, dia / 1000 + 0.6);
      const trenchD = isSewer ? 2.0 : 1.2;
      totalExcavM3 += len * trenchW * trenchD;
      totalBeddingM3 += len * trenchW * 0.15;
    }

    const pipeRows = Array.from(pipeGroups.values())
      .sort((a, b) => a.diameter - b.diameter)
      .map((g) => ({
        diameter: g.diameter,
        material: g.material,
        count: g.count,
        lengthM: Number(g.lengthM.toFixed(1)),
        ratePerM: g.ratePerM,
        amount: Math.round(g.lengthM * g.ratePerM)
      }));

    const pipeCost = pipeRows.reduce((s, r) => s + r.amount, 0);
    const excavCost = Math.round(totalExcavM3 * sor.excavationRateM3);
    const beddingCost = Math.round(totalBeddingM3 * sor.beddingRateM3);
    const roadRestoreLenM = Math.round(totalPipeLenM * 0.35);
    const roadRestoreCost = Math.round(roadRestoreLenM * sor.roadRestorationM);

    // Structures & E&M quantities from network + CPHEEO sizing
    const designPop = Math.max(100, num(o.designPopulation, popForecast.designPopUlt));
    const designMld = Math.max(0.1, num(o.designMld, popForecast.ultMld));
    const ohtCount = Math.max(nodes.filter((n) => n.type === 'tank').length, Math.max(1, zoningPlan.zones.length));
    const totalOhtKl = Math.max(100, Math.ceil((designMld * 1000 * 0.33) / 50) * 50);
    const totalCwrKl = Math.max(50, Math.ceil((totalOhtKl * 0.25) / 25) * 25);
    const tubewellCount = Math.max(1, Math.ceil(designMld / 1.2) + 1);
    const valveCount = Math.max(links.filter((l) => l.type === 'valve').length, Math.max(4, Math.round(totalPipeLenM / 250)));
    const dmaCount = Math.max(1, (dmaPlan.dmas || []).length);
    const hscCount = Math.max(10, Math.round(designPop / 5));

    const structureRows = [
      { item: `RCC Intze OHT / ESR (${ohtCount} Nos. total capacity)`, unit: 'KL', qty: totalOhtKl, rate: sor.ohtRatePerKl, sorRow: 4 },
      { item: 'RCC Clear Water Reservoir (CWR) & Pumping Sump', unit: 'KL', qty: totalCwrKl, rate: sor.cwrRatePerKl, sorRow: 5 },
      { item: 'Tubewell Drilling, Submersible Pump & Pump House (W+S)', unit: 'Nos', qty: tubewellCount, rate: sor.tubewellUnitRate, sorRow: 6 },
      { item: 'Sluice / PRV / Air / Scour Valves with Chambers', unit: 'Nos', qty: valveCount, rate: sor.valveUnitRate, sorRow: 7 },
      { item: 'DMA Metered Inlet Assembly (Bulk Meter + PRV + SCADA)', unit: 'Nos', qty: dmaCount, rate: sor.dmaInletUnitRate, sorRow: 8 },
      { item: 'House Service Connections (FHTC with MDPE & Meter)', unit: 'Nos', qty: hscCount, rate: sor.hscUnitRate, sorRow: 9 }
    ].map((r) => Object.assign(r, { amount: Math.round(r.qty * r.rate) }));

    const structuresCost = structureRows.reduce((s, r) => s + r.amount, 0);
    const civilSubTotal = pipeCost + excavCost + beddingCost + roadRestoreCost + structuresCost;
    const contingencyAmt = Math.round(civilSubTotal * (sor.contingencyPct / 100));
    const centageAmt = Math.round(civilSubTotal * (sor.centagePct / 100));
    const gstAmt = Math.round(civilSubTotal * (sor.gstPct / 100));
    const grandTotalInr = civilSubTotal + contingencyAmt + centageAmt + gstAmt;

    return {
      projectName,
      isSewer,
      sor,
      popForecast,
      zoningPlan,
      dmaPlan,
      designPop,
      designMld,
      totalPipeLenM: Number(totalPipeLenM.toFixed(1)),
      totalPipeLenKm: Number((totalPipeLenM / 1000).toFixed(2)),
      totalExcavM3: Math.round(totalExcavM3),
      totalBeddingM3: Math.round(totalBeddingM3),
      roadRestoreLenM,
      pipeRows,
      structureRows,
      costs: {
        pipeCost,
        excavCost,
        beddingCost,
        roadRestoreCost,
        structuresCost,
        civilSubTotal,
        contingencyAmt,
        centageAmt,
        gstAmt,
        grandTotalInr,
        grandTotalLakhs: grandTotalInr / 1e5,
        grandTotalCrores: grandTotalInr / 1e7,
        perCapitaInr: Math.round(grandTotalInr / Math.max(1, designPop))
      }
    };
  }

  // --- Minimal Zero-Dependency Store-ZIP + OOXML (.xlsx) Writer ---
  const CRC32_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    if (typeof Buffer !== 'undefined') return Uint8Array.from(Buffer.from(str, 'utf8'));
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return new Uint8Array(out);
  }

  function buildZipArchive(files) {
    // files: [{ name: string, content: string }]
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (let i = 0; i < files.length; i++) {
      const nameBytes = utf8Bytes(files[i].name);
      const dataBytes = utf8Bytes(files[i].content);
      const crc = crc32(dataBytes);

      const lh = new Uint8Array(30 + nameBytes.length);
      const ldv = new DataView(lh.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true);
      ldv.setUint16(6, 0x0800, true); // UTF-8 filename flag
      ldv.setUint16(8, 0, true);      // Store (no compression)
      ldv.setUint16(10, 0, true);
      ldv.setUint16(12, 0x5421, true);
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, dataBytes.length, true);
      ldv.setUint32(22, dataBytes.length, true);
      ldv.setUint16(26, nameBytes.length, true);
      ldv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cdv = new DataView(ch.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0x0800, true);
      cdv.setUint16(10, 0, true);
      cdv.setUint16(12, 0, true);
      cdv.setUint16(14, 0x5421, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, dataBytes.length, true);
      cdv.setUint32(24, dataBytes.length, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint16(30, 0, true);
      cdv.setUint16(32, 0, true);
      cdv.setUint16(34, 0, true);
      cdv.setUint16(36, 0, true);
      cdv.setUint32(38, 0, true);
      cdv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);

      localParts.push(lh, dataBytes);
      centralParts.push(ch);
      offset += lh.length + dataBytes.length;
    }

    const centralSize = centralParts.reduce((s, a) => s + a.length, 0);
    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(4, 0, true);
    edv.setUint16(6, 0, true);
    edv.setUint16(8, files.length, true);
    edv.setUint16(10, files.length, true);
    edv.setUint32(12, centralSize, true);
    edv.setUint32(16, offset, true);
    edv.setUint16(20, 0, true);

    const totalLen = offset + centralSize + eocd.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (let i = 0; i < localParts.length; i++) { out.set(localParts[i], pos); pos += localParts[i].length; }
    for (let i = 0; i < centralParts.length; i++) { out.set(centralParts[i], pos); pos += centralParts[i].length; }
    out.set(eocd, pos);
    return out;
  }

  function colLetter(idx) {
    let s = '';
    let n = idx + 1;
    while (n > 0) {
      const m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function buildWorksheetXml(rows, colWidths) {
    // cell: { t: 's'|'n'|'f', v: any, f?: string, s?: styleIdx }
    const colsXml = colWidths && colWidths.length
      ? `<cols>${colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      : '';
    const rowsXml = rows.map((row, rIdx) => {
      const rNum = rIdx + 1;
      const cellsXml = row.map((cell, cIdx) => {
        if (cell === null || cell === undefined) return '';
        const ref = `${colLetter(cIdx)}${rNum}`;
        const styleAttr = cell.s ? ` s="${cell.s}"` : '';
        if (typeof cell === 'object' && cell.f) {
          const valXml = (cell.v !== undefined && Number.isFinite(Number(cell.v))) ? `<v>${Number(cell.v)}</v>` : '';
          return `<c r="${ref}"${styleAttr}><f>${escXml(cell.f)}</f>${valXml}</c>`;
        }
        const raw = typeof cell === 'object' ? cell.v : cell;
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          return `<c r="${ref}"${styleAttr}><v>${raw}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t>${escXml(raw)}</t></is></c>`;
      }).join('');
      return `<row r="${rNum}">${cellsXml}</row>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
</worksheet>`;
  }

  function buildDprXlsxBytes(est) {
    if (!est) return new Uint8Array(0);
    // Styles: 0=default, 1=title navy, 2=table header blue, 3=bold subtotal, 4=currency #,##0, 5=bold currency, 6=decimal 0.00
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="#,##0"/>
    <numFmt numFmtId="165" formatCode="#,##0.00"/>
  </numFmts>
  <fonts count="3">
    <font><sz val="10"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
  </fonts>
  <fills count="5">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE0F2FE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="7">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="164" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
</styleSheet>`;

    // Sheet 5: SOR_Rates (Editable Schedule of Rates — all other sheets reference this sheet!)
    const sor = est.sor;
    const sorRows = [
      [{ v: 'CPHEEO / UPJN 2025-26 EDITABLE SCHEDULE OF RATES (SOR)', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }],
      [{ v: 'Code', s: 2 }, { v: 'Item Description', s: 2 }, { v: 'Unit Rate (INR)', s: 2 }, { v: 'Unit', s: 2 }],
      ['SOR-01', 'Trench Excavation & Backfilling (Normal Soil)', { v: sor.excavationRateM3, s: 4 }, 'm3'],
      ['SOR-02', 'RCC Intze OHT / ESR (Complete with Staging)', { v: sor.ohtRatePerKl, s: 4 }, 'KL'],
      ['SOR-03', 'RCC CWR & Pumping Sump (IS 1710)', { v: sor.cwrRatePerKl, s: 4 }, 'KL'],
      ['SOR-04', 'Tubewell Drilling, Submersible & Pump House', { v: sor.tubewellUnitRate, s: 4 }, 'Nos'],
      ['SOR-05', 'Sluice / PRV / Air / Scour Valve with Chamber', { v: sor.valveUnitRate, s: 4 }, 'Nos'],
      ['SOR-06', 'DMA Inlet Assembly (Bulk Meter + PRV + SCADA)', { v: sor.dmaInletUnitRate, s: 4 }, 'Nos'],
      ['SOR-07', 'House Service Connection (FHTC with Meter)', { v: sor.hscUnitRate, s: 4 }, 'Nos'],
      ['SOR-08', 'Sand Bedding Below Pipe', { v: sor.beddingRateM3, s: 4 }, 'm3'],
      ['SOR-09', 'Road Restoration (CC / BT)', { v: sor.roadRestorationM, s: 4 }, 'm'],
      ['SOR-10', 'Contingency Percentage', { v: sor.contingencyPct / 100, s: 6 }, 'Ratio'],
      ['SOR-11', 'Centage / Supervision Percentage', { v: sor.centagePct / 100, s: 6 }, 'Ratio'],
      ['SOR-12', 'GST Percentage', { v: sor.gstPct / 100, s: 6 }, 'Ratio']
    ];

    // Sheet 3: Pipe_BOQ (Live =D*E formulas for every diameter + earthwork + road restoration!)
    const pipeSheetRows = [
      [{ v: `${est.projectName} — PIPE NETWORK & EARTHWORK BOQ`, s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }],
      [{ v: 'Sl.', s: 2 }, { v: 'Description (Supply, Laying, Jointing & Testing)', s: 2 }, { v: 'Unit', s: 2 }, { v: 'Quantity', s: 2 }, { v: 'Rate (INR)', s: 2 }, { v: 'Amount (INR)', s: 2 }]
    ];
    est.pipeRows.forEach((pr, idx) => {
      const r = idx + 3;
      pipeSheetRows.push([
        idx + 1,
        `Ø${pr.diameter} mm ${pr.material} Pipe (${pr.count} segments)`,
        'm',
        { v: pr.lengthM, s: 6 },
        { v: pr.ratePerM, s: 4 },
        { f: `D${r}*E${r}`, v: pr.amount, s: 4 }
      ]);
    });
    const pipeEndRow = Math.max(3, pipeSheetRows.length);
    const pipeSumRow = pipeSheetRows.length + 1;
    pipeSheetRows.push([
      '', { v: 'Sub-Total: Supply & Laying of Pipes', s: 3 }, '',
      { f: est.pipeRows.length ? `SUM(D3:D${pipeEndRow})` : '0', v: est.totalPipeLenM, s: 6 },
      '',
      { f: est.pipeRows.length ? `SUM(F3:F${pipeEndRow})` : '0', v: est.costs.pipeCost, s: 5 }
    ]);
    const excRow = pipeSheetRows.length + 1;
    pipeSheetRows.push(['E1', 'Earthwork Excavation & Backfilling in Trenches', 'm3', { v: est.totalExcavM3, s: 4 }, { f: `'SOR_Rates'!C3`, v: sor.excavationRateM3, s: 4 }, { f: `D${excRow}*E${excRow}`, v: est.costs.excavCost, s: 4 }]);
    const bedRow = pipeSheetRows.length + 1;
    pipeSheetRows.push(['E2', 'Sand Bedding Below Pipe', 'm3', { v: est.totalBeddingM3, s: 4 }, { f: `'SOR_Rates'!C10`, v: sor.beddingRateM3, s: 4 }, { f: `D${bedRow}*E${bedRow}`, v: est.costs.beddingCost, s: 4 }]);
    const roadRow = pipeSheetRows.length + 1;
    pipeSheetRows.push(['E3', 'Road Restoration (35% of Network Length)', 'm', { v: est.roadRestoreLenM, s: 4 }, { f: `'SOR_Rates'!C11`, v: sor.roadRestorationM, s: 4 }, { f: `D${roadRow}*E${roadRow}`, v: est.costs.roadRestoreCost, s: 4 }]);
    const pipeGrandRow = pipeSheetRows.length + 1;
    pipeSheetRows.push(['', { v: 'TOTAL PIPE NETWORK & EARTHWORK', s: 3 }, '', '', '', { f: `F${pipeSumRow}+SUM(F${excRow}:F${roadRow})`, v: est.costs.pipeCost + est.costs.excavCost + est.costs.beddingCost + est.costs.roadRestoreCost, s: 5 }]);

    // Sheet 4: Structures_EM (Linked directly to SOR_Rates!)
    const structSheetRows = [
      [{ v: `${est.projectName} — STRUCTURES, VALVES & E&M BOQ`, s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }],
      [{ v: 'Sl.', s: 2 }, { v: 'Component Description', s: 2 }, { v: 'Unit', s: 2 }, { v: 'Quantity', s: 2 }, { v: 'SOR Rate (INR)', s: 2 }, { v: 'Amount (INR)', s: 2 }]
    ];
    est.structureRows.forEach((sr, idx) => {
      const r = idx + 3;
      structSheetRows.push([
        idx + 1,
        sr.item,
        sr.unit,
        { v: sr.qty, s: 4 },
        { f: `'SOR_Rates'!C${sr.sorRow}`, v: sr.rate, s: 4 },
        { f: `D${r}*E${r}`, v: sr.amount, s: 4 }
      ]);
    });
    const structTotalRow = structSheetRows.length + 1;
    structSheetRows.push(['', { v: 'TOTAL STRUCTURES, VALVES & E&M', s: 3 }, '', '', '', { f: `SUM(F3:F${structTotalRow - 1})`, v: est.costs.structuresCost, s: 5 }]);

    // Sheet 1: Abstract_Summary (Executive DPR Abstract with LIVE cross-sheet formulas!)
    const absRows = [
      [{ v: `${est.projectName} — DPR COST ABSTRACT (CPHEEO / SOR)`, s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }],
      [{ v: 'Sl.', s: 2 }, { v: 'Major Project Head', s: 2 }, { v: 'Amount (INR)', s: 2 }, { v: 'Amount (INR Lakhs)', s: 2 }],
      [1, 'Supply, Laying, Jointing & Testing of Pipes', { f: `'Pipe_BOQ'!F${pipeSumRow}`, v: est.costs.pipeCost, s: 4 }, { f: 'C3/100000', v: Number((est.costs.pipeCost / 1e5).toFixed(2)), s: 6 }],
      [2, 'Earthwork Excavation, Bedding & Road Restoration', { f: `SUM('Pipe_BOQ'!F${excRow}:F${roadRow})`, v: est.costs.excavCost + est.costs.beddingCost + est.costs.roadRestoreCost, s: 4 }, { f: 'C4/100000', v: Number(((est.costs.excavCost + est.costs.beddingCost + est.costs.roadRestoreCost) / 1e5).toFixed(2)), s: 6 }],
      [3, 'OHT / ESR, CWR, Tubewells, Valves, DMA Meters & FHTC', { f: `'Structures_EM'!F${structTotalRow}`, v: est.costs.structuresCost, s: 4 }, { f: 'C5/100000', v: Number((est.costs.structuresCost / 1e5).toFixed(2)), s: 6 }],
      ['', { v: 'SUB-TOTAL CIVIL & E&M WORKS (A)', s: 3 }, { f: 'SUM(C3:C5)', v: est.costs.civilSubTotal, s: 5 }, { f: 'C6/100000', v: Number((est.costs.civilSubTotal / 1e5).toFixed(2)), s: 6 }],
      [4, `Contingency (${sor.contingencyPct}%)`, { f: `C6*'SOR_Rates'!C12`, v: est.costs.contingencyAmt, s: 4 }, { f: 'C7/100000', v: Number((est.costs.contingencyAmt / 1e5).toFixed(2)), s: 6 }],
      [5, `Centage / Supervision (${sor.centagePct}%)`, { f: `C6*'SOR_Rates'!C13`, v: est.costs.centageAmt, s: 4 }, { f: 'C8/100000', v: Number((est.costs.centageAmt / 1e5).toFixed(2)), s: 6 }],
      [6, `GST (${sor.gstPct}%)`, { f: `C6*'SOR_Rates'!C14`, v: est.costs.gstAmt, s: 4 }, { f: 'C9/100000', v: Number((est.costs.gstAmt / 1e5).toFixed(2)), s: 6 }],
      ['', { v: 'GRAND TOTAL PROJECT COST (INR)', s: 3 }, { f: 'C6+SUM(C7:C9)', v: est.costs.grandTotalInr, s: 5 }, { f: 'C10/100000', v: Number(est.costs.grandTotalLakhs.toFixed(2)), s: 6 }],
      ['', { v: 'GRAND TOTAL (INR CRORES)', s: 2 }, { f: 'C10/10000000', v: Number(est.costs.grandTotalCrores.toFixed(2)), s: 6 }, 'INR Cr'],
      ['', { v: 'PER-CAPITA PROJECT COST (INR / Person)', s: 2 }, { f: `C10/${Math.max(1, est.designPop)}`, v: est.costs.perCapitaInr, s: 4 }, 'INR/Capita']
    ];

    // Sheet 2: Technical_Statement (Population 6-Methods + Zones Summary)
    const pf = est.popForecast;
    const techRows = [
      [{ v: `${est.projectName} — CPHEEO TECHNICAL STATEMENT`, s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }],
      [{ v: 'Parameter', s: 2 }, { v: 'Value', s: 2 }, { v: 'Unit', s: 2 }, { v: 'CPHEEO Reference', s: 2 }, { v: 'Status', s: 2 }],
      ['Design Population (Ultimate 30-Yr)', { v: est.designPop, s: 4 }, 'Persons', 'Ch. 2 Sec 2.2.7', pf.saturationTriggered ? 'Capped at Saturation' : 'Within Saturation'],
      ['Design Gross Demand (incl. Loss + Fire)', { v: Number(est.designMld.toFixed(2)), s: 6 }, 'MLD', 'Table 2.7', 'OK'],
      ['Total Distribution Pipe Network', { v: est.totalPipeLenKm, s: 6 }, 'km', 'Ch. 12', `${est.pipeRows.length} sizes`],
      ['Operational Zones (OZ)', { v: (est.zoningPlan.zones || []).length, s: 4 }, 'Zones', 'Sec 12.2.5', 'Pre-Solver Zoned'],
      ['District Metered Areas (DMA)', { v: (est.dmaPlan.dmas || []).length, s: 4 }, 'DMAs', 'Sec 14.7', 'Target NRW <= 10%'],
      [],
      [{ v: 'POPULATION PROJECTION COMPARISON (6 CPHEEO METHODS)', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }],
      [{ v: 'Method', s: 2 }, { v: `Base (${pf.baseYear})`, s: 2 }, { v: `Intermediate (${pf.interYear})`, s: 2 }, { v: `Ultimate (${pf.ultYear})`, s: 2 }, { v: 'Note', s: 2 }]
    ];
    pf.methods.forEach((m) => {
      techRows.push([
        m.name,
        { v: m.base, s: 4 },
        { v: m.intermediate, s: 4 },
        { v: m.ultimate, s: 4 },
        m.key === pf.selectedKey ? 'SELECTED' : (m.exceedsSaturation ? 'Exceeds Saturation' : 'OK')
      ]);
    });
    if (est.zoningPlan && est.zoningPlan.zones && est.zoningPlan.zones.length > 0) {
      techRows.push([]);
      techRows.push([{ v: 'OPERATIONAL ZONES SUMMARY', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }, { v: '', s: 1 }]);
      techRows.push([{ v: 'Zone ID', s: 2 }, { v: 'Junctions', s: 2 }, { v: 'Pipe Length (km)', s: 2 }, { v: 'Cmd. LSL (m)', s: 2 }, { v: 'Suggested ESR (KL)', s: 2 }]);
      est.zoningPlan.zones.slice(0, 30).forEach((z) => {
        techRows.push([z.zoneId, { v: z.junctionCount, s: 4 }, { v: Number(z.pipeLenKm.toFixed(2)), s: 6 }, { v: Number(z.commandingLsl.toFixed(1)), s: 6 }, { v: z.suggestedEsrKl, s: 4 }]);
      });
    }

    const sheets = [
      { name: 'Abstract_Summary', xml: buildWorksheetXml(absRows, [8, 46, 18, 18]) },
      { name: 'Technical_Statement', xml: buildWorksheetXml(techRows, [36, 18, 18, 18, 22]) },
      { name: 'Pipe_BOQ', xml: buildWorksheetXml(pipeSheetRows, [8, 44, 10, 14, 15, 18]) },
      { name: 'Structures_EM', xml: buildWorksheetXml(structSheetRows, [8, 48, 10, 14, 16, 18]) },
      { name: 'SOR_Rates', xml: buildWorksheetXml(sorRows, [12, 46, 18, 12]) }
    ];

    const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n  ')}
</Types>`;

    const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheets.map((s, i) => `<sheet name="${escXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('\n    ')}
  </sheets>
  <calcPr calcId="191029" fullCalcOnLoad="1"/>
</workbook>`;

    const wbRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n  ')}
  <Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

    const zipEntries = [
      { name: '[Content_Types].xml', content: contentTypesXml },
      { name: '_rels/.rels', content: rootRelsXml },
      { name: 'xl/workbook.xml', content: workbookXml },
      { name: 'xl/_rels/workbook.xml.rels', content: wbRelsXml },
      { name: 'xl/styles.xml', content: stylesXml }
    ];
    sheets.forEach((s, i) => zipEntries.push({ name: `xl/worksheets/sheet${i + 1}.xml`, content: s.xml }));
    return buildZipArchive(zipEntries);
  }

  return {
    DEFAULT_SOR,
    WARD_CHARACTERS,
    parseCensusSeries,
    computePopulationForecast,
    autoClassifyWardsByDensity,
    computeWardPopulationModel,
    buildPopulationChartSVG,
    allocateNodalDemands,
    applyNodalDemands,
    extractTrunkProfile,
    buildLSectionSVG,
    exportLSectionDXF,
    computeDprEstimate,
    buildDprXlsxBytes
  };
});
