import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('hls', {
 newTab:()=>ipcRenderer.send('tabs:new'),
 selectTab:(id:number)=>ipcRenderer.send('tabs:select',id),
 closeTab:(id:number)=>ipcRenderer.send('tabs:close',id),
 go:(url:string)=>ipcRenderer.send('nav:go',url),
 back:()=>ipcRenderer.send('nav:back'),
 forward:()=>ipcRenderer.send('nav:forward'),
 reload:()=>ipcRenderer.send('nav:reload'),
 onTabs:(callback:(state:unknown)=>void)=>ipcRenderer.on('tabs:state',(_event,state)=>callback(state))
});
