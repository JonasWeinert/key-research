import { describe, expect, it } from "vitest";
import { OfficeActions, type ActionHosts } from "../main/office-actions";

/** A host whose document has two Key citations and one Zotero one, and a library that numbers them. */
function fake(options: { hasBibliography?: boolean; publicLinks?: boolean; pieces?: boolean } = {}) {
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
      return { ...(options.publicLinks ? { hrefs: (args.citations as {items:{id:string}[]}[]).map(c=>`https://cite.example/r/-?k=${c.items[0].id}&w=${workspaceId}&m=e30&cite=${encodeURIComponent(JSON.stringify(c.items))}`) } : {}), citations: (cited as { items: { id: string }[]; group?: string }[]).map((c, i) => ({ text: `[${i + 1}]`, html: "", ...(options.pieces ? { group: c.group ?? `g${i}`, pieces: c.items.map((w, n) => ({ text: n ? "]" : `[${i + 1}`, href: `https://cite.example/r/-?k=${w.id}&g=${c.group ?? `g${i}`}&n=${n}`, works: [n] })) } : {}) })), bibliography: args.bibliography ? { entries: [{ id: "w1", text: "One.", html: "One." }], hangingIndent: true } : undefined, noteStyle: false, missing: [] } as T;
    },
  };
  return { actions: new OfficeActions(hosts), calls, library, ran: (name: string) => calls.filter((c) => (c.args as { action?: string }).action === name).map((c) => (c.args as { params: Record<string, unknown> }).params) };
}

