import {useEffect,useState,useRef} from 'react';
import {Button} from '@key/design-system';
import {GlobalDrawer} from './GlobalDrawer';
import {bridge,type Invoke} from './library-api';
import {openItemAt,toast} from './item-actions';
import {moveSource,type SourceCandidate} from './source-move';
import './citation-link.css';
export interface CitationResolution {sourceId:string|null;sourceWorkspaceId:string;publicId:string;title:string;candidate:SourceCandidate;canAdd:boolean}
export async function followCitation(invoke:Invoke,workspaceId:string,url:string,open:(id:string)=>void,offer:(r:CitationResolution)=>void) {
  const r = await invoke<CitationResolution>('store_cite_resolve',{workspaceId,url},workspaceId);
  if (r.sourceId) open(r.sourceId); else offer(r);
}
export function CitationOffer({resolution,busy,error,onAdd,onClose}:{resolution:CitationResolution;busy:boolean;error?:string;onAdd:()=>void;onClose:()=>void}) {
  return <div className="key-property-editor key-citation-link" role="dialog" aria-label="Add cited source" data-modal-view="citation-link">
    <header><h2>Add this source to your library?</h2><p>This citation’s source is not in this workspace. Key can add its shared reference details.</p></header>
    <div className="key-property-body"><h3>{resolution.title}</h3><p className="key-citation-identifier">{resolution.publicId === '-' ? 'No public identifier' : resolution.publicId}</p><p>Notes and attached files from the original workspace are not shared.</p>{!resolution.canAdd && <p>This link has no reference details to add. Ask the sender for a fresh link.</p>}{error && <p role="alert">{error}</p>}</div>
    <footer><Button disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !resolution.canAdd} onClick={onAdd}>Add to library</Button></footer>
  </div>;
}
export function CitationLinkHost({invoke,workspaceId}:{invoke:Invoke;workspaceId?:string}) {
  const generation = useRef(0);
  const [resolution,setResolution] = useState<CitationResolution>();
  const [busy,setBusy] = useState(false), [error,setError] = useState<string>();
  const open = (id:string) => openItemAt({kind:'source',id},'tab',undefined,workspaceId,invoke);
  useEffect(()=> {
    if (!workspaceId) return;
    const off = bridge().on('open-item-link',value=> {
      const url = String(value); if (!url.startsWith('key://cite/')) return;
      const current = ++generation.current; setResolution(undefined); setError(undefined); setBusy(false);
      void followCitation(invoke,workspaceId,url,id=> {if (current === generation.current) open(id);},r=>{if (current === generation.current) setResolution(r);}).catch(e=>{if (current === generation.current) toast(`Couldn’t open the citation: ${String(e).replace(/^Error: /,'')}`);});
    });
    return ()=> {generation.current++;off();};
  },[invoke,workspaceId]);
  const add = async()=> {
    if (!resolution || !workspaceId || busy) return;
    const current = generation.current;
    setBusy(true); setError(undefined);
    try {
      const result = await moveSource(invoke,workspaceId,resolution.candidate,{kind:'citation-link',label:'A shared citation',url:resolution.publicId});
      if (current !== generation.current) return;
      if (!result.sourceId) throw Error('The source could not be added.');
      setResolution(undefined); open(result.sourceId);
    } catch(e) {if (current === generation.current) setError(String(e).replace(/^Error: /,''));} finally {if (current === generation.current) setBusy(false);}
  };
  return resolution ? <GlobalDrawer presentation="sheet" label="Add cited source" busy={busy} onClose={()=>setResolution(undefined)}><CitationOffer resolution={resolution} busy={busy} error={error} onClose={()=>setResolution(undefined)} onAdd={()=>void add()}/></GlobalDrawer> : null;
}
