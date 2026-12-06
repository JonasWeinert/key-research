/* The menu bar: what Key offers when it runs with no window open. Three forms. Sample data throughout. */
const T_RECENT = [["Preregistration and the shrinking effect", "Okafor, Brenner & Tanaka · 2023", "(Okafor et al., 2023)", "thesis"], ["Sample size planning in preregistrations", "Tanaka & Petersen · 2020", "(Tanaka & Petersen, 2020)", "thesis"], ["FAIR data in the long tail of science", "Ruiz & Whitfield · 2022", "(Ruiz & Whitfield, 2022)", "reading"], ["Replication in the many-labs era", "Okafor & Lund · 2021", "(Okafor & Lund, 2021)", "thesis"], ["Registered reports: a first census", "Petersen & Varga · 2022", "(Petersen & Varga, 2022)", "lab"]];
const T_CONN = [["word", "Word", "ok", "Key Cite connected"], ["chrome", "Chrome", "ok", "Paired"], ["zotero", "Zotero", "ok", "In step, 2 minutes ago"], ["libre", "LibreOffice", "off", "Not running"]];
const spinner = `<svg class="spin" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.5"/><path d="M8 2.5A5.5 5.500 0 0 1 13.500 8"/></svg>`;
function trayNow() {
  const st = S.tray.state;
  const work = [[spinner, "Finding PDFs", "3 of 7 sources in Thesis", 43], [spinner, "Reading 12 new PDFs", "So search can find their passages", 70]];
  const need = [["warning", "Restart Word to finish updating Key Cite", "The Key tab stays as it was until then", "Restart Word"], ["retracted", "A source you cite was retracted", "Haddad & Marques 2021, in Chapter 2", "Show"]];
  const idle = [["inbox", "6 new in the Inbox", "Thesis · from 3 follows", ""], ["zotero", "Zotero is synced", "2 minutes ago · 4 items came in today", ""]];
  return { st, work, need, idle };
}
const tSearch = () => { const q = S.tray.q.trim().toLowerCase(); return T_RECENT.filter((r) => (r[0] + r[1]).toLowerCase().includes(q)); };
const tIsLink = () => /^(10\.\d{4,}\/|https?:\/\/)/.test(S.tray.q.trim());
const tAdd = () => `<div class="t-add"><span class="kind pdf"></span><span class="ell"><b>Preregistration and the shrinking effect</b><small>Okafor, Brenner &amp; Tanaka · 2023 · open-access PDF found</small></span></div><div class="t-addft"><button class="btn" data-act="toast:Lists your workspaces">Thesis ${ic("chevronUpDown", "s12 mono-caret")}</button><span class="sp"></span><button class="btn pri" data-act="toast:Added to Thesis. No window opened.">Add<kbd>↩</kbd></button></div>`;

/* ---------- A. A menu ---------- */
function trayA() {
  const n = trayNow(), mi = (label, key = "", o = {}) => `<button role="menuitem" class="${o.cls || ""}" ${o.dis ? "disabled" : ""} data-act="toast:${esc(o.say || label)}">${o.icon || ""}<span class="ell">${label}</span>${o.right ? `<small>${o.right}</small>` : ""}${key ? `<kbd>${key}</kbd>` : ""}${o.sub ? ic("chevronRight", "s12 mono-caret") : ""}</button>`;
  const head = n.st === "need" ? `<div class="tm-head warn">${ic("warning", "s14")}<span><b>Key needs you for 2 things</b><small>Restart Word · 1 retracted source</small></span></div>`
    : n.st === "work" ? `<div class="tm-head">${spinner}<span><b>Finding PDFs, 3 of 7</b><small>Word, Chrome and Zotero are connected</small></span></div>`
    : `<div class="tm-head"><i class="dot ok"></i><span><b>Key is running</b><small>Word, Chrome and Zotero are connected</small></span></div>`;
  return `<div class="menu tmenu" role="menu" style="right:118px;top:30px">${head}<hr>
    ${mi("Quick Capture", "⌃⌥Space")}${mi("Search Everything…", "⌘⇧F")}${mi("Cite in Word…", "⌘⇧K", { say: "Opens Key's finder over Word" })}${mi("Add “10.5555/key-demo.1”", "", { right: "from the clipboard", say: "Adds the copied DOI to Thesis. No window opens." })}<hr>
    ${n.st === "need" ? mi("Restart Word to Update Key Cite", "", { icon: ic("warning", "s14") }) + mi("Show the Retracted Source", "") + "<hr>" : ""}
    ${WS.filter((w) => !w.missing).map((w) => mi(w.name, "", { icon: wsChip(w), right: w.news[0] ? w.news[0][1].split(" ")[0] + " new" : "", say: "Opens " + w.name })).join("")}${mi("Workspaces…", "⌘⇧0")}<hr>
    ${mi("Recent Sources", "", { sub: 1 })}${mi("Connections", "", { sub: 1 })}${mi("Pause Background Work", "")}<hr>${mi("Settings…", "⌘,")}${mi("Quit Key", "⌘Q")}</div>`;
}

