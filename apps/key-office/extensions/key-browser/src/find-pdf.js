// The PDF an article page points to, by what pages commonly say about themselves: the
// scholarly meta tag (citation_pdf_url, the Highwire / Google Scholar convention), an alternate
// link of type PDF, or a link that plainly is the article's PDF. Publisher-specific rules are
// deliberately absent. `candidates` is pure (tested); `keyFindPdf` reads a document.
(function (root) {
  /** Ranked PDF addresses from what a page holds. `page`: { url, metas: [{name, content}],
   * links: [{rel, type, href}], anchors: [{href, text, download}] }. */
  function candidates(page) {
    const found = new Map();
    const add = (href, score) => {
      let url;
      try {
        url = new URL(href, page.url);
      } catch {
        return;
      }
      if (!/^https?:$/.test(url.protocol)) return;
      url.hash = "";
      const key = url.toString();
      if (key === page.url.split("#")[0]) return;
      if ((found.get(key) ?? 0) < score) found.set(key, score);
    };
    for (const meta of page.metas ?? []) if (/^citation_pdf_url$/i.test(meta.name ?? "") && meta.content) add(meta.content, 100);
    for (const link of page.links ?? []) if (/\balternate\b/i.test(link.rel ?? "") && /application\/pdf/i.test(link.type ?? "") && link.href) add(link.href, 90);
    for (const anchor of page.anchors ?? []) {
      const href = anchor.href ?? "";
      if (!href || /^(javascript|mailto|#)/i.test(href)) continue;
      const text = (anchor.text ?? "").replace(/\s+/g, " ").trim().toLowerCase();
      const path = href.split(/[?#]/)[0].toLowerCase();
      const saysPdf = /\bpdf\b/.test(text) && text.length < 60;
      const isPdf = /\.pdf$/.test(path) || /\/pdf(ft)?(\/|$)/.test(path);
      // Not the supplement, the citation export or another article's file.
      if (/suppl|supporting|citation|permissions|\bepub\b/.test(text) || /suppl|\/toc\//.test(path)) continue;
      if (isPdf && saysPdf) add(href, 70);
      else if (isPdf && anchor.download) add(href, 60);
      else if (isPdf && /download|full text|view/.test(text)) add(href, 50);
      else if (saysPdf && /download|view|full/.test(text)) add(href, 30);
    }
    return [...found.entries()].sort((a, b) => b[1] - a[1]).map(([url, score]) => ({ url, score }));
  }

  /** What the page in front of us is: its best PDF address, and whether it is asking the
   * person for something (a sign-in, a check) first. */
  function keyFindPdf(doc) {
    const all = (selector) => Array.from(doc.querySelectorAll(selector));
    const page = {
      url: doc.location.href,
      metas: all("meta[name]").map((m) => ({ name: m.getAttribute("name"), content: m.getAttribute("content") })),
      links: all("link[rel][href]").map((l) => ({ rel: l.getAttribute("rel"), type: l.getAttribute("type"), href: l.getAttribute("href") })),
      anchors: all("a[href]").slice(0, 4000).map((a) => ({ href: a.getAttribute("href"), text: a.textContent, download: a.hasAttribute("download") })),
    };
    const title = doc.title || "";
    const check = /^(just a moment|attention required|one more step|checking your browser|verifying you are human)/i.test(title) || !!doc.querySelector("#challenge-form, #challenge-stage, #cf-challenge-running, iframe[src*='challenges.cloudflare.com'], iframe[src*='hcaptcha.com'], iframe[src*='recaptcha'], #px-captcha");
    const signIn = !!doc.querySelector("input[type='password']");
    return { pdf: candidates(page)[0]?.url, check, signIn, title: title.slice(0, 120) };
  }

  root.keyPdfCandidates = candidates;
  root.keyFindPdf = keyFindPdf;
  if (typeof module !== "undefined") module.exports = { candidates, keyFindPdf };
})(typeof globalThis !== "undefined" ? globalThis : this);
