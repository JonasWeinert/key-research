// What the picker's Quick Look steps through: its results that have something to show.
import { describe, expect, it } from "vitest";
import { lookEntryOfRow } from "../ui/search-picker/SearchPicker";
import { pickerHints } from "../ui/search-picker/KeyHints";
import type { Row } from "../ui/search-picker/picker-rows";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { webLookEntry } from "../../../apps/key-office/apps/key/src/renderer/source-move-look";

// How a web result looks as a source is the library's (`org.key.library.sourceMove`).
provideSeam("org.key.library", "org.key.library.sourceMove", { webLookEntry });

const item = (kind: string, id: string, title = id): Row => ({ type: "item", key: `${kind}:${id}`, group: { item: { kind, id, title }, matches: [] } } as unknown as Row);
const hit = { key: "doi:10.1/x", title: "A web work", authors: ["Ada Okafor"], year: 2024, venue: "Nature", abstract: "Bednets.", doi: "10.1/x", landingUrl: "https://example.org/x" };

describe("the picker's Quick Look", () => {
  it("previews sources, notes and files, not people, journals, topics or tags", () => {
    expect(lookEntryOfRow(item("source", "s1"))?.key).toBe("key://source/s1");
    expect(lookEntryOfRow(item("note", "n1"))?.key).toBe("key://note/n1");
    for (const kind of ["person", "venue", "topic", "tag"]) expect(lookEntryOfRow(item(kind, "e"))).toBeUndefined();
    expect(lookEntryOfRow({ type: "command", key: "c", command: {} } as unknown as Row)).toBeUndefined();
    expect(lookEntryOfRow({ type: "go-online", key: "go" })).toBeUndefined();
  });

  it("previews a cited work and a highlight as the library's, but not a document-only citation", () => {
    expect(lookEntryOfRow({ type: "work", key: "lib:s1", id: "s1", title: "T" })?.key).toBe("key://source/s1");
    expect(lookEntryOfRow({ type: "work", key: "hl:highlight:h1", id: "s1", title: "" })?.item?.anchor).toBe("highlight:h1");
    expect(lookEntryOfRow({ type: "work", key: "cited:doc:1", id: "doc:1", title: "" })).toBeUndefined();
  });

  it("previews a web result as a work, or as the library's source once added", () => {
    const row = { type: "web", key: "web:doi:10.1/x", hit } as unknown as Row;
    const entry = lookEntryOfRow(row);
    expect(entry?.work).toMatchObject({ title: "A web work", authors: ["Ada Okafor"], venue: "Nature", kindLabel: "Web result" });
    // The whole hit goes with it, for Quick Look's Add to library (the source move).
    expect((entry?.work as { hit?: unknown }).hit).toEqual(hit);
    expect(lookEntryOfRow(row, { "doi:10.1/x": "s9" })?.key).toBe("key://source/s9");
  });

  it("lists ⌘Y once in every mode's shortcuts", () => {
    for (const mode of ["search", "cite"] as const)
      for (const online of [false, true])
        for (const narrow of [false, true]) {
          const { all } = pickerHints({ mode, online, narrow });
          expect(all.filter((h) => h.keys === "⌘Y")).toHaveLength(1);
          expect(new Set(all.map((h) => h.keys)).size).toBe(all.length);
        }
  });
});
