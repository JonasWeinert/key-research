import { describe, expect, it } from "vitest";
import type { BibliographyUpdate, DocCitation } from "../engine/protocol";
import { devCitationProvider } from "./dev-provider";
import { citeHref, parseCiteHref, splitLocator, type CitationData, type CitationTarget, type NotePlacement } from "./model";
import { CitationSession } from "./session";
import { CITATIONS_PANE, CONVERT_DIALOG, CitationController } from "./controller";
import type { EditorController } from "../state/editor";

/** An in-memory document: citations in order, a revision, data, and a log of writes. */
class FakeDoc implements CitationTarget {
  rev = 1;
  cites: DocCitation[] = [];
  data: CitationData | null = null;
  bibliography: BibliographyUpdate | null = null;
  applies: { updates: { id: string; text: string; href?: string }[]; bibliography?: BibliographyUpdate }[] = [];
  placed: { ids: string[]; note: NotePlacement }[] = [];
  private next = 1;
  add(kind: DocCitation["kind"], extra: Partial<DocCitation> = {}): DocCitation {
    const c: DocCitation = { id: `c${this.next++}`, kind, text: "(…)", noteIndex: 0, where: null, ...extra };
    this.cites.push(c);
    this.rev++;
    return c;
  }
  key(items: { id: string; locator?: string }[], noteIndex = 0) {
    return this.add("key", { href: citeHref(items), noteIndex });
  }
  revision() {
    return this.rev;
  }
  async list() {
    return this.cites.map((c) => ({ ...c }));
  }
  async apply(updates: { id: string; text: string; href?: string }[], bibliography?: BibliographyUpdate) {
    this.applies.push({ updates, bibliography });
    for (const u of updates) {
      const c = this.cites.find((x) => x.id === u.id)!;
      c.text = u.text;
      if (u.href) c.href = u.href;
    }
    if (bibliography) this.bibliography = bibliography;
    this.rev++;
  }
  async insert(href: string, text: string, note: NotePlacement) {
    const notes = this.cites.filter((c) => c.noteIndex > 0).length;
    return this.add("key", { href, text, noteIndex: note ? notes + 1 : 0 }).id;
  }
  async insertBibliography(b: BibliographyUpdate) {
    this.bibliography = b;
    this.rev++;
  }
  async convert(conversions: { id: string; href: string; text: string }[]) {
    for (const v of conversions) Object.assign(this.cites.find((c) => c.id === v.id)!, { kind: "key", href: v.href, text: v.text, embedded: undefined, items: undefined });
    this.rev++;
  }
  async place(ids: string[], note: NotePlacement) {
    this.placed.push({ ids, note });
    let n = 0;
    for (const c of this.cites) if (ids.includes(c.id)) c.noteIndex = note ? ++n : 0;
    this.rev++;
  }
  async select() {}
  async remove(id: string) {
    this.cites = this.cites.filter((c) => c.id !== id);
    this.rev++;
  }
  async at() {
    return null;
  }
  async getData() {
    return this.data;
  }
  async setData(d: CitationData) {
    this.data = d;
  }
}

// Timers run at once (the debounce is not what these tests are about).
const now = (run: () => void) => {
  queueMicrotask(run);
  return () => {};
};
const settle = () => new Promise((r) => setTimeout(r, 5));

describe("round-trip documents", () => {
  it("format in the document's own style, never store the host's round-trip notice, and switch to Key's format", async () => {
    const doc = new FakeDoc();
    doc.key([{ id: "vaswani2017" }]);
    let switched = 0;
    const target = Object.assign(doc, { useKeyFormat: async () => void switched++ });
    target.data = { style: "apa", roundTrip: { format: "word", manager: "Word", support: "full", converted: 1, kept: 0, styleId: "ieee" } };
    const s = new CitationSession(target, devCitationProvider(), { setTimer: now });
    await s.open();
    expect(s.state.roundTrip?.manager).toBe("Word");
    // Key has the document's own style: it is the one, and a Word document offers Word's styles.
    expect(s.state.style).toBe("ieee");
    expect(s.state.styles.map((x) => x.id)).toEqual(["apa", "ieee"]);
    expect(doc.data?.roundTrip).toBeUndefined();
    await s.useKeyFormat();
    expect(switched).toBe(1);
    expect(s.state.roundTrip).toBeUndefined();
    expect(s.state.styles.map((x) => x.id)).toContain("chicago-note");
  });
});

