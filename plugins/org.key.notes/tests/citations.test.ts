// @vitest-environment jsdom
import { afterAll, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { buildSchemaExtensions, serializeNote } from "../ui/note-editor/schema";
import { citeHref, citeItemsOf, citedSources, noteCitations, rewriteCitations } from "../ui/note-editor/citations";
import { itemFromHref } from "../ui/note-editor/types";

const editor = new Editor({ extensions: buildSchemaExtensions(), content: "" });
afterAll(() => editor.destroy());

describe("citations in notes", () => {
  it("keeps the cited works in the link", () => {
    const href = citeHref([
      { id: "a b", locator: "12–14", label: "page", prefix: "see (also)" },
      { id: "c", suppressAuthor: true, label: "chapter", locator: "3" },
    ]);
    expect(href).not.toMatch(/[()\s]/);
    expect(itemFromHref(href)).toEqual({ kind: "source", id: "a b", anchor: "page:11" });
    expect(citeItemsOf(href)).toEqual([
      { id: "a b", locator: "12–14", prefix: "see (also)" },
      { id: "c", locator: "3", label: "chapter", suppressAuthor: true },
    ]);
    expect(citeItemsOf("key://source/x#page:3")).toBeNull();
  });

  it("opens a cited page where the citation's locator says", () => {
    expect(itemFromHref(citeHref([{ id: "s1", locator: "3" }]))).toEqual({ kind: "source", id: "s1", anchor: "page:2" });
    expect(itemFromHref(citeHref([{ id: "s1", locator: "12-14" }]))?.anchor).toBe("page:11");
    expect(itemFromHref(citeHref([{ id: "s1", locator: "4", label: "chapter" }]))?.anchor).toBeUndefined();
    expect(itemFromHref(citeHref([{ id: "s1" }]))?.anchor).toBeUndefined();
  });

  it("finds citations old and new, and round-trips them through Markdown", () => {
    const href = citeHref([{ id: "s1", locator: "4" }, { id: "s2" }]);
    const md = `One [(Doe, 2020, p. 5)](key://source/s0#page:4), two [(Doe, 2020; Roe, 2021)](${href}) and a [title link](key://source/s3).`;
    editor.commands.setContent(md, { contentType: "markdown" });
    const cites = noteCitations(editor.state.doc);
    expect(cites.map((c) => c.items)).toEqual([[{ id: "s0", locator: "5" }], [{ id: "s1", locator: "4" }, { id: "s2" }]]);
    expect(cites[1].explicit).toBe(true);
    expect(citedSources(editor.state.doc)).toEqual(["s0", "s1", "s2", "s3"]);
    expect(serializeNote(editor)).toContain(`(${href})`);
  });

  it("reads a citation of one link per work as one citation, and a group used again apart as its own", () => {
    const base = citeHref([{ id: "s1", locator: "4" }, { id: "s2" }]);
    const a = `${base}&g=g1&n=0`, b = `${base.replace("key://source/s1", "key://source/s2")}&g=g1&n=1`;
    editor.commands.setContent(`See [(Doe, 2020, p. 4; ](${a})[Roe, 2021)](${b}) and [(Doe, 2020, p. 4)](${a}).`, { contentType: "markdown" });
    const cites = noteCitations(editor.state.doc);
    expect(cites.map((c) => [c.text, c.hrefs.length, c.group])).toEqual([["(Doe, 2020, p. 4; Roe, 2021)", 2, "g1"], ["(Doe, 2020, p. 4)", 1, "g1"]]);
    expect(cites[0].items).toEqual([{ id: "s1", locator: "4" }, { id: "s2" }]);
  });

  it("rewrites the works a citation cites (checker fixes)", () => {
    const href = citeHref([{ id: "pre", locator: "12-14" }]);
    editor.commands.setContent(`Claim [(Doe, 2020)](${href}).`, { contentType: "markdown" });
    rewriteCitations(editor, (item) => (item.id === "pre" ? { ...item, id: "pub", locator: "12–14" } : item));
    const [cite] = noteCitations(editor.state.doc);
    expect(cite.items).toEqual([{ id: "pub", locator: "12–14" }]);
    expect(cite.text).toBe("(Doe, 2020)");
  });
});
