//! Themes in the kernel (plugins.md §4.2, K10): the themes of plugins that are on, the
//! person's choice of theme and density, and the theme the shell applies, with its font files
//! resolved inside the plugin's package. A theme whose files are missing, outside the package
//! or not fonts is refused with the reason, and Key's own theme stays.
use crate::Kernel;
use key_plugin_api::layout::{self as layouts, ActivityChoice, BarChoice, Bars, LayoutPatch, LayoutPreset, ShellLayout};
use key_plugin_api::theme::{self as api, CompiledTheme, compile};
use key_plugin_api::{Appearance, FontRole, ModeFlags, ThemeMode};
use std::collections::BTreeMap;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::PathBuf;

/// Row and control heights: the person's choice, applied on top of the theme's mode.
pub use key_plugin_api::theme::Density;

/// How kind badges are drawn: the mode's way (`None`), tinted or filled.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Badges {
    Tinted,
    Filled,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppearanceChoice {
    /// `<pluginId>/<slug>`; `None` is Key's own theme.
    #[serde(default)]
    pub theme: Option<String>,
    /// The theme's mode; `None`, or one the theme no longer has, is its default mode.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
    /// Key's own theme's accent (`key_plugin_api::theme::KEY_ACCENTS`); `None` is Key teal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub badges: Option<Badges>,
    #[serde(default)]
    pub density: Density,
    /// The shell's layout: a preset, the options changed on top of it, the activity bar.
    #[serde(default, skip_serializing_if = "LayoutChoice::is_default")]
    pub layout: LayoutChoice,
    /// Fonts the person picked per type role, over the theme's: a font package's family or
    /// one installed on this Mac.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub fonts: BTreeMap<FontRole, String>,
}

/// The person's layout. `preset: None` is Automatic: the mode's suggestion, else Classic.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutChoice {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<String>,
    /// Only the options that differ from the preset's.
    #[serde(default, skip_serializing_if = "LayoutPatch::is_empty")]
    pub overrides: LayoutPatch,
    #[serde(default, skip_serializing_if = "is_plain_activity")]
    pub activity: ActivityChoice,
    /// S12: the sidebar's and the bottom bar's order, hidden entries and pins.
    #[serde(default, skip_serializing_if = "BarChoice::is_empty")]
    pub sidebar: BarChoice,
    #[serde(default, skip_serializing_if = "BarChoice::is_empty")]
    pub bottom_bar: BarChoice,
    /// A workspace's own bars, over the app-wide ones, by workspace id.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub workspaces: BTreeMap<String, Bars>,
}

fn is_plain_activity(a: &ActivityChoice) -> bool {
    a.order.is_empty() && a.hidden.is_empty()
}

impl LayoutChoice {
    fn is_default(&self) -> bool {
        *self == LayoutChoice::default()
    }
}

/// The layout part of `themes.choose`: a preset (`null`: Automatic), options to change on top
/// of it, a reset of those options, and the activity bar's order and hidden items.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChooseLayout {
    #[serde(default, with = "double_option")]
    pub preset: Option<Option<String>>,
    #[serde(default)]
    pub set: Option<LayoutPatch>,
    #[serde(default)]
    pub reset: bool,
    #[serde(default)]
    pub activity: Option<ActivityChoice>,
    /// S12: the sidebar and the bottom bar, app-wide or, with `workspace`, that workspace's own.
    #[serde(default)]
    pub sidebar: Option<BarChoice>,
    #[serde(default)]
    pub bottom_bar: Option<BarChoice>,
    #[serde(default)]
    pub workspace: Option<String>,
    /// Drops `workspace`'s own bars, so it follows the app-wide ones again.
    #[serde(default)]
    pub forget_workspace: bool,
}

/// What `themes.choose` takes; a field left out keeps its value. Choosing another theme
/// without a mode goes to that theme's default mode.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Choose {
    /// A theme id, or `null` for Key's own.
    #[serde(default, with = "double_option")]
    pub theme: Option<Option<String>>,
    /// A mode of the (chosen) theme, or `null` for its default.
    #[serde(default, with = "double_option")]
    pub mode: Option<Option<String>>,
    /// An accent of Key's own theme, or `null` for Key teal.
    #[serde(default, with = "double_option")]
    pub accent: Option<Option<String>>,
    /// `tinted`, `filled`, or `null` for the mode's own.
    #[serde(default, with = "double_option_badges")]
    pub badges: Option<Option<Badges>>,
    #[serde(default)]
    pub density: Option<Density>,
    #[serde(default)]
    pub layout: Option<ChooseLayout>,
    /// Per role: a family to use, or `null` for the theme's own.
    #[serde(default)]
    pub fonts: Option<BTreeMap<FontRole, Option<String>>>,
}