describe("the document's citation format", () => {
  it("is Key's by default, and choosing Zotero's or EndNote's makes the document round-trip for that manager", async () => {
    const doc = new FakeDoc();
    doc.key([{ id: "vaswani2017" }]);
    const asked: string[] = [];
    const rt = (format: "zotero" | "endnote", manager: string) => ({ format, manager, support: format === "zotero" ? ("full" as const) : ("partial" as const), converted: 0, kept: 0 });
    const target = Object.assign(doc, {
      setFormat: async (format: "key" | "zotero" | "endnote") => {
        asked.push(format);
        return format === "key" ? { changed: true } : { changed: true, roundTrip: rt(format, format === "zotero" ? "Zotero" : "EndNote") };
      },
    });
    const s = new CitationSession(target, devCitationProvider(), { setTimer: now });
    await s.open();
    expect(s.canSetFormat()).toBe(true);
    expect(s.format()).toBe("key");
    await s.setFormat("endnote");
    expect(s.format()).toBe("endnote");
    expect(s.state.roundTrip?.manager).toBe("EndNote");
    await s.setFormat("key");
    expect(s.state.roundTrip).toBeUndefined();
    expect(s.format()).toBe("key");
    expect(asked).toEqual(["endnote", "key"]);
  });
});

describe("citation refresh", () => {
  it("formats every citation in one batch and rewrites only what changed, with the bibliography", async () => {
    const doc = new FakeDoc();
    doc.key([{ id: "vaswani2017" }]);
    doc.key([{ id: "narang2021", locator: "4" }]);
    const provider = devCitationProvider();
    let calls = 0;
    const format = provider.format;
    provider.format = (...a) => (calls++, format(...a));
    const s = new CitationSession(doc, provider, { setTimer: now });
    await s.open();
    expect(calls).toBe(1);
    expect(doc.applies).toHaveLength(1);
    expect(doc.cites.map((c) => c.text)).toEqual(["(Vaswani & Shazeer, 2017)", "(Narang et al., 2021, p. 4)"]);
    expect(doc.bibliography?.entries.map((e) => e.id)).toEqual(["narang2021", "vaswani2017"]);
    // The document keeps its style and the works' CSL-JSON.
    expect(doc.data?.style).toBe("apa");
    expect((doc.data?.items as { id: string }[]).map((i) => i.id)).toEqual(["vaswani2017", "narang2021"]);

    // Nothing changed: no new format, no write.
    await s.refresh(false);
    expect(calls).toBe(1);
    // Forced, same result: formats, writes nothing.
    await s.refresh(true);
    expect(calls).toBe(2);
    expect(doc.applies).toHaveLength(1);
  });

  it("leaves an unchanged document alone on open", async () => {
    const doc = new FakeDoc();
    doc.key([{ id: "doe2020" }]);
    await new CitationSession(doc, devCitationProvider(), { setTimer: now }).open();
    expect(doc.applies).toHaveLength(1);
    const reopened = new FakeDoc();
    reopened.cites = doc.cites.map((c) => ({ ...c }));
    reopened.data = doc.data;
    await new CitationSession(reopened, devCitationProvider(), { setTimer: now }).open();
    expect(reopened.applies).toHaveLength(0);
  });

  it("formats works the library lacks from the CSL-JSON the document carries", async () => {
    const doc = new FakeDoc();
    doc.key([{ id: "colleague1" }]);
    doc.data = { style: "apa", items: [{ id: "colleague1", title: "Shared Paper", author: [{ family: "Ito", given: "Mai" }], issued: { "date-parts": [[2018]] } }] };
    const s = new CitationSession(doc, devCitationProvider(), { setTimer: now });
    await s.open();
    expect(doc.cites[0].text).toBe("(Ito, 2018)");
    expect(s.state.missing).toEqual([]);
    // Still carried (the library has nothing to replace it with).
    expect((doc.data?.items as { id: string }[]).map((i) => i.id)).toEqual(["colleague1"]);
  });

  it("drops a render the user's edits overtook and renders again", async () => {
    const doc = new FakeDoc();
    doc.key([{ id: "vaswani2017" }]);
    const provider = devCitationProvider();
    const format = provider.format;
    let first = true;
    provider.format = async (...a) => {
      const out = await format(...a);
      // A citation added while Key was formatting.
      if (first) doc.key([{ id: "doe2020" }]);
      first = false;
      return out;
    };
    const s = new CitationSession(doc, provider, { setTimer: now });
    await s.open();
    await settle();
    expect(doc.cites.map((c) => c.text)).toEqual(["(Vaswani & Shazeer, 2017)", "(Doe, 2020)"]);
    expect(s.state.citations).toHaveLength(2);
  });

  it("moves citations into footnotes for a note style and back", async () => {
    const doc = new FakeDoc();
    doc.key([{ id: "vaswani2017" }]);
    doc.key([{ id: "vaswani2017", locator: "3" }]);
    const s = new CitationSession(doc, devCitationProvider(), { setTimer: now });
    await s.open();
    await s.setStyle("chicago-note");
    expect(doc.placed).toEqual([{ ids: ["c1", "c2"], note: 1 }]);
    expect(doc.cites.map((c) => [c.noteIndex, c.text])).toEqual([
      [1, "Ashish Vaswani, Noam Shazeer, Attention Is All You Need (2017)."],
      [2, "Ibid., 3."],
    ]);
    // New citations go into a footnote too.
    await s.insert([{ id: "doe2020" }]);
    expect(doc.cites[2].noteIndex).toBe(3);
    await s.setStyle("ieee");
    expect(doc.placed[1]).toEqual({ ids: ["c1", "c2", "c3"], note: 0 });
    await settle();
    expect(doc.cites.map((c) => c.text)).toEqual(["[1]", "[1, p. 3]", "[2]"]);
    expect(doc.data?.style).toBe("ieee");
  });

  it("edits a citation's works and address", async () => {
    const doc = new FakeDoc();
    const c = doc.key([{ id: "vaswani2017" }]);
    const s = new CitationSession(doc, devCitationProvider(), { setTimer: now });
    await s.open();
    await s.edit(c.id, [{ id: "vaswani2017", locator: "5", prefix: "see" }, { id: "doe2020" }]);
    await settle();
    expect(parseCiteHref(doc.cites[0].href)).toEqual([{ id: "vaswani2017", locator: "5", prefix: "see" }, { id: "doe2020" }]);
    expect(doc.cites[0].text).toBe("(see Vaswani & Shazeer, 2017, p. 5; Doe, 2020)");
  });

  it("converts other managers' citations it can import and keeps the rest", async () => {
    const doc = new FakeDoc();
    doc.add("zotero", { text: "(Okafor, 2023, p. 9)", items: [{ id: "http://zotero.org/users/1/items/AB", locator: "9" }], embedded: [{ id: "AB", title: "Open Shelves", author: [{ family: "Okafor", given: "Chidi" }], issued: { "date-parts": [[2023]] } }] });
    doc.add("word", { text: "(Lee 2001)" });
    const provider = devCitationProvider();
    const notes: string[] = [];
    const s = new CitationSession(doc, provider, { setTimer: now, notify: (m) => notes.push(m) });
    await s.open();
    expect(s.state.foreign).toHaveLength(2);
    expect(doc.applies).toHaveLength(0);
    const result = await s.convert();
    expect(result).toEqual({ converted: 1, kept: 1 });
    expect(doc.cites[0].kind).toBe("key");
    expect(parseCiteHref(doc.cites[0].href)).toEqual([{ id: "imported-6", locator: "9" }]);
    expect(doc.cites[0].text).toBe("(Okafor, 2023, p. 9)");
    expect(doc.cites[1].kind).toBe("word");
    expect(notes).toHaveLength(1);
  });

  it("flags retracted works after a render", async () => {
    const doc = new FakeDoc();
    doc.key([{ id: "smith2019" }]);
    const s = new CitationSession(doc, devCitationProvider(), { setTimer: now });
    await s.open();
    await settle();
    expect(s.state.issues).toEqual([{ id: "smith2019", severity: "error", message: "“A Result That Did Not Hold” was retracted.", citations: ["c1"] }]);
  });

  it("empties the bibliography when the last citation goes", async () => {
    const doc = new FakeDoc();
    const c = doc.key([{ id: "doe2020" }]);
    const s = new CitationSession(doc, devCitationProvider(), { setTimer: now });
    await s.open();
    await s.remove(c.id);
    await settle();
    expect(doc.bibliography?.entries).toEqual([]);
  });
});

