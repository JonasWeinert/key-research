import { describe, expect, it } from "vitest";
import { OfficeActions, type ActionHosts } from "./office-actions";

/** A host whose document has two Key citations and one Zotero one, and a library that numbers them. */
function fake(options: { hasBibliography?: boolean } = {}) {
  const calls: { command: string; args: Record<string, unknown> }[] = [];
  const library: { command: string; args: Record<string, unknown>; workspaceId: string }[] = [];
  let citations = [
    { id: "c1", kind: "key", text: "(old)", items: [{ id: "w1" }] },
    { id: "z1", kind: "zotero", text: "(Zotero)" },
    { id: "c2", kind: "key", text: "[2]", items: [{ id: "w2" }], noteIndex: 0 },
  ];
  const hosts: ActionHosts = {
    office: async (command, args) => {
      calls.push({ command, args });
      if (command === "actions.list") return { result: { actions: [{ name: "document.info", title: "Info", description: "", kinds: ["docx", "pptx"], mutates: false, params: {}, result: {} }] } };
      const { action, params } = args as { action: string; params: Record<string, unknown> };
      switch (action) {
        case "citations.list":
          return { result: { citations, hasBibliography: !!options.hasBibliography } };
        case "document.info":
          return { result: { kind: "docx" } };
        case "citations.insert":
          citations = [{ id: "c3", kind: "key", text: String(params.text), items: params.items as never }, ...citations];
          return { result: { id: "c3", href: "key://source/w3" } };
        default:
          return { result: {} };
      }
    },
    library: async <T,>(command: string, args: Record<string, unknown>, workspaceId: string) => {
      library.push({ command, args, workspaceId });
      const cited = (args.citations as unknown[]) ?? [];
      return { citations: cited.map((_, i) => ({ text: `[${i + 1}]`, html: "" })), bibliography: args.bibliography ? { entries: [{ id: "w1", text: "One.", html: "One." }], hangingIndent: true } : undefined, noteStyle: false, missing: [] } as T;
    },
  };
  return { actions: new OfficeActions(hosts), calls, library, ran: (name: string) => calls.filter((c) => (c.args as { action?: string }).action === name).map((c) => (c.args as { params: Record<string, unknown> }).params) };
}

describe("OfficeActions", () => {
  it("lists the host's actions and Key's beside them, in one shape", async () => {
    const { actions } = fake();
    const names = (await actions.list()).map((a) => a.name);
    expect(names).toEqual(["document.info", "citations.refresh", "citations.cite"]);
    const cite = (await actions.list("pptx")).find((a) => a.name === "citations.cite")!;
    expect(cite.params).toMatchObject({ type: "object", required: ["doc", "workspaceId", "items"] });
  });

  it("runs the host's actions in the host, with the document beside the parameters", async () => {
    const { actions, calls } = fake();
    await actions.run("document.info", { doc: 4 });
    expect(calls.at(-1)).toEqual({ command: "actions.run", args: { action: "document.info", params: { doc: 4 }, doc: 4 } });
  });

  it("refreshes Key citations in document order through key-cite, leaving other managers' alone", async () => {
    const { actions, library, ran } = fake({ hasBibliography: true });
    const r = await actions.run("citations.refresh", { doc: 1, workspaceId: "ws", style: "ieee" });
    expect(library[0]).toMatchObject({ command: "store_cite_render", workspaceId: "ws", args: { citations: [{ items: [{ id: "w1" }] }, { items: [{ id: "w2" }] }], bibliography: true, style: "ieee" } });
    // c2 already reads [2]: only c1 changes; the bibliography there is rewritten.
    expect(ran("citations.update")).toEqual([{ doc: 1, updates: [{ id: "c1", text: "[1]" }], bibliography: { entries: [{ id: "w1", text: "One.", html: "One." }], hangingIndent: true } }]);
    expect(r).toEqual({ updated: 1, bibliography: "updated", missing: [] });
  });

  it("cites works, then refreshes the citations and puts a bibliography in when asked", async () => {
    const { actions, ran } = fake();
    const r = (await actions.run("citations.cite", { doc: 2, workspaceId: "ws", items: [{ id: "w3" }], anchor: "end", bibliography: "ensure" })) as Record<string, unknown>;
    expect(ran("citations.insert")).toEqual([{ doc: 2, items: [{ id: "w3" }], text: "[1]", anchor: "end" }]);
    expect(ran("citations.bibliography")).toEqual([{ doc: 2, entries: [{ id: "w1", text: "One.", html: "One." }], hangingIndent: true }]);
    expect(r).toMatchObject({ id: "c3", bibliography: "inserted" });
  });

  it("checks Key's actions' parameters before anything runs", async () => {
    const { actions, calls } = fake();
    await expect(actions.run("citations.cite", { doc: 1, items: [] })).rejects.toThrow("`workspaceId` is required");
    await expect(actions.run("citations.refresh", { doc: 1, workspaceId: "ws", colour: 1 })).rejects.toThrow("`colour` is not a parameter here");
    expect(calls).toEqual([]);
  });
});
