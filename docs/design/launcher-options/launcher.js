/* The launcher: three structures for the window that opens when no workspace window is open.
   Everything today's launcher does stays reachable in each of them (see the notes under the window). All data is sample data. */
const WS = [
  { id: "thesis", name: "Thesis", color: "#c2540c", path: "~/Documents/Thesis", when: "Opened today", sources: "2,418", notes: "312", open: true, since: "since this morning",
    left: [["filePdf", "Preregistration and the shrinking effect", "Page 7 of 13", "16:40"], ["note", "Chapter 2", "Note · 1,840 words", "16:32"], ["fileDoc", "Chapter 2.docx", "Word document · 3 citations to check", "15:10"], ["screening", "Open science: screening", "Review · 14 left to screen", "Yesterday"]],
    news: [["inbox", "6 new in the Inbox", "From 3 follows: Okafor A., Journal of Open Research Practice, “preregistration”", "inbox"], ["filePdf", "3 PDFs found", "For sources that had none, through your library's sign-in", ""], ["zotero", "4 items came in from Zotero", "Last in step 2 minutes ago", ""], ["retracted", "1 source was retracted", "Haddad & Marques 2021, cited in Chapter 2", "warn"]] },
  { id: "reading", name: "Reading group", color: "#3b6fd4", path: "~/Documents/Reading group", when: "Opened 3 days ago", sources: "184", notes: "41", since: "since Thursday",
    left: [["filePdf", "FAIR data in the long tail of science", "Page 2 of 21", "Thursday"], ["note", "Session 9: questions", "Note · 220 words", "Thursday"]],
    news: [["inbox", "2 new in the Inbox", "From 1 follow: Ruiz M.", "inbox"]] },
  { id: "lab", name: "Lab: registered reports", color: "#7c5cf0", path: "~/Lab/Registered reports review", when: "Opened 12 Nov", sources: "5,960", notes: "88", since: "since 12 November",
    left: [["screening", "Registered reports: full-text screening", "Review · 212 left to screen", "12 Nov"], ["database", "Extraction table", "Database · 96 rows", "12 Nov"]],
    news: [["inbox", "31 new in the Inbox", "From 4 saved database searches", "inbox"], ["filePdf", "18 PDFs found", "For sources that had none", ""]] },
  { id: "zotero", name: "Zotero", color: "#5b8a3a", path: "/Volumes/Archive/Zotero", when: "Opened 2 Sep", sources: "1,204", notes: "0", missing: true, left: [], news: [] },
];
const NEWS = [
  { demo: "overleaf", h: "Cite in Overleaf", p: "Choose Cite in an Overleaf project. Key writes the \\cite command and adds the entry to the project's .bib file." },
  { demo: "libre", h: "Key's finder in LibreOffice", p: "Insert Citation in Writer opens the same finder as Word." },
  { demo: "browser", h: "Cite from the browser", p: "Press ⌘⇧K in Google Docs or any web editor." },
];
const TIPS = [
  { demo: "capture", t: "Press ⌃⌥Space in any app to save a thought or a link without opening Key." },
  { demo: "cite", t: "Type @ in a note to cite a work from your library." },
  { demo: "search", t: "Search understands questions. Press ⌘⇧F and ask in your own words." },
];
const START = [["Create your library", 1], ["Bring in your Zotero library", 1], ["Install Key Cite in Word", 0, "word"], ["Add Key to Chrome", 0, "browser"], ["Highlight a passage and write a note", 0, "highlight"], ["Cite it in a note", 0, "cite"]];
const QUICK = [["addToLibrary", "Add sources", ""], ["note", "New note", "⌘⌥N"], ["quickCapture", "Quick capture", "⌃⌥Space"], ["search", "Search", "⌘⇧F"]];

const wsChip = (w, c = "") => `<span class="wchip ${c}" style="--wc:${w.color}">${esc(w.name[0])}</span>`;
const wsById = (id) => WS.find((w) => w.id === id) || WS[0];

