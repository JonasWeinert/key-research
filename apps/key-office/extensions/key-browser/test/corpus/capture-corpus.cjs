// Saves real pages (rendered DOM after load) for the extension's clipping tests.
// usage: node capture-corpus.cjs <out dir>   (run with NODE_PATH pointing at a node_modules with playwright)
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const out = process.argv[2];
const pages = {
  'nature-article': 'https://www.nature.com/articles/s41586-021-03819-2',
  'science-article': 'https://doi.org/10.1126/science.aac4716',
  'lancet-elsevier': 'https://doi.org/10.1016/S0140-6736(20)30183-5',
  'sciencedirect-article': 'https://www.sciencedirect.com/science/article/pii/S0092867420302294',
  'springer-article': 'https://link.springer.com/article/10.1007/s11192-019-03114-y',
  'springer-book': 'https://doi.org/10.1007/978-0-387-84858-7',
  'wiley-article': 'https://doi.org/10.1111/j.1540-6261.1952.tb01525.x',
  'tandf-article': 'https://doi.org/10.1080/01621459.1958.10501452',
  'sage-article': 'https://doi.org/10.1177/0956797611417632',
  'oup-article': 'https://doi.org/10.1093/biomet/82.4.669',
  'cup-book': 'https://doi.org/10.1017/CBO9780511803161',
  'ieee-paper': 'https://doi.org/10.1109/CVPR.2016.90',
  'acm-article': 'https://doi.org/10.1145/3065386',
  'pnas-article': 'https://doi.org/10.1073/pnas.79.8.2554',
  'apa-article': 'https://doi.org/10.1037/0033-295X.84.2.191',
  'jstor-article': 'https://www.jstor.org/stable/1914185',
  'plos-article': 'https://doi.org/10.1371/journal.pmed.0020124',
  'frontiers-article': 'https://doi.org/10.3389/fpsyg.2013.00863',
  'mdpi-article': 'https://doi.org/10.3390/ijerph17051729',
  'bmj-article': 'https://doi.org/10.1136/bmj.n71',
  'nejm-article': 'https://doi.org/10.1056/NEJMoa2034577',
  'jama-article': 'https://doi.org/10.1001/jama.2020.1585',
  'biorxiv-preprint': 'https://doi.org/10.1101/2020.03.22.002386',
  'arxiv-abs': 'https://arxiv.org/abs/1706.03762',
  'arxiv-html': 'https://arxiv.org/html/1706.03762v7',
  'ssrn-paper': 'https://papers.ssrn.com/sol3/papers.cfm?abstract_id=3503330',
  'nber-paper': 'https://www.nber.org/papers/w26867',
  'pubmed-record': 'https://pubmed.ncbi.nlm.nih.gov/31978945/',
  'pmc-article': 'https://pmc.ncbi.nlm.nih.gov/articles/PMC1182327/',
  'semantic-scholar': 'https://www.semanticscholar.org/paper/204e3073870fae3d05bcbc2f6a8e263d9b72e776',
  'openalex-doi-landing': 'https://doi.org/10.7554/eLife.05005',
  'zenodo-record': 'https://zenodo.org/records/1234',
  'github-repo': 'https://github.com/pytorch/pytorch',
  'wikipedia-article': 'https://en.wikipedia.org/wiki/Citation',
  'guardian-news': 'https://www.theguardian.com/science/2024/oct/09/nobel-prize-in-chemistry-awarded-for-work-on-proteins',
  'bbc-news': 'https://www.bbc.co.uk/news/science-environment-56837908',
  'google-research-blog': 'https://research.google/blog/transformer-a-novel-neural-network-architecture-for-language-understanding/',
  'medium-post': 'https://medium.com/@karpathy/software-2-0-a64152b37c35',
  'substack-post': 'https://www.astralcodexten.com/p/heuristics-that-almost-always-work',
  'youtube-video': 'https://www.youtube.com/watch?v=aircAruvnKk',
  'vimeo-video': 'https://vimeo.com/76979871',
  'ted-talk': 'https://www.ted.com/talks/brene_brown_the_power_of_vulnerability',
  'who-report': 'https://www.who.int/publications/i/item/9789240037069',
  'gov-uk-publication': 'https://www.gov.uk/government/publications/the-green-book-appraisal-and-evaluation-in-central-governent',
  'google-books': 'https://books.google.com/books?id=ZFnrEAAAQBAJ',
  'stanford-encyclopedia': 'https://plato.stanford.edu/entries/causation-counterfactual/',
};
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.KEY_EXTENSION_CHROMIUM_EXECUTABLE, args: ['--disable-blink-features=AutomationControlled'] });
  const ctx = await browser.newContext({ locale: 'en-GB', viewport: { width: 1280, height: 900 }, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' });
  const index = [];
  const queue = Object.entries(pages);
  async function worker() {
    for (let e; (e = queue.shift());) {
      const [name, url] = e; const page = await ctx.newPage(); let status = 0, error = '';
      try {
        const r = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
        status = r ? r.status() : 0;
        await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
        await page.waitForTimeout(1500);
        fs.writeFileSync(path.join(out, name + '.html'), await page.content());
        await page.screenshot({ path: path.join(out, name + '.png') });
      } catch (err) { error = String(err.message || err).split('\n')[0]; }
      const entry = { name, url, finalUrl: page.url(), status, title: await page.title().catch(() => ''), error };
      index.push(entry); console.log(JSON.stringify(entry)); await page.close();
    }
  }
  await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(index.sort((a, b) => a.name.localeCompare(b.name)), null, 1));
  await browser.close();
})();
