const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
require.cache[require.resolve("electron")] = {
  exports: {
    app: { getAppMetrics: () => [{ pid: 3, cpu: { percentCPUUsage: 7 } }] },
  },
};
const { BrowserMenus } = require("../dist/menus");
const { MenuHost } = require("../dist/menu");
const { connectionState, readServiceTabs } = require("../dist/network-panel");

const origin = "https://shop.example";
function site(url = origin + "/a") {
  const opened = [],
    ran = [],
    sent = [];
  const page = {
    url,
    getURL: () => page.url,
    isLoadingMainFrame: () => false,
  };
  const profile = { grants: {}, settings: {}, bookmarks: [] };
  const host = {
    menus: { open: (items) => opened.push(items) },
    tabs: {
      current: page,
      active: { url, error: "", stopped: 4, blocked: "https://pop.example/x" },
      items: [],
      recentlyClosed: () => [],
      state: () => ({ zoom: 100 }),
    },
    ctx: { incognito: false, profile, update: () => ran.push(["update"]) },
    inPixel: false,
    tr: (s) => s,
    run: (...args) => ran.push(args),
    send: (...args) => sent.push(args),
  };
  return {
    menus: new BrowserMenus(host),
    host,
    page,
    profile,
    opened,
    ran,
    sent,
  };
}
const find = (items, label) => items.find((i) => i.label?.startsWith(label));

test("site permissions are switched on and off for this site only", () => {
  const { menus, profile, page, ran } = site();
  const press = (label) => find(menus.siteItems(origin), label).click();
  press("Уведомления");
  press("Геолокация");
  assert.equal(profile.grants[origin].length, 2);
  assert.equal(find(menus.siteItems(origin), "Уведомления").checked, true);
  press("Уведомления");
  press("Геолокация");
  assert.deepEqual(profile.grants, {}, "nothing is left behind");
  // The menu stayed open while the page moved to another site.
  const old = find(menus.siteItems(origin), "Камера и микрофон");
  page.url = "https://evil.example/";
  old.click();
  assert.deepEqual(profile.grants, {});
  assert.equal(ran.filter(([name]) => name === "update").length, 4);
});
test("an unprotected site gets no permissions, and the menu says why", () => {
  const { menus, profile } = site("http://shop.example/");
  const items = menus.siteItems("http://shop.example");
  assert(find(items, "Не защищено"));
  assert.equal(find(items, "Центр безопасности"), undefined);
  for (const label of [
    "Уведомления",
    "Доступ к программам",
    "Разрешить рекламу",
  ]) {
    const item = find(items, label);
    assert.equal(item.enabled, false);
    item.click();
  }
  assert.deepEqual(profile.grants, {});
});
test("the site menu shows what was stopped and leads to the right commands", () => {
  const { menus, host, ran } = site();
  const items = menus.siteMenu().submenu;
  assert.match(find(items, "Остановлено запросов").label, /: 4$/);
  for (const label of [
    "Центр безопасности",
    "Открыть заблокированную вкладку",
    "Удалить данные этого сайта",
    "Конфиденциальность",
    "Сбросить разрешения",
  ])
    find(items, label).click();
  assert.deepEqual(ran, [
    ["certificate", origin],
    ["openBlocked", "https://pop.example/x"],
    ["clearSite", origin],
    ["privacy"],
    ["revoke", origin],
  ]);
  host.tabs.active.error = "ERR";
  assert.deepEqual(menus.siteMenu().submenu, []);
});

