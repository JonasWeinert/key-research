import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from './shared/links.ts';
import {readFileSync} from 'node:fs';
import {pageModel,reference,registry,safeWebUrl} from './model.ts';
test('reference retains author year title and safe provenance',()=> {
  const href = build('https://cite.example',{publicId:'doi:10.1000/x',keyId:'a',workspaceId:'b',metadata:{title:'A title',author:[{family:'Smith',given:'Jo'}],issued:{'date-parts':[[2026]]},'container-title':'Journal',volume:'3',issue:'2',page:'1–4',URL:'https://publisher.example/article'}});
  const model = pageModel(href); assert.equal(model.title,'A title'); assert.match(model.citation,/Smith, Jo \(2026\).*Journal, 3\(2\), 1–4/); assert.equal(model.links.length,2); assert.match(model.appUrl,/^key:\/\/cite\/doi%3A/);
});
test('untrusted fields and malformed input never become script links',()=> {
  for (const s of ['javascript:alert(1)','data:text/html,<script>','file:///tmp/x','https://user:pass@example.org']) assert.equal(safeWebUrl(s),undefined);
  assert.equal(registry('url:javascript:alert(1)'),undefined);
  const r = reference({publicId:'-',keyId:'a',workspaceId:'b',metadata:{title:'<img src=x onerror=alert(1)>',URL:'javascript:alert(1)',author:[null,3,{family:'<script>'}],issued:{'date-parts':[['x']]}}});
  assert.equal(r.title,'<img src=x onerror=alert(1)>'); assert.equal(r.links.length,0); assert.equal(r.year,'');
  assert.throws(()=>pageModel('https://cite.example/r/nope?k=a&w=b&m=e30'));
  for (const id of ['isbn:123','arxiv:2401.12345','pmid:123','pmcid:PMC123']) assert.ok(registry(id)?.url.startsWith('https://'));
});

test('opening Key preserves citation locators and source anchors',()=> {
  const href=build('https://cite.example',{publicId:'-',keyId:'a',workspaceId:'b',metadata:{}})+'&cite='+encodeURIComponent(JSON.stringify([{id:'a',locator:'12'}]))+'#highlight%3Ah1';
  const app=new URL(pageModel(href).appUrl);
  assert.deepEqual(JSON.parse(app.searchParams.get('cite')!),[{id:'a',locator:'12'}]);assert.equal(app.hash,'#highlight%3Ah1');
});

test('the app link keeps a per-work link\'s group and work',()=> {
  const f = JSON.parse(readFileSync(new URL('./shared/group-fixtures.json',import.meta.url),'utf8'))[0];
  const app = new URL(pageModel(f.href).appUrl);
  assert.equal(app.searchParams.get('g'),'g1'); assert.equal(app.searchParams.get('n'),'1');
});
