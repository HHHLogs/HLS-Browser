const { app, session, BrowserWindow, powerMonitor } = require("electron");
const { setTimeout: pause } = require("node:timers/promises");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { savedText } = require("./saved-profile.cjs");
const { join } = require("node:path");
const [root, phase] = process.argv.slice(2);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
app.commandLine.appendSwitch("force-prefers-reduced-motion");
const original = app.configureHostResolver.bind(app),
  applied = [];
app.configureHostResolver = (options) => {
  original(options);
  applied.push(options);
};
// Record registrations while retaining the real Chromium listener. Electron
// only honors the last handler per WebRequest event.
const registrations = [];
app.whenReady().then(() => {
  const wr = session.fromPartition("persist:hls").webRequest;
  const register = wr.onBeforeRequest.bind(wr);
  wr.onBeforeRequest = (filter, callback) => {
    registrations.push({ filter, callback });
    return register(filter, callback);
  };
});
require("../dist/main");
const { observePlayback } = require("../dist/service-metrics");
let visits = 0,
  outage = true;
const server = require("node:http").createServer((req, res) => {
  if (req.url === "/retry") {
    if (outage) {
      req.socket.resetAndDestroy();
      return;
    }
    visits++;
  }
  res.setHeader("Content-Type", "text/html");
  res.end("<title>Recovered</title><video></video>");
});
async function run() {
  while (!BrowserWindow.getAllWindows().length) await pause(35);
  const win = BrowserWindow.getAllWindows()[0],
    ui = (code) => win.webContents.executeJavaScript(code, true);
  const click = (s) =>
    ui("document.querySelector(" + JSON.stringify(s) + ").click()");
  async function wait(label, code) {
    for (let i = 0; i < 145; i++) {
      if (await ui(code)) {
        console.log("PASS", label);
        return;
      }
      await pause(50);
    }
    throw Error(label);
  }
  if (phase === "connectRestart") {
    await wait("settings restored", '!!document.querySelector(".connect")');
    assert.equal(applied[0].secureDnsMode, "secure");
    assert.deepEqual(applied[0].secureDnsServers, [
      "https://dns.quad9.net/dns-query",
    ]);
    assert.equal(await ui('$("#setting-autoRecover").checked'), false);
    const profile = savedText(root);
    assert(!/checkedAt|wsOpened|connectResults|do-not-record/.test(profile));
    await click("#setting-secureDns");
    await wait("disable strict DNS", "!state.connect.secureDns");
    assert.equal(applied.at(-1).secureDnsMode, "off");
    return;
  }
  await wait("welcome", '!!document.querySelector("[data-move=skip]")');
  await click("[data-move=skip]");
  await wait("welcome closed", '!$("#welcome").open');
  const capture = async (name) => {
    if (!process.env.HLS_CONNECT_CAPTURES) return;
    await pause(400);
    fs.writeFileSync(
      join(process.env.HLS_CONNECT_CAPTURES, name + ".png"),
      (await win.capturePage()).toPNG(),
    );
  };
  await click("#smart-connect");
  await wait(
    "quick panel without new tab",
    'drawer.key==="smart"&&!!$("#smart-auto")&&state.tabs.length===1',
  );
  await capture("standard");
  assert.equal(await ui("streamLabel({loadMs:60})"), "Не проверено");
  assert.equal(
    await ui("streamLabel({loadMs:60,player:true,mediaError:2})"),
    "Страница доступна, видеопоток недоступен",
  );
  assert.equal(
    await ui(
      "streamLabel({player:true,playing:true,activeMs:30000,frames:400,dropped:1,ready:4,ahead:2})",
    ),
    "Стабильное воспроизведение",
  );
  assert.equal(
    await ui("smartPhase({...state.connect,checkedAt:Date.now()-610000})"),
    "Данные устарели",
  );
  console.log("PASS page, stream and stale data are distinct");
  await ui(
    'send("setting","smartAuto",1);send("setting","dnsBackup","https://bad.invalid");send("connectCheck","https://bad.invalid")',
  );
  await pause(120);
  assert(
    await ui(
      "!state.settings.smartAuto&&!state.settings.dnsBackup&&!state.connect.checkedAt",
    ),
  );
  await click("#smart-connect");
  await ui('send("toggleNight")');
  await wait(
    "night palette",
    'document.documentElement.dataset.theme==="night"',
  );
  await click("#smart-connect");
  await wait("night panel", 'drawer.key==="smart"');
  await capture("night");
  await click("#smart-connect");
  await ui('send("toggleNight");$(".logo").click()');
  await wait("private mode", "state.pixel&&!pixelSwitch.pending");
  await click("#smart-connect");
  await wait(
    "private quick panel",
    'drawer.key==="smart"&&state.connect.profiles.length===0',
  );
  await capture("pixel");
  await click(".smart-details");
  await wait(
    "private read-only DoH",
    'drawer.key==="smartDetails"&&!$("#setting-dnsBackup")',
  );
  await ui(
    'send("setting","dnsBackup","Quad9");send("setting","videoDiagnostics",true)',
  );
  await wait(
    "temporary video consent",
    "state.settings.videoDiagnostics&&!state.settings.dnsBackup",
  );
  await ui('$(".logo").click()');
  await wait(
    "isolation",
    "!state.pixel&&!pixelSwitch.pending&&!state.settings.videoDiagnostics",
  );
  const s = session.fromPartition("persist:hls");
  assert.equal(registrations.length, 1);
  const rule = registrations[0];
  assert.deepEqual(rule.filter.urls, ["<all_urls>"]);
  const decide = (url, resourceType) => {
    let decision;
    rule.callback(
      {
        url,
        resourceType,
        method: "GET",
        initiatorOrigin: "https://a.example",
      },
      (value) => (decision = value),
    );
    return !!decision.cancel;
  };
  for (const host of ["ad.doubleclick.net", "www.googletagmanager.com"]) {
    assert.equal(decide("https://" + host + "/x", "script"), true);
    assert.equal(decide("https://" + host + "/x", "mainFrame"), false);
  }
  assert.equal(decide("https://cdn.example/x", "script"), false);
  // The one listener also keeps sites away from this computer.
  assert.equal(decide("http://127.0.0.1:9/x", "xhr"), true);
  console.log("PASS Connect preserves AdBlock and main-frame exception");
  const requests = [];
  s.resolveHost = async (host, options) => {
    requests.push(host);
    return { endpoints: [{}] };
  };
  s.fetch = async (url, options) => {
    requests.push(url);
    await pause(140);
    if (url.includes("telegram"))
      throw Error("net::ERR_TUNNEL_CONNECTION_FAILED do-not-record");
    return new Response(null, { status: 204 });
  };
  const normalFetch = s.fetch;
  s.fetch = async () => new Response(null, { status: 200 });
  await click("#smart-connect");
  await wait(
    "quick panel reopened",
    'drawer.key==="smart"&&!!$("#smart-auto")',
  );
  await click("#smart-auto");
  await wait(
    "automatic profile",
    'state.connect.phase==="Connected"&&state.connect.profiles.length===1',
  );
  await click(".smart-details");
  await wait(
    "quick settings in drawer",
    'drawer.key==="smartDetails"&&!!$("#setting-smartAuto")',
  );
  // Use Chromium's real process-wide configuration, but deterministic
  // probes. Only the candidate policy can resolve the fixture hosts.
  const previousResolve = s.resolveHost,
    previousProxy = s.resolveProxy;
  s.resolveProxy = async () => "DIRECT";
  const candidate = () =>
    applied.at(-1).secureDnsServers?.[0] === "https://dns.quad9.net/dns-query";
  s.resolveHost = async () => {
    if (!candidate()) throw Error("net::ERR_NAME_NOT_RESOLVED");
    return { endpoints: [{}] };
  };
  let answers = 0;
  s.fetch = async (url, options) => {
    if (options.method === "POST") {
      assert.equal(url, "https://dns.quad9.net/dns-query");
      answers++;
      return new Response(
        Buffer.from(
          "000081800001000100000000076578616d706c6503636f6d0000010001c00c000100010000003c00045db8d822",
          "hex",
        ),
        { headers: { "content-type": "application/dns-message" } },
      );
    }
    if (!candidate()) throw Error("net::ERR_NAME_NOT_RESOLVED");
    return new Response(null, { status: 200 });
  };
  await click("#setting-secureDns");
  await wait("strict primary", "state.connect.secureDns");
  await ui(
    '(()=>{const p=$("#setting-dnsBackup");p.value="Quad9";p.dispatchEvent(new Event("change"))})()',
  );
  await wait(
    "verified strict DNS switch",
    'state.connect.reason==="switched"&&state.connect.dnsProvider==="Quad9"&&$("#setting-dnsBackup").value==="Cloudflare"',
  );
  assert.equal(answers, 2);
  assert(candidate() && applied.at(-1).secureDnsMode === "secure");
  s.resolveHost = previousResolve;
  s.resolveProxy = previousProxy;
  await click("#setting-smartAuto");
  await wait("auto disabled", "!state.settings.smartAuto");
  await click("#setting-secureDns");
  await wait("strict policy reset by user", "!state.connect.secureDns");
  await ui('send("setting","dnsProvider","Cloudflare")');
  await wait(
    "primary cannot be backup",
    'state.connect.dnsProvider==="Cloudflare"&&!state.connect.dnsBackup',
  );
  await click(".reset-profiles");
  await wait("reset profiles", "!state.connect.profiles.length");
  await click("#setting-connectEnabled");
  await wait(
    "diagnostics off",
    '!state.connect.enabled&&$(".connect-check").disabled',
  );
  await click("#setting-connectEnabled");
  await wait("diagnostics on", "state.connect.enabled");
  await ui('send("setting","turboMode",true)');
  await wait("Turbo", "state.settings.turboMode");
  await click("#smart-connect");
  await wait("closed", "!drawer.key");
  await click("#smart-connect");
  await wait(
    "no Turbo poll",
    'drawer.key==="smart"&&sampleTimer===undefined&&!$("#drawer").getAnimations({subtree:true}).length',
  );
  await click("#smart-connect");
  await ui('send("setting","turboMode",false)');
  requests.length = 0;
  const probes = [];
  s.fetch = async (url, options) => {
    probes.push(url);
    await pause(35);
    if (url.includes("quad9.net"))
      return new Response(
        Buffer.from(
          "000081800001000100000000076578616d706c6503636f6d0000010001c00c000100010000003c00045db8d822",
          "hex",
        ),
        { headers: { "Content-Type": "application/dns-message" } },
      );
    return new Response("not DNS");
  };
  await click("#rail [data-action=connect]");
  await wait(
    "island Connect without a new tab",
    'drawer.key==="connect" && state.tabs.length===1 && $("#drawer #setting-dnsProvider")?.length===27',
  );
  assert.equal(probes.length, 0);
  if (process.env.HLS_SITE_CAPTURES) {
    await pause(350);
    fs.writeFileSync(
      join(process.env.HLS_SITE_CAPTURES, "island-connect.png"),
      (await win.capturePage()).toPNG(),
    );
  }
  await click("#drawer .dns-check");
  await wait("start resolver test", "state.connect.checks?.running");
  await wait(
    "fastest valid reply first",
    '!state.connect.checks.running && $("#drawer #setting-dnsProvider").options[0].value==="Quad9" && $("#drawer .provider-picker").textContent.includes("1 / 27")',
  );
  assert.equal(probes.length, 27);
  assert.equal(await ui("state.connect.dnsProvider"), "Cloudflare");
  await ui(
    '(()=>{const s=$("#drawer #setting-dnsProvider");s.value="AdGuard DNS";s.dispatchEvent(new Event("change"))})()',
  );
  await wait(
    "island can change provider",
    'state.connect.dnsProvider==="AdGuard DNS" && !state.connect.secureDns',
  );
  await click("#drawer .drawer-close");
  await wait("island dismissed", '$("#drawer").hidden');
  s.fetch = normalFetch;
  await ui('send("connectSettings")');
  await wait(
    "HLS Connect scroll and focus",
    'document.activeElement?.classList.contains("connect-check")',
  );
  assert.equal(requests.length, 0);
  await click(".connect-check");
  await wait("manual diagnostic busy", '$(".connect-check").disabled');
  await wait(
    "HTTPS and proxy separated",
    '$(".connect").textContent.includes("HTTP 204") && $(".connect").textContent.includes("Ошибка прокси")',
  );
  assert(!(await ui('$(".connect").textContent.includes("do-not-record")')));
  assert.equal(requests.length, 4);
  await click(".connect-read");
  await wait(
    "no tracked tabs",
    '$(".connect-samples").textContent.includes("Нет загруженных")',
  );
  await ui('send("networkSignal","offline")');
  await wait(
    "offline, observations expired",
    "!state.connect.online&&!state.connect.checkedAt",
  );
  await ui('send("networkSignal","online")');
  await wait("link restored", "state.connect.online");
  powerMonitor.emit("suspend");
  await wait("sleep", "!state.connect.online");
  powerMonitor.emit("resume");
  await wait("awake", "state.connect.online");
  await ui('send("setting","dnsProvider","Quad9")');
  await wait("choose provider", 'state.connect.dnsProvider==="Quad9"');
  await click("#setting-secureDns");
  await wait(
    "strict DoH",
    'state.connect.secureDns && $("#setting-secureDns").checked',
  );
  assert.equal(applied.at(-1).secureDnsMode, "secure");
  assert(!applied.some((o) => o.secureDnsMode === "automatic"));
  if (process.env.HLS_SITE_CAPTURES) {
    await ui('send("connectSettings")');
    await pause(300);
    fs.writeFileSync(
      join(process.env.HLS_SITE_CAPTURES, "hls-connect.png"),
      (await win.capturePage()).toPNG(),
    );
  }
  await ui('$(".logo").click()');
  await wait("private pixel", "state.pixel&&!pixelSwitch.pending");
  await ui('send("connectSettings")');
  await wait(
    "DNS read only in private space",
    '!!$(".connect")&&!$("#setting-secureDns") && !state.connect.checkedAt',
  );
  await ui('send("setting","secureDns",false);$(".logo").click()');
  await wait(
    "unchanged policy",
    "!state.pixel&&!pixelSwitch.pending&&state.connect.secureDns",
  );
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + server.address().port + "/retry";
  await ui('send("new")');
  await ui('send("networkSignal","offline")');
  await ui('send("go",' + JSON.stringify(url) + ")");
  await wait("transient navigation error", "!!current.error");
  assert((await ui("current.error")).includes("ERR_CONNECTION_RESET"));
  outage = false;
  await ui('send("networkSignal","online")');
  await wait(
    "page recovered",
    '!current.error&&current.title==="Recovered"&&!current.loading',
  );
  assert.equal(visits, 1);
  const page = win.contentView.children[0].webContents;
  const result = await page.executeJavaScriptInIsolatedWorld(1208, [
    {
      code:
        "(" +
        observePlayback.toString() +
        ")();" +
        '(()=>{const v=document.querySelector("video");Object.defineProperty(v,"paused",{value:false});for(const event of ["play","playing","waiting","waiting","playing"])v.dispatchEvent(new Event(event));return globalThis.hlsPlayback()})()',
    },
  ]);
  assert.equal(result.stops, 1);
  assert(result.firstMs >= 0);
  assert.equal(
    await page.executeJavaScript("typeof window.hlsPlayback"),
    "undefined",
  );
  console.log("PASS isolated playback events");
  // Chromium records a local VP8 clip from a canvas, then decodes it through
  // HTMLVideoElement. No microphone, camera, remote content or hidden window.
  const decoded = await page.executeJavaScriptInIsolatedWorld(1208, [
    {
      code: `
    (async()=>{
      const v=document.createElement("video");
      document.body.prepend(v); v.muted=true;
      const c=document.createElement("canvas");c.width=320;c.height=180;
      const ctx=c.getContext("2d");
      const stream=c.captureStream(24),rec=new MediaRecorder(stream,{mimeType:"video/webm;codecs=vp8"});
      const clip=new Promise(resolve=>rec.ondataavailable=e=>resolve(e.data));
      rec.start();
      for(let i=0;i<18;i++){
        ctx.fillStyle=i%2?"#001529":"#063962";ctx.fillRect(0,0,320,180);
        await new Promise(r=>setTimeout(r,55));
      }
      rec.stop();
      const url=URL.createObjectURL(await clip);
      stream.getTracks().forEach(t=>t.stop());
      v.src=url;await v.play();
      await new Promise(r=>setTimeout(r,260));
      const stats=globalThis.hlsPlayback();
      globalThis.hlsStop(); v.pause();v.remove(); URL.revokeObjectURL(url);
      return {...stats,detached:!globalThis.hlsPlayback};
    })().catch(e=>({failed:e.name+": "+e.message+", "+document.visibilityState}))
  `,
    },
  ]);
  // A DOM error loses its text on the way here, so the page names it itself.
  assert.equal(decoded.failed, undefined);
  assert.equal(decoded.width, 320);
  assert.equal(decoded.height, 180);
  assert(
    decoded.detached &&
      decoded.frames > 0 &&
      decoded.ready >= 2 &&
      decoded.firstMs >= 0,
  );
  assert.equal(await page.executeJavaScript("typeof window.hls"), "undefined");
  console.log(
    "PASS local VP8 decoding, observer teardown and no guest IPC",
    decoded.width,
    decoded.height,
    decoded.frames,
  );
  const invalidTls = url.replace("http:", "https:");
  await assert.rejects(
    session.defaultSession.fetch(invalidTls),
    /ERR_SSL_PROTOCOL_ERROR/,
  );
  console.log("PASS Chromium rejects invalid TLS endpoint");
  await ui('send("close")');
  await wait("back to settings", '!!$("#setting-autoRecover")');
  await click("#setting-autoRecover");
  await wait("disable automatic retry", "!state.settings.autoRecover");
  await ui('send("setting","language","en")');
  await wait(
    "English diagnostics",
    '$(".connect")?.textContent.includes("Secure DNS")',
  );
}
app
  .whenReady()
  .then(run)
  .then(() => {
    server.close();
    app.quit();
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