describe("OfficeActions", () => {
  it("lists the host's actions and Key's beside them, in one shape", async () => {
    const { actions } = fake();
    const names = (await actions.list()).map((a) => a.name);
    expect(names).toEqual(["document.info", "citations.refresh", "citations.cite", "citations.scan", "citations.pick", "citations.match", "citations.open", "addins.status", "addins.install", "addins.uninstall", "addins.setup"]);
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

  it("inserts one link per work and rewrites older one-link citations per work, keeping their group", async () => {
    const { actions, ran, library } = fake({ publicLinks: true, pieces: true });
    await actions.run("citations.cite", { doc: 2, workspaceId: "ws", items: [{ id: "w3" }] });
    expect(ran("citations.insert")[0]).toMatchObject({ pieces: [{ text: "[1", href: expect.stringContaining("k=w3&g=g0&n=0") }] });
    const updates = ran("citations.update").flatMap((p) => p.updates as { id: string; pieces?: { href: string }[] }[]);
    expect(updates.find((u) => u.id === "c2")?.pieces?.[0].href).toContain("k=w2");
    // A citation already in the per-work shape renders with its own group.
    const keyed = fake({ publicLinks: true, pieces: true });
    await keyed.actions.run("citations.refresh", { doc: 1, workspaceId: "ws" });
    expect(library.length).toBeGreaterThan(0);
    expect(keyed.library[0].args.citations).toEqual([{ items: [{ id: "w1" }] }, { items: [{ id: "w2" }] }]);
  });

  it("checks Key's actions' parameters before anything runs", async () => {
    const { actions, calls } = fake();
    await expect(actions.run("citations.cite", { doc: 1, items: [] })).rejects.toThrow("`workspaceId` is required");
    await expect(actions.run("citations.refresh", { doc: 1, workspaceId: "ws", colour: 1 })).rejects.toThrow("`colour` is not a parameter here");
    expect(calls).toEqual([]);
  });

  it("runs the add-in actions, which name an app and no document", async () => {
    const { calls } = fake();
    const status = { app: "word", state: "not-installed" };
    const actions = new OfficeActions({ office: async () => ({ result: {} }), library: async () => ({}) as never, addins: { status: () => status, install: async () => status, setup: async () => status } } as never);
    await expect(actions.run("addins.status", { app: "word" })).resolves.toBe(status);
    await expect(actions.run("addins.setup", { app: "word" })).resolves.toBe(status);
    await expect(actions.run("citations.refresh", { workspaceId: "ws", doc: "1" })).rejects.toThrow("`doc` must be a document id");
    expect(calls).toEqual([]);
  });

  it("opens Key's finder and cited works for Key Cite in Word, and no document is touched", async () => {
    const asked: unknown[] = [];
    const opened: string[] = [];
    const actions = new OfficeActions({
      office: async () => ({ result: {} }),
      library: async () => ({}) as never,
      pick: async (request: unknown) => (asked.push(request), [{ id: "w1", locator: "4" }]),
      openLink: (url: string) => void opened.push(url),
    } as never);
    await expect(actions.run("citations.pick", { workspaceId: "ws", mode: "insert", styleClass: "in-text" })).resolves.toEqual({ items: [{ id: "w1", locator: "4" }] });
    expect(asked).toEqual([{ workspaceId: "ws", options: { mode: "insert", styleClass: "in-text" } }]);
    await actions.run("citations.open", { href: "key://source/w1?cite=x" });
    expect(opened).toEqual(["key://source/w1?cite=x"]);
    await expect(actions.run("citations.open", { href: "https://example.com" })).rejects.toThrow("key://source/");
  });

  it("matches other managers' works with the library: a Zotero item Key synced, a DOI, none", async () => {
    const asked: unknown[] = [];
    const actions = new OfficeActions({
      office: async () => ({ result: {} }),
      library: async (command: string, args: { works: { key: string }[] }) => (asked.push([command, args]), [{ key: "0", sourceId: "s-z", title: "Z", certain: true }, { key: "1", sourceId: "s-doi", title: "D", certain: false }]),
    } as never);
    const works = [{ id: "http://zotero.org/users/1/items/ABCD1234" }, { DOI: "10.1/x", title: "D" }, { title: "Nowhere" }];
    await expect(actions.run("citations.match", { workspaceId: "ws", works })).resolves.toEqual({
      matches: [{ id: "s-z", certain: true, title: "Z" }, { id: "s-doi", certain: false, title: "D" }, { id: null, certain: false }],
    });
    const [command, args] = asked[0] as [string, { works: Record<string, unknown>[] }];
    expect(command).toBe("store_match_identifiers");
    expect(args.works[0]).toMatchObject({ key: "0", zotero: "http://zotero.org/users/1/items/ABCD1234", id: undefined });
    expect(args.works[1]).toMatchObject({ key: "1", doi: "10.1/x" });
    await expect(actions.run("citations.match", { workspaceId: "ws", works: [] })).resolves.toEqual({ matches: [] });
  });

  it("scans plain-text citations: looks the named authors up, matches, and converts one in place", async () => {
    const calls: { action: string; params: Record<string, unknown> }[] = [];
    const library: { command: string; args: Record<string, unknown> }[] = [];
    const doe = { id: "w9", title: "Sleep", author: [{ family: "Doe" }], issued: { "date-parts": [[2020]] } };
    const hosts: ActionHosts = {
      office: async (_command, args) => {
        const { action, params } = args as { action: string; params: Record<string, unknown> };
        calls.push({ action, params });
        if (action === "citations.scanText") return { result: { names: ["doe"], references: [], found: [{ text: "(Doe, 2020)", occurrence: 0, cites: [{ matches: params.library ? ["w9"] : [] }] }] } };
        if (action === "citations.list") return { result: { citations: [], hasBibliography: false } };
        if (action === "document.info") return { result: { kind: "docx" } };
        if (action === "citations.insert") return { result: { id: "c1", href: "key://source/w9" } };
        return { result: {} };
      },
      library: async <T,>(command: string, args: Record<string, unknown>) => {
        library.push({ command, args });
        if (command === "store_search") return { hits: [{ sourceId: "w9" }] } as T;
        if (command === "store_cite_items") return [doe] as T;
        return { citations: [{ text: "(Doe 2020)", html: "" }], noteStyle: false, missing: [] } as T;
      },
    };
    const actions = new OfficeActions(hosts);
    const scanned = (await actions.run("citations.scan", { doc: 3, workspaceId: "ws" })) as { found: { cites: { matches: string[] }[] }[]; works: Record<string, { title: string; year: number }> };
    expect(library.slice(0, 2).map((l) => l.command)).toEqual(["store_search", "store_cite_items"]);
    expect(library[0].args).toMatchObject({ text: "doe", filters: [{ field: "creator", value: "doe", op: "contains" }] });
    expect(calls.filter((c) => c.action === "citations.scanText")[1].params.library).toEqual([doe]);
    expect(scanned.found[0].cites[0].matches).toEqual(["w9"]);
    expect(scanned.works.w9).toEqual({ title: "Sleep", authors: ["Doe"], year: 2020 });
    await actions.run("citations.cite", { doc: 3, workspaceId: "ws", items: [{ id: "w9" }], replace: { text: "(Doe, 2020)", occurrence: 0 } });
    expect(calls.find((c) => c.action === "citations.insert")?.params.replace).toEqual({ text: "(Doe, 2020)", occurrence: 0 });
  });
});
