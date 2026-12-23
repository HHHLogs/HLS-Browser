import type { RequestDetails } from "./local-network";
import { web } from "./navigation";

// Names found on a page. Nothing else about the page is needed.
export type Places = { classes: string[]; ids: string[] };
// One compiled list of rules. It can only stop a request or hide a place.
export interface RuleSet {
  blocks(request: RequestDetails): boolean;
  // Style rules known from the address, and those for names on the page.
  styles(url: string): string;
  stylesFor(url: string, places: Places): string;
}

// The part of the engine in use. Its own types need another module system.
type Known = { hostname: string; domain: string };
type Engine = {
  serialize(): Uint8Array;
  match(request: Known): { match: boolean };
  getCosmeticsFilters(
    query: Known & { url: string } & Partial<Places> &
      Record<`get${string}`, boolean>,
  ): { styles: string };
};
const { FiltersEngine, Request } = require("./vendor/adblocker.js") as {
  FiltersEngine: {
    parse(text: string, config: Record<string, boolean>): Engine;
    deserialize(bytes: Uint8Array): Engine;
  };
  Request: {
    fromRawDetails(raw: {
      url: string;
      sourceUrl?: string;
      type: string;
    }): Known;
  };
};

// The lists come from the internet. Rules that run code, load a picture or
// rewrite an answer would let their authors act on every page, so these are
// thrown away before the engine sees them.
const changing =
  /^~?(csp|redirect(-rule)?|rewrite|removeparam|queryprune|replace|permissions|header|empty|mp4|urltransform|uritransform|inline-script|inline-font)(=|$)/;
const acting =
  /[{}]|\/\*|url\(|:(style|remove|remove-attr|remove-class|has-text|contains|xpath|matches-[a-z-]+|min-text-length|upward|nth-ancestor|watch-attr|others|-abp-[a-z-]+)\(/i;
export function harmless(line: string) {
  const rule = line.trim();
  if (!rule || /^(!|\[)/.test(rule)) return false;
  const hiding = /#(@?)([?$%]*)#|#@?[$%?]+@?#|#@?%#/.exec(rule);
  if (hiding) {
    const selector = rule.slice(hiding.index + hiding[0].length);
    return (
      ["##", "#@#"].includes(hiding[0]) &&
      !/^(\+js|\^|script:inject)/.test(selector) &&
      !acting.test(selector)
    );
  }
  const options = /\$([^$/]*(?:\/[^$,]*)*)$/.exec(rule)?.[1] ?? "";
  return !options.split(",").some((option) => changing.test(option.trim()));
}
export function compile(texts: string[]) {
  const text = texts
    .flatMap((list) => list.split(/\r?\n/).filter(harmless))
    .join("\n");
  return FiltersEngine.parse(text, {
    enableCompression: false,
    enableHtmlFiltering: false,
    loadCSPFilters: false,
    loadExtendedSelectors: false,
    loadPreprocessors: false,
  }).serialize();
}

export class Rules implements RuleSet {
  private readonly engine: Engine;
  constructor(bytes: Uint8Array) {
    this.engine = FiltersEngine.deserialize(bytes);
  }
  blocks({ url, resourceType, initiatorOrigin, top }: RequestDetails) {
    // Pages are never stopped here: the user chose them.
    if (resourceType === "mainFrame" || !/^(https?|wss?):/i.test(url))
      return false;
    return this.engine.match(
      Request.fromRawDetails({
        url,
        type: resourceType,
        sourceUrl: web(initiatorOrigin ?? "") || web(top) || undefined,
      }),
    ).match;
  }
  private query(url: string, places?: Places) {
    if (!web(url)) return "";
    const { hostname, domain } = Request.fromRawDetails({
      url,
      type: "mainFrame",
    });
    return this.engine.getCosmeticsFilters({
      url,
      hostname,
      domain,
      ...places,
      getBaseRules: !places,
      getRulesFromHostname: !places,
      getRulesFromDOM: !!places,
      getInjectionRules: false,
      getExtendedRules: false,
    }).styles;
  }
  styles(url: string) {
    return this.query(url);
  }
  stylesFor(url: string, places: Places) {
    return this.query(url, places);
  }
}
