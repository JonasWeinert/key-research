import { describe, expect, it, vi } from "vitest";
import { BridgeRefusal, browserExtensionApi } from "../main/sources";
import { readFile, access } from "node:fs/promises";
import { pickInput, type Clip } from "../main/extension-api";
const clip: Clip = { kind: "page", title: "Page", html: "raw evidence".repeat(100000), url: "https://publisher.test/article", pageUrl: "https://publisher.test/article" };
const workspace = () => ({ id: "w", name: "Library" });
/** For paths that must not run a typed action. */
const unused = vi.fn(async () => { throw Error("No typed action expected"); }) as any;
describe("browser source plumbing", () => {
  it("hands large raw HTML to Rust by file path, pins workspace and cleans up", async () => {
    let file = "";
    const invoke = vi.fn(async (c, a, w) => {
      expect(w).toBe("w"); expect(c).toBe("store_web_clip_import");
      expect(a.html).toBeUndefined(); file = a.htmlPath;
      expect(await readFile(file, "utf8")).toBe(clip.html);
      return { id: "s1", title: "Rust extracted title" };
    });
    const choose = vi.fn(workspace);
    const api = browserExtensionApi({ invoke: invoke as any, action: unused, workspace: choose, changed() {} });
    expect(await api.clip(clip)).toEqual({ id: "s1", title: "Rust extracted title" });
    expect(choose).toHaveBeenCalledTimes(1); await expect(access(file)).rejects.toThrow();
  });
  it("cites with Key's finder: the picks come back in order with their sources and options", async () => {
    let answer: unknown = { items: [{ id: "b", locator: "12", label: "page" }, { id: "a" }] };
    const action = vi.fn(async (name: string, params: any) => name === "office.citation.pick" ? answer : { items: [{ id: "a", title: "A" }, { id: "b", title: "B" }].filter((s) => params.ids.includes(s.id)) });
    const api = browserExtensionApi({ invoke: unused, action: action as any, workspace, changed() {} });
    expect(await api.pick!({ query: "sleep" })).toEqual({ workspace: workspace(), items: [{ source: { id: "b", title: "B" }, options: { locator: "12", label: "page" } }, { source: { id: "a", title: "A" }, options: {} }] });
    expect(action).toHaveBeenCalledWith("office.citation.pick", { workspaceId: "w", mode: "insert", query: "sleep" });
    expect(action).toHaveBeenLastCalledWith("library.source.list", { workspaceId: "w", ids: ["b", "a"], limit: 2, offset: 0, scope: "all" });
    answer = { items: null };
    expect(await api.pick!({})).toEqual({ workspace: workspace(), items: null });
  });
  it("edits the citation at the cursor: its keys' works open in the finder, and Remove citation answers removed", async () => {
    let answer: unknown = { items: [{ id: "a" }] };
    const action = vi.fn(async (name: string, params: any) => name === "library.citationKey.sources" ? params.keys.map((k: string) => (k === "nobody" ? null : `id-${k}`)) : name === "office.citation.pick" ? answer : { items: [{ id: "a", title: "A" }] });
    const api = browserExtensionApi({ invoke: unused, action: action as any, workspace, changed() {} });
    await api.pick!({ query: "x", at: { keys: ["doe", "roe"] } });
    expect(action).toHaveBeenCalledWith("office.citation.pick", { workspaceId: "w", mode: "edit", initial: [{ id: "id-doe" }, { id: "id-roe" }] });
    await api.pick!({ at: { items: [{ id: "s", locator: "4" }] } });
    expect(action).toHaveBeenLastCalledWith("library.source.list", expect.anything());
    expect(action).toHaveBeenCalledWith("office.citation.pick", { workspaceId: "w", mode: "edit", initial: [{ id: "s", locator: "4" }] });
    answer = { items: [] };
    expect(await api.pick!({ at: { keys: ["doe"] } })).toEqual({ workspace: workspace(), items: [], removed: true });
    await expect(api.pick!({ at: { keys: ["doe", "nobody"] } })).rejects.toThrow(/no work with the key nobody/);
    expect(pickInput({ at: { keys: ["a"], items: [{ id: "s" }] } })).toEqual({ at: { keys: ["a"] } });
  });
  it("answers the citation at the cursor's works for the panel, a key the library lacks as null", async () => {
    const action = vi.fn(async (name: string, params: any) => name === "library.citationKey.sources" ? ["a", null] : { items: [{ id: "a", title: "A" }, { id: "b", title: "B" }].filter((s) => params.ids.includes(s.id)) });
    const api = browserExtensionApi({ invoke: unused, action: action as any, workspace, changed() {} });
    expect(await api.cited!({ at: { keys: ["doe", "gone"] } })).toEqual({ workspace: workspace(), works: [{ source: { id: "a", title: "A" }, key: "doe", options: {} }, { source: null, key: "gone", options: {} }] });
    expect(await api.cited!({ at: { items: [{ id: "b", locator: "4" }] } })).toEqual({ workspace: workspace(), works: [{ source: { id: "b", title: "B" }, options: { locator: "4" } }] });
    expect(await api.cited!({})).toEqual({ workspace: workspace(), works: [] });
  });
  it("hands links and media to Rust without borrowing the referring page's metadata", async () => {
    const invoke = vi.fn(async () => ({ id: "s" }));
    const api = browserExtensionApi({ invoke: invoke as any, action: unused, workspace, changed() {} });
    for (const kind of ["link", "image", "video"] as const) await api.clip({ ...clip, kind, url: "https://target.test/item" });
    expect(invoke).toHaveBeenCalledWith("store_source_import_url", { url: "https://target.test/item", title: "https://target.test/item" }, "w");
    expect(invoke.mock.calls).toHaveLength(3);
  });
  it("selection saving adds a web annotation through the existing source hash", async () => {
    const anchor = { version: 1, kind: "web", selectors: [{ type: "TextQuoteSelector", exact: "evidence", prefix: "", suffix: "" }, { type: "TextPositionSelector", start: 0, end: 8 }] };
    const invoke = vi.fn(async (c: string, _a?: unknown, _w?: string) => c === "store_web_clip_import" ? { id: "s", kind: "web", fileHash: "hash" } : null);
    const api = browserExtensionApi({ invoke: invoke as any, action: unused, workspace, changed() {} });
    await api.clip({ ...clip, kind: "selection", anchor });
    expect(invoke).toHaveBeenLastCalledWith("library_apply_annotations", { hash: "hash", deleted: [], upserts: [expect.objectContaining({ documentId: "s", text: "evidence", anchor })] }, "w");
  });
  it("uses the existing PDF importer and reconciles its capture provenance", async () => {
    const invoke = vi.fn(async c => c === "store_import_files" ? [{ id: "pdf" }] : { id: "pdf", title: "Article" });
    const api = browserExtensionApi({ invoke: invoke as any, action: unused, workspace, changed() {} });
    expect(await api.pdf!("/tmp/Article.pdf", "https://publisher.test/a.pdf", "w")).toEqual({ id: "pdf", title: "Article" });
    expect(invoke).toHaveBeenCalledWith("store_import_files", { paths: ["/tmp/Article.pdf"] }, "w");
  });
  it("uses the DOCX search operation, Rust formatting, keys and A3 links", async () => {
    // The query is read by the store's parser; plain text has no typed filters.
    const invoke = vi.fn(async (command: string) => { if (command === "store_parse_query") return []; throw Error("No host command expected"); });
    const action = vi.fn(async (name: string, args: Record<string, unknown>) => name === "library.cite.render" ? { citations: [{ text: "(Doe, 2024)" }], missing: [] } : name === "library.cite.links" ? ["https://cite.test/r/doi%3A10.1%2Fx?k=s&w=w"] : name === "library.citationKey.get" ? { key: "doe2024" } : name === "library.bibliography.copy" ? "@article{doe2024}"
      : name === "library.find" ? { titles: [{ id: "s" }], text: [{ id: "s", snippet: "again" }, { id: "t", snippet: "…the <b>Doe</b> effect…" }], meaning: [{ id: "u" }] } : { items: (args.ids as string[] ?? ["n"]).map(id => ({ id, title: id })) });
    const api = browserExtensionApi({ invoke: invoke as any, action: action as any, workspace, changed() {} });
    // The app's own search: titles first, then passages (with their context), then by meaning.
    expect(await api.search("Doe", "w")).toEqual({ workspace: expect.anything(), items: [{ id: "s", title: "s" }, { id: "t", title: "t", match: { via: "text", context: "…the <b>Doe</b> effect…" } }, { id: "u", title: "u" }] });
    expect(action).toHaveBeenCalledWith("library.find", { workspaceId: "w", text: "Doe", kinds: ["source"], limit: 30 });
    expect(action).toHaveBeenCalledWith("library.source.list", { workspaceId: "w", ids: ["s", "t", "u"], limit: 3, offset: 0, scope: "all" });
    expect(((await api.search(" ", "w")) as { items: unknown[] }).items).toEqual([{ id: "n", title: "n" }]);
    expect(await api.cite(["s"], "w")).toMatchObject({ text: "(Doe, 2024)", href: expect.stringContaining("/r/"), keys: ["doe2024"] });
    expect(action).toHaveBeenCalledWith("library.cite.links", { workspaceId: "w", citations: [{ items: [{ id: "s" }] }] });
    expect(action).toHaveBeenCalledWith("library.bibliography.copy", { workspaceId: "w", ids: ["s"], format: "bibtex" });
    expect(action).toHaveBeenCalledWith("library.citationKey.get", { workspaceId: "w", id: "s" });
    expect(invoke.mock.calls.map(c => c[0])).toEqual(["store_parse_query"]);
  });
  it("applies filters typed as in the library's search field and searches the rest as text", async () => {
    const tag = { field: "tag", op: "is", value: "thesis", label: "thesis", scope: "Tag" };
    const years = { field: "year", op: "between", value: "2015..2020", label: "2015–2020", valueType: "number", negate: true };
    const parse = vi.fn(async (_c: string, args: Record<string, unknown>) => String(args.text).startsWith("tag:")
      ? [{ id: "fields", filters: [tag, years], rest: String(args.text).includes("malaria") ? "malaria" : "", explain: "Only sources: Tag thesis, 2015–2020" }]
      // A year alone is only offered by the search field, never applied.
      : [{ id: "years", filters: [{ field: "year", op: "is", value: "2020", label: "2020" }], rest: "" }]);
    const action = vi.fn(async (name: string, args: Record<string, unknown>) => name === "library.find" ? { titles: [{ id: "s" }], text: [], meaning: [] } : { items: ((args.ids as string[]) ?? ["recent"]).map(id => ({ id })) });
    const api = browserExtensionApi({ invoke: parse as any, action: action as any, workspace, changed() {} });
    const stored = [{ field: "tag", op: "is", value: "thesis" }, { field: "year", op: "between", value: "2015..2020", valueType: "number", negate: true }];
    expect(await api.search("tag:thesis -year:2015..2020 malaria", "w")).toMatchObject({ items: [{ id: "s" }], filters: "Only sources: Tag thesis, 2015–2020" });
    expect(action).toHaveBeenCalledWith("library.find", { workspaceId: "w", text: "malaria", kinds: ["source"], limit: 30, filters: stored });
    // Filters only: the newest matching sources.
    expect(await api.search("tag:thesis", "w")).toMatchObject({ items: [{ id: "recent" }], filters: expect.any(String) });
    expect(action).toHaveBeenLastCalledWith("library.source.list", { workspaceId: "w", limit: 30, offset: 0, sort: "added", descending: true, filters: stored });
    // An offered reading (a year) stays text.
    const plain = await api.search("2020", "w") as Record<string, unknown>;
    expect(plain.filters).toBeUndefined();
    expect(action).toHaveBeenLastCalledWith("library.source.list", { workspaceId: "w", ids: ["s"], limit: 1, offset: 0, scope: "all" });
    expect(action).toHaveBeenCalledWith("library.find", { workspaceId: "w", text: "2020", kinds: ["source"], limit: 30 });
    // Short queries are not parsed.
    parse.mockClear(); await api.search("ab", "w"); expect(parse).not.toHaveBeenCalled();
  });
  it("imports only the wanted keys of a document's .bib as one undoable import and says which were not in it", async () => {
    const action = vi.fn(async () => ({ id: "imp", total: 1, added: 1, merged: 0, skipped: 0, createdIds: ["s1"] }));
    const changed = vi.fn();
    const api = browserExtensionApi({ invoke: unused, action: action as any, workspace, changed });
    expect(await api.importBibliography!({ text: "@misc{a}\n@misc{b}", keys: ["a", "zz"], fileName: "refs.bib", workspaceId: "w" }))
      .toMatchObject({ added: 1, ids: ["s1"], importId: "imp", notInFile: 1 });
    expect(action).toHaveBeenCalledWith("library.bibliography.import", { workspaceId: "w", text: "@misc{a}\n@misc{b}", fileName: "refs.bib", options: { keys: ["a", "zz"], duplicates: "merge" } });
    expect(changed).toHaveBeenCalled();
  });
  it("adds a work by its DOI through the library's add-by-identifier and tags it", async () => {
    const invoke = vi.fn(async () => [{ status: "added", sourceId: "s9", title: "The work" }]);
    const action = vi.fn(async () => null);
    const api = browserExtensionApi({ invoke: invoke as any, action: action as any, workspace, changed() {} });
    expect(await api.addDoi!({ doi: "10.1016/x", url: "https://p.test/doi/10.1016/x", workspaceId: "w", collectionId: "c", tags: ["to read"] })).toMatchObject({ id: "s9", title: "The work", doi: "10.1016/x" });
    expect(invoke).toHaveBeenCalledWith("web_add_identifiers", { text: "10.1016/x", collectionId: "c", findPdf: false }, "w");
    expect(action).toHaveBeenCalledWith("library.source.tag", { workspaceId: "w", ids: ["s9"], add: ["to read"] });
    invoke.mockImplementationOnce(async () => [{ status: "exists", sourceId: "s1", title: "Had it" }]);
    expect(await api.addDoi!({ doi: "10.1016/x", url: "https://p.test/" })).toMatchObject({ id: "s1", existed: true });
    invoke.mockImplementationOnce((async () => [{ status: "notFound", message: "No work has this DOI" }]) as never);
    await expect(api.addDoi!({ doi: "10.1016/nothing", url: "https://p.test/" })).rejects.toThrow("No work has this DOI");
  });
});

