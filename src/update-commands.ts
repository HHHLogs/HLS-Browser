import { changesUrl, type Updates } from "./updates";
import { startInstaller } from "./update-windows";
import type { Browser } from "./windows";

export async function updateCommand(
  action: string,
  host: Browser,
  updater: Updates | undefined,
  windows: Set<Browser>,
  exiting: () => boolean,
  snapshot: () => void,
  ask: (message: string, confirm: string) => Promise<boolean>,
) {
  const { ctx, tabs: x } = host;
  switch (action) {
    case "updateCheck":
      if (!ctx.incognito) await updater?.check();
      return;
    case "updateChanges":
      if (!ctx.incognito && updater) x.add(changesUrl);
      return;
    case "updateDownload":
      if (!ctx.incognito) await updater?.download();
      return;
    case "updateCancel":
      if (!ctx.incognito) updater?.cancel();
      return;
    case "updateInstall": {
      if (ctx.incognito || !updater?.ready || exiting()) return;
      const busy = () =>
        [...windows].some(
          (b) =>
            b.base.downloads.summary.count > 0 ||
            b.ctx.downloads.summary.count > 0,
        );
      const warning =
        "Дождитесь завершения загрузок во всех окнах перед установкой.";
      if (busy()) return host.send("notice", warning);
      if (
        !(await ask(
          "Браузер закроет все окна и запустит установщик. Сохраните изменения на страницах. Приватные вкладки будут закрыты. Продолжить?",
          "Закрыть и установить",
        ))
      )
        return;
      await updater.install(async (file) => {
        snapshot();
        await ctx.profile.flush();
        if (exiting() || !windows.has(host)) return false;
        if (busy()) {
          host.send("notice", warning);
          return false;
        }
        await startInstaller(file);
        return true;
      });
      return;
    }
  }
}