/* ---------- Guidance: what's new, a tip, or the start list, in three sizes ---------- */
function guideNew(size) {
  const n = NEWS[0];
  if (size === "band") return `<button class="g-band" data-act="go:help" data-hoverplay><span class="g-thumb"><span class="demo" data-demo="${n.demo}" data-play="hover"></span></span>
    <span class="g-txt"><small>New in Key 0.9</small><b>${n.h}</b><span>${n.p}</span></span><span class="g-more">2 more ${ic("chevronRight", "s12")}</span></button>`;
  return `<section class="g-col"><header><h3>New in Key 0.9</h3><button class="btn quiet" data-act="go:help">All changes</button></header>
    ${fig(n.demo, { cap: false, dots: true })}<h4>${n.h}</h4><p>${n.p}</p>
    <ul class="g-also">${NEWS.slice(1).map((x) => `<li><b>${x.h}</b><span>${x.p}</span></li>`).join("")}</ul></section>`;
}
function guideTip(size) {
  const t = TIPS[S.tip % TIPS.length];
  if (size === "band") return `<div class="g-band tipb" data-hoverplay><span class="g-thumb"><span class="demo" data-demo="${t.demo}" data-play="hover"></span></span>
    <span class="g-txt"><small>Tip</small><span class="tt">${t.t}</span></span><button class="btn ic" data-act="tip" aria-label="Next tip">${ic("chevronRight", "s14")}</button></div>`;
  return `<section class="g-col"><header><h3>Tip</h3><button class="btn quiet" data-act="tip">Next tip</button></header>${fig(t.demo, { cap: false, dots: true })}<p class="lead">${t.t}</p>
    <footer><button class="btn quiet" data-act="go:help">${ic("help", "s14")}Open Help</button></footer></section>`;
}
function guideStart(size) {
  const done = START.filter((s) => s[1]).length, next = START.find((s) => !s[1]);
  if (size === "band") return `<button class="g-band" data-act="go:onboard" data-hoverplay><span class="g-thumb"><span class="demo" data-demo="${next[2]}" data-play="hover"></span></span>
    <span class="g-txt"><small>Start here · ${done} of ${START.length} done</small><b>Next: ${next[0]}</b><span>About a minute. Key shows you where.</span></span><span class="g-more">Continue ${ic("chevronRight", "s12")}</span></button>`;
  return `<section class="g-col"><header><h3>Start here</h3><span class="num g-count">${done} of ${START.length}</span></header>
    <div class="caretbar" style="--v:${(done / START.length) * 100}%"><i></i></div>
    <ul class="g-check">${START.map((s) => `<li class="${s[1] ? "done" : ""} ${s === next ? "next" : ""}"><span class="check ${s[1] ? "on" : ""}">${ic("check")}</span><span>${s[0]}</span>${s === next ? `<button class="btn quiet" data-act="go:onboard">Show me</button>` : ""}</li>`).join("")}</ul>
    ${fig(next[2], { cap: false, dots: true })}</section>`;
}
const guide = (size) => (S.lstate === "update" ? guideNew(size) : S.lstate === "first" ? guideStart(size) : guideTip(size));

const leftRows = (w, n = 9) => w.left.slice(0, S.lstate === "first" ? 1 : n).map((r) => `<button class="lrow" data-act="toast:Opens ${esc(w.name)} at “${esc(r[1])}”">${ic(r[0])}<span class="ell"><b>${r[1]}</b><small>${r[2]}</small></span><time>${r[3]}</time></button>`).join("");
const newsRows = (w) => (S.lstate === "first" ? [] : w.news).map((r) => `<button class="nrow ${r[3] === "warn" ? "warn" : ""}" data-act="toast:Opens ${esc(w.name)} at this">${ic(r[0])}<span class="ell"><b>${r[1]}</b><small>${r[2]}</small></span>${ic("chevronRight", "s12")}</button>`).join("");