/* ---------- B. A panel ---------- */
function trayB() {
  const n = trayNow(), q = S.tray.q.trim();
  const nowRows = [...(n.st === "need" ? n.need.map((r) => `<div class="t-row warn">${ic(r[0])}<span class="ell"><b>${r[1]}</b><small>${r[2]}</small></span><button class="btn" data-act="toast:${r[3]}">${r[3]}</button></div>`) : []),
    ...(n.st === "work" ? n.work.map((r) => `<div class="t-row">${r[0]}<span class="ell"><b>${r[1]}</b><small>${r[2]}</small><span class="caretbar" style="--v:${r[3]}%"><i></i></span></span></div>`) : []),
    ...n.idle.map((r) => `<button class="t-row" data-act="toast:Opens Thesis at this">${ic(r[0])}<span class="ell"><b>${r[1]}</b><small>${r[2]}</small></span></button>`)].join("");
  const srcRow = (r, i, sel) => `<div class="t-row src ${sel ? "sel" : ""}" tabindex="0"><span class="kind pdf"></span><span class="ell"><b>${r[0]}</b><small>${r[1]}</small></span><span class="t-acts"><button class="btn ic" title="Copy citation" aria-label="Copy citation" data-act="toast:Copied ${esc(r[2])}">${ic("cite")}</button><button class="btn ic" title="Copy reference" aria-label="Copy reference" data-act="toast:Copied the full reference in APA 7th">${ic("copy")}</button><button class="btn ic" title="Open in Key" aria-label="Open in Key" data-act="toast:Opens the source in ${wsById(r[3]).name}">${ic("external")}</button></span></div>`;
  const res = tSearch();
  const body = tIsLink() ? `<h6>Add to your library</h6>${tAdd()}`
    : q ? `<h6>In your libraries</h6>${res.map((r, i) => srcRow(r, i, i === 0)).join("") || `<p class="empty">Nothing matches “${esc(q)}”.</p>`}${res.length ? `<p class="t-hint"><kbd>↩</kbd> Copy citation <kbd>⌘↩</kbd> Open <kbd>⌥↩</kbd> Insert in Word</p>` : ""}<button class="t-row" data-act="toast:Saves the text to the Inbox of Thesis">${ic("quickCapture")}<span class="ell"><b>Save “${esc(q)}” as a note</b><small>To the Inbox of Thesis</small></span></button>`
    : `<h6>Now</h6>${nowRows}<h6>Recent</h6>${T_RECENT.slice(0, 3).map((r, i) => srcRow(r, i)).join("")}
      <h6>Connected</h6><div class="t-conn">${T_CONN.map((c) => `<button data-act="toast:${c[1]}: ${c[3]}" title="${c[1]}: ${c[3]}">${brand(c[0], "s20")}<i class="dot ${c[2] === "ok" ? "ok" : ""}"></i><span>${c[1]}</span></button>`).join("")}</div>`;
  return `<div class="tpanel" style="right:60px;top:32px"><label class="t-field">${mark()}<input placeholder="Search, or paste a DOI or link" value="${esc(S.tray.q)}" data-in="tq" aria-label="Search or add"><kbd>⌃⌥Space</kbd></label>
    <div class="t-body scroll">${body}</div>
    <footer><button class="btn quiet" data-act="toast:Lists your workspaces">${wsChip(WS[0])}Thesis ${ic("chevronUpDown", "s12 mono-caret")}</button><span class="sp"></span><button class="btn quiet" data-act="toast:Opens Thesis">Open Key</button><button class="btn ic" data-act="toast:Settings, Pause Background Work and Quit Key" aria-label="More">${ic("more")}</button></footer></div>`;
}

