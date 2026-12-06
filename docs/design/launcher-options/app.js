/* The page around the mockups: which surface, which option, which state, light or dark.
   Deep links: index.html#surface=onboard&opt=a&step=5&theme=dark, #surface=tray&opt=b&state=work, #surface=launcher&opt=c&state=update */
const S = {
  surface: "launcher", theme: "light", opt: { launcher: "a", onboard: "a", tray: "b" },
  lstate: "back", ws: "thesis", q: "", tip: 0, menu: null, side: "left",
  ob: { step: 0, uses: new Set(["word", "zotero", "chrome"]), hover: null, last: "word", color: "#c2540c", src: "sync", back: false, inst: {}, focus: null, how: "word", view: "app",
    work: new Set(["write"]), style: "apa", access: "browser", follows: new Set(["okafor", "jorp"]), models: "now", ai: "none", mcp: false, agent: false, bwarn: false, theme: "auto", dense: false, tray: true, login: false, launch: "workspaces", tipmode: "context",
    try: "highlight", open: "uses", seen: new Set(["uses"]), run: 0, card: 0 },
  tray: { open: true, state: "idle", q: "", mode: "capture" },
};
const SURF = { launcher: LAUNCHER, onboard: ONBOARD, tray: TRAY };
const TITLES = { launcher: "Launcher", onboard: "First-run setup", tray: "Menu bar" };