it("passes the extension academic fixture unchanged to the single Rust clip command", async () => {
  const html = await readFile(new URL("../../../apps/key-office/extensions/key-browser/test/fixtures/academic.html", import.meta.url), "utf8");
  const invoke = vi.fn(async (command: string, args: Record<string, unknown>) => {
    expect(command).toBe("store_web_clip_import"); expect(await readFile(String(args.htmlPath), "utf8")).toBe(html);
    return { id: "academic", title: "A scholarly article" };
  });
  const api = browserExtensionApi({ invoke: invoke as any, action: unused, workspace, changed() {} });
  expect(await api.clip({ ...clip, html })).toEqual({ id: "academic", title: "A scholarly article" });
});

it("hands bibliography text to Rust through temporary files and cleans up", async () => {
  const paths: string[] = [];
  const action = vi.fn(async (name: string, args: Record<string, unknown>) => {
    expect(name).toBe("library.bibliography.upsert"); expect(args.workspaceId).toBe("w");
    paths.push(String(args.existingPath), String(args.incomingPath));
    expect(await readFile(paths[0], "utf8")).toBe("unsaved"); expect(await readFile(paths[1], "utf8")).toBe("new entries");
    return { text: "patched" };
  });
  const service = browserExtensionApi({ invoke: unused, action: action as any, workspace, changed() {} });
  expect(await service.bibliography!("unsaved", "new entries", "w")).toEqual({ text: "patched" });
  for (const path of paths) await expect(access(path)).rejects.toThrow();
});