/// A layout preset as Settings lists it: Key's own (`plugin: None`) or a theme plugin's.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListedLayout {
    /// Key's: `classic`; a plugin's: `<pluginId>/<id>`.
    pub id: String,
    pub name: String,
    pub description: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
    /// The whole layout the preset gives.
    pub layout: ShellLayout,
}

mod double_option {
    use serde::{Deserialize, Deserializer};
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Option<String>>, D::Error> {
        Option::<String>::deserialize(d).map(Some)
    }
}

mod double_option_badges {
    use super::Badges;
    use serde::{Deserialize, Deserializer};
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Option<Badges>>, D::Error> {
        Option::<Badges>::deserialize(d).map(Some)
    }
}

/// A font file the shell may load: an absolute path inside the plugin's package.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontFile {
    pub family: String,
    pub file: PathBuf,
    pub weight: u16,
    pub italic: bool,
}

/// A family the person may pick for a role, as Settings lists it.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontOption {
    pub family: String,
    /// The font package's plugin; `None` for a font installed on this Mac.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plugin_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub license: Option<String>,
    pub roles: Vec<FontRole>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
}

const ROLES: [FontRole; 4] = [FontRole::Ui, FontRole::Display, FontRole::Serif, FontRole::Mono];

impl Kernel {
    /// Installs the font packages of every declared plugin (fonts.rs) into `<data>/fonts`.
    pub(crate) fn install_fonts(&mut self) {
        let store = self.choices_path.as_ref().and_then(|p| p.parent()).map(|d| d.join("fonts"));
        let manifests: Vec<(&key_plugin_api::Manifest, Option<PathBuf>)> = self.registry.order().iter().filter_map(|id| self.registry.manifest(id).map(|m| (m, self.registry.package_dir(id)))).collect();
        self.fonts = crate::fonts::install(&manifests, store.as_deref());
    }

    /// The families installed on this Mac (read once).
    pub fn system_font_families(&self) -> &[String] {
        self.system_fonts.get_or_init(crate::fonts::system_families)
    }

    /// Replaces the system font list (tests, and hosts that read it elsewhere).
    pub fn set_system_fonts(&mut self, families: Vec<String>) {
        self.system_fonts = std::sync::OnceLock::from(families);
    }

    /// A font package family whose plugin is on and whose stored files are intact.
    fn package_font(&self, family: &str) -> Option<&crate::fonts::InstalledFont> {
        self.fonts.iter().find(|f| f.family.eq_ignore_ascii_case(family) && f.problem.is_none() && self.registry.is_on(&f.plugin) && crate::fonts::intact(f).is_ok())
    }

    fn package_faces(font: &crate::fonts::InstalledFont) -> Vec<FontFile> {
        font.faces.iter().map(|f| FontFile { family: font.family.clone(), file: f.file.clone(), weight: f.weight, italic: f.italic }).collect()
    }

    /// Every family the person may pick: font packages of plugins that are on, then the
    /// families installed on this Mac.
    pub fn font_options(&self) -> Vec<FontOption> {
        let mut out: Vec<FontOption> = self
            .fonts
            .iter()
            .filter(|f| self.registry.is_on(&f.plugin))
            .map(|f| FontOption {
                family: f.family.clone(),
                plugin: Some(f.plugin.clone()),
                plugin_name: self.registry.manifest(&f.plugin).map(|m| m.name.clone()),
                license: Some(f.license.clone()),
                roles: if f.roles.is_empty() { ROLES.to_vec() } else { f.roles.clone() },
                problem: f.problem.clone().or_else(|| crate::fonts::intact(f).err()),
            })
            .collect();
        for family in self.system_font_families() {
            if !out.iter().any(|o| o.family.eq_ignore_ascii_case(family)) {
                out.push(FontOption { family: family.clone(), plugin: None, plugin_name: None, license: None, roles: ROLES.to_vec(), problem: None });
            }
        }
        out
    }

