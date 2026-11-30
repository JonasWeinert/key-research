// Full text and transcripts end to end in the real built extension, on real saved pages served
// at their own addresses (no network): save from the panel, then watch the worker fetch the PDF
// through a background tab, fall back to the page when the PDF needs a sign-in, and read a
// video's captions in the page. Key's bridge is answered in the worker.
//   node test/capture-headless.mjs   (KEY_PANEL_SPECIMENS sets the shot folder)
import { chromium } from 'playwright-core';
import { mkdtemp, rm, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const here = fileURLToPath(new URL('.', import.meta.url)), extension = join(here, '../dist/chrome');
const out = join(process.env.KEY_PANEL_SPECIMENS || '/tmp/key-a10-panel', 'capture'); await mkdir(out, { recursive: true });
const executablePath = process.env.KEY_EXTENSION_CHROMIUM_EXECUTABLE || `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1228/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const article = 'https://www.nature.com/articles/s41586-021-03819-2', paywalled = 'https://www.nature.com/articles/s41586-021-03819-9', vimeo = 'https://vimeo.com/76979871';
const vimeoConfig = await readFile(join(here, 'corpus/captions/vimeo-tracks.config.json'), 'utf8');
const profile = await mkdtemp(join(tmpdir(), 'key-capture-'));
let context; const failures = [];
try {
  context = await chromium.launchPersistentContext(profile, { executablePath, headless: true, viewport: { width: 420, height: 900 }, ignoreDefaultArgs: ['--disable-extensions'], args: ['--headless=new', '--disable-background-networking', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10000 });
  const id = new URL(worker.url()).hostname;
  await worker.evaluate(async config => {
    globalThis.__key = [];
    const workspace = { id: 'w', name: 'Research' };
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      if (url.hostname === 'www.nature.com' && url.pathname.endsWith('.pdf')) return new Response('%PDF-1.7\n' + 'x'.repeat(200000), { headers: { 'content-type': 'application/pdf', 'content-length': '200009' } });
      if (url.hostname === 'captions.vimeo.com') return new Response('WEBVTT\n\n00:05.237 --> 00:08.043\n<i>Here at Vimeo</i>\n');
      if (url.origin !== 'http://127.0.0.1:47615') throw Error(`Unexpected network request ${url.href}`);
      const body = init.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      globalThis.__key.push({ path: url.pathname, search: url.search, body: body && { ...body, html: body.html ? body.html.length : undefined, text: body.text ? body.text.slice(0, 40) : undefined } });
      if (url.pathname === '/next') return new Promise(() => {});
      if (url.pathname === '/info') return Response.json({ canClip: true, canCite: true, workspace });
      if (url.pathname === '/targets') return Response.json({ workspace, workspaces: [workspace], collections: [] });
      if (url.pathname === '/preview') {
        const video = body.url.startsWith('https://vimeo.com');
        return Response.json({ candidate: video ? { itemType: 'videoRecording', title: 'The New Vimeo Player', containerTitle: 'Vimeo' } : { itemType: 'journalArticle', title: 'Highly accurate protein structure prediction with AlphaFold', authors: ['John Jumper'], containerTitle: 'Nature', doi: '10.1038/s41586-021-03819-2' }, pageState: 'page', matches: [], hints: video ? [] : [{ mediaType: 'application/pdf', url: body.url.endsWith('-9') ? body.url + '/pdf-access' : body.url + '.pdf' }], workspace });
      }
      if (url.pathname === '/save') return Response.json({ id: body.url.startsWith('https://vimeo.com') ? 'v1' : 's1', title: 'Saved', source: { id: 's1', kind: body.url.startsWith('https://vimeo.com') ? 'video' : 'reference' } });
      if (url.pathname === '/clip-pdf') return Response.json({ id: 's1', kind: 'pdf' });
      if (url.pathname === '/full-text') return Response.json({ id: 's1', kind: 'page', mode: 'page' });
      if (url.pathname === '/transcript') return Response.json({ id: 'v1', cues: 1 });
      return Response.json({});
    };
    await chrome.storage.local.set({ token: 'fixture-token', settings: { theme: 'light' } });
  }, vimeoConfig);
  const page = async file => readFile(join(here, file));
  await context.route('**/*', async route => {
    const url = route.request().url();
    if (url.startsWith('chrome-extension://')) return route.continue();
    if (url === article || url === paywalled) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: await page('corpus/fixtures/nature-article.html') });
    if (url === `${article}.pdf`) return route.fulfill({ contentType: 'application/pdf', body: Buffer.from('%PDF-1.7\n') });
    // The paywalled article's PDF answers with a sign-in page.
    if (url === `${paywalled}/pdf-access`) return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><html><head><title>Sign in to read</title></head><body><form><input type="password" name="p"></form></body></html>' });
    if (url === vimeo) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: await page('corpus/captions/vimeo-tracks.html') });
    if (url.startsWith('https://player.vimeo.com/video/76979871/config')) return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: vimeoConfig });
    return route.abort();
  });
  async function save(url, name, until) {
    const tab = await context.newPage(); await tab.goto(url);
    const tabId = await worker.evaluate(async href => (await chrome.tabs.query({})).find(t => t.url === href)?.id, url);
    const panel = await context.newPage(); await panel.goto(`chrome-extension://${id}/panel.html?tabId=${tabId}`);
    await panel.locator('form.save-form').waitFor({ timeout: 10000 });
    await panel.locator('[type=submit]').click();
    try { await panel.waitForFunction(until, null, { timeout: 15000 }); } catch { failures.push(`${name}: “${await panel.locator('.capture-lines').textContent().catch(() => 'no lines')}”`); }
    await panel.screenshot({ path: join(out, `${name}.png`) });
    await panel.close(); await tab.close();
  }
  await save(article, 'pdf', () => /PDF saved/.test(document.querySelector('[data-part=fullText]')?.textContent ?? ''));
  await save(paywalled, 'fallback', () => /saved the page instead/.test(document.querySelector('[data-part=fullText]')?.textContent ?? ''));
  await save(vimeo, 'transcript', () => /Saved · 1 line/.test(document.querySelector('[data-part=transcript]')?.textContent ?? ''));
  const calls = await worker.evaluate(() => globalThis.__key);
  const pdf = calls.find(c => c.path === '/clip-pdf'); if (!pdf || !/sourceId=s1/.test(pdf.search) || !/fullText=1/.test(pdf.search)) failures.push('the PDF was not attached to the saved source');
  const fallback = calls.find(c => c.path === '/full-text'); if (!['sign-in', 'no-pdf'].includes(fallback?.body?.reason) || 'html' in (fallback?.body ?? {}) && fallback.body.html) failures.push(`the fallback page went with reason ${fallback?.body?.reason}`);
  const transcript = calls.find(c => c.path === '/transcript'); if (transcript?.body?.format !== 'webvtt' || transcript.body.language !== 'en' || transcript.body.provider !== 'vimeo') failures.push(`transcript sent as ${JSON.stringify(transcript?.body)}`);
  const saved = calls.filter(c => c.path === '/save'); if (saved[0]?.body?.draft?.fullText !== true || saved[2]?.body?.draft?.transcript !== true) failures.push('the drafts did not ask for full text and transcript');
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
assert.deepEqual(failures, []);
console.log(`Capture: PDF, page fallback and transcript end to end; shots in ${out}`);
