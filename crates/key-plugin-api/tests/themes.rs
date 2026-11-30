//! Themes against the app's real tokens and Key's first-party themes (plugins.md §4.2, K10).
use key_plugin_api::theme::{self, FIXED_TOKENS, THEME_TOKENS, contrast_checks, key_default, key_font_stack};
use key_plugin_api::{Appearance, FontRole, Manifest};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::PathBuf;

fn repo() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The three theme blocks of native.css (light, dark, system dark) as token → value maps.
fn native_blocks() -> [BTreeMap<String, String>; 3] {
    let css = std::fs::read_to_string(repo().join("apps/key-office/apps/key/src/renderer/native.css")).unwrap();
    let starts = [":root {", ":root[data-theme=\"dark\"] {", ":root:not([data-theme=\"light\"]) {"];
    starts.map(|start| {
        let from = css.find(start).unwrap_or_else(|| panic!("{start} in native.css")) + start.len();
        let to = from + css[from..].find("\n}").unwrap();
        css[from..to]
            .lines()
            .filter_map(|line| line.trim().strip_prefix("--"))
            .filter_map(|decl| decl.split_once(':'))
            .map(|(k, v)| (k.trim().to_string(), v.trim().trim_end_matches(';').to_string()))
            .collect()
    })
}

#[test]
fn every_native_token_is_themable_or_fixed_for_a_reason() {
    let [light, dark, system] = native_blocks();
    for name in light.keys().chain(dark.keys()).chain(system.keys()) {
        let themable = THEME_TOKENS.iter().any(|(n, _)| n == name);
        let fixed = FIXED_TOKENS.iter().any(|(n, _)| n == name);
        assert!(themable ^ fixed, "{name} must be in exactly one of THEME_TOKENS and FIXED_TOKENS");
    }
    for (name, _) in THEME_TOKENS {
        assert!(light.contains_key(*name), "{name} is themable but not in native.css");
    }
    for (name, _) in FIXED_TOKENS {
        assert!(light.contains_key(*name), "{name} is listed as fixed but not in native.css");
    }
    // Key's values the previews and contrast checks fall back to.
    for (appearance, block) in [(Appearance::Light, &light), (Appearance::Dark, &dark)] {
        for (name, _) in THEME_TOKENS {
            if let Some(value) = key_default(appearance, name) {
                // The dark block inherits what it does not repeat from :root.
                let native = block.get(*name).or_else(|| light.get(*name)).map(String::as_str);
                assert_eq!(native, Some(value), "{name} ({appearance:?})");
            }
        }
    }
    for (role, token) in [(FontRole::Ui, "kx-font"), (FontRole::Display, "kx-font-display"), (FontRole::Serif, "kx-font-serif"), (FontRole::Mono, "kx-font-mono")] {
        assert_eq!(light.get(token).map(String::as_str), Some(key_font_stack(role)), "{token}");
    }
}

fn first_party(id: &str) -> Manifest {
    let text = std::fs::read_to_string(repo().join(format!("plugins/first-party/{id}.json"))).unwrap();
    let manifest: Manifest = serde_json::from_str(&text).unwrap();
    manifest.validate().unwrap_or_else(|issues| panic!("{id}: {issues:#?}"));
    manifest
}

#[test]
fn first_party_themes_validate_and_ship_their_fonts() {
    for id in ["org.key.theme-paper", "org.key.theme-contrast"] {
        let m = first_party(id);
        let themes = &m.contributes.themes;
        assert_eq!(themes.len(), 2, "{id} ships a light and a dark entry");
        let compiled = theme::compile(&m.id, themes);
        assert_eq!(compiled.len(), 1, "{id} is one theme");
        assert_eq!(compiled[0].appearances, vec![Appearance::Light, Appearance::Dark]);
        for font in &compiled[0].fonts {
            let file = repo().join("plugins/first-party").join(id).join(&font.path);
            assert!(file.is_file(), "{} is in the package", file.display());
        }
    }
    let paper = theme::compile("org.key.theme-paper", &first_party("org.key.theme-paper").contributes.themes).remove(0);
    assert!(paper.css.contains("--kx-font-serif: \"Source Serif 4\""), "{}", paper.css);
    assert!(paper.fonts.iter().any(|f| f.italic), "Paper ships an italic");
}

#[test]
fn text_tokens_meet_wcag_aa() {
    // High contrast holds every text token, placeholders and content lines included, to AA;
    // Paper holds the text Key itself holds to AA (Key's tertiary text is placeholder grey).
    for (id, strict) in [("org.key.theme-contrast", true), ("org.key.theme-paper", false)] {
        for entry in &first_party(id).contributes.themes {
            let checks = contrast_checks(entry, strict);
            assert!(checks.len() >= 17, "{id} {:?}: measured {}", entry.appearance, checks.len());
            let failing: Vec<_> = checks.iter().filter(|c| c.ratio < c.minimum).collect();
            assert!(failing.is_empty(), "{id} {:?} fails WCAG AA: {failing:#?}", entry.appearance);
        }
    }
    let contrast = first_party("org.key.theme-contrast");
    for entry in &contrast.contributes.themes {
        let text = contrast_checks(entry, true).into_iter().find(|c| c.foreground == "kx-text" && c.background == "kx-bg").unwrap();
        assert!(text.ratio >= 7.0, "high contrast body text meets AAA: {text:?}");
    }
}

