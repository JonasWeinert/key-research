// The floating button in the real built extension on real saved pages (served from the corpus at
// their own addresses, no network), light and dark: an article (shown, then collapsed, in the
// library, and while its full text is fetched), a YouTube video, a news page (off by default:
// never shown) and the Overleaf and Google Docs replicas (editors keep their quote button).
//   node test/pill-headless.mjs   (KEY_PANEL_SPECIMENS sets the shot folder)
import { chromium } from 'playwright-core';
import { mkdtemp, rm, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const here = fileURLToPath(new URL('.', import.meta.url)), extension = join(here, '../dist/chrome');
const out = join(process.env.KEY_PANEL_SPECIMENS || '/tmp/key-a10-panel', 'pill'); await mkdir(out, { recursive: true });
const executablePath = process.env.KEY_EXTENSION_CHROMIUM_EXECUTABLE || `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1228/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const pages = {
  article: ['https://www.nature.com/articles/s41586-021-03819-2', 'corpus/fixtures/nature-article.html'],
  inlibrary: ['https://www.nature.com/articles/s41586-021-03819-3', 'corpus/fixtures/nature-article.html'],
  youtube: ['https://www.youtube.com/watch?v=aircAruvnKk', 'corpus/fixtures/youtube-video.html'],
  news: ['https://www.theguardian.com/science/2024/oct/09/nobel-prize-in-chemistry-awarded-for-work-on-proteins', 'corpus/fixtures/news-guardian.html'],
  docs: ['https://docs.google.com/document/d/1x2y3z4w5v6u/edit', 'fixtures/google-docs.html'],
  overleaf: ['https://www.overleaf.com/project/0123456789abcdef01234567', 'fixtures/overleaf.html'],
};
const failures = [];
for (const theme of ['light', 'dark']) {
  const profile = await mkdtemp(join(tmpdir(), 'key-pill-'));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, { executablePath, headless: true, colorScheme: theme, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, ignoreDefaultArgs: ['--disable-extensions'], args: ['--headless=new', '--disable-background-networking', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10000 });
    await worker.evaluate(async () => {
      globalThis.__sent = [];
      globalThis.fetch = async (input, init = {}) => {
        const url = new URL(String(input));
        if (url.origin !== 'http://127.0.0.1:47615') throw Error(`Unexpected network request ${url.href}`);
        if (url.pathname === '/next') return new Promise(() => {});
        if (url.pathname === '/preview') {
          const body = JSON.parse(init.body); globalThis.__sent.push(body.url);
          return Response.json({ candidate: { itemType: 'journalArticle', title: 'Highly accurate protein structure prediction with AlphaFold', doi: '10.1038/s41586-021-03819-2' }, pageState: 'page', hints: [{ mediaType: 'application/pdf', url: 'https://www.nature.com/articles/s41586-021-03819-2.pdf' }], matches: body.url.endsWith('-3') ? [{ sourceId: 's1', certain: true, title: 'Jumper et al. (2021)' }] : [], workspace: { id: 'w', name: 'Research' } });
        }
        return Response.json({});
      };
      await chrome.storage.local.set({ token: 'fixture-token' });
    });
    await context.route('**/*', async route => {
      const url = route.request().url(), hit = Object.values(pages).find(([u]) => url === u);
      if (hit && route.request().resourceType() === 'document') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: await readFile(join(here, hit[1])) });
      return url.startsWith('chrome-extension://') ? route.continue() : route.abort();
    });
    for (const [name, [url]] of Object.entries(pages)) {
      const page = await context.newPage();
      try {
        await page.goto(url, { waitUntil: 'load' });
        const shown = await page.waitForSelector('[data-key-browser="pill"]', { timeout: 5000, state: 'attached' }).then(() => true, () => false);
        const expected = ['article', 'inlibrary', 'youtube'].includes(name);
        if (shown !== expected) failures.push(`${theme} ${name}: the pill ${shown ? 'showed' : 'did not show'}`);
        await page.addStyleTag({ content: '*{caret-color:transparent!important}' });
        // Focus stays with the page.
        const focus = await page.evaluate(() => document.activeElement?.tagName ?? '');
        if (shown && focus && !['BODY', 'HTML'].includes(focus)) failures.push(`${theme} ${name}: focus moved to ${focus}`);
        await page.waitForTimeout(300);
        await page.screenshot({ path: join(out, `${name}-${theme}.png`) });
        if (name === 'article') {
          // It folds to the mark on its own after a few seconds.
          await page.mouse.move(10, 10); await page.waitForTimeout(4600);
          if (!(await page.evaluate(() => true))) failures.push('page gone');
          await page.screenshot({ path: join(out, `article-collapsed-${theme}.png`) });
          const tab = await worker.evaluate(async href => (await chrome.tabs.query({})).find(t => t.url === href)?.id, url);
          await worker.evaluate(async id => chrome.tabs.sendMessage(id, { keyPill: { capture: { sourceId: 's9', fullText: { state: 'downloading', bytes: 1400000, total: 3200000 } } } }), tab);
          await page.mouse.move(1270, 400); await page.waitForTimeout(400);
          await page.screenshot({ path: join(out, `article-fulltext-${theme}.png`) });
        }
      } finally { await page.close(); }
    }
    const sent = await worker.evaluate(() => globalThis.__sent);
    if (sent.some(u => /theguardian|youtube|overleaf|docs\.google/.test(u))) failures.push(`${theme}: a page Key was not asked about was sent: ${sent.join(', ')}`);
  } finally { await context?.close(); await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}
assert.deepEqual(failures, []);
console.log(`Floating button: shown and hidden as expected; shots in ${out}`);
