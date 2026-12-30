import type { WebContents, IpcMainEvent } from "electron";
import type { Context } from "./sessions";
import type { MenuItem } from "./menu";
import { loginOrigin, generatedPassword, type Vault } from "./vault";
import { contact, contactFields } from "./autofill-data";
import { record } from "./profile-data";

type Host = {
  id: number;
  ready: () => boolean;
  refresh: () => void;
  menu: (rows: MenuItem[], x: number, y: number) => void;
  unlock: () => void;
};
export function bindAutofill(
  page: WebContents,
  ctx: Context,
  vault: Vault,
  host: Host,
) {
  if (ctx.incognito) return;
  const { logins } = ctx,
    tab = page.id,
    id = host.id;
  let step: { origin: string; login: string } | undefined;
  let timeout: NodeJS.Timeout | undefined;
  function forget() {
    clearTimeout(timeout);
    step = undefined;
  }
  function trusted(event: IpcMainEvent, origin: unknown): origin is string {
    return (
      !!event.senderFrame &&
      event.senderFrame === page.mainFrame &&
      typeof origin === "string" &&
      !!origin &&
      loginOrigin(page.getURL()) === origin &&
      loginOrigin(event.senderFrame.url) === origin
    );
  }
  page.once("destroyed", forget);
  page.on("did-navigate", (_, url, status) => {
    const origin = loginOrigin(url);
    if (step?.origin !== origin || status >= 400) forget();
    const pending = logins.pendingOrigin(tab);
    if (pending && (status >= 400 || pending !== origin)) {
      logins.drop(tab);
      host.refresh();
    }
  });
  page.ipc.on("vault-result", (event, origin, accepted) => {
    if (!trusted(event, origin) || logins.pendingOrigin(tab) !== origin) return;
    if (logins.resolve(tab, accepted === true)) host.refresh();
  });
  page.ipc.on("vault-step", (event, origin, login) => {
    if (
      !trusted(event, origin) ||
      !ctx.profile.settings.savePasswords ||
      typeof login !== "string" ||
      login.length > 320
    )
      return;
    forget();
    step = { origin, login };
    timeout = setTimeout(forget, 120000);
    timeout.unref();
  });
  // For a normal navigation wait for both the HTTP response and the next
  // document's form check before making a pending offer actionable.
  function offer(leaving: unknown) {
    if (leaving === true) logins.defer(tab);
    host.refresh();
  }
  page.ipc.on("login", (event, data, leaving) => {
    if (
      !record(data) ||
      !trusted(event, data.origin) ||
      typeof data.login !== "string" ||
      typeof data.secret !== "string"
    )
      return;
    const { origin, secret } = data;
    let login =
      data.login.trim() || (step?.origin === origin ? step.login : "");
    forget();
    const accounts = vault.accounts(id, origin);
    if (!login && data.change === true && data.previous) {
      const matching = accounts.filter(
        (a) => vault.entry(id, a.id).secret === data.previous,
      );
      if (matching.length === 1) login = matching[0].login;
      else return;
    }
    const prior = accounts.find((a) => a.login === (login || "(без логина)"));
    if (prior && vault.entry(id, prior.id).secret === secret) return;
    const mode = prior
      ? "update"
      : vault.open(id) || data.change === true
        ? "fresh"
        : "default";
    if (logins.notice(tab, { origin, login, secret }, [origin], mode))
      offer(leaving);
  });
  page.ipc.on("vault-contact", (event, origin, raw, leaving) => {
    if (
      !trusted(event, origin) ||
      !vault.canFill(id) ||
      !ctx.profile.settings.savePasswords
    )
      return;
    const options = vault.options(id);
    if (!options.contacts) return;
    try {
      const profile = contact(raw);
      if (
        Object.keys(profile).length < 2 ||
        options.profiles.some((p) =>
          contactFields.every((k) => !profile[k] || profile[k] === p[k]),
        )
      )
        return;
      if (logins.contact(tab, origin, profile)) offer(leaving);
    } catch {
      return;
    }
  });
  page.ipc.on("vault-pick", (event, request) => {
    if (
      !record(request) ||
      !trusted(event, request.origin) ||
      !request.origin.startsWith("https:") ||
      !host.ready() ||
      !page.isFocused()
    )
      return;
    const { origin, x, y, token } = request;
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isSafeInteger(token)
    )
      return;
    const frame = event.senderFrame!;
    const current = () =>
      !page.isDestroyed() &&
      host.ready() &&
      !page.isLoadingMainFrame() &&
      frame === page.mainFrame &&
      loginOrigin(page.getURL()) === origin;
    if (!current()) return;
    if (!vault.open(id)) {
      if (
        request.account &&
        ctx.profile.logins.known.length &&
        !ctx.profile.logins.never.includes(origin)
      )
        host.menu(
          [
            {
              label: ctx.profile.translate("Разблокировать HLS Vault"),
              click: () => {
                if (current()) host.unlock();
              },
            },
          ],
          x,
          y,
        );
      return;
    }
    if (!vault.canFill(id)) return;
    const options = vault.options(id);
    const rows: MenuItem[] = [];
    function apply(value: object) {
      if (current() && vault.canFill(id))
        frame.send("vault-apply", { origin, token, ...value });
    }
    if (request.generate === true)
      rows.push({
        label: ctx.profile.translate("Создать надёжный пароль"),
        glyph: "key-round",
        click: () => apply({ generated: generatedPassword(options.generator) }),
      });
    else if (request.account === true) {
      const accounts = vault.accounts(id, origin);
      const automatic = accounts.length === 1 && request.form === true;
      for (const account of accounts) {
        const choose = () => {
          if (!current() || !vault.canFill(id)) return;
          const match = vault
            .accounts(id, origin)
            .find((a) => a.id === account.id && a.login === account.login);
          if (match)
            apply({
              login: match.login,
              secret:
                request.password === true
                  ? vault.entry(id, match.id).secret
                  : undefined,
              automatic,
            });
        };
        if (automatic) return choose();
        rows.push({ label: account.login, glyph: "key-round", click: choose });
      }
    }
    if (request.personal === true && options.contacts) {
      for (const profile of options.profiles) {
        if (!contactFields.some((k) => k === request.kind && profile[k]))
          continue;
        const label = [
          profile.first,
          profile.last,
          profile.email || profile.phone,
          profile.city,
          profile.address,
        ]
          .filter(Boolean)
          .join(" · ");
        rows.push({
          label: label || profile.country || profile.postal,
          click: () => {
            if (!current() || !vault.canFill(id)) return;
            const latest = vault.options(id);
            const chosen = latest.profiles.find((p) => p.id === profile.id);
            if (chosen && latest.contacts) apply({ profile: contact(chosen) });
          },
        });
      }
    }
    if (rows.length) host.menu(rows, x, y);
  });
}
