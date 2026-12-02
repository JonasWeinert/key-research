// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { itemSearch, targetRef, itemLinks, linkTargets, type LinkTarget } from "../ui/item-links";
import { highlightUsage } from "../ui/highlight-usage";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

const routes: Record<string,string> = { "link.get":"store_links", "link.targets":"store_link_targets", "link.highlightUses":"store_highlight_uses" };
function bridgeHost(dispatch:Invoke) {
  const invoke: Invoke = (command,args,workspace) => {
    if(Object.values(routes).includes(command)) throw Error(`Legacy link adapter call ${command}`);
    return dispatch(command,args,workspace);
  };
  (window as unknown as {key:unknown}).key={invoke,action:<T,>(name:string,params:Record<string,unknown>):Promise<T>=>{
    if(!routes[name])throw Error(`Unexpected link action ${name}`);
    const {workspaceId,...args}=params; return dispatch<T>(routes[name],args,workspaceId as string);
  }};
  return invoke;
}
afterEach(()=>vi.restoreAllMocks());
it("keeps the database name and row anchor supplied by the host in the link picker", async () => {
  const row: LinkTarget = { kind: "record", id: "db", anchor: "row:one", title: "A task", detail: "Projects", updatedAt: 0 };
  const invoke = bridgeHost(async <T>() => [row] as T);
  expect(await itemSearch(invoke, "workspace")("task")).toEqual([expect.objectContaining({ id: "db", itemKind: "record", anchor: "row:one", title: "A task", detail: "Projects" })]);
  expect(targetRef({ ...row, anchor: undefined, detail: undefined }).detail).toBe("Page");
  expect(targetRef({ kind: "source", id: "s", title: "Paper", detail: "pdf", updatedAt: 0 }).detail).toBe("pdf");
  expect(targetRef({ kind: "source", id: "s", anchor: "highlight:h", title: "Paper", context: "Passage", page: 2, updatedAt: 0 }).detail).toBe("Passage · p. 3");
});

it("passes explicit kinds and ids for item links and source/highlight ids for usage",async()=>{
  const calls:unknown[]=[],reply={outgoing:[{to:{kind:"record",id:"db",anchor:"row:one",title:"A task"}}],backlinks:[]};
  const invoke=bridgeHost(async<T>(command:string,args?:Record<string,unknown>,workspaceId?:string)=>{calls.push({command,args,workspaceId});return (command==="store_links"?reply:[{kind:"note",id:"note",title:"Quoted"}]) as T;});
  expect(await itemLinks(invoke,"workspace",{kind:"record",id:"db",anchor:"row:one"})).toEqual(reply);
  expect(await highlightUsage(invoke,"workspace","source",{id:"highlight",text:"These words stay in the host"})).toEqual([{kind:"note",id:"note",title:"Quoted"}]);
  expect(calls).toEqual([{command:"store_links",args:{kind:"record",id:"db"},workspaceId:"workspace"},{command:"store_highlight_uses",args:{sourceId:"source",highlightId:"highlight"},workspaceId:"workspace"}]);
});
it("preserves picker defaults, explicit zero and ordered kind filters",async()=>{
  const calls:unknown[]=[];const invoke=bridgeHost(async<T>(command:string,args?:Record<string,unknown>,workspaceId?:string)=>{calls.push({command,args,workspaceId});return [] as T;});
  await linkTargets(invoke,"one","  text  ");await linkTargets(invoke,"two","",["record","note","record"],0);await itemSearch(invoke,"three")("  trimmed  ");
  expect(calls).toEqual([{command:"store_link_targets",args:{text:"  text  ",kinds:null,limit:8},workspaceId:"one"},{command:"store_link_targets",args:{text:"",kinds:["record","note","record"],limit:0},workspaceId:"two"},{command:"store_link_targets",args:{text:"trimmed",kinds:null,limit:6},workspaceId:"three"}]);
});
it("propagates failed link reads without retrying another transport",async()=>{
  const dispatch=vi.fn().mockRejectedValue(Error("Workspace unavailable"));const invoke=bridgeHost(dispatch as Invoke);
  await expect(itemLinks(invoke,"workspace",{kind:"note",id:"n"})).rejects.toThrow("Workspace unavailable");
  await expect(linkTargets(invoke,"workspace","query")).rejects.toThrow("Workspace unavailable");
  await expect(highlightUsage(invoke,"workspace","s",{id:"h",text:"text"})).rejects.toThrow("Workspace unavailable");expect(dispatch).toHaveBeenCalledTimes(3);
});
