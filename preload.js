/**
 * WaterLite v2 Secure Electron Preload Bridge
 * Exposes ONLY allowlisted, domain-validated tile fetching via IPC — zero Node exposure to renderer!
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('WaterLiteDesktop', {
  isDesktop: true,
  version: '2.0.0',
  fetchTileBytes: (url) => ipcRenderer.invoke('waterlite:fetch-tile', url)
});
