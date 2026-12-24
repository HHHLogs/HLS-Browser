import path from "node:path";
import { app, BrowserWindow, session } from "electron";
import { launch, openExternalLink } from "./windows";
import { web } from "./navigation";
import { browserAgent, loadShield } from "./shield";
import { FileJournal, recordConsole, recordProcesses } from "./journal";
import { lockDown } from "./sessions";
import { updateAtStart } from "./update-windows";
import {
  applyNetworkPolicy,
  applyPagePriority,
  unsafeSwitches,
  withoutUnsafe,
} from "./startup-policy";

app.enableSandbox();
// Dialog titles use this name. It does not move the profile: the profile path
// is already fixed when this file starts.
app.setName("HLS Browser");
if (process.platform === "win32") app.setAppUserModelId("HLS.Browser");
applyNetworkPolicy(app.commandLine);
applyPagePriority(app.commandLine);
app.userAgentFallback = browserAgent(process.versions.chrome);

const journal = new FileJournal(path.join(app.getPath("userData"), "logs"));
recordConsole(console, journal);
recordProcesses(app, journal);
process.on("uncaughtExceptionMonitor", (error) =>
  journal.write("ERROR", "Unexpected failure", error),
);

function incoming(args: string[]) {
  return args.map(web).find(Boolean);
}
const args = process.argv.slice(1);
const removed = app.isPackaged ? unsafeSwitches(args) : [];
if (removed.length) {
  journal.write("WARN", "Restarting without unsafe switches", removed);
  app.relaunch({ args: withoutUnsafe(args) });
  app.exit(0);
} else if (!app.requestSingleInstanceLock()) app.quit();
else {
  journal.write("INFO", "Start", {
    version: app.getVersion(),
    electron: process.versions.electron,
    windows: process.getSystemVersion(),
  });
  app.on("will-quit", () => journal.write("INFO", "Exit"));
  app.on("second-instance", (_, args) => openExternalLink(incoming(args)));
  app.on("open-url", (event, url) => {
    event.preventDefault();
    if (web(url)) openExternalLink(url);
  });
  const initial = incoming(args);
  if (initial) openExternalLink(initial);
  app
    .whenReady()
    .then(async () => {
      // Someone who opens a link is in a hurry: the update waits for the next
      // start or for the button.
      if (
        !initial &&
        (await updateAtStart().catch((e) => {
          console.error("The update was not installed", e);
          return false;
        }))
      )
        return;
      lockDown(session.defaultSession);
      // Before the first page. Other protections work without the lists.
      await loadShield().catch((e) =>
        console.error("Protection lists are unavailable", e),
      );
      return launch();
    })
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
