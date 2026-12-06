/* The extension's settings page: one validated settings object (model.js), saved on each change. */
(async function () {
  const api = globalThis.browser ?? globalThis.chrome;
  const $ = id => document.getElementById(id);
  const send = message => api.runtime.sendMessage(message);
  let noticeTimer;
  const notice = (text, tone = '') => { const n = $('notice'); n.textContent = text; n.dataset.tone = tone; clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { n.textContent = ''; }, 4000); };
  const state = await send({ keyUi: 'state' }).catch(() => ({ paired: false }));
  let settings = KeyBrowser.settings(state.settings);
  const theme = () => { document.documentElement.dataset.theme = settings.theme; };
  theme();
  async function save(change, message = 'Saved') {
    settings = KeyBrowser.settings({ ...settings, ...change });
    const result = await send({ keyUi: 'settings', settings }).catch(() => null);
    notice(result?.ok ? message : 'Settings could not be saved', result?.ok ? '' : 'error');
    theme(); draw();
  }

  // Connection
  const [label, tone, detail] = !state.paired ? ['Not paired', 'attention', 'Not connected to Key yet.'] : state.connected ? ['Connected', 'connected', `Connected to Key${state.workspace?.name ? `, library ${state.workspace.name}` : ''}.`] : ['Offline', 'offline', 'Paired. Key isn’t running, or its browser bridge is turned off.'];
  $('connection-label').textContent = label; $('connection').dataset.state = tone; $('pair-detail').textContent = detail;
  $('pair-steps-row').hidden = !!state.paired; $('disconnect').hidden = !state.paired;
  $('disconnect').onclick = async () => {
    const result = await send({ keyUi: 'disconnect' }).catch(() => null);
    if (result?.ok) { $('connection-label').textContent = 'Not paired'; $('connection').dataset.state = 'attention'; $('pair-detail').textContent = 'Disconnected. Reconnect from Key’s Settings.'; $('pair-steps-row').hidden = false; $('disconnect').hidden = true; }
  };

  // Segmented controls: radio groups with arrow keys.
  for (const id of ['saveTo', 'plainFormat', 'theme']) {
    const group = $(id), buttons = [...group.querySelectorAll('button')];
    for (const b of buttons) b.onclick = () => save({ [id]: b.dataset.value });
    group.onkeydown = e => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return; e.preventDefault();
      const i = buttons.findIndex(b => b.dataset.value === settings[id]), next = buttons[(i + (e.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length];
      next.focus(); next.click();
    };
  }
  for (const id of ['fullText', 'transcript']) $(id).onchange = () => save({ [id]: $(id).checked });
  $('editors').onchange = () => save({ floatingButton: $('editors').checked, pill: { ...settings.pill, categories: { ...settings.pill.categories, editors: $('editors').checked } } });
  $('citeCommand').onchange = () => save({ citeCommand: $('citeCommand').value });
  $('pillEnabled').onchange = () => save({ pill: { ...settings.pill, enabled: $('pillEnabled').checked } });
  for (const box of document.querySelectorAll('[data-category]')) box.onchange = () => {
    const categories = { ...settings.pill.categories, [box.dataset.category]: box.checked };
    save({ pill: { ...settings.pill, categories }, ...(box.dataset.category === 'editors' ? { floatingButton: box.checked } : {}) });
  };
  $('docsClientId').onchange = () => {
    const value = $('docsClientId').value.trim();
    if (value && !KeyBrowser.settings({ docsClientId: value }).docsClientId) return notice('That is not a Google OAuth client ID (it ends in .apps.googleusercontent.com)', 'error');
    save({ docsClientId: value });
  };
  const redirect = $('redirect'); redirect.textContent = api.identity?.getRedirectURL?.() ?? '';

  // Site lists as chips: Enter or comma adds, the close button or Backspace removes.
  function chipEditor(id) {
    const box = $(id), input = document.createElement('input');
    input.type = 'text'; input.className = 'chip-input'; input.placeholder = 'Add a site'; input.setAttribute('aria-label', id === 'allow' ? 'Add a site to always show on' : 'Add a site to never show on'); input.spellcheck = false;
    const commit = () => {
      const value = input.value.replace(/,$/, '').trim(); if (!value) return;
      const pattern = KeyBrowser.sitePattern(value);
      if (!pattern) return notice(`“${value}” is not a site. Use a domain such as nature.com or *.ac.uk.`, 'error');
      input.value = '';
      if (!settings.pill[id].includes(pattern)) save({ pill: { ...settings.pill, [id]: [...settings.pill[id], pattern] } }, `Added ${pattern}`);
    };
    input.onkeydown = e => {
      if (e.isComposing) return;
      if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(); }
      else if (e.key === 'Backspace' && !input.value && settings.pill[id].length) save({ pill: { ...settings.pill, [id]: settings.pill[id].slice(0, -1) } }, 'Removed');
    };
    input.onblur = commit;
    box.onclick = e => { if (e.target === box) input.focus(); };
    box.draw = () => {
      for (const chip of [...box.querySelectorAll('.chip')]) chip.remove();
      for (const pattern of settings.pill[id]) {
        const chip = document.createElement('span'); chip.className = 'chip';
        const text = document.createElement('span'); text.textContent = pattern;
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'chip-remove'; remove.setAttribute('aria-label', `Remove ${pattern}`); remove.append(KeyBrowser.panelIcon(document, 'close', 10));
        remove.onclick = () => { save({ pill: { ...settings.pill, [id]: settings.pill[id].filter(p => p !== pattern) } }, `Removed ${pattern}`); input.focus(); };
        chip.append(text, remove); box.insertBefore(chip, input);
      }
    };
    box.append(input);
    return box;
  }
  const lists = [chipEditor('allow'), chipEditor('block')];

  // Default library and collection, from Key when it is connected.
  let targets;
  async function loadTargets(workspaceId) {
    try { targets = await send({ keyUi: 'targets', ...(workspaceId ? { workspaceId } : {}) }); if (targets?.ok === false) throw Error(); } catch { targets = undefined; }
    drawTargets();
  }
  function drawTargets() {
    const ws = $('defaultWorkspace'), col = $('defaultCollection');
    ws.replaceChildren(); col.replaceChildren();
    const option = (select, value, text) => { const o = document.createElement('option'); o.value = value; o.textContent = text; select.append(o); };
    if (!targets) { option(ws, '', 'Connect Key to choose'); option(col, '', 'No collection'); ws.disabled = col.disabled = true; return; }
    ws.disabled = col.disabled = false;
    for (const w of targets.workspaces ?? [targets.workspace]) option(ws, w.id, w.name);
    ws.value = settings.defaultTarget?.workspaceId ?? targets.workspace.id;
    option(col, '', 'No collection');
    for (const c of KeyBrowser.collectionTree?.(targets.collections ?? []) ?? targets.collections ?? []) option(col, c.id, `${'  '.repeat(c.depth ?? 0)}${c.name}`);
    col.value = settings.defaultTarget?.workspaceId === targets.workspace.id ? settings.defaultTarget.collectionId ?? '' : '';
  }
  $('defaultWorkspace').onchange = async () => { const id = $('defaultWorkspace').value; await save({ defaultTarget: { workspaceId: id } }); await loadTargets(id); };
  $('defaultCollection').onchange = () => save({ defaultTarget: { workspaceId: $('defaultWorkspace').value, ...($('defaultCollection').value ? { collectionId: $('defaultCollection').value } : {}) } });

  $('clear').onclick = async () => {
    const result = await send({ keyUi: 'clearRecent' }).catch(() => null);
    notice(result?.ok ? 'Recent clips cleared' : 'Could not clear recent clips', result?.ok ? '' : 'error');
    if (result?.ok) $('recent-detail').textContent = 'None kept. Source IDs, titles and save times stay on this device only.';
  };
  if (Array.isArray(state.recent)) $('recent-detail').textContent = `${state.recent.length ? `${state.recent.length} kept` : 'None kept'}. Source IDs, titles and save times stay on this device only.`;

  function draw() {
    for (const id of ['saveTo', 'plainFormat', 'theme']) for (const b of $(id).querySelectorAll('button')) { const on = b.dataset.value === settings[id]; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; }
    $('fullText').checked = settings.fullText; $('transcript').checked = settings.transcript; $('editors').checked = settings.pill.categories.editors;
    $('citeCommand').value = settings.citeCommand; $('pillEnabled').checked = settings.pill.enabled;
    for (const box of document.querySelectorAll('[data-category]')) { box.checked = settings.pill.categories[box.dataset.category]; box.disabled = !settings.pill.enabled; }
    $('categories').classList.toggle('off', !settings.pill.enabled);
    if (document.activeElement !== $('docsClientId')) $('docsClientId').value = settings.docsClientId;
    for (const list of lists) list.draw();
  }
  draw();
  if (state.paired && state.connected) await loadTargets(settings.defaultTarget?.workspaceId); else drawTargets();
})();
