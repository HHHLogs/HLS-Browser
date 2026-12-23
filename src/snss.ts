export type ForeignTab = {
  url: string;
  title: string;
  pinned: boolean;
  group: string;
};
// The journal of windows and tabs that Chromium browsers write to the disk.
export interface SessionJournal {
  tabs(journal: Buffer): ForeignTab[];
}

// Numbers of the records, see session_service_commands.cc of Chromium.
const kind = {
  window: 0,
  place: 2,
  page: 6,
  selected: 7,
  pinned: 12,
  closedTab: 16,
  closedWindow: 17,
  pruned: 24,
  group: 25,
  groupName: 27,
};
// Versions 2 and 4 are encrypted. Yandex Browser writes the third version under
// a number of its own.
const versions = [1, 3, 102];
type Shown = { url: string; title: string };
type Entry = {
  window: number;
  place: number;
  pages: Map<number, Shown>;
  selected?: number;
  pinned: boolean;
  group: string;
};

// Fields go one after another, each starts at a multiple of four bytes.
class Fields {
  constructor(
    private readonly body: Buffer,
    private at = 0,
  ) {}
  number() {
    const value = this.body.readInt32LE(this.at);
    this.at += 4;
    return value;
  }
  bytes(size: number) {
    if (size < 0 || this.at + size > this.body.length)
      throw RangeError("torn record");
    const found = this.body.subarray(this.at, this.at + size);
    this.at += Math.ceil(size / 4) * 4;
    return found;
  }
  text() {
    return this.bytes(this.number()).toString("utf8");
  }
  wide() {
    return this.bytes(this.number() * 2).toString("utf16le");
  }
}

function* records(journal: Buffer) {
  let at = 8;
  while (at + 2 < journal.length) {
    const size = journal.readUInt16LE(at),
      end = at + 2 + size;
    // The browser was stopped while it was writing the last record.
    if (!size || end > journal.length) return;
    yield { id: journal[at + 2], body: journal.subarray(at + 3, end) };
    at = end;
  }
}

function current({ pages, selected = Infinity }: Entry) {
  const order = [...pages.keys()].sort((a, b) => a - b);
  const index = order.find((n) => n >= selected) ?? order.at(-1);
  return index === undefined ? undefined : pages.get(index);
}

function prune(tab: Entry, from: number, count: number) {
  const moved = (n: number) =>
    n < from ? n : n < from + count ? undefined : n - count;
  tab.pages = new Map(
    [...tab.pages].flatMap(([n, page]) => {
      const next = moved(n);
      return next === undefined ? [] : [[next, page] as const];
    }),
  );
  if (tab.selected !== undefined)
    tab.selected = moved(tab.selected) ?? Math.max(0, from - 1);
}

class Session {
  private readonly entries = new Map<number, Entry>();
  private readonly names = new Map<string, string>();
  private entry(id: number) {
    let found = this.entries.get(id);
    if (!found) {
      found = {
        window: 0,
        place: Infinity,
        pages: new Map(),
        pinned: false,
        group: "",
      };
      this.entries.set(id, found);
    }
    return found;
  }
  apply(id: number, body: Buffer) {
    const fields = new Fields(body);
    if (id === kind.page || id === kind.groupName) fields.number();
    switch (id) {
      case kind.window: {
        const window = fields.number();
        this.entry(fields.number()).window = window;
        break;
      }
      case kind.place:
        this.entry(fields.number()).place = fields.number();
        break;
      case kind.page: {
        const tab = fields.number(),
          index = fields.number(),
          url = fields.text();
        this.entry(tab).pages.set(index, { url, title: fields.wide() });
        break;
      }
      case kind.selected:
        this.entry(fields.number()).selected = fields.number();
        break;
      case kind.pinned:
        this.entry(fields.number()).pinned = fields.bytes(1)[0] !== 0;
        break;
      case kind.closedTab:
        this.entries.delete(fields.number());
        break;
      case kind.closedWindow: {
        const window = fields.number();
        for (const [tab, entry] of this.entries)
          if (entry.window === window) this.entries.delete(tab);
        break;
      }
      case kind.pruned:
        prune(this.entry(fields.number()), fields.number(), fields.number());
        break;
      case kind.group: {
        const tab = this.entry(fields.number());
        fields.number();
        const token = fields.bytes(16).toString("hex");
        tab.group = fields.bytes(1)[0] ? token : "";
        break;
      }
      case kind.groupName:
        this.names.set(fields.bytes(16).toString("hex"), fields.wide());
        break;
    }
  }
  tabs() {
    const windows = [
      ...new Set([...this.entries.values()].map((tab) => tab.window)),
    ];
    return windows.flatMap((window) =>
      [...this.entries.values()]
        .filter((tab) => tab.window === window)
        // Equal places keep the order in which the tabs were opened.
        .sort((a, b) => (a.place === b.place ? 0 : a.place - b.place))
        .flatMap((tab) => {
          const page = current(tab);
          if (!page || !/^https?:/i.test(page.url) || !URL.canParse(page.url))
            return [];
          return [
            {
              ...page,
              pinned: tab.pinned,
              group: this.names.get(tab.group) ?? "",
            },
          ];
        }),
    );
  }
}

export const sessionJournal: SessionJournal = {
  tabs(journal) {
    if (
      journal.length < 8 ||
      journal.toString("latin1", 0, 4) !== "SNSS" ||
      !versions.includes(journal.readInt32LE(4))
    )
      throw Error("format");
    const session = new Session();
    for (const { id, body } of records(journal))
      try {
        session.apply(id, body);
      } catch (error) {
        // An unusual record says nothing about the others.
        if (!(error instanceof RangeError)) throw error;
      }
    return session.tabs();
  },
};
