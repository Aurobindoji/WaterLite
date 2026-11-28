# WaterLite v2.2 — Project Handover Document

> **Purpose:** Reference this file at the start of any new chat to resume development on **WaterLite** with full architectural, functional, and workflow context.

---

## 1. Project Identity & Locations

- **Project Name:** WaterLite v2.2 — Hydraulic & Gravity Sewer Network Studio (WaterGEMS-inspired lightweight desktop & offline web app)
- **Local Project Directory:** `D:\Gemini_Apps\WaterLite`
- **Built Windows Installers (`.exe`):**
  - **Tauri v2 Installer (Recommended — ultra-lightweight):** `D:\Gemini_Apps\WaterLite\dist\WaterLite-Tauri-Setup-2.2.0.exe` (`~1.25 MB`, x64 NSIS) & portable `D:\Gemini_Apps\WaterLite\dist\WaterLite-Tauri-Portable-2.2.0.exe` (`~3.14 MB`)
  - **Electron Classic Installer:** `D:\Gemini_Apps\WaterLite\dist\WaterLite-Setup-2.2.0.exe` (`~80.2 MB`, x64 NSIS)
- **GitHub Repository:** `https://github.com/Aurobindoji/WaterLite` (branch `main`)
- **GitHub Releases:** `https://github.com/Aurobindoji/WaterLite/releases/tag/v2.2.0`
- **Latest Git Commit:** synced to `origin/main` (`WaterLite v2.2.0 — Messy DXF Rescue Engine`)
- **Real-World Benchmark DXFs (local only, outside repo):** `C:\Users\share\Desktop\dwg` (9 real Varanasi AMRUT 2.0 / UPJN municipal DXFs ranging from 0.8 MB to 45 MB, WGS84 UTM Zone 44N)

---

## 2. Strict User Preferences & Operating Rules

1. **NEVER push to GitHub or upload/update GitHub Releases without explicit user permission.** Keep all edits, local git commits, and local `.exe` builds strictly local until the user explicitly asks to push.
2. **Primary Language:** Communicate in clear, concise **Hindi** (with English technical terms where natural). Always include clickable `file://` links for referenced files.
3. **UI Philosophy:** Keep the interface clean, minimal, uncluttered, and responsive — bilingual **Hindi (`hi`, default)** & **English (`en`)** (`EN / हिं` toggle).
4. **Desktop Packaging & Dual Runtime Rule (Tauri v2 Only):**
   - **Build & release ONLY Tauri v2 (`WaterLite-Tauri-Setup-<ver>.exe` ~1.26 MB + `WaterLite-Tauri-Portable-<ver>.exe` ~3.15 MB)** going forward. **Do NOT build or upload the `~80 MB` Electron `.exe`** unless the user explicitly asks for it.
   - Must continue working BOTH inside the **Tauri v2 desktop app** AND directly offline via browser double-click (`index.html` / `Launch_WaterLite.bat`).
5. **Scale Limit:** Preserve full **50,000-node** capability across DXF import, spatial canvas rendering, virtual FlexTables, and sparse hydraulic solving.

---

## 3. Codebase & Architecture Map

