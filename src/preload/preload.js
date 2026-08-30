const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  selectVideo: () => ipcRenderer.invoke('video:select'),
  generate: (options) => ipcRenderer.invoke('video:generate', options),
  cancel: () => ipcRenderer.invoke('video:cancel'),
  openFolder: (dirPath) => ipcRenderer.invoke('shell:openFolder', dirPath),
  detectLively: () => ipcRenderer.invoke('wallpaper:detect'),
  setWallpaper: (filePath) => ipcRenderer.invoke('wallpaper:set', filePath),
  onProgress: (callback) => {
    ipcRenderer.on('video:progress', (event, pct) => callback(pct));
  }
});