/* ---------- A. Workspaces with a detail pane ---------- */
function launcherA() {
  const q = S.q.toLowerCase(), list = WS.filter((w) => w.name.toLowerCase().includes(q)), w = wsById(S.ws);
  const rows = list.map((x) => `<button class="wrow ${x.id === S.ws ? "sel" : ""}" role="option" aria-selected="${x.id === S.ws}" data-act="ws:${x.id}">${wsChip(x)}<span class="ell"><b>${x.name}</b><small>${x.missing ? `<em class="bad">Folder missing</em>` : x.when}</small></span>${x.open ? `<i class="badge">Open</i>` : ""}</button>`).join("");
  const detail = w.missing
    ? `<div class="la-missing">${ic("warning", "s24")}<h2>${w.name}</h2><p>Key cannot find this workspace's folder at <b>${w.path}</b>. If you moved it or its disk is not connected, show Key where it is now.</p><div class="acts"><button class="btn pri lg" data-act="toast:Opens a folder chooser">Locate…</button><button class="btn lg" data-act="toast:Asks before removing it from the list">Remove from list…</button></div></div>`
    : `<header class="la-head">${wsChip(w, "big")}<div class="ell"><h2>${w.name}</h2><p class="num">${w.path} · ${w.sources} sources · ${w.notes} notes</p></div>
        <button class="btn ic" data-act="menu:ws" aria-label="More for ${w.name}">${ic("more")}</button>
        <button class="btn pri lg" data-act="toast:Opens ${w.name}">${w.open ? "Show window" : "Open"}<kbd>↩</kbd></button></header>
      <div class="la-quick">${QUICK.map((a) => `<button class="btn quiet" data-act="toast:${a[1]} in ${w.name}">${ic(a[0])}${a[1]}${a[2] ? `<kbd>${a[2]}</kbd>` : ""}</button>`).join("")}</div>
      <div class="la-cols scroll"><section><h3>Pick up where you left off</h3>${leftRows(w) || `<p class="empty">Nothing was open when you closed this workspace.</p>`}</section>
        <section><h3>${S.lstate === "first" ? "While you are away" : `New ${w.since}`}</h3>${newsRows(w) || `<p class="empty">Key keeps working when this window is closed: it syncs with Zotero, looks for PDFs and collects what your follows publish. What it found shows here.</p>`}</section></div>`;
  return `<div class="win la" style="width:940px;height:600px">
    <aside class="la-side"><div class="la-top"><div class="lights"><i></i><i></i><i></i></div></div>
      <div class="la-id">${tile("s28")}<span><b>Key</b><small>Version 0.9.0</small></span></div>
      <label class="field">${ic("search", "s14 mono-caret")}<input placeholder="Find a workspace" value="${esc(S.q)}" data-in="q" aria-label="Find a workspace"></label>
      <div class="la-list scroll" role="listbox" aria-label="Workspaces">${rows || `<p class="empty">No workspace matches “${esc(S.q)}”</p>`}</div>
      <nav class="la-start"><button data-act="toast:Opens the New workspace sheet">${ic("plus")}New workspace…<kbd>⌘N</kbd></button><button data-act="toast:Opens a folder chooser">${ic("folder")}Open folder as workspace…<kbd>⌘O</kbd></button><button data-act="toast:Imports your Zotero library into a workspace">${ic("zotero")}Import from Zotero…</button></nav>
      <footer><button class="btn quiet" data-act="toast:Opens Settings">${ic("gear", "s14")}Settings</button><span class="sp"></span><button class="btn quiet" data-act="toast:Opens the third-party notices">Acknowledgements</button></footer></aside>
    <main class="la-main">${detail}${w.missing ? "" : `<div class="la-guide">${guide("band")}</div>`}</main>${wsMenu()}</div>`;
}

