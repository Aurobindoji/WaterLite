# WaterLite v3.7.0 — 100% Full Offline Water Supply, Gravity Sewer & Overhead Tank Engineering Studio

A fast, offline-first, dual-runtime (**Tauri v2** native desktop app + zero-bundler offline `index.html`) municipal hydraulic and civil engineering workbench designed around **minimal tools, clean UI, and practical field engineering productivity**, with full bilingual **Hindi / English (`हिन्दी / EN`)** support and Light/Dark themes.

---

## Download & Run (Windows — 100% Full Offline Standalone)

- **All-in-One Full Offline Installer (Tauri v2 NSIS LZMA):** `WaterLite-Tauri-Setup-3.7.0.exe` — bundles **its own isolated Python 3.12 runtime + PyMuPDF + NumPy + SciPy + ezdxf + Pillow + RapidOCR (`PP-OCRv4 ONNX`) models** inside the app. Zero external Python installation and zero internet downloads required!
- **Full Offline Portable ZIP (No Install):** `WaterLite-Full-Offline-Portable-3.7.0.zip` — unzip anywhere and launch `WaterLite.exe` with the complete bundled Universal v4.6 + Offline OCR sidecar ready immediately.
- **Optional Heavy Vision AI Pack (`~2.8 GB`, 1-Click In-App Download & Help-Menu Manager):** Works for BOTH **Scanned/Photocopied PDFs** AND **1-Click Surgical Missing-Element Recovery (missing GL nodes & missing Dia pipes) on Vector PDFs** using local **`Qwen2.5-VL-3B-Instruct` + `PP-OCRv4 Server ONNX` + `llama.cpp`** (with red-ring/magenta-highlight visual crop grounding, upright rotation, hydraulic sanity guards, live progress streaming, and Stop-keeping-recovered-data; stored persistently in `%LOCALAPPDATA%\WaterLite\vision_pack\` and safely managed from **Help → Manage Heavy Vision AI Pack**).
- **1-Click In-App Updater with Live Progress Bar:** Built-in Update button on Splash, Topbar, and Help Menu checks GitHub Releases and streams updates with live `MB / MB`, `%`, `MB/s` speed, and Cancel support (512 MB safety cap).
- **Offline Browser Mode:** Double-click `Launch_WaterLite.bat` or open `index.html` directly in Chrome, Edge, or Firefox (100% offline, zero build step required).

---

## Key Capabilities

### 1. Universal v4 CAD / PDF Network Extractor & Interactive Editing
- **Universal v4.6 Vector + Scanned PDF Extraction & Certification Sidecar (`universal_extractor/`):** Sovereign Python + Tauri v2 engine supporting BOTH **Water Supply** and **Gravity Sewer** drawings across AutoCAD PDFs, BricsCAD filled-ribbon PDFs, 0-layer `Microsoft Print to PDF` sheets, native AutoCAD DXFs, **AND Scanned/Photocopied Raster PDFs** (built-in illumination-normalized Color-Corridor & B&W Photocopy skeleton tracer + optional local **Qwen2.5-VL-3B-Instruct + PP-OCRv4 Server** Heavy Vision AI Pack), with **5-Gate Engineering Certification**, **Interactive HTML5 Visual QA Overlay**, and 1-click **EPANET 2.2 `.inp`**, **EPA SWMM 5 `.inp`**, **Clean Layered DXF**, and **GeoJSON** exports.
- **Built-In AutoCAD DXF & Vector/Scanned PDF Studio:** Zero-dependency CAD/PDF parser supporting layered, layerless, and pasted macro-block (`A$C...`) AutoCAD drawings with automatic sub-drawing explosion, multi-viewport PDFs, 2-point scale calibration, automatic pipe-fragment merging, similar-cluster icon cleanup (with culvert/crossing shields), and infinite-zoom live vector or scanned PDF underlays.
- **KML / KMZ Layer Panel:** Imports multi-folder KML/KMZ files with a collapsible on-canvas folder checklist to toggle individual GIS layers live at 60 FPS.
- **Live Original PDF/DXF Reference Window (Top-Right High-DPI PiP):** Real-time floating Picture-in-Picture reference viewer for ALL Universal v4.5 and built-in CAD imports — renders original PDFs on crisp white paper with instant full-page 60 FPS panning plus on-demand high-DPI deep-zoom PDF tiles (up to `25×` with `−` / `1×` / `+`, wheel zoom, and 3-step window size toggle) and DXFs on dark CAD model space, synced 1:1 with your cursor, selection, and lasso boundary.
- **Topology QA, Auto-Repair & Mid-Node Cleanup:**
  - Animated close-up **Issue Pinpoint** on every QA alert with hover diagnosis (**What is wrong?**) and actionable **Suggested Fix**.
  - **1-Click `Clean Mid-Nodes`** beside `Renumber` to prune redundant intermediate (degree-2) junctions along pipes while preserving exact bend geometry, total pipe length, diameter transitions, and nodal demands (full Undo/Redo).
  - **Canvas Search (`Ctrl+F`):** Instant ranked search across all junctions, manholes, tanks, and pipes by label, number, diameter, material, or zone — zooms closely with an animated highlight and live property tooltip.
  - Photoshop-style freehand/polygon **Lasso Select**, bent-polyline T-snap **Auto-Join** (with animated preview), **BFS Renumber**, **Spot-Level GL CSV** import, and live pipe color/thickness controls.

### 2. Precision Interactive Georeferencing & GIS Export
- **On-Canvas Align & Ground Control Pins:** Auto 1:1 true-scale calibration, Move/Rotate/Stretch gizmo, rigid `1:1` lock, original CAD pipe-length preservation, rotated-gizmo 1-pin stability, unsaved-changes close guard (`Apply / Discard / Stay`), and multi-pin rubber-sheeting (`1 Pin` Move, `2 Pins` Helmert, `3 Pins` Affine, `4+ Pins` smooth Thin-Plate Spline) with live drag, right-click delete, and Undo/Redo.
- **Georeferenced Exports:**
  - True WGS84 UTM **AutoCAD DXF** (`$INSUNITS=6`) with size-layered pipes and zone boundaries.
  - Zero-dependency **ISO 32000-1 Geospatial Vector PDF (`GeoPDF`)**.
  - Selective 11-folder **Google Earth KML / KMZ** export & full DEFLATE/multi-part KMZ import with distinct zone colors and interior pill labels.
  - Standard **EPANET 2.2 `.INP`** import/export.

### 3. Pressurized Water Supply Network Engine
- **50,000-Node Sparse Hydraulic Solver:** Fast Todini-Pilati Global Gradient Algorithm (Hazen-Williams & Darcy-Weisbach, actual HDPE internal diameter support) running in milliseconds.
- **6-Method Population Forecast, Direct Population & Ward Load Allocation:** Arithmetic, Incremental, Geometric, Decreasing Rate, Logistic, and Graphical curves with interactive SVG chart, optional direct ultimate population input, plus ward-polygon population-weighted demand allocation.
- **Population-Balanced Operational Zoning (OZ & DMA):** Pipe-cut barrier isolation, interactive **draggable Barrier & Crossing handles** (vertex stretch + whole-line move), configurable **Max Pop / OZ** (default `50,000`) & **Tolerance %** (default `0%`), weighted multi-source Dijkstra with contiguous boundary polish, contour elevation-band zoning, existing ESR capacity-bounded command zones, auto-placed tubewells (1 campus + configurable spacing) with road-routed rising mains, and manual Lasso reassignment/split/merge.
- **Automated Pipe Sizing, Mains Surge Check, EPS & Full Hydraulic FlexTables:** Multi-constraint hydraulic pipe optimizer, mains-only surge & water hammer analysis (`Rising / Pumped Mains`), PRV-free staging tuner, economiser, steady-state & 24/48/72-hour Extended Period Simulation (EPS) with auto-OHT placement, weakest-node fire screening, N-1 looped main resilience sweep, **complete FlexTable CSV exports** (`Nodes` with Head/Pressure/Status, `Pipes` with Flow/Velocity/Headloss/HL-per-km/Status, and `Alerts` with Suggested Fixes), and live-formula multi-sheet **Excel (`.xlsx`)** cost estimate & BOQ export.

### 4. Gravity Sewerage Network Engine
- **Slope-Aware Catchment Zoning & Manning's Hydraulics:** Graph/watershed catchment partitioning, crown-to-crown invert alignment, non-decreasing downstream diameters, bend-drop & drop-manhole flagging, self-cleansing velocity checks, and flushing analysis.
- **L-Section Profiles & Excel Estimate:** Automated longitudinal section SVG/DXF generation and multi-sheet live-formula sewerage BOQ/estimate `.xlsx` export.

### 5. Standalone Overhead Tank (Intze) Structural & CAD Suite
- **Complete Structural Design (`50–3,000 KL`, `8–32 m` staging):** 5-band tapered cylindrical wall with crack-width verification, top/bottom shell continuity, ring girder, cracked 3D staging stiffness, two-mass seismic & sloshing wave height, wind load comparison, ductile column/brace checks, annular raft foundation, external staircase tower, and hydraulic pipe sizing.
- **True-Scale A1 4-Sheet CAD Engine (`DRG-01` to `DRG-04`):** Generates interactive zoomable SVG previews AND multi-layer AutoCAD R12 DXF drawings alongside a 32-mark Bar Bending Schedule (`.xlsx`) and printable 7-section HTML/PDF design calculation report.

---

## Project Architecture (`src/`)

- **`src/core/`** — Spatial indexing & geometry (`spatial.js`), WGS84/UTM projection (`geo.js`), interactive georeferencing (`georef_align.js`), offline basemap cache (`offline_map.js`), reactive store & history (`state.js`), sample networks (`samples.js`), HI/EN localization (`i18n.js`).
- **`src/io/`** — Modular DXF reader/parser (`dxf_reader.js`, `dxf_finalize.js`, `dxf_parser.js`), zero-dependency PDF vector/raster parser (`pdf_core.js`, `pdf_parser.js`), Plan & L-Section DXF writer (`dxf_writer.js`), Geospatial Vector PDF writer (`pdf_writer.js`), pure-JS live-formula `.xlsx` builder (`xlsx_builder.js`), KML/KMZ I/O (`kml_io.js`), EPANET `.INP` I/O (`epanet_io.js`).
- **`src/engine/`** —
  - `common/`: Topology builder, QA inspector, mid-node pruner & ranked search (`layout.js`), smooth Voronoi zone boundaries (`zone_geom.js`), marching-squares contours (`contours.js`), population & ward demand allocator (`population.js`).
  - `water/`: Sparse GGA solver (`hydraulics.js`), OZ/DMA zoning (`zoning.js`), hydraulic pipe designer (`design.js`), SSA/EPS/fire simulator (`simulate.js`), live-formula Excel estimate (`dpr_water.js`).
  - `intze/`: Structural tank engine & BBS (`intze.js`) + modular 4-sheet A1 CAD generator (`cad_primitives.js`, `sheet_ga_stair_bbs.js`, `sheet_container.js`, `intze_drawings.js`).
  - `sewer/`: Gravity sewer solver (`hydraulics.js`), watershed zoning (`zoning.js`), crown-to-crown designer (`design.js`), live-formula Excel estimate (`dpr_sewer.js`).
- **`src/ui/`** — 60 FPS HTML5 Canvas studio (`viewport.js`, `zone_overlay.js`, `renderer.js`, `ref_pip.js`, `canvas_engine.js`), guided step panels (`tabs_1_4.js`, `tabs_5_8.js`), editable FlexTables (`drawer_tables.js`), CAD/PDF Studio (`modals/dxf_studio.js`), dialogs (`modals.js`), and main orchestrator (`main.js`).
- **`universal_extractor/`** — Modular Python Universal v4.5 PDF/DXF Hydraulic Network Extraction & Certification Engine (`planar_graph.py`, `geometry.py`, `matching.py`, `pdf_extractor.py`, `dxf_extractor.py`, `ocr_fallback.py`, `certifier.py`, `exporters.py`, `schema.py`, `cli.py`, `entry_sidecar.py`) with 6 drafter-independent invariants (Stage 0 upright rotation normalization, unified multi-junction planarization & T-snap chaining, geometric parallel-pair road-curb rejection, no-circle topological fallback, flexible naming + integer GLs, and collinear dashed-pipe stitching), packaged into a self-contained offline PyInstaller sidecar (`scripts/build-sidecar.ps1`).
- **`src-tauri/`** — Lightweight Rust backend for Universal v4 sidecar invocation (`check_universal_extractor`, `run_universal_extract`, `open_local_qa_report`, `save_session_artifact`), whitelisted basemap tile proxying (`fetch_tile_bytes`), direct `Downloads` file saving (`save_export_file`), and safe close confirmation (`force_close_app`).

---

## Development, Build & Test

```powershell
# Run full automated verification suite
npm test

# Build native Windows Tauri v2 release binaries (Portable + NSIS Setup)
npm run build:tauri
```

## License

MIT License
