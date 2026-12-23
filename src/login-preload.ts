import { ipcRenderer } from "electron";

type Found = { login: string; secret: string };
// The filled sign-in form, as the user sees it now.
export function signIn(page: Document): Found | undefined {
  const fields = [...page.querySelectorAll("input")].filter((field) =>
    field.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
  );
  const filled = fields.filter(
    (field) =>
      field.type === "password" &&
      field.value &&
      !/one-time-code|^cc-/.test(field.autocomplete),
  );
  // When a password is being changed, the last field has the new one.
  const secret = filled.at(-1);
  if (!secret) return;
  const names = fields
    .slice(0, fields.indexOf(filled[0]))
    .filter(
      (field) => ["text", "email", "tel"].includes(field.type) && field.value,
    );
  const login =
    names.find((field) => /\busername\b/.test(field.autocomplete)) ??
    names.at(-1);
  return { login: login?.value ?? "", secret: secret.value };
}

// The form is reported once, after the site has accepted it: the page went
// away or the password field did. Nothing leaves the page before that.
export function watchSignIn(
  page: Window,
  report: (found: Found) => void,
  pauses = [1500, 5000],
) {
  const { document } = page;
  let sent: Found | undefined;
  let timers: NodeJS.Timeout[] = [];
  const finish = (accepted: boolean) => {
    const found = sent;
    sent = undefined;
    for (const timer of timers) clearTimeout(timer);
    if (accepted && found) report(found);
  };
  const begin = (event: Event) => {
    // A script of the site can imitate a click, but not a trusted one.
    const found = event.isTrusted ? signIn(document) : undefined;
    if (!found) return;
    finish(false);
    sent = found;
    timers = pauses.map((ms, i) =>
      setTimeout(() => {
        const accepted = signIn(document)?.secret !== found.secret;
        if (accepted || i === pauses.length - 1) finish(accepted);
      }, ms),
    );
  };
  document.addEventListener("submit", begin, true);
  document.addEventListener(
    "keydown",
    (event) => {
      const field = event.target as Partial<HTMLInputElement> | null;
      if (event.key === "Enter" && field?.type === "password") begin(event);
    },
    true,
  );
  document.addEventListener(
    "click",
    (event) => {
      const target = event.target as Partial<Element> | null;
      if (target?.closest?.("button,[type=submit],[role=button]")) begin(event);
    },
    true,
  );
  page.addEventListener("pagehide", () => finish(true));
}

if (
  window === window.top &&
  (location.protocol === "https:" ||
    /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname))
)
  watchSignIn(window, (found) =>
    ipcRenderer.send("login", { origin: location.origin, ...found }),
  );
