import { mkdtemp, readFile, access, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { BrowserBridge } from "../main/bridge";
import { clipInput, type ExtensionApi } from "../main/extension-api";
/** Exercise the real bridge handler/authentication on streams, with no TCP socket. */
async function route(path: string, body?: unknown, headers: Record<string, string> = {}, api?: ExtensionApi, incoming = "unused") {
  const bridge = new BrowserBridge({ file: "unused", incoming, extension: api });
  (bridge as any).paired = [{ id: "chrome", token: "a".repeat(43), name: "Chrome", pairedAt: 1 }];
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === "string" ? body : JSON.stringify(body))]) as any;
  req.method = body === undefined ? "GET" : "POST";
  req.url = path;
  req.headers = { host: "127.0.0.1:47615", authorization: `Bearer ${"a".repeat(43)}`, ...headers };
  let status = 0, content = "";
  const res = { writeHead(s: number) { status = s; return this; }, end(b?: string) { content = b ?? ""; return this; } };
  await (bridge as any).handle(req, res);
  return { status, content };
}
const api = () => ({ info: vi.fn(async () => ({ canClip: true, canCite: true })), clip: vi.fn(async () => ({ id: "s", title: "Page" })), search: vi.fn(async () => ({ items: [{ id: "s", title: "Paper" }] })), cite: vi.fn(async () => ({ text: "(Doe)", href: "https://cite.test/r/-" })) });
describe("extension routes", () => {
  it("authenticates before reading or dispatching source and citation data", async () => {
    const service = api();
    for (const path of ["/clip", "/search", "/cite"]) {
      expect((await route(path, {}, { origin: "https://evil.test" }, service)).status).toBe(403);
      expect((await route(path, {}, { authorization: "Bearer wrong" }, service)).status).toBe(401);
    }
    expect((await route("/search", {}, { authorization: `Bearer ${"é".repeat(43)}` }, service)).status).toBe(401);
    expect(service.clip).not.toHaveBeenCalled();
    expect(service.search).not.toHaveBeenCalled();
    expect(service.cite).not.toHaveBeenCalled();
  });
  it("validates search, source ids and payloads and never exposes tokens", async () => {
    const service = api();
    const search = await route("/search", { query: "Doe", workspaceId: "w" }, {}, service);
    expect(search.status).toBe(200);
    expect(service.search).toHaveBeenCalledWith("Doe", "w");
    const cite = await route("/cite", { ids: ["s", "s"], workspaceId: "w" }, {}, service);
    expect(cite.status).toBe(200);
    expect(service.cite).toHaveBeenCalledWith(["s"], "w");
    expect(search.content + cite.content).not.toContain("a".repeat(43));
    for (const [path, body] of [["/search", { query: "x".repeat(501) }], ["/cite", { ids: [] }], ["/cite", { ids: [null] }], ["/clip", { kind: "bad" }], ["/search", "{"]]) {
      expect((await route(path as string, body, {}, service)).status).toBe(400);
    }
    expect((await route("/search", { query: "x" })).status).toBe(503);
    expect((await route("/search", "x".repeat(65537), {}, service)).status).toBe(413);
  });
  it("adds a document's .bib entries by key and a work by DOI only from valid, authenticated requests", async () => {
    const service = { ...api(), importBibliography: vi.fn(async () => ({ added: 1 })), addDoi: vi.fn(async () => ({ id: "s" })) };
    expect((await route("/import-bib", { text: "@misc{k}", keys: ["k"] }, { authorization: "Bearer wrong" }, service)).status).toBe(401);
    expect((await route("/import-bib", { text: "@misc{k}", keys: ["k", "k"], fileName: "refs.bib", workspaceId: "w" }, {}, service)).status).toBe(200);
    expect(service.importBibliography).toHaveBeenCalledWith({ text: "@misc{k}", keys: ["k"], fileName: "refs.bib", workspaceId: "w" });
    for (const body of [{ text: "", keys: ["k"] }, { text: "@misc{k}", keys: [] }, { text: "@misc{k}", keys: ["a b"] }, { text: "@misc{k}", keys: Array(501).fill("k") }]) expect((await route("/import-bib", body, {}, service)).status).toBe(400);
    expect((await route("/add-doi", { doi: "10.1016/j.cell.2024.01.001", url: "https://publisher.test/doi/10.1016/j.cell.2024.01.001", tags: ["to read"], collectionId: "" }, {}, service)).status).toBe(200);
    expect(service.addDoi).toHaveBeenCalledWith({ doi: "10.1016/j.cell.2024.01.001", url: "https://publisher.test/doi/10.1016/j.cell.2024.01.001", tags: ["to read"] });
    for (const body of [{ doi: "not a doi", url: "https://p.test/" }, { doi: "10.1016/x", url: "file:///etc/passwd" }]) expect((await route("/add-doi", body, {}, service)).status).toBe(400);
    expect((await route("/add-doi", { doi: "10.1016/x", url: "https://p.test/" }, {}, api())).status).toBe(400);
  });
  it("imports only authenticated PDF bytes and removes temporary files", async () => {
    const incoming = await mkdtemp(join(tmpdir(), "key-bridge-pdf-"));
    let file = "";
    const service = { ...api(), pdf: vi.fn(async (path: string, url: string, workspace?: string) => {
      file = path; expect(await readFile(path, "utf8")).toBe("%PDF-1.7 fixture");
      expect(url).toBe("https://publisher.test/a.pdf"); expect(workspace).toBe("w");
      return { id: "pdf", title: "Paper" };
    }) };
    const path = "/clip-pdf?url=https%3A%2F%2Fpublisher.test%2Fa.pdf&workspaceId=w";
    try {
      expect((await route(path, "%PDF-1.7 fixture", {}, service, incoming)).status).toBe(200);
      await expect(access(file)).rejects.toThrow();
      expect((await route(path, "<html>Sign in</html>", {}, service, incoming)).status).toBe(400);
      expect((await route(path, "%PDF-1.7 fixture", { origin: "https://evil.test" }, service, incoming)).status).toBe(403);
      expect(service.pdf).toHaveBeenCalledTimes(1);
    } finally { await rm(incoming, { recursive: true, force: true }); }
  });
  it("routes a full-text PDF, a fallback page and a transcript, bounded and validated", async () => {
    const incoming = await mkdtemp(join(tmpdir(), "key-bridge-full-text-"));
    const service = { ...api(), pdf: vi.fn(), fullText: vi.fn(async (input: any) => { if (input.kind === "pdf") expect(await readFile(input.path, "utf8")).toBe("%PDF-1.7 fixture"); return { id: input.sourceId, kind: input.kind }; }), transcript: vi.fn(async (input: any) => ({ id: input.sourceId, cues: 2 })) };
    try {
      const pdf = await route("/clip-pdf?url=https%3A%2F%2Fpublisher.test%2Fa.pdf&workspaceId=w&sourceId=s&fullText=1", "%PDF-1.7 fixture", {}, service, incoming);
      expect(pdf.status).toBe(200); expect(service.pdf).not.toHaveBeenCalled();
      expect(service.fullText).toHaveBeenCalledWith(expect.objectContaining({ sourceId: "s", kind: "pdf", url: "https://publisher.test/a.pdf", workspaceId: "w" }));
      expect((await route("/full-text", { sourceId: "s", workspaceId: "w", url: "https://publisher.test/a", reason: "check" }, {}, service)).status).toBe(200);
      expect(service.fullText).toHaveBeenLastCalledWith({ sourceId: "s", workspaceId: "w", kind: "page", url: "https://publisher.test/a", reason: "check" });
      for (const bad of [{ sourceId: "s", url: "file:///etc/passwd" }, { sourceId: "s", url: "https://p.test", reason: "because" }, { sourceId: "", url: "https://p.test" }, { sourceId: "s", url: "https://p.test", kind: "pdf", path: "/etc/passwd" }])
        if (bad.kind !== "pdf") expect((await route("/full-text", bad, {}, service)).status).toBe(400);
      // The page route never takes a file path: kind is always "page".
      await route("/full-text", { sourceId: "s", url: "https://p.test", kind: "pdf", path: "/etc/passwd" }, {}, service);
      expect(service.fullText.mock.calls.at(-1)![0]).toEqual({ sourceId: "s", kind: "page", url: "https://p.test/" });
      expect((await route("/transcript", { sourceId: "v", text: "WEBVTT", format: "webvtt", provider: "vimeo", language: "en", autoGenerated: false, via: "track", url: "https://vimeo.com/1" }, {}, service)).status).toBe(200);
      for (const bad of [{ sourceId: "v", text: "x", format: "ass", provider: "vimeo" }, { sourceId: "v", text: "x", format: "webvtt", provider: "evil" }, { sourceId: "v", text: "x", format: "webvtt", provider: "vimeo", language: "en us" }, { sourceId: "v", text: "x", format: "webvtt", provider: "vimeo", url: "javascript:x" }])
        expect((await route("/transcript", bad, {}, service)).status).toBe(400);
      expect(service.transcript).toHaveBeenCalledTimes(1);
      expect((await route("/transcript", { sourceId: "v" }, { origin: "https://evil.test" }, service)).status).toBe(403);
    } finally { await rm(incoming, { recursive: true, force: true }); }
  });
  it("accepts only bounded web capture evidence and discards extraneous commands", () => {
    const input = { kind: "page", url: "https://publisher.test/", pageUrl: "https://publisher.test/", title: "Paper", html: "<meta name=citation_title content=Paper>", command: "store_trash" };
    expect(clipInput(input)).not.toHaveProperty("command");
    for (const url of ["file:///private/data", "javascript:alert(1)", "https://user:pass@publisher.test/"]) expect(() => clipInput({ ...input, url })).toThrow();
    expect(() => clipInput({ ...input, html: "é".repeat(5 * 1024 * 1024) })).toThrow();
  });
  it("passes bounded page icon candidates through and refuses anything else", () => {
    const input = { kind: "page", url: "https://publisher.test/", pageUrl: "https://publisher.test/", title: "Paper", html: "" };
    const icons = [{ url: "https://publisher.test/icon.svg", rel: "icon", type: "image/svg+xml", extra: 1 }, { url: "data:image/png;base64,iVBORw0KGgo=", rel: "browser" }];
    expect(clipInput({ ...input, icons }).icons).toEqual([{ url: "https://publisher.test/icon.svg", rel: "icon", type: "image/svg+xml" }, { url: "data:image/png;base64,iVBORw0KGgo=", rel: "browser" }]);
    expect(clipInput(input)).not.toHaveProperty("icons");
    for (const bad of [[{ url: "file:///etc/passwd", rel: "icon" }], [{ url: "data:text/html,<script>", rel: "icon" }], [{ url: "https://a.test/s.css", rel: "stylesheet" }], Array(33).fill({ url: "https://a.test/i.png", rel: "icon" }), "icons"])
      expect(() => clipInput({ ...input, icons: bad })).toThrow();
  });
});

