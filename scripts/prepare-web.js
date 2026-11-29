/**
 * Stages clean frontend assets into web-dist/ for Tauri v2 bundling
 * without disturbing Electron packaging or direct offline index.html usage.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'web-dist');

const filesToCopy = [
  'index.html',
  'styles.css',
  'i18n.js',
  'geo.js',
  'offline_map.js',
  'solver.js',
  'sewer_solver.js',
  'sizing.js',
  'cpheeo_tools.js',
  'dpr_suite.js',
  'intze_design.js',
  'export_gis.js',
  'epanet_importer.js',
  'dxf_importer.js',
  'dxf_ui.js',
  'samples.js',
  'app.js'
];

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

for (const f of filesToCopy) {
  const src = path.join(root, f);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(outDir, f));
  }
}
copyRecursive(path.join(root, 'src'), path.join(outDir, 'src'));

console.log(`Staged ${filesToCopy.length} root files + src/ into web-dist/`);
