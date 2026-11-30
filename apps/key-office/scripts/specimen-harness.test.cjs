const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { staticResponse } = require('./specimen-harness.cjs');
test('static specimens confine paths, refuse network and support media ranges', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'key-specimen-test-'));
  const request = (url, range) => ({ url: () => url, headers: () => range ? { range } : {} });
  try {
    fs.writeFileSync(path.join(root, 'movie.webm'), '0123456789');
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
