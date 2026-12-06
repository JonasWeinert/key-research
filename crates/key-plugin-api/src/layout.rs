//! The shell's composition (Settings › Appearance › Layout): where the sidebar, the tabs, the
//! activity bar, the inspector and the edge panels sit, how tabs are drawn, whether the status
//! bar shows, the title bar's height, and the content's inset and rounding. Every option is a
//! closed set of values: a layout is data, never CSS or pixels. Insets are steps of Key's
//! spacing scale and rounding steps of its radius scale, so a theme cannot invent a metric.
//!
//! Key ships five presets ([`key_presets`]); a theme may contribute more (`Theme::layouts`, on
//! one entry of its pair, like modes) and a mode may suggest one (`ThemeMode::layout`). The
//! person picks a preset and may change single options on top of it (`LayoutPatch`).
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum Side {
    Left,
    #[default]
    Right,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum SidebarPlace {
    #[default]
    Left,
    Right,
    Hidden,
}

/// Tabs on top of each group, or a vertical list at the side (with group headers, pinned tabs
/// and a narrow mode).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum TabsPlace {
    #[default]
    Top,
    Side,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum ActivityPlace {
    Left,
    Right,
    #[default]
    Off,
}

/// How tabs are drawn: attached to the strip (Key's own), floating (each tab and the content
/// a rounded card with room around it) or compact (short, dense tabs).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum TabStyle {
    #[default]
    Attached,
    Floating,
    Compact,
}

/// Where the agent and other edge panels dock.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum PanelDock {
    Left,
    #[default]
    Right,
    Bottom,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum TitleBar {
    Compact,
    #[default]
    Regular,
}

/// The content's inset: a step of the spacing scale (`--kx-space-1`, `-2`, `-3`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum Inset {
    #[default]
    None,
    Small,
    Medium,
    Large,
}

/// The content's corner rounding: a step of the radius scale (`--kx-radius-sm`, `-md`, `-lg`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum Rounding {
    #[default]
    None,
    Small,
    Medium,
    Large,
}

impl Inset {
    /// The spacing token the step names, or `None` for no inset.
    pub fn token(self) -> Option<&'static str> {
        match self {
            Inset::None => None,
            Inset::Small => Some("kx-space-1"),
            Inset::Medium => Some("kx-space-2"),
            Inset::Large => Some("kx-space-3"),
        }
    }
}

impl Rounding {
    pub fn token(self) -> Option<&'static str> {
        match self {
            Rounding::None => None,
            Rounding::Small => Some("kx-radius-sm"),
            Rounding::Medium => Some("kx-radius-md"),
            Rounding::Large => Some("kx-radius-lg"),
        }
    }
}

/// A whole shell layout. The default is Key's classic arrangement.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShellLayout {
    pub sidebar: SidebarPlace,
    pub tabs: TabsPlace,
    /// Vertical tabs as a narrow column of icons.
    pub narrow_tabs: bool,
    pub activity_bar: ActivityPlace,
    pub tab_style: TabStyle,
    pub inspector: Side,
    pub panels: PanelDock,
    pub status_bar: bool,
    pub title_bar: TitleBar,
    pub inset: Inset,
    pub rounding: Rounding,
}

impl ShellLayout {
    pub const CLASSIC: ShellLayout = ShellLayout {
        sidebar: SidebarPlace::Left,
        tabs: TabsPlace::Top,
        narrow_tabs: false,
        activity_bar: ActivityPlace::Off,
        tab_style: TabStyle::Attached,
        inspector: Side::Right,
        panels: PanelDock::Right,
        status_bar: true,
        title_bar: TitleBar::Regular,
        inset: Inset::None,
        rounding: Rounding::None,
    };

    /// This layout with `patch`'s options over it.
    pub fn with(mut self, patch: &LayoutPatch) -> ShellLayout {
        macro_rules! over { ($($f:ident),*) => { $(if let Some(v) = patch.$f { self.$f = v; })* } }
        over!(sidebar, tabs, narrow_tabs, activity_bar, tab_style, inspector, panels, status_bar, title_bar, inset, rounding);
        self
    }

