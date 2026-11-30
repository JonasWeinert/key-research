/* Shared extension UI model. No page HTML, credentials or library logic. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const links = root.KeyCitationLinks ?? (typeof module !== "undefined" ? require("./citation-links.ts") : null);
  K.cm6View = content => content?.cmTile?.root?.view ?? content?.cmView?.view ?? content?.cmView?.rootView?.view;
  K.citationHref = citation => { if (!links) throw Error("The citation link module is unavailable; reload the page"); return links.citationHref(citation); };
  K.pageCapabilities = function (tab = {}) {
    let url;
    try { url = new URL(tab.url); } catch { /* privileged / blank page */ }
    const web = url && ["http:", "https:"].includes(url.protocol);
    const pdf = !!web && /\.pdf$/i.test(url.pathname);
    return { url: web ? url.href : "", title: String(tab.title ?? "Untitled page").slice(0, 300),
      canClip: !!web, kind: pdf ? "pdf" : "page",
      detail: web ? (pdf ? "Save this PDF to your library" : "Save this page to your library") : "Open a web page to save it to Key" };
  };
  K.overleafProject = function (url) { try { const u = new URL(url); return (u.hostname === "overleaf.com" || u.hostname.endsWith(".overleaf.com")) && /^\/project\/[^/]+/.test(u.pathname) ? u.origin + u.pathname.match(/^\/project\/[^/]+/)[0] : ""; } catch { return ""; } };
  K.docsDocument = function (url) { try { const u = new URL(url); return u.hostname === "docs.google.com" && u.pathname.startsWith("/document/"); } catch { return false; } };
  K.settings = function (value = {}) {
    return { theme: ["light", "dark", "system"].includes(value?.theme) ? value.theme : "system",
      plainFormat: ["latex", "markdown", "pandoc"].includes(value?.plainFormat) ? value.plainFormat : "markdown",
      citeCommand: ["cite", "citep", "citet", "parencite", "textcite", "autocite"].includes(value?.citeCommand) ? value.citeCommand : "cite",
      floatingButton: value?.floatingButton !== false,
      fullText: value?.fullText !== false,
      transcript: value?.transcript !== false,
      saveTo: value?.saveTo === "readingList" ? "readingList" : "library",
      docsClientId: typeof value?.docsClientId === "string" && /^[\w-]{6,120}\.apps\.googleusercontent\.com$/.test(value.docsClientId.trim()) ? value.docsClientId.trim() : "" };
  };
  K.recentClips = function (clips) {
    return (Array.isArray(clips) ? clips : []).filter(c => c && typeof c.id === "string" && typeof c.title === "string")
      .slice(0, 20).map(c => ({ id: c.id.slice(0, 200), title: c.title.slice(0, 300), savedAt: Number.isFinite(c.savedAt) ? c.savedAt : 0 }));
  };
  // A scanned citation's handle: its place in document order plus a hash of its text and link,
  // so a handle from an older scan never reveals or rewrites a different citation.
  const hash = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); };
  K.citationId = (index, c) => `c${index}-${c.from ?? ""}-${hash(`${c.text}\u0000${c.href ?? ""}`)}`;
  K.connectionLabel = state => !state.paired ? "Not paired" : state.connected ? "Connected to Key" : "Key is not running";
  if (typeof module !== "undefined") module.exports = K;
})(globalThis);
