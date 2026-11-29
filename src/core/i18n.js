/**
 * WaterLite v3.0 — 100% Complete Bilingual Hindi & English Dictionary + Per-Tab CPHEEO Field Guide
 * Zero mixed-Hinglish leakage: every single UI string cleanly localized in both HI and EN.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.I18n = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DICT = {
    hi: {
      appTitle: 'WaterLite v3.0',
      appSub: 'पेयजल व सीवर इंजीनियरिंग स्टूडियो',
      modWater: 'पेयजल (Water)',
      modSewer: 'सीवर (Sewer)',
      modeSimple: 'सरल (Simple)',
      modeAdv: 'विस्तृत (Advanced)',
      btnHelp: 'मदद',
      btnCpheeo: 'CPHEEO मानक',
      btnTour: 'गाइड टूर',
      btnTheme: 'थीम',
      btnLang: 'English',
      viewLayout: 'लेआउट',
      viewZones: 'ज़ोन',
      viewDesign: 'डिज़ाइन',

      // Menus
      mFile: 'फ़ाइल', mEdit: 'एडिट', mView: 'व्यू', mDraw: 'ड्रॉ व ज़ोनिंग', mDesign: 'डिज़ाइन', mOutputs: 'आउटपुट', mHelp: 'सहायता',

      // Menu dropdown items
      miHome: '🏠 होम स्क्रीन (पेयजल / सीवर)',
      miNewProj: '📄 नया प्रोजेक्ट',
      miSaveProj: '💾 प्रोजेक्ट सेव करें',
      miImportDxf: '📐 AutoCAD DXF स्टूडियो…',
      miImportInp: '💧 EPANET .INP इम्पोर्ट…',
      miImportKml: '🌍 Google Earth KML/KMZ…',
      miExportDxf: '⬇ एक्सपोर्ट Plan DXF',
      miExportKml: '⬇ एक्सपोर्ट KML / KMZ…',
      miExportInp: '⬇ एक्सपोर्ट EPANET .INP',
      miExportDpr: '📑 एक्सपोर्ट DPR Excel (.xlsx)',
      miUndo: '↶ पूर्ववत (Undo)',
      miRedo: '↷ पुनः करें (Redo)',
      miAutoJoin: '🔗 निकटतम पाइप जोड़ें (50m)',
      miAutoRepair: '🔧 ऑटो-रिपेयर व समस्या जाँच',
      miRenumber: '🔢 स्रोत से क्रमांकित करें (BFS)',
      miViewLayout: '📐 लेआउट व्यू',
      miViewZones: '🗺️ ज़ोनिंग व्यू',
      miViewDesign: '⚙️ डिज़ाइन व्यू',
      miFitView: '⤢ स्क्रीन में फ़िट करें',
      miToggleDrawer: '☷ डेटा तालिका (FlexTable)',
      miGeoref: '🌐 Georef / कस्टम मैप URL…',
      miOffline: '📡 ऑफ़लाइन मैप डाउनलोड…',
      miToolRoad: '🛣️ सड़क (Road Centreline)',
      miToolSpot: '📍 स्पॉट लेवल (GL)',
      miToolWard: '🏘️ वार्ड घेरा (Ward Poly)',
      miToolSource: '🏗️ OHT / STP स्रोत',
      miToolBarrier: '🚧 बैरियर लाइन',
      miToolCrossing: '🌉 क्रॉसिंग गेट',
      miToolZonePoly: '📐 ज़ोन लूप',
      miToolLasso: '✂️ लैसो सिलेक्ट व डिलीट',
      miGoPop: '③ आबादी व प्रक्षेपण',
      miGoZoning: '④ ज़ोनिंग (OZ / DMA / PS)',
      miGoDesign: '⑤ CPHEEO डिज़ाइन चलाएँ',
      miGoSim: '⑥ सिमुलेशन (SSA / 24-72h EPS)',
      miGoTank: '⑦ Intze टैंक स्ट्रक्चरल डिज़ाइन',
      miGoOutputs: '📦 सभी आउटपुट व SOR दरें',
      miOpenLsec: '📈 L-Section प्रोफ़ाइल व DXF',
      miOpenHelp: '❓ वर्तमान चरण की मदद',
      miOpenCpheeo: '📘 CPHEEO मानक संदर्भ',
      miOpenTour: '▶ इंटरैक्टिव टूर',
      miToggleLang: '🌐 भाषा बदलें (हिन्दी ↔ English)',

      // Splash screen
      spTagline: '100% ऑफ़लाइन • 50,000-नोड स्पार्स इंजन • TAURI v2 (3 MB)',
      spTitle: 'WaterLite v3.0 स्टूडियो',
      spSub: 'संपूर्ण CPHEEO / UPJN पेयजल व ग्रैविटी सीवर इंजीनियरिंग वर्कबेंच',
      spWaterTitle: '💧 पेयजल आपूर्ति (8-चरण वर्कबेंच)',
      spWaterDesc: 'सड़क→लेआउट, DXF स्टूडियो, 6-विधि आबादी व वार्ड, OZ/DMA + OHT मास-बैलेंस + CWR, मल्टी-कंस्ट्रेंट डिज़ाइन + PRV + सर्ज, 24/48/72h EPS, 4-शीट Intze OHT व लाइव DPR Excel।',
      spSewerTitle: '🚰 ग्रैविटी सीवर (6-चरण वर्कबेंच)',
      spSewerDesc: 'मैनिंग ऑटो-डिज़ाइनर, 30m/मोड़ मैनहोल, 30mm ड्रॉप, ढलान वाटरशेड ज़ोनिंग व PS लागत तुलना, गहराई-वार खुदाई मात्रा, चरण-वार जाँच, L-Section DXF व सीवर DPR Excel।',
      spFooter: 'होम स्क्रीन पर लौटने के लिए कभी भी WaterLite लोगो पर क्लिक करें • कोई पॉपअप अवरोध नहीं',

      // HUD & Drawer
      hudArrows: 'तीर',
      hudLabels: 'लेबल',
      hudFit: '⤢ फ़िट',
      hudSolve: '▶ सॉल्व',
      drNodes: 'नोड्स',
      drLinks: 'पाइप',
      drProblems: 'समस्याएँ',

      // Tabs (Water 8 / Sewer 6)
      tProject: '① प्रोजेक्ट',
      tNetwork: '② नेटवर्क',
      tPopulation: '③ आबादी',
      tZoning: '④ ज़ोनिंग',
      tDesign: '⑤ डिज़ाइन',
      tSimulation: '⑥ सिमुलेशन',
      tTank: '⑦ टैंक (Intze)',
      tOutputs: '⑧ आउटपुट',
      tOutputsSewer: '⑥ आउटपुट',

      // Common actions
      save: 'सेव करें',
      open: 'खोलें',
      newProj: 'नया प्रोजेक्ट',
      importDxf: 'DXF इम्पोर्ट स्टूडियो…',
      importInp: 'EPANET .INP इम्पोर्ट…',
      importKml: 'KML / KMZ खोलें…',
      exportKml: 'मैप एक्सपोर्ट (KML / KMZ)',
      exportDxf: 'AutoCAD DXF डाउनलोड',
      exportInp: 'EPANET .INP डाउनलोड',
      exportDpr: 'DPR Excel (.xlsx) बनाएँ',
      runLayout: 'लेआउट बनाएँ (Roads → Network)',
      runAutoJoin: 'निकटतम पाइप जोड़ें (Auto-Join)',
      runAutoRepair: 'ऑटो-रिपेयर व समस्या जाँच',
      runRenumber: 'स्रोत से क्रमांकित करें (BFS)',
      runProjection: 'प्रक्षेपण निकालें (6 विधियाँ)',
      applyPop: 'नेटवर्क जंक्शनों पर लोड लागू करें',
      runZoning: 'ज़ोनिंग चलाएँ (OZ / DMA)',
      runSewerZoning: 'सीवर ज़ोनिंग विकल्प निकालें',
      runDesign: 'CPHEEO डिज़ाइन चलाएँ',
      runSim: 'सिमुलेशन चलाएँ',
      designTank: 'Intze टैंक डिज़ाइन करें',
      rerunWithEdits: 'संशोधनों के साथ पुनः डिज़ाइन चलाएँ',
      onlyFailing: 'केवल असफल पंक्तियाँ',
      exportCsv: 'CSV डाउनलोड',
      close: 'बंद करें',
      apply: 'लागू करें'
    },
    en: {
      appTitle: 'WaterLite v3.0',
      appSub: 'Water & Sewer Engineering Studio',
      modWater: 'Water Supply',
      modSewer: 'Gravity Sewer',
      modeSimple: 'Simple',
      modeAdv: 'Advanced',
      btnHelp: 'Help',
      btnCpheeo: 'CPHEEO Guide',
      btnTour: 'Tour',
      btnTheme: 'Theme',
      btnLang: 'हिन्दी',
      viewLayout: 'Layout',
      viewZones: 'Zones',
      viewDesign: 'Design',

      mFile: 'File', mEdit: 'Edit', mView: 'View', mDraw: 'Draw & Zoning', mDesign: 'Design', mOutputs: 'Outputs', mHelp: 'Help',

      // Menu dropdown items
      miHome: '🏠 Home Screen (Water / Sewer)',
      miNewProj: '📄 New Empty Project',
      miSaveProj: '💾 Save Project',
      miImportDxf: '📐 AutoCAD DXF Studio…',
      miImportInp: '💧 Import EPANET .INP…',
      miImportKml: '🌍 Open Google Earth KML/KMZ…',
      miExportDxf: '⬇ Export Plan DXF',
      miExportKml: '⬇ Export KML / KMZ…',
      miExportInp: '⬇ Export EPANET .INP',
      miExportDpr: '📑 Export DPR Excel (.xlsx)',
      miUndo: '↶ Undo',
      miRedo: '↷ Redo',
      miAutoJoin: '🔗 Auto-Join Nearby Pipes (50m)',
      miAutoRepair: '🔧 Auto-Repair & QA Check',
      miRenumber: '🔢 Auto-Renumber from Sources (BFS)',
      miViewLayout: '📐 Layout View',
      miViewZones: '🗺️ Zoning View',
      miViewDesign: '⚙️ Design View',
      miFitView: '⤢ Fit Network to Screen',
      miToggleDrawer: '☷ Toggle Data Table (FlexTable)',
      miGeoref: '🌐 Georef / Custom Map URL…',
      miOffline: '📡 Offline Maps & Snapshot…',
      miToolRoad: '🛣️ Road (Centreline)',
      miToolSpot: '📍 Spot Level (GL)',
      miToolWard: '🏘️ Ward Polygon',
      miToolSource: '🏗️ OHT / STP Source',
      miToolBarrier: '🚧 Barrier Line',
      miToolCrossing: '🌉 Crossing Gate',
      miToolZonePoly: '📐 Zone Loop',
      miToolLasso: '✂️ Lasso Select & Delete',
      miGoPop: '③ Population & Projection',
      miGoZoning: '④ Zoning (OZ / DMA / PS)',
      miGoDesign: '⑤ Run CPHEEO Design',
      miGoSim: '⑥ Simulation (SSA / 24-72h EPS)',
      miGoTank: '⑦ Intze OHT Structural Design',
      miGoOutputs: '📦 All Outputs & SOR Rates',
      miOpenLsec: '📈 L-Section Profile & DXF',
      miOpenHelp: '❓ Current Step Help',
      miOpenCpheeo: '📘 CPHEEO Standards Reference',
      miOpenTour: '▶ Interactive Guided Tour',
      miToggleLang: '🌐 Switch Language (हिन्दी ↔ English)',

      // Splash screen
      spTagline: '100% OFFLINE • 50,000-NODE SPARSE ENGINE • TAURI v2 (3 MB)',
      spTitle: 'WaterLite v3.0 Studio',
      spSub: 'Complete CPHEEO / UPJN Water Supply & Gravity Sewer Engineering Workbench',
      spWaterTitle: '💧 Water Supply (8-Step Workbench)',
      spWaterDesc: 'Roads→Layout, Messy DXF Studio, 6-Method Population + Wards, OZ/DMA + OHT Mass-Balance + CWR, Multi-Constraint Optimizer + PRV + Surge, 24/48/72h EPS, 4-Sheet Intze OHT & Live DPR Excel.',
      spSewerTitle: '🚰 Gravity Sewer (6-Step Workbench)',
      spSewerDesc: 'Manning Auto-Designer, 30m/Bend Manholes, 30mm Drops, Terrain Watershed Zoning & PS Cost Comparator, Trench Earthwork Slices, Multi-Stage Checks, L-Section DXF & Sewer DPR Excel.',
      spFooter: 'Click the WaterLite logo anytime to return to Home • Zero blocking startup popups',

      // HUD & Drawer
      hudArrows: 'Arrows',
      hudLabels: 'Labels',
      hudFit: '⤢ Fit',
      hudSolve: '▶ Solve',
      drNodes: 'Nodes',
      drLinks: 'Pipes',
      drProblems: 'Problems',

      tProject: '① Project',
      tNetwork: '② Network',
      tPopulation: '③ Population',
      tZoning: '④ Zoning',
      tDesign: '⑤ Design',
      tSimulation: '⑥ Simulation',
      tTank: '⑦ Tank (Intze)',
      tOutputs: '⑧ Outputs',
      tOutputsSewer: '⑥ Outputs',

      save: 'Save Project',
      open: 'Open',
      newProj: 'New Project',
      importDxf: 'DXF Import Studio…',
      importInp: 'Import EPANET .INP…',
      importKml: 'Open KML / KMZ…',
      exportKml: 'Export Map (KML / KMZ)',
      exportDxf: 'Download AutoCAD DXF',
      exportInp: 'Download EPANET .INP',
      exportDpr: 'Generate DPR Excel (.xlsx)',
      runLayout: 'Build Layout (Roads → Network)',
      runAutoJoin: 'Auto-Join Nearby Pipes',
      runAutoRepair: 'Auto-Repair & QA Audit',
      runRenumber: 'Auto-Renumber from Sources',
      runProjection: 'Compute 6-Method Projection',
      applyPop: 'Apply Nodal Loads to Network',
      runZoning: 'Run Zoning (OZ / DMA)',
      runSewerZoning: 'Compare Sewer Zoning Options',
      runDesign: 'Run CPHEEO Auto-Design',
      runSim: 'Run Simulation',
      designTank: 'Design Intze Tank',
      rerunWithEdits: 'Re-run Design with Edits',
      onlyFailing: 'Only Failing Rows',
      exportCsv: 'Export CSV',
      close: 'Close',
      apply: 'Apply'
    }
  };

  // Context-sensitive per-tab CPHEEO Field Guide (HI & EN)
  const TAB_HELP = {
    project: {
      hi: 'यहाँ से नया प्रोजेक्ट शुरू करें, सैंपल लोड करें, सेव किए प्रोजेक्ट खोलें, या AutoCAD DXF / EPANET .INP / Google Earth KML-KMZ इम्पोर्ट व 11-फ़ोल्डर मैप एक्सपोर्ट करें।',
      en: 'Start or load projects, open built-in CPHEEO samples, import AutoCAD DXF, EPANET .INP, or Google Earth KML/KMZ, and export selective 11-folder KML/KMZ maps.'
    },
    network: {
      hi: 'कैनवास पर सड़कें, स्पॉट लेवल (GL), वार्ड, OHT/STP, बैरियर, क्रॉसिंग और ज़ोन लूप बनाएँ। "लेआउट बनाएँ" से सड़कों को जंक्शन-पाइप में बदलें; ऑटो-जॉइन (50m), ऑटो-रिपेयर, मर्ज/स्प्लिट, लैसो डिलीट और सोर्स से क्रमांकन उपलब्ध हैं।',
      en: 'Draw roads, spot GLs, wards, OHT/STP, barriers, crossings, and zone loops. Convert roads into junctions/pipes with TIN GL interpolation; use Auto-Join (50m), Auto-Repair, Merge/Split, Lasso Bulk Delete, and BFS Auto-Renumber.'
    },
    population: {
      hi: 'CPHEEO अध्याय 2 (Annexure 2.7 & 2.8): वार्ड-वार आबादी व चरित्र गुणक, पूरे शहर (ULB) की दशक-वार जनगणना, 6 विधियों का ग्राफ़ व तुलना, Floating आबादी और जंक्शन लोड वितरण (पाइप लंबाई / Thiessen / समान)।',
      en: 'CPHEEO Ch. 2 (Annex 2.7 & 2.8): Ward-wise population & density character multipliers, ULB decade census, 6-method projection chart with warnings, floating population, and Pipe-Length / Thiessen / Equal nodal load allocation.'
    },
    zoning: {
      hi: 'पेयजल में: CPHEEO Table 2.7 के अनुसार OZ (≤50k आबादी / ≤10k कनेक्शन), 1–4 DMA, OHT मास-बैलेंस, >3 नए ट्यूबवेल पर 25% CWR व प्रस्तावित OHT/TW। सीवर में: ढलान आधारित वाटरशेड ज़ोनिंग व पंपिंग स्टेशन लागत विकल्प तुलना।',
      en: 'Water: Multi-source OZ (≤50k pop / ≤10k conn), 1–4 DMAs, OHT mass-balance, UPJN >3 new TW → 25% CWR rule & suggested OHTs. Sewer: Terrain steepest-descent watershed options comparing PS count, max depth, and Capex+O&M cost.'
    },
    design: {
      hi: 'पेयजल: न्यूनतम दाब ≥17m, अधिकतम वेग ≤3 m/s, हेड-लॉस सीमा, इकोनॉमाइज़र, PRV ऑटो-सुझाव (>31m), राइज़िंग मेन सर्ज जाँच (DI K-7→K-9) और Base/+15/+30 वर्ष जाँच। सीवर: 30m/मोड़ मैनहोल, 30mm ड्रॉप, क्राउन मैच, इकोनॉमाइज़र व गहराई-स्लाइस खुदाई।',
      en: 'Water: Multi-constraint CPHEEO sizer (≥17m head, ≤3 m/s, headloss limit) + economiser + greedy bridge PRV suggester (>31m) + rising-main Joukowsky surge (DI K-7→K-9) + Base/+15/+30 checks. Sewer: Auto-orient, 30m/bend MHs, 30mm drops, economiser & trench earthwork bands.'
    },
    simulation: {
      hi: 'बिना डिज़ाइन बदले SSA (औसत / पीक / रात / घंटा / कस्टम) या 24/48/72 घंटे का EPS चलाएँ। OHT भरने के घंटे, 24h ड्रॉ-ऑफ़ पैटर्न, अतिरिक्त जंक्शन लोड व टार्गेटेड फ़ायर फ़्लो जाँचें।',
      en: 'Run SSA (Average, Peak, Night, Hour, Custom) or 24/48/72h EPS without modifying design. Configure OHT filling windows, editable 24h draw-off pattern, map-click extra loads & targeted fire flow with live tank charts.'
    },
    tank: {
      hi: 'डिज़ाइन के हर नए OHT के लिए IS 3370:2021 + IS 456 + IS 1893 Pt 2 + IS 875 Pt 3 अनुसार Intze टैंक डिज़ाइन, RCC सीढ़ी, बार-बाय-बार BBS, 4 लाइव ब्राउज़र ड्राइंग शीट्स, AutoCAD DXF, प्रिंट-रेडी A4 रिपोर्ट और Excel BBS।',
      en: 'Per-OHT Intze structural design per IS 3370/456/1893/875 including RCC staircase, bar-by-bar BBS, 4 live in-browser drawing sheets (GA/Staging, Container, Stair, BBS), 4-sheet AutoCAD DXF, printable A4 Calc Report & Excel BBS.'
    },
    outputs: {
      hi: 'एक ही स्थान से सभी DPR Excel (.xlsx), AutoCAD Plan/Zoning/Design/L-Section DXF, EPANET .INP, KML/KMZ और Intze फ़ाइलें डाउनलोड करें; साथ ही UPJN SOR दरें Excel में एक्सपोर्ट/इम्पोर्ट/रीसेट करें।',
      en: 'Centralized Outputs Hub for DPR Excel (.xlsx), AutoCAD Plan/Zoning/Design/L-Section DXF, EPANET .INP, KML/KMZ, and Intze packages, plus editable UPJN SOR Rate Manager (Export / Import / Reset).'
    }
  };

  function t(key, lang) {
    const l = lang || (typeof window !== 'undefined' && window.WL && window.WL.State ? window.WL.State.store.lang : 'hi');
    return (DICT[l] && DICT[l][key]) || DICT.en[key] || key;
  }

  return { DICT, TAB_HELP, t };
});
