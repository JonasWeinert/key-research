// Review outputs from Key's outbox (the bridge's `GET /outbox`): each is a block (HTML, text,
// LaTeX or TikZ, an image) with hints of where it goes. The worker takes them when Key says
// there is something (a `{ kind: "outbox" }` answer to its standing request), puts each into
// the document it is meant for with the document API's `block` operation, and acknowledges it
// (`POST /outbox/<id>`). Nothing is pushed into a page: the person's open document is used.
// `pickTab` is pure (tested); `deliverOutbox` drives a worker's tabs.
(function (root) {
  const K = root.KeyBrowser ??= {};
  const strip = (url) => { try { const u = new URL(url); u.hash = ""; return u.href; } catch { return ""; } };
  const EDITORS = {
    overleaf: (url) => /^https:\/\/([a-z0-9-]+\.)?overleaf\.com\/project\/[^/]+/i.test(url),
    googleDocs: (url) => /^https:\/\/docs\.google\.com\/document\/d\//i.test(url),
  };
  /** The tab an output goes to: the address it names, else the active tab when it is the
   *  editor named (or any web page for a generic one), else the editor's most recent tab. */
  K.pickTab = function (tabs, target = {}) {
    const web = tabs.filter((t) => /^https?:\/\//i.test(t.url ?? ""));
    if (target.url) return web.find((t) => strip(t.url) === strip(target.url));
    const fits = EDITORS[target.editor] ?? (() => true);
    const active = web.find((t) => t.active && fits(t.url));
    if (active) return active;
    return web.filter((t) => fits(t.url) && EDITORS[target.editor]).sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
  };
  /** Takes the waiting outputs and delivers each; `ask(tab, op, args)` runs a document-API
   *  operation in the tab's editor frame and answers its normalized response. */
  K.deliverOutbox = async function ({ key, tabs, ask }) {
    const response = await key("/outbox");
    if (!response.ok) return 0;
    const { items = [] } = await response.json();
    for (const item of items) {
      let told;
      try {
        const tab = K.pickTab(await tabs(), item.target ?? {});
        if (!tab) throw Error("Open the document in the browser, then send the output again");
        const answer = await ask(tab, "block", { block: item.block });
        told = answer?.ok ? { ok: true, detail: answer.notice ?? "" } : { ok: false, detail: answer?.error ?? "The page did not take the output" };
      } catch (error) {
        told = { ok: false, detail: String(error?.message ?? error) };
      }
      await key(`/outbox/${encodeURIComponent(item.id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(told) }).catch(() => undefined);
    }
    return items.length;
  };
  if (typeof module !== "undefined") module.exports = K;
})(globalThis);
