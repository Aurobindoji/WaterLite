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
