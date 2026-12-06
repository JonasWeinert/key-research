/**
 * Key plugin API, sketch 0.1: the TypeScript shapes of crates/key-plugin-api. Hand-written
 * for review, and checked against the Rust-exported JSON Schema by `check.mjs` (property
 * names, optionality, enum members and tagged-union variants must match exactly).
 */

export const API_VERSION = "0.1.0";

/** A when-condition: `item.kind == 'source' && item.hasFile`. See key-plugin-api `when.rs`. */
export type When = string;
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
/** A JSON Schema document. */
export type JsonSchema = { [key: string]: Json };

// Manifest ---------------------------------------------------------------------------------

export interface Manifest {
  manifestVersion: number;
  /** Lower-case reverse-DNS; also the namespace of actions, settings, context keys and data. */
  id: string;
  name: string;
  version: string;
  publisher: Publisher;
  description: string;
  license: string;
  layer: Layer;
  /** Semver requirement on the plugin API, e.g. `^0.1`. */
  keyApi: string;
  runtime: Runtime;
  dependencies?: Record<string, string>;
  provides?: SeamProvision[];
  consumes?: SeamUse[];
  permissions?: PermissionRequest[];
  contributes?: Contributions;
  hooks?: HookRegistration[];
  events?: EventSubscription[];
  data?: DataDeclaration | null;
  scheduling?: SchedulerRequest | null;
  distribution?: Distribution | null;
  /** First-party only: the actions, commands, source files and crates it owns (B1 item 19). */
  owns?: Ownership | null;
}

/** Names exact or a `prefix.*`; paths repository-relative globs. */
export interface Ownership {
  actions?: string[];
  commands?: string[];
  paths?: string[];
  crates?: string[];
}

export interface Publisher {
  id: string;
  name: string;
  url?: string | null;
}

/** `kernel` and `shell` are the always-on parts (org.key.kernel, org.key.shell), not plugins. */
export type Layer = "core" | "app" | "user" | "kernel" | "shell";

export type Runtime =
  | { kind: "declarative" }
  | { kind: "rust"; crate: string }
  | { kind: "wasm"; component: string; world: string }
  | { kind: "jsWorker"; entry: string };

export interface Distribution {
  minKeyVersion: string;
  homepage?: string | null;
  repository?: string | null;
  icon?: string | null;
  categories?: string[];
  channel: Channel;
  contentDigest?: string | null;
  signature?: Signature | null;
}

export type Channel = "development" | "sideloaded" | "directory";

export interface Signature {
  algorithm: string;
  keyId: string;
  value: string;
}

// Seams, hooks, events ---------------------------------------------------------------------

/** Seams only the kernel provides; no plugin may provide or hook them. Checked against Rust's `SEAMS`. */
export const SEALED_SEAMS = [
  "kernel.secrets",
  "kernel.scheduler",
  "kernel.plugins",
  "kernel.permissions",
  "kernel.store.integrity",
  "kernel.sync.conflicts",
  "kernel.updates",
  "kernel.audit",
  "kernel.history",
  "process.run",
  "os.dialogs",
  "os.dragOut",
] as const;
export type SealedSeam = (typeof SEALED_SEAMS)[number];

export interface SeamProvision {
  seam: string;
  version: string;
  priority?: number;
  when?: When | null;
  /** For an open seam with a call surface (`media.transcriber`, `ocr.engine`): which of the
   *  plugin's own actions answers each seam action, e.g. `{ "media.transcribe":
   *  "com.example.local-transcriber.transcribe" }`. Required for third-party providers. */
  actions?: Record<string, string>;
}

export interface SeamUse {
  seam: string;
  version: string;
  optional?: boolean;
}

export type HookMode = "waterfall" | "serial";

export interface HookRegistration {
  hook: string;
  mode: HookMode;
  priority?: number;
  when?: When | null;
}

export interface EventSubscription {
  event: string;
  when?: When | null;
  class?: Class;
  batchMs?: number | null;
}

// Permissions ------------------------------------------------------------------------------

export interface PermissionRequest {
  permission: Permission;
  reason: string;
  optional?: boolean;
}