it("keeps preview HTML out of host frames and cleans temporary evidence after success or failure", async () => {
  let path = "";
  const invoke = vi.fn(async (name: string, args: Record<string, unknown>) => {
    expect(name).toBe("library.web.preview"); expect(args.workspaceId).toBe("w"); expect(args.html).toBeUndefined(); expect(args.enrich).toBe(false); expect(args.icons).toEqual(clip.icons ?? []);
    path = String(args.htmlPath); expect(await readFile(path, "utf8")).toBe(clip.html);
    return { candidate: { title: "Rust title" }, matches: [] };
  });
  const changed = vi.fn(); const service = browserExtensionApi({ invoke: unused, action: invoke as any, workspace, changed });
  expect(await service.preview!({ ...clip, enrich: false })).toMatchObject({ candidate: { title: "Rust title" }, workspace: { id: "w" } });
  expect(changed).not.toHaveBeenCalled(); await expect(access(path)).rejects.toThrow();
  invoke.mockImplementationOnce(async (_c, args) => { path = String(args.htmlPath); throw Error("Host unavailable"); });
  await expect(service.preview!({ ...clip, enrich: false })).rejects.toThrow("Host unavailable");
  await expect(access(path)).rejects.toThrow();
});

it("enumerates known workspaces and asks only the selected workspace for its collection tree",async()=>{
 const invoke=vi.fn();const action=vi.fn(async()=>[{id:'c',name:'Papers',parentId:null}]);
 const choose=vi.fn((id?:string)=>{if(id==='missing')throw Error('Unknown workspace');return{id:id??'w',name:'Research'};});
 const service=browserExtensionApi({invoke:invoke as any,action:action as any,workspace:choose,workspaces:()=>[{id:'w',name:'Research'},{id:'other',name:'Books'}],changed(){}});
 expect(await service.targets!('other')).toMatchObject({workspace:{id:'other'},workspaces:[{id:'w'},{id:'other'}],collections:[{id:'c'}]});
 expect(action).toHaveBeenCalledWith('library.collection.list',{workspaceId:'other'});expect(invoke).not.toHaveBeenCalled();await expect(service.targets!('missing')).rejects.toThrow('Unknown workspace');
});

