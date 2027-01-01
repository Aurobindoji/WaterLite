// Every JS suite for both copies of the code, side by side. One that fails is printed in full.
const { spawn } = require('child_process'), path = require('path');
const jobs = [['split.test.js', ''], ['watergems.test.js', 'water'], ['booster.test.js', 'water'], ['old_network.test.js', 'water'], ['import_check.test.js', 'water'], ['import_check_sewer.test.js', 'sewer']].concat(['water', 'sewer'].flatMap((app) => ['v3_suite.test.js', 'silent_results.test.js', 'limits_and_outputs.test.js'].map((t) => [t, app])))
  .concat([0, 1, 2, 3].map((i) => ['water_release.test.js', 'water', `${i}/4`]), [['water_release.test.js', 'sewer']])
  .concat([0, 1, 2, 3].map((i) => ['whole_town.test.js', 'water', `${i}/4`]), [['whole_town.test.js', 'sewer']]); // the DPR tests start Python often: in four parts
Promise.all(jobs.map(([file, app, part]) => new Promise((done) => {
  const p = spawn(process.execPath, [path.join(__dirname, file)], { env: Object.assign({}, process.env, app ? { WL_APP: app } : {}, part ? { WL_PART: part } : {}) });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => {
    console.log(`${code ? 'FAIL' : 'ok  '} ${app.padEnd(5)} ${file}${part ? ` ${part}` : ''} (${(out.match(/\[PASS\]|^PASS/gm) || []).length} passed)`);
    if (code) console.log(out);
    done(code);
  });
}))).then((codes) => process.exit(codes.some(Boolean) ? 1 : 0));
