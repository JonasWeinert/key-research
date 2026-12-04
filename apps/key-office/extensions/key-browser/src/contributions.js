/* Plugins' declared contributions (Key's plugins.md §5): panel sections, page actions (panel,
 * pill, context menu) and Save-card fields arrive from Key as data. The add-on draws them with
 * this fixed component kit and never evaluates anything a plugin sends. A click runs the
 * plugin's action in Key. The add-on runs only the fixed page capabilities below, and only
 * those Key granted for this plugin on this site (Key asks the person on first use). */
(function (root) {
  const K = root.KeyBrowser ??= {};
  /** The fixed page-capability set plugins can be granted. */
  const CAPABILITIES = ['readSelection', 'readMetadata', 'insertAtCursor', 'clip', 'readCaptions'];
  /** What the add-on reads itself; `insertAtCursor` and `clip` act on Key's answer. */
  const READS = ['readSelection', 'readMetadata', 'readCaptions'];
  const KIT = new Set(['Stack', 'Section', 'Divider', 'Text', 'Markdown', 'Badge', 'Button', 'List', 'ListRow', 'EmptyState', 'Progress', 'Spinner', 'Icon']);
  const TONES = new Set(['default', 'secondary', 'accent', 'success', 'warning', 'danger', 'neutral', 'info']);
  const MAX_NODES = 400, MAX_DEPTH = 12;

  function matches(pattern, url) {
    const parts = String(pattern).split('*');
    if (parts.length === 1) return pattern === url;
    const first = parts[0], last = parts[parts.length - 1];
    if (url.length < first.length + last.length || !url.startsWith(first) || !url.endsWith(last)) return false;
    let rest = url.slice(first.length, url.length - last.length);
    for (const part of parts.slice(1, -1)) { const at = rest.indexOf(part); if (at < 0) return false; rest = rest.slice(at + part.length); }
    return true;
  }
  /** Capabilities the add-on may run: declared by the contribution, in the fixed set, and granted by Key. */
  const allowed = (declared, granted) => (declared ?? []).filter(c => CAPABILITIES.includes(c) && (granted ?? []).includes(c));

  /** Draws a kit tree with the panel's own components. Text is always text; unknown nodes are dropped. */
  function renderKit(doc, node, { onAction } = {}, depth = 0, budget = { nodes: MAX_NODES }) {
    if (!node || typeof node !== 'object' || depth > MAX_DEPTH || budget.nodes-- <= 0 || !KIT.has(node.component)) return null;
    const ui = K.panelKit(doc), { el } = ui, p = node.props ?? {};
    const str = v => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
    const kids = () => (Array.isArray(node.children) ? node.children : []).map(c => renderKit(doc, c, { onAction }, depth + 1, budget)).filter(Boolean);
    const tone = v => (TONES.has(v) ? v : '');
    switch (node.component) {
      case 'Section': {
        const s = el('section', 'kit-section'); if (p.title) s.append(el('h3', 'kit-section-title', str(p.title)));
        const body = el('div', 'kit-section-body'); body.append(...kids()); s.append(body);
        if (p.footer) s.append(el('p', 'kit-footer', str(p.footer)));
        return s;
      }
      case 'Stack': { const s = el('div', 'kit-stack'); s.dataset.direction = p.direction === 'horizontal' ? 'horizontal' : 'vertical'; s.dataset.gap = ['none', 'small', 'medium', 'large'].includes(p.gap) ? p.gap : 'medium'; s.append(...kids()); return s; }
      case 'Divider': return el('hr', 'kit-divider');
      case 'Text': case 'Markdown': { const t = el('p', `kit-text ${['caption', 'headline', 'title', 'monospaced'].includes(p.style) ? p.style : 'body'}`, str(p.text)); if (tone(p.tone)) t.dataset.tone = tone(p.tone); return t; }
      case 'Badge': { const b = el('span', 'kit-badge', str(p.text)); b.dataset.tone = tone(p.tone) || 'neutral'; return b; }
      case 'Icon': return ui.icon(str(p.name) || 'document', 14);
      case 'Button': {
        const name = typeof p.action === 'object' && p.action ? str(p.action.name) : str(p.action);
        return ui.button(str(p.title), { kind: p.variant === 'primary' ? 'primary' : 'secondary', icon: str(p.icon) || undefined, onClick: name && onAction ? () => onAction(name) : undefined });
      }
      case 'List': { const l = el('ul', 'kit-list'); for (const k of kids()) { const li = el('li'); li.append(k); l.append(li); } return l; }
      case 'ListRow': { const r = el('div', 'kit-row'); r.append(el('span', 'kit-row-title', str(p.title))); if (p.subtitle) r.append(el('span', 'kit-row-subtitle', str(p.subtitle))); return r; }
      case 'EmptyState': return ui.state({ icon: 'document', title: str(p.title), detail: str(p.detail ?? p.message) });
      case 'Progress': { const m = el('progress', 'kit-progress'); if (typeof p.value === 'number') m.value = Math.max(0, Math.min(1, p.value)); m.max = 1; return m; }
      case 'Spinner': return el('span', 'kit-spinner');
    }
    return null;
  }

  /** Plugins' panel sections and panel actions under the current view. */
  function createPluginArea({ doc, state, send, notice }) {
    const ui = K.panelKit(doc), { el, button } = ui;
    const plugins = (state.contributions?.plugins ?? []).filter(p => p.panelSections?.length || p.pageActions?.some(a => a.placement === 'panel'));
    if (!plugins.length) return null;
    const area = el('section', 'plugin-area'); area.setAttribute('aria-label', 'From plugins');
    area.append(el('h2', 'plugin-area-title', 'From plugins'));
    for (const plugin of plugins) {
      for (const section of plugin.panelSections ?? []) {
        const box = el('div', 'plugin-section'); box.dataset.plugin = plugin.id;
        box.append(ui.skeleton ? ui.skeleton(['line', 'line short']) : el('p', 'state-detail', 'Loading…'));
        area.append(box);
        void send({ keyUi: 'contribute', tabId: state.tab.id, pluginId: plugin.id, kind: 'panelSection', id: section.id })
          .then(r => { const tree = renderKit(doc, r?.tree); box.replaceChildren(...(tree ? [tree] : [])); box.hidden = !tree; })
          .catch(error => { box.replaceChildren(el('p', 'inline-note attention', `${plugin.name}: ${error.message}`)); });
      }
      const actions = (plugin.pageActions ?? []).filter(a => a.placement === 'panel');
      if (actions.length) {
        const row = el('div', 'plugin-actions');
        for (const action of actions) {
          const b = button(action.title, { icon: action.icon || 'list', title: `${action.title} (${plugin.name})`, onClick: async () => {
            b.disabled = true;
            try { const r = await send({ keyUi: 'contribute', tabId: state.tab.id, pluginId: plugin.id, kind: 'pageAction', id: action.id }); notice?.(r?.message ?? `${plugin.name}: done`, ''); }
            catch (error) { notice?.(`${plugin.name}: ${error.message}`, 'error'); }
            finally { b.disabled = false; }
          } });
          row.append(b);
        }
        area.append(row);
      }
    }
    return area;
  }

  /** Plugins' fields on the Save card, drawn with the card's own controls. */
  function createSaveFields({ doc, state, values }) {
    const ui = K.panelKit(doc), { el } = ui;
    const fields = (state.contributions?.plugins ?? []).flatMap(p => (p.saveFields ?? []).map(f => ({ ...f, pluginId: p.id, pluginName: p.name })));
    if (!fields.length) return null;
    const group = el('div', 'field-list plugin-save-fields'); group.setAttribute('aria-label', 'Plugin fields');
    for (const f of fields) {
      const key = `${f.pluginId}/${f.id}`, row = el('label', 'field-row plugin-field'); row.append(el('span', 'field-label', f.label));
      if (f.input === 'choice') {
        const s = ui.select({ label: f.label, options: [['', 'None'], ...(f.options ?? []).map(o => [o.value, o.label])], value: values[key] ?? '', onChange: v => { values[key] = v; } });
        row.append(s);
      } else if (f.input === 'toggle') {
        const c = el('input'); c.type = 'checkbox'; c.checked = values[key] === true; c.addEventListener('change', () => { values[key] = c.checked; }); row.classList.add('toggle'); row.append(c);
      } else {
        const t = el('input'); t.type = 'text'; t.placeholder = f.placeholder ?? ''; t.value = values[key] ?? ''; t.addEventListener('input', () => { values[key] = t.value; }); row.append(t);
      }
      row.title = f.pluginName; group.append(row);
    }
    group.fields = fields;
    return group;
  }

  /** In the page (scripting.executeScript): the granted reads, bounded. Runs in an isolated world. */
  function readPage(capabilities) {
    const out = {};
    if (capabilities.includes('readSelection')) out.readSelection = { text: String(getSelection?.() ?? '').slice(0, 100000) };
    if (capabilities.includes('readMetadata')) {
      const meta = [...document.querySelectorAll('meta[name],meta[property]')].slice(0, 500).map(m => ({ name: (m.getAttribute('name') ?? m.getAttribute('property')).toLowerCase(), content: (m.getAttribute('content') ?? '').slice(0, 2000) }));
      const jsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 20).map(s => s.textContent.slice(0, 200000));
      out.readMetadata = { url: location.href, title: document.title.slice(0, 1000), meta, jsonLd };
    }
    if (capabilities.includes('readCaptions')) out.readCaptions = { tracks: [...document.querySelectorAll('video track')].slice(0, 20).map(t => ({ kind: t.kind, label: t.label, language: t.srclang, src: t.src })) };
    return out;
  }
  /** In the page: Key's answer at the caret of the focused editor. */
  function insertText(text) {
    const target = document.activeElement;
    if (!target || !(target.isContentEditable || /^(textarea|input)$/i.test(target.tagName))) return false;
    return document.execCommand('insertText', false, String(text));
  }

  const CAPTION_FORMATS = new Set(['youtube-json3', 'segments', 'ted', 'webvtt', 'srt']);
  /** `readCaptions` from the add-on's caption readers (captions-page.js: YouTube's tracks or
   *  transcript panel, Vimeo's tracks, TED's transcript, a page's <track> files), as plugins get
   *  it: { provider, text, format, via, language, label, autoGenerated, tracks } with the raw
   *  caption text in `format` (youtube-json3, segments, ted, webvtt or srt); { provider, none:
   *  true } when the video has none; { provider, error } when it could not be read. `tracks` is
   *  the page's own <track> list, as the capability always offered. */
  function captionResult(found, tracks = []) {
    const base = { provider: typeof found?.provider === 'string' ? found.provider : 'html5', tracks };
    if (!found || typeof found !== 'object') return { ...base, error: 'The page did not answer' };
    if (found.error) return { ...base, error: String(found.error).slice(0, 300) };
    if (found.none || !found.payload) return { ...base, none: true };
    const p = found.payload;
    if (typeof p.text !== 'string' || !p.text || !CAPTION_FORMATS.has(p.format)) return { ...base, error: 'The captions were empty' };
    if (p.text.length > 4 * 1024 * 1024) return { ...base, error: 'The captions are larger than 4 MB' };
    return { ...base, text: p.text, format: p.format, via: p.via === 'panel' ? 'panel' : 'track', language: String(p.language ?? ''), label: String(p.label ?? ''), autoGenerated: p.autoGenerated === true };
  }

  /** In the background: one contribution, end to end. `key(path, init)` reaches Key.
   *  `captions(tabId)`, when given, is the add-on's caption reader (background.js), which
   *  `readCaptions` uses; without it plugins get the page's <track> list only. */
  async function runContribution({ api, key, tab, pluginId, kind, id, value, sourceId, workspaceId, clip, captions }) {
    if (!/^https?:\/\//.test(tab?.url ?? '')) throw Error('Plugins act on web pages only');
    const post = async body => { const r = await key('/contribute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pluginId, kind, id, url: tab.url, ...body }) }); const j = await r.json(); if (!r.ok) throw Error(j.error ?? 'Key could not run the plugin'); return j; };
    let granted = [];
    if (kind !== 'saveField') granted = (await post({ phase: 'grant' })).capabilities ?? [];
    const reads = granted.filter(c => READS.includes(c));
    let results = {};
    if (reads.length) {
      const [frame] = await api.scripting.executeScript({ target: { tabId: tab.id }, func: readPage, args: [reads] }).catch(() => []);
      // Only what was granted leaves the page, whatever the frame answered.
      for (const c of reads) if (frame?.result?.[c] !== undefined) results[c] = frame.result[c];
      // The richer readers, in the page's own world, when the add-on has them.
      if (reads.includes('readCaptions') && typeof captions === 'function') {
        const tracks = Array.isArray(results.readCaptions?.tracks) ? results.readCaptions.tracks : [];
        results.readCaptions = captionResult(await captions(tab.id).catch(error => ({ error: error?.message ?? String(error) })), tracks);
      }
    }
    const answer = await post({ phase: 'run', results, ...(value === undefined ? {} : { value }), ...(sourceId ? { sourceId } : {}), ...(workspaceId ? { workspaceId } : {}) });
    if (typeof answer.insert === 'string' && granted.includes('insertAtCursor')) await api.scripting.executeScript({ target: { tabId: tab.id }, func: insertText, args: [answer.insert] }).catch(() => undefined);
    if (answer.capture === true && granted.includes('clip') && clip) await clip(tab.id);
    return answer;
  }

  K.contributions = { CAPABILITIES, READS, matches, allowed, renderKit, createPluginArea, createSaveFields, runContribution, readPage, insertText, captionResult };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