```text
D:\Gemini_Apps\WaterLite\
├── index.html                    # Main UI, strict CSP header, modals (Pattern, DXF Studio, Georef, Offline Map, Bulk Edit/Rename)
├── styles.css                    # Clean CAD light UI, responsive topbar/map-controls, 85% resizable DXF Studio, FlexTables, modals
├── i18n.js                       # Complete bilingual Hindi ('hi') & English ('en') dictionary (147 HTML keys + 149 JS t() calls)
├── app.js                        # Main UI/canvas controller, O(1) spatial hit-test/culling, offline-first tile engine, pipe styling/arrows/labels, bulk demand/rename, auto-save
├── solver.js                     # Todini–Pilati GGA + Exact Sparse Minimum-Degree Gaussian Elimination (up to 50,000 nodes; HW & DW; Steady & 24h EPS; Pumps; PRV & FCV)
├── sewer_solver.js               # Gravity Sewer Manning's Equation solver (exact full & partial circular pipe d/D, V, Q_full, shear stress, topological flow routing, CPHEEO checks)
├── sizing.js                     # Auto-Diameter / Pipe Sizing Assistant (iterative velocity 0.6–2.0 m/s & min-pressure bottleneck sizing across commercial catalogs)
├── epanet_importer.js            # EPANET 2.0/2.2 / WaterGEMS .INP Importer (SI & US units auto-conversion, curves, patterns, coordinates, vertices, UTM/Lat-Lng georef)
├── dxf_importer.js               # Streaming 50 MB+ DXF parser, layer/ACI color detection, welding, T/X-splits, text-stack grouping, 5-level GL resolution, custom prefix naming, default material
├── dxf_ui.js                     # 85%×85% resizable 2-step DXF Import Studio with 60× Zoom/Pan/Expand mini-maps & Found/Missing/Finalize audit panel
├── geo.js                        # Zero-dependency WGS84 UTM (Zones 1–60 N/S) ↔ Lat/Lng, Web Mercator, 3 Georef modes (UTM, 1-Pt Anchor, 2-Pt Helmert), 7 basemap templates
├── offline_map.js                # IndexedDB tile cache ('WaterLiteOfflineMaps'), in-memory key index, area downloader, Electron + Tauri v2 secure IPC tile fetcher, .wlmap pack export/import
├── export_gis.js                 # AutoCAD AC1015 DXF exporter (WL_PIPES, WL_FLOW_ARROWS, above/below text), Google Earth KML 2.2 (with offline arrow polygons), EPANET 2.2 .INP exporter
├── samples.js                    # 5 sample networks (gravityLoop, pumpedTank, prvFcvZone, simpleBranch, gravitySewer) + empty + 3 demand patterns
├── scripts/prepare-web.js        # Stages clean frontend files into web-dist/ for Tauri v2 bundling
├── src-tauri/                    # Tauri v2 Rust desktop shell (~1.25 MB NSIS .exe) with allowlisted HTTPS tile proxy command `fetch_tile_bytes`
├── electron-main.js              # Electron 35 main process: sandboxed window, navigation/popup guard, allowlisted HTTPS-only IPC tile proxy (2 MB cap, 12s timeout)
├── preload.js                    # Secure contextBridge exposing ONLY `WaterLiteDesktop.fetchTileBytes`
├── package.json                  # v2.1.0, Tauri v2 (`build:tauri`) & electron-builder (`build:win`) configs
├── src/
│   ├── core/core.js              # Strict `escHtml()` XSS sanitizer, `SpatialViewportIndex` (O(1) culling & hit-test), IndexedDB Auto-Save/Recovery
│   ├── core/worker_bridge.js     # Async Web Worker bridge for >=400-node solves (Steady, EPS, Sewer) & large DXF parses (with automatic sync fallback)
│   ├── workers/compute.worker.js # Background Web Worker running `solver.js`, `sewer_solver.js`, and `dxf_importer.js` off the UI thread
│   └── ui/tables.js              # True Virtual-Scroll FlexTables (50,000 rows smoothly at 60 FPS; pressurized & sewer columns, inline editing, search, sort, zoom-to-element, CSV)
├── test_solver.js                # 8 hydraulic solver unit & EPS/valve tests
├── test_geo_export.js            # 9 tests: UTM roundtrip, 2-pt Helmert, DXF roundtrip, KML arrows, basemaps, offline batching, prefix rename, EPANET .INP, XSS/SpatialIndex
├── test_v21_features.js          # 7 tests: EPANET .INP import/US units, Auto-Diameter upsizing/downsizing, Manning's circular math & Gravity Sewer routing/hazards
├── test_e2e.js                   # 7 E2E UI/DOM/i18n/drawing/modal/export/import/sewer/sizing tests (verifies all data-i18n keys & getElementById IDs)
└── test_dxf.js                   # Synthetic edge-case DXF tests + benchmark against all 9 real DXFs in C:\Users\share\Desktop\dwg
```

