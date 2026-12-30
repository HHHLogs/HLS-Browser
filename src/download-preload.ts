import { contextBridge, ipcRenderer } from "electron";
contextBridge.exposeInMainWorld("transferPanel", {
  listen: (update: (data: unknown) => void) => {
    ipcRenderer.on("transfers", (_, data) => update(data));
  },
  act: (action: string, id?: string) =>
    ipcRenderer.send("transfer", action, id),
});
