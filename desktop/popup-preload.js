const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("popup", { choose: c => ipcRenderer.send("popup-choice", c) });
