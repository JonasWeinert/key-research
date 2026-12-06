// Settings' pages. Settings is one full-window view with one sidebar in two parts, and each part
// is a "window" here (the name is from when they were two sheets):
//
//   app (⌘,)          — Key on this Mac: every workspace, stored in app-settings.json, the
//                        secret store or the browser profile.
//   workspace (⌥⌘,)   — one workspace, stored in that workspace's own library.
//
// Where each page sits in the sidebar, what it is called and the sentence under its title are
// in LAYOUT and PAGE below; a plugin's page says only its id, search words and what it draws.
import type { useWorkspaceSettings } from "./WorkspaceSettings";
import { createElement, Fragment, type ReactNode } from "react";
import type { IconName } from "./icons";
import type { AppInfo, AppSettings, Invoke, WorkspaceSummary } from "./library-api";
import type { SettingsPage } from "@key/plugin-api";
import { ContributionPoint, type PluginId } from "./contributions/registry";
import { lazyComponent } from "./lazy";

// Settings › Plugins loads when it is opened.
const PluginsSettings = lazyComponent(() => import("./PluginsSettings").then((m) => m.default));

/** Key Settings' own pages; a plugin's contributed page adds its own id. */
export type SettingsSection = "keyboard" | "general" | "reading" | "citations" | "addins" | "spelling" | "search" | "privacy" | "web" | "access" | "extension" | "services" | "ai" | "agents" | "local-api" | "about" | (string & {});
export type WorkspaceSettingsSection = "workspace" | "sources" | "highlights" | "zotero" | "indexing" | "citations" | "export" | "files" | "history" | "feeds" | "workspaces";

export interface SectionInfo<Id extends string = string> {
  id: Id;
  label: string;
  icon: IconName;
  /** Words a settings search finds this section by, besides its label. */
  keywords: string;
  /** What the page is for, in a sentence or two under its title. */
  lead?: string;
}

/** Both windows' pages are settings-page contributions (key-plugin-api `SettingsPage`), owned
 *  by the plugin each belongs to; the window, sidebar group and search words are the shell's. */
export interface SettingsPageBinding {
  /** Its window; `plugins` puts it beside the list in Settings › Plugins (the activity
   *  monitor), `plugin` at the end of each plugin's page there (K2's uninstall sheet). */
  window: "app" | "workspace" | "plugins" | "plugin";
  section: string;
  /** The sidebar group it sits in. */
  group: number;
  keywords: string;
  /** Draws the page; the shell's own pages are drawn by Settings itself. */
  render?: (cx: SettingsPageContext) => ReactNode;
  /** Drawn from the sections plugins add (`contributeSettingsSection`); hidden while none is on. */
  sections?: boolean;
  /** Right after this page of the window, wherever it is (resolved when the sidebar is drawn, so
   *  packages may load in any order). */
  after?: string;
}
/** What a contributed settings page is given. */
export interface SettingsPageContext {
  workspaces: WorkspaceSummary[];
  /** On a plugin's page in Settings › Plugins: the plugin it shows. */
  pluginId?: string;
  /** In a workspace's settings: the workspace, and its host's commands. */
  workspaceId?: string;
  invoke?: Invoke;
  /** In Workspace Settings: the app's facts and settings, and ways to change them. */
  info?: AppInfo;
  settings?: AppSettings;
  onSettings?: (patch: Partial<AppSettings>) => void;
  /** Edits another workspace's settings. */
  onWorkspace?: (workspaceId: string) => void;
  onWorkspacesChanged?: () => void;
  /** In Workspace Settings: the workspace's own settings as the window reads and writes them (a
   *  failed write shows in the window's alert). */
  workspaceSettings?: ReturnType<typeof useWorkspaceSettings>;
  /** Closes the settings window (a button that opens a sheet elsewhere, like Organise tags…). */
  onClose?: () => void;
  /** Opens another page of the same window (a link to Accounts & API keys). */
  onSection?: (section: string) => void;
}
export const settingsPages = new ContributionPoint<SettingsPage, SettingsPageBinding>("settings", (d) => d.id, (d) => Number(d.schema.order ?? 0));
let order = 0;
/** Adds a page to a settings window; the returned function takes it away. */
export function contributeSettingsPage(owner: PluginId, window: SettingsPageBinding["window"], group: number, info: SectionInfo & { after?: string }, render?: SettingsPageBinding["render"], sections?: boolean) {
  // `after`: right after another page of the window (a package loads after the shell's own pages).
  const before = info.after ? settingsPages.all().find((p) => p.data.id === `${window}.${info.after}`) : undefined;
  const at = before ? Number(before.data.schema.order ?? 0) + 0.5 : group * 1000 + order++;
  return settingsPages.contribute(owner, { id: `${window}.${info.id}`, title: info.label, icon: info.icon, schema: { type: "object", order: at } }, { window, section: info.id, group, keywords: info.keywords, render, sections, after: info.after });
}
/** Sections plugins draw on a page another owns, in `order` (Settings › This workspace › Reference managers holds
 *  org.key.zotero's, org.key.endnote's and org.key.bibtex's). */
