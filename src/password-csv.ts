import { loginOrigin } from "./vault";

export type Login = { origin: string; login: string; secret: string };
// What another browser writes when it exports passwords.
export interface PasswordFile {
  // Throws Error("zip"), Error("text") or Error("format") for a wrong file.
  read(bytes: Uint8Array): { items: Login[]; skipped: number };
}
const columns = {
  address: /^(url|website|web ?site|login_uri|origin|адрес|сайт|ссылка)$/i,
  login: /^(username|user ?name|login|login_username|логин|имя пользователя)$/i,
  secret: /^(password|login_password|пароль)$/i,
};
function decode(bytes: Uint8Array) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) throw Error("zip");
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return new TextDecoder("utf-16le").decode(bytes);
  if (bytes.includes(0)) throw Error("text");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1251").decode(bytes);
  }
}
// A comma, a quote and a new line may be a part of a password.
function table(text: string, separator: string) {
  const rows: string[][] = [[]];
  let cell = "",
    quoted = false;
  const finish = () => {
    rows.at(-1)!.push(cell);
    cell = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === separator) finish();
    else if (c === "\n") {
      finish();
      rows.push([]);
    } else if (c !== "\r") cell += c;
  }
  finish();
  return rows.filter((row) => row.some(Boolean));
}
function siteOf(address: string) {
  const text = address.trim();
  const url = URL.parse(
    /^[a-z][\w+.-]*:/i.test(text) ? text : "https://" + text,
  );
  if (!url?.hostname) return "";
  // Every site is opened with encryption first, see HttpsFirst.
  return (
    loginOrigin(url.origin) ||
    (url.protocol === "http:" ? loginOrigin("https://" + url.host) : "")
  );
}
export const passwordFile: PasswordFile = {
  read(bytes) {
    const text = decode(bytes);
    const head = text.slice(0, text.search(/[\r\n]|$/));
    const separator =
      [",", ";", "\t"].find((mark) => head.includes(mark)) ?? ",";
    const [names = [], ...rows] = table(text, separator);
    const at = (pattern: RegExp) =>
      names.findIndex((name) => pattern.test(name.trim()));
    const address = at(columns.address),
      login = at(columns.login),
      secret = at(columns.secret);
    if (Math.min(address, login, secret) < 0) throw Error("format");
    const items: Login[] = [];
    for (const row of rows) {
      const item = {
        origin: siteOf(row[address] ?? ""),
        login: row[login]?.trim() || "(без логина)",
        secret: row[secret] ?? "",
      };
      if (
        item.origin &&
        item.secret &&
        item.secret.length <= 4096 &&
        item.login.length <= 320
      )
        items.push(item);
    }
    return { items, skipped: rows.length - items.length };
  },
};
