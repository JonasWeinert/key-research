// The PDF an article page points to, by what pages say about themselves in ordinary markup:
// the scholarly meta tag (citation_pdf_url, the Highwire / Google Scholar convention), a
// refresh that sends the page on to a PDF, an alternate link of type PDF, a PDF the page
// shows inside itself (object, embed, frame), an address kept in a data attribute of a PDF
// control, or a link that plainly is the article's PDF. A page that names another article
// (citation_doi) than the one asked for gives nothing. Nothing here is written for one
// publisher. `candidates` is pure (tested); `keyFindPdf` reads a document.
(function (root) {
  const bareDoi = (value) => String(value ?? "").trim().replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, "").toLowerCase();
  const pdfish = (href) => {
    const path = String(href).split(/[?#]/)[0].toLowerCase();
    return /\.pdf$/.test(path) || /\/e?pdf(ft|direct|plus)?(\/|$)/.test(path) || /getpdf|article-pdf/.test(path);
  };

  /** Ranked PDF addresses from what a page holds. `page`: { url, doi (the article asked for),
   * metas: [{name, content, httpEquiv}], links: [{rel, type, href}], anchors: [{href, text,
   * download}], embeds: [{type, src}], data: [{value, text}] }. */
  function candidates(page) {
    const found = new Map();
    // The page says which article it is, and it is another one: none of its PDFs is ours.
    const wanted = bareDoi(page.doi);
    const named = (page.metas ?? []).filter((m) => /^citation_doi$/i.test(m.name ?? "") && m.content).map((m) => bareDoi(m.content));
    if (wanted && named.length && !named.includes(wanted)) return [];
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
    // A stop on the way to the file: the page sends the browser on by itself.
    for (const meta of page.metas ?? []) {
      if (!/^refresh$/i.test(meta.httpEquiv ?? "")) continue;
      const target = /^\s*\d*\s*[;,]\s*(?:url\s*=\s*)?["']?([^"']+)["']?\s*$/i.exec(meta.content ?? "")?.[1];
      if (target && pdfish(target)) add(target, 95);
    }
    // The PDF shown inside the page.
    for (const embed of page.embeds ?? []) {
      if (!embed.src) continue;
      if (/application\/pdf/i.test(embed.type ?? "")) add(embed.src, 85);
      else if (pdfish(embed.src)) add(embed.src, 65);
    }
    // A control that keeps the PDF's address beside itself instead of in its link.
    for (const item of page.data ?? []) {
      const text = (item.text ?? "").replace(/\s+/g, " ").trim().toLowerCase();
      if (!item.value || /suppl|supporting|citation/.test(`${item.value} ${text}`.toLowerCase())) continue;
      if (pdfish(item.value) && /\bpdf\b/.test(text) && text.length < 60) add(item.value, 60);
    }
    for (const link of page.links ?? []) if (/\balternate\b/i.test(link.rel ?? "") && /application\/pdf/i.test(link.type ?? "") && link.href) add(link.href, 90);
    for (const anchor of page.anchors ?? []) {
      const href = anchor.href ?? "";
      if (!href || /^(javascript|mailto|#)/i.test(href)) continue;
      const text = (anchor.text ?? "").replace(/\s+/g, " ").trim().toLowerCase();
      const path = href.split(/[?#]/)[0].toLowerCase();
      const saysPdf = /\bpdf\b/.test(text) && text.length < 60;
      const isPdf = pdfish(path);
      // Not the supplement, the citation export or another article's file.
      if (/suppl|supporting|citation|permissions|\bepub\b/.test(text) || /suppl|\/toc\//.test(path)) continue;
      if (isPdf && saysPdf) add(href, 70);
      else if (isPdf && anchor.download) add(href, 60);
      else if (isPdf && /download|full text|view/.test(text)) add(href, 50);
      else if (saysPdf && /download|view|full/.test(text)) add(href, 30);
    }
    return [...found.entries()].sort((a, b) => b[1] - a[1]).map(([url, score]) => ({ url, score }));
  }

  // Sign-in pages by their address: identity providers' own hosts, and the paths sign-in,
  // single sign-on and SAML steps take on any host. An account picker or a "continue with
  // your institution" step shows no password field, so the field alone misses them.
  const SIGN_IN_HOSTS = /(^|\.)(login\.microsoftonline\.com|login\.live\.com|login\.windows\.net|accounts\.google\.com|(my|login|connect)\.openathens\.net|wayf\.[^.]+\..+|service\.seamlessaccess\.org|[^.]+\.okta\.com|[^.]+\.auth0\.com|[^.]+\.onelogin\.com)$/i;
  const SIGN_IN_HOST_START = /^(login|signin|sso|idp|shibboleth|shib|auth|cas|adfs|weblogin|wayf|federation|fed)\d*[.-]/i;
  const SIGN_IN_PATH = /(^|\/)(login|log-in|signin|sign-in|sign_in|logon|sso|saml2?|shibboleth(\.sso)?|idp|cas|adfs|authn?|oauth2?|wayf|discovery|institutional-login|institution-login|institutionlogin|shibauth|ssostart|showlogin|login-options)(\/|$|\.|\?)|\/profile\/saml2\//i;
  function signInAddress(href) {
    let url;
    try {
      url = new URL(href);
    } catch {
      return false;
    }
    const host = url.hostname.toLowerCase();
    if (SIGN_IN_HOSTS.test(host) || SIGN_IN_HOST_START.test(host)) return true;
    // A library proxy's own login (EZproxy's /login, OpenAthens' redirector) only hands on.
    if (/^\/login$/i.test(url.pathname) && /[?&]q?url=/i.test(url.search)) return false;
    return SIGN_IN_PATH.test(url.pathname.toLowerCase());
  }

  /** What the page in front of us is: its best PDF address, and whether it is asking the
   * person for something (a sign-in, a check) first. */
  function keyFindPdf(doc, doi) {
    const all = (selector) => Array.from(doc.querySelectorAll(selector));
    const page = {
      url: doc.location.href,
      doi,
      metas: all("meta[name], meta[http-equiv]").map((m) => ({ name: m.getAttribute("name"), content: m.getAttribute("content"), httpEquiv: m.getAttribute("http-equiv") })),
      embeds: all("object[data], embed[src], iframe[src]").map((e) => ({ type: e.getAttribute("type"), src: e.getAttribute("data") ?? e.getAttribute("src") })),
      data: all("[data-article-url], [data-pdf-url], [data-pdf], [data-href], [data-url]")
        .slice(0, 400)
        .map((e) => ({ value: e.getAttribute("data-article-url") ?? e.getAttribute("data-pdf-url") ?? e.getAttribute("data-pdf") ?? e.getAttribute("data-href") ?? e.getAttribute("data-url"), text: e.textContent })),
      links: all("link[rel][href]").map((l) => ({ rel: l.getAttribute("rel"), type: l.getAttribute("type"), href: l.getAttribute("href") })),
      anchors: all("a[href]").slice(0, 4000).map((a) => ({ href: a.getAttribute("href"), text: a.textContent, download: a.hasAttribute("download") })),
    };
    const title = doc.title || "";
    const check = /^(just a moment|attention required|one more step|checking your browser|verifying you are human)/i.test(title) || !!doc.querySelector("#challenge-form, #challenge-stage, #cf-challenge-running, iframe[src*='challenges.cloudflare.com'], iframe[src*='hcaptcha.com'], iframe[src*='recaptcha'], #px-captcha");
    const signIn = !!doc.querySelector("input[type='password']");
    // By its address alone: often a step the tab only passes through when the person is
    // signed in already, so the caller lets it settle before believing it.
    const signInPage = signInAddress(doc.location.href);
    return { pdf: candidates(page)[0]?.url, check, signIn, signInPage, title: title.slice(0, 120) };
  }

  root.keyPdfCandidates = candidates;
  root.keyFindPdf = keyFindPdf;
  if (typeof module !== "undefined") module.exports = { candidates, keyFindPdf, signInAddress };
})(typeof globalThis !== "undefined" ? globalThis : this);
