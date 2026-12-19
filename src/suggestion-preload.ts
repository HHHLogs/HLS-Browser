import { contextBridge, ipcRenderer } from "electron";
contextBridge.exposeInMainWorld("addressList", {
  listen: (update: (data: unknown) => void) => {
    ipcRenderer.on("results", (_, data) => update(data));
  },
  pick: (token: number, index: number, newTab: boolean) =>
    ipcRenderer.send("pick", token, index, newTab),
});
