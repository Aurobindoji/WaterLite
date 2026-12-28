/**
 * WaterLite v3.0 — Intze OHT 4-Sheet A1 CAD Drawing Facade (DRG-01..DRG-04 SVG & AutoCAD R12 DXF)
 * Delegates cleanly to cad_primitives.js, sheet_ga_stair_bbs.js, and sheet_container.js.
 */
(function (root, factory) {
  const Prim = (root.WL && root.WL.IntzeCadPrimitives) || (typeof require === 'function' ? require('./cad_primitives.js') : null);
  const GaStairBbs = (root.WL && root.WL.IntzeSheetsGaStairBbs) || (typeof require === 'function' ? require('./sheet_ga_stair_bbs.js') : null);
  const Cont = (root.WL && root.WL.IntzeSheetContainer) || (typeof require === 'function' ? require('./sheet_container.js') : null);
  const api = factory(Prim, GaStairBbs, Cont);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.IntzeDrawings = api;
})(typeof self !== 'undefined' ? self : this, function (Prim, GaStairBbs, Cont) {
  'use strict';
  const { SW, SH, LAYERS } = Prim;
  const { buildSheet1_GA, buildSheet3_Stair, buildSheet4_BBS } = GaStairBbs;
  const { buildSheet2_Container } = Cont;

  function buildAllSheets(des) {
    return [
      buildSheet1_GA(des),
      buildSheet2_Container(des),
      buildSheet3_Stair(des),
      buildSheet4_BBS(des)
    ];
  }

  function buildSheetSVG(des, sheet = 'ga') {
    if (!des || !des.ok) return '';
    if (sheet === 'container') return buildSheet2_Container(des).toSVG();
    if (sheet === 'stair') return buildSheet3_Stair(des).toSVG();
    if (sheet === 'bbs') return buildSheet4_BBS(des).toSVG();
    return buildSheet1_GA(des).toSVG();
  }

  function exportIntze4SheetDXF(des) {
    if (!des || !des.ok) return '';
    const sheets = buildAllSheets(des);
    const lyrNames = Object.keys(LAYERS);
    const out = [
      '0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '9', '$LTSCALE', '40', '1.0', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'TABLES',
      // Proper AutoCAD R12 LTYPE table so DASHED and CENTER lines actually render dashed/center in AutoCAD!
      '0', 'TABLE', '2', 'LTYPE', '70', '3',
      '0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0.0',
      '0', 'LTYPE', '2', 'DASHED', '70', '0', '3', 'Dashed __ __ __', '72', '65', '73', '2', '40', '4.5', '49', '3.0', '49', '-1.5',
      '0', 'LTYPE', '2', 'CENTER', '70', '0', '3', 'Center ____ _ ____', '72', '65', '73', '4', '40', '10.0', '49', '6.0', '49', '-1.5', '49', '1.0', '49', '-1.5',
      '0', 'ENDTAB',
      '0', 'TABLE', '2', 'LAYER', '70', String(lyrNames.length)
    ];
    lyrNames.forEach((name) => {
      out.push('0', 'LAYER', '2', name, '70', '0', '62', String(LAYERS[name].aci), '6', LAYERS[name].ltype || 'CONTINUOUS');
    });
    out.push('0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES');
    sheets.forEach((sh) => sh.appendToDXF(out));
    out.push('0', 'ENDSEC', '0', 'EOF');
    return out.join('\n');
  }

  return {
    SW,
    SH,
    buildAllSheets,
    buildSheetSVG,
    exportIntze4SheetDXF
  };
});
