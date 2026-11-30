//! Themes in the kernel (plugins.md §4.2, K10): the themes of plugins that are on, the
//! person's choice of theme and density, and the theme the shell applies, with its font files
//! resolved inside the plugin's package. A theme whose files are missing, outside the package
//! or not fonts is refused with the reason, and Key's own theme stays.
use crate::Kernel;
use key_plugin_api::theme::{self as api, CompiledTheme, compile};
use key_plugin_api::{Appearance, ModeFlags, ThemeMode};
use std::collections::BTreeMap;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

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
    /// Key's own theme's accent (`key_plugin_api::theme::KEY_ACCENTS`); `None` is Key green.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub badges: Option<Badges>,
    #[serde(default)]
    pub density: Density,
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
    /// An accent of Key's own theme, or `null` for Key green.
    #[serde(default, with = "double_option")]
    pub accent: Option<Option<String>>,
    /// `tinted`, `filled`, or `null` for the mode's own.
    #[serde(default, with = "double_option_badges")]
    pub badges: Option<Option<Badges>>,
    #[serde(default)]
    pub density: Option<Density>,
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

const FONT_LIMIT: u64 = 16 * 1024 * 1024;

/// The file's first bytes say it is a TrueType, OpenType or WOFF2 font.
fn is_font(path: &Path) -> bool {
    use std::io::Read;
    let mut magic = [0u8; 4];
    std::fs::File::open(path).and_then(|mut f| f.read_exact(&mut magic)).is_ok()
        && matches!(&magic, [0, 1, 0, 0] | b"OTTO" | b"true" | b"wOF2")
}

impl Kernel {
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
        if theme.fonts.is_empty() {
            return Ok(out);
        }
        let dir = self.registry.dir.as_ref().ok_or_else(|| format!("{} has no package folder for its fonts", theme.title))?;
        let root = dir.join(&theme.plugin).canonicalize().map_err(|_| format!("{} is missing {}: its package folder is not installed", theme.title, theme.fonts[0].path))?;
        for font in &theme.fonts {
            let file = root.join(&font.path).canonicalize().map_err(|_| format!("{} is missing {}", theme.title, font.path))?;
            if !file.starts_with(&root) {
                return Err(format!("{}: {} is outside its package", theme.title, font.path));
            }
            let size = std::fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
            if size == 0 || size > FONT_LIMIT || !is_font(&file) {
                return Err(format!("{}: {} is not a font file under 16 MB", theme.title, font.path));
            }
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
        })
    }

    /// `themes.active`: what the shell applies: the theme, its mode with the density on top,
    /// Key's accent, and the drawn flags. A chosen theme whose plugin was turned off, or whose
    /// fonts no longer resolve, falls back to Key's own and says why; a mode the theme no
    /// longer has falls back to its default mode.
    pub fn themes_active(&self) -> Value {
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
                json!({"id": theme.id, "title": theme.title, "plugin": theme.plugin, "mode": mode.id, "accent": null, "flags": self.flags(mode.flags), "css": css, "colors": colors, "slots": theme.slots, "fonts": fonts, "systemFonts": theme.system_fonts, "density": density, "problem": null})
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
        let before = self.choices.appearance.clone();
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
        if before != self.choices.appearance {
            self.save_choices();
            let after = self.choices.appearance.clone();
            self.audit.append("appearance", "kernel", after.theme.as_deref().unwrap_or("key"), None, "chosen", None);
            self.events.push(crate::KernelEvent { name: "theme.changed".into(), payload: json!(after) });
        }
        Ok(self.themes_active())
    }
}
