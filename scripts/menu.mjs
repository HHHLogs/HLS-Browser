// The menu behind run.bat. Everything the owner needs, without typed commands.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electron = path.join(root, "node_modules/electron/dist/electron.exe");
const release = path.join(root, "release/HLS Browser-win32-x64");
const program = path.join(release, "HLS Browser.exe");
const mark = path.join(root, "node_modules/.hls-menu-ready");

class Failure extends Error {}
function npm(args, explain) {
  // One fixed string: npm is a .cmd file and cannot start without a shell.
  const result = spawnSync("npm.cmd " + args, {
    cwd: root,
    stdio: "inherit",
    shell: true,
  });
  if (result.status !== 0) throw new Failure(explain);
}
function prepare() {
  const lock = readFileSync(path.join(root, "package-lock.json"), "utf8");
  if (
    existsSync(electron) &&
    existsSync(mark) &&
    readFileSync(mark, "utf8") === lock
  )
    return;
  console.log(
    "\nПервый запуск: скачиваю нужные части. Это займёт пару минут.\n",
  );
  npm(
    "ci --include=dev --no-fund --no-audit",
    "Не удалось скачать нужные части. Проверьте интернет, закройте Visual Studio и запущенный HLS, затем выберите этот пункт ещё раз.",
  );
  if (!existsSync(electron)) {
    const install = path.join(root, "node_modules/electron/install.js");
    if (existsSync(install))
      spawnSync(process.execPath, [install], { cwd: root, stdio: "inherit" });
  }
  if (!existsSync(electron))
    throw new Failure(
      "Не скачался Electron, на котором работает браузер. Он загружается с сайта github.com. Проверьте, открывается ли этот сайт, и попробуйте снова.",
    );
  writeFileSync(mark, lock);
}
const build = () =>
  npm(
    "run build",
    "Программа не собралась. Скопируйте текст выше и пришлите его разработчику.",
  );
async function archive(script) {
  console.log("\nСобираю архив. Это около минуты.\n");
  const { build } = await import(script);
  try {
    return await build();
  } catch (error) {
    throw new Failure(error.message);
  }
}
function open(file, args) {
  spawn(file, args, { cwd: root, detached: true, stdio: "ignore" }).unref();
}
// Only programs started from this folder. Other browsers are never touched.
function running() {
  const script =
    "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($env:HLS_ROOT, 'OrdinalIgnoreCase') -and $_.CommandLine -notmatch '--type=' -and $_.Name -in 'electron.exe','HLS Browser.exe' } | ForEach-Object { $_.ProcessId }";
  const { stdout } = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", env: { ...process.env, HLS_ROOT: root + path.sep } },
  );
  return stdout.split(/\s+/).filter(Boolean);
}

export const items = {
  1: {
    title: "Запустить браузер",
    run() {
      prepare();
      build();
      open(electron, [path.join(root, "docs/Start-HLS-QA.cjs"), "main"]);
      return "Браузер запускается. Он работает на отдельном тестовом профиле, ваш обычный HLS не затронут.";
    },
  },
  2: {
    title: "Запустить браузер со страницей для ручных проверок",
    run() {
      prepare();
      build();
      open(electron, [path.join(root, "docs/Start-HLS-QA.cjs"), "manual"]);
      return "Браузер запускается. Для проверок откройте в нём адрес http://127.0.0.1:8787/";
    },
  },
  3: {
    title: "Проверить всё автоматически (около 15 минут)",
    run() {
      prepare();
      console.log("\nБудут открываться и закрываться окна. Не трогайте их.\n");
      const explain =
        "Проверка нашла ошибку. Первая строка со словом «not ok» или «Error» выше говорит, какая именно.";
      for (const step of [
        "test",
        "run test:tls",
        "run smoke:tls",
        "run smoke",
        "run test:features",
        "run test:ui",
      ])
        npm(step, explain);
      return "Все проверки пройдены.";
    },
  },
  4: {
    title: "Собрать готовую программу и проверить её",
    run() {
      prepare();
      npm(
        "run dist:win",
        "Готовая программа не собралась. Закройте запущенный HLS (пункт 6) и попробуйте снова.",
      );
      npm(
        "run test:release",
        "Программа собралась, но не прошла проверку. Не раздавайте её. Скопируйте текст выше и пришлите разработчику.",
      );
      return "Программа собрана и проверена: " + release;
    },
  },
  5: {
    title: "Открыть папку с готовой программой",
    run() {
      if (!existsSync(program))
        throw new Failure(
          "Готовой программы ещё нет. Сначала выберите пункт 4.",
        );
      open("explorer.exe", [release]);
      return "Папка открыта. Программа запускается файлом HLS Browser.exe";
    },
  },
  6: {
    title: "Закрыть браузер, запущенный из этого меню",
    run() {
      const list = running();
      // Without force: the browser saves its data and may ask about tabs.
      for (const id of list) spawnSync("taskkill", ["/PID", id]);
      return list.length
        ? "Браузеру отправлена просьба закрыться. Если открыто несколько вкладок, он спросит подтверждение в своём окне."
        : "Сейчас ничего не запущено.";
    },
  },
  7: {
    title: "Открыть папку с журналом работы",
    run() {
      const logs = path.join(
        process.env.LOCALAPPDATA ?? "",
        "HLS-QA/security-015/main/logs",
      );
      mkdirSync(logs, { recursive: true });
      open("explorer.exe", [logs]);
      return "Папка с журналом открыта. Адресов сайтов и паролей в журнале нет.";
    },
  },
  8: {
    title: "Собрать архив сайта загрузки для сервера",
    run: () => archive("./server-package.mjs"),
  },
  9: {
    title: "Собрать архив для подписи на другом компьютере",
    run: () => archive("./sign-package.mjs"),
  },
  10: {
    title: "Выпустить новую версию: сборка, подпись, публикация на GitHub",
    async run({ ask, print }) {
      const wizard = await import("./release-wizard.mjs");
      const outside = wizard.office({
        ask: (question) => ask("\n  " + question),
        say: (line) => print("  " + line),
        build: () => items[4].run(),
      });
      try {
        return await wizard.build(outside);
      } catch (error) {
        throw new Failure(error.message);
      }
    },
  },
};
export async function menu(ask, print = console.log) {
  const last = Object.keys(items).at(-1);
  for (;;) {
    print("\n  HLS Browser\n");
    for (const [key, item] of Object.entries(items))
      print("  " + key + ". " + item.title);
    print("  0. Выход\n");
    const answer = (await ask("Введите номер и нажмите Enter: "))?.trim();
    if (answer === undefined || answer === "0") return;
    const item = Object.hasOwn(items, answer) ? items[answer] : undefined;
    if (!item) {
      print("\nТакого пункта нет. Введите номер от 0 до " + last + ".");
      continue;
    }
    try {
      print("\nГОТОВО. " + (await item.run({ ask, print })));
    } catch (error) {
      print(
        "\nНЕ ПОЛУЧИЛОСЬ. " +
          (error instanceof Failure
            ? error.message
            : "Неожиданная ошибка: " + error.message),
      );
    }
    if ((await ask("\nНажмите Enter, чтобы вернуться в меню. ")) === undefined)
      return;
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const lines = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const closed = new Promise((done) => lines.once("close", done));
  await menu((text) => Promise.race([lines.question(text), closed]));
  lines.close();
}
