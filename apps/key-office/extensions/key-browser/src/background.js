// The Key browser extension's worker, one source for Chromium and Firefox. See README.md.
//
// A job from Key is an article's address. It opens in a background tab inside a collapsed "Key"
// tab group. A PDF answer is handed to Key and the tab closed. An article page is searched for
// its PDF (find-pdf.js) and the tab sent on to it, twice at most; a page that shows none gets
// a moment to move on or finish by itself, whoever the publisher; one that still points to none
// is sent on, once, to the PDF's own address when Key knows it (`job.pdf`, on the site the tab
// is on). The article's page goes to Key as it stands (its HTML), so that Key can keep it as
// the source's page when no PDF comes. A page that asks the person
// for a sign-in or a check is reported and left open for them; the extension answers neither.
// A job marked `stay` (the person asked for this one article) also waits on a page that shows
// no PDF by itself: Key tells the person, who clicks through to it in the tab; a PDF reached
// there, or in a tab opened from there, is the job's.
// While a tab waits for the person, a small card on the page says what Key needs there
// (`guide`): it covers nothing they have to reach and can be hidden.
// State lives in session storage: Chromium stops the worker between events.
if (typeof importScripts === "function") importScripts("registry.js", "model.js", "commands.js", "panel-routing.js", "panel-protocol.js", "save-model.js", "pdf-bytes.js", "docs-oauth.js");
const api = globalThis.browser ?? globalThis.chrome;
const FIREFOX = typeof api.webRequest.filterResponseData === "function";
const NAME = FIREFOX ? "firefox" : "chrome";
const KEY = "http://127.0.0.1:47615";
const VERSION = api.runtime.getManifest().version;
const panel = KeyBrowser.installPanel(api);
// Keep the pairing secret in trusted extension contexts (Chromium MV3).
void api.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" }).catch(() => undefined);
/** How long a page that shows no PDF is left to move on, or to finish, by itself. */
const SETTLE_MS = 4000;

