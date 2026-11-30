//! Themes in the kernel (plugins.md §4.2, K10): the themes of plugins that are on, the
//! person's choice of theme and density, and the theme the shell applies, with its font files
//! resolved inside the plugin's package. A theme whose files are missing, outside the package
//! or not fonts is refused with the reason, and Key's own theme stays.
use crate::Kernel;
use key_plugin_api::theme::{CompiledTheme, compile};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

/// Row and control heights: the person's choice, independent of the theme.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Density {
    Compact,
    #[default]
    Regular,
    Comfortable,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppearanceChoice {
    /// `<pluginId>/<slug>`; `None` is Key's own theme.
    #[serde(default)]
    pub theme: Option<String>,
    #[serde(default)]
    pub density: Density,
}

/// What `themes.choose` takes; a field left out keeps its value.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Choose {
    /// A theme id, or `null` for Key's own.
    #[serde(default, with = "double_option")]
    pub theme: Option<Option<String>>,
    #[serde(default)]
    pub density: Option<Density>,
}

mod double_option {
    use serde::{Deserialize, Deserializer};
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Option<String>>, D::Error> {
        Option::<String>::deserialize(d).map(Some)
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

    /// `themes.list`: every theme of a plugin that is on, the choice, and themes refused at load.
    pub fn themes_list(&self) -> Value {
        let active = self.themes_active();
        let themes: Vec<Value> = self
            .compiled_themes()
            .into_iter()
            .map(|t| {
                let problem = self.theme_fonts(&t).err();
                let name = self.registry.manifest(&t.plugin).map(|m| m.name.clone()).unwrap_or_default();
                json!({"id": t.id, "plugin": t.plugin, "pluginName": name, "title": t.title, "appearances": t.appearances, "preview": t.preview, "fonts": t.fonts.iter().map(|f| &f.family).collect::<std::collections::BTreeSet<_>>(), "systemFonts": t.system_fonts, "problem": problem})
            })
            .collect();
        let refused: Vec<Value> = self
            .registry
            .issues
            .iter()
            .filter(|i| i.message.contains("contributes.themes"))
            .map(|i| json!({"file": i.file, "reason": i.message}))
            .collect();
        json!({"themes": themes, "active": active["id"], "density": self.choices.appearance.density, "refused": refused})
    }

    /// `themes.active`: what the shell applies. A chosen theme whose plugin was turned off, or
    /// whose fonts no longer resolve, falls back to Key's own and says why.
    pub fn themes_active(&self) -> Value {
        let density = self.choices.appearance.density;
        let none = |problem: Option<String>| json!({"id": null, "title": "Key", "css": "", "colors": {}, "slots": [], "fonts": [], "systemFonts": [], "density": density, "problem": problem});
        let Some(id) = &self.choices.appearance.theme else { return none(None) };
        let Some(theme) = self.compiled_themes().into_iter().find(|t| &t.id == id) else {
            return none(Some(format!("The theme {id} is not available; its plugin is off or removed")));
        };
        match self.theme_fonts(&theme) {
            Ok(fonts) => json!({"id": theme.id, "title": theme.title, "plugin": theme.plugin, "css": theme.css, "colors": theme.colors, "slots": theme.slots, "fonts": fonts, "systemFonts": theme.system_fonts, "density": density, "problem": null}),
            Err(problem) => none(Some(problem)),
        }
    }

    /// `themes.choose`: refuses an unknown theme or one whose fonts do not resolve, keeps the
    /// choice in `plugins.json` and tells main (`theme.changed`).
    pub fn themes_choose(&mut self, choice: Choose) -> Result<Value, String> {
        if let Some(Some(id)) = &choice.theme {
            let theme = self.compiled_themes().into_iter().find(|t| &t.id == id).ok_or_else(|| format!("No theme {id}: its plugin is off or does not contribute it"))?;
            self.theme_fonts(&theme)?;
        }
        let before = self.choices.appearance.clone();
        if let Some(theme) = choice.theme {
            self.choices.appearance.theme = theme;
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
