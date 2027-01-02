# WaterLite v3.9.36 — 100% Free, Open-Source Hydraulic Engineering Desktop Studio

> **⚠ Early version:** WaterLite is still under active development and testing, so mistakes are possible. Check its results by another method before you use them in a design, an estimate or construction.

**WaterLite** is a **100% free**, standalone **Windows Desktop** engineering workbench (built on **Tauri v2** + a self-contained **Universal v4.6** Python/OCR sidecar) for municipal **Water Supply**, **Gravity Sewer**, and **Overhead Tank (Intze)** network extraction, zoning, hydraulic design, simulation, and CAD/GIS/DPR delivery — with full bilingual **Hindi / English (`हिन्दी / EN`)** support and Light/Dark themes.

> **100% Free & Local Forever:** No subscriptions, no license keys, no sign-in, no cloud uploads, no telemetry, and no external Python installation required. All drawings, hydraulic models, and optional local Vision AI inference run strictly on your own Windows PC. The internet is used only to look for updates (can be switched off), for the online background map and for downloading the optional AI models; **Strict Offline** shuts all three.

---

## Download & Run (Windows 64-bit — Setup or Portable)

Every GitHub Release ships two **100% self-contained offline packages** plus a cryptographic **`SHA256SUMS.txt`** verification manifest:

| Package | File Name | Best For |
|---|---|---|
| **Windows Installer (NSIS LZMA)** | `WaterLite-Tauri-Setup-3.9.36.exe` | Standard per-user installation of both apps, **WaterLite** (water supply) and **WaterLite Sewer**, each with its own shortcut, and 1-click in-app updates |
| **Zero-Install Portable ZIP** | `WaterLite-Full-Offline-Portable-3.9.36.zip` | Unzip anywhere (USB drive, office PC without admin rights) and run `WaterLite.exe` or `WaterLite-Sewer.exe` directly; keep both in the same folder |
| **Integrity Manifest** | `SHA256SUMS.txt` | Cryptographic SHA-256 hashes verified automatically by WaterLite's built-in updater |