export const settingsSectionsPoint = new ContributionPoint<{ id: string; order: number }, { window: SettingsPageBinding["window"]; page: string; render: (cx: SettingsPageContext) => ReactNode }>("settings.sections", (d) => d.id, (d) => d.order);
export function contributeSettingsSection(owner: PluginId, window: SettingsPageBinding["window"], page: string, id: string, order: number, render: (cx: SettingsPageContext) => ReactNode) {
  return settingsSectionsPoint.contribute(owner, { id: `${window}.${page}.${id}`, order }, { window, page, render });
}
/** The sections drawn on a page, of the plugins that are on. */
export function contributedSettingsSections(window: SettingsPageBinding["window"], page: string) {
  return settingsSectionsPoint.all().filter(({ native }) => native.window === window && native.page === page).map(({ data, native }) => ({ id: data.id, render: native.render }));
}
const page = contributeSettingsPage;
/** A page drawn from the sections plugins add to it. */
const sectionsPage = (window: "app" | "workspace", id: string) => (cx: SettingsPageContext) =>
  createElement(Fragment, null, ...contributedSettingsSections(window, id).map(({ id: key, render }) => createElement(Fragment, { key }, render(cx))));
page("org.key.shell", "app", 0, { id: "general", label: "General", icon: "gear", keywords: "welcome tour tips glossary startup when key opens launch reopen windows menu bar tray notification area keep running new tabs links open tab beside" });
page("org.key.shell", "app", 0, { id: "keyboard", label: "Keyboard", icon: "keyboard", keywords: "keyboard shortcuts keybindings remap reset vim commands keymap" });
page("org.key.pdf", "app", 1, { id: "reading", label: "Reading", icon: "readingMode", keywords: "reading mode pdf zoom fit page width whole page citation cards hover link marks underline read aloud voice speed speech tts piper skip headings footnotes line numbers" });
page("org.key.shell", "app", 1, { id: "spelling", label: "Spelling & AutoCorrect", icon: "typography", keywords: "spell checker spelling check as you type grammar proofing dictionary custom dictionary add to dictionary ignore all autocorrect auto correct text replacements language languages browser chromium macos system" });
page("org.key.search", "app", 1, { id: "search", label: "Search & models", icon: "search", keywords: "model models embedding download hugging face layout analysis pdf model folder indexing" });
page("org.key.metadata", "app", 2, { id: "privacy", label: "Privacy", icon: "shield", keywords: "privacy network leaves mac openalex crossref automatic lookups metadata default contact email browsing data cookies clear" });
// Browser extension: org.key.access's browsers and floating button, then the browser a linked
// project signs in with (org.key.web).
page("org.key.shell", "app", 2, { id: "extension", label: "Browser extension", icon: "browserExtension", keywords: "browser extension chrome firefox edge brave arc vivaldi safari connect floating button save page download pdfs sign-in linked projects overleaf" }, sectionsPage("app", "extension"), true);
page("org.key.shell", "app", 2, { id: "services", label: "Accounts & API keys", icon: "key", keywords: "api key keychain serpapi openalex google scholar usage integrations services accounts" });
// Key's AI and Agents: the shell's pages, each drawn from its plugin's section (org.key.ai,
// org.key.agent) and hidden while that plugin is off.
page("org.key.shell", "app", 3, { id: "ai", label: "Key’s AI", icon: "wand", keywords: "ai assistant provider openai anthropic claude ollama lm studio endpoint model fill formula tags api key" }, sectionsPage("app", "ai"), true);
page("org.key.shell", "app", 3, { id: "agents", label: "Agents", icon: "sparkle", keywords: "agent agents codex claude code acp antigravity opencode gemini threads permissions instructions never share placement shortcut chat" }, sectionsPage("app", "agents"), true);
page("org.key.shell", "app", 4, { id: "plugins", label: "Plugins", icon: "puzzle", keywords: "plugins extensions add-ons switch off disable enable install core app permissions activity monitor cpu memory network tokens wake-ups resident background scheduler pause limits idle battery energy" }, () => createElement(PluginsSettings));
// Local API & command line: org.key.api's section, then org.key.cli's.
page("org.key.shell", "app", 4, { id: "local-api", label: "Local API & command line", icon: "terminal", keywords: "local api mcp agents clients tokens permissions port automation command line cli terminal shell key tool install path" }, sectionsPage("app", "local-api"), true);
page("org.key.shell", "app", 4, { id: "about", label: "About Key", icon: "info", keywords: "version data folder electron licences licenses acknowledgements" });
page("org.key.shell", "workspace", 0, { id: "workspace", label: "General", icon: "workspace", keywords: "name rename icon colour color location folder finder move remove danger" });
// Sources: lookups and Find PDF (the shell draws them), then the library's sections.
page("org.key.library", "workspace", 0, { id: "sources", label: "Sources", icon: "books", keywords: "adding sources look up details openalex metadata automatic lookups find pdfs automatically new imports default collection works added from a source tags organise duplicates people" });
page("org.key.pdf", "workspace", 0, { id: "highlights", label: "Highlights", icon: "highlight", keywords: "highlight colours colors palette meaning shortcut key recolour" });
// Reference managers: the page is the library's, its sections the managers' plugins'.
page("org.key.library", "workspace", 0, { id: "zotero", label: "Reference managers", icon: "sync", keywords: "zotero endnote jabref bibdesk bib import sync plugin conflicts reference manager" }, undefined, true);
page("org.key.search", "workspace", 0, { id: "indexing", label: "Indexing", icon: "indexing", keywords: "index pause retry analyse again battery searchable passages" });
// Citations: org.key.citations' sections (style, keys). Export: org.key.bibtex's automatic
// exports, the library's Markdown export and org.key.ereader's device folder.
page("org.key.library", "workspace", 1, { id: "citations", label: "Citations", icon: "cite", keywords: "citation style override citekey citation keys pattern" }, undefined, true);
page("org.key.library", "workspace", 1, { id: "export", label: "Export", icon: "export", keywords: "bibtex biblatex ris csl json csv auto-export overleaf latex pandoc markdown obsidian logseq vault highlights annotations notes template front matter yaml send to device e-reader kindle boox koreader" }, sectionsPage("workspace", "export"), true);
page("org.key.shell", "workspace", 2, { id: "workspaces", label: "All workspaces", icon: "windows", keywords: "library libraries folder add workspace list open" });

