/* Key's icons (the Caret K set) for the extension's panel, page notice and floating button. The path data is copied from
   assets/icons/key-icons.json (the app's set; the name after "//" is the icon's name there when it
   differs), so the extension stays plain, dependency-free JS. Do not redraw here: change the JSON
   and copy again. 16-unit grid, one round stroke (1.5 at 16px): `ink` is drawn in the text colour,
   `caret` is the stroke that takes Key's accent (--kx-glyph-caret overrides it, as in the app). */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const shapes = {
    settings: { ink: 'M2.25 5H8.5M12 5H13.75M2.25 11H4M7.5 11H13.75', caret: 'M12 5A1.75 1.75 0 1 1 8.5 5A1.75 1.75 0 0 1 12 5ZM7.5 11A1.75 1.75 0 1 1 4 11A1.75 1.75 0 0 1 7.5 11Z' }, // sliders
    link: { ink: 'M8.25 4.25L9.25 3.25A2.5 2.5 0 0 1 12.75 6.75L11.75 7.75M4.25 8.25L3.25 9.25A2.5 2.5 0 0 0 6.75 12.75L7.75 11.75', caret: 'M6.25 9.75L9.75 6.25' },
    open: { ink: 'M6.75 3.25H4.25A1.5 1.5 0 0 0 2.75 4.75V11.75A1.5 1.5 0 0 0 4.25 13.25H11.25A1.5 1.5 0 0 0 12.75 11.75V9.25M9.75 2.5H13.5V6.25', caret: 'M13.5 2.5L7.75 8.25' }, // external
    alert: { ink: 'M8.69 3.47L13.51 12.03Q14.2 13.25 12.8 13.25L3.2 13.25Q1.8 13.25 2.49 12.03L7.31 3.47Q8 2.25 8.69 3.47ZM8 11.25h.01', caret: 'M8 6.25V8.75' }, // warning
    refresh: { ink: 'M13.25 8A5.25 5.25 0 1 1 11.75 4.25M11.75 1.75V4.25H9.25' }, // retry
    document: { ink: 'M4.75 1.75H9.5L12.75 5V12.75A1.5 1.5 0 0 1 11.25 14.25H4.75A1.5 1.5 0 0 1 3.25 12.75V3.25A1.5 1.5 0 0 1 4.75 1.75Z', caret: 'M5.9 8.5H10.1M5.9 11H8.5' }, // doc
    quote: { ink: 'M3.5 9.75H5V11.25H3.5ZL5 11.25M9.5 9.75H11V11.25H9.5ZL11 11.25', caret: 'M3.5 9.75C3.5 7 4.5 5.25 6.5 4.5M9.5 9.75C9.5 7 10.5 5.25 12.5 4.5' },
    save: { ink: 'M5.25 7.25L8 10L10.75 7.25M2.75 10V12.25A1.5 1.5 0 0 0 4.25 13.75H11.75A1.5 1.5 0 0 0 13.25 12.25V10', caret: 'M8 2.25V10' }, // download
    check: { ink: 'M3 8.5L6.5 12L13 4.5' },
    checkCircle: { ink: 'M13.75 8A5.75 5.75 0 1 1 2.25 8A5.75 5.75 0 0 1 13.75 8Z', caret: 'M5.25 8.25L7.25 10.25L10.75 6' },
    globe: { ink: 'M13.75 8A5.75 5.75 0 1 1 2.25 8A5.75 5.75 0 0 1 13.75 8ZM2.25 8H13.75', caret: 'M8 2.25C6.4 3.75 5.5 5.75 5.5 8C5.5 10.25 6.4 12.25 8 13.75C9.6 12.25 10.5 10.25 10.5 8C10.5 5.75 9.6 3.75 8 2.25Z' },
    search: { ink: 'M11.5 7A4.5 4.5 0 1 1 2.5 7A4.5 4.5 0 0 1 11.5 7Z', caret: 'M10.4 10.4L14 14' },
    chevronDown: { ink: 'M3.5 6L8 10.5L12.5 6' },
    chevronRight: { ink: 'M6 3.5L10.5 8L6 12.5' },
    close: { ink: 'M4 4L12 12M12 4L4 12' },
    more: { ink: 'M3.65 8A0.4 0.4 0 1 1 2.85 8A0.4 0.4 0 1 1 3.65 8ZM8.4 8A0.4 0.4 0 1 1 7.6 8A0.4 0.4 0 1 1 8.4 8ZM13.15 8A0.4 0.4 0 1 1 12.35 8A0.4 0.4 0 1 1 13.15 8Z' },
    plus: { ink: 'M3 8H5.9M10.1 8H13', caret: 'M8 3V13' },
    folder: { ink: 'M2.25 4.5A1.5 1.5 0 0 1 3.75 3H6.1L7.6 4.75H12.25A1.5 1.5 0 0 1 13.75 6.25V11.5A1.5 1.5 0 0 1 12.25 13H3.75A1.5 1.5 0 0 1 2.25 11.5Z' },
    library: { ink: 'M6.75 2.5V13.5M10.25 4.25L13.25 13.5', caret: 'M3 2.5V13.5' }, // books
    pdf: { ink: 'M4.75 1.75H9.5L12.75 5V12.75A1.5 1.5 0 0 1 11.25 14.25H4.75A1.5 1.5 0 0 1 3.25 12.75V3.25A1.5 1.5 0 0 1 4.75 1.75Z', caret: 'M5.9 7.25H10.1M5.9 9.75H10.1V12.25H5.9Z' }, // filePdf
    article: { ink: 'M4.75 1.75H9.5L12.75 5V12.75A1.5 1.5 0 0 1 11.25 14.25H4.75A1.5 1.5 0 0 1 3.25 12.75V3.25A1.5 1.5 0 0 1 4.75 1.75ZM5.9 7H10.1', caret: 'M6.5 10V12.25M9.5 10V12.25' },
    preprint: { ink: 'M4.75 1.75H9.5L12.75 5V12.75A1.5 1.5 0 0 1 11.25 14.25H4.75A1.5 1.5 0 0 1 3.25 12.75V3.25A1.5 1.5 0 0 1 4.75 1.75ZM10.5 10A2.5 2.5 0 1 1 5.5 10A2.5 2.5 0 0 1 10.5 10Z', caret: 'M8 8.75V10.1' },
    book: { ink: 'M8 4.5C6.5 3.25 4.5 2.75 2.25 3V12.25C4.5 12 6.5 12.5 8 13.75C9.5 12.5 11.5 12 13.75 12.25V3C11.5 2.75 9.5 3.25 8 4.5Z', caret: 'M8 4.5V13.75' },
    chapter: { ink: 'M8 4.5C6.5 3.25 4.5 2.75 2.25 3V12.25C4.5 12 6.5 12.5 8 13.75C9.5 12.5 11.5 12 13.75 12.25V3C11.5 2.75 9.5 3.25 8 4.5ZM8 4.5V13.75', caret: 'M10.25 6.5H11.75M10.25 9.25H11.75' }, // bookChapter
    conference: { ink: 'M2.75 8.5H13.25M4.5 8.5V13.75H11.5V8.5', caret: 'M9.25 3.25A1.25 1.25 0 1 1 6.75 3.25A1.25 1.25 0 0 1 9.25 3.25ZM5 8.5C5 7.4 6.2 6.75 8 6.75S11 7.4 11 8.5' },
    thesis: { ink: 'M8 3.25L14.25 6.25L8 9.25L1.75 6.25ZM4.5 7.75V10.75C4.5 11.9 6 12.75 8 12.75S11.5 11.9 11.5 10.75V7.75', caret: 'M14.25 6.25V10.75' },
    report: { ink: 'M4.75 1.75H9.5L12.75 5V12.75A1.5 1.5 0 0 1 11.25 14.25H4.75A1.5 1.5 0 0 1 3.25 12.75V3.25A1.5 1.5 0 0 1 4.75 1.75ZM5.5 12V10M10.5 12V9', caret: 'M8 12V7.5' },
    dataset: { ink: 'M2.75 13.25H13.5M7.1 9.75A0.6 0.6 0 1 1 5.9 9.75A0.6 0.6 0 0 1 7.1 9.75ZM9.85 6A0.6 0.6 0 1 1 8.65 6A0.6 0.6 0 0 1 9.85 6ZM12.85 8.75A0.6 0.6 0 1 1 11.65 8.75A0.6 0.6 0 0 1 12.85 8.75Z', caret: 'M2.75 2.5V13.25' },
    software: { ink: 'M3.75 2.75H12.25A1.5 1.5 0 0 1 13.75 4.25V11.75A1.5 1.5 0 0 1 12.25 13.25H3.75A1.5 1.5 0 0 1 2.25 11.75V4.25A1.5 1.5 0 0 1 3.75 2.75ZM2.25 5.75H13.75', caret: 'M6.5 7.75L5 9.5L6.5 11.25M9.5 7.75L11 9.5L9.5 11.25' },
    news: { ink: 'M4.75 13.25V4.25A1.5 1.5 0 0 1 6.25 2.75H12.25A1.5 1.5 0 0 1 13.75 4.25V11.75A1.5 1.5 0 0 1 12.25 13.25H3.75A1.5 1.5 0 0 1 2.25 11.75V7.25H4.75M7.25 8H11.25M7.25 10.5H11.25', caret: 'M7.25 5.5H11.25' },
    blog: { ink: 'M4.25 2.75H11.75A1.5 1.5 0 0 1 13.25 4.25V11.75A1.5 1.5 0 0 1 11.75 13.25H4.25A1.5 1.5 0 0 1 2.75 11.75V4.25A1.5 1.5 0 0 1 4.25 2.75ZM5.5 8A2.5 2.5 0 0 1 8 10.5M5.5 5.5A5 5 0 0 1 10.5 10.5', caret: 'M6 10.5A0.5 0.5 0 1 1 5 10.5A0.5 0.5 0 0 1 6 10.5Z' },
    encyclopedia: { ink: 'M4.25 2.25H11.75A1.5 1.5 0 0 1 13.25 3.75V12.25A1.5 1.5 0 0 1 11.75 13.75H4.25A1.5 1.5 0 0 1 2.75 12.25V3.75A1.5 1.5 0 0 1 4.25 2.25ZM7.75 10.75L9.25 5.5L10.75 10.75M8.3 9H10.2', caret: 'M5.25 3.75V12.25' },
    video: { ink: 'M3.25 4H8.75A1.5 1.5 0 0 1 10.25 5.5V10.5A1.5 1.5 0 0 1 8.75 12H3.25A1.5 1.5 0 0 1 1.75 10.5V5.5A1.5 1.5 0 0 1 3.25 4Z', caret: 'M10.25 7.25L13.75 4.75V11.25L10.25 8.75' },
    podcast: { ink: 'M8.5 7.5A0.5 0.5 0 1 1 7.5 7.5A0.5 0.5 0 0 1 8.5 7.5ZM5.7 9.8A3.25 3.25 0 1 1 10.3 9.8M3.93 11.57A5.75 5.75 0 1 1 12.07 11.57', caret: 'M8 10.5V14.25' },
    image: { ink: 'M3.75 2.75H12.25A1.5 1.5 0 0 1 13.75 4.25V11.75A1.5 1.5 0 0 1 12.25 13.25H3.75A1.5 1.5 0 0 1 2.25 11.75V4.25A1.5 1.5 0 0 1 3.75 2.75ZM10.75 5.75h.01', caret: 'M2.25 11.5L5.75 8L8.75 11L10.25 9.5L13.25 12.5' },
    tag: { ink: 'M7 3.25H12.25A1.5 1.5 0 0 1 13.75 4.75V11.25A1.5 1.5 0 0 1 12.25 12.75H7L2.25 8ZM6 8h.01', caret: 'M10.5 5.75V10.25' },
    note: { ink: 'M7.5 2.75H4.25A1.5 1.5 0 0 0 2.75 4.25V11.75A1.5 1.5 0 0 0 4.25 13.25H11.75A1.5 1.5 0 0 0 13.25 11.75V8.5', caret: 'M13.75 2.25L7.75 8.25' },
    cursor: { ink: 'M2.75 2.75L12.25 6L8 8L6 12.25Z', caret: 'M9 9L13.25 13.25' },
    keyboard: { ink: 'M3.75 3.5H12.25A2 2 0 0 1 14.25 5.5V10.5A2 2 0 0 1 12.25 12.5H3.75A2 2 0 0 1 1.75 10.5V5.5A2 2 0 0 1 3.75 3.5ZM4.5 6.5h.01M6.85 6.5h.01M9.15 6.5h.01M11.5 6.5h.01', caret: 'M6 9.5H10' },
    overleaf: { ink: 'M13.5 2.25C7.5 2.75 3 5.75 3 9.75A4.25 4.25 0 0 0 11.5 9.75C11.5 8 10.6 6.75 9.5 6C10.5 4.5 11.9 3.25 13.5 2.25ZM8.65 9.75A1.4 1.4 0 1 1 5.85 9.75A1.4 1.4 0 0 1 8.65 9.75Z' },
    list: { ink: 'M2.75 4h.01M2.75 8h.01M2.75 12h.01M6 8H13.25M6 12H13.25', caret: 'M6 4H13.25' },
    lock: { ink: 'M4.75 7H11.25A1.5 1.5 0 0 1 12.75 8.5V12.25A1.5 1.5 0 0 1 11.25 13.75H4.75A1.5 1.5 0 0 1 3.25 12.25V8.5A1.5 1.5 0 0 1 4.75 7ZM5.5 7V5A2.5 2.5 0 0 1 10.5 5V7', caret: 'M8 9.5V11.25' },
    minus: { ink: 'M3 8H13' },
    transcript: { ink: 'M3.75 3.25H12.25A2 2 0 0 1 14.25 5.25V10.75A2 2 0 0 1 12.25 12.75H3.75A2 2 0 0 1 1.75 10.75V5.25A2 2 0 0 1 3.75 3.25ZM4.5 6.75H5.75M4.5 9.25H7.75M10.25 9.25H11.5', caret: 'M8.25 6.75H11.5' },
    fullText: { ink: 'M4.75 1.75H9.5L12.75 5V12.75A1.5 1.5 0 0 1 11.25 14.25H4.75A1.5 1.5 0 0 1 3.25 12.75V3.25A1.5 1.5 0 0 1 4.75 1.75Z', caret: 'M5.75 9.75L7.25 11.25L10.5 8' },
  };
  /** The item types Key saves, with the icon and label the panel shows for each. */
  K.itemTypes = [
    ['journalArticle', 'Journal article', 'article'], ['preprint', 'Preprint', 'preprint'], ['conferencePaper', 'Conference paper', 'conference'],
    ['book', 'Book', 'book'], ['bookSection', 'Book chapter', 'chapter'], ['thesis', 'Thesis', 'thesis'], ['report', 'Report', 'report'],
    ['dataset', 'Dataset', 'dataset'], ['computerProgram', 'Software', 'software'], ['newspaperArticle', 'News article', 'news'],
    ['blogPost', 'Blog post', 'blog'], ['encyclopediaArticle', 'Encyclopedia entry', 'encyclopedia'], ['videoRecording', 'Video', 'video'],
    ['podcast', 'Podcast episode', 'podcast'], ['artwork', 'Image', 'image'], ['webpage', 'Web page', 'globe'],
  ];
  /** Key's and CSL's names for a type, as the Zotero type the panel uses (Key's table: item-types.js). */
  K.typeAliases = {};
  for (const t of K.keyItemTypes ?? []) for (const name of [t.id, t.csl]) if (name !== t.zotero[0] && !(name in K.typeAliases)) K.typeAliases[name] = t.zotero[0];
  Object.assign(K.typeAliases, { 'web-page': 'webpage', news: 'newspaperArticle', blog: 'blogPost' });
  K.typeIcon = type => (K.itemTypes.find(t => t[0] === (K.typeAliases[type] ?? type)) ?? [])[2] ?? 'document';
  /** The caret stroke's colour: the accent, unless the surroundings set --kx-glyph-caret (accent-filled and disabled controls). */
  K.panelIconCaret = 'var(--kx-glyph-caret, var(--kx-accent, currentColor))';
  K.panelIcon = function (doc, name, size = 16) {
    const ns = 'http://www.w3.org/2000/svg', svg = doc.createElementNS(ns, 'svg'), shape = shapes[name] ?? shapes.document;
    for (const [k, v] of Object.entries({ viewBox: '0 0 16 16', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon' })) svg.setAttribute(k, String(v));
    const add = (d, style) => { const e = doc.createElementNS(ns, 'path'); e.setAttribute('d', d); if (style) e.setAttribute('style', style); svg.append(e); };
    if (shape.ink) add(shape.ink);
    if (shape.caret) add(shape.caret, `stroke:${K.panelIconCaret}`);
    return svg;
  };
  /** Key's logo, the Caret K (assets/logo): the chevron in the text colour, the caret in the accent. */
  K.keyMark = function (doc, size = 18) {
    const ns = 'http://www.w3.org/2000/svg', svg = doc.createElementNS(ns, 'svg');
    for (const [k, v] of Object.entries({ viewBox: '0 0 120 120', width: size, height: size, 'aria-hidden': 'true', class: 'key-mark' })) svg.setAttribute(k, String(v));
    const caret = doc.createElementNS(ns, 'rect'), chevron = doc.createElementNS(ns, 'path');
    for (const [k, v] of Object.entries({ x: 30, y: 22, width: 11, height: 76, rx: 5.5, style: 'fill:var(--kx-accent, currentColor)' })) caret.setAttribute(k, String(v));
    for (const [k, v] of Object.entries({ d: 'M84 28 52 60 84 92', fill: 'none', stroke: 'currentColor', 'stroke-width': 12, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) chevron.setAttribute(k, String(v));
    svg.append(caret, chevron);
    return svg;
  };
  K.panelIconNames = Object.keys(shapes);
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
