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
if (typeof importScripts === "function") importScripts("registry.js", "model.js", "commands.js", "panel-routing.js", "panel-protocol.js", "save-model.js", "pdf-bytes.js", "docs-oauth.js", "item-types.js", "capture-jobs.js", "pill-detect.js", "contributions.js", "outbox.js");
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

// ── The floating button's settings, mirrored in Key's Settings › Library access ──
// Whichever side changed them last wins (`settingsChangedAt` here, `changedAt` in Key).
/** Keeps settings changed here and tells Key, when it is paired and running. */
async function storeSettings(settings) {
  const changedAt = Date.now();
  await api.storage.local.set({ settings, settingsChangedAt: changedAt });
  void key("/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pill: settings.pill, changedAt }) }).catch(() => undefined);
  return settings;
}
/** Takes Key's copy when it is newer, else sends this one when Key's is older. */
async function syncSettings() {
  try {
    const response = await key("/settings");
    if (!response.ok) return;
    const theirs = await response.json(), { settings } = await api.storage.local.get("settings"), { settingsChangedAt } = await api.storage.local.get("settingsChangedAt");
    const current = KeyBrowser.settings(settings);
    // Settings kept from before the mirror count as the oldest change, so Key learns them.
    const mine = typeof settingsChangedAt === "number" ? settingsChangedAt : settings ? 1 : 0;
    if (typeof theirs?.changedAt === "number" && theirs.changedAt > mine && theirs.settings) {
      const pill = KeyBrowser.settings({ pill: theirs.settings }).pill;
      await api.storage.local.set({ settings: KeyBrowser.settings({ ...current, pill, floatingButton: pill.categories.editors }), settingsChangedAt: theirs.changedAt });
    } else if (mine > (theirs?.changedAt ?? 0)) {
      await key("/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pill: current.pill, changedAt: mine }) });
    }
  } catch { /* Key is not running: the next connection syncs. */ }
}
// A job of Key's own is told to Key; a full-text job the extension started after a save (its id
// is "local:<capture>") moves that capture along instead.
const report = (id, status, detail = "") => String(id).startsWith("local:") ? localStatus(String(id).slice(6), status, detail) : key(`/status/${id}`, { method: "POST", body: JSON.stringify({ status, detail }) }).catch(() => undefined);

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
  if (message.action === "pill") return pillState(sender.tab, message.facts);
  if (message.action === "pillContribute") return contribute(sender.tab, { pluginId: String(message.pluginId ?? ""), kind: "pageAction", id: String(message.id ?? "") });
  if (message.action === "pillDo") return pillDo(sender.tab, String(message.op ?? ""));
  if (message.action === "pillHide") return pillHide(sender.tab, message.scope === "day" ? "day" : "site");
  if (message.action === "pillPosition") return pillPosition(sender.tab, Number(message.top));
  if (message.action === "docsExport") return docsExport(message, sender);
  if (message.action === "docsApi") return docsApi(message, sender);
  if (message.action === "documentEvent") { void api.runtime.sendMessage({ keyDocumentEvent: message.keyDocumentEvent === "confirmed" ? "confirmed" : "unconfirmed", op: String(message.op ?? "").slice(0, 40), tabId: sender.tab.id })?.catch?.(() => {}); return { ok: true }; }
  if (message.action !== "editor" || !["save", "insert", "remove", "bibliography", "cancel", "scan", "reveal", "refresh", "bibOpen", "bibRead", "detect"].includes(message.operation)) throw Error("Unknown content action");
  if (!api.scripting) throw Error("Advanced editor insertion currently needs Chromium");
  const target = { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] };
  if (["save", "scan", "bibOpen", "bibRead", "detect"].includes(message.operation)) {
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
// ── Plugins' declared contributions (contributions.js): data from Key, run in Key ──
async function contributionsFor(url) {
  if (!/^https?:\/\//.test(url ?? "") || !(await token())) return { plugins: [] };
  const response = await key("/contributions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) }).catch(() => undefined);
  const result = response?.ok ? await response.json().catch(() => undefined) : undefined;
  const plugins = Array.isArray(result?.plugins) ? result.plugins : [];
  void pluginMenus(plugins);
  return { plugins };
}
/** The page's context-menu entries from plugins, beside Key's own. */
async function pluginMenus(plugins) {
  if (!api.contextMenus) return;
  const { pluginMenuIds = [] } = await api.storage.session.get("pluginMenuIds");
  for (const id of pluginMenuIds) await api.contextMenus.remove(id).catch(() => undefined);
  const ids = [];
  for (const plugin of plugins) for (const action of plugin.pageActions ?? []) {
    if (action.placement !== "contextMenu") continue;
    const id = `key-plugin:${plugin.id}:${action.id}`;
    await api.contextMenus.create({ id, title: action.title, contexts: action.capabilities?.includes("readSelection") ? ["selection"] : ["page"] });
    ids.push(id);
  }
  await api.storage.session.set({ pluginMenuIds: ids });
}
api.contextMenus?.onClicked.addListener((info, tab) => {
  const match = /^key-plugin:([^:]+):(.+)$/.exec(String(info.menuItemId));
  if (match && tab) void contribute(tab, { pluginId: match[1], kind: "pageAction", id: match[2] }).catch(() => undefined);
});
function contribute(tab, request) {
  return KeyBrowser.contributions.runContribution({ api, key, tab, ...request, clip: tabId => clipTab(tabId, {}), captions: captionsWithText });
}

async function uiRequest(message) {
  if (message.keyUi === "contributions") return contributionsFor((await api.tabs.get(message.tabId)).url);
  if (message.keyUi === "contribute") {
    const tab = await api.tabs.get(message.tabId);
    if (!["pageAction", "panelSection", "saveField"].includes(message.kind)) throw Error("Unknown contribution");
    return contribute(tab, { pluginId: String(message.pluginId), kind: message.kind, id: String(message.id), value: message.value, sourceId: message.sourceId, workspaceId: message.workspaceId });
  }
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
    const itemType = typeof message.itemType === "string" ? message.itemType.slice(0, 60) : "";
    const academic = !pdfPage && KeyBrowser.isAcademicType(itemType);
    // Only an academic item's draft asks Key to keep the page aside for its full text.
    if (!academic) delete draft.fullText;
    const capture = pdfPage ? { kind: "pdf", url: tab.url, pageUrl: tab.url, title: tab.title || "PDF", html: "" } : await captureTab(tab.id, message.intent ?? {});
    if (!capture) throw Error("Could not read this page. Reload it, then retry.");
    if (pdfPage) { const imported = await clipTab(tab.id, { workspaceId: message.workspaceId }); draft.updateId = imported.id; }
    const response = await key("/save", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...capture, workspaceId: message.workspaceId, draft }) });
    const result = await response.json(); if (!response.ok) throw Error(result.error || "Key could not save this page");
    const video = KeyBrowser.isVideoType(itemType) || result.source?.kind === "video";
    const fullText = academic && draft.fullText === true, transcript = video && draft.transcript !== false && message.intent?.kind !== "link";
    if (fullText || transcript) {
      const job = await createCapture({ tabId: tab.id, url: tab.url, sourceId: result.id, workspaceId: message.workspaceId, title: result.title || capture.title, source: draft.updateId ? "updated" : "saved",
        ...(fullText ? { fullText: { state: "waiting" } } : {}), ...(transcript ? { transcript: { state: "waiting" } } : {}) });
      result.capture = job;
      if (fullText) void startFullText(job.id, { pdfUrl: message.pdfUrl, doi: message.doi });
      if (transcript) void startTranscript(job.id);
    } else if (draft.savePdf && !pdfPage && message.pdfUrl && draft.fullText === undefined) {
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
  if (message.keyUi === "captures") {
    const tab = await api.tabs.get(message.tabId);
    return { captures: await capturesFor(tab) };
  }
  if (message.keyUi === "captureRetry") {
    const capture = (await captures())[String(message.id)];
    if (!capture) throw Error("This capture has ended. Save the page again.");
    if (message.part === "transcript") void startTranscript(capture.id);
    else void startFullText(capture.id, { pdfUrl: capture.fullText?.pdfUrl, doi: typeof message.doi === "string" ? message.doi.slice(0, 200) : undefined });
    return { ok: true };
  }
  if (message.keyUi === "attachFullText") {
    // "Attach full text" on a source already in the library: the same job as after a save.
    const tab = await api.tabs.get(message.tabId), pageUrl = new URL(tab.url), expected = new URL(message.url); pageUrl.hash = ""; expected.hash = "";
    if (pageUrl.href !== expected.href) throw Error("The page changed. Read it again before attaching.");
    if (typeof message.sourceId !== "string" || !message.sourceId || message.sourceId.length > 200) throw Error("Choose a library source");
    const capture = await createCapture({ tabId: tab.id, url: tab.url, sourceId: message.sourceId, workspaceId: message.workspaceId, title: String(message.title ?? tab.title ?? "").slice(0, 300), source: "existing", fullText: { state: "waiting" } });
    void startFullText(capture.id, { pdfUrl: typeof message.pdfUrl === "string" ? message.pdfUrl : undefined, doi: typeof message.doi === "string" ? message.doi.slice(0, 200) : undefined });
    return { capture };
  }
  if (message.keyUi === "rememberCapture") {
    const tab = await api.tabs.get(message.tabId), site = new URL(tab.url).origin;
    const { capturePreferences } = await api.storage.local.get("capturePreferences");
    await api.storage.local.set({ capturePreferences: KeyBrowser.rememberCapture(capturePreferences, site, message.choice) });
    return { ok: true };
  }
  if (message.keyUi === "panelView") {
    if (!["document", "cite", "save"].includes(message.view) || !Number.isInteger(message.tabId)) throw Error("Choose a panel view and tab");
    return panel.remember(await api.tabs.get(message.tabId), message.view);
  }
  if (message.keyUi === "panelState") {
    const tab = Number.isInteger(message.tabId) ? await api.tabs.get(message.tabId) : (await api.tabs.query({ active: true, currentWindow: true }))[0];
    if (!tab) throw Error("Choose a browser tab");
    const { documentSettings = {} } = await api.storage.local.get("documentSettings");
    const { capturePreferences } = await api.storage.local.get("capturePreferences"), { settings } = await api.storage.local.get("settings");
    let site = ""; try { site = new URL(tab.url).origin; } catch {}
    const defaults = KeyBrowser.settings(settings);
    return { ...await panel.state(tab.id), documentSettings: KeyBrowser.documentSettings(documentSettings[KeyBrowser.documentKey(tab.url)]), tab: { id: tab.id, url: tab.url, title: tab.title, favIconUrl: tab.favIconUrl },
      captures: await capturesFor(tab), captureChoice: KeyBrowser.captureChoice(KeyBrowser.capturePreferences(capturePreferences), site, { fullText: defaults.fullText, transcript: defaults.transcript, readingList: defaults.saveTo === "readingList" }),
      // Key's reading list turned off: the panel saves to the library only and offers no choice.
      ...(await readingListOn() ? {} : { readingListOff: true }) };
  }
  if (["search", "pick", "cited", "cite"].includes(message.keyUi)) {
    // pick: Key's citation finder opens in Key over the browser and answers once the person picks.
    const payload = message.keyUi === "search" ? { query: message.query, workspaceId: message.workspaceId } : message.keyUi === "pick" || message.keyUi === "cited" ? { workspaceId: message.workspaceId, ...(message.query ? { query: String(message.query).slice(0, 500) } : {}), ...(KeyBrowser.panelProtocol.citationAt(message.at) ? { at: KeyBrowser.panelProtocol.citationAt(message.at) } : {}) } : { ids: message.ids, workspaceId: message.workspaceId, ...(message.items ? { items: message.items } : {}), ...(message.style ? { style: message.style } : {}), ...(message.locale ? { locale: message.locale } : {}) };
    const response = await key(`/${message.keyUi}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const answer = await response.json();
    if (!response.ok) throw Error(answer.error ?? "Key could not complete this citation request");
    return answer;
  }
  // A document's missing citations from its own .bib text (the panel read it through `bibRead`).
  if (message.keyUi === "importBib") {
    const response = await key("/import-bib", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: message.text, keys: message.keys, fileName: message.fileName, workspaceId: message.workspaceId }) });
    const answer = await response.json();
    if (!response.ok) throw Error(answer.error ?? "Key could not add these sources");
    return answer;
  }
  // A bot-check page: saved by the DOI Key read from its address (the preview's candidate). The
  // check itself is left to the person; only a DOI the tab's own address carries is accepted.
  if (message.keyUi === "saveDoi") {
    const tab = await api.tabs.get(message.tabId), pageUrl = new URL(tab.url), expected = new URL(message.url); pageUrl.hash = ""; expected.hash = "";
    if (pageUrl.href !== expected.href) throw Error("The page changed. Read it again before saving.");
    const doi = typeof message.doi === "string" ? message.doi.trim().slice(0, 300) : "";
    let address = tab.url; try { address = decodeURIComponent(tab.url); } catch {}
    if (!/^10\.\d{4,9}\/\S+$/.test(doi) || !address.toLowerCase().includes(doi.toLowerCase())) throw Error("This page’s address names no DOI");
    const draft = KeyBrowser.saveDraft(message.draft);
    const response = await key("/add-doi", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ doi, url: tab.url, workspaceId: message.workspaceId, ...(draft.collectionId ? { collectionId: draft.collectionId } : {}), ...(draft.tags?.length ? { tags: draft.tags } : {}) }) });
    const result = await response.json(); if (!response.ok) throw Error(result.error || "Key could not save this work by its DOI");
    const { recent } = await api.storage.local.get("recent");
    await api.storage.local.set({ recent: KeyBrowser.recentClips([{ id: result.id, title: result.title, savedAt: Date.now() }, ...KeyBrowser.recentClips(recent).filter(c => c.id !== result.id)]) });
    return result;
  }
  if (message.keyUi === "clip") return clipTab(message.tabId, { ...message.intent, workspaceId: message.workspaceId });
  if (message.keyUi === "state") {
    const paired = !!(await token());
    const info = paired ? await key("/info").then(r => r.ok ? r.json() : null).catch(() => null) : null;
    // Connected: the floating button settings follow whichever side changed them last.
    if (info) await syncSettings();
    const { settings } = await api.storage.local.get("settings");
    const { recent } = await api.storage.local.get("recent");
    if (info) readingListKnown = { at: Date.now(), on: info.readingList !== false };
    return { paired, connected: !!info, canClip: !!info?.canClip, canCite: !!info?.canCite, workspace: info?.workspace, themeCss: KeyBrowser.themeCss(info?.theme), settings: KeyBrowser.settings(settings), recent: KeyBrowser.recentClips(recent) };
  }
  if (message.keyUi === "settings") {
    const settings = KeyBrowser.settings(message.settings);
    await storeSettings(settings);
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

/** Opens the "Key" group the tab is in. Chrome freezes tabs in a collapsed group, so a page
 * there may never finish loading; and a tab that needs the person should be in sight. */
async function openGroup(tabId) {
  if (!api.tabGroups) return;
  const tab = await api.tabs.get(tabId).catch(() => undefined);
  if (tab && tab.groupId !== undefined && tab.groupId >= 0) await api.tabGroups.update(tab.groupId, { collapsed: false }).catch(() => undefined);
}

// A job's tab that is still loading after this long gets its group opened; after the second,
// what it shows is read as it stands.
const STUCK_MS = 12_000;
const STUCK_READ_MS = 25_000;
/** Jobs whose tab has not finished loading: their group opened, then their page read anyway. */
async function unstick() {
  const all = await jobs();
  for (const [id, job] of Object.entries(all)) {
    if (job.child || job.delivering || job.local) continue;
    const tabId = Number(id);
    const tab = await api.tabs.get(tabId).catch(() => undefined);
    if (!tab || tab.status !== "loading") continue;
    const since = Date.now() - (job.moved ?? job.started ?? Date.now());
    if (since >= STUCK_MS) await openGroup(tabId);
    if (since >= STUCK_READ_MS && !job.forced) {
      await update(tabId, { forced: true });
      void decide(tabId, tab, true);
    }
  }
}

async function begin(job) {
  // Key has outputs waiting (a review's figure, table or TikZ for the open document).
  if (job.kind === "outbox") return deliverOutbox();
  // The floating button's settings changed in Key's Settings: take them.
  if (job.kind === "settings") return syncSettings();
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
  for (const ms of [STUCK_MS, STUCK_READ_MS]) setTimeout(() => void unstick().catch(() => undefined), ms + 500);
}

/** Review outputs from Key's outbox, into the document they are meant for (outbox.js). */
async function deliverOutbox() {
  return KeyBrowser.deliverOutbox({
    key,
    tabs: () => api.tabs.query({}),
    ask: async (tab, op, args) => {
      const ask = (body, frameId) => api.tabs.sendMessage(tab.id, body, { frameId }).catch(() => undefined);
      let context = await panel.state(tab.id);
      if (!context.editor) {
        await ask(KeyBrowser.panelProtocol.request("capture"), context.frameId ?? 0);
        context = await panel.state(tab.id);
      }
      return KeyBrowser.panelProtocol.normalizeResponse(op, await ask(KeyBrowser.panelProtocol.request(op, args), context.editor?.frameId ?? context.frameId ?? 0));
    },
  });
}

// Jobs come over a standing request to Key (answered with one, or empty after 20 seconds), so
// Key never opens an address in the browser, which would bring the browser forward.
let polling = false;
async function poll() {
  if (polling || !(await token())) return;
  polling = true;
  try {
    // Reconnected: settings changed in Key while this browser was away are taken now.
    await syncSettings();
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
api.alarms.onAlarm.addListener(() => { void poll(); void expireCaptures(); void unstick().catch(() => undefined); });
api.runtime.onStartup.addListener(() => void poll());
api.runtime.onInstalled.addListener(() => void poll());
void poll();

// ── The PDF ──
async function hand(tabId, job, url, blob) {
  if (job.local) return handLocal(tabId, job, url, blob);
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
  if (job.local) {
    // A capture shows its download as it goes.
    let last = 0;
    const progress = (bytes, total) => { if (Date.now() - last < 250) return; last = Date.now(); void patchCapture(job.local, c => { c.fullText = { ...c.fullText, state: "downloading", bytes, ...(total ? { total } : {}) }; }); };
    try {
      const blob = await KeyBrowser.readPdf(await fetch(url, { credentials: "include" }), undefined, progress);
      return handLocal(tabId, job, url, blob);
    } catch (error) {
      return finish(tabId, /not a PDF/.test(error.message) ? "not-pdf" : "failed", String(error.message ?? error));
    }
  }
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
  // A capture after a save does not wait: it saves the page instead, and the person can retry.
  if (job.local) return finish(tabId, what === "check" ? "check" : what === "sign-in" ? "sign-in" : "no-pdf", host);
  await guide(tabId, job, what).catch(() => undefined);
  await openGroup(tabId);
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
  // Each new address starts the clock on its loading again (unstick).
  if (change.url) void update(tabId, { moved: Date.now(), forced: false }).catch(() => undefined);
  if (change.status !== "complete") return;
  void decide(tabId, tab);
});

/** What to do with the page a job's tab shows: follow its PDF, ask the person, or end. `force`:
 * the tab never finished loading (unstick), and what it shows is read as it stands. */
function decide(tabId, tab, force = false) {
  return (async () => {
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
      if (!job || job.delivering || !now || (!force && now.status !== "complete") || now.url !== tab.url) return;
      seen = await look(tabId, job.doi).catch(() => undefined);
    }
    // A check or a sign-in is the person's to answer, in the tab; what follows it is watched.
    if (seen?.check) return needsYou(tabId, job, "check", host);
    // A sign-in page (a password field, or an identity provider's or a login address the tab
    // stayed on): the person is asked to sign in, not to find the PDF.
    if (seen?.signIn || (seen?.signInPage && !seen?.pdf)) return needsYou(tabId, job, "sign-in", host);
    if (job.refused) return finish(tabId, "refused", `${job.refused}|${job.refusedBy ?? host}`);
    // The article's page (not what the PDF's own address answered with instead of a PDF).
    if (!job.direct && !job.local) await sendPage(tabId, job, tab.url ?? "").catch(() => undefined);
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
}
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
    await api.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["citation-links.js", "model.js", "editor.js", "overleaf.js", "document-scan.js", "trigger.js", "google-docs-read.js", "document-api.js", "item-types.js", "panel-icons.js", "content.js", "pill-detect.js", "pill.js"] }).catch(() => undefined);
  }
  await api.storage.session.set({ contentReady: true });
}
void restoreContentScripts().catch(() => undefined);

// ── Full text and transcripts after a save ──
// A capture is one saved source's follow-up work, kept in session storage so it outlives the
// panel: its full text (the PDF through a background tab in the "Key" group, else the page) and
// its transcript (the video's captions, read in the page). The panel shows it while it runs and
// when it is opened again on that tab.
const FULL_TEXT_MS = 90_000;
const captures = async () => (await api.storage.session.get("captures")).captures ?? {};
let captureWrites = Promise.resolve();
/** Changes one capture (in order with every other change) and tells the panel. */
function patchCapture(id, change) {
  const run = async () => {
    const all = await captures();
    if (!all[id]) return undefined;
    change(all[id]);
    const record = KeyBrowser.captureRecord(all[id]);
    all[id] = record;
    await api.storage.session.set({ captures: all });
    void api.runtime.sendMessage?.({ keyCapture: record })?.catch?.(() => {});
    if (Number.isInteger(record.tabId) && record.tabId >= 0) void api.tabs.sendMessage?.(record.tabId, { keyPill: { capture: record } })?.catch?.(() => {});
    return record;
  };
  captureWrites = captureWrites.then(run, run);
  return captureWrites;
}
async function createCapture(fields) {
  const id = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const run = async () => {
    const all = await captures();
    // Keep the 30 most recent.
    const kept = Object.values(all).sort((a, b) => b.startedAt - a.startedAt).slice(0, 29);
    const record = KeyBrowser.captureRecord({ ...fields, id, startedAt: Date.now() });
    await api.storage.session.set({ captures: Object.fromEntries([...kept, record].map(c => [c.id, c])) });
    void api.runtime.sendMessage?.({ keyCapture: record })?.catch?.(() => {});
    return record;
  };
  captureWrites = captureWrites.then(run, run);
  return captureWrites;
}
const sameDocument = (a, b) => { try { const x = new URL(a), y = new URL(b); x.hash = ""; y.hash = ""; return x.href === y.href; } catch { return false; } };
async function capturesFor(tab) {
  return Object.values(await captures()).filter(c => c.tabId === tab.id && sameDocument(c.url, tab.url)).sort((a, b) => b.startedAt - a.startedAt);
}
const hostOf = url => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };

async function startFullText(id, { pdfUrl, doi } = {}) {
  const capture = (await captures())[id];
  if (!capture) return;
  const pdf = typeof pdfUrl === "string" && /^https:\/\//.test(pdfUrl) ? pdfUrl : undefined;
  const start = pdf ?? capture.url;
  await patchCapture(id, c => { c.fullText = { state: "looking", host: hostOf(start), ...(pdf ? { pdfUrl: pdf } : {}) }; });
  if (!/^https:\/\//.test(start)) return fullTextFallback(id, "no-pdf");
  try {
    const target = (await api.windows.getAll({ windowTypes: ["normal"] })).find(w => !w.incognito)?.id;
    const tab = target === undefined ? (await api.windows.create(FIREFOX ? { url: start } : { url: start, focused: false })).tabs[0] : await api.tabs.create({ url: start, active: false, windowId: target });
    const all = await jobs();
    // Straight to the PDF's own address when the page named one, else the article's page.
    all[tab.id] = { id: `local:${id}`, local: id, url: start, followed: 0, started: Date.now(), deadline: Date.now() + FULL_TEXT_MS, stay: false, pdf, direct: !!pdf, title: capture.title, doi: typeof doi === "string" ? doi : "" };
    await save(all);
    await keyGroup(tab.windowId, tab.id).catch(() => undefined);
    // (A test's process need not wait for it.)
    setTimeout(() => void expireCaptures(), FULL_TEXT_MS + 1000)?.unref?.();
  } catch (error) {
    await fullTextFallback(id, "failed", String(error.message ?? error));
  }
}
/** Full-text jobs past their time end, their pages saved instead. */
async function expireCaptures() {
  const all = await jobs();
  for (const [tabId, job] of Object.entries(all)) if (job.local && !job.child && job.deadline && job.deadline < Date.now() && !job.delivering) await finish(Number(tabId), "timeout", "");
}
async function localStatus(id, status, detail) {
  if (status === "opened" || status === "page") return patchCapture(id, c => { c.fullText = { ...c.fullText, state: "looking", ...(detail ? { host: detail.replace(/^www\./, "") } : {}) }; });
  if (status === "fetching") return patchCapture(id, c => { c.fullText = { ...c.fullText, state: "downloading", host: detail.replace(/^www\./, "") }; });
  if (["no-pdf", "refused", "check", "sign-in", "not-pdf", "timeout", "closed", "failed"].includes(status)) return fullTextFallback(id, status, detail);
}
async function handLocal(tabId, job, url, blob) {
  try {
    const head = new TextDecoder("latin1").decode(await blob.slice(0, 5).arrayBuffer());
    if (head !== "%PDF-") return finish(tabId, "not-pdf", `${blob.size} bytes`);
    const capture = (await captures())[job.local];
    if (!capture) return finish(tabId, "", "");
    await patchCapture(job.local, c => { c.fullText = { ...c.fullText, state: "saving", bytes: blob.size, total: blob.size }; });
    const params = new URLSearchParams({ url, sourceId: capture.sourceId, fullText: "1", ...(capture.workspaceId ? { workspaceId: capture.workspaceId } : {}) });
    const sent = await key(`/clip-pdf?${params}`, { method: "POST", headers: { "content-type": "application/pdf" }, body: blob });
    const answer = await sent.json().catch(() => ({}));
    if (!sent.ok) throw Error(answer.error || `Key answered ${sent.status}`);
    // Done: the tab goes, and nothing more is reported for this job.
    const all = await jobs();
    for (const id of Object.keys(all).filter(id => all[id].id === job.id)) { delete all[id]; await api.tabs.remove(Number(id)).catch(() => undefined); }
    await save(all);
    await patchCapture(job.local, c => { c.fullText = { state: "pdf", host: hostOf(url), bytes: blob.size }; });
  } catch (error) {
    await finish(tabId, "failed", String(error.message ?? error));
  }
}
/** No PDF: the page becomes the full text (Key kept it when the source was saved; else it is read
 * again from the tab when the tab is still on it). */
async function fullTextFallback(id, reason, detail = "") {
  const capture = (await captures())[id];
  if (!capture || ["pdf", "page"].includes(capture.fullText?.state)) return;
  await patchCapture(id, c => { c.fullText = { ...c.fullText, state: "saving", reason }; });
  const send = async html => {
    const response = await key("/full-text", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sourceId: capture.sourceId, workspaceId: capture.workspaceId || undefined, url: capture.url, reason, ...(html ? { html } : {}) }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(result.error || "Key could not save the page");
    return result;
  };
  try {
    let result;
    try { result = await send(); } catch (error) {
      const tab = await api.tabs.get(capture.tabId).catch(() => undefined);
      if (!tab || !sameDocument(tab.url, capture.url)) throw error;
      const page = await captureTab(tab.id, {});
      if (!page?.html) throw error;
      result = await send(page.html);
    }
    await patchCapture(id, c => { c.fullText = { state: "page", reason, mode: result.mode === "article" ? "article" : "page", ...(c.fullText?.pdfUrl ? { pdfUrl: c.fullText.pdfUrl } : {}) }; });
  } catch (error) {
    await patchCapture(id, c => { c.fullText = { state: "failed", reason, detail: String(error.message ?? error).slice(0, 300), ...(c.fullText?.pdfUrl ? { pdfUrl: c.fullText.pdfUrl } : {}) }; });
  }
}

/** The page's captions (captions-page.js, the `readCaptions` capability), in the page's own world. */
async function readCaptions(tabId) {
  if (api.scripting) {
    await api.scripting.executeScript({ target: { tabId }, world: "MAIN", files: ["captions-page.js"] });
    // The reader's languages are the page's own (navigator.languages there).
    const [answer] = await api.scripting.executeScript({ target: { tabId }, world: "MAIN", func: () => globalThis.keyReadCaptions(document, { languages: [...(navigator.languages ?? [])].slice(0, 8) }) });
    return answer?.result;
  }
  await api.tabs.executeScript(tabId, { file: "captions-page.js" });
  return (await api.tabs.executeScript(tabId, { code: "keyReadCaptions(document, { languages: [...(navigator.languages || [])].slice(0, 8) })" }))[0];
}
/** The page's captions with their text: a caption file the reader only named is fetched here,
 *  without the person's cookies. Answers as `readCaptions` does, the file's text as `payload`. */
async function captionsWithText(tabId) {
  const found = await readCaptions(tabId);
  if (!found || found.error || found.none || found.payload || !found.track) return found;
  if (!/^https?:\/\//.test(found.track.url)) throw Error("The caption file has no web address");
  const response = await fetch(found.track.url, { credentials: "omit" });
  if (!response.ok) throw Error(`The caption file answered ${response.status}`);
  const text = await response.text();
  if (text.length > 4 * 1024 * 1024) throw Error("The captions are larger than 4 MB");
  return { ...found, payload: { ...found.track, text } };
}
async function startTranscript(id) {
  const capture = (await captures())[id];
  if (!capture) return;
  await patchCapture(id, c => { c.transcript = { state: "looking" }; });
  try {
    const tab = await api.tabs.get(capture.tabId).catch(() => undefined);
    if (!tab || !sameDocument(tab.url, capture.url)) throw Error("The video’s page was left. Open it again, then retry.");
    const found = await captionsWithText(tab.id);
    if (!found || found.error) throw Error(found?.error || "The page did not answer. Reload it, then retry.");
    if (found.none) return void await patchCapture(id, c => { c.transcript = { state: "none", provider: found.provider }; });
    const payload = found.payload;
    if (!payload?.text) throw Error("The captions were empty");
    const track = { language: payload.language || undefined, label: payload.label || undefined, autoGenerated: payload.autoGenerated === true, provider: found.provider };
    await patchCapture(id, c => { c.transcript = { state: "saving", ...track }; });
    const response = await key("/transcript", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sourceId: capture.sourceId, workspaceId: capture.workspaceId || undefined, text: payload.text, format: payload.format, provider: found.provider, ...(track.language ? { language: track.language } : {}), ...(track.label ? { label: track.label } : {}), autoGenerated: track.autoGenerated, url: capture.url, via: payload.via === "panel" ? "panel" : "track" }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok && result.code === "media_off") return void await patchCapture(id, c => { c.transcript = { ...c.transcript, state: "off" }; });
    if (!response.ok) throw Error(result.error || "Key could not save the transcript");
    await patchCapture(id, c => { c.transcript = { state: "saved", ...track, cues: result.cues }; });
  } catch (error) {
    await patchCapture(id, c => { c.transcript = { ...c.transcript, state: "failed", detail: String(error.message ?? error).slice(0, 300) }; });
  }
}

// ── The floating button ──
// Whether it shows is decided here, with the person's settings: off, the block list, the allow
// list, then the page's kind. The kind comes from the page's address and tags (pill-detect.js);
// only when those are not enough, and only for kinds the person turned on, is the page sent to
// Key's preview, once per address. Editors keep their own quote button (content.js) instead.
const siteOf = url => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };
async function pillPreview(tab, enrich = false) {
  const { pillCache = {} } = await api.storage.session.get("pillCache");
  const address = (() => { try { const u = new URL(tab.url); u.hash = ""; return u.href; } catch { return ""; } })();
  if (pillCache[address]) return pillCache[address];
  const { targetPreferences } = await api.storage.local.get("targetPreferences"), { settings } = await api.storage.local.get("settings");
  const remembered = KeyBrowser.targetPreferences(targetPreferences).sites[new URL(tab.url).origin] ?? KeyBrowser.settings(settings).defaultTarget;
  const capture = await captureTab(tab.id, {});
  if (!capture) return undefined;
  const response = await key("/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...capture, ...(remembered?.workspaceId ? { workspaceId: remembered.workspaceId } : {}), enrich }) });
  const preview = await response.json().catch(() => ({}));
  if (!response.ok) return undefined;
  const candidate = preview.candidate ?? {}, match = preview.matches?.find(m => m.certain);
  const record = { itemType: candidate.itemType ?? "", title: String(candidate.title ?? "").slice(0, 300), doi: candidate.doi ?? "", pdfUrl: preview.hints?.find(h => h.mediaType === "application/pdf")?.url ?? "", pageState: preview.pageState ?? "page",
    workspaceId: preview.workspace?.id ?? remembered?.workspaceId ?? "", collectionId: remembered?.workspaceId === preview.workspace?.id ? remembered?.collectionId : undefined, ...(match ? { match: { sourceId: match.sourceId, title: match.title ?? "" } } : {}) };
  const kept = Object.entries(pillCache).slice(-49);
  await api.storage.session.set({ pillCache: Object.fromEntries([...kept, [address, record]]) });
  return record;
}
/** Whether Key's reading list is on (its plugin, org.key.reading): Key's /info says so; an older
 * Key does not, and has it. Asked again after half a minute. */
let readingListKnown = { at: 0, on: true };
async function readingListOn() {
  if (Date.now() - readingListKnown.at < 30_000) return readingListKnown.on;
  const info = await key("/info").then(r => r.ok ? r.json() : null).catch(() => null);
  readingListKnown = { at: Date.now(), on: info?.readingList !== false };
  return readingListKnown.on;
}
async function pillState(tab, facts) {
  const { settings: raw } = await api.storage.local.get("settings"), settings = KeyBrowser.settings(raw);
  const { pillSnooze = {} } = await api.storage.local.get("pillSnooze");
  if ((pillSnooze[siteOf(tab.url)] ?? 0) > Date.now()) return { show: false, reason: "snoozed" };
  const local = KeyBrowser.detectPage({ ...(facts && typeof facts === "object" ? facts : {}), url: tab.url });
  if (!local.category || local.category === "editors") return { show: false, reason: local.category ? "editor" : "nothing" };
  const allowed = c => KeyBrowser.pillAllowed(settings, tab.url, c).show;
  if (local.confident ? !allowed(local.category) : !(local.maybe ?? [local.category]).some(allowed)) return { show: false, reason: "settings" };
  if (!(await token())) return { show: false, reason: "unpaired" };
  let category = local.category, preview;
  // Video pages are known by their address: no page goes to Key until the person adds one.
  if (category !== "video" || !local.confident) {
    preview = await pillPreview(tab).catch(() => undefined);
    if (!preview || preview.pageState !== "page") return { show: false, reason: "preview" };
    category = KeyBrowser.categoryOfType(preview.itemType) ?? (local.confident ? category : undefined);
    if (!category || !allowed(category)) return { show: false, reason: "settings" };
  }
  const { pillPositions = {} } = await api.storage.local.get("pillPositions");
  const capture = (await capturesFor(tab))[0];
  // Plugins' pill actions, only where the page already went to Key (never for a video by address).
  const pluginActions = !preview ? [] : (await contributionsFor(tab.url)).plugins.flatMap(p => (p.pageActions ?? []).filter(a => a.placement === "pill").map(a => ({ pluginId: p.id, id: a.id, title: a.title })));
  return { show: true, category, pdf: !!preview?.pdfUrl, ...(await readingListOn() ? {} : { readingListOff: true }), ...(pluginActions.length ? { pluginActions } : {}), ...(preview?.match ? { inLibrary: preview.match } : {}), ...(capture ? { capture } : {}), ...(Number.isFinite(pillPositions[siteOf(tab.url)]) ? { position: pillPositions[siteOf(tab.url)] } : {}) };
}
async function pillDo(tab, op) {
  if (!["add", "readingList", "transcript", "readPdf"].includes(op)) throw Error("Unknown action");
  const preview = await pillPreview(tab);
  if (!preview || preview.pageState !== "page") throw Error("Key could not read this page");
  const site = new URL(tab.url).origin;
  const { capturePreferences } = await api.storage.local.get("capturePreferences"), { settings } = await api.storage.local.get("settings");
  const defaults = KeyBrowser.settings(settings), choice = KeyBrowser.captureChoice(KeyBrowser.capturePreferences(capturePreferences), site, { fullText: defaults.fullText, transcript: defaults.transcript, readingList: defaults.saveTo === "readingList" });
  let sourceId = preview.match?.sourceId;
  if (!sourceId) {
    const itemType = op === "transcript" && !KeyBrowser.isVideoType(preview.itemType) ? "videoRecording" : preview.itemType;
    const draft = { patch: op === "transcript" && itemType !== preview.itemType ? { itemType } : {}, tags: [], note: "", ...(KeyBrowser.isAcademicType(itemType) ? { fullText: op === "readPdf" ? true : choice.fullText } : {}), ...(KeyBrowser.isVideoType(itemType) ? { transcript: op === "transcript" ? true : choice.transcript } : {}), ...(op === "readingList" || (op === "add" && choice.readingList) ? { readingList: true } : {}), ...(preview.collectionId ? { collectionId: preview.collectionId } : {}) };
    const result = await uiRequest({ keyUi: "save", tabId: tab.id, url: tab.url, workspaceId: preview.workspaceId || undefined, draft, itemType, doi: preview.doi, pdfUrl: preview.pdfUrl || undefined });
    sourceId = result.id;
    // The page is now in the library: later visits show Open.
    const { pillCache = {} } = await api.storage.session.get("pillCache"), address = (() => { const u = new URL(tab.url); u.hash = ""; return u.href; })();
    if (pillCache[address]) { pillCache[address].match = { sourceId, title: result.title ?? "" }; await api.storage.session.set({ pillCache }); }
  } else if (op === "readPdf") {
    // In the library already: its full text is captured the same way when it has none yet.
    await uiRequest({ keyUi: "attachFullText", tabId: tab.id, url: tab.url, workspaceId: preview.workspaceId || undefined, sourceId, title: preview.title, pdfUrl: preview.pdfUrl || undefined, doi: preview.doi });
  }
  // Read PDF: Key opens the source in its reader; the PDF follows as it arrives.
  if (op === "readPdf") await api.tabs.update(tab.id, { url: `key://source/${encodeURIComponent(sourceId)}${preview.workspaceId ? `?w=${encodeURIComponent(preview.workspaceId)}` : ""}` }).catch(() => undefined);
  const capture = (await capturesFor(tab))[0];
  return { state: { inLibrary: { sourceId }, ...(capture ? { capture } : {}) } };
}
async function pillHide(tab, scope) {
  const site = siteOf(tab.url);
  if (!site) return { ok: true };
  if (scope === "day") {
    const { pillSnooze = {} } = await api.storage.local.get("pillSnooze");
    const live = Object.fromEntries(Object.entries(pillSnooze).filter(([, until]) => until > Date.now()).slice(-199));
    await api.storage.local.set({ pillSnooze: { ...live, [site]: Date.now() + 24 * 60 * 60 * 1000 } });
  } else {
    const { settings } = await api.storage.local.get("settings"), current = KeyBrowser.settings(settings);
    await storeSettings(KeyBrowser.settings({ ...current, pill: { ...current.pill, block: [...current.pill.block, site] } }));
  }
  return { ok: true };
}
async function pillPosition(tab, top) {
  if (!Number.isFinite(top)) throw Error("Invalid position");
  const { pillPositions = {} } = await api.storage.local.get("pillPositions"), site = siteOf(tab.url);
  const kept = Object.entries(pillPositions).filter(([k]) => k !== site).slice(-199);
  await api.storage.local.set({ pillPositions: Object.fromEntries([...kept, [site, Math.max(8, Math.min(92, top))]]) });
  return { ok: true };
}
