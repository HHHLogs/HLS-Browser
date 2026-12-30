// Leads a release from the code to the users: version, build, signature on the
// other computer, publication on GitHub. Started from run.bat. Every step looks
// at what is already done, so a closed window never loses the work.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  KeyStore,
  newKey,
  publicPart,
  readKey,
  trust,
  trusted,
  windowsCipher,
} from "./release-key.mjs";
import { publish, published, revision, waitLive } from "./release-pages.mjs";
import { plan, roll, saveVersion } from "./release-version.mjs";
import { logger, powershell, run, shown } from "./package-tools.mjs";
import { build as serverArchive, setupName } from "./server-package.mjs";
import { build as signArchive, buildId } from "./sign-package.mjs";
import { makePages } from "./site.mjs";

/**
 * What is known about an installer.
 * @typedef {object} Installer
 * @property {string} publisher who signed it, "" when Windows does not trust it
 * @property {string} version
 * @property {string} build the mark of the program inside
 *
 * Everything outside of this file. Tests pass their own.
 * @typedef {object} Office
 * @property {(question: string) => Promise<string|undefined>} ask undefined when the window is closed
 * @property {(line: string) => void} say
 * @property {KeyStore} keys
 * @property {() => string} pickKey a window to choose a file, "" when cancelled
 * @property {() => string} pickFolder
 * @property {() => boolean} dirty true when Git has unsaved work
 * @property {() => void} build builds and checks the program
 * @property {() => string|null} programBuild the mark of the built program
 * @property {() => Promise<unknown>} kit packs the archive for the signing computer
 * @property {(file: string) => Installer} inspect
 * @property {(file: string) => void} show opens the folder with the file
 * @property {(ms: number) => Promise<unknown>} sleep
 * @property {() => Date} now
 * @property {{published: () => any, revision: () => string, publish: (what: {folder: string, release: any}) => boolean, waitLive: (release: any) => Promise<boolean>}} github
 * @property {() => Promise<string>} serverArchive
 */

const usual = "Исправления и улучшения.";
const nothing = "Ничего не изменилось, выпуск не начат.";

/** Asks until the answer is one of the keys. A closed window means 0. */
async function choose({ ask, say }, question, keys) {
  for (;;) {
    const answer = (await ask(question))?.trim() ?? "0";
    if (keys.includes(answer)) return answer;
    say("Введите одну из цифр: " + [...keys].join(", ") + ".");
  }
}

async function saveCopy(root, office, pem) {
  const { say } = office;
  say(
    "Сохраните копию ключа на флешку или другой диск. Сейчас откроется окно выбора папки.",
  );
  for (;;) {
    const folder = office.pickFolder();
    const inside =
      folder &&
      !path.relative(root, folder).startsWith("..") &&
      !path.isAbsolute(path.relative(root, folder));
    if (inside)
      say("Это папка проекта. Копия ключа должна лежать отдельно от него.");
    else if (folder) {
      const day = office.now().toISOString().slice(0, 10);
      const file = path.join(folder, `HLS-update-key-${day}-${Date.now()}.pem`);
      writeFileSync(file, pem, { flag: "wx" });
      say(
        "Копия ключа: " +
          file +
          ". Храните её как пароль и никому не отправляйте.",
      );
      return;
    }
    const answer = await choose(
      office,
      "Копия ключа не сохранена. 1 - выбрать папку, 2 - продолжить без копии (если компьютер сломается, обновления выпускать будет нечем): ",
      "12",
    );
    if (answer === "2") return;
  }
}

