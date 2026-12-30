const { app, BrowserWindow } = require("electron");
const { setTimeout: wait } = require("node:timers/promises");
const [root, phase] = process.argv.slice(2);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["en-US"];
// Remote desktop asks Windows programs not to animate; ambient effects are tested.
app.commandLine.appendSwitch("force-prefers-no-reduced-motion");
require("../dist/main");
async function test() {
  while (!BrowserWindow.getAllWindows().length) await wait(30);
  const win = BrowserWindow.getAllWindows()[0];
  win.webContents.on("console-message", (d) => {
    if (d.level === "error") console.error(d.message);
  });
  const ui = (code) => win.webContents.executeJavaScript(code, true);
  const click = (sel) =>
    ui("document.querySelector(" + JSON.stringify(sel) + ").click()");
  async function check(label, condition) {
    for (let i = 0; i < 130; i++) {
      if (await ui(condition)) {
        console.log("PASS", label);
        return;
      }
      await wait(50);
    }
    throw Error(label + " — " + condition);
  }
  if (phase === "studio") {
    await check("wizard", '!!document.querySelector("[data-move=skip]")');
    await click("[data-move=skip]");
    await check("Standard ambient", '!!document.querySelector(".ambient")');
    await check(
      "welcome animation ended",
      '!document.getAnimations().some(a=>a.effect.target===$("header")) && !$("#welcome").open',
    );
    await wait(350);
    await ui(
      '$("#new").dispatchEvent(new PointerEvent("pointerover",{bubbles:true}))',
    );
    await check(
      "custom tooltip",
      '!!$("#hls-tip:popover-open svg") && !$("#new").title && $("#hls-tip").textContent.includes("New tab")',
    );
    await click("#turbo");
    await check(
      "Turbo cleanup",
      'effects.turbo && !ambient.frame && !ambient.engine && !$(".ambient") && !document.getAnimations().length',
    );
    await click("#studio");
    await check("Studio panel", '!!$("#drawer .studio-controls")');
    for (const name of [
      "notes",
      "clock",
      "tasks",
      "calendar",
      "bookmarks",
      "recent",
    ]) {
      await click("[data-name=" + name + "] button");
      await check("add " + name, '!!$("[data-module=' + name + ']")');
    }
    win.setContentSize(740, 490);
    await check(
      "narrow editor has no overlapping module rows",
      `innerWidth===740 && Array.from(document.querySelectorAll(".modules > [data-module]")).every((block,i,all)=>!i||all[i-1].getBoundingClientRect().bottom<=block.getBoundingClientRect().top)`,
    );
    win.setContentSize(1260, 820);
    await ui(`const moduleTransfer=new DataTransfer()
 $("[data-module=notes]").dispatchEvent(new DragEvent("dragstart",{dataTransfer:moduleTransfer}))
 $("[data-module=logo]").dispatchEvent(new DragEvent("drop",{dataTransfer:moduleTransfer}))`);
    await check(
      "reorder modules",
      '$(".modules").firstElementChild.dataset.module==="notes"',
    );
    await click("[data-name=logo] button:nth-of-type(4)");
    await check("hide logo", '!$("[data-module=logo]")');
    await click("[data-name=notes] button:nth-of-type(3)");
    await check("resize notes", '!!$("[data-module=notes].wide")');
    await ui(`new Promise(resolve=>{const c=document.createElement("canvas")
 c.toBlob(b=>uploadImage(new File([b],"test.png",{type:"image/png"})).then(resolve))})`);
    await check(
      "custom image",
      'homeData.config.wallpaper==="custom" && getComputedStyle($(".start"),"::before").backgroundImage.includes("data:image/webp")',
    );
    await ui('uploadImage(new File(["text"],"test.txt",{type:"text/plain"}))');
    await check(
      "invalid wallpaper dialog",
      '!!$("#confirm[open]") && $("#confirm").textContent.includes("PNG")',
    );
    await click("#confirm .primary");
    await check("error dismissed", '!$("#confirm")');
    await click(".drawer-close");
    await ui(
      `$("textarea").value="Offline";$("textarea").dispatchEvent(new Event("input"));$(".home-card form input").value="Task";$(".home-card form").requestSubmit()`,
    );
    await check("add task", '!!$(".task input")');
    await click(".task input");
    await check("complete task", "homeData.config.tasks[0].done");
    await click("#night");
    await check(
      "Turbo Night without background",
      'document.documentElement.dataset.theme==="night"&&!$("#night-fx") && !$(".ambient") && getComputedStyle($(".start"),"::before").backgroundImage==="none"',
    );
    await click("#turbo");
    await check(
      "Night ambient restored",
      "ambient.engine instanceof NightAmbientEngine && !ambient.trail",
    );
    await click("#night");
    await check("animated return", '!!$("#night-fx")');
    await click("#turbo");
    await check(
      "interrupt transition",
      '!$("#night-fx") && !$(".ambient") && document.documentElement.dataset.theme==="dark" && effects.turbo',
    );
    await click("#new");
    await check(
      "new home tab",
      'state.tabs.length===2 && $("textarea")?.value==="Offline"',
    );
    // Otherwise the window goes to the tray without a question.
    await ui('window.hls.send("setting","closeToTray",false)');
    await check("tray switched off", "state.settings.closeToTray===false");
    win.close();
    await check(
      "close confirmation",
      '!!$("#confirm[open]") && document.activeElement=== $("#confirm button")',
    );
    for (const type of ["keyDown", "keyUp"])
      win.webContents.sendInputEvent({ type, keyCode: "Escape" });
    await check(
      "Escape cancels close",
      '!$("#confirm")&&state.tabs.length===2',
    );
  } else {
    await check(
      "restored Studio, tasks and Turbo",
      '!!document.querySelector(".task input:checked") && $("textarea").value==="Offline" && $(".modules").firstElementChild.dataset.module==="notes" && effects.turbo && !$(".ambient") && !$("#welcome").open && getComputedStyle($(".start"),"::before").backgroundImage.includes("data:image/webp")',
    );
    await click(".task button");
    await check("remove task", '!$(".task")');
    await click("#studio");
    await check("reopen settings", '!!$(".studio-controls .primary")');
    await click(".studio-controls .primary");
    await check(
      "default layout",
      '!!$(".start:not(.custom)") && homeData.config.notes==="Offline" && homeData.config.wallpaper==="auto"',
    );
  }
}
app
  .whenReady()
  .then(test)
  .then(() => app.quit())
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
