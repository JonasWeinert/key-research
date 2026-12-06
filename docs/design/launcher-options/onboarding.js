/* First-run setup: a loop on one side, the question and its action on the other.
   Three flows share the same step bodies. All names, counts and paths are sample data; nothing is installed. */
BRAND.mendeley = `<svg viewBox="0 0 32 32"><rect x="3" y="3" width="26" height="26" rx="6" fill="#9d1620"/><path d="M8.500 21.500v-9a3 3 0 0 1 6 0v5a1.500 1.500 0 0 0 3 0v-5a3 3 0 0 1 6 0v9" fill="none" stroke="#fff" stroke-width="2.400" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
BRAND.gdocs = `<svg viewBox="0 0 32 32"><path d="M9 3.500h10L26 10.500V27a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 8 27V5a1.500 1.500 0 0 1 1-1.500z" fill="#4285f4"/><path d="M19 3.500 26 10.500h-5.500A1.500 1.500 0 0 1 19 9z" fill="#a1c2fa"/><path d="M12 15.500h10M12 19h10M12 22.500h6.500" stroke="#fff" stroke-width="1.600" stroke-linecap="round"/></svg>`;

const BLINE = "Key downloads full texts through this browser. You can also save pages, PDFs and videos to Key from it.";
const TOOLS = {
  word: { g: "Writing", name: "Microsoft Word", tile: "Word", short: "Word", demo: "word", line: "Key adds a Key tab to Word's ribbon. Insert Citation opens Key's citation finder over your document.", found: true },
  libre: { g: "Writing", name: "LibreOffice", short: "Writer", demo: "libre", line: "Key adds a Key menu to Writer. It opens the same citation finder as in Word." },
  overleaf: { g: "Writing", name: "Overleaf", short: "Overleaf", demo: "overleaf", line: "Key inserts the \\cite command and adds the reference to your project's .bib file." },
  gdocs: { g: "Writing", name: "Google Docs", short: "Google Docs", demo: "browser", line: "Press ⌘⇧K in a document to cite. This needs Key in your browser.", fact: ["Press ⌘⇧K, or type @key/, in a Google Doc.", "Key's citation finder opens over the browser.", "This needs Key added to the browser you write in."] },
  zotero: { g: "References", name: "Zotero", short: "Zotero", demo: "zotero", line: "Import your Zotero library once, or sync it with Key. Key only writes to Zotero if you turn that on.", found: true },
  endnote: { g: "References", name: "EndNote", short: "EndNote", demo: "endnote", line: "Key imports your EndNote library and adds new references when the file changes." },
  bib: { g: "References", name: "JabRef or BibDesk", tile: "JabRef, BibDesk", short: ".bib file", line: "", fact: ["Link your .bib file to a workspace.", "New and changed entries are copied in both directions.", "Key can also write a .bib file for LaTeX and update it when your library changes."] },
  mendeley: { g: "References", name: "Mendeley", short: "Mendeley", line: "", fact: ["Export your library from Mendeley as a file.", "Drop the file on Key to import it, with a preview first.", "There is no live connection to Mendeley."] },
  chrome: { g: "Browser", name: "Chrome", short: "Chrome", demo: "browser", line: BLINE, found: true },
  firefox: { g: "Browser", name: "Firefox", short: "Firefox", demo: "browser", line: BLINE },
  edge: { g: "Browser", name: "Edge", short: "Edge", demo: "browser", line: BLINE },
  brave: { g: "Browser", name: "Brave", short: "Brave", demo: "browser", line: BLINE },
  obsidian: { g: "Notes and files", name: "Obsidian", short: "Obsidian", line: "", fact: ["Key writes your highlights and notes as Markdown files.", "Point the export at a folder in your vault.", "Each file links back to the passage in Key."] },
  github: { g: "Notes and files", name: "GitHub", short: "GitHub", line: "", fact: ["Key has no GitHub connection yet.", "A cloned repository works today as a linked folder: its text files open in Key's editor.", "Tick it so Key can tell you when a connection arrives."] },
};
Object.entries(TOOLS).forEach(([id, t]) => (t.id = id));
const BROWSERS = ["chrome", "firefox", "edge", "brave"], WRITERS = ["word", "libre", "overleaf", "gdocs"];
const COLORS = ["#c2540c", "#b4322a", "#b0348c", "#7c5cf0", "#3b6fd4", "#177878", "#5b8a3a", "#6b6b72"];
const list = (a) => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);

/* ---------- What each flow shows on the loop side ---------- */
const browserRow = (b) => ({ id: b, name: `Key for ${TOOLS[b].name}`, sub: "Downloads full texts with your library sign-in. Saves pages, PDFs and videos.", btn: `Connect ${TOOLS[b].name}`, done: `Connected to ${TOOLS[b].name}.`, demo: "browser" });
const notBrowser = (x) => !BROWSERS.includes(x.id);
function installs() {
  const o = S.ob, u = o.uses, r = [], br = BROWSERS.filter((b) => u.has(b));
  if (u.has("word")) r.push({ id: "word", name: "Key Cite for Word", sub: "Adds a Key tab to Word's ribbon.", btn: "Install", done: "Installed. Restart Word to see the Key tab.", demo: "word" });
  if (u.has("libre")) r.push({ id: "libre", name: "Key Cite for LibreOffice", sub: "Adds a Key menu to Writer.", btn: "Install", done: "Installed. The Key menu is in Writer.", demo: "libre" });
  br.forEach((b) => r.push(browserRow(b)));
  if (u.has("zotero") && o.src === "sync") r.push({ id: "zotero", name: "Key Sync for Zotero", sub: "Syncs changes between Zotero and Key.", btn: "Install in Zotero", done: "Installed. Restart Zotero to turn it on.", demo: "zotero" });
  const via = br.length ? `Works through Key in ${TOOLS[br[0]].name}. There is nothing more to install.` : "Works in Key's own browser. To use it in your own browser, connect that browser first.";
  if (u.has("overleaf")) r.push({ id: "overleaf", name: "Overleaf", sub: via, none: true, demo: "overleaf" });
  if (u.has("gdocs")) r.push({ id: "gdocs", name: "Google Docs", sub: via, none: true, demo: "browser" });
  return r;
}
function stageSpec(key) {
  const o = S.ob, tool = (id) => ({ demo: TOOLS[id].demo, brand: id, label: TOOLS[id].name, fact: TOOLS[id].fact, line: TOOLS[id].line });
  if (key === "welcome") return { demo: "links", label: "Sources, passages, notes and documents stay linked" };
  if (key === "uses") return tool(o.hover || o.last);
  if (key === "work") return { demo: "links", label: "Sources, passages, notes and documents stay linked" };
  if (key === "library") return { demo: "add", label: "Adding a source to a library" };
  if (key === "sources") return o.src === "sync" || o.src === "import" ? tool("zotero") : o.src === "endnote" ? tool("endnote") : o.src === "bib" ? tool("bib") : o.src === "mendeley" ? tool("mendeley") : { demo: "add", label: "Adding a source in Key" };
  if (key === "style") return { demo: "cite", label: "One style for the whole document" };
  if (key === "browser") return { demo: "fulltext", label: "How Key gets a full text", brand: BROWSERS.find((b) => o.uses.has(b)) };
  if (key === "follow") return { demo: "follow", label: "New work arrives in the Inbox" };
  if (key === "models") return { demo: "search", label: "Search by meaning" };
  if (key === "ai") return { icon: "sparkle", plain: true, label: "What each one is", fact: ["<b>Key’s AI</b> fills fields you define. Example: it reads 40 sources and enters each study's sample size in your “Sample size” column. You start it and you check the values.", "<b>The Agent</b> carries out a task you describe in a chat, such as “list the sources in Chapter 2 that have no PDF”. It asks before every change.", "<b>The on-device models</b> from the previous step are only used for search and PDF layout. They are not a language model and need no setup here."] };
  if (key === "look") return { demo: "highlight", label: "Reading in Key" };
  if (key === "run") return { demo: "capture", label: "Quick capture from the menu bar" };
  if (key === "tips") return { demo: "palette", label: "The command palette" };
  if (key === "connect") { const r = S.opt.onboard === "c" ? installs() : installs().filter(notBrowser), f = r.find((x) => x.id === o.focus) || r[0]; return f ? { demo: f.demo, brand: f.id, label: f.name } : { demo: "cite", label: "Citing in Key" }; }
  if (key === "how") return o.view === "key" ? (o.how === "overleaf" ? { demo: "overleaf", label: "Overleaf in Key's browser", brand: "overleaf" } : { demo: "cite", label: "In a Key note or document" }) : o.view === "read" ? { demo: "highlight", label: "Reading in Key" } : tool(o.how);
  return { demo: o.try, label: { add: "Adding a source", highlight: "Highlighting and noting", word: "Citing in Word", cite: "Citing in Key", search: "Searching your library" }[o.try] };
}
function obStageHTML(key) {
  const k = stageSpec(key), id = `${k.demo || "fact"}:${k.label}`;
  const body = k.demo ? fig(k.demo, { cap: true, dots: true })
    : `<div class="st-fact">${k.plain ? "" : k.icon ? `<span class="ibox big">${ic(k.icon, "s24")}</span>` : brand(k.brand, "s36")}${k.plain ? "" : `<h3>${k.label}</h3>`}<ol class="${k.plain ? "plain" : ""}">${k.fact.map((f) => `<li>${f}</li>`).join("")}</ol></div>`;
  return { id, html: `<div class="st-label">${k.brand ? brand(k.brand, "s20") : mark()}<b>${k.label}</b></div><div class="st-fig">${body}</div>${k.line && key === "uses" ? `<p class="st-line">${k.line}</p>` : ""}` };
}

/* ---------- Step bodies ---------- */
const sw = (id, on, title, sub) => `<button class="swrow" role="switch" aria-checked="${on}" data-act="ob:sw:${id}"><span><b>${title}</b><small>${sub}</small></span><i class="sw"></i></button>`;
const BODY = {
  welcome: () => ({ h: "Welcome to Key", lead: "Key stores your sources, lets you read and annotate them, and inserts citations where you write. Setup takes a few minutes. You can skip any step and do it later in Settings.",
    html: `<ul class="ob-points"><li>${ic("books")}<span>A library holds your PDFs, references, web pages, videos and notes.</span></li><li>${ic("cite")}<span>You can cite in Word, LibreOffice, Overleaf and Google Docs.</span></li><li>${ic("lock")}<span>Your library is stored on this Mac. Key has no servers of its own.</span></li></ul>` }),
  uses: () => {
    const o = S.ob, groups = [...new Set(Object.values(TOOLS).map((t) => t.g))], found = Object.values(TOOLS).filter((t) => t.found).map((t) => t.short);
    return { h: "Which of these do you use?", lead: `Select the apps you work with. The next steps only cover the ones you select. ${list(found)} ${found.length > 1 ? "are" : "is"} installed on this Mac and already selected.`,
      html: groups.map((g) => `<div class="ob-grp"><h4>${g}</h4><div class="ob-tiles">${Object.values(TOOLS).filter((t) => t.g === g).map((t) => `<button class="tool ${o.uses.has(t.id) ? "on" : ""}" role="checkbox" aria-checked="${o.uses.has(t.id)}" data-act="ob:use:${t.id}" data-hover="${t.id}">${brand(t.id)}<span>${t.tile || t.name}</span><i class="check ${o.uses.has(t.id) ? "on" : ""}">${ic("check")}</i></button>`).join("")}</div></div>`).join("") };
  },
  library: () => {
    const o = S.ob;
    return { h: "Create your first library", lead: "A library is a normal folder on this Mac. It holds your sources, notes and highlights. You can create more libraries later, for example one for each project.",
      html: `<div class="ob-lib"><span class="wchip big" style="--wc:${o.color}">T</span><span class="ell"><b>Thesis</b><small>~/Documents/Thesis</small></span><button class="btn" data-act="toast:Opens the name and place sheet">Change…</button></div>
        <h4>Colour</h4><div class="ob-colors" role="radiogroup" aria-label="Library colour">${COLORS.map((c) => `<button role="radio" aria-checked="${o.color === c}" aria-label="Colour" style="--wc:${c}" data-act="ob:color:${c}"></button>`).join("")}</div>
        <p class="ob-note">${ic("info", "s14")}<span>The colour marks this library's windows and its row in the launcher. You can back up or move the folder like any other folder.</span></p>` };
  },
  sources: () => {
    const o = S.ob, u = o.uses, opt = (v, t, s, extra = "") => `<button class="radio ${o.src === v ? "on" : ""}" role="radio" aria-checked="${o.src === v}" data-act="ob:src:${v}"><i></i><span><b>${t}</b><small>${s}</small>${o.src === v ? extra : ""}</span></button>`;
    return { h: "Add the sources you already have", lead: u.has("zotero") || u.has("endnote") || u.has("bib") || u.has("mendeley") ? "Choose how to bring your existing references into this library. You can add more sources at any time." : "Add files now, or start with an empty library. You can add sources at any time.",
      html: `<div class="ob-radios" role="radiogroup">
        ${u.has("zotero") ? opt("sync", "Sync with Zotero", "Key found 1,204 items in ~/Zotero. Changes you make in Zotero appear in Key. You keep using both.", `<label class="sub"><input type="checkbox" ${o.back ? "checked" : ""} data-act="ob:sw:back">Also send changes I make in Key to Zotero</label>`) + opt("import", "Import from Zotero once", "Copies items, collections, notes and links to PDFs. Your Zotero library is not changed.") : ""}
        ${u.has("endnote") ? opt("endnote", "Follow an EndNote library", "Choose the .enl file. Key imports it and adds new references when the file changes.") : ""}
        ${u.has("bib") ? opt("bib", "Link a .bib file", "New and changed entries are copied in both directions.") : ""}
        ${u.has("mendeley") ? opt("mendeley", "Import a Mendeley export", "Export your library from Mendeley, then choose the file. Key shows a preview before it imports.") : ""}
        ${opt("files", "Add files", "PDFs, web pages, text, audio and images.")}${opt("empty", "Start with an empty library", "Add sources later.")}</div>` };
  },
  connect: () => {
    const o = S.ob, r = installs().filter(notBrowser), todo = r.filter((x) => !x.none && o.inst[x.id] !== "done"), names = r.filter((x) => !x.none).map((x) => TOOLS[x.id].short);
    return { h: names.length ? `Install the add-in${names.length > 1 ? "s" : ""} for ${list(names)}` : "No add-ins to install", lead: names.length ? "An add-in puts Key's commands inside the other app. You can remove it later in Settings." : "None of the apps you selected needs an add-in. You can install the add-ins for Word and LibreOffice later in Settings.",
      html: `<div class="ob-inst">${r.map((x) => { const st = o.inst[x.id]; return `<div class="inst ${o.focus === x.id || (!o.focus && x === r[0]) ? "foc" : ""} ${st || ""}" data-hover-focus="${x.id}">${brand(x.id)}<span class="ell"><b>${x.name}</b><small>${st === "done" ? x.done : st === "run" ? "Installing…" : x.sub}</small>${st === "run" ? `<span class="caretbar run"><i></i></span>` : ""}</span>
          ${x.none ? "" : st === "done" ? `<span class="check on">${ic("check")}</span>` : `<button class="btn" ${st === "run" ? "disabled" : ""} data-act="ob:inst:${x.id}">${x.btn}</button>`}</div>`; }).join("")}</div>
        ${todo.length > 1 ? `<button class="btn quiet all" data-act="ob:install">Install all ${todo.length}</button>` : ""}
        ${names.length ? `<p class="ob-note">${ic("info", "s14")}<span>The add-ins reach Key through a connection that stays on this Mac. Key turns it on now. Settings › Local API &amp; command line shows which apps have access.</span></p>` : ""}` };
  },
  how: () => {
    const o = S.ob, tabs = WRITERS.filter((w) => o.uses.has(w)), t = TOOLS[o.how], demo = stageSpec("how").demo;
    const inKey = o.how === "overleaf" ? "In Key's browser" : "In Key's editor";
    const says = o.view === "key" ? (o.how === "overleaf" ? "Link an Overleaf project to your workspace and it opens as a tab in Key. The Cite button is on the browser bar." : "Key has its own editor for notes, Word documents and slides. It opens Word files without converting them. A citation inserted in Key works in Word, and the other way round.")
      : o.view === "read" ? "When you highlight a passage, Key stores its page. A note that quotes the highlight links back to it, so you can open the exact passage from the note." : t.line;
    const where = o.view === "read" ? "Reading and notes in Key" : o.view === "key" ? (o.how === "overleaf" ? "Citing in Overleaf, inside Key" : "Citing in Key's editor") : `Citing in ${t.short}`;
    return { h: where, lead: tabs.length ? "The animation shows each step. There is nothing to set up on this screen." : "You selected no writing app, so this shows citing in Key's own editor.",
      html: `${tabs.length > 1 ? `<div class="seg ob-tabs">${tabs.map((w) => `<button aria-pressed="${o.how === w}" data-act="ob:how:${w}">${brand(w, "s16")}${TOOLS[w].short}</button>`).join("")}</div>` : ""}
        <div class="seg ob-view">${tabs.length ? `<button aria-pressed="${o.view === "app"}" data-act="ob:view:app">In ${t.short}</button>` : ""}<button aria-pressed="${o.view === "key"}" data-act="ob:view:key">${inKey}</button><button aria-pressed="${o.view === "read"}" data-act="ob:view:read">Reading and notes</button></div>
        <p class="ob-says">${says}</p><ol class="ob-steps" data-steps="${demo}">${DEMOS[demo].caps.map((c, i) => `<li class="${i === 0 ? "on" : ""}"><span>${c}</span></li>`).join("")}</ol>` };
  },
  work: () => {
    const o = S.ob, W = [["manuscript", "write", "Writing a thesis, a paper or a book"], ["screening", "review", "A systematic or scoping review"], ["feed", "keepup", "Keeping up with a field"], ["report", "reports", "Reports, briefs or casework"], ["institution", "teach", "Teaching or supervising"], ["database", "data", "Keeping notes and data together"]];
    return { h: "What are you working on?", lead: "Select what applies. Key moves the matching sections to the top of the sidebar and of Help. All other sections stay available.",
      html: `<div class="ob-checks">${W.map(([i, v, t]) => `<button class="chk ${o.work.has(v) ? "on" : ""}" role="checkbox" aria-checked="${o.work.has(v)}" data-act="ob:work:${v}">${ic(i)}<span>${t}</span><i class="check ${o.work.has(v) ? "on" : ""}">${ic("check")}</i></button>`).join("")}</div>
        <p class="ob-note">${ic("info", "s14")}<span>${o.work.has("review") ? "Reviews moves up in the sidebar, and Help starts with screening." : o.work.has("keepup") ? "The Inbox moves up in the sidebar, and a later step offers people and journals to follow." : "Library, Notes and citing come first."}</span></p>` };
  },
  style: () => {
    const o = S.ob, ST = [["apa", "APA 7th", "(Okafor et al., 2023)"], ["chicago", "Chicago author-date", "(Okafor, Brenner, and Tanaka 2023)"], ["harvard", "Harvard", "(Okafor, Brenner and Tanaka, 2023)"], ["vancouver", "Vancouver", "[1]"], ["ieee", "IEEE", "[1]"], ["mla", "MLA 9th", "(Okafor et al. 113)"]];
    return { h: "Which citation style do you use most?", lead: "Key uses this style for new documents and when you copy a reference. You can choose a different style for each document.",
      html: `<div class="ob-styles" role="radiogroup">${ST.map(([v, n, x]) => `<button class="radio row ${o.style === v ? "on" : ""}" role="radio" aria-checked="${o.style === v}" data-act="ob:style:${v}"><i></i><span><b>${n}</b></span><em>${x}</em></button>`).join("")}</div>
        <button class="btn quiet all" data-act="toast:Opens the full list of styles with search">Another style…</button>` };
  },
  browser: () => {
    const o = S.ob, sel = BROWSERS.filter((b) => o.uses.has(b)), rows = (sel.length ? sel : BROWSERS).map(browserRow), any = BROWSERS.some((b) => o.inst[b] === "done");
    return { h: "Connect your browser", lead: "Key downloads the full text of your sources through your own browser. Please set this up now. Without it, Key can only get PDFs that are open access.",
      html: `${o.bwarn && !any ? `<div class="ob-warn" role="alert">${ic("info", "s16")}<div><b>If you continue without a browser</b><ul><li>Key only gets PDFs that are open access or free on the network you are on.</li><li>Paywalled articles stay without a PDF until you add the file yourself.</li><li>You cannot save pages from your browser, or cite in Google Docs and in Overleaf outside Key.</li></ul></div></div>` : ""}
        <ul class="ob-points why"><li>${ic("institution")}<span><b>Your library access is already there.</b>Key opens the article in a background tab of your browser, where you are signed in to your library. It takes the PDF and closes the tab.</span></li>
          <li>${ic("checkCircle")}<span><b>Publishers rarely block your own browser.</b>They often block downloads that look automated. Some publishers, Elsevier among them, always refuse Key's built-in browser.</span></li>
          <li>${ic("lock")}<span><b>Your sign-in stays in the browser.</b>Key does not copy cookies or passwords. If a page asks you to sign in or to confirm that you are human, Key shows you that tab.</span></li></ul>
        <div class="ob-inst">${rows.map((x) => { const st = o.inst[x.id]; return `<div class="inst ${st || ""}">${brand(x.id)}<span class="ell"><b>${x.name}</b><small>${st === "done" ? x.done : st === "run" ? "Connecting…" : x.sub}</small>${st === "run" ? `<span class="caretbar run"><i></i></span>` : ""}</span>
          ${st === "done" ? `<span class="check on">${ic("check")}</span>` : `<button class="btn" ${st === "run" ? "disabled" : ""} data-act="ob:inst:${x.id}">${x.btn}</button>`}</div>`; }).join("")}</div>
        <p class="ob-note">${ic("info", "s14")}<span>The extension works in Chrome, Edge, Brave, Arc, Vivaldi and Firefox. There is no extension for Safari.</span></p>
        <h4>Your institution</h4><label class="field big">${ic("institution", "s14")}<input placeholder="University or library" aria-label="Your institution"></label>
        <p class="ob-note"><span>Optional. If you enter it, Key opens articles through your library's sign-in page.</span></p>` };
  },
  follow: () => {
    const o = S.ob, F = [["person", "okafor", "Adaeze Okafor", "14 works in your library"], ["person", "brenner", "Lena Brenner", "9 works in your library"], ["journal", "jorp", "Journal of Open Research Practice", "31 articles in your library"], ["search", "prereg", "“preregistration”", "A search, run every day"]];
    return { h: "Follow authors, journals and searches", lead: "Key checks for new work from everything you follow and puts it in your Inbox. There you keep or dismiss each item. The suggestions below are the authors and journals that appear most often in your library.",
      html: `<div class="ob-checks one">${F.map(([i, v, t, s]) => `<button class="chk ${o.follows.has(v) ? "on" : ""}" role="checkbox" aria-checked="${o.follows.has(v)}" data-act="ob:follow:${v}">${ic(i)}<span><b>${t}</b><small>${s}</small></span><i class="check ${o.follows.has(v) ? "on" : ""}">${ic("check")}</i></button>`).join("")}</div>
        <label class="field big">${ic("follow", "s14")}<input placeholder="Follow an author, a journal or a search…" aria-label="Follow"></label>` };
  },
  models: () => {
    const o = S.ob, opt = (v, t, s) => `<button class="radio ${o.models === v ? "on" : ""}" role="radio" aria-checked="${o.models === v}" data-act="ob:models:${v}"><i></i><span><b>${t}</b><small>${s}</small></span></button>`;
    return { h: "Download the on-device models?", lead: "Key uses two kinds of small models that run on this Mac. One finds passages by meaning when you search. The other finds headings, columns, tables and figures in PDFs. Key downloads them once from Hugging Face, about 460 MB. Your sources and searches are not sent anywhere.",
      html: `<div class="ob-radios" role="radiogroup">${opt("now", "Download now", "The models are ready when setup ends.")}${opt("later", "Download when first needed", "Your first search by meaning waits for the download.")}${opt("never", "Do not download", "Search by words and plain PDF text still work. You can change this in Settings › Search &amp; models.")}</div>` };
  },
  ai: () => {
    const o = S.ob, opt = (v, t, s, extra = "") => `<button class="radio ${o.ai === v ? "on" : ""}" role="radio" aria-checked="${o.ai === v}" data-act="ob:ai:${v}"><i></i><span><b>${t}</b><small>${s}</small>${o.ai === v ? extra : ""}</span></button>`;
    return { h: "Key’s AI and the Agent", lead: "These are two separate features, and both are optional. Key works without them. Neither sends anything until you start a task.",
      html: `<h4>Key’s AI</h4><p class="ob-says">Key’s AI reads your sources and fills in fields that you define, for example a “Study design” column in your library or the extraction form of a review. It can also suggest screening decisions in a review. You start each run yourself, with Fill with AI, and you check the values. It needs a language model that you connect.</p>
        <div class="ob-radios" role="radiogroup">${opt("none", "Do not set up now", "You can do this later in Settings › Key’s AI.")}
        ${opt("local", "Use a model on this Mac", "Key found Ollama. Your sources are not sent anywhere.")}
        ${opt("key", "Use a provider I have an API key for", "Anthropic, OpenAI, Gemini and others. When you start a task, Key sends the text it needs to that provider.", `<span class="field sub"><input placeholder="Paste an API key" aria-label="API key"></span>`)}</div>
        <h4>The Agent</h4><p class="ob-says">The Agent is a chat in the sidebar. You describe a task and it works in your library with Key's commands. It asks before every change. It does not use Key’s AI. It runs an agent app that is already installed on this Mac, with that app's own sign-in.</p>
        <div class="ob-sws">${sw("agent", o.agent, "Use the Agent with Claude Code", "Key found Claude Code and Codex on this Mac. You can choose between them in Settings › Agents.")}</div>
        <h4>Other AI apps</h4><div class="ob-sws">${sw("mcp", o.mcp, "Let other AI apps use my library", "Claude Desktop and other MCP clients can search your library and insert citations. Each app asks for access first.")}</div>` };
  },
  look: () => {
    const o = S.ob;
    return { h: "Choose an appearance", lead: "You can change this later in Settings › Appearance.",
      html: `<div class="ob-themes" role="radiogroup" aria-label="Appearance">${[["auto", "Automatic"], ["light", "Light"], ["dark", "Dark"]].map(([v, n]) => `<button class="th th-${v} ${o.theme === v ? "on" : ""}" role="radio" aria-checked="${o.theme === v}" data-act="ob:theme:${v}"><i><u></u><u></u><u></u></i><span>${n}</span></button>`).join("")}</div>
        <h4>Density</h4><div class="seg ob-view"><button aria-pressed="${!o.dense}" data-act="ob:dense:0">Comfortable</button><button aria-pressed="${!!o.dense}" data-act="ob:dense:1">Dense</button></div>
        <p class="ob-says">${o.dense ? "Dense fits more rows on screen. It suits large libraries and screening." : "Comfortable is the standard macOS spacing."}</p>` };
  },
  run: () => {
    const o = S.ob, opt = (v, t, s) => `<button class="radio ${o.launch === v ? "on" : ""}" role="radio" aria-checked="${o.launch === v}" data-act="ob:launch:${v}"><i></i><span><b>${t}</b><small>${s}</small></span></button>`;
    return { h: "Keep Key running in the background?", lead: "The add-ins in Word, your browser and Zotero only work while Key is running.",
      html: `<div class="ob-sws">${sw("tray", o.tray, "Keep Key in the menu bar", "Key keeps running after you close its windows, so the add-ins keep working. ⌃⌥Space saves a thought or a link from any app.")}${sw("login", o.login, "Open Key when I log in", "Key starts in the menu bar and opens no window.")}</div>
        <h4>When you open Key</h4><div class="ob-radios" role="radiogroup">${opt("workspaces", "Show the launcher", "You choose a workspace each time.")}${opt("reopen", "Reopen the windows from last time", "All windows and their tabs open as you left them.")}${opt("last", "Open the last workspace", "Key opens the workspace you used most recently.")}</div>` };
  },
  tips: () => {
    const o = S.ob, opt = (v, t, s) => `<button class="radio ${o.tipmode === v ? "on" : ""}" role="radio" aria-checked="${o.tipmode === v}" data-act="ob:tipmode:${v}"><i></i><span><b>${t}</b><small>${s}</small></span></button>`;
    return { h: "Do you want tips while you work?", lead: "Help is always available from the status bar.",
      html: `<div class="ob-radios" role="radiogroup">${opt("context", "Show a tip the first time I use a feature", "Key shows one tip at a time, and none while you read or type.")}${opt("asked", "Show no tips", "You open Help when you want it.")}</div>
        <h4>Useful shortcuts</h4><ul class="ob-keys">${[["⌘K", "Run any command"], ["⌘P", "Open anything by name"], ["⌘⇧F", "Search everything"], ["⌃⌥Space", "Quick capture, from any app"], ["⌘⇧C", "Copy the selected source as a reference"]].map((k) => `<li><kbd>${k[0]}</kbd>${k[1]}</li>`).join("")}</ul>` };
  },
  done: () => {
    const o = S.ob, r = installs().filter((x) => !x.none), src = { sync: "1,204 items from Zotero, synced", import: "1,204 items imported from Zotero", endnote: "Following your EndNote library", bib: "Linked to your .bib file", files: "Ready for your files", empty: "Empty, ready for your first source" }[o.src];
    const rows = [[true, "Thesis", "~/Documents/Thesis"], [true, "Sources", src], ...r.map((x) => [o.inst[x.id] === "done", x.name, o.inst[x.id] === "done" ? x.done : "Not installed. Add it any time in Settings."])];
    const tries = [["add", "Add a source from its DOI or link"], ["highlight", "Highlight a passage and write a note"], [o.uses.has("word") ? "word" : "cite", o.uses.has("word") ? "Cite it in Word" : "Cite it in a note"]];
    return { h: "Setup is finished", lead: "This list shows what was set up. Anything you skipped is in Help under Start here.",
      html: `<ul class="ob-sum">${rows.map((x) => `<li><span class="check ${x[0] ? "on" : ""}">${ic("check")}</span><b>${x[1]}</b><small>${x[2]}</small></li>`).join("")}</ul>
        <h4>Try these first</h4><div class="ob-try">${tries.map((t, i) => `<button class="${o.try === t[0] ? "on" : ""}" data-act="ob:try:${t[0]}" data-hover-try="${t[0]}"><i class="num">${i + 1}</i>${t[1]}${ic("play", "s12")}</button>`).join("")}</div>` };
  },
};

