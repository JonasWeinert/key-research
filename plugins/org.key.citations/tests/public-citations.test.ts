import {test,expect} from 'vitest';
import {itemHrefs} from '../ui/public-citations';
import type {Invoke} from '../../../apps/key-office/apps/key/src/renderer/library-api';
import {renderCitations} from '../ui/cite';
import {actionHost,CITE_ROUTES} from '../../../apps/key-office/apps/key/src/renderer/test-action-host';
test('copy links asks Rust for source links and preserves anchors and other item kinds',async()=> {
  const calls:unknown[]=[];
  const invoke:Invoke=async <T>(command:string,args?:Record<string,unknown>,workspaceId?:string)=> {calls.push({command,args,workspaceId});return ['https://cite.example/r/-?k=s&w=w&m=e30'] as T;};
  actionHost(invoke,CITE_ROUTES).install();
  expect(await itemHrefs('w',[{kind:'source',id:'s',anchor:'page:3'},{kind:'note',id:'n'}])).toEqual(['https://cite.example/r/-?k=s&w=w&m=e30#page%3A3','key://note/n']);
  expect(calls).toEqual([{command:'store_cite_links',workspaceId:'w',args:{workspaceId:'w',citations:[{items:[{id:'s',locator:'4'}]}]}}]);
});
test('formatting names the workspace in Rust link construction',async()=> {
  let request:unknown;
  const invoke:Invoke=async <T>(_command:string,args?:Record<string,unknown>)=> {request=args;return {citations:[],hrefs:[]} as T;};
  actionHost(invoke,CITE_ROUTES).install();
  await renderCitations('w',{citations:[{items:[{id:'s'}]}],bibliography:false});
  expect(request).toMatchObject({workspaceId:'w',citations:[{items:[{id:'s'}]}]});
});
