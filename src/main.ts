import { app, BrowserWindow, WebContentsView, ipcMain } from 'electron';
import path from 'node:path';

type Tab = { id: number; view: WebContentsView };
let win: BrowserWindow;
let tabs: Tab[] = [];
let active: Tab | undefined;
let nextId = 1;
function layout() {
  if (!active || win.isDestroyed()) return;
  const [width, height] = win.getContentSize();
  active.view.setBounds({ x: 0, y: 110, width, height: Math.max(0, height - 110) });
}
function state() {
  if (!win.isDestroyed()) win.webContents.send('tabs:state', { active: active?.id, tabs: tabs.map(t => ({id:t.id,title:t.view.webContents.getTitle() || 'New tab',url:t.view.webContents.getURL()})) });
}
function select(tab: Tab) {
  if (active) win.contentView.removeChildView(active.view);
  active = tab; win.contentView.addChildView(tab.view); layout(); state();
}
function navigate(input: string) {
  if (!active || !input.trim()) return;
  const raw = input.trim();
  let url: URL;
  try { url = new URL(raw.includes('://') ? raw : 'https://' + raw); if (!raw.includes('://') && (!url.hostname.includes('.') || /\s/.test(raw))) throw Error(); }
  catch { url = new URL('https://www.google.com/search?q=' + encodeURIComponent(raw)); }
  if (!['https:', 'http:'].includes(url.protocol)) return;
  void active.view.webContents.loadURL(url.href).catch(() => state());
}
function addTab() {
  const view = new WebContentsView({webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  const tab = {id:nextId++,view}; tabs.push(tab);
  view.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  view.webContents.session.setPermissionRequestHandler((_wc,_permission,callback) => callback(false));
  for (const event of ['did-navigate','did-navigate-in-page','page-title-updated'] as const) view.webContents.on(event, () => state());
  select(tab);
  void view.webContents.loadFile(path.join(__dirname,'../ui/home.html')).catch(() => {});
}
app.whenReady().then(() => {
  win = new BrowserWindow({width:1280,height:800,minWidth:640,minHeight:400,webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,sandbox:true,nodeIntegration:false}});
  win.on('resize', layout);
  const handle = (channel:string, fn:(value:any)=>void) => ipcMain.on(channel,(event,value) => {if(event.sender===win.webContents) fn(value);});
  handle('tabs:new',addTab);
  handle('tabs:select',id=>{const tab=tabs.find(t=>t.id===id); if(tab) select(tab);});
  handle('tabs:close',id=>{const tab=tabs.find(t=>t.id===id);if(!tab)return; if(active===tab){win.contentView.removeChildView(tab.view);active=undefined;} tabs=tabs.filter(t=>t!==tab);tab.view.webContents.close();if(!tabs.length)addTab();else if(!active)select(tabs[0]);state();});
  handle('nav:go',value=>{if(typeof value==='string')navigate(value);});
  handle('nav:back',()=>{const h=active?.view.webContents.navigationHistory;if(h?.canGoBack())h.goBack();});
  handle('nav:forward',()=>{const h=active?.view.webContents.navigationHistory;if(h?.canGoForward())h.goForward();});
  handle('nav:reload',()=>active?.view.webContents.reload());
  win.webContents.once('did-finish-load',addTab);
  win.on('closed',()=>{for(const tab of tabs)tab.view.webContents.close();tabs=[];active=undefined;});
  void win.loadFile(path.join(__dirname,'../ui/index.html'));
});
app.on('window-all-closed',()=>app.quit());