    /// The person's fonts over the active theme: custom properties for both appearances, the
    /// files to load, the system families named, and families no longer available.
    fn chosen_fonts(&self) -> (String, Vec<FontFile>, Vec<String>, Vec<String>) {
        let mut decls = BTreeMap::new();
        let (mut files, mut system, mut missing) = (Vec::new(), Vec::new(), Vec::new());
        for (role, family) in &self.choices.appearance.fonts {
            if let Some(font) = self.package_font(family).filter(|f| f.suits(*role)) {
                files.extend(Self::package_faces(font));
            } else if self.system_font_families().iter().any(|f| f.eq_ignore_ascii_case(family)) {
                if !system.contains(family) {
                    system.push(family.clone());
                }
            } else {
                missing.push(format!("{family} is not available; Key uses the theme's font"));
                continue;
            }
            decls.insert(api::font_token(*role).to_string(), format!("\"{family}\", {}", api::key_font_stack(*role)));
        }
        (api::blocks_css(&decls, &decls), files, system, missing)
    }

    fn compiled_themes(&self) -> Vec<CompiledTheme> {
        self.registry
            .order()
            .iter()
            .filter(|id| self.registry.is_on(id))
            .filter_map(|id| self.registry.manifest(id))
            .filter(|m| !m.contributes.themes.is_empty())
            .flat_map(|m| compile(&m.id, &m.contributes.themes))
            .collect()
    }

    /// Resolves a theme's font files inside its package, or says why it cannot.
    fn theme_fonts(&self, theme: &CompiledTheme) -> Result<Vec<FontFile>, String> {
        let mut out: Vec<FontFile> = Vec::new();
        // Families named without files: a font package's, installed with its plugin.
        for family in &theme.system_fonts {
            if let Some(font) = self.package_font(family) {
                out.extend(Self::package_faces(font));
            }
        }
        if theme.fonts.is_empty() {
            return Ok(out);
        }
        let dir = self.registry.package_dir(&theme.plugin).ok_or_else(|| format!("{} has no package folder for its fonts", theme.title))?;
        let root = dir.canonicalize().map_err(|_| format!("{} is missing {}: its package folder is not installed", theme.title, theme.fonts[0].path))?;
        for font in &theme.fonts {
            let file = crate::fonts::verify(&root, &font.path, &theme.title)?;
            if !out.iter().any(|f| f.file == file) {
                out.push(FontFile { family: font.family.clone(), file, weight: font.weight, italic: font.italic });
            }
        }
        Ok(out)
    }

    /// The raw modes of a compiled theme, from its plugin's manifest.
    fn modes_of(&self, theme: &CompiledTheme) -> Vec<ThemeMode> {
        let Some(m) = self.registry.manifest(&theme.plugin) else { return api::modes_of(&[]) };
        let pair: Vec<&key_plugin_api::Theme> = m.contributes.themes.iter().filter(|t| api::slug(&t.title) == api::slug(&theme.title)).collect();
        api::modes_of(&pair)
    }

    /// The flags the shell draws with: the mode's, with the person's badge choice over them.
    fn flags(&self, mode: ModeFlags) -> ModeFlags {
        match self.choices.appearance.badges {
            Some(Badges::Filled) => ModeFlags { filled_badges: true, ..mode },
            Some(Badges::Tinted) => ModeFlags { filled_badges: false, ..mode },
            None => mode,
        }
    }

    /// Every layout preset offered: Key's, then those of themes whose plugin is on.
    pub fn layout_presets(&self) -> Vec<ListedLayout> {
        let listed = |id: String, plugin: Option<String>, p: &LayoutPreset| ListedLayout { id, name: p.name.clone(), description: p.description.clone(), plugin, layout: p.resolved() };
        let mut out: Vec<ListedLayout> = layouts::key_presets().iter().map(|p| listed(p.id.clone(), None, p)).collect();
        for theme in self.compiled_themes() {
            for p in &theme.layouts {
                let id = format!("{}/{}", theme.plugin, p.id);
                if !out.iter().any(|l| l.id == id) {
                    out.push(listed(id, Some(theme.plugin.clone()), p));
                }
            }
        }
        out
    }

    /// The preset the active mode suggests, as a listed id.
    fn suggested_layout(&self) -> Option<String> {
        let choice = &self.choices.appearance;
        let key = || api::pick_mode(&api::key_modes(), choice.mode.as_deref()).layout.clone();
        let Some(id) = &choice.theme else { return key() };
        let Some(theme) = self.compiled_themes().into_iter().find(|t| &t.id == id) else { return api::key_modes()[0].layout.clone() };
        let modes = self.modes_of(&theme);
        let wanted = api::pick_mode(&modes, choice.mode.as_deref()).layout.clone()?;
        Some(if theme.layouts.iter().any(|l| l.id == wanted) { format!("{}/{}", theme.plugin, wanted) } else { wanted })
    }

