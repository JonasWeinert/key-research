// Shared socket-free specimen loader. This module never starts a browser on import.
const fs = require('node:fs');
const path = require('node:path');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.webm': 'video/webm', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' };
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
  const executablePath = process.env.KEY_CHROMIUM_EXECUTABLE || process.env.KEY_HEADLESS_CHROME || (fs.existsSync(cached) ? cached : undefined);
  const args = ['--disable-background-networking', '--no-proxy-server', '--disable-lcd-text', '--font-render-hinting=none', '--disable-font-subpixel-positioning', '--disable-gpu-rasterization', '--num-raster-threads=1'];
  const browser = await chromium.launch({ headless: true, executablePath, args });
  try { require('./specimen-environment.cjs').recordEnvironment(browser, executablePath || chromium.executablePath(), args); }
  catch (error) { await browser.close(); throw error; }
  // Volatile layers that differ between identical captures: CodeMirror's own blinking cursor
  // and xterm's glyph rows (one column lands a subpixel apart run to run). Both are third-party
  // rendering of mocked content; the panes around them are still compared.
  const stable = () => addEventListener('DOMContentLoaded', () => document.documentElement.append(Object.assign(document.createElement('style'), { textContent: '.cm-cursorLayer,.xterm-rows{visibility:hidden!important}' })));
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => { const context = await newContext(...args); await context.addInitScript(stable); return context; };
  browser.newPage = async (...args) => { const context = await browser.newContext(...args); const page = await context.newPage(); page.on('close', () => context.close().catch(() => {})); return page; };
  return browser;
}
function shot(name, theme) {
  if (!/^[a-z0-9-]+$/.test(name) || !['light', 'dark'].includes(theme)) throw Error('Invalid specimen shot name/theme');
  const directory = process.env.KEY_SPECIMEN_SHOTS || '/tmp/key-specimens'; fs.mkdirSync(directory, { recursive: true });
  return path.join(directory, `${name}-${theme}.png`);
}
// Run in a specimen page before site JS: observe deep-link intent without invoking an app.
function blockAppActivation() {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src'), attempts = new WeakMap();
  Object.defineProperty(HTMLIFrameElement.prototype, 'src', { configurable: true, get() { return attempts.get(this) ?? descriptor.get.call(this); }, set(value) { if (/^key:/i.test(String(value))) attempts.set(this, String(value)); else descriptor.set.call(this, value); } });
  document.addEventListener('click', event => { if (event.target?.closest?.('a[href^="key:"]')) event.preventDefault(); }, true);
  const open = window.open; window.open = function (url, ...rest) { return /^key:/i.test(String(url)) ? null : open.call(window, url, ...rest); };
}
module.exports = { staticResponse, serveStatic, launchBrowser, shot, blockAppActivation };
