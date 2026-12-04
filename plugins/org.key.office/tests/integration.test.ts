// @vitest-environment jsdom
// The DOCX editor's citation glue: the same addresses as notes, page locators, Key's citation
// finder answering `pick`, short descriptions of cited works, and works embedded in another
// manager's citations joining the library once each.
import { describe, expect, it } from "vitest";
import { citeHref } from "../../org.key.notes/ui/note-editor/citations";
import { citationOfLink, citationProvider, citedItems, importEmbedded, pageOf } from "../ui/integration";
import { actionHost, ITEM13_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
// Citing goes through org.key.citations' seams (its renderer half, as the shell loads it).
import "../../org.key.citations/ui/index";

// Item 13: the same handlers answer typed actions, with the workspace in their arguments as
// the legacy commands that read it there received it.
const invoke = (handlers: Record<string, (args: any) => unknown>) => {
  const answer = (async (command: string, args?: Record<string, unknown>, workspaceId?: string) => {
    const handler = handlers[command];
    if (!handler) throw Error(`unexpected ${command}`);
    return handler(args ?? {});
  }) as any;
  const host = actionHost(answer, ITEM13_ROUTES);
  host.install();
  return host.invoke as any;
};

describe("DOCX citations in Key", () => {
  it("writes and reads the host public citation links", async () => {
    const items = [{ id: "a b", locator: "12", prefix: "see" }, { id: "c", suppressAuthor: true }];
    const publicHref = "https://cite.example/r/-?k=a%20b&w=w&m=e30&cite="+encodeURIComponent(JSON.stringify(items));
    const provider = citationProvider({ invoke: invoke({ store_cite_links: args => { expect(args.workspaceId).toBe("w"); expect(args.citations[0].items).toEqual(items); return [publicHref]; }, store_cite_styles: () => ({ styles: [], locales: [], style: "apa" }) }), workspaceId: "w", showPicker: () => {} });
    const href = await provider.href(items);
    expect(href).toBe(publicHref);
    expect(provider.parse(href)).toEqual(items);
    // A plain source link from an older note: its page is the locator.
    expect(citedItems("key://source/x#page%3A3")).toEqual([{ id: "x", locator: "4" }]);
    expect(citedItems("https://example.org")).toBeNull();
  });

  it("opens a citation's card for its public reference link, and the web for other links", () => {
    const items = [{ id: "a b", locator: "12" }];
    const publicHref = "https://cite.example/r/-?k=a%20b&w=w&m=e30&cite=" + encodeURIComponent(JSON.stringify(items));
    expect(citationOfLink(publicHref)).toEqual(items[0]);
    expect(citationOfLink("https://cite.example/r/doi:10.1%2Fx?k=s1&w=w&m=e30")).toEqual({ id: "s1" });
    expect(citationOfLink("key://source/x?cite=" + encodeURIComponent(JSON.stringify([{ id: "x" }])))).toEqual({ id: "x" });
    expect(citationOfLink("https://example.org/r/x")).toBeNull();
    expect(citationOfLink("https://example.org")).toBeNull();
  });

  it("asks the citation finder and answers what it chose", async () => {
    let request: any;
    const provider = citationProvider({ invoke: invoke({ store_cite_styles: () => ({ styles: [], locales: [], style: "apa" }) }), workspaceId: "w", showPicker: (r) => (request = r) });
    const options = { anchor: new DOMRect(), mode: "edit" as const, initial: [{ id: "a", locator: "4", narrative: true }], cited: [{ id: "a", count: 2 }], context: { before: "As shown ", after: "." }, styleClass: "in-text" as const };
    const answer = provider.pick(options);
    expect(request.options).toEqual(options);
    request.resolve([{ id: "b" }, { id: "a", locator: "4" }]);
    expect(await answer).toEqual([{ id: "b" }, { id: "a", locator: "4" }]);
  });

  it("describes cited works in one batch, with the checker's flags", async () => {
    const asked: any[] = [];
    const provider = citationProvider({
      invoke: invoke({
        store_cite_styles: () => ({ styles: [], locales: [], style: "apa" }),
        store_sources: (args) => (
          asked.push(args.ids),
          {
            items: [
              { id: "p", title: "Preprint", creators: [{ family: "Doe" }, { family: "Lee" }], year: 2021, itemType: "article", containerTitle: "arXiv" },
              { id: "r", title: "Gone", creators: [{ family: "Roe" }, { family: "A" }, { family: "B" }], retracted: 1 },
            ],
          }
        ),
        store_cite_check: () => ({ issues: [{ kind: "preprint", sourceId: "p" }, { kind: "fields", sourceId: "r" }] }),
      }),
      workspaceId: "w-describe",
      showPicker: () => {},
    });
    const works = await provider.describe!(["r", "missing", "p"]);
    expect(asked).toEqual([["r", "missing", "p"]]);
    expect(works).toEqual([
      { id: "r", title: "Gone", authors: "Roe et al.", flag: "retracted" },
      { id: "p", title: "Preprint", authors: "Doe & Lee", year: "2021", container: "arXiv", type: "article", flag: "preprint" },
    ]);
    // Known now: no second lookup.
    await provider.describe!(["p"]);
    expect(asked).toHaveLength(1);
  });

  it("opens a page locator at its 0-based page", () => {
    expect(pageOf({ locator: "12–14" })).toBe(11);
    expect(pageOf({ locator: "3", label: "chapter" })).toBeUndefined();
    expect(pageOf({})).toBeUndefined();
  });

  it("formats in one batch with note numbers and the document's own works", async () => {
    let request: any;
    const provider = citationProvider({
      invoke: invoke({
        store_cite_styles: () => ({ styles: [], locales: [], style: "apa" }),
        store_cite_render: (args) => ((request = args), { citations: [{ text: "(Doe, 2020)", html: "(Doe, 2020)" }, { text: "¹", html: "¹" }], missing: ["z"], noteStyle: false }),
      }),
      workspaceId: "w",
      showPicker: () => {},
    });
    const out = await provider.format([{ items: [{ id: "a" }], noteIndex: 0 }, { items: [{ id: "z" }], noteIndex: 2 }], { bibliography: false, style: "", items: [{ id: "z", title: "Elsewhere" }] });
    expect(request.citations).toEqual([{ items: [{ id: "a" }] }, { items: [{ id: "z" }], noteNumber: 2 }]);
    expect(request.cslItems).toEqual([{ id: "z", title: "Elsewhere" }]);
    expect(request.style).toBeUndefined();
    expect(out.citations.map((c) => c.text)).toEqual(["(Doe, 2020)", "¹"]);
    expect(out.missing).toEqual(["z"]);
  });

  it("imports embedded works once, reusing what the library has", async () => {
    let imported: unknown[] = [];
    const ids = await importEmbedded(
      invoke({
        store_biblio_preview: () => ({ rows: [{ duplicate: { sourceId: "known", kind: "exact" } }, { duplicate: null }, { duplicate: { sourceId: "#1", kind: "exact" } }, { duplicate: { sourceId: "maybe", kind: "possible" } }] }),
        store_biblio_import: (args) => ((imported = JSON.parse(args.text)), { createdIds: ["new1", "new3"] }),
      }),
      "w",
      [{ DOI: "10/a" }, { title: "B" }, { title: "B" }, { title: "D" }],
    );
    expect(imported).toEqual([{ title: "B" }, { title: "D" }]);
    expect(ids).toEqual(["known", "new1", "new1", "new3"]);
  });
});
