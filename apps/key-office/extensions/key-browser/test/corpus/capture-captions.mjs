#!/usr/bin/env node
// Recaptures the caption corpus headlessly into target/page-corpus/captions (gitignored): each
// video page as rendered, what its player offers (YouTube caption tracks, Vimeo text tracks,
// TED transcript data), what YouTube's timed-text address answers from the page, the
// transcript panel's lines, and the first caption file. Then
//   node test/corpus/capture-captions.mjs --trim
// writes the committed fixtures (test/corpus/captions): metadata, the player's track list and a
// few caption lines only, never a whole transcript.
import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const here = fileURLToPath(new URL('.', import.meta.url));
const out = fileURLToPath(new URL('../../../../../../target/page-corpus/captions', import.meta.url));
const fixtures = join(here, 'captions');
export const PAGES = [
  { name: 'youtube-manual', url: 'https://www.youtube.com/watch?v=aircAruvnKk', note: 'manual English captions and many languages' },
  { name: 'youtube-auto', url: 'https://www.youtube.com/watch?v=_OBlgSz8sSM', note: 'auto-generated English only' },
  { name: 'youtube-none', url: 'https://www.youtube.com/watch?v=hY7m5jjJ9mM', note: 'no captions' },
  { name: 'vimeo-tracks', url: 'https://vimeo.com/76979871', note: 'uploaded subtitles in four languages' },
  { name: 'ted-talk', url: 'https://www.ted.com/talks/brene_brown_the_power_of_vulnerability', note: 'transcript data in the page' },
];
async function capture() {
  const { chromium } = require('playwright-core');
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.KEY_EXTENSION_CHROMIUM_EXECUTABLE, args: ['--headless=new', '--disable-background-networking'] });
  try {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { width: 1280, height: 900 } });
    // YouTube's consent page otherwise stands in for the video now and then: decline its cookies.
    await context.addCookies([{ name: 'SOCS', value: 'CAI', domain: '.youtube.com', path: '/', secure: true }]);
    const index = [];
    const only = process.argv.find(a => a.startsWith('--only='))?.slice(7).split(',');
    const previous = only ? JSON.parse(await readFile(join(out, 'index.json'), 'utf8').catch(() => '[]')).filter(e => !only.includes(e.name)) : [];
    index.push(...previous);
    for (const entry of PAGES.filter(e => !only || only.includes(e.name))) {
      const page = await context.newPage(), record = { ...entry, capturedAt: new Date().toISOString() };
      try {
        const response = await page.goto(entry.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
        record.status = response?.status() ?? 0;
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
        record.title = await page.title();
        await writeFile(join(out, `${entry.name}.html`), await page.content());
        const found = await page.evaluate(async name => {
          const r = {};
          if (name.startsWith('youtube')) {
            const pr = document.querySelector('#movie_player')?.getPlayerResponse?.() ?? globalThis.ytInitialPlayerResponse;
            r.playerResponse = { videoDetails: { videoId: pr?.videoDetails?.videoId, title: pr?.videoDetails?.title, lengthSeconds: pr?.videoDetails?.lengthSeconds }, captions: pr?.captions ?? null };
            const track = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks?.[0];
            if (track) { const t = await fetch(track.baseUrl + '&fmt=json3').then(async a => ({ status: a.status, text: await a.text() })).catch(e => ({ error: String(e) })); r.timedText = { status: t.status, length: t.text?.length ?? 0, text: t.text?.slice(0, 200000) }; }
            const button = [...document.querySelectorAll('button')].find(b => /show transcript/i.test(`${b.getAttribute('aria-label') ?? ''} ${b.textContent}`));
            if (button) { button.click(); for (let i = 0; i < 40 && !document.querySelector('transcript-segment-view-model, ytd-transcript-segment-renderer'); i++) await new Promise(res => setTimeout(res, 250)); }
            const segs = [...document.querySelectorAll('transcript-segment-view-model, ytd-transcript-segment-renderer')];
            r.panel = { button: !!button, segments: segs.length, html: segs.slice(0, 6).map(s => s.outerHTML), footer: document.querySelector('ytd-transcript-footer-renderer')?.outerHTML ?? null };
          }
          if (name.startsWith('vimeo')) {
            const id = location.pathname.match(/(\d{5,})/)?.[1];
            const config = await fetch(`https://player.vimeo.com/video/${id}/config`).then(a => a.json()).catch(() => null);
            r.textTracks = config?.request?.text_tracks ?? null;
            const en = r.textTracks?.find(t => t.lang === 'en') ?? r.textTracks?.[0];
            if (en) r.vtt = await fetch(en.url).then(a => a.text()).catch(e => `ERROR ${e}`);
          }
          if (name.startsWith('ted')) r.next = document.querySelector('#__NEXT_DATA__')?.textContent ?? null;
          return r;
        }, entry.name);
        await writeFile(join(out, `${entry.name}.json`), JSON.stringify(found, null, 1));
        record.outcome = 'page';
      } catch (error) { record.outcome = 'capture-failed'; record.error = String(error.message ?? error).split('\n')[0]; }
      finally { await page.close(); }
      index.push(record); console.log(`${entry.name}: ${record.outcome}`);
    }
    index.sort((a, b) => PAGES.findIndex(p => p.name === a.name) - PAGES.findIndex(p => p.name === b.name));
    await writeFile(join(out, 'index.json'), JSON.stringify(index, null, 2) + '\n');
  } finally { await browser.close(); }
}

