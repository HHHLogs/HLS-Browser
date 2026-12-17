import { contextBridge, ipcRenderer } from "electron";
contextBridge.exposeInMainWorld("hls", {
  send: (action: string, ...args: unknown[]) =>
    ipcRenderer.send("command", action, ...args),
  listen: (callback: (topic: string, data: unknown) => void) => {
    ipcRenderer.on("ui", (_, topic, data) => callback(topic, data));
  },
});