/** The sidebar: each part's pages in groups, in this order. A page that is not listed (a plugin
 *  someone installed) gets a group of its own before the last. */
const LAYOUT: Record<"app" | "workspace", string[][]> = {
  app: [
    ["general", "appearance", "layout", "keyboard"],
    ["reading", "citations", "addins", "spelling", "search"],
    ["privacy", "web", "access", "extension", "services"],
    ["ai", "agents"],
    ["plugins", "local-api", "about"],
  ],
  workspace: [
    ["workspace", "sources", "highlights", "zotero", "indexing"],
    ["citations", "export", "files", "history", "feeds"],
    ["workspaces"],
  ],
};
/** What each page is for: the sentence or two under its title. */
const LEAD: Record<string, string> = {
  "app.general": "Choose what Key shows when it opens, whether it stays in the menu bar, and where new tabs and links open.",
  "app.appearance": "Change how Key looks: light or dark, theme, accent colour, fonts and how tightly rows are spaced. Your PDFs, highlights and note colours are not affected.",
  "app.layout": "Arrange Key’s window: put the sidebar, tabs, inspector and agent panel where you want them, and choose what the sidebar and the bottom bar show.",
  "app.keyboard": "See and change the keyboard shortcut for every command. Click a shortcut, then press the new keys.",
  "app.reading": "Choose how PDFs and saved web pages open, what the PDF reader marks on the page, and how Read Aloud reads a paper to you.",
  "app.citations": "Choose the citation style Key uses when you copy a reference, insert a citation in a note or document, or build a bibliography, for example APA or Vancouver. A workspace can use a different style.",
  "app.addins": "Cite from your Key library while you write in Microsoft Word or LibreOffice Writer. Key’s add-in, Key Cite, adds a panel to the word processor where you search your library and insert citations. It can also place tables and figures from a review.",
  "app.spelling": "Check spelling and fix common typos as you write in notes, documents, slides and text fields.",
  "app.search": "Key can search your library by meaning, not only by exact words, and can read the layout of PDFs (columns, tables, reading order). Both use small models that run on this Mac and need a one-time download.",
  "app.privacy": "See what Key sends over the network and to which service, and turn each one off. Your files, notes and highlights are never sent.",
  "app.web": "Search the web and scholarly databases from inside Key, for example to find papers that are not in your library yet. Choose which services Key may ask. They receive only your search text.",
  "app.access": "Download paywalled articles that your university or institute subscribes to, without leaving Key. Key sends the request through your library’s proxy, using your own browser sign-in.",
  "app.extension": "Key’s extension for Chrome, Firefox and other browsers. Use it to save a web page or article to your library with one click, and to let Key download PDFs with the sign-ins you already have in that browser.",
  "app.services": "Add API keys for services such as Scopus, Web of Science, PubMed or a web search engine. A key lets Key search that service or raises its limits. All keys are optional and are stored in the macOS Keychain.",
  "app.ai": "Key’s built-in AI features: fill in missing fields of a source, write a database formula from a description, and suggest tags. Choose the provider and model they use, for example Claude, OpenAI or a local model in Ollama.",
  "app.agents": "Use agentic features such as chatting with a PDF, writing help and agentic library search, with the agents you already have, for example Codex or Claude Code. Choose which agent Key uses, what it may see and what it may change.",
  "app.plugins": "Key is made of plugins. Turn off the parts you do not use, for example Reviews or Feeds & alerts, and manage plugins you installed yourself.",
  "app.local-api": "Let other apps on this Mac work with your library: MCP clients such as Claude Desktop, your own scripts, and the key command in Terminal. Each client gets its own access, which you can limit or revoke.",
  "workspace.workspace": "Rename this workspace, change its icon and colour, move its folder, or remove it from Key.",
  "workspace.sources": "Choose what Key does when you add a source to this workspace: look up its details, find a free PDF, and decide which collection new imports and related works go to.",
  "workspace.highlights": "Choose the highlight colours for this workspace, what each one means and the key that applies it. The same colours appear in every reader.",
  "workspace.zotero": "Use Key alongside Zotero, EndNote, JabRef or BibDesk. Import a library once, or keep it in sync so that changes in one app appear in the other.",
  "workspace.indexing": "Key reads the text of every source so that you can search inside your PDFs and notes. See how far it is, pause it, or retry sources it could not read.",
  "workspace.citations": "Set a citation style for this workspace only, for example for a journal with its own style, and choose how citation keys such as rivera2024 are built.",
  "workspace.export": "Keep files up to date for other apps and devices: a .bib file for LaTeX or Overleaf, your highlights and notes as Markdown for Obsidian or Logseq, and a folder that sends PDFs and books to your e-reader.",
  "workspace.files": "Choose how Key names the PDFs and other files it attaches, and keep a folder of them for other apps.",
  "workspace.history": "Key records every change to this workspace, so you can undo a single change or roll the workspace back to an earlier day. Choose how long changes are kept and how much space they may use.",
  "workspace.feeds": "Follow journals, authors, topics and saved searches. Key checks them for new papers and puts those in your Inbox.",
  "workspace.workspaces": "Each workspace is a separate library in its own folder, for example one per project. Open, add or change them here.",
};

