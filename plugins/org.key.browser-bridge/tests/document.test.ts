import { describe, expect, it, vi } from "vitest";
import { documentState } from "../main/document";
import { documentInput } from "../main/extension-api";
const workspace = { id: "w", name: "Library" };
const sources = [{ id: "s1", title: "Evidence", creators: [{ family: "Doe" }], year: 2024 }, { id: "s2", title: "Methods", creators: [{ literal: "WHO" }] }];
describe("browser Document view", () => {
  it("resolves cite keys in Rust, renders Docs citations again and counts what would change", async () => {
    const action = vi.fn(async (name: string, args: any) => {
      expect(args.workspaceId).toBe("w");
      if (name === "library.source.list") return { items: sources.filter(s => args.ids.includes(s.id)) };
      if (name === "library.cite.render") {
        expect(args.citations).toEqual([{ items: [{ id: "s1", locator: "4" }] }, { items: [{ id: "s2" }] }]);
        expect(args.style).toBe("apa"); expect(args.links).toBe(true);
        return { citations: [{ text: "(Doe, 2024, p. 4)" }, { text: "(WHO, n.d.)" }], hrefs: ["https://cite.test/a", "https://cite.test/b"], bibliography: { entries: [{ id: "s1", text: "Doe. (2024). Evidence." }, { id: "s2", text: "WHO. (n.d.). Methods." }], text: "", html: "" }, missing: [] };
      }
      throw Error(name);
    });
    const input = documentInput({ service: "google-docs", style: "apa", bibliography: ["Doe. (2024). Evidence."], citations: [
      { id: "c1", text: "(Doe, 2024, p. 4)", items: [{ id: "s1", locator: "4" }] },
      { id: "c2", text: "(WHO, 2020)", items: [{ id: "s2" }] },
      { id: "c3", text: "(Gone, 1999)", items: [{ id: "deleted" }] },
    ] });
    const state = await documentState(action as any, workspace, input);
    expect(action).not.toHaveBeenCalledWith("library.citationKey.sources", expect.anything());
    expect(state.citations.map(c => [c.id, c.changed, c.text])).toEqual([["c1", false, "(Doe, 2024, p. 4)"], ["c2", true, "(WHO, n.d.)"], ["c3", false, "(Gone, 1999)"]]);
    expect(state.citations[1].href).toBe("https://cite.test/b"); expect(state.citations[2].items[0]).toEqual({ id: "deleted", missing: true });
    expect(state.missing).toEqual(["deleted"]); expect(state.changes).toEqual({ citations: 1, bibliography: 1 });
  });
  it("joins a citation's links, one per work, back into one citation and renders it with its group", async () => {
    const a = "https://cite.test/r/-?k=s1&w=w&m=e30&cite=x&g=g1&n=0", b = "https://cite.test/r/-?k=s2&w=w&m=e30&cite=x&g=g1&n=1";
    const action = vi.fn(async (name: string, args: any) => {
      if (name === "library.cite.group") {
        expect(args.links).toEqual([{ href: a, text: "(Doe, 2024; " }, { href: b, text: "WHO)", between: "" }]);
        return { groups: [{ links: [0, 1], group: "g1", items: [{ id: "s1", locator: "4" }, { id: "s2" }], text: "(Doe, 2024; WHO)", legacy: false, repair: false }] };
      }
      if (name === "library.source.list") return { items: sources };
      if (name === "library.cite.render") {
        expect(args.citations).toEqual([{ items: [{ id: "s1", locator: "4" }, { id: "s2" }], group: "g1" }]);
        expect(args.as).toEqual(["html", "markdown"]);
        return { citations: [{ text: "(Doe, 2024, p. 4; WHO)", pieces: [{ text: "(Doe, 2024, p. 4; ", href: a }, { text: "WHO)", href: b }], group: "g1", written: { html: "<a>…</a>", markdown: "[…](…)" } }], hrefs: ["https://cite.test/one"], bibliography: { entries: [], text: "", html: "" }, missing: [] };
      }
      throw Error(name);
    });
    const input = documentInput({ service: "editor", bibliography: [], citations: [
      { id: "c1", text: "(Doe, 2024; ", href: a, items: [{ id: "s1", locator: "4" }, { id: "s2" }] },
      { id: "c2", text: "WHO)", href: b, between: "", items: [{ id: "s1", locator: "4" }, { id: "s2" }] },
    ] });
    const state = await documentState(action as any, workspace, input);
    expect(state.citations).toHaveLength(1);
    expect(state.citations[0]).toMatchObject({ id: "c1", links: ["c1", "c2"], changed: true, href: a, html: "<a>…</a>", markdown: "[…](…)" });
  });
  it("treats Overleaf's .bib as the bibliography and leaves LaTeX citations to LaTeX", async () => {
    const action = vi.fn(async (name: string, args: any) => {
      if (name === "library.citationKey.sources") { expect(args).toEqual({ workspaceId: "w", keys: ["doe2024", "who", "nobody"] }); return ["s1", "s2", null]; }
      if (name === "library.source.list") return { items: sources };
      if (name === "library.bibliography.copy") { expect(args).toEqual({ workspaceId: "w", ids: ["s1", "s2"], format: "bibtex" }); return "@article{doe2024}\n@misc{who}"; }
      throw Error(name);
    });
    const state = await documentState(action as any, workspace, documentInput({ service: "overleaf", bibliography: ["DOE2024"], citations: [{ id: "a", text: "\\cite{doe2024,who}", items: [{ key: "doe2024" }, { key: "who" }] }, { id: "b", text: "\\cite{nobody}", items: [{ key: "nobody" }] }] }));
    expect(state.citations[0].items.map(i => "title" in i && i.title)).toEqual(["Evidence", "Methods"]);
    expect(state.citations[1].items[0]).toEqual({ key: "nobody", missing: true });
    expect(state.bibliography).toEqual({ text: "@article{doe2024}\n@misc{who}", entries: ["doe2024", "who"] });
    expect(state.changes).toEqual({ citations: 0, bibliography: 1 }); expect(state.missing).toEqual(["nobody"]);
  });
  it("refuses unbounded or sourceless documents before calling Key", () => {
    expect(() => documentInput({ citations: [{ id: "c", items: [{}] }] })).toThrow(/source ID or cite key/);
    expect(() => documentInput({ citations: Array(5001).fill({ id: "c", items: [{ id: "s" }] }) })).toThrow(/5000/);
    expect(() => documentInput({ citations: [], locale: "x y" })).toThrow(/locale/);
    expect(documentInput({ citations: [], service: "word" }).service).toBe("editor");
  });
});