export type Permission =
  | { kind: "actions"; patterns: string[] }
  | { kind: "itemsRead"; kinds?: string[] }
  | { kind: "itemsWrite"; kinds?: string[] }
  | { kind: "filesRead"; mediaTypes?: string[] }
  | { kind: "filesWrite" }
  | { kind: "annotationsRead" }
  | { kind: "annotationsWrite" }
  | { kind: "pluginData"; plugin: string; write: boolean }
  | { kind: "network"; hosts: string[] }
  /** Opt-in: HTTP to a service on this computer (127.0.0.1, localhost, [::1]) on exactly these
   *  ports, 1024–65535. Other private addresses stay refused. */
  | { kind: "localService"; ports: number[] }
  | { kind: "clipboardRead" }
  | { kind: "clipboardWrite" }
  | { kind: "openExternalUrl" }
  | { kind: "os"; services: OsService[] }
  | { kind: "secrets" }
  | { kind: "ai" }
  | { kind: "intercept"; hooks: string[] }
  | { kind: "provide"; seams: string[] }
  | { kind: "resident" }
  | { kind: "background" }
  | { kind: "browserPage"; capabilities: PageCapability[]; sites: string[] };

/** Native OS interfaces, each a kernel service behind an `os.*` seam. */
export type OsService = "share" | "mail" | "notifications" | "dialogs" | "openWith" | "dragOut" | "systemServices";

export type PageCapability =
  | "readMetadata"
  | "readSelection"
  | "readDocument"
  | "detectIdentifiers"
  | "clip"
  | "insertAtCursor"
  | "fetchPdf"
  | "readCaptions"
  | "annotate"
  | "editorCitations"
  | "badge";

// Contributions ----------------------------------------------------------------------------

export interface Contributions {
  actions?: ActionContribution[];
  menus?: MenuItem[];
  keybindings?: Keybinding[];
  shareTargets?: ShareTarget[];
  /** macOS Services menu entries (`os.services.provide`; needs `os [systemServices]`). */
  systemServices?: SystemService[];
  panels?: Panel[];
  inspectorSections?: InspectorSection[];
  views?: View[];
  columnTypes?: ColumnType[];
  itemKinds?: ItemKind[];
  extractors?: Extractor[];
  importers?: Converter[];
  exporters?: Converter[];
  searchProviders?: SearchProvider[];
  citationStyles?: CitationStyle[];
  settings?: SettingsPage[];
  themes?: Theme[];
  /** Font packages: files installed with the plugin, named by themes and offered in Settings. */
  fonts?: FontContribution[];
  statusItems?: StatusItem[];
  /** Icons in the activity bar; the person reorders and hides them. */
  activityItems?: ActivityItem[];
  quickActions?: QuickAction[];
  contextKeys?: ContextKey[];
  browser?: BrowserContributions | null;
  hosts?: HostContribution[];
  /** Help topics in the Help menu and the command palette. */
  help?: HelpTopic[];
}

export interface ActionContribution {
  name: string;
  title: string;
  description: string;
  mutates: boolean;
  destructive?: boolean;
  /** The person's own act (tokens, keys, pairings, proxies): any other caller (API, MCP, CLI, an
   *  agent, a plugin) may run it, but Key asks the person first. */
  personOnly?: boolean;
  /** Implies `personOnly`: in Key's windows only the workspace shell (Settings) runs it, not a view,
   *  a page window or main; another caller's approved call runs in the frontmost workspace window. */
  shellOnly?: boolean;
  /** Default true: every action is exposed to API, MCP and CLI clients. A third-party plugin may
   *  opt one out with `false`; first-party plugins expose everything. */
  expose?: boolean;
  params: JsonSchema;
  result: JsonSchema;
  when?: When | null;
  /** Where a compiled-in package's action runs: its desktop host (default) or its main part. */
  target?: ActionTarget | null;
  /** What the action is about: one workspace (default; it names it in `workspaceId`) or the whole
   *  app (threads, pairings, syncs over every workspace). An app action takes no `workspaceId`;
   *  the kernel skips the workspace checks and still applies action grants and the plugin switch. */
  scope?: ActionScope;
}

export type ActionTarget = "desktop" | "main";
export type ActionScope = "workspace" | "app";

export type MenuId =
  | "item/context"
  | "selection/context"
  | "text/selection"
  | "note/context"
  | "tab/context"
  | "database/row"
  | "toolbar/view"
  | "app/file"
  | "app/edit"
  | "app/view"
  | "app/tools"
  | "palette"
  | "menubar/file"
  | "menubar/edit"
  | "menubar/view"
  | "menubar/go"
  | "menubar/library"
  | "menubar/source"
  | "menubar/annotate"
  | "menubar/cite"
  | "menubar/insert"
  | "menubar/format"
  | "menubar/table"
  | "menubar/tools"
  | "menubar/window"
  | "menubar/help";

