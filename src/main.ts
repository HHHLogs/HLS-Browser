import { app, dialog } from "electron";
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
      dialog.showErrorBox("HLS Browser", String(error));
      app.quit();
    });
}