it("sends explicit Save edits through Rust and attaches a PDF as the saved source's full text",async()=>{
 const paths:string[]=[];const invoke=vi.fn();const action=vi.fn(async(n:string,a:Record<string,unknown>)=>{expect(a.workspaceId).toBe('w');if(n==='library.web.save'){paths.push(String(a.htmlPath));expect(await readFile(String(a.htmlPath),'utf8')).toBe(clip.html);expect(a.draft).toEqual({patch:{title:'Edited'},tags:[],note:'',savePdf:true});return{id:'saved',title:'Edited'};}return{id:'saved',title:'Edited'};});const changed=vi.fn();const api=browserExtensionApi({invoke:invoke as any,action:action as any,workspace,changed});
 expect(await api.save!({...clip,draft:{patch:{title:'Edited'},tags:[],note:'',savePdf:true}})).toMatchObject({id:'saved'});await expect(access(paths[0])).rejects.toThrow();
 await api.pdf!('/tmp/Article.pdf','https://publisher.test/a.pdf','w','saved');expect(action).toHaveBeenCalledWith('library.source.addFullText',{workspaceId:'w',id:'saved',path:'/tmp/Article.pdf',primary:false});expect(invoke).not.toHaveBeenCalled();
});

it("preserves selection capture through the new Save route's existing annotation intent",async()=>{
 const anchor={version:1,kind:'web',selectors:[{type:'TextQuoteSelector',exact:'evidence',prefix:'',suffix:''},{type:'TextPositionSelector',start:0,end:8}]};
 const invoke=vi.fn(async()=>null);const action=vi.fn(async(n:string)=>n==='library.web.save'?{id:'s',source:{id:'s',kind:'web',fileHash:'hash'}}:null);
 const service=browserExtensionApi({invoke:invoke as any,action:action as any,workspace,changed(){}});
 await service.save!({...clip,kind:'selection',anchor,draft:{patch:{},tags:[],note:'',savePdf:false}});
 expect(invoke).toHaveBeenCalledWith('library_apply_annotations',{hash:'hash',deleted:[],upserts:[expect.objectContaining({documentId:'s',anchor,text:'evidence'})]},'w');
});

