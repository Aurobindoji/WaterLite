const { app, BrowserWindow, Menu, dialog } = require('electron');
const path = require('path');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 920,
    minHeight: 620,
    title: 'WaterLite — Minimal Hydraulic Network Studio',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    backgroundColor: '#f1f5f9',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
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
              title: 'About WaterLite',
              message: 'WaterLite — Minimal Hydraulic Network Studio',
              detail:
                'Version 1.0.0\n\n' +
                '• Steady-State & 24-Hour EPS Hydraulic Solver (up to 50,000 nodes)\n' +
                '• Hazen-Williams & Darcy-Weisbach Headloss\n' +
                '• Reservoirs, Overhead Tanks, Pumps, PRV & FCV Control Valves\n' +
                '• Smart AutoCAD DXF Importer (Point + Connectivity Builder)\n' +
                '• Bilingual Hindi / English Interface'
            });
          }
        }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
