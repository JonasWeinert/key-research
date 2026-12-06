// Panel specimens: every panel state, light and dark, at 360 and 480px. The real panel code
// runs against a mocked worker; nothing talks to Key or a page. `--build-only` writes the
// manifest without starting Chromium. `--only=<state>` captures a subset while iterating.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import harness from '../../../scripts/specimen-harness.cjs';
const out = process.env.KEY_PANEL_SPECIMENS || '/tmp/key-a10-panel';
const favicon = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#e2001a"/><text x="16" y="23" font-family="Georgia" font-size="21" font-weight="700" fill="#fff" text-anchor="middle">n</text></svg>').toString('base64')}`;
const youtubeIcon = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="2" y="7" width="28" height="18" rx="5" fill="#ff0033"/><path d="M13 11.5v9l8-4.5z" fill="#fff"/></svg>').toString('base64')}`;
const nature = { id: 1, title: 'Highly accurate protein structure prediction with AlphaFold | Nature', url: 'https://www.nature.com/articles/s41586-021-03819-2', favIconUrl: favicon };
const docs = { id: 2, title: 'Thesis chapter 2 - Google Docs', url: 'https://docs.google.com/document/d/1x2y3z/edit', favIconUrl: `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M7 2h13l7 7v21H7z" fill="#4285f4"/><path d="M11 15h12M11 19h12M11 23h8" stroke="#fff" stroke-width="2"/></svg>').toString('base64')}` };
const overleaf = { id: 3, title: 'Protein folding review - Overleaf', url: 'https://www.overleaf.com/project/64f0c2', favIconUrl: `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="#138a07"/><path d="M10 22c2-7 6-10 12-12-1 7-5 11-12 12z" fill="#fff"/></svg>').toString('base64')}` };
const guardian = { id: 4, title: 'Scientists hail AI breakthrough in predicting protein shapes | The Guardian', url: 'https://www.theguardian.com/science/2020/nov/30/deepmind-ai-cracks-50-year-old-problem-of-biology-research', favIconUrl: undefined };
const workspaces = [{ id: 'w', name: 'Research' }, { id: 't', name: 'Teaching' }];
const collections = [{ id: 'c1', name: 'Protein structure', parentId: null }, { id: 'c2', name: 'Deep learning', parentId: 'c1' }, { id: 'c3', name: 'Reviews', parentId: null }, { id: 'c4', name: 'Thesis chapter 2', parentId: null }, { id: 'c5', name: 'Reading group', parentId: null }];
const targets = { workspace: workspaces[0], workspaces, collections, preferences: { sites: {}, recent: [{ workspaceId: 'w', collectionId: 'c4' }, { workspaceId: 'w', collectionId: 'c3' }] } };
const article = { itemType: 'journalArticle', title: 'Highly accurate protein structure prediction with AlphaFold', authors: ['John Jumper', 'Richard Evans', 'Alexander Pritzel', 'Tim Green', 'Michael Figurnov', 'Olaf Ronneberger', 'Kathryn Tunyasuvunakool', 'Russ Bates', 'Augustin Žídek', 'Anna Potapenko', 'Alex Bridgland', 'Clemens Meyer', 'Simon A. A. Kohl', 'Andrew J. Ballard', 'Andrew Cowie', 'Bernardino Romera-Paredes', 'Stanislav Nikolov', 'Rishub Jain', 'Jonas Adler', 'Trevor Back', 'Stig Petersen', 'David Reiman', 'Ellen Clancy', 'Michal Zielinski', 'Martin Steinegger', 'Michalina Pacholska', 'Tamas Berghammer', 'Sebastian Bodenstein', 'David Silver', 'Oriol Vinyals', 'Andrew W. Senior', 'Koray Kavukcuoglu', 'Pushmeet Kohli', 'Demis Hassabis'], containerTitle: 'Nature', date: '2021-07-15', volume: '596', issue: '7873', pages: '583–589', doi: '10.1038/s41586-021-03819-2', issn: '1476-4687', publisher: 'Springer Nature', language: 'en', abstract: 'Proteins are essential to life, and understanding their structure can facilitate a mechanistic understanding of their function. Through an enormous experimental effort, the structures of around 100,000 unique proteins have been determined, but this represents a small fraction of the billions of known protein sequences.' };
const news = { itemType: 'newspaperArticle', title: 'DeepMind AI cracks 50-year-old problem of protein folding', authors: ['Ian Sample'], containerTitle: 'The Guardian', date: '2020-11-30', publisher: 'Guardian News & Media', language: 'en', url: 'https://www.theguardian.com/technology/2020/nov/30/deepmind-ai-cracks-50-year-old-problem-of-biology-research', properties: { publishedAt: '2020-11-30T16:46:00Z' }, abstract: 'Program solves scientific problem in ‘stunning advance’ for understanding machinery of life.' };
const pdf = [{ mediaType: 'application/pdf', url: 'https://www.nature.com/articles/s41586-021-03819-2.pdf' }];
const preview = (candidate = article, extra = {}) => ({ candidate, pageState: 'page', matches: [], hints: pdf, ...extra });
const library = [
  { id: 's1', title: 'Highly accurate protein structure prediction with AlphaFold', creators: [{ family: 'Jumper' }, { family: 'Evans' }, { family: 'Pritzel' }], year: 2021, collections: ['c1'] },
  { id: 's2', title: 'Accurate prediction of protein structures and interactions using a three-track neural network', creators: [{ family: 'Baek' }, { family: 'DiMaio' }], year: 2021, collections: ['c1'] },
  { id: 's3', title: 'Attention is all you need', creators: [{ family: 'Vaswani' }, { family: 'Shazeer' }, { family: 'Parmar' }], year: 2017, collections: ['c2'] },
  { id: 's4', title: 'Protein structure prediction: the next generation', creators: [{ family: 'Kryshtafovych' }], year: 2019, collections: ['c3'] },
  { id: 's5', title: 'Critical assessment of methods of protein structure prediction (CASP)—Round XIV', creators: [{ family: 'Kryshtafovych' }, { family: 'Schwede' }], year: 2021 },
];
const styles = { styles: [['apa', 'American Psychological Association 7th edition'], ['chicago-author-date', 'Chicago Manual of Style 17th edition (author-date)'], ['harvard-cite-them-right', 'Cite Them Right 12th edition - Harvard'], ['modern-language-association', 'Modern Language Association 9th edition'], ['ieee', 'IEEE'], ['vancouver', 'Vancouver'], ['nature', 'Nature'], ['acs', 'American Chemical Society'], ['ama', 'American Medical Association 11th edition'], ['cell', 'Cell'], ['elife', 'eLife'], ['pnas', 'Proceedings of the National Academy of Sciences']].map(([id, title]) => ({ id, title })), locales: [{ code: 'en-US', name: 'English (US)' }, { code: 'en-GB', name: 'English (UK)' }, { code: 'de-DE', name: 'Deutsch' }, { code: 'fr-FR', name: 'Français' }], style: 'apa', locale: 'en-US' };
const scannedDocs = { service: 'google-docs', title: 'Thesis chapter 2', citations: [
  { id: 'c1', text: '(Jumper et al., 2021)', items: [{ id: 's1' }] },
  { id: 'c2', text: '(Baek et al., 2021; Jumper et al., 2021, p. 585)', items: [{ id: 's2' }, { id: 's1', locator: '585' }] },
  { id: 'c3', text: '(Vaswani et al., 2017)', items: [{ id: 's3' }] },
  { id: 'c4', text: '(Senior et al., 2020)', items: [{ id: 'gone' }] },
], bibliography: { present: true, entries: ['Jumper, J., et al. (2021). Highly accurate protein structure prediction with AlphaFold. Nature, 596, 583–589.'] } };
const resolvedDocs = { citations: [
  { id: 'c1', text: '(Jumper et al., 2021)', changed: false, items: [{ id: 's1', title: library[0].title, authors: ['Jumper', 'Evans', 'Pritzel'], year: 2021 }] },
  { id: 'c2', text: '(Baek et al., 2021; Jumper et al., 2021, p. 585)', changed: false, items: [{ id: 's2', title: library[1].title, authors: ['Baek', 'DiMaio'], year: 2021 }, { id: 's1', title: library[0].title, authors: ['Jumper', 'Evans', 'Pritzel'], year: 2021 }] },
  { id: 'c3', text: '(Vaswani et al., 2017)', changed: true, items: [{ id: 's3', title: library[2].title, authors: ['Vaswani', 'Shazeer', 'Parmar'], year: 2017 }] },
  { id: 'c4', text: '(Senior et al., 2020)', changed: false, items: [{ id: 'gone', missing: true }] },
], missing: ['gone'], bibliography: { text: '', html: '', entries: ['a', 'b', 'c'] }, changes: { citations: 1, bibliography: 2 }, style: { id: 'apa', title: 'American Psychological Association 7th edition' } };
const scannedOverleaf = { service: 'overleaf', title: 'Protein folding review', citations: [
  { id: 'o1', text: '\\citep{jumper2021}', items: [{ key: 'jumper2021' }] },
  { id: 'o2', text: '\\citep[see][ch.~3]{baek2021,senior2020}', items: [{ key: 'baek2021', prefix: 'see', locator: 'ch. 3' }, { key: 'senior2020' }] },
  { id: 'o3', text: '\\citet{vaswani2017}', items: [{ key: 'vaswani2017' }] },
], bibliography: { present: true, entries: ['jumper2021'] }, bibFiles: ['references.bib', 'extra.bib'] };
const resolvedOverleaf = { citations: [
  { id: 'o1', text: '\\citep{jumper2021}', changed: false, items: [{ id: 's1', key: 'jumper2021', title: library[0].title, authors: ['Jumper', 'Evans', 'Pritzel'], year: 2021 }] },
  { id: 'o2', text: '\\citep[see][ch.~3]{baek2021,senior2020}', changed: false, items: [{ id: 's2', key: 'baek2021', title: library[1].title, authors: ['Baek', 'DiMaio'], year: 2021 }, { key: 'senior2020', missing: true }] },
  { id: 'o3', text: '\\citet{vaswani2017}', changed: false, items: [{ id: 's3', key: 'vaswani2017', title: library[2].title, authors: ['Vaswani', 'Shazeer', 'Parmar'], year: 2017 }] },
], missing: ['senior2020'], bibliography: { text: '@article{…}', entries: ['jumper2021', 'baek2021', 'vaswani2017'] }, changes: { citations: 0, bibliography: 2 } };
const connected = { paired: true, connected: true, workspace: workspaces[0], settings: { theme: 'light' } };
const docsEditor = { kind: 'google-docs', frameId: 0 }, overleafEditor = { kind: 'cm6', frameId: 0, overleaf: { files: ['references.bib', 'extra.bib'] }, command: 'citep' };
const youtubeTab = { id: 5, title: 'AlphaFold: The making of a scientific breakthrough - YouTube', url: 'https://www.youtube.com/watch?v=gg7WjuFs8F4', favIconUrl: youtubeIcon };
const video = { itemType: 'videoRecording', title: 'AlphaFold: The making of a scientific breakthrough', authors: ['Google DeepMind'], containerTitle: 'YouTube', date: '2020-11-30', url: 'https://www.youtube.com/watch?v=gg7WjuFs8F4', abstract: 'The inside story of the AlphaFold team’s work on the protein folding problem.', properties: { publishedAt: '2020-11-30T16:00:12-08:00', mediaMetadata: { duration: 'PT7M54S', thumbnailUrl: 'https://i.ytimg.com/vi/gg7WjuFs8F4/maxresdefault.jpg', platform: 'YouTube' } } };
/** What Save answers when a full text or transcript follows: the capture as the worker has it. */
const captured = (part, extra = {}) => ({ id: 's1', title: article.title, capture: { id: 'c1', tabId: 1, url: 'https://www.nature.com/articles/s41586-021-03819-2', sourceId: 's1', title: article.title, source: 'saved', startedAt: 1, ...part }, ...extra });
const videoSaved = part => ({ id: 's9', title: video.title, capture: { id: 'c2', tabId: 5, url: youtubeTab.url, sourceId: 's9', title: video.title, source: 'saved', startedAt: 1, transcript: part } });
const chosen = [{ source: library[0], options: { locator: '585', label: 'page' } }, { source: library[1], options: { prefix: 'see' } }];

