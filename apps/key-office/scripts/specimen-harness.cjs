// Shared socket-free specimen loader. This module never starts a browser on import.
const fs = require('node:fs');
const path = require('node:path');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webm': 'video/webm', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
function staticResponse(root, request, hostname = 'specimen.test') {
  const url = new URL(request.url());
  if (url.hostname !== hostname) return null;
  const base = path.resolve(root), file = path.resolve(base, '.' + decodeURIComponent(url.pathname));
  if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  const body = fs.readFileSync(file), range = request.headers()['range'];
  const common = { contentType: types[path.extname(file)] || 'application/octet-stream', headers: { 'accept-ranges': 'bytes' } };
  if (range) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (!match || +match[1] >= body.length) return { ...common, status: 416, body: Buffer.alloc(0) };
    const start = +match[1], end = match[2] ? Math.min(+match[2], body.length - 1) : body.length - 1;
    if (end < start) return { ...common, status: 416, body: Buffer.alloc(0) };
    return { ...common, status: 206, headers: { ...common.headers, 'content-range': `bytes ${start}-${end}/${body.length}` }, body: body.subarray(start, end + 1) };
  }
  return { ...common, status: 200, body };
}
async function serveStatic(page, root, hostname = 'specimen.test') {
  await page.route('**/*', route => {
    const response = staticResponse(root, route.request(), hostname);
    return response ? route.fulfill(response) : route.abort();
  });
}
async function launchBrowser() {
  const { chromium } = require('playwright-core');
  const cached = path.join(process.env.HOME, 'Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell');
  return chromium.launch({ headless: true, executablePath: process.env.KEY_CHROMIUM_EXECUTABLE || process.env.KEY_HEADLESS_CHROME || (fs.existsSync(cached) ? cached : undefined), args: ['--disable-background-networking', '--no-proxy-server'] });
}
module.exports = { staticResponse, serveStatic, launchBrowser };