/* ---------- C. A bar, with a small menu behind a right-click ---------- */
const T_MODES = [["capture", "quickCapture", "Capture", "Write a thought, or paste a link or DOI"], ["cite", "cite", "Cite", "Find a work to cite in Word"], ["search", "search", "Search", "Search every library"]];
function trayC() {
  const n = trayNow(), m = S.tray.mode, q = S.tray.q.trim(), mode = T_MODES.find((x) => x[0] === m), res = tSearch();
  const status = n.st === "need" ? `${ic("warning", "s14")}<span>Restart Word to finish updating Key Cite</span><button class="btn quiet" data-act="toast:Restart Word">Restart Word</button>` : n.st === "work" ? `${spinner}<span>Finding PDFs, 3 of 7</span>` : `<i class="dot ok"></i><span>Key is running · 6 new in the Inbox of Thesis</span>`;
  const row = (r, i, hint) => `<button class="t-row src ${i === 0 ? "sel" : ""}" data-act="toast:${hint} ${esc(r[2])}"><span class="kind pdf"></span><span class="ell"><b>${r[0]}</b><small>${r[1]}</small></span><em><i class="wdot" style="--wc:${wsById(r[3]).color}"></i>${wsById(r[3]).name}</em>${i === 0 ? `<kbd>↩</kbd>` : ""}</button>`;
  let body = "";
  if (m === "capture") body = tIsLink() ? tAdd() : q ? `<button class="t-row sel" data-act="toast:Saved to the Inbox of Thesis">${ic("note")}<span class="ell"><b>Save as a note</b><small>To the Inbox of Thesis</small></span><kbd>↩</kbd></button>` : "";
  else if (m === "cite") body = (q ? res : T_RECENT.slice(0, 4)).map((r, i) => row(r, i, "Inserted in Word:")).join("") + `<p class="t-hint">${brand("word", "s16")} Word is in front. <kbd>↩</kbd> inserts there, <kbd>⌘C</kbd> copies instead.</p>`;
  else body = (q ? res : T_RECENT.slice(0, 4)).map((r, i) => row(r, i, "Opens")).join("") || `<p class="empty">Nothing matches “${esc(q)}”.</p>`;
  return `<div class="tbar"><label class="t-field">${mark()}<input placeholder="${mode[3]}" value="${esc(S.tray.q)}" data-in="tq" aria-label="${mode[2]}"><span class="t-modes" role="tablist">${T_MODES.map((x) => `<button role="tab" aria-selected="${x[0] === m}" data-act="tray:mode:${x[0]}">${ic(x[1], "s14")}${x[2]}</button>`).join("")}</span></label>
      ${body ? `<div class="t-body">${body}</div>` : ""}<footer>${status}<span class="sp"></span><span class="t-hint"><kbd>⇥</kbd> Switch mode</span></footer></div>
    <div class="menu tmenu small" role="menu" style="right:118px;top:30px"><div class="tm-cap">A right-click on the icon</div>${WS.filter((w) => !w.missing).map((w) => `<button role="menuitem" data-act="toast:Opens ${w.name}">${wsChip(w)}<span class="ell">${w.name}</span></button>`).join("")}<button role="menuitem" data-act="toast:Opens the launcher">Workspaces…<kbd>⌘⇧0</kbd></button><hr><button role="menuitem" data-act="toast:Pause Background Work">Pause Background Work</button><button role="menuitem" data-act="toast:Opens Settings">Settings…</button><button role="menuitem" data-act="toast:Quit Key">Quit Key</button></div>`;
}

