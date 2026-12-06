// The two settings windows' sections, kept together so each window's search can point at
// the other's ("Found in Workspace Settings"), and the one way to open either from anywhere.
//
//   Key Settings (⌘,)          — Key on this Mac: every workspace, stored in app-settings.json,
//                                 the secret store or the browser profile.
//   Workspace Settings (⌥⌘,)   — one workspace, stored in that workspace's own library.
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
export type SettingsSection = "keyboard" | "general" | "workspaces" | "citations" | "spelling" | "search" | "privacy" | "web" | "access" | "services" | "ai" | "about" | (string & {});
export type WorkspaceSettingsSection = "workspace" | "zotero" | "indexing" | "citations" | "markdown" | "files" | "feeds";

export interface SectionInfo<Id extends string = string> {
  id: Id;
  label: string;
  icon: IconName;
  /** Words a settings search finds this section by, besides its label. */
  keywords: string;
}

/** Both windows' pages are settings-page contributions (key-plugin-api `SettingsPage`), owned
 *  by the plugin each belongs to; the window, sidebar group and search words are the shell's. */
export interface SettingsPageBinding {
  /** Its window; `plugins` puts it beside the list in Key Settings › Plugins (the activity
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
  /** Opens another page of the same window (a link to Services & API keys). */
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
/** Sections plugins draw on a page another owns, in `order` (Workspace Settings › Zotero holds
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
page("org.key.shell", "app", 0, { id: "general", label: "General", icon: "gear", keywords: "welcome tour keyboard shortcuts startup when key opens launch reopen windows menu bar tray notification area keep running links open tab beside" });
page("org.key.shell", "app", 1, { id: "keyboard", label: "Keyboard shortcuts", icon: "keyboard", keywords: "keyboard shortcuts keybindings remap reset vim commands keymap" });
page("org.key.shell", "app", 1, { id: "workspaces", label: "Workspaces", icon: "workspace", keywords: "library libraries folder add workspace list open" });
page("org.key.shell", "app", 1, { id: "spelling", label: "Spelling & AutoCorrect", icon: "typography", keywords: "spell checker spelling check as you type grammar proofing dictionary custom dictionary add to dictionary ignore all autocorrect auto correct text replacements language languages browser chromium macos system" });
page("org.key.search", "app", 1, { id: "search", label: "Search & indexing", icon: "search", keywords: "model models embedding download hugging face layout analysis pdf model folder" });
page("org.key.metadata", "app", 2, { id: "privacy", label: "Privacy & network", icon: "shield", keywords: "privacy network leaves mac openalex crossref automatic lookups metadata default contact email" });
page("org.key.shell", "app", 2, { id: "services", label: "Services & API keys", icon: "key", keywords: "api key keychain serpapi openalex google scholar usage integrations" });
// AI & agents: the shell's page, its sections the agent's (org.key.agent) and Key's own AI's
// (org.key.ai); it hides only while both are off.
page("org.key.shell", "app", 2, { id: "ai", label: "AI & agents", icon: "sparkle", after: "services", keywords: "ai assistant agent agents codex claude code acp provider openai ollama lm studio endpoint model threads permissions instructions never share placement shortcut" }, (cx) =>
  createElement(Fragment, null, ...contributedSettingsSections("app", "ai").map(({ id, render }) => createElement(Fragment, { key: id }, render(cx)))), true);
page("org.key.shell", "app", 3, { id: "plugins", label: "Plugins", icon: "puzzle", keywords: "plugins extensions add-ons switch off disable enable core app permissions activity monitor cpu memory network tokens wake-ups resident background scheduler pause limits idle battery energy" }, () => createElement(PluginsSettings));
page("org.key.shell", "app", 3, { id: "about", label: "About Key", icon: "info", keywords: "version data folder electron licences licenses acknowledgements" });
page("org.key.shell", "workspace", 0, { id: "workspace", label: "General", icon: "workspace", keywords: "name rename icon colour color location folder finder adding sources collections tags organise remove danger" });
// Reference managers: the page is the library's, its sections the managers' plugins'.
page("org.key.library", "workspace", 1, { id: "zotero", label: "Zotero", icon: "zotero", keywords: "import sync plugin conflicts" }, undefined, true);
page("org.key.search", "workspace", 1, { id: "indexing", label: "Indexing & lookups", icon: "indexing", keywords: "index pause retry analyse again openalex metadata automatic lookups doi older sources retractions find pdfs automatically duplicates people" });
// Citations & export: the library's page, its sections org.key.citations' (style, keys) and
// org.key.bibtex's (automatic exports); it hides only while both are off.
page("org.key.library", "workspace", 2, { id: "citations", label: "Citations & export", icon: "cite", keywords: "citation style override bibtex biblatex ris csl json csv citekey citation keys pattern auto-export overleaf latex pandoc" }, undefined, true);
// Packages add their own pages (plugins/<id>/ui): the library's "Markdown export" and "Files" (after
// Citations & export), org.key.citations' "Citations" (after Workspaces),
// org.key.feeds's "Feeds & alerts", org.key.web's
// "Web & browser" (after Privacy & network).

/** A settings window's sidebar, in groups, from its page contributions. */
export function settingsGroups<Id extends string>(window: SettingsPageBinding["window"]): SectionInfo<Id>[][] {
  const groups: SectionInfo<Id>[][] = [];
  const pages = settingsPages.all().filter(({ native }) => native.window === window);
  // A page placed `after` another sits right after it (and pages after it, after those).
  const bySection = new Map(pages.map((p) => [p.native.section, p]));
  const placed = new Map<string, number[]>();
  const key = (p: (typeof pages)[number], seen = new Set<string>()): number[] => {
    const known = placed.get(p.native.section);
    if (known) return known;
    const target = p.native.after && !seen.has(p.native.section) ? bySection.get(p.native.after) : undefined;
    const own = Number(p.data.schema.order ?? 0);
    const result = target ? [...key(target, seen.add(p.native.section)), own] : [own];
    placed.set(p.native.section, result);
    return result;
  };
  const compare = (a: number[], b: number[]) => {
    for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? -Infinity) !== (b[i] ?? -Infinity)) return (a[i] ?? -Infinity) - (b[i] ?? -Infinity);
    return 0;
  };
  for (const { data, native } of [...pages].sort((a, b) => compare(key(a), key(b)))) {
    if (native.window !== window) continue;
    if (native.sections && !contributedSettingsSections(window, native.section).length) continue;
    (groups[native.group] ??= []).push({ id: native.section as Id, label: data.title, icon: data.icon as IconName, keywords: native.keywords });
  }
  return groups.filter(Boolean);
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

/** Section ids from before the split (and from either window) to where they live now. */
const LEGACY: Record<string, SettingsTarget> = {
  libraries: { window: "workspace", section: "workspace" },
  export: { window: "workspace", section: "citations" },
  zotero: { window: "workspace", section: "zotero" },
  markdown: { window: "workspace", section: "markdown" },
  files: { window: "workspace", section: "files" },
  feeds: { window: "workspace", section: "feeds" },
  indexing: { window: "workspace", section: "indexing" },
  workspace: { window: "workspace", section: "workspace" },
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