---

## 4. Implemented Features (WaterLite v2.0)

### A. Hydraulic Engine (`solver.js` + `src/workers/compute.worker.js`)
- **Formulas:** Hazen-Williams (`HW`) and Darcy-Weisbach (`DW`).
- **Modes:** Steady-State (1-step) and 24-Hour Extended Period Simulation (`EPS`) with editable 24h demand pattern, Tank water-level continuity, timeline slider/playback, and 24h sparklines.
- **Elements:** Junctions, Reservoirs, Overhead Tanks, Pipes (straight & multi-vertex bent polylines), Centrifugal Pumps (parabolic curve + shaft kW), and PRV / FCV Control Valves (Active / Open / Closed).
- **Scale & Speed:** Exact Sparse Minimum-Degree Elimination solves 50,000 nodes in ~1.6 s; runs off the main thread in a Web Worker for `>= 400` nodes so the UI never freezes.

### B. Canvas Visualization, Pipe Styling, Arrows & Labels (`app.js`)
- **Pipe Color & Visibility on Satellite:** Custom color picker + 4 bright quick swatches (Yellow `#facc15`, Cyan `#00e5ff`, Orange `#ff5722`, Magenta `#f43f5e`) + Line Width toggle (`1× / 1.5× / 2.2×`) + automatic dark contrast halo/casing behind pipes on Satellite/Hybrid maps.
- **Sharp Directional Flow Arrows:** Crisp barbed arrowheads (at `28%` and `72%` along medium/long pipes so labels don't cover them) shown **ONLY on connected pipes with actual computed flow (`L/s > 0`)**.
- **Unmistakable Disconnected/Isolated Styling:** After Compute, pipes NOT connected to any source render as **dashed gray lines (`- - -`) with NO flow arrows** and below-label `L=...m • कटा हुआ (Isolated)`. Disconnected junctions show a **gray fill with crisp red border (`#dc2626`)** and red `(कटा हुआ / Isolated)` label + legend entry.
- **Above & Below Pipe Labels (parallel to pipe, auto-upright):**
  - **Above:** `Pipe Number • ØDia mm Material` (e.g., `P-8797 • Ø200mm HDPE` — defaults to `≤200mm HDPE / >200mm DI` when CAD lacked material text).
  - **Below:** `L=Length m • Flow L/s` (or `L=Length m • कटा हुआ` if disconnected).

### C. Smart AutoCAD DXF Importer (`dxf_importer.js` + `dxf_ui.js`)
- Parses 45 MB+ DXFs in a background Worker (`LINE`, `LWPOLYLINE` + bulge arcs, `POLYLINE`/`VERTEX`, `ARC`, `CIRCLE`, `POINT`, `INSERT`+`ATTRIB`, `TEXT`, `MTEXT`).
- Auto layer classification + ACI color filter + 85% resizable modal with 60× interactive Zoom/Pan/Expand previews in Step 1 & Step 2.
- Endpoint welding, T-junction auto-split, optional X-crossing split, road bend preservation, `FLOWARROW` orientation, Text-Stack Grouping + Length-Aware Pipe Matching, and 5-Level GL Resolution (`Text/Attrib → 3D Z → Pipe-Path Linear Interpolation → IDW Spot Levels → IL/Smart Median Default`).
- **Custom Naming & Material in Step 2:** Prefix renaming for Junctions (`Keep CAD`, `JN-`, `J-`, `MH-`, `M-`, Custom) & Pipes (`Keep CAD`, `P-`, `CO-`, `L-`, Custom), Start Number, and Default Pipe Material (`Auto ≤200 HDPE/>200 DI`, `DI`, `HDPE`, `PVC`, `uPVC`, `CI`, `GI`, `MS`, `RCC`, `SW`).

### D. Bulk Edit & Bulk Demand (`app.js`, `index.html`)
- **Right Network Overview Inspector** & **`नाम / बल्क एडिट` Modal**:
  - Batch rename Junctions & Pipes (`JN-`, `J-`, `MH-`, `M-`, `P-`, `CO-`, Custom) with Undo.
  - Batch assign Pipe Material (`Auto`, `DI`, `HDPE`, `PVC`, etc.).
  - **Bulk Demand:** Set Per-Junction (`L/s`), Distribute Total **`MLD`** (`1 MLD = 11.574074 L/s`), or Distribute Total **`L/s`** across all junctions OR **connected junctions only**, with live preview and instant Compute. Hydraulic Summary displays total demand in both `L/s` and `MLD`.

### E. Live Maps, 100% Offline Maps & Georeferencing (`geo.js`, `offline_map.js`)
- **7 Basemaps:** `osm`, `carto`, `opentopo`, `esri_sat`, `gmap_road`, `gmap_sat`, `gmap_hybrid`.
- **3 Georeferencing Modes:** WGS84 UTM/CRS (Zones 1–60 N/S + fine ΔE/ΔN/Rot), 1-Point Lat/Lng Anchor (+ Indian city presets), 2-Point Exact Helmert Similarity Transform.
- **100% Offline Map Downloader (`ऑफ़लाइन मैप`):**
  - Separate choice of **Without Markings (Clean Satellite)** vs **With Markings (Roads & Labels)**, Current View vs Full Network Bounds, Zoom Depth (`+0 / +1 / +2`), IndexedDB permanent storage, Offline-Only toggle, Auto-Cache toggle, portable `.wlmap` pack Export/Import.
  - **Seamless Overzoom (`Z-1..Z-6`) & Underzoom (`Z+1`) Tile Fallback:** Cached offline maps never disappear or blank out when zooming in/out (e.g., `81% → 91% → 600%`).
  - **PNG Map Snapshot Export:** Download PNG either **With Network Markings** (map + pipes + nodes + arrows + labels) OR **Without Network Markings** (clean map only).

### F. Virtual FlexTables, Exporters & Security
- **50k Virtual-Scroll FlexTables (`src/ui/tables.js`):** Junction Table, Pipe Table (including inline-editable Material), Sources/Pumps/Valves, Alerts — search, sort, zoom-to-element, totals bar, table CSV export.
- **Exporters (`export_gis.js`):** AutoCAD **DXF** (`AC1015`, `WL_FLOW_ARROWS`, above/below labels), Google Earth **KML 2.2** (offline barbed arrow polygons), **EPANET 2.2 `.INP`**, and **CSV**.
- **Security & Recovery:** Strict CSP meta tag, Electron sandbox + allowlisted HTTPS-only IPC tile proxy (`preload.js`), `escHtml()` XSS escaping, and IndexedDB Auto-Save snapshot.

### G. WaterLite v2.1 Major Additions
- **EPANET `.INP` Importer (`epanet_importer.js`):** Direct import of EPANET 2.0/2.2 & WaterGEMS `.inp` files via `INP इम्पोर्ट` or `खोलें` (auto-converts SI & US `GPM/CFS/MGD/ft/in/psi` units, preserves curves/patterns/vertices, auto-georeferences UTM & Lat/Lng coordinates).
- **Auto-Diameter / Pipe Sizing Assistant (`sizing.js`):** Iterative two-phase velocity (`0.6–2.0 m/s`) & min-pressure bottleneck optimizer across commercial diameter catalogs with economy downsizing, auto Material/C update, live before/after KPI preview, and full Undo support.
- **Gravity Sewer / Manning's Equation Mode (`sewer_solver.js`):** Full & partial circular pipe Manning's hydraulics (`d/D`, `Q_full`, `V`, `Slope 1:X`, `Shear τ`, `Soil Cover`), topological cumulative flow routing, CPHEEO alerts (surcharge, high fill, silting `<0.6 m/s`, scour `>3.0 m/s`, flat/adverse slope, shallow cover), dedicated sample network, adapted Canvas/Inspector/FlexTables & Web Worker support.
- **Tauri v2 Packaging (`src-tauri/`):** Ultra-lightweight `~1.25 MB` Windows NSIS installer (`npm run build:tauri`) with native Rust allowlisted HTTPS tile proxy (`fetch_tile_bytes`) wired seamlessly into `offline_map.js`.

---

## 5. Exact Test & Build Commands (PowerShell)

### Run All Automated Tests
```powershell
Set-Location 'D:\Gemini_Apps\WaterLite'
node test_solver.js && node test_geo_export.js && node test_v21_features.js && node test_e2e.js && node test_dxf.js
```

### Rebuild Tauri v2 Windows `.exe` Installer & Portable Locally (~1.26 MB / ~3.15 MB — Default Build)
```powershell
Set-Location 'D:\Gemini_Apps\WaterLite'
npm run build:tauri
Copy-Item 'src-tauri\target\release\bundle\nsis\WaterLite_2.2.0_x64-setup.exe' 'dist\WaterLite-Tauri-Setup-2.2.0.exe' -Force
Copy-Item 'src-tauri\target\release\waterlite.exe' 'dist\WaterLite-Tauri-Portable-2.2.0.exe' -Force
```
*(Legacy Electron `npm run build:win` is NOT needed unless explicitly requested by the user.)*

### Local Git Commit Only (Remember: DO NOT push unless user asks!)
```powershell
Set-Location 'D:\Gemini_Apps\WaterLite'
git add -A
git -c user.name="WaterLite" -c user.email="waterlite@local" commit -m "Describe change"
```

---

## 6. Important Technical Notes & Known Context

- **Real DXF Note (`Pandeypur_2B2C.dxf`):** Contains 16,277 nodes across 169 disconnected sub-networks (a real municipal sewer/pipe CAD drawing with `IPS`, `MH-`, `GL`, `IL`, `Depth`). When all sub-networks are loaded with default `0.25 L/s` per node, total demand exceeds `2,500 L/s` through a single source causing negative pressure (`-88,000 m`) — users should use **Bulk Demand** (e.g., `2–10 MLD` or `0.01–0.02 L/s/node`, or `Connected Junctions Only`) or select Sub-Network `#1` / add OHTs per zone.
- **Toolchains Installed on Machine:** Node `v26.12.1`, npm `11.20.0`, Python `3.12.10`, Git `2.56.0`, GitHub CLI `gh` (logged in as `Aurobindoji`), Rust/Cargo (`C:\Users\share\.cargo\bin`).
- **Browser Testing Note:** Built-in browser subagent blocks `file://`; if doing live browser UI inspection, serve temporarily with `python -m http.server 8765 --bind 127.0.0.1 --directory D:\Gemini_Apps\WaterLite` and kill the server afterward.

---

## 7. Good Candidate Next Features (If User Requests)

1. **BOQ / Cost Estimate Table** (length summary grouped by Pipe Diameter & Material `HDPE/DI/PVC/RCC` with unit rates & CSV/Excel export).
2. **Longitudinal Profile (L-Section) Viewer & DXF Export** (GL, IL, HGL, Depth, Slope profile along any selected pipe path — huge for UPJN/AMRUT sewer & water DPR submissions).
3. **DMA / Zone Pressure & Demand Manager** (color-coded District Metered Areas with per-zone MLD demand & OHT assignment).
4. **Water Quality / Chlorine Residual Decay Modeling** (age & chlorine concentration across 24h EPS).
5. **PDF Hydraulic Design Report Generator** (one-click formatted engineering report with summary KPIs, map snapshot & tables).
