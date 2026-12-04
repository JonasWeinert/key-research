// The PDF reader's scheduling and caching, headless (Chrome headless shell, no app): a rapid
// scroll through a 500-page PDF, bursts of zooming in and out, and switching between five open
// PDFs. Prints UI-thread frame times and long tasks, renders started, cancelled and thrown
// away, the visible-tile hit rate and the most page pixels held.
// Build the page first:
//   node node_modules/vite/bin/vite.js build --config apps/key/reader-bench.vite.config.ts --outDir <dir> --emptyOutDir
//   node apps/key/scripts/reader-bench.cjs <dir> [label]
const fs = require('node:fs');
const path = require('node:path');
const { launchBrowser, serveStatic } = require('../../../scripts/specimen-harness.cjs');

const root = path.resolve(process.argv[2] || '/tmp/key-reader-bench');
const label = process.argv[3] || 'run';
const fixtures = path.resolve(__dirname, '../../../../../tests/fixtures');
const SWITCH = ['PUBMED_33958795.pdf', 'PUBMED_34140702.pdf', 'PUBMED_32449457.pdf', 'PUBMED_30253764.pdf', 'PUBMED_33554457.pdf'];

/** A long book: `pages` letter pages of text lines and a few vector shapes each. */
function longPdf(pages = 500) {
  const objects = [];
  const stream = body => `<< /Length ${Buffer.byteLength(body)} >>\nstream\n${body}\nendstream`;
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  const kids = [];
  for (let p = 0; p < pages; p += 1) {
    const page = 4 + p * 2;
    kids.push(`${page} 0 R`);
    let body = 'BT /F1 10 Tf 13 TL 56 740 Td';
    for (let line = 0; line < 52; line += 1) body += ` (Page ${p + 1}, line ${line + 1}: the quick brown fox jumps over the lazy dog, again and again.) '`;
    body += ' ET';
    for (let i = 0; i < 6; i += 1) body += ` ${0.2 + i * 0.12} ${0.6 - i * 0.08} 0.5 rg ${60 + i * 80} 40 60 40 re f`;
    objects[page] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${page + 1} 0 R >>`;
    objects[page + 1] = stream(body);
  }
  objects[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>`;
  let out = '%PDF-1.7\n';
  const offsets = [];
  for (let i = 1; i < objects.length; i += 1) {
    offsets[i] = Buffer.byteLength(out);
    out += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i += 1) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

async function main() {
  const fixtureDir = path.join(root, 'fixtures');
  fs.mkdirSync(fixtureDir, { recursive: true });
  for (const name of SWITCH) fs.copyFileSync(path.join(fixtures, name), path.join(fixtureDir, name));
  fs.writeFileSync(path.join(fixtureDir, 'long-500.pdf'), longPdf(500));
  const browser = await launchBrowser();
  const report = { label };
  try {
    for (const [name, run] of [
      ['scroll', page => page.evaluate(() => window.__benchScroll('/fixtures/long-500.pdf'))],
      ['zoom', page => page.evaluate(() => window.__benchZoom('/fixtures/PUBMED_33958795.pdf'))],
      ['switch', page => page.evaluate(urls => window.__benchSwitch(urls), SWITCH.map(n => `/fixtures/${n}`))],
    ]) {
      const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 2 });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await serveStatic(page, root);
      await page.goto('https://specimen.test/reader-bench.html');
      await page.waitForFunction(() => window.__benchReady === true);
      const cdp = await context.newCDPSession(page);
      await cdp.send('Performance.enable');
      const metric = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
      const before = await metric();
      let peakHeap = before.JSHeapUsedSize;
      const sampler = setInterval(() => void metric().then(m => { peakHeap = Math.max(peakHeap, m.JSHeapUsedSize); }).catch(() => undefined), 100);
      const result = await run(page);
      clearInterval(sampler);
      const after = await metric();
      result.uiThreadTaskMs = Math.round((after.TaskDuration - before.TaskDuration) * 1000);
      result.uiThreadScriptMs = Math.round((after.ScriptDuration - before.ScriptDuration) * 1000);
      result.peakHeapMiB = +(peakHeap / 2 ** 20).toFixed(1);
      if (errors.length) result.errors = errors;
      report[name] = result;
      console.log(`${label} ${name}: ${JSON.stringify(result)}`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
  if (process.env.KEY_READER_BENCH_REPORT) fs.writeFileSync(process.env.KEY_READER_BENCH_REPORT, JSON.stringify(report, null, 2));
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { main, longPdf };