it("hands citation options and style to Rust unchanged and uses the same group for D1 links",async()=>{
 const items=[{id:'s',locator:'12',label:'page',prefix:'see',suffix:'for details',suppressAuthor:true}];
 const invoke=vi.fn();
 const action=vi.fn(async(n:string)=>n==='library.cite.render'?{citations:[{text:'Rust formatted'}],missing:[]}:n==='library.cite.links'?['https://cite.test/r/-']:n==='library.citationKey.get'?{key:'doe2024'}:n==='library.bibliography.copy'?'@article{doe2024}':n==='library.cite.styles'?{styles:[{id:'apa'}],locales:[{code:'en-GB'}],folder:'/private/styles'}:null);
 const service=browserExtensionApi({invoke:invoke as any,action:action as any,workspace,changed(){}});
 expect(await service.cite(['s'],'w',{items,style:'apa',locale:'en-GB'})).toMatchObject({text:'Rust formatted',items});
 expect(action).toHaveBeenCalledWith('library.cite.render',{workspaceId:'w',citations:[{items}],bibliography:true,links:true,as:['html','markdown'],style:'apa',locale:'en-GB'});expect(action).toHaveBeenCalledWith('library.cite.links',{workspaceId:'w',citations:[{items}]});expect(invoke).not.toHaveBeenCalled();
 expect(await service.styles!('w')).not.toHaveProperty('folder');expect(action).toHaveBeenCalledWith('library.cite.styles',{workspaceId:'w'});
});