/* ---------- A. The full flow: every candidate step, in five chapters ---------- */
const A_STEPS = ["welcome", "uses", "work", "library", "sources", "browser", "connect", "how", "style", "follow", "models", "ai", "look", "run", "tips", "done"];
const CHAPTERS = [["You", ["uses", "work"]], ["Library", ["library", "sources"]], ["Browser", ["browser"]], ["Writing", ["connect", "how", "style"]], ["Key", ["follow", "models", "ai", "look", "run", "tips"]]];
function obActA() {
  const o = S.ob, key = A_STEPS[o.step], b = BODY[key](), mid = key !== "welcome" && key !== "done", last = A_STEPS.length - 1;
  const next = { welcome: "Set up Key", done: "Open Thesis" }[key] || "Continue";
  const chap = CHAPTERS.map(([n, ks]) => { const at = ks.indexOf(key), before = A_STEPS.indexOf(ks[ks.length - 1]) < o.step; return `<button class="chap ${at >= 0 ? "on" : ""} ${before ? "done" : ""}" data-act="ob:go:${A_STEPS.indexOf(ks[0])}"><span>${n}</span><i>${ks.map((k, i) => `<u class="${before || (at >= 0 && i <= at) ? "on" : ""}"></u>`).join("")}</i></button>`; }).join("");
  return `<header class="ob-head">${mid ? `<nav class="ob-chaps" aria-label="Step ${o.step} of ${last - 1}">${chap}</nav>` : `<span class="sp"></span>`}
      ${key !== "done" ? `<button class="btn quiet" data-act="ob:skip">Skip setup</button>` : ""}</header>
    <div class="ob-body scroll ${key}">${key === "welcome" ? tile("s72") : ""}<h2>${b.h}</h2><p class="lead">${b.lead}</p>${b.html}</div>
    <footer class="ob-foot">${o.step > 0 ? `<button class="btn lg" data-act="ob:back">Back</button>` : ""}${mid ? `<span class="ob-count num">${o.step} of ${last - 1}</span>` : ""}<span class="sp"></span>${key === "browser" ? obBrowserFoot() : `${mid && key !== "connect" ? `<button class="btn quiet lg" data-act="ob:next">Not now</button>` : ""}<button class="btn pri lg" data-act="ob:next">${next}</button>`}</footer>`;
}
/** The browser screen has no "Not now". Leaving without a browser takes two clicks, and the first one says what is lost. */
function obBrowserFoot() {
  const o = S.ob, b = BROWSERS.find((x) => o.uses.has(x)) || "chrome", busy = BROWSERS.some((x) => o.inst[x] === "run");
  if (BROWSERS.some((x) => o.inst[x] === "done")) return `<button class="btn pri lg" data-act="ob:next">Continue</button>`;
  return `<button class="btn quiet lg" data-act="ob:bskip">${o.bwarn ? "Continue without it" : "Skip this step"}</button><button class="btn pri lg" ${busy ? "disabled" : ""} data-act="ob:inst:${b}">Connect ${TOOLS[b].name}</button>`;
}

