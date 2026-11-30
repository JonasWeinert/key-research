import {test,expect,vi} from 'vitest';
const mock = vi.hoisted(()=>({handlers:new Map<string,Function>()}));
vi.mock('electron',()=>({app:{isPackaged:false,on:(name:string,fn:Function)=>mock.handlers.set(name,fn)}}));
import {listenForDeepLinks,deliverDeepLinks} from './deep-links';
test('first-launch URLs queue until a shell is ready and second-instance URLs follow',()=> {
  const argv=process.argv; const initial='key://cite/-?k=a&w=b&m=e30';
  try {process.argv=[...argv,initial];listenForDeepLinks();} finally {process.argv=argv;}
  const sent:string[]=[];
  deliverDeepLinks(()=>false);expect(sent).toEqual([]);
  deliverDeepLinks(url=>{sent.push(url);return true;});expect(sent).toEqual([initial]);
  mock.handlers.get('second-instance')!({},['app','https://example.org','key://cite/-?k=c&w=d']);
  expect(sent).toEqual([initial,'key://cite/-?k=c&w=d']);
  const preventDefault=vi.fn();mock.handlers.get('open-url')!({preventDefault},'key://source/source');
  expect(preventDefault).toHaveBeenCalledOnce();expect(sent.at(-1)).toBe('key://source/source');
});
