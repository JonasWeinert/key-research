import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build,parse,compactMetadata,publicId,deepLink,canonical,citationItems,linkWorks,linkGroup} from './links.ts';
const fixtures = JSON.parse(readFileSync(new URL('./fixtures.json',import.meta.url),'utf8'));
test('wire fixtures match Rust byte for byte',()=> {
  for (const f of fixtures) {
    assert.equal(build(f.origin,f.link),f.href); assert.deepEqual(parse(f.origin,f.href),f.link);
    assert.throws(()=>parse('https://wrong.example',f.href));
    assert.throws(()=>parse(f.origin,f.href+'&k=duplicate'));
    assert.ok(deepLink(f.origin,f.link).startsWith('key://cite/'));
    for (const m of ['a','__','e30=','W10','bnVsbA','_w']) assert.throws(()=>parse(f.origin, f.href.replace(/m=.*/,`m=${m}`)));
  }
});
test('bounded metadata preserves Unicode and exposes only the public subset',()=> {
  const m = compactMetadata({title:'🧪'.repeat(1000),abstract:'private',author:Array(100).fill({family:'李'.repeat(100),given:'明'.repeat(100)}),issued:{'date-parts':[[2026,11,30]]}});
  assert.ok(new TextEncoder().encode(canonical(m)).length <= 1536); assert.equal(m.abstract,undefined);
  assert.deepEqual(m.issued,{'date-parts':[[2026]]});
  for (const [key,prefix] of [['DOI','doi'],['ISBN','isbn'],['arxivId','arxiv'],['PMID','pmid'],['PMCID','pmcid']]) assert.equal(publicId({[key]:'x'}),`${prefix}:x`);
  assert.equal(publicId({URL:'javascript:alert(1)'}),'-');
});

test('citation groups keep their first source and reject duplicate or malformed data',()=> {
  const f=fixtures[0];
  const items=[{id:f.link.keyId,locator:'12'},{id:'another',prefix:'see'}];
  const href=f.href+'&cite='+encodeURIComponent(JSON.stringify(items));
  assert.deepEqual(citationItems(parse(f.origin,href),href),items);
  assert.throws(()=>parse(f.origin,href+'&cite=[]'));
  assert.throws(()=>parse(f.origin,href.replace('k=source%201','k=wrong')));
  assert.throws(()=>parse(f.origin,f.href+'&cite='+encodeURIComponent(JSON.stringify([{id:f.link.keyId,locator:3}]))));
  assert.equal(compactMetadata({URL:'https://example.org/'+ 'x'.repeat(400)}).URL,undefined);
  assert.equal(publicId({URL:'https://user:pass@example.org'}),'-');
});

test('a citation with one link per work: each link names its group and its work',()=> {
  const groups = JSON.parse(readFileSync(new URL('./group-fixtures.json',import.meta.url),'utf8'));
  for (const f of groups) {
    assert.deepEqual(parse(f.origin,f.href),f.link);
    assert.deepEqual(citationItems(f.link,f.href),f.items);
    assert.deepEqual(linkWorks(f.href,f.items.length),f.works); assert.equal(linkGroup(f.href),f.group);
    for (const bad of f.rejects) assert.throws(()=>parse(f.origin,bad),bad);
  }
  // A link with neither reads as before.
  assert.deepEqual(linkWorks(fixtures[0].href,1),[0]); assert.equal(linkGroup(fixtures[0].href),undefined);
});
