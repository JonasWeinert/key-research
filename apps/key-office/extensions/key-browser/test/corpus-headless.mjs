// The real built extension in new-headless Chromium against every committed corpus fixture.
// Each page is served from its fixture at its real address (no network), the worker's
// capture.js reads it, and Key's bridge answers /preview with Rust's own preview of that
// fixture (crates/key-store/examples/web_meta_previews.rs). The Save panel must show it.
//   node test/corpus-headless.mjs [--shots]   (KEY_PANEL_SPECIMENS sets the shot folder)
import { chromium } from 'playwright-core';
import { mkdtemp, rm, readFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const here = fileURLToPath(new URL('.', import.meta.url)), repo = join(here, '../../../..');
const fixtures = join(here, 'corpus/fixtures'), extension = join(here, '../dist/chrome');
const executablePath = process.env.KEY_EXTENSION_CHROMIUM_EXECUTABLE || `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1228/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const profile = await mkdtemp(join(tmpdir(), 'key-corpus-headless-')), previewsFile = join(profile, 'previews.json');
execFileSync('cargo', ['run', '-q', '-p', 'key-store', '--example', 'web_meta_previews', '--', fixtures, previewsFile], { cwd: repo, stdio: 'inherit' });
const previews = JSON.parse(await readFile(previewsFile, 'utf8'));
const shots = process.argv.includes('--shots') ? join(process.env.KEY_PANEL_SPECIMENS || '/tmp/key-a10-panel', 'corpus') : undefined;
if (shots) await mkdir(shots, { recursive: true });
const CHECK = ['bot-check', 'access-denied', 'paywall', 'not-found'];
const TYPES = { article: 'journalArticle', 'article-journal': 'journalArticle', chapter: 'bookSection', 'conference-paper': 'conferencePaper', software: 'computerProgram', video: 'videoRecording', 'web-page': 'webpage', news: 'newspaperArticle', blog: 'blogPost' };
let context; const failures = [], checked = [];
try {
  context = await chromium.launchPersistentContext(profile, { executablePath, headless: true, viewport: { width: 400, height: 900 }, ignoreDefaultArgs: ['--disable-extensions'], args: ['--headless=new', '--disable-background-networking', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10000 });
  const id = new URL(worker.url()).hostname;
  await worker.evaluate(async previews => {
    const byUrl = new Map(Object.values(previews).map(p => [p.url.replace(/#.*$/, ''), p.preview]));
    globalThis.__previewRequests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      if (url.origin !== 'http://127.0.0.1:47615') throw Error(`Unexpected network request ${url.href}`);
      const workspace = { id: 'w', name: 'Research' };
      if (url.pathname === '/info') return Response.json({ canClip: true, canCite: true, workspace });
      if (url.pathname === '/targets') return Response.json({ workspace, workspaces: [workspace], collections: [{ id: 'c', name: 'Corpus', parentId: null }] });
      if (url.pathname === '/next') return new Response(null, { status: 204 });
      if (url.pathname === '/preview') {
        const body = JSON.parse(init.body); globalThis.__previewRequests.push({ url: body.url, htmlBytes: body.html.length, kind: body.kind });
        const preview = byUrl.get(body.url.replace(/#.*$/, ''));
        return preview ? Response.json({ ...preview, workspace }) : Response.json({ error: `No Rust preview for ${body.url}` }, { status: 400 });
      }
      throw Error(`Unexpected Key request ${url.pathname}`);
    };
    await chrome.storage.local.set({ token: 'fixture-token', settings: { theme: 'light' } });
  }, previews);
  const pages = new Map();
  for (const [name, { url }] of Object.entries(previews)) pages.set(url.replace(/#.*$/, ''), name);
  await context.route('**/*', async route => {
    const request = route.request(), url = request.url().replace(/#.*$/, '');
    if (url.startsWith('chrome-extension://')) return route.continue();
    const name = pages.get(url);
    if (name && request.resourceType() === 'document') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: await readFile(join(fixtures, `${name}.html`)) });
    return route.abort();
  });
  for (const [name, { url, preview }] of Object.entries(previews)) {
    const page = await context.newPage();
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      const tabId = await worker.evaluate(async href => (await chrome.tabs.query({})).find(t => t.url === href || t.url?.replace(/#.*$/, '') === href.replace(/#.*$/, ''))?.id, page.url());
      assert.ok(tabId, `${name}: no tab`);
      const panel = await context.newPage();
      try {
        await panel.goto(`chrome-extension://${id}/panel.html?tabId=${tabId}`);
        const candidate = preview.candidate;
        if (CHECK.includes(preview.pageState)) {
          await panel.locator('.state h1').waitFor({ timeout: 10000 });
          const title = await panel.locator('.state h1').textContent();
          if (!/needs you|paywall|wasn’t found|refused access/.test(title)) failures.push(`${name}: check page showed “${title}”`);
        } else {
          await panel.locator('form.save-form').waitFor({ timeout: 10000 });
          // A long byline is collapsed behind “+N more”; open it to read every name.
          if (await panel.locator('.token-more').count()) await panel.locator('.token-more').click();
          const shown = await panel.evaluate(() => ({
            title: document.querySelector('textarea[name=title]').value,
            type: document.querySelector('select[aria-label="Item type"]').value,
            authors: [...document.querySelectorAll('.authors .token-text')].map(t => t.textContent),
            doi: document.querySelector('input[name=doi]')?.value ?? '',
            container: document.querySelector('input[name=containerTitle]')?.value,
            date: document.querySelector('input[name=date]')?.value,
            submit: document.querySelector('[type=submit]').textContent,
            bodyFont: getComputedStyle(document.body).fontSize,
          }));
          if (shown.bodyFont !== '13px') failures.push(`${name}: panel text is ${shown.bodyFont}, not 13px`);
          const authors = candidate.authors?.length ? candidate.authors : (candidate.creators ?? []).map(c => c.literal || [c.given, c.family].filter(Boolean).join(' ')).filter(Boolean);
          const expect = (field, actual, wanted) => { if (String(actual) !== String(wanted ?? '')) failures.push(`${name}: ${field} shows “${actual}”, Rust gave “${wanted ?? ''}”`); };
          expect('title', shown.title, candidate.title); expect('type', shown.type, TYPES[candidate.itemType] ?? candidate.itemType ?? 'webpage');
          expect('authors', shown.authors.join('; '), authors.join('; ')); if (shown.container !== undefined) expect('container', shown.container, candidate.containerTitle);
          if (shown.date !== undefined) expect('date', shown.date, candidate.date); else if (candidate.date) failures.push(`${name}: date not shown`); if (candidate.doi) expect('doi', shown.doi, candidate.doi);
          if (!/Save to Research/.test(shown.submit)) failures.push(`${name}: submit reads “${shown.submit}”`);
        }
        if (shots) {
          // The whole panel at once, with the sticky action bar resting at its end.
          const height = await panel.evaluate(() => Math.ceil(document.documentElement.scrollHeight));
          if (height > 900) await panel.setViewportSize({ width: 400, height });
          await panel.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
        }
        checked.push(name);
      } finally { await panel.close(); }
    } catch (error) { failures.push(`${name}: ${error.message.split('\n')[0]}`); }
    finally { await page.close(); }
  }
  const requests = await worker.evaluate(() => globalThis.__previewRequests);
  for (const name of checked) if (!requests.some(r => pages.get(r.url.replace(/#.*$/, '')) === name && r.htmlBytes > 0)) failures.push(`${name}: the worker never sent the captured page to Key`);
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
assert.deepEqual(failures, []);
console.log(`Corpus: the real extension showed Rust's Save preview for all ${checked.length} fixture pages${shots ? ` (shots in ${shots})` : ''}`);
