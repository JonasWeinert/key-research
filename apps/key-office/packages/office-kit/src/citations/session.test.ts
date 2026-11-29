import { describe, expect, it } from "vitest";
import type { BibliographyUpdate, DocCitation } from "../engine/protocol";
import { devCitationProvider } from "./dev-provider";
import { citeHref, parseCiteHref, splitLocator, type CitationData, type CitationTarget, type NotePlacement } from "./model";
import { CitationSession } from "./session";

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