it("attaches a captured PDF or page and a video transcript through typed Rust actions",async()=>{
 let htmlPath='';const action=vi.fn(async(n:string,a:Record<string,unknown>)=>{if(n==='library.web.attachFullText'&&a.kind==='page'&&a.htmlPath){htmlPath=String(a.htmlPath);expect(await readFile(htmlPath,'utf8')).toBe('<p>Article</p>');}return n==='library.media.attachTranscript'?{cues:12}:{capture:{kind:a.kind,mode:a.kind==='page'?'article':null}};});
 const changed=vi.fn();const service=browserExtensionApi({invoke:vi.fn() as any,action:action as any,workspace,changed});
 expect(await service.fullText!({sourceId:'s',workspaceId:'w',kind:'pdf',url:'https://publisher.test/a.pdf',path:'/tmp/Article.pdf'})).toEqual({id:'s',kind:'pdf',mode:null,url:'https://publisher.test/a.pdf'});
 expect(action).toHaveBeenCalledWith('library.web.attachFullText',{workspaceId:'w',id:'s',kind:'pdf',url:'https://publisher.test/a.pdf',path:'/tmp/Article.pdf'});
 expect(await service.fullText!({sourceId:'s',workspaceId:'w',kind:'page',url:'https://publisher.test/a',html:'<p>Article</p>',reason:'no-pdf'})).toMatchObject({mode:'article',reason:'no-pdf'});await expect(access(htmlPath)).rejects.toThrow();
 // Without HTML Key uses the page it kept when the source was saved.
 await service.fullText!({sourceId:'s',workspaceId:'w',kind:'page',url:'https://publisher.test/a',reason:'timeout'});expect(action).toHaveBeenLastCalledWith('library.web.attachFullText',{workspaceId:'w',id:'s',kind:'page',url:'https://publisher.test/a',reason:'timeout'});
 expect(await service.transcript!({sourceId:'v',workspaceId:'w',text:'WEBVTT',format:'webvtt',provider:'vimeo',language:'en',autoGenerated:false,via:'track'})).toEqual({id:'v',cues:12,language:'en',label:null,autoGenerated:false,provider:'vimeo'});
 expect(action).toHaveBeenLastCalledWith('library.media.attachTranscript',{workspaceId:'w',id:'v',text:'WEBVTT',format:'webvtt',provider:'vimeo',language:'en',autoGenerated:false,via:'track'});
 expect(changed).toHaveBeenCalledTimes(4);
});

