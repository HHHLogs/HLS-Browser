import { app, dialog, type BrowserWindow, type WebContents } from "electron";
import { isIP } from "node:net";
import { X509Certificate } from "node:crypto";
import { authorities } from "./security";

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
            new Date(cert.validExpiry * 1000).toISOString(),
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

export async function showAuthorities(win: BrowserWindow, tr: Translate) {
  if (pending.has(win)) return;
  pending.add(win);
  try {
    const result = await authorities().catch(() => null);
    if (win.isDestroyed()) return;
    const detail =
      result === undefined
        ? tr("Проверка доступна в Windows")
        : result === null
          ? tr("Не удалось прочитать хранилище Windows")
          : ["Russian Trusted Root CA", "Russian Trusted Sub CA"]
              .map((name) => {
                const found = result.filter((r) => r.name === name);
                return (
                  name +
                  "\n" +
                  (found.length
                    ? found
                        .map((r) =>
                          [
                            tr(
                              r.valid
                                ? r.soon
                                  ? "Истекает в течение 90 дней"
                                  : "Срок и подпись проверены"
                                : "Проверьте срок и цепочку",
                            ),
                            r.expires,
                            r.fingerprint,
                          ].join("\n"),
                        )
                        .join("\n")
                    : tr("Не найден"))
                );
              })
              .join("\n\n") +
            "\n\n" +
            tr(
              "Локальная проверка подписей и сроков. Статус отзыва и доступность сайтов не проверялись.",
            );
    await dialog.showMessageBox(win, {
      type: "info",
      message: tr("Сертификаты Минцифры"),
      detail,
    });
  } finally {
    pending.delete(win);
  }
}

// Inspect the active document only on demand. Never override Chromium verification,
// reuse a certificate by hostname, or displace an existing DevTools session.
export async function showPageCertificate(
  win: BrowserWindow,
  page: WebContents,
  valid: () => boolean,
  tr: Translate,
) {
  const debug = page.debugger;
  let detail = tr("Сведения о сертификате недоступны");
  if (!debug.isAttached()) {
    let attached = false,
      timer: NodeJS.Timeout | undefined;
    let receive: (
      event: unknown,
      method: string,
      data: unknown,
    ) => void = () => {};
    try {
      debug.attach("1.3");
      attached = true;
      const pem = await new Promise<string>((resolve, reject) => {
        timer = setTimeout(() => reject(Error("deadline")), 2500);
        receive = (_, method, data) => {
          if (method !== "Security.visibleSecurityStateChanged") return;
          const entry = data as {
            visibleSecurityState?: {
              certificateSecurityState?: { certificate?: string[] };
            };
          };
          const first =
            entry.visibleSecurityState?.certificateSecurityState
              ?.certificate?.[0];
          if (first) resolve(first);
        };
        debug.on("message", receive);
        void debug.sendCommand("Security.enable").catch(reject);
      });
      const c = new X509Certificate(Buffer.from(pem, "base64"));
      const host = new URL(page.getURL()).hostname.replace(/^\[|\]$/g, "");
      if (isIP(host) ? c.checkIP(host) : c.checkHost(host))
        detail = [
          c.subject,
          c.issuer,
          c.validFrom + " — " + c.validTo,
          "SHA-256 " + c.fingerprint256,
        ].join("\n\n");
    } catch {
      /* Leave an explicit unavailable state. */
    } finally {
      clearTimeout(timer);
      if (!page.isDestroyed()) {
        debug.removeListener("message", receive);
        if (attached && debug.isAttached()) debug.detach();
      }
    }
  }
  if (valid())
    await dialog.showMessageBox(win, {
      type: "info",
      message: new URL(page.getURL()).origin,
      detail,
    });
}
