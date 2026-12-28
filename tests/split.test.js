// Water and sewer each have a full copy of the code of their own; only the screens (src/ui) are shared.
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..'), read = (f) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
const files = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`) : [`${d}/${e.name}`]));
const PAGES = { water: 'index.html', sewer: 'sewer.html' };

assert.deepStrictEqual(fs.readdirSync(path.join(root, 'src')).sort(), ['sewer', 'ui', 'water'], 'nothing else is shared');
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
  assert(scripts.length > 40 && scripts.every((s) => s.startsWith(`src/${app}/`) || s.startsWith('src/ui/')), `${page} loads only its own copy and the screens`);
  assert(html.includes(`data-app="${app}"`), `${page} tells the screens whose worker to start`);
});
files('src/ui').forEach((f) => assert(!/src\/(water|sewer)\/|\.\.\/(core|engine|io|workers)\//.test(read(f)), `${f} is shared and may not name a copy`));
// The page itself is part of the shared screens
const same = (page) => read(page).replace(/^.*<script src="src\/(water|sewer)\/.*\n/gm, '').replace(/data-app="(water|sewer)"/, '');
assert.strictEqual(same('sewer.html'), same('index.html'), 'the two pages differ only in the code they load');
// Neither copy holds the work of the other app
const gone = { water: [/^engine\/sewer\//], sewer: [/^engine\/(water|intze)\//, /^io\/epanet_io/] };
const alien = { water: /Sewer(Zoning|Design|Dpr|Solver)|sewerCriteria|isSewer/, sewer: /Water(Zoning|Design|Sim|Dpr|Solver)|Intze|waterCriteria|isSewer/ };
Object.keys(PAGES).forEach((app) => files(`src/${app}`).forEach((f) => {
  assert(!gone[app].some((re) => re.test(f.slice(`src/${app}/`.length))), `${f} belongs to the other app`);
  const m = !f.endsWith('i18n.js') && read(f).match(alien[app]); // the words of the shared screens stay whole
  assert(!m, `${f} still holds ${m && m[0]} of the other app`);
}));
assert(/'index\.html', 'sewer\.html'/.test(read('scripts/prepare-web.js')), 'both pages go into the app');
console.log('  [PASS] Water and sewer code are separate copies, the screens are shared');

// On the desktop they are two programs in one installer
const cargo = read('src-tauri/Cargo.toml'), apps = read('src-tauri/src/apps.rs'), hooks = read('src-tauri/installer-hooks.nsh'), conf = JSON.parse(read('src-tauri/tauri.conf.json'));
['waterlite', 'waterlite-sewer'].forEach((bin) => assert(cargo.includes(`name = "${bin}"\npath`) && apps.includes(`"${bin}.exe"`), `${bin} is a program of its own`));
assert(conf.mainBinaryName === 'waterlite' && conf.bundle.windows.nsis.installerHooks === 'installer-hooks.nsh' && hooks.includes('SEWER_EXE "waterlite-sewer.exe"') && conf.bundle.resources['icons/sewer.ico'] === 'sewer.ico');
assert(/waterlite-sewer\.exe" "\$portRoot\/WaterLite-Sewer\.exe"/.test(read('.github/workflows/build-release.yml')), 'the portable ZIP holds both');

// Changing the app: the other program is up first, then this one gives up its copy and closes; if it fails, this one stays
(async () => {
  const main = read('src/ui/main.js'), code = main.slice(main.indexOf('  const PAGES = '), main.indexOf('  const isOtherKind'));
  const change = async (reply) => {
    const did = [], toasts = [];
    const invoke = async (cmd, args) => { did.push(cmd); if (cmd === 'open_other_app') { did.push(JSON.parse(args.note)); if (reply instanceof Error) throw reply; return reply; } };
    const WL = { State: { APP: 'water', savePrefs: () => did.push('prefs') }, Projects: { keep: async (c) => did.push(`keep ${c}`) },
      UI: { getTauriInvoke: () => invoke, openModal: () => {}, closeModal: () => did.push('modal closed'), toast: (t) => toasts.push(t) } };
    const api = new Function('root', 'S', `${code}\nreturn { goToApp, left: () => leaving };`)({ WL }, () => ({ lang: 'en' }));
    await Promise.all([api.goToApp('sewer', { project: 'Town' }), api.goToApp('sewer', { project: 'Town' })]); // a double click starts it once
    return { did, toasts, left: api.left() };
  };
  const ok = await change({ ok: true });
  assert.deepStrictEqual(ok.did, ['prefs', 'open_other_app', { to: 'sewer', project: 'Town' }, 'keep null', 'force_close_app']);
  for (const reply of [{ ok: false, missing: true }, { ok: false, error: 'it does not answer' }, new Error('broken')]) {
    const r = await change(reply);
    assert(!r.did.includes('force_close_app') && !r.did.includes('keep null') && r.toasts.length === 1 && !r.left, 'this app stays, with its work');
  }
  console.log('  [PASS] Changing the app starts the other program first and closes this one after');
})().catch((e) => { console.error(e); process.exit(1); });
