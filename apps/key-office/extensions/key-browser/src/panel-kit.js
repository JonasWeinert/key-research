/* Small DOM building blocks shared by the panel's views. Text is always set as text. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  K.panelKit = function (doc) {
    const win = doc.defaultView ?? root;
    const mac = /Mac|iPhone|iPad/.test(win.navigator?.platform ?? win.navigator?.userAgent ?? '');
    function el(tag, className, text) {
      const e = doc.createElement(tag);
      if (className) e.className = className;
      if (text !== undefined && text !== null && text !== '') e.textContent = String(text);
      return e;
    }
    const icon = (name, size) => K.panelIcon(doc, name, size);
    /** A keyboard hint such as ⌘↵, shown on the platform's own modifier. */
    function kbd(keys = 'Mod+Enter') {
      const label = keys.replace('Mod+', mac ? '⌘' : 'Ctrl+').replace('Enter', '↵');
      const k = el('kbd', 'kbd', label); k.setAttribute('aria-hidden', 'true'); return k;
    }
    function button(label, { kind = 'secondary', icon: name, onClick, title, shortcut, type = 'button', className = '' } = {}) {
      const b = el('button', `btn ${kind} ${className}`.trim()); b.type = type;
      if (name) b.append(icon(name));
      if (label) b.append(el('span', 'btn-label', label));
      if (shortcut) { b.append(kbd(shortcut)); b.setAttribute('aria-keyshortcuts', shortcut.replace('Mod', mac ? 'Meta' : 'Control')); }
      if (title) { b.title = title; if (!label) b.setAttribute('aria-label', title); }
      if (onClick) b.addEventListener('click', onClick);
      return b;
    }
    function link(label, href, { kind = 'secondary', icon: name } = {}) {
      const a = el('a', `btn ${kind}`); a.href = href; if (name) a.append(icon(name)); a.append(el('span', 'btn-label', label)); return a;
    }
    /** A full state: icon tile, title, explanation and at most one primary action. */
    function state({ icon: name = 'document', tone = '', title, detail, actions = [], extra }) {
      const s = el('section', `state ${tone}`.trim()); s.setAttribute('aria-labelledby', 'state-title');
      const tile = el('div', 'state-icon'); tile.append(icon(name, 20)); s.append(tile);
      const h = el('h1', '', title); h.id = 'state-title'; s.append(h);
      if (detail) s.append(el('p', 'state-detail', detail));
      if (extra) s.append(extra);
      if (actions.length) { const row = el('div', 'actions'); row.append(...actions); s.append(row); }
      return s;
    }
    /** A native <select> drawn as a compact chip with an icon and a chevron. */
    function chipSelect({ label, options, value, icon: name, onChange, className = '' }) {
      const wrap = el('label', `chip-select ${className}`.trim());
      if (name) wrap.append(icon(name));
      const shown = el('span', 'chip-value'); const select = el('select'); select.setAttribute('aria-label', label);
      for (const [v, text] of options) { const o = el('option', '', text); o.value = v; select.append(o); }
      select.value = value ?? options[0]?.[0] ?? '';
      const sync = () => { shown.textContent = select.selectedOptions[0]?.textContent ?? ''; };
      select.addEventListener('change', () => { sync(); onChange?.(select.value); });
      sync(); wrap.append(shown, icon('chevronDown', 12), select);
      wrap.select = select; return wrap;
    }
    /** A native <select> with Key's own chevron, for form rows. */
    function select({ label, options, value, onChange, className = '' }) {
      const wrap = el('span', `select-wrap ${className}`.trim()), s = el('select'); s.setAttribute('aria-label', label);
      for (const [v, text] of options) { const o = el('option', '', text); o.value = v; s.append(o); }
      s.value = value ?? options[0]?.[0] ?? ''; if (onChange) s.addEventListener('change', () => onChange(s.value));
      wrap.append(s, icon('chevronDown', 12)); wrap.select = s; return wrap;
    }
    function disclosure(summary, { open = false, meta, className = '' } = {}) {
      const d = el('details', `disclosure ${className}`.trim()); d.open = open;
      const s = el('summary'); s.append(icon('chevronRight', 12), el('span', 'disclosure-title', summary));
      if (meta) s.append(el('span', 'disclosure-meta', meta));
      d.append(s); return d;
    }
    function skeleton(rows) {
      const s = el('div', 'skeleton-stack'); s.setAttribute('aria-hidden', 'true');
      for (const r of rows) s.append(el('div', `skeleton ${r}`));
      return s;
    }
    /** Grows a textarea with its text, so titles and notes never scroll inside a box. */
    function autosize(area) {
      const fit = () => { area.style.height = 'auto'; if (area.scrollHeight) area.style.height = `${area.scrollHeight + 2}px`; };
      area.addEventListener('input', fit); win.requestAnimationFrame?.(fit); return area;
    }
    /** Chips with an inline entry: Enter or comma adds, Backspace on empty removes the last. */
    function tokenField({ values, label, placeholder, onChange, max = 200, className = '', collapseAfter = Infinity }) {
      const list = [...values], wrap = el('div', `token-field ${className}`.trim()), input = el('input');
      input.placeholder = placeholder; input.setAttribute('aria-label', label); input.maxLength = 500;
      let expanded = false;
      const draw = () => {
        for (const chip of [...wrap.querySelectorAll('.token, .token-more')]) chip.remove();
        // A long byline shows its first names and a "+N more" chip that opens the rest.
        const visible = expanded || list.length <= collapseAfter + 1 ? list.length : collapseAfter;
        if (visible < list.length) {
          const more = button(`+${list.length - visible} more`, { kind: 'token-more', onClick: () => { expanded = true; draw(); } });
          more.setAttribute('aria-label', `Show all ${list.length} ${label.toLowerCase()}`); wrap.insertBefore(more, input);
        }
        list.forEach((value, i) => {
          if (i >= visible) return;
          const chip = el('span', 'token'); chip.append(el('span', 'token-text', value));
          const remove = button('', { kind: 'token-remove', icon: 'close', title: `Remove ${value}`, onClick: () => { list.splice(i, 1); draw(); onChange([...list]); input.focus(); } });
          chip.append(remove); wrap.insertBefore(chip, wrap.querySelector('.token-more') ?? input);
        });
      };
      const commit = () => { const v = input.value.replace(/,$/, '').trim(); if (v && !list.includes(v) && list.length < max) { list.push(v); draw(); onChange([...list]); } input.value = ''; };
      input.addEventListener('keydown', e => {
        if (e.isComposing) return;
        if ((e.key === 'Enter' && !e.metaKey && !e.ctrlKey) || e.key === ',') { e.preventDefault(); commit(); }
        else if (e.key === 'Backspace' && !input.value && list.length) { list.pop(); draw(); onChange([...list]); }
      });
      input.addEventListener('blur', commit);
      wrap.addEventListener('click', e => { if (e.target === wrap) input.focus(); });
      wrap.append(input); draw(); wrap.input = input; return wrap;
    }
    /** The site's icon: Key's stored icon, else the tab's favicon, else a globe. */
    function siteIcon(...candidates) {
      const box = el('span', 'site-icon');
      // Key's stored icon says whether it is dark ink on transparency; give that a light tile in dark mode.
      if (candidates[0] && typeof candidates[0] === 'object') { const icon = candidates.shift(); if (icon?.tone === 'dark') box.classList.add('needs-tile'); candidates.unshift(icon?.dataUrl); } box.append(icon('globe', 14));
      const src = candidates.find(u => typeof u === 'string' && /^(https?:|data:image\/(png|x-icon|vnd\.microsoft\.icon|gif|jpeg|webp|svg\+xml);)/.test(u));
      if (src) { const img = el('img'); img.alt = ''; img.width = 16; img.height = 16; img.decoding = 'async'; img.referrerPolicy = 'no-referrer'; img.addEventListener('load', () => box.classList.add('loaded')); img.addEventListener('error', () => img.remove()); img.src = src; box.append(img); }
      return box;
    }
    return { el, icon, kbd, button, link, state, chipSelect, select, disclosure, skeleton, autosize, tokenField, siteIcon, mac };
  };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
