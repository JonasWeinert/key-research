/*
 * The panel ↔ page contract. The side panel never talks to a page directly: it asks the
 * worker (`keyUi: "page"`), and the worker forwards one request to the content script in the
 * frame that last reported the editor cursor (`chrome.tabs.sendMessage(tabId, request,
 * { frameId })`). The content script answers every request with a response object.
 *
 * Request, worker → content script:   { keyPanel: <op>, ...args }
 * Response, content script → worker:  { ok: true, ...result } | { ok: false, error: string }
 *
 * Operations
 *   capture       ()                                   → { context: EditorContext }
 *     Save the editor's current cursor so a later insert lands there.
 *   insert        ({ citation, settings, edit? })      → { notice?, fallback? }
 *     Insert one citation group at the saved cursor. `fallback: true` means the editor
 *     refused and the citation was copied to the clipboard instead (`notice` says so).
 *     `edit: true` replaces the citation the cursor is in (the context's `at`).
 *   remove        ()                                   → { removed: true }
 *     Take out the citation the cursor is in (Cite at a citation, Remove in Key's finder).
 *   scan          ()                                   → { document: ScannedDocument }
 *     Read every citation in the document, in document order, and the bibliography.
 *   reveal        ({ citationId })                     → {}
 *     Scroll to and select one scanned citation.
 *   refresh       ({ updates: CitationUpdate[], settings }) → { updated: number, notice? }
 *     Replace the text (and link) of scanned citations after a style change.
 *   bibliography  ({ bibliography: Bibliography, mode: "insert" | "replace", settings })
 *                                                      → { notice? }
 *     Insert a bibliography at the saved cursor, or replace the existing one. Google Docs
 *     without the Docs API answers { needsSelection: true, notice } first: the person selects
 *     the old list in the document, and the next "replace" pastes over that selection.
 *   bibRead       ({ settings })                       → { text, file }
 *     Overleaf: the project's .bib file as text (the panel adds missing citations from it).
 *   insert results may carry `verified` (the editor's model shows the change) and, on Docs,
 *   `confirming: true`; the worker later broadcasts { keyDocumentEvent: "confirmed" |
 *   "unconfirmed", op, tabId } once the Docs export shows (or does not show) the paste.
 *
 * Content scripts report the editor to the worker with
 *   { keyContent: true, action: "editorContext", context: EditorContext }.
 *
 * Every value the page returns is untrusted: the panel only uses it through `normalize*`.
 *
 * @typedef {{ kind: string, query?: string, trigger?: boolean, command?: string,
 *   overleaf?: { files: string[] }, bibliography?: string, reason?: string,
 *   at?: { format: string, text: string, command?: string, keys?: string[], items?: CitedItem[] } }} EditorContext
 *   `at`: the citation the cursor is in (LaTeX or Pandoc keys, or Key's linked works).
 * @typedef {{ id?: string, key?: string, locator?: string, label?: string, prefix?: string,
 *   suffix?: string, suppressAuthor?: boolean }} CitedItem
 *   A source by Key id (Docs and D1 links) or by cite key (LaTeX). At least one of the two.
 * @typedef {{ id: string, text: string, href?: string, items: CitedItem[] }} ScannedCitation
 *   `id` is the page's own handle for this citation, stable until the document changes.
 * @typedef {{ service: "overleaf" | "google-docs" | "editor", title?: string,
 *   citations: ScannedCitation[], bibliography: { present: boolean, entries: string[] },
 *   bibFiles?: string[], style?: string, locale?: string }} ScannedDocument
 * @typedef {{ id: string, text: string, href?: string }} CitationUpdate
 * @typedef {{ text: string, html?: string, entries: string[] }} Bibliography
 */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const operations = ['capture', 'insert', 'remove', 'scan', 'reveal', 'refresh', 'bibliography', 'bibRead'];
  const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';
  const optional = (value, max) => typeof value === 'string' && value ? { value: value.slice(0, max) } : undefined;

  /** The request the worker sends to the content script. Throws on an unknown operation. */
  function request(op, args = {}) {
    if (!operations.includes(op)) throw Error(`Unknown page request ${op}`);
    const { keyPanel: _ignored, ...rest } = args ?? {};
    return { keyPanel: op, ...rest };
  }

  /** A bounded citation item, or undefined when it names no source. */
  function item(raw) {
    if (!raw || typeof raw !== 'object') return undefined;
    const out = {};
    for (const [field, max] of [['id', 200], ['key', 200], ['locator', 200], ['label', 40], ['prefix', 500], ['suffix', 500]]) {
      const value = optional(raw[field], max); if (value) out[field] = value.value;
    }
    if (raw.suppressAuthor === true) out.suppressAuthor = true;
    return out.id || out.key ? out : undefined;
  }

  /** A scanned document as the panel may use it: bounded, typed, untrusted strings kept as text. */
  function normalizeDocument(raw) {
    const value = raw && typeof raw === 'object' ? raw : {};
    const service = ['overleaf', 'google-docs', 'editor'].includes(value.service) ? value.service : 'editor';
    const seen = new Set(), citations = [];
    for (const c of Array.isArray(value.citations) ? value.citations.slice(0, 5000) : []) {
      const id = text(c?.id, 200); if (!id || seen.has(id)) continue;
      const items = (Array.isArray(c.items) ? c.items.slice(0, 64) : []).map(item).filter(Boolean);
      if (!items.length) continue;
      seen.add(id);
      citations.push({ id, text: text(c.text, 2000), ...(typeof c.href === 'string' && /^https:\/\//.test(c.href) ? { href: c.href.slice(0, 16000) } : {}), items });
    }
    const bib = value.bibliography && typeof value.bibliography === 'object' ? value.bibliography : {};
    const entries = (Array.isArray(bib.entries) ? bib.entries.slice(0, 5000) : []).map(e => text(e, 4000)).filter(Boolean);
    const out = { service, title: text(value.title, 300), citations, bibliography: { present: bib.present === true || entries.length > 0, entries } };
    if (Array.isArray(value.bibFiles)) out.bibFiles = value.bibFiles.filter(f => typeof f === 'string' && f.length <= 512 && /\.bib$/i.test(f)).slice(0, 100);
    for (const field of ['style', 'locale']) { const v = optional(value[field], 200); if (v) out[field] = v.value; }
    return out;
  }

  /** A content-script answer: `{ ok: true, ... }` passes through, anything else becomes an error. */
  function normalizeResponse(op, raw) {
    if (!raw || typeof raw !== 'object') return { ok: false, error: 'The page did not answer. Reload it, then try again.' };
    if (raw.ok !== true) return { ok: false, error: text(raw.error, 500) || 'The editor refused this request.' };
    const out = { ok: true };
    if (typeof raw.notice === 'string') out.notice = raw.notice.slice(0, 500);
    if (raw.fallback === true) out.fallback = true;
    // Insert: whether the editor's own model shows the change; Docs confirms later by export.
    if (typeof raw.verified === 'boolean') out.verified = raw.verified;
    if (raw.confirming === true) out.confirming = true;
    // Replace without the Docs API is guided: first select the old list, then replace again.
    if (raw.needsSelection === true) out.needsSelection = true;
    if (op === 'remove' && raw.removed === true) out.removed = true;
    if (op === 'scan') out.document = normalizeDocument(raw.document);
    if (op === 'refresh') out.updated = Number.isInteger(raw.updated) && raw.updated >= 0 ? raw.updated : 0;
    if (op === 'capture' && raw.context && typeof raw.context === 'object') out.context = raw.context;
    if (op === 'bibRead') { out.text = text(raw.text, 8 * 1024 * 1024); out.file = text(raw.file, 512); }
    return out;
  }

  /** The citation at the cursor as the panel may use it (EditorContext `at`), or undefined. */
  function citationAt(raw) {
    if (!raw || typeof raw !== 'object' || !['latex', 'pandoc', 'markdown', 'link'].includes(raw.format)) return undefined;
    const keys = (Array.isArray(raw.keys) ? raw.keys.slice(0, 64) : []).filter(k => typeof k === 'string' && k && k.length <= 200);
    const items = (Array.isArray(raw.items) ? raw.items.slice(0, 64) : []).map(item).filter(i => i?.id);
    if (!keys.length && !items.length) return undefined;
    return { format: raw.format, text: text(raw.text, 500), ...(typeof raw.command === 'string' && /^[A-Za-z]{1,40}$/.test(raw.command) ? { command: raw.command } : {}), ...(keys.length ? { keys } : { items }) };
  }

  K.panelProtocol = { operations, request, item, citationAt, normalizeDocument, normalizeResponse };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
