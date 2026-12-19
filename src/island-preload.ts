import { contextBridge, ipcRenderer } from "electron";
contextBridge.exposeInMainWorld("railBridge", {
  pick: (id: string) => ipcRenderer.send("island-action", id),
  listen: (paint: (options: unknown) => void) =>
    ipcRenderer.on("paint", (_, options) => paint(options)),
});