    /// The layout every window draws: the chosen preset (or the mode's suggestion, or Classic)
    /// with the person's changed options over it. A preset whose plugin was turned off falls
    /// back to the suggestion.
    pub fn layout_active(&self) -> Value {
        let choice = &self.choices.appearance.layout;
        let presets = self.layout_presets();
        let suggested = self.suggested_layout().filter(|id| presets.iter().any(|p| &p.id == id));
        let chosen = choice.preset.as_ref().filter(|id| presets.iter().any(|p| &p.id == *id));
        let id = chosen.cloned().or_else(|| suggested.clone()).unwrap_or_else(|| layouts::DEFAULT_PRESET.into());
        let preset = presets.iter().find(|p| p.id == id).unwrap_or(&presets[0]);
        let layout = preset.layout.with(&choice.overrides);
        json!({
            "preset": preset.id, "name": preset.name, "automatic": chosen.is_none(), "suggested": suggested,
            "modified": !choice.overrides.is_empty(), "overrides": choice.overrides, "layout": layout, "activity": choice.activity,
            "sidebar": choice.sidebar, "bottomBar": choice.bottom_bar, "workspaces": choice.workspaces,
            "problem": choice.preset.as_ref().filter(|_| chosen.is_none()).map(|p| format!("The layout {p} is not available; its plugin is off or removed")),
        })
    }

    /// Applies a `themes.choose` layout part to the stored choice, or says why not.
    fn choose_layout(&self, mut current: LayoutChoice, part: ChooseLayout) -> Result<LayoutChoice, String> {
        let presets = self.layout_presets();
        if let Some(Some(id)) = &part.preset {
            if !presets.iter().any(|p| &p.id == id) {
                return Err(format!("No layout {id}; Key offers {}", presets.iter().map(|p| p.id.as_str()).collect::<Vec<_>>().join(", ")));
            }
        }
        if let Some(preset) = part.preset {
            current.preset = preset;
            current.overrides = LayoutPatch::default();
        }
        if part.reset {
            current.overrides = LayoutPatch::default();
        }
        if let Some(set) = part.set {
            // Kept as the options that differ from the preset, so "modified" means something.
            let probe = Kernel::layout_base(&presets, &current, self.suggested_layout());
            let wanted = probe.with(&current.overrides.merged(&set));
            current.overrides = wanted.diff(&probe);
        }
        if let Some(activity) = part.activity {
            current.activity = activity.checked()?;
        }
        let sidebar = part.sidebar.map(BarChoice::checked).transpose()?;
        let bottom_bar = part.bottom_bar.map(BarChoice::checked).transpose()?;
        match part.workspace {
            Some(id) => {
                if id.is_empty() || id.len() > 128 {
                    return Err("Name the workspace whose bars these are".into());
                }
                if part.forget_workspace {
                    current.workspaces.remove(&id);
                } else if sidebar.is_some() || bottom_bar.is_some() {
                    if current.workspaces.len() >= 256 && !current.workspaces.contains_key(&id) {
                        return Err("Key keeps the bars of at most 256 workspaces".into());
                    }
                    let own = current.workspaces.entry(id).or_default();
                    if sidebar.is_some() {
                        own.sidebar = sidebar;
                    }
                    if bottom_bar.is_some() {
                        own.bottom_bar = bottom_bar;
                    }
                }
            }
            None => {
                if part.forget_workspace {
                    return Err("forgetWorkspace names a workspace".into());
                }
                if let Some(sidebar) = sidebar {
                    current.sidebar = sidebar;
                }
                if let Some(bottom_bar) = bottom_bar {
                    current.bottom_bar = bottom_bar;
                }
            }
        }
        Ok(current)
    }

    fn layout_base(presets: &[ListedLayout], choice: &LayoutChoice, suggested: Option<String>) -> ShellLayout {
        let find = |id: &str| presets.iter().find(|p| p.id == id).map(|p| p.layout);
        choice.preset.as_deref().and_then(find).or_else(|| suggested.as_deref().and_then(find)).unwrap_or(ShellLayout::CLASSIC)
    }