it("authenticates and validates the narrow bibliography-upsert route", async () => {
  const service = { ...api(), bibliography: vi.fn(async () => ({ text: "patched" })) };
  const payload = { existing: "unsaved bibliography", incoming: "@article{doe,title={Evidence}}", workspaceId: "w" };
  expect((await route("/bibtex", payload, { authorization: "Bearer wrong" }, service)).status).toBe(401);
  const result = await route("/bibtex", payload, {}, service); expect(result.status).toBe(200); expect(JSON.parse(result.content)).toEqual({ text: "patched" });
  expect(service.bibliography).toHaveBeenCalledWith(payload.existing, payload.incoming, "w");
  expect((await route("/bibtex", { ...payload, incoming: 42 }, {}, service)).status).toBe(400);
});

it("previews authenticated bounded HTML without allowing host commands or writes", async () => {
  const service = { ...api(), preview: vi.fn(async () => ({ candidate: { title: "Extracted" }, matches: [] })) };
  const input = { kind: "page", url: "https://publisher.test/", pageUrl: "https://publisher.test/", title: "Page", html: "<meta name=citation_title content=Extracted>", enrich: false, command: "store_trash", htmlPath: "/private/secret" };
  expect((await route("/preview", input, { origin: "https://evil.test" }, service)).status).toBe(403);
  expect((await route("/preview", input, { authorization: "Bearer wrong" }, service)).status).toBe(401);
  expect(service.preview).not.toHaveBeenCalled();
  const result = await route("/preview", input, {}, service); expect(result.status).toBe(200);
  expect(service.preview).toHaveBeenCalledWith({ kind: input.kind, url: input.url, pageUrl: input.pageUrl, title: input.title, html: input.html, enrich: false });
  expect(service.clip).not.toHaveBeenCalled();
  expect((await route("/preview", { ...input, enrich: "yes" }, {}, service)).status).toBe(400);
  expect((await route("/preview", { ...input, html: "é".repeat(5 * 1024 * 1024) }, {}, service)).status).toBe(413);
});

