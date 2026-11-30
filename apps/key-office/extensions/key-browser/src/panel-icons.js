/* Original line icons on a 16px grid, drawn with currentColor and no external assets. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const shapes = {
    settings: ['M2.5 4.5h6', 'M11.5 4.5h2', 'M2.5 11.5h2', 'M7.5 11.5h6', { circle: [10, 4.5, 1.5] }, { circle: [6, 11.5, 1.5] }],
    link: ['M6.5 9.5 9.5 6.5', 'M7.2 4.4 8.3 3.3a2.6 2.6 0 0 1 3.7 3.7l-1.1 1.1', 'M8.8 11.6l-1.1 1.1A2.6 2.6 0 0 1 4 9l1.1-1.1'],
    open: ['M9 2.5h4.5V7', 'M13.5 2.5 7.5 8.5', 'M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3'],
    alert: ['M8 6v3', 'M8 11.25v.01', 'M7.1 2.6 1.9 11.8a1 1 0 0 0 .9 1.5h10.4a1 1 0 0 0 .9-1.5L8.9 2.6a1 1 0 0 0-1.8 0Z'],
    refresh: ['M13 3v3h-3', 'M12.6 6A5 5 0 1 0 13 9.5'],
    document: ['M4 1.5h5l3.5 3.5v9.5h-8.5Z', 'M9 1.5V5h3.5', 'M6 8.5h4.5', 'M6 11h3'],
    quote: ['M3 7.5h3.5V12H2.5V8.5c0-3 1-4 3.5-4.5', 'M9.5 7.5H13V12H9V8.5c0-3 1-4 3.5-4.5'],
    save: ['M8 2v8', 'M5 7l3 3 3-3', 'M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2'],
    check: ['M3.5 8.5l3 3 6-7'],
    checkCircle: [{ circle: [8, 8, 6] }, 'M5.5 8.2l1.8 1.8 3.2-3.6'],
    globe: [{ circle: [8, 8, 6] }, 'M2 8h12', 'M8 2c2.2 2.2 2.2 9.8 0 12', 'M8 2c-2.2 2.2-2.2 9.8 0 12'],
    search: [{ circle: [7, 7, 4.5] }, 'M10.5 10.5 14 14'],
    chevronDown: ['M4.5 6.5 8 10l3.5-3.5'],
    chevronRight: ['M6.5 4.5 10 8l-3.5 3.5'],
    close: ['M4.5 4.5l7 7', 'M11.5 4.5l-7 7'],
    plus: ['M8 3.5v9', 'M3.5 8h9'],
    folder: ['M1.75 4.25a1 1 0 0 1 1-1h3.1l1.4 1.5h6a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1Z'],
    library: ['M2.5 2.5h2.5v11H2.5Z', 'M6.5 2.5H9v11H6.5Z', 'M10.3 3.1l2.4-.6 2 10.7-2.4.5Z'],
    pdf: ['M4 1.5h5l3.5 3.5v9.5h-8.5Z', 'M9 1.5V5h3.5', 'M5.75 11.5V8.5h1a1 1 0 0 1 0 2h-1'],
    article: ['M3 2.5h10v11H3Z', 'M5.5 5.5h5', 'M5.5 8h5', 'M5.5 10.5h3'],
    preprint: ['M4 1.5h5l3.5 3.5v9.5h-8.5Z', 'M9 1.5V5h3.5', { circle: [8.25, 10, 2] }, 'M8.25 9v1.1l.7.5'],
    book: ['M3 3a1.5 1.5 0 0 1 1.5-1.5H13v10H4.5A1.5 1.5 0 0 0 3 13Z', 'M3 13a1.5 1.5 0 0 0 1.5 1.5H13v-3'],
    chapter: ['M3 3a1.5 1.5 0 0 1 1.5-1.5H13v10H4.5A1.5 1.5 0 0 0 3 13Z', 'M3 13a1.5 1.5 0 0 0 1.5 1.5H13v-3', 'M9 1.5v5l1.5-1 1.5 1v-5'],
    conference: ['M2 2.5h12v8H2Z', 'M8 10.5v3', 'M5.5 13.5h5', 'M5 7.5l2-2 2 1.5 2.5-2.5'],
    thesis: ['M1.5 6 8 3l6.5 3L8 9Z', 'M4.5 7.5v3.2c1.9 1.4 5.1 1.4 7 0V7.5', 'M14.5 6v4'],
    report: ['M3.5 2.5h9v11h-9Z', 'M6 10.5v-2', 'M8 10.5v-4', 'M10 10.5v-3'],
    dataset: [{ ellipse: [8, 4, 5, 1.75] }, 'M3 4v8c0 1 2.2 1.75 5 1.75S13 13 13 12V4', 'M3 8c0 1 2.2 1.75 5 1.75S13 9 13 8'],
    software: ['M5.5 4.5 2 8l3.5 3.5', 'M10.5 4.5 14 8l-3.5 3.5', 'M9 3 7 13'],
    news: ['M2.5 3h9v9.5a1 1 0 0 0 1 1h-9a1 1 0 0 1-1-1Z', 'M11.5 6h2v6.5a1 1 0 0 1-2 0', 'M4.5 5.5h5', 'M4.5 8h5', 'M4.5 10.5h3'],
    blog: ['M10.5 2.5l3 3-7.5 7.5H3v-3Z', 'M9 4l3 3'],
    encyclopedia: [{ circle: [8, 8, 6] }, 'M8 7.25V11', 'M8 5v.01'],
    video: ['M1.75 3.5h12.5v9H1.75Z', 'M6.75 6v4l3.5-2Z'],
    podcast: ['M6.5 2.5h3v6h-3Z', 'M4 7.5a4 4 0 0 0 8 0', 'M8 11.5v2.5'],
    image: ['M2 2.5h12v11H2Z', { circle: [5.75, 6, 1.25] }, 'M2 11l3.5-3 2.5 2 2-1.5 4 3.5'],
    tag: ['M2 2h5.5l6.5 6.5-5.5 5.5L2 7.5Z', 'M5 5v.01'],
    note: ['M3 2.5h10v8l-3 3H3Z', 'M10 13.5v-3h3', 'M5.5 5.5h5', 'M5.5 8h3'],
    cursor: ['M8 2v12', 'M6 2h4', 'M6 14h4'],
    keyboard: ['M1.5 4h13v8h-13Z', 'M4 6.5h.01', 'M6.5 6.5h.01', 'M9 6.5h.01', 'M11.5 6.5h.01', 'M5 9.5h6'],
    overleaf: ['M8 14c-3.5 0-5.5-2.5-5.5-5.25S5 3 12.5 2c.5 4.5-1.5 9-6 9', 'M4.5 12c1-2.5 3-4.5 5.5-6'],
    list: ['M5.5 4h8', 'M5.5 8h8', 'M5.5 12h8', 'M2.5 4h.01', 'M2.5 8h.01', 'M2.5 12h.01'],
    lock: ['M3.5 7h9v6.5h-9Z', 'M5.5 7V5a2.5 2.5 0 0 1 5 0v2'],
    minus: ['M4 8h8'],
    transcript: ['M2 3.5h12v7H8.5L5.5 13v-2.5H2Z', 'M4.5 6h7', 'M4.5 8h4.5'],
    fullText: ['M4 1.5h5l3.5 3.5v9.5h-8.5Z', 'M9 1.5V5h3.5', 'M6 8h4.5', 'M6 10h4.5', 'M6 12h3'],
  };
  /** The item types Key saves, with the icon and label the panel shows for each. */
  K.itemTypes = [
    ['journalArticle', 'Journal article', 'article'], ['preprint', 'Preprint', 'preprint'], ['conferencePaper', 'Conference paper', 'conference'],
    ['book', 'Book', 'book'], ['bookSection', 'Book chapter', 'chapter'], ['thesis', 'Thesis', 'thesis'], ['report', 'Report', 'report'],
    ['dataset', 'Dataset', 'dataset'], ['computerProgram', 'Software', 'software'], ['newspaperArticle', 'News article', 'news'],
    ['blogPost', 'Blog post', 'blog'], ['encyclopediaArticle', 'Encyclopedia entry', 'encyclopedia'], ['videoRecording', 'Video', 'video'],
    ['podcast', 'Podcast episode', 'podcast'], ['artwork', 'Image', 'image'], ['webpage', 'Web page', 'globe'],
  ];
  K.typeAliases = { article: 'journalArticle', 'article-journal': 'journalArticle', chapter: 'bookSection', 'conference-paper': 'conferencePaper', software: 'computerProgram', video: 'videoRecording', 'web-page': 'webpage', news: 'newspaperArticle', blog: 'blogPost' };
  K.typeIcon = type => (K.itemTypes.find(t => t[0] === (K.typeAliases[type] ?? type)) ?? [])[2] ?? 'document';
  K.panelIcon = function (doc, name, size = 16) {
    const ns = 'http://www.w3.org/2000/svg', svg = doc.createElementNS(ns, 'svg');
    for (const [k, v] of Object.entries({ viewBox: '0 0 16 16', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon' })) svg.setAttribute(k, String(v));
    for (const shape of shapes[name] ?? shapes.document) {
      const add = (tag, attrs) => { const e = doc.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); svg.append(e); };
      if (typeof shape === 'string') add('path', { d: shape });
      else if (shape.circle) add('circle', { cx: shape.circle[0], cy: shape.circle[1], r: shape.circle[2] });
      else if (shape.ellipse) add('ellipse', { cx: shape.ellipse[0], cy: shape.ellipse[1], rx: shape.ellipse[2], ry: shape.ellipse[3] });
    }
    return svg;
  };
  K.panelIconNames = Object.keys(shapes);
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