// ── Key, and the token that pairs this browser with it ──
const token = async () => (await api.storage.local.get("token")).token;
async function key(path, init = {}) {
  const secret = await token();
  if (!secret) throw Error("not paired");
  return fetch(`${KEY}${path}`, { cache: "no-store", ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${secret}` } });
}
const report = (id, status, detail = "") => key(`/status/${id}`, { method: "POST", body: JSON.stringify({ status, detail }) }).catch(() => undefined);

api.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.keyContent === true) {
    if (sender.id !== api.runtime.id || !Number.isInteger(sender.tab?.id) || !/^https?:\/\//.test(sender.url ?? "")) return undefined;
    void contentRequest(message, sender).then(respond, error => respond({ ok: false, error: String(error.message ?? error) }));
    return true;
  }
  if (typeof message?.keyUi === "string") {
    if (sender.id !== api.runtime.id || !sender.url?.startsWith(api.runtime.getURL(""))) return undefined;
    void uiRequest(message).then(respond, error => respond({ ok: false, error: String(error.message ?? error) }));
    return true;
  }
  // Only Key's own pairing page (pair.js runs nowhere else).
  if (typeof message?.keyPair !== "string" || !/^http:\/\/127\.0\.0\.1:47615\/pair\//.test(sender.url ?? "")) return undefined;
  api.storage.local.set({ token: message.keyPair }).then(() => {
    respond(true);
    void poll();
  });
  return true;
});

async function captureTab(tabId, intent = {}) {
  if (!Number.isInteger(tabId)) throw Error("Choose a browser tab");
  if (api.scripting) {
    await api.scripting.executeScript({ target: { tabId }, files: ["capture.js"] });
    return (await api.scripting.executeScript({ target: { tabId }, func: (intent) => globalThis.KeyBrowser.capture(document, intent), args: [intent] }))[0]?.result;
  }
  await api.tabs.executeScript(tabId, { file: "capture.js" });
  return (await api.tabs.executeScript(tabId, { code: `KeyBrowser.capture(document, ${JSON.stringify(intent)})` }))[0];
}
async function clipTab(tabId, intent = {}) {
  const tab = await api.tabs.get(tabId);
  let response, title = tab.title || "Browser source";
  if (intent.kind === "pdf" || (!intent.kind && KeyBrowser.pageCapabilities(tab).kind === "pdf")) {
    const url = KeyBrowser.pageCapabilities(tab).url;
    if (!url) throw Error("Choose a web PDF to save");
    const fetched = await fetch(url, { credentials: "include" });
    const blob = await KeyBrowser.readPdf(fetched);
    const params = new URLSearchParams({ url, ...(intent.workspaceId ? { workspaceId: intent.workspaceId } : {}) });
    response = await key(`/clip-pdf?${params}`, { method: "POST", headers: { "content-type": "application/pdf" }, body: blob });
  } else {
    const capture = await captureTab(tabId, intent);
    if (!capture) throw Error("Could not read this page");
    title = capture.title;
    response = await key("/clip", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...capture, workspaceId: intent.workspaceId }) });
  }
  const result = await response.json();
  if (!response.ok) throw Error(result.error ?? "Key could not save this source");
  const { recent } = await api.storage.local.get("recent");
  const saved = { id: result.id, title: result.title || title, savedAt: Date.now() };
  await api.storage.local.set({ recent: KeyBrowser.recentClips([saved, ...KeyBrowser.recentClips(recent).filter(c => c.id !== saved.id)]) });
  return { ok: true, ...saved };
}
async function contentRequest(message, sender) {
  if (message.action === "editorContext") return panel.editor({ ...sender.tab, url: sender.tab.url ?? sender.url }, sender.frameId ?? 0, message.context);
  if (message.action === "panel") return panel.open({ ...sender.tab, url: sender.tab.url ?? sender.url }, message.view, message.intent, sender.frameId ?? 0);
  if (message.action === "state") {
    const { settings } = await api.storage.local.get("settings");
    const { overleafBibliographies = {} } = await api.storage.local.get("overleafBibliographies");
    return { settings: KeyBrowser.settings(settings), bibliography: overleafBibliographies[KeyBrowser.overleafProject(sender.url)] };
  }
  if (message.action === "docsExport") return docsExport(message, sender);
  if (message.action === "docsApi") return docsApi(message, sender);
  if (message.action === "documentEvent") { void api.runtime.sendMessage({ keyDocumentEvent: message.keyDocumentEvent === "confirmed" ? "confirmed" : "unconfirmed", op: String(message.op ?? "").slice(0, 40), tabId: sender.tab.id })?.catch?.(() => {}); return { ok: true }; }
  if (message.action !== "editor" || !["save", "insert", "bibliography", "cancel", "scan", "reveal", "refresh", "bibOpen", "detect"].includes(message.operation)) throw Error("Unknown content action");
  if (!api.scripting) throw Error("Advanced editor insertion currently needs Chromium");
  const target = { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] };
  if (["save", "scan", "bibOpen", "detect"].includes(message.operation)) {
    const [probe] = await api.scripting.executeScript({ target, world: "MAIN", func: () => typeof globalThis.KeyBrowser?.adapterOperation === "function" });
    if (!probe?.result) await api.scripting.executeScript({ target, world: "MAIN", files: ["citation-links.js", "model.js", "editor.js", "overleaf.js", "google-docs.js", "adapters.js", "document-scan.js"] });
  }
  const execute = async (operation, args) => {
    // An exception thrown in the page is not passed back by executeScript: carry it as data.
    const [answer] = await api.scripting.executeScript({ target, world: "MAIN", func: (operation, args) => Promise.resolve().then(() => globalThis.KeyBrowser.adapterOperation(operation, args)).then(result => ({ result }), error => ({ error: String(error?.message ?? error) })), args: [operation, args ?? {}] });
    if (answer?.result?.error) throw Error(answer.result.error);
    if (!answer?.result?.result) throw Error("The page editor did not answer");
    return answer.result.result;
  };
  let answer = await execute(message.operation, message.args);
  if (answer.pendingBibliography) {
    try {
      const response = await key("/bibtex", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ existing: answer.existing, incoming: answer.incoming, workspaceId: message.args?.citation?.workspace?.id }) });
      const result = await response.json(); if (!response.ok || typeof result.text !== "string") throw Error(result.error || "Key could not update the bibliography");
      answer = await execute("bibliography", { handle: answer.handle ?? message.args.handle, text: result.text });
    } catch (error) { answer = await execute("bibliography", { handle: answer.handle ?? message.args.handle, error: error.message }); }
  }
  if (message.operation === "insert" && message.args?.settings?.bibliography) {
    const project = KeyBrowser.overleafProject(sender.url);
    if (project && typeof message.args.settings.bibliography === "string" && message.args.settings.bibliography.length <= 512) {
      const { overleafBibliographies = {} } = await api.storage.local.get("overleafBibliographies");
      const entries = Object.entries(overleafBibliographies).filter(([key]) => key !== project).slice(-99);
      await api.storage.local.set({ overleafBibliographies: Object.fromEntries([...entries, [project, message.args.settings.bibliography]]) });
    }
  }
  return answer;
}
// Google Docs export, repeated from the worker when Docs redirects it off the page's origin.
async function docsExport(message, sender) {
  const page = new URL(sender.url), wanted = new URL(String(message.url));
  const id = /\/d\/([\w-]{10,200})/.exec(page.pathname)?.[1];
  if (page.hostname !== "docs.google.com" || wanted.origin !== page.origin || !id || !/^\/document\/(u\/\d+\/)?d\/[\w-]{10,200}\/export$/.test(wanted.pathname) || !wanted.pathname.includes(`/d/${id}/`) || wanted.search !== "?format=html") throw Error("Only this document's export can be read");
  const response = await fetch(wanted.href, { credentials: "include", cache: "no-store" });
  if (!response.ok) throw Error(`Docs export answered ${response.status}`);
  const length = Number(response.headers.get("content-length") ?? 0); if (length > 40 * 1024 * 1024) throw Error("The document is too large to read");
  return { ok: true, html: await response.text() };
}
async function docsApi(message, sender) {
  const { settings } = await api.storage.local.get("settings");
  const docId = /\/d\/([\w-]{10,200})/.exec(new URL(sender.url).pathname)?.[1];
  if (!KeyBrowser.docsDocument(sender.url) || !docId) throw Error("This is not a Google Docs document");
  const options = { clientId: KeyBrowser.settings(settings).docsClientId, docId };
  if (Array.isArray(message.refresh)) return KeyBrowser.docsApiRefresh(api, { ...options, refresh: message.refresh.slice(0, 5000) });
  return KeyBrowser.docsApiUpdate(api, { ...options, bibliography: message.bibliography });
}
async function uiRequest(message) {
  if (message.keyUi === "page") {
    // One request from the panel to the page's editor, in the frame that reported the cursor.
    const tab = await api.tabs.get(message.tabId), expected = new URL(message.url), current = new URL(tab.url); expected.hash = ""; current.hash = "";
    if (expected.href !== current.href) throw Error("The document changed. Click in it again, then retry.");
    const request = KeyBrowser.panelProtocol.request(message.op, message.args);
    let context = await panel.state(tab.id);
    const ask = (body, frameId) => api.tabs.sendMessage(tab.id, body, { frameId }).catch(() => undefined);
    if (!context.editor && message.op !== "scan") {
      const captured = KeyBrowser.panelProtocol.normalizeResponse("capture", await ask(KeyBrowser.panelProtocol.request("capture"), context.frameId ?? 0));
      if (!captured.ok) throw Error(captured.error === "The page did not answer. Reload it, then try again." ? "Click in your document where the citation goes, then try again." : captured.error);
      context = await panel.state(tab.id);
    }
    const answer = KeyBrowser.panelProtocol.normalizeResponse(message.op, await ask(request, context.editor?.frameId ?? context.frameId ?? 0));
    if (!answer.ok) throw Error(answer.error);
    return answer;
  }
  if (message.keyUi === "document") {
    const response = await key("/document", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...message.document, workspaceId: message.workspaceId, ...(message.style ? { style: message.style } : {}), ...(message.locale ? { locale: message.locale } : {}) }) });
    const result = await response.json();
    if (!response.ok) throw Error(result.error ?? "Key could not read this document’s citations");
    return result;
  }
  if (message.keyUi === "documentSettings") {
    const tab = await api.tabs.get(message.tabId), key = KeyBrowser.documentKey(tab.url);
    if (!key || key !== KeyBrowser.documentKey(message.url)) throw Error("The document changed. Open its panel again.");
    const { documentSettings = {} } = await api.storage.local.get("documentSettings");
    const value = KeyBrowser.documentSettings(message.settings);
    const entries = Object.entries(documentSettings).filter(([k]) => k !== key).slice(-199);
    await api.storage.local.set({ documentSettings: Object.fromEntries([...entries, [key, value]]) });
    return { ok: true, settings: value };
  }
  if (message.keyUi === "save") {
    const tab = await api.tabs.get(message.tabId);
    const pageUrl = new URL(tab.url); pageUrl.hash = "";
    const expected = new URL(message.url); expected.hash = "";
    if (pageUrl.href !== expected.href) throw Error("The page changed. Read it again before saving.");
    const draft = KeyBrowser.saveDraft(message.draft), pdfPage = KeyBrowser.pageCapabilities(tab).kind === "pdf";
    const capture = pdfPage ? { kind: "pdf", url: tab.url, pageUrl: tab.url, title: tab.title || "PDF", html: "" } : await captureTab(tab.id, message.intent ?? {});
    if (!capture) throw Error("Could not read this page. Reload it, then retry.");
    if (pdfPage) { const imported = await clipTab(tab.id, { workspaceId: message.workspaceId }); draft.updateId = imported.id; }
    const response = await key("/save", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...capture, workspaceId: message.workspaceId, draft }) });
    const result = await response.json(); if (!response.ok) throw Error(result.error || "Key could not save this page");
    if (draft.savePdf && !pdfPage && message.pdfUrl) {
      try {
        const fetched = await fetch(message.pdfUrl, { credentials: "include" });
        const blob = await KeyBrowser.readPdf(fetched);
        const params = new URLSearchParams({ url: message.pdfUrl, workspaceId: message.workspaceId, sourceId: result.id });
        const uploaded = await key(`/clip-pdf?${params}`, { method: "POST", headers: { "content-type": "application/pdf" }, body: blob });
        if (!uploaded.ok) throw Error("Key could not attach the PDF"); result.pdfSaved = true;
      } catch (error) { result.pdfError = error.message; }
    }
    const { recent } = await api.storage.local.get("recent");
    await api.storage.local.set({ recent: KeyBrowser.recentClips([{ id: result.id, title: result.title || capture.title, savedAt: Date.now() }, ...KeyBrowser.recentClips(recent).filter(c => c.id !== result.id)]) });
    return result;
  }
  if (message.keyUi === "styles") {
    const params = new URLSearchParams(message.workspaceId ? { workspaceId: message.workspaceId } : {});
    const response = await key(`/styles?${params}`), result = await response.json();
    if (!response.ok) throw Error(result.error || "Could not read Key’s citation styles"); return result;
  }
  if (message.keyUi === "panelDraft") return panel.draft(await api.tabs.get(message.tabId), message.url, message.draft);
  if (message.keyUi === "targets") {
    const params = new URLSearchParams(message.workspaceId ? { workspaceId: message.workspaceId } : {});
    const response = await key(`/targets?${params}`), result = await response.json();
    if (!response.ok) throw Error(result.error ?? "Could not list save destinations");
    const { targetPreferences } = await api.storage.local.get("targetPreferences");
    return { ...result, preferences: KeyBrowser.targetPreferences(targetPreferences) };
  }
  if (message.keyUi === "rememberTarget") {
    const tab = await api.tabs.get(message.tabId), site = new URL(tab.url).origin;
    const { targetPreferences } = await api.storage.local.get("targetPreferences");
    const preferences = KeyBrowser.rememberTarget(targetPreferences, site, message.target);
    await api.storage.local.set({ targetPreferences: preferences }); return { ok: true };
  }
  if (message.keyUi === "preview") {
    const tab = await api.tabs.get(message.tabId);
    const capture = KeyBrowser.pageCapabilities(tab).kind === "pdf" ? { kind: "pdf", url: tab.url, pageUrl: tab.url, title: tab.title || "PDF", html: "" } : await captureTab(message.tabId, message.intent ?? {});
    if (!capture) throw Error("Could not read this page. Reload the tab, then retry.");
    const response = await key("/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...capture, workspaceId: message.workspaceId, enrich: message.enrich !== false }) });
    const preview = await response.json();
    if (!response.ok) throw Error(preview.error ?? "Key could not read this page. Retry after it finishes loading.");
    return preview;
  }
  if (message.keyUi === "panelView") {
    if (!["document", "cite", "save"].includes(message.view) || !Number.isInteger(message.tabId)) throw Error("Choose a panel view and tab");
    return panel.remember(await api.tabs.get(message.tabId), message.view);
  }
  if (message.keyUi === "panelState") {
    const tab = Number.isInteger(message.tabId) ? await api.tabs.get(message.tabId) : (await api.tabs.query({ active: true, currentWindow: true }))[0];
    if (!tab) throw Error("Choose a browser tab");
    const { documentSettings = {} } = await api.storage.local.get("documentSettings");
    return { ...await panel.state(tab.id), documentSettings: KeyBrowser.documentSettings(documentSettings[KeyBrowser.documentKey(tab.url)]), tab: { id: tab.id, url: tab.url, title: tab.title, favIconUrl: tab.favIconUrl } };
  }
  if (["search", "cite"].includes(message.keyUi)) {
    const payload = message.keyUi === "search" ? { query: message.query, workspaceId: message.workspaceId } : { ids: message.ids, workspaceId: message.workspaceId, ...(message.items ? { items: message.items } : {}), ...(message.style ? { style: message.style } : {}), ...(message.locale ? { locale: message.locale } : {}) };
    const response = await key(`/${message.keyUi}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const answer = await response.json();
    if (!response.ok) throw Error(answer.error ?? "Key could not complete this citation request");
    return answer;
  }
  if (message.keyUi === "clip") return clipTab(message.tabId, { ...message.intent, workspaceId: message.workspaceId });
  if (message.keyUi === "state") {
    const paired = !!(await token());
    const info = paired ? await key("/info").then(r => r.ok ? r.json() : null).catch(() => null) : null;
    const { settings } = await api.storage.local.get("settings");
    const { recent } = await api.storage.local.get("recent");
    return { paired, connected: !!info, canClip: !!info?.canClip, canCite: !!info?.canCite, workspace: info?.workspace, settings: KeyBrowser.settings(settings), recent: KeyBrowser.recentClips(recent) };
  }
  if (message.keyUi === "settings") {
    const settings = KeyBrowser.settings(message.settings);
    await api.storage.local.set({ settings });
    return { ok: true, settings };
  }
  if (message.keyUi === "clearRecent") { await api.storage.local.remove("recent"); return { ok: true }; }
  if (message.keyUi === "disconnect") { await api.storage.local.remove("token"); return { ok: true }; }
  throw Error("Unknown extension action");
}

// ── Jobs ──
const jobs = async () => (await api.storage.session.get("jobs")).jobs ?? {};
const save = (all) => api.storage.session.set({ jobs: all });
async function update(tabId, change) {
  const all = await jobs();
  if (!all[tabId]) return undefined;
  Object.assign(all[tabId], change);
  await save(all);
  return all[tabId];
}
/** Ends the job of `tabId`: all its tabs (its own, and those opened from it) are let go. */
async function finish(tabId, status, detail, { close = true } = {}) {
  const all = await jobs();
  const job = all[tabId];
  if (!job) return;
  const tabs = Object.keys(all).filter((id) => all[id].id === job.id).map(Number);
  for (const id of tabs) delete all[id];
  await save(all);
  if (status) await report(job.id, status, detail);
  if (close) for (const id of tabs) await api.tabs.remove(id).catch(() => undefined);
  if (!Object.keys(await jobs()).length && (await api.storage.session.get("reloadPending")).reloadPending) {
    await api.storage.session.remove("reloadPending"); api.runtime.reload();
  }
}

async function keyGroup(windowId, tabId) {
  if (!api.tabs.group || !api.tabGroups) return;
  const [existing] = await api.tabGroups.query({ windowId, title: "Key" });
  const groupId = await api.tabs.group(existing ? { tabIds: [tabId], groupId: existing.id } : { tabIds: [tabId], createProperties: { windowId } });
  await api.tabGroups.update(groupId, { title: "Key", color: "grey", collapsed: true });
}

async function begin(job) {
  if (job.kind === "reload") {
    if (Object.keys(await jobs()).length) return api.storage.session.set({ reloadPending: true });
    return api.runtime.reload();
  }
  const all = await jobs();
  const mine = Object.entries(all).find(([, j]) => j.id === job.for && !j.child);
  // Key asks to see a job's tab (the person is to finish something there), or to drop it.
  if (job.kind === "show" && mine) {
    const tab = await api.tabs.update(Number(mine[0]), { active: true }).catch(() => undefined);
    if (tab) await api.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
    return;
  }
  if (job.kind === "cancel" && mine) return finish(Number(mine[0]), "", "");
  if (job.kind !== "pdf" || !job.id || !/^https:\/\//.test(job.url ?? "")) return;
  const target = (await api.windows.getAll({ windowTypes: ["normal"] })).find((w) => !w.incognito)?.id;
  const tab = target === undefined ? (await api.windows.create(FIREFOX ? { url: job.url } : { url: job.url, focused: false })).tabs[0] : await api.tabs.create({ url: job.url, active: false, windowId: target });
  all[tab.id] = { id: job.id, url: job.url, followed: 0, started: Date.now(), stay: job.stay === true, pdf: typeof job.pdf === "string" && /^https:\/\//.test(job.pdf) ? job.pdf : undefined, title: typeof job.title === "string" ? job.title.slice(0, 200) : "", doi: typeof job.doi === "string" ? job.doi.slice(0, 200) : "" };
  await save(all);
  await keyGroup(tab.windowId, tab.id).catch(() => undefined);
  await report(job.id, "opened");
}

// Jobs come over a standing request to Key (answered with one, or empty after 20 seconds), so
// Key never opens an address in the browser, which would bring the browser forward.
let polling = false;
async function poll() {
  if (polling || !(await token())) return;
  polling = true;
  try {
    for (;;) {
      const response = await key(`/next?browser=${NAME}&version=${VERSION}`);
      if (response.status === 200) await begin(await response.json()).catch(() => undefined);
      else if (response.status === 401) {
        // Key no longer knows this token (it was unpaired there): forget it.
        await api.storage.local.remove("token");
        break;
      } else if (response.status !== 204) break;
    }
  } catch {
    /* Key is not running: the alarm tries again */
  }
  polling = false;
}
api.alarms.create("key-poll", { periodInMinutes: 0.5 });
api.alarms.onAlarm.addListener(() => void poll());
api.runtime.onStartup.addListener(() => void poll());
api.runtime.onInstalled.addListener(() => void poll());
void poll();

// ── The PDF ──
async function hand(tabId, job, url, blob) {
  try {
    const head = new TextDecoder("latin1").decode(await blob.slice(0, 5).arrayBuffer());
    if (head !== "%PDF-") throw Error(`not a PDF (${blob.size} bytes)`);
    const sent = await key(`/result/${job.id}?from=${encodeURIComponent(url)}`, { method: "POST", headers: { "content-type": "application/pdf" }, body: blob });
    if (!sent.ok) throw Error(`Key answered ${sent.status}`);
    await finish(tabId, "", "");
  } catch (error) {
    await finish(tabId, "failed", String(error.message ?? error));
  }
}

/** Chromium: the PDF fetched again, with the browser's cookies. */
async function refetch(tabId, job, url) {
  if (job.delivering) return;
  await update(tabId, { delivering: true });
  await report(job.id, "fetching", new URL(url).hostname);
  const blob = await fetch(url, { credentials: "include" }).then((r) => r.blob()).catch(() => new Blob([]));
  await hand(tabId, job, url, blob);
}

/** Firefox: the bytes of the tab's own response, copied as they pass. */
function capture(details, job) {
  const filter = api.webRequest.filterResponseData(details.requestId);
  const chunks = [];
  filter.ondata = (event) => {
    chunks.push(event.data);
    filter.write(event.data);
  };
  filter.onstop = () => {
    filter.close();
    void update(details.tabId, { delivering: true })
      .then(() => report(job.id, "fetching", new URL(details.url).hostname))
      .then(() => hand(details.tabId, job, details.url, new Blob(chunks)));
  };
  filter.onerror = () => void refetch(details.tabId, job, details.url);
}

api.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0) return undefined;
    const type = details.responseHeaders?.find((h) => h.name.toLowerCase() === "content-type")?.value ?? "";
    const work = (async () => {
      const job = (await jobs())[details.tabId];
      if (!job || job.delivering) return;
      if (/application\/(x-)?pdf/i.test(type) && details.statusCode === 200) return FIREFOX ? capture(details, job) : refetch(details.tabId, job, details.url);
      // The site says no (or: slow down). Key is told and does not ask it again for a while.
      if ([401, 403, 429, 503].includes(details.statusCode)) await update(details.tabId, { refused: details.statusCode, refusedBy: new URL(details.url).hostname });
      else await update(details.tabId, { refused: undefined });
    })().catch(() => undefined);
    // Firefox waits for this before the response flows, so the copy starts at its first byte.
    return FIREFOX ? work.then(() => ({})) : undefined;
  },
  { urls: ["<all_urls>"], types: ["main_frame"] },
  FIREFOX ? ["blocking", "responseHeaders"] : ["responseHeaders"],
);

