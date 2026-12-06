/* The loops. Each is a drawn scene plus a script, in the format of docs/design/help-options.
   highlight, cite, add, search and links are that prototype's scenes, unchanged; the rest are new here. All copy is sample copy. */
(() => {
  const rows = (n) => [["Open peer review at scale: two years on", "Varga & Marques", 2023], ["Specification curves for the working scientist", "Brenner et al.", 2022], ["FAIR data in the long tail of science", "Ruiz & Whitfield", 2022], ["Citation advantage of open access articles", "Haddad & Marques", 2021], ["Replication in the many-labs era", "Okafor & Lund", 2021], ["Sample size planning in preregistrations", "Tanaka & Petersen", 2020], ["Publication bias corrections compared", "Raman & Brenner", 2019], ["A rapid test for reviewer bias", "Lund", 2017]]
    .slice(0, n).map((r) => `<div class="m-row"><span>${r[0]}</span><em>${r[1]}</em><em>${r[2]}</em></div>`).join("");

  /* Key's citation finder, as it opens over Word, LibreOffice, the browser and Overleaf. */
  const finder = `<div class="finder m-pop"><div class="fq">${ic("search", "s12")}<span data-type class="fqq"></span></div>
    <div class="fr one"><b>Preregistration and the shrinking effect</b><small>Okafor, Brenner &amp; Tanaka · 2023 · highlighted, 4 notes</small></div>
    <div class="fr"><b>Sample size planning in preregistrations</b><small>Tanaka &amp; Petersen · 2020</small></div>
    <div class="fr"><b>Replication in the many-labs era</b><small>Okafor &amp; Lund · 2021</small></div>
    <div class="ff"><span>${mark()} Key</span><i></i><span class="m-btn">p. 2</span><span class="m-btn pri ins">Insert</span></div></div>`;
  const page = `<div class="wp-page"><h5>What preregistration changes</h5>
    <p>Flexible analysis inflates published effects. Once the plan is fixed in advance, the median effect falls by about half<span class="anc"></span> <span class="m-chip cit">(Okafor et al., 2023, p. 2)</span>.</p>
    <p class="dim">Registered reports go further and decide publication on the plan alone, before any result is known.</p>
    <h6>References</h6><p class="ref">Okafor, A., Brenner, L., &amp; Tanaka, M. (2023). Preregistration and the shrinking effect: Evidence from 412 psychology studies. <i>Journal of Open Research Practice, 5</i>(2), 113–125.</p></div>`;
  const wpSteps = (btn) => [["step", 0], ["move", btn, "c", 800], ["zoom", btn, 1.5], ["click"], ["zoom", null, 1], ["on", "s-find"], ["wait", 500],
    ["step", 1], ["zoom", ".finder", 1.35], ["type", ".fqq", "prereg", 110], ["on", "s-res"], ["wait", 600], ["move", ".fr.one", "c", 600], ["click"], ["on", "s-pick"], ["wait", 400], ["move", ".ins", "c", 500], ["click"],
    ["step", 2], ["zoom", null, 1], ["off", "s-find"], ["on", "s-cited"], ["wait", 400], ["zoom", ".cit", 1.5], ["wait", 1300],
    ["step", 3], ["zoom", ".ref", 1.25], ["wait", 1700]];

  Object.assign(DEMOS, {
    /* ---- Citing outside Key ---- */
    word: {
      html: `<div class="m-app sc-wp wd"><div class="wp-title"><i></i><i></i><i></i><b>Chapter 2.docx</b></div>
        <div class="wp-tabs"><span>Home</span><span>Insert</span><span>Layout</span><span>References</span><span>Review</span><span class="on">Key</span></div>
        <div class="wp-rib"><span class="rb citeb">${ic("cite", "s14")}<em>Insert Citation</em></span><span class="rb">${ic("list", "s14")}<em>Citations</em></span><span class="rb">${ic("bibliography", "s14")}<em>Bibliography</em></span><span class="rb">${ic("retry", "s14")}<em>Refresh</em></span><span class="rb">${ic("checkCircle", "s14")}<em>Check References</em></span></div>
        ${page}${finder}</div>`,
      caps: ["In Word, choose Insert Citation on the Key tab.", "Key's citation finder opens over Word. Type a few letters and choose the source.", "Key inserts the citation at the cursor, with the page number.", "Key adds the source to the reference list, in the document's citation style."],
      steps: wpSteps(".citeb"),
    },
    libre: {
      html: `<div class="m-app sc-wp lo"><div class="wp-title"><i></i><i></i><i></i><b>Chapter 2.odt · LibreOffice Writer</b></div>
        <div class="wp-tabs"><span>File</span><span>Edit</span><span>View</span><span>Insert</span><span>Format</span><span>Tools</span><span class="on keym">Key</span></div>
        <div class="wp-rib lo-tb"><span class="m-fld">Liberation Serif</span><span class="m-fld sm">12 pt</span><span class="sp"></span></div>
        ${page}<div class="lo-menu m-pop"><span class="mi citeb">Insert Citation…</span><span class="mi">Insert from Key…</span><u></u><span class="mi">Connect to Key…</span><span class="mi">Disconnect</span></div>${finder}</div>`,
      caps: ["In Writer, open the Key menu and choose Insert Citation.", "Key's citation finder opens over the document. Choose the source.", "Key inserts the citation at the cursor.", "Key adds the source to the reference list, in the document's citation style."],
      steps: [["step", 0], ["move", ".keym", "c", 800], ["click"], ["on", "s-menu"], ["wait", 350], ["move", ".citeb", "c", 500], ["zoom", ".lo-menu", 1.4], ["click"], ["off", "s-menu"], ...wpSteps(".citeb").slice(5)],
    },
    browser: {
      html: `<div class="m-app sc-br"><div class="br-top"><i></i><i></i><i></i><span class="br-url">journals.example.org/open-research/5/2/113</span><span class="br-ext">${mark()}</span></div>
        <div class="br-page"><small>Journal of Open Research Practice · Volume 5, Issue 2</small><b>Preregistration and the shrinking effect: evidence from 412 psychology studies</b><em>Adaeze Okafor, Lena Brenner, Mio Tanaka</em>
          <p>Researchers make many choices between collecting data and reporting a result: which cases to exclude, which covariates enter a model, which outcome is reported. Each choice is defensible on its own, yet together they let a researcher find an effect that the data only weakly support.</p>
          <p>Preregistration answers this by fixing the analysis before the data are seen. Whether this changes the results that reach print is an empirical question.</p></div>
        <div class="br-pop m-pop"><div class="bh">${mark()}<b>Save to Key</b><span class="ws">Thesis</span></div>
          <div class="found"><i></i><b>Preregistration and the shrinking effect</b><span>Okafor, Brenner &amp; Tanaka · 2023</span><em>PDF found through your library sign-in</em></div>
          <div class="ft"><span class="m-btn">Chapter 2</span><span class="sp"></span><span class="m-btn pri sv">Save</span></div>
          <div class="ok">${ic("checkCircle", "s14")}Saved to Thesis, with its PDF</div></div></div>`,
      caps: ["On an article, a page or a video, click Key in the browser's toolbar.", "Key reads the title, authors and year, and downloads the PDF with your browser's sign-in.", "Click Save. The source is added to your library."],
      steps: [["step", 0], ["move", ".br-ext", "c", 900], ["zoom", ".br-ext", 1.4], ["click"], ["on", "s-pop"], ["wait", 400],
        ["step", 1], ["zoom", ".br-pop", 1.5], ["on", "s-found"], ["wait", 1600],
        ["step", 2], ["move", ".sv", "c", 600], ["click"], ["on", "s-saved"], ["wait", 1800]],
    },
    fulltext: {
      html: `<div class="m-app sc-ft"><div class="ft-key"><h6>${mark()}Thesis · Chapter 2</h6>
          <div class="ft-row"><b>Open peer review at scale: two years on</b><span>Varga &amp; Marques · 2023</span><i class="ft-chip ok">PDF</i></div>
          <div class="ft-row sel"><b>Preregistration and the shrinking effect</b><span>Okafor et al. · 2023</span><i class="ft-chip no">No PDF</i><i class="ft-chip ok got">PDF</i><span class="m-btn fpb">Find PDF</span></div>
          <div class="ft-row"><b>Specification curves for the working scientist</b><span>Brenner et al. · 2022</span><i class="ft-chip ok">PDF</i></div></div>
        <div class="ft-br"><div class="ft-tabs"><span>Mail</span><span>Calendar</span><span class="grp">Key</span><span class="on">Preregistration and the shr…</span></div>
          <div class="ft-pg"><small>Access provided by Northfield University Library</small><b>Preregistration and the shrinking effect: evidence from 412 psychology studies</b><span class="ft-dl">Download PDF</span>
            <p>Researchers make many choices between collecting data and reporting a result: which cases to exclude, which covariates enter a model, which outcome is reported.</p></div></div></div>`,
      caps: ["In Key, choose Find PDF on a source that has no PDF.", "Key opens the article in a background tab of your browser, where you are already signed in to your library.", "Key takes the PDF, closes the tab and attaches the PDF to the source."],
      steps: [["step", 0], ["move", ".fpb", "c", 900], ["zoom", ".ft-row.sel", 1.25], ["click"], ["wait", 400],
        ["step", 1], ["zoom", null, 1], ["on", "s-tab"], ["wait", 1700], ["on", "s-pdf"], ["wait", 1100],
        ["step", 2], ["off", "s-tab"], ["on", "s-got"], ["zoom", ".ft-row.sel", 1.25], ["wait", 2000]],
    },
    overleaf: {
      html: `<div class="m-app sc-ol"><div class="ol-top">${brand("overleaf", "s16")}<b>thesis</b><span class="sp"></span><span class="m-btn kxb">${mark()}Cite</span><span class="m-btn olr">Recompile</span></div>
        <div class="ol-files"><span>${ic("folder", "s12")}chapters</span><span class="sub on">chapter2.tex</span><span class="sub">chapter3.tex</span><span class="bibf">references.bib<em>+1</em></span><span>main.tex</span></div>
        <div class="ol-src"><span class="ln">14</span><code>\\section{What preregistration changes}</code><br><span class="ln">15</span><br><span class="ln">16</span><code>Flexible analysis inflates published effects. Once</code><br><span class="ln">17</span><code>the plan is fixed in advance, the median effect</code><br><span class="ln">18</span><code>falls by about half<span class="anc"></span><span class="ck">~\\cite{okafor2023}</span>.</code><br><span class="ln">19</span></div>
        <div class="ol-pdf"><div class="pg"><b>2 What preregistration changes</b><p>Flexible analysis inflates published effects. Once the plan is fixed in advance, the median effect falls by about half<span class="cn"> [1]</span>.</p><h6>References</h6><p class="ref">[1] A. Okafor, L. Brenner, and M. Tanaka. Preregistration and the shrinking effect. <i>J. Open Res. Pract.</i>, 5(2):113–125, 2023.</p></div></div>
        ${finder}</div>`,
      caps: ["In your Overleaf project, choose Cite.", "Choose the source in Key's citation finder.", "Key writes the \\cite command at the cursor.", "Key adds the entry to the project's .bib file, so the document compiles."],
      steps: [["step", 0], ["move", ".kxb", "c", 800], ["click"], ["on", "s-find"], ["wait", 400],
        ["step", 1], ["zoom", ".finder", 1.35], ["type", ".fqq", "prereg", 110], ["on", "s-res"], ["wait", 500], ["move", ".fr.one", "c", 600], ["click"], ["on", "s-pick"], ["move", ".ins", "c", 500], ["click"],
        ["step", 2], ["zoom", null, 1], ["off", "s-find"], ["on", "s-cited"], ["zoom", ".ck", 1.6], ["wait", 1300],
        ["step", 3], ["zoom", null, 1], ["on", "s-bib"], ["wait", 500], ["move", ".olr", "c", 600], ["click"], ["on", "s-pdf"], ["zoom", ".ol-pdf .pg", 1.3], ["wait", 1700]],
    },
    /* ---- Reference managers ---- */
    zotero: {
      html: `<div class="m-app sc-zo"><div class="pane zp"><div class="ph">${brand("zotero", "s16")}<b>Zotero</b><em>My Library</em></div>
          <div class="zr">Open peer review at scale</div><div class="zr">Specification curves for the working scientist</div><div class="zr">FAIR data in the long tail of science</div><div class="zr">Replication in the many-labs era</div><div class="zr tagrow">Sample size planning<span class="tg">to read</span></div></div>
        <div class="mid"><svg viewBox="0 0 60 80"><path class="ar a1" d="M8 26h42m-7-7 7 7-7 7"/><path class="ar a2" d="M52 56H10m7-7-7 7 7 7"/></svg><span class="cnt"><b class="n1">1,204</b> items</span></div>
        <div class="pane kp"><div class="ph">${mark()}<b>Key</b><em>Thesis</em></div>
          <div class="kr r1"><span>Open peer review at scale</span></div><div class="kr r2"><span>Specification curves for the working scientist</span></div><div class="kr r3"><span>FAIR data in the long tail of science</span></div><div class="kr r4"><span>Replication in the many-labs era</span></div><div class="kr r5 tagrow"><span>Sample size planning</span><span class="tg">to read</span></div>
          <div class="ks">${ic("checkCircle", "s12")}Collections, tags, notes and PDFs came along</div></div></div>`,
      caps: ["Key reads your Zotero library: items, collections, tags, notes and PDFs.", "Your Zotero library is not changed. You can keep using Zotero.", "With sync on, a change in Zotero appears in Key. You can also send Key's changes to Zotero."],
      steps: [["step", 0], ["on", "s-flow"], ["wait", 1900], ["step", 1], ["on", "s-done"], ["zoom", ".kp", 1.25], ["wait", 1600],
        ["step", 2], ["zoom", null, 1], ["move", ".kp .tagrow", "e", 700], ["click"], ["on", "s-tag"], ["wait", 500], ["on", "s-back"], ["wait", 1900]],
    },
    endnote: {
      html: `<div class="m-app sc-en"><div class="enf"><span class="fi">${brand("endnote", "s20")}</span><b>My EndNote Library.enl</b><em>Documents / EndNote</em></div>
        <div class="en-arrow">${ic("arrowDown", "s14")}<span>Key follows this file</span></div>
        <div class="en-lib"><div class="m-tb"><b>Thesis</b><span class="sp"></span><span class="m-chip seen">3 new from EndNote</span></div><div class="m-row new n1"><span>Open science, closed doors</span><em>Whitfield</em><em>2024</em></div><div class="m-row new n2"><span>The reviewer's dilemma</span><em>Marques &amp; Lund</em><em>2024</em></div>${rows(5)}</div></div>`,
      caps: ["Choose your EndNote library file.", "Key imports the references and watches the file for changes.", "A reference you add in EndNote is added to Key."],
      steps: [["step", 0], ["move", ".enf", "c", 800], ["click"], ["on", "s-link"], ["wait", 900], ["step", 1], ["on", "s-lib"], ["wait", 1500], ["step", 2], ["on", "s-new"], ["zoom", ".en-lib .m-tb", 1.3], ["wait", 1800]],
    },

    /* ---- Inside Key (from the help prototype) ---- */
    highlight: {
      html: `<div class="m-app sc-hl"><div class="page"><b>Preregistration and the shrinking effect</b><small>Okafor, Brenner &amp; Tanaka · 2023</small>
        <p>Researchers make many choices between collecting data and reporting a result: which cases to exclude, which covariates enter a model, which outcome is reported. <span class="sel">Each choice is defensible on its own, yet together they let a researcher find an effect that the data only weakly support.</span> Simulations suggest that such flexibility can double the rate of false positives.</p>
        <p>Preregistration answers this by fixing the analysis before the data are seen. Registered reports go further and decide publication on the plan alone. Whether this changes the results that reach print is an empirical question.</p>
        <p>Here we compare 412 studies, matched on subfield, design and journal, of which 206 were preregistered.</p></div>
        <div class="bar m-pop"><i style="background:#f6d55c"></i><i class="g" style="background:#8fd16a"></i><i style="background:#7fb6f5"></i><i style="background:#f29fb6"></i><u></u><span class="m-btn nb">Note</span><span class="m-btn">Cite</span></div>
        <div class="notes"><h6>Notes</h6><div class="card"><q>Each choice is defensible on its own, yet together they let a researcher find an effect…</q><p data-type></p><span class="m-chip">Okafor et al. 2023, p. 2</span></div></div></div>`,
      caps: ["Drag across a passage to select it.", "Choose a colour. Key saves the highlight with its page number.", "Choose Note to write a note next to the highlight.", "The note includes a citation that opens this passage."],
      steps: [["step", 0], ["move", ".sel", "s", 700], ["zoom", ".sel", 1.55], ["down"], ["on", "s-sel"], ["move", ".sel", "e", 1500], ["up"], ["wait", 300],
        ["step", 1], ["on", "s-bar"], ["wait", 350], ["move", ".bar .g", "c", 600], ["click"], ["on", "s-hl"], ["wait", 600],
        ["step", 2], ["move", ".bar .nb", "c", 500], ["click"], ["zoom", null, 1], ["on", "s-note"], ["wait", 600], ["type", ".card p", "Use for ch. 2: the case for fixing the plan first.", 28],
        ["step", 3], ["on", "s-chip"], ["wait", 300], ["move", ".card .m-chip", "c", 600], ["zoom", ".card", 1.5], ["wait", 1600]],
    },
    cite: {
      html: `<div class="m-app sc-ci"><div class="m-tb"><b>Chapter 2</b><span class="sp"></span><span class="m-btn style"><span class="a">APA 7th</span><span class="b">Vancouver</span></span></div>
        <div class="doc"><h5>What preregistration changes</h5>
        <p>Flexible analysis inflates published effects. Once the plan is fixed in advance, the median effect falls by about half<span data-type class="ty"></span><span class="anc"><span class="pick m-pop"><span class="pr"><b>Preregistration and the shrinking effect</b><small>Okafor, Brenner &amp; Tanaka · 2023 · in your library</small></span><span class="pr"><b>Replication in the many-labs era</b><small>Okafor &amp; Lund · 2021 · in your library</small></span><span class="pr"><b>Okapi BM25 revisited</b><small>Found online · not in your library</small></span></span></span> <span class="m-chip"><span class="a">(Okafor et al., 2023)</span><span class="b">[1]</span></span>.</p>
        <h6>References</h6><p class="ref"><span class="a">Okafor, A., Brenner, L., &amp; Tanaka, M. (2023). Preregistration and the shrinking effect: Evidence from 412 psychology studies. <i>Journal of Open Research Practice, 5</i>(2), 113–125.</span><span class="b">1. Okafor A, Brenner L, Tanaka M. Preregistration and the shrinking effect: evidence from 412 psychology studies. J Open Res Pract. 2023;5(2):113–25.</span></p></div></div>`,
      caps: ["In a Key note or document, type @ and a few letters.", "Choose the source. Key searches your library first, then online.", "Key adds the source to the reference list.", "When you change the citation style, Key reformats every citation."],
      steps: [["step", 0], ["zoom", ".ty", 1.6], ["wait", 300], ["type", ".ty", " @oka", 160], ["on", "s-pick"], ["wait", 500],
        ["step", 1], ["move", ".pick .pr", "c", 650], ["click"], ["off", "s-pick"], ["clear", ".ty"], ["on", "s-cited"], ["wait", 700],
        ["step", 2], ["zoom", ".ref", 1.22], ["wait", 1300],
        ["step", 3], ["zoom", null, 1], ["move", ".style", "c", 800], ["click"], ["on", "s-style"], ["wait", 500], ["zoom", ".ref", 1.22], ["wait", 1700]],
    },
    add: {
      html: `<div class="m-app sc-ad"><div class="m-tb"><b>All sources</b><span class="sp"></span><span class="m-fld">Search</span><span class="m-btn pri addb">+ Add</span></div>
        <div class="m-row new"><span>Preregistration and the shrinking effect</span><em>Okafor et al.</em><em>2023</em></div>${rows(8)}
        <div class="m-dim"></div><div class="sh m-pop"><b>Add a source</b><div class="inp"><span data-type class="doi"></span></div>
        <div class="found"><i></i><b>Preregistration and the shrinking effect</b><span>Okafor, Brenner &amp; Tanaka · Journal of Open Research Practice · 2023</span><em>Open-access PDF found</em></div>
        <div class="ft"><span class="m-btn">Cancel</span><span class="m-btn pri go">Add to library</span></div></div></div>`,
      caps: ["Choose Add, or drop a PDF anywhere on the window.", "Paste a DOI, a link or a title.", "Key looks up the title, authors and year, and searches for an open-access PDF.", "The source is added to your library."],
      steps: [["step", 0], ["move", ".addb", "c", 800], ["zoom", ".addb", 1.5], ["click"], ["zoom", null, 1], ["on", "s-sheet"], ["wait", 500],
        ["step", 1], ["zoom", ".sh", 1.45], ["keys", "⌘V"], ["type", ".doi", "10.5555/key-demo.1", 22], ["wait", 500],
        ["step", 2], ["on", "s-found"], ["wait", 1300], ["move", ".go", "c", 600], ["click"],
        ["step", 3], ["zoom", null, 1], ["on", "s-row"], ["wait", 500], ["move", ".m-row.new", "s", 700], ["zoom", ".m-row.new span", 1.4], ["wait", 1500]],
    },
    search: {
      html: `<div class="m-app sc-se"><div class="q">${ic("search", "s12")}<span data-type class="qq"></span></div>
        <div class="res r1"><b>Preregistration and the shrinking effect</b><p>… <mark>preregistered</mark> studies reported a median <mark>effect</mark> of g = 0.24, against 0.48 for their matched counterparts …</p><small>Okafor et al. 2023 · p. 3</small></div>
        <div class="res r2"><b>Sample size planning in preregistrations</b><p>… when a <mark>preregistration</mark> fixes the sample, the reported <mark>effect</mark> <mark>sizes</mark> are less exposed to optional stopping …</p><small>Tanaka &amp; Petersen 2020 · p. 7</small></div>
        <div class="res r3"><b>Analytic flexibility in published behavioural research</b><span class="m-chip">By meaning</span><p>… results weaken once the analysis plan is settled before any data are collected …</p><small>Brenner &amp; Raman 2018 · p. 4</small><span class="m-btn pri open">Open at p. 4</span></div></div>`,
      caps: ["Type a question or a few words. Key searches titles, notes and full text.", "Key marks the matching words in each passage.", "With the on-device search model, Key also finds passages that use different words.", "Open a result to go to that page."],
      steps: [["step", 0], ["keys", "⌘⇧F"], ["zoom", ".q", 1.4], ["type", ".qq", "does preregistration reduce effect sizes", 32], ["wait", 300],
        ["step", 1], ["zoom", null, 1], ["on", "s-res"], ["wait", 700], ["zoom", ".r1 p", 1.22], ["wait", 1400],
        ["step", 2], ["zoom", ".r3", 1.22], ["wait", 1500],
        ["step", 3], ["move", ".r3 b", "c", 700], ["on", "s-hover"], ["wait", 300], ["move", ".open", "c", 500], ["click"], ["wait", 1200]],
    },
    links: {
      html: `<div class="m-app sc-li"><svg class="wires"><path class="w1" d="M175 62 C230 62 250 90 270 120"/><path class="w2" d="M355 140 C400 140 420 110 440 96"/><path class="w3" d="M120 230 C120 190 180 170 205 160"/><path class="w4" d="M455 240 C455 200 400 175 355 165"/></svg>
        <div class="n src"><h6>Source</h6><b>Preregistration and the shrinking effect</b><p>Okafor et al. · 2023</p></div>
        <div class="n hi"><h6>Highlight · p. 2</h6><q>Each choice is defensible on its own…</q></div>
        <div class="n no"><h6>Note</h6><b>Chapter 2</b><p>…falls by about half <span class="m-chip">Okafor 2023, p. 2</span></p></div>
        <div class="n ca"><h6>Word document</h6><b>Chapter 2.docx</b><p>Cited with Key Cite</p></div>
        <div class="n rv"><h6>Review</h6><b>Screening: included</b><p>Evidence quoted from p. 2</p></div></div>`,
      caps: ["Key stores each highlight with its source and page.", "A note that quotes a highlight links back to it.", "Citations in your Word documents and reviews link back in the same way.", "Click a citation to open the passage it refers to."],
      steps: [["step", 0], ["on", "s-a"], ["wait", 1500], ["step", 1], ["on", "s-b"], ["wait", 1400], ["step", 2], ["on", "s-c"], ["wait", 1500],
        ["step", 3], ["move", ".no .m-chip", "c", 800], ["zoom", ".hi", 1.18], ["click"], ["on", "s-pulse"], ["wait", 2000]],
    },
    /* ---- The menu bar ---- */
    capture: {
      html: `<div class="m-app sc-qc"><div class="qc-desk"><div class="qc-doc"><b>Notes from the seminar</b><p>Brenner mentioned a new many-labs replication of the shrinking effect, due out in spring. Worth checking against chapter 2.</p></div></div>
        <div class="qc-bar m-pop"><div class="qf">${mark()}<span data-type class="qt"></span></div><div class="qh"><span class="m-chip">Thesis · Inbox</span><span class="sp"></span><span>↩ Save</span></div></div>
        <div class="qc-toast m-pop">${ic("checkCircle", "s14")}Saved to Thesis</div></div>`,
      caps: ["Press ⌃⌥Space in any app.", "Type a thought, or paste a link or DOI.", "Press Return. Key saves it to your library without opening a window."],
      steps: [["step", 0], ["keys", "⌃⌥Space"], ["on", "s-bar"], ["wait", 500], ["step", 1], ["zoom", ".qc-bar", 1.35], ["type", ".qt", "Brenner: many-labs replication, spring. Check ch. 2", 34], ["wait", 500],
        ["step", 2], ["keys", "↩"], ["zoom", null, 1], ["off", "s-bar"], ["on", "s-saved"], ["wait", 1700]],
    },
  });
})();

