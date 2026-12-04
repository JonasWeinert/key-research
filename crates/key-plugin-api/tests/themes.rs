//! Themes against the app's real tokens and Key's first-party themes (plugins.md §4.2, K10).
use key_plugin_api::theme::{self, Density, FIXED_TOKENS, KEY_ACCENTS, MODE_TOKENS, THEME_TOKENS, accent_tokens, contrast_checks, key_default, key_entries, key_font_stack, key_modes, with_mode};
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
        let lists = [THEME_TOKENS.iter().any(|(n, _)| n == name), MODE_TOKENS.iter().any(|(n, _)| n == name), FIXED_TOKENS.iter().any(|(n, _)| n == name)];
        assert_eq!(lists.iter().filter(|x| **x).count(), 1, "{name} must be in exactly one of THEME_TOKENS, MODE_TOKENS and FIXED_TOKENS");
    }
    for (name, _) in THEME_TOKENS.iter().chain(MODE_TOKENS) {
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

// ── Modes ──────────────────────────────────────────────────────────────────────────────

fn failing(checks: Vec<theme::ContrastCheck>) -> Vec<theme::ContrastCheck> {
    checks.into_iter().filter(|c| c.ratio < c.minimum).collect()
}

#[test]
fn key_modes_validate_and_meet_wcag_aa_in_light_and_dark() {
    let modes = key_modes();
    assert_eq!(modes.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["default", "dense"]);
    assert!(modes[1].flags.filled_badges && modes[1].flags.solid_capsules && modes[1].flags.filled_selection);
    let [light, dark] = key_entries();
    // Key's own entries carry its modes through the same validation as a plugin's.
    let mut declared = light.clone();
    declared.modes = modes.clone();
    let all = [declared.clone(), dark.clone()];
    assert_eq!(theme::mode_issues(&all[0], &all), Vec::<(String, String)>::new());
    for entry in [&light, &dark] {
        assert!(failing(contrast_checks(entry, false)).is_empty(), "Key {:?}: {:#?}", entry.appearance, failing(contrast_checks(entry, false)));
        for mode in &modes {
            let checks = theme::mode_contrast_checks(entry, mode, false);
            assert!(checks.len() >= 30, "{} measured {}", mode.id, checks.len());
            assert!(failing(checks.clone()).is_empty(), "Key {} {:?}: {:#?}", mode.id, entry.appearance, failing(checks));
        }
    }
}

#[test]
fn every_key_accent_meets_wcag_aa_in_every_mode() {
    let [light, dark] = key_entries();
    for accent in KEY_ACCENTS {
        for mode in key_modes() {
            for entry in [&light, &dark] {
                let mut t = with_mode(entry, &mode);
                t.tokens.extend(accent_tokens(accent, entry.appearance, mode.flags));
                let bad = failing(contrast_checks(&t, false));
                assert!(bad.is_empty(), "{} in {} {:?}: {bad:#?}", accent.id, mode.id, entry.appearance);
            }
        }
    }
    assert_eq!(KEY_ACCENTS[0].id, theme::DEFAULT_ACCENT);
    assert_eq!(KEY_ACCENTS[0].light.0, key_default(Appearance::Light, "kx-accent").unwrap());
    assert_eq!(KEY_ACCENTS[0].dark.0, key_default(Appearance::Dark, "kx-accent").unwrap());
}

fn with_modes(modes: Value) -> Value {
    let mut value = paper_example();
    value["contributes"]["themes"][0]["modes"] = modes;
    value
}

#[test]
fn modes_are_validated_like_themes_and_checked_for_contrast() {
    let good = json!([
        {"id": "default", "name": "Default"},
        {"id": "dense", "name": "Dense", "description": "Smaller rows.", "light": {"kx-control-h": "22px", "kx-row-h-library": "40px", "kx-weight-title": "700", "kx-line": "rgb(0 0 0 / 0.12)"}, "flags": {"filledBadges": true}}
    ]);
    assert!(issues(with_modes(good.clone())).is_empty(), "{:#?}", issues(with_modes(good)));
    let found = issues(with_modes(json!([
        {"id": "Dense!", "name": ""},
        {"id": "remote", "name": "Remote", "light": {"kx-accent": "url(https://evil.example/x.png)", "kx-bg": "#fff; } * { display: none", "kx-made-up": "#fff", "kx-control-h": "2em", "kx-weight-title": "650", "kx-show-laser": "#fff"}},
        {"id": "remote", "name": "Twice"},
        {"id": "faint", "name": "Faint", "light": {"kx-text-2": "#c8c8c8"}}
    ])));
    for expected in [
        "modes[0]: a mode id is 1 to 32 characters",
        "modes[0]: a mode's name is 1 to 24 characters",
        "modes[1].light.kx-accent: mode tokens are kx-* names with plain values, never CSS: URLs are not allowed",
        "modes[1].light.kx-bg: mode tokens are kx-* names with plain values, never CSS: `;` is not allowed",
        "modes[1].light.kx-made-up: mode tokens are kx-* names with plain values, never CSS: kx-made-up is not one of Key's tokens",
        "modes[1].light.kx-control-h: mode tokens are kx-* names with plain values, never CSS: 2em is not a length",
        "modes[1].light.kx-weight-title: mode tokens are kx-* names with plain values, never CSS: 650 is not a font weight",
        "modes[1].light.kx-show-laser: mode tokens are kx-* names with plain values, never CSS: kx-show-laser is not themable",
        "modes[2]: mode id remote is used twice",
        "modes[3]: kx-text-2 on kx-bg is",
    ] {
        assert!(found.iter().any(|i| i.contains(expected)), "{expected}\nin {found:#?}");
    }
    // Metric tokens belong to modes, not to a theme's own tokens.
    let mut value = paper_example();
    value["contributes"]["themes"][0]["tokens"]["kx-control-h"] = json!("22px");
    assert!(issues(value).iter().any(|i| i.contains("kx-control-h is set by a theme's modes")));
    // Modes are declared once per theme.
    let mut value = with_modes(good.clone());
    value["contributes"]["themes"][1]["modes"] = good;
    assert!(issues(value).iter().any(|i| i.contains("declare a theme's modes on one of its entries")));
}

#[test]
fn a_missing_mode_falls_back_to_the_default_and_density_applies_on_top() {
    let modes = key_modes();
    assert_eq!(theme::pick_mode(&modes, Some("gone")).id, "default");
    assert_eq!(theme::pick_mode(&modes, None).id, "default");
    assert_eq!(theme::pick_mode(&modes, Some("dense")).id, "dense");
    // A theme without modes has one, `default`.
    let paper = first_party("org.key.theme-paper");
    let pair: Vec<&key_plugin_api::Theme> = paper.contributes.themes.iter().collect();
    assert_eq!(theme::modes_of(&pair).iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["default"]);
    let compiled = theme::compile(&paper.id, &paper.contributes.themes).remove(0);
    assert_eq!(compiled.modes.len(), 1);

    let (default, dense) = (&modes[0], &modes[1]);
    assert!(theme::density_tokens(default, Density::Regular).is_empty(), "Key's regular density is native.css");
    assert_eq!(theme::density_tokens(default, Density::Compact)["kx-row-h"], "24px");
    assert_eq!(theme::density_tokens(default, Density::Compact)["kx-row-h-library"], "48px");
    assert_eq!(theme::density_tokens(dense, Density::Regular)["kx-control-h"], "22px");
    assert_eq!(theme::density_tokens(dense, Density::Compact)["kx-control-h"], "20px", "floored");
    assert_eq!(theme::density_tokens(dense, Density::Compact)["kx-row-h-library"], "32px");
    assert_eq!(theme::density_tokens(dense, Density::Comfortable)["kx-row-h-library"], "48px");

    let css = theme::mode_css(dense, Density::Regular, &Default::default(), &Default::default());
    assert!(css.contains("--kx-row-h-library: 40px;") && css.contains("--kx-sidebar-solid: #212019;") && css.contains("--kx-sidebar-solid: #e9e7da;"), "{css}");
    for line in css.lines() {
        let line = line.trim();
        let structural = line == "}" || line.starts_with(":root:root[data-theme=") || line.starts_with(":root:root:not([data-theme=") || line.starts_with("@media (prefers-color-scheme: ");
        assert!(structural || (line.starts_with("--kx-") && line.ends_with(';') && !line.contains('{')), "unexpected line: {line}");
    }
    assert_eq!(theme::mode_css(default, Density::Regular, &Default::default(), &Default::default()), "");
}

#[test]
fn theme_layouts_take_only_allowed_values_and_modes_suggest_known_ones() {
    let mut value = paper_example();
    value["contributes"]["themes"][0]["layouts"] = json!([{"id": "reader", "name": "Reader", "description": "Sidebar right.", "layout": {"sidebar": "right", "tabStyle": "floating", "inset": "medium"}}]);
    value["contributes"]["themes"][0]["modes"] = json!([{"id": "default", "name": "Default"}, {"id": "reading", "name": "Reading", "layout": "reader"}, {"id": "small", "name": "Small", "layout": "compact"}]);
    assert_eq!(issues(value.clone()), Vec::<String>::new());

    // A mode naming a layout nobody offers; a theme reusing one of Key's ids.
    value["contributes"]["themes"][0]["modes"][1]["layout"] = json!("nowhere");
    value["contributes"]["themes"][0]["layouts"][0]["id"] = json!("focus");
    let found = issues(value.clone());
    assert!(found.iter().any(|i| i.contains("modes[1].layout: nowhere is not one of this theme's layouts")), "{found:#?}");
    assert!(found.iter().any(|i| i.contains("layout id focus is one of Key's own")), "{found:#?}");

    // Values outside each option's set, and anything that is not an option, are not read at all.
    for bad in [json!({"sidebar": "top"}), json!({"inset": "13px"}), json!({"rounding": "huge"}), json!({"style": "display:none"})] {
        let mut value = paper_example();
        value["contributes"]["themes"][0]["layouts"] = json!([{"id": "x", "name": "X", "layout": bad}]);
        assert!(serde_json::from_value::<Manifest>(value).is_err(), "{bad}");
    }
}

#[test]
fn font_packages_ship_package_files_with_a_licence_and_never_urls() {
    let base = |fonts: Value| {
        json!({
            "manifestVersion": 1, "id": "org.example.fonts", "name": "Fonts", "version": "1.0.0",
            "publisher": {"id": "org.example", "name": "Example"}, "description": "Fonts.", "license": "MIT",
            "layer": "user", "keyApi": "^0.1", "runtime": {"kind": "declarative"},
            "contributes": {"fonts": fonts}
        })
    };
    let good = json!([{"family": "Example Serif", "roles": ["serif", "display"], "license": "OFL-1.1", "files": [{"path": "fonts/r.woff2"}, {"path": "fonts/i.woff2", "italic": true}]}]);
    assert_eq!(issues(base(good)), Vec::<String>::new());
    let bad = json!([
        {"family": "Remote", "license": "OFL-1.1", "files": [{"path": "https://fonts.example.com/r.woff2"}]},
        {"family": "Empty", "license": "OFL-1.1", "files": []},
        {"family": "Twice", "license": "", "files": [{"path": "fonts/a.ttf"}, {"path": "fonts/b.ttf"}]},
        {"family": "twice", "license": "MIT", "files": [{"path": "../x.otf"}]},
        {"family": "Bad;Name", "license": "MIT", "files": [{"path": "fonts/x.css", "weight": 450}]}
    ]);
    let found = issues(base(bad));
    for expected in [
        "contributes.fonts[0].files[0]: fonts come from the package or the system, never a URL",
        "contributes.fonts[1]: a font package has 1 to 16 files",
        "contributes.fonts[2].files[1]: one file per weight and style",
        "contributes.fonts[2].license: the licence is an SPDX id",
        "contributes.fonts[3]: the font family twice is contributed twice",
        "contributes.fonts[3].files[0]: not a package-relative path",
        "contributes.fonts[4]: a family name is letters",
        "contributes.fonts[4].files[0]: use a .woff2, .otf or .ttf file",
        "contributes.fonts[4].files[0]: weight is 100..=900",
    ] {
        assert!(found.iter().any(|i| i.contains(expected)), "{expected}\nin {found:#?}");
    }
}

/// Every component slot a theme may set is read by the shell: theme.css has a rule for it.
#[test]
fn every_slot_is_wired_in_the_shell() {
    let css = std::fs::read_to_string(repo().join("apps/key-office/apps/key/src/renderer/theme/theme.css")).unwrap();
    for slot in theme::THEME_SLOTS {
        assert!(css.contains(&format!("data-kx-slots~=\"{slot}.")), "{slot} has no rule in theme.css");
    }
}
