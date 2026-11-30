// Static panel shell. Runtime end-to-end checks load the actual extension separately.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import harness from '../../../scripts/specimen-harness.cjs';
const out = '/tmp/key-a10-panel';
const states = ['loading','unpaired','offline','error','check','restricted','save-empty','cite-empty','document-empty','save-ready','save-duplicate','save-saved','save-pdf-error','cite-ready','cite-selected','cite-insert-error'];
const records = [];
await mkdir(out, { recursive: true });
for (const width of [360,480]) for (const theme of ['light','dark']) for (const state of states) records.push({ width, theme, state, path: `${out}/${state}-${width}-${theme}.png` });
await writeFile(`${out}/manifest.json`, JSON.stringify({ status: 'planned', records }, null, 2));
if (!process.argv.includes('--build-only')) {
  const browser = await harness.launchBrowser();
  try {
    for (const record of records) {
      const context = await browser.newContext({ colorScheme: record.theme, viewport: { width: record.width, height: 720 } });
      const page = await context.newPage(); await harness.serveStatic(page, fileURLToPath(new URL('../dist/chrome', import.meta.url)));
      await page.goto('https://specimen.test/panel.html');
      await page.evaluate(({ state, theme }) => {
        const event = { addListener() {}, removeListener() {} };
        const sources = [{ id: 's', title: 'Highly accurate protein structure prediction with AlphaFold', creators: [{ family: 'Jumper' }, { family: 'Evans' }], year: 2021, collections: ['c'] }, { id: 't', title: 'Attention Is All You Need', creators: [{ family: 'Vaswani' }], year: 2017 }];
        const sendMessage = async message => {
          if (message.keyUi === 'styles') return { styles: [{id:'apa',title:'American Psychological Association 7th edition'},{id:'chicago-author-date',title:'Chicago (author-date)'},{id:'ieee',title:'IEEE'}], locales: [{code:'en-GB',name:'English (UK)'}] };
          if (message.keyUi === 'targets') return { workspaces: [{id:'w',name:'Research'}], collections: [{id:'c',name:'Protein research'}] };
          if (message.keyUi === 'search') return { workspace: {id:'w',name:'Research'}, items: state === 'cite-empty' ? [] : sources };
          if (message.keyUi === 'cite') { const ids=message.items.map(i=>i.id); return { ids, workspace:{id:'w'}, text:'(Jumper et al., 2021, p. 583)', href:`https://cite.test/r/-?k=${ids[0]}&w=w&m=e30&cite=${encodeURIComponent(JSON.stringify(message.items))}` }; }
          if (message.keyUi === 'panelInsert') return { ok:false,error:'The editor changed while choosing the citation. Place the cursor again.' };
          return new Promise(() => {});
        };
        const panel = KeyBrowser.mountPanel(document, { runtime: { onMessage: event, sendMessage, openOptionsPage() {} }, tabs: { onActivated: event } });
        const value = { view: state.startsWith('document') ? 'document' : state.startsWith('cite') ? 'cite' : 'save', phase: 'ready', paired: true, connected: true, workspace: { id: 'w', name: 'Research' }, tab: { id: 1, title: 'Highly accurate protein structure prediction with AlphaFold', url: 'https://www.nature.com/articles/s41586-021-03819-2' }, settings: { theme } };
        if (state === 'loading' || state === 'error' || state === 'check') value.phase = state;
        if (state === 'error') value.error = 'Key didn’t answer. Check that it is running, then retry.';
        if (state === 'unpaired') value.paired = false;
        if (state === 'offline') value.connected = false;
        if (state === 'restricted') value.tab.url = 'chrome://settings';
        if (state.startsWith('save-') && state !== 'save-empty') {
          value.workspace = { id: 'w', name: 'Research' };
          value.preview = { candidate: { itemType: 'journalArticle', title: 'Highly accurate protein structure prediction with AlphaFold', authors: ['John Jumper', 'Richard Evans'], containerTitle: 'Nature', date: '2021/08', volume: '596', issue: '7873', pages: '583–589', doi: '10.1038/s41586-021-03819-2', abstract: 'Proteins are essential to life, and understanding their structure can facilitate a mechanistic understanding of their function.' }, pageState: 'page', matches: state === 'save-duplicate' ? [{ sourceId: 's', certain: true }] : [], hints: [{ mediaType: 'application/pdf', url: 'https://www.nature.com/article.pdf' }] };
          value.targets = { workspace: value.workspace, workspaces: [value.workspace], collections: [{ id: 'c', name: 'Protein research', parentId: null }], preferences: { sites: {}, recent: [] } };
          value.draft = { collectionId: 'c' };
          if (state === 'save-saved' || state === 'save-pdf-error') value.saved = { id: 's', title: value.preview.candidate.title, ...(state === 'save-pdf-error' ? { pdfError: 'The publisher needs you to sign in.' } : {}) };
        }
        if (state === 'cite-selected' || state === 'cite-insert-error') value.citeDraft = { workspaceId:'w',style:'apa',locale:'en-GB',query:'',chosen:[{source:sources[0],options:{locator:'583',label:'page',prefix:'see'}}] };
        panel.render(value);
      }, record);
      if (record.state.startsWith('cite-')) { await page.waitForTimeout(180); if (record.state === 'cite-insert-error') { await page.getByRole('button',{name:'Insert citation',exact:true}).click(); await page.waitForTimeout(30); } }
      await page.addStyleTag({ content: '* { caret-color: transparent !important; }' });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), JSON.stringify(record));
      await page.screenshot({ path: record.path, fullPage: true, animations: 'disabled' }); await context.close();
    }
    await writeFile(`${out}/manifest.json`, JSON.stringify({ status: 'captured', records }, null, 2));
  } finally { await browser.close(); }
}
console.log(`${out}/manifest.json`);