/* Two more loops for the full setup flow. palette is the help prototype's scene. */
(() => {
  const rows = [["Open peer review at scale: two years on", "Varga & Marques", 2023], ["Specification curves for the working scientist", "Brenner et al.", 2022], ["FAIR data in the long tail of science", "Ruiz & Whitfield", 2022], ["Citation advantage of open access articles", "Haddad & Marques", 2021], ["Replication in the many-labs era", "Okafor & Lund", 2021], ["Sample size planning in preregistrations", "Tanaka & Petersen", 2020], ["Publication bias corrections compared", "Raman & Brenner", 2019], ["A rapid test for reviewer bias", "Lund", 2017]]
    .map((r) => `<div class="m-row"><span>${r[0]}</span><em>${r[1]}</em><em>${r[2]}</em></div>`).join("");
  Object.assign(DEMOS, {
    follow: {
      html: `<div class="m-app sc-fo"><div class="fo-side"><b>Inbox</b><span class="fl on">All new<em class="cnt">3</em></span><h6>Follows</h6><span class="fl">Lena Brenner</span><span class="fl">J. Open Research Practice</span><span class="fl new">Adaeze Okafor</span>
          <div class="fo-add">${ic("follow", "s12")}<span data-type class="fq"></span></div></div>
        <div class="fo-main"><div class="m-tb"><b>All new</b><span class="sp"></span><span class="m-btn">Keep</span><span class="m-btn">Dismiss</span></div>
          <div class="fo-it i1"><b>Many-labs replication of the shrinking effect</b><small>Okafor, Lund &amp; Varga · preprint · today</small><span class="m-chip">Follows: Adaeze Okafor</span></div>
          <div class="fo-it i2"><b>Do registered reports change citation patterns?</b><small>Journal of Open Research Practice · yesterday</small></div>
          <div class="fo-it i3"><b>Analysis plans in practice: an interview study</b><small>Brenner &amp; Whitfield · 3 days ago</small></div>
          <div class="fo-kept m-pop">${ic("checkCircle", "s14")}Kept in Thesis, with its PDF</div></div></div>`,
      caps: ["Type an author, a journal or a search to follow.", "Key puts their new work in your Inbox.", "Click Keep to move an item into your library."],
      steps: [["step", 0], ["move", ".fo-add", "c", 700], ["click"], ["zoom", ".fo-add", 1.5], ["type", ".fq", "Adaeze Okafor", 70], ["keys", "↩"], ["on", "s-fol"], ["wait", 500],
        ["step", 1], ["zoom", null, 1], ["on", "s-arr"], ["wait", 600], ["zoom", ".i1", 1.3], ["wait", 1300],
        ["step", 2], ["zoom", null, 1], ["move", ".i1", "c", 600], ["click"], ["on", "s-sel"], ["move", ".fo-main .m-btn", "c", 500], ["click"], ["on", "s-kept"], ["wait", 1700]],
    },
    palette: {
      html: `<div class="m-app sc-pa"><div class="m-tb"><b>All sources</b><span class="sp"></span><span class="m-fld">Search</span></div>${rows}<div class="m-dim"></div>
        <div class="pal m-pop"><div class="pin">${ic("search", "s12")}<span data-type class="pq"></span></div>
        <div class="r x">Open Quickly<kbd>⌘P</kbd></div><div class="r first">Copy reference<kbd>⌘⇧C</kbd></div><div class="r">Copy in-text citation<kbd>⌘⇧A</kbd></div><div class="r x">Keyboard shortcuts<kbd>⌘/</kbd></div><div class="r x">Help: Citations</div></div>
        <div class="toast m-pop">${ic("check", "s12")}Reference copied in APA 7th</div></div>`,
      caps: ["Press ⌘K anywhere.", "Type what you want to do.", "Press Return to run the command. Each row shows the command's shortcut."],
      steps: [["step", 0], ["keys", "⌘K"], ["on", "s-pal"], ["wait", 700], ["step", 1], ["zoom", ".pal", 1.45], ["type", ".pq", "copy", 110], ["on", "s-filter"], ["wait", 900],
        ["step", 2], ["keys", "↩"], ["wait", 250], ["zoom", null, 1], ["on", "s-done"], ["wait", 1800]],
    },
  });
})();
