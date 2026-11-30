// Renderer plumbing only. The library host owns metadata and public URL construction.
import type {Invoke} from './library-api';
import {libraryAction} from './actions-library';
import {itemHref, type ItemLink} from './note-editor/types';
import type {CiteItem} from './cite';
// `invoke` stays for callers; public links come from the typed catalogue (key-cite builds them).
export const citationHrefs = (_invoke:Invoke,workspaceId:string,items:CiteItem[][],cslItems?:unknown[]) =>
  libraryAction('library.cite.links',{workspaceId,citations:items.map(items=>({items})),...(cslItems?.length?{cslItems}:{})});
export async function itemHrefs(invoke:Invoke,workspaceId:string,items:ItemLink[]):Promise<string[]> {
  const sources = items.filter(item=>item.kind === 'source');
  const links = sources.length ? await citationHrefs(invoke,workspaceId,sources.map(item=>[{id:item.id,...(item.anchor?.startsWith('page:')?{locator:String(Number(item.anchor.slice(5))+1)}:{})}])) : [];
  let i = 0;
  return items.map(item=>item.kind === 'source' ? links[i++] + (item.anchor ? `#${encodeURIComponent(item.anchor)}` : '') : itemHref(item));
}
