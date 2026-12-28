// Every JS suite for both copies of the code, side by side. One that fails is printed in full.
const { spawn } = require('child_process'), path = require('path');
const jobs = [['split.test.js', '']].concat(['water', 'sewer'].flatMap((app) => ['v3_suite.test.js', 'silent_results.test.js', 'water_release.test.js'].map((t) => [t, app])));
Promise.all(jobs.map(([file, app]) => new Promise((done) => {
  const p = spawn(process.execPath, [path.join(__dirname, file)], { env: Object.assign({}, process.env, app ? { WL_APP: app } : {}) });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => {
    console.log(`${code ? 'FAIL' : 'ok  '} ${app.padEnd(5)} ${file} (${(out.match(/\[PASS\]|^PASS/gm) || []).length} passed)`);
    if (code) console.log(out);
    done(code);
  });
}))).then((codes) => process.exit(codes.some(Boolean) ? 1 : 0));
