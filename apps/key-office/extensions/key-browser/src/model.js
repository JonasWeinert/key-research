/* Shared extension UI model. No page HTML, credentials or library logic. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  K.pageCapabilities = function (tab = {}) {
    let url;
    try { url = new URL(tab.url); } catch { /* privileged / blank page */ }
    const web = url && ["http:", "https:"].includes(url.protocol);
    const pdf = !!web && /\.pdf$/i.test(url.pathname);
    return { url: web ? url.href : "", title: String(tab.title ?? "Untitled page").slice(0, 300),
      canClip: !!web, kind: pdf ? "pdf" : "page",
      detail: web ? (pdf ? "Save this PDF to your library" : "Save this page or a text selection") : "Open a web page to save it to Key" };
  };
  K.connectionLabel = state => !state.paired ? "Not paired" : state.connected ? "Connected to Key" : "Key is not running";
  if (typeof module !== "undefined") module.exports = K;
})(globalThis);
