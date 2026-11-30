import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build,parse,compactMetadata,publicId,deepLink,canonical} from './links.ts';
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