export interface MenuItem {
  menu: MenuId;
  action: string;
  title?: string | null;
  icon?: string | null;
  group?: string | null;
  order?: number;
  when?: When | null;
  args?: Json;
}

export interface Keybinding {
  action: string;
  mac: string;
  other?: string | null;
  when?: When | null;
}

export type ShareInput = "item" | "file" | "citation" | "bibliography" | "text" | "link";

export interface SystemService {
  id: string;
  title: string;
  /** One of the plugin's own actions, run with `{text}`. */
  action: string;
  /** The action's `{text}` answer replaces the selection. */
  returnsText?: boolean;
}

export interface ShareTarget {
  id: string;
  title: string;
  icon?: string | null;
  action: string;
  accepts: ShareInput[];
  when?: When | null;
}

export type UiSource =
  | { kind: "tree"; render: string }
  | { kind: "webview"; entry: string }
  | { kind: "native"; component: string };

export type PanelLocation = "sidebar" | "inspector" | "drawer" | "agentSidebar";

export interface Panel {
  id: string;
  title: string;
  icon: string;
  location: PanelLocation;
  ui: UiSource;
  when?: When | null;
}

export interface InspectorSection {
  id: string;
  title: string;
  kinds?: string[];
  ui: UiSource;
  order?: number;
  when?: When | null;
}

export interface View {
  id: string;
  title: string;
  icon: string;
  opens?: string[];
  ui: UiSource;
}

export interface ColumnType {
  id: string;
  title: string;
  icon: string;
  value: JsonSchema;
  cell?: UiSource | null;
  editor?: UiSource | null;
  sortKey?: string | null;
}

export interface ItemKind {
  id: string;
  title: string;
  plural: string;
  icon: string;
  extends?: string | null;
  fields: JsonSchema;
  view: string;
}

export type ExtractorKind = "metadata" | "fulltext" | "identifiers";

export interface Extractor {
  id: string;
  kind: ExtractorKind;
  matches: string[];
  export: string;
  priority?: number;
}

export interface Converter {
  id: string;
  title: string;
  mediaTypes: string[];
  extensions: string[];
  export: string;
}

export type SearchScope = "library" | "scholarly" | "web";

export interface SearchProvider {
  id: string;
  title: string;
  scope: SearchScope;
  action: string;
}

export interface CitationStyle {
  id: string;
  title: string;
  path: string;
}

export interface SettingsPage {
  id: string;
  title: string;
  icon: string;
  schema: JsonSchema;
}

export type Appearance = "light" | "dark";
export type SlotProperty = "background" | "foreground" | "secondary" | "border" | "radius" | "shadow" | "material";

export interface Theme {
  id: string;
  title: string;
  appearance: Appearance;
  /** `kx-*` token (without `--`) to a plain value. Never CSS. */
  tokens?: Record<string, string>;
  slots?: Record<string, Partial<Record<SlotProperty, string>>>;
  /** Package files or installed system fonts only; never URLs. */
  fonts?: ThemeFont[];
  /** Named variants picked in Settings › Appearance; declared on one entry of the pair, the
   *  first is the default. Without modes a theme has one, `default`. */
  modes?: ThemeMode[];
  /** Shell layouts offered beside Key's own; declared on one entry of the pair. */
  layouts?: LayoutPreset[];
}

/** A named shell layout: the options that differ from Key's classic layout. Every option is a
 *  closed set; insets and rounding are steps of Key's spacing and radius scales. */
export interface LayoutPreset {
  /** `[a-z0-9-]`, 1 to 32 characters, not one of Key's own (`classic`, `focus`, …). */
  id: string;
  name: string;
  description?: string;
  layout?: LayoutPatch;
}

export interface LayoutPatch {
  sidebar?: SidebarPlace;
  tabs?: TabsPlace;
  narrowTabs?: boolean;
  activityBar?: ActivityPlace;
  tabStyle?: TabStyle;
  inspector?: Side;
  panels?: PanelDock;
  statusBar?: boolean;
  titleBar?: TitleBar;
  inset?: Inset;
  rounding?: Rounding;
}

export type SidebarPlace = "left" | "right" | "hidden";
export type TabsPlace = "top" | "side";
export type ActivityPlace = "left" | "right" | "off";
export type TabStyle = "attached" | "floating" | "compact";
export type Side = "left" | "right";
export type PanelDock = "left" | "right" | "bottom";
export type TitleBar = "compact" | "regular";
export type Inset = "none" | "small" | "medium" | "large";
export type Rounding = "none" | "small" | "medium" | "large";