    /// `themes.list`: every theme of a plugin that is on with its modes, Key's own modes and
    /// accents, the choice, and themes refused at load.
    pub fn themes_list(&self) -> Value {
        let active = self.themes_active();
        let themes: Vec<Value> = self
            .compiled_themes()
            .into_iter()
            .map(|t| {
                let problem = self.theme_fonts(&t).err();
                let name = self.registry.manifest(&t.plugin).map(|m| m.name.clone()).unwrap_or_default();
                json!({"id": t.id, "plugin": t.plugin, "pluginName": name, "title": t.title, "appearances": t.appearances, "preview": t.preview, "modes": t.modes, "fonts": t.fonts.iter().map(|f| &f.family).collect::<std::collections::BTreeSet<_>>(), "systemFonts": t.system_fonts, "problem": problem})
            })
            .collect();
        let refused: Vec<Value> = self
            .registry
            .issues
            .iter()
            .filter(|i| i.message.contains("contributes.themes"))
            .map(|i| json!({"file": i.file, "reason": i.message}))
            .collect();
        let [light, dark] = api::key_entries();
        let key_modes = api::preview_modes("Key", &[&light, &dark], api::key_modes());
        let accents: Vec<Value> = api::KEY_ACCENTS.iter().map(|a| json!({"id": a.id, "name": a.name, "light": a.light.0, "dark": a.dark.0})).collect();
        let choice = &self.choices.appearance;
        json!({
            "themes": themes, "active": active["id"], "mode": active["mode"], "accent": active["accent"],
            "badges": choice.badges, "density": choice.density, "refused": refused,
            "key": {"modes": key_modes, "accents": accents},
            "layouts": self.layout_presets(), "layout": self.layout_active(),
            "fontChoice": choice.fonts, "fontOptions": self.font_options(),
        })
    }

    /// `themes.active`: what the shell applies: the theme, its mode with the density on top,
    /// Key's accent, and the drawn flags. A chosen theme whose plugin was turned off, or whose
    /// fonts no longer resolve, falls back to Key's own and says why; a mode the theme no
    /// longer has falls back to its default mode.
    pub fn themes_active(&self) -> Value {
        let mut active = self.theme_active();
        active["layout"] = self.layout_active();
        // The person's fonts per role, over the theme's.
        let (css, files, system, missing) = self.chosen_fonts();
        if !css.is_empty() {
            let own = active["css"].as_str().unwrap_or_default().to_string();
            active["css"] = json!(own + &css);
            if let Some(list) = active["fonts"].as_array_mut() {
                list.extend(files.iter().map(|f| json!(f)));
            }
            if let Some(list) = active["systemFonts"].as_array_mut() {
                for family in system {
                    if !list.iter().any(|v| v == &json!(family)) {
                        list.push(json!(family));
                    }
                }
            }
        }
        active["fontChoice"] = json!(self.choices.appearance.fonts);
        active["fontProblems"] = json!(missing);
        active
    }

    fn theme_active(&self) -> Value {
        let choice = &self.choices.appearance;
        let density = choice.density;
        let colours = |mode: &ThemeMode, appearance: Appearance, extra: &BTreeMap<String, String>| -> BTreeMap<String, String> {
            let mut m: BTreeMap<String, String> = api::mode_tokens(mode, appearance).into_iter().filter(|(k, _)| api::token_kind(k) == Some(api::TokenKind::Color)).collect();
            m.extend(extra.clone());
            m
        };
        let key = |problem: Option<String>, mode_choice: Option<&str>| {
            let modes = api::key_modes();
            let mode = api::pick_mode(&modes, mode_choice);
            let accent = choice.accent.as_deref().and_then(api::accent).unwrap_or(&api::KEY_ACCENTS[0]);
            let (al, ad) = if accent.id == api::DEFAULT_ACCENT {
                (BTreeMap::new(), BTreeMap::new())
            } else {
                (api::accent_tokens(accent, Appearance::Light, mode.flags), api::accent_tokens(accent, Appearance::Dark, mode.flags))
            };
            let colors = json!({"light": colours(mode, Appearance::Light, &al), "dark": colours(mode, Appearance::Dark, &ad)});
            json!({"id": null, "title": "Key", "mode": mode.id, "accent": accent.id, "flags": self.flags(mode.flags), "css": api::mode_css(mode, density, &al, &ad), "colors": colors, "slots": [], "fonts": [], "systemFonts": [], "density": density, "problem": problem})
        };
        let Some(id) = &choice.theme else { return key(None, choice.mode.as_deref()) };
        let Some(theme) = self.compiled_themes().into_iter().find(|t| &t.id == id) else {
            return key(Some(format!("The theme {id} is not available; its plugin is off or removed")), None);
        };
        match self.theme_fonts(&theme) {
            Ok(fonts) => {
                let modes = self.modes_of(&theme);
                let mode = api::pick_mode(&modes, choice.mode.as_deref());
                let none = BTreeMap::new();
                let css = theme.css.clone() + &api::mode_css(mode, density, &none, &none);
                let mut colors = theme.colors.clone();
                for (key, appearance) in [("light", Appearance::Light), ("dark", Appearance::Dark)] {
                    if let Some(own) = colors.get_mut(key) {
                        own.extend(colours(mode, appearance, &none));
                    }
                }
                let system: Vec<&String> = theme.system_fonts.iter().filter(|f| self.package_font(f).is_none()).collect();
                json!({"id": theme.id, "title": theme.title, "plugin": theme.plugin, "mode": mode.id, "accent": null, "flags": self.flags(mode.flags), "css": css, "colors": colors, "slots": theme.slots, "fonts": fonts, "systemFonts": system, "density": density, "problem": null})
            }
            Err(problem) => key(Some(problem), None),
        }
    }