function menuHost() {
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    webContents: Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      isCrashed: () => false,
      send: (_, topic, data) => sent.push([topic, data]),
    }),
  });
  const sent = [],
    now = { owner: 1, source: undefined, appearance: { theme: "dark" } };
  const host = new MenuHost(
    win,
    () => ({ ...now }),
    () => false,
  );
  return {
    host,
    win,
    sent,
    now,
    model: () => sent.findLast(([t]) => t === "menuModel")[1],
  };
}
test("the window receives labels only, and an old choice does nothing", () => {
  const { host, win, sent, now, model } = menuHost();
  const done = [];
  const items = () => [
    { label: "Да", click: () => done.push("yes") },
    { label: "Нет", enabled: false, click: () => done.push("no") },
    {
      label: "Ещё",
      submenu: [{ label: "Глубже", click: () => done.push("deep") }],
    },
  ];
  host.open([]);
  assert.equal(host.active, false);
  host.position({ x: "1", y: 2 });
  host.position(null);
  host.position({ x: 5, y: 6, right: 1 });
  host.open(items());
  assert.deepEqual(model().position, { x: 5, y: 6, right: false });
  assert(!JSON.stringify(model()).includes("click"));
  const { token, rows } = model();
  host.pick(token + 1, 0);
  host.pick(token, "0");
  host.pick(token, 1);
  assert.deepEqual(done, []);
  host.pick(token, 0);
  assert.deepEqual(done, [], "the refused row had already closed the menu");
  host.open(items());
  host.pick(model().token, rows[2].submenu[0].index);
  assert.deepEqual(done, ["deep"]);
  host.open(items());
  now.owner = 2;
  host.pick(model().token, 0);
  assert.deepEqual(done, ["deep"], "the tab under the menu has changed");
  host.open(items());
  host.sync();
  assert.equal(host.active, true);
  now.appearance = { theme: "light" };
  host.sync();
  assert.equal(host.active, false);
  host.open(items());
  win.emit("blur");
  assert.equal(sent.at(-1)[0], "menuDismiss");
});

test("a private window shows the common resolver and none of its history", () => {
  const regular = {
    profile: {
      settings: { secureDns: "strict", dnsProvider: "a", dnsBackup: "b" },
    },
    network: { smart: { trial: undefined } },
  };
  const tabs = {
    active: { url: "", page: "settings" },
    ctx: {
      incognito: false,
      network: {
        state: () => ({ online: true }),
        checks: { state: () => "checks" },
      },
    },
  };
  const usual = connectionState(tabs, "", regular, true);
  assert.equal(usual.dnsProvider, "a");
  assert.equal(usual.dnsBackup, "b");
  assert.equal(usual.checks, "checks");
  regular.network.smart.trial = "c";
  tabs.ctx.incognito = true;
  const secret = connectionState(tabs, "smart", regular, true);
  assert.equal(secret.dnsProvider, "c");
  assert.equal(secret.trial, true);
  assert.equal(secret.dnsBackup, "");
  assert.equal(secret.checks, undefined);
  assert.equal(secret.groups, undefined);
  tabs.active = { url: "https://a.example/" };
  assert.equal(connectionState(tabs, "", regular, true).checks, undefined);
});
test("measurements come from one page per service and stop with the panel", async () => {
  const page = (service) => ({
    webContents: { service, isDestroyed: () => false, getOSProcessId: () => 3 },
  });
  const items = [
    { id: 1, url: "https://www.youtube.com/watch", view: page("youtube") },
    { id: 2, url: "https://www.youtube.com/", view: page("second") },
    { id: 3, url: "https://web.telegram.org/", view: page("telegram") },
    { id: 4, url: "https://shop.example/", view: page("shop") },
  ];
  const space = {
    items,
    active: items[0],
    ctx: {
      network: {
        metrics: {
          read: async (w) => ({ service: w.service, player: true }),
        },
      },
    },
  };
  const sent = [];
  await readServiceTabs(
    space,
    () => true,
    (...args) => sent.push(args),
  );
  assert.deepEqual(sent, [
    [
      "serviceSamples",
      [
        { service: "youtube", player: true, cpu: 7 },
        { service: "telegram", player: true, cpu: undefined },
      ],
    ],
  ]);
  await readServiceTabs(
    space,
    () => false,
    (...args) => sent.push(args),
  );
  assert.equal(sent.length, 1);
});
