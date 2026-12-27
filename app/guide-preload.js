const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("nuvaGuide", {
  getState: () => ipcRenderer.invoke("guide:get"),
  onState: (fn) =>
    ipcRenderer.on("guide:state", (_, payload) => fn(payload)),
  dismiss: () => ipcRenderer.send("guide:dismiss"),
  copy: (text) => ipcRenderer.send("guide:copy", String(text || "")),
  resize: (height) => ipcRenderer.send("guide:resize", height),
});
