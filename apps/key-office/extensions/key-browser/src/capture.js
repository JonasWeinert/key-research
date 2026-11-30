(function (root) {
  const K = root.KeyBrowser ??= {};
  const MAX_HTML = 8 * 1024 * 1024;
  const web = value => { try { const u = new URL(value); return ["http:", "https:"].includes(u.protocol) ? u.href : ""; } catch { return ""; } };
  const ICON_RELS = ["manifest", "apple-touch-icon", "mask-icon", "icon"];
  /**
   * The page's icon candidates as the live DOM has them (scripts often add or swap them
   * after load): `link rel=icon`, `shortcut icon`, `apple-touch-icon(-precomposed)` with
   * sizes, `mask-icon` and the web manifest. Key ranks, fetches and stores them in Rust.
   */
  K.iconCandidates = function (doc) {
    const icons = [];
    for (const link of doc.querySelectorAll("link[rel][href]")) {
      const tokens = (link.getAttribute("rel") || "").toLowerCase().split(/\s+/);
      const rel = ICON_RELS.find(r => tokens.some(t => r === "apple-touch-icon" ? t.startsWith(r) : t === r));
      if (!rel) continue;
      const href = link.href || "";
      const url = /^data:image\//i.test(href) ? (href.length <= 1_400_000 ? href : "") : web(href);
      if (!url || url.length > 1_400_000) continue;
      const sizes = (link.getAttribute("sizes") || "").trim().toLowerCase().slice(0, 200);
      const type = (link.getAttribute("type") || "").trim().toLowerCase().slice(0, 100);
      icons.push({ url, rel, ...(sizes ? { sizes } : {}), ...(type ? { type } : {}) });
      if (icons.length >= 32) break;
    }
    return icons;
  };
  /** Capture DOM evidence only. Extraction, identification and matching belong to Rust. */
  K.capture = function (doc, intent = {}) {
    const pageUrl = web(doc.location.href);
    if (!pageUrl) throw Error("This browser page cannot be saved");
    const kind = intent.kind ?? (/\.pdf$/i.test(new URL(pageUrl).pathname) || doc.contentType === "application/pdf" ? "pdf" : "page");
    if (!["page", "selection", "pdf", "image", "video", "link"].includes(kind)) throw Error("Unknown clip type");
    const target = ["image", "video", "link"].includes(kind) ? web(intent.url) : pageUrl;
    if (!target) throw Error("Choose an HTTP or HTTPS link to save");
    const selection = doc.getSelection();
    let anchor;
    if (kind === "selection") {
      if (!selection?.rangeCount || selection.isCollapsed) throw Error("Select some text to save");
      const range = selection.getRangeAt(0);
      const walker = doc.createTreeWalker(doc.body, 4, { acceptNode: node => node.parentElement?.closest("script,style,noscript,template,textarea,[data-key-browser]") ? 2 : 1 });
      const nodes = []; let text = "";
      for (let node = walker.nextNode(); node; node = walker.nextNode()) { nodes.push(node); text += node.textContent; }
      const offset = atEnd => {
        const point = range.cloneRange(); point.collapse(!atEnd);
        let count = 0;
        for (const node of nodes) {
          if (point.comparePoint(node, node.length) < 0) { count += node.length; continue; }
          if (point.comparePoint(node, 0) < 0) { const part = doc.createRange(); part.selectNodeContents(node); part.setEnd(point.startContainer, point.startOffset); count += part.toString().length; }
          break;
        }
        return count;
      };
      const start = offset(false), end = offset(true), exact = text.slice(start, end);
      if (!exact.trim() || exact.length > 100_000) throw Error("Select between 1 and 100,000 characters");
      anchor = { version: 1, kind: "web", selectors: [{ type: "TextQuoteSelector", exact, prefix: text.slice(Math.max(0, start - 32), start), suffix: text.slice(start + exact.length, start + exact.length + 32) }, { type: "TextPositionSelector", start, end: start + exact.length }] };
    }
    // Do not capture live form state. Keep JSON-LD and scholarly DOM metadata for Rust.
    const clone = doc.documentElement.cloneNode(true);
    for (const node of clone.querySelectorAll("[data-key-browser]")) node.remove();
    for (const node of clone.querySelectorAll("input, textarea, select")) {
      node.removeAttribute("value");
      if (node.tagName === "TEXTAREA") node.textContent = "";
      if (node.tagName === "SELECT") for (const option of node.querySelectorAll("option")) option.removeAttribute("selected");
    }
    const html = clone.outerHTML;
    if (new TextEncoder().encode(html).length > MAX_HTML) throw Error("This page is too large to save (8 MB maximum)");
    const targetElement = kind === "image" ? [...doc.images].find(e => e.currentSrc === target || e.src === target) : kind === "link" ? [...doc.links].find(e => e.href === target) : kind === "video" ? [...doc.querySelectorAll("video")].find(e => e.currentSrc === target || e.src === target) : null;
    const targetTitle = targetElement?.getAttribute("alt") || targetElement?.getAttribute("title") || (kind === "link" ? targetElement?.textContent : "");
    return { kind, url: target, pageUrl, title: (["link","image","video"].includes(kind) ? targetTitle?.trim() || target : doc.title || target).slice(0, 300), html, ...(anchor ? { anchor } : {}), ...(["page", "selection"].includes(kind) ? { icons: K.iconCandidates(doc) } : {}) };
  };
  if (typeof module !== "undefined") module.exports = K;
})(globalThis);