/** Every step of the full flow, for the map under the window: what it asks, what it sets, whether Key has it today, and a suggestion. */
const FLOW_MAP = [
  ["welcome", "Welcome to Key", "Says what Key does, that setup takes a few minutes and that every step can be skipped.", "today", "Keep."],
  ["uses", "Which of these do you use?", "Decides which add-ins, imports and animations the later steps offer. Selects the apps that are installed.", "new", "Keep. The later steps depend on it."],
  ["work", "What are you working on?", "Orders the sidebar and the Start here list. Hides nothing.", "new", "Cut, unless the sidebar order should depend on it."],
  ["library", "Create your first library", "Name, folder and colour of the first workspace.", "today", "Keep, or merge into the next step."],
  ["sources", "Add the sources you already have", "Zotero sync or one import, EndNote, .bib, a Mendeley export, files, or empty.", "today, with more choices", "Keep."],
  ["browser", "Connect your browser", "Installs the extension, with the reasons: Key downloads full texts through the browser, publishers rarely block it, the sign-in stays there. Optional institution. Leaving without it takes two clicks and lists what is lost.", "in Settings today", "Keep, as its own screen."],
  ["connect", "Install the add-ins", "Installs Key Cite for Word and LibreOffice and Key Sync for Zotero. Turns on the local connection they need.", "in Settings today", "Keep."],
  ["how", "Citing in Word (or the app you selected)", "Sets nothing. Shows citing in each selected app, in Key's editor, and reading in Key.", "new", "Keep, or move to the corner card after setup."],
  ["style", "Which citation style do you use most?", "The default style for new documents and for Copy Reference.", "in Settings today", "Keep. It is one quick choice."],
  ["follow", "Follow authors, journals and searches", "First follows for the Inbox, suggested from the imported library.", "follows today, suggestions new", "Move to the Inbox's empty state."],
  ["models", "Download the on-device models?", "Download the search and PDF layout models now, when first needed, or never.", "today (a switch)", "Keep, as one switch on another screen."],
  ["ai", "Key’s AI and the Agent", "Says what each one is. Connects a model for Key’s AI, turns the Agent on, and allows MCP clients.", "in Settings today", "Keep the explanation. The setup could wait until the first Fill with AI."],
  ["look", "Choose an appearance", "Automatic, light or dark, and density.", "today", "Keep."],
  ["run", "Keep Key running in the background?", "Menu bar, open at login, and what opens when Key starts.", "in Settings today; login is new", "Keep the menu bar switch. The rest can stay in Settings."],
  ["tips", "Do you want tips while you work?", "Tips on first use or none, and a list of shortcuts.", "a switch today", "Merge the switch into the last screen."],
  ["done", "Setup is finished", "Lists what was set up and what was skipped, and three things to try.", "new", "Keep."],
];
/* ---------- B. One page, any order ---------- */
const B_ROWS = [["uses", "Apps you use"], ["library", "Your library"], ["sources", "Your sources"], ["browser", "Your browser"], ["connect", "Add-ins"], ["how", "Citing"], ["style", "Citation style"], ["ai", "Key’s AI and the Agent"], ["look", "Appearance"], ["run", "Menu bar and startup"]];
function obStatusB(key) {
  const o = S.ob, r = installs().filter((x) => !x.none && notBrowser(x)), n = r.filter((x) => o.inst[x.id] === "done").length, bd = BROWSERS.find((b) => o.inst[b] === "done");
  const src = { sync: "Synced with Zotero", import: "Import from Zotero once", endnote: "Follows EndNote", bib: "Linked .bib file", mendeley: "Mendeley export", files: "Add files", empty: "Start empty" }[o.src];
  return { uses: `${o.uses.size} selected`, library: "Thesis · ~/Documents/Thesis", sources: src, connect: r.length ? `${n} of ${r.length} installed` : "Nothing needed", browser: bd ? `Connected to ${TOOLS[bd].name}` : "Not connected. Key can only get open-access PDFs.", how: "Animations for each app", style: { apa: "APA 7th", chicago: "Chicago author-date", harvard: "Harvard", vancouver: "Vancouver", ieee: "IEEE", mla: "MLA 9th" }[o.style],
    ai: `Key’s AI: ${{ none: "not set up", local: "a model on this Mac", key: "your provider" }[o.ai] || "not set up"}. Agent: ${o.agent ? "on" : "off"}.`, look: { auto: "Automatic", light: "Light", dark: "Dark" }[o.theme], run: o.tray ? "In the menu bar" : "Only while a window is open" }[key];
}
function obActB() {
  const o = S.ob, r = installs().filter((x) => !x.none && notBrowser(x)), doneKeys = new Set(o.seen);
  if (r.length && r.every((x) => o.inst[x.id] === "done")) doneKeys.add("connect");
  BROWSERS.some((b) => o.inst[b] === "done") ? doneKeys.add("browser") : doneKeys.delete("browser");
  return `<header class="ob-head b">${tile("s40")}<div><h2>Set up Key</h2><p>Do these in any order and skip what you do not need. All of it is in Settings later.</p></div></header>
    <div class="ob-acc scroll">${B_ROWS.map(([k, t]) => { const open = o.open === k, b = open ? BODY[k]() : null; return `<section class="acc ${open ? "open" : ""}"><button class="acc-h" aria-expanded="${open}" data-act="ob:open:${k}"><span class="check ${doneKeys.has(k) ? "on" : ""}">${ic("check")}</span><b>${t}</b><small>${obStatusB(k)}</small>${ic("chevronRight", "s12")}</button>${open ? `<div class="acc-b ${k}"><p class="lead">${b.lead}</p>${b.html}</div>` : ""}</section>`; }).join("")}</div>
    <footer class="ob-foot"><span class="ob-count num">${doneKeys.size} of ${B_ROWS.length} looked at</span><span class="sp"></span><button class="btn pri lg" data-act="toast:Opens Thesis. Setup stays in Help, under Start here.">Start using Key</button></footer>`;
}

