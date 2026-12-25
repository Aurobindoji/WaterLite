/**
 * WaterLite v3.0 — CPHEEO Ch. 2 Population Forecasting (6 Methods), Ward-Wise Model (Annex 2.7),
 * Annexure 2.8 Warnings, 6-Curve Multi-Color SVG Chart & 3-Method Nodal Load Allocator
 * Works identically for BOTH Water Supply & Gravity Sewer (fixes PravaahForge's no-ward sewer bug!).
 */
(function (root, factory) {
  const Spatial = (root.WL && root.WL.Spatial) || (typeof require === 'function' ? require('../../core/spatial.js') : null);
  const api = factory(Spatial);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Population = api;
})(typeof self !== 'undefined' ? self : this, function (Spatial) {
  'use strict';

  const MLD_TO_LPS = 1000 / 86.4;
  const SEWER_INFILTRATION = 0.05; // groundwater entering the sewers, as a share of the sewage
  const num = Spatial ? Spatial.num : (v, f) => (Number.isFinite(Number(v)) ? Number(v) : f);

  const WARD_CHARACTERS = {
    core:   { key: 'core',   label: 'Saturated (Core)',             hi: 'Saturated (Core)',       minDensity: 585, mBase: 1.01, mInter: 1.10, mUlt: 1.20 },
    high:   { key: 'high',   label: 'High (Proximal Developed)',    hi: 'High (विकसित निकटवर्ती)', minDensity: 310, mBase: 1.02, mInter: 1.20, mUlt: 1.40 },
    medium: { key: 'medium', label: 'Medium (Proximal Developing)', hi: 'Medium (विकासशील)',      minDensity: 170, mBase: 1.03, mInter: 1.32, mUlt: 1.70 },
    low:    { key: 'low',    label: 'Low (Far-open)',               hi: 'Low (बाहरी खुला क्षेत्र)', minDensity: 0,   mBase: 1.05, mInter: 1.46, mUlt: 2.05 }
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

  function computeWardModel(wards, opts) {
    const list = Array.isArray(wards) ? wards : [];
    const satDensity = Math.max(50, num(opts && opts.saturationDensity, 1880));
    let totalCurPop = 0, totalAreaHa = 0, totalBase = 0, totalInter = 0, totalUlt = 0;
    const satWarns = [];

    const rows = list.map((w, idx) => {
      const pop = Math.max(0, Math.round(num(w.pop, 0)));
      const pct = Math.max(0, Math.min(100, num(w.pctCovered, 100)));
      const covPop = Math.round(pop * (pct / 100));
      const areaHa = Math.max(0.5, num(w.areaHa, 0) > 0 ? num(w.areaHa) : 50); // 0 or empty = not known
      const hh = Math.max(0, Math.round(num(w.households, Math.round(pop / 5))));
      const chKey = WARD_CHARACTERS[w.character] ? w.character : 'medium';
      const cm = WARD_CHARACTERS[chKey];
      const basePop = Math.round(covPop * cm.mBase);
      const interPop = Math.round(covPop * cm.mInter);
      const ultPop = Math.round(covPop * cm.mUlt);
      const curDensity = Math.round(pop / areaHa);
      const ultDensity = Math.round(ultPop / areaHa);
      const exceedsSaturation = ultDensity > satDensity;
      if (exceedsSaturation) satWarns.push(`${w.name || 'Ward ' + (idx + 1)} (${ultDensity}/ha)`);

      totalCurPop += covPop;
      totalAreaHa += areaHa;
      totalBase += basePop;
      totalInter += interPop;
      totalUlt += ultPop;

      return { no: w.no || idx + 1, name: w.name || `Ward ${idx + 1}`, character: chKey, pop, pctCovered: pct, covPop, households: hh, areaHa, curDensity, ultDensity, basePop, interPop, ultPop, exceedsSaturation };
    });

    const advisories = [];
    if (satWarns.length) {
      advisories.push({
        en: `Saturation density (${satDensity}/ha) exceeded in: ${satWarns.join(', ')}`,
        hi: `सैचुरेशन घनत्व (${satDensity}/ha) सीमा पार: ${satWarns.join(', ')}`
      });
    }
    return {
      rows, wardCount: rows.length, totalCurPop,
      totalAreaHa: Number(totalAreaHa.toFixed(1)),
      totalBase, totalInter, totalUlt,
      effectiveUltRatio: totalCurPop > 0 ? Number((totalUlt / totalCurPop).toFixed(4)) : 1,
      advisories
    };
  }

  function parseCensus(input) {
    if (Array.isArray(input)) {
      return input
        .map((r) => ({ year: Math.round(num(r.year, NaN)), pop: Math.round(num(r.pop, NaN)) }))
        .filter((r) => Number.isFinite(r.year) && Number.isFinite(r.pop) && r.pop > 0)
        .sort((a, b) => a.year - b.year);
    }
    const pairs = [];
    // Drop thousands separators first ("60,500", "2,10,000"); a comma before a 4-digit year still separates entries
    String(input || '').replace(/(\d),(?=\d{2,3}(?!\d))/g, '$1').split(/[\n,;]+/).forEach((tok) => {
      const m = tok.trim().match(/(\d{4})\s*[:=\-\s]\s*([\d.]+)/);
      if (m) {
        const y = parseInt(m[1], 10), p = Math.round(parseFloat(m[2]));
        if (y >= 1900 && y <= 2100 && p > 0) pairs.push({ year: y, pop: p });
      }
    });
    const byYr = new Map(pairs.map((p) => [p.year, p.pop]));
    return Array.from(byYr.entries()).map(([year, pop]) => ({ year, pop })).sort((a, b) => a.year - b.year);
  }

  function computeForecast(params) {
    const p = params || {};
    let series = parseCensus(p.censusSeries || p.censusText);
    // Never invent a town: with fewer than 2 census rows growth is unknown, so hold the known population flat and warn
    const censusRowCount = series.length;
    if (series.length < 2) {
      const known = series[0] || {
        year: Math.round(num(p.baseYear, 2026)),
        pop: Math.round(Math.max(0, num(p.projectCurrentPop, 0)) || Math.max(0, num(p.directUltPop, 0)))
      };
      series = [{ year: known.year - 10, pop: known.pop }, known];
    }
    const noPopulationData = series[series.length - 1].pop <= 0;
    const last = series[series.length - 1];
    const baseYear = Math.max(last.year, Math.round(num(p.baseYear, Math.max(2026, last.year + 5))));
    const interYear = baseYear + 15;
    const ultYear = baseYear + 30;
    const areaHa = Math.max(1, num(p.areaHa, 0) > 0 ? num(p.areaHa) : 450); // 0 or empty = not known
    const maxDensityPpha = Math.max(10, num(p.maxDensityPpha, 1880));
    const saturationPop = Math.round(areaHa * maxDensityPpha);
    const lpcd = Math.max(40, num(p.lpcd, 135));
    const lossPct = Math.max(0, Math.min(35, num(p.lossPct, 15)));
    const peakFactor = Math.max(1, num(p.peakFactor, 2.5));
    const floatingPct = Math.max(0, Math.min(30, num(p.floatingPct, 5)));
    const isSewer = Boolean(p.isSewer);
    const projSeed = Math.max(0, num(p.projectCurrentPop, 0));

    const dx = [], rList = [];
    for (let i = 1; i < series.length; i++) {
      const dec = Math.max(0.1, (series[i].year - series[i - 1].year) / 10);
      dx.push((series[i].pop - series[i - 1].pop) / dec);
      rList.push(Math.pow(Math.max(series[i].pop / Math.max(1, series[i - 1].pop), 0.2), 1 / dec) - 1);
    }
    const xBar = dx.reduce((a, b) => a + b, 0) / dx.length;
    const dy = [];
    for (let i = 1; i < dx.length; i++) dy.push(dx[i] - dx[i - 1]);
    const yBar = dy.length ? dy.reduce((a, b) => a + b, 0) / dy.length : 0;
    const rGeom = Math.pow(Math.max(rList.reduce((pr, r) => pr * (1 + r), 1), 1e-6), 1 / rList.length) - 1;
    const drDrops = [];
    for (let i = 1; i < rList.length; i++) drDrops.push(rList[i - 1] - rList[i]);
    const avgDrop = drDrops.length ? Math.max(0, drDrops.reduce((a, b) => a + b, 0) / drDrops.length) : 0.015;
    const sChanges = [];
    for (let i = 1; i < rList.length; i++) sChanges.push(rList[i] - rList[i - 1]);
    const sAvgChangePct = sChanges.length ? (sChanges.reduce((a, b) => a + b, 0) / sChanges.length) * 100 : 0;
    const lastRate = rList[rList.length - 1];

    // Linear & Exponential OLS
    const nPts = series.length, t0 = series[0].year;
    let sT = 0, sP = 0, sTT = 0, sTP = 0, sLn = 0, sTLn = 0;
    series.forEach((pt) => {
      const t = (pt.year - t0) / 10, lnP = Math.log(Math.max(1, pt.pop));
      sT += t; sP += pt.pop; sTT += t * t; sTP += t * pt.pop; sLn += lnP; sTLn += t * lnP;
    });
    const den = Math.max(1e-9, nPts * sTT - sT * sT);
    const linM = (nPts * sTP - sT * sP) / den, linB = (sP - linM * sT) / nPts;
    const logM = (nPts * sTLn - sT * sLn) / den, logB = (sLn - logM * sT) / nPts;

    const ceil5 = (v) => Math.ceil(v / 5) * 5;
    const projectAt = (yr, key) => {
      const nDec = Math.max(0, (yr - last.year) / 10);
      if (key === 'arithmetical') return ceil5(Math.max(last.pop, last.pop + nDec * xBar));
      if (key === 'geometrical') return ceil5(Math.max(last.pop, last.pop * Math.pow(1 + rGeom, nDec)));
      if (key === 'incremental') return ceil5(Math.max(last.pop, last.pop + nDec * xBar + (nDec * (nDec + 1) / 2) * yBar));
      if (key === 'decreasing') {
        let cur = last.pop;
        const full = Math.floor(nDec), rem = nDec - full;
        for (let k = 1; k <= full; k++) cur *= (1 + Math.max(0.02, lastRate - k * avgDrop));
        if (rem > 1e-6) cur *= Math.pow(1 + Math.max(0.02, lastRate - (full + 1) * avgDrop), rem);
        return ceil5(Math.max(last.pop, cur));
      }
      const t = (yr - t0) / 10;
      if (key === 'graphical') return ceil5(Math.max(last.pop, linB + linM * t));
      return ceil5(Math.max(last.pop, Math.exp(logB + logM * t)));
    };

    const defs = [
      { key: 'arithmetical', shortName: 'Arith.', color: '#3b82f6', name: 'Arithmetical Increase', hi: 'अंकगणितीय वृद्धि' },
      { key: 'incremental',  shortName: 'Incr.',  color: '#f97316', name: 'Incremental Increase',  hi: 'वृद्धिशील वृद्धि' },
      { key: 'geometrical',  shortName: 'Geom.',  color: '#10b981', name: 'Geometrical Increase',  hi: 'ज्यामितीय वृद्धि' },
      { key: 'decreasing',   shortName: 'Decr.',  color: '#a855f7', name: 'Decreasing Rate',       hi: 'घटती दर विधि' },
      { key: 'graphical',    shortName: 'Graph',  color: '#eab308', name: 'Simple Graph (OLS)',    hi: 'सरल ग्राफ़ीय (OLS)' },
      { key: 'semilog',      shortName: 'Semi-log', color: '#ec4899', name: 'Semi-Log (Exp. OLS)', hi: 'सेमी-लॉग (Exp. OLS)' }
    ];

    const yrsToUlt = Math.max(1, ultYear - last.year);
    const methods = defs.map((d) => {
      const base = projectAt(baseYear, d.key);
      const intermediate = projectAt(interYear, d.key);
      const ultimate = projectAt(ultYear, d.key);
      const ratioToLast = ultimate / Math.max(1, last.pop);
      const cagrPct = (Math.pow(Math.max(ratioToLast, 1e-6), 1 / yrsToUlt) - 1) * 100;
      const projectBase = projSeed > 0 ? ceil5(projSeed * (base / last.pop)) : base;
      const projectInter = projSeed > 0 ? ceil5(projSeed * (intermediate / last.pop)) : intermediate;
      const projectUlt = projSeed > 0 ? ceil5(projSeed * ratioToLast) : ultimate;
      return {
        ...d, base, intermediate, ultimate, projectBase, projectInter, projectUlt,
        ratioToLast: Number(ratioToLast.toFixed(3)),
        cagrPct: Number(cagrPct.toFixed(2)),
        designUltimate: Math.min(projectUlt, saturationPop),
        exceedsSaturation: projectUlt > saturationPop
      };
    });

    const warnings = [];
    if (noPopulationData) {
      warnings.push({
        code: 'no_population',
        en: 'No population entered — add wards, census rows or a Direct Ultimate Pop.',
        hi: 'आबादी दर्ज नहीं है — वार्ड, जनगणना या सीधी अंतिम आबादी डालें।'
      });
    } else if (censusRowCount < 2 && !(num(p.directUltPop, 0) > 0)) {
      warnings.push({
        code: 'insufficient_census',
        en: 'Fewer than 2 census rows — growth is unknown, so population is held flat. Add census rows or a Direct Ultimate Pop.',
        hi: 'जनगणना की 2 से कम पंक्तियाँ हैं — वृद्धि दर अज्ञात है, इसलिए आबादी स्थिर मानी गई है। जनगणना या सीधी अंतिम आबादी डालें।'
      });
    }
    if (sAvgChangePct > 0.05) {
      warnings.push({
        code: 'decr_not_declining',
        en: `Growth rate is NOT declining (S = +${sAvgChangePct.toFixed(2)}%/decade) — CPHEEO Annex 2.8: Decreasing Rate applies only to decelerating cities.`,
        hi: `वृद्धि दर घट नहीं रही (S = +${sAvgChangePct.toFixed(2)}%/दशक) — CPHEEO Annex 2.8: घटती दर विधि केवल घटती वृद्धि वाले शहरों के लिए है।`
      });
    }
    const ults = methods.map((m) => m.ultimate);
    const minU = Math.min(...ults), maxU = Math.max(...ults);
    if (minU > 0 && maxU / minU > 1.75) {
      warnings.push({
        code: 'wide_spread',
        en: `Wide method spread at +30 yr (${(minU / last.pop).toFixed(2)}× to ${(maxU / last.pop).toFixed(2)}×) — review selected method carefully.`,
        hi: `विधियों में बड़ा अंतर (+30 वर्ष पर ${(minU / last.pop).toFixed(2)}× से ${(maxU / last.pop).toFixed(2)}×) — अपनाई विधि सोचकर चुनें।`
      });
    }

    let recommendedKey = 'incremental';
    if (drDrops.length && avgDrop > 0.025 && lastRate < rList[0]) recommendedKey = 'decreasing';
    else if ((projSeed || last.pop) / areaHa > maxDensityPpha * 0.72 || yBar < -0.15 * Math.abs(xBar)) recommendedKey = 'arithmetical';

    const selectedKey = (p.selectedMethod && methods.some((m) => m.key === p.selectedMethod)) ? p.selectedMethod : recommendedKey;
    const chosen = methods.find((m) => m.key === selectedKey) || methods[1];
    const cap = p.capAtSaturation !== false;
    const rawBase = cap ? Math.min(chosen.projectBase, saturationPop) : chosen.projectBase;
    const rawInter = cap ? Math.min(chosen.projectInter, saturationPop) : chosen.projectInter;
    const rawUlt = cap ? chosen.designUltimate : chosen.projectUlt;
    const directUlt = Math.max(0, Math.round(num(p.directUltPop, 0)));
    const isDirectPop = directUlt > 0;
    const designPopUlt = isDirectPop ? directUlt : (noPopulationData ? 0 : rawUlt);
    const designPopInter = isDirectPop ? Math.round(directUlt * (rawInter / Math.max(1, rawUlt))) : (noPopulationData ? 0 : rawInter);
    const designPopBase = isDirectPop ? Math.round(directUlt * (rawBase / Math.max(1, rawUlt))) : (noPopulationData ? 0 : rawBase);

    const toMld = (pop) => {
      const floatPop = pop * (floatingPct / 100);
      if (isSewer) {
        const sewageLpcd = num(p.sewageLpcd, Math.round(lpcd * 0.8));
        const net = (pop * sewageLpcd + floatPop * 36) / 1e6;
        return net * (1 + SEWER_INFILTRATION);
      }
      const net = (pop * lpcd + floatPop * 45) / 1e6;
      // CPHEEO March 2024 Table 2.7 S.No. 13 (p. 80-81): >=50k -> 100*sqrt(P_k); <50k -> compute for 50k & scale down!
      const fire = pop <= 0 ? 0
        : pop >= 50000
          ? (100 * Math.sqrt(pop / 1000)) / 1000
          : ((100 * Math.sqrt(50)) * (pop / 50000)) / 1000;
      return net / Math.max(0.5, 1 - lossPct / 100) + fire;
    };

    if (!isDirectPop && !noPopulationData && cap && chosen.projectUlt > saturationPop) {
      warnings.push({
        code: 'saturation_cap',
        en: `Population held at ${saturationPop.toLocaleString()} (${areaHa} ha x ${maxDensityPpha}/ha) instead of the forecast ${chosen.projectUlt.toLocaleString()} — check the ward areas or enter a Direct Ultimate Pop.`,
        hi: `आबादी ${saturationPop.toLocaleString()} पर रोकी गई है (${areaHa} ha × ${maxDensityPpha}/ha), जबकि अनुमान ${chosen.projectUlt.toLocaleString()} है — वार्ड का क्षेत्रफल जाँचें या सीधी अंतिम आबादी डालें।`
      });
    }
    const baseMld = toMld(designPopBase);
    const interMld = toMld(designPopInter);
    const ultMld = toMld(designPopUlt);

    return {
      series, baseYear, interYear, ultYear, areaHa, maxDensityPpha, saturationPop,
      lpcd, lossPct, peakFactor, floatingPct, isSewer,
      xBar, yBar, rGeomPct: rGeom * 100, sAvgChangePct: Number(sAvgChangePct.toFixed(2)),
      warnings, recommendedKey, selectedKey, chosen, methods, noPopulationData, censusRowCount,
      designPopBase, designPopInter, designPopUlt, isDirectPop,
      baseMld, interMld, ultMld,
      ultAvgLps: ultMld * MLD_TO_LPS,
      infilShare: isSewer ? SEWER_INFILTRATION / (1 + SEWER_INFILTRATION) : 0, // part of the average flow without a peak
      ultPeakLps: ultMld * MLD_TO_LPS * peakFactor,
      saturationTriggered: chosen.projectUlt > saturationPop
    };
  }

  /**
   * People of each stage, relative to the stage whose loads stand on the junctions ('base' | 'inter' | 'ult'): with the loads
   * of the base year on the network the +30 year stage is a factor above 1, not 1. fallback: shares of the ultimate population.
   */
  function stageRatios(popForecast, loadStage, fallback) {
    const pf = popForecast && popForecast.designPopUlt > 0 ? popForecast : null;
    const share = {
      base: pf ? pf.designPopBase / pf.designPopUlt : fallback.base,
      inter: pf ? pf.designPopInter / pf.designPopUlt : fallback.inter,
      ult: 1
    };
    const at = share[loadStage] > 0 ? share[loadStage] : 1;
    return { base: share.base / at, inter: share.inter / at, ult: 1 / at };
  }

  /** The stage whose loads the population tab last put on the junctions; loads that came with the network count as ultimate. */
  function loadedStage(pop) {
    const known = pop && pop.lastForecast && pop.lastForecast.noPopulationData ? '' : pop && pop.loadStage;
    return known === 'base' || known === 'inter' ? known : 'ult';
  }

  /** Forecast for the open project (cached on the population state, same inputs as Tab 3). */
  function forecastForState(st) {
    const pop = st.population, isSewer = st.module === 'sewer';
    if (pop.lastForecast && pop.lastForecast.isSewer === isSewer) return pop.lastForecast;
    const wm = computeWardModel(pop.wards, { saturationDensity: pop.satDensity });
    pop.lastForecast = computeForecast({
      censusSeries: pop.census,
      projectCurrentPop: wm.wardCount > 0 ? wm.totalCurPop : 0,
      directUltPop: Number(pop.directUltPop) || 0,
      selectedMethod: pop.selectedMethod === 'recommended' ? null : pop.selectedMethod,
      baseYear: pop.baseYear,
      areaHa: wm.wardCount > 0 ? wm.totalAreaHa : pop.areaHa,
      maxDensityPpha: pop.satDensity,
      lpcd: pop.lpcd,
      sewageLpcd: st.sewerCriteria.sewageLpcd,
      floatingPct: pop.floatingPct,
      lossPct: st.waterCriteria.lossPct,
      peakFactor: isSewer ? st.sewerCriteria.peakFactor : st.waterCriteria.peakFactor,
      isSewer
    });
    return pop.lastForecast;
  }

  function buildChartSVG(pf, opts) {
    if (!pf || !Array.isArray(pf.series) || pf.series.length < 2) return '';
    const large = !!(opts && opts.large);
    const W = large ? 760 : 360;
    const H = large ? 380 : 225;
    const pL = large ? 62 : 42;
    const pR = large ? 158 : 100;
    const pT = large ? 22 : 16;
    const pB = large ? 38 : 26;
    const fAxis = large ? 12 : 10;
    const fLbl = large ? 12.2 : 10.2;
    const fLblSel = large ? 13 : 11;
    const minLblGap = large ? 19 : 15;
    const plotW = W - pL - pR, plotH = H - pT - pB;
    const minYr = pf.series[0].year, maxYr = pf.ultYear, span = Math.max(1, maxYr - minYr);
    const allV = pf.series.map((s) => s.pop);
    pf.methods.forEach((m) => allV.push(m.base, m.intermediate, m.ultimate));
    const maxV = Math.max(...allV, 1000) * 1.08;
    const sx = (yr) => pL + ((yr - minYr) / span) * plotW;
    const sy = (v) => pT + plotH - (v / maxV) * plotH;
    const fmtP = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}k` : String(Math.round(v)));

    const yGrid = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const v = maxV * f, y = sy(v).toFixed(1);
      return `<line x1="${pL}" y1="${y}" x2="${W - pR}" y2="${y}" stroke="var(--border-soft, #e2e8f0)" stroke-width="${large ? 1 : 0.9}"/><text x="${pL - 6}" y="${(Number(y) + (large ? 4 : 3.5)).toFixed(1)}" text-anchor="end" font-size="${fAxis}" fill="var(--text-dim, #64748b)">${fmtP(v)}</text>`;
    }).join('');
    const stageGuides = large
      ? [
          { yr: pf.baseYear, lbl: `Base ${pf.baseYear}`, col: 'var(--accent, #0369a1)' },
          { yr: pf.interYear, lbl: `+15 (${pf.interYear})`, col: 'var(--text-muted, #64748b)' },
          { yr: pf.ultYear, lbl: `+30 (${pf.ultYear})`, col: 'var(--text, #0f172a)' }
        ].map((g) => `<line x1="${sx(g.yr).toFixed(1)}" y1="${pT}" x2="${sx(g.yr).toFixed(1)}" y2="${pT + plotH}" stroke="${g.col}" stroke-opacity="0.28" stroke-dasharray="3,3" stroke-width="1"/>`).join('')
      : '';
    const histPts = pf.series.map((s) => `${sx(s.year).toFixed(1)},${sy(s.pop).toFixed(1)}`).join(' ');
    const histDots = pf.series.map((s) => `<circle cx="${sx(s.year).toFixed(1)}" cy="${sy(s.pop).toFixed(1)}" r="${large ? 4 : 2.8}" fill="var(--text-muted, #475569)" stroke="var(--canvas-bg, #ffffff)" stroke-width="1.2"/>`).join('');
    const last = pf.series[pf.series.length - 1];

    const lbls = pf.methods.map((m) => ({ m, y: sy(m.ultimate) })).sort((a, b) => a.y - b.y);
    for (let i = 1; i < lbls.length; i++) if (lbls[i].y - lbls[i - 1].y < minLblGap) lbls[i].y = lbls[i - 1].y + minLblGap;
    const yMap = new Map(lbls.map((x) => [x.m.key, Math.min(pT + plotH, x.y)]));

    const curves = pf.methods.map((m) => {
      const sel = m.key === pf.selectedKey;
      const pts = [
        `${sx(last.year).toFixed(1)},${sy(last.pop).toFixed(1)}`,
        `${sx(pf.baseYear).toFixed(1)},${sy(m.base).toFixed(1)}`,
        `${sx(pf.interYear).toFixed(1)},${sy(m.intermediate).toFixed(1)}`,
        `${sx(pf.ultYear).toFixed(1)},${sy(m.ultimate).toFixed(1)}`
      ].join(' ');
      const extraDots = large
        ? `<circle cx="${sx(pf.baseYear).toFixed(1)}" cy="${sy(m.base).toFixed(1)}" r="${sel ? 3.5 : 2.4}" fill="${m.color}"/><circle cx="${sx(pf.interYear).toFixed(1)}" cy="${sy(m.intermediate).toFixed(1)}" r="${sel ? 3.5 : 2.4}" fill="${m.color}"/>`
        : '';
      return `<polyline points="${pts}" fill="none" stroke="${m.color}" stroke-width="${sel ? (large ? 3.2 : 2.8) : (large ? 2.0 : 1.7)}" opacity="${sel ? 1 : 0.88}"/>` +
        extraDots +
        `<circle cx="${sx(pf.ultYear).toFixed(1)}" cy="${sy(m.ultimate).toFixed(1)}" r="${sel ? (large ? 5 : 3.8) : (large ? 3.2 : 2.6)}" fill="${m.color}"/>` +
        `<text x="${(sx(pf.ultYear) + (large ? 8 : 5)).toFixed(1)}" y="${(yMap.get(m.key) + (large ? 4 : 3.5)).toFixed(1)}" font-size="${sel ? fLblSel : fLbl}" font-weight="${sel ? '700' : '500'}" fill="${m.color}">${m.shortName} ${fmtP(m.ultimate)}</text>`;
    }).join('');

    const xTicks = large
      ? `<text x="${sx(minYr).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="${fAxis}" fill="var(--text-dim, #475569)">${minYr}</text>` +
        `<text x="${sx(last.year).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="${fAxis}" fill="var(--text-dim, #475569)">${last.year}</text>` +
        `<text x="${sx(pf.baseYear).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="${fAxis}" font-weight="600" fill="var(--accent, #0369a1)">${pf.baseYear}</text>` +
        `<text x="${sx(pf.interYear).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="${fAxis}" font-weight="600" fill="var(--text-muted, #64748b)">${pf.interYear}</text>` +
        `<text x="${sx(pf.ultYear).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="${fAxis}" font-weight="700" fill="var(--text, #0f172a)">${pf.ultYear}</text>`
      : `<text x="${sx(minYr).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="${fAxis}" fill="var(--text-dim, #475569)">${minYr}</text>` +
        `<text x="${sx(pf.baseYear).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="${fAxis}" font-weight="600" fill="var(--accent, #0369a1)">${pf.baseYear}</text>` +
        `<text x="${sx(pf.ultYear).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="${fAxis}" font-weight="700" fill="var(--text, #0f172a)">${pf.ultYear}</text>`;

    return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block;width:100%;height:auto;background:var(--canvas-bg, #ffffff);border:1px solid var(--border, #cbd5e1);border-radius:7px">${yGrid}${stageGuides}<line x1="${pL}" y1="${pT + plotH}" x2="${W - pR}" y2="${pT + plotH}" stroke="var(--text-dim, #334155)"/><polyline points="${histPts}" fill="none" stroke="var(--text-dim, #64748b)" stroke-width="${large ? 2.4 : 1.9}" stroke-dasharray="5,3"/>${histDots}${curves}${xTicks}</svg>`;
  }

  /**
   * 3-Method Nodal Demand Allocation (Pipe-Length, Thiessen Voronoi Area, Equal)
   * Respects Ward polygons if drawn AND works cleanly even when zero ward polygons exist!
   */
  function allocateNodalDemands(network, opts) {
    const o = opts || {};
    const method = o.method || 'pipeLength';
    const totalMld = Math.max(0.01, num(o.totalDemandMld, 5));
    const totalLps = totalMld * MLD_TO_LPS;
    const junctions = (network && network.nodes || []).filter((n) => n.type === 'junction');
    if (!junctions.length) return { junctionCount: 0, totalLps: 0, method, demands: {}, minLps: 0, maxLps: 0 };

    const weights = new Map();
    if (method === 'equal') {
      junctions.forEach((j) => weights.set(j.id, 1));
    } else if (method === 'thiessen') {
      // Grid-sampled Voronoi influence area per junction
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      junctions.forEach((j) => {
        if (j.x < minX) minX = j.x; if (j.x > maxX) maxX = j.x;
        if (j.y < minY) minY = j.y; if (j.y > maxY) maxY = j.y;
      });
      const padX = Math.max(20, (maxX - minX) * 0.1), padY = Math.max(20, (maxY - minY) * 0.1);
      minX -= padX; maxX += padX; minY -= padY; maxY += padY;
      junctions.forEach((j) => weights.set(j.id, 0.25));
      const G = 28;
      for (let gx = 0; gx < G; gx++) {
        const px = minX + ((gx + 0.5) / G) * (maxX - minX);
        for (let gy = 0; gy < G; gy++) {
          const py = minY + ((gy + 0.5) / G) * (maxY - minY);
          let bestId = junctions[0].id, bestD = Infinity;
          for (let k = 0; k < junctions.length; k++) {
            const dx = junctions[k].x - px, dy = junctions[k].y - py;
            const d2 = dx * dx + dy * dy;
            if (d2 < bestD) { bestD = d2; bestId = junctions[k].id; }
          }
          weights.set(bestId, (weights.get(bestId) || 0) + 1);
        }
      }
    } else {
      // Pipe-Length Weighted (each connected pipe contributes half its length to each endpoint)
      junctions.forEach((j) => weights.set(j.id, 1));
      (network.links || []).forEach((l) => {
        const halfL = Math.max(1, num(l.length, 50)) * 0.5;
        if (weights.has(l.from)) weights.set(l.from, weights.get(l.from) + halfL);
        if (weights.has(l.to)) weights.set(l.to, weights.get(l.to) + halfL);
      });
    }

    let sumW = 0;
    weights.forEach((w) => { sumW += w; });

    // CPHEEO Sec. 2.8.1.24 & Annexure 2.7 (p. 35, 968): Ward-Polygon Population-Weighted Allocation!
    // When Ward polygons exist and contain junctions, distribute each Ward's exact population share
    // strictly among junctions inside that Ward polygon (high-density core vs low-density fringe),
    // conserving 100.00% of totalMld!
    const validWards = (opts && opts.useWardPolygons !== false && Spatial && Spatial.pointInPolygon && Array.isArray(network.wardsPoly))
      ? network.wardsPoly.filter((wp) => Array.isArray(wp.points) && wp.points.length >= 3 && num(wp.pop, 0) > 0)
      : [];

    const demands = {};
    let minLps = Infinity, maxLps = 0;
    let wardAllocatedCount = 0;
    let usedWardPolygons = false;

    if (validWards.length > 0) {
      const wardGroups = validWards.map((wp) => ({ wp, pop: Math.max(1, num(wp.pop, 1)), nodes: [], wSum: 0 }));
      const outsideNodes = [];
      let outsideWSum = 0;

      for (let i = 0; i < junctions.length; i++) {
        const j = junctions[i];
        let matched = false;
        for (let w = 0; w < wardGroups.length; w++) {
          if (Spatial.pointInPolygon(j.x, j.y, wardGroups[w].wp.points)) {
            wardGroups[w].nodes.push(j);
            wardGroups[w].wSum += (weights.get(j.id) || 1);
            wardAllocatedCount++;
            matched = true;
            break;
          }
        }
        if (!matched) {
          outsideNodes.push(j);
          outsideWSum += (weights.get(j.id) || 1);
        }
      }

      const activeGroups = wardGroups.filter((g) => g.nodes.length > 0);
      if (activeGroups.length > 0) {
        usedWardPolygons = true;
        const activeWardPop = activeGroups.reduce((s, g) => s + g.pop, 0);
        // Reserve proportional flow for any junctions outside mapped ward polygons
        const outsideFrac = outsideNodes.length > 0 ? Math.min(0.45, outsideWSum / Math.max(1e-9, sumW)) : 0;
        const wardPoolLps = totalLps * (1 - outsideFrac);
        const outsidePoolLps = totalLps * outsideFrac;

        activeGroups.forEach((g) => {
          const wLps = wardPoolLps * (g.pop / Math.max(1, activeWardPop));
          g.nodes.forEach((j) => {
            const q = wLps * ((weights.get(j.id) || 1) / Math.max(1e-9, g.wSum));
            const qRound = Number(q.toFixed(4));
            demands[j.id] = qRound;
            if (qRound < minLps) minLps = qRound;
            if (qRound > maxLps) maxLps = qRound;
          });
        });
        if (outsideNodes.length > 0) {
          outsideNodes.forEach((j) => {
            const q = outsidePoolLps * ((weights.get(j.id) || 1) / Math.max(1e-9, outsideWSum));
            const qRound = Number(q.toFixed(4));
            demands[j.id] = qRound;
            if (qRound < minLps) minLps = qRound;
            if (qRound > maxLps) maxLps = qRound;
          });
        }
      }
    }

    if (!usedWardPolygons) {
      junctions.forEach((j) => {
        const q = totalLps * ((weights.get(j.id) || 1) / Math.max(1e-9, sumW));
        const qRound = Number(q.toFixed(4));
        demands[j.id] = qRound;
        if (qRound < minLps) minLps = qRound;
        if (qRound > maxLps) maxLps = qRound;
      });
    }

    return { junctionCount: junctions.length, totalLps, totalMld, method, usedWardPolygons, wardAllocatedCount, demands, minLps, maxLps };
  }

  function applyNodalDemands(network, alloc) {
    if (!network || !alloc || !alloc.demands) return 0;
    let count = 0;
    (network.nodes || []).forEach((n) => {
      if (n.type === 'junction' && alloc.demands[n.id] != null) {
        n.demand = alloc.demands[n.id];
        count++;
      }
    });
    return count;
  }

  return {
    WARD_CHARACTERS,
    autoClassifyWardsByDensity,
    computeWardModel,
    parseCensus,
    forecastForState,
    computeForecast,
    stageRatios,
    loadedStage,
    buildChartSVG,
    allocateNodalDemands,
    applyNodalDemands
  };
});
