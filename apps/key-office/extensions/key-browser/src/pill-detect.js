/* What kind of page this is, for the floating button, from the page's address and its own
 * metadata tags only (no page text, nothing sent anywhere). `confident` is false when the tags
 * are not enough: the worker may then ask Key's Rust preview, but only for kinds the person turned
 * on. Pure over a small description of the page, so it is tested without a browser. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const PREPRINT_HOSTS = /(^|\.)(arxiv\.org|biorxiv\.org|medrxiv\.org|ssrn\.com|osf\.io|psyarxiv\.com|socarxiv\.org|chemrxiv\.org|preprints\.org|researchsquare\.com|zenodo\.org)$/;
  const VIDEO_PATHS = [[/(^|\.)youtube\.com$/, /^\/(watch|shorts\/|live\/)/], [/^youtu\.be$/, /^\/./], [/(^|\.)vimeo\.com$/, /\/\d{5,}/], [/(^|\.)ted\.com$/, /^\/talks\//]];
  /** The facts the detector reads, gathered from a live document. */
  K.pageFacts = function (doc) {
    const metas = {};
    for (const m of doc.querySelectorAll('meta[name], meta[property]')) {
      const key = (m.getAttribute('name') || m.getAttribute('property') || '').toLowerCase();
      if (!/^(citation_|dc\.|og:|article:|prism\.|bepress_citation_)/.test(key)) continue;
      (metas[key] ??= []).push((m.getAttribute('content') || '').slice(0, 300));
      if (Object.keys(metas).length > 200) break;
    }
    const types = [];
    for (const s of [...doc.querySelectorAll('script[type="application/ld+json"]')].slice(0, 20)) {
      try { const walk = v => { if (Array.isArray(v)) return v.forEach(walk); if (!v || typeof v !== 'object') return; const t = v['@type']; for (const x of [].concat(t ?? [])) if (typeof x === 'string') types.push(x); if (v['@graph']) walk(v['@graph']); }; walk(JSON.parse(s.textContent)); } catch { /* not JSON */ }
    }
    return { url: doc.location.href, contentType: doc.contentType, metas, types: [...new Set(types)].slice(0, 40), video: !!doc.querySelector('video') };
  };
  /** { category, confident, maybe } from facts. `maybe`: the kinds Key's preview could settle on. */
  K.detectPage = function (facts) {
    let u; try { u = new URL(facts.url); } catch { return { confident: true }; }
    if (!/^https?:$/.test(u.protocol)) return { confident: true };
    const host = u.hostname.replace(/^www\./, ''), meta = k => facts.metas?.[k]?.[0] ?? '', has = k => !!meta(k), types = facts.types ?? [];
    if (host === 'docs.google.com' && u.pathname.startsWith('/document/') || /(^|\.)overleaf\.com$/.test(host) && u.pathname.startsWith('/project/')) return { category: 'editors', confident: true };
    if (VIDEO_PATHS.some(([h, p]) => h.test(host) && p.test(u.pathname)) || types.includes('VideoObject') || /^video\./.test(meta('og:type'))) return { category: 'video', confident: true };
    if (/\.pdf$/i.test(u.pathname) || facts.contentType === 'application/pdf') return { category: 'academic', confident: false, maybe: ['academic', 'preprint', 'book'] };
    if (PREPRINT_HOSTS.test(host) && (has('citation_title') || /^\/(abs|html|content|preprint|record|records)\b/.test(u.pathname))) return { category: 'preprint', confident: true };
    if (has('citation_title') || has('bepress_citation_title') || types.some(t => /^(ScholarlyArticle|MedicalScholarlyArticle|Thesis|Report|Chapter)$/.test(t))) {
      if (has('citation_journal_title') || has('citation_conference_title') || has('prism.publicationname') || types.includes('ScholarlyArticle')) return { category: 'academic', confident: true };
      if (has('citation_book_title') || has('citation_isbn') || types.includes('Book') || types.includes('Chapter')) return { category: 'book', confident: true };
      if (has('citation_dissertation_institution') || has('citation_technical_report_institution') || types.includes('Thesis') || types.includes('Report')) return { category: 'academic', confident: true };
      return { category: 'academic', confident: false, maybe: ['academic', 'preprint', 'book'] };
    }
    if (types.includes('Book') || meta('og:type') === 'book') return { category: 'book', confident: true };
    if (types.some(t => /^(NewsArticle|ReportageNewsArticle|AnalysisNewsArticle|OpinionNewsArticle|LiveBlogPosting)$/.test(t))) return { category: 'news', confident: true };
    if (meta('og:type') === 'article' && has('article:published_time')) return { category: 'news', confident: false, maybe: ['news', 'academic'] };
    if (has('dc.identifier') && /10\.\d{4,9}\//.test(meta('dc.identifier'))) return { category: 'academic', confident: false, maybe: ['academic', 'book'] };
    // Nothing Key can help with by the tags alone; a plain video element is still a video.
    if (facts.video) return { category: 'video', confident: false, maybe: ['video'] };
    return { confident: true };
  };
  /** The kind Key's preview settled on, from its item type. */
  K.categoryOfType = type => ({ journalArticle: 'academic', article: 'academic', conferencePaper: 'academic', report: 'academic', thesis: 'academic', manuscript: 'academic', preprint: 'preprint', book: 'book', bookSection: 'book', videoRecording: 'video', newspaperArticle: 'news', blogPost: 'news' })[type];
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