function trayRender() {
  const t = S.tray, f = S.opt.tray, cls = t.state === "work" ? "work" : t.state === "need" ? "need" : "";
  return `<div class="desk"><div class="mbar"><b>Word</b><span>File</span><span>Edit</span><span>View</span><span>Insert</span><span>Format</span><span>Tools</span><span>Table</span><span>Window</span><span>Help</span><span class="sp"></span>
      <i class="mb-g g1"></i><i class="mb-g g2"></i><button class="mb-key ${cls} ${t.open ? "on" : ""}" data-act="tray:toggle" aria-label="Key" aria-expanded="${t.open}">${mark()}</button><i class="mb-g g3"></i><i class="mb-g g4"></i><time>Sat 6 Dec  16:42</time></div>
    <div class="deskwin"><div class="wp-title"><i></i><i></i><i></i><b>Chapter 2.docx</b></div><div class="dw-page"><h5>What preregistration changes</h5><p>Flexible analysis inflates published effects. Once the plan is fixed in advance, the median effect falls by about half.</p><p>Registered reports go further and decide publication on the plan alone, before any result is known. Whether this changes the results that reach print is an empirical question.</p><p>Here we compare 412 studies, matched on subfield, design and journal, of which 206 were preregistered.</p></div></div>
    ${t.open ? (f === "a" ? trayA() : f === "b" ? trayB() : trayC()) : `<p class="desk-hint">Click Key in the menu bar.</p>`}</div>`;
}
function trayAct(cmd, arg) { const t = S.tray; if (cmd === "toggle") t.open = !t.open; else if (cmd === "mode") { t.mode = arg; t.q = ""; } render(); if (cmd === "mode") $("[data-in=tq]")?.focus(); }

const TRAY = {
  a: { name: "A menu", pitch: "Today's menu, extended. The first line says what Key is doing. Then the actions, your workspaces with what is new in each, and three items that only make sense without a window: recent sources, connections, and pausing background work.",
    notes: [["What it is", ["A plain macOS menu. Nothing to learn.", "“Add …” appears only while the clipboard holds a DOI or a link. “Cite in …” names the app in front.", "Recent Sources and Connections are submenus."]], ["Good for", ["The lightest build: it is the tray Key has, with five more items.", "Speed: a menu opens instantly and works with the keyboard.", "Staying out of the way."]], ["Costs", ["A menu cannot take typing, so searching and citing still open another window.", "Progress is one line of text; it cannot show a bar.", "Little room to say why something needs attention."]]] },
  b: { name: "A panel", pitch: "A small panel under the icon with one field on top. Type to find a source and copy its citation, or paste a DOI or a link to add it. Below: what Key is doing now, recent sources, and which apps are connected.",
    notes: [["What it is", ["Type “prereg” in the field, or paste “10.5555/key-demo.1”, to see both jobs of the field.", "Each source row has three actions: copy citation, copy reference, open in Key.", "Now lists background work with its progress, and anything that needs you, with the button that settles it."]], ["Good for", ["The two things people do without a window: grab a citation and save something.", "Making background work and connections visible in one glance.", "It is the same field as the launcher's option B, so the two can share their parts."]], ["Costs", ["A custom panel instead of a native menu: more to build, and it must feel as quick as a menu.", "Searching every library needs their indexes readable while they are closed.", "More to look at than a menu."]]] },
  c: { name: "A bar", pitch: "The icon and ⌃⌥Space open one bar in the middle of the screen. It has three modes: capture a thought or a link, cite into the app in front, or search. The icon keeps a five-item menu behind a right-click.",
    notes: [["What it is", ["Quick Capture, the citation finder and Search Everything become one bar with a mode switch. Tab changes mode.", "The bottom line of the bar carries Key's status, so there is no separate panel.", "The menu bar icon mostly reports: steady, working, or needs you."]], ["Good for", ["Keyboard use from any app: one shortcut, then type.", "Citing into Word or a browser without finding the Key tab first.", "The least new surface: it extends Quick Capture."]], ["Costs", ["Status is one line; there is no place to list connections or recent work.", "Three modes in one field need a clear default. Capture is the default here because it is today's shortcut.", "A click on a menu bar icon that opens something in the middle of the screen is unusual on macOS."]]] },
};
