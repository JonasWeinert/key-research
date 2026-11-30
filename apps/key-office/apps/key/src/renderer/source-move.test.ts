// @vitest-environment jsdom
// The source move from the renderer's call sites: what each sends to `source_ingest` (the
// whole record: abstract, link, PDF address, identifiers, date, keywords), and the answers.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addWorkToLibrary, candidateFromWork, cleanCandidate, moveSource } from "./source-move";
import { workCandidate } from "./add-from-source";
import { recordCandidate, type DbRecord } from "./db-search-api";
import { onLibraryChanged } from "./library-nav";
import { actionHost, FOLDER_ROUTES } from "./test-action-host";

let sent: { command: string; args: any }[] = [];
const answer = (over: Record<string, unknown> = {}) => ({ state: "library", source: { id: "s1" }, sourceId: "s1", created: true, existed: false, matched: null, changed: [], conflicts: [], ...over });
const invoke = vi.fn(async (command: string, args: any) => {
  sent.push({ command, args });
  if (command === "source_ingest") return args.target.to === "inbox" ? answer({ state: "inbox", source: null, sourceId: null, itemId: "i1", created: false }) : answer();
  if (command === "web_add_to_library") return { source: { id: "s2" }, existed: true, created: false, changed: ["abstract"], conflicts: [] };
  throw Error(`unexpected ${command}`);
}) as any;

beforeEach(() => {
  sent = [];
  (window as any).key = { on: () => () => {}, tabAction: async () => {} };
  actionHost(invoke, FOLDER_ROUTES).install();
});

describe("the source move", () => {
  it("sends the candidate without blanks, with its origin and target, and says the library changed", async () => {
    let changed = 0;
    const off = onLibraryChanged(() => changed++);
    const out = await moveSource("w", { title: "A work", abstract: "Kept.", doi: "", url: null, keywords: [] }, { kind: "citation-panel" }, { collectionId: "c1" });
    off();
    expect(sent[0].command).toBe("source_ingest");
    expect(sent[0].args.candidate).toEqual({ title: "A work", abstract: "Kept." });
    expect(sent[0].args.target).toEqual({ to: "library", collectionId: "c1", collections: [] });
    expect(sent[0].args.origin).toEqual({ kind: "citation-panel" });
    expect(out.sourceId).toBe("s1");
    await new Promise((r) => setTimeout(r, 0));
    expect(changed).toBeGreaterThan(0);
  });

  it("adds a web result whole, to the library or the Inbox", async () => {
    const hit = { key: "k1", title: "Long attention", abstract: "About attention.", landingUrl: "https://example.org/a", pdfUrl: "https://example.org/a.pdf", doi: "10.1/a", foundBy: ["openalex"] };
    const library = await addWorkToLibrary(invoke, "w", hit, { origin: { kind: "web-search", query: "attention" } });
    expect(sent[0].command).toBe("web_add_to_library");
    expect(sent[0].args.work).toEqual(hit);
    expect(sent[0].args.origin).toEqual({ kind: "web-search", query: "attention" });
    expect(library).toMatchObject({ sourceId: "s2", existed: true, changed: ["abstract"], state: "library" });
    const inbox = await addWorkToLibrary(invoke, "w", hit, { inbox: true });
    expect(sent[1].command).toBe("source_ingest");
    expect(sent[1].args.target.to).toBe("inbox");
    expect(sent[1].args.candidate.work).toEqual({ title: "Long attention", abstract: "About attention.", landingUrl: "https://example.org/a", pdfUrl: "https://example.org/a.pdf", doi: "10.1/a" });
    expect(inbox).toMatchObject({ state: "inbox", itemId: "i1" });
  });

  it("keeps what a reader's card and a related-works list show", () => {
    const c = workCandidate({ title: "Cited", doi: "10.1/c", year: 2020, authors: ["Ada Lovelace"], container: "J", abstract: "The card's abstract.", pdfUrl: "https://example.org/c.pdf" });
    expect(c).toEqual({ kind: "reference", title: "Cited", doi: "10.1/c", year: 2020, containerTitle: "J", authors: ["Ada Lovelace"], abstract: "The card's abstract.", attachments: [{ kind: "pdf", url: "https://example.org/c.pdf" }] });
    // A bare link is a web page.
    expect(workCandidate({ title: null, url: "https://example.org/p" })).toMatchObject({ kind: "web", itemType: "webpage", title: "https://example.org/p", url: "https://example.org/p" });
    // An Inbox item's record wins over the summary.
    expect(workCandidate({ title: "T", candidate: { pages: "1-9", work: { title: "T" } } })).toMatchObject({ pages: "1-9", work: { title: "T" } });
  });

  it("keeps what a database record knows beyond a search result", () => {
    const record = { key: "k", provider: "econbiz", providerId: "1", title: "Paper", authors: ["A B"], date: "2020-05", publisher: "P", language: "de", keywords: ["x"], foundBy: ["econbiz"], provenance: [], duplicates: 0, ids: {} } as unknown as DbRecord;
    const c = cleanCandidate(recordCandidate(record));
    expect(c).toMatchObject({ date: "2020-05", publisher: "P", language: "de", keywords: ["x"], work: { title: "Paper", provider: "econbiz" } });
    expect((c.work as Record<string, unknown>).foundBy).toBeUndefined();
    expect(candidateFromWork({ key: "x", inLibrary: "s", title: "T" })).toEqual({ work: { title: "T" } });
  });
});
