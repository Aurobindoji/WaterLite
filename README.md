# WaterLite — Minimal Hydraulic Network Studio

A fast, lightweight, WaterGEMS-inspired hydraulic water distribution modeling desktop & web app with minimal tools, bilingual **Hindi / English** UI (`हिं / EN`), **PRV / FCV valves**, **24-hour Extended Period Simulation (EPS)**, **Exact Sparse Solver (up to 50,000 nodes)**, and a **Smart AutoCAD DXF Network Importer**.

## Download & Install (Windows)
- **Windows Installer (`.exe`)**: Download `WaterLite-Setup-1.0.0.exe` from the [Releases](../../releases) page (or locally at `dist/WaterLite-Setup-1.0.0.exe`) and run the standard setup wizard (creates Desktop & Start Menu shortcuts + uninstaller).
- **Zero-Install Offline Web Mode**: Double-click `Launch_WaterLite.bat` or open `index.html` in Chrome, Edge, or Firefox.

## Key Features
- **Minimal Drawing Tools**: Select/Move (`V`), Junction (`J`), Reservoir (`R`), Overhead Tank (`T`), Pipe (`P` — WaterGEMS-style continuous auto-junction chaining), Pump (`U`), Control Valve PRV/FCV (`L`), Delete (`X`), Undo/Redo (`Ctrl+Z` / `Ctrl+Y`).
- **Exact Sparse Hydraulic Engine (`solver.js`)**: Todini–Pilati Global Gradient Algorithm + Sparse Minimum-Degree Elimination supporting up to **50,000 nodes** in milliseconds:
  - **Hazen-Williams** and **Darcy-Weisbach** headloss formulas
  - Centrifugal **Pumps** (parabolic curve + shaft kW)
  - **PRV & FCV Control Valves** (automatic Active / Open / Closed switching)
  - **24-Hour EPS Mode** with editable hourly demand pattern, Tank water-level tracking, timeline playback, and 24-hour trend charts.
- **Smart AutoCAD DXF Network Importer (`dxf_importer.js` + `dxf_ui.js`)**:
  - Handles 45 MB+ CAD files (`LINE`, `LWPOLYLINE` + bulge arcs, `POLYLINE`/`VERTEX`, `ARC`, `CIRCLE`, `POINT`, `INSERT`+`ATTRIB`, `TEXT`, multi-line `MTEXT`).
  - Auto-detects Pipe/Node/Level layers + **ACI Color Filter** for single-layer (`0`) drawings, with live **Zoom / Pan / Expand (`⛶`)** map previews in an 85% resizable window.
  - **Topology Healing**: Endpoint welding, T-Junction auto-splitting, optional X-Crossing splitting, duplicate/dangle/outlier cleanup, road bend preservation, and `FLOWARROW` orientation.
  - **Text-Stack Grouping + Length-Aware Pipe Matching** + **5-Level GL Resolution** (`Text/Attrib → 3D Z → Pipe-Path Linear Interpolation → IDW Spot Levels → IL/Smart Median Default`) with interactive **Found / Missing / Finalize Fixes** audit panel and Canvas `GL Source` highlighting.
  - **Exports**: `Nodes CSV`, `Network Connectivity CSV (From → To)`, full `Topology JSON`, or direct load onto WaterLite Canvas.

## Build from Source
```powershell
npm install
npm test
npm run build:win
```
The Windows Setup installer is generated at `dist/WaterLite-Setup-1.0.0.exe`.
