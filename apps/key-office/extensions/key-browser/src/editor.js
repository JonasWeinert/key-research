(function (root) {
  const K = root.KeyBrowser ??= {};
  K.editorFor = function (target) {
    if (!target?.closest || K.overleafProject(target.ownerDocument?.location?.href) || K.docsDocument(target.ownerDocument?.location?.href)) return null;
    const field = target.closest('textarea, input[type="text"], input:not([type]), [contenteditable="true"], [contenteditable="plaintext-only"]');
    if (!field || field.disabled || field.readOnly || field.closest('[data-key-browser], .cm-editor, .monaco-editor, .ProseMirror')) return null;
    return field;
  };
  K.saveEditor = function (target) {
    const editor = K.editorFor(target);
    if (!editor) throw Error("This editor is not supported");
    if (editor.matches("textarea,input")) return { editor, value: editor.value, start: editor.selectionStart, end: editor.selectionEnd, plain: true };
    const selection = editor.ownerDocument.getSelection();
    if (!selection?.rangeCount || !editor.contains(selection.anchorNode) || !editor.contains(selection.focusNode)) throw Error("Place the cursor in the editor first");
    return { editor, value: editor.textContent, range: selection.getRangeAt(0).cloneRange(), plain: editor.getAttribute("contenteditable") === "plaintext-only" };
  };
  K.citationText = function (citation, settings) {
    const s = K.settings(settings);
    if (s.plainFormat === "latex" || s.plainFormat === "pandoc") {
      const keys = citation.keys;
      if (!Array.isArray(keys) || !keys.length || keys.some(k => typeof k !== "string" || !/^[\w.:-]+$/.test(k))) throw Error("This source has no usable citation key");
      // Editing a citation keeps its command and notes (\\citep[see][p.~4]{…}).
      const head = typeof settings?.latexHead === "string" && /^\\[A-Za-z]+\*?(?:\[[^\]\n]{0,200}\]){0,2}$/.test(settings.latexHead) ? settings.latexHead : `\\${s.citeCommand}`;
      return s.plainFormat === "latex" ? `${head}{${keys.join(",")}}` : `[${keys.map(k => `@${k}`).join("; ")}]`;
    }
    const written = K.citationWritten(citation);
    if (written) return written.markdown;
    const u = new URL(K.citationHref(citation));
    if (u.protocol !== "https:") throw Error("Key returned an invalid citation link");
    const label = citation.text.replace(/[\\\[\]]/g, "\\$&");
    return `[${label}](${u.href.replace(/[()]/g, c => c === "(" ? "%28" : "%29")})`;
  };
  // Text fields and a plain contenteditable, in any world. text-field-edit's approach (MIT,
  // no code copied): focus, restore the selection, then execCommand so the browser records a
  // single native undo step; setRangeText when execCommand is unavailable (Firefox fields).
  K.insertInto = function (saved, { text, html }) {
    const { editor } = saved;
    const doc = editor.ownerDocument;
    if (!editor.isConnected || ("value" in editor ? editor.value : editor.textContent) !== saved.value) throw Error("The editor changed while choosing a citation. Choose again.");
    editor.focus();
    if ("start" in saved) {
      editor.setSelectionRange(saved.start, saved.end);
      const expected = saved.value.slice(0, saved.start) + text + saved.value.slice(saved.end);
      if (typeof doc.execCommand === "function") doc.execCommand("insertText", false, text);
      if (editor.value !== expected) {
        editor.setRangeText(text, saved.start, saved.end, "end");
        editor.dispatchEvent(new doc.defaultView.InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: text }));
      }
      if (editor.value !== expected) throw Error("This field refused the citation");
      return true;
    }
    const selection = doc.getSelection();
    selection.removeAllRanges(); selection.addRange(saved.range);
    const before = editor.textContent;
    let ok = typeof doc.execCommand === "function" && (saved.plain || !html ? doc.execCommand("insertText", false, text) : doc.execCommand("insertHTML", false, html));
    if (!ok && editor.textContent === before) {
      // No editing command (some embedded browsers): insert into the plain DOM and announce it.
      const holder = doc.createElement("template"); holder.innerHTML = saved.plain || !html ? "" : html;
      const node = saved.plain || !html ? doc.createTextNode(text) : holder.content;
      saved.range.deleteContents(); saved.range.insertNode(node); selection.collapseToEnd?.();
      editor.dispatchEvent(new doc.defaultView.InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      ok = true;
    }
    if (!ok || editor.textContent === before || !editor.textContent.replace(/\u00a0/g, " ").includes(text.replace(/\u00a0/g, " ").split("\n")[0])) throw Error("This editor refused the citation");
    return true;
  };
  /** A citation as rich text: Key's one link per work when it wrote them, else one link. */
  K.citationHtml = function (citation, doc) {
    if (typeof citation?.text !== "string" || !citation.text) throw Error("Key returned an empty citation");
    const written = K.citationWritten(citation);
    if (written) return written.html;
    const u = new URL(K.citationHref(citation));
    if (u.protocol !== "https:") throw Error("Key returned an invalid citation link");
    const a = doc.createElement("a"); a.href = u.href; a.textContent = citation.text;
    return a.outerHTML;
  };
  K.insertCitation = function (saved, citation, settings = {}) {
    if (typeof citation?.text !== "string" || !citation.text) throw Error("Key returned an empty citation");
    if (saved.plain) return K.insertInto(saved, { text: K.citationText(citation, settings) });
    return K.insertInto(saved, { text: citation.text, html: K.citationHtml(citation, saved.editor.ownerDocument) });
  };
  if (typeof module !== "undefined") module.exports = K;
})(globalThis);
