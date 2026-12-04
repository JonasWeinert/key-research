// Headless benchmark of the reader's scheduling and caching (scripts/reader-bench.cjs): the real
// tile controller over PDF.js, no app and no IPC. Three scenarios, each measured on the UI
// thread: a rapid scroll through a long PDF, bursts of zooming in and out, and switching
// between five open PDFs. Frame times, long tasks, renders started, cancelled and thrown away,
// the visible-tile hit rate and the peak of pixels held come back to the script.
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PdfJsTileController } from '../pdfjs/PdfJsBenchmarkApp';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type Metrics = ReturnType<PdfJsTileController['cacheMetrics']> & Record<string, number | boolean>;
type Reader = { controller: PdfJsTileController; proxy: PDFDocumentProxy; host: HTMLDivElement; scroll: HTMLDivElement };

const frame = () => new Promise<number>(resolve => requestAnimationFrame(resolve));
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function open(url: string, parent: HTMLElement): Promise<Reader> {
  const proxy = await getDocument({ url }).promise;
  const first = await proxy.getPage(1);
  const base = first.getViewport({ scale: 1 });
  const host = Object.assign(document.createElement('div'), { className: 'bench-reader' });
  Object.assign(host.style, { position: 'absolute', inset: '0' });
  const scroll = Object.assign(document.createElement('div'), { className: 'pdfjs-scroll' });
  Object.assign(scroll.style, { position: 'absolute', inset: '0', overflow: 'auto' });
  const content = document.createElement('div');
  scroll.append(content);
  host.append(scroll);
  parent.append(host);
  const controller = new PdfJsTileController(scroll, content, proxy, Array.from({ length: proxy.numPages }, () => ({ page: first, width: base.width, height: base.height })));
  return { controller, proxy, host, scroll };
}

/** Shows one reader and hides the others, as the app's views are shown and hidden. */
function show(readers: Reader[], shown: Reader) {
  for (const reader of readers) {
    const visible = reader === shown;
    reader.host.style.visibility = visible ? 'visible' : 'hidden';
    const control = reader.controller as unknown as { setShown?: (shown: boolean) => void };
    control.setShown?.(visible);
  }
}

/** Runs `drive` while watching the UI thread: frame intervals, long tasks and the most pixels
 *  any reader held. */
async function measure(readers: Reader[], drive: (tick: () => Promise<void>) => Promise<void>, settleMs = 2000) {
  const longTasks: number[] = [];
  const observer = new PerformanceObserver(list => list.getEntries().forEach(entry => longTasks.push(entry.duration)));
  observer.observe({ type: 'longtask', buffered: false });
  const intervals: number[] = [];
  let peakBytes = 0;
  const sample = () => {
    const bytes = readers.reduce((sum, r) => {
      const m = r.controller.cacheMetrics() as Metrics;
      return sum + Number(m.residentBytes) + Number(m.fallbackBytes);
    }, 0);
    peakBytes = Math.max(peakBytes, bytes);
  };
  let last = await frame();
  const tick = async () => {
    const now = await frame();
    intervals.push(now - last);
    last = now;
    sample();
  };
  const started = performance.now();
  await drive(tick);
  const driveMs = performance.now() - started;
  const settleUntil = performance.now() + settleMs;
  while (performance.now() < settleUntil) await tick();
  observer.disconnect();
  const sorted = [...intervals].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;
  const totals = readers.map(r => r.controller.cacheMetrics() as Metrics);
  const sum = (key: string) => totals.reduce((n, m) => n + (Number(m[key]) || 0), 0);
  const hits = sum('visibleHits');
  const misses = sum('visibleMisses');
  const endBytes = totals.reduce((n, m) => n + Number(m.residentBytes) + Number(m.fallbackBytes), 0);
  return {
    driveMs: Math.round(driveMs),
    frames: intervals.length,
    frameMedian: +at(0.5).toFixed(1),
    frameP95: +at(0.95).toFixed(1),
    frameMax: +(sorted[sorted.length - 1] ?? 0).toFixed(1),
    framesOver50: intervals.filter(v => v > 50).length,
    longTasks: longTasks.length,
    longTaskMs: Math.round(longTasks.reduce((a, b) => a + b, 0)),
    tilesStarted: sum('tilesStarted'),
    tilesCancelled: sum('tilesCancelled'),
    tilesDiscarded: sum('tilesDiscarded'),
    fallbacksStarted: sum('fallbacksStarted'),
    fallbacksCancelled: sum('fallbacksCancelled'),
    hitRate: hits + misses ? +(hits / (hits + misses)).toFixed(3) : 0,
    peakPixelMiB: +(peakBytes / 2 ** 20).toFixed(1),
    endPixelMiB: +(endBytes / 2 ** 20).toFixed(1),
  };
}

async function teardown(readers: Reader[]) {
  for (const reader of readers) {
    await reader.controller.destroy();
    reader.host.remove();
  }
}

const root = () => document.getElementById('root')!;

/** A fling through the whole document in `frames` frames, then back to the middle. */
async function rapidScroll(url: string, frames = 240) {
  const reader = await open(url, root());
  await pause(800);
  const result = await measure([reader], async tick => {
    const height = reader.scroll.scrollHeight - reader.scroll.clientHeight;
    for (let i = 1; i <= frames; i += 1) {
      reader.scroll.scrollTop = (height * i) / frames;
      await tick();
    }
    for (let i = frames; i >= frames / 2; i -= 4) {
      reader.scroll.scrollTop = (height * i) / frames;
      await tick();
    }
  });
  await teardown([reader]);
  return { pages: reader.proxy.numPages, ...result };
}

/** Bursts of ⌘-wheel zooming in and out, a short pause between. */
async function zoomBursts(url: string, bursts = 8, steps = 14) {
  const reader = await open(url, root());
  reader.scroll.scrollTop = 400;
  await pause(800);
  const rect = reader.scroll.getBoundingClientRect();
  const result = await measure([reader], async tick => {
    for (let burst = 0; burst < bursts; burst += 1) {
      const deltaY = burst % 2 === 0 ? -40 : 40;
      for (let step = 0; step < steps; step += 1) {
        reader.scroll.dispatchEvent(new WheelEvent('wheel', { deltaY, ctrlKey: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, bubbles: true, cancelable: true }));
        await tick();
      }
      for (let i = 0; i < 12; i += 1) await tick();
    }
  });
  await teardown([reader]);
  return result;
}

/** Five PDFs open; each is shown in turn a few times, with a short scroll in each. */
async function switchReaders(urls: string[], rounds = 4) {
  const readers: Reader[] = [];
  for (const url of urls) readers.push(await open(url, root()));
  show(readers, readers[0]);
  await pause(800);
  const result = await measure(readers, async tick => {
    for (let round = 0; round < rounds; round += 1) {
      for (const reader of readers) {
        show(readers, reader);
        for (let i = 0; i < 6; i += 1) await tick();
        reader.scroll.scrollTop += 300;
        for (let i = 0; i < 6; i += 1) await tick();
      }
    }
  });
  await teardown(readers);
  return result;
}

Object.assign(window, { __benchScroll: rapidScroll, __benchZoom: zoomBursts, __benchSwitch: switchReaders });
(window as unknown as { __benchReady: boolean }).__benchReady = true;
