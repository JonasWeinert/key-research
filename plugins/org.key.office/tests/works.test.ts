// @vitest-environment jsdom
// A document's works and the library: certain, likely and no matches (a Zotero URI among
// them), asked once until the library changes, and adding without duplicating.
import { actionHost, ITEM13_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { citationProvider } from "../ui/integration";
import { addWorks, matchQuery, matchWorks, zoteroUri } from "../ui/works";
// Citing goes through org.key.citations' seams (its renderer half, as the shell loads it).
import "../../org.key.citations/ui/index";

const SOURCES: Record<string, Record<string, unknown>> = {
  doi: { id: "doi", title: "Measuring attention in reading", creators: [{ family: "Doe" }], year: 2020 },
  zot: { id: "zot", title: "Synced paper", creators: [{ family: "Roe" }, { family: "Poe" }], year: 2018 },
  like: { id: "like", title: "Reading speed in adults", creators: [{ family: "Lee" }], year: 2019 },
};
const ITEMS = {
  doi: { id: "ITEM-1", type: "article-journal", title: "Measuring attention in reading", DOI: "https://doi.org/10.1/ABC", author: [{ family: "Doe", given: "Jane" }], issued: { "date-parts": [[2020]] } },
  zotero: { id: "http://zotero.org/users/42/items/ABCD2345", title: "Synced paper", uris: ["http://zotero.org/users/42/items/ABCD2345"] },
  likely: { title: "Reading Speed in Adults", author: [{ family: "Lee" }], issued: { "date-parts": [["2019"]] } },
  none: { title: "Nothing like it", author: [{ literal: "WHO" }], ISBN: ["978-0-262-03384-8"] },
};

let asked: any[][] = [];
let calls: string[] = [];
let ingested: any[] = [];
let created = 0;
const invoke = vi.fn(async (command: string, args: any = {}) => {
  calls.push(command);
  switch (command) {
    case "store_match_identifiers": {
      asked.push(args.works);
      const hits = [];
      for (const q of args.works) {
        if (q.doi === "https://doi.org/10.1/ABC") hits.push({ key: q.key, sourceId: "doi", title: "", kind: "doi", certain: true });
        else if (q.zotero) hits.push({ key: q.key, sourceId: "zot", title: "Synced paper", kind: "zotero", certain: true });
        else if (q.title === "Reading Speed in Adults") hits.push({ key: q.key, sourceId: "like", title: "Reading speed in adults", kind: "title", certain: false });
      }
      return hits;
    }
    case "store_sources":
      return { items: args.ids.flatMap((id: string) => (SOURCES[id] ? [SOURCES[id]] : [])) };
    case "store_cite_check":
      return { issues: [] };
    case "store_biblio_preview":
      return { rows: JSON.parse(args.text).map(() => ({ duplicate: null })) };
    case "store_biblio_import":
      return { createdIds: JSON.parse(args.text).map((_: unknown, i: number) => `new${i}`) };
    case "source_ingest": {
      ingested.push(args);
      const csl = args.candidate.csl ?? {};
      if (args.match !== "auto") return { state: "library", sourceId: args.match, existed: true, created: false, changed: [], conflicts: [] };
      if (csl.DOI === "10.9/x") return { state: "library", sourceId: "doi", existed: true, created: false, changed: ["abstract"], conflicts: [] };
      if (args.target.to === "inbox") return { state: "inbox", sourceId: null, itemId: "i1", existed: false, created: false, changed: [], conflicts: [] };
      return { state: "library", sourceId: `new${created++}`, existed: false, created: true, changed: [], conflicts: [] };
    }
    default:
      throw Error(`unexpected ${command}`);
  }
}) as any;

beforeEach(() => {
  asked = [];
  calls = [];
  ingested = [];
  created = 0;
  (window as any).key = { on: () => () => {}, tabAction: async () => {} };
  actionHost(invoke as never, ITEM13_ROUTES).install();
  libraryChanged();
});

describe("a document's works and the library", () => {
  it("reads what the matcher needs from CSL-JSON, a Zotero URI included", () => {
    expect(matchQuery(ITEMS.doi, "0")).toMatchObject({ key: "0", doi: "https://doi.org/10.1/ABC", title: "Measuring attention in reading", year: 2020, firstAuthor: "Doe", id: "ITEM-1" });
    expect(matchQuery(ITEMS.zotero, "1")).toMatchObject({ zotero: "http://zotero.org/users/42/items/ABCD2345", id: undefined });
    expect(matchQuery(ITEMS.likely, "2")).toMatchObject({ year: 2019, firstAuthor: "Lee" });
    expect(matchQuery(ITEMS.none, "3")).toMatchObject({ isbn: "978-0-262-03384-8", firstAuthor: "WHO" });
    expect(matchQuery({ id: "doc:3f2a" }, "4").id).toBeUndefined();
    expect(zoteroUri({ uri: "http://zotero.org/groups/7/items/ZZZZ9999" })).toBe("http://zotero.org/groups/7/items/ZZZZ9999");
  });

  it("answers certain, likely and none by index, once until the library changes", async () => {
    const items = [ITEMS.doi, ITEMS.zotero, ITEMS.likely, ITEMS.none, ITEMS.doi];
    const found = await matchWorks(invoke, "w", items);
    expect(found).toEqual([
      { status: "certain", id: "doi", reason: "Same DOI", label: "Doe 2020 — Measuring attention in reading" },
      { status: "certain", id: "zot", reason: "Synced from Zotero", label: "Roe & Poe 2018 — Synced paper" },
      { status: "likely", id: "like", reason: "Title, author and year agree", label: "Lee 2019 — Reading speed in adults" },
      { status: "none" },
      { status: "certain", id: "doi", reason: "Same DOI", label: "Doe 2020 — Measuring attention in reading" },
    ]);
    // The same work twice is asked once; asking again is answered from the cache.
    expect(asked).toHaveLength(1);
    expect(asked[0]).toHaveLength(4);
    await matchWorks(invoke, "w", [ITEMS.likely]);
    expect(asked).toHaveLength(1);
    libraryChanged();
    await matchWorks(invoke, "w", [ITEMS.likely]);
    expect(asked).toHaveLength(2);
  });

  it("moves works to the library or the Inbox with everything the document knows, reconciling what the library has", async () => {
    const withAbstract = { ...ITEMS.none, abstract: "What the citation panel showed.", URL: "https://example.org/none" };
    const library = await addWorks(invoke, "w", [ITEMS.doi, ITEMS.likely, withAbstract], "library");
    // The certain match keeps its id (and is reconciled into); a likely one is not taken for the same work.
    expect(library).toEqual(["doi", "new0", "new1"]);
    expect(ingested.map((a) => a.match)).toEqual(["doi", "auto", "auto"]);
    // The whole CSL item goes along: its abstract and link are not dropped on the way.
    expect(ingested[2].candidate.csl).toEqual(withAbstract);
    expect(ingested[2].origin).toMatchObject({ kind: "citation-panel" });
    expect(calls).not.toContain("store_biblio_import");

    ingested = [];
    const inbox = await addWorks(invoke, "w", [ITEMS.zotero, ITEMS.none, { title: "Has a DOI elsewhere", DOI: "10.9/x" }], "inbox");
    // In the Inbox is not in the library yet; the source move may find a work is in the library.
    expect(inbox).toEqual(["zot", null, "doi"]);
    expect(ingested.map((a) => a.target.to)).toEqual(["inbox", "inbox", "inbox"]);
  });

  it("lets document-only works pass without asking the library", async () => {
    const provider = citationProvider({ invoke, workspaceId: "w-doc", showPicker: () => {} });
    calls = [];
    expect(await provider.describe!(["doc:1"])).toEqual([]);
    expect(await provider.cslJson(["doc:1"])).toEqual([]);
    expect(await provider.check!(["doc:1"])).toEqual([]);
    expect(await provider.preview!({ id: "doc:1" })).toBeNull();
    expect(calls.filter((c) => c !== "store_cite_styles")).toEqual([]);
  });
});