fn paper_example() -> Value {
    let text = std::fs::read_to_string(repo().join("docs/architecture/plugin-interfaces/examples/paper-theme/manifest.json")).unwrap();
    serde_json::from_str(&text).unwrap()
}

fn issues(value: Value) -> Vec<String> {
    let m: Manifest = serde_json::from_value(value).unwrap();
    m.validate().err().unwrap_or_default().into_iter().map(|i| format!("{}: {}", i.path, i.message)).collect()
}

#[test]
fn themes_refuse_remote_urls_raw_css_and_fonts_through_colour_tokens() {
    let mut value = paper_example();
    let entry = &mut value["contributes"]["themes"][0];
    entry["tokens"]["kx-accent"] = json!("url(https://evil.example/x.png)");
    entry["tokens"]["kx-bg"] = json!("#fff; } * { display: none } :root {");
    entry["tokens"]["kx-text"] = json!("\"Comic Sans MS\"");
    entry["tokens"]["kx-text-2"] = json!("Georgia");
    entry["tokens"]["kx-font-serif"] = json!("Georgia");
    entry["tokens"]["kx-unknown"] = json!("#fff");
    entry["tokens"]["kx-radius-md"] = json!("calc(2px + 4px)");
    entry["slots"]["sidebar"] = json!({ "background": "@import url(x)", "material": "glass" });
    entry["slots"]["button.primary"] = json!({ "radius": "kx-accent" });
    entry["fonts"][0]["files"][0]["path"] = json!("https://fonts.example.com/Literata.woff2");
    entry["fonts"][0]["files"][1]["path"] = json!("//fonts.example.com/x.woff2");
    let found = issues(value);
    for expected in [
        "tokens.kx-accent: tokens are kx-* names with plain values, never CSS: URLs are not allowed",
        "tokens.kx-bg: tokens are kx-* names with plain values, never CSS: `;` is not allowed",
        "tokens.kx-text: tokens are kx-* names with plain values, never CSS: `\"` is not allowed",
        "tokens.kx-text-2: tokens are kx-* names with plain values, never CSS: Georgia is not a colour",
        "tokens.kx-font-serif: fonts are set with `fonts`, not tokens",
        "tokens.kx-unknown: tokens are kx-* names with plain values, never CSS: kx-unknown is not one of Key's tokens",
        "tokens.kx-radius-md: tokens are kx-* names with plain values, never CSS: calc() are not allowed",
        "slots.sidebar: slot values are tokens or plain values, never CSS",
        "sidebar.material is `solid` or `translucent`",
        "button.primary.radius: kx-accent is not a radius token",
        "fonts[0].files[0]: fonts come from the package or the system, never a URL",
        "fonts[0].files[1]: not a package-relative path",
    ] {
        assert!(found.iter().any(|i| i.contains(expected)), "{expected}\nin {found:#?}");
    }
    // One light and one dark entry per title.
    let mut value = paper_example();
    let copy = value["contributes"]["themes"][0].clone();
    value["contributes"]["themes"].as_array_mut().unwrap().push(json!({ "id": "paper-light-2", "title": "Paper", "appearance": "light", "tokens": copy["tokens"] }));
    assert!(issues(value).iter().any(|i| i.contains("already has a Light entry")));
}

#[test]
fn compiled_css_is_only_custom_properties() {
    let paper = theme::compile("com.example.paper-theme", &serde_json::from_value::<Manifest>(paper_example()).unwrap().contributes.themes).remove(0);
    assert_eq!(paper.id, "com.example.paper-theme/paper");
    for line in paper.css.lines() {
        let line = line.trim();
        let structural = line == "}"
            || line.starts_with(":root:root[data-theme=")
            || line.starts_with(":root:root:not([data-theme=")
            || line.starts_with("@media (prefers-color-scheme: ");
        let declaration = line.starts_with("--kx-") && line.ends_with(';') && !line.contains('{') && !line.contains('}');
        assert!(structural || declaration, "unexpected line: {line}");
    }
    assert!(paper.css.contains("--kx-slot-sidebar-background: var(--kx-sidebar-tint);"));
    assert!(paper.slots.contains(&"sidebar.material.solid".to_string()), "{:?}", paper.slots);
    assert_eq!(paper.preview["light"].window, "#f6f1e7");
    assert_eq!(paper.preview["dark"].window, "#1f1b16");
    assert_eq!(paper.system_fonts, vec!["New York".to_string()]);
}

/// The compiled first-party themes, as the kernel gives them, for the renderer's tests and
/// specimens. Rewrite with `KEY_PLUGIN_API_BLESS=1 cargo test`.
#[test]
fn committed_compiled_themes_are_current() {
    let path = repo().join("apps/key-office/apps/key/src/renderer/theme/first-party-themes.json");
    let mut all = Vec::new();
    for id in ["org.key.theme-paper", "org.key.theme-contrast"] {
        all.extend(theme::compile(id, &first_party(id).contributes.themes));
    }
    let generated = serde_json::to_string_pretty(&all).unwrap() + "\n";
    if std::env::var_os("KEY_PLUGIN_API_BLESS").is_some() {
        std::fs::write(&path, &generated).unwrap();
    }
    let committed = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(committed == generated, "first-party-themes.json is stale; run KEY_PLUGIN_API_BLESS=1 cargo test");
}