/* ---------- B. One field first ---------- */
const B_SOURCES = [["Preregistration and the shrinking effect", "Okafor, Brenner & Tanaka · 2023", "thesis"], ["Sample size planning in preregistrations", "Tanaka & Petersen · 2020", "thesis"], ["Registered reports: a first census", "Petersen & Varga · 2022", "lab"], ["Replication in the many-labs era", "Okafor & Lund · 2021", "reading"]];
const B_CMDS = [["plus", "New workspace…", "⌘N"], ["folder", "Open folder as workspace…", "⌘O"], ["zotero", "Import from Zotero…", ""], ["gear", "Settings…", "⌘,"]];
function launcherBResults() {
  const q = S.q.trim().toLowerCase(), doi = /^(10\.\d{4,}\/|https?:\/\/)/.test(q);
  if (doi) return `<div class="lb-res"><h3>Add to a workspace</h3><div class="lb-add"><span class="kind pdf"></span><span class="ell"><b>Preregistration and the shrinking effect</b><small>Okafor, Brenner &amp; Tanaka · Journal of Open Research Practice · 2023 · open-access PDF found</small></span><button class="btn pri" data-act="toast:Added to Thesis. No window opened.">Add to Thesis<kbd>↩</kbd></button><button class="btn" data-act="toast:Lists your workspaces">Other workspace…</button></div></div>`;
  const ws = WS.filter((w) => w.name.toLowerCase().includes(q)), src = B_SOURCES.filter((s) => (s[0] + s[1]).toLowerCase().includes(q)), cmd = B_CMDS.filter((c) => c[1].toLowerCase().includes(q));
  let first = true; const sel = () => (first ? ((first = false), "sel") : "");
  return `<div class="lb-res scroll">${ws.length ? `<h3>Workspaces</h3>${ws.map((w) => `<button class="rrow ${sel()}" data-act="toast:Opens ${w.name}">${wsChip(w)}<span class="ell"><b>${w.name}</b><small>${w.path}</small></span><kbd>↩</kbd></button>`).join("")}` : ""}
    ${src.length ? `<h3>Sources, in every workspace</h3>${src.map((s) => `<button class="rrow ${sel()}" data-act="toast:Opens ${wsById(s[2]).name} at this source"><span class="kind pdf"></span><span class="ell"><b>${s[0]}</b><small>${s[1]}</small></span><em><i class="wdot" style="--wc:${wsById(s[2]).color}"></i>${wsById(s[2]).name}</em></button>`).join("")}` : ""}
    ${cmd.length ? `<h3>Commands</h3>${cmd.map((c) => `<button class="rrow ${sel()}" data-act="toast:${c[1]}">${ic(c[0])}<span class="ell"><b>${c[1]}</b></span>${c[2] ? `<kbd>${c[2]}</kbd>` : ""}</button>`).join("")}` : ""}
    ${!ws.length && !src.length && !cmd.length ? `<p class="empty">Nothing matches “${esc(S.q)}”. Paste a DOI or a link to add it as a source.</p>` : ""}</div>`;
}
function launcherB() {
  const recent = WS.filter((w) => !w.missing).flatMap((w) => w.left.slice(0, 2).map((r) => [...r, w])).slice(0, S.lstate === "first" ? 1 : 4);
  const body = S.q.trim() ? launcherBResults() : `<div class="lb-cols"><div class="lb-main scroll">
      <section><h3>Workspaces</h3>${WS.map((w, i) => `<button class="rrow ${i === 0 ? "sel" : ""}" data-act="${w.missing ? "toast:Opens a folder chooser" : `toast:Opens ${w.name}`}">${wsChip(w)}<span class="ell"><b>${w.name}${w.open ? `<i class="badge">Open</i>` : ""}</b><small class="num">${w.missing ? `<em class="bad">Folder missing</em> · ${w.path}` : `${w.sources} sources · ${w.notes} notes · ${w.when.replace("Opened", "opened")}`}</small></span>${w.missing ? `<span class="btn">Locate…</span>` : w.news[0] && S.lstate !== "first" ? `<em class="num">${w.news[0][1].split(" ")[0]} new</em>` : ""}${i === 0 ? `<kbd>↩</kbd>` : ""}</button>`).join("")}</section>
      <section><h3>Recently open</h3>${recent.map((r) => `<button class="rrow" data-act="toast:Opens ${r[4].name} at “${esc(r[1])}”">${ic(r[0])}<span class="ell"><b>${r[1]}</b><small>${r[2]}</small></span><em><i class="wdot" style="--wc:${r[4].color}"></i>${r[4].name}</em></button>`).join("")}</section></div>
    <aside class="lb-guide">${guide("col")}</aside></div>`;
  return `<div class="win lb" style="width:940px;height:600px"><div class="lb-top"><div class="lights"><i></i><i></i><i></i></div><span class="sp"></span><button class="btn ic" data-act="toast:Opens Settings" aria-label="Settings">${ic("gear")}</button></div>
    <div class="lb-hero"><label class="lb-field">${mark()}<input placeholder="Open a workspace, find a source, or paste a DOI or link" value="${esc(S.q)}" data-in="q" aria-label="Open, find or add"><kbd>⌘K</kbd></label>
      <div class="lb-acts">${[["plus", "New workspace", "⌘N"], ["folder", "Open folder", "⌘O"], ["quickCapture", "Quick capture", "⌃⌥Space"], ["note", "New note", ""], ["fileDoc", "New Word document", ""]].map((a) => `<button class="btn quiet" data-act="toast:${a[1]}">${ic(a[0])}${a[1]}${a[2] ? `<kbd>${a[2]}</kbd>` : ""}</button>`).join("")}</div></div>
    ${body}<footer class="lb-foot"><span><kbd>↩</kbd> Open</span><span><kbd>⌘↩</kbd> Open in new window</span><span><kbd>⌫</kbd> Remove from list</span><span class="sp"></span><span>Key 0.9.0</span><button class="btn quiet" data-act="toast:Opens the third-party notices">Acknowledgements</button></footer></div>`;
}