/** One mode: token overrides per appearance (colours, plus metric tokens: type sizes,
 *  control, row and header heights, gutters, radii, badge size, title weights) and flags.
 *  The person's density applies on top. */
export interface ThemeMode {
  /** `[a-z0-9-]`, 1 to 32 characters. */
  id: string;
  name: string;
  description?: string;
  light?: Record<string, string>;
  dark?: Record<string, string>;
  flags?: ModeFlags;
  /** A layout the mode suggests while the person's layout is Automatic: one of the theme's
   *  `layouts` or Key's (Dense suggests `compact`). */
  layout?: string;
}

export interface ModeFlags {
  filledBadges?: boolean;
  solidCapsules?: boolean;
  filledSelection?: boolean;
  heavyTitles?: boolean;
}

export type FontRole = "ui" | "display" | "serif" | "mono";

export interface ThemeFont {
  role: FontRole;
  family: string;
  /** Empty: a font package's family, else a font installed on this Mac. */
  files?: FontFile[];
}

/** A font the package ships (`contributes.fonts`): verified and stored when the plugin loads. */
export interface FontContribution {
  family: string;
  /** Roles Settings offers it for; empty is every role. */
  roles?: FontRole[];
  files: FontFile[];
  /** SPDX id, e.g. `OFL-1.1`. */
  license: string;
}

export interface FontFile {
  /** Package-relative `.woff2`, `.otf` or `.ttf`. */
  path: string;
  weight?: number;
  italic?: boolean;
}

export interface StatusItem {
  id: string;
  render: string;
  action?: string | null;
  when?: When | null;
}

export interface ActivityItem {
  /** `[a-z0-9-]`, unique in the plugin. */
  id: string;
  /** Tooltip and accessible name. */
  title: string;
  icon: string;
  /** The action a click runs. */
  action: string;
  /** A hook returning a count, re-run on `<id>.changed`. */
  badge?: string | null;
  order?: number | null;
  when?: When | null;
}

/** S12: a command the person can pin to the sidebar or the bottom bar; its id there is
 *  `<pluginId>/<id>`, and it runs through the command registry. */
export interface QuickAction {
  /** `[a-z0-9-]`, 1 to 32 characters, unique in the plugin. */
  id: string;
  /** 1 to 40 characters. */
  title: string;
  icon: string;
  /** One of the plugin's actions, or a shell command a first-party plugin owns. */
  command: string;
  params?: Record<string, unknown> | null;
}

/** A help topic: listed by title in the Help menu and the palette; its sheet shows the
 *  summary, links and (first-party) an explanation the plugin's UI contributes. */
export interface HelpTopic {
  /** `[a-z0-9-]`, unique in the plugin. */
  id: string;
  /** 1 to 48 characters. */
  title: string;
  /** One or two sentences, at most 280 characters. */
  summary: string;
  /** `https` links, opened in the browser. */
  links?: HelpLink[];
  keywords?: string | null;
  /** First-party: an explanation id the plugin's UI contributes. */
  explain?: string | null;
  order?: number | null;
}

export interface HelpLink {
  label: string;
  url: string;
}

export interface ContextKey {
  key: string;
  description: string;
}

/** The places the shell offers for `hosts` contributions. */
export type HostSlot = "app.start" | "app.end" | "app.title" | "content.top" | "content.tray" | "sidebar.footer" | "pane.dock" | "web.chrome";

/** What a plugin mounts at the app level, outside any one view. */
export interface HostContribution {
  id: string;
  slot: HostSlot;
  order?: number;
  ui: UiSource;
  when?: When | null;
}

export interface BrowserContributions {
  sites?: SiteRule[];
  pageActions?: PageAction[];
  panelSections?: PanelSection[];
  /** Extra fields on the add-on's Save card. */
  saveFields?: SaveField[];
}

export interface SiteRule {
  matches: string[];
  capabilities: PageCapability[];
  extractor?: string | null;
}

export type PagePlacement = "panel" | "contextMenu" | "toolbar" | "pill";

export interface PageAction {
  id: string;
  title: string;
  placement: PagePlacement;
  action: string;
  matches: string[];
  /** Page capabilities whose results go with the call (each needs its grant on the site). */
  capabilities?: PageCapability[];
  /** A symbol from the add-on's fixed icon set. */
  icon?: string | null;
}

export type SaveFieldInput = "text" | "choice" | "toggle";

export interface SaveFieldOption {
  value: string;
  label: string;
}

/** A field on the add-on's Save card; on save, `action` runs in Key with `{sourceId, url, value}`. */
export interface SaveField {
  id: string;
  label: string;
  input: SaveFieldInput;
  options?: SaveFieldOption[];
  placeholder?: string | null;
  matches: string[];
  action: string;
}

