//! Contribution points (VS Code's `contributes`). Every point is data the shell can show
//! before the plugin runs; the plugin is woken only when the user acts on one. Every
//! user-visible contribution carries an optional when-condition.
use crate::{PageCapability, When};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Contributions {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub actions: Vec<ActionContribution>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub menus: Vec<MenuItem>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub keybindings: Vec<Keybinding>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub share_targets: Vec<ShareTarget>,
    /// Entries in macOS's Services menu (`os.services.provide`, needs `os [systemServices]`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub system_services: Vec<SystemService>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub panels: Vec<Panel>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inspector_sections: Vec<InspectorSection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub views: Vec<View>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub column_types: Vec<ColumnType>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub item_kinds: Vec<ItemKind>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extractors: Vec<Extractor>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub importers: Vec<Converter>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub exporters: Vec<Converter>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub search_providers: Vec<SearchProvider>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub citation_styles: Vec<CitationStyle>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub settings: Vec<SettingsPage>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub themes: Vec<Theme>,
    /// Font packages: font files the plugin ships. The kernel verifies and stores them when
    /// the package loads; themes name them by family and Settings › Appearance offers them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fonts: Vec<FontContribution>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub status_items: Vec<StatusItem>,
    /// Icons in the activity bar (Settings › Appearance › Layout), each opening a part of Key.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub activity_items: Vec<ActivityItem>,
    /// S12: things the person can pin to the sidebar or the bottom bar (New note, Database
    /// search), each running a command.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub quick_actions: Vec<QuickAction>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub context_keys: Vec<ContextKey>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub browser: Option<BrowserContributions>,
    /// What the plugin mounts at the app level, outside any one view (the shell's `hosts` point).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hosts: Vec<HostContribution>,
    /// Help topics: shown in the Help menu and the command palette while the plugin is on.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub help: Vec<HelpTopic>,
}

/// A help topic (the `help` point): the Help menu and the command palette list it by its title;
/// choosing it shows its summary and links in a sheet. A first-party plugin may also name one of
/// the explanations its UI contributes (`explain`), shown in full in the sheet.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HelpTopic {
    /// `[a-z0-9-]`, 1 to 32 characters, unique within the plugin.
    pub id: String,
    /// The menu item and palette row, 1 to 48 characters.
    pub title: String,
    /// What the topic is about, in one or two sentences (at most 280 characters).
    pub summary: String,
    /// Where to read on: `https` links, opened in the browser.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub links: Vec<HelpLink>,
    /// Extra words the palette matches.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keywords: Option<String>,
    /// First-party: the id of an explanation the plugin's UI contributes, shown in the sheet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub explain: Option<String>,
    /// Its place among the topics (lower first).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub order: Option<i32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HelpLink {
    /// 1 to 60 characters.
    pub label: String,
    /// An `https` address.
    pub url: String,
}

/// The places the shell offers for `hosts` contributions.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub enum HostSlot {
    // Sheets, dialogs and overlays that open on an event, under the shell's own sheets.
    #[serde(rename = "app.start")]
    AppStart,
    // The same, above the shell's own sheets.
    #[serde(rename = "app.end")]
    AppEnd,
    // In the title band, before the last group's layout controls (the agent's ask field).
    #[serde(rename = "app.title")]
    AppTitle,
    // A strip between the title band and the content panes; it pushes native views down.
    #[serde(rename = "content.top")]
    ContentTop,
    // Under the content panes (a bulk run's progress); native views end above it.
    #[serde(rename = "content.tray")]
    ContentTray,
    // A quiet line above the sidebar's Settings row.
    #[serde(rename = "sidebar.footer")]
    SidebarFooter,
    // The frame around a reader's docked panel; the first host that accepts the reader draws it.
    #[serde(rename = "pane.dock")]
    PaneDock,
    // What sits over a browser tab's native page, in order.
    #[serde(rename = "web.chrome")]
    WebChrome,
}

/// A host: its id, the slot it mounts in and its order there.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HostContribution {
    pub id: String,
    pub slot: HostSlot,
    #[serde(default)]
    pub order: i32,
    pub ui: UiSource,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<When>,
}

