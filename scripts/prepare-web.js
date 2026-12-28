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

['index.html', 'sewer.html'].forEach((page) => fs.copyFileSync(path.join(root, page), path.join(outDir, page)));
copyRecursive(path.join(root, 'styles'), path.join(outDir, 'styles'));
copyRecursive(path.join(root, 'src'), path.join(outDir, 'src'));

// Ensure sidecar resource folder exists for local dev/cargo-check when PyInstaller hasn't built it yet
const sidecarDir = path.join(root, 'src-tauri', 'sidecar', 'universal_extractor');
if (!fs.existsSync(sidecarDir)) {
  fs.mkdirSync(sidecarDir, { recursive: true });
  fs.writeFileSync(path.join(sidecarDir, '.placeholder'), 'Run scripts/build-sidecar.ps1 to bundle full offline Python + RapidOCR sidecar.\n');
}

console.log('Staged WaterLite v3.9.24 (index.html + styles/ + src/) into web-dist/');
