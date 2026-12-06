// Key Cite's logic, without Word: pairing with Key's local API, searching the library, and a
// citation in the document's format, which Key builds (office.citation.field): Key's (one link per
// work, the default), Zotero's field or EndNote's. Reading the document's citations back, and its
// format, is Key's too (office.citation.read): this file only gathers the links and field codes
// from Word's package. The task pane (taskpane.js) adds Word; the tests (test/core.test.mjs) run
// this file in Node.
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

  const FORMATS = ["key", "zotero", "endnote"];

  /**
   * One citation of `picks` ([{id, locator?}]) in `format` (key, zotero or endnote): the text Key
   * formats in the workspace's style and, for Key's format, its `pieces` (one link per work), else
   * Word's field `code` (and LibreOffice's `mark` for Zotero). EndNote's comes with a `notice`.
   */
  async function cite(key, picks, options) {
    const { noteIndex, format = "key" } = options || {};
    if (!FORMATS.includes(format)) throw new KeyCiteError("bad_format", `No citation format ${format}.`);
    const items = picks.filter((p) => p && p.id).map((p) => (p.locator ? { id: p.id, locator: String(p.locator) } : { id: p.id }));
    if (!items.length) throw new KeyCiteError("nothing_picked", "Pick a work to cite.");
    const csl = await key.run("library.cite.items", { workspaceId: key.workspaceId, ids: items.map((i) => i.id) });
    const rendered = await key.run("library.cite.render", { workspaceId: key.workspaceId, links: true, citations: [{ items }] });
    const first = (rendered.citations || [])[0] || {};
    const text = first.text || "";
    if (!text) throw new KeyCiteError("not_formatted", "Key could not format this citation.");
    const field = await key.run("office.citation.field", {
      items,
      csl: csl.items || csl,
      text,
      format,
      target: "word",
      ...(format === "key" && first.pieces ? { pieces: first.pieces, ...(first.group ? { group: first.group } : {}) } : {}),
      ...(noteIndex ? { noteIndex } : {}),
    });
    if (field.format === "key") return { format: "key", text: field.text || text, pieces: field.pieces, group: field.group };
    return { format: field.format, text, code: field.code, ...(field.mark ? { mark: field.mark } : {}), ...(field.notice ? { notice: field.notice } : {}) };
  }

  const unxml = (s) => String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

  /**
   * What Key needs to read a Word document's citations (office.citation.read), from its package
   * (`body.getOoxml()`): its links in order (`{href, text, between?}`, `between` the text since the
   * link before in the paragraph) and its field codes.
   */
  function gather(ooxml) {
    const rels = {};
    for (const m of String(ooxml).matchAll(/<Relationship\b([^>]*)\/?>/g)) {
      const id = /\bId="([^"]*)"/.exec(m[1]);
      const target = /\bTarget="([^"]*)"/.exec(m[1]);
      if (id && target) rels[id[1]] = unxml(target[1]);
    }
    const links = [];
    const fields = [];
    let code = null;
    for (const para of String(ooxml).split(/<w:p[ >]/).slice(1)) {
      let between = null;
      let link = null;
      const tokens = para.matchAll(/<w:hyperlink\b([^>]*)>|<\/w:hyperlink>|<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:instrText(?:\s[^>]*)?>([^<]*)<\/w:instrText>|<w:fldChar\b[^>]*w:fldCharType="(\w+)"/g);
      for (const t of tokens) {
        if (t[1] !== undefined) {
          const rid = /\br:id="([^"]*)"/.exec(t[1]);
          const href = rid && rels[rid[1]];
          link = href ? { href, text: "", ...(between === null ? {} : { between }) } : null;
        } else if (t[0] === "</w:hyperlink>") {
          if (link) links.push(link);
          link = null;
          between = "";
        } else if (t[2] !== undefined) {
          if (link) link.text += unxml(t[2]);
          else if (between !== null) between += unxml(t[2]);
        } else if (t[3] !== undefined) {
          if (code !== null) code += unxml(t[3]);
        } else if (t[4] === "begin") code = "";
        else if (t[4] === "separate" || t[4] === "end") {
          if (code !== null && code.trim()) fields.push(code);
          code = null;
        }
      }
    }
    return { links: links.filter((l) => /^(key:\/\/source\/|https:\/\/)/.test(l.href)), fields };
  }

  /** The document's citations and format as Key reads them: `{format?, citations}`. */
  async function read(key, ooxml) {
    return key.run("office.citation.read", gather(ooxml));
  }

  const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  /**
   * The citation as a Word complex field (begin, the code, separate, the text, end) in the flat
   * package `insertOoxml` takes. Word and Zotero (or EndNote) read it as their citation.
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
   * A Key citation, one link per work, in the flat package `insertOoxml` takes: each piece with
   * an address is a hyperlink (its relationship in the package), the rest plain text.
   */
  function linksOoxml(pieces) {
    const rels = [];
    const body = (pieces || [])
      .map((p) => {
        const run = `<w:r><w:t xml:space="preserve">${xml(p.text || "")}</w:t></w:r>`;
        if (!p.href) return run;
        const id = `rIdKey${rels.length + 1}`;
        rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xml(p.href)}" TargetMode="External"/>`);
        return `<w:hyperlink r:id="${id}">${run}</w:hyperlink>`;
      })
      .join("");
    return (
      '<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage">' +
      '<pkg:part pkg:name="/_rels/.rels" pkg:contentType="application/vnd.openxmlformats-package.relationships+xml"><pkg:xmlData>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' +
      "</pkg:xmlData></pkg:part>" +
      '<pkg:part pkg:name="/word/_rels/document.xml.rels" pkg:contentType="application/vnd.openxmlformats-package.relationships+xml"><pkg:xmlData>' +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>` +
      "</pkg:xmlData></pkg:part>" +
      '<pkg:part pkg:name="/word/document.xml" pkg:contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"><pkg:xmlData>' +
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p>${body}</w:p></w:body></w:document>` +
      "</pkg:xmlData></pkg:part></pkg:package>"
    );
  }

  /** What `cite` returned, as the package Word inserts: Key's links or the manager's field. */
  function citationOoxml(cited) {
    return cited.format === "key" ? linksOoxml(cited.pieces) : fieldOoxml(cited.code, cited.text);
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

  return { FORMATS, pairCode, pair, client, search, describe, cite, gather, read, fieldOoxml, linksOoxml, citationOoxml, waiting, KeyCiteError };
});
