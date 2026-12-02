// @vitest-environment jsdom
import { legacyShellVerb } from "./test-action-host";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const cite = vi.hoisted(() => ({ bibliography: vi.fn(), writeRichClipboard: vi.fn() }));
vi.mock("../../../../../../plugins/org.key.citations/ui/cite", async (original) => ({ ...(await original<object>()), ...cite, inTextCitation: vi.fn(), renderCitations: vi.fn(), rtfDocument: vi.fn(), rtfText: vi.fn() }));
import { describeItem, forgetItems, sendToNote, registerNoteTarget, copyCollectionBibliography, openItemAt, setShellContext } from "./item-actions";
import { inboxCollection } from "../../../../../../plugins/org.key.library/ui/item-links";
import { onLibraryChanged } from "./library-nav";
import { specimenSources, specimenNote } from "./action-specimen-model";
import type { Invoke } from "./library-api";
// Citing goes through org.key.citations' seams (its renderer half, as the shell loads it).
import "../../../../../../plugins/org.key.citations/ui/index";
const workspaceId = "item-workspace", source = specimenSources[0], note = { ...specimenNote, sourceId: source.id, title: "", body: "# First note\n\nOriginal body.  \n" };
const routes: Record<string,string> = { "library.source.get":"store_source", "note.get":"store_note", "note.save":"store_note_save", "library.source.list":"store_sources", "library.collection.list":"store_collections", "library.collection.create":"store_collection_create", "annotation.highlight.list":"library_annotations" };
function host() {
  const calls: { command:string; args:Record<string,unknown>; workspace?:string }[] = [];
  const replies: Record<string,unknown|((args:Record<string,unknown>)=>unknown)> = { store_note:note, store_source:source, store_note_save:note, store_sources:{items:[specimenSources[1],source]}, store_collections:[], store_collection_create:{id:"inbox-created"}, library_annotations:[{id:"highlight-proof",text:"A highlighted passage",comment:"A comment",anchor:{pages:[{page:2}]}}] };
  const dispatch: Invoke = async <T,>(command:string,args:Record<string,unknown>={},workspace?:string):Promise<T> => { calls.push({command,args:structuredClone(args),workspace}); if(!(command in replies))throw Error(`Unexpected item call ${command}`); const reply=replies[command];return (typeof reply==="function"?await reply(args):structuredClone(reply)) as T; };
  const invoke: Invoke = (command,args,workspace) => {
    if (Object.values(routes).includes(command)) throw Error(`Legacy item adapter call ${command}`);
    return dispatch(command,args,workspace);
  };
  const tabAction = vi.fn().mockResolvedValue(undefined), openPath = vi.fn();
  (window as unknown as {key:unknown}).key = { invoke, tabAction, openPath, actionWindowId:()=>7, action:<T,>(name:string,params:Record<string,unknown>):Promise<T>=>{if(name.startsWith("ui."))return tabAction(name,params);if(!routes[name])throw Error(`Unexpected item action ${name}`); const {workspaceId:workspace,...args}=params; return dispatch<T>(routes[name],args,workspace as string);} };
  return {invoke,calls,replies,tabAction,openPath};
}
beforeEach(()=>{forgetItems();vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(10000);cite.bibliography.mockReset();cite.writeRichClipboard.mockReset();});
afterEach(()=>{setShellContext({viewId:undefined});forgetItems();vi.useRealTimers();});
it("shares pending descriptions, scopes caches by workspace and invalidates saved notes",async()=>{
  const fixture=host(),item={kind:"note" as const,id:note.id};
  const first=describeItem(fixture.invoke,workspaceId,item),second=describeItem(fixture.invoke,workspaceId,item);expect(first).toBe(second);
  expect(await first).toMatchObject({exists:true,title:"First note Original body.",subtitle:`Note on ${source.title}`,note});
  expect(fixture.calls).toEqual([{command:"store_note",args:{id:note.id},workspace:workspaceId},{command:"store_source",args:{id:source.id},workspace:workspaceId}]);
  await describeItem(fixture.invoke,"another-workspace",item);expect(fixture.calls.at(-1)?.workspace).toBe("another-workspace");
  fixture.replies.store_note={...note,title:"Renamed"};window.dispatchEvent(new CustomEvent("key:note-saved",{detail:note.id}));expect((await describeItem(fixture.invoke,workspaceId,item)).title).toBe("Renamed");
  vi.setSystemTime(19000);await describeItem(fixture.invoke,workspaceId,item);expect(fixture.calls.filter(c=>c.command==="store_note")).toHaveLength(4);
});
it("retains missing item labels, source lookup fallbacks and highlight page anchors",async()=>{
  const fixture=host();fixture.replies.store_source=()=>{throw Error("Source unavailable");};
  expect(await describeItem(fixture.invoke,workspaceId,{kind:"note",id:note.id})).toMatchObject({exists:true,subtitle:"Note on a source"});
  forgetItems();fixture.replies.store_note=null;expect(await describeItem(fixture.invoke,workspaceId,{kind:"note",id:"gone"})).toMatchObject({exists:false,title:"This note no longer exists"});
  fixture.replies.store_source=source;expect(await describeItem(fixture.invoke,workspaceId,{kind:"source",id:source.id,anchor:"highlight:highlight-proof"})).toMatchObject({exists:true,title:"A highlighted passage",highlight:{page:2},subtitle:expect.stringContaining("p. 3")});
  expect(fixture.calls.at(-1)).toEqual({command:"library_annotations",args:{hash:source.id},workspace:workspaceId});
  expect(await describeItem(fixture.invoke,workspaceId,{kind:"source",id:source.id,anchor:"page:2"})).toMatchObject({exists:true,kindLabel:"Page 3",source});
});
it("appends links to a closed note and restores its exact original body and title on undo",async()=>{
  const fixture=host(),saved=vi.fn();window.addEventListener("key:note-saved",saved);
  try{
    const undo=await sendToNote(fixture.invoke,workspaceId,note.id,[{kind:"source",id:source.id,title:" [A]\n label "}]);
    expect(fixture.calls).toEqual([{command:"store_note",args:{id:note.id},workspace:workspaceId},{command:"store_note_save",args:{id:note.id,title:"",body:`# First note\n\nOriginal body.\n\n[A label](key://source/${source.id})\n`},workspace:workspaceId}]);expect(saved).toHaveBeenCalledOnce();
    undo();await Promise.resolve();await Promise.resolve();expect(fixture.calls.at(-1)).toEqual({command:"store_note_save",args:{id:note.id,title:"",body:note.body},workspace:workspaceId});expect(saved).toHaveBeenCalledTimes(2);
  }finally{window.removeEventListener("key:note-saved",saved);}
});
it("delegates to a live note editor and keeps missing or failed writes from emitting a save",async()=>{
  const fixture=host(),undo=vi.fn(),append=vi.fn(()=>undo),off=registerNoteTarget(note.id,append),saved=vi.fn();window.addEventListener("key:note-saved",saved);
  try{
    expect(await sendToNote(fixture.invoke,workspaceId,note.id,[{kind:"source",id:source.id,title:"Paper"}],"embed")).toBe(undo);expect(append).toHaveBeenCalledWith(`\`\`\`embed href="key://source/${source.id}"\nPaper\n\`\`\``);expect(fixture.calls).toEqual([]);
    off();fixture.replies.store_note=null;await expect(sendToNote(fixture.invoke,workspaceId,note.id,[])).rejects.toThrow("This note no longer exists");
    fixture.replies.store_note=note;fixture.replies.store_note_save=()=>{throw Error("Write rejected");};await expect(sendToNote(fixture.invoke,workspaceId,note.id,[])).rejects.toThrow("Write rejected");expect(saved).not.toHaveBeenCalled();
  }finally{off();window.removeEventListener("key:note-saved",saved);}
});
it("reuses only a top-level Inbox and creates it with an explicit null parent otherwise",async()=>{
  const fixture=host(),changed=vi.fn(),off=onLibraryChanged(changed);
  try{
    fixture.replies.store_collections=[{id:"nested",name:"Inbox",parentId:"parent"},{id:"case",name:"inbox",parentId:null},{id:"top",name:"Inbox",parentId:null}];expect(await inboxCollection(fixture.invoke,workspaceId)).toBe("top");expect(changed).not.toHaveBeenCalled();
    fixture.replies.store_collections=[{id:"nested",name:"Inbox",parentId:"parent"}];expect(await inboxCollection(fixture.invoke,workspaceId)).toBe("inbox-created");expect(fixture.calls.at(-1)).toEqual({command:"store_collection_create",args:{name:"Inbox",parentId:null},workspace:workspaceId});expect(changed).toHaveBeenCalledOnce();
    fixture.replies.store_collection_create=()=>{throw Error("Create failed");};await expect(inboxCollection(fixture.invoke,workspaceId)).rejects.toThrow("Create failed");expect(changed).toHaveBeenCalledOnce();
  }finally{off();}
});
it("uses the collection's ordered source page for bibliography and handles empty or failed reads",async()=>{
  const fixture=host();cite.bibliography.mockResolvedValue({entries:[{text:"Beta"},{text:"Alpha"}],html:"<p>References</p>",rtf:"rtf"});cite.writeRichClipboard.mockResolvedValue(undefined);
  await copyCollectionBibliography(fixture.invoke,workspaceId,"collection-proof","Proof");expect(fixture.calls[0]).toEqual({command:"store_sources",args:{collectionId:"collection-proof",limit:5000,offset:0,sort:"title"},workspace:workspaceId});
  expect(cite.bibliography).toHaveBeenCalledWith(workspaceId,[specimenSources[1].id,source.id]);expect(cite.writeRichClipboard).toHaveBeenCalledWith({text:"Beta\n\nAlpha",html:"<p>References</p>",rtf:"rtf"});
  fixture.replies.store_sources={items:[]};await copyCollectionBibliography(fixture.invoke,workspaceId,"empty","Empty");expect(cite.bibliography).toHaveBeenCalledOnce();
  fixture.replies.store_sources=()=>{throw Error("Read failed");};await copyCollectionBibliography(fixture.invoke,workspaceId,"failed","Failed");expect(cite.writeRichClipboard).toHaveBeenCalledOnce();
});
it("keeps document anchors and split placement when opening a source, with the existing page fallback",async()=>{
  const fixture=host();setShellContext({viewId:"origin-pane"});fixture.replies.store_source={...source,filePath:"/tmp/proof.docx"};
  openItemAt({kind:"source",id:source.id,anchor:"heading:methods"},"split","Document",workspaceId,fixture.invoke);
  // ui.document.open, read as the open-document verb main runs (test-action-host).
  await vi.waitFor(()=>expect(fixture.tabAction.mock.calls.map(([name,params])=>name==="ui.document.open"?legacyShellVerb(name,params):[name,params])).toContainEqual(["open-document",{path:"/tmp/proof.docx",workspaceId,placement:"split",fromViewId:"origin-pane",anchor:"heading:methods"}]));
  expect(fixture.calls[0]).toEqual({command:"store_source",args:{id:source.id},workspace:workspaceId});expect(fixture.openPath).not.toHaveBeenCalled();
  fixture.tabAction.mockClear();fixture.replies.store_source=()=>{throw Error("Unavailable source");};
  openItemAt({kind:"source",id:source.id,anchor:"heading:missing"},"split","Fallback",workspaceId,fixture.invoke);
  await vi.waitFor(()=>expect(fixture.tabAction).toHaveBeenCalledWith("ui.tab.open",{windowId:7,workspaceId,target:{section:"source",sourceId:source.id,title:"Fallback",read:false},placement:{mode:"split",fromViewId:"origin-pane"}}));
});