/** A settings window's sidebar, in groups, from its page contributions. */
export function settingsGroups<Id extends string>(window: SettingsPageBinding["window"]): SectionInfo<Id>[][] {
  const pages = settingsPages.all().filter(({ native }) => native.window === window && !(native.sections && !contributedSettingsSections(window, native.section).length));
  const info = ({ data, native }: (typeof pages)[number]): SectionInfo<Id> => ({ id: native.section as Id, label: data.title, icon: data.icon as IconName, keywords: native.keywords, lead: LEAD[`${window}.${native.section}`] });
  const layout = window === "app" || window === "workspace" ? LAYOUT[window] : [];
  const listed = new Set(layout.flat());
  const groups = layout.map((ids) => ids.flatMap((id) => pages.filter((p) => p.native.section === id).map(info)));
  // Pages the layout does not name, in the order they were added.
  const rest = pages.filter((p) => !listed.has(p.native.section)).sort((a, b) => Number(a.data.schema.order ?? 0) - Number(b.data.schema.order ?? 0)).map(info);
  if (rest.length) groups.splice(Math.max(0, groups.length - 1), 0, rest);
  return groups.filter((g) => g.length);
}
/** The contributed page drawn for a section, if a plugin draws it. */
export function contributedSettingsPage(window: SettingsPageBinding["window"], section: string) {
  return settingsPages.all().find(({ native }) => native.window === window && native.section === section)?.native.render;
}
export const settingsSections = <Id extends string>(window: SettingsPageBinding["window"]) => settingsGroups<Id>(window).flat();
const appSections = () => settingsSections<SettingsSection>("app");
const workspaceSections = () => settingsSections<WorkspaceSettingsSection>("workspace");

