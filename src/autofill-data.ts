import { randomInt } from "node:crypto";

export const contactFields = [
  "first",
  "last",
  "email",
  "phone",
  "country",
  "city",
  "address",
  "postal",
] as const;
export type Contact = Partial<Record<(typeof contactFields)[number], string>>;
export type Personal = Contact & { id: string };
export function contact(raw: unknown): Contact {
  if (!raw || typeof raw !== "object") throw Error("profile");
  const result: Contact = {};
  for (const key of contactFields) {
    const value = (raw as Contact)[key];
    if (value === undefined || value === "") continue;
    if (
      typeof value !== "string" ||
      value.length > 320 ||
      /[\u0000-\u001f]/.test(value)
    )
      throw Error("profile");
    if (value.trim()) result[key] = value.trim();
  }
  if (!Object.keys(result).length) throw Error("profile");
  return result;
}
export const generatorDefaults = {
  length: 24,
  lower: true,
  upper: true,
  digits: true,
  symbols: true,
};
export function generatorSettings(raw: unknown) {
  const options = { ...generatorDefaults };
  if (!raw || typeof raw !== "object") throw Error("generator");
  const input = raw as typeof options;
  if (
    !Number.isInteger(input.length) ||
    input.length < 12 ||
    input.length > 128
  )
    throw Error("length");
  options.length = input.length;
  for (const key of ["lower", "upper", "digits", "symbols"] as const)
    options[key] = input[key] === true;
  if (!options.lower && !options.upper && !options.digits && !options.symbols)
    throw Error("alphabet");
  return options;
}
export function generatedPassword(raw: unknown = generatorDefaults) {
  const o = generatorSettings(raw);
  const groups = [
    o.lower && "abcdefghijklmnopqrstuvwxyz",
    o.upper && "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    o.digits && "0123456789",
    o.symbols && "!@#$%&*+-_=.?",
  ].filter((g): g is string => !!g);
  const pick = (alphabet: string) => alphabet[randomInt(alphabet.length)];
  const all = groups.join("");
  const chars = groups.map(pick);
  while (chars.length < o.length) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
