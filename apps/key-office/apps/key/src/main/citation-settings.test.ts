import {test,expect,vi} from 'vitest';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
vi.mock('electron',()=>({app:{getPath:()=>'/tmp'},nativeTheme:{themeSource:'system'}}));
vi.mock('./app-notices',()=>({isTestRun:()=>true}));
import {AppSettingsStore} from './app-settings';
import {citationHostSetting} from './citation-deep-links';
test('the citation host setting survives unrelated preference writes and reload',async()=> {
  const dir=await mkdtemp(join(tmpdir(),'a3-citation-settings-'));
  try {
    const path=join(dir,'settings.json'),store=new AppSettingsStore(path);
    await store.load();await store.update({citationHost:'https://citations.example/'});await store.update({theme:'dark'});
    expect(JSON.parse(await readFile(path,'utf8')).citationHost).toBe('https://citations.example');
    expect((await new AppSettingsStore(path).load()).citationHost).toBe('https://citations.example');
    for(const invalid of ['http://example.org','https://user:pass@example.org','https://example.org/path','javascript:x']) expect(citationHostSetting(invalid)).toBe('');
  } finally {await rm(dir,{recursive:true,force:true});}
});
