import path from "node:path";
import { app, BrowserWindow } from "electron";
import { launch, openExternalLink } from "./windows";
import { web } from "./navigation";

app.enableSandbox();
if (process.platform === "win32") app.setAppUserModelId("HLS.Browser");
function incoming(args: string[]) {
  return args.map(web).find(Boolean);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", (_, args) => openExternalLink(incoming(args)));
  app.on("open-url", (event, url) => {
    event.preventDefault();
    if (web(url)) openExternalLink(url);
  });
  const initial = incoming(process.argv.slice(1));
  if (initial) openExternalLink(initial);
  app
    .whenReady()
    .then(launch)
    .catch((error) => {
      console.error("HLS Browser startup failed", error);
      // No shell exists yet when loading the local profile fails.
      const failure = new BrowserWindow({
        width: 470,
        height: 300,
        resizable: false,
        autoHideMenuBar: true,
        backgroundColor: "#040b15",
        icon: path.join(__dirname, "../ui/generated/app.png"),
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      failure.on("closed", () => app.quit());
      void failure
        .loadFile(path.join(__dirname, "../ui/failure.html"), {
          hash: app.getLocale().startsWith("ru") ? "ru" : "en",
        })
        .catch(() => app.quit());
    });
}
