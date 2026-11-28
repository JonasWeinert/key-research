// @vitest-environment jsdom
// The DOCX editor's citation glue: the same addresses as notes, page locators, and works
// embedded in another manager's citations joining the library once each.
import { describe, expect, it } from "vitest";
import { citeHref } from "../note-editor/citations";
import { citationProvider, citedItems, importEmbedded, pageOf } from "./integration";

const invoke = (handlers: Record<string, (args: any) => unknown>) =>
  (async (command: string, args?: Record<string, unknown>) => {
    const handler = handlers[command];
    if (!handler) throw Error(`unexpected ${command}`);
    return handler(args ?? {});
  }) as any;

describe("DOCX citations in Key", () => {
  it("writes and reads the notes' citation links", () => {
    const provider = citationProvider({ invoke: invoke({ store_cite_styles: () => ({ styles: [], locales: [], style: "apa" }) }), workspaceId: "w", showPicker: () => {} });
    const items = [{ id: "a b", locator: "12", prefix: "see" }, { id: "c", suppressAuthor: true }];
    const href = provider.href(items);
    expect(href).toBe(citeHref(items));
    expect(provider.parse(href)).toEqual(items);
    // A plain source link from an older note: its page is the locator.
    expect(citedItems("key://source/x#page%3A3")).toEqual([{ id: "x", locator: "4" }]);
    expect(citedItems("https://example.org")).toBeNull();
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
