const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('hwemuDesktop', {
  pick: () => ipcRenderer.invoke('pick'),
  pathFor: (file) => webUtils.getPathForFile(file),
});