/* ---------- C. A briefing for one workspace ---------- */
function launcherC() {
  const w = wsById(S.ws).missing ? WS[0] : wsById(S.ws), attn = w.news.filter((n) => n[3] === "warn"), fresh = w.news.filter((n) => n[3] !== "warn");
  const inboxItems = [["Many-labs replication of the shrinking effect", "Okafor A. · preprint · today"], ["Do registered reports change citation patterns?", "Journal of Open Research Practice · yesterday"], ["Preregistration in qualitative research: a scoping review", "Search “preregistration” · yesterday"]];
  return `<div class="win lc" style="width:940px;height:600px"><div class="lc-bar"><div class="lights"><i></i><i></i><i></i></div>
      <button class="lc-pop" data-act="menu:switch" aria-haspopup="menu">${wsChip(w)}<b>${w.name}</b>${ic("chevronUpDown", "s12 mono-caret")}</button><span class="sp"></span>
      <label class="field">${ic("search", "s14 mono-caret")}<input placeholder="Find a workspace" aria-label="Find a workspace" data-in="q" value="${esc(S.q)}"></label>
      <button class="btn ic" data-act="toast:Opens the New workspace sheet" aria-label="New workspace">${ic("plus")}</button><button class="btn ic" data-act="toast:Opens Settings" aria-label="Settings">${ic("gear")}</button></div>
    <main class="lc-main scroll"><header><div><h2>${w.name}</h2><p class="num">${w.sources} sources · ${w.notes} notes · ${w.when.replace("Opened", "opened")}</p></div>
        <button class="btn pri lg" data-act="toast:Opens ${w.name} with its tabs as you left them">Continue<kbd>↩</kbd></button></header>
      <div class="lc-quick">${QUICK.map((a) => `<button class="btn" data-act="toast:${a[1]} in ${w.name}">${ic(a[0])}${a[1]}</button>`).join("")}</div>
      <section><h3>Open when you left</h3>${leftRows(w)}</section>
      ${S.lstate === "first" ? "" : `<section><h3>New in the Inbox ${w.since}</h3>${inboxItems.map((r) => `<button class="lrow" data-act="toast:Opens the Inbox at this item"><span class="kind"></span><span class="ell"><b>${r[0]}</b><small>${r[1]}</small></span></button>`).join("")}<button class="btn quiet more" data-act="toast:Opens the Inbox">3 more in the Inbox ${ic("chevronRight", "s12")}</button></section>
      <section><h3>Done while Key was closed</h3><p class="lc-line">${fresh.filter((n) => n[0] !== "inbox").map((n) => `<span>${ic(n[0], "s14")}${n[1]}</span>`).join("")}</p></section>
      ${attn.length ? `<section><h3>Needs a look</h3>${attn.map((r) => `<button class="nrow warn" data-act="toast:Opens the source">${ic(r[0])}<span class="ell"><b>${r[1]}</b><small>${r[2]}</small></span>${ic("chevronRight", "s12")}</button>`).join("")}<button class="nrow" data-act="toast:Opens Settings › MS Word and LibreOffice">${ic("wordProcessorAddin")}<span class="ell"><b>Restart Word to finish updating Key Cite</b><small>The Key tab stays as it was until Word restarts</small></span>${ic("chevronRight", "s12")}</button></section>` : ""}`}</main>
    <aside class="lc-rail scroll">${guide("col")}</aside>${wsMenu()}</div>`;
}

