const { contextBridge, ipcRenderer } = require("electron");

let statusListener = null;

contextBridge.exposeInMainWorld("novaflowUpdater", {
  getVersion: () => ipcRenderer.invoke("updater:version"),
  getState: () => ipcRenderer.invoke("updater:state"),
  check: () => ipcRenderer.invoke("updater:check"),
  download: () => ipcRenderer.invoke("updater:download"),
  install: () => ipcRenderer.invoke("updater:install"),
  onStatus: (callback) => {
    if (statusListener) ipcRenderer.removeListener("updater:status", statusListener);
    statusListener = (_event, state) => callback(state);
    ipcRenderer.on("updater:status", statusListener);
  },
  offStatus: () => {
    if (!statusListener) return;
    ipcRenderer.removeListener("updater:status", statusListener);
    statusListener = null;
  }
});

contextBridge.exposeInMainWorld("novaflowDesktop", {
  isDesktop: true,
  chooseDirectory: (options) => ipcRenderer.invoke("desktop:choose-directory", options || {})
});
