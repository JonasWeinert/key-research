// Google Docs as the extension meets it: a canvas-drawn page, the real text event target
// (`iframe.docs-texteventtarget-iframe` holding a contenteditable `role=textbox`) that receives
// typing and paste, a document model with Docs' own cursor and selection, and an HTML export in
// Docs' shape (class-styled spans, `google.com/url?q=` link wrapping, h-ids). No Google code.
document.body.innerHTML = `<div id="docs-chrome"><div id="docs-editor"><div class="kix-appview-editor" tabindex="-1"><div class="kix-page"><canvas class="kix-canvas-tile-content" width="680" height="420"></canvas></div></div></div></div>`;
const frame = document.createElement('iframe'); frame.className = 'docs-texteventtarget-iframe'; frame.tabIndex = -1; frame.setAttribute('aria-hidden', 'true'); frame.style.cssText = 'position:absolute;top:-10000px;width:1px;height:1px';
document.body.append(frame);
const inner = frame.contentDocument; inner.open(); inner.write('<!doctype html><html><body><div contenteditable="true" role="textbox" aria-label="Document content" class="docs-texteventtarget-descendant"></div></body></html>'); inner.close();
const sink = inner.querySelector('[contenteditable]');
// The model: paragraphs of runs. Cursor and selection are Docs' own, not the DOM's.
const model = { paras: [{ style: 'TITLE', runs: [{ text: 'Evidence review' }] }, { runs: [{ text: 'Earlier work ' }, { text: '(Roe, 2020)', link: 'https://cite.test/r/-?k=r&w=w&m=e30' }, { text: ' shows this. New evidence ' }] }], cursor: { p: 1, o: 50 }, anchor: null, pastes: [], history: [] };
const paraText = p => p.runs.map(r => r.text).join('');
const snapshot = () => JSON.stringify(model.paras);
function deleteSelection() {
  if (!model.anchor) return;
  const [a, b] = [model.anchor, model.cursor].sort((x, y) => x.p - y.p || x.o - y.o);
  const flat = model.paras.map(paraText);
  const head = splitAt(a.p, a.o)[0], tail = splitAt(b.p, b.o)[1];
  model.paras.splice(a.p, b.p - a.p + 1, { style: model.paras[a.p].style, runs: [...head, ...tail] });
  model.cursor = { ...a }; model.anchor = null; void flat;
}
function splitAt(pi, offset) {
  const before = [], after = []; let pos = 0;
  for (const r of model.paras[pi].runs) {
    if (pos + r.text.length <= offset) before.push(r); else if (pos >= offset) after.push(r);
    else { before.push({ ...r, text: r.text.slice(0, offset - pos) }); after.push({ ...r, text: r.text.slice(offset - pos) }); }
    pos += r.text.length;
  }
  return [before, after];
}
function insertParas(newParas) {
  model.history.push(snapshot()); deleteSelection();
  const { p, o } = model.cursor, [head, tail] = splitAt(p, o), style = model.paras[p].style;
  const first = { style, runs: [...head, ...newParas[0].runs] };
  if (newParas.length === 1) { first.runs.push(...tail); model.paras.splice(p, 1, first); model.cursor = { p, o: o + paraText(newParas[0]).length }; }
  else {
    const last = newParas.at(-1), rest = newParas.slice(1, -1);
    model.paras.splice(p, 1, first, ...rest, { style: last.style, runs: [...last.runs, ...tail] });
    model.cursor = { p: p + newParas.length - 1, o: paraText(last).length };
  }
  draw();
}
// Docs' paste handler: read text/html (else text/plain) from the event, insert at its cursor.
sink.addEventListener('paste', event => {
  event.preventDefault();
  const html = event.clipboardData.getData('text/html'), text = event.clipboardData.getData('text/plain');
  model.pastes.push({ html, text, focused: inner.activeElement === sink && document.activeElement === frame });
  let paras;
  if (html) {
    const d = new DOMParser().parseFromString(html, 'text/html');
    paras = [...d.body.querySelectorAll('p,h1,h2,h3,div')].filter(e => !e.querySelector('p,h1,h2,h3,div')).map(e => ({ style: /^H\d$/.test(e.tagName) ? `HEADING_${e.tagName[1]}` : undefined, runs: [...e.childNodes].map(n => ({ text: n.textContent, ...(n.nodeName === 'A' ? { link: n.getAttribute('href') } : n.querySelector?.('a') ? { link: n.querySelector('a').getAttribute('href') } : {}) })) }));
    if (!paras.length) paras = [{ runs: [...d.body.childNodes].map(n => ({ text: n.textContent, ...(n.nodeName === 'A' ? { link: n.getAttribute('href') } : {}) })) }];
  } else paras = text.split('\n').map(t => ({ runs: [{ text: t }] }));
  insertParas(paras);
});
sink.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key === 'z') { event.preventDefault(); const prev = model.history.pop(); if (prev) { model.paras = JSON.parse(prev); draw(); } return; }
  if (event.key.length === 1 && !event.metaKey && !event.ctrlKey) { event.preventDefault(); insertParas([{ runs: [{ text: event.key }] }]); }
});
// Clicking the page puts Docs' focus into its text event target, as Docs does.
document.querySelector('.kix-appview-editor').addEventListener('mousedown', event => { event.preventDefault(); frame.focus(); sink.focus(); });
function draw() {
  const c = document.querySelector('canvas').getContext('2d'); c.clearRect(0, 0, 680, 420); let y = 32;
  for (const p of model.paras) { c.font = p.style ? '600 20px sans-serif' : '15px sans-serif'; let x = 24; for (const r of p.runs) { c.fillStyle = r.link ? '#1155cc' : '#202124'; c.fillText(r.text, x, y); x += c.measureText(r.text).width; } y += p.style ? 36 : 26; }
}
draw();
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Docs' export: styled spans, every link wrapped through google.com/url, headings with h. ids.
function exportHtml() {
  const body = model.paras.map((p, i) => {
    const tag = p.style === 'TITLE' ? 'p' : p.style?.startsWith('HEADING_') ? `h${p.style.slice(8)}` : 'p';
    const cls = p.style === 'TITLE' ? 'title c4' : 'c1';
    const runs = p.runs.map(r => r.link ? `<span class="c2"><a class="c6" href="https://www.google.com/url?q=${encodeURIComponent(r.link)}&amp;sa=D&amp;source=editors&amp;ust=1764500000000000&amp;usg=AOvVaw0fixture">${esc(r.text)}</a></span>` : `<span class="c0">${esc(r.text).replace(/ $/, '&nbsp;')}</span>`).join('');
    return `<${tag} class="${cls}"${tag.startsWith('h') ? ` id="h.fixture${i}"` : ''}>${runs}</${tag}>`;
  }).join('');
  return `<html><head><meta content="text/html; charset=UTF-8" http-equiv="content-type"><style type="text/css">.c0{color:#000000}.c1{padding-top:0pt}.c2{color:#1155cc;text-decoration:underline}.title{font-size:26pt}</style></head><body class="c5 doc-content">${body}</body></html>`;
}
globalThis.docsFixture = { model, exportHtml, text: () => model.paras.map(paraText).join('\n'), place: (p, o) => { model.cursor = { p, o }; model.anchor = null; }, select: (a, b) => { model.anchor = a; model.cursor = b; } };
globalThis.fixture = { text: globalThis.docsFixture.text };
