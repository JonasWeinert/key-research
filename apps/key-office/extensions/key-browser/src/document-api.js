/* Key document API: the content-script side of the panel ↔ page contract (panel-protocol.js).
 *
 * The worker forwards `{ keyPanel: op, ...args }` to the frame that last reported an editor;
 * content.js passes it to `handle(op, args)` and answers `{ ok: true, ...result }` or
 * `{ ok: false, error }`. Join point for the panel: `K.createDocumentApi(host).handle`.
 *
 *   capture      ()                                → { context }
 *   insert       ({ citation, settings, edit? })   → { notice, fallback?, verified, confirming? }
 *       citation is Key's /cite answer { text, href, ids, keys, bibtex?, workspace }; `edit`
 *       replaces the citation the cursor is in (capture's `at`).
 *   remove       ()                                → { removed: true, notice }
 *       Takes out the citation the cursor is in.
 *   scan         ()                                → { document }
 *       document: { service: 'overleaf' | 'google-docs' | 'editor', title?, kind?,
 *         citations: [{ id, text, href?, items: [{ id | key, locator?, prefix?, … }] }],
 *         bibliography: { present, entries: string[], file? }, bibFiles? }
 *       Overleaf: items are cite keys from the open .tex file; bibliography.entries are the
 *       keys of the .bib file as Key last read it (when Key last upserted it, or while it was
 *       the open file). Google Docs: the whole document, read from its HTML export.
 *   reveal       ({ citationId })                  → {}   (Docs: { guidance, findText }, ok false)
 *   refresh      ({ updates: [{ id, text, href? }], settings }) → { updated, notice? }
 *       Markdown links, linked citations and (with Docs API access) Google Docs links are
 *       rewritten; LaTeX and Pandoc citations need no refresh.
 *   bibliography ({ mode: 'insert' | 'replace', bibliography: { text, html?, entries },
 *                   settings, selected? })        → { notice, fallback?, needsSelection? }
 *       Overleaf: `text` is BibTeX, upserted into `settings.bibliography` (Rust merges).
 *       Google Docs 'replace': through the Docs API when an OAuth client ID is set in options;
 *       otherwise guided: the first call answers `needsSelection` and arms Replace for two
 *       minutes; the next call (or one with `selected: true`) pastes over the user's selection.
 *   block        ({ block: { html?, text?, latex?, image?, marker, link } })   → { notice, verified? }
 *       A review output (`review.output.insert`'s payload): Overleaf and code editors take its LaTeX
 *       (whose `% key-review:<id>` line lets "refresh from review" find it), Google Docs and rich
 *       editors paste its HTML (whose `key://review/…` link marks it).
 *
 *   bibRead      ({ settings })                    → { text, file }
 *       Overleaf: the project's .bib (`settings.bibliography`, else its first) as text, read
 *       by opening it and showing the TeX file again; nothing is written.
 *
 * Google Docs pastes are confirmed afterwards through the export; the worker is told with
 * `{ action: 'documentEvent', keyDocumentEvent: 'confirmed' | 'unconfirmed', op }`.
 */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const OPS = ['capture', 'insert', 'remove', 'scan', 'reveal', 'refresh', 'bibliography', 'block', 'bibRead'];
  K.createDocumentApi = function (host) {
    const docs = () => K.docsDocument(host.location().href);
    const overleaf = () => !!K.overleafProject(host.location().href);
    const read = () => K.docsReadExport(host.location().href, { viaWorker: host.viaWorker });
    let armed = 0;
    const count = (scan, href) => scan.citations.filter(c => c.href === href).length;
    async function confirmDocs(op, accept) {
      const ok = await K.docsConfirm(read, accept, host.confirmTiming ?? {});
      host.event({ keyDocumentEvent: ok ? 'confirmed' : 'unconfirmed', op });
      if (!ok) host.unconfirmed(op);
      return ok;
    }
    async function before() { try { return await Promise.race([read(), new Promise((_, reject) => setTimeout(() => reject(Error('slow')), 2500))]); } catch { return null; } }
    const docsDocument = scan => ({
      service: 'google-docs', citations: scan.citations.map(c => ({ id: K.citationId(c.index, c), text: c.text, href: c.href, ...(typeof c.between === 'string' ? { between: c.between } : {}), items: c.items.map(({ workspaceId: _w, ...item }) => item) })),
      bibliography: { present: scan.bibliography.present, entries: (scan.bibliography.entries ?? []).map(e => e.text), ...(scan.bibliography.present ? { heading: scan.bibliography.heading, managed: scan.bibliography.managed } : {}) },
    });

    async function capture() { return { context: await host.capture() }; }
    async function remove() {
      if (!docs()) return { removed: true, notice: 'Citation removed', ...await host.remove() };
      const was = await before();
      await host.remove();
      if (!was) return { removed: true, verified: false, notice: 'Citation removed in Google Docs. Check that it is gone.' };
      void confirmDocs('remove', scan => scan.citations.length < was.citations.length);
      return { removed: true, verified: false, confirming: true, notice: 'Citation removed. Key is confirming it in the document.' };
    }
    async function insert(args) {
      if (!docs()) return host.insert(args);
      const href = K.citationHref(args.citation), was = await before();
      const result = await host.insert(args);
      if (result.fallback || !was) return { ...result, verified: false, notice: result.fallback ? result.notice : 'Citation pasted into Google Docs. Check that it appears.' };
      void confirmDocs('insert', scan => count(scan, href) > count(was, href));
      return { ...result, verified: false, confirming: true, notice: 'Citation pasted. Key is confirming it in the document.' };
    }
    async function scan(args = {}) {
      if (docs()) return { document: docsDocument(await read()) };
      return { document: await host.editor('scan', { bibliography: args.settings?.bibliography }) };
    }
    async function reveal(args = {}) {
      if (typeof args.citationId !== 'string' || !args.citationId) throw Error('Choose a citation');
      if (docs()) {
        const c = docsDocument(await read()).citations.find(x => x.id === args.citationId);
        if (!c) throw Error('That citation is no longer in the document. Refresh citations.');
        return { ok: false, findText: c.text, error: `Google Docs does not let extensions move its cursor. Press ⌘F (Ctrl+F) and search for “${c.text}”.` };
      }
      return host.editor('reveal', { citationId: args.citationId });
    }
    async function refresh(args = {}) {
      const updates = (Array.isArray(args.updates) ? args.updates : []).filter(u => typeof u?.id === 'string' && typeof u.text === 'string' && u.text).slice(0, 5000);
      if (!updates.length) return { updated: 0 };
      if (docs()) {
        const current = docsDocument(await read()), byId = new Map(current.citations.map(c => [c.id, c]));
        // One link per work: each of the citation's links gets its own work's piece; a citation
        // whose number of links changed is rewritten as one link (the first's) until re-inserted.
        const changes = updates.filter(u => byId.has(u.id)).flatMap(u => {
          const links = (Array.isArray(u.links) ? u.links : [u.id]).map(id => byId.get(id)).filter(Boolean), pieces = (u.pieces ?? []).filter(p => p.href);
          if (pieces.length && pieces.length === links.length && u.pieces.every(p => p.href)) return links.map((c, i) => ({ from: c.href, to: pieces[i].href, text: pieces[i].text }));
          return [{ from: byId.get(u.id).href, to: u.href ?? byId.get(u.id).href, text: u.text }];
        });
        const result = await host.docsApi({ refresh: changes });
        if (result.notConfigured) return { updated: 0, notice: 'Google Docs citations can be refreshed in place with Docs API access: add an OAuth client ID in Key’s extension options. Otherwise insert them again.' };
        if (!result.ok) throw Error(result.error || 'Google Docs refused the update');
        return { updated: result.updated, ...(result.updated < updates.length ? { notice: `${updates.length - result.updated} citations were not found in the document.` } : {}) };
      }
      return host.editor('refresh', { updates, settings: args.settings });
    }
    async function bibliography(args = {}) {
      const mode = args.mode === 'replace' ? 'replace' : 'insert', b = args.bibliography ?? {};
      if (overleaf()) {
        const file = args.settings?.bibliography;
        const result = await host.editor('bibOpen', { bibtex: b.text, bibliography: file });
        if (result.clipboardText) return { fallback: true, ...await host.copy(result.clipboardText, `${result.notice}.`) };
        return { notice: result.notice || `${file} updated` };
      }
      const entries = (Array.isArray(b.entries) ? b.entries : []).filter(e => typeof (e?.text ?? e) === 'string');
      if (!entries.length) throw Error('This citation style returned no reference list');
      const list = { ...b, entries };
      if (docs()) {
        if (mode === 'replace') {
          const api = await host.docsApi({ bibliography: list });
          if (api.ok) return { notice: `Reference list updated (${api.inserted} entries)` };
          if (api.needsAuthorization) return { ok: false, error: 'Authorize Google Docs access in the window Google opened, then choose Replace again.' };
          if (!api.notConfigured && !api.missing) throw Error(api.error || 'Google Docs refused the update');
          if (args.selected !== true && Date.now() > armed) {
            armed = Date.now() + 120000;
            return { needsSelection: true, notice: 'Select the old reference list in the document, from its heading to its last entry. Then choose Replace again.' };
          }
          armed = 0;
        }
        const was = await before();
        const result = await host.insert({ mode: 'bibliography', bibliography: list });
        if (result.fallback) return result;
        const probe = String(entries[0].text ?? entries[0]).trim().slice(0, 40);
        if (was) void confirmDocs('bibliography', scan => scan.bibliography.present && scan.bibliography.entries.some(e => e.text.includes(probe)));
        return { verified: false, confirming: !!was, notice: mode === 'replace' ? 'Reference list pasted over your selection.' : 'Reference list pasted at the cursor.' };
      }
      if (mode === 'replace') return { ok: false, error: 'This editor cannot replace a reference list in place. Delete the old list, then insert again.' };
      return host.insert({ mode: 'bibliography', bibliography: list });
    }
    // The document's own .bib text, for adding its missing citations to the library. Overleaf
    // only: other editors have no .bib file Key can read.
    async function bibRead(args = {}) {
      if (!overleaf()) throw Error('Key can read a .bib file only in an Overleaf project');
      return host.editor('bibRead', { bibliography: args.settings?.bibliography });
    }
    async function block(args) {
      const b = args.block;
      if (!b || typeof b !== 'object' || (typeof b.html !== 'string' && typeof b.text !== 'string' && typeof b.latex !== 'string')) throw Error('Key returned no review output to insert');
      const result = await host.insert({ mode: 'block', block: b });
      return { notice: 'Inserted from the review at the cursor.', ...result };
    }
    const ops = { capture, insert, remove, scan, reveal, refresh, bibliography, block, bibRead };
    return {
      ...ops,
      async handle(op, args) {
        if (!OPS.includes(op)) return { ok: false, error: 'Unknown page request' };
        try { const result = await ops[op](args ?? {}); return { ok: true, ...result }; }
        catch (error) { return { ok: false, error: String(error?.message ?? error) }; }
      },
    };
  };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
