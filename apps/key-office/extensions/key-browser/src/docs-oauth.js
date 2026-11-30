/* Worker only. Opt-in Google Docs API path for updating a reference list in place.
 *
 * Off unless the user enters their own OAuth client ID (a Google Cloud "Web application"
 * client whose redirect URI is this extension's `https://<id>.chromiumapp.org/`). The token
 * is requested with `chrome.identity.launchWebAuthFlow`, scope `documents` only, held in
 * session storage (never on disk, never in a page) and dropped on any 401.
 * Without a client ID the panel uses the guided path instead: the user selects the old
 * reference list in Docs and Key pastes the new one over that selection.
 */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const SCOPE = 'https://www.googleapis.com/auth/documents';
  const API = 'https://docs.googleapis.com/v1/documents/';
  const HEADINGS = /^(references?|bibliography|works cited|literature cited|reference list|sources|cited works|literatur(verzeichnis)?|quellen(verzeichnis)?|bibliographie|références|referencias|bibliografía|bibliografia|riferimenti( bibliografici)?|referências|literatuur(lijst)?)$/i;
  K.docsClientId = value => typeof value === 'string' && /^[\w-]{6,120}\.apps\.googleusercontent\.com$/.test(value.trim()) ? value.trim() : '';
  K.docsAuthUrl = function (clientId, redirectUri, state) {
    if (!K.docsClientId(clientId)) throw Error('Enter a Google OAuth client ID in Key’s extension options');
    const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    for (const [k, v] of Object.entries({ client_id: clientId.trim(), response_type: 'token', redirect_uri: redirectUri, scope: SCOPE, state, include_granted_scopes: 'false', prompt: 'select_account' })) u.searchParams.set(k, v);
    return u.href;
  };
  K.docsParseRedirect = function (responseUrl, redirectUri, state, now = Date.now()) {
    const u = new URL(responseUrl);
    if (!responseUrl.startsWith(redirectUri)) throw Error('Google returned to an unexpected address');
    const p = new URLSearchParams(u.hash.slice(1));
    if (p.get('error')) throw Error(p.get('error') === 'access_denied' ? 'Google Docs access was not granted' : `Google sign-in failed (${p.get('error')})`);
    if (p.get('state') !== state) throw Error('Google sign-in answered a different request');
    const token = p.get('access_token'), scopes = String(p.get('scope') ?? '').split(/\s+/);
    if (!token || p.get('token_type')?.toLowerCase() !== 'bearer') throw Error('Google returned no access token');
    if (!scopes.includes(SCOPE)) throw Error('Google Docs access was not granted');
    return { token, expiresAt: now + Math.max(60, Math.min(3600, Number(p.get('expires_in')) || 3600)) * 1000 - 30000 };
  };
  async function token(api, clientId, interactive) {
    const store = api.storage.session ?? api.storage.local;
    const { docsToken } = await store.get('docsToken');
    if (docsToken?.clientId === clientId && docsToken.expiresAt > Date.now()) return docsToken.token;
    if (!interactive) return '';
    const redirectUri = api.identity.getRedirectURL(), state = root.crypto.randomUUID();
    const responseUrl = await api.identity.launchWebAuthFlow({ url: K.docsAuthUrl(clientId, redirectUri, state), interactive: true });
    const parsed = K.docsParseRedirect(responseUrl, redirectUri, state);
    await store.set({ docsToken: { ...parsed, clientId } });
    return parsed.token;
  }
  K.docsForget = api => (api.storage.session ?? api.storage.local).remove('docsToken');
  const runText = p => (p.elements ?? []).map(e => e.textRun?.content ?? '').join('');
  // The last reference-list heading and the paragraphs after it, up to the next heading.
  K.docsApiBibliography = function (document) {
    const content = document?.body?.content ?? [];
    const paragraphs = content.filter(e => e.paragraph);
    const heading = p => /^(HEADING_\d|TITLE|SUBTITLE)$/.test(p.paragraph.paragraphStyle?.namedStyleType ?? '');
    for (let i = paragraphs.length - 1; i >= 0; i--) {
      const label = runText(paragraphs[i].paragraph).trim().replace(/[:.]$/, '');
      if (!HEADINGS.test(label) || !heading(paragraphs[i])) continue;
      let end = paragraphs[i].endIndex, j = i + 1;
      for (; j < paragraphs.length && !heading(paragraphs[j]); j++) end = paragraphs[j].endIndex;
      const bodyEnd = content.at(-1)?.endIndex ?? end;
      // The body's final newline can never be deleted.
      return { heading: label, start: paragraphs[i].endIndex, end: Math.min(end, bodyEnd - 1), entries: j - i - 1, toEnd: end >= bodyEnd - 1, bodyEnd };
    }
    return null;
  };
  K.docsApiRequests = function (range, entries) {
    const clean = entries.filter(e => typeof e?.text === 'string' && e.text.trim()).map(e => ({ text: e.text.replace(/[\r\n\u000b]+/g, ' ').trim(), href: typeof e.href === 'string' && /^https:\/\//.test(e.href) ? e.href : '' }));
    if (!clean.length) throw Error('This citation style returned no reference list');
    const requests = [];
    if (range.end > range.start) requests.push({ deleteContentRange: { range: { startIndex: range.start, endIndex: range.end } } });
    let text = '', links = [];
    for (const e of clean) {
      const line = e.text + (e.href ? ' ↗' : '');
      if (e.href) links.push({ start: range.start + text.length + e.text.length + 1, end: range.start + text.length + line.length, href: e.href });
      text += line + '\n';
    }
    // A list running to the end of the body keeps the body's own final newline.
    let at = range.start;
    if (range.toEnd) text = text.slice(0, -1);
    if (at >= range.bodyEnd) { at = range.bodyEnd - 1; text = '\n' + text; }
    requests.push({ insertText: { location: { index: at }, text } });
    requests.push({ updateParagraphStyle: { range: { startIndex: range.start, endIndex: at + text.length }, paragraphStyle: { namedStyleType: 'NORMAL_TEXT' }, fields: 'namedStyleType' } });
    for (const l of links) requests.push({ updateTextStyle: { range: { startIndex: l.start, endIndex: l.end }, textStyle: { link: { url: l.href } }, fields: 'link' } });
    return requests;
  };
  // Read, plan and write one batch against the revision read, re-authorizing once on 401.
  async function withDocument(api, { clientId, docId, interactive = true, fetchImpl = root.fetch.bind(root) }, fields, plan) {
    clientId = K.docsClientId(clientId);
    if (!clientId) return { ok: false, notConfigured: true };
    if (!/^[\w-]{10,200}$/.test(docId ?? '')) throw Error('This is not a Google Docs document');
    for (let attempt = 0; attempt < 2; attempt++) {
      const bearer = await token(api, clientId, interactive);
      if (!bearer) return { ok: false, needsAuthorization: true };
      const headers = { authorization: `Bearer ${bearer}` };
      const read = await fetchImpl(`${API}${encodeURIComponent(docId)}?fields=${encodeURIComponent(fields)}`, { headers });
      if (read.status === 401) { await K.docsForget(api); continue; }
      if (!read.ok) throw Error(read.status === 403 || read.status === 404 ? 'This Google account cannot edit this document' : `Google Docs answered ${read.status}`);
      const document = await read.json(), planned = plan(document);
      if (!planned.requests?.length) return { ok: !planned.error, ...planned, requests: undefined };
      // requiredRevisionId refuses the write if anyone edited the document since it was read.
      const write = await fetchImpl(`${API}${encodeURIComponent(docId)}:batchUpdate`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ requests: planned.requests, writeControl: { requiredRevisionId: document.revisionId } }) });
      if (write.status === 401) { await K.docsForget(api); continue; }
      if (write.status === 400 && /revision/i.test(await write.clone().text())) throw Error('The document changed while updating. Try again.');
      if (!write.ok) throw Error(`Google Docs refused the update (${write.status})`);
      return { ok: true, ...planned, requests: undefined, verified: true };
    }
    throw Error('Google Docs access expired. Authorize again.');
  }
  K.docsApiUpdate = (api, options) => withDocument(api, options, 'revisionId,body.content(startIndex,endIndex,paragraph(paragraphStyle.namedStyleType,elements(textRun.content)))', document => {
    const range = K.docsApiBibliography(document);
    if (!range) return { missing: true, error: 'No reference list found. Insert one first.' };
    const entries = (options.bibliography?.entries ?? []).map(e => typeof e === 'string' ? { text: e } : e);
    return { requests: K.docsApiRequests(range, entries), replaced: range.entries, inserted: entries.length };
  });
  // Linked citations: every run linking to a citation's old address gets its new text and link.
  K.docsApiLinkRuns = function (document) {
    const runs = [];
    for (const block of document?.body?.content ?? []) for (const e of block.paragraph?.elements ?? []) {
      const url = e.textRun?.textStyle?.link?.url;
      if (!url) continue;
      const last = runs.at(-1);
      if (last && last.url === url && last.end === e.startIndex) last.end = e.endIndex; else runs.push({ url, start: e.startIndex, end: e.endIndex });
    }
    return runs;
  };
  K.docsApiRefreshRequests = function (document, changes) {
    const runs = K.docsApiLinkRuns(document), requests = [], matched = new Set();
    const planned = [];
    for (const change of changes) {
      if (typeof change?.from !== 'string' || typeof change.text !== 'string' || !change.text.trim() || !/^https:\/\//.test(change.to ?? '')) continue;
      for (const run of runs) if (run.url === change.from) { planned.push({ ...run, change }); matched.add(change); }
    }
    for (const p of planned.sort((a, b) => b.start - a.start)) {
      const text = p.change.text.replace(/[\r\n\u000b]+/g, ' ');
      requests.push({ deleteContentRange: { range: { startIndex: p.start, endIndex: p.end } } });
      requests.push({ insertText: { location: { index: p.start }, text } });
      requests.push({ updateTextStyle: { range: { startIndex: p.start, endIndex: p.start + text.length }, textStyle: { link: { url: p.change.to } }, fields: 'link' } });
    }
    return { requests, updated: matched.size };
  };
  K.docsApiRefresh = (api, options) => withDocument(api, options, 'revisionId,body.content(paragraph(elements(startIndex,endIndex,textRun(textStyle.link.url))))', document => K.docsApiRefreshRequests(document, options.refresh ?? []));
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
