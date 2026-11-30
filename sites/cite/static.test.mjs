import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const read = name => readFileSync(new URL(name,import.meta.url),'utf8');
test('static pages are accessible and self contained',()=> {
  const html = read('index.html');
  for (const pattern of [/<html lang="en">/,/name="viewport"/,/<main id="reference"/,/role="status"/,/<noscript>/,/<button id="copy"/,/href="#reference"/]) assert.match(html,pattern);
  assert.doesNotMatch(html,/<script[^>]+src="https?:/); assert.match(read('style.css'),/prefers-color-scheme:dark/); assert.match(read('about.html'),/not an access token/);
});
test('worker configuration serves built static assets and preserves encoded identifiers',()=> {
  const c = JSON.parse(read('wrangler.jsonc'));
  assert.equal(c.assets.not_found_handling,'single-page-application'); assert.equal(c.assets.html_handling,'none'); assert.equal(c.assets.directory,'./dist'); assert.equal(c.main,undefined);
  const out = process.env.KEY_CITE_OUT_DIR;
  if (out) for (const name of ['index.html','about.html','style.css','page.js','_headers']) assert.ok(existsSync(`${out}/${name}`),name);
  assert.match(read('_headers'),/Referrer-Policy: no-referrer/);
});