describe("editing a citation", () => {
  it("keeps one citation when its works are edited in the bubble and the document refreshes", async () => {
    // Reported: editing a citation duplicated the entries in it. A bubble edit rewrites the one
    // citation's address with its current text; the refresh after formats it once.
    const doc = new FakeDoc();
    const c = doc.key([{ id: "vaswani2017" }]);
    doc.key([{ id: "doe2020" }]);
    const s = new CitationSession(doc, devCitationProvider(), { setTimer: now });
    await s.open();
    await s.edit(c.id, [{ id: "vaswani2017", locator: "5" }], { merge: true });
    await s.edit(c.id, [{ id: "vaswani2017", locator: "5" }, { id: "doe2020" }], { merge: true });
    await settle();
    await s.refresh(true);
    expect(doc.cites.map((x) => x.text)).toEqual(["(Vaswani & Shazeer, 2017, p. 5; Doe, 2020)", "(Doe, 2020)"]);
    expect(s.state.citations.map((x) => x.items.map((i) => i.id))).toEqual([["vaswani2017", "doe2020"], ["doe2020"]]);
    // Each write named the citation once.
    for (const a of doc.applies) expect(new Set(a.updates.map((u) => u.id)).size).toBe(a.updates.length);
  });
});

/** The controller over a FakeDoc, with an editor that records the sheets and panes it opens. */
function controllerOver(doc: FakeDoc) {
  const opened: { id: string; props?: Record<string, unknown> }[] = [];
  const panes: string[] = [];
  const off = () => () => {};
  const editor = {
    registry: { citationTarget: () => doc },
    host: { notify: () => {} },
    state: { rev: 1, selection: { collapsed: true, rects: [] }, panes: [] },
    onPatch: off,
    onText: off,
    onKey: off,
    onPointer: off,
    openDialog: (id: string, props?: Record<string, unknown>) => opened.push({ id, props }),
    togglePane: (id: string) => panes.push(id),
    focus: () => {},
    setDecorations: () => {},
    toClient: () => null,
  } as unknown as EditorController;
  const c = new CitationController(editor, devCitationProvider());
  return { c, opened, panes };
}