export const matches = (s: SectionInfo, query: string) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = `${s.label} ${s.keywords}`.toLowerCase();
  return words.every((w) => hay.includes(w));
};

export type SettingsTarget = { window: "app"; section: SettingsSection } | { window: "workspace"; section: WorkspaceSettingsSection; workspaceId?: string };

/** Section ids from before (and from either part) to where they live now. */
const LEGACY: Record<string, SettingsTarget> = {
  libraries: { window: "workspace", section: "workspace" },
  workspaces: { window: "workspace", section: "workspaces" },
  export: { window: "workspace", section: "export" },
  zotero: { window: "workspace", section: "zotero" },
  markdown: { window: "workspace", section: "export" },
  files: { window: "workspace", section: "files" },
  feeds: { window: "workspace", section: "feeds" },
  indexing: { window: "workspace", section: "indexing" },
  workspace: { window: "workspace", section: "workspace" },
  sources: { window: "workspace", section: "sources" },
  highlights: { window: "workspace", section: "highlights" },
  history: { window: "workspace", section: "history" },
  "command-line": { window: "app", section: "local-api" },
  // The activity monitor is a tab of Settings › Plugins.
  "plugin-activity": { window: "app", section: "plugins" },
};

/** Where a `key:open-settings-section` request goes: a section id (old or new), or a target. */
export function settingsTarget(detail: unknown): SettingsTarget {
  if (detail && typeof detail === "object" && "section" in detail) {
    const d = detail as { window?: string; section: string; workspaceId?: string };
    if (d.window === "workspace" && workspaceSections().some((s) => s.id === d.section)) return { window: "workspace", section: d.section as WorkspaceSettingsSection, workspaceId: d.workspaceId };
    if (d.window !== "workspace" && appSections().some((s) => s.id === d.section)) return { window: "app", section: d.section as SettingsSection };
    return { ...(LEGACY[d.section] ?? { window: "app", section: "general" }), ...(d.workspaceId ? { workspaceId: d.workspaceId } : {}) } as SettingsTarget;
  }
  const id = typeof detail === "string" ? detail : "general";
  if (LEGACY[id]) return LEGACY[id];
  if (appSections().some((s) => s.id === id)) return { window: "app", section: id as SettingsSection };
  return { window: "app", section: "general" };
}

/** Opens Key Settings at a section. */
export const openKeySettings = (section: SettingsSection = "general") =>
  window.dispatchEvent(new CustomEvent("key:open-settings-section", { detail: { window: "app", section } }));

/** Opens Workspace Settings at a section, for the window's workspace unless one is given. */
export const openWorkspaceSettings = (section: WorkspaceSettingsSection = "workspace", workspaceId?: string) =>
  window.dispatchEvent(new CustomEvent("key:open-settings-section", { detail: { window: "workspace", section, workspaceId } }));