function applyTheme() { document.body.className = "t-" + S.theme; $$("#themenav button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.v === S.theme)); }
let toastT;
function toast(msg) { const t = $("#toast"); t.innerHTML = `<small>In the app:</small>${esc(msg)}`; t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 2600); }
const seg = (id, items, cur) => `<div class="seg" id="${id}">${items.map(([v, n]) => `<button data-v="${v}" aria-pressed="${v === cur}">${n}</button>`).join("")}</div>`;

function render(keepFocus) {
  const sf = S.surface, o = SURF[sf][S.opt[sf]], foc = keepFocus && document.activeElement?.dataset?.in, pos = foc && document.activeElement.selectionStart;
  $$("#surfnav button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.v === sf));
  $("#optnav").innerHTML = Object.entries(SURF[sf]).map(([k, v]) => `<button data-v="${k}" aria-pressed="${k === S.opt[sf]}">${k.toUpperCase()} · ${v.name}</button>`).join("");
  $("#extra").innerHTML = sf === "launcher" ? `<span class="lbl">When</span>${seg("lstatenav", [["back", "Coming back"], ["update", "After an update"], ["first", "First week"]], S.lstate)}`
    : sf === "onboard" ? `<span class="lbl">Loop on the</span>${seg("sidenav", [["left", "Left"], ["right", "Right"]], S.side)}<button class="btn" data-act="ob:restart">Start over</button>`
    : `<span class="lbl">Key is</span>${seg("tstatenav", [["idle", "Idle"], ["work", "Working"], ["need", "Waiting for you"]], S.tray.state)}`;
  $("#cap").innerHTML = `<h2>${S.opt[sf].toUpperCase()} · ${o.name}</h2><p>${o.pitch}</p>`;
  $("#stage").innerHTML = sf === "launcher" ? o.render() : sf === "onboard" ? obRender() : trayRender();
  if (sf === "onboard") obFill(true);
  mountDemos($("#stage"));
  notes();
  if (foc) { const el = $(`[data-in="${foc}"]`); if (el) { el.focus(); el.setSelectionRange(pos, pos); } }
  location.replace("#" + new URLSearchParams({ surface: sf, opt: S.opt[sf], theme: S.theme, ...(sf === "launcher" ? { state: S.lstate } : sf === "tray" ? { state: S.tray.state } : { step: S.ob.step }) }));
}

function notes() {
  const sf = S.surface, o = SURF[sf][S.opt[sf]];
  let extra = "";
  if (sf === "onboard" && S.opt.onboard === "a") {
    const at = A_STEPS[S.ob.step]; let n = 0;
    extra = `<div class="fmap"><h2>The full flow, step by step</h2><p>Every screen of option A. “Has it today” says whether Key already offers this somewhere. The last column is a suggestion, not a decision. Click a step to see it in the window above.</p><table><thead><tr><th></th><th>Screen</th><th>What it sets up</th><th>Has it today</th><th>Suggestion</th></tr></thead><tbody>
      ${FLOW_MAP.map((r) => { const ch = CHAPTERS.find((c) => c[1][0] === r[0]); n++; return `${ch ? `<tr><td class="chapname" colspan="5">${ch[0]}</td></tr>` : ""}<tr class="${r[0] === at ? "at" : ""}"><td class="num">${n}</td><td><button data-act="ob:go:${A_STEPS.indexOf(r[0])}">${r[1]}</button></td><td>${r[2]}</td><td>${r[3]}</td><td>${r[4]}</td></tr>`; }).join("")}</tbody></table></div>`;
  }
  if (sf === "tray") extra = `<div class="tstates"><div><span class="mb-key">${mark()}</span><span><b>Steady</b>Key is running, nothing to report</span></div><div><span class="mb-key work">${mark()}</span><span><b>Working</b>The caret beats while Key syncs, indexes or looks for PDFs</span></div><div><span class="mb-key need">${mark()}</span><span><b>Waiting for you</b>A dot, until you have looked</span></div></div>`;
  $("#notes").innerHTML = `${extra}<div class="ncols">${o.notes.map(([h, li]) => `<div><h3>${h}</h3><ul>${li.map((x) => `<li>${x}</li>`).join("")}</ul></div>`).join("")}</div>${RECS[sf]}`;
}
const RECS = {
  launcher: `<div class="rec"><h2>Chosen: B</h2><p><b>Jonas chose B on 6 December 2026.</b> One field finds a workspace, finds a source, runs a command and takes a pasted DOI or link. A and C stay here for comparison. Before B is built, every action in the first list item below needs a place in it.</p>
    <ul><li><b>Kept from today in all three:</b> New workspace, Open folder as workspace, Import from Zotero, search, Return and ⌘Return, the row menu (Open in New Window, Show in Finder, Rename, Customise, Move, Remove), Folder missing with Locate, the sheets, dropping a folder, the banner for files waiting for a workspace, Settings and Acknowledgements.</li>
    <li><b>New data it needs:</b> each workspace saves a short summary when its window closes and when background work finishes: open tabs, Inbox count, PDFs found, sync time, retractions. Today only the source and note counts are saved.</li>
    <li><b>Guidance has three states,</b> switched with “When” above: a tip when you come back, what's new after an update, and the Start here list in the first week. Release notes do not exist in Key yet; the copy here is sample copy.</li>
    <li><b>First run</b> no longer shows an empty launcher: Key opens setup instead (the second tab above).</li></ul></div>`,
  onboard: `<div class="rec"><h2>Not decided yet</h2><p><b>My suggestion: A, cut to about nine screens, in its own window before any workspace exists.</b> My cut: Welcome, Which of these do you use, Library and sources as one screen, Connect your browser, Install the add-ins, Citing in your app, Citation style, one screen for appearance, menu bar and on-device models, and Setup is finished. Follows, Key’s AI, the Agent and tips move to the moment they are needed. Settled on 6 December 2026: the browser has its own screen, and the AI screen separates Key’s AI from the Agent. B is what “Finish setting up” should open later, from Help and from the launcher's Start here.</p>
    <ul><li><b>Kept from today's welcome:</b> the library's name, place and colour, Import from Zotero and Add files, the on-device models choice, appearance, Skip on every screen, and running it again from Settings.</li>
    <li><b>Changed:</b> setup moves out of the workspace window, because most of it is about Key as a whole. It should remember where you stopped; today it starts over.</li>
    <li><b>Open questions:</b> GitHub is in the grid because you named it, but Key has no GitHub connection; the tile says so. Safari is left out because there is no Safari extension. “What is the work?” and “Open Key when I log in” do not exist in Key today. The app marks are drawn stand-ins.</li>
    <li><b>Loops:</b> the same engine and scenes as the help prototype. Word, LibreOffice, browser, Overleaf, Zotero, EndNote, following and quick capture are new scenes; they would also serve Help.</li></ul></div>`,
  tray: `<div class="rec"><h2>Chosen: B</h2><p><b>Jonas chose B on 6 December 2026.</b> I would still give the icon A's short menu on a right-click. The panel does the two jobs that matter without a window, a citation out and a source in, and it is the only form that can show progress and connections. C's bar is the better Quick Capture, and it can come later as what ⌃⌥Space opens.</p>
    <ul><li><b>Kept from today's menu:</b> Quick Capture, Search Everything, recent workspaces, Workspaces and Quit Key.</li>
    <li><b>New:</b> the status line, Add from the clipboard, Cite into the app in front, counts beside workspaces, Connections, Recent Sources and Pause Background Work. None of these exist in the tray today.</li>
    <li><b>The icon</b> has three states, drawn above from the logo's caret. Today it never changes.</li>
    <li><b>The menu bar is off by default today.</b> Setup asks for it, because add-ins and the browser extension only reach Key while it runs.</li></ul></div>`,
};

/* ---------- Events ---------- */
document.addEventListener("click", (e) => {
  const navb = e.target.closest(".pbar .seg button");
  if (navb) {
    const id = navb.parentElement.id, v = navb.dataset.v;
    if (id === "surfnav") S.surface = v; else if (id === "optnav") { S.opt[S.surface] = v; S.q = ""; S.menu = null; if (S.surface === "onboard") { S.ob.step = 0; S.ob.run = 0; } }
    else if (id === "themenav") { S.theme = v; applyTheme(); } else if (id === "lstatenav") S.lstate = v; else if (id === "sidenav") S.side = v; else if (id === "tstatenav") { S.tray.state = v; S.tray.open = true; }
    return render();
  }
  const a = e.target.closest("[data-act]");
  if (!a) { if (S.menu) { S.menu = null; render(); } return; }
  if (a.tagName === "INPUT" && a.type === "checkbox") e.stopPropagation();
  const [cmd, ...rest] = a.dataset.act.split(":"), arg = rest.join(":");
  if (cmd === "toast") { toast(arg); if (S.menu) { S.menu = null; render(); } }
  else if (cmd === "ws") { S.ws = arg; S.menu = null; render(); }
  else if (cmd === "menu") { S.menu = S.menu === arg ? null : arg; render(); }
  else if (cmd === "tip") { S.tip++; render(); }
  else if (cmd === "go") { S.surface = arg === "help" ? S.surface : arg; arg === "help" ? toast("Opens the Help tab at What's new") : render(); }
  else if (cmd === "tray") trayAct(rest[0], rest.slice(1).join(":"));
  else if (cmd === "ob") {
    if (rest[0] === "restart") { S.ob.step = 0; S.ob.run = 0; S.ob.inst = {}; S.ob.card = 0; S.ob.bwarn = false; return render(); }
    obAct(rest[0], rest.slice(1).join(":")); if (S.opt.onboard === "a") notes();
  }
});
document.addEventListener("input", (e) => { const k = e.target.dataset.in; if (!k) return; if (k === "q") S.q = e.target.value; else if (k === "tq") S.tray.q = e.target.value; render(true); });
document.addEventListener("mouseover", (e) => {
  if (S.surface !== "onboard") return; const o = S.ob;
  const h = e.target.closest("[data-hover]"), f = e.target.closest("[data-hover-focus]"), t = e.target.closest("[data-hover-try]");
  const swap = () => { const s = obStageHTML(obKey()); if (s.id !== obStageId) { obStageId = s.id; $("#ob-stage").innerHTML = s.html; mountDemos($(".win")); } };
  if (h && o.hover !== h.dataset.hover) { o.hover = h.dataset.hover; swap(); }
  else if (f && o.focus !== f.dataset.hoverFocus) { o.focus = f.dataset.hoverFocus; $$(".inst").forEach((x) => x.classList.toggle("foc", x === f)); swap(); }
  else if (t && o.try !== t.dataset.hoverTry) { o.try = t.dataset.hoverTry; $$(".ob-try button").forEach((x) => x.classList.toggle("on", x === t)); swap(); }
});
document.addEventListener("keydown", (e) => {
  if (S.surface === "tray" && S.opt.tray === "c" && e.key === "Tab" && e.target.dataset?.in === "tq") { e.preventDefault(); const i = T_MODES.findIndex((m) => m[0] === S.tray.mode); trayAct("mode", T_MODES[(i + 1) % 3][0]); }
  if (e.key === "Escape" && S.menu) { S.menu = null; render(); }
});

const hp = new URLSearchParams(location.hash.slice(1));
if (SURF[hp.get("surface")]) S.surface = hp.get("surface");
if (hp.get("opt") && SURF[S.surface][hp.get("opt")]) S.opt[S.surface] = hp.get("opt");
if (hp.get("theme") === "dark") S.theme = "dark";
if (hp.get("state")) { if (S.surface === "launcher") S.lstate = hp.get("state"); else S.tray.state = hp.get("state"); }
if (hp.get("step")) S.ob.step = Math.max(0, Math.min(+hp.get("step") || 0, (S.opt.onboard === "c" ? C_STEPS : A_STEPS).length - 1));
if (hp.get("q")) { S.q = hp.get("q"); S.tray.q = hp.get("q"); }
if (hp.get("mode")) S.tray.mode = hp.get("mode");
if (hp.get("open")) S.ob.open = hp.get("open");
applyTheme(); render();
const bad = checkDemos(); if (bad.length) console.warn("Demo scripts out of step with their scenes:\n" + bad.join("\n")); window.DEMO_PROBLEMS = bad;
