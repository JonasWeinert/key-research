/* Runs in the page's MAIN world. Editor transactions only: no extension API, token or network.
 *
 * Each adapter detects one real editor from the focused element and inserts through that
 * editor's own API, or through the input events the editor itself handles. Order matters:
 * specific editors first, plain contenteditable and text fields last.
 *
 *   API transactions: CodeMirror 6 (`cmTile`/`cmView`), CodeMirror 5, Monaco (global
 *   `monaco`), Ace (`env.editor`), CKEditor 5 (`ckeditorInstance`), Tiptap/ProseMirror
 *   (`editor.view`), Overleaf (CM6) and Google Docs (paste into its text event iframe).
 *   Editor-handled input: Lexical, Slate, Draft.js, Quill, ProseMirror without a handle,
 *   Notion and Word for the web receive a synthetic `paste` (then `beforeinput`
 *   insertFromPaste) carrying text/html and text/plain. A plain contenteditable (Gmail's
 *   composer included) also falls back to `execCommand('insertHTML')`, which keeps undo.
 *
 * Every insertion is verified against the editor's visible text afterwards. An editor that
 * ignores all of these is reported as refusing, never as a success; content.js then copies
 * the citation and says so. The approach to these editors is informed by GhostText (MIT),
 * text-field-edit (MIT) and Harper (Apache-2.0); no code from them is copied here.
 */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const saved = new Map();
  const remember = record => {
    const handle = root.crypto.randomUUID();
    while (saved.size >= 8) saved.delete(saved.keys().next().value);
    saved.set(handle, record); return handle;
  };
  const changed = () => { throw Error("The editor changed while choosing a citation. Choose again."); };
  const norm = s => String(s ?? "").replace(/ /g, " ").replace(/[​﻿]/g, "");
  const tick = win => new Promise(resolve => win.requestAnimationFrame ? win.requestAnimationFrame(() => setTimeout(resolve, 0)) : setTimeout(resolve, 16));
  const settle = async win => { await tick(win); await tick(win); await new Promise(r => setTimeout(r, 30)); };

  function deepActive(doc) {
    let el = doc.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    // A focused same-origin iframe (Word for the web, some composers) holds the real editor.
    if (el?.tagName === "IFRAME") { try { const inner = el.contentDocument; if (inner?.activeElement && inner.activeElement !== inner.body) return deepActive(inner); } catch { /* cross-origin */ } }
    return el;
  }
  const hostOf = doc => { try { return new URL(doc.location?.href).hostname; } catch { return ""; } };
  const topEditable = el => {
    let host = el?.closest?.('[contenteditable="true"],[contenteditable=""],[contenteditable="plaintext-only"]');
    while (host?.parentElement?.closest?.('[contenteditable="true"],[contenteditable=""],[contenteditable="plaintext-only"]')) host = host.parentElement.closest('[contenteditable="true"],[contenteditable=""],[contenteditable="plaintext-only"]');
    return host && host.isContentEditable !== false ? host : null;
  };
  const selectionOf = node => (node.getRootNode?.().getSelection?.() ?? node.ownerDocument.getSelection());

  // Text offsets over an editing host's text nodes survive framework re-renders of the same text.
  function offsetsOf(rootEl) {
    const sel = selectionOf(rootEl);
    if (!sel?.rangeCount || !rootEl.contains(sel.anchorNode) || !rootEl.contains(sel.focusNode)) return null;
    const range = sel.getRangeAt(0), measure = rootEl.ownerDocument.createRange();
    measure.selectNodeContents(rootEl); measure.setEnd(range.startContainer, range.startOffset);
    const start = measure.toString().length;
    return { start, end: start + range.toString().length };
  }
  function rangeAt(rootEl, start, end) {
    const doc = rootEl.ownerDocument, walker = doc.createTreeWalker(rootEl, 4), range = doc.createRange();
    let pos = 0, node, began = false, last = null;
    while ((node = walker.nextNode())) {
      const len = node.data.length; last = node;
      if (!began && start <= pos + len) { range.setStart(node, start - pos); began = true; }
      if (began && end <= pos + len) { range.setEnd(node, end - pos); return range; }
      pos += len;
    }
    if (!began) { range.selectNodeContents(rootEl); range.collapse(false); return range; }
    if (last) range.setEnd(last, last.data.length);
    return range;
  }
  function restore(rootEl, start, end) {
    rootEl.focus({ preventScroll: true });
    const sel = selectionOf(rootEl), range = rangeAt(rootEl, start, end);
    sel.removeAllRanges(); sel.addRange(range);
    return range;
  }
  const safeHref = citation => { const u = new URL(K.citationHref(citation)); if (u.protocol !== "https:") throw Error("Key returned an invalid citation link"); return u.href; };
  const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  // What to insert: plain citation text for code editors, a linked citation for rich ones.
  function payload(args, rich, doc = root.document) {
    // A review output (Key's `review.output.insert` payload): HTML for rich editors, its LaTeX
    // (with the `% key-review:` marker line) or text for code editors.
    if (args.mode === "block") {
      const b = args.block ?? {};
      const str = v => (typeof v === "string" ? v : "");
      const text = rich ? str(b.text) : str(b.latex) || str(b.text);
      const html = str(b.html).trim() ? b.html : str(b.text) ? `<p>${escapeHtml(b.text)}</p>` : "";
      if (!text.trim() && !html.trim()) throw Error("Key returned an empty block");
      return { text: text || str(b.text), html, probe: (str(b.text) || text).slice(0, 60) };
    }
    if (args.mode === "bibliography") {
      const b = args.bibliography ?? args.citation?.bibliography;
      const entries = (Array.isArray(b?.entries) ? b.entries : []).map(e => typeof e === "string" ? { text: e } : e).filter(e => typeof e?.text === "string" && e.text.trim());
      if (!entries.length) throw Error("This citation style returned no reference list");
      const heading = typeof b.heading === "string" && b.heading.trim() ? b.heading.trim().slice(0, 200) : "References";
      const text = [heading, ...entries.map(e => e.text)].join("\n");
      if (typeof b.html === "string" && b.html.trim() && K.cleanReferenceHtml) return { text, html: `<h2>${escapeHtml(heading)}</h2>${K.cleanReferenceHtml(b.html, doc)}`, probe: entries[0].text.slice(0, 60) };
      const line = e => { let href = ""; try { href = e.href ? safeHref({ href: e.href, ids: e.ids }) : ""; } catch { href = ""; } return `<p>${escapeHtml(e.text)}${href ? ` <a href="${escapeHtml(href)}">↗</a>` : ""}</p>`; };
      return { text, html: `<h2>${escapeHtml(heading)}</h2>${entries.map(line).join("")}`, probe: entries[0].text.slice(0, 60) };
    }
    const citation = args.citation;
    if (typeof citation?.text !== "string" || !citation.text) throw Error("Key returned an empty citation");
    if (!rich) { const text = K.citationText(citation, args.settings); return { text, html: escapeHtml(text), probe: text }; }
    const href = safeHref(citation);
    return { text: citation.text, html: K.citationHtml(citation, doc), probe: citation.text, href };
  }
  const span = (state, args) => {
    const from = state.from - (args.removePrefix ?? 0);
    if (from < 0) throw Error("Invalid citation trigger");
    return { from, to: state.to + (args.consumeBrace && state.value[state.to] === "}" ? 1 : 0) };
  };

  // Input the editor handles itself, then verification against its visible text.
  async function inputInsert(record, args, label) {
    const { root: el, state } = record, doc = el.ownerDocument, win = doc.defaultView;
    if (!el.isConnected) throw Error("The editor was closed");
    if (el.textContent !== state.text) changed();
    const p = payload(args, record.kind !== "plaintext");
    const from = state.from - (args.removePrefix ?? 0), to = state.to + (args.consumeBrace && state.text[state.to] === "}" ? 1 : 0);
    if (from < 0) throw Error("Invalid citation trigger");
    const before = norm(el.textContent);
    const accepted = () => { const now = norm(el.textContent); return now !== before && now.includes(norm(p.probe)); };
    const data = () => { const d = new win.DataTransfer(); if (record.kind !== "plaintext") d.setData("text/html", p.html); d.setData("text/plain", p.text); return d; };
    const target = () => { const s = selectionOf(el), n = s?.focusNode; const e = n?.nodeType === 1 ? n : n?.parentElement; return e && el.contains(e) ? e : el; };
    const steps = [
      () => { const e = new win.ClipboardEvent("paste", { clipboardData: data(), bubbles: true, cancelable: true, composed: true }); target().dispatchEvent(e); return e.defaultPrevented; },
      () => { const e = new win.InputEvent("beforeinput", { inputType: "insertFromPaste", dataTransfer: data(), bubbles: true, cancelable: true, composed: true }); target().dispatchEvent(e); return e.defaultPrevented; },
    ];
    // Only a plain contenteditable may be edited by the browser itself; never a framework's DOM.
    if (!record.framework) steps.push(() => doc.execCommand(record.kind === "plaintext" ? "insertText" : "insertHTML", false, record.kind === "plaintext" ? p.text : p.html));
    for (const step of steps) {
      restore(el, from, to); await settle(win);
      if (norm(el.textContent) !== before) changed();
      const handled = step(); await settle(win);
      if (accepted()) return { ok: true, kind: record.kind, verified: true };
      if (handled || norm(el.textContent) !== before) throw Error(`${label} took the citation but changed the text differently. Check the document, then undo if needed.`);
    }
    throw Error(`${label} did not accept the citation`);
  }

  const adapters = [
    { kind: "cm6", find: a => { const cm = a?.closest?.(".cm-editor"), v = K.cm6View(cm?.querySelector(".cm-content")); return v?.state?.doc && typeof v.dispatch === "function" ? { root: cm, view: v } : null; },
      save: ({ view }) => { const { from, to } = view.state.selection.main, value = view.state.doc.toString(); return { state: { value, from, to }, prefix: value.slice(0, from) }; },
      insert({ view, state }, args) {
        if (view.state.doc.toString() !== state.value) changed();
        if (view.state.readOnly) throw Error("This editor is read-only");
        const text = payload(args, false).text, { from, to } = span(state, args);
        // "input.paste" is never joined with typing, so one undo removes exactly this citation.
        view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.paste", scrollIntoView: true }); view.focus();
        return { ok: true, kind: "cm6", verified: view.state.doc.sliceString(from, from + text.length) === text };
      } },
    { kind: "cm5", find: a => { const cm = a?.closest?.(".CodeMirror")?.CodeMirror; return cm?.getDoc ? { root: cm.getWrapperElement(), view: cm } : null; },
      save: ({ view }) => { const d = view.getDoc(), value = d.getValue(), from = d.indexFromPos(d.getCursor("from")), to = d.indexFromPos(d.getCursor("to")); return { state: { value, from, to }, prefix: value.slice(0, from) }; },
      insert({ view, state }, args) {
        const d = view.getDoc(); if (d.getValue() !== state.value) changed();
        if (view.getOption("readOnly")) throw Error("This editor is read-only");
        const text = payload(args, false).text, { from, to } = span(state, args);
        d.changeGeneration(true); // close the typing group so undo removes only the citation
        view.operation(() => { d.replaceRange(text, d.posFromIndex(from), d.posFromIndex(to), "key.cite"); d.setCursor(d.posFromIndex(from + text.length)); });
        d.changeGeneration(true); view.focus();
        return { ok: true, kind: "cm5", verified: d.getValue().slice(from, from + text.length) === text };
      } },
    { kind: "monaco", find: a => {
        const dom = a?.closest?.(".monaco-editor"); if (!dom) return null;
        const editor = root.monaco?.editor?.getEditors?.().find(e => e.getDomNode?.() === dom || e.getDomNode?.()?.contains(a));
        return editor?.getModel?.() ? { root: dom, view: editor } : null;
      },
      save: ({ view }) => { const model = view.getModel(), sel = view.getSelection(), value = model.getValue(); const from = model.getOffsetAt(sel.getStartPosition()), to = model.getOffsetAt(sel.getEndPosition()); return { state: { model, value, from, to, version: model.getAlternativeVersionId() }, prefix: value.slice(0, from) }; },
      insert({ view, state }, args) {
        if (view.getModel() !== state.model || state.model.getValue() !== state.value) changed();
        if (view.getOption?.(root.monaco.editor.EditorOption?.readOnly ?? 91) === true) throw Error("This editor is read-only");
        const text = payload(args, false).text, { from, to } = span(state, args), m = state.model;
        const s = m.getPositionAt(from), e = m.getPositionAt(to);
        view.pushUndoStop();
        if (!view.executeEdits("key.citation", [{ range: { startLineNumber: s.lineNumber, startColumn: s.column, endLineNumber: e.lineNumber, endColumn: e.column }, text, forceMoveMarkers: true }])) throw Error("Monaco refused the citation");
        view.pushUndoStop(); view.setPosition(m.getPositionAt(from + text.length)); view.focus();
        return { ok: true, kind: "monaco", verified: m.getValue().slice(from, from + text.length) === text };
      } },
    { kind: "ace", find: a => { const dom = a?.closest?.(".ace_editor"), ed = dom?.env?.editor; return ed?.session ? { root: dom, view: ed } : null; },
      save: ({ view }) => { const s = view.session, r = view.getSelectionRange(), value = s.getValue(); const from = s.doc.positionToIndex(r.start), to = s.doc.positionToIndex(r.end); return { state: { session: s, value, from, to }, prefix: value.slice(0, from) }; },
      insert({ view, state }, args) {
        if (view.session !== state.session || view.session.getValue() !== state.value) changed();
        if (view.getReadOnly()) throw Error("This editor is read-only");
        const text = payload(args, false).text, { from, to } = span(state, args), d = view.session.doc;
        const range = view.getSelectionRange().constructor.fromPoints(d.indexToPosition(from), d.indexToPosition(to));
        const um = view.session.getUndoManager(); um.startNewGroup?.(); view.session.mergeUndoDeltas = false;
        const end = view.session.replace(range, text); view.session.mergeUndoDeltas = false;
        view.clearSelection(); view.moveCursorToPosition(end); um.startNewGroup?.(); view.focus();
        return { ok: true, kind: "ace", verified: view.session.getValue().slice(from, from + text.length) === text };
      } },
    { kind: "ckeditor5", find: a => { const el = a?.closest?.(".ck-editor__editable"), ed = el?.ckeditorInstance; return ed?.model ? { root: el, view: ed } : null; },
      save({ view, root: el }) {
        const sel = view.model.document.selection, r = sel.getFirstRange(); if (!r) throw Error("Place the cursor in the editor first");
        return { state: { version: view.model.document.version, rootName: r.root.rootName, start: r.start.path, end: r.end.path, text: el.textContent }, prefix: (() => { const o = offsetsOf(el); return o ? el.textContent.slice(0, o.start) : ""; })() };
      },
      insert({ view, state }, args) {
        if (view.model.document.version !== state.version) changed();
        if (view.isReadOnly) throw Error("This editor is read-only");
        const p = payload(args, true), linkable = view.model.schema.checkAttribute("$text", "linkHref");
        view.model.change(writer => {
          const rootEl = view.model.document.getRoot(state.rootName);
          const start = state.start.slice(); start[start.length - 1] -= args.removePrefix ?? 0;
          if (start[start.length - 1] < 0) throw Error("Invalid citation trigger");
          writer.setSelection(writer.createRange(writer.createPositionFromPath(rootEl, start), writer.createPositionFromPath(rootEl, state.end)));
          if (args.mode === "bibliography" || args.mode === "block") view.model.insertContent(view.data.toModel(view.data.processor.toView(p.html)));
          else view.model.insertContent(writer.createText(p.text, linkable && p.href ? { linkHref: p.href } : {}));
        });
        view.editing.view.focus();
        return { ok: true, kind: "ckeditor5", verified: view.model.document.version !== state.version, ...(linkable ? {} : { notice: "Citation inserted without a link: this editor has no link support" }) };
      } },
    { kind: "prosemirror", find: a => { const pm = a?.closest?.(".ProseMirror"), v = pm?.editor?.view ?? pm?.pmView; return v?.state?.tr && typeof v.dispatch === "function" ? { root: pm, view: v } : null; },
      save: ({ view }) => ({ state: { doc: view.state.doc, from: view.state.selection.from, to: view.state.selection.to }, prefix: view.state.doc.textBetween(0, view.state.selection.from, "\n", "\n") }),
      async insert(record, args) {
        const { view, state } = record;
        if (!view.state.doc.eq(state.doc)) changed();
        if (!view.editable) throw Error("This editor is read-only");
        const p = payload(args, true), from = state.from - (args.removePrefix ?? 0);
        if (from < 0) throw Error("Invalid citation trigger");
        const mark = view.state.schema.marks.link;
        if (args.mode === "bibliography" || args.mode === "block" || !mark) {
          // Let the editor's own clipboard parser build its nodes (lists, headings, links).
          view.dispatch(view.state.tr.setSelection(view.state.selection.constructor.create(view.state.doc, from, state.to)));
          view.focus();
          const before = view.state.doc;
          const d = new view.dom.ownerDocument.defaultView.DataTransfer(); d.setData("text/html", p.html); d.setData("text/plain", p.text);
          const e = new view.dom.ownerDocument.defaultView.ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true });
          view.dom.dispatchEvent(e);
          if (view.state.doc.eq(before)) throw Error("This editor did not accept the reference list");
          return { ok: true, kind: "prosemirror", verified: true };
        }
        const node = view.state.schema.text(p.text, [mark.create({ href: p.href })]);
        // "closeHistory$" is prosemirror-history's closeHistory() meta key: the citation starts
        // its own history event, so one undo removes exactly it.
        view.dispatch(view.state.tr.replaceWith(from, state.to, node).setMeta("closeHistory$", true).setMeta("uiEvent", "paste").scrollIntoView()); view.focus();
        return { ok: true, kind: "prosemirror", verified: view.state.doc.textContent.includes(p.text) };
      } },
    { kind: "lexical", framework: true, label: "This Lexical editor", find: a => { const el = a?.closest?.('[data-lexical-editor="true"]'); if (!el) return null; if (el.__lexicalEditor?.isEditable?.() === false) throw Error("This editor is read-only"); return { root: el }; } },
    { kind: "slate", framework: true, label: "This Slate editor", find: a => { const el = a?.closest?.('[data-slate-editor="true"]'); return el ? { root: el } : null; } },
    { kind: "draft", framework: true, label: "This Draft.js editor", find: a => { const el = a?.closest?.(".public-DraftEditor-content"); return el ? { root: el } : null; } },
    { kind: "quill", framework: true, label: "This Quill editor", find: a => { const el = a?.closest?.(".ql-editor"); return el ? { root: el } : null; } },
    { kind: "prosemirror-dom", framework: true, label: "This editor", find: a => { const el = a?.closest?.(".ProseMirror"); return el ? { root: el } : null; } },
    { kind: "notion", framework: true, label: "Notion", find: (a, doc) => /(^|\.)notion\.(so|site)$/.test(hostOf(doc)) ? (topEditable(a) ? { root: topEditable(a) } : null) : null },
    { kind: "word", framework: true, label: "Word for the web", find: (a, doc) => { const el = a?.closest?.("#WACViewPanel_EditingElement,.WACViewPanel_EditingElement"); return el || /officeapps\.live\.com$|sharepoint\.com$/.test(hostOf(doc)) && topEditable(a) ? { root: el ?? topEditable(a) } : null; } },
    { kind: "gmail", label: "Gmail", find: (a, doc) => hostOf(doc) === "mail.google.com" && topEditable(a) ? { root: topEditable(a) } : null },
    { kind: "contenteditable", label: "This editor", find: a => { const el = topEditable(a); return el ? { root: el, plain: el.getAttribute("contenteditable") === "plaintext-only" } : null; } },
  ];
  const domAdapter = { save({ root: el }) { const o = offsetsOf(el); if (!o) throw Error("Place the cursor in the editor first"); return { state: { text: el.textContent, from: o.start, to: o.end }, prefix: el.textContent.slice(0, o.start) }; } };

  function find(doc) {
    const active = deepActive(doc);
    if (!active) throw Error("Place the cursor in your editor first");
    for (const adapter of adapters) {
      const found = adapter.find(active, doc);
      if (found) return { ...found, adapter, kind: found.plain ? "plaintext" : adapter.kind, framework: !!adapter.framework, label: adapter.label ?? "This editor" };
    }
    if (active.closest?.(".monaco-editor")) throw Error("This code editor does not let extensions write into it, so nothing was changed.");
    throw Error("Key cannot write into this editor, so nothing was changed.");
  }
  K.detectEditor = doc => { try { const f = find(doc); return { kind: f.kind }; } catch (error) { return { kind: "unsupported", reason: error.message }; } };

  function save(doc) {
    if (K.docsDocument(doc.location?.href)) {
      // A selected Key citation in Docs: Cite edits it (pasted over the selection) or removes it.
      const docs = K.docsSave(doc);
      let at = null;
      try { at = K.docsCitationIn(K.docsSelection(docs), doc); } catch { at = null; }
      return { handle: remember({ docs, at }), prefix: "", kind: "google-docs", ...(at ? { at: K.citationAtSummary(at) } : {}) };
    }
    const found = find(doc);
    const overleaf = K.overleafProject(doc.location?.href) ? K.overleafInfo(doc) : undefined;
    if (overleaf && found.kind !== "cm6") throw Error("Overleaf citation insertion needs its CM6 editor");
    const { state, prefix } = (found.adapter.save ?? domAdapter.save)(found);
    const at = citationAtCursor(found, state);
    const handle = remember({ ...found, state, overleaf, dom: found.root, at });
    return { handle, prefix: prefix.slice(-250), kind: found.kind, ...(overleaf ? { overleaf: { files: overleaf.files } } : {}), ...(at ? { at: K.citationAtSummary(at) } : {}) };
  }
  // The citation the cursor is in: Cite then edits it (its works in Key's finder, the citation
  // replaced where it is, or removed).
  function citationAtCursor(found, state) {
    try {
      if (typeof state.value === "string") return K.citationAt(state.value, state.from, state.to);
      const sel = selectionOf(found.root);
      return sel?.anchorNode ? K.richCitationAt(found.root, sel.anchorNode) : null;
    } catch { return null; }
  }
  /** An insert that replaces the citation at the cursor: the saved place widened to it, its
   *  format and LaTeX command kept. */
  function editing(record, args) {
    const at = record.at;
    if (typeof record.state?.value !== "string") return args;
    record.state = { ...record.state, from: at.from, to: at.to };
    const format = at.format === "latex" ? { plainFormat: "latex", ...(at.head ? { latexHead: at.head } : {}) } : at.format === "pandoc" ? { plainFormat: "pandoc" } : { plainFormat: "markdown" };
    return { ...args, removePrefix: 0, consumeBrace: false, settings: { ...(args.settings ?? {}), ...format } };
  }
  /** Takes the citation at the cursor out, as one undo step. */
  async function removeAt(record) {
    const at = record.at;
    if (typeof record.state?.value === "string") {
      const now = record.kind === "cm6" ? record.view.state.doc.toString() : record.kind === "cm5" ? record.view.getDoc().getValue() : record.kind === "monaco" ? record.view.getModel().getValue() : record.kind === "ace" ? record.view.session.getValue() : null;
      if (now !== record.state.value) changed();
      K.applyTextChanges(record, [{ from: at.from, to: at.to, insert: "" }]);
      return { ok: true, removed: true, kind: record.kind };
    }
    if (!at.nodes.every(n => n.isConnected)) changed();
    if (record.kind === "prosemirror") {
      const v = record.view, from = v.posAtDOM(at.nodes[0], 0), to = v.posAtDOM(at.nodes.at(-1), at.nodes.at(-1).childNodes.length);
      v.dispatch(v.state.tr.delete(from, to).setMeta("closeHistory$", true)); return { ok: true, removed: true, kind: record.kind };
    }
    if (record.kind === "ckeditor5") {
      const ed = record.view, dom = at.nodes[0].ownerDocument.createRange(); dom.setStartBefore(at.nodes[0]); dom.setEndAfter(at.nodes.at(-1));
      const range = ed.editing.mapper.toModelRange(ed.editing.view.domConverter.domRangeToView(dom));
      ed.model.change(writer => ed.model.deleteContent(writer.createSelection(range))); return { ok: true, removed: true, kind: record.kind };
    }
    const el = record.root, doc = el.ownerDocument, before = el.textContent;
    const range = doc.createRange(); range.setStartBefore(at.nodes[0]); range.setEndAfter(at.nodes.at(-1));
    el.focus({ preventScroll: true }); const sel = selectionOf(el); sel.removeAllRanges(); sel.addRange(range);
    doc.execCommand("delete");
    await settle(doc.defaultView);
    if (el.textContent === before) throw Error(`${record.label} did not remove the citation. Select it and delete it.`);
    return { ok: true, removed: true, kind: record.kind };
  }

  K.adapterOperation = function (action, args = {}, doc = root.document) {
    if (action === "save") return save(doc);
    if (action === "detect") return K.detectEditor(doc);
    if (action === "scan") return K.documentScan(doc, args);
    if (action === "refresh") return K.documentRefresh(doc, args);
    if (action === "reveal") return K.documentReveal(doc, args);
    if (action === "bibRead") return K.overleafBibRead(doc, args);
    if (action === "bibOpen") {
      const view = K.overleafView(doc), info = K.overleafInfo(doc);
      const record = { kind: "cm6", view, dom: view.dom, state: { value: view.state.doc.toString(), from: view.state.selection.main.from, to: view.state.selection.main.to }, overleaf: info };
      const handle = remember(record);
      return K.overleafBibOpen(record, args, doc).then(result => (result.pendingBibliography ? { ...result, handle } : (saved.delete(handle), result)), error => { saved.delete(handle); throw error; });
    }
    const record = saved.get(args.handle);
    if (!record) throw Error("Choose the citation again; the editor selection expired");
    if (action === "cancel") { saved.delete(args.handle); return true; }
    if (action === "remove") {
      saved.delete(args.handle);
      if (!record.at) throw Error("The cursor is not in a citation any more. Click into it, then try again.");
      if (record.docs) return K.docsCut(record.docs, doc);
      return removeAt(record);
    }
    if (action === "insert" && args.edit && record.at) {
      if (!record.at.nodes) args = editing(record, args);
      else {
        saved.delete(args.handle);
        if (!record.at.nodes.every(n => n.isConnected)) changed();
        return K.replaceRichCitation(record, record.at, args.citation).then(() => ({ ok: true, kind: record.kind, verified: true }));
      }
    }
    if (record.docs && action === "insert") { saved.delete(args.handle); return K.docsPaste(record.docs, args, doc); }
    if (record.overleaf && action === "insert" && args.mode !== "block") {
      return K.overleafPrepare(record, args, doc).then(result => { if (!result.pendingBibliography) saved.delete(args.handle); return result; }, error => { saved.delete(args.handle); throw error; });
    }
    if (record.overleaf && action === "bibliography") { saved.delete(args.handle); return K.overleafFinish(record, args, doc); }
    if (action !== "insert") throw Error("Unknown editor action");
    saved.delete(args.handle);
    if (!record.root.isConnected) throw Error("The editor was closed");
    if (record.adapter.insert) return Promise.resolve(record.adapter.insert(record, args));
    return inputInsert(record, args, record.label);
  };
  // Several text changes (sorted last first) as one edit, so one undo reverts them all.
  K.applyTextChanges = function (found, changes) {
    const v = found.view;
    if (found.kind === "cm6") { v.dispatch({ changes: changes.slice().sort((a, b) => a.from - b.from), userEvent: "input.paste" }); return; }
    if (found.kind === "cm5") { const d = v.getDoc(); d.changeGeneration(true); v.operation(() => { for (const c of changes) d.replaceRange(c.insert, d.posFromIndex(c.from), d.posFromIndex(c.to), "key.cite"); }); d.changeGeneration(true); return; }
    if (found.kind === "monaco") { const m = v.getModel(); v.pushUndoStop(); v.executeEdits("key.citation", changes.map(c => { const s = m.getPositionAt(c.from), e = m.getPositionAt(c.to); return { range: { startLineNumber: s.lineNumber, startColumn: s.column, endLineNumber: e.lineNumber, endColumn: e.column }, text: c.insert }; })); v.pushUndoStop(); return; }
    if (found.kind === "ace") { const d = v.session.doc, R = v.getSelectionRange().constructor, um = v.session.getUndoManager(); um.startNewGroup?.(); v.session.mergeUndoDeltas = true; for (const c of changes) v.session.replace(R.fromPoints(d.indexToPosition(c.from), d.indexToPosition(c.to)), c.insert); um.startNewGroup?.(); return; }
    if (found.kind === "textfield") {
      const el = found.root, doc = el.ownerDocument; el.focus();
      const start = Math.min(...changes.map(c => c.from)), end = Math.max(...changes.map(c => c.to));
      let middle = el.value.slice(start, end);
      for (const c of changes) middle = middle.slice(0, c.from - start) + c.insert + middle.slice(c.to - start);
      el.setSelectionRange(start, end);
      if (!doc.execCommand("insertText", false, middle)) { el.setRangeText(middle, start, end, "end"); el.dispatchEvent(new doc.defaultView.InputEvent("input", { bubbles: true, inputType: "insertReplacementText" })); }
      return;
    }
    throw Error("This editor cannot be updated in place");
  };
  // Replace one linked citation (its DOM link runs) with new text and link.
  K.replaceRichCitation = async function (found, c, update) {
    const citation = { text: update.text, href: update.href, ...(update.pieces ? { pieces: update.pieces, html: update.html, markdown: update.markdown, ids: c.items?.map(i => i.id).filter(Boolean) } : {}) };
    // One link per work when Key wrote them (each link checked), else one link.
    const parts = K.citationWritten(citation) ? update.pieces.map(p => ({ text: p.text, href: p.href ? safeHref({ ...citation, href: p.href }) : "" })) : [{ text: update.text, href: safeHref(citation) }];
    if (found.kind === "prosemirror") {
      const v = found.view, from = v.posAtDOM(c.nodes[0], 0), to = v.posAtDOM(c.nodes.at(-1), c.nodes.at(-1).childNodes.length);
      const mark = v.state.schema.marks.link; if (!mark) throw Error("No link support");
      const nodes = parts.filter(p => p.text).map(p => v.state.schema.text(p.text, p.href ? [mark.create({ href: p.href })] : []));
      v.dispatch(v.state.tr.replaceWith(from, to, nodes).setMeta("closeHistory$", true));
      return;
    }
    if (found.kind === "ckeditor5") {
      const ed = found.view, dom = c.nodes[0].ownerDocument.createRange(); dom.setStartBefore(c.nodes[0]); dom.setEndAfter(c.nodes.at(-1));
      const range = ed.editing.mapper.toModelRange(ed.editing.view.domConverter.domRangeToView(dom));
      ed.model.change(writer => { writer.setSelection(range); const frag = writer.createDocumentFragment(); for (const p of parts.filter(p => p.text)) writer.append(writer.createText(p.text, p.href ? { linkHref: p.href } : {}), frag); ed.model.insertContent(frag); });
      return;
    }
    const el = found.root, measure = el.ownerDocument.createRange();
    measure.selectNodeContents(el); measure.setEndBefore(c.nodes[0]);
    const whole = el.ownerDocument.createRange(); whole.setStartBefore(c.nodes[0]); whole.setEndAfter(c.nodes.at(-1));
    const from = measure.toString().length, to = from + whole.toString().length;
    const adapter = adapters.find(a => a.kind === found.kind) ?? adapters.at(-1);
    await inputInsert({ root: el, kind: found.kind, framework: !!adapter.framework, state: { text: el.textContent, from, to } }, { citation }, adapter.label ?? "This editor");
  };
  K.adapterInternals = { offsetsOf, rangeAt, payload, adapters };
  if (typeof module !== "undefined") module.exports = K;
})(globalThis);
