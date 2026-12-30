import { ipcRenderer } from "electron";
import type { Contact } from "./autofill-data";

// This file runs in the sandboxed preload. No helpers are installed on window.
type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type Kind =
  keyof Contact | "text" | "login" | "password" | "new" | "repeat" | "ignore";
type Found = {
  login: string;
  secret: string;
  change?: boolean;
  previous?: string;
};
const names: Record<string, Kind> = {
  username: "login",
  "given-name": "first",
  "family-name": "last",
  email: "email",
  tel: "phone",
  "tel-national": "phone",
  country: "country",
  "country-name": "country",
  "address-level2": "city",
  "street-address": "address",
  "address-line1": "address",
  "postal-code": "postal",
};
const patterns: [Kind, RegExp][] = [
  ["email", /e.?mail|почт(а|ы)|электронн/],
  ["phone", /phone|mobile|телефон|^tel$/],
  ["postal", /postal|zip|индекс/],
  ["country", /country|страна/],
  ["city", /city|town|город/],
  ["address", /street|address|улица|адрес/],
  ["last", /last.?name|surname|family.?name|фамили/],
  ["first", /first.?name|given.?name|(^|\s)имя(\s|$)/],
  ["login", /логин|пользовател|user.?name|login|account|^user$/],
];
export function classify(field: Field): Kind {
  const hint = (field.autocomplete || "").toLowerCase();
  const token =
    hint
      .split(/\s+/)
      .filter((t) => t !== "webauthn")
      .at(-1) ?? "";
  const labelledBy = field
    .getAttribute?.("aria-labelledby")
    ?.split(/\s+/)
    .slice(0, 4)
    .map((id) => field.ownerDocument.getElementById(id)?.textContent)
    .join(" ");
  const label = [
    field.name,
    field.id,
    field.ariaLabel,
    labelledBy,
    field.getAttribute?.("placeholder"),
    ...Array.from(field.labels ?? [], (l) => l.textContent),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (
    /one-time-code|\bcc-|transaction-/.test(hint) ||
    /otp|captcha|passcode|verification|security.?code|cvv|cvc|(?:^|[^a-z])pin(?:$|[^a-z])|2fa|totp|однораз|код подтверж|капча|sms/.test(
      label,
    )
  )
    return "ignore";
  if (field.type === "password") {
    if (/(?:^|[^a-z])code(?:$|[^a-z])|код|двухфактор/i.test(label))
      return "ignore";
    if (/confirm|repeat|again|повтор|подтверд/.test(label)) return "repeat";
    return token === "new-password" || /new.?pass|новый пароль/.test(label)
      ? "new"
      : "password";
  }
  if (!["text", "email", "tel", "textarea", "select-one"].includes(field.type))
    return "ignore";
  if (Object.hasOwn(names, token)) return names[token];
  if (field.type === "email") return "email";
  if (field.type === "tel") return "phone";
  return (
    patterns.find(([, re]) => re.test(label))?.[0] ??
    (field.type === "text" && !hint ? "text" : "ignore")
  );
}
function visible(field: Field) {
  if (
    field.disabled ||
    ("readOnly" in field && field.readOnly) ||
    !field.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  )
    return false;
  if (!field.getBoundingClientRect) return true;
  if (field.closest("[hidden],[inert],[aria-hidden=true],fieldset:disabled"))
    return false;
  const r = field.getBoundingClientRect();
  return (
    r.width >= 8 &&
    r.height >= 8 &&
    r.right > 0 &&
    r.bottom > 0 &&
    r.left < innerWidth &&
    r.top < innerHeight &&
    field.contains(
      document.elementFromPoint(
        Math.max(0, Math.min(innerWidth - 1, r.left + r.width / 2)),
        Math.max(0, Math.min(innerHeight - 1, r.top + r.height / 2)),
      ),
    )
  );
}
type Scope = Document | Element;
function group(scope: Scope) {
  const fields = Array.from(
    scope.querySelectorAll<Field>("input,textarea,select"),
  )
    .slice(0, 160)
    .filter(
      (f) =>
        visible(f) &&
        (!f.form || f.form === scope || scope instanceof Document),
    );
  const kinds = new Map(fields.map((f) => [f, classify(f)]));
  const passwords = fields.filter((f) =>
    ["password", "new", "repeat"].includes(kinds.get(f)!),
  );
  const candidates = fields.filter((f) =>
    ["login", "email", "phone"].includes(kinds.get(f)!),
  );
  const login =
    candidates.find((f) => kinds.get(f) === "login") ??
    candidates[0] ??
    (passwords.length
      ? fields
          .slice(0, fields.indexOf(passwords[0]))
          .filter(
            (f) =>
              f.type === "text" &&
              !f.autocomplete &&
              kinds.get(f) === "text" &&
              !/otp|captcha|code|код/i.test(f.name + " " + f.id),
          )
          .at(-1)
      : undefined);
  return { fields, passwords, login };
}
function readSignIn({
  passwords,
  login,
}: ReturnType<typeof group>): Found | undefined {
  if (
    !passwords.length ||
    passwords.length > 3 ||
    passwords.some((f) => !f.value)
  )
    return;
  const last = passwords.at(-1)!;
  if (passwords.length === 1 && classify(last) === "repeat") return;
  if (
    (passwords.length === 3 ||
      classify(last) === "repeat" ||
      classify(passwords[0]) === "new") &&
    passwords.length > 1 &&
    last.value !== passwords.at(-2)!.value
  )
    return;
  const found: Found = { login: login?.value ?? "", secret: last.value };
  if (passwords.length > 1 && passwords[0].value !== last.value) {
    found.change = true;
    found.previous = passwords[0].value;
  } else if (classify(last) === "new") found.change = true;
  return found;
}
export function signIn(page: Document) {
  const result = readSignIn(group(page));
  return result && { login: result.login, secret: result.secret };
}
function scopeFor(node: Element) {
  return (
    node.closest("form,[role=form]") ??
    node.closest("section,article,main,dialog") ??
    node.parentElement
  );
}
function safe(scope: Scope) {
  if (!(scope instanceof HTMLFormElement)) return true;
  const same = (value: string | null) =>
    URL.parse(value || location.href, document.baseURI)?.origin ===
    location.origin;
  return (
    (scope.getAttribute("method") || "").toLowerCase() === "post" &&
    same(scope.getAttribute("action")) &&
    Array.from(scope.elements).every(
      (e) =>
        (!e.hasAttribute("formaction") || same(e.getAttribute("formaction"))) &&
        (!e.hasAttribute("formmethod") ||
          e.getAttribute("formmethod")?.toLowerCase() === "post"),
    )
  );
}
function failed(scope: Scope) {
  return (
    !!scope.querySelector?.("[aria-invalid=true],:user-invalid") ||
    Array.from(
      scope.querySelectorAll<HTMLElement>(
        "[role=alert],.error,.error-message,[data-error]",
      ),
    ).some(
      (e) =>
        e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
        e.textContent?.trim(),
    )
  );
}
function contacts(fields: Field[]) {
  const data: Contact = {};
  for (const f of fields) {
    const k = classify(f);
    if (
      [
        "email",
        "phone",
        "first",
        "last",
        "postal",
        "address",
        "city",
        "country",
      ].includes(k) &&
      f.value.trim()
    )
      data[k as keyof Contact] = f.value;
  }
  return Object.keys(data).length >= 2 ? data : undefined;
}
export function watchSignIn(
  page: Window,
  report: (found: Found, leaving: boolean) => void,
  pauses = [1500, 5000],
) {
  const doc = page.document;
  let pending: ((leaving: boolean) => void) | undefined;
  let timers: NodeJS.Timeout[] = [];
  function finish(accepted: boolean, leaving = false) {
    const done = pending;
    pending = undefined;
    for (const timer of timers) clearTimeout(timer);
    timers = [];
    if (accepted) done?.(leaving);
  }
  function begin(event: Event) {
    if (!event.isTrusted) return;
    const target = event.target as Element | null;
    const hasTarget = !!target?.nodeType;
    if (hasTarget && !navigator.userActivation.isActive) return;
    const scope = hasTarget ? scopeFor(target) : doc;
    finish(false);
    if (!scope || (hasTarget && (!safe(scope) || failed(scope)))) return;
    if (hasTarget && event.type === "click") {
      const button = target?.closest("button,[type=submit],[role=button]");
      if (button?.getAttribute("type") === "reset") return;
      if (
        !(button instanceof HTMLButtonElement && button.type === "submit") &&
        !(button instanceof HTMLInputElement && button.type === "submit") &&
        !/войти|сохранить|вход|зарегистр|далее|отправить|продолжить|sign|login|next|register|submit|save|continue|log in/i.test(
          button?.textContent ?? "",
        )
      )
        return;
    }
    const { fields, passwords, login } = group(scope);
    const found = readSignIn({ fields, passwords, login });
    const profile =
      hasTarget && !passwords.length ? contacts(fields) : undefined;
    if (!found && !profile) {
      if (hasTarget && !passwords.length && login?.value && fields.length === 1)
        ipcRenderer.send("vault-step", location.origin, login.value);
      return;
    }
    pending = (leaving) => {
      if (found) report(found, leaving);
      else ipcRenderer.send("vault-contact", location.origin, profile, leaving);
    };
    timers = pauses.map((ms, i) =>
      setTimeout(() => {
        if (
          hasTarget &&
          (failed(scope) ||
            failed(doc) ||
            Array.from(
              scope.querySelectorAll<HTMLInputElement>(
                'input[type="password"]',
              ),
            ).some((f) => !passwords.includes(f) && visible(f)))
        )
          return finish(false);
        const accepted = hasTarget
          ? (passwords.length ? passwords : fields).every(
              (f) =>
                !f.isConnected ||
                !f.checkVisibility({
                  checkOpacity: true,
                  checkVisibilityCSS: true,
                }),
            )
          : !signIn(doc);
        if (accepted || i === pauses.length - 1) finish(accepted);
      }, ms),
    );
  }
  doc.addEventListener("submit", begin, true);
  doc.addEventListener(
    "keydown",
    (e) => {
      if (
        e.key === "Enter" &&
        (e.target as HTMLInputElement)?.type === "password"
      )
        begin(e);
    },
    true,
  );
  doc.addEventListener(
    "click",
    (e) => {
      if (
        (e.target as Element)?.closest?.("button,[type=submit],[role=button]")
      )
        begin(e);
    },
    true,
  );
  page.addEventListener("pagehide", () => {
    finish(!doc.querySelector || !failed(doc), true);
  });
}

function choices() {
  let pending:
    { field: Field; scope: Element; token: number; url: string } | undefined;
  let counter = 0;
  function ask(event: Event) {
    if (
      !event.isTrusted ||
      !isSecureContext ||
      location.protocol !== "https:" ||
      !navigator.userActivation.isActive
    )
      return;
    const field = event.target;
    if (
      !(
        field instanceof HTMLInputElement ||
        field instanceof HTMLTextAreaElement ||
        field instanceof HTMLSelectElement
      ) ||
      !visible(field)
    )
      return;
    const scope = scopeFor(field);
    if (!scope || !safe(scope) || (field.form && field.form !== scope)) return;
    const { login, passwords, fields } = group(scope);
    const kind = classify(field);
    const generate = kind === "new" || kind === "repeat";
    const account =
      generate ||
      kind === "password" ||
      (login === field &&
        (passwords.length > 0 || fields.length === 1 || kind === "login"));
    const personal =
      !passwords.length &&
      !["text", "ignore", "login", "password", "new", "repeat"].includes(kind);
    if (!account && !personal) return;
    const rect = field.getBoundingClientRect();
    pending = { field, scope, token: ++counter, url: location.href };
    ipcRenderer.send("vault-pick", {
      origin: location.origin,
      x: rect.left,
      y: rect.bottom,
      token: counter,
      account,
      personal,
      generate,
      kind,
      password: passwords.length === 1 && classify(passwords[0]) === "password",
      form:
        scope instanceof HTMLFormElement &&
        passwords.length === 1 &&
        classify(passwords[0]) === "password",
    });
  }
  document.addEventListener("click", ask, true);
  document.addEventListener(
    "keyup",
    (e) => {
      if (e.key === "ArrowDown" || e.key === "Tab") ask(e);
    },
    true,
  );
  window.addEventListener("pagehide", () => {
    pending = undefined;
  });
  ipcRenderer.on("vault-apply", (_, data) => {
    const request = pending;
    pending = undefined;
    if (
      !request ||
      request.token !== data.token ||
      data.origin !== location.origin ||
      location.href !== request.url ||
      !isSecureContext
    )
      return;
    const { field, scope } = request;
    if (!visible(field) || scopeFor(field) !== scope || !safe(scope)) return;
    const { login, passwords, fields } = group(scope);
    const values = new Map<Field, string>();
    if (data.profile) {
      if (passwords.length) return;
      for (const input of fields) {
        const key = classify(input);
        if (
          Object.hasOwn(data.profile, key) &&
          (!input.value || input === field)
        )
          values.set(input, data.profile[key]);
      }
    } else if (data.generated) {
      if (!["new", "repeat"].includes(classify(field))) return;
      for (const f of passwords)
        if (["new", "repeat"].includes(classify(f)))
          values.set(f, data.generated);
    } else {
      if (
        data.automatic &&
        (!(scope instanceof HTMLFormElement) ||
          passwords.length !== 1 ||
          classify(passwords[0]) !== "password")
      )
        return;
      if (login !== field && !passwords.includes(field)) return;
      if (
        data.automatic &&
        ((login?.value && login.value !== data.login) ||
          passwords.some((f) => f.value))
      )
        return;
      if (login) values.set(login, data.login);
      if (
        typeof data.secret === "string" &&
        passwords.length === 1 &&
        classify(passwords[0]) === "password"
      )
        values.set(passwords[0], data.secret);
    }
    for (const [input, value] of values) {
      if (
        !visible(input) ||
        scopeFor(input) !== scope ||
        !safe(scope) ||
        ("maxLength" in input &&
          input.maxLength >= 0 &&
          input.maxLength < value.length)
      )
        return;
    }
    for (const [input, value] of values) {
      if (input instanceof HTMLSelectElement) {
        const option = Array.from(input.options).find(
          (o) => !o.disabled && (o.value === value || o.text.trim() === value),
        );
        if (!option) {
          values.delete(input);
          continue;
        }
        input.value = option.value;
      } else input.value = value;
    }
    for (const input of values.keys())
      for (const event of ["input", "change"])
        input.dispatchEvent(new Event(event, { bubbles: true }));
  });
}
if (
  window === window.top &&
  (location.protocol === "https:" ||
    /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname))
) {
  watchSignIn(window, (found, leaving) =>
    ipcRenderer.send("login", { origin: location.origin, ...found }, leaving),
  );
  if (typeof ipcRenderer.on === "function") {
    if (location.protocol === "https:") choices();
    window.addEventListener(
      "DOMContentLoaded",
      () => {
        ipcRenderer.send(
          "vault-result",
          location.origin,
          !failed(document) &&
            !Array.from(
              document.querySelectorAll<HTMLInputElement>(
                "input[type=password]",
              ),
            ).some(visible),
        );
      },
      { once: true },
    );
  }
}