/* The menus: a workspace row's own menu (today's context menu, unchanged) and C's switcher. */
function wsMenu() {
  if (S.menu === "ws") return `<div class="menu" style="right:132px;top:74px" role="menu">${["Open in New Window", "Show in Finder", "-", "Rename…", "Customise Icon and Colour…", "Move…", "-", "Remove from List…"].map((m) => (m === "-" ? "<hr>" : `<button role="menuitem" data-act="toast:${m}">${m}</button>`)).join("")}</div>`;
  if (S.menu === "switch") return `<div class="menu wide" style="left:84px;top:40px" role="menu">${WS.map((w) => `<button role="menuitem" data-act="ws:${w.id}">${wsChip(w)}<span class="ell">${w.name}</span><small>${w.missing ? "Folder missing" : w.when.replace("Opened ", "")}</small></button>`).join("")}<hr>
    <button role="menuitem" data-act="toast:Opens the New workspace sheet">New Workspace…<kbd>⌘N</kbd></button><button role="menuitem" data-act="toast:Opens a folder chooser">Open Folder as Workspace…<kbd>⌘O</kbd></button><button role="menuitem" data-act="toast:Imports your Zotero library">Import from Zotero…</button></div>`;
  return "";
}

const LAUNCHER = {
  a: { name: "Workspaces and detail", render: launcherA, pitch: "The list of workspaces stays, as a sidebar. The rest of the window describes the one you picked: where you stopped, what arrived since, and four actions.",
    notes: [["What it is", ["A source list of workspaces on the left, one workspace in full on the right.", "Opening is still one Return away. The detail is there to read, not to click through.", "Guidance is one strip at the bottom. Hovering it plays the loop."]], ["Good for", ["People with several workspaces who choose between them.", "Seeing what the background work found before opening anything.", "It is the closest to today's window, so the least to relearn."]], ["Costs", ["The detail pane needs each workspace to save a small summary when it closes and when background work finishes.", "With one workspace the sidebar is mostly empty.", "Guidance gets the least room of the three."]]] },
  b: { name: "One field first", render: launcherB, pitch: "One field does everything: type a workspace's name, a source's title or a command, or paste a DOI or a link to add it without opening a window. Workspaces and recent items sit below it, guidance beside it.",
    notes: [["What it is", ["A large field with the cursor in it. Type a few letters to see it filter, or paste “10.5555/…” to see adding.", "Quick actions are a row of commands under the field.", "The right column is the guidance column: what's new after an update, the start list in the first week, a tip otherwise."]], ["Good for", ["Keyboard use: every path starts in the same place.", "Finding a source when you do not remember which workspace holds it.", "Adding a source in passing, the same way the menu bar does."]], ["Costs", ["Searching sources across workspaces needs each workspace's index to be readable while it is closed.", "Less overview: there is no room to say what arrived in each workspace beyond a count.", "A field that does many things has to be explained once."]]] },
  c: { name: "Briefing", render: launcherC, pitch: "The window is about the workspace you used last: the tabs you left, what came into its Inbox, what Key finished while it was closed and what needs you. Other workspaces are one click away in the title bar.",
    notes: [["What it is", ["A page to read top to bottom, with one button: Continue.", "The workspace's name in the title bar is a pop-up button that lists every workspace and the three ways to add one.", "Guidance has a full column, so the loop plays at a readable size."]], ["Good for", ["People who mostly live in one workspace.", "Making the background work visible: PDFs found, items synced, a retraction.", "Guidance: there is room for a loop, a headline and a list."]], ["Costs", ["Choosing among many workspaces takes a click or the search field.", "It shows the most data, so it depends most on the saved summaries.", "It repeats part of what the Inbox shows inside a workspace; the two must say the same thing."]]] },
};
