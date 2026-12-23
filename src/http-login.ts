export type LoginAsked = {
  url: string;
  isProxy: boolean;
  host: string;
  port: number;
};
export type LoginQuestion = {
  id: number;
  host: string;
  proxy: boolean;
  // The password cannot be read on the way.
  safe: boolean;
  // The previous answer did not suit the site.
  again: boolean;
};
type Answer = (login?: string, secret?: string) => void;
// Sites that ask for a login by a window of the browser, not by a page.
export interface LoginDesk {
  // A new page opens in this tab, or the tab closes.
  begin(page: number): void;
  // False when the request does not deserve a question.
  ask(
    page: number,
    asked: LoginAsked,
    shown: string[],
    answer: Answer,
  ): boolean;
  waiting(page: number): LoginQuestion | undefined;
  // An answer to a question that is gone goes nowhere. Without a login the
  // site is refused.
  answer(id: number, login?: [string, string]): void;
}

type Question = LoginQuestion & { answers: Answer[] };
const origin = (url: string) => URL.parse(url)?.origin;

export class SiteLogins implements LoginDesk {
  private readonly questions = new Map<number, Question>();
  // Where the user has already answered since the page began to open.
  private readonly tried = new Map<number, string>();
  private last = 0;
  begin(page: number) {
    const open = this.questions.get(page);
    if (open) this.answer(open.id);
    this.tried.delete(page);
  }
  ask(page: number, asked: LoginAsked, shown: string[], answer: Answer) {
    const url = URL.parse(asked.url),
      proxy = asked.isProxy;
    // A picture from another site must not get a password meant for this one.
    if (!url || (!proxy && !shown.some((s) => origin(s) === url.origin)))
      return false;
    const host = proxy ? asked.host + ":" + asked.port : url.host;
    const open = this.questions.get(page);
    if (open) {
      if (open.host !== host || open.proxy !== proxy) return false;
      open.answers.push(answer);
      return true;
    }
    this.questions.set(page, {
      id: ++this.last,
      host,
      proxy,
      safe:
        !proxy &&
        (url.protocol === "https:" ||
          ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)),
      again: this.tried.get(page) === host,
      answers: [answer],
    });
    return true;
  }
  waiting(page: number) {
    const open = this.questions.get(page);
    if (!open) return;
    const { answers: _, ...question } = open;
    return question;
  }
  answer(id: number, login?: [string, string]) {
    for (const [page, open] of this.questions) {
      if (open.id !== id) continue;
      this.questions.delete(page);
      this.tried.set(page, open.host);
      for (const answer of open.answers) answer(...(login ?? []));
    }
  }
}
