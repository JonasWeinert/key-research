/* Content script (isolated world). Reads a Google Doc's citations and reference list from
 * `/document/d/<id>/export?format=html`, fetched from the Docs page itself so the user's own
 * session applies and no OAuth is needed. Docs rewrites every link in that export through
 * `https://www.google.com/url?q=<target>&sa=D…`; targets are unwrapped before D1 parsing.
 * Citations are D1 links (Key citation pages); a reference list is a heading such as
 * "References" followed by paragraphs, Key's own when they link to Key citation pages.
 */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const links = () => root.KeyCitationLinks ?? (typeof module !== 'undefined' ? require('./citation-links.ts') : null);
  const HEADINGS = /^(references?|bibliography|works cited|literature cited|reference list|sources|cited works|literatur(verzeichnis)?|quellen(verzeichnis)?|bibliographie|références|referencias|bibliografía|bibliografia|riferimenti( bibliografici)?|referências|literatuur(lijst)?)$/i;
  K.docsExportUrl = function (href) {
    const u = new URL(href);
    const m = /^\/document\/(u\/\d+\/)?d\/([\w-]{10,200})(\/|$)/.exec(u.pathname);
    if (u.hostname !== 'docs.google.com' || !m) throw Error('This is not a Google Docs document');
    return `${u.origin}/document/${m[1] ?? ''}d/${m[2]}/export?format=html`;
  };
  K.docsId = href => /\/d\/([\w-]{10,200})/.exec(new URL(href).pathname)?.[1] ?? '';
  // Docs' export wraps links in a google.com redirect; return the real target.
  K.docsUnwrap = function (href) {
    try {
      const u = new URL(href);
      if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.pathname === '/url' && u.searchParams.get('q')) return new URL(u.searchParams.get('q')).href;
      return u.href;
    } catch { return ''; }
  };
  K.keyCitationItems = function (href) {
    try {
      const u = new URL(href);
      if (u.protocol !== 'https:' || !u.pathname.startsWith('/r/')) return null;
      const l = links().parse(u.origin, u.href);
      return links().citationItems(l, u.href).map(item => ({ ...item, workspaceId: l.workspaceId }));
    } catch { return null; }
  };
  const text = node => String(node.textContent ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  const isHeading = el => /^H[1-6]$/.test(el.tagName) || el.classList?.contains('title') || el.classList?.contains('subtitle');
  K.docsParseExport = function (html, parser = new root.DOMParser()) {
    if (typeof html !== 'string' || html.length > 40 * 1024 * 1024) throw Error('The document is too large to read');
    const doc = parser.parseFromString(html, 'text/html');
    const blocks = [...doc.body.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,td')].filter(el => !el.parentElement.closest('p,li,h1,h2,h3,h4,h5,h6'));
    let bibliography = null;
    for (let i = blocks.length - 1; i >= 0; i--) {
      const b = blocks[i];
      if (!HEADINGS.test(text(b).replace(/[:.]$/, ''))) continue;
      if (!isHeading(b) && !b.querySelector('b,strong,span[class]')) continue;
      const entries = [];
      for (let j = i + 1; j < blocks.length && !isHeading(blocks[j]); j++) {
        const t = text(blocks[j]); if (!t) continue;
        const ids = [...blocks[j].querySelectorAll('a[href]')].flatMap(a => K.keyCitationItems(K.docsUnwrap(a.getAttribute('href')))?.map(item => item.id) ?? []);
        entries.push({ text: t, ids: [...new Set(ids)], node: blocks[j] });
      }
      bibliography = { heading: text(b), index: i, entries, keyLinks: entries.filter(e => e.ids.length).length, node: b };
      // The last reference-list heading wins; earlier "Sources" sections are ordinary text.
      if (bibliography.keyLinks || entries.length) break;
    }
    const inBibliography = node => bibliography && [bibliography.node, ...bibliography.entries.map(e => e.node)].some(n => n.contains(node));
    const citations = [];
    let previous = null;
    for (const a of doc.body.querySelectorAll('a[href]')) {
      const href = K.docsUnwrap(a.getAttribute('href')), items = K.keyCitationItems(href);
      if (!items || inBibliography(a)) { previous = null; continue; }
      // One link is exported as several runs when its formatting changes inside it.
      const run = a.closest('span') ?? a;
      if (previous && previous.href === href && previous.run.nextElementSibling === run) { previous.text += a.textContent; previous.run = run; continue; }
      // One link per work: the text since the link before in the same paragraph, so Key can
      // join a citation's links back into it.
      let between;
      if (previous && previous.run.parentElement === run.parentElement) {
        let t = '', n = previous.run.nextSibling;
        while (n && n !== run && t.length <= 16) { t += n.textContent ?? ''; n = n.nextSibling; }
        if (n === run && t.length <= 16) between = t.replace(/\u00a0/g, ' ');
      }
      previous = { index: citations.length, href, items, text: a.textContent, run, ...(between !== undefined ? { between } : {}) };
      citations.push(previous);
      if (citations.length >= 5000) break;
    }
    return {
      service: 'google-docs', scope: 'document',
      citations: citations.map(({ index, href, items, text: t }) => ({ index, href, items, text: t.replace(/ /g, ' '), format: 'link' })),
      bibliography: bibliography ? { present: true, heading: bibliography.heading, managed: bibliography.keyLinks > 0, entries: bibliography.entries.map(({ text: t, ids }) => ({ text: t, ids })) } : { present: false },
    };
  };
  // Fetch from the page first (same origin, the user's session). Docs may redirect exports to
  // another Google host; then the worker repeats the request with the browser's cookies.
  K.docsReadExport = async function (href, { fetchImpl = root.fetch?.bind(root), viaWorker } = {}) {
    const url = K.docsExportUrl(href);
    let html;
    try {
      const response = await fetchImpl(url, { credentials: 'include', cache: 'no-store' });
      if (!response.ok) throw Error(`Docs export answered ${response.status}`);
      html = await response.text();
    } catch (error) {
      if (!viaWorker) throw Error(`Key could not read this document (${error.message}). Reload the document and try again.`);
      html = await viaWorker(url);
    }
    if (!/<html|<body/i.test(html ?? '')) throw Error('Google Docs did not return the document. Check that you can download it (File › Download).');
    return K.docsParseExport(html);
  };
  // After a paste, read the export until `accept(result)` holds (Docs saves within a few
  // seconds). True when confirmed; false when it could not be confirmed in time.
  K.docsConfirm = async function (read, accept, { attempts = [800, 1500, 2500, 4000], wait = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
    for (const ms of attempts) {
      await wait(ms);
      try { if (accept(await read())) return true; } catch { /* retry */ }
    }
    return false;
  };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
