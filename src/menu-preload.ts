import { contextBridge, ipcRenderer } from "electron";
contextBridge.exposeInMainWorld("menuLayer", {
  listen: (show: (data: unknown) => void, hide: () => void) => {
    ipcRenderer.on("menu-show", (_, data) => show(data));
    ipcRenderer.on("menu-hide", hide);
  },
  size: (token: number, width: number, height: number) =>
    ipcRenderer.send("menu-size", token, width, height),
  pick: (token: number, index: number) =>
    ipcRenderer.send("menu-pick", token, index),
});
