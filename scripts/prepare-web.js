/**
 * WaterLite v3.0 — Stages clean modular frontend assets (index.html, styles/, src/) into web-dist/ for Tauri v2.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'web-dist');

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

fs.copyFileSync(path.join(root, 'index.html'), path.join(outDir, 'index.html'));
copyRecursive(path.join(root, 'styles'), path.join(outDir, 'styles'));
copyRecursive(path.join(root, 'src'), path.join(outDir, 'src'));

console.log('Staged WaterLite v3.2.2 (index.html + styles/ + src/) into web-dist/');