/// A catalogue entry (B1's `Spec`), owned by this plugin. Its name starts with the plugin id;
/// first-party plugins also own the short namespaces the kernel reserves for them.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActionContribution {
    pub name: String,
    pub title: String,
    pub description: String,
    pub mutates: bool,
    /// Deletes or sends something that cannot be taken back; B2 maps it to `destructiveHint`.
    #[serde(default)]
    pub destructive: bool,
    /// The person's own act (API tokens, keys, pairings, proxies, the shell's PATH): every
    /// other caller (API, MCP, CLI, an agent, a plugin) may run it, but Key asks the person
    /// first in its own sheet. It is listed and run like any other action (decided
    /// 2026-12-04: every action is reachable; sealed or permission-changing ones ask).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub person_only: bool,
    /// Implies `person_only`: in Key's own windows only the workspace shell (where Settings
    /// live) runs it, not a view or a page window. Another caller's call asks the person and
    /// runs in the frontmost workspace window (Key opens one when none is open).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub shell_only: bool,
    /// Whether API, MCP, CLI and agent clients see and may call it (default true: every action
    /// is exposed). A third-party plugin may opt one action out with `false`; first-party
    /// plugins expose everything.
    #[serde(default = "exposed", skip_serializing_if = "is_exposed")]
    pub expose: bool,
    /// JSON Schema, `type: object`, closed.
    pub params: Value,
    pub result: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<When>,
    /// Where a compiled-in package's action runs: its Rust in the workspace's desktop host (the
    /// default), or its main-process part (`main/plugin.ts`) for work only the app can do, such
    /// as asking the AI service.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<ActionTarget>,
    /// What the action is about: one workspace (the default; it names it in `workspaceId` and
    /// the caller's workspace grant must cover it) or the whole app (threads, pairings, syncs
    /// over every workspace). An app action takes no `workspaceId`; the kernel skips the
    /// workspace checks for it and still applies the caller's action grants and refuses it while
    /// its plugin is off.
    #[serde(default, skip_serializing_if = "ActionScope::is_default")]
    pub scope: ActionScope,
}

fn exposed() -> bool {
    true
}

fn is_exposed(v: &bool) -> bool {
    *v
}

/// What an action is about (see [`ActionContribution::scope`]).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum ActionScope {
    #[default]
    Workspace,
    App,
}

impl ActionScope {
    fn is_default(&self) -> bool {
        *self == ActionScope::Workspace
    }
}

/// Where a package's action runs (see [`ActionContribution::target`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum ActionTarget {
    Desktop,
    Main,
}

/// Where a menu entry appears. Ids are stable API; the shell owns their placement.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub enum MenuId {
    #[serde(rename = "item/context")]
    ItemContext,
    #[serde(rename = "selection/context")]
    SelectionContext,
    // A text selection in any reader or editor (PDF, reading mode, web pages, notes,
    // documents, database cells). Manifests written for `pdf/selection` still load.
    #[serde(rename = "text/selection", alias = "pdf/selection")]
    TextSelection,
    #[serde(rename = "note/context")]
    NoteContext,
    #[serde(rename = "tab/context")]
    TabContext,
    #[serde(rename = "database/row")]
    DatabaseRow,
    #[serde(rename = "toolbar/view")]
    ViewToolbar,
    #[serde(rename = "app/file")]
    AppFile,
    #[serde(rename = "app/edit")]
    AppEdit,
    #[serde(rename = "app/view")]
    AppView,
    #[serde(rename = "app/tools")]
    AppTools,
    #[serde(rename = "palette")]
    Palette,
    // S9: the menu bar. File, Edit, View, Go, Window and Help are the shell's (a plugin adds
    // entries to them); Library, Source, Annotate, Cite and Tools are plugins' menus, shown while
    // one has entries; Insert, Format and Table also take the editor in front's commands.
    #[serde(rename = "menubar/file")]
    MenubarFile,
    #[serde(rename = "menubar/edit")]
    MenubarEdit,
    #[serde(rename = "menubar/view")]
    MenubarView,
    #[serde(rename = "menubar/go")]
    MenubarGo,
    #[serde(rename = "menubar/library")]
    MenubarLibrary,
    #[serde(rename = "menubar/source")]
    MenubarSource,
    #[serde(rename = "menubar/annotate")]
    MenubarAnnotate,
    #[serde(rename = "menubar/cite")]
    MenubarCite,
    #[serde(rename = "menubar/insert")]
    MenubarInsert,
    #[serde(rename = "menubar/format")]
    MenubarFormat,
    #[serde(rename = "menubar/table")]
    MenubarTable,
    #[serde(rename = "menubar/tools")]
    MenubarTools,
    #[serde(rename = "menubar/window")]
    MenubarWindow,
    #[serde(rename = "menubar/help")]
    MenubarHelp,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MenuItem {
    pub menu: MenuId,
    pub action: String,
    /// Defaults to the action's title.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// A host icon name (the shell's SF-Symbol-style set) or a package path.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// Separator group, e.g. `share`, `navigation`. Sorted by the shell's group order.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(default)]
    pub order: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<When>,
    /// Fixed extra params merged under the menu's own context params.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub args: Option<Value>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Keybinding {
    pub action: String,
    /// macOS chord, e.g. `cmd+shift+e`. The user's remap always wins.
    pub mac: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub other: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<When>,
}

