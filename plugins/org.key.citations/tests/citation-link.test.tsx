// @vitest-environment jsdom
import { actionHost, ITEM13_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
import {test,expect,vi} from 'vitest';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {CitationOffer,CitationLinkHost,followCitation,type CitationResolution} from '../ui/citation-link';
import type {Invoke} from '../../../apps/key-office/apps/key/src/renderer/library-api';
import {provideSeam} from '../../../apps/key-office/apps/key/src/renderer/contributions/seams';
import {moveSource} from '../../../apps/key-office/apps/key/src/renderer/source-move';
const mock = vi.hoisted(()=>({listener:undefined as undefined | ((url:unknown)=>void),open:vi.fn(),toast:vi.fn()}));
vi.mock('../../../apps/key-office/apps/key/src/renderer/library-api',()=>({bridge:()=>({action:(...a:unknown[])=>(window as unknown as {key:{action:(...a:unknown[])=>unknown}}).key.action(...a),on:(_name:string,fn:(url:unknown)=>void)=>{mock.listener=fn;return ()=>{mock.listener=undefined;};}})}));
vi.mock('../../../apps/key-office/apps/key/src/renderer/item-actions',()=>({openItemAt:mock.open,toast:mock.toast}));
vi.mock('../../../apps/key-office/apps/key/src/renderer/GlobalDrawer',()=>({GlobalDrawer:({children}:{children:unknown})=>children}));
(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
// Adding the cited work is the source move's (org.key.library's seam).
provideSeam('org.key.library','org.key.library.sourceMove',{moveSource});
const resolution:CitationResolution={sourceId:null,sourceWorkspaceId:'other',publicId:'doi:10.1000/x',title:'A shared work',candidate:{csl:{title:'A shared work',DOI:'10.1000/x'}},canAdd:true};
test('deep links open existing sources or offer a missing work without writing',async()=> {
  const commands:string[]=[],open=vi.fn(),offer=vi.fn();
  const invoke:Invoke=async<T,>(command:string,args?:Record<string,unknown>,ws?:string)=> {commands.push(command);expect(ws).toBe('local');expect(args).toMatchObject({workspaceId:'local'});return resolution as T;};
  actionHost(invoke,ITEM13_ROUTES).install();
  await followCitation('local','key://cite/-?k=a&w=other',open,offer);
  expect(open).not.toHaveBeenCalled();expect(offer).toHaveBeenCalledWith(resolution);expect(commands).toEqual(['store_cite_resolve']);
  actionHost(async<T,>()=>({...resolution,sourceId:'existing'}) as T,ITEM13_ROUTES).install();
  await followCitation('local','key://cite/-?k=a&w=local',open,offer);
  expect(open).toHaveBeenCalledWith('existing');
});
test('add-source offer supports explicit add, cancel and an unavailable reference',async()=> {
  const div=document.createElement('div'),root=createRoot(div),add=vi.fn(),close=vi.fn();document.body.append(div);
  try {
    await act(async()=>root.render(<CitationOffer resolution={resolution} busy={false} onAdd={add} onClose={close}/>));
    const buttons=div.querySelectorAll('button');
    await act(async()=>buttons[0].click());expect(close).toHaveBeenCalledOnce();expect(add).not.toHaveBeenCalled();
    await act(async()=>buttons[1].click());expect(add).toHaveBeenCalledOnce();
    await act(async()=>root.render(<CitationOffer resolution={{...resolution,canAdd:false}} busy={false} onAdd={add} onClose={close}/>));
    expect(div.querySelectorAll('button')[1].disabled).toBe(true);expect(div.textContent).toContain('no reference details');
  } finally {await act(async()=>root.unmount());div.remove();}
});

test('the deep-link host calls the existing source move only after Add to library',async()=> {
  const commands:{command:string;args?:Record<string,unknown>;workspaceId?:string}[]=[];
  const invoke:Invoke=async<T,>(command:string,args?:Record<string,unknown>,workspaceId?:string)=> {
    commands.push({command,args,workspaceId});
    if(command === 'store_cite_resolve') return resolution as T;
    if(command === 'source_ingest') return {sourceId:'added',source:null,state:'library',created:true,changed:[],conflicts:[],existed:false,matched:null} as T;
    throw Error(command);
  };
  const div=document.createElement('div'),root=createRoot(div);document.body.append(div);
  try {
    const fake=actionHost(invoke,ITEM13_ROUTES);fake.install();
    await act(async()=>root.render(<CitationLinkHost invoke={fake.invoke} workspaceId="local"/>));
    await act(async()=>mock.listener?.('key://cite/doi%3A10.1000%2Fx?k=a&w=other'));
    expect(commands.map(c=>c.command)).toEqual(['store_cite_resolve']);
    await act(async()=>div.querySelectorAll('button')[0].click());
    expect(commands).toHaveLength(1);
    await act(async()=>mock.listener?.('key://cite/doi%3A10.1000%2Fx?k=a&w=other'));
    await act(async()=>div.querySelectorAll('button')[1].click());
    expect(commands.at(-1)).toMatchObject({command:'source_ingest',workspaceId:'local',args:{candidate:resolution.candidate,origin:{kind:'citation-link'},target:{to:'library'},match:'auto'}});
    expect(mock.open).toHaveBeenCalledWith({kind:'source',id:'added'},'tab',undefined,'local',fake.invoke);
  } finally {await act(async()=>root.unmount());div.remove();}
});
