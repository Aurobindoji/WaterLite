/**
 * WaterLite EPANET 2.0 / 2.2 (.INP) Network Importer
 * Parses standard EPANET & WaterGEMS-exported .INP files directly into WaterLite networks:
 *  - [TITLE], [OPTIONS] (SI & US flow/length units auto-converted to m / mm / L/s)
 *  - [JUNCTIONS], [RESERVOIRS], [TANKS], [PIPES], [PUMPS], [VALVES]
 *  - [CURVES] (pump head curves), [PATTERNS] (24h EPS pattern), [STATUS]
 *  - [COORDINATES] & [VERTICES] (auto-scaled to canvas with UTM / Lat-Lng georef detection)
 */
(function (root, factory) {
  const Geo = (root.WL && root.WL.Geo) || root.WaterLiteGeo || (typeof require === 'function' ? require('../core/geo.js') : null);
  // Looked up when used: in the page the solver script loads after this one
  const getSolver = () => root.WaterLiteSolver || (typeof require === 'function' ? require('../engine/water/hydraulics.js') : null);
  const getSim = () => (root.WL && root.WL.WaterSim) || (typeof require === 'function' ? require('../engine/water/simulate.js') : null);
  const getZoning = () => (root.WL && root.WL.WaterZoning) || (typeof require === 'function' ? require('../engine/water/zoning.js') : null);
  const getVersion = () => ((root.WL && root.WL.Updater) || (typeof require === 'function' ? require('../core/updater.js') : {})).CURRENT_VERSION || '';
  const api = factory(Geo, getSolver, getSim, getZoning, getVersion);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.WL = root.WL || {};
  root.WL.Epanet = api;
  root.WaterLiteEpanetImport = api;
  root.WaterLiteEpanet = api;
})(typeof self !== 'undefined' ? self : this, function (Geo, getSolver, getSim, getZoning, getVersion) {
  'use strict';

  // Names of what exportToEPANET puts beside a tank to fill it; they are left out again when the file is read
  const FILL_ID = /^WLFILL_\d+[RABPVQ]$/i;
  // Patterns of what a simulation adds to the demand of the junctions; read back as such, not as demand of the people
  const LOAD_PATTERN = { WLEXTRA: 'extraLoads', WLFIRE: 'fireNodes' };

  const GRID_PX = 40;

  // Flow unit conversion factors to L/s
  const FLOW_TO_LPS = {
    LPS: 1.0,
    LPM: 1.0 / 60.0,
    CMS: 1000.0,
    MLD: 1000000.0 / 86400.0,
    CMH: 1000.0 / 3600.0,
    CMD: 1000.0 / 86400.0,
    GPM: 0.0630901964,
    CFS: 28.3168466,
    MGD: 43.8126364,
    IMGD: 52.6167824,
    AFD: 14.2764102
  };

  const US_UNITS = new Set(['CFS', 'GPM', 'MGD', 'IMGD', 'AFD']);

  function splitLineAndComment(rawLine) {
    const idx = rawLine.indexOf(';');
    if (idx === -1) return { body: rawLine.trim(), comment: '' };
    return {
      body: rawLine.slice(0, idx).trim(),
      comment: rawLine.slice(idx + 1).trim()
    };
  }

  function tokenize(str) {
    if (!str) return [];
    const tokens = [];
    const re = /"([^"]*)"|(\S+)/g;
    let m;
    while ((m = re.exec(str)) !== null) {
      tokens.push(m[1] !== undefined ? m[1] : m[2]);
    }
    return tokens;
  }

  /** The pressure that the VFD pump of a WaterLite file holds, from its comment; 0 for any other pump. */
  const vfdOf = (p) => { const m = /WaterLite VFD: holds (\d+(?:\.\d+)?) m/.exec(p.comment || ''); return m ? Number(m[1]) : 0; };

  function extractMaterialFromComment(comment, diaMm, onlyWritten) {
    if (comment) {
      const m = /\b(HDPE|uPVC|PVC|DI|CI|GI|MS|RCC|AC|SW|PE|STEEL)\b/i.exec(comment);
      if (m) return m[1].toUpperCase() === 'UPVC' ? 'uPVC' : m[1].toUpperCase();
    }
    return onlyWritten ? '' : Number(diaMm) <= 200 ? 'HDPE' : 'DI';
  }

  // EPANET files carry the inside diameter. Returns the HDPE outside diameter it belongs to
  // (from "OD 110" in the comment, or a PN6 bore such as 99.3), or null.
  function hdpeOutsideDia(comment, boreMm) {
    const m = /\bOD\s*(\d+(?:\.\d+)?)/i.exec(comment || '');
    if (m && Number(m[1]) >= boreMm) return Number(m[1]);
    const hit = Object.entries(getSolver().HDPE_OD_TO_ID_PN6).find(([, id]) => Math.abs(id - boreMm) <= 0.6);
    return hit ? Number(hit[0]) : null;
  }

  // parseFloat that keeps a genuine 0 (sea-level tanks, empty tanks) and falls back only when the field is missing
  function numOr(tok, fallback) {
    const v = parseFloat(tok);
    return Number.isFinite(v) ? v : fallback;
  }

  // The multipliers of a pattern, each in its place: one that cannot be is 0
  const multipliers = (values) => (values || []).map((v) => (Number(v) > 0 ? Number(v) : 0));
  /**
   * The first 24 hours of a run, as the app's day from midnight to midnight: [{ from, to, v }] in minutes, v the multiplier of the pattern.
   * As in EPANET the pattern begins `start` minutes in, and goes round after its own length, whatever that is.
   * times: { step: of the pattern, start: Pattern Start, clock: Start ClockTime }, in minutes
   */
  function firstDayOf(values, { step, start, clock }) {
    const each = Math.max(1, step), out = [];
    for (let t = 0; t < 1440 - 1e-6;) {
      const run = t < clock - 1e-6 ? t - clock + 1440 : t - clock; // since the run began
      const k = Math.floor((run + start) / each + 1e-9), until = Math.min(1440, t + (k + 1) * each - start - run, t < clock - 1e-6 ? clock : 1440);
      out.push({ from: t, to: until, v: values[k % values.length] });
      t = until;
    }
    return out;
  }
  // 24 hourly multipliers; an hour with several steps gets their mean
  function hourlyOf(slots) {
    return Array.from({ length: 24 }, (_, h) => +(slots.reduce((s, x) => s + x.v * Math.max(0, Math.min(x.to, h * 60 + 60) - Math.max(x.from, h * 60)), 0) / 60).toFixed(4));
  }
  /** Is there a day in it unlike the one before? So it is with any pattern that does not go round in a day. */
  const daysDiffer = (values, step) => {
    const day = 1440 / Math.max(1, step);
    return values.some((v, k) => Math.abs(v - values[Number.isInteger(day) ? (k + day) % values.length : 0]) > 1e-6);
  };
  // When the water flows: [[from, to]]
  const spellsOf = (slots) => slots.filter((x) => x.v > 0).reduce((out, x) => {
    const last = out[out.length - 1];
    if (last && Math.abs(last[1] - x.from) < 1e-6) last[1] = x.to; else out.push([x.from, x.to]);
    return out;
  }, []);

  // "2:00", "1:30:00", "2" (hours) or "90 MIN" in minutes; null when it is no time
  function timeToMin(toks) {
    const [v, unit] = toks;
    if (/^\d+(:\d+){1,2}$/.test(v || '')) {
      const p = v.split(':').map(Number);
      return p[0] * 60 + p[1] + (p[2] || 0) / 60;
    }
    const x = parseFloat(v), u = String(unit || '').toUpperCase();
    if (!(x > 0)) return null;
    return x * (u.startsWith('SEC') ? 1 / 60 : u.startsWith('MIN') ? 1 : u.startsWith('DAY') ? 1440 : 60);
  }

  // The Hazen-Williams C that loses as much head as Manning's n in the same pipe at 1 m/s
  function manningToHazenC(n, boreMm) {
    const nn = n > 0 && n < 0.2 ? n : 0.011, R = Math.max(boreMm, 10) / 4000;
    return Math.pow(R, 0.09) / (0.849 * Math.pow(nn, 1.08));
  }

  function parsePumpCurve(pts, flowToLps, headToM) {
    if (!Array.isArray(pts) || pts.length === 0) {
      return { designHead: 35, designFlow: 40, shutoffHead: 47 };
    }
    const sorted = pts
      .map((p) => ({ q: Number(p.x) * flowToLps, h: Number(p.y) * headToM }))
      .filter((p) => Number.isFinite(p.q) && Number.isFinite(p.h))
      .sort((a, b) => a.q - b.q);

    if (sorted.length === 1) {
      const p = sorted[0];
      const qd = Math.max(p.q, 1);
      const hd = Math.max(p.h, 1);
      return { designFlow: qd, designHead: hd, shutoffHead: +(hd * 4 / 3).toFixed(2) };
    }

    // 3-point or multi-point curve: first point near Q=0 is shutoff, middle point is design
    let shutoffHead = sorted[0].q <= 1e-4 ? sorted[0].h : sorted[0].h * 1.15;
    let designPt = sorted[Math.floor(sorted.length / 2)];
    if (designPt.q <= 1e-4 && sorted.length > 1) designPt = sorted[1];
    if (designPt.h <= 1e-4 && sorted.length > 1) designPt = sorted[Math.max(0, sorted.length - 2)];
    const qd = Math.max(designPt.q, 1);
    const hd = Math.max(designPt.h, 1);
    if (shutoffHead <= hd) shutoffHead = hd * 1.33;
    return {
      designFlow: +qd.toFixed(2),
      designHead: +hd.toFixed(2),
      shutoffHead: +shutoffHead.toFixed(2)
    };
  }

  /**
   * Parse an EPANET 2.0 / 2.2 .INP file string into a full WaterLite network object.
   * Returns { ok, network, stats, warnings }
   */
  function parseEPANET(inpText, fileName = '') {
    if (typeof inpText !== 'string' || !inpText.trim()) {
      return { ok: false, error: 'Empty EPANET .INP file' };
    }

    const lines = inpText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    let section = '';

    const titleLines = [];
    const options = {
      units: '', // EPANET's own default is GPM when UNITS is absent
      headloss: 'H-W',
      pattern: '',
      demandMult: 1,
      patternStepMin: 60,
      patternStartMin: 0, // time in the patterns when the run starts
      clockMin: 0         // time of day when the run starts
    };
    const left = { controls: 0, rules: 0, emitters: 0, headPatterns: 0, pumpPatterns: 0 }; // what WaterLite has no place for
    const settingMap = new Map();   // linkId -> number given in [STATUS]: speed of a pump, setting of a valve
    const demandPattern = new Map(); // nodeId -> pattern of its first line in [DEMANDS]
    const otherUse = new Set(Object.keys(LOAD_PATTERN)); // patterns that belong to pumps and reservoirs, not to demands
    const loads = { extraLoads: [], fireNodes: [], fireHour: null }, loadLines = []; // of a simulation

    const rawJunctions = [];
    const rawReservoirs = [];
    const rawTanks = [];
    const rawPipes = [];
    const rawPumps = [];
    const rawValves = [];
    const curves = new Map();       // id -> [{ x, y }]
    const patterns = new Map();     // id -> [mult...]
    const statusMap = new Map();    // linkId -> 'open'|'closed'
    const coords = new Map();       // nodeId -> { x, y }
    const verticesMap = new Map();  // linkId -> [{ x, y }]
    const demandsMap = new Map();   // nodeId -> summed base demand from [DEMANDS]
    const warnings = [];

    // A number of the file. One that cannot be read, or cannot be, is told with the value taken in its place: EPANET would refuse the file.
    const isNumber = (raw) => /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(raw || '') && Math.abs(Number(raw)) < 1e9; // no size, level or flow is that large
    const given = (raw, whose, what, instead, above0) => {
      const v = isNumber(raw) ? Number(raw) : NaN;
      if (above0 ? v > 0 : Number.isFinite(v)) return v;
      warnings.push(`${whose}: ${what} ${raw === undefined ? 'is missing' : `"${raw}" is not ${above0 ? 'a number above 0' : 'a number'}`}. ${instead} was taken in its place${what === 'ground level' ? '' : ' (in the units of the file)'}: correct it.`);
      return instead;
    };
    const tooShort = (tok, least, what) => {
      if (tok.length < least) warnings.push(`${what} ${tok[0]}: its line is too short and was left out.`);
      return tok.length < least;
    };
    const optional = (raw, whose, what) => (raw === undefined ? 0 : given(raw, whose, what, 0));

    for (let i = 0; i < lines.length; i++) {
      const { body, comment } = splitLineAndComment(lines[i]);
      if (!body) continue;

      const secMatch = /^\[([A-Za-z0-9_\- ]+)\]$/.exec(body);
      if (secMatch) {
        section = secMatch[1].trim().toUpperCase();
        continue;
      }

      if (section === 'TITLE') {
        titleLines.push(body);
        continue;
      }

      const tok = tokenize(body);
      if (tok.length === 0 || FILL_ID.test(tok[0]) || (section === 'CONTROLS' && FILL_ID.test(tok[1] || ''))) continue;

      switch (section) {
        case 'OPTIONS': {
          const k = tok[0].toUpperCase();
          if (k === 'UNITS' && tok[1]) options.units = tok[1].toUpperCase();
          else if (k === 'HEADLOSS' && tok[1]) options.headloss = tok[1].toUpperCase();
          else if (k === 'PATTERN' && tok[1]) options.pattern = tok[1];
          else if (k === 'DEMAND' && /^MULT/i.test(tok[1] || '')) options.demandMult = Math.max(0, numOr(tok[2], 1));
          else if (k === 'DEMAND' && /^MODEL$/i.test(tok[1] || '') && /^PDA$/i.test(tok[2] || '')) warnings.push('The file lets a junction take less water where the pressure is short (Demand Model PDA). WaterLite always gives the whole demand, so short pressures come out lower than in EPANET.');
          break;
        }
        case 'TIMES':
          if (/^PATTERN$/i.test(tok[0]) && /^TIMESTEP$/i.test(tok[1] || '')) options.patternStepMin = timeToMin(tok.slice(2)) || 60;
          else if (/^PATTERN$/i.test(tok[0]) && /^START$/i.test(tok[1] || '')) options.patternStartMin = timeToMin(tok.slice(2)) || 0;
          else if (/^START$/i.test(tok[0]) && /^CLOCKTIME$/i.test(tok[1] || '')) { const min = timeToMin(tok.slice(2, 3)) || 0; options.clockMin = /^[AP]M$/i.test(tok[3] || '') ? (min % 720) + (/^P/i.test(tok[3]) ? 720 : 0) : min; }
          break;
        case 'CONTROLS':
          left.controls++;
          break;
        case 'RULES':
          if (/^RULE$/i.test(tok[0])) left.rules++;
          break;
        case 'EMITTERS':
          if (parseFloat(tok[1]) > 0) left.emitters++;
          break;
        case 'JUNCTIONS': {
          rawJunctions.push({
            id: tok[0],
            elev: given(tok[1], `Junction ${tok[0]}`, 'ground level', 0),
            demand: optional(tok[2], `Junction ${tok[0]}`, 'demand'),
            pattern: tok[3] || ''
          });
          break;
        }
        case 'DEMANDS': {
          if (tok.length < 2) break;
          const nid = tok[0], load = LOAD_PATTERN[String(tok[2] || '').toUpperCase()];
          if (load) { loadLines.push({ nid, load, flow: given(tok[1], `Junction ${nid}`, 'demand', 0), pattern: tok[2] }); if (!demandsMap.has(nid)) demandsMap.set(nid, 0); break; } // the lines here stand in place of the demand in [JUNCTIONS]
          demandsMap.set(nid, (demandsMap.get(nid) || 0) + given(tok[1], `Junction ${nid}`, 'demand', 0));
          if (tok[2] && !demandPattern.has(nid)) demandPattern.set(nid, tok[2]);
          break;
        }
        case 'RESERVOIRS': {
          rawReservoirs.push({
            id: tok[0],
            head: given(tok[1], `Reservoir ${tok[0]}`, 'level', 100)
          });
          if (tok[2]) { left.headPatterns++; otherUse.add(tok[2]); }
          break;
        }
        case 'TANKS': {
          rawTanks.push({
            id: tok[0],
            elev: given(tok[1], `Tank ${tok[0]}`, 'floor level', 100),
            initLevel: given(tok[2], `Tank ${tok[0]}`, 'first water depth', 5),
            minLevel: given(tok[3], `Tank ${tok[0]}`, 'least water depth', 1),
            maxLevel: given(tok[4], `Tank ${tok[0]}`, 'greatest water depth', 8),
            diameter: given(tok[5], `Tank ${tok[0]}`, 'diameter', 12, true)
          });
          break;
        }
        case 'PIPES': {
          if (tooShort(tok, 3, 'Pipe')) break;
          // MinorLoss may be omitted, leaving the status in its place
          const stRaw = (tok[7] || (/^(open|closed|cv)$/i.test(tok[6] || '') ? tok[6] : 'Open')).toLowerCase();
          rawPipes.push({
            id: tok[0],
            from: tok[1],
            to: tok[2],
            length: given(tok[3], `Pipe ${tok[0]}`, 'length', 100, true),
            diameter: isNumber(tok[4]) && Number(tok[4]) > 0 ? Number(tok[4]) : 0, // 0 = not given; becomes Ø110 mm after unit conversion
            diameterText: tok[4],
            roughness: given(tok[5], `Pipe ${tok[0]}`, 'roughness', 130, true),
            minorLoss: /^(open|closed|cv)$/i.test(tok[6] || '') ? 0 : optional(tok[6], `Pipe ${tok[0]}`, 'minor loss'),
            status: stRaw === 'closed' ? 'closed' : 'open',
            checkValve: stRaw === 'cv',
            comment
          });
          break;
        }
        case 'PUMPS': {
          if (tooShort(tok, 3, 'Pump')) break;
          let curveId = '';
          let power = null, speed = 1, speedPattern = '';
          for (let k = 3; k < tok.length - 1; k++) {
            const key = tok[k].toUpperCase();
            if (key === 'HEAD') { curveId = tok[k + 1]; k++; }
            else if (key === 'POWER') { power = parseFloat(tok[k + 1]); k++; }
            else if (key === 'SPEED') { speed = numOr(tok[k + 1], 1); k++; }
            else if (key === 'PATTERN') { speedPattern = tok[k + 1]; otherUse.add(tok[k + 1]); k++; }
          }
          rawPumps.push({
            id: tok[0],
            from: tok[1],
            to: tok[2],
            curveId,
            power,
            speed,
            speedPattern,
            comment
          });
          break;
        }
        case 'VALVES': {
          if (tooShort(tok, 5, 'Valve')) break;
          rawValves.push({
            id: tok[0],
            from: tok[1],
            to: tok[2],
            diameter: given(tok[3], `Valve ${tok[0]}`, 'diameter', 150, true),
            valveType: tok[4].toUpperCase(),
            setting: !/^(PRV|FCV)$/i.test(tok[4]) ? numOr(tok[5], 25) : given(tok[5], `Valve ${tok[0]}`, 'setting', 25)
          });
          break;
        }
        case 'CURVES': {
          if (tok.length < 3) break;
          const cid = tok[0];
          const x = parseFloat(tok[1]);
          const y = parseFloat(tok[2]);
          if (Number.isFinite(x) && Number.isFinite(y)) {
            if (!curves.has(cid)) curves.set(cid, []);
            curves.get(cid).push({ x, y });
          }
          break;
        }
        case 'PATTERNS': {
          if (tok.length < 2) break;
          const pid = tok[0];
          if (!patterns.has(pid)) patterns.set(pid, []);
          const arr = patterns.get(pid);
          for (let k = 1; k < tok.length; k++) {
            arr.push(given(tok[k], `Pattern ${pid}`, 'factor', 1));
          }
          break;
        }
        case 'STATUS': {
          if (tok.length < 2) break;
          const val = tok[1].toLowerCase();
          if (val === 'closed' || val === '0') statusMap.set(tok[0], 'closed');
          else if (val === 'open') statusMap.set(tok[0], 'open');
          else if (parseFloat(val) > 0) settingMap.set(tok[0], parseFloat(val));
          break;
        }
        case 'COORDINATES': {
          if (tok.length < 3) break;
          const x = parseFloat(tok[1]);
          const y = parseFloat(tok[2]);
          if (Number.isFinite(x) && Number.isFinite(y)) {
            coords.set(tok[0], { x, y });
          }
          break;
        }
        case 'VERTICES': {
          if (tok.length < 3) break;
          const x = parseFloat(tok[1]);
          const y = parseFloat(tok[2]);
          if (Number.isFinite(x) && Number.isFinite(y)) {
            if (!verticesMap.has(tok[0])) verticesMap.set(tok[0], []);
            verticesMap.get(tok[0]).push({ x, y });
          }
          break;
        }
        default:
          break;
      }
    }

    // One name for two nodes (or two links): EPANET refuses it; here the first one stays
    const onlyFirst = (what, ...lists) => {
      const seen = new Set();
      lists.forEach((list) => {
        let n = 0;
        list.forEach((x) => {
          if (seen.has(x.id)) warnings.push(`The name ${x.id} stands for two ${what}. The first one was kept, the other left out.`);
          else { seen.add(x.id); list[n++] = x; }
        });
        list.length = n;
      });
    };
    onlyFirst('nodes', rawReservoirs, rawTanks, rawJunctions);
    onlyFirst('links', rawPipes, rawPumps, rawValves);

    const totalNodes = rawJunctions.length + rawReservoirs.length + rawTanks.length;
    if (totalNodes === 0) {
      return { ok: false, error: 'No valid EPANET nodes ([JUNCTIONS]/[RESERVOIRS]/[TANKS]) found in file.' };
    }

    // Unit conversions to WaterLite SI (m, mm, L/s)
    if (!options.units) {
      options.units = 'GPM';
      warnings.push('File has no UNITS option — read as GPM / ft / in / psi, which is the EPANET default. Check pipe sizes and flows.');
    } else if (!FLOW_TO_LPS[options.units]) {
      warnings.push(`Unknown flow unit "${options.units}" — flows were read as L/s.`);
    }
    const isUS = US_UNITS.has(options.units);
    const flowToLps = FLOW_TO_LPS[options.units] || 1.0;
    const lenToM = isUS ? 0.3048 : 1.0;       // ft -> m
    const diaToMm = isUS ? 25.4 : 1.0;        // in -> mm
    const pressToM = isUS ? 0.70307 : 1.0;    // psi -> m head
    const isDW = options.headloss === 'D-W' || options.headloss === 'DW';
    const isCM = options.headloss === 'C-M' || options.headloss === 'CM';
    if (isCM) warnings.push('The file uses the Chezy-Manning formula, which WaterLite does not have. Every Manning n was turned into the Hazen-Williams C that loses the same head at 1 m/s; at other velocities the losses differ a little.');
    if (options.demandMult !== 1) warnings.push(`All demands were multiplied by ${options.demandMult} (Demand Multiplier of the file).`);
    if (left.controls || left.rules) warnings.push(`${left.controls} control(s) and ${left.rules} rule(s) were not taken over: WaterLite has none. Pumps, valves and pipes keep the state they have at the start.`);
    if (left.emitters) warnings.push(`${left.emitters} emitter(s) (sprinklers, leaks) were not taken over. Add their flow to the demand of the junctions.`);
    if (left.headPatterns) warnings.push(`${left.headPatterns} reservoir(s) have a level that changes with time. WaterLite keeps it at the value given in [RESERVOIRS].`);
    left.pumpPatterns = rawPumps.filter((p) => p.speedPattern && !vfdOf(p)).length;
    if (left.pumpPatterns) warnings.push(`${left.pumpPatterns} pump(s) have a speed that changes with time. WaterLite runs them at one speed.`);
    // Minor losses that exportToEPANET folded into C (or, with Darcy-Weisbach, into the lengths)
    const lossMark = /^;WaterLite minor losses \+([\d.]+) %/m.exec(inpText);
    const minorLossPct = lossMark ? Number(lossMark[1]) : 0;
    const lossF = 1 + minorLossPct / 100;

    if (isUS) {
      warnings.push(`Auto-converted US units (${options.units}, ft, in, psi) to WaterLite SI (L/s, m, mm).`);
    }

    // Determine coordinate system & world-to-canvas transform
    const allRawCoords = Array.from(coords.values());
    verticesMap.forEach((vList) => vList.forEach((v) => allRawCoords.push(v)));

    let hasCoords = allRawCoords.length >= 2;
    let isLatLng = false;
    let isUtmLike = false;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

    if (hasCoords) {
      for (let i = 0; i < allRawCoords.length; i++) {
        const c = allRawCoords[i];
        if (c.x < minX) minX = c.x;
        if (c.x > maxX) maxX = c.x;
        if (c.y < minY) minY = c.y;
        if (c.y > maxY) maxY = c.y;
      }
      // Check if coordinates are Geographic Lng/Lat (degrees)
      if (minX >= -180 && maxX <= 180 && minY >= -90 && maxY <= 90 && (maxX - minX) < 10 && (maxY - minY) < 10 && (Math.abs(minX) > 1 || Math.abs(minY) > 1)) {
        isLatLng = true;
      } else if (minX > 100000 && maxX < 950000 && minY > 100000 && maxY < 10000000) {
        isUtmLike = true;
      }
    }

    // If geographic Lng/Lat, project to WGS84 UTM first so meters & canvas aspect ratio are exact!
    const zoneMark = /^[ \t]*;\s*WaterLite UTM zone (\d+)([NS])\s*$/m.exec(inpText); // written by exportToEPANET: a file of its own names no zone
    const home = zoneMark ? { zone: Number(zoneMark[1]), hemi: zoneMark[2] } : Geo && Geo.homeZone ? Geo.homeZone() : { zone: 44, hemi: 'N' };
    let utmZone = home.zone;
    let utmHemi = home.hemi;
    const worldCoords = new Map(); // raw key -> { wx, wy }
    let wMinX = Infinity, wMaxX = -Infinity, wMinY = Infinity, wMaxY = -Infinity;

    if (hasCoords) {
      if (isLatLng && Geo && Geo.latLngToUtm) {
        const midLng = (minX + maxX) / 2;
        const midLat = (minY + maxY) / 2;
        utmZone = Math.max(1, Math.min(60, Math.floor((midLng + 180) / 6) + 1));
        utmHemi = midLat >= 0 ? 'N' : 'S';
        const toUtm = (pt) => {
          const u = Geo.latLngToUtm(pt.y, pt.x, utmZone);
          return { wx: u.easting, wy: u.northing };
        };
        coords.forEach((pt, id) => {
          const u = toUtm(pt);
          worldCoords.set(id, u);
          if (u.wx < wMinX) wMinX = u.wx; if (u.wx > wMaxX) wMaxX = u.wx;
          if (u.wy < wMinY) wMinY = u.wy; if (u.wy > wMaxY) wMaxY = u.wy;
        });
      } else {
        coords.forEach((pt, id) => {
          const wx = pt.x * (isUtmLike ? 1 : lenToM);
          const wy = pt.y * (isUtmLike ? 1 : lenToM);
          worldCoords.set(id, { wx, wy });
          if (wx < wMinX) wMinX = wx; if (wx > wMaxX) wMaxX = wx;
          if (wy < wMinY) wMinY = wy; if (wy > wMaxY) wMaxY = wy;
        });
      }
    }

    const spanX = Math.max(wMaxX - wMinX, 1);
    const spanY = Math.max(wMaxY - wMinY, 1);
    const targetSpan = 900;
    const scale = hasCoords ? targetSpan / Math.max(spanX, spanY) : 1;
    const padX = 120;
    const padY = 100;
    const worldToCanvas = (wx, wy) => ({
      x: padX + (wx - wMinX) * scale,
      y: padY + (wMaxY - wy) * scale
    });

    // Build nodes
    const nodes = [];
    const nodeIdMap = new Map(); // original EPANET ID -> WaterLite node.id
    let autoIdx = 0;
    const gridCols = Math.max(3, Math.ceil(Math.sqrt(totalNodes)));

    function placeNodeCoord(origId) {
      const wc = worldCoords.get(origId);
      if (wc && hasCoords) {
        const c = worldToCanvas(wc.wx, wc.wy);
        return { x: +c.x.toFixed(2), y: +c.y.toFixed(2), worldX: wc.wx, worldY: wc.wy };
      }
      const col = autoIdx % gridCols;
      const row = Math.floor(autoIdx / gridCols);
      autoIdx++;
      return { x: 120 + col * 140, y: 120 + row * 120 };
    }

    rawReservoirs.forEach((r) => {
      const pos = placeNodeCoord(r.id);
      const headM = +(r.head * lenToM).toFixed(3);
      const node = Object.assign({
        id: r.id,
        type: 'reservoir',
        label: r.id,
        elevation: +(headM - 5).toFixed(3),
        head: headM
      }, pos);
      nodes.push(node);
      nodeIdMap.set(r.id, node.id);
    });

    rawTanks.forEach((tk) => {
      const pos = placeNodeCoord(tk.id);
      const node = Object.assign({
        id: tk.id,
        type: 'tank',
        label: tk.id,
        elevation: +(tk.elev * lenToM).toFixed(3),
        initialLevel: +(tk.initLevel * lenToM).toFixed(3),
        minLevel: +(tk.minLevel * lenToM).toFixed(3),
        maxLevel: +(tk.maxLevel * lenToM).toFixed(3),
        diameter: +(tk.diameter * lenToM).toFixed(3)
      }, pos);
      nodes.push(node);
      nodeIdMap.set(tk.id, node.id);
    });

    rawJunctions.forEach((j) => {
      const pos = placeNodeCoord(j.id);
      const baseDemRaw = demandsMap.has(j.id) ? demandsMap.get(j.id) : j.demand;
      const node = Object.assign({
        id: j.id,
        type: 'junction',
        label: j.id,
        elevation: +(j.elev * lenToM).toFixed(3),
        demand: +(baseDemRaw * options.demandMult * flowToLps).toFixed(5)
      }, pos);
      if (node.demand > 0) node.demandOwn = true; // a demand of the file, not one given out from the population
      nodes.push(node);
      nodeIdMap.set(j.id, node.id);
    });

    // Build links (pipes, pumps, valves)
    const links = [];
    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    function buildVertices(origLinkId, n1, n2) {
      const vRaw = verticesMap.get(origLinkId);
      if (!vRaw || vRaw.length === 0 || !hasCoords) return undefined;
      const pts = [{ x: n1.x, y: n1.y }];
      vRaw.forEach((vp) => {
        let wx, wy;
        if (isLatLng && Geo && Geo.latLngToUtm) {
          const u = Geo.latLngToUtm(vp.y, vp.x, utmZone);
          wx = u.easting; wy = u.northing;
        } else {
          wx = vp.x * (isUtmLike ? 1 : lenToM);
          wy = vp.y * (isUtmLike ? 1 : lenToM);
        }
        const c = worldToCanvas(wx, wy);
        pts.push({ x: +c.x.toFixed(2), y: +c.y.toFixed(2) });
      });
      pts.push({ x: n2.x, y: n2.y });
      return pts;
    }

    let hdpeAtOd = 0;
    rawPipes.forEach((p) => {
      const n1 = nodeById.get(p.from);
      const n2 = nodeById.get(p.to);
      if (!n1 || !n2) {
        warnings.push(`Skipped pipe ${p.id}: missing endpoint (${p.from} -> ${p.to}).`);
        return;
      }
      const diaMm = p.diameter > 0 ? +(p.diameter * diaToMm).toFixed(1) : 110;
      if (!(p.diameter > 0)) warnings.push(`Pipe ${p.id}: diameter "${p.diameterText}" is not a number above 0. 110 mm was taken in its place: correct it.`);
      const lenM = Math.max(0.5, +(p.length * lenToM / (isDW ? lossF : 1)).toFixed(2));
      const roughHW = isDW ? 130 : isCM ? +Math.max(20, Math.min(160, manningToHazenC(p.roughness, diaMm))).toFixed(1) : Math.max(20, Math.min(160, lossMark ? +(p.roughness * Math.pow(lossF, 1 / 1.852)).toFixed(2) : p.roughness || 130));
      const roughDW = isDW ? Math.max(0.001, +(p.roughness * (isUS ? 0.3048 : 1.0)).toFixed(4)) : 0.1;
      const st = statusMap.has(p.id) ? statusMap.get(p.id) : p.status;
      const link = {
        id: p.id,
        type: 'pipe',
        label: p.id,
        from: n1.id,
        to: n2.id,
        length: lenM,
        diameter: diaMm,
        material: extractMaterialFromComment(p.comment, diaMm),
        roughness: roughHW,
        roughnessDW: roughDW,
        status: st
      };
      if (!extractMaterialFromComment(p.comment, 0, true)) link.materialGuessed = true; // neither the file nor its bore says it
      if (p.diameter > 0 && (link.material === 'HDPE' || link.material === 'PE')) {
        // Keep the file's bore exactly, and show the pipe by its outside diameter
        const od = hdpeOutsideDia(p.comment, diaMm);
        if (od && diaMm % 5) delete link.materialGuessed; // the bore is that of a plastic pipe; a plain 100 mm may be any pipe
        link.diameter = od || diaMm;
        link.innerDia = diaMm;
        link.innerDiaOf = link.diameter;
        if (diaMm === link.diameter && getSolver().HDPE_OD_TO_ID_PN6[diaMm]) hdpeAtOd++;
      }
      if (p.checkValve) link.checkValve = true;
      if (p.minorLoss > 0) link.minorLoss = p.minorLoss;
      const verts = buildVertices(p.id, n1, n2);
      if (verts) link.vertices = verts;
      links.push(link);
    });

    if (hdpeAtOd) warnings.push(`${hdpeAtOd} HDPE pipe(s) have an outside size (such as 110 mm) as their diameter. EPANET treats it as the inside diameter, so it was used as written; the real bore is smaller (110 mm PN6 = 99.4 mm) and real pressures would be lower.`);

    rawPumps.forEach((pmp) => {
      const target = vfdOf(pmp), vfd = target ? { vfd: true, vfdTarget: target } : null;
      const n1 = nodeById.get(pmp.from);
      const n2 = nodeById.get(pmp.to);
      if (!n1 || !n2) {
        warnings.push(`Skipped pump ${pmp.id}: missing endpoint.`);
        return;
      }
      let spec;
      if (pmp.curveId && curves.has(pmp.curveId)) {
        spec = parsePumpCurve(curves.get(pmp.curveId), flowToLps, lenToM);
      } else if (pmp.power && pmp.power > 0) {
        const kw = isUS ? pmp.power * 0.7457 : pmp.power;
        const hd = 35;
        const qd = Math.max(5, +(kw * 0.75 * 1000 / (9.80665 * hd)).toFixed(1));
        spec = { designHead: hd, designFlow: qd, shutoffHead: +(hd * 1.33).toFixed(1) };
        warnings.push(`Pump ${pmp.id} is given by its power only (${kw} kW). A pump of ${hd} m head and ${qd} L/s was put in its place: enter its real duty point.`);
      } else {
        spec = { designHead: 35, designFlow: 40, shutoffHead: 47 };
        warnings.push(`Pump ${pmp.id} has no curve in the file. A pump of 35 m head and 40 L/s was put in its place: enter its real duty point.`);
      }
      // Another speed moves the curve: flow with the speed, head with its square
      const speed = settingMap.has(pmp.id) ? settingMap.get(pmp.id) : pmp.speed;
      if (speed > 0 && speed !== 1) {
        spec = { designFlow: +(spec.designFlow * speed).toFixed(3), designHead: +(spec.designHead * speed * speed).toFixed(3), shutoffHead: +(spec.shutoffHead * speed * speed).toFixed(3) };
      }
      links.push({
        id: pmp.id,
        type: 'pump',
        label: pmp.id,
        from: n1.id,
        to: n2.id,
        designHead: spec.designHead,
        designFlow: spec.designFlow,
        shutoffHead: spec.shutoffHead,
        efficiency: 0.75,
        ...vfd,
        status: statusMap.has(pmp.id) ? statusMap.get(pmp.id) : speed > 0 ? 'open' : 'closed'
      });
    });

    rawValves.forEach((v) => {
      const n1 = nodeById.get(v.from);
      const n2 = nodeById.get(v.to);
      if (!n1 || !n2) {
        warnings.push(`Skipped valve ${v.id}: missing endpoint.`);
        return;
      }
      const diaMm = +(v.diameter * diaToMm).toFixed(1);
      if (v.valveType === 'PRV' || v.valveType === 'FCV') {
        const given = settingMap.has(v.id) ? settingMap.get(v.id) : v.setting;
        const setting = v.valveType === 'PRV'
          ? +(given * pressToM).toFixed(2)
          : +(given * flowToLps).toFixed(2);
        links.push({
          id: v.id,
          type: 'valve',
          label: v.id,
          from: n1.id,
          to: n2.id,
          valveType: v.valveType,
          setting: Math.max(0.5, setting),
          diameter: diaMm,
          status: statusMap.has(v.id) ? statusMap.get(v.id) : 'open'
        });
      } else {
        warnings.push(`Valve ${v.id} (${v.valveType}) imported as an open short pipe (WaterLite natively models PRV & FCV).`);
        links.push({
          id: v.id,
          type: 'pipe',
          label: v.id,
          from: n1.id,
          to: n2.id,
          length: 5,
          diameter: diaMm,
          material: 'DI',
          roughness: 130,
          roughnessDW: 0.1,
          status: statusMap.has(v.id) ? statusMap.get(v.id) : 'open'
        });
      }
    });

    // Choose default 24-hour pattern if present
    // WaterLite has one pattern for all demands: the one that most of the demand follows
    const defaultPattern = options.pattern && patterns.has(options.pattern) ? options.pattern : (patterns.has('1') ? '1' : '');
    const demandBy = new Map(), nodesBy = new Map();
    rawJunctions.forEach((j) => {
      const base = Math.abs(demandsMap.has(j.id) ? demandsMap.get(j.id) : j.demand);
      const own = demandPattern.get(j.id) || j.pattern, id = patterns.has(own) ? own : defaultPattern;
      if (!(base > 0) || !id) return;
      demandBy.set(id, (demandBy.get(id) || 0) + base);
      nodesBy.set(id, (nodesBy.get(id) || 0) + 1);
    });
    const patternId = Array.from(demandBy.keys()).sort((a, b) => demandBy.get(b) - demandBy.get(a))[0]
      || defaultPattern || Array.from(patterns.keys()).find((id) => !otherUse.has(id));
    const times = { step: options.patternStepMin, start: options.patternStartMin, clock: options.clockMin % 1440 }, ofDemand = multipliers(patternId && patterns.get(patternId));
    const oneDay = (id) => `Pattern ${id} is not the same every day. WaterLite has one day, so the first day of it was taken.`;
    if (daysDiffer(ofDemand, times.step)) warnings.push(oneDay(patternId));
    const chosenPattern = ofDemand.length ? hourlyOf(firstDayOf(ofDemand, times)) : null;
    const elsewhere = Array.from(nodesBy.entries()).reduce((s, [id, n]) => s + (id === patternId ? 0 : n), 0);
    if (elsewhere) warnings.push(`${elsewhere} junction(s) follow another demand pattern than "${patternId}". WaterLite has one pattern for the whole network, so "${patternId}" is used for them too.`);

    const baseName = titleLines[0]
      || (fileName ? fileName.replace(/\.inp$/i, '') : '')
      || 'EPANET Imported Network';

    const gridMeters = hasCoords ? Math.max(1, +(GRID_PX / scale).toFixed(2)) : 50;

    const network = {
      name: baseName.slice(0, 80),
      settings: {
        formula: isDW ? 'DW' : 'HW',
        gridMeters,
        minPressure: 15,
        maxVelocity: 2.5,
        pattern: chosenPattern || [
          0.55, 0.45, 0.40, 0.42, 0.55, 0.85,
          1.25, 1.45, 1.35, 1.15, 1.00, 0.95,
          1.00, 0.95, 0.90, 0.95, 1.10, 1.30,
          1.40, 1.35, 1.15, 0.95, 0.75, 0.62
        ]
      },
      nodes,
      links
    };
    if (minorLossPct > 0) network.settings.minorLossPct = minorLossPct;
    // Extra demand and fire water of a simulation. The app has the one all day and the other in one hour: a file changed elsewhere can say something else
    const clock = (h) => `${String(h).padStart(2, '0')}:00`, told = new Set(), tell = (text) => { if (!told.has(text)) { told.add(text); warnings.push(text); } };
    const chosen = /^[ \t]*;\s*WaterLite fire hour:\s*chosen\b/mi.test(inpText); // written by exportToEPANET: the peak was not left to the app
    let inFile = 0, tested = 0, fireAt = null; // fire water, m3
    loadLines.forEach(({ nid, load, flow, pattern }) => {
      const raw = multipliers(patterns.get(pattern) || [1]), slots = raw.length ? firstDayOf(raw, times) : [], top = Math.max(0, ...slots.map((x) => x.v)), hours = hourlyOf(slots), on = hours.map((v, h) => (v > 0 ? h : -1)).filter((h) => h >= 0);
      const lps = +(flow * top * options.demandMult * flowToLps).toFixed(6);
      if (flow && !(top > 0)) tell(raw.some((v) => v > 0) ? `Pattern ${pattern} has its water only after the first day. WaterLite takes the first day of a file, so this water was left out.` : `Pattern ${pattern} is 0 all day, so its water was left out.`);
      if (!flow || !(top > 0)) return;
      if (daysDiffer(raw, times.step)) tell(oneDay(pattern));
      loads[load].push({ nodeId: nid, label: nid, lps });
      if (load === 'extraLoads') { if (slots.some((x) => Math.abs(x.v - top) > 1e-6)) tell(`Pattern ${pattern} changes through the day. WaterLite takes extra demand all day at the same rate: the highest of the pattern was taken.`); return; }
      const day = network.settings.pattern, most = Math.max(...day), peak = day.indexOf(most);
      // The hour of the file is kept; null stands for the peak, which moves with the demand pattern
      const at = on.reduce((b, h) => (hours[h] > hours[b] ? h : b), on[0]);
      loads.fireHour = at === peak && !chosen ? null : at;
      inFile += lps / top * hours.reduce((s, v) => s + v, 0) * 3.6; tested += lps * 3.6;
      fireAt = fireAt || { pattern, at, spells: spellsOf(slots), whole: on.length === 1 && hours[at] > top * 0.999 };
    });
    // The app tests the highest rate for one whole hour: it gives the right pressure, but another amount of water where the file has a shorter or longer fire
    if (fireAt && !fireAt.whole) {
      const time = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.round(min % 60)).padStart(2, '0')}`, s = fireAt.spells, kl = (v) => `${+v.toFixed(1)} m3`;
      warnings.push(`The file has the fire water (pattern ${fireAt.pattern}) at ${s.slice(0, 6).map(([a, b]) => `${time(a)}-${time(b)}`).join(', ')}${s.length > 6 ? ' ...' : ''}, ${kl(inFile)} in a day. WaterLite tests it for one whole hour, ${time(fireAt.at * 60)}-${time(fireAt.at * 60 + 60)}, at the highest rate of the file: ${kl(tested)}. Check the water in the tanks with the amount you need.`);
    }

    // Attach automatic georeferencing if UTM or Lat/Lng coordinates were detected
    if (hasCoords && (isUtmLike || isLatLng)) {
      network.geo = {
        enabled: true,
        mode: 'utm',
        zone: utmZone,
        hemi: utmHemi,
        canvasOriginX: padX,
        canvasOriginY: padY,
        worldOriginX: wMinX,
        worldOriginY: wMaxY,
        metersPerCanvasPx: 1 / scale,
        shiftEasting: 0,
        shiftNorthing: 0,
        rotationDeg: 0,
        locked: true // surveyed: drawings and maps are written at these coordinates
      };
      network.georef = network.geo;
      if (isUtmLike && !zoneMark) warnings.push(`The file has UTM coordinates but does not say in which zone. Zone ${utmZone}${utmHemi} was taken; if the network lies elsewhere on the map, change the zone under Georeferencing.`);
    }

    return {
      ok: true,
      network,
      warnings,
      pattern: chosenPattern, // null when the file has none
      loads,
      stats: {
        junctions: rawJunctions.length,
        reservoirs: rawReservoirs.length,
        tanks: rawTanks.length,
        pipes: links.filter((l) => l.type === 'pipe').length,
        pumps: links.filter((l) => l.type === 'pump').length,
        valves: links.filter((l) => l.type === 'valve').length,
        units: options.units,
        formula: network.settings.formula,
        georeferenced: Boolean(network.geo && network.geo.enabled)
      }
    };
  }

  /** Where a point of the network lies in a file: in UTM metres when its place on earth is known, else as on the canvas. */
  function placer(network) {
    const nodes = (network && network.nodes) || [], geo = Geo && network ? Geo.geoOf(network) : null;
    const first = nodes.length && geo && Geo.placeKnown(geo) ? Geo.canvasToGeo(nodes[0].x, nodes[0].y, geo) : null;
    const zone = first ? Number(geo.zone) || Math.floor((first.lng + 180) / 6) + 1 : 0;
    return Object.assign((p) => {
      const at = first ? Geo.canvasToGeo(p.x, p.y, geo) : null, u = at ? Geo.latLngToUtm(at.lat, at.lng, zone) : null;
      return u ? { x: u.easting, y: u.northing } : { x: Number(p.x) || 0, y: -(Number(p.y) || 0) };
    }, { first, zone });
  }

  /**
   * How the tanks are filled in the file. The rising mains of the tube wells are not part of the network, and without them the
   * tanks of an EPANET run only empty. So each such tank gets a source beside it with a flow control valve that brings, in the
   * filling hours, what the tank gives in a day: [{ tank, lps, r, a, b, p, v, q }] (names of nodes and links); valve: is it
   * open at midnight; changes: [[hour, open]]. extraLoads: demands that flow all day. step: minutes in which no level of joined
   * tanks, which answer to each other, moves by more than 0.2 m; 60 where each tank stands alone.
   */
  function fillings(network, pattern, fillHours, extraLoads) {
    if (!(network.nodes || []).some((n) => n.type === 'tank')) return { list: [], changes: [], step: 60 };
    const hours = getZoning().parseFillingWindows(fillHours || '5-12, 13-22'), count = hours.filter(Boolean).length;
    const loaded = JSON.parse(JSON.stringify(network)); getSim().applyExtraAndFire(loaded, 1, extraLoads, []);
    const avg = getSolver().solveNetwork(loaded), days = getSim().tankFilling(network, pattern, 1, avg.ok ? avg : null, extraLoads);
    const rate = (n) => days.get(n.id).dailyOutM3 / count / 3.6;
    const list = network.nodes.filter((n) => n.type === 'tank' && days.get(n.id).own && rate(n) >= 1e-6)
      .map((tank, i) => Object.assign({ tank, lps: rate(tank) }, ...['R', 'A', 'B', 'P', 'V', 'Q'].map((k) => ({ [k.toLowerCase()]: `WLFILL_${i + 1}${k}` }))));
    const demand = new Map(loaded.nodes.map((n) => [n.id, n.type === 'junction' ? Number(n.demand) || 0 : 0])), most = Math.max(1, ...pattern.map((v) => Number(v) || 0));
    const rises = getSim().joinedParts(network).filter((p) => p.tanks.length && p.tanks.length + p.reservoirs.length > 1).flatMap((p) => {
      const drawn = p.junctions.reduce((q, n) => q + demand.get(n.id), 0) * most; // L/s
      return p.tanks.map((t) => (Math.max(drawn, avg.ok ? Math.abs(avg.nodeResults[t.id].demand) : 0) * 0.06) / (Math.PI / 4 * (Number(t.diameter) || 12) ** 2)); // m in a minute
    });
    const step = rises.length ? [5, 2].find((m) => m * Math.max(...rises) <= 0.2) || 1 : 60;
    return { list, step, open: hours[0], changes: hours.map((on, h) => [h, on]).filter(([h, on]) => h > 0 && on !== hours[h - 1]) };
  }

  /**
   * loads: of the simulation: { extraLoads, fireNodes: [{ nodeId, label, lps }], fireHour, scale }. The file has them as the app does: extra
   * demand all day, fire water in the hour given, or in that of the peak. scale: the share of the demand the simulation is set to (another year);
   * the file keeps the demand of the junctions and says so.
   */
  function exportToEPANET(network, pattern24, fillHours, loads) {
    const nodes = (network && network.nodes) || [];
    const links = (network && network.links) || [];
    const isDW = Boolean(network && (((network.settings && network.settings.formula) || network.formula) === 'DW'));
    const fmt = (v, d = 2) => Number(v || 0).toFixed(d);
    // At least two decimals and as many as the value needs, up to six: a small flow is not written as 0.00
    const fine = (v) => Number(v || 0).toFixed(6).replace(/0{1,4}$/, '');
    const san = (s, fb) => String(s || fb).replace(/\s+/g, '_').replace(/[;"\[\]]/g, '').slice(0, 24) || fb;
    const uniqueId = (used, base) => {
      let id = base;
      for (let k = 2; used.has(id.toUpperCase()); k++) id = `${base}_${k}`;
      used.add(id.toUpperCase());
      return id;
    };
    // Pipe comment: material and nominal size (the diameter column is the inside diameter)
    const pipeNote = (l) => `${String(l.material || (getSolver().isHdpePipe(l) ? 'HDPE' : '')).replace(/[;\r\n]/g, ' ').slice(0, 24)} ${getSolver().isHdpePipe(l) ? 'OD' : 'DN'} ${l.diameter ?? 110}`.trim();
    const nodeId = new Map();
    const used = new Set();
    nodes.forEach((n, i) => {
      nodeId.set(n.id, uniqueId(used, san(n.label, n.id || `N${i + 1}`)));
    });
    // EPANET needs link IDs to be unique across pipes, pumps and valves together
    const usedLinks = new Set();
    const linkIds = new Map();
    links.forEach((l, i) => {
      if (nodeId.has(l.from) && nodeId.has(l.to)) linkIds.set(l, uniqueId(usedLinks, san(l.label, `L${i + 1}`)));
    });
    // EPANET has no "+10 % for bends and valves": the same losses come from a lower C (CPHEEO 2024 Sec. 6.6, p. 292), with
    // Darcy-Weisbach from longer pipes. The note lets parseEPANET give the real C and lengths back.
    const lossF = getSolver().pipeLossFactor(network);
    const cFactor = isDW ? 1 : Math.pow(lossF, -1 / 1.852), lenFactor = isDW ? lossF : 1;
    const lossNote = lossF > 1 ? [`;WaterLite minor losses +${Number(((lossF - 1) * 100).toFixed(3))} % of the pipe friction, given here by ${isDW ? 'longer pipes' : 'a lower C'}`] : [];
    const pat = Array.isArray(pattern24) && pattern24.length === 24 ? pattern24 : Array(24).fill(1);
    const junctions = new Map(nodes.filter((n) => n.type === 'junction').map((n) => [n.id, n])), added = [], lost = [];
    [['extraLoads', 'WLEXTRA', 'extra demand'], ['fireNodes', 'WLFIRE', 'fire water']].forEach(([key, pattern, what]) => ((loads && loads[key]) || []).forEach((x) => {
      if (Number(x.lps) > 0) (junctions.has(x.nodeId) ? added : lost).push({ nodeId: x.nodeId, label: String(x.label || x.nodeId).replace(/[\r\n;]+/g, ' '), lps: Number(x.lps), pattern, what });
    }));
    const fill = fillings(network || {}, pat, fillHours, added.filter((x) => x.pattern === 'WLEXTRA')), windows = String(fillHours || '5-12, 13-22').replace(/[^\d,\- ]/g, '');
    const out = ['[TITLE]', String((network && network.name) || 'WaterLite Network').replace(/[\r\n\[\]]+/g, ' '), `Exported from WaterLite ${getVersion()}`.trim(), fill.list.length ? `Tanks are filled in the hours ${windows} through the valves WLFILL_1V, WLFILL_2V ... beside them` : '', ''];
    if (loads && Math.abs(Number(loads.scale || 1) - 1) > 1e-3) out.push(`;The simulation in the app is set to another year: x${Number(loads.scale).toFixed(3)} of these demands`);
    out.push('[JUNCTIONS]', ';ID              Elev        Demand      Pattern');
    nodes.filter((n) => n.type === 'junction').forEach((n) => {
      out.push(`${nodeId.get(n.id).padEnd(16)} ${fine(n.elevation).padEnd(11)} ${fine(n.demand).padEnd(11)} PAT1 ;`);
    });
    fill.list.forEach((f) => [f.a, f.b].forEach((id) => out.push(`${id.padEnd(16)} ${fine(f.tank.elevation).padEnd(11)} 0 ;filling of ${nodeId.get(f.tank.id)}`)));
    out.push('', '[RESERVOIRS]', ';ID              Head        Pattern');
    nodes.filter((n) => n.type === 'reservoir').forEach((n) => {
      out.push(`${nodeId.get(n.id).padEnd(16)} ${fine(n.head ?? n.elevation ?? 100).padEnd(11)} ;`);
    });
    fill.list.forEach((f) => out.push(`${f.r.padEnd(16)} ${fine(Number(f.tank.elevation || 0) + getSolver().tankDepths(f.tank).full + 30).padEnd(11)} ;filling of ${nodeId.get(f.tank.id)}: the tube wells`));
    out.push('', '[TANKS]', ';ID              Elevation   InitLevel   MinLevel    MaxLevel    Diameter    MinVol');
    nodes.filter((n) => n.type === 'tank').forEach((n) => {
      const d = getSolver().tankDepths(n);
      out.push(`${nodeId.get(n.id).padEnd(16)} ${fine(n.elevation).padEnd(11)} ${fine(d.first).padEnd(11)} ${fine(d.least).padEnd(11)} ${fine(d.full).padEnd(11)} ${fine(n.diameter ?? 12).padEnd(11)} 0 ;`);
    });
    out.push('', '[PIPES]', ...lossNote, ';ID              Node1            Node2            Length      Diameter    Roughness   MinorLoss   Status');
    links.filter((l) => l.type === 'pipe').forEach((l) => {
      const n1 = nodeId.get(l.from), n2 = nodeId.get(l.to);
      if (!n1 || !n2) return;
      out.push(`${linkIds.get(l).padEnd(16)} ${n1.padEnd(16)} ${n2.padEnd(16)} ${fmt((l.length ?? 100) * lenFactor, 2).padEnd(11)} ${fmt(getSolver().effectivePipeInnerDiaMm(l), 1).padEnd(11)} ${fmt(isDW ? (l.roughnessDW ?? 0.1) : (l.roughness ?? 140) * cFactor, 3).padEnd(11)} ${String(Number(l.minorLoss) > 0 ? Number(l.minorLoss) : 0).padEnd(11)} ${l.status === 'closed' ? 'Closed' : l.checkValve ? 'CV' : 'Open'} ;${pipeNote(l)}`);
    });
    fill.list.forEach((f) => [[f.p, f.r, f.a], [f.q, f.b, nodeId.get(f.tank.id)]].forEach(([id, n1, n2]) => {
      out.push(`${id.padEnd(16)} ${n1.padEnd(16)} ${n2.padEnd(16)} ${fmt(1, 2).padEnd(11)} ${fmt(600, 1).padEnd(11)} ${fmt(isDW ? 0.1 : 140, 3).padEnd(11)} ${'0'.padEnd(11)} Open ;filling of ${nodeId.get(f.tank.id)}`);
    }));
    const pumps = links.filter((l) => l.type === 'pump');
    // EPANET has no pump that holds a pressure: the speeds of the day stand in a pattern for each
    const speeds = new Map(), day = Object.assign({ pattern: pat, fillHours }, loads && { extraLoads: loads.extraLoads, fireNodes: loads.fireNodes, fireStartHour: loads.fireHour });
    if (pumps.some((l) => l.vfd === true)) [...getSim().vfdSpeeds(network, day)].forEach(([id, list], i) => speeds.set(id, { name: `WLVFD_${i + 1}`, list }));
    out.push('', '[PUMPS]', ';ID              Node1            Node2            Parameters');
    pumps.forEach((l, i) => {
      const n1 = nodeId.get(l.from), n2 = nodeId.get(l.to);
      if (n1 && n2) out.push(`${linkIds.get(l).padEnd(16)} ${n1.padEnd(16)} ${n2.padEnd(16)} HEAD PC_${i + 1}${speeds.has(l.id) ? ` PATTERN ${speeds.get(l.id).name}` : ''} ;${l.vfd === true ? `WaterLite VFD: holds ${getSolver().vfdTarget(l)} m` : ''}`);
    });
    out.push('', '[VALVES]', ';ID              Node1            Node2            Diameter    Type        Setting     MinorLoss');
    links.filter((l) => l.type === 'valve').forEach((l) => {
      const n1 = nodeId.get(l.from), n2 = nodeId.get(l.to);
      if (n1 && n2) out.push(`${linkIds.get(l).padEnd(16)} ${n1.padEnd(16)} ${n2.padEnd(16)} ${fmt(l.diameter ?? 150, 1).padEnd(11)} ${(l.valveType || 'PRV').padEnd(11)} ${fine(l.setting ?? 25).padEnd(11)} 0 ;`);
    });
    fill.list.forEach((f) => out.push(`${f.v.padEnd(16)} ${f.a.padEnd(16)} ${f.b.padEnd(16)} ${fmt(600, 1).padEnd(11)} ${'FCV'.padEnd(11)} ${fine(f.lps).padEnd(11)} 0 ;filling of ${nodeId.get(f.tank.id)}: L/s in the filling hours`));
    const shut = links.filter((l) => (l.type === 'pump' || l.type === 'valve') && l.status === 'closed' && linkIds.has(l)).map((l) => linkIds.get(l))
      .concat(fill.open ? [] : fill.list.map((f) => f.v));
    if (shut.length) {
      out.push('', '[STATUS]', ';ID              Status/Setting');
      shut.forEach((id) => out.push(`${id.padEnd(16)} Closed`));
    }
    if (fill.list.length && fill.changes.length) {
      out.push('', '[CONTROLS]');
      fill.changes.forEach(([h, on]) => fill.list.forEach((f) => out.push(`LINK ${f.v} ${on ? fine(f.lps) : 'CLOSED'} AT CLOCKTIME ${h}:00`)));
    }
    if (added.length || lost.length) {
      // EPANET takes the lines of this section in place of the demand under [JUNCTIONS], so that one stands here too
      out.push('', '[DEMANDS]', ';Added by the simulation: extra demand all day, fire water in one hour', ...lost.map((x) => `;NOT in this file, as there is no junction there: ${x.what} of ${fine(x.lps)} L/s (${x.label})`), ';Junction        Demand      Pattern');
      [...new Set(added.map((x) => x.nodeId))].forEach((id) => {
        out.push(`${nodeId.get(id).padEnd(16)} ${fine(junctions.get(id).demand).padEnd(11)} PAT1`);
        added.filter((x) => x.nodeId === id).forEach((x) => out.push(`${nodeId.get(id).padEnd(16)} ${fine(x.lps).padEnd(11)} ${x.pattern} ;${x.what}`));
      });
    }
    out.push('', '[CURVES]', ';ID              X-Value     Y-Value');
    pumps.forEach((l, i) => {
      // Same curve as the WaterLite solver: H = H0 - (H0 - Hd)(Q / Qd)^2
      const hd = Math.max(Number(l.designHead) || 20, 0.1), qd = Math.max(Number(l.designFlow) || 20, 0.01);
      const h0 = Number(l.shutoffHead) > hd ? Number(l.shutoffHead) : hd * 4 / 3;
      out.push(`PC_${i + 1}             0           ${fine(h0)}`);
      out.push(`PC_${i + 1}             ${fine(qd).padEnd(11)} ${fine(hd)}`);
      out.push(`PC_${i + 1}             ${fine(qd * Math.sqrt(h0 / (h0 - hd))).padEnd(11)} 0`);
    });
    out.push('', '[PATTERNS]', ';ID              Multipliers');
    for (let i = 0; i < 24; i += 6) out.push(`PAT1             ${pat.slice(i, i + 6).map((v) => fine(v)).join('  ')}`);
    if (added.some((x) => x.pattern === 'WLEXTRA')) out.push('WLEXTRA          1.00');
    if (added.some((x) => x.pattern === 'WLFIRE')) { const at = getSim().fireHourOf(pat, loads.fireHour); out.push(`;WaterLite fire hour: ${loads.fireHour === at ? 'chosen' : 'when most water is drawn'}`, ';The app has this fire on the first day only; EPANET repeats it on every day of a longer run'); for (let i = 0; i < 24; i += 6) out.push(`WLFIRE           ${pat.slice(i, i + 6).map((_, k) => fine(i + k === at ? 1 : 0)).join('  ')}`); }
    speeds.forEach(({ name, list }) => { out.push(`;${name}: speed of a VFD pump in each hour, worked out by WaterLite for the demands in this file`); for (let i = 0; i < 24; i += 6) out.push(`${name.padEnd(16)} ${list.slice(i, i + 6).map((v) => v.toFixed(6)).join('  ')}`); });
    out.push('', '[TIMES]', 'Duration           24:00', `Hydraulic Timestep ${fill.step === 60 ? '1:00' : `0:0${fill.step}`}`, 'Pattern Timestep   1:00');
    out.push('', '[OPTIONS]', 'Units              LPS', `Headloss           ${isDW ? 'D-W' : 'H-W'}`, 'Specific Gravity   1.0', 'Trials             40', 'Accuracy           0.001', 'Pattern            PAT1');
    // A network whose place on earth is known goes out in UTM metres, any other as it lies on the canvas
    const place = placer(network), first = place.first, zone = place.zone;
    const spot = (id, q) => out.push(`${id.padEnd(16)} ${fmt(q.x, 3).padEnd(16)} ${fmt(q.y, 3)}`);
    out.push('', '[COORDINATES]', ...(first ? [`;WaterLite UTM zone ${zone}${first.lat < 0 ? 'S' : 'N'}`] : []), ';Node            X-Coord          Y-Coord');
    nodes.forEach((n) => spot(nodeId.get(n.id), place(n)));
    fill.list.forEach((f) => { const t = place(f.tank); [[f.r, 30], [f.a, 20], [f.b, 10]].forEach(([id, d]) => spot(id, { x: t.x + d, y: t.y + d })); });
    const byId = new Map(nodes.map((n) => [n.id, n]));
    out.push('', '[VERTICES]', ';Link            X-Coord          Y-Coord');
    links.forEach((l) => {
      if (!linkIds.has(l) || !Array.isArray(l.vertices) || l.vertices.length < 3) return;
      const a = byId.get(l.from), far = (p) => Math.hypot(p.x - a.x, p.y - a.y), bends = l.vertices.slice(1, -1); // its ends are the nodes
      if (far(l.vertices[0]) > far(l.vertices[l.vertices.length - 1])) bends.reverse(); // drawn from the other end
      bends.forEach((p) => spot(linkIds.get(l), place(p)));
    });
    out.push('', '[END]');
    return out.join('\n');
  }

  return {
    parseEPANET,
    exportToEPANET,
    placer,
    fillings,
    FLOW_TO_LPS
  };
});