### What Is Bundled Inside the App (Zero Extra Downloads Required)
- Native **Tauri v2 (Rust + WebView2)** Windows desktop runtime
- Isolated frozen **Python 3.12** sidecar with **PyMuPDF**, **NumPy**, **SciPy**, **ezdxf**, **Pillow**, and **RapidOCR (`PP-OCRv4 ONNX`)** models built straight into `sidecar/universal_extractor/`
- **Optional Heavy Vision AI Pack (3 Selectable SHA-256-Verified Local Models, 1-click download, then used offline):**
  - Choose directly inside **Help → 🧠 Manage Heavy Vision AI Pack…** (all models share `PP-OCRv4 Server ONNX` + portable `llama.cpp` runtime in `%LOCALAPPDATA%\WaterLite\vision_pack\` and persist across app updates):
    - ⭐ **`Qwen3-VL-4B-Instruct` (`Q4_K_M` + `F16 mmproj`, ~3.32 GB fresh / +3.10 GB upgrade) — Recommended Default:** **+15–25% higher OCR & crop accuracy** over `Qwen2.5-VL-3B` (OCRBench ~850–873 vs ~736–785, DeepStack + F16 vision projector; ~9–11 s/crop on CPU, 8 GB+ RAM).
    - 🏆 **`Qwen3-VL-8B-Instruct` (`Q4_K_M` + `Q8_0 mmproj`, ~5.62 GB fresh / +5.38 GB upgrade) — Pro / Max Accuracy:** Peak accuracy (OCRBench >880+, +25–35% better) for very faint photocopies and ultra-dense sewer PDFs (~18–25 s/crop on CPU, 12–16 GB+ RAM).
    - ⚡ **`Qwen2.5-VL-3B-Instruct` (`Q4_K_M` + `Q8_0 mmproj`, ~2.84 GB) — Lightweight / Fastest:** Fastest CPU speed (~7–8 s/crop) for lower-RAM systems (6–8 GB RAM).
  - Switch active models instantaneously, remove individual models to free disk space without touching shared OCR/runtime files, or remove the entire pack safely with confirmation.
  - Powers **Scanned/Photocopied PDF** title/scale/legend/OHT comprehension AND **1-click surgical missing GL & Pipe Diameter crop recovery** on Vector PDFs.

---

## Core Engineering Capabilities

### 1. Universal v4.6 CAD / Vector PDF / Scanned PDF Extractor
- **Multi-Source Network Ingestion:** Extracts clean, topologically certified **Water Supply** and **Gravity Sewer** networks from AutoCAD/BricsCAD Vector PDFs, 0-layer `Microsoft Print to PDF` sheets, native `.dxf` files (`$INSUNITS`-aware), and **Scanned/Photocopied Raster PDFs** (illumination-normalized Color-Corridor & B&W skeleton tracer).
- **5-Gate Engineering Certification & Visual QA:** Automatically grades Topology Purity (`G1`), Attribute Completeness (`G2`), Length & Scale Integrity (`G3`), Hydraulic/Sewer Physics (`G4`), and Outlier & Symbol Hygiene (`G5`), with a standalone zoomable **HTML5 Visual QA Overlay**.
- **Surgical Qwen3-VL / Qwen2.5-VL Crop Recovery:** Balanced, interleaved GL + Diameter crop batching (up to 60 unchecked elements per click, red-ring / magenta-highlight visual grounding, upright auto-rotation, hydraulic neighborhood sanity checks, values kept only when the text read from the drawing confirms them, `_qwenChecked` deduplication, live progress bar, and safe Stop).
- **Top-Right Live High-DPI Original PDF/DXF PiP Window:** Instant full-page 60 FPS panning + on-demand PyMuPDF clipped deep-zoom tiles up to `25×` (`−` / `1×` / `+`, wheel zoom, 3-step window size toggle), locked 1:1 with cursor, selection, and lasso edits.
- **Interactive Topology Editing:** Animated **Issue Pinpoint** with hover advice, **1-Click `Clean Mid-Nodes`**, **Canvas Search (`Ctrl+F`)**, freehand **Lasso Select**, smart multi-click **`Ctrl+Z` point-by-point undo** (with confirmation warning before undoing completed multi-click actions), bent-polyline T-snap **Auto-Join**, **BFS Renumber**, **Spot-Level GL CSV**, and **Similar-Cluster Cleanup**.

### 2. Water Supply Design, Zoning & Simulation
- **Sparse GGA Hydraulic Solver (Web Worker):** Solves 16,000–50,000+ node networks in milliseconds using Hazen-Williams or Darcy-Weisbach (Swamee-Jain), actual HDPE inner diameters, pumps, active/open/closed PRVs, and FCVs.
- **Non-Overlapping OZ / DMA Zoning & Click-to-Merge:** Weighted Dijkstra + boundary polishing, elevation contour-band pressure zoning, fixed-tank zoning (zones grow from the placed tanks up to the people limit, with a flexible ground-level target), strict barrier/crossing isolation, gap-free auto-zone numbering with manual loops, existing ESR command-cap honoring, automatic OHT/CWR/Tubewell sizing, and **2-click visual zone merging with a live braided threaded animated line** + `Ctrl+Z` Undo.
- **Optimization, Surge & 48h EPS:** Pressure/velocity pipe economizer, greedy PRV bridge placement, Joukowsky water-hammer surge screening, 48-hour Extended Period Simulation with load cases and fire-flow screening, plus **Multi-Sheet Live-Formula DPR `.xlsx`**.
- **Network Solved by Hand:** The pipes of any tank worked out step by step as on paper (Hardy Cross: constants, assumed flows, loop corrections, levels and pressures), with every figure put into its formula and compared with the app, to print.
- **Full DPR (desktop app):** One Excel workbook with live formulas: cover, checklist and salient features, demand by zone and DMA, tanks, tube wells, rising mains, civil and E&M estimates, five years of O&M. A tank that is already built is taken off the new capacity.
- **Rate List In & Out:** Export every rate to Excel, change it there and import it again. Each project keeps its own rates.
- **Town Ward List, One-Side Zoning & Project Files:** Wards from a town-wide list that grow by their character, zones that go on from one side of the town, projects as files in your own folder with a copy of unsaved work.

### 3. Gravity Sewer Network Design
- Exact circular Manning partial-flow hydraulics (`d/D`, velocity, tractive shear), crown-level matching, bend drop allowances, non-decreasing downstream diameters, flushing manhole screening, multi-option watershed pumping-station cost comparison, depth-band trench earthwork BOQ, and **EPA SWMM 5 `.inp`** export.

### 4. Overhead Tank (Intze) Structural Design & 4-Sheet A1 CAD
- Working-stress & crack-width design (`IS 3370:2021`), Two-Mass seismic & sloshing wave freeboard (`IS 1893 Pt 2`), wind (`IS 875 Pt 3`), ductile detailing (`IS 13920`), annular raft, staircase, **Bar Bending Schedule (BBS)**, calculation sheet HTML/Excel, and true-scale **4-Sheet A1 SVG + AutoCAD R12 DXF** drawings.

### 5. Precision Georeferencing & Industry-Standard Exports
- Interactive **1-Pin Translate**, **2-Pin Helmert/Rigid**, **3-Pin Affine**, and **4+-Pin Thin-Plate Spline (TPS)** alignment with automatic 1:1 true-scale pipe-length lock and multi-folder **KML / KMZ Layer Panel**.
- Direct offline exports: **EPANET 2.2 `.inp`**, **WaterGEMS `.wtg`** (with pumps, valves and a 24-hour scenario; needs WaterGEMS on the same PC), **EPA SWMM 5 `.inp`**, **AutoCAD Plan & L-Section `.dxf`**, **ISO 32000-1 Vector GeoPDF**, **KML / KMZ**, **GeoJSON**, **Nodes/Pipes/FlexTables `.csv`**, and **Live-Formula `.xlsx`**.

---

## Security, Privacy & Integrity Architecture

WaterLite is designed around a **100% local, zero-cloud security model**:
- **Zero Telemetry & Zero Cloud Processing:** All CAD/PDF parsing, hydraulic solving, and optional local Qwen3-VL / Qwen2.5-VL inference execute strictly on your PC.
- **Cryptographically Verified Downloads:**
  - **In-App Updater** restricts initial URLs strictly to `https://github.com/Aurobindoji/WaterLite/releases/download/...`, enforces per-hop HTTPS redirect policies, verifies **SHA-256 checksums** against `SHA256SUMS.txt` + exact byte length + PE/ZIP headers, and launches setup installers from an isolated `%LOCALAPPDATA%\WaterLite\updates\` directory (never executing from the shared `Downloads` folder).
  - **Optional Vision AI Pack** pins and verifies **SHA-256 digests** for all shared runtime assets and all 3 selectable Qwen-VL model tiers (`qwen3-4b`, `qwen3-8b`, `qwen25-3b`) before extraction, with streaming Zip-Bomb, Zip-Slip, NTFS ADS, and symlink guards.
- **Least-Privilege Desktop Sandbox:** Strict Content Security Policy (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, explicit tile hosts), minimal Tauri v2 event capabilities, strict export file extension allowlist, HTML/SVG/JSON XSS escaping, Excel/CSV formula-injection neutralization, proxy-free authenticated (`--api-key` + `--no-webui`) loopback `llama-server.exe`, and **Windows Job Object (`KILL_ON_JOB_CLOSE`)** lifecycle management so no orphan background processes survive exit.

---

## Transparent Capabilities & Real-World Limits

| Input Type | What Works Out-of-the-Box (Offline) | Notes |
|---|---|---|
| **Vector CAD PDF / Native DXF** | 95–99.8% automated topology + GL/IL/Dia/Length + 5-Gate Certification | Optional Qwen3-VL / Qwen2.5-VL button recovers remaining occluded/non-standard GL & Dia crops |
| **Color Scanned PDF (300–600 DPI)** | Fast ~10–15s color-corridor tracing of pipes/junctions; optional Qwen3-VL reads title, scale (`1:xxxx`), legend & OHTs | Faint/tiny scanned text on huge sheets may still need manual GL CSV or single-zone scan |
| **Pure B&W Photocopy Scan** | Illumination-normalized dark-ink skeleton tracing + Scan Underlay for manual tracing | Because pipes, road curbs, and plot walls share identical black ink, manual cleanup or underlay tracing is expected |

---

## Project Structure & Developer Commands

```text
WaterLite/
├── index.html, sewer.html            # Page of the water program and of the sewer program: each with its own code and screens
├── src/
│   ├── water/                        # Full copy of the code for water; nothing in it is used by the sewer app
│   │   ├── core/                     # state, i18n (HI/EN), spatial, geo, georef_align, updater, samples
│   │   ├── engine/                   # common, water, intze (hydraulics, zoning, design, DPR, tanks)
│   │   ├── io/                       # universal_bridge, epanet_io, dxf/pdf/kml/xlsx/geopdf I/O
│   │   ├── workers/                  # compute.worker.js (async solver worker)
│   │   ├── ui/                       # main, modals, drawer_tables, utils, canvas/, tabs/, modals/dxf_studio
│   │   └── styles/                   # Light/Dark themes, layout & Studio CSS
│   └── sewer/                        # Full copy of the code for sewers, the same folders
├── universal_extractor/              # Sovereign Python 3.12 Universal v4.6 + Vision AI sidecar
│   ├── cli.py, entry_sidecar.py      # CLI commands: status, extract, render-tile, extract-zip, recover-missing
│   ├── pdf_extractor.py              # Multi-encoding Vector PDF extractor
│   ├── dxf_extractor.py              # Native AutoCAD/BricsCAD DXF extractor ($INSUNITS-aware)
│   ├── scanned_extractor.py          # Color-corridor & B&W photocopy raster tracer
│   ├── planar_graph.py, matching.py  # Dashed stitching, road-pair filtering, sparse bipartite matching
│   ├── ocr_fallback.py, vision_ai.py # RapidOCR offline fallback & authenticated local Qwen3-VL / Qwen2.5-VL session
│   ├── dxf_pipes.py, review.py       # DXF pipes from drawn lines; lines, labels and joins to check
│   └── schema.py, certifier.py, exporters.py, geometry.py
├── src-tauri/                        # Tauri v2 Rust desktop backend (21 hardened IPC commands + unit tests)
├── scripts/                          # build-sidecar.ps1 (PyInstaller offline bundle), prepare-web.js
├── tests/                            # run_all.js: the JS suites for both copies (WL_APP=water|sewer for one) & Python adversarial/security suite
└── .github/workflows/build-release.yml  # Locked Windows CI: Setup + Portable ZIP + SHA256SUMS.txt
```

### Build & Test Locally (Windows PowerShell)

```powershell
# 1. Install locked JS dependencies & Python sidecar dependencies
npm ci
pip install -r universal_extractor/requirements.txt pyinstaller

# 2. Build self-contained offline Python + RapidOCR sidecar
pwsh -File scripts/build-sidecar.ps1

# 3. Run ALL 3 automated test suites (JS + Python + Rust)
npm test
python tests/test_universal_adversarial.py
node scripts/prepare-web.js
cargo test --manifest-path src-tauri/Cargo.toml --locked

# 4. Build Windows NSIS Full Offline Setup Installer
npm run build:tauri
```

*(Full Offline Portable ZIP + `SHA256SUMS.txt` are packaged automatically on every tagged release in `.github/workflows/build-release.yml`.)*

---

## License

**100% Free & Open-Source Software** — free to download, use offline, study, and adapt for engineering projects.

- WaterLite's own code: MIT License (`LICENSE`).
- The installer and the portable folder also carry other programs under their own licences, listed in `THIRD_PARTY_LICENSES.md`. One of them, the PDF library **PyMuPDF**, is under the **GNU AGPL 3.0**: using WaterLite asks nothing of you, but whoever passes on or builds on the packed program has to keep to its terms.
