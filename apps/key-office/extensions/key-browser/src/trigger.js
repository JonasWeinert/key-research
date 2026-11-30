(function (root) {
  const K = root.KeyBrowser ??= {};
  K.citationTrigger = function (prefix) {
    const match = /(?:@key\/([^\s@]{0,80})|\\(cite|citep|citet|parencite|textcite|autocite)\{([^}\n]{0,80}))$/.exec(prefix);
    return match ? { query: match[1] ?? match[3] ?? "", remove: match[0].length, command: match[2] } : null;
  };
  K.editorPrefix = function (saved) {
    if ("start" in saved) return saved.value.slice(0, saved.start);
    const before = saved.range.cloneRange(); before.selectNodeContents(saved.editor); before.setEnd(saved.range.startContainer, saved.range.startOffset);
    return before.toString();
  };
  K.removeTrigger = function (saved, count, consumeBrace = false) {
    if (!count) return saved;
    if ("start" in saved) {
      if (count > saved.start) throw Error("Invalid citation trigger");
      return { ...saved, start: saved.start - count, end: saved.end + (consumeBrace && saved.value[saved.end] === "}" ? 1 : 0) };
    }
    const start = K.editorPrefix(saved).length - count;
    if (start < 0) throw Error("Invalid citation trigger");
    const range = saved.range.cloneRange();
    const walker = saved.editor.ownerDocument.createTreeWalker(saved.editor, 4);
    let position = 0, node;
    while ((node = walker.nextNode())) {
      if (position + node.textContent.length >= start) { range.setStart(node, start - position); return { ...saved, range }; }
      position += node.textContent.length;
    }
    throw Error("The citation trigger is no longer in the editor");
  };
  if (typeof module !== "undefined") module.exports = K;
})(globalThis);
