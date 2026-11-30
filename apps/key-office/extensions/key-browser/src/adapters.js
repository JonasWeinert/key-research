/* Runs in the page's MAIN world. Only editor transactions, no extension API or token. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const saved = new Map();
  function find(doc) {
    const active = doc.activeElement;
    const cm = active?.closest(".cm-editor");
    const content = cm?.querySelector(".cm-content");
    const cm6 = K.cm6View(content);
    if (cm6?.state?.doc && typeof cm6.dispatch === "function") return { kind: "cm6", view: cm6, dom: cm };
    const cm5 = active?.closest(".CodeMirror")?.CodeMirror;
    if (cm5?.getDoc && cm5.hasFocus()) return { kind: "cm5", view: cm5, dom: cm5.getWrapperElement() };
    const monaco = root.monaco?.editor?.getEditors?.().find(e => e.hasTextFocus());
    if (monaco?.getModel()) return { kind: "monaco", view: monaco, dom: monaco.getDomNode() };
    const pm = active?.closest(".ProseMirror");
    const pmView = pm?.editor?.view;
    if (pmView?.state?.tr && typeof pmView.dispatch === "function") return { kind: "pm", view: pmView, dom: pm };
    throw Error("This editor does not expose a supported transaction API. Its document was left unchanged.");
  }
  K.adapterOperation = function (action, args = {}, doc = root.document) {
    if (action === "save" && K.docsDocument(doc.location?.href)) {
      const handle = root.crypto.randomUUID(); while (saved.size >= 8) saved.delete(saved.keys().next().value);
      saved.set(handle, { docs: K.docsSave(doc) }); return { handle, prefix: "", kind: "google-docs" };
    }
    if (action === "save") {
      const found = find(doc), v = found.view;
      const overleaf = K.overleafProject(doc.location?.href) ? K.overleafInfo(doc) : undefined;
      if (overleaf && found.kind !== "cm6") throw Error("Overleaf citation insertion needs its CM6 editor");
      let state, prefix = "";
      if (found.kind === "cm6") {
        const { from, to } = v.state.selection.main;
        state = { value: v.state.doc.toString(), from, to }; prefix = state.value.slice(0, from);
      } else if (found.kind === "cm5") {
        const d = v.getDoc(), from = d.getCursor("from"), to = d.getCursor("to");
        state = { value: d.getValue(), from, to }; prefix = state.value.slice(0, d.indexFromPos(from));
      } else if (found.kind === "monaco") {
        const model = v.getModel(), selection = v.getSelection();
        state = { model, value: model.getValue(), selection }; prefix = state.value.slice(0, model.getOffsetAt(selection.getStartPosition()));
      } else {
        state = { doc: v.state.doc, from: v.state.selection.from, to: v.state.selection.to };
        prefix = v.state.doc.textBetween(0, state.from, "\n");
      }
      const handle = root.crypto.randomUUID();
      while (saved.size >= 8) saved.delete(saved.keys().next().value);
      saved.set(handle, { ...found, state, overleaf });
      return { handle, prefix: prefix.slice(-250), kind: found.kind, ...(overleaf ? { overleaf: { files: overleaf.files } } : {}) };
    }
    const record = saved.get(args.handle);
    if (!record) throw Error("Choose the citation again; the editor selection expired");
    if (record.docs && action === "insert") { saved.delete(args.handle); return K.docsPaste(record.docs, args, doc); }
    if (record.overleaf && action === "insert") {
      return K.overleafPrepare(record, args, doc).then(result => { if (!result.pendingBibliography) saved.delete(args.handle); return result; }, error => { saved.delete(args.handle); throw error; });
    }
    if (record.overleaf && action === "bibliography") { saved.delete(args.handle); return K.overleafFinish(record, args, doc); }
    saved.delete(args.handle);
    if (action === "cancel") return true;
    if (action !== "insert") throw Error("Unknown editor action");
    const { view: v, state: s, kind, dom } = record;
    if (!dom.isConnected) throw Error("The editor was closed");
    const changed = () => { throw Error("The editor changed while choosing a citation. Choose again."); };
    if (kind === "cm6") {
      if (v.state.doc.toString() !== s.value) return changed();
      const text = K.citationText(args.citation, args.settings);
      const from = s.from - (args.removePrefix ?? 0);
      if (from < 0) throw Error("Invalid citation trigger");
      const to = s.to + (args.consumeBrace && s.value[s.to] === "}" ? 1 : 0);
      v.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input" }); v.focus();
    } else if (kind === "cm5") {
      const d = v.getDoc(); if (d.getValue() !== s.value) return changed();
      const text = K.citationText(args.citation, args.settings);
      const from = d.posFromIndex(d.indexFromPos(s.from) - (args.removePrefix ?? 0));
      const end = d.indexFromPos(s.to), to = d.posFromIndex(end + (args.consumeBrace && s.value[end] === "}" ? 1 : 0));
      v.operation(() => { d.replaceRange(text, from, to, "+input"); d.setCursor?.(d.posFromIndex(d.indexFromPos(from) + text.length)); }); v.focus();
    } else if (kind === "monaco") {
      if (v.getModel() !== s.model || s.model.getValue() !== s.value) return changed();
      const text = K.citationText(args.citation, args.settings);
      const start = s.model.getPositionAt(s.model.getOffsetAt(s.selection.getStartPosition()) - (args.removePrefix ?? 0));
      const oldEnd = s.model.getOffsetAt({ lineNumber: s.selection.endLineNumber, column: s.selection.endColumn });
      const end = s.model.getPositionAt(oldEnd + (args.consumeBrace && s.value[oldEnd] === "}" ? 1 : 0));
      const range = { startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: end.lineNumber, endColumn: end.column };
      v.pushUndoStop(); if (!v.executeEdits("key.citation", [{ range, text, forceMoveMarkers: true }])) throw Error("Monaco refused the citation"); v.pushUndoStop(); v.setPosition?.(s.model.getPositionAt(s.model.getOffsetAt(start) + text.length)); v.focus();
    } else {
      if (!v.state.doc.eq(s.doc)) return changed();
      const url = new URL(K.citationHref(args.citation)); if (url.protocol !== "https:") throw Error("Invalid citation link");
      const mark = v.state.schema.marks.link;
      if (!mark) throw Error("This editor's schema does not support linked citations");
      const node = v.state.schema.text(args.citation.text, [mark.create({ href: url.href })]);
      v.dispatch(v.state.tr.replaceWith(s.from - (args.removePrefix ?? 0), s.to, node).scrollIntoView()); v.focus();
    }
    return true;
  };
  if (typeof module !== "undefined") module.exports = K;
})(globalThis);