export interface PanelSection {
  id: string;
  title: string;
  matches: string[];
  render: string;
}

// Data -------------------------------------------------------------------------------------

export interface DataDeclaration {
  version: number;
  itemFields?: ItemFields | null;
  collections?: Collection[];
  upgrade?: string | null;
  quotaBytes?: number | null;
}

export interface ItemFields {
  kinds?: string[];
  schema: JsonSchema;
  indexes?: JsonIndex[];
  /** Fields shown as properties in filters, table columns and search. */
  queryable?: QueryableField[];
}

export interface QueryableField {
  field: string;
  label: string;
  type: QueryableType;
  options?: string[];
  /** Feed the field's text into the library's keyword search. Off by default. */
  searchable?: boolean;
  /** The person may change it in the inspector; read-only there by default. */
  editable?: boolean;
}

export type QueryableType = "text" | "number" | "date" | "checkbox" | "select" | "multiselect" | "url";

/** `item`: travels with its item; `plugin`: the plugin's own, synced; `cache`: rebuildable,
 *  stays on this device. */
export type DataScope = "item" | "plugin" | "cache";

export interface Collection {
  name: string;
  scope: DataScope;
  schema: JsonSchema;
  indexes?: JsonIndex[];
}

export interface JsonIndex {
  name: string;
  /** `$.member.path` chains only. */
  paths: string[];
  unique?: boolean;
}

export interface PluginRecord {
  plugin: string;
  collection?: string | null;
  id: string;
  item?: string | null;
  v: number;
  revision: number;
  data: Json;
}

export type UninstallChoice = "keep" | "exportThenDelete" | "delete";

// Scheduler --------------------------------------------------------------------------------

export type Class = "interactive" | "foreground" | "visible" | "background" | "idle";

export interface SchedulerRequest {
  share?: number;
  idleUnloadSecs?: number;
  resident?: Resident | null;
  memoryMb?: number | null;
  jobs?: ScheduledJob[];
  /** First party only: how the desktop host schedules the host commands the package's crate
   *  answers (its priority table, the bridge's slow lane, the ledger's booking). */
  commands?: CommandScheduling[];
}

export interface CommandScheduling {
  /** The command's exact name, or a family prefix ending in `_` (an exact entry wins, then the longest prefix). */
  command: string;
  /** Default foreground. */
  class?: Class;
  /** Waits on the network or runs long: never interactive, bounded in flight. */
  slow?: boolean;
  /** Changes sources' details: open views of them refresh after it. */
  changesSources?: boolean;
  /** Leaves the host's change generation as it is (changes nothing views read, or announces its own changes). */
  keepsGeneration?: boolean;
  /** Answered at once, ahead of the queue (a cancel). */
  immediate?: boolean;
  /** What the kernel tells windows and plugins once it succeeded, in order. */
  notices?: CommandNotice[];
  /** It may replace a linked pair's shared file: open readers of that file follow. */
  followSharedFiles?: boolean;
}

export interface CommandNotice {
  /** The renderer channel (`review-changed`). */
  channel: string;
  /** Fields after `workspaceId`, each the first present value of its paths (`args.…`, `result.…`, `command`). Absent: a bare notice. */
  payload?: NoticePayload | null;
  /** Only when this holds. */
  when?: NoticeWhen | null;
}

export type NoticePayload = Record<string, string[]>;

export interface NoticeWhen {
  /** `args.…` or `result.…`; a `*` segment takes every item of a list. Truthy unless `equals` is given. */
  path: string;
  equals?: unknown;
}

export interface Resident {
  reason: string;
}

export interface ScheduledJob {
  id: string;
  action: string;
  everySecs: number;
  class?: Class;
  when?: When | null;
  /** While the person uses the Mac a due job waits: by default half its period, at least a
   *  minute; `period` one period (a job under a minute that keeps its pace); `none` not at all
   *  (first party: syncs that ran on timers). */
  grace?: JobGrace;
  /** In each running workspace (default), or once for the app. */
  scope?: JobScope;
}

export type JobGrace = "default" | "period" | "none";
export type JobScope = "workspace" | "app";

// UI kit -----------------------------------------------------------------------------------

/** A handler prop: the shell calls the plugin back with this id. */
export interface Handler {
  $handler: string;
}

export interface Node {
  component: string;
  key?: string | null;
  props?: Record<string, Json | Handler>;
  children?: Node[];
  slots?: Record<string, Node[]>;
}