/** The PDF's own address as Key knows it, on the site the tab is on: a page reached through a
 * library proxy that rewrites hosts keeps the publisher's paths, so the address moves with it. */
function ownPdf(job, tabUrl) {
  try {
    const pdf = new URL(job.pdf);
    const here = new URL(tabUrl);
    if (here.protocol !== "https:") return undefined;
    if (here.hostname !== pdf.hostname) pdf.host = here.host;
    // Shown in the tab, where its answer is read: not sent to the person's Downloads folder.
    pdf.searchParams.delete("download");
    return pdf.href === here.href ? undefined : pdf.href;
  } catch {
    return undefined;
  }
}

/** The page as it stands, for Key to keep when no PDF comes (8 MB at most). */
async function sendPage(tabId, job, url) {
  const run = () => ({ html: document.documentElement.outerHTML, type: document.contentType });
  let page;
  if (api.scripting) page = (await api.scripting.executeScript({ target: { tabId }, func: run }))[0]?.result;
  else page = (await api.tabs.executeScript(tabId, { code: `(${run})()` }))[0];
  if (!page?.html || !/html/i.test(page.type ?? "html") || page.html.length > 8 * 1024 * 1024) return;
  await key(`/page/${job.id}?url=${encodeURIComponent(url)}`, { method: "POST", headers: { "content-type": "text/html" }, body: page.html });
}