it("lists only authenticated destination data for a bounded selected workspace", async () => {
  const service={...api(),targets:vi.fn(async()=>({workspace:{id:"w"},workspaces:[{id:"w",name:"Research"}],collections:[]}))};
  expect((await route('/targets?workspaceId=w',undefined,{origin:'https://evil.test'},service)).status).toBe(403);
  expect(service.targets).not.toHaveBeenCalled();expect((await route('/targets?workspaceId=w',undefined,{},service)).status).toBe(200);
  expect(service.targets).toHaveBeenCalledWith('w');expect((await route('/targets?workspaceId='+ 'w'.repeat(201),undefined,{},service)).status).toBe(400);
});

it("bounds edited metadata, authors, notes and tags and rejects filesystem edits", async () => {
  const {draftInput}=await import('../main/extension-api');
  expect(draftInput({patch:{title:'Edited'},authors:['Jane Doe'],tags:['AI','AI'],note:'Note',savePdf:true,collectionId:'c',token:'secret'})).toEqual({patch:{title:'Edited'},authors:['Jane Doe'],tags:['AI'],note:'Note',savePdf:true,collectionId:'c'});
  for(const value of [{patch:{filePath:'/private/data'}},{patch:{title:42}},{authors:Array(201).fill('x')},{tags:[42]},{note:'x'.repeat(10001)},{savePdf:'yes'}])expect(()=>draftInput(value)).toThrow();
});