describe("changing the style", () => {
  it("asks to convert other managers' citations first, and changes it once they are", async () => {
    const doc = new FakeDoc();
    doc.key([{ id: "vaswani2017" }]);
    doc.add("zotero", { text: "(Okafor, 2023)", items: [{ id: "http://zotero.org/users/1/items/AB" }], embedded: [{ id: "AB", title: "Open Shelves", author: [{ family: "Okafor", given: "Chidi" }], issued: { "date-parts": [[2023]] } }] });
    const { c, opened } = controllerOver(doc);
    await c.session.open();
    expect(await c.chooseStyle("ieee")).toBe(false);
    expect(opened).toEqual([{ id: CONVERT_DIALOG, props: { style: "ieee" } }]);
    expect(c.session.state.style).toBe("apa");
    expect(doc.cites[0].text).toBe("(Vaswani & Shazeer, 2017)");
    c.dispose();
  });

  it("changes it at once when every citation is Key's (a round-trip document lists its citations as Key's)", async () => {
    const doc = new FakeDoc();
    doc.key([{ id: "vaswani2017" }]);
    doc.key([{ id: "doe2020" }]);
    const { c, opened } = controllerOver(doc);
    await c.session.open();
    expect(await c.chooseStyle("ieee")).toBe(true);
    await settle();
    expect(opened).toEqual([]);
    expect(doc.cites.map((x) => x.text)).toEqual(["[1]", "[2]"]);
    c.dispose();
  });

  it("shows and hides the Citations pane with ⌃⌘⇧C", async () => {
    const doc = new FakeDoc();
    const { c, panes } = controllerOver(doc);
    const handled = (c as unknown as { key(e: Partial<KeyboardEvent>): boolean }).key({ code: "KeyC", key: "C", metaKey: true, ctrlKey: true, shiftKey: true, altKey: false });
    expect(handled).toBe(true);
    expect(panes).toEqual([CITATIONS_PANE]);
    c.dispose();
  });
});

