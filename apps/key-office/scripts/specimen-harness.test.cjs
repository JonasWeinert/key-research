const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { staticResponse } = require('./specimen-harness.cjs');
test('capture provenance records the selected executable and version without starting a browser', () => {
  const { recordEnvironment } = require('./specimen-environment.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'key-capture-environment-'));
  try {
    const executable = path.join(root, 'browser-fixture');
    fs.writeFileSync(executable, 'not an executable');
    const record = recordEnvironment({ version: () => 'fixture-1' }, executable, ['--headless'], root);
    assert.equal(record.browser, 'fixture-1');
    assert.equal(record.executable, fs.realpathSync(executable));
    assert.match(record.executableSha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(record.args, ['--headless']);
    assert.equal(record.platform, process.platform);
    const next = recordEnvironment({ version: () => 'fixture-2' }, executable, [], root);
    assert.deepEqual(fs.readFileSync(path.join(root, 'capture-environment.jsonl'), 'utf8').trim().split('\n').map(JSON.parse), [record, next]);
    assert.equal(fs.readFileSync(executable, 'utf8'), 'not an executable');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('static specimens confine paths, refuse network and support media ranges', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'key-specimen-test-'));
  const request = (url, range) => ({ url: () => url, headers: () => range ? { range } : {} });
  try {
    fs.writeFileSync(path.join(root, 'movie.webm'), '0123456789');
    fs.writeFileSync(path.join(root, 'pdf.worker.mjs'), 'worker fixture');
    fs.writeFileSync(path.join(root, 'font.woff2'), 'font fixture');
    assert.equal(staticResponse(root, request('https://specimen.test/pdf.worker.mjs')).contentType, 'text/javascript');
    assert.equal(staticResponse(root, request('https://specimen.test/font.woff2')).contentType, 'font/woff2');
    assert.equal(staticResponse(root, request('https://other.test/movie.webm')), null);
    assert.equal(staticResponse(root, request('https://specimen.test/%2e%2e%2fsecret')), null);
    assert.equal(staticResponse(root, request('https://specimen.test/missing')), null);
    const full = staticResponse(root, request('https://specimen.test/movie.webm'));
    assert.equal(full.contentType, 'video/webm'); assert.equal(full.body.toString(), '0123456789');
    const part = staticResponse(root, request('https://specimen.test/movie.webm', 'bytes=2-5'));
    assert.equal(part.status, 206); assert.equal(part.body.toString(), '2345'); assert.equal(part.headers['content-range'], 'bytes 2-5/10');
    assert.equal(staticResponse(root, request('https://specimen.test/movie.webm', 'bytes=99-')).status, 416);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('citation specimens observe a key:// attempt without setting an iframe navigation or opening Key', () => {
  const { JSDOM } = require('jsdom'), { blockAppActivation } = require('./specimen-harness.cjs');
  const dom = new JSDOM('<a href="key://cite/-">Open Key</a>', { url: 'https://cite.test', runScripts: 'outside-only' });
  try {
    dom.window.eval(`(${blockAppActivation.toString()})()`);
    const iframe = dom.window.document.createElement('iframe'); iframe.src = 'key://cite/-?k=s&w=w'; dom.window.document.body.append(iframe);
    assert.equal(iframe.src, 'key://cite/-?k=s&w=w'); assert.equal(iframe.getAttribute('src'), null);
    const event = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }); dom.window.document.querySelector('a').dispatchEvent(event); assert.equal(event.defaultPrevented, true);
    assert.equal(dom.window.open('key://cite/-'), null);
  } finally { dom.window.close(); }
});