/** @returns {Promise<string|null>} the private key, null when the owner went back */
async function obtainKey(root, office) {
  const { keys, say } = office;
  const saved = keys.load();
  if (saved) {
    if (publicPart(saved) !== trusted(root)) {
      trust(root, publicPart(saved));
      say(
        "В этой ветке был записан прежний ключ обновлений. Поставил ваш сохранённый.",
      );
    }
    return saved;
  }
  say("");
  say(
    "Обновления подписываются секретным ключом, это файл .pem. Без него браузер их не примет.",
  );
  say("Это не сертификат для подписи программ. Ключ нужно указать один раз.");
  for (;;) {
    const answer = await choose(
      office,
      "1 - выбрать файл ключа, которым выпускали прежние версии, 2 - файла нет, создать новый ключ, 0 - назад: ",
      "120",
    );
    if (answer === "0") return null;
    if (answer === "1") {
      const file = office.pickKey();
      if (!file) continue;
      try {
        const pem = readKey(file);
        if (publicPart(pem) === trusted(root)) {
          keys.save(pem);
          say(
            "Ключ подошёл и сохранён на этом компьютере в зашифрованном виде.",
          );
          return pem;
        }
        say("Это другой ключ: прежние версии подписаны не им.");
      } catch (error) {
        say(error.message);
      }
      continue;
    }
    const sure = await choose(
      office,
      "С новым ключом уже установленные браузеры сами не обновятся: людям придётся один раз скачать новую версию вручную. 1 - создать ключ, 0 - назад: ",
      "10",
    );
    if (sure === "0") continue;
    const pem = newKey();
    keys.save(pem);
    await saveCopy(root, office, pem);
    trust(root, publicPart(pem));
    say(
      "Новый ключ создан и сохранён на этом компьютере в зашифрованном виде.",
    );
    return pem;
  }
}

const localDay = (date) =>
  new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

/** The time of the latest change in the code of the browser. */
function lastChange(root) {
  const times = [statSync(path.join(root, "package.json")).mtimeMs];
  for (const dir of ["src", "ui"])
    for (const item of readdirSync(path.join(root, dir), {
      recursive: true,
      withFileTypes: true,
    })) {
      const file = path.join(item.parentPath, item.name);
      // Files made by the build itself.
      if (item.isFile() && !file.includes(path.join("ui", "generated")))
        times.push(statSync(file).mtimeMs);
    }
  return Math.max(...times);
}

/** Waits until the signed installer of this very build is in the folder. */
async function waitSigned(root, office, state, save) {
  const { say } = office;
  const file = path.join(root, "release", setupName);
  const look = () => {
    try {
      return office.inspect(file);
    } catch {
      return { publisher: "", version: "", build: "" };
    }
  };
  const trouble = ({ publisher, version, build }) => {
    if (!publisher)
      return "он не подписан, или Windows не доверяет подписи. Подпишите его в sign.bat, пункт 1.";
    if (version !== state.version)
      return "он от другой версии. Нужен файл из нового архива.";
    if (build !== state.build)
      return "он от другой сборки. Подпишите файлы из последнего архива HLS-Sign.zip.";
  };
  const stamp = () => {
    if (!existsSync(file)) return "";
    const { size, mtimeMs } = statSync(file);
    return size + " " + mtimeMs;
  };
  let judged = stamp();
  let installer = judged && look();
  if (installer && !trouble(installer)) return installer;

  const kit = path.join(root, "release", "HLS-Sign.zip");
  if (!state.kit || !existsSync(kit)) {
    say("");
    say("Собираю архив для подписи, это около минуты.");
    await office.kit();
    state.kit = true;
    save();
  }
  say("");
  say("НУЖНА ПОДПИСЬ. Архив: " + kit);
  say("1. Скопируйте его на компьютер с сертификатом и распакуйте.");
  say("2. Запустите там sign.bat, пункт 1.");
  say("3. Готовый файл " + setupName + " положите сюда с заменой:");
  say("   " + path.dirname(file));
  say(
    "Как только файл появится, продолжу сам. Окно можно закрыть: этот же пункт меню продолжит с этого места.",
  );
  office.show(kit);
  for (let last = judged; ;) {
    await office.sleep(3000);
    const now = stamp();
    // Two equal looks in a row: the file is no longer being copied.
    if (now && now === last && now !== judged) {
      judged = now;
      installer = look();
      const problem = trouble(installer);
      if (!problem) return installer;
      say("Файл появился, но " + problem);
    }
    last = now;
  }
}

