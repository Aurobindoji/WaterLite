# WaterLite v3.0 — CPHEEO / UPJN Water Supply, Gravity Sewer & Intze OHT Studio

A fast, offline-first, dual-runtime (**Tauri v2** desktop app + zero-bundler offline `index.html`) municipal civil engineering studio with minimal tools, clean UI, and bilingual **Hindi / English** (`हिं / EN`) interface.

## Download & Run (Windows)
- **Tauri v2 Setup Installer:** `WaterLite-Tauri-Setup-3.0.0.exe` (`~1.5 MB`)
- **Tauri v2 Portable EXE:** `WaterLite-Tauri-Portable-3.0.0.exe` (`~3.4 MB`)
- **Offline Browser Mode:** Double-click `Launch_WaterLite.bat` or open `index.html` directly in Chrome, Edge, or Firefox.

## Architecture (`src/`)
- **`src/core/`** — Shared utilities & spatial index (`spatial.js`), WGS84/UTM georeferencing (`geo.js`), offline tile cache (`offline_map.js`), reactive store & undo/redo (`state.js`), demo networks (`samples.js`), HI/EN localization (`i18n.js`).
- **`src/io/`** — Modular DXF & Vector/Scanned PDF Import Engines (`dxf_parser.js`, `pdf_parser.js`), size-layered DXF & L-Section writer (`dxf_writer.js`), live-formula OOXML `.xlsx` builder (`xlsx_builder.js`), Google Earth KML/KMZ (`kml_io.js`), EPANET 2.2 `.INP` (`epanet_io.js`).
- **`src/engine/`** —
  - `common/`: Topology cleanup & T-snap (`layout.js`), zone geometry (`zone_geom.js`), contours (`contours.js`), 6-method population forecast (`population.js`).
  - `water/`: 50k-node Sparse Todini-Pilati GGA (`hydraulics.js`), strict CPHEEO OZ/DMA & contour-band PRV-free zoning (`zoning.js`), pipe sizing & economiser (`design.js`), SSA/EPS + fire + N-1 resilience (`simulate.js`), 9-sheet live-formula UPJN/AMRUT 2.0 DPR `.xlsx` (`dpr_water.js`).
  - `intze/`: IS 3370:2021 / IS 1893 / IS 13920 / IS 456 7-section Intze OHT structural design & 32-mark BBS (`intze.js`) + true-scale A1 4-sheet SVG/AutoCAD R12 DXF generator (`intze_drawings.js`).
  - `sewer/`: CPHEEO 2013 gravity sewer hydraulics (`hydraulics.js`), multi-option catchment zoning (`zoning.js`), crown-to-crown auto-design & flushing (`design.js`), 6-sheet live-formula UPJN Sewerage DPR `.xlsx` (`dpr_sewer.js`).
- **`src/ui/`** — Clean HTML5 Canvas workbench (`viewport.js`, `zone_overlay.js`, `renderer.js`, `canvas_engine.js`), 8-Tab Water / 6-Tab Sewer panels (`tabs_1_4.js`, `tabs_5_8.js`), virtual FlexTables (`drawer_tables.js`), DXF/PDF Import Studio (`modals/dxf_studio.js`), modals (`modals.js`), and main orchestrator (`main.js`).
- **`src-tauri/`** — Minimal Rust backend for whitelisted tile proxy (`fetch_tile_bytes`), direct `Downloads` export (`save_export_file`), and window launch (`show_main_window`).

## Build & Test
```powershell
npm test
npm run build:tauri
```