/** Says on the page what Key needs from the person there: "sign-in", "check" or "page" (the
 * PDF has to be opened by hand). A card in a corner, in a shadow root of its own so the
 * page's styles and scripts leave it alone; it takes no clicks but on itself. */
async function guide(tabId, job, what) {
  const show = (what, title) => {
    const ID = "key-pdf-guide";
    document.getElementById(ID)?.remove();
    const text = {
      "sign-in": ["Sign in to get this article", "Sign in here with your library or institution. Key takes the PDF by itself once the article opens."],
      check: ["Complete the check on this page", "The site wants to know that you are human. Key carries on by itself afterwards."],
      page: ["Open the PDF on this page", "This page does not show the PDF by itself. Open or download it here, and Key takes it from this tab."],
    }[what];
    if (!text) return;
    const host = document.createElement("div");
    host.id = ID;
    host.style.cssText = "all: initial; position: fixed; z-index: 2147483647; right: 16px; bottom: 16px; pointer-events: none;";
    const root = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `
      .card { pointer-events: auto; box-sizing: border-box; width: 300px; max-width: calc(100vw - 32px); padding: 12px 14px; border-radius: 12px;
        font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; color: #1d1d1f; background: #fff;
        border: 1px solid rgba(0, 0, 0, .12); box-shadow: 0 8px 28px rgba(0, 0, 0, .18); }
      .from { margin: 0 0 4px; font-size: 11px; font-weight: 600; letter-spacing: .02em; color: #6e6e73; }
      .head { margin: 0 0 4px; font-size: 14px; font-weight: 600; }
      .body { margin: 0; color: #3a3a3c; }
      .title { margin: 6px 0 0; font-size: 12px; color: #6e6e73; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      button { margin-top: 10px; padding: 4px 10px; border-radius: 7px; border: 1px solid rgba(0, 0, 0, .15); background: #f5f5f7; color: inherit; font: inherit; font-size: 12px; cursor: pointer; }
      button:focus-visible { outline: 2px solid #0a66d8; outline-offset: 1px; }
      @media (prefers-color-scheme: dark) {
        .card { color: #f5f5f7; background: #2c2c2e; border-color: rgba(255, 255, 255, .16); }
        .from, .title { color: #a1a1a6; } .body { color: #d1d1d6; }
        button { background: #3a3a3c; border-color: rgba(255, 255, 255, .18); }
      }`;
    const card = document.createElement("div");
    card.className = "card";
    card.setAttribute("role", "status");
    const line = (cls, value) => {
      const p = document.createElement("p");
      p.className = cls;
      p.textContent = value;
      card.append(p);
    };
    line("from", "Key is waiting for a PDF");
    line("head", text[0]);
    line("body", text[1]);
    if (title) line("title", title);
    const hide = document.createElement("button");
    hide.type = "button";
    hide.textContent = "Hide";
    hide.addEventListener("click", () => host.remove());
    card.append(hide);
    root.append(style, card);
    document.documentElement.append(host);
  };
  if (api.scripting) await api.scripting.executeScript({ target: { tabId }, func: show, args: [what, job.title ?? ""] });
  else await api.tabs.executeScript(tabId, { code: `(${show})(${JSON.stringify(what)}, ${JSON.stringify(job.title ?? "")})` });
}
/** Key is told that the tab needs the person, and the page says what for. */
async function needsYou(tabId, job, what, host) {
  await guide(tabId, job, what).catch(() => undefined);
  return report(job.id, "needs-you", `${what}|${host}`);
}