async function check(office, release) {
  office.say("");
  office.say(
    "Проверяю, что обновление скачивается с GitHub. Обычно это до десяти минут.",
  );
  const version = shown(release.version);
  return (await office.github.waitLive(release))
    ? `Версия ${version} опубликована и доступна. Браузеры найдут её при запуске или в течение шести часов.`
    : `Версия ${version} отправлена, но GitHub ещё не показал её. Подождите полчаса и выберите этот пункт ещё раз: он проверит.`;
}

/** @param {string} root @param {Office} office @returns {Promise<string>} the result in words */
export async function release(root, office) {
  const { say } = office;
  const at = (name) => path.join(root, name);
  const read = (name) => readFileSync(at(name), "utf8");

  say("Смотрю, какая версия сейчас у пользователей.");
  say(
    "Если её выпускали с другого компьютера, это может занять несколько минут.",
  );
  const out = office.github.published();
  const current = JSON.parse(read("package.json")).version;
  const next = plan(current, out?.version ?? "", read("CHANGELOG.md"));
  const version = shown(next.version);
  say(
    out
      ? "У пользователей: " + shown(out.version) + "."
      : "Выпусков ещё не было.",
  );
  if (out?.version === current && !next.notes.length) {
    const answer = await choose(
      office,
      `Новых записей в журнале изменений нет. 1 - проверить, что ${shown(current)} скачивается, 2 - выпустить ${version}, 0 - назад: `,
      "120",
    );
    if (answer === "0") return nothing;
    if (answer === "1") return check(office, out);
  }

  const key = await obtainKey(root, office);
  if (!key) return nothing;

  const marker = at("release/release.json");
  const state = existsSync(marker)
    ? JSON.parse(readFileSync(marker, "utf8"))
    : {};
  const save = () =>
    writeFileSync(marker, JSON.stringify(state, null, 2) + "\n");

  say("");
  if (next.ready && state.version === next.version)
    say("Продолжаю выпуск " + version + ".");
  else {
    let note = usual;
    if (!next.notes.length)
      note =
        (
          await office.ask(
            "Что изменилось? Одна строка для пользователей. Просто Enter: «" +
              usual +
              "» ",
          )
        )?.trim() || usual;
    say("Выпускаем " + version + ". Что увидят пользователи:");
    for (const line of next.notes.length ? next.notes : [note])
      say("- " + line);
    if (office.dirty())
      say(
        "В проекте есть несохранённые в Git изменения. Они тоже войдут в выпуск.",
      );
    if ((await choose(office, "1 - начать выпуск, 0 - назад: ", "10")) === "0")
      return nothing;
    if (next.version !== current) saveVersion(root, next.version);
    if (!next.ready)
      writeFileSync(
        at("CHANGELOG.md"),
        roll(read("CHANGELOG.md"), next.version, localDay(office.now()), note),
      );
  }

  let ready =
    state.version === next.version &&
    Boolean(state.build) &&
    state.build === office.programBuild();
  if (ready && lastChange(root) > state.time)
    ready =
      (await choose(
        office,
        "Код менялся после сборки. 1 - собрать и подписать заново, 2 - выпустить то, что уже собрано: ",
        "12",
      )) === "2";
  if (!ready) {
    say("");
    say(
      "Собираю и проверяю программу. Будут открываться окна, не трогайте их.",
    );
    const time = office.now().getTime();
    office.build();
    Object.assign(state, {
      version: next.version,
      build: office.programBuild(),
      time,
      kit: false,
    });
    mkdirSync(at("release"), { recursive: true });
    save();
  }

  const installer = await waitSigned(root, office, state, save);
  say("");
  say("Установщик " + version + " подписан: " + installer.publisher + ".");
  if (
    (await choose(
      office,
      `Опубликовать ${version} для всех пользователей? 1 - да, 0 - нет, позже: `,
      "10",
    )) === "0"
  )
    return `Версия ${version} готова, но не опубликована. Этот же пункт меню продолжит с этого места.`;

  const folder = at("release/pages");
  rmSync(folder, { recursive: true, force: true });
  const ours = await makePages({
    root,
    key,
    revision: office.github.revision(),
    publisher: installer.publisher,
  });
  say("Отправляю на GitHub около " + Math.round(ours.size / 1048576) + " МБ.");
  office.github.publish({ folder, release: ours });
  rmSync(folder, { recursive: true, force: true });

  const result = await check(office, ours);
  say(result);
  say("");
  say("Собираю архив для сайта загрузки.");
  const archive = await office
    .serverArchive()
    .catch(
      (error) =>
        "Архив для сайта загрузки не собрался, его можно собрать отдельно, пункт 8. Причина: " +
        error.message,
    );
  return (
    result +
    "\n\n" +
    archive +
    "\n\nНомер версии и журнал изменений поменялись: сохраните их в Git."
  );
}

