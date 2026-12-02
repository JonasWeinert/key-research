import { describe, expect, it } from "vitest";
import { OfficeActions, type ActionHosts } from "../main/office-actions";

/** A host whose document has two Key citations and one Zotero one, and a library that numbers them. */
function fake(options: { hasBibliography?: boolean; publicLinks?: boolean } = {}) {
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
          return { result: { id: "c3", href: params.href ?? "key://source/w3" } };
        default:
          return { result: {} };
      }
    },
    library: async <T,>(command: string, args: Record<string, unknown>, workspaceId: string) => {
      library.push({ command, args, workspaceId });
      const cited = (args.citations as unknown[]) ?? [];
      return { ...(options.publicLinks ? { hrefs: (args.citations as {items:{id:string}[]}[]).map(c=>`https://cite.example/r/-?k=${c.items[0].id}&w=${workspaceId}&m=e30&cite=${encodeURIComponent(JSON.stringify(c.items))}`) } : {}), citations: cited.map((_, i) => ({ text: `[${i + 1}]`, html: "" })), bibliography: args.bibliography ? { entries: [{ id: "w1", text: "One.", html: "One." }], hangingIndent: true } : undefined, noteStyle: false, missing: [] } as T;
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

  it("inserts public hyperlinks and refreshes them even when text is unchanged", async () => {
    const {actions,ran} = fake({publicLinks:true});
    await actions.run("citations.cite",{doc:2,workspaceId:"ws",items:[{id:"w3",locator:"12"}]});
    expect(ran("citations.insert")[0]).toMatchObject({href:expect.stringMatching(/^https:\/\/cite.example\/r\//),items:[{id:"w3",locator:"12"}]});
    const updates = ran("citations.update").flatMap(p=>p.updates as {id:string;href?:string;items?:unknown}[]);
    expect(updates.find(u=>u.id === "c2")).toMatchObject({href:expect.stringMatching(/^https:/),items:[{id:"w2"}]});
  });

  it("checks Key's actions' parameters before anything runs", async () => {
    const { actions, calls } = fake();
    await expect(actions.run("citations.cite", { doc: 1, items: [] })).rejects.toThrow("`workspaceId` is required");
    await expect(actions.run("citations.refresh", { doc: 1, workspaceId: "ws", colour: 1 })).rejects.toThrow("`colour` is not a parameter here");
    expect(calls).toEqual([]);
  });
});
