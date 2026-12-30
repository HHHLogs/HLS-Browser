const { app, BrowserWindow, webContents } = require("electron");
const { setTimeout: pause } = require("node:timers/promises");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const root = process.argv[2];
const user = join(root, "profile");
const reopen = process.argv[3] === "reopen";
if (!reopen) require("node:fs").mkdirSync(user);
app.setPath("userData", user);
app.setPath("sessionData", user);
app.getPreferredSystemLanguages = () => ["ru-RU"];
if (!reopen)
  writeFileSync(
    join(user, "profile.json"),
    JSON.stringify({
      welcomeStep: null,
      settings: {
        restore: false,
        turboMode: true,
        adblock: true,
        checkUpdates: false,
      },
    }),
  );
const server = require("node:https").createServer(
  {
    cert: readFileSync(join(root, "test.pem")),
    key: readFileSync(join(root, "test.key")),
  },
  (req, res) => {
    res.setHeader("Content-Type", "text/html;charset=utf-8");
    res.end("<!doctype html><title>Fixture</title><main></main>");
  },
);
require("../dist/main");
async function until(name, fn) {
  for (let n = 0; n < 160; n++) {
    const result = await fn();
    if (result) return result;
    await pause(50);
  }
  throw Error("Timeout " + name);
}
async function run() {
  await app.whenReady();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = "https://127.0.0.1:" + server.address().port;
  const win = await until("window", () => BrowserWindow.getAllWindows()[0]);
  const ui = (code) => win.webContents.executeJavaScript(code, true);
  const send = (...args) =>
    ui("window.hls.send(..." + JSON.stringify(args) + ")");
  const wait = (code) => until(code, () => ui(code));

  const tool = async () => {
    await send("tool", "vault");
    await wait('!!$("#feature")');
  };
  const close = async () => {
    await send("toolClose");
    await wait('!$("#feature")');
  };
  const shot = async (name) => {
    if (process.env.HLS_SHOTS) await pause(300);
    if (process.env.HLS_SHOTS)
      writeFileSync(
        join(process.env.HLS_SHOTS, name + ".png"),
        (await win.webContents.capturePage()).toPNG(),
      );
  };
  const button = (text) =>
    ui(
      '[...document.querySelectorAll("#feature button")].find(b=>b.innerText.trim()===' +
        JSON.stringify(text) +
        ").click()",
    );
  await wait('typeof state!=="undefined"&&!!$(".start")');
  assert(await ui("state.settings.turboMode&&state.settings.adblock"));
  if (reopen) {
    await send("toggleNight");
    await wait('document.documentElement.dataset.theme==="night"');
    await tool();
    await send("vault", "unlock", "local-test-master-password");
    await wait('document.querySelectorAll(".vault-entry").length===2');
    await button("HLS Autofill");
    assert(
      await ui(
        '$("#feature input[type=checkbox]").checked&&$("#feature").innerText.includes("+10000000000")',
      ),
    );
    await shot("night");
    await close();
    await ui('$(".logo").click()');
    await wait("state.pixel&&!pixelSwitch.pending");
    await tool();
    await send("vault", "unlock", "local-test-master-password");
    await wait('!!$(".vault-results")');
    assert(
      await ui(
        '!$(".vault-entry")&&!$("#feature").innerText.includes("HLS Autofill")',
      ),
    );
    await shot("pixel");
    console.log("PASS restart, Night preferences, private Pixel isolation");
    return app.exit(0);
  }
  await send("go", origin + "/");
  const w = await until("HTTPS fixture", () =>
    webContents
      .getAllWebContents()
      .find((w) => w.getURL() === origin + "/" && !w.isLoading()),
  );
  const js = (code) => w.executeJavaScript(code, true);
  assert.equal(await js("document.title"), "Fixture");
  assert.equal(await js("typeof window.hls"), "undefined");
  if (process.env.HLS_SHOTS) await pause(5000);
  await tool();
  await send("vault", "create", "local-test-master-password");
  await wait('!!$(".vault-results")');
  await button("HLS Autofill");
  await ui('$("#feature input[type=checkbox]").click()');
  await shot("preferences");
  await button("Сохранить настройки");
  await wait('!!$(".vault-results")');
  const item = {
    login: "person@example.test",
    origin,
    secret: "test-only-fixture-1",
  };
  await send("vault", "save", item);
  await wait('!!$(".vault-entry")');
  await shot("accounts");
  await ui(`$(".vault-entry [aria-label='Показать пароль']").click()`);
  await ui(
    '$(".vault-entry input").value="local-test-master-password";$(".vault-entry form").requestSubmit()',
  );
  await wait('$(".vault-mask").textContent==="test-only-fixture-1"');
  await ui(`$(".vault-entry [aria-label='Показать пароль']").click()`);
  assert.equal(await ui('$(".vault-mask").textContent'), "••••••••");
  console.log("PASS credential display after master confirmation, re-mask");
  await close();
  async function form(content) {
    await js(
      'document.querySelector("main").innerHTML=' +
        JSON.stringify(
          '<form method="post">' + content + "<button>Go</button></form>",
        ) +
        ";document.forms[0].onsubmit=e=>{e.preventDefault();e.target.remove()};void 0",
    );
  }
  async function click(selector) {
    win.focus();
    w.focus();
    await pause(120);
    const pos = await js(
      "(()=>{const r=document.querySelector(" +
        JSON.stringify(selector) +
        ").getBoundingClientRect();return {x:Math.round(r.left+10),y:Math.round(r.top+8)}})()",
    );
    for (const type of ["mouseDown", "mouseUp"])
      w.sendInputEvent({ ...pos, type, button: "left", clickCount: 1 });
  }
  const pick = async (text) => {
    const menu = await until("menu " + text, async () => {
      const m = webContents
        .getAllWebContents()
        .find((w) => w.getURL().endsWith("/menu.html"));
      return (
        m &&
        (await m.executeJavaScript(
          "document.body.innerText.includes(" + JSON.stringify(text) + ")",
        )) &&
        m
      );
    });
    await menu.executeJavaScript(
      '[...document.querySelectorAll("button")].find(b=>b.innerText.includes(' +
        JSON.stringify(text) +
        ")).click()",
    );
  };
  const login = "<input type=email><input type=password>";
  await form(login);
  await click("input");
  await until("automatic login", () =>
    js('document.forms[0].elements[1].value==="test-only-fixture-1"'),
  );
  assert.equal(await js("document.forms[0].elements[0].value"), item.login);
  console.log("PASS single account, dynamic HTTPS form, no auto-submit");
  await tool();
  await wait('!!$(".vault-entry")');
  await send("vault", "save", {
    origin,
    login: "second",
    secret: "second-only-fixture",
  });
  await wait('document.querySelectorAll(".vault-entry").length===2');
  await close();
  await form(login);
  await click("input");
  await pick("second");
  await until("account", () =>
    js('document.forms[0].elements[1].value==="second-only-fixture"'),
  );
  await form(
    '<input autocomplete="given-name"><input type="tel"><input type=email style="opacity:0">',
  );
  await js(
    'document.querySelector("input").value="Test";document.querySelector("input[type=tel]").value="+10000000000"',
  );
  await click("button");
  await wait('!$("#offer").hidden&&$("#offer").innerText.includes("контакт")');
  await ui('$("#offer [data-action=offerSave]").click()');
  await wait('$("#feature")?.innerText.includes("Профиль сохранён")');
  await close();
  await form(
    '<input autocomplete="given-name"><input type="tel"><input type=tel style="opacity:0">',
  );
  await click("input");
  await pick("Test");
  await until("phone", () =>
    js('document.forms[0].elements[1].value==="+10000000000"'),
  );
  assert.equal(await js("document.forms[0].elements[2].value"), "");
  console.log(
    "PASS multiple accounts and contact consent, hidden field skipped",
  );
  await form(
    "<input type=password autocomplete=current-password><input type=password autocomplete=new-password><input type=password autocomplete=new-password>",
  );
  await js('document.querySelector("input").value="second-only-fixture"');
  await click("input:nth-child(2)");
  await pick("Создать надёжный пароль");
  await until("generation", () =>
    js("document.forms[0].elements[1].value.length===24"),
  );
  assert(
    await js(
      "document.forms[0].elements[1].value===document.forms[0].elements[2].value",
    ),
  );
  await click("button");
  await wait(
    '!$("#offer").hidden&&$("#offer").innerText.includes("Обновить сохранённый пароль")',
  );
  await ui('$("#offer [data-action=offerSave]").click()');
  await wait('$("#feature")?.innerText.includes("Пароль сохранён")');
  assert.equal(await ui('document.querySelectorAll(".vault-entry").length'), 2);
  await close();
  console.log("PASS password generation and update without duplicate");
  await form("<input autocomplete=username>");
  await js('document.querySelector("input").value="multi-step"');
  await click("button");
  await pause(100);
  await form("<input type=password>");
  await js('document.querySelector("input").value="only-fixture-multi"');
  await click("button");
  await wait(
    '!$("#offer").hidden&&$("#offer").innerText.includes("multi-step")',
  );
  await shot("offer");
  await send("offerLater");
  await form(login);
  await js('document.forms[0].action="https://example.invalid/"');
  await click("input");
  await pause(300);
  assert(
    await js(
      'Array.from(document.querySelectorAll("input")).every(n=>!n.value)',
    ),
  );
  assert(!(await ui('JSON.stringify(state).includes("test-only-fixture")')));
  console.log("PASS two-step login and foreign form rejection");
  await form(
    '<input type="tel"><input type="password" autocomplete="new-password"><input type="password" autocomplete="new-password">',
  );
  await js('document.querySelector("input").value="+12223334444"');
  await click("input:nth-child(2)");
  await pick("Создать надёжный пароль");
  await until("registration", () =>
    js("document.forms[0].elements[1].value.length===24"),
  );
  await click("button");
  await wait(
    '!$("#offer").hidden&&$("#offer").innerText.includes("+12223334444")',
  );
  await send("offerLater");
  await wait('$("#offer").hidden');
  await form(
    '<input type=email><input type=password autocomplete="one-time-code">',
  );
  await js(
    'document.forms[0].elements[0].value="example@test.invalid";document.forms[0].elements[1].value="12345678"',
  );
  await click("button");
  await pause(1650);
  assert(await ui('$("#offer").hidden'));
  await form(login);
  await js(
    'document.forms[0].elements[0].value="new@test.invalid";document.forms[0].elements[1].value="failed-test-only";document.forms[0].onsubmit=e=>{e.preventDefault();e.target.replaceWith(Object.assign(document.createElement("div"),{role:"alert",innerText:"Invalid password"}))};void 0',
  );
  await click("button");
  await pause(1750);
  assert(await ui('$("#offer").hidden'));
  console.log("PASS phone registration, OTP exclusion, failed sign-in");
  app.exit(0);
}
run().catch((error) => {
  console.error(error);
  app.exit(1);
});
