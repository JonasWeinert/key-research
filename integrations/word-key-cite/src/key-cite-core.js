// Key Cite's logic, without Word: pairing with Key's local API, searching the library, and a
// citation as Zotero writes it (Key builds the field code: office.citation.zoteroField), so Zotero
// and Key both read what the add-in inserts. The task pane (taskpane.js) adds Word; the tests
// (test/core.test.mjs) run this file in Node.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KeyCite = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /** A six-digit code the person compares with the one Key shows. */
  function pairCode(random) {
    const n = Math.floor((random || Math.random)() * 1e6);
    const s = String(n).padStart(6, "0");
    return `${s.slice(0, 3)}-${s.slice(3)}`;
  }

  class KeyCiteError extends Error {
    constructor(code, message, status) {
      super(message);
      this.code = code;
      this.status = status;
    }
  }

  async function answer(response) {
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (response.ok && (!body || body.ok !== false)) return body;
    const error = (body && body.error) || {};
    throw new KeyCiteError(error.code || "http_" + response.status, error.message || `Key answered ${response.status}`, response.status);
  }

  /** Asks the person at Key to allow this add-in; resolves to `{token, workspaceId, workspaces}`. */
  async function pair(fetch, origin, name, code) {
    const response = await fetch(`${origin}/v1/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, code, addin: true }),
    });
    const body = await answer(response);
    return { token: body.token, workspaceId: body.workspaceId, workspaces: body.workspaces || [] };
  }

  /** Runs Key's actions with a paired token in one workspace. */
  function client(fetch, origin, token, workspaceId) {
    async function run(action, params) {
      const response = await fetch(`${origin}/v1/actions/${encodeURIComponent(action)}?workspaceId=${encodeURIComponent(workspaceId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(params || {}),
      });
      const body = await answer(response);
      return body && "result" in body ? body.result : body;
    }
    return { run, origin, workspaceId };
  }

  /** A work's line in the results: "Doe, Roe · 2020 · Sleep and memory". */
  function describe(source) {
    const s = source || {};
    const names = (s.creators || []).map((c) => c.family || c.literal || c.name || "").filter(Boolean);
    const who = names.length > 2 ? `${names[0]} et al.` : names.join(", ");
    return [who, s.year ? String(s.year) : "", s.title || ""].filter(Boolean).join(" · ");
  }

  /** The library's works for `text`, as `{id, label}`. */
  async function search(key, text, limit) {
    const found = await key.run("library.source.search", { workspaceId: key.workspaceId, text, limit: limit || 20 });
    return (found.hits || []).map((h) => ({ id: h.sourceId, label: describe(h.source || { title: h.title }) }));
  }

  /**
   * One citation of `picks` ([{id, locator?}]) as Zotero writes it: the text Key formats in the
   * workspace's style, Word's field code and LibreOffice's reference-mark name.
   */
  async function cite(key, picks, noteIndex) {
    const items = picks.filter((p) => p && p.id).map((p) => (p.locator ? { id: p.id, locator: String(p.locator) } : { id: p.id }));
    if (!items.length) throw new KeyCiteError("nothing_picked", "Pick a work to cite.");
    const csl = await key.run("library.cite.items", { workspaceId: key.workspaceId, ids: items.map((i) => i.id) });
    const rendered = await key.run("library.cite.render", { workspaceId: key.workspaceId, citations: [{ items }] });
    const text = ((rendered.citations || [])[0] || {}).text || "";
    if (!text) throw new KeyCiteError("not_formatted", "Key could not format this citation.");
    const field = await key.run("office.citation.zoteroField", { items, csl: csl.items || csl, text, ...(noteIndex ? { noteIndex } : {}) });
    return { text, code: field.code, mark: field.mark };
  }

  const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  /**
   * The citation as a Word complex field (begin, the code, separate, the text, end) in the flat
   * package `insertOoxml` takes. Word and Zotero read it as Zotero's citation.
   */
  function fieldOoxml(code, text) {
    const run = (inner) => `<w:r>${inner}</w:r>`;
    const body =
      run('<w:fldChar w:fldCharType="begin"/>') +
      run(`<w:instrText xml:space="preserve">${xml(code)}</w:instrText>`) +
      run('<w:fldChar w:fldCharType="separate"/>') +
      run(`<w:t xml:space="preserve">${xml(text)}</w:t>`) +
      run('<w:fldChar w:fldCharType="end"/>');
    return (
      '<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage">' +
      '<pkg:part pkg:name="/_rels/.rels" pkg:contentType="application/vnd.openxmlformats-package.relationships+xml"><pkg:xmlData>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' +
      "</pkg:xmlData></pkg:part>" +
      '<pkg:part pkg:name="/word/document.xml" pkg:contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"><pkg:xmlData>' +
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p>${body}</w:p></w:body></w:document>` +
      "</pkg:xmlData></pkg:part></pkg:package>"
    );
  }

  /**
   * Review outputs inserted in Key for this app (`target`: wordDesktop) that the person has not
   * placed yet, newest first: `{id, label, marker, html, at}`. `placed` holds the ids already
   * placed (the pane keeps them); Key answers the last day's.
   */
  async function waiting(key, target, placed) {
    const found = await key.run("review.output.outbox", { workspaceId: key.workspaceId, target });
    const done = new Set(placed || []);
    return (found.items || [])
      .map((item) => ({
        id: `${item.reviewId}/${item.outputId}@${item.at}`,
        label: [item.review, item.label || item.outputId].filter(Boolean).join(" · "),
        marker: item.payload.marker,
        html: item.payload.html || "",
        text: item.payload.text || "",
        at: item.at,
      }))
      .filter((item) => !done.has(item.id) && (item.html || item.text));
  }

  return { pairCode, pair, client, search, describe, cite, fieldOoxml, waiting, KeyCiteError };
});