    /// `themes.choose`: refuses an unknown theme, one whose fonts do not resolve, a mode the
    /// theme does not have and an accent Key does not offer; keeps the choice in
    /// `plugins.json` and tells main (`theme.changed`).
    pub fn themes_choose(&mut self, choice: Choose) -> Result<Value, String> {
        let theme = match &choice.theme {
            Some(theme) => theme.clone(),
            None => self.choices.appearance.theme.clone(),
        };
        let modes = match &theme {
            Some(id) => {
                let compiled = self.compiled_themes().into_iter().find(|t| &t.id == id);
                match compiled {
                    Some(t) => {
                        if choice.theme.is_some() {
                            self.theme_fonts(&t)?;
                        }
                        self.modes_of(&t)
                    }
                    None if choice.theme.is_some() => return Err(format!("No theme {id}: its plugin is off or does not contribute it")),
                    None => api::key_modes(),
                }
            }
            None => api::key_modes(),
        };
        if let Some(Some(mode)) = &choice.mode {
            if !modes.iter().any(|m| &m.id == mode) {
                return Err(format!("No mode {mode} in this theme; it has {}", modes.iter().map(|m| m.id.as_str()).collect::<Vec<_>>().join(", ")));
            }
        }
        if let Some(Some(accent)) = &choice.accent {
            if api::accent(accent).is_none() {
                return Err(format!("No accent {accent}; Key offers {}", api::KEY_ACCENTS.iter().map(|a| a.id).collect::<Vec<_>>().join(", ")));
            }
        }
        let mut fonts = self.choices.appearance.fonts.clone();
        if let Some(wanted) = &choice.fonts {
            let options = self.font_options();
            for (role, family) in wanted {
                match family {
                    None => {
                        fonts.remove(role);
                    }
                    Some(family) => {
                        let option = options.iter().find(|o| o.family.eq_ignore_ascii_case(family) && o.problem.is_none());
                        let Some(option) = option.filter(|o| o.roles.contains(role)) else {
                            return Err(format!("{family} is not a font package of a plugin that is on or a font installed on this Mac"));
                        };
                        fonts.insert(*role, option.family.clone());
                    }
                }
            }
        }
        let layout = match choice.layout {
            Some(part) => Some(self.choose_layout(self.choices.appearance.layout.clone(), part)?),
            None => None,
        };
        let before = self.choices.appearance.clone();
        if let Some(layout) = layout {
            self.choices.appearance.layout = layout;
        }
        if let Some(theme) = choice.theme {
            if theme != self.choices.appearance.theme {
                self.choices.appearance.mode = None;
            }
            self.choices.appearance.theme = theme;
        }
        if let Some(mode) = choice.mode {
            // The default mode is stored as no choice, so it follows the theme's own default.
            self.choices.appearance.mode = mode.filter(|m| modes.first().is_none_or(|d| &d.id != m));
        }
        if let Some(accent) = choice.accent {
            self.choices.appearance.accent = accent.filter(|a| a != api::DEFAULT_ACCENT);
        }
        if let Some(badges) = choice.badges {
            self.choices.appearance.badges = badges;
        }
        if let Some(density) = choice.density {
            self.choices.appearance.density = density;
        }
        self.choices.appearance.fonts = fonts;
        if before != self.choices.appearance {
            self.save_choices();
            let after = self.choices.appearance.clone();
            self.audit.append("appearance", "kernel", after.theme.as_deref().unwrap_or("key"), None, "chosen", None);
            self.events.push(crate::KernelEvent { name: "theme.changed".into(), payload: json!(after) });
        }
        Ok(self.themes_active())
    }
}
