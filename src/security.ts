import { web } from "./navigation";
import { category } from "./connect";
import { russianRoot } from "./cert-info";

// Opening such a site without encryption is the user's decision.
export const noEncryption = "Сайт не ответил по защищённому соединению (HTTPS)";
const reasons: [RegExp, string][] = [
  [
    /не ответил по защищённому соединению/,
    "Его можно открыть без шифрования, но тогда всё, что вы прочитаете и введёте, могут увидеть и подменить провайдер или владелец сети Wi-Fi. Не вводите там пароли и данные карт.",
  ],
  [
    /ERR_CERT_DATE_INVALID|^-201$/,
    "Срок действия сертификата сайта истёк или ещё не начался. Проверьте дату и время на компьютере. Если они верны, ошибка на стороне сайта.",
  ],
  [
    /ERR_CERT_COMMON_NAME_INVALID|^-200$/,
    "Сертификат выдан для другого адреса. Возможно, адрес набран с ошибкой или соединение перенаправлено.",
  ],
  [
    /ERR_CERT_AUTHORITY_INVALID|^-202$/,
    "Центр, выдавший сертификат, не установлен в Windows. Для российских банков и ведомств нужны сертификаты Минцифры, инструкция есть в центре безопасности. На других сайтах это может быть перехват.",
  ],
  [
    /ERR_CERT_REVOKED|^-206$/,
    "Сертификат сайта отозван тем, кто его выдал. Не вводите на этом сайте пароли.",
  ],
  [
    /ERR_CERT_|ERR_SSL_|ERR_BAD_SSL|^-2\d\d$/,
    "Не удалось установить защищённое соединение с сайтом.",
  ],
  [/ERR_INTERNET_DISCONNECTED/, "Нет подключения к интернету."],
  [
    /ERR_(NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|DNS_)/,
    "Адрес сайта не найден. Проверьте, нет ли опечатки, и работает ли интернет.",
  ],
  [
    /ERR_(CONNECTION_TIMED_OUT|TIMED_OUT)/,
    "Сайт не ответил за отведённое время. Он может быть перегружен или недоступен в вашей сети.",
  ],
  [
    /ERR_CONNECTION_(REFUSED|RESET|CLOSED|ABORTED)|ERR_ADDRESS_UNREACHABLE/,
    "Сайт не принимает соединение.",
  ],
  [
    /ERR_(PROXY|TUNNEL)_CONNECTION_FAILED/,
    "Не отвечает прокси-сервер из настроек Windows.",
  ],
];
// A plain explanation for the error page. The code itself is shown next to it.
export function explain(error: string) {
  return reasons.find(([pattern]) => pattern.test(error))?.[1] ?? "";
}

export function connectionLabel(
  url: string,
  error: string,
  loading: boolean,
  committed: boolean,
  seen?: { known: boolean; sha256: string },
) {
  if (!url) return "";
  if (error) {
    if (error === "-200") return "Имя не совпадает";
    if (error === "-201") return "Ошибка срока действия";
    if (error === "-202") return "Недоверенный издатель";
    if (error === "-206") return "Сертификат отозван";
    if (/^-2\d\d$/.test(error)) return "Ошибка TLS";
    if (error.startsWith("Защищённый сайт")) return "Чужой сертификат";
    if (error.startsWith("HLS Shield ·")) return "Опасный сайт";
    if (error === noEncryption) return "Не защищено";
    if (error.includes("ERR_CERT_DATE_INVALID")) return "Ошибка срока действия";
    if (error.includes("ERR_CERT_COMMON_NAME_INVALID"))
      return "Имя не совпадает";
    if (error.includes("ERR_CERT_AUTHORITY_INVALID"))
      return "Недоверенный издатель";
    if (error.includes("ERR_CERT_REVOKED")) return "Сертификат отозван";
    return category(error) === "tls" ? "Ошибка TLS" : "Нет соединения";
  }
  if (loading || !committed) return "Соединение…";
  if (!web(url).startsWith("https:")) return "Не защищено";
  // Encrypted, but vouched for by a certificate installed on this computer.
  if (seen && !seen.known)
    return seen.sha256 === russianRoot ? "HTTPS · Минцифры" : "HTTPS · свой ЦС";
  return "HTTPS";
}
