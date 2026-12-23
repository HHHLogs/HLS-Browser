// Where the protection lists come from. Only these fixed addresses are ever
// asked, without cookies and without anything about the user or the sites.
export type RuleTarget = "ads" | "privacy";
export type HostTarget = "phishing" | "malware";
export type Source = { url: string; least: number } & (
  { kind: "rules"; target: RuleTarget } | { kind: "hosts"; target: HostTarget }
);
// "least" is about half of the usual length: a shorter answer is a mistake.
export const lists: Record<string, Source> = {
  easylist: {
    kind: "rules",
    target: "ads",
    url: "https://easylist.to/easylist/easylist.txt",
    least: 40000,
  },
  ruadlist: {
    kind: "rules",
    target: "ads",
    url: "https://easylist-downloads.adblockplus.org/ruadlist.txt",
    least: 12000,
  },
  easyprivacy: {
    kind: "rules",
    target: "privacy",
    url: "https://easylist.to/easylist/easyprivacy.txt",
    least: 28000,
  },
  phishing: {
    kind: "hosts",
    target: "phishing",
    url: "https://malware-filter.gitlab.io/malware-filter/phishing-filter-hosts.txt",
    least: 3000,
  },
  malware: {
    kind: "hosts",
    target: "malware",
    url: "https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-hosts.txt",
    least: 500,
  },
};

// A mistake in somebody else's list must not close these. For shared hosting
// the name itself stays open, while a listed site under it is still stopped.
export const vital = (
  "gosuslugi.ru esia.gosuslugi.ru nalog.gov.ru lkfl2.nalog.ru mos.ru cbr.ru moex.com iss.moex.com " +
  "sberbank.ru online.sberbank.ru sberbank.com tbank.ru id.tbank.ru tinkoff.ru alfabank.ru vtb.ru gazprombank.ru finam.ru bcs.ru " +
  "yandex.ru passport.yandex.ru ya.ru mail.ru vk.com ok.ru ozon.ru wildberries.ru avito.ru tradingview.com smart-lab.ru " +
  "google.com accounts.google.com docs.google.com drive.google.com sites.google.com youtube.com googleapis.com gstatic.com " +
  "telegram.org web.telegram.org t.me github.com raw.githubusercontent.com gitlab.com microsoft.com live.com apple.com " +
  "github.io gitlab.io pages.dev workers.dev web.app firebaseapp.com vercel.app netlify.app herokuapp.com blogspot.com " +
  "weebly.com weeblysite.com wixsite.com wordpress.com tilda.ws narod.ru ucoz.ru cloudflare.com cloudfront.net " +
  "amazonaws.com s3.amazonaws.com azurewebsites.net windows.net dropbox.com wikipedia.org"
).split(" ");
// What a page of these sites loads for signing in and paying: address, page.
export const vitalRequests: [string, string][] = [
  [
    "https://online.sberbank.ru/CSAFront/index.do",
    "https://online.sberbank.ru",
  ],
  ["https://id.tbank.ru/auth/authorize", "https://www.tbank.ru"],
  ["https://esia.gosuslugi.ru/aas/oauth2/ac", "https://www.gosuslugi.ru"],
  ["https://iss.moex.com/iss/engines.json", "https://www.moex.com"],
  ["https://www.google.com/recaptcha/api.js", "https://www.moex.com"],
  ["https://hcaptcha.com/1/api.js", "https://discord.com"],
  ["https://smartcaptcha.yandexcloud.net/captcha.js", "https://www.vtb.ru"],
  [
    "https://challenges.cloudflare.com/turnstile/v0/api.js",
    "https://chat.example",
  ],
  ["https://www.youtube.com/s/player/base.js", "https://www.youtube.com"],
  ["https://i.ytimg.com/vi/1/hqdefault.jpg", "https://www.youtube.com"],
  ["https://s3.tradingview.com/tv.js", "https://smart-lab.ru"],
];