/* ---------- C. Three questions, then the real window ---------- */
const C_STEPS = ["uses", "sources", "run", "land"];
function obActC() {
  const o = S.ob, key = C_STEPS[o.step];
  if (key === "run") {
    const r = installs().filter((x) => !x.none), all = [{ id: "lib", name: "Create the library “Thesis”", brandless: "books" }, ...(o.src === "sync" || o.src === "import" ? [{ id: "imp", name: "Bring in 1,204 items from Zotero", brandless: "import" }] : []), ...r];
    const started = o.run > 0, finished = o.run > all.length;
    return `<header class="ob-head"><div class="ob-prog" aria-hidden="true">${[1, 2, 3].map((i) => `<i class="on"></i>`).join("")}</div><span class="num">Question 3 of 3</span><button class="btn quiet" data-act="ob:skip">Skip setup</button></header>
      <div class="ob-body scroll"><h2>Shall Key set this up now?</h2><p class="lead">One click does all of it. Each line can also be done later, from Help.</p>
        <div class="ob-inst run">${all.map((x, i) => { const st = o.run > i + 1 ? "done" : o.run === i + 1 ? "run" : ""; return `<div class="inst ${st}">${x.brandless ? `<span class="ibox">${ic(x.brandless, "s20")}</span>` : brand(x.id)}<span class="ell"><b>${x.name}</b><small>${st === "done" ? x.done || "Done" : st === "run" ? "Working…" : x.sub || "~/Documents/Thesis"}</small>${st === "run" ? `<span class="caretbar run"><i></i></span>` : ""}</span>${st === "done" ? `<span class="check on">${ic("check")}</span>` : ""}</div>`; }).join("")}</div></div>
      <footer class="ob-foot"><button class="btn lg" data-act="ob:back" ${started && !finished ? "disabled" : ""}>Back</button><span class="sp"></span>${finished ? `<button class="btn pri lg" data-act="ob:next">Open Thesis</button>` : `<button class="btn pri lg" ${started ? "disabled" : ""} data-act="ob:run">${started ? "Setting up…" : `Set up ${all.length} things`}</button>`}</footer>`;
  }
  const b = BODY[key]();
  return `<header class="ob-head"><div class="ob-prog" aria-hidden="true">${[1, 2, 3].map((i) => `<i class="${i <= o.step + 1 ? "on" : ""}"></i>`).join("")}</div><span class="num">Question ${o.step + 1} of 3</span><button class="btn quiet" data-act="ob:skip">Skip setup</button></header>
    <div class="ob-body scroll ${key}"><h2>${key === "sources" ? "Where do your sources come from?" : b.h}</h2><p class="lead">${b.lead}</p>${b.html}</div>
    <footer class="ob-foot">${o.step > 0 ? `<button class="btn lg" data-act="ob:back">Back</button>` : ""}<span class="sp"></span><button class="btn pri lg" data-act="ob:next">Continue</button></footer>`;
}
/* C's last screen: the workspace itself, with setup carried on in a corner card (the help prototype's corner card). */
function obLandC() {
  const o = S.ob, lessons = [[o.uses.has("word") ? "word" : "cite", o.uses.has("word") ? "Cite in Word" : "Cite in a note"], ["highlight", "Highlight and note"], ["add", "Add a source"], ["capture", "Capture from the menu bar"]], n = o.card % lessons.length, l = lessons[n];
  const rows = [["Preregistration and the shrinking effect", "Okafor, Brenner & Tanaka", 2023, 1], ["Open peer review at scale: two years on", "Varga & Marques", 2023], ["Specification curves for the working scientist", "Brenner et al.", 2022, 1], ["FAIR data in the long tail of science", "Ruiz & Whitfield", 2022], ["Citation advantage of open access articles", "Haddad & Marques", 2021, 1], ["Replication in the many-labs era", "Okafor & Lund", 2021], ["Sample size planning in preregistrations", "Tanaka & Petersen", 2020, 1], ["Publication bias corrections compared", "Raman & Brenner", 2019], ["A rapid test for reviewer bias", "Lund", 2017], ["Registered reports: a first census", "Petersen & Varga", 2022, 1], ["Analytic flexibility in published behavioural research", "Brenner & Raman", 2018]];
  return `<div class="win ob-land" style="width:980px;height:640px"><aside><div class="lights"><i></i><i></i><i></i></div>
      ${[["books", "Library", 1], ["search", "Search"], ["inbox", "Inbox"], ["database", "Databases"], ["note", "Notes"], ["idea", "Ideas"], ["review", "Reviews"], ["sparkle", "Agent"]].map((r) => `<div class="srow ${r[2] ? "sel" : ""}">${ic(r[0])}${r[1]}</div>`).join("")}<h6>Collections</h6>${["Chapter 1", "Chapter 2", "Methods", "To read"].map((c) => `<div class="srow sub">${ic("folder")}${c}</div>`).join("")}</aside>
    <main><header><span class="wchip" style="--wc:${o.color}">T</span><h2>All sources</h2><small class="num">1,204</small><span class="sp"></span><span class="field">${ic("search", "s14 mono-caret")}Search</span><button class="btn pri">${ic("plus", "s14")}Add</button></header>
      ${rows.map((r) => `<div class="tr"><span class="kind ${r[3] ? "pdf" : ""}"></span><b class="ell">${r[0]}</b><span class="ell">${r[1]}</span><span class="num">${r[2]}</span></div>`).join("")}</main>
    <div class="corner"><header><b>Start here</b><span class="num">${n + 1} of ${lessons.length}</span><button class="btn ic" data-act="toast:Closes the card. Start here stays in Help." aria-label="Close">${ic("close", "s14")}</button></header>
      ${fig(l[0], { cap: true })}<footer><b>${l[1]}</b><span class="sp"></span><button class="btn quiet" data-act="ob:card">Next</button><button class="btn pri" data-act="toast:Key points at the real control in this window">Try it here</button></footer></div></div>`;
}

