// K10 theme specimens: Key's main surfaces and Settings › Appearance under each first-party
// theme, light and dark (scripts/theme-specimen.cjs). The shell frame is drawn with the shell's
// own classes and stylesheets; Settings › Appearance is the real page. The note text, its
// highlight and the PDF page are document content and must look the same under every theme.
import { createRoot } from "react-dom/client";
import type { CSSProperties } from "react";
import "@key/design-system/styles.css";
import "../chrome-tokens.css";
import "../design-shell.css";
import "../native.css";
import "../chrome.css";
import "../shell.css";
import "../mac-shell.css";
import "../tab-strip.css";
import "../status-bar.css";
import "../reference-library.css";
import "../inspector.css";
import "../settings.css";
import { Icon, type IconName } from "../icons";
import { SettingsFrame } from "../Settings";
import { GlobalDrawerHost } from "../GlobalDrawer";
import AppearanceSettings from "./AppearanceSettings";
import { applyTheme } from "./apply-theme";
import { activeFromCompiled, compiledThemes } from "./specimen-themes";
import type { ActiveTheme, Density, ThemeChoice, ThemeList } from "../../shared/themes";

const query = new URLSearchParams(location.search);
const scheme = query.get("scheme") === "dark" ? "dark" : "light";
document.documentElement.dataset.theme = scheme;
const which = query.get("theme") ?? "key";
const density = (query.get("density") ?? "regular") as Density;
const KEY: ActiveTheme = { id: null, title: "Key", css: "", colors: {}, slots: [], fonts: [], systemFonts: [], density, problem: null };
const compiled = compiledThemes.find((t) => t.id.endsWith(`/${which}`));
const active = compiled ? activeFromCompiled(compiled, density) : KEY;
// The specimen serves the package's font files next to the page instead of key-media://.
const fontFiles = new Map(compiled ? activeFromCompiled(compiled).fonts.map((f) => [f.url, `./theme-fonts/${(f as unknown as { path: string }).path.split("/").pop()}`]) : []);
applyTheme(active, { fonts: { create: (family, source, d) => new FontFace(family, `url("${fontFiles.get(source.slice(5, -2)) ?? ""}")`, d), set: document.fonts } });

const noop = () => {};
const list: ThemeList = {
  themes: compiledThemes.map((c) => ({ id: c.id, plugin: c.plugin, pluginName: c.title === "Paper" ? "Paper" : "High contrast", title: c.title, appearances: c.appearances, preview: c.preview, fonts: [...new Set(c.fonts.map((f) => f.family))], systemFonts: c.systemFonts, problem: null })),
  active: active.id, density, refused: [],
};
const api = { list: async () => list, active: async () => active, choose: async (_: ThemeChoice) => active };
Object.assign(window, { key: { automation: true, on: () => noop, actionWindowId: () => 1, action: async (name: string) => (name === "ui.overlay.open" ? { frames: [] } : {}), appSettings: async () => ({ settings: { theme: "system" } }), setAppSettings: async () => ({}) } });
localStorage.setItem("key.tips", JSON.stringify({ off: true, seen: [] }));

const NAV: [IconName, string, boolean?][] = [["home", "Home"], ["books", "All sources", true], ["inbox", "Inbox"], ["note", "Notes"], ["star", "Reading list"]];
const ROWS: [string, string][] = [
  ["The Structure of Scientific Revolutions", "Thomas S. Kuhn · 1962 · University of Chicago Press"],
  ["Attention Is All You Need", "Vaswani, Shazeer, Parmar et al. · 2017 · NeurIPS"],
  ["Thinking, Fast and Slow", "Daniel Kahneman · 2011 · Farrar, Straus and Giroux"],
  ["The Mismeasure of Man", "Stephen Jay Gould · 1981 · W. W. Norton"],
  ["Silent Spring", "Rachel Carson · 1962 · Houghton Mifflin"],
];

/** A PDF page: document content, drawn with the document's own colours. */
function PdfPage() {
  return (
    <canvas
      className="theme-specimen-pdf"
      width={180}
      height={232}
      data-document-content
      ref={(c) => {
        const g = c?.getContext("2d");
        if (!g) return;
        g.fillStyle = "#ffffff";
        g.fillRect(0, 0, 180, 232);
        g.fillStyle = "#1a1a1a";
        g.fillRect(18, 22, 120, 9);
        for (let y = 46; y < 210; y += 11) g.fillRect(18, y, y % 3 ? 144 : 110, 4);
        g.fillStyle = "rgba(255, 212, 0, 0.45)";
        g.fillRect(16, 87, 120, 9);
      }}
    />
  );
}