/** Each scenario: worker answers, then the steps a person would take. */
const scenarios = {
  'shell-connecting': { connection: 'hang' },
  'shell-unpaired': { connection: { paired: false, connected: false, settings: {} } },
  'shell-offline': { connection: { paired: true, connected: false, settings: {} } },
  'shell-error': { connection: { paired: true, connected: true, workspace: workspaces[0], settings: {} }, previewError: 'Key could not read this page. Retry after it finishes loading.' },
  'shell-restricted': { tab: { id: 9, title: 'Settings', url: 'chrome://settings/' } },
  'save-loading': { preview: 'hang' },
  'save-ready': { preview: preview() },
  'save-plugins': { preview: preview(), contributions: { plugins: [{ id: 'org.example.wordcount', name: 'Word Count', pageActions: [{ id: 'count', title: 'Count words', placement: 'panel', icon: 'list', capabilities: ['readSelection'] }, { id: 'outline', title: 'Outline sections', placement: 'panel', icon: 'article', capabilities: ['readMetadata'] }], panelSections: [{ id: 'count', title: 'Word count' }], saveFields: [{ id: 'length', label: 'Length', input: 'choice', options: [{ value: 'short', label: 'Short read' }, { value: 'long', label: 'Long read' }] }] }] },
    pluginTree: { component: 'Section', props: { title: 'Word count' }, children: [{ component: 'Stack', props: { direction: 'horizontal', gap: 'small' }, children: [{ component: 'Badge', props: { text: '4,812 words', tone: 'info' } }, { component: 'Badge', props: { text: '21 min read', tone: 'neutral' } }] }, { component: 'Text', props: { text: '27,402 characters without spaces', style: 'caption', tone: 'secondary' } }] } },
  'save-collections': { preview: preview(), steps: [['click', '.collection-current']] },
  'save-details-open': { preview: preview(), steps: [['click', '.abstract summary'], ['click', '.item-card .disclosure summary']] },
  'save-duplicate': { preview: preview(article, { matches: [{ sourceId: 's1', certain: true, title: 'Jumper et al. (2021) · Protein structure' }] }) },
  'save-possible': { preview: preview(article, { matches: [{ sourceId: 's1', certain: false, title: 'Jumper et al. (2021)' }] }) },
  'save-news': { tab: guardian, preview: preview(news, { hints: [] }) },
  'save-video': { tab: youtubeTab, preview: preview(video, { hints: [] }) },
  'save-book': { tab: { id: 8, title: 'The Elements of Statistical Learning | SpringerLink', url: 'https://link.springer.com/book/10.1007/978-0-387-84858-7' }, preview: preview({ itemType: 'book', title: 'The Elements of Statistical Learning: Data Mining, Inference, and Prediction', authors: ['Trevor Hastie', 'Robert Tibshirani', 'Jerome Friedman'], publisher: 'Springer', place: 'New York, NY', date: '2009', edition: '2nd', isbn: '978-0-387-84857-0', series: 'Springer Series in Statistics', doi: '10.1007/978-0-387-84858-7' }, { hints: [] }) },
  'save-thesis': { tab: { id: 9, title: 'Deep learning for protein structure | ETH Research Collection', url: 'https://www.research-collection.ethz.ch/handle/20.500.11850/123456' }, preview: preview({ itemType: 'thesis', title: 'Deep learning for protein structure determination', authors: ['Maria Keller'], institution: 'ETH Zürich', genre: 'Doctoral thesis', date: '2023-05-12', place: 'Zürich', doi: '10.3929/ethz-b-000612345' }, { hints: [] }) },
  'save-error': { preview: preview(), save: { error: 'Key couldn’t write to the library. Check that Key is open.' }, steps: [['press', 'Meta+Enter']] },
  'save-check': { preview: preview({ title: 'Just a moment…', doi: '10.1016/S0140-6736(20)30183-5' }, { pageState: 'bot-check', hints: [] }) },
  'save-paywall': { tab: { id: 6, title: 'Financial Times', url: 'https://www.ft.com/content/protein' }, preview: preview({ title: 'Subscribe to read' }, { pageState: 'paywall', hints: [] }) },
  'save-saved': { preview: preview(), draft: { collectionId: 'c1' }, save: { id: 's1', title: article.title, pdfSaved: true }, steps: [['press', 'Meta+Enter']] },
  'save-updated': { preview: preview(article, { matches: [{ sourceId: 's1', certain: true }] }), save: { id: 's1', title: article.title }, steps: [['press', 'Meta+Enter']] },
  'save-reading-list': { preview: preview(), steps: [['click', '.save-mode .segment:nth-child(2)']] },
  'save-fulltext-off': { preview: preview(), captureChoice: { fullText: false, transcript: true } },
  'save-video-transcript': { tab: youtubeTab, preview: preview(video, { hints: [] }) },
  'save-progress-saving': { preview: preview(), draft: { collectionId: 'c1' }, save: 'hang', steps: [['press', 'Meta+Enter']] },
  'save-progress-looking': { preview: preview(), draft: { collectionId: 'c1' }, save: captured({ fullText: { state: 'looking', host: 'nature.com' } }), steps: [['press', 'Meta+Enter']] },
  'save-progress-downloading': { preview: preview(), draft: { collectionId: 'c1' }, save: captured({ fullText: { state: 'downloading', host: 'nature.com', bytes: 1468006, total: 3355443 } }), steps: [['press', 'Meta+Enter']] },
  'save-progress-pdf': { preview: preview(), draft: { collectionId: 'c1' }, save: captured({ fullText: { state: 'pdf', host: 'nature.com', bytes: 3355443 } }), steps: [['press', 'Meta+Enter']] },
  'save-progress-fallback': { preview: preview(), draft: { collectionId: 'c1' }, save: captured({ fullText: { state: 'page', reason: 'sign-in', mode: 'page' } }), steps: [['press', 'Meta+Enter']] },
  'save-progress-failed': { preview: preview(), draft: { collectionId: 'c1' }, save: captured({ fullText: { state: 'failed', reason: 'timeout', detail: 'Key no longer has this page. Open it in the browser, then retry.' } }), steps: [['press', 'Meta+Enter']] },
  // Key's reading list turned off (org.key.reading): saved to the library, no Library | Reading list choice.
  'save-reading-list-off': { preview: preview(), captureChoice: { fullText: true, readingList: true }, panelState: { readingListOff: true } },
  'save-progress-reading-list': { preview: preview(), captureChoice: { fullText: true, readingList: true }, save: captured({ fullText: { state: 'pdf', host: 'nature.com' } }, { readingList: true }), steps: [['press', 'Meta+Enter']] },
  'save-transcript-reading': { tab: youtubeTab, preview: preview(video, { hints: [] }), save: videoSaved({ state: 'looking' }), steps: [['press', 'Meta+Enter']] },
  'save-transcript-saved': { tab: youtubeTab, preview: preview(video, { hints: [] }), save: videoSaved({ state: 'saved', cues: 129, language: 'en', label: 'English', provider: 'youtube' }), steps: [['press', 'Meta+Enter']] },
  'save-transcript-auto': { tab: youtubeTab, preview: preview(video, { hints: [] }), save: videoSaved({ state: 'saved', cues: 412, language: 'en', label: 'English (auto-generated)', autoGenerated: true, provider: 'youtube' }), steps: [['press', 'Meta+Enter']] },
  'save-transcript-none': { tab: youtubeTab, preview: preview(video, { hints: [] }), save: videoSaved({ state: 'none', provider: 'youtube' }), steps: [['press', 'Meta+Enter']] },
  'save-transcript-failed': { tab: youtubeTab, preview: preview(video, { hints: [] }), save: videoSaved({ state: 'failed', detail: 'YouTube did not hand over this video’s captions. Turn on captions (CC) in the player, or open the transcript, then retry.' }), steps: [['press', 'Meta+Enter']] },
  'save-transcript-media-off': { tab: youtubeTab, preview: preview(video, { hints: [] }), save: videoSaved({ state: 'off' }), steps: [['press', 'Meta+Enter']] },
  'save-attach-existing': { preview: preview(article, { matches: [{ sourceId: 's1', certain: true, title: 'Jumper et al. (2021) · Protein structure' }] }), attach: { capture: { id: 'c3', tabId: 1, url: 'https://www.nature.com/articles/s41586-021-03819-2', sourceId: 's1', title: 'Jumper et al. (2021) · Protein structure', source: 'existing', startedAt: 1, fullText: { state: 'looking', host: 'nature.com' } } }, steps: [['click', '.match-actions .btn:last-child']] },
  'save-pdf-error': { preview: preview(), draft: { collectionId: 'c1' }, save: { id: 's1', title: article.title, pdfError: 'The publisher asked you to sign in.' }, steps: [['press', 'Meta+Enter']] },
  'cite-chips': { view: 'cite', tab: docs, editor: docsEditor, citeDraft: { query: 'protein', chosen: [chosen[0], chosen[1], { source: library[3], options: {} }] } },
  'cite-scrolled': { view: 'cite', tab: docs, editor: docsEditor, citeDraft: { query: 'protein', chosen: [chosen[0], chosen[1], { source: library[3], options: {} }] }, library: [...library, ...library.map(s => ({ ...s, id: `${s.id}b` }))], scroll: 360 },
  'save-scrolled': { preview: preview(), scroll: 520 },
  'document-scrolled': { view: 'document', tab: docs, editor: docsEditor, scroll: 300 },
  'cite-loading': { view: 'cite', editor: docsEditor, search: 'hang' },
  'cite-results': { view: 'cite', tab: docs, editor: docsEditor },
  'cite-selected': { view: 'cite', tab: docs, editor: docsEditor, citeDraft: { query: 'protein', chosen } },
  'cite-style': { view: 'cite', tab: docs, editor: docsEditor, citeDraft: { query: 'protein', chosen: chosen.slice(0, 1) }, steps: [['click', '.preview-chips .btn.chip']] },
  'cite-inserted': { view: 'cite', tab: docs, editor: docsEditor, citeDraft: { query: 'protein', chosen: chosen.slice(0, 1) }, insert: { ok: true, notice: 'Paste sent to Google Docs. Check that the citation appears in the document.' }, steps: [['press', 'Meta+Enter']] },
  'cite-copied': { view: 'cite', tab: { id: 7, title: 'Notion', url: 'https://www.notion.so/Reading-notes-12ab' }, editor: { kind: 'richtext' }, citeDraft: { query: 'attention', chosen: [{ source: library[2], options: {} }] }, insert: { ok: true, fallback: true, notice: 'Notion did not accept the edit. The citation is on the clipboard: paste it with ⌘V.' }, steps: [['press', 'Meta+Enter']] },
  'cite-error': { view: 'cite', tab: docs, editor: docsEditor, citeDraft: { query: 'protein', chosen: chosen.slice(0, 1) }, insert: { error: 'The document changed. Click in it again, then retry.' }, steps: [['press', 'Meta+Enter']] },
  'cite-no-editor': { view: 'cite', editor: undefined },
  'cite-overleaf': { view: 'cite', tab: overleaf, editor: overleafEditor, citeDraft: { query: 'jumper', chosen: chosen.slice(0, 1) } },
  'cite-at-cursor': { view: 'cite', tab: overleaf, editor: { ...overleafEditor, at: { format: 'latex', text: '\\citep[p.~585]{jumper2021,baek2021,smith1999}', command: 'citep', keys: ['jumper2021', 'baek2021', 'smith1999'] } }, cited: true },
  'cite-empty': { view: 'cite', tab: docs, editor: docsEditor, citeDraft: { query: 'quantum gravity' }, library: [] },
  'document-loading': { view: 'document', tab: docs, editor: docsEditor, scan: 'hang' },
  'document-docs': { view: 'document', tab: docs, editor: docsEditor },
  'document-overleaf': { view: 'document', tab: overleaf, editor: overleafEditor, scanned: scannedOverleaf, resolved: resolvedOverleaf },
  'document-settings': { view: 'document', tab: docs, editor: docsEditor, steps: [['click', '.doc-settings summary']] },
  'document-insert-bib': { view: 'document', tab: docs, editor: docsEditor, scanned: { ...scannedDocs, bibliography: { present: false, entries: [] } }, resolved: { ...resolvedDocs, changes: { citations: 0, bibliography: 3 } } },
  'document-partial': { view: 'document', tab: docs, editor: docsEditor, refresh: { ok: true, updated: 0, notice: 'Google Docs refused the edit.' }, steps: [['click', '.bib-card .btn:not(.primary)']] },
  'document-guided': { view: 'document', tab: docs, editor: docsEditor, bibliography: { ok: true, needsSelection: true, notice: 'Without the Google Docs API, Key replaces the list by pasting over your selection.' }, steps: [['click', '.bib-card .btn.primary']] },
  'cite-confirming': { view: 'cite', tab: docs, editor: docsEditor, citeDraft: { query: 'protein', chosen: chosen.slice(0, 1) }, insert: { ok: true, confirming: true, notice: 'Sent to Google Docs. Key is checking that the citation appears.' }, steps: [['press', 'Meta+Enter']] },
  'document-empty': { view: 'document', tab: docs, editor: docsEditor, scanned: { service: 'google-docs', title: 'Untitled document', citations: [], bibliography: { present: false, entries: [] } } },
  'document-no-editor': { view: 'document', editor: undefined, scanError: 'Click in your document where the citation goes, then try again.' },
};
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7).split(',');
const records = [], failures = [];
await mkdir(out, { recursive: true });
for (const state of Object.keys(scenarios)) for (const width of [360, 480]) for (const theme of ['light', 'dark']) records.push({ state, width, theme, path: `${out}/${state}-${width}-${theme}.png` });
await writeFile(`${out}/manifest.json`, JSON.stringify({ status: 'planned', records }, null, 2));

