export const nightDefaults = {
  nightModeEnabled: false,
  nightModeActivation: "manual" as "manual" | "scheduled",
  nightStart: "21:00",
  nightEnd: "07:00",
  nightAnimations: true,
  nightOverrideUntil: 0,
};
type NightSettings = typeof nightDefaults;
const validTime = (v: unknown): v is string =>
  typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

export function readNightSetting(
  s: NightSettings,
  key: string,
  value: unknown,
) {
  if ((key === "nightStart" || key === "nightEnd") && validTime(value))
    s[key] = value;
  if (
    key === "nightModeActivation" &&
    (value === "manual" || value === "scheduled")
  )
    s[key] = value;
  if (
    (key === "nightModeEnabled" || key === "nightAnimations") &&
    typeof value === "boolean"
  )
    s[key] = value;
  if (
    key === "nightOverrideUntil" &&
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
  )
    s[key] = value;
}

export function scheduledNight(start: string, end: string, now: Date) {
  const time = [now.getHours(), now.getMinutes()]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  return start < end
    ? time >= start && time < end
    : start !== end && (time >= start || time < end);
}

function nextBoundary(s: NightSettings, now: Date) {
  return Math.min(
    ...[s.nightStart, s.nightEnd].map((time) => {
      const [hours, minutes] = time.split(":").map(Number);
      const d = new Date(now);
      d.setHours(hours, minutes, 0, 0);
      if (d <= now) d.setDate(d.getDate() + 1);
      return d.getTime();
    }),
  );
}

// One local wall clock for all windows, including when the renderer is throttled.
export class NightModeController {
  private timer?: NodeJS.Timeout;
  constructor(
    private s: NightSettings,
    private notify: () => void,
  ) {}
  sharedSettings() {
    return Object.fromEntries(
      Object.keys(nightDefaults).map((key) => [
        key,
        this.s[key as keyof NightSettings],
      ]),
    );
  }
  stop() {
    clearTimeout(this.timer);
  }
  check(now = new Date()) {
    this.stop();
    const s = this.s;
    if (s.nightModeActivation !== "scheduled") return;
    const before = s.nightModeEnabled;
    if (
      s.nightOverrideUntil <= now.getTime() ||
      s.nightOverrideUntil > nextBoundary(s, now)
    ) {
      s.nightOverrideUntil = 0;
      s.nightModeEnabled = scheduledNight(s.nightStart, s.nightEnd, now);
    }
    if (before !== s.nightModeEnabled) this.notify();
    this.timer = setTimeout(
      () => this.check(),
      60000 - now.getSeconds() * 1000 - now.getMilliseconds(),
    );
    this.timer.unref();
  }
  set(key: string, value: unknown, now = new Date()) {
    const s = this.s;
    if (!Object.hasOwn(nightDefaults, key) || key === "nightOverrideUntil")
      return;
    if (
      (key === "nightStart" && value === s.nightEnd) ||
      (key === "nightEnd" && value === s.nightStart)
    )
      return;
    const before = s[key as keyof NightSettings];
    readNightSetting(s, key, value);
    if (before === s[key as keyof NightSettings]) return;
    if (key === "nightModeEnabled") {
      s.nightOverrideUntil =
        s.nightModeActivation === "scheduled" ? nextBoundary(s, now) : 0;
    } else if (key !== "nightAnimations") {
      s.nightOverrideUntil = 0;
      if (s.nightModeActivation === "scheduled")
        s.nightModeEnabled = scheduledNight(s.nightStart, s.nightEnd, now);
      this.check(now);
    }
    this.notify();
  }
}
