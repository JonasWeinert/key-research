/* The saved state's progress lines: the source, then its full text or transcript, each with
 * its own status. The worker runs the jobs; these lines follow them (`keyCapture` messages)
 * and survive the panel closing, since the worker keeps the capture. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  K.createCaptureLines = function ({ doc, send, sourceHref, saved, capture, notice }) {
    const ui = K.panelKit(doc), { el, icon, link, button } = ui;
    const list = el('ol', 'capture-lines'); list.setAttribute('aria-label', 'Saving progress');
    const rows = {};
    const row = which => {
      if (rows[which]) return rows[which];
      const li = el('li', 'capture-line'); li.dataset.part = which;
      const mark = el('span', 'line-mark'); mark.setAttribute('aria-hidden', 'true');
      const body = el('div', 'line-body');
      const head = el('div', 'line-head'); const name = el('span', 'line-name', { source: 'Source', fullText: 'Full text', transcript: 'Transcript' }[which]);
      const status = el('span', 'line-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
      head.append(name, status);
      const detail = el('p', 'line-detail');
      const bar = el('div', 'line-progress'); bar.append(el('span', 'line-progress-fill')); bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', `${name.textContent} progress`);
      const action = el('span', 'line-action');
      body.append(head, detail, bar); li.append(mark, body, action); list.append(li);
      return (rows[which] = { li, mark, status, detail, bar, action, key: '' });
    };
    const markIcon = tone => tone === 'done' ? 'check' : tone === 'error' || tone === 'attention' ? 'alert' : tone === 'quiet' ? 'minus' : '';
    function draw(which, line, actionFor) {
      if (!line) { rows[which]?.li.remove(); delete rows[which]; return; }
      const r = row(which);
      r.li.dataset.tone = line.tone;
      const glyph = markIcon(line.tone); r.mark.replaceChildren(...(glyph ? [icon(glyph, 12)] : []));
      r.status.textContent = line.label;
      r.detail.textContent = line.detail ?? ''; r.detail.hidden = !line.detail;
      r.bar.hidden = line.progress === undefined;
      r.bar.classList.toggle('indeterminate', line.progress === null);
      if (typeof line.progress === 'number') { r.bar.querySelector('.line-progress-fill').style.width = `${Math.round(line.progress * 100)}%`; r.bar.setAttribute('aria-valuenow', String(Math.round(line.progress * 100))); r.bar.setAttribute('aria-valuemin', '0'); r.bar.setAttribute('aria-valuemax', '100'); }
      else { r.bar.removeAttribute('aria-valuenow'); }
      // The action only changes when what it does changes, so focus stays on it.
      const key = actionFor ? actionFor.key : '';
      if (key !== r.key) { r.key = key; r.action.replaceChildren(...(actionFor ? [actionFor.make()] : [])); }
    }
    function update(next = {}) {
      saved = next.saved ?? saved; capture = next.capture === undefined ? capture : next.capture;
      const sourceState = capture?.source && capture.source !== 'saved' ? capture.source : saved?.pending ? 'saving' : saved?.updated ? 'updated' : 'saved';
      const id = saved?.id ?? capture?.sourceId;
      draw('source', K.captureLine(sourceState, 'source'), id && sourceState !== 'saving' ? { key: `open:${id}`, make: () => link('Open', sourceHref(id), { kind: 'quiet small', icon: 'open' }) } : undefined);
      for (const which of ['fullText', 'transcript']) {
        const part = capture?.[which] ?? (saved?.pending && saved[which] ? { state: 'waiting' } : undefined);
        const line = K.captureLine(part, which);
        draw(which, line, line?.retry && capture ? { key: `retry:${which}`, make: () => button('Retry', { kind: 'quiet small', icon: 'refresh', onClick: async () => {
          try { await send({ keyUi: 'captureRetry', id: capture.id, part: which }); } catch (error) { notice?.(error.message, 'error'); }
        } }) } : undefined);
      }
      list.dataset.busy = String(K.captureBusy(capture) || !!saved?.pending);
    }
    update();
    list.update = update;
    return list;
  };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
