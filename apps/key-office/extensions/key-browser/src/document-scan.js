/* MAIN world: read the citations already in the focused editor and reveal one of them.
 * Overleaf reads its CM6 document (overleaf.js); Google Docs is read from its HTML export in
 * the content script (google-docs-read.js). Everything else is read here:
 *   - code editors and text fields: \cite-style commands, [@key] Pandoc groups and Markdown
 *     links to Key citation pages;
 *   - rich editors: links to Key citation pages (D1 links), adjacent runs of one link merged.
 */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const links = () => root.KeyCitationLinks;
  // A Key citation link: https origin, /r/ path, valid D1 parameters. Returns its items or null.
  K.citationLinkItems = function (href) {
    try {
      const u = new URL(href);
      if (u.protocol !== "https:" || !u.pathname.startsWith("/r/")) return null;
      const l = links().parse(u.origin, u.href);
      return links().citationItems(l, u.href).map(item => ({ ...item, workspaceId: l.workspaceId }));
    } catch { return null; }
  };
  const PANDOC = /\[((?:[^\[\]\n]*?@[\w:.#$%&\-+?<>~/]+[^\[\]\n]*?)(?:;[^\[\]\n]*?@[\w:.#$%&\-+?<>~/]+[^\[\]\n]*?)*)\]/g;
  const MARKDOWN = /\[([^\]\n]{1,500})\]\((https:\/\/[^)\s]{1,16000})\)/g;
  K.textCitations = function (text) {
    const found = K.latexCitations(text).map(c => ({ ...c, format: "latex" }));
    for (const m of text.matchAll(PANDOC)) {
      if (text[m.index + m[0].length] === "(") continue;
      const keys = [...m[1].matchAll(/@([\w:.#$%&\-+?<>~/]*[\w])/g)].map(k => k[1]);
      if (keys.length) found.push({ from: m.index, to: m.index + m[0].length, keys, text: m[0], format: "pandoc" });
    }
    let previous = null;
    for (const m of text.matchAll(MARKDOWN)) {
      const href = m[2].replace(/%28/g, "(").replace(/%29/g, ")"), items = K.citationLinkItems(href);
      if (!items) { previous = null; continue; }
      // One link per work: the text since the link before, so Key can join a citation's links.
      const gap = previous === null ? null : text.slice(previous, m.index);
      found.push({ from: m.index, to: m.index + m[0].length, items, href, text: m[1], format: "markdown", ...(gap !== null && gap.length <= 16 && !gap.includes("\n") ? { between: gap } : {}) });
      previous = m.index + m[0].length;
    }
    return found.sort((a, b) => a.from - b.from).slice(0, 5000).map((c, index) => ({ ...c, index }));
  };
  function richCitations(el) {
    const out = [];
    let last = null;
    for (const a of el.querySelectorAll("a[href]")) {
      const items = K.citationLinkItems(a.href);
      if (!items) { last = null; continue; }
      // Editors split one link into several runs when formatting changes inside it.
      if (last && last.href === a.href && last.node.nextSibling === a) { last.text += a.textContent; last.nodes.push(a); last.node = a; continue; }
      // One link per work: the text since the link before in the same block, so Key can join a
      // citation's links back into it.
      let between;
      if (last && last.node.parentNode === a.parentNode) {
        const gap = a.ownerDocument.createRange(); gap.setStartAfter(last.node); gap.setEndBefore(a);
        const t = gap.toString();
        if (t.length <= 16 && !t.includes("\n")) between = t;
      }
      last = { href: a.href, items, text: a.textContent, node: a, nodes: [a], ...(between !== undefined ? { between } : {}) };
      out.push(last);
      if (out.length >= 5000) break;
    }
    return out;
  }
  // The citation the cursor is in (or that the selection is exactly), for Cite to edit it:
  // a \cite-style command, a [@key] group or Key's Markdown links (one link per work, joined
  // back into one citation). Null when the cursor is not in one.
  K.citationAt = function (text, from, to = from) {
    const all = K.textCitations(String(text ?? ''));
    const i = all.findIndex(c => (from > c.from && to < c.to) || (from === c.from && to === c.to));
    if (i < 0) return null;
    let first = i, last = i;
    if (all[i].format === 'markdown') {
      while (first > 0 && all[first - 1].format === 'markdown' && typeof all[first].between === 'string' && all[first - 1].to + all[first].between.length === all[first].from) first--;
      while (last + 1 < all.length && all[last + 1].format === 'markdown' && typeof all[last + 1].between === 'string' && all[last].to + all[last + 1].between.length === all[last + 1].from) last++;
    }
    const run = all.slice(first, last + 1), c = run[0];
    const head = c.format === 'latex' ? String(text).slice(c.from, String(text).indexOf('{', c.from)) : '';
    return { format: c.format, from: c.from, to: run.at(-1).to, text: String(text).slice(c.from, run.at(-1).to), ...(c.command ? { command: c.command, head } : {}),
      ...(c.keys ? { keys: c.keys } : { items: dedupe(run.flatMap(r => r.items ?? [])) }) };
  };
  // The linked citation the cursor is in, in a rich editor: its link runs (one link per work
  // joined back), as Refresh replaces them.
  K.richCitationAt = function (el, node) {
    if (!el || !node) return null;
    const all = richCitations(el), within = c => c.nodes.some(a => a === node || a.contains(node));
    const i = all.findIndex(within);
    if (i < 0) return null;
    let first = i, last = i;
    const joined = (a, b) => typeof b.between === 'string' && a.node.parentNode === b.node.parentNode;
    while (first > 0 && joined(all[first - 1], all[first])) first--;
    while (last + 1 < all.length && joined(all[last], all[last + 1])) last++;
    const run = all.slice(first, last + 1);
    return { format: 'link', nodes: run.flatMap(r => r.nodes), href: run[0].href, text: run.map(r => r.text).join(''), items: dedupe(run.flatMap(r => r.items ?? [])) };
  };
  /** What the panel and Key are told of a citation at the cursor: its format, keys or works. */
  K.citationAtSummary = at => at ? { format: at.format, text: String(at.text ?? '').slice(0, 500), ...(at.command ? { command: at.command } : {}), ...(at.keys ? { keys: at.keys.slice(0, 64) } : {}), ...(at.items ? { items: at.items.slice(0, 64).map(({ workspaceId: _w, ...item }) => item) } : {}) } : undefined;
  const dedupe = items => { const seen = new Set(); return items.filter(i => i?.id && !seen.has(i.id) && seen.add(i.id)); };
  const textOf = found => {
    const v = found.view;
    switch (found.kind) {
      case "cm6": return v.state.doc.toString();
      case "cm5": return v.getDoc().getValue();
      case "monaco": return v.getModel().getValue();
      case "ace": return v.session.getValue();
      default: return null;
    }
  };
  function current(doc) {
    let el = doc.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    if (el?.matches?.("textarea,input")) return { kind: "textfield", root: el };
    const a = K.adapterInternals.adapters;
    for (const adapter of a) { try { const f = adapter.find(el, doc); if (f) return { ...f, kind: adapter.kind }; } catch { /* read-only editors can still be read */ } }
    throw Error("Click into your document first, so Key knows which editor to read");
  }
  const itemsOf = c => c.items ?? (c.keys ?? []).map(key => ({ key }));
  function scanFound(found) {
    const text = found.kind === "textfield" ? found.root.value : textOf(found);
    if (text !== null) return { text: true, citations: K.textCitations(text).map(c => ({ ...c, id: K.citationId(c.index, c), items: itemsOf(c) })) };
    return { text: false, citations: richCitations(found.root).map((c, index) => ({ ...c, index, id: K.citationId(index, c) })) };
  }
  K.documentScan = function (doc, args = {}) {
    if (K.overleafProject(doc.location?.href)) return K.overleafScan(doc, args);
    const found = current(doc), scan = scanFound(found);
    return { service: "editor", kind: found.kind, citations: scan.citations.map(({ id, text, href, items, between }) => ({ id, text, ...(href ? { href } : {}), ...(typeof between === "string" ? { between } : {}), items })), bibliography: { present: false, entries: [] } };
  };
  // Rewrite scanned citations' text after a style change. Text editors change in one
  // transaction (one undo step); rich editors per citation, through the same paths as insert.
  K.documentRefresh = async function (doc, args) {
    const updates = (Array.isArray(args.updates) ? args.updates : []).filter(u => typeof u?.id === "string" && typeof u.text === "string" && u.text);
    if (K.overleafProject(doc.location?.href)) return { updated: 0, notice: "LaTeX citations are formatted when Overleaf compiles; nothing to refresh." };
    const found = current(doc), scan = scanFound(found), byId = new Map(scan.citations.map(c => [c.id, c]));
    // One link per work: a citation spans its links (`links`), from its first to its last.
    const span = u => { const c = byId.get(u.id); if (!c) return undefined; const all = (Array.isArray(u.links) ? u.links : [u.id]).map(id => byId.get(id)).filter(Boolean); const last = all.at(-1) ?? c; return { ...c, to: last.to ?? c.to, nodes: all.length > 1 ? all.flatMap(x => x.nodes ?? []) : c.nodes }; };
    const targets = updates.map(u => ({ u, c: span(u) })).filter(t => t.c);
    if (scan.text) {
      const changes = targets.filter(t => t.c.format === "markdown").map(({ u, c }) => {
        const written = u.pieces ? K.citationWritten({ ...u, href: u.href ?? c.href }) : undefined;
        if (written) return { from: c.from, to: c.to, insert: written.markdown };
        const href = u.href ? K.citationHref({ href: u.href }) : c.href;
        return { from: c.from, to: c.to, insert: `[${u.text.replace(/[\\\[\]]/g, "\\$&")}](${href.replace(/[()]/g, ch => ch === "(" ? "%28" : "%29")})` };
      }).sort((a, b) => b.from - a.from);
      if (changes.length) K.applyTextChanges(found, changes);
      return { updated: changes.length, ...(targets.length > changes.length ? { notice: "LaTeX and Pandoc citations are formatted when the document is built." } : {}) };
    }
    let updated = 0;
    for (const { u, c } of targets.sort((a, b) => b.c.index - a.c.index)) {
      try { await K.replaceRichCitation(found, c, { text: u.text, href: u.href ?? c.href, ...(u.pieces ? { pieces: u.pieces, html: u.html, markdown: u.markdown } : {}) }); updated++; } catch { /* partial success is reported */ }
    }
    return { updated, ...(updated < updates.length ? { notice: `${updates.length - updated} citation${updates.length - updated === 1 ? "" : "s"} could not be updated in this editor.` } : {}) };
  };
  K.documentReveal = function (doc, args) {
    if (K.overleafProject(doc.location?.href)) return K.overleafReveal(doc, args);
    const found = current(doc), c = scanFound(found).citations.find(x => x.id === args.citationId);
    if (!c) throw Error("That citation is no longer where it was. Refresh citations.");
    const v = found.view;
    if (found.kind === "textfield") { found.root.focus(); found.root.setSelectionRange(c.from, c.to); }
    else if (found.kind === "cm6") { v.dispatch({ selection: { anchor: c.from, head: c.to }, scrollIntoView: true }); v.focus(); }
    else if (found.kind === "cm5") { const d = v.getDoc(); d.setSelection(d.posFromIndex(c.from), d.posFromIndex(c.to)); v.scrollIntoView(d.posFromIndex(c.from)); v.focus(); }
    else if (found.kind === "monaco") { const m = v.getModel(), s = m.getPositionAt(c.from), e = m.getPositionAt(c.to); v.setSelection({ startLineNumber: s.lineNumber, startColumn: s.column, endLineNumber: e.lineNumber, endColumn: e.column }); v.revealRangeInCenter(v.getSelection()); v.focus(); }
    else if (found.kind === "ace") { const d = v.session.doc, R = v.getSelectionRange().constructor; v.selection.setRange(R.fromPoints(d.indexToPosition(c.from), d.indexToPosition(c.to))); v.scrollToLine(d.indexToPosition(c.from).row, true, true); v.focus(); }
    else {
      const range = doc.createRange(); range.setStartBefore(c.nodes[0]); range.setEndAfter(c.nodes.at(-1));
      found.root.focus({ preventScroll: true });
      const sel = doc.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      c.nodes[0].scrollIntoView?.({ block: "center", behavior: "smooth" });
    }
    return {};
  };
  if (typeof module !== "undefined") module.exports = K;
})(globalThis);