/// A Services menu entry (`os.services.provide`): the text another app's selection holds is
/// handed to one of the plugin's own actions as `{text}`; with `returnsText`, the action's
/// `{text}` answer replaces the selection. The entries reach Key's Info.plist when Key is
/// packaged (`NSServices`); the kernel serves only those of plugins that are on and granted.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SystemService {
    /// `[a-z0-9-]`, 1 to 32 characters, unique within the plugin.
    pub id: String,
    /// The menu item, 1 to 60 characters ("Key: " is not added).
    pub title: String,
    /// One of the plugin's own actions.
    pub action: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub returns_text: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShareTarget {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// Run with `{workspaceId, items: [...], payload}`.
    pub action: String,
    pub accepts: Vec<ShareInput>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<When>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum ShareInput {
    Item,
    File,
    Citation,
    Bibliography,
    Text,
    Link,
}

/// What draws a contributed surface.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum UiSource {
    /// A tree of kit components, rendered by the plugin (React in a worker, or WASM) and drawn
    /// by the shell with Key's own components.
    Tree { render: String },
    /// A sandboxed webview from the package; the escape hatch.
    Webview { entry: String },
    /// A React component compiled into Key. First-party (`core`, `app`) only.
    Native { component: String },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum PanelLocation {
    Sidebar,
    Inspector,
    Drawer,
    AgentSidebar,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Panel {
    pub id: String,
    pub title: String,
    pub icon: String,
    pub location: PanelLocation,
    pub ui: UiSource,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<When>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InspectorSection {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub kinds: Vec<String>,
    pub ui: UiSource,
    #[serde(default)]
    pub order: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<When>,
}

/// A tab content type: opens items of the listed kinds, or stands alone (`opens` empty).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct View {
    pub id: String,
    pub title: String,
    pub icon: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub opens: Vec<String>,
    pub ui: UiSource,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ColumnType {
    pub id: String,
    pub title: String,
    pub icon: String,
    /// JSON Schema of one cell value. Stored as JSON in the row; never a new SQL column.
    pub value: Value,
    /// Cell display; defaults to the kit's text cell.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cell: Option<UiSource>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub editor: Option<UiSource>,
    /// JSON path into the value used for sorting and filtering, e.g. `$.score`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sort_key: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemKind {
    /// `<pluginId>.<kind>` for third parties; short names (`source`, `note`) are first-party.
    pub id: String,
    pub title: String,
    pub plural: String,
    pub icon: String,
    /// Behaves as this kind elsewhere (citations, search), e.g. `source`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extends: Option<String>,
    /// JSON Schema of the kind's own fields, stored as the plugin's per-item JSON.
    pub fields: Value,
    /// The view that opens it.
    pub view: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum ExtractorKind {
    /// Bibliographic metadata from a page snapshot or file (`metadata.extractors`).
    Metadata,
    /// Where the full text is (`metadata.fulltext`).
    Fulltext,
    /// Identifiers in text or files.
    Identifiers,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Extractor {
    pub id: String,
    pub kind: ExtractorKind,
    /// URL match patterns (`https://link.springer.com/*`) or media types (`application/pdf`).
    pub matches: Vec<String>,
    /// The exported function that runs it.
    pub export: String,
    #[serde(default)]
    pub priority: i32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Converter {
    pub id: String,
    pub title: String,
    pub media_types: Vec<String>,
    pub extensions: Vec<String>,
    pub export: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum SearchScope {
    Library,
    Scholarly,
    Web,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchProvider {
    pub id: String,
    pub title: String,
    pub scope: SearchScope,
    /// Run with `{query, limit, cursor}`; returns `{results, cursor}`.
    pub action: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CitationStyle {
    pub id: String,
    pub title: String,
    /// Package path to a CSL 1.0.2 file.
    pub path: String,
}

/// A page in Settings; its form is generated from the JSON Schema with kit controls.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SettingsPage {
    pub id: String,
    pub title: String,
    pub icon: String,
    pub schema: Value,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum Appearance {
    Light,
    Dark,
}

/// A whole-app theme: token values plus named component slots, never CSS (user decision).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Theme {
    pub id: String,
    pub title: String,
    pub appearance: Appearance,
    /// `kx-*` token name (without `--`) to value. Unset tokens inherit Key's own theme.
    #[serde(default)]
    pub tokens: BTreeMap<String, String>,
    /// Named component slot to its overrides; values are token references (`kx-accent`) or
    /// values of the property's type.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub slots: BTreeMap<String, BTreeMap<SlotProperty, String>>,
    /// Fonts for the theme's type roles. Font tokens (`kx-font*`) are set only here.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fonts: Vec<ThemeFont>,
    /// Named variants of this theme the person picks in Settings › Appearance (`Default`,
    /// `Dense`). Declared on one entry of the light/dark pair; the first is the default.
    /// A theme without modes has one, `default`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub modes: Vec<ThemeMode>,
    /// Shell layouts the theme offers in Settings › Appearance › Layout beside Key's own
    /// (`key_plugin_api::layout`). Declared on one entry of the pair, like modes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub layouts: Vec<crate::layout::LayoutPreset>,
}

/// One mode of a theme: token overrides per appearance, applied over the theme's own tokens,
/// and the flags that switch drawn treatments. The global density applies on top of it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ThemeMode {
    /// `[a-z0-9-]`, 1 to 32 characters, unique within the theme.
    pub id: String,
    /// The label in Settings, 1 to 24 characters.
    pub name: String,
    /// One short sentence under the label, up to 120 characters.
    #[serde(default)]
    pub description: String,
    /// Overrides in light: colours, plus the metric tokens a mode may set (sizes, heights,
    /// gutters, radii, badge size, title weights).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub light: BTreeMap<String, String>,
    /// Overrides in dark. Metric tokens may be given in either map and apply to both.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub dark: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "ModeFlags::is_plain")]
    pub flags: ModeFlags,
    /// A layout the mode suggests (Dense suggests `compact`): the id of one of the theme's own
    /// layouts or of Key's. It applies while the person's layout is Automatic.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<String>,
}

/// Drawn treatments a mode switches on; Key's shell draws each from the tokens.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModeFlags {
    /// Kind badges filled with the kind colour and a white glyph (the person can override it).
    #[serde(default)]
    pub filled_badges: bool,
    /// Status capsules filled, with a label that holds 4.5:1.
    #[serde(default)]
    pub solid_capsules: bool,
    /// The source list's selected row filled with the accent.
    #[serde(default)]
    pub filled_selection: bool,
    /// List row titles at the heavier title weight.
    #[serde(default)]
    pub heavy_titles: bool,
}

impl ModeFlags {
    pub fn is_plain(&self) -> bool {
        *self == ModeFlags::default()
    }
}

/// The type roles a theme may set; each maps to one `--kx-font*` token.
#[derive(
    Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, JsonSchema,
)]
#[serde(rename_all = "camelCase")]
pub enum FontRole {
    /// `--kx-font`: all UI text.
    Ui,
    /// `--kx-font-display`: view and page titles.
    Display,
    /// `--kx-font-serif`: reading mode and serif contexts.
    Serif,
    /// `--kx-font-mono`: code, keycaps, tabular identifiers.
    Mono,
}

/// A font from the plugin package (`files`) or, when `files` is empty, a family named by its
/// name: a font package's (`contributes.fonts` of a plugin that is on) or else one installed
/// on this computer. Never a remote URL. A missing family falls back to Key's own font.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ThemeFont {
    pub role: FontRole,
    /// The family name: letters, digits, spaces and hyphens.
    pub family: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<FontFile>,
}

/// A font the plugin package ships (the `fonts` point). Installed with the package: the
/// kernel checks every file (inside the package, a real font, under 16 MB) and keeps a copy
/// in Key's own font store, so a theme of any plugin may name the family and the person may
/// pick it for a type role. Never a remote URL.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FontContribution {
    /// The family name: letters, digits, spaces and hyphens, unique among the plugin's fonts.
    pub family: String,
    /// The roles Settings › Appearance offers it for; empty is every role.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub roles: Vec<FontRole>,
    /// One file per face, 1 to 16.
    pub files: Vec<FontFile>,
    /// The font's licence as an SPDX id (`OFL-1.1`), shown beside it in Settings.
    pub license: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FontFile {
    /// Package-relative `.woff2`, `.otf` or `.ttf`.
    pub path: String,
    /// 100..=900 in steps of 100.
    #[serde(default = "regular")]
    pub weight: u16,
    #[serde(default)]
    pub italic: bool,
}

fn regular() -> u16 {
    400
}

#[derive(
    Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, JsonSchema,
)]
#[serde(rename_all = "camelCase")]
pub enum SlotProperty {
    Background,
    Foreground,
    Secondary,
    Border,
    Radius,
    Shadow,
    Material,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StatusItem {
    pub id: String,
    /// Returns `{text, icon?, tooltip?}`; re-run when the plugin emits `<id>.changed`.
    pub render: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<When>,
}

/// A quick action (the `quickActions` point): a command the person can pin to the sidebar or the
/// bottom bar (Customise Sidebar…, Customise Bottom Bar…). Its id there is `<pluginId>/<id>`; it
/// runs through the command registry, so the command's `when` and the plugin's permissions apply.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QuickAction {
    /// `[a-z0-9-]`, 1 to 32 characters, unique within the plugin.
    pub id: String,
    /// The pinned row's or button's label, 1 to 40 characters.
    pub title: String,
    /// A Key icon name.
    pub icon: String,
    /// The command it runs: one of the plugin's actions, or a shell command a first-party
    /// plugin owns.
    pub command: String,
    /// Fixed params for the command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub params: Option<Value>,
}

/// One icon in the activity bar: what it opens (an action) and, optionally, a count it shows
/// (`badge`: a hook re-run when the plugin emits `<id>.changed`). The person can reorder and
/// hide items; a plugin switched off takes its items with it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActivityItem {
    /// `[a-z0-9-]`, 1 to 32 characters, unique within the plugin.
    pub id: String,
    /// The tooltip and accessible name, 1 to 40 characters.
    pub title: String,
    /// A Key icon name.
    pub icon: String,
    /// The action a click runs.
    pub action: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub badge: Option<String>,
    /// Its place among the others when the person has not reordered them (lower first).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub order: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub when: Option<When>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContextKey {
    /// `<pluginId>.<key>`.
    pub key: String,
    pub description: String,
}

