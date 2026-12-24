import type { CopyTarget, ProfileCopies, Restored } from "./profile-copy";

export type Prompt = {
  message: string;
  note?: string;
  // Every field is a password unless it is marked as text.
  fields: { label: string; text?: boolean; value?: string }[];
  confirm: string;
};
export interface CopyHost extends CopyTarget {
  readonly tr: (text: string) => string;
  // Nothing when the user has changed their mind.
  prompt(question: Prompt): Promise<string[] | undefined>;
  ask(message: string, confirm: string, cancel?: string): Promise<boolean>;
  notice(text: string): void;
  pickFile(kind: "profile"): Promise<string | undefined>;
  placeCopy(kind: "profile"): Promise<string | undefined>;
  // Brings the list of open tabs in the profile up to date.
  snapshot(): void;
  changed(): void;
  restart(): void;
}
// The conversation about a copy of the profile.
export interface CopyTalk {
  save(): Promise<void>;
  restore(): Promise<void>;
}
export class CopyDesk implements CopyTalk {
  constructor(
    private readonly host: CopyHost,
    private readonly copies: ProfileCopies,
  ) {}
  async save() {
    const { host } = this;
    const answer = await host.prompt({
      message: "Копия профиля",
      note: "В копию войдут закладки, вкладки, история, настройки и хранилище паролей. Придумайте пароль не короче 12 символов: без него копию не открыть.",
      fields: [{ label: "Пароль копии" }, { label: "Повторите пароль" }],
      confirm: "Сохранить",
    });
    if (!answer) return;
    const [password, repeated] = answer;
    if (password !== repeated) return host.notice("Пароли не совпадают");
    if (password.length < 12)
      return host.notice("Пароль должен быть не короче 12 символов");
    const file = await host.placeCopy("profile");
    if (!file) return;
    host.snapshot();
    try {
      await this.copies.save(file, password, host.profile);
    } catch {
      return host.notice(
        "Не удалось сохранить копию. Проверьте место на диске.",
      );
    }
    host.notice("Копия профиля сохранена");
  }
  async restore() {
    const { host } = this;
    const file = await host.pickFile("profile");
    if (!file) return;
    const answer = await host.prompt({
      message: "Восстановление из копии",
      note: "Закладки, вкладки и история добавятся к вашим. Настройки заменятся настройками из копии.",
      fields: [{ label: "Пароль копии" }],
      confirm: "Восстановить",
    });
    if (!answer) return;
    let done: Restored;
    try {
      done = await this.copies.restore(file, answer[0], host);
    } catch (error) {
      return host.notice(
        (error as Error).message === "invalid"
          ? "Это не копия профиля HLS Browser"
          : "Неверный пароль или повреждённый файл",
      );
    }
    host.changed();
    if (await host.ask(this.summary(done), "Перезапустить", "Позже"))
      host.restart();
  }
  private summary({ tabs, bookmarks, vault }: Restored) {
    const { tr } = this.host;
    return [
      tr("Профиль восстановлен."),
      tr("Перенесено вкладок:") + " " + tabs,
      tr("Перенесено закладок:") + " " + bookmarks,
      ...(vault === "added"
        ? [tr("Хранилище паролей восстановлено. Его мастер-пароль прежний.")]
        : vault === "aside"
          ? [
              tr(
                "Ваше хранилище паролей не изменено. Хранилище из копии лежит рядом с её файлом: добавьте его через HLS Vault → «Восстановить из копии».",
              ),
            ]
          : []),
      tr("Чтобы заработали все настройки, перезапустите браузер."),
    ].join("\n");
  }
}
