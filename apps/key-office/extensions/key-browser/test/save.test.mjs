import{test}from'node:test';import assert from'node:assert/strict';import{worker}from'./worker.mjs';
const capture={kind:'page',url:'https://publisher.test/work',pageUrl:'https://publisher.test/work',title:'Page',html:'<title>Page</title>'};
function fixture(pdfOkay=true){const requests=[];const w=worker({fetch:async(url,init)=>{requests.push([String(url),init]);if(String(url).startsWith('https://publisher.test/'))return new Response(pdfOkay?'%PDF-1.7 fixture':'<html>Sign in</html>');return Response.json({id:'s',title:'Saved work',workspace:{id:'w'}});},setup(api){api.tabs.get=async()=>({id:1,url:capture.url,title:'Work'});api.scripting={executeScript:async args=>args.files?[]:[{result:capture}]};}});w.local.token='secret';const send=message=>new Promise(resolve=>w.events.get('message')({keyUi:'save',tabId:1,url:capture.url,workspaceId:'w',draft:{patch:{title:'Edited'},tags:[],note:'',savePdf:true},pdfUrl:'https://publisher.test/work.pdf',...message},{id:'key-test',url:'chrome-extension://key-test/panel.html'},resolve));return{w,requests,send};}
test('Save attaches browser-session PDF bytes to the saved source without sending Key credentials to the publisher',async()=>{const f=fixture();const result=await f.send();assert.equal(result.pdfSaved,true);assert.equal(f.requests[0][0],'http://127.0.0.1:47615/save');assert.equal(JSON.parse(f.requests[0][1].body).draft.patch.title,'Edited');assert.equal(f.requests[1][1].credentials,'include');assert.equal(f.requests[1][1].headers,undefined);assert.match(f.requests[2][0],/sourceId=s/);assert.equal(f.w.local.recent[0].id,'s');assert.equal(JSON.stringify(f.w.local.recent).includes('https:'),false);});
test('a refused PDF is a partial success that keeps the saved source available',async()=>{const f=fixture(false),result=await f.send();assert.equal(result.id,'s');assert.match(result.pdfError,/not a PDF/);assert.equal(f.requests.length,2);});
test('navigation refuses a stale Save before capture or mutation',async()=>{const f=fixture();f.w.chrome.tabs.get=async()=>({id:1,url:'https://publisher.test/another'});const result=await f.send();assert.equal(result.ok,false);assert.match(result.error,/page changed/);assert.equal(f.requests.length,0);});

test('a bot-check page is saved by the DOI its own address carries, nothing read from the page', async () => {
  const check = 'https://www.publisher.test/doi/10.1016/j.cell.2024.01.001?cf_chl=1';
  const requests = [], scripted = [];
  const w = worker({ fetch: async (url, init) => { requests.push([String(url), init]); return Response.json({ id: 's7', title: 'The work', workspace: { id: 'w' } }); }, setup(api) { api.tabs.get = async () => ({ id: 1, url: check, title: 'Just a moment...' }); api.scripting = { executeScript: async a => { scripted.push(a); return []; } }; } });
  w.local.token = 'secret';
  const send = message => new Promise(resolve => w.events.get('message')({ keyUi: 'saveDoi', tabId: 1, url: check, workspaceId: 'w', draft: { patch: {}, tags: ['to read'], note: '', collectionId: 'c' }, ...message }, { id: 'key-test', url: 'chrome-extension://key-test/panel.html' }, resolve));
  const result = await send({ doi: '10.1016/j.cell.2024.01.001' });
  assert.equal(result.id, 's7');
  assert.equal(requests[0][0], 'http://127.0.0.1:47615/add-doi');
  assert.deepEqual(JSON.parse(requests[0][1].body), { doi: '10.1016/j.cell.2024.01.001', url: check, workspaceId: 'w', collectionId: 'c', tags: ['to read'] });
  assert.equal(scripted.length, 0, 'the check page is not read or touched'); assert.equal(w.local.recent[0].id, 's7');
  // Only a DOI the tab's address carries.
  const other = await send({ doi: '10.1000/elsewhere' });
  assert.equal(other.ok, false); assert.match(other.error, /names no DOI/); assert.equal(requests.length, 1);
});

test('a document’s missing citations go to Key with its .bib text and the wanted keys', async () => {
  const requests = [];
  const w = worker({ fetch: async (url, init) => { requests.push([String(url), init]); return Response.json({ total: 1, added: 1, merged: 0, skipped: 0, notInFile: 0 }); } });
  w.local.token = 'secret';
  const result = await new Promise(resolve => w.events.get('message')({ keyUi: 'importBib', workspaceId: 'w', text: '@misc{k, title={T}}', keys: ['k'], fileName: 'refs.bib' }, { id: 'key-test', url: 'chrome-extension://key-test/panel.html' }, resolve));
  assert.equal(result.added, 1);
  assert.equal(requests[0][0], 'http://127.0.0.1:47615/import-bib');
  assert.deepEqual(JSON.parse(requests[0][1].body), { text: '@misc{k, title={T}}', keys: ['k'], fileName: 'refs.bib', workspaceId: 'w' });
});