it("puts a saved page on the reading list through the reading list's seam, and only when asked",async()=>{
 const calls:[string,Record<string,unknown>][]=[];const action=vi.fn(async(n:string,a:Record<string,unknown>)=>{calls.push([n,a]);return n==='library.web.save'?{id:'s',title:'Work',source:{id:'s',kind:'web'}}:{};});
 const add=vi.fn(async()=>{});
 const service=browserExtensionApi({invoke:vi.fn() as any,action:action as any,workspace,changed(){},readingList:()=>({add})});
 expect(await service.save!({...clip,draft:{patch:{},tags:[],note:'',savePdf:false,readingList:true}})).toMatchObject({id:'s',readingList:true});
 expect(calls[0][1].draft).toEqual({patch:{},tags:[],note:'',savePdf:false});
 expect(add).toHaveBeenCalledWith('w',['s']);
 calls.length=0;add.mockClear();await service.save!({...clip,draft:{patch:{},tags:[],note:'',savePdf:false}});
 expect(calls.map(c=>c[0])).toEqual(['library.web.save']);expect(add).not.toHaveBeenCalled();
});

it("saves to the library only, and says so, while the reading list is off",async()=>{
 const action=vi.fn(async(n:string)=>n==='library.web.save'?{id:'s',title:'Work',source:{id:'s',kind:'web'}}:{});
 const service=browserExtensionApi({invoke:vi.fn(async()=>({})) as any,action:action as any,workspace,changed(){},readingList:()=>undefined});
 const saved=await service.save!({...clip,draft:{patch:{},tags:[],note:'',savePdf:false,readingList:true}});
 expect(saved).toMatchObject({id:'s'});expect(saved).not.toHaveProperty('readingList');
 expect(action.mock.calls.map(c=>c[0])).toEqual(['library.web.save']);
 expect(await service.info!()).toMatchObject({readingList:false});
});

it("says Media is turned off in Key when a transcript is refused for it, and passes other failures on",async()=>{
 const refused=Object.assign(new Error("library.media.attachTranscript: Media is turned off in Settings › Plugins"),{failure:{code:"plugin_disabled"}});
 const action=vi.fn(async()=>{throw refused;});const changed=vi.fn();
 const service=browserExtensionApi({invoke:vi.fn() as any,action:action as any,workspace,changed});
 const input={sourceId:'v',workspaceId:'w',text:'WEBVTT',format:'webvtt',provider:'vimeo'} as const;
 const error=await service.transcript!(input as any).catch((e:unknown)=>e);
 expect(error).toBeInstanceOf(BridgeRefusal);expect(error).toMatchObject({message:"Media is turned off in Key",code:"media_off"});
 expect(changed).not.toHaveBeenCalled();
 action.mockImplementationOnce(async()=>{throw new Error("The captions have no lines");});
 await expect(service.transcript!(input as any)).rejects.toThrow("The captions have no lines");
});

it("reaches citations only through its typed actions, so the kernel refuses them while Citations is off",async()=>{
 const source=await readFile(new URL("../main/sources.ts",import.meta.url),"utf8")+await readFile(new URL("../main/document.ts",import.meta.url),"utf8");
 expect(source).not.toMatch(/store_cite|store_biblio|store_citation_key/);
 // Off: the info check answers canCite false, as before.
 const refused=Object.assign(new Error("Citations is turned off"),{failure:{code:"plugin_disabled"}});
 const action=vi.fn(async(n:string)=>{if(n.startsWith("library.cite."))throw refused;return {};});
 const invoke=vi.fn(async()=>({}));
 const service=browserExtensionApi({invoke:invoke as any,action:action as any,workspace,changed(){}});
 expect(await service.info!()).toMatchObject({canClip:true,canCite:false});
 expect(action).toHaveBeenCalledWith("library.cite.links",{workspaceId:"w",citations:[]});
 action.mockImplementation(async()=>[]);
 expect(await service.info!()).toMatchObject({canCite:true});
});