function Shell() {
  // The specimen's own frame sizes are layout, not theme.
  const frame = { height: "100vh" } as CSSProperties;
  return (
    <main className="key-shell key-ui-root" data-sidebar="open" style={frame}>
      <aside className="key-sidebar-slot">
        <div className="key-sidebar" style={{ paddingTop: 44 }}>
          <div className="kx-sidebar-scroll">
            <nav className="kx-nav" aria-label="Main">
              {NAV.map(([icon, label, current]) => (
                <button key={label} className="kx-nav-item" aria-current={current ? "page" : undefined}>
                  <Icon name={icon} />
                  <span>{label}</span>
                </button>
              ))}
            </nav>
          </div>
        </div>
      </aside>
      <section className="kx-main">
        <div className="kx-tabs" data-first>
          <div className="kx-tabs-list" role="tablist" style={{ paddingLeft: 12 }}>
            {[["All sources", true], ["Reading notes", false], ["Kuhn 1962", false]].map(([title, selected]) => (
              <div key={String(title)} className="kx-tab" role="tab" aria-selected={selected as boolean}>
                <span className="kx-tab-glyph" aria-hidden>
                  <Icon name={selected ? "books" : "note"} size={14} />
                </span>
                <span className="kx-tab-label">{title}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="key-shell-body">
          <div className="kx-list" tabIndex={0} role="listbox" aria-label="Sources" style={{ position: "relative", width: 380, flex: "none" }} ref={(el) => el?.focus()}>
            {ROWS.map(([title, meta], i) => (
              <div key={title} className="kx-row" role="option" aria-selected={i === 1} style={{ transform: `translateY(${i * 58}px)` }}>
                <Icon name="filePdf" size={15} />
                <span className="kx-row-text">
                  <strong>{title}</strong>
                  <span>{meta}</span>
                </span>
              </div>
            ))}
          </div>
          <article className="kx-note-page" style={{ flex: 1, minWidth: 0, borderLeft: "1px solid var(--kx-line)" }}>
            <div className="kx-note-page-inner" style={{ padding: "28px 36px" }}>
              <h1 className="kx-note-title" style={{ font: "600 26px/1.2 var(--kx-font-display)", margin: "0 0 12px" }}>Reading notes</h1>
              <p className="theme-specimen-serif" style={{ font: "17px/1.6 var(--kx-font-serif)", margin: "0 0 12px" }}>
                Kuhn argues that science advances through <em>paradigm shifts</em> rather than steady accumulation. <mark data-document-content style={{ background: "rgba(255, 212, 0, 0.45)", color: "inherit" }}>Normal science is puzzle-solving</mark> within an accepted framework, and <span data-document-content style={{ color: "#c0392b" }}>anomalies</span> slowly erode it.
              </p>
              <PdfPage />
            </div>
          </article>
          <aside className="kx-inspector" style={{ width: 260, flex: "0 0 260px", padding: 16, boxSizing: "border-box", gap: 12 }}>
            <strong style={{ font: "600 15px/1.3 var(--kx-font-display)" }}>Attention Is All You Need</strong>
            <span style={{ color: "var(--kx-text-2)" }}>Vaswani et al. · 2017</span>
            <input className="kui-input" defaultValue="transformers, attention" aria-label="Tags" />
            <button className="kx-button-primary" style={{ justifySelf: "start" }}>Open PDF</button>
          </aside>
        </div>
      </section>
      <footer className="kx-status-bar">
        <div className="kx-status-side">
          <span className="kx-status-item" data-text>5 sources</span>
        </div>
        <div className="kx-status-side kx-status-context">
          <span className="kx-status-item" data-text>{active.title}</span>
        </div>
      </footer>
    </main>
  );
}

function Settings() {
  return (
    <main className="key-shell key-ui-root">
      <SettingsFrame label="Key Settings" title={<strong>Key Settings</strong>} scope="Applies to Key on this Mac" groups={[[{ id: "general", label: "General", icon: "gear", keywords: "" }, { id: "appearance", label: "Appearance", icon: "sun", keywords: "" }]]} section="appearance" onSection={noop} elsewhere={{ label: "Workspace Settings", sections: [], open: noop }} onClose={noop}>
        <AppearanceSettings api={api} />
      </SettingsFrame>
      <GlobalDrawerHost />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(query.get("view") === "settings" ? <Settings /> : <Shell />);
