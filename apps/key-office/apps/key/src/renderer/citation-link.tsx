import {useEffect,useState,useRef} from 'react';
import {GlobalDrawer} from './GlobalDrawer';
import {bridge,type Invoke} from './library-api';
import {openItemAt,toast} from './item-actions';
import {moveSource} from './source-move';
import {CitationOffer,type CitationResolution} from './citation-offer';
export {CitationOffer,type CitationResolution} from './citation-offer';
import './citation-link.css';
export async function followCitation(invoke:Invoke,workspaceId:string,url:string,open:(id:string,anchor?:string)=>void,offer:(r:CitationResolution)=>void) {
  const r = await invoke<CitationResolution>('store_cite_resolve',{workspaceId,url},workspaceId);
  if (r.sourceId) { if(r.anchor) open(r.sourceId,r.anchor); else open(r.sourceId); } else offer(r);
}
export function CitationLinkHost({invoke,workspaceId}:{invoke:Invoke;workspaceId?:string}) {
  const generation = useRef(0);
  const [resolution,setResolution] = useState<CitationResolution>();
  const [busy,setBusy] = useState(false), [error,setError] = useState<string>();
  const open = (id:string,anchor?:string) => openItemAt({kind:'source',id,...(anchor?{anchor}:{})},'tab',undefined,workspaceId,invoke);
  useEffect(()=> {
    if (!workspaceId) return;
    const off = bridge().on('open-item-link',value=> {
      const url = String(value); if (!url.startsWith('key://cite/')) return;
      const current = ++generation.current; setResolution(undefined); setError(undefined); setBusy(false);
      void followCitation(invoke,workspaceId,url,(id,anchor)=> {if (current === generation.current) open(id,anchor);},r=>{if (current === generation.current) setResolution(r);}).catch(e=>{if (current === generation.current) toast(`Couldn’t open the citation: ${String(e).replace(/^Error: /,'')}`);});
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