    /// The options in which `self` differs from `base`, as a patch.
    pub fn diff(&self, base: &ShellLayout) -> LayoutPatch {
        let mut p = LayoutPatch::default();
        macro_rules! cmp { ($($f:ident),*) => { $(if self.$f != base.$f { p.$f = Some(self.$f); })* } }
        cmp!(sidebar, tabs, narrow_tabs, activity_bar, tab_style, inspector, panels, status_bar, title_bar, inset, rounding);
        p
    }
}

/// Some options of a layout; the rest come from what it is applied over. Unknown options and
/// values outside each option's set are refused when it is read.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LayoutPatch {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sidebar: Option<SidebarPlace>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tabs: Option<TabsPlace>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub narrow_tabs: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub activity_bar: Option<ActivityPlace>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tab_style: Option<TabStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inspector: Option<Side>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub panels: Option<PanelDock>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status_bar: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title_bar: Option<TitleBar>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inset: Option<Inset>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rounding: Option<Rounding>,
}

impl LayoutPatch {
    pub fn is_empty(&self) -> bool {
        *self == LayoutPatch::default()
    }
    /// `other`'s options over this patch's.
    pub fn merged(&self, other: &LayoutPatch) -> LayoutPatch {
        let mut p = *self;
        macro_rules! over { ($($f:ident),*) => { $(if other.$f.is_some() { p.$f = other.$f; })* } }
        over!(sidebar, tabs, narrow_tabs, activity_bar, tab_style, inspector, panels, status_bar, title_bar, inset, rounding);
        p
    }
}

/// A named layout: a patch over the classic layout.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LayoutPreset {
    /// `[a-z0-9-]`, 1 to 32 characters, unique within the theme.
    pub id: String,
    /// The tile's label in Settings, 1 to 24 characters.
    pub name: String,
    /// One short sentence under the label, up to 120 characters.
    #[serde(default)]
    pub description: String,
    /// The options that differ from Key's classic layout.
    #[serde(default, skip_serializing_if = "LayoutPatch::is_empty")]
    pub layout: LayoutPatch,
}

impl LayoutPreset {
    pub fn resolved(&self) -> ShellLayout {
        ShellLayout::CLASSIC.with(&self.layout)
    }
}

/// The preset Key starts in.
pub const DEFAULT_PRESET: &str = "classic";

/// Key's own presets (`key-layouts.json`), checked by the same rules as a theme's.
pub fn key_presets() -> Vec<LayoutPreset> {
    serde_json::from_str(include_str!("key-layouts.json")).expect("key-layouts.json is a list of layout presets")
}

/// A preset or mode id: `[a-z0-9-]`, 1 to 32 characters.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 32 && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// What is wrong with a list of presets, as (path, message): ids, names, descriptions, at
/// most 8. Option values are already closed sets, checked when the manifest is read.
pub fn preset_issues(presets: &[LayoutPreset], path: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    if presets.len() > 8 {
        out.push((path.into(), "a theme has at most 8 layouts".into()));
    }
    let mut ids = std::collections::BTreeSet::new();
    for (i, preset) in presets.iter().enumerate() {
        let at = format!("{path}[{i}]");
        if !valid_id(&preset.id) {
            out.push((at.clone(), "a layout id is 1 to 32 characters of a-z, 0-9 and -".into()));
        }
        if !ids.insert(preset.id.as_str()) {
            out.push((at.clone(), format!("layout id {} is used twice", preset.id)));
        }
        if preset.name.trim().is_empty() || preset.name.chars().count() > 24 {
            out.push((at.clone(), "a layout's name is 1 to 24 characters".into()));
        }
        if preset.description.chars().count() > 120 {
            out.push((at.clone(), "a layout's description is at most 120 characters".into()));
        }
    }
    out
}

/// The person's activity bar: its items' order and the ones hidden. Ids are
/// `<pluginId>/<itemId>`; ids of items no longer contributed are kept, so a plugin switched off
/// and on again comes back where it was.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActivityChoice {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub order: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hidden: Vec<String>,
}