function mock({ scenario, theme, data }) {
  const { connected, nature, targets, library, styles, scannedDocs, resolvedDocs } = data;
  const s = scenario, hang = () => new Promise(() => {}), event = { addListener() {}, removeListener() {} };
  const tab = s.tab ?? (s.view && s.view !== 'save' ? data.docs : nature);
  const answers = {
    state: () => s.connection === 'hang' ? hang() : { ...(s.connection ?? connected), settings: { theme } },
    panelState: () => s.connection === 'hang' ? hang() : { view: s.view ?? 'save', tab, editor: s.editor, documentSettings: {}, draft: s.draft, captureChoice: { fullText: true, transcript: true, readingList: false, ...(s.captureChoice ?? {}) }, captures: [], ...(s.panelState ?? {}) },
    rememberCapture: () => ({ ok: true }), attachFullText: () => s.attach ?? hang(),
    targets: () => targets,
    preview: () => s.previewError ? { ok: false, error: s.previewError } : s.preview === 'hang' ? hang() : s.preview,
    save: () => s.save === 'hang' ? hang() : s.save?.error ? { ok: false, error: s.save.error } : s.save,
    rememberTarget: () => ({ ok: true }), panelDraft: () => ({ ok: true }), panelView: () => ({ ok: true }), documentSettings: m => ({ ok: true, settings: m.settings }),
    styles: () => styles,
    search: m => s.search === 'hang' ? hang() : { workspace: targets.workspace, items: (s.library ?? library).filter(i => !m.query || i.title.toLowerCase().includes(m.query.toLowerCase().split(' ')[0]) || i.creators.some(c => c.family.toLowerCase().startsWith(m.query.toLowerCase()))) },
    cite: m => ({ ids: m.items.map(i => i.id), workspace: { id: 'w' }, text: m.items.length > 1 ? '(Jumper et al., 2021, p. 585; see Baek et al., 2021)' : m.style === 'ieee' ? '[1, p. 585]' : ({ s1: '(Jumper et al., 2021, p. 585)', s2: '(Baek et al., 2021)', s3: '(Vaswani et al., 2017)' })[m.items[0].id] ?? '(Kryshtafovych, 2019)', href: `https://cite.test/r/-?k=${m.items[0].id}&w=w&m=e30` }),
    page: m => {
      if (m.op === 'scan') return s.scan === 'hang' ? hang() : s.scanError ? { ok: false, error: s.scanError } : { ok: true, document: s.scanned ?? scannedDocs };
      if (m.op === 'insert') return s.insert?.error ? { ok: false, error: s.insert.error } : s.insert ?? { ok: true };
      if (m.op === 'refresh') return s.refresh ?? { ok: true, updated: 1 };
      if (m.op === 'bibliography') return s.bibliography ?? { ok: true };
      return { ok: true };
    },
    document: () => s.resolved ?? resolvedDocs,
    cited: () => s.cited ? { works: [{ source: { ...library[0], containerTitle: 'Nature' }, key: 'jumper2021', options: {} }, { source: { ...library[1], containerTitle: 'Science' }, key: 'baek2021', options: {} }, { source: null, key: 'smith1999', options: {} }] } : hang(),
    contributions: () => s.contributions ?? { plugins: [] },
    contribute: m => m.kind === 'panelSection' ? { tree: s.pluginTree } : { result: {} },
  };
  const sendMessage = async m => { const answer = await (answers[m.keyUi]?.(m) ?? hang()); return answer; };
  globalThis.KeyBrowser.citationHref = c => c.href;
  const panel = KeyBrowser.mountPanel(document, { runtime: { onMessage: event, sendMessage, openOptionsPage() {} }, tabs: { onActivated: event } });
  if (s.citeDraft) setTimeout(() => panel.render({ ...panel.state, citeDraft: s.citeDraft }), 150);
}
if (!process.argv.includes('--build-only')) {
  const browser = await harness.launchBrowser();
  const data = { connected, nature, docs, targets, library, styles, scannedDocs, resolvedDocs };
  try {
    for (const record of records) {
      if (only && !only.includes(record.state)) continue;
      const scenario = scenarios[record.state];
      const context = await browser.newContext({ colorScheme: record.theme, viewport: { width: record.width, height: 760 }, deviceScaleFactor: 2 });
      const page = await context.newPage(); await harness.serveStatic(page, fileURLToPath(new URL('../dist/chrome', import.meta.url)));
      await page.addInitScript(() => { Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' }); });
      // A stand-in video thumbnail; nothing leaves the machine.
      await page.route('https://i.ytimg.com/**', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b1f3a"/><stop offset="1" stop-color="#2a6fdb"/></linearGradient></defs><rect width="160" height="90" fill="url(#g)"/><g fill="none" stroke="#9fd3ff" stroke-width="1.4" opacity=".85"><path d="M30 60c12-30 28-30 40-10s28 20 40-10 20-18 22-8"/><path d="M28 40c14 18 30 18 42 0s26-18 40 0 22 16 24 6"/></g><text x="12" y="80" font-family="Helvetica" font-size="9" fill="#fff" opacity=".9">AlphaFold</text></svg>' }));
      await page.goto('https://specimen.test/panel.html');
      await page.evaluate(mock, { scenario, theme: record.theme, data });
      await page.waitForTimeout(400);
      for (const [kind, arg] of scenario.steps ?? []) {
        if (kind === 'click') await page.locator(arg).first().click({ timeout: 5000 }).catch(error => failures.push(`${record.state}: ${error.message.split('\n')[0]}`));
        if (kind === 'press') await page.keyboard.press(arg);
        await page.waitForTimeout(350);
      }
      await page.addStyleTag({ content: '*, *::before, *::after { caret-color: transparent !important; animation: none !important; transition: none !important; }' });
      await page.evaluate(() => document.activeElement?.blur?.());
      const overflow = await page.evaluate(() => { const wide = [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 0.5 && getComputedStyle(e).position !== 'fixed').map(e => e.className || e.tagName); return document.documentElement.scrollWidth > innerWidth ? wide.slice(0, 5) : null; });
      if (overflow) failures.push(`horizontal overflow in ${record.state} ${record.width} ${record.theme}: ${overflow.join(', ')}`);
      // The panel scrolls inside the browser's side panel; a tall viewport shows all of it with
      // the sticky action bar where it rests at the end.
      // A scrolled scenario shows the panel as it stands mid-scroll: sticky heads and bars in place.
      if (scenario.scroll) { await page.evaluate(y => window.scrollTo(0, y), scenario.scroll); await page.waitForTimeout(150); await page.screenshot({ path: record.path }); await context.close(); continue; }
      const height = await page.evaluate(() => Math.ceil(document.documentElement.scrollHeight));
      if (height > 760) { await page.setViewportSize({ width: record.width, height }); await page.waitForTimeout(100); }
      await page.screenshot({ path: record.path, fullPage: true });
      await context.close();
    }
    await writeFile(`${out}/manifest.json`, JSON.stringify({ status: failures.length ? 'failed' : 'captured', records, failures }, null, 2));
    assert.deepEqual(failures, []);
  } finally { await browser.close(); }
}
console.log(`${out}/manifest.json`);
