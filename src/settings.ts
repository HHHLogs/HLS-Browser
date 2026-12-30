import { loginMemory } from "./login-offers";
import { layout, Storage } from "./storage";
import { sessionSnapshot, restorable } from "./privacy";
import { profilesFrom, type NetworkProfile } from "./network-profile";
import { connectDefaults, providers, type Provider } from "./connect";
import { validRecord, type Installed } from "./extensions";
import type { SavedSpace } from "./tabs";
import type { Guarded } from "./trust-guard";
import { defaultHome, changeHome } from "./home";
import { nightDefaults, readNightSetting } from "./night";
import * as clean from "./profile-data";
import { engines, web } from "./navigation";
import { pageTitle, type Link } from "./library";
import { type Transfer } from "./transfer";
export type Language = "ru" | "en";
export function systemLanguage(locale: string): Language {
  return /^ru(?:[-_]|$)/i.test(locale) ? "ru" : "en";
}

const english: Record<string, string> = require("../ui/en.json");
export const appearance = {
  accent: "#39aaff",
  tabStyle: "standard",
  searchStyle: "round",
  font: "system",
};
export const defaults = {
  ...connectDefaults,
  ...appearance,
  ...nightDefaults,
  language: "ru" as Language,
  theme: "dark" as "dark" | "light",
  saveHistory: true,
  closeToTray: process.platform === "win32",
  sleepTabs: false,
  checkUpdates: true,
  updateLists: true,
  httpsFirst: true,
  disguise: true,
  // Days. 0 keeps the history until the user clears it.
  historyDays: 0,
  exitHistory: false,
  exitSites: false,
  savePasswords: true,
  suggest: true,
  bookmarkBar: false,
  engine: "Google" as keyof typeof engines,
  restore: true,
  home: true,
  zoom: 100,
  ask: true,
  directory: "",
  compact: false,
  collapsed: false,
  adblock: true,
  blockTrackers: true,
  blockCookies: true,
  smartSleep: true,
  persistence: true,
  deepSleepAll: false,
  sleepMinutes: 15,
  sleepExcept: "",
  translationTarget: "ru",
  translateSites: "",
  translateLanguages: "",
  turbo: false, // legacy preconnect preference used by Welcome
  turboMode: false,
  ambient: true,
  trail: true,
  pixelDensity: 70,
  pixelIntensity: 80,
  pixelReduced: false,
};
export type Settings = typeof defaults;
export function change(settings: Settings, key: string, value: unknown) {
  readNightSetting(settings, key, value);
  if (
    key === "sleepMinutes" &&
    typeof value === "number" &&
    [5, 10, 15, 30, 60].includes(value)
  )
    settings.sleepMinutes = value;
  if (
    key === "historyDays" &&
    typeof value === "number" &&
    [0, 1, 7, 30, 90].includes(value)
  )
    settings.historyDays = value;
  if (key === "translationTarget" && (value === "en" || value === "ru"))
    settings.translationTarget = value;
  if (key === "translateLanguages" && typeof value === "string")
    settings.translateLanguages = [
      ...new Set(value.split(",").filter((v) => v === "ru" || v === "en")),
    ].join(",");
  if (
    (key === "sleepExcept" || key === "translateSites") &&
    typeof value === "string"
  ) {
    const hosts = value
      .slice(0, 8192)
      .split(/[\s,;]+/)
      .map((x) => URL.parse("https://" + x)?.hostname)
      .filter(Boolean);
    settings[key] = [...new Set(hosts)].slice(0, 100).join(",");
  }
  if (
    key === "dnsBackup" &&
    typeof value === "string" &&
    (!value || Object.hasOwn(providers, value))
  )
    settings.dnsBackup = value as Provider | "";
  if (
    key === "dnsProvider" &&
    typeof value === "string" &&
    Object.hasOwn(providers, value)
  )
    settings.dnsProvider = value as Provider;
  if (typeof value === "string") {
    if (key === "accent" && /^#[0-9a-f]{6}$/i.test(value))
      settings.accent = value;
    if (
      key === "tabStyle" &&
      ["standard", "pill", "square", "line"].includes(value)
    )
      settings.tabStyle = value;
    if (
      key === "searchStyle" &&
      ["round", "soft", "square", "line"].includes(value)
    )
      settings.searchStyle = value;
    if (
      key === "font" &&
      ["system", "humanist", "serif", "mono"].includes(value)
    )
      settings.font = value;
  }
  if (
    (key === "pixelDensity" || key === "pixelIntensity") &&
    typeof value === "number" &&
    Number.isFinite(value)
  )
    settings[key] = Math.max(0, Math.min(100, Math.round(value)));
  if (key === "language" && (value === "ru" || value === "en"))
    settings.language = value;
  if (key === "theme" && (value === "dark" || value === "light"))
    settings.theme = value;
  if (
    key === "engine" &&
    typeof value === "string" &&
    Object.hasOwn(engines, value)
  )
    settings.engine = value as Settings["engine"];
  if (
    key === "zoom" &&
    typeof value === "number" &&
    [75, 90, 100, 110, 125, 150].includes(value)
  )
    settings.zoom = value;
  if (
    typeof value === "boolean" &&
    (key === "connectEnabled" ||
      key === "smartAuto" ||
      key === "videoDiagnostics" ||
      key === "secureDns" ||
      key === "dnsChosen" ||
      key === "autoRecover" ||
      key === "saveHistory" ||
      key === "closeToTray" ||
      key === "sleepTabs" ||
      key === "checkUpdates" ||
      key === "updateLists" ||
      key === "httpsFirst" ||
      key === "disguise" ||
      key === "exitHistory" ||
      key === "exitSites" ||
      key === "savePasswords" ||
      key === "home" ||
      key === "suggest" ||
      key === "bookmarkBar" ||
      key === "restore" ||
      key === "ask" ||
      key === "compact" ||
      key === "collapsed" ||
      key === "smartSleep" ||
      key === "persistence" ||
      key === "deepSleepAll" ||
      key === "adblock" ||
      key === "blockTrackers" ||
      key === "blockCookies" ||
      key === "turboMode" ||
      key === "ambient" ||
      key === "pixelReduced" ||
      key === "trail" ||
      key === "turbo")
  )
    settings[key] = value;
}
export class Profile {
  settings = { ...defaults };
  // Aggregates of Smart Auto. No addresses, network names or sites.
  networkProfiles: NetworkProfile[] = [];
  welcomeStep: number | null = 0;
  translate(text: string) {
    return this.settings.language === "en" && Object.hasOwn(english, text)
      ? english[text]
      : text;
  }
  addons: Installed[] = [];
  studio = defaultHome();
  pixelStudio = defaultHome();
  history: Link[] = [];
  icons: Record<string, string> = {};
  bookmarks: Link[] = [];
  shortcuts: Link[] = [
    { title: "YouTube", url: "https://www.youtube.com/" },
    { title: "Telegram", url: "https://web.telegram.org/" },
    { title: "Roblox", url: "https://www.roblox.com/" },
    { title: "Шахматы", url: "https://www.chess.com/" },
  ];
  pixelShortcuts = this.shortcuts.map((link) => ({ ...link }));
  transfers: Transfer[] = [];
  grants: Record<string, string[]> = {};
  siteZoom: Record<string, number> = {};
  // Sites the user asked to protect from a replaced certificate.
  guarded: Guarded = {};
  // Which sign-ins are in the vault and which sites must not be asked about.
  logins = loginMemory(undefined);
  windows: SavedSpace[] = [];
  private readonly storage: Storage;
  private dirty = new Set<string>();
  private pending = Promise.resolve();
  private timer?: NodeJS.Timeout;
  constructor(
    private file?: string,
    private key?: Uint8Array,
  ) {
    this.storage = new Storage(key);
  }
  recovered = false;
  async load() {
    if (!this.file) return;
    const { data, recovered } = await this.storage.load(this.file);
    this.recovered = recovered;
    if (!data) return;
    this.fill(data);
    if (data.storage !== layout(this.key) || recovered) await this.flush();
  }
  // Takes only what passes the checks: the file may come from anywhere.
  fill(data: clean.SavedProfile) {
    this.networkProfiles = profilesFrom(data.networkProfiles);
    if (Array.isArray(data.addons))
      this.addons = data.addons.filter(validRecord);
    // A profile created before Welcome belongs to a returning user.
    this.welcomeStep =
      typeof data.welcomeStep === "number" &&
      Number.isInteger(data.welcomeStep) &&
      data.welcomeStep >= 0 &&
      data.welcomeStep <= 6
        ? data.welcomeStep
        : null;
    for (const [k, v] of Object.entries(data.settings))
      change(this.settings, k, v);
    // Before 0.1.7 only the user could turn it on.
    if (data.settings.dnsChosen === undefined)
      this.settings.dnsChosen = this.settings.secureDns;
    if (typeof data.settings.directory === "string")
      this.settings.directory = data.settings.directory;
    for (const k of ["history", "bookmarks", "shortcuts"] as const)
      if (Array.isArray(data[k])) this[k] = clean.links(data[k]);
    this.history = this.history
      .filter((item) => restorable(item.url, true))
      .slice(0, 2000);
    for (const link of this.history)
      link.title = pageTitle(link.url, link.title);
    for (const [key, value] of Object.entries(data.studio || {}))
      changeHome(this.studio, key, value);
    this.icons = clean.icons(data.icons);
    this.windows = this.settings.restore
      ? sessionSnapshot(clean.windows(data.windows), this.settings.saveHistory)
      : [];
    this.grants = clean.grants(data.grants);
    Object.assign(this.guarded, clean.guarded(data.guarded));
    Object.assign(this.logins, loginMemory(data.logins));
    for (const [origin, percent] of Object.entries(data.siteZoom ?? {}).slice(
      -300,
    )) {
      if (
        web(origin) &&
        origin === new URL(origin).origin &&
        typeof percent === "number" &&
        Number.isInteger(percent) &&
        percent >= 50 &&
        percent <= 300
      )
        this.siteZoom[origin] = percent;
    }
    this.transfers = clean.transfers(data.transfers);
  }
  setResting(value: boolean) {
    this.storage.setResting(value);
  }
  schedule(scope?: string) {
    if (scope) this.dirty.add(scope);
    if (this.file && !this.timer)
      this.timer = setTimeout(() => {
        void this.flush(false);
      }, 600);
  }
  flush(all = true) {
    clearTimeout(this.timer);
    this.timer = undefined;
    const file = this.file;
    if (file) {
      if (all) {
        this.dirty.add("history");
        this.dirty.add("downloads");
      }
      const writing = this.pending.then(async () => {
        const delta = this.dirty;
        this.dirty = new Set();
        try {
          await this.storage.write(file, this, delta);
        } catch (err) {
          for (const key of delta) this.dirty.add(key);
          throw err;
        }
      });
      this.pending = writing.catch((e) => {
        console.error("Profile save failed", e);
      });
      return writing;
    }
    return this.pending;
  }
}