const project = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
/** A Windows window over the console. Prints the choice, nothing when cancelled. */
const dialog = (script) =>
  powershell(
    "Add-Type -AssemblyName System.Windows.Forms;" +
      "$top = New-Object Windows.Forms.Form -Property @{TopMost=$true};" +
      script,
    {},
    "Окно выбора не открылось.",
  )
    .toString()
    .trim();

/**
 * The real world.
 * @param {Pick<Office, "ask"|"say"|"build">} menu
 * @returns {Office}
 */
export function office({ ask, say, build }) {
  const git = (args, options) =>
    run("git", args, "Не сработал git " + args[0] + ".", {
      cwd: project,
      ...options,
    });
  return {
    ask,
    say,
    build,
    keys: new KeyStore(
      path.join(process.env.LOCALAPPDATA, "HLS-Release"),
      windowsCipher,
    ),
    pickKey: () =>
      dialog(
        "$d = New-Object Windows.Forms.OpenFileDialog -Property @{Title='Файл ключа обновлений'; Filter='Ключ (*.pem;*.key)|*.pem;*.key|Все файлы|*.*'};" +
          "if ($d.ShowDialog($top) -eq 'OK') { $d.FileName }",
      ),
    pickFolder: () =>
      dialog(
        "$d = New-Object Windows.Forms.FolderBrowserDialog -Property @{Description='Куда сохранить копию ключа обновлений'};" +
          "if ($d.ShowDialog($top) -eq 'OK') { $d.SelectedPath }",
      ),
    dirty: () => git(["status", "--porcelain"]).length > 0,
    programBuild: () => buildId(project),
    kit: () => signArchive(),
    inspect: (file) =>
      JSON.parse(
        powershell(
          "$s = Get-AuthenticodeSignature -LiteralPath $env:HLS_FILE;" +
            "$v = [Diagnostics.FileVersionInfo]::GetVersionInfo($env:HLS_FILE);" +
            "$p = ''; if ($s.Status -eq 'Valid') { $p = $s.SignerCertificate.GetNameInfo('SimpleName', $false) };" +
            'ConvertTo-Json -Compress @{publisher=$p; version="$($v.ProductVersion)".Trim(); build="$($v.Comments)".Trim()}',
          { HLS_FILE: file },
          "Не удалось проверить установщик.",
        ).toString(),
      ),
    show: (file) =>
      spawn("explorer.exe", ["/select,", file], {
        detached: true,
        stdio: "ignore",
      }).unref(),
    sleep,
    now: () => new Date(),
    github: {
      published: () => published(git),
      revision: () => revision(git),
      publish: (what) => publish({ ...what, git }),
      waitLive: (what) => waitLive(what, { fetch, sleep }),
    },
    serverArchive: () => serverArchive(),
  };
}

/** The menu item: keeps a log and answers in words. @param {Office} given */
export async function build(given, root = project) {
  const log = logger(root, "release");
  const say = (line) => {
    given.say(line);
    if (line) log(line);
  };
  try {
    const result = await release(root, { ...given, say });
    log(result.replaceAll("\n", " "));
    return result;
  } catch (error) {
    log(error.stack, "ERROR");
    throw error;
  }
}