/** What the page in the tab is (find-pdf.js, run in the page's isolated world). */
async function look(tabId, doi) {
  if (api.scripting) {
    await api.scripting.executeScript({ target: { tabId }, files: ["find-pdf.js"] });
    const [answer] = await api.scripting.executeScript({ target: { tabId }, func: (doi) => globalThis.keyFindPdf(document, doi), args: [doi ?? ""] });
    return answer?.result;
  }
  await api.tabs.executeScript(tabId, { file: "find-pdf.js" });
  const [answer] = await api.tabs.executeScript(tabId, { code: `keyFindPdf(document, ${JSON.stringify(doi ?? "")})` });
  return answer;
}

// A page instead of a PDF: its PDF link is followed, or the person is needed, or there is none.
api.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status !== "complete") return;
  void (async () => {
    let job = (await jobs())[tabId];
    if (!job || job.delivering) return;
    const host = (() => {
      try {
        return new URL(tab.url ?? "").hostname;
      } catch {
        return "";
      }
    })();
    let seen = await look(tabId, job.doi).catch(() => undefined);
    // A page that shows no PDF yet is often a stop on the way, whoever the publisher: a DOI's
    // hop, a "redirecting" page that sends the tab on to the file by itself, or a page that
    // adds its PDF link once its scripts ran. It gets a moment before anything is decided
    // about it, and is read again if the tab is still on it.
    if (!seen?.pdf && !seen?.check && !seen?.signIn) {
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      job = (await jobs())[tabId];
      const now = await api.tabs.get(tabId).catch(() => undefined);
      if (!job || job.delivering || !now || now.status !== "complete" || now.url !== tab.url) return;
      seen = await look(tabId, job.doi).catch(() => undefined);
    }
    // A check or a sign-in is the person's to answer, in the tab; what follows it is watched.
    if (seen?.check) return needsYou(tabId, job, "check", host);
    if (seen?.signIn) return needsYou(tabId, job, "sign-in", host);
    if (job.refused) return finish(tabId, "refused", `${job.refused}|${job.refusedBy ?? host}`);
    // The article's page (not what the PDF's own address answered with instead of a PDF).
    if (!job.direct) await sendPage(tabId, job, tab.url ?? "").catch(() => undefined);
    if (seen?.pdf && job.followed < 2) {
      await update(tabId, { followed: job.followed + 1 });
      await report(job.id, "page", host);
      return api.tabs.update(tabId, { url: seen.pdf });
    }
    // The page points to no PDF (or what it pointed to was none): the PDF's own address, once.
    const own = job.pdf && !job.direct ? ownPdf(job, tab.url ?? "") : undefined;
    if (own) {
      await update(tabId, { direct: true });
      await report(job.id, "page", host);
      return api.tabs.update(tabId, { url: own });
    }
    // No PDF to be found on the page. For one article the person asked for, the tab stays:
    // they may have to click through to it. In a run over many, the job ends here.
    if (job.stay) return needsYou(tabId, job, "page", host);
    await finish(tabId, "no-pdf", host);
  })();
});
// A tab opened from a waiting job's tab (a PDF link that opens a new tab) belongs to the job.
api.tabs.onCreated.addListener((tab) => {
  if (tab.openerTabId === undefined) return;
  void (async () => {
    const all = await jobs();
    const job = all[tab.openerTabId];
    if (!job?.stay) return;
    all[tab.id] = { ...job, child: true, delivering: false };
    await save(all);
  })();
});
api.tabs.onRemoved.addListener((tabId) => {
  void (async () => {
    const all = await jobs();
    const job = all[tabId];
    if (!job) return;
    // A tab opened from the job's tab going away is nothing; the job's own tab going ends it.
    if (job.child) return void (delete all[tabId], await save(all));
    await finish(tabId, "closed", "", { close: false });
  })();
});

// All browser-native entry points dispatch the same D2-shaped commands.
KeyBrowser.installCommands(api, clipTab, panel);

// Extension reloads invalidate old content contexts. Reinstall once per extension session,
// without navigating tabs or taking focus. Ordinary worker wake-ups keep session storage.
async function restoreContentScripts() {
  if (!api.scripting || (await api.storage.session.get("contentReady")).contentReady) return;
  const tabs = await api.tabs.query({ url: ["http://*/*", "https://*/*"] });
  for (const tab of tabs) {
    if (!Number.isInteger(tab.id) || new URL(tab.url).hostname === "127.0.0.1") continue;
    await api.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["citation-links.js", "model.js", "editor.js", "trigger.js", "google-docs-read.js", "document-api.js", "content.js"] }).catch(() => undefined);
  }
  await api.storage.session.set({ contentReady: true });
}
void restoreContentScripts().catch(() => undefined);