/// An activity item id: `<pluginId>/<itemId>`, at most 128 characters.
pub fn valid_activity_id(id: &str) -> bool {
    let Some((plugin, item)) = id.split_once('/') else { return false };
    id.len() <= 128
        && plugin.split('.').count() >= 2
        && plugin.split('.').all(|part| part.starts_with(|c: char| c.is_ascii_lowercase()) && part.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'))
        && valid_id(item)
}

impl ActivityChoice {
    /// Refuses malformed ids and lists over 64 entries; drops repeats.
    pub fn checked(self) -> Result<ActivityChoice, String> {
        for list in [&self.order, &self.hidden] {
            if list.len() > 64 {
                return Err("an activity bar keeps at most 64 items".into());
            }
            if let Some(bad) = list.iter().find(|id| !valid_activity_id(id)) {
                return Err(format!("{bad} is not an activity item id (<pluginId>/<itemId>)"));
            }
        }
        let dedupe = |list: Vec<String>| {
            let mut seen = std::collections::BTreeSet::new();
            list.into_iter().filter(|id| seen.insert(id.clone())).collect::<Vec<_>>()
        };
        Ok(ActivityChoice { order: dedupe(self.order), hidden: dedupe(self.hidden) })
    }
}

/// S12: the person's sidebar or bottom bar: the order of its entries, the ones hidden, and the
/// quick actions and commands pinned there. Entries are `<pluginId>/<id>` (a sidebar section or
/// item, a status item) or a pin, `pin:<target>`; a pin's target is a quick action
/// (`<pluginId>/<id>`) or a palette command (`command:<id>`). Ids of entries no longer
/// contributed are kept, so a plugin switched off and on again comes back where it was.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BarChoice {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub order: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hidden: Vec<String>,
    /// Pin targets, in the order they were pinned (their place is in `order`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pins: Vec<String>,
}

/// A pin's target: a quick action (`<pluginId>/<id>`) or a command (`command:<id>`).
pub fn valid_pin_target(target: &str) -> bool {
    match target.strip_prefix("command:") {
        Some(command) => !command.is_empty() && command.len() <= 96 && command.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':' | '/')),
        None => valid_activity_id(target),
    }
}
/// An entry of a bar: a contributed one (`<pluginId>/<id>`) or a pin (`pin:<target>`).
pub fn valid_bar_entry(id: &str) -> bool {
    id.strip_prefix("pin:").map_or_else(|| valid_activity_id(id), valid_pin_target)
}

impl BarChoice {
    pub fn is_empty(&self) -> bool {
        self.order.is_empty() && self.hidden.is_empty() && self.pins.is_empty()
    }
    /// Refuses malformed ids, lists over 128 entries and over 32 pins; drops repeats.
    pub fn checked(self) -> Result<BarChoice, String> {
        for list in [&self.order, &self.hidden] {
            if list.len() > 128 {
                return Err("a bar keeps at most 128 entries".into());
            }
            if let Some(bad) = list.iter().find(|id| !valid_bar_entry(id)) {
                return Err(format!("{bad} is not a bar entry (<pluginId>/<id> or pin:<target>)"));
            }
        }
        if self.pins.len() > 32 {
            return Err("a bar keeps at most 32 pins".into());
        }
        if let Some(bad) = self.pins.iter().find(|t| !valid_pin_target(t)) {
            return Err(format!("{bad} is not a quick action (<pluginId>/<id>) or a command (command:<id>)"));
        }
        let dedupe = |list: Vec<String>| {
            let mut seen = std::collections::BTreeSet::new();
            list.into_iter().filter(|id| seen.insert(id.clone())).collect::<Vec<_>>()
        };
        Ok(BarChoice { order: dedupe(self.order), hidden: dedupe(self.hidden), pins: dedupe(self.pins) })
    }
}

