/* Shared extension UI model. No page HTML, credentials or library logic. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const links = root.KeyCitationLinks ?? (typeof module !== "undefined" ? require("./citation-links.ts") : null);
  K.cm6View = content => content?.cmTile?.root?.view ?? content?.cmView?.view ?? content?.cmView?.rootView?.view;
  K.citationHref = citation => { if (!links) throw Error("The citation link module is unavailable; reload the page"); return links.citationHref(citation); };
  K.citationWritten = citation => { if (!links) throw Error("The citation link module is unavailable; reload the page"); return links.citationWritten(citation); };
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
  /** A site pattern for the floating button's lists: "nature.com" (and its subdomains),
   * "*.ac.uk", or a host with a path prefix ("example.org/journals"). Lower case, no scheme. */
  K.sitePattern = function (raw) {
    let value = String(raw ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
    if (!value || value.length > 200) return "";
    const [host, ...path] = value.split("/");
    if (!/^(\*\.)?([a-z0-9-]+\.)*[a-z0-9-]+$/.test(host) || (!host.includes(".") && host !== "localhost")) return "";
    return [host, ...path].join("/");
  };
  K.siteMatches = function (pattern, url) {
    let u; try { u = new URL(url); } catch { return false; }
    const [host, ...path] = pattern.split("/"), bare = host.replace(/^\*\./, ""), here = u.hostname.replace(/^www\./, "");
    const hostOk = here === bare || here.endsWith(`.${bare}`);
    return hostOk && (!path.length || u.pathname.startsWith(`/${path.join("/")}`));
  };
  K.pillCategories = ["academic", "preprint", "book", "video", "news", "editors"];
  K.settings = function (value = {}) {
    const list = raw => [...new Set((Array.isArray(raw) ? raw : []).map(K.sitePattern).filter(Boolean))].slice(0, 200);
    const categories = {};
    const given = value?.pill?.categories ?? {};
    for (const c of K.pillCategories) categories[c] = typeof given[c] === "boolean" ? given[c] : c !== "news";
    // The editors category is the in-page quote button beside editors: one setting, two names.
    if (typeof value?.floatingButton === "boolean" && typeof given.editors !== "boolean") categories.editors = value.floatingButton;
    const target = value?.defaultTarget;
    return { theme: ["light", "dark", "system"].includes(value?.theme) ? value.theme : "system",
      plainFormat: ["latex", "markdown", "pandoc"].includes(value?.plainFormat) ? value.plainFormat : "markdown",
      citeCommand: ["cite", "citep", "citet", "parencite", "textcite", "autocite"].includes(value?.citeCommand) ? value.citeCommand : "cite",
      floatingButton: categories.editors,
      fullText: value?.fullText !== false,
      transcript: value?.transcript !== false,
      saveTo: value?.saveTo === "readingList" ? "readingList" : "library",
      ...(target && typeof target.workspaceId === "string" && target.workspaceId.length <= 200 ? { defaultTarget: { workspaceId: target.workspaceId, ...(typeof target.collectionId === "string" && target.collectionId.length <= 200 ? { collectionId: target.collectionId } : {}) } } : {}),
      pill: { enabled: value?.pill?.enabled !== false, categories, allow: list(value?.pill?.allow), block: list(value?.pill?.block) },
      docsClientId: typeof value?.docsClientId === "string" && /^[\w-]{6,120}\.apps\.googleusercontent\.com$/.test(value.docsClientId.trim()) ? value.docsClientId.trim() : "" };
  };
  /**
   * Whether the floating button may show on a page of a category: never when it is off or the
   * site is on the block list; always on the allow list; else when its category is on.
   */
  K.pillAllowed = function (settings, url, category) {
    const pill = K.settings(settings).pill;
    if (!pill.enabled) return { show: false, reason: "off" };
    if (pill.block.some(p => K.siteMatches(p, url))) return { show: false, reason: "blocked" };
    if (pill.allow.some(p => K.siteMatches(p, url))) return { show: !!category, reason: "allowed" };
    if (!category || !pill.categories[category]) return { show: false, reason: "category" };
    return { show: true, reason: "category" };
  };
  K.recentClips = function (clips) {
    return (Array.isArray(clips) ? clips : []).filter(c => c && typeof c.id === "string" && typeof c.title === "string")
      .slice(0, 20).map(c => ({ id: c.id.slice(0, 200), title: c.title.slice(0, 300), savedAt: Number.isFinite(c.savedAt) ? c.savedAt : 0 }));
  };
  // A scanned citation's handle: its place in document order plus a hash of its text and link,
  // so a handle from an older scan never reveals or rewrites a different citation.
  const hash = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); };
  K.citationId = (index, c) => `c${index}-${c.from ?? ""}-${hash(`${c.text}\u0000${c.href ?? ""}`)}`;
  // The plugin theme Key shows (K10): its colour tokens only, checked again here, as the four
  // blocks Key's own windows use. Never fonts, never anything but custom properties.
  const THEME_NAME = /^kx-[a-z0-9-]+$/, THEME_VALUE = /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla|oklch|oklab)\([0-9a-z.%\/, -]{1,80}\)|transparent)$/i;
  K.themeCss = theme => {
    const block = colors => Object.entries(colors && typeof colors === "object" ? colors : {}).filter(([k, v]) => THEME_NAME.test(k) && !k.startsWith("kx-font") && typeof v === "string" && THEME_VALUE.test(v)).slice(0, 120).map(([k, v]) => `--${k}: ${v};`).join(" ");
    const light = block(theme?.colors?.light), dark = block(theme?.colors?.dark);
    return [light && `:root:root[data-theme="light"] { ${light} } @media (prefers-color-scheme: light) { :root:root:not([data-theme="dark"]) { ${light} } }`,
      dark && `:root:root[data-theme="dark"] { ${dark} } @media (prefers-color-scheme: dark) { :root:root:not([data-theme="light"]) { ${dark} } }`].filter(Boolean).join("\n");
  };
  /** Applies (or clears) the theme's colours on an extension page. */
  K.applyTheme = (doc, css) => {
    if (!doc?.adoptedStyleSheets || typeof CSSStyleSheet === "undefined") return;
    const sheet = doc.__keyTheme ??= new CSSStyleSheet();
    if (sheet.__css === css) return;
    sheet.replaceSync(css || ""); sheet.__css = css;
    if (!doc.adoptedStyleSheets.includes(sheet)) doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
  };
  K.connectionLabel = state => !state.paired ? "Not paired" : state.connected ? "Connected to Key" : "Key not connected";
  if (typeof module !== "undefined") module.exports = K;
})(globalThis);
