const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const out = process.argv[2];
const sites = { 'guardian': ['https://www.theguardian.com/science', /theguardian\.com\/science\/\d{4}\/\w{3}\/\d{2}\//], 'bbc': ['https://www.bbc.co.uk/news/science_and_environment', /bbc\.co\.uk\/news\/articles\//], 'apnews': ['https://apnews.com/science', /apnews\.com\/article\//], 'reuters': ['https://www.reuters.com/science/', /reuters\.com\/\w+\/[\w-]+-\d{4}-\d{2}-\d{2}\/$/], 'nytimes': ['https://www.nytimes.com/section/science', /nytimes\.com\/\d{4}\/\d{2}\/\d{2}\//], 'washingtonpost': ['https://www.washingtonpost.com/science/', /washingtonpost\.com\/science\/\d{4}\/\d{2}\/\d{2}\//], 'spiegel': ['https://www.spiegel.de/wissenschaft/', /spiegel\.de\/wissenschaft\/[\w-]+\/[\w-]+-a-[\w-]+$/], 'lemonde': ['https://www.lemonde.fr/sciences/', /lemonde\.fr\/sciences\/article\/\d{4}\//], 'theconversation': ['https://theconversation.com/uk/technology', /theconversation\.com\/[\w-]+-\d+$/], 'npr': ['https://www.npr.org/sections/science/', /npr\.org\/(sections\/[\w-]+\/)?\d{4}\/\d{2}\/\d{2}\//], 'wired': ['https://www.wired.com/category/science/', /wired\.com\/story\//], 'economist': ['https://www.economist.com/science-and-technology', /economist\.com\/science-and-technology\/\d{4}\/\d{2}\/\d{2}\//], 'ft': ['https://www.ft.com/technology', /ft\.com\/content\//], 'quanta': ['https://www.quantamagazine.org/', /quantamagazine\.org\/[\w-]+-\d{8}\/$/], 'scientificamerican': ['https://www.scientificamerican.com/', /scientificamerican\.com\/article\//], 'aljazeera': ['https://www.aljazeera.com/news/', /aljazeera\.com\/news\/\d{4}\/\d+\/\d+\//], 'podcast-apple': ['https://podcasts.apple.com/gb/podcast/the-life-scientific/id328863426', /podcasts\.apple\.com\/.*\?i=\d+/] };
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.KEY_EXTENSION_CHROMIUM_EXECUTABLE, args: ['--disable-blink-features=AutomationControlled'] });
  const ctx = await browser.newContext({ locale: 'en-GB', viewport: { width: 1280, height: 900 }, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
  const idx = JSON.parse(fs.readFileSync(path.join(out, 'index.json')));
  await Promise.all(Object.entries(sites).map(async ([name, [home, re]]) => {
    const page = await ctx.newPage(); let url = '', status = 0, error = '';
    try {
      await page.goto(home, { waitUntil: 'domcontentloaded', timeout: 40000 }); await page.waitForTimeout(2500);
      const links = await page.$$eval('a[href]', as => as.map(a => a.href)); url = links.find(h => re.test(h.split('#')[0])) || '';
      if (!url) throw new Error('no article link found on ' + home);
      const r = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 40000 }); status = r ? r.status() : 0;
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {}); await page.waitForTimeout(1500);
      fs.writeFileSync(path.join(out, 'news-' + name + '.html'), await page.content()); await page.screenshot({ path: path.join(out, 'news-' + name + '.png') });
    } catch (e) { error = String(e.message).split('\n')[0]; }
    const entry = { name: 'news-' + name, url, finalUrl: page.url(), status, title: await page.title().catch(() => ''), error }; idx.push(entry);
    console.log(String(status).padEnd(4), entry.name.padEnd(24), (entry.title || error).slice(0, 70)); await page.close();
  }));
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(idx.sort((a, b) => a.name.localeCompare(b.name)), null, 1)); await browser.close();
})();