// ── Trimmed, committed fixtures ──
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
async function trim() {
  const { JSDOM, VirtualConsole } = require('jsdom');
  await mkdir(fixtures, { recursive: true });
  const index = JSON.parse(await readFile(join(out, 'index.json'), 'utf8')), provenance = [];
  for (const entry of index.filter(e => e.outcome === 'page')) {
    const html = await readFile(join(out, `${entry.name}.html`), 'utf8'), found = JSON.parse(await readFile(join(out, `${entry.name}.json`), 'utf8'));
    const doc = new JSDOM(html, { virtualConsole: new VirtualConsole() }).window.document;
    const head = [`<title>${esc(doc.title)}</title>`];
    for (const m of doc.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"], meta[itemprop], link[rel=canonical]')) head.push(m.outerHTML);
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) head.push(`<script type="application/ld+json">${s.textContent.slice(0, 4000)}</script>`);
    const body = [];
    if (entry.name.startsWith('youtube')) {
      // The track list as the player has it; addresses kept so a test can route them.
      body.push(`<script>var ytInitialPlayerResponse = ${JSON.stringify(found.playerResponse).replace(/</g, '\\u003c')};</script>`);
      body.push('<div id="movie_player"></div>');
      if (found.panel?.button) body.push('<ytd-video-description-transcript-section-renderer><button aria-label="Show transcript">Show transcript</button></ytd-video-description-transcript-section-renderer>');
      // A few of the panel's lines, as the page renders them; the test page shows them on click.
      if (found.panel?.html?.length) body.push(`<template id="transcript-lines">${found.panel.html.slice(0, 6).join('')}</template>`);
      if (found.timedText) body.push(`<!-- timed text answered ${found.timedText.status} with ${found.timedText.length} bytes from a headless page -->`);
    }
    if (entry.name.startsWith('vimeo') && found.textTracks) {
      await writeFile(join(fixtures, `${entry.name}.config.json`), JSON.stringify({ request: { text_tracks: found.textTracks.map(t => ({ ...t, url: t.url.replace(/\?.*$/, '?fixture') })) } }, null, 1) + '\n');
      // Four cues of the English file.
      const blocks = String(found.vtt ?? '').replace(/\r/g, '').split('\n\n');
      await writeFile(join(fixtures, `${entry.name}.vtt`), [blocks[0], ...blocks.slice(1).filter(b => b.includes('-->')).slice(0, 4)].join('\n\n') + '\n');
    }
    if (entry.name.startsWith('ted') && found.next) {
      const next = JSON.parse(found.next), t = next.props.pageProps.transcriptData;
      t.translation.paragraphs = t.translation.paragraphs.slice(0, 2).map(p => ({ ...p, cues: p.cues.slice(0, 3) }));
      body.push(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { transcriptData: t } } }).replace(/</g, '\\u003c')}</script>`);
      body.push('<video src="https://py.tedcdn.test/talk.mp4"></video>');
    }
    const result = `<!doctype html><html lang="en"><head><meta charset="utf-8">${head.join('')}</head><body>${body.join('\n')}</body></html>\n`;
    await writeFile(join(fixtures, `${entry.name}.html`), result);
    provenance.push({ name: entry.name, url: entry.url, note: entry.note, capturedAt: entry.capturedAt, title: entry.title });
  }
  await writeFile(join(fixtures, 'provenance.json'), JSON.stringify(provenance, null, 2) + '\n');
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await (process.argv.includes('--trim') ? trim() : capture());
