// Water and sewer each have all the code of their own, the screens and styles too. Only the reading of drawings (universal_extractor) is shared.
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..'), read = (f) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
const files = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`) : [`${d}/${e.name}`]));
const PAGES = { water: 'index.html', sewer: 'sewer.html' };

assert.deepStrictEqual(fs.readdirSync(path.join(root, 'src')).sort(), ['sewer', 'water'], 'nothing is shared');
Object.entries(PAGES).forEach(([app, page]) => {
  const own = files(`src/${app}`), other = app === 'water' ? 'sewer' : 'water', html = read(page);
  // Whatever a file asks for by path lies in the same copy
  own.filter((f) => f.endsWith('.js')).forEach((f) => {
    const text = read(f);
    for (const m of text.matchAll(/(?:require\(|require\([^)]*\) : |lazy\('\w+', |importScripts\(|, )'(\.\.?\/[^']+\.js)'/g)) {
      const at = path.posix.join(path.posix.dirname(f), m[1]);
      assert(at.startsWith(`src/${app}/`) && fs.existsSync(path.join(root, at)), `${f} asks for ${m[1]}`);
    }
    assert(!text.includes(`src/${other}/`), `${f} names the other copy`);
  });
  const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  assert(scripts.length > 40 && scripts.every((s) => s.startsWith(`src/${app}/`)), `${page} loads only its own copy`);
  const styles = [...html.matchAll(/<link[^>]+href="([^"]+\.css)"/g)].map((m) => m[1]);
  assert(styles.length === 3 && styles.every((s) => s.startsWith(`src/${app}/styles/`)), `${page} has its own styles`);
  assert(html.includes(`data-app="${app}"`), `${page} tells the screens whose worker to start`);
});
// Neither copy holds the work of the other app
const gone = { water: [/^engine\/sewer\//], sewer: [/^engine\/(water|intze)\//, /^io\/epanet_io/] };
const alien = { water: /Sewer(Zoning|Design|Dpr|Solver)|sewerCriteria|isSewer|sewerCost|sewerSelectedOpt/, sewer: /Water(Zoning|Design|Sim|Dpr|Solver)|WL\.Intze|WL\.RateList|DprFull|WaterLiteEpanet|waterCriteria|isSewer/ };
Object.keys(PAGES).forEach((app) => files(`src/${app}`).forEach((f) => {
  assert(!gone[app].some((re) => re.test(f.slice(`src/${app}/`.length))), `${f} belongs to the other app`);
  const m = !/(i18n|tips|modals)\.js$/.test(f) && read(f).match(alien[app]); // the word lists and the guide to the rules stay whole
  assert(!m, `${f} still holds ${m && m[0]} of the other app`);
}));
assert(/'index\.html', 'sewer\.html'/.test(read('scripts/prepare-web.js')), 'both pages go into the app');
console.log('  [PASS] Water and sewer code are separate copies, the screens too');

// On the desktop they are two programs in one installer
const cargo = read('src-tauri/Cargo.toml'), apps = read('src-tauri/src/apps.rs'), hooks = read('src-tauri/installer-hooks.nsh'), conf = JSON.parse(read('src-tauri/tauri.conf.json'));
['waterlite', 'waterlite-sewer'].forEach((bin) => assert(cargo.includes(`name = "${bin}"\npath`) && apps.includes(`"${bin}.exe"`), `${bin} is a program of its own`));
assert(conf.mainBinaryName === 'waterlite' && conf.bundle.windows.nsis.installerHooks === 'installer-hooks.nsh' && hooks.includes('SEWER_EXE "waterlite-sewer.exe"') && conf.bundle.resources['icons/sewer.ico'] === 'sewer.ico');
assert(/waterlite-sewer\.exe" "\$portRoot\/WaterLite-Sewer\.exe"/.test(read('.github/workflows/build-release.yml')), 'the portable ZIP holds both');

// Every library that is shipped is named with its licence, and the list goes along with the program
const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, ''), listed = plain(read('THIRD_PARTY_LICENSES.md')), lock = read('universal_extractor/requirements-lock.txt');
const shipped = [...lock.matchAll(/^([\w.-]+)==/gm)].map((m) => plain(m[1].replace(/-python(-headless)?$|-onnxruntime$/, '')));
assert(shipped.length > 10 && shipped.includes('pymupdf'));
assert.deepStrictEqual(shipped.filter((n) => !listed.includes(n)), [], 'a library without its licence');
assert(/AGPL/.test(read('README.md')) && conf.bundle.resources['../LICENSE'] && conf.bundle.resources['../THIRD_PARTY_LICENSES.md'] && read('.github/workflows/build-release.yml').includes('THIRD_PARTY_LICENSES.md'), 'installer and portable ZIP');
console.log('  [PASS] The licences of all libraries are told and shipped');

// Changing the app: the other program is up first, then this one gives up its copy and closes; if it fails, this one stays
['water', 'sewer'].forEach(async (app) => {
  const other = app === 'water' ? 'sewer' : 'water', main = read(`src/${app}/ui/main.js`), code = main.slice(main.indexOf('  const PAGES = '), main.indexOf('  const isOtherKind'));
  const change = async (reply) => {
    const did = [], toasts = [];
    const invoke = async (cmd, args) => { did.push(cmd); if (cmd === 'open_other_app') { did.push(JSON.parse(args.note)); if (reply instanceof Error) throw reply; return reply; } };
    const WL = { State: { APP: app, savePrefs: () => did.push('prefs') }, Projects: { keep: async (c) => did.push(`keep ${c}`) },
      UI: { getTauriInvoke: () => invoke, openModal: () => {}, closeModal: () => did.push('modal closed'), toast: (t) => toasts.push(t) } };
    const api = new Function('root', 'S', `${code}\nreturn { goToApp, left: () => leaving };`)({ WL }, () => ({ lang: 'en' }));
    await Promise.all([api.goToApp(other, { project: 'Town' }), api.goToApp(other, { project: 'Town' })]); // a double click starts it once
    return { did, toasts, left: api.left() };
  };
  const ok = await change({ ok: true });
  assert.deepStrictEqual(ok.did, ['prefs', 'open_other_app', { to: other, project: 'Town' }, 'keep null', 'force_close_app']);
  for (const reply of [{ ok: false, missing: true }, { ok: false, error: 'it does not answer' }, new Error('broken')]) {
    const r = await change(reply);
    assert(!r.did.includes('force_close_app') && !r.did.includes('keep null') && r.toasts.length === 1 && !r.left, 'this app stays, with its work');
  }
  console.log(`  [PASS] Changing the app (${app}) starts the other program first and closes this one after`);
});
process.on('unhandledRejection', (e) => { console.error(e); process.exit(1); });

// Both programs open at once, over one storage as version 3.9.23 left it
{
  const kept = new Map(), json = (k) => JSON.parse(kept.get(k));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) } });
  const PREFS = 'wl3_prefs_v1', RATES = 'wl3_custom_sor_v1', MAT = 'wl3_material_lib_v1', copy = (x) => JSON.parse(JSON.stringify(x));
  kept.set(PREFS, JSON.stringify({ module: 'sewer', uiMode: 'simple', theme: 'dark', lang: 'en', offlineOnly: true, autoUpdateCheck: false }));
  kept.set(RATES, JSON.stringify({ sewerRates: { 300: 3333 }, spsUnitRate: 5e6, ohtRatePerKl: 26000, hscUnitRate: 5100, pipeRates: { 110: 901 } }));
  const W = require('../src/water/core/state.js'), Sw = require('../src/sewer/core/state.js');
  for (const A of [W, Sw]) assert.deepStrictEqual([A.store.uiMode, A.store.theme, A.store.lang, A.store.display.offlineOnly, A.store.display.autoUpdateCheck], ['simple', 'dark', 'en', true, false]);
  // A setting changed in one app is not put back by the other, and going offline holds in both at once
  W.store.display.offlineOnly = false; W.savePrefs();
  Sw.store.theme = 'light'; Sw.savePrefs();
  assert.deepStrictEqual([json(PREFS).offlineOnly, json(PREFS).theme], [false, 'light']);
  Sw.takeShared(PREFS); assert(Sw.store.display.offlineOnly === false);
  Sw.store.display.offlineOnly = true; Sw.savePrefs(); W.takeShared(PREFS);
  assert(W.offlineReason() && json(PREFS).offlineOnly === true);
  // Materials and rates of either app reach the other or are left alone
  W.saveMaterialLibrary(W.store.materials.concat([{ id: 'MYPIPE', name: 'My Pipe', category: 'both', hazenC: 133 }])); Sw.takeShared(MAT);
  assert(Sw.store.materials.some((m) => m.id === 'MYPIPE'));
  W.saveCustomSor(Object.assign(copy(W.store.sor), { ohtRatePerKl: 27000 })); Sw.saveCustomSor(Object.assign(copy(Sw.store.sor), { spsUnitRate: 5.5e6 }));
  const r = json(RATES);
  assert.deepStrictEqual([r.ohtRatePerKl, r.spsUnitRate, r.sewerRates[300], r.pipeRates[110], r.hscUnitRate], [27000, 5.5e6, 3333, 901, 5100]);
  // A project of 3.9.14 and before has no rates: whichever app makes it a file, its own app opens it with the rates the user changed
  const net = (formula) => ({ name: 'n', formula, nodes: [{ id: 'A', type: 'junction', x: 0, y: 0, elevation: 100 }, { id: 'B', type: 'junction', x: 30, y: 0, elevation: 99 }], links: [{ id: 'L', from: 'A', to: 'B', length: 30, diameter: 200 }] });
  const old = { module: 'sewer', projectName: 'Old', network: net('MANNING') }, asFile = copy(W.recordFile(old));
  assert(asFile.waterliteModule === 'sewer' && !W.openProjectFile(asFile, 'Old') && Sw.openProjectFile(asFile, 'Old'));
  assert.deepStrictEqual([Sw.store.sor.sewerRates, Sw.store.sor.spsUnitRate, Sw.store.sor.swHsc], [{ 300: 3333 }, 5.5e6, 5100]);
  // The rates of the sewer app stay out of the water app
  Sw.saveCustomSor(Object.assign(copy(Sw.store.sor), { swTimber: 500 }));
  W.saveCustomSor(Object.assign(copy(W.store.sor), { ohtRatePerKl: 27500 }));
  assert(json(RATES).swTimber === 500 && !Object.keys(W.store.sor).some((k) => /^sw/.test(k)) && Sw.store.sor.excavRateM3 === undefined);
  W.saveCustomSor(Object.assign(copy(W.store.sor), { ohtRatePerKl: 27000 }));
  const oldWater = copy(Sw.recordFile({ module: 'water', projectName: 'Old', network: net('HW') }));
  assert(W.openProjectFile(oldWater, 'Old') && W.store.sor.ohtRatePerKl === 27000 && W.store.sor.pipeRates[110] === 901);
  // A network without a kind: Manning means sewers, anything else is told by nothing
  assert.deepStrictEqual([W.kindOf(net('MANNING')), W.kindOf(net('HW')), W.kindOf({}), W.kindOf(null) || ''], ['sewer', '', '', '']);
  console.log('  [PASS] Settings, materials, rates and old projects reach both programs');
}
