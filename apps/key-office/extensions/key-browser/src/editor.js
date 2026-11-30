(function (root) {
  const K = root.KeyBrowser ??= {};
  K.editorFor = function (target) {
    if (!target?.closest || K.overleafProject(target.ownerDocument?.location?.href) || K.unsupportedService(target.ownerDocument?.location?.href)) return null;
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
      return s.plainFormat === "latex" ? `\\${s.citeCommand}{${keys.join(",")}}` : `[${keys.map(k => `@${k}`).join("; ")}]`;
    }
    const u = new URL(K.citationHref(citation));
    if (u.protocol !== "https:") throw Error("Key returned an invalid citation link");
    const label = citation.text.replace(/[\\\[\]]/g, "\\$&");
    return `[${label}](${u.href.replace(/[()]/g, c => c === "(" ? "%28" : "%29")})`;
  };
  K.insertCitation = function (saved, citation, settings = {}) {
    const { editor } = saved;
    const doc = editor.ownerDocument;
    if (!editor.isConnected || ("value" in editor ? editor.value : editor.textContent) !== saved.value) throw Error("The editor changed while choosing a citation. Choose again.");
    if (typeof citation.text !== "string" || !citation.text) throw Error("Key returned an empty citation");
    const text = saved.plain ? K.citationText(citation, settings) : citation.text;
    editor.focus();
    if ("start" in saved) {
      editor.setSelectionRange(saved.start, saved.end);
      const expected = saved.value.slice(0, saved.start) + text + saved.value.slice(saved.end);
      // Native insertText preserves browser undo; setRangeText covers editors without it.
      if (typeof doc.execCommand === "function") doc.execCommand("insertText", false, text);
      if (editor.value !== expected) editor.setRangeText(text, saved.start, saved.end, "end");
    } else {
      const selection = doc.getSelection();
      selection.removeAllRanges(); selection.addRange(saved.range);
      let node;
      if (saved.plain) node = doc.createTextNode(text);
      else {
        const u = new URL(K.citationHref(citation));
        if (u.protocol !== "https:") throw Error("Key returned an invalid citation link");
        node = doc.createElement("a"); node.href = u.href; node.textContent = text;
        node.dataset.keyCitation = JSON.stringify(citation.ids ?? []);
      }
      if (typeof doc.execCommand === "function") {
        const holder = doc.createElement("div"); holder.append(node.cloneNode(true));
        if (!doc.execCommand("insertHTML", false, holder.innerHTML)) throw Error("This editor refused the citation");
      } else {
        saved.range.deleteContents(); saved.range.insertNode(node); saved.range.setStartAfter(node); saved.range.collapse(true);
        selection.removeAllRanges(); selection.addRange(saved.range);
      }
    }
    editor.dispatchEvent(new doc.defaultView.InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    return true;
  };
  if (typeof module !== "undefined") module.exports = K;
})(globalThis);
