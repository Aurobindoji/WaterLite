/**
 * WaterLite v2.0 Electron Main Process — Security-by-Design
 *  - Strict sandbox + contextIsolation + preload IPC bridge
 *  - Allowlisted HTTPS-only Map Tile IPC Proxy (no global CORS header weakening)
 *  - Blocks unexpected navigation & popup windows
 */
const { app, BrowserWindow, Menu, dialog, ipcMain, net } = require('electron');
const path = require('path');

let mainWindow = null;

const ALLOWED_TILE_HOSTS = new Set([
  'tile.openstreetmap.org',
  'a.tile.openstreetmap.org',
  'b.tile.openstreetmap.org',
  'c.tile.openstreetmap.org',
  'basemaps.cartocdn.com',
  'a.basemaps.cartocdn.com',
  'b.basemaps.cartocdn.com',
  'c.basemaps.cartocdn.com',
  'tile.opentopomap.org',
  'server.arcgisonline.com',
  'mt0.google.com',
  'mt1.google.com',
  'mt2.google.com',
  'mt3.google.com'
]);

const MAX_TILE_BYTES = 2 * 1024 * 1024; // 2 MB hard safety cap per tile

function isAllowedTileUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl));
    if (u.protocol !== 'https:') return false;
    return ALLOWED_TILE_HOSTS.has(u.hostname.toLowerCase());
  } catch (_) {
    return false;
  }
}

function registerSecureTileProxy() {
  ipcMain.handle('waterlite:fetch-tile', async (_event, rawUrl) => {
    if (!isAllowedTileUrl(rawUrl)) {
      return { ok: false, error: 'Disallowed tile host' };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const resp = await net.fetch(rawUrl, {
        method: 'GET',
        signal: ctrl.signal,
        headers: { 'User-Agent': 'WaterLite/2.1 (Hydraulic Network Studio)' }
      });
      if (!resp.ok) return { ok: false, error: `HTTP ${resp.status}` };
      const arrBuf = await resp.arrayBuffer();
      if (arrBuf.byteLength > MAX_TILE_BYTES) {
        return { ok: false, error: 'Tile exceeds max size limit' };
      }
      const mime = resp.headers.get('content-type') || 'image/png';
      return {
        ok: true,
        mime,
        bytes: new Uint8Array(arrBuf)
      };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Fetch error' };
    } finally {
      clearTimeout(timer);
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 920,
    minHeight: 620,
    title: 'WaterLite v2.2 — Hydraulic & Sewer Network Studio',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    backgroundColor: '#f1f5f9',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });

  // Security: prevent unexpected external navigations or popups inside the desktop app
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) e.preventDefault();
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.maximize();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const menuTemplate = [
    {
      label: 'File',
      submenu: [
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', role: 'reload' },
        { type: 'separator' },
        { label: 'Exit', accelerator: 'Alt+F4', role: 'quit' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' }
      ]
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About WaterLite',
          click: () => {
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'About WaterLite v2.2',
              message: 'WaterLite v2.2 — Hydraulic & Sewer Network Studio',
              detail:
                'Version 2.2.0\n\n' +
                '• Background Web Worker Sparse Hydraulic Solver (up to 50,000 nodes)\n' +
                '• Hazen-Williams, Darcy-Weisbach & Gravity Sewer Manning Mode\n' +
                '• Steady-State & 24h EPS | PRV & FCV | Auto-Diameter Pipe Sizing\n' +
                '• Messy DXF Rescue Engine (SPLINE, BLOCK Explode, Gap/Island Bridge, Fragment Merge)\n' +
                '• EPANET 2.2 .INP Importer/Exporter + AutoCAD DXF, KML & CSV\n' +
                '• Live & 100% Offline Maps (Google & OpenSource) + Georeferencing\n' +
                '• 50k Virtual-Scroll FlexTables + Auto-Save Crash Recovery'
            });
          }
        }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));
}

app.whenReady().then(() => {
  registerSecureTileProxy();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