/// Declarative contributions the browser add-on interprets. No code reaches the add-on.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BrowserContributions {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sites: Vec<SiteRule>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub page_actions: Vec<PageAction>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub panel_sections: Vec<PanelSection>,
    /// Extra fields on the add-on's Save card.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub save_fields: Vec<SaveField>,
}

/// On matching pages, run these capabilities and send the results to `extractor` in Key.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SiteRule {
    pub matches: Vec<String>,
    pub capabilities: Vec<PageCapability>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extractor: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum PagePlacement {
    Panel,
    ContextMenu,
    Toolbar,
    // The floating pill on the page.
    Pill,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PageAction {
    pub id: String,
    pub title: String,
    pub placement: PagePlacement,
    /// The Key action run with the capability results the rule allows on this site.
    pub action: String,
    pub matches: Vec<String>,
    /// The page capabilities whose results go with the call (each needs its grant on the site).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub capabilities: Vec<crate::PageCapability>,
    /// A symbol from the add-on's fixed icon set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum SaveFieldInput {
    Text,
    Choice,
    Toggle,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveFieldOption {
    pub value: String,
    pub label: String,
}

/// A field on the add-on's Save card, drawn with its fixed controls. On save, `action` runs
/// in Key with `{sourceId, url, value}`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveField {
    pub id: String,
    pub label: String,
    pub input: SaveFieldInput,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<SaveFieldOption>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placeholder: Option<String>,
    pub matches: Vec<String>,
    pub action: String,
}

/// A side-panel section: a kit tree rendered in Key and drawn by the add-on's own renderer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PanelSection {
    pub id: String,
    pub title: String,
    pub matches: Vec<String>,
    pub render: String,
}