/* ---------- Mounting and actions ---------- */
function obKey() { const o = S.ob, f = S.opt.onboard; return f === "a" ? A_STEPS[o.step] : f === "b" ? o.open || "welcome" : C_STEPS[o.step] === "run" ? "connect" : C_STEPS[o.step]; }
function obRender() {
  const f = S.opt.onboard;
  if (f === "c" && C_STEPS[S.ob.step] === "land") return obLandC();
  return `<div class="win ob ${S.side === "right" ? "flip" : ""} f-${f}" style="width:980px;height:640px"><div class="lights"><i></i><i></i><i></i></div><div class="ob-stage" id="ob-stage"></div><div class="ob-act" id="ob-act"></div></div>`;
}
let obStageId = "";
/** Fills the two panes. The loop pane is only rebuilt when it would show something else, so a click on the other side never restarts it. */
function obFill(force) {
  const st = $("#ob-stage"), act = $("#ob-act"); if (!st || !act) return;
  const f = S.opt.onboard, y = $(".scroll", act)?.scrollTop || 0;
  act.innerHTML = f === "a" ? obActA() : f === "b" ? obActB() : obActC();
  const sc = $(".scroll", act); if (sc) sc.scrollTop = y;
  const s = obStageHTML(obKey());
  if (force || s.id !== obStageId) { obStageId = s.id; st.innerHTML = s.html; }
  mountDemos($(".win"));
}
function obAct(cmd, arg) {
  const o = S.ob, f = S.opt.onboard, steps = f === "a" ? A_STEPS : C_STEPS;
  const fixHow = () => { const t = WRITERS.filter((w) => o.uses.has(w)); if (!t.includes(o.how)) o.how = t[0] || "word"; if (!t.length && o.view === "app") o.view = "key"; };
  if (cmd === "next") { if (o.step === steps.length - 1) return toast("Opens Thesis"); o.step++; fixHow(); if (steps[o.step] === "land") return render(); }
  else if (cmd === "bskip") { if (o.bwarn) { o.bwarn = false; o.step++; } else { o.bwarn = true; obFill(); const sc = $("#ob-act .scroll"); if (sc) sc.scrollTop = 0; return; } }
  else if (cmd === "back") { o.step = Math.max(0, o.step - 1); o.run = 0; }
  else if (cmd === "go") o.step = +arg;
  else if (cmd === "skip") { if (f === "a") o.step = A_STEPS.length - 1; else return toast("Creates the library and opens it. Setup stays in Help, under Start here."); }
  else if (cmd === "use") { o.uses.has(arg) ? o.uses.delete(arg) : o.uses.add(arg); o.last = arg; o.hover = null; if (!o.uses.has("zotero") && (o.src === "sync" || o.src === "import")) o.src = "files"; if (!o.uses.has(o.src) && ["endnote", "bib", "mendeley"].includes(o.src)) o.src = "files"; fixHow(); }
  else if (["src", "style", "access", "models", "ai", "launch", "tipmode"].includes(cmd)) o[cmd] = arg;
  else if (cmd === "work" || cmd === "follow") { const set = cmd === "work" ? o.work : o.follows; set.has(arg) ? set.delete(arg) : set.add(arg); }
  else if (cmd === "dense") o.dense = arg === "1";
  else if (cmd === "color") o.color = arg;
  else if (cmd === "sw") o[arg] = !o[arg];
  else if (cmd === "theme") { o.theme = arg; if (arg !== "auto") { S.theme = arg; applyTheme(); } }
  else if (cmd === "how") { o.how = arg; o.view = "app"; }
  else if (cmd === "view") o.view = arg;
  else if (cmd === "try") o.try = arg;
  else if (cmd === "card") { o.card++; return render(); }
  else if (cmd === "open") { o.open = o.open === arg ? null : arg; if (o.open) o.seen.add(arg); fixHow(); }
  else if (cmd === "inst") return obInstall(arg);
  else if (cmd === "install") return installs().filter((x) => !x.none && !o.inst[x.id]).reduce((p, x) => p.then(() => obInstall(x.id)), Promise.resolve());
  else if (cmd === "run") return (async () => { const n = 1 + (o.src === "sync" || o.src === "import" ? 1 : 0) + installs().filter((x) => !x.none).length; for (let i = 1; i <= n + 1; i++) { o.run = i; installs().forEach((x, j) => { if (!x.none && i > j + (n - installs().filter((y) => !y.none).length) + 1) o.inst[x.id] = "done"; }); obFill(); if (i <= n) await sleep(1100); } })();
  obFill();
}
async function obInstall(id) { const o = S.ob; o.inst[id] = "run"; o.focus = id; obFill(); await sleep(1500); o.inst[id] = "done"; obFill(); }