describe("citation model", () => {
  it("reads a locator typed after the query", () => {
    expect(splitLocator("narang p. 12")).toEqual({ query: "narang", locator: "12" });
    expect(splitLocator("doe ch. 3")).toEqual({ query: "doe", locator: "3", label: "chapter" });
    expect(splitLocator("attention")).toEqual({ query: "attention" });
  });
  it("round-trips the notes' address", () => {
    const href = citeHref([{ id: "a b", locator: "4", label: "page", suppressAuthor: true }]);
    expect(href.startsWith("key://source/a%20b?cite=")).toBe(true);
    expect(parseCiteHref(href)).toEqual([{ id: "a b", locator: "4", suppressAuthor: true }]);
    expect(parseCiteHref("key://source/xyz?page=2")).toEqual([{ id: "xyz", locator: "3" }]);
  });
});

describe('public citation hyperlinks',()=> {
  const publicHref = (items:{id:string}[]) => 'https://cite.example/r/-?k='+encodeURIComponent(items[0].id)+'&w=ws&m=e30&cite='+encodeURIComponent(JSON.stringify(items));
  it('awaits host links for insertion, edits and conversion without losing citation groups',async()=> {
    const doc = new FakeDoc();
    const provider = {...devCitationProvider(),href:async (items:{id:string}[])=>publicHref(items)};
    const s = new CitationSession(doc,provider);
    await s.open();
    try {
      const items = [{id:'vaswani2017',locator:'12'},{id:'kaplan2020',prefix:'see'}];
      const id = await s.insert(items);
      expect(doc.cites[0].href).toBe(publicHref(items));
      await s.edit(id!,[{id:'vaswani2017',locator:'20'}]);
      expect(parseCiteHref(doc.cites[0].href)).toEqual([{id:'vaswani2017',locator:'20'}]);
      const foreign = doc.add('zotero',{text:'(old)'});
      await s.convertResolved([{id:foreign.id,items}]);
      expect(doc.cites.find(c=>c.id === foreign.id)?.href).toBe(publicHref(items));
    } finally {s.dispose();}
  });
  it('drops a pending insertion when the document changes while the host builds its link',async()=> {
    const doc = new FakeDoc(); let finish!:(href:string)=>void;
    const s = new CitationSession(doc,{...devCitationProvider(),href:()=>new Promise<string>(r=>finish=r)});
    await s.open();
    const pending = s.insert([{id:'vaswani2017'}]);
    doc.rev++; finish(publicHref([{id:'vaswani2017'}]));
    expect(await pending).toBeNull(); expect(doc.cites).toHaveLength(0); s.dispose();
  });
  it('upgrades a public hyperlink even when citation text is unchanged',async()=> {
    const doc = new FakeDoc(); const c = doc.key([{id:'vaswani2017'}]); c.text='[1]';
    const href = publicHref([{id:'vaswani2017'}]);
    const s = new CitationSession(doc,{...devCitationProvider(),format:async()=>({citations:[{text:'[1]',html:'[1]',href}]})});
    await s.open(); expect(doc.cites[0].href).toBe(href); s.dispose();
  });
});