/// S12: both bars, as one workspace overrides them.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Bars {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sidebar: Option<BarChoice>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bottom_bar: Option<BarChoice>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bar_choices_check_their_entries_and_pins() {
        let ok = BarChoice {
            order: vec!["org.key.library/collections".into(), "pin:org.key.notes/new-note".into(), "pin:command:palette".into(), "org.key.library/collections".into()],
            hidden: vec!["org.key.feeds/follows".into()],
            pins: vec!["org.key.notes/new-note".into(), "command:palette".into()],
        };
        assert_eq!(ok.clone().checked().unwrap().order.len(), 3);
        assert!(BarChoice { pins: vec!["nonsense".into()], ..Default::default() }.checked().is_err());
        assert!(BarChoice { order: vec!["pin:command:".into()], ..Default::default() }.checked().is_err());
        assert!(BarChoice { pins: (0..33).map(|i| format!("command:c{i}")).collect(), ..Default::default() }.checked().is_err());
    }

    #[test]
    fn presets_resolve_over_classic() {
        let presets = key_presets();
        assert_eq!(presets.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["classic", "activity-bar", "vertical-tabs", "focus", "compact"]);
        assert!(preset_issues(&presets, "layouts").is_empty());
        assert_eq!(presets[0].resolved(), ShellLayout::CLASSIC);
        let focus = presets.iter().find(|p| p.id == "focus").unwrap().resolved();
        assert_eq!((focus.sidebar, focus.tab_style, focus.inset), (SidebarPlace::Hidden, TabStyle::Floating, Inset::Large));
        let vertical = presets.iter().find(|p| p.id == "vertical-tabs").unwrap().resolved();
        assert_eq!(vertical.tabs, TabsPlace::Side);
        assert_eq!(presets[1].resolved().activity_bar, ActivityPlace::Left);
    }

    #[test]
    fn patches_merge_and_diff() {
        let patch: LayoutPatch = serde_json::from_value(serde_json::json!({"sidebar": "right", "statusBar": false})).unwrap();
        let layout = ShellLayout::CLASSIC.with(&patch);
        assert_eq!(layout.sidebar, SidebarPlace::Right);
        assert!(!layout.status_bar);
        assert_eq!(layout.diff(&ShellLayout::CLASSIC), patch);
        let more = patch.merged(&LayoutPatch { status_bar: Some(true), ..Default::default() });
        assert_eq!(more.status_bar, Some(true));
        assert_eq!(more.sidebar, Some(SidebarPlace::Right));
    }

    #[test]
    fn values_outside_each_set_are_refused() {
        for bad in [
            serde_json::json!({"sidebar": "top"}),
            serde_json::json!({"tabs": "bottom"}),
            serde_json::json!({"inset": "13px"}),
            serde_json::json!({"rounding": 9}),
            serde_json::json!({"css": "display:none"}),
            serde_json::json!({"statusBar": "yes"}),
        ] {
            assert!(serde_json::from_value::<LayoutPatch>(bad.clone()).is_err(), "{bad}");
        }
        let preset = LayoutPreset { id: "Bad Id".into(), name: String::new(), description: "x".repeat(121), layout: LayoutPatch::default() };
        let issues = preset_issues(&[preset.clone(), preset], "layouts");
        assert!(issues.iter().any(|(_, m)| m.contains("a-z")));
        assert!(issues.iter().any(|(_, m)| m.contains("name")));
        assert!(issues.iter().any(|(_, m)| m.contains("description")));
        assert!(issues.iter().any(|(_, m)| m.contains("used twice")));
    }

    #[test]
    fn activity_ids_are_plugin_and_item() {
        assert!(valid_activity_id("org.key.library/inbox"));
        assert!(!valid_activity_id("inbox"));
        assert!(!valid_activity_id("org.key.library/In Box"));
        let checked = ActivityChoice { order: vec!["org.key.a/x".into(), "org.key.a/x".into()], hidden: vec![] }.checked().unwrap();
        assert_eq!(checked.order.len(), 1);
        assert!(ActivityChoice { order: vec!["../x".into()], hidden: vec![] }.checked().is_err());
    }
}