const ONBOARD = {
  a: { name: "Full flow", pitch: "Every step that could belong in setup, in five chapters: you, your library, your browser, writing, and Key itself. It is deliberately too long. The map below lists each step with what it sets and a suggestion; say which ones leave.",
    notes: [["What it is", ["Sixteen screens. Each answer decides what later screens offer: select Zotero and the sources step offers to sync with it; select Word and the add-in step installs Key Cite, then the next screen shows citing in Word.", "The animation always shows what the question is about. On “Which of these do you use?”, point at an app to see what Key does with it.", "Every question has Not now, except the browser. There, leaving without a browser takes two clicks and the first lists what is lost. The chapter names jump, and Skip setup is on every screen."]], ["Good for", ["Newcomers: one decision per screen, with the reason shown next to it.", "Getting the browser and the add-ins set up, which today's setup does not do.", "Deciding the flow: cutting a step here costs nothing, because no step depends on a later one."]], ["Costs", ["At full length it is ten minutes, not three. It needs cutting to seven or eight screens.", "It needs to resume where it stopped: today's welcome forgets its step when Key quits.", "The most loops to draw and keep current."]]] },
  b: { name: "One page, any order", pitch: "The same steps on one screen, as rows that open in place. Each row says where it stands. Nothing is in order and nothing blocks: Start using Key is always available.",
    notes: [["What it is", ["A setup assistant in one window. Open a row, do it or leave it; the loop follows the open row. It holds whichever steps survive the full flow.", "The same page can come back later from Help as “Finish setting up”, already showing what is done.", "No welcome screen: the header carries it."]], ["Good for", ["People who know what they want, and people arriving from Zotero who only care about one row.", "Resuming: the page is its own progress record.", "Reuse: it is the same thing as the Start here list."]], ["Costs", ["It does not lead. A newcomer sees ten rows and has to choose.", "Answers do not flow into each other as visibly as in A.", "Less room per step; the app grid is tight inside a row."]]] },
  c: { name: "Three questions, then the real window", pitch: "What do you use, where do your sources come from, and may Key set it up. One button does the installs and the import. Then the library opens and a corner card carries on in the real window.",
    notes: [["What it is", ["The shortest path to a working library: three screens and one click.", "Teaching moves out of the setup and into the product: the corner card from the help prototype plays the loop and then points at the real control.", "Appearance and the menu bar are left at their defaults and offered later."]], ["Good for", ["Time to a first real action: the person is in their own library within a minute.", "Learning by doing, in the window they will use.", "It depends least on setup-only screens."]], ["Costs", ["Installing several add-ins from one button hides what each one is.", "The corner card and its “Try it here” pointing have to be built first; they are approved but not scheduled.", "Skips the “how you cite” moment unless the card delivers it."]]] },
};
