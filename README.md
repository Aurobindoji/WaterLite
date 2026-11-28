# WaterLite v2.0 — Hydraulic Network Studio

A fast, secure, offline-ready, WaterGEMS-inspired hydraulic water distribution modeling desktop & web app with minimal tools, bilingual **Hindi / English** UI (`हिं / EN`), **Background Web Worker Sparse Solver (up to 50,000 nodes)**, **Live & 100% Offline Maps**, **Georeferencing**, **Smart AutoCAD DXF Importer**, and **DXF / KML / EPANET `.INP` / CSV Exporters**.

## Download & Install (Windows)
- **Windows Installer (`.exe`)**: Download `WaterLite-Setup-2.0.0.exe` from the [Releases](../../releases) page (or locally at `dist/WaterLite-Setup-2.0.0.exe`) and run the standard setup wizard (creates Desktop & Start Menu shortcuts + uninstaller).
- **Zero-Install Offline Web Mode**: Double-click `Launch_WaterLite.bat` or open `index.html` in Chrome, Edge, or Firefox.

## Key Features
- **Minimal Drawing Tools**: Select/Move (`V`), Junction (`J`), Reservoir (`R`), Overhead Tank (`T`), Pipe (`P` — continuous auto-junction chaining), Pump (`U`), Control Valve PRV/FCV (`L`), Delete (`X`), Undo/Redo (`Ctrl+Z` / `Ctrl+Y`), Auto-Save recovery.
- **Background Sparse Hydraulic Engine (`solver.js` + Web Worker)**: Todini–Pilati Global Gradient Algorithm + Exact Sparse Minimum-Degree Elimination supporting up to **50,000 nodes** without freezing the UI:
  - **Hazen-Williams** and **Darcy-Weisbach** headloss formulas
  - Centrifugal **Pumps** (parabolic curve + shaft kW) and **PRV / FCV Control Valves**
  - **24-Hour EPS Mode** with editable diurnal demand pattern, tank level tracking, and 24-hour sparklines
  - **Sharp Directional Flow Arrows** on solved flowing pipes + clear dashed-gray & red-ring visual distinction for disconnected/isolated sub-networks
  - **Above & Below Pipe Labels** showing Pipe Number, Diameter, Pipe Material (`DI`, `HDPE`, `PVC`, etc.), Length, and Computed Flow
- **Live & 100% Offline Maps + Georeferencing (`geo.js` + `offline_map.js`)**:
  - **7 Basemaps**: OpenStreetMap, CartoDB Light, OpenTopoMap, Esri Satellite, Google Maps Road, Google Satellite, and Google Hybrid
  - **3 Georeferencing Modes**: WGS84 UTM/CRS (Zones 1–60 N/S + fine ΔE/ΔN/Rotation), 1-Point Lat/Lng Anchor, and 2-Point Exact Helmert Control Point Calibration
  - **100% Offline Map Downloader**: Cache tiles permanently in IndexedDB (Clean Satellite without markings OR Roads/Hybrid with markings), seamless Overzoom/Underzoom tile fallback, portable `.wlmap` pack export/import, and PNG map snapshot download (With or Without Network Markings)
  - **Pipe Color Picker, Quick Swatches, Thickness & Satellite Contrast Halo**
- **Smart AutoCAD DXF Network Importer (`dxf_importer.js` + `dxf_ui.js`)**:
  - Handles 45 MB+ CAD files in a background Worker with auto layer detection, **ACI Color Filter**, live zoom/pan previews, endpoint welding, T-junction & X-crossing splits, road bend preservation, **Text-Stack Grouping**, **5-Level GL Resolution**, and **Custom Prefix Naming (`JN-`, `J-`, `MH-`, `M-`, `P-`, `CO-`) + Default Material**
- **50k Virtual-Scroll FlexTables & Industry Exports (`src/ui/tables.js`, `export_gis.js`)**:
  - Inline-editable **Junction Table**, **Pipe Table**, and **Sources/Pumps/Valves Table** scrolling smoothly across 50,000 rows
  - Export to **AutoCAD DXF** (`WL_PIPES`, `WL_FLOW_ARROWS`, above/below labels), **Google Earth KML** (with offline flow arrow polygons), **EPANET 2.2 `.INP`**, and **CSV**
- **Security-by-Design**: Strict CSP, Electron sandbox + allowlisted HTTPS-only IPC tile proxy (`preload.js`), and strict XSS HTML escaping (`src/core/core.js`).

## Build from Source
```powershell
npm install
npm test
npm run build:win
```
The Windows Setup installer is generated at `dist/WaterLite-Setup-2.0.0.exe`.
