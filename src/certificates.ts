import { app, dialog, type BrowserWindow, type WebContents } from "electron";
import { dateRu } from "./cert-info";

type Translate = (key: string) => string;
const pending = new WeakSet<BrowserWindow>();
export function installCertificatePolicy(
  active: (
    page: WebContents,
  ) => { win: BrowserWindow; tr: Translate } | undefined,
) {
  app.on("select-client-certificate", (event, page, url, list, respond) => {
    event.preventDefault();
    const target = URL.parse(String(url));
    const owner = page && active(page);
    if (
      !page ||
      !owner ||
      !list.length ||
      pending.has(owner.win) ||
      target?.protocol !== "https:"
    )
      return respond();
    const { win, tr } = owner;
    const initial = page.getURL();
    pending.add(win);
    const choose = async () => {
      for (const cert of list) {
        if (active(page)?.win !== win || page.getURL() !== initial) return;
        const result = await dialog.showMessageBox(win, {
          type: "question",
          title: tr("Клиентский сертификат"),
          message: tr("Предъявить сертификат сайту?") + "\n" + target.origin,
          detail: [
            cert.subjectName,
            cert.issuerName,
            tr("Действует до") + " " + dateRu(cert.validExpiry * 1000),
            cert.fingerprint,
          ].join("\n"),
          buttons: [
            tr("Отмена"),
            tr("Предъявить"),
            ...(cert === list.at(-1) ? [] : [tr("Следующий сертификат")]),
          ],
          cancelId: 0,
          defaultId: 0,
        });
        if (result.response === 0) return;
        if (result.response === 1)
          return active(page)?.win === win && page.getURL() === initial
            ? cert
            : undefined;
      }
    };
    void choose()
      .catch(() => undefined)
      .then((cert) => {
        pending.delete(win);
        respond(cert);
      });
  });
}