it("saves only a validated explicit draft through the authenticated route",async()=>{
 const service={...api(),save:vi.fn(async()=>({id:'s',title:'Saved'}))};const input={kind:'page',url:'https://publisher.test/',pageUrl:'https://publisher.test/',title:'Page',html:'<title>Page</title>',draft:{patch:{title:'Edited'},tags:['AI'],note:'Note',savePdf:true}};
 expect((await route('/save',input,{origin:'https://evil.test'},service)).status).toBe(403);expect(service.save).not.toHaveBeenCalled();expect((await route('/save',input,{},service)).status).toBe(200);expect(service.save).toHaveBeenCalledWith(input);
 expect((await route('/save',{...input,draft:{patch:{filePath:'/private/secret'}}},{},service)).status).toBe(400);
});

it("validates grouped citation options and forwards style/locale without enabling a host dispatcher",async()=>{
 const service=api(),items=[{id:'s',locator:'12–14',label:'page',prefix:'see',suffix:'for details',suppressAuthor:true}];
 expect((await route('/cite',{items,style:'apa',locale:'en-GB',workspaceId:'w'},{},service)).status).toBe(200);expect(service.cite).toHaveBeenCalledWith(['s'],'w',{items,style:'apa',locale:'en-GB'});
 for(const input of [{items:[]},{items:[{id:'s',suppressAuthor:'yes'}]},{ids:['other'],items},{items:[{id:'s',locator:42}]},{items,locale:'../../private'}])expect((await route('/cite',input,{},service)).status).toBe(400);
 const styles={...service,styles:vi.fn(async()=>({styles:[{id:'apa',title:'APA'}],locales:[]}))};expect((await route('/styles?workspaceId=w',undefined,{origin:'https://evil.test'},styles)).status).toBe(403);expect(styles.styles).not.toHaveBeenCalled();expect((await route('/styles?workspaceId=w',undefined,{},styles)).status).toBe(200);expect(styles.styles).toHaveBeenCalledWith('w');
});